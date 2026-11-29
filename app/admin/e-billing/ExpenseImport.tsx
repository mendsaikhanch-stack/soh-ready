'use client';

// Банкны хуулгын ЗАРЛАГА → зардлын бүртгэл (budget_items), ангиллаар нь.
//
// Орлогын хэсэгтэй (и-биллинг) нэг хуулгыг хуваалцана — дарга хуулгаа нэг л удаа оруулна.
// Ангиллыг гүйлгээний утга + хүлээн авагчаар таамаглана (app/lib/finance/expense-categories.ts),
// дарга мөр бүрт сольж болно. «Өөрийн данс хооронд» нь зардал биш тул оруулахгүй.
// Хуулгын доод талын нийт дүнгийн мөрийг (огноо, утгагүй) алгасна.
// external_ref-ээр давхардлаас сэргийлнэ (supabase-budget-bank-import-migration.sql).

import { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { adminFrom } from '@/app/lib/admin-db';
import { getAdminSokhId } from '@/app/lib/admin-config';
import { num, parseDate, localDay } from '@/app/lib/finance/statement-parse';
import { EXPENSE_CATEGORIES, TRANSFER, getExpenseCategory, guessExpenseCategory, isPerson } from '@/app/lib/finance/expense-categories';

const EXPENSE_HINTS = ['зарлага', 'дебит', 'debit', 'гарсан', 'withdrawal'];
const ACCOUNT_HINTS = ['харьцсан данс', 'эсрэг данс', 'харилцагчийн данс', 'counterparty account', 'данс'];
const NAME_HINTS = ['дансны нэр', 'харьцсан дансны нэр', 'хүлээн авагч', 'харилцагчийн нэр', 'эсрэг талын нэр'];

interface Props {
  rawRows: unknown[][];
  headerRow: number;
  /** Орлогын хэсгийн таньсан багана: огноо, утга, гүйлгээний дугаар, орлогын дүн */
  dateCol: number;
  memoCol: number;
  refCol: number;
  amountCol: number;
}

interface ExpRow {
  rowNo: number;
  paidAt: string | null;
  amount: number;
  memo: string;
  counterparty: string;
  account: string;
  ref: string;
  guess: string | null;
  /** Өмнөх хуулгад дарга энэ компанийг ингэж ангилсан */
  learned: boolean;
  category: string;
  duplicate: boolean;
}

const findCol = (header: unknown[], hints: string[], not: number[] = []) => {
  const cells = header.map((c) => String(c ?? '').toLowerCase().trim());
  for (const h of hints) {
    const i = cells.findIndex((c, idx) => c && c.includes(h) && !not.includes(idx));
    if (i >= 0) return i;
  }
  return -1;
};

export default function ExpenseImport({ rawRows, headerRow, dateCol, memoCol, refCol, amountCol }: Props) {
  const header = useMemo(() => rawRows[headerRow] || [], [rawRows, headerRow]);
  const [expCol, setExpCol] = useState(-1);
  const [nameCol, setNameCol] = useState(-1);
  const [accCol, setAccCol] = useState(-1);
  const [cats, setCats] = useState<Record<number, string>>({});
  const [refs, setRefs] = useState<Set<string>>(new Set());
  // Өмнөх импортоос суралцсан ангилал: компанийн данс/нэр → ангилал (хувь хүнд хэрэглэхгүй —
  // нэг хүнд өөр өөр зүйлд мөнгө шилжүүлдэг, жнь дарга хог, хаалга, дэвсгэрийн зардлыг нөхүүлдэг)
  const [learnedMap, setLearnedMap] = useState<Map<string, string>>(new Map());
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(true);

  // Багана таних — шинэ файл / толгой мөр солигдоход
  useEffect(() => {
    const e = findCol(header, EXPENSE_HINTS, [amountCol]);
    const n = findCol(header, NAME_HINTS, [memoCol]);
    setExpCol(e);
    setNameCol(n);
    setAccCol(findCol(header, ACCOUNT_HINTS, [e, n, amountCol, memoCol, refCol]));
    setCats({});
    setMsg('');
  }, [header, amountCol, memoCol, refCol]);

  const loadRefs = useCallback(async () => {
    const out = new Set<string>();
    const learned = new Map<string, string>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await adminFrom('budget_items').select('external_ref, category, counterparty, counterparty_account')
        .not('external_ref', 'is', null).order('id', { ascending: true }).range(from, from + 999);
      if (error) { setMigrationMissing(true); return; }
      const page = (data as unknown as { external_ref: string; category: string | null; counterparty: string | null; counterparty_account: string | null }[]) || [];
      for (const r of page) {
        out.add(r.external_ref);
        // Сүүлийнх нь ялна (id өсөх дарааллаар уншиж байгаа)
        if (r.category && r.counterparty && !isPerson(r.counterparty)) {
          if (r.counterparty_account) learned.set(`a:${r.counterparty_account}`, r.category);
          learned.set(`n:${r.counterparty.trim().toUpperCase()}`, r.category);
        }
      }
      if (page.length < 1000) break;
    }
    setMigrationMissing(false);
    setRefs(out);
    setLearnedMap(learned);
  }, []);
  useEffect(() => { loadRefs(); }, [loadRefs]);

  const rows: ExpRow[] = useMemo(() => {
    const out: ExpRow[] = [];
    const seen = new Map<string, number>();
    for (let i = headerRow + 1; i < rawRows.length; i++) {
      const r = rawRows[i];
      // Зарлагын тусдаа багана байхгүй бол орлогын баганын хасах дүнг зарлага гэж үзнэ
      const amount = expCol >= 0 ? Math.abs(num(r[expCol])) : (num(r[amountCol]) < 0 ? -num(r[amountCol]) : 0);
      if (!(amount > 0)) continue;
      const memo = memoCol >= 0 ? String(r[memoCol] ?? '').trim() : '';
      const paidAt = dateCol >= 0 ? parseDate(r[dateCol]) : null;
      if (dateCol >= 0 && !paidAt && !memo) continue; // нийт дүнгийн мөр
      const counterparty = nameCol >= 0 ? String(r[nameCol] ?? '').trim() : '';
      const account = accCol >= 0 ? String(r[accCol] ?? '').trim() : '';
      const refCell = refCol >= 0 ? String(r[refCol] ?? '').trim() : '';
      let ref = refCell ? `bank-exp:${refCell}` : `bank-exp:${(paidAt || '').slice(0, 10)}:${amount}:${memo.slice(0, 30)}`;
      const n = seen.get(ref) || 0;
      seen.set(ref, n + 1);
      if (n > 0) ref = `${ref}#${n + 1}`;
      const company = !!counterparty && !isPerson(counterparty, memo);
      const learnedCat = company
        ? learnedMap.get(`a:${account}`) || learnedMap.get(`n:${counterparty.toUpperCase()}`) || null
        : null;
      const guess = learnedCat || guessExpenseCategory(memo, counterparty, account);
      out.push({
        rowNo: i + 1, paidAt, amount, memo, counterparty, account, ref, guess, learned: !!learnedCat,
        category: cats[i + 1] ?? guess ?? 'other',
        duplicate: refs.has(ref),
      });
    }
    return out;
  }, [rawRows, headerRow, expCol, amountCol, memoCol, dateCol, nameCol, accCol, refCol, cats, refs, learnedMap]);

  const toImport = rows.filter((r) => !r.duplicate && r.category !== TRANSFER);
  const total = toImport.reduce((s, r) => s + r.amount, 0);
  const unknown = toImport.filter((r) => !r.guess && cats[r.rowNo] === undefined).length;
  const byCat = EXPENSE_CATEGORIES
    .map((c) => ({ ...c, sum: toImport.filter((r) => r.category === c.value).reduce((s, r) => s + r.amount, 0) }))
    .filter((c) => c.sum > 0)
    .sort((a, b) => b.sum - a.sum);

  const apply = async () => {
    if (!toImport.length) return;
    if (!confirm(`${toImport.length} зарлага, нийт ${total.toLocaleString()}₮ зардлын бүртгэлд орно. Үргэлжлүүлэх үү?`)) return;
    setBusy(true);
    setMsg('');
    const sokhId = await getAdminSokhId();
    const rec = (r: ExpRow) => {
      const day = r.paidAt ? localDay(r.paidAt) : localDay(new Date().toISOString());
      const [y, m] = day.split('-').map(Number);
      return {
        sokh_id: sokhId, type: 'expense',
        name: (r.memo || getExpenseCategory(r.category).label).slice(0, 200),
        category: r.category, amount: r.amount, year: y, month: m, description: r.memo || null,
        external_ref: r.ref, source: 'bank_statement', paid_on: day,
        counterparty: r.counterparty || null, counterparty_account: r.account || null,
      };
    };
    let ok = 0;
    const failed: string[] = [];
    const { error } = await adminFrom('budget_items').insert(toImport.map(rec));
    if (!error) ok = toImport.length;
    else {
      // Нэг муу мөрөөс болж бүгд унахгүй — мөр мөрөөр
      for (const r of toImport) {
        const { error: e } = await adminFrom('budget_items').insert(rec(r));
        if (!e) ok++;
        else if (!/duplicate|unique|23505/i.test(e)) failed.push(`${r.rowNo}-р мөр: ${e.slice(0, 80)}`);
      }
    }
    setBusy(false);
    setMsg(`✅ ${ok} зарлага зардлын бүртгэлд орлоо.` + (failed.length ? ` ⚠️ ${failed.length} мөр орсонгүй: ${failed.slice(0, 3).join('; ')}` : ''));
    await loadRefs();
  };

  const downloadXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((r) => ({
      'Мөр': r.rowNo, 'Огноо': r.paidAt ? localDay(r.paidAt) : '', 'Дүн': r.amount, 'Утга': r.memo,
      'Хүлээн авагч': r.counterparty, 'Данс': r.account,
      'Ангилал': r.category === TRANSFER ? 'Өөрийн данс хооронд' : getExpenseCategory(r.category).label,
    }))), 'Зарлага');
    XLSX.writeFile(wb, 'зарлага-ангилал.xlsx');
  };

  if (!rows.length && expCol < 0) {
    return (
      <div className="bg-white border rounded-xl p-5">
        <h3 className="font-semibold text-sm">💸 Зарлага</h3>
        <p className="text-xs text-gray-500 mt-1">
          Энэ файлд зарлагын багана танигдсангүй. Хуулгад зарлага байгаа бол баганаа сонгоно уу:
        </p>
        <ColSelect header={header} value={expCol} onChange={setExpCol} label="Зарлагын дүн" />
      </div>
    );
  }

  return (
    <div className="bg-white border rounded-xl p-5">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
        <h3 className="font-semibold text-sm">💸 Зарлага → зардлын бүртгэл <span className="text-gray-400 font-normal">({rows.length} мөр)</span></h3>
        <span className="text-gray-400 text-xs">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <>
          <p className="text-xs text-gray-500 mt-1 mb-3">
            Хуулгын зарлагыг <b>зориулалтаар нь</b> ангилж зардлын бүртгэлд оруулна: хүнд олгосон хөлс → цалин, хөдөлмөрийн хөлс;
            саван, шүүр → цэвэрлэгээний материал; гэрэл, сэлбэг → засвар; хор, цаас → удирдлагын зардал.
            Ангиллыг мөр бүрт сольж болно — компанийн гүйлгээний сонголтыг дараагийн хуулгад санана.
            «Өөрийн данс хооронд» гэж сонгосон мөр зардалд орохгүй.
          </p>

          {migrationMissing && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
              ⚠️ Зардлын бүртгэлд банкны хуулга оруулах тохиргоо хийгдээгүй байна
              (<code>supabase-budget-bank-import-migration.sql</code>). Платформын админд хандана уу.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
            <ColSelect header={header} value={expCol} onChange={setExpCol} label="Зарлагын дүн" />
            <ColSelect header={header} value={nameCol} onChange={setNameCol} label="Хүлээн авагч" />
            <ColSelect header={header} value={accCol} onChange={setAccCol} label="Хүлээн авагчийн данс" />
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-2 mb-3">
            <div><p className="text-xs text-gray-500">Оруулах</p><p className="text-lg font-bold text-red-600">{toImport.length} · {total.toLocaleString()}₮</p></div>
            {unknown > 0 && <div><p className="text-xs text-gray-500">Ангилал тодорхойгүй</p><p className="text-lg font-bold text-amber-600">{unknown}</p></div>}
            <div><p className="text-xs text-gray-500">Өмнө орсон</p><p className="text-lg font-bold text-gray-400">{rows.filter((r) => r.duplicate).length}</p></div>
            {rows.some((r) => r.category === TRANSFER) && (
              <div><p className="text-xs text-gray-500">Данс хооронд (алгасна)</p><p className="text-lg font-bold text-gray-400">{rows.filter((r) => r.category === TRANSFER).length}</p></div>
            )}
          </div>

          {byCat.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-3">
              {byCat.map((c) => (
                <span key={c.value} className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">
                  {c.icon} {c.label} <b>{c.sum.toLocaleString()}₮</b>
                </span>
              ))}
            </div>
          )}

          <div className="overflow-x-auto max-h-[28rem] overflow-y-auto border rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 sticky top-0 z-10">
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-3 py-2">Огноо</th>
                  <th className="px-3 py-2">Гүйлгээний утга</th>
                  <th className="px-3 py-2">Хүлээн авагч</th>
                  <th className="px-3 py-2 text-right">Дүн</th>
                  <th className="px-3 py-2">Ангилал</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const unsure = !r.guess && cats[r.rowNo] === undefined && !r.duplicate;
                  return (
                    <tr key={r.rowNo} className={`border-t align-top ${r.duplicate || r.category === TRANSFER ? 'bg-gray-50 text-gray-400' : unsure ? 'bg-amber-50' : ''}`}>
                      <td className="px-3 py-2 text-xs whitespace-nowrap">{r.paidAt ? localDay(r.paidAt) : '-'}</td>
                      <td className="px-3 py-2 text-xs max-w-xs break-words">{r.memo || '-'}</td>
                      <td className="px-3 py-2 text-xs max-w-[10rem] truncate">{r.counterparty || '-'}</td>
                      <td className="px-3 py-2 text-right font-medium whitespace-nowrap">{r.amount.toLocaleString()}₮</td>
                      <td className="px-3 py-2">
                        {r.duplicate ? <span className="text-xs">өмнө орсон</span> : (
                          <select value={r.category} onChange={(e) => setCats((s) => ({ ...s, [r.rowNo]: e.target.value }))}
                            className={`text-xs border rounded px-1 py-0.5 bg-white ${unsure ? 'border-amber-400' : 'border-gray-200'}`}>
                            {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
                            <option value={TRANSFER}>↔ Өөрийн данс хооронд (зардал биш)</option>
                          </select>
                        )}
                        {unsure && <p className="text-[10px] text-amber-700 mt-0.5">ангилал тодорхойгүй — шалгана уу</p>}
                        {r.learned && cats[r.rowNo] === undefined && !r.duplicate && (
                          <p className="text-[10px] text-blue-600 mt-0.5">өмнөх сонголтоор</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {msg && <p className="text-sm text-green-700 mt-3">{msg}</p>}
          <div className="flex flex-wrap gap-2 mt-3">
            <button onClick={downloadXlsx} className="px-4 py-2 border rounded-lg text-sm">📥 Excel-ээр татах</button>
            <button onClick={apply} disabled={busy || !toImport.length || migrationMissing}
              className="px-5 py-2.5 bg-red-600 text-white rounded-lg text-sm font-medium disabled:opacity-50">
              {busy ? 'Оруулж байна…' : `${toImport.length} зарлагыг зардлын бүртгэлд оруулах`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ColSelect({ header, value, onChange, label }: { header: unknown[]; value: number; onChange: (v: number) => void; label: string }) {
  return (
    <label className="text-xs text-gray-500">
      {label}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full border rounded-lg px-2 py-1.5 text-sm text-gray-800">
        <option value={-1}>— байхгүй —</option>
        {header.map((c, i) => <option key={i} value={i}>{String(c ?? '') || `${i + 1}-р багана`}</option>)}
      </select>
    </label>
  );
}
