'use client';

import { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import { adminFrom } from '@/app/lib/admin-db';
import { getAdminSokhId } from '@/app/lib/admin-config';
import Field from '@/app/components/Field';
import { UNIT_SCHEMES, resolveUnitReference, type UnitScheme } from '@/app/lib/bank-sms/unit-address';
import { num, parseDate, HEADER_SCAN_ROWS, localDay } from '@/app/lib/finance/statement-parse';
import ExpenseImport from './ExpenseImport';
import { readStatementFile, STATEMENT_ACCEPT } from '@/app/lib/finance/statement-file';
import { INCOME_CATEGORIES, guessIncomeCategory } from '@/app/lib/finance/expense-categories';
import { payerKey, payerNameWords } from '@/app/lib/payments/payer-key';
import { dayNum, findSuspects, reconcile, type CheckRow } from '@/app/lib/payments/statement-check';

const getIncomeLabel = (c: string) => INCOME_CATEGORIES.find(x => x.value === c)?.label || 'Бусад орлого';

/** Банкны гүйлгээний код: SX1234567, XB0012345, QPAY 200000786215243 */
const txnCodes = (text: string): string[] =>
  (text.toUpperCase().match(/\b(?:SX|XB)\d{6,}\b|QPAY\s*\d{9,}/g) || []).map(c => c.replace(/\s+/g, ''));

interface Resident {
  id: number;
  name: string;
  apartment: string;
  building: string | null;
  debt: number;
  monthly_fee: number | null;
  bank_customer_code: string | null;
  unit_kind: string | null;
  pending_claim: boolean;
}

/** Банкны файлаас уншсан нэг мөр, айлтай тулгасны дараах төлөв */
interface ParsedRow {
  rowNo: number;
  code: string;
  amount: number;
  paidAt: string | null;
  memo: string;
  payer: string;
  externalRef: string;
  resident: Resident | null;
  /** payer = илгээгчийн данснаас (өмнө нь энэ данснаас ирсэн төлбөрийг дарга энэ айлд оноосон) */
  matchedBy: 'code' | 'apartment' | 'memo' | 'manual' | 'payer' | null;
  /** Тоот нь олон блок/байранд давхцсан үед (жнь 2-1 602 ба 5-1 602) — автоматаар оноохгүй, админ сонгоно */
  candidates: Resident[];
  duplicate: boolean;
  /** Бүртгэгдэхгүй байгаа шалтгаан — даргад ойлгомжтой товч тайлбар */
  reason: string;
  /** Гүйлгээнд байсан Төрийн банкны 16 оронт хэрэглэгчийн код — бүртгэхэд айлд нь хадгална */
  bankCode: string | null;
  /** Айлтай тулгагдаагүй орлогыг СӨХ-ийн бусад орлого (зогсоол, түрээс…) гэж бүртгэх ангилал */
  incomeCat: string | null;
  /** «Би шилжүүлсэн» мэдэгдэл / гараар аль хэдийн бүртгэгдсэн төлбөртэй таарсан (давхар оруулахгүй) */
  priorDup: boolean;
  /** Таарсан кодгүй төлбөрийн priorPays доторх байр */
  priorIdx: number | null;
  /** Энэ мөнгө өөр айлд / өөр дүнгээр аль хэдийн бүртгэгдсэн байж магадгүй — дарга сонгох хүртэл оруулахгүй */
  suspect: boolean;
  /** Файл дотроо давхардсан мөр (банкны дүнд нэг л удаа тооцно) */
  fileDup: boolean;
  /** Мөрийн дугаар (харуулах) — хуваасан хэсэг бол «12.3» */
  label: string;
  /** ПОС-ын нэгтгэл / олон айлын нийлбэр гүйлгээг айл тус бүрийн мөр болгосон хэсэг */
  split: { srcRow: number; part: number; n: number; total: number; sum: number; isPos: boolean } | null;
  /** Хуваагаагүй ПОС-ын нэгтгэл мөр */
  isPos: boolean;
}

/** Хуулгын банкны кодгүйгээр өмнө бүртгэгдсэн төлбөр («Би шилжүүлсэн», гараар) — нэг мэдэгдэл = нэг бүлэг */
interface PriorPay { key: string; resident_id: number; amount: number; day: string; label: string }

type ColumnKey = 'code' | 'amount' | 'date' | 'memo' | 'payer' | 'ref';

const COLUMN_LABELS: Record<ColumnKey, string> = {
  code: 'Хэрэглэгчийн код / тоот',
  amount: 'Орлого (дүн)',
  date: 'Огноо',
  memo: 'Гүйлгээний утга',
  payer: 'Мөнгө илгээгч',
  ref: 'Гүйлгээний дугаар',
};

// Толгой мөрийг таних түлхүүр үгс. Банк бүр өөр нэр хэрэглэдэг тул өргөн барина.
// Дараалал нь ЭРЭМБЭ — эхний тохирсон нь сонгогдоно. Тиймээс "орлого" нь
// ерөнхий "дүн"-ээс өмнө байна: орлого/зарлага 2 баганатай хуулгад зөвхөн
// ОРЛОГЫН баганыг авах ёстой, эс бөгөөс СӨХ-ийн зарлагыг төлбөр гэж үзнэ.
const HEADER_HINTS: Record<ColumnKey, string[]> = {
  code: ['хэрэглэгчийн код', 'харилцагчийн код', 'customer', 'код', 'code', 'тоот'],
  amount: ['орлого', 'credit', 'кредит', 'тушаасан', 'гүйлгээний дүн', 'дүн', 'дун', 'amount', 'мөнгөн дүн'],
  date: ['гүйлгээний огноо', 'огноо', 'date', 'он сар'],
  memo: ['гүйлгээний утга', 'утга', 'тайлбар', 'description', 'memo', 'narrative', 'гүйлгээний тайлбар'],
  payer: ['харилцагчийн нэр', 'илгээгч', 'эсрэг талын нэр', 'харьцсан данс', 'payer', 'нэр'],
  ref: ['гүйлгээний дугаар', 'баримтын дугаар', 'дансны хуулгын дугаар', 'ref', 'reference', 'txn'],
};


// Төрийн банкны и-биллингийн 16 оронт «Хэрэглэгчийн №»-г задална.
// Бүтэц: угтвар(4) + хороо(2) + байр(4) + корпус(1) + хаалга/тоот(4) + өрх(1)
// Жишээ: 2005180067301010 = 18-р хороо, 67-р байр, 3-р корпус, 101 тоот.
// Банкны нэхэмжлэхийн файлд эдгээрийг тус тусад нь багана болгож өгдөг тул
// айл бүрд нь тусад нь хадгалахын оронд кодоос нь буцааж задалж авна.
const decodeBankCode = (code: string | null) => {
  const c = String(code ?? '').trim();
  if (!/^\d{16}$/.test(c)) return null;
  return {
    horoo: String(+c.slice(4, 6)),
    bair: String(+c.slice(6, 10)),
    korpus: String(+c.slice(10, 11)),
    haalga: String(+c.slice(11, 15)),
    orh: String(+c.slice(15, 16)),
  };
};

export default function AdminEBilling() {
  const [tab, setTab] = useState<'export' | 'import'>('export');
  const [residents, setResidents] = useState<Resident[]>([]);
  const [orgFee, setOrgFee] = useState(0);
  const [loading, setLoading] = useState(true);

  // Экспорт
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [includeDebt, setIncludeDebt] = useState(true);
  // Нэхэмжлэх (сар бүр тусдаа) — нэхэх дүнг эндээс тооцно. residents.debt нь нэхэмжлэх
  // үүсэхэд өөрчлөгддөггүй (ICTown-д бүгд 0) тул өр банк руу очихгүй байв.
  const [invRows, setInvRows] = useState<{ resident_id: number; year: number; month: number; amount: number;
    total_amount: number | null; previous_balance: number | null; paid_amount: number | null; status: string }[]>([]);
  const [skipZero, setSkipZero] = useState(true);

  // Импорт
  const [rawRows, setRawRows] = useState<unknown[][]>([]);
  /** PDF / зураг уншиж буй явц, ба зургаас (OCR) уншсан бол анхааруулга */
  const [reading, setReading] = useState('');
  const [ocrInfo, setOcrInfo] = useState<{ warnings: string[] } | null>(null);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<Record<ColumnKey, number>>({ code: -1, amount: -1, date: -1, memo: -1, payer: -1, ref: -1 });
  const [existingRefs, setExistingRefs] = useState<Set<string>>(new Set());
  // Давхцсан тоотын мөрд админы сонгосон айл: rowNo → resident id
  const [picks, setPicks] = useState<Record<number, number>>({});
  const [existingCodes, setExistingCodes] = useState<Set<string>>(new Set());
  // Мөрийн ард даргын гараар бичсэн байр/тоот (rowNo → текст). Утгагүй QPay гүйлгээ гэх мэт
  const [fixes, setFixes] = useState<Record<number, string>>({});
  // Тулгагдсан мөрийг ч засах гэж нээсэн мөрүүд
  const [editing, setEditing] = useState<Set<number>>(new Set());
  // Бүртгэх үед сервер татгалзсан мөр → шалтгаан
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [view, setView] = useState<'all' | 'problem'>('all');
  // rowNo → бусад орлогын ангилал ('' = айлын төлбөр, бусад орлого биш)
  const [otherInc, setOtherInc] = useState<Record<number, string>>({});
  const [priorPays, setPriorPays] = useState<PriorPay[]>([]);
  /** Апп-д бүртгэсэн орлого өдрөөр — хуулгатай тулгахад */
  const [appByDay, setAppByDay] = useState<Map<string, number>>(new Map());
  /** Сэжигтэй мөрийг дарга «тэр төлбөр мөн» гэж баталсан (rowNo → PriorPay.key) — давхар оруулахгүй */
  const [samePay, setSamePay] = useState<Record<number, string>>({});
  /** Суралцсан илгээгч → айл (`resident_payer_links`). Тоотгүй QR гүйлгээг илгээгчийн дансаар таньна. */
  const [payerLinks, setPayerLinks] = useState<Map<string, { resident_id: number; ambiguous: boolean }>>(new Map());
  /** «Энэ өөр төлбөр» — мэдэгдэлтэй таарсан ч дарга бүртгэхийг сонгосон мөрүүд */
  const [forceNew, setForceNew] = useState<Set<number>>(new Set());
  /** Нэг гүйлгээг хэдэн айлд хуваах (эх мөрийн дугаар → тоо). 1 = хуваахгүй */
  const [splitN, setSplitN] = useState<Record<number, number>>({});
  /** Хуваасан хэсгийн дүнг дарга зассан бол (хэсгийн түлхүүр → дүн) */
  const [partAmt, setPartAmt] = useState<Record<number, string>>({});
  // Тоотын схемтэй СӨХ (ICTown): гүйлгээний утгыг банкны SMS-тэй ижил дүрмээр уншина
  const [scheme, setScheme] = useState<UnitScheme | null>(null);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { load(); }, []);

  const load = async () => {
    const sokhId = await getAdminSokhId();
    setScheme(sokhId ? UNIT_SCHEMES[Number(sokhId)] ?? null : null);
    const [{ data: res }, { data: org }] = await Promise.all([
      adminFrom('residents').select('*').eq('sokh_id', sokhId),
      adminFrom('sokh_organizations').select('monthly_fee').eq('id', sokhId).single(),
    ]);
    const rows = ((res as unknown as Resident[]) || [])
      .slice()
      .sort((a, b) => (a.apartment || '').localeCompare(b.apartment || '', undefined, { numeric: true }));
    setResidents(rows);
    const o = org as unknown as { monthly_fee?: number } | null;
    setOrgFee(Number(o?.monthly_fee) || 0);

    // Илгээгчийн данс → айл. Миграц ажиллаагүй / алдаа гарвал хоосон — тулгалт өмнөх шигээ.
    fetch('/api/admin/payer-links').then(r => r.ok ? r.json() : null).then(j => {
      const m = new Map<string, { resident_id: number; ambiguous: boolean }>();
      for (const l of (j?.links || []) as { payer_key: string; resident_id: number; ambiguous: boolean }[]) {
        m.set(l.payer_key, { resident_id: Number(l.resident_id), ambiguous: !!l.ambiguous });
      }
      setPayerLinks(m);
    }).catch(() => {});

    // PostgREST ≤1000 мөр буцаадаг тул хуудаслан уншина
    const inv: typeof invRows = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await adminFrom('invoices')
        .select('resident_id,year,month,amount,total_amount,previous_balance,paid_amount,status')
        .eq('sokh_id', sokhId).order('id', { ascending: true }).range(from, from + 999);
      const page = (data as unknown as typeof invRows) || [];
      inv.push(...page);
      if (page.length < 1000) break;
    }
    setInvRows(inv);

    // Импортод давхардал шалгахад ашиглана
    const ids = rows.map(r => r.id);
    if (ids.length) {
      const refs = new Set<string>();
      // Банкны гүйлгээний код (SX…/XB…/QPAY …) — банкны SMS-ээр аль хэдийн орсон гүйлгээг
      // и-биллингээр ДАХИН бүртгэхээс сэргийлнэ (ICTown 2026-11: 17 гүйлгээ хоёр удаа орсон).
      const codes = new Set<string>();
      // Банкны кодгүй төлбөр («Би шилжүүлсэн» мэдэгдэл, гараар) — хуулгад ирэхэд ДАВХАР бүртгэхээс
      // сэргийлнэ (ICTown 2026-11-30: 11/20-оос хойш 66 ийм төлбөр). Нэг мэдэгдэл олон нэхэмжлэхэд
      // хуваагдсан байж болох тул provider_txn_id-ийн угтвараар бүлэглэнэ.
      const groups = new Map<string, PriorPay>();
      type PayRow = { id: number; resident_id: number; amount: number; paid_at: string | null; created_at: string;
        provider_txn_id: string | null; external_ref: string | null; description: string | null; status: string };
      const byDay = new Map<string, number>();
      const addDay = (day: string, amount: number) => byDay.set(day, (byDay.get(day) || 0) + amount);
      for (let from = 0; ; from += 1000) {
        const { data: pays } = await adminFrom('payments')
          .select('id,resident_id,amount,paid_at,created_at,provider_txn_id,external_ref,description,status')
          .in('resident_id', ids).order('id', { ascending: true }).range(from, from + 999);
        const page = (pays as unknown as PayRow[]) || [];
        for (const p of page) {
          if (p.external_ref) {
            refs.add(p.external_ref);
            // Олон нэхэмжлэхэд хуваагдсан мөр «ref|2» — эх гүйлгээг «өмнө орсон» гэж танина
            const base = p.external_ref.replace(/\|\d+$/, '');
            refs.add(base);
            // ПОС хуваалт «ref~3» — энэ гүйлгээг хэсэгчлэн оруулсан гэдгийг тэмдэглэнэ
            if (/~\d+$/.test(base)) refs.add(`split:${base.replace(/~\d+$/, '')}`);
          }
          const cs = txnCodes(`${p.external_ref || ''} ${p.description || ''}`);
          for (const c of cs) codes.add(c);
          // Цуцалсан төлбөрийн код нь дахин оруулахаас сэргийлнэ, харин мөнгө болон мэдэгдэл гэж тооцохгүй
          if (p.status !== 'paid') continue;
          addDay(localDay(p.paid_at || p.created_at), Number(p.amount) || 0);
          if (p.external_ref || cs.length) continue;
          const tx = p.provider_txn_id || '';
          const key = tx ? `${tx.split(':').slice(0, 2).join(':')}@${p.resident_id}` : `id:${p.id}`;
          const g = groups.get(key) || {
            key, resident_id: p.resident_id, amount: 0, day: localDay(p.paid_at || p.created_at),
            label: tx.startsWith('notice:') ? '«Би шилжүүлсэн» мэдэгдлээр' : tx.startsWith('record:') ? 'гараар' : 'өмнө',
          };
          g.amount += Number(p.amount) || 0;
          groups.set(key, g);
        }
        if (page.length < 1000) break;
      }
      setPriorPays([...groups.values()]);
      // Бусад орлого болгож бүртгэсэн мөрүүд (budget_items) — дахин оруулахгүй
      const { data: incRefs } = await adminFrom('budget_items').select('external_ref,amount,paid_on')
        .eq('type', 'income').not('external_ref', 'is', null);
      for (const r of (incRefs as unknown as { external_ref: string; amount: number; paid_on: string | null }[]) || []) {
        refs.add(r.external_ref);
        for (const c of txnCodes(r.external_ref)) codes.add(c); // түлхүүрийн хэлбэр өөр байсан ч танина
        if (r.paid_on) addDay(r.paid_on, Number(r.amount) || 0);
      }
      setAppByDay(byDay);
      setExistingRefs(refs);
      setExistingCodes(codes);
    }
    setLoading(false);
  };

  // ---------- ЭКСПОРТ ----------

  const feeOf = (r: Resident) => Number(r.monthly_fee ?? orgFee) || 0;
  // Нэхэх дүн = сонгосон сарын нэхэмжлэхийн үлдэгдэл (үүсээгүй бол тариф) + өмнөх саруудын үлдэгдэл.
  // Сар бүрийн нэхэмжлэх тусдаа хэвээр — банк руу нийлүүлж нэг дүнгээр явуулна.
  const selKey = year * 12 + month;
  const dueMap = (() => {
    const m = new Map<number, { cur: number | null; past: number }>();
    for (const i of invRows) {
      const key = i.year * 12 + i.month;
      if (key > selKey) continue;
      const total = Number(i.total_amount ?? Number(i.amount) + Number(i.previous_balance || 0));
      const left = ['pending', 'overdue', 'partial'].includes(i.status) ? Math.max(0, total - Number(i.paid_amount || 0)) : 0;
      const d = m.get(i.resident_id) || { cur: null, past: 0 };
      if (key === selKey) d.cur = (d.cur || 0) + left; else d.past += left;
      m.set(i.resident_id, d);
    }
    return m;
  })();
  const curOf = (r: Resident) => dueMap.get(r.id)?.cur ?? feeOf(r);
  const pastOf = (r: Resident) => Math.max(Number(r.debt) || 0, dueMap.get(r.id)?.past || 0);
  const billOf = (r: Resident) => curOf(r) + (includeDebt ? pastOf(r) : 0);

  const exportRows = residents
    .filter(r => !r.pending_claim)
    .filter(r => !skipZero || billOf(r) > 0);

  const exportTotal = exportRows.reduce((s, r) => s + billOf(r), 0);

  // Кодгүй айл — банк таних боломжгүй тул анхааруулна
  const missingCode = exportRows.filter(r => !decodeBankCode(r.bank_customer_code)).length;

  // Багана нь Төрийн банкны и-биллингийн файлын бүтэцтэй яг ижил байна
  // (нэр, дараалал, хуудасны нэр «invoices» хүртэл).
  const downloadInvoices = () => {
    const period = `${year}.${String(month).padStart(2, '0')}`;
    const data = exportRows.map(r => {
      const d = decodeBankCode(r.bank_customer_code);
      return {
        'Хэрэглэгчийн №': r.bank_customer_code || r.apartment,
        'Хороо': d?.horoo ?? '',
        'Байр': d?.bair ?? '',
        'Корпус': d?.korpus ?? '',
        'Хаалга': d?.haalga ?? r.apartment,
        'Өрх': d?.orh ?? '',
        'Нэх/Он': year,
        'Нэх/Сар': month,
        'Харилцагчийн нэр': r.name,
        'Нэхэмжилсэн дүн': billOf(r),
      };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), 'invoices');
    XLSX.writeFile(wb, `нэхэмжлэх-${period}.xlsx`);
  };

  // ---------- ИМПОРТ ----------

  // Толгойн нэрсийг түлхүүр үгтэй тааруулна. Түлхүүр үгийн ДАРААЛАЛ нь эрэмбэ —
  // жагсаалтын эхэнд байгаа үг тохирвол түүнийг сонгоно (жнь "Зарлага" биш "Орлого").
  const guessMapping = (header: unknown[]): Record<ColumnKey, number> => {
    const cells = header.map(c => String(c ?? '').toLowerCase().trim());
    const found: Record<ColumnKey, number> = { code: -1, amount: -1, date: -1, memo: -1, payer: -1, ref: -1 };
    for (const key of Object.keys(HEADER_HINTS) as ColumnKey[]) {
      for (const hint of HEADER_HINTS[key]) {
        const idx = cells.findIndex(h => h && h.includes(hint));
        if (idx >= 0) { found[key] = idx; break; }
      }
    }
    // Нэг багана 2 үүрэгт орохоос сэргийлнэ (жнь "нэр" нь "хэрэглэгчийн нэр"-т 2 удаа таарах)
    const used = new Set<number>();
    for (const key of ['amount', 'date', 'code', 'ref', 'memo', 'payer'] as ColumnKey[]) {
      if (found[key] >= 0 && used.has(found[key])) found[key] = -1;
      else if (found[key] >= 0) used.add(found[key]);
    }
    return found;
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setError('');
    setResult('');
    setOcrInfo(null);
    try {
      setReading('Файл уншиж байна…');
      const st = await readStatementFile(files, setReading);
      const rows = st.rows;
      if (!rows.length) { setError(st.source === 'excel' ? 'Файл хоосон байна' : 'Файлаас гүйлгээ уншиж чадсангүй. Илүү тод зураг, эсвэл банкнаас татсан PDF / Excel оруулна уу.'); return; }
      if (st.ocr) setOcrInfo({ warnings: st.warnings });

      // Толгой мөрийг олох — эхний мөрүүдээс хамгийн олон багана таньсныг сонгоно
      // (зарим хуулгын эхэнд дансны мэдээлэл 10+ мөр байдаг)
      let bestRow = 0, bestScore = -1;
      for (let i = 0; i < Math.min(HEADER_SCAN_ROWS, rows.length); i++) {
        const m = guessMapping(rows[i]);
        const score = Object.values(m).filter(v => v >= 0).length;
        if (score > bestScore) { bestScore = score; bestRow = i; }
      }
      setRawRows(rows);
      setPicks({});
      setFixes({});
      setEditing(new Set());
      setRowErrors({});
      setOtherInc({});
      setForceNew(new Set());
      setSamePay({});
      setSplitN({});
      setPartAmt({});
      setView('all');
      setHeaderRow(bestRow);
      setMapping(guessMapping(rows[bestRow]));
    } catch (err) {
      setError(err instanceof Error && err.message === 'MULTI'
        ? 'Олон файлыг зөвхөн зургаар (хуулгын хуудаснууд) зэрэг оруулж болно. Excel, PDF-ийг нэг нэгээр нь оруулна уу.'
        : 'Файлыг уншиж чадсангүй. Excel (.xlsx), CSV, PDF эсвэл зураг (JPG, PNG) байх ёстой.');
    } finally {
      setReading('');
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  // Файлын мөрүүдийг айлтай тулгана
  const parsed: ParsedRow[] = (() => {
    if (!rawRows.length || mapping.amount < 0) return [];
    // Тоот олон блокт давтагддаг (ICTown: 2-1 602, 5-1 602) тул зөвхөн тоотоор нь
    // Map-д хийвэл сүүлийнх нь өмнөхийгөө дарж, төлбөр буруу айлд ордог байсан.
    // Иймд тоотоор жагсаалт хадгалж, давхцвал «блок+тоот»-оор л тулгана.
    const normB = (s: unknown) => String(s ?? '').trim().replace(/[\s/._–—-]+/g, '-');
    const byCode = new Map<string, Resident>();
    const byApt = new Map<string, Resident[]>();
    const byUnit = new Map<string, Resident>();
    // Өөрөө бүртгүүлсэн, баталгаажаагүй (pending_claim) мөрт төлбөр оруулахгүй — үндсэн мөр нь
    // нэхэмжлэхтэй. Өмнө нь 2-2-114-ийн төлбөр давхар мөрд орж, нэг мөнгө хоёр төлбөр болсон.
    for (const r of residents.filter(x => !x.pending_claim)) {
      if (r.bank_customer_code) byCode.set(String(r.bank_customer_code).trim(), r);
      const apt = String(r.apartment).trim();
      byApt.set(apt, [...(byApt.get(apt) || []), r]);
      // Нэг тоотод өөрөө бүртгүүлсэн (pending) давхар мөр байж болно — баталгаажсаныг нь сонгоно
      const uk = `${normB(r.building)}|${apt}`;
      if (r.building && (!byUnit.has(uk) || byUnit.get(uk)!.pending_claim)) byUnit.set(uk, r);
    }
    // Илгээгчийн нэрээр санал болгох: нэрийн үг (≥4 үсэг) → тэр үгтэй айлууд
    const residentById = new Map(residents.filter(x => !x.pending_claim).map(r => [r.id, r]));
    const byNameWord = new Map<string, Resident[]>();
    for (const r of residentById.values()) {
      for (const w of new Set(payerNameWords(r.name))) byNameWord.set(w, [...(byNameWord.get(w) || []), r]);
    }
    // Тоот «04» ба «4» хоёрыг ижил гэж үзнэ
    const unitGet = (b: string, apt: string) => byUnit.get(`${b}|${apt}`) || byUnit.get(`${b}|${String(parseInt(apt, 10))}`);

    // Үсэгтэй байр: «33Б 73», «33 B BAIR 71», «33A-04», «33-Г 1ТООТ», «33ГBAIR 64», «33 В-БАЙР 81».
    // Латин үсгийг монгол бичвэрийн дагуу: A→А, B→Б, V→В, G→Г, D→Д, E→Е. «33 BAIR 5» гэх мэт үгийн
    // эхний үсгийг байрны үсэг гэж уншихгүй — үсгийн дараа үсэг үргэлжилбэл зөвхөн BAIR/БАЙР л зөвшөөрнө.
    const LAT: Record<string, string> = { A: 'А', B: 'Б', V: 'В', G: 'Г', D: 'Д', E: 'Е' };
    const findLetterUnit = (text: string): Resident | null => {
      const re = /(?<!\d)(\d{1,4})\s*[-.]?\s*([A-ZА-ЯЁӨҮ])(?=[^A-ZА-ЯЁӨҮ]|$|BAIR|БАЙР)\s*[-.,]?\s*(?:BAIR|БАЙР)?\s*[-.,№]?\s*(\d{1,4})(?!\d)/g;
      for (const m of text.toUpperCase().matchAll(re)) {
        const hit = unitGet(`${m[1]}${LAT[m[2]] || m[2]}`, m[3]);
        if (hit) return hit;
      }
      return null;
    };

    // Текстээс «блок-орц тоот» («2-1 602», «2-1-602», «2/1 602») эсвэл «байр тоот»-ыг хайна
    const findUnit = (text: string): Resident | null => {
      const letter = findLetterUnit(text);
      if (letter) return letter;
      const t = text.match(/\d{1,5}/g) || [];
      for (let i = 0; i < t.length; i++) {
        const hit = (t[i + 2] && byUnit.get(`${t[i]}-${t[i + 1]}|${t[i + 2]}`))
          || (t[i + 1] && byUnit.get(`${t[i]}|${t[i + 1]}`));
        if (hit) return hit;
      }
      return null;
    };

    // ---- Төрийн банкны и-биллингийн 16 оронт код («2003140033400450_НЭР_СӨХ_2026/11») ----
    // Банк айл бүрийг энэ кодоор бүртгэдэг: хороо(2) + байр(4) + корпус(1) + тоот(4) + өрх(1).
    // Байрны дугаар, тоот нь кодонд шууд бий. «Корпус» орон аль байр болохыг (Аманхуур: 1=33А,
    // 3=33Б, 4=33В, 5=33Г — цагаан толгойн дараалалгүй) дараах эх үүсвэрээс сурна:
    //   1) кодтой бүртгэлтэй айлууд, 2) «33-3» гэх мэт байрны нэрийн 2 дахь тоо,
    //   3) энэ хуулгын кодын ард бичигдсэн нэрийг бүртгэлийн нэртэй тулгаж.
    const codeIn = (text: string) => text.match(/(?<!\d)(\d{16})(?!\d)/)?.[1] || null;
    const lead = (b: string | null) => parseInt(String(b ?? ''), 10);
    const nameKey = (s: string) => s.toUpperCase().replace(/[^А-ЯЁӨҮA-Z]/g, '');
    const aptCands = (bair: number, apt: number) => residents.filter(r => !r.pending_claim
      && parseInt(String(r.apartment), 10) === apt && (!r.building || lead(r.building) === bair));
    const korpusMap = new Map<string, string>(); // `${bair}|${korpus}` → normB(building)
    for (const r of residents) {
      const d = decodeBankCode(r.bank_customer_code);
      if (d && r.building) korpusMap.set(`${d.bair}|${d.korpus}`, normB(r.building));
    }
    {
      const votes = new Map<string, Map<string, number>>();
      for (let i = headerRow + 1; i < rawRows.length; i++) {
        const row = rawRows[i];
        const text = `${mapping.code >= 0 ? row[mapping.code] ?? '' : ''} ${mapping.memo >= 0 ? row[mapping.memo] ?? '' : ''}`;
        const c = codeIn(text);
        const d = decodeBankCode(c);
        if (!c || !d) continue;
        // «2003…_Н.БАТЖАРГАЛ_СӨХ_2026/10» → «БАТЖАРГАЛ»
        const after = text.slice(text.indexOf(c) + 16).split(/_СӨХ|_SOH/i)[0];
        const nm = nameKey(after.split(/[._,\s]+/).filter(w => nameKey(w).length >= 3).pop() || '');
        if (nm.length < 3) continue;
        for (const r of aptCands(+d.bair, +d.haalga)) {
          if (!r.building || !nameKey(r.name).includes(nm.slice(0, 5))) continue;
          const k = `${d.bair}|${d.korpus}`;
          const m = votes.get(k) || new Map<string, number>();
          m.set(normB(r.building), (m.get(normB(r.building)) || 0) + 1);
          votes.set(k, m);
        }
      }
      for (const [k, m] of votes) {
        if (korpusMap.has(k)) continue;
        const [best, second] = [...m.entries()].sort((a, b) => b[1] - a[1]);
        if (best[1] >= 2 && best[1] >= 2 * (second?.[1] || 0)) korpusMap.set(k, best[0]);
      }
    }
    const matchBankCode = (text: string): Hit | null => {
      const c = codeIn(text);
      if (!c) return null;
      if (byCode.has(c)) return { resident: byCode.get(c)!, candidates: [], invalid: false };
      const d = decodeBankCode(c);
      if (!d) return null;
      let list = aptCands(+d.bair, +d.haalga);
      const b = korpusMap.get(`${d.bair}|${d.korpus}`);
      if (b) {
        // Корпус аль байр болох нь мэдэгдэж байгаа — өөр байрны ганц тоотод автоматаар оноохгүй
        const f = list.filter(r => normB(r.building) === b);
        if (!f.length) return { resident: null, candidates: list, invalid: !list.length };
        list = f;
      } else if (list.length > 1) {
        // «33-3» маягийн нэр: 2 дахь тоо нь корпус
        const bySuffix = list.filter(r => normB(r.building).split('-')[1] === d.korpus);
        if (bySuffix.length) list = bySuffix;
      }
      if (list.length === 1) return { resident: list[0], candidates: [], invalid: false };
      return { resident: null, candidates: list, invalid: list.length === 0 };
    };

    // Нэг текстээс айл хайна (хэрэглэгчийн код → блок+тоот → тоот). Банкны утга ба даргын засварт хоёуланд нь.
    type Hit = { resident: Resident | null; candidates: Resident[]; invalid: boolean };
    const toResidents = (c: { building_number: string; entrance_number: string; apartment_number: string }) => {
      const hit = byUnit.get(`${c.building_number}-${c.entrance_number}|${c.apartment_number}`);
      return hit ? [hit] : [];
    };
    const matchText = (text: string): Hit => {
      const t = text.trim();
      if (!t) return { resident: null, candidates: [], invalid: false };
      if (byCode.has(t)) return { resident: byCode.get(t)!, candidates: [], invalid: false };
      const bc = matchBankCode(t);
      if (bc && (bc.resident || bc.candidates.length)) return bc;
      // Тоотын схемтэй СӨХ: банкны SMS-тэй ИЖИЛ хаяг танигч. Энгийн «эхний тоо» хайлтыг ХЭРЭГЛЭХГҮЙ —
      // «202R BAIR … 1306» утгад байрны дугаар (202)-ыг тоот гэж уншиж өөр айлд оруулдаг байсан (2026-11-27).
      if (scheme) {
        const r = resolveUnitReference(scheme, t);
        if (r.status === 'resolved') {
          const hit = toResidents(r.unit)[0];
          return { resident: hit || null, candidates: [], invalid: !hit };
        }
        if (r.status === 'unconfirmed' || r.status === 'conflict') {
          return { resident: null, candidates: r.candidates.flatMap(toResidents), invalid: false };
        }
        return { resident: null, candidates: [], invalid: r.status === 'invalid' };
      }
      const unit = findUnit(t);
      if (unit) return { resident: unit, candidates: [], invalid: false };
      let candidates: Resident[] = [];
      for (const m of t.match(/\d{1,5}/g) || []) {
        const list = byApt.get(m) || [];
        const hit = byCode.get(m) || (list.length === 1 ? list[0] : null);
        if (hit) return { resident: hit, candidates: [], invalid: false };
        if (list.length > 1 && !candidates.length) candidates = list;
      }
      return { resident: null, candidates, invalid: false };
    };

    const out: ParsedRow[] = [];
    const seenRefs = new Map<string, number>();
    const usedPrior = new Set<number>();

    // ПОС-ын нэгтгэл («… СЕТТЛЕМЕНТ ХААВ» 275,000₮ = 5 айлын карт) нэг мөрөөр ирдэг тул айл бүрд
    // тоот бичих боломжгүй байв. Ердийн сарын хураамжаар (55,000) хуваагдвал автоматаар 5 мөр болгоно;
    // дарга айлын тоо, хэсгийн дүнг өөрчилж болно. Хэсэг бүр өөрийн тоот, түлхүүртэй (ref~k).
    // Ердийн сарын дүн: нэхэмжлэхийн хамгийн түгээмэл дүн (ICTown 55,000 — айлд monthly_fee бичигдээгүй),
    // нэхэмжлэхгүй бол айлын / СӨХ-ийн тариф.
    const feeCount = new Map<number, number>();
    for (const x of invRows) { const f = Number(x.amount) || 0; if (f > 0) feeCount.set(f, (feeCount.get(f) || 0) + 1); }
    if (!feeCount.size) for (const r of residents) {
      const f = Number(r.monthly_fee ?? orgFee) || 0;
      if (f > 0) feeCount.set(f, (feeCount.get(f) || 0) + 1);
    }
    const typicalFee = [...feeCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
    const POS_RE = /сеттлемент\s*хаав|settlement/i;
    const partKey = (row: number, k: number) => -(row * 1000 + k);
    type Virt = { i: number; rowNo: number; label: string; amount: number; split: ParsedRow['split'] };
    const virt: Virt[] = [];
    for (let i = headerRow + 1; i < rawRows.length; i++) {
      const row = rawRows[i];
      const total = num(row[mapping.amount]);
      if (total <= 0) continue;
      const src = i + 1;
      const memo0 = mapping.memo >= 0 ? String(row[mapping.memo] ?? '') : '';
      const isPos = POS_RE.test(memo0);
      const auto = isPos && typicalFee > 0 && total % typicalFee === 0 && total / typicalFee >= 2 && total / typicalFee <= 40
        ? total / typicalFee : 1;
      const n = Math.max(1, Math.min(40, splitN[src] ?? auto));
      if (n === 1) { virt.push({ i, rowNo: src, label: String(src), amount: total, split: null }); continue; }
      const even = total % n === 0 ? total / n : Math.floor(total / n);
      const amts = Array.from({ length: n }, (_, k) => {
        const set = partAmt[partKey(src, k + 1)];
        if (set !== undefined) return num(set);
        return k === n - 1 ? total - even * (n - 1) : even;
      });
      const sum = amts.reduce((a, b) => a + b, 0);
      for (let k = 1; k <= n; k++) {
        virt.push({ i, rowNo: partKey(src, k), label: `${src}.${k}`, amount: amts[k - 1],
          split: { srcRow: src, part: k, n, total, sum, isPos } });
      }
    }

    for (const v of virt) {
      const i = v.i;
      const row = rawRows[i];
      const amount = v.amount;
      const rowNo = v.rowNo;
      if (v.split && amount <= 0) {
        out.push({
          rowNo, label: v.label, code: '', amount, paidAt: null, memo: '', payer: '', externalRef: '',
          resident: null, matchedBy: null, candidates: [], duplicate: false,
          reason: 'Хэсгийн дүнг бичнэ үү', bankCode: null, incomeCat: null, priorDup: false, split: v.split, isPos: false,
          priorIdx: null, suspect: false, fileDup: false,
        });
        continue;
      }

      const code = mapping.code >= 0 ? String(row[mapping.code] ?? '').trim() : '';
      const memo = mapping.memo >= 0 ? String(row[mapping.memo] ?? '').trim() : '';
      const payer = mapping.payer >= 0 ? String(row[mapping.payer] ?? '').trim() : '';
      const paidAt = mapping.date >= 0 ? parseDate(row[mapping.date]) : null;
      // Хуулгын доод талын «нийт орлого» мөр — огноо, утга, код аль нь ч алга. Гүйлгээ биш.
      if (mapping.date >= 0 && !paidAt && !memo && !code) continue;
      const fix = (fixes[rowNo] || '').trim();

      let resident: Resident | null = null;
      let matchedBy: ParsedRow['matchedBy'] = null;
      let candidates: Resident[] = [];
      let invalid = false;

      if (fix) {
        // Даргын засвар банкны утгаас давамгайлна
        const h = matchText(fix);
        resident = h.resident;
        candidates = h.candidates;
        if (resident) matchedBy = 'manual';
      } else if (!v.split) {
        // Тулгах дараалал: хэрэглэгчийн код → тоот → гүйлгээний утган дахь тоо
        const bc = matchBankCode(`${code} ${memo}`);
        if (bc?.resident) { resident = bc.resident; matchedBy = 'code'; }
        else if (bc?.candidates.length) candidates = bc.candidates;
        if (code && !resident) {
          const list = byApt.get(code) || [];
          const unit = findUnit(code);
          if (byCode.has(code)) { resident = byCode.get(code)!; matchedBy = 'code'; }
          else if (unit) { resident = unit; matchedBy = 'apartment'; }
          else if (list.length === 1) { resident = list[0]; matchedBy = 'apartment'; }
          else if (list.length > 1) candidates = list;
        }
        if (!resident) {
          let h = matchText(scheme ? memo : `${memo} ${payer}`);
          if (scheme && !h.resident && !h.candidates.length && code) {
            const hc = matchText(code);
            h = hc.resident || hc.candidates.length ? hc : { ...h, invalid: h.invalid || hc.invalid };
          }
          if (h.resident) { resident = h.resident; matchedBy = 'memo'; candidates = []; }
          else {
            if (h.candidates.length) candidates = h.candidates;
            invalid = h.invalid;
          }
        }
      }
      // Илгээгчийн данс / нэр (QR-аар төлсөн «QPAY … КЮ-ПЕЙ ДАНС» гэх мэт тоотгүй гүйлгээ).
      // Даргын засвар, хуваалт, утгаас танигдсан айлыг ХЭЗЭЭ Ч дарахгүй.
      let payerHint = '';
      if (!resident && !fix && !v.split) {
        const pk = payerKey(payer);
        const link = pk ? payerLinks.get(pk.key) : undefined;
        const linked = link && !link.ambiguous ? residentById.get(link.resident_id) : undefined;
        const unitOf = (r: Resident) => [r.building, r.apartment].filter(Boolean).join(' ');
        if (linked && pk!.kind === 'acc' && (!candidates.length || candidates.some(c => c.id === linked.id))) {
          // Данс нь өмнө нь зөвхөн энэ айлд оноогдсон — автоматаар (утганд олон байрын тоот байвал тэдгээрийн нэг бол)
          resident = linked; matchedBy = 'payer'; candidates = [];
        } else if (linked && !candidates.length) {
          candidates = [linked];
          payerHint = `Энэ илгээгчээс өмнө ${unitOf(linked)} айлд бүртгэсэн — шалгаад сонгоно уу`;
        } else if (!candidates.length) {
          const hits = new Map<number, Resident>();
          for (const w of payerNameWords(payer)) for (const r of byNameWord.get(w) || []) hits.set(r.id, r);
          if (hits.size >= 1 && hits.size <= 3) {
            candidates = [...hits.values()];
            payerHint = `Илгээгчийн нэр ${candidates.map(r => `${unitOf(r)} (${r.name})`).join(', ')}-тэй таарч байна — шалгаад сонгоно уу`;
          }
        }
      }
      // Давхцсан тоотыг админ гараар сонгосон бол
      if (!resident && candidates.length && picks[rowNo]) {
        resident = candidates.find(r => r.id === picks[rowNo]) || null;
        if (resident) matchedBy = 'manual';
      }

      const refCell = mapping.ref >= 0 ? String(row[mapping.ref] ?? '').trim() : '';
      let externalRef = refCell
        ? `bank:${refCell}`
        : `bank:${(paidAt || '').slice(0, 10)}:${amount}:${code || memo.slice(0, 20) || i}`;
      // Нэг файлд ижил түлхүүр давтагдвал (ижил өдөр, дүн, утга — «СӨХ төлбөр» 55,000₮)
      // өмнө нь бүх файл unique алдаагаар унадаг байв. Банкны дугаартай бол жинхэнэ давхар мөр;
      // дугааргүй бол өөр гүйлгээ тул дарааллын дугаар залгана (дахин оруулахад ижилхэн гарна).
      // Хуваасан хэсгүүд нэг эх мөртэй — эхний хэсэг дээр л тоолно
      const firstOfRow = !v.split || v.split.part === 1;
      const seen = (seenRefs.get(externalRef) || 0) - (firstOfRow ? 0 : 1);
      if (firstOfRow) seenRefs.set(externalRef, seen + 1);
      const fileDuplicate = !!refCell && seen > 0;
      if (!refCell && seen > 0) externalRef = `${externalRef}#${seen + 1}`;
      const codeDup = txnCodes(`${refCell} ${code} ${memo}`).some(c => existingCodes.has(c));
      let duplicate: boolean;
      if (v.split) {
        // Өмнө хэсэгчлэн оруулсан бол хэсэг бүрийг өөрийн түлхүүрээр; бүтнээр нь (гараар/скриптээр)
        // оруулсан бол гүйлгээний кодоор бүх хэсгийг «өмнө орсон» гэнэ.
        const base = externalRef;
        externalRef = `${base}~${v.split.part}`;
        duplicate = fileDuplicate || existingRefs.has(externalRef) || (codeDup && !existingRefs.has(`split:${base}`));
      } else {
        duplicate = fileDuplicate || existingRefs.has(externalRef) || codeDup;
      }

      // Банкны кодгүйгээр аль хэдийн бүртгэгдсэн ижил айл, ижил дүн (гүйлгээнээс 3 хоног өмнө — 20 хоног хойш)
      let priorDup = false;
      let priorNote = '';
      let priorIdx: number | null = null;
      if (!duplicate && resident && !forceNew.has(rowNo)) {
        const d = dayNum(localDay(paidAt || new Date().toISOString()));
        let best = -1;
        for (let k = 0; k < priorPays.length; k++) {
          const g = priorPays[k];
          if (usedPrior.has(k) || g.resident_id !== resident.id || Math.abs(g.amount - amount) >= 0.5) continue;
          const diff = dayNum(g.day) - d;
          if (diff < -3 || diff > 20) continue;
          if (best < 0 || Math.abs(diff) < Math.abs(dayNum(priorPays[best].day) - d)) best = k;
        }
        if (best >= 0) {
          usedPrior.add(best);
          priorIdx = best;
          duplicate = true;
          priorDup = true;
          priorNote = `Аль хэдийн бүртгэгдсэн (${priorPays[best].label}, ${priorPays[best].day}) — дахин оруулахгүй`;
        }
      }

      // Шалтгаан — даргад ойлгомжтой, товч. Гүйлгээний код (QPAY…, SX…) нь тоот биш.
      const rowCode = codeIn(`${code} ${memo}`);
      const rowDec = decodeBankCode(rowCode);
      const memoHasDigits = /\d/.test(memo.replace(/\b(?:SX|XB)\d{6,}\b|QPAY\s*\d{9,}/gi, ''));
      let reason = '';
      if (fileDuplicate) reason = 'Энэ файлд давхар орсон гүйлгээ (ижил гүйлгээний дугаартай)';
      else if (priorDup) reason = priorNote;
      else if (duplicate) reason = 'Өмнө бүртгэгдсэн — дахин оруулахгүй';
      else if (rowErrors[rowNo]) reason = rowErrors[rowNo];
      else if (v.split && Math.abs(v.split.sum - v.split.total) >= 0.5) {
        reason = `Хэсгүүдийн нийлбэр ${v.split.sum.toLocaleString()}₮ ≠ гүйлгээний ${v.split.total.toLocaleString()}₮ — дүнгээ засна уу`;
      } else if (!resident) {
        if (v.split && !fix) {
          reason = `${v.split.isPos ? 'ПОС картын' : 'Нийлбэр'} гүйлгээний ${v.split.part}/${v.split.n}-р айл — байр тоотыг бичнэ үү`;
        } else if (!v.split && POS_RE.test(memo) && !fix) {
          reason = 'ПОС картын нэгтгэл (хэд хэдэн айлын карт нэг дүнгээр) — «✂ айлуудад хуваах» дарна уу';
        } else if (fix) {
          reason = candidates.length
            ? `«${fix}» тоот олон байр/блокт байна — айлаа сонгоно уу`
            : `«${fix}» гэсэн байр/тоот бүртгэлд олдсонгүй`;
        } else if (payerHint) {
          reason = payerHint;
        } else if (/зогсоол|гараж|граж|garaj|graj|garage|parking|түрээс/i.test(memo)) {
          reason = `Зогсоол / гараж / түрээсийн төлбөр бололтой (СӨХ-ийн хураамж биш байж магадгүй) — айл бол байр, тоотыг бичнэ үү`;
        } else if (candidates.length) {
          reason = candidates.length > 1
            ? `${candidates[0].apartment} тоот ${candidates.length} байр/блокт байна — айлаа сонгоно уу`
            : 'Байр нь тодорхойгүй — шалгаад сонгоно уу';
        } else if (rowDec) {
          reason = `Банкны код: байр ${rowDec.bair}, корпус ${rowDec.korpus}, тоот ${rowDec.haalga} — бүртгэлд олдсонгүй, байр тоотыг бичнэ үү`;
        } else if (!memo && !code) {
          reason = 'Гүйлгээний утга хоосон (QPay, карт эсвэл өөр сувгаар) — байр, тоотыг бичнэ үү';
        } else if (!code && !memoHasDigits) {
          reason = 'Утгад байр, тоот алга (QPay эсвэл өөр сувгийн гүйлгээ) — байр, тоотыг бичнэ үү';
        } else if (invalid) {
          reason = 'Утган дахь байр/тоот буруу (ийм тоот бүртгэлд алга) — засна уу';
        } else if (code && !memoHasDigits) {
          reason = `Хэрэглэгчийн код «${code}» бүртгэлд алга — байр, тоотыг бичнэ үү`;
        } else {
          reason = 'Утган дахь байр/тоот танигдсангүй — засна уу';
        }
      }

      out.push({
        rowNo, code, amount, paidAt, memo, payer, externalRef,
        resident, matchedBy, candidates, duplicate, reason, bankCode: rowCode,
        // Зогсоол, түрээс гэх мэт утгатай бол автоматаар санал болгоно; дарга сольж/болиулж болно
        incomeCat: resident || v.split ? null : (otherInc[rowNo] !== undefined ? (otherInc[rowNo] || null) : guessIncomeCategory(memo)),
        priorDup, priorIdx, suspect: false, fileDup: fileDuplicate, label: v.label, split: v.split, isPos: !v.split && POS_RE.test(memo),
      });
    }

    // Ижил мөнгө өөр байрны айлд эсвэл өөр дүнгээр аль хэдийн бүртгэгдсэн үү (ICTown 2026-12-30 аудит).
    // Ижил айл + ижил дүнгээр тулгагдсаныг (usedPrior) хассаны дараа л шалгана.
    // Айл нь тодорхойгүй мөрийг тоот (олон байрны нэг) болон илгээгчийн нэрээр мөн тулгаж асууна.
    const describe = (g: PriorPay, owner: Resident) =>
      `${[owner.building, owner.apartment].filter(Boolean).join(' ')} айлд ${g.amount.toLocaleString()}₮ (${g.label}, ${g.day})`;
    for (const p of out) {
      const idx = p.duplicate || !samePay[p.rowNo] ? -1 : priorPays.findIndex(g => g.key === samePay[p.rowNo]);
      const owner = idx >= 0 ? residentById.get(priorPays[idx].resident_id) : undefined;
      if (!owner) continue;
      // Илгээгчийг буруу айлд суралцахгүйн тулд жинхэнэ айлыг нь тавина
      p.resident = owner;
      p.duplicate = true;
      p.priorDup = true;
      p.priorIdx = idx;
      p.reason = `Аль хэдийн бүртгэгдсэн: ${describe(priorPays[idx], owner)} — дахин оруулахгүй`;
      if (Math.abs(priorPays[idx].amount - p.amount) < 0.5) usedPrior.add(idx);
    }
    const checkRows: CheckRow[] = out.flatMap(p => p.duplicate || p.incomeCat || p.amount <= 0 || forceNew.has(p.rowNo)
      || (!p.resident && (p.isPos || p.split)) ? [] : [{
        key: p.rowNo, residentId: p.resident?.id ?? -1, name: p.resident?.name ?? '',
        apartment: p.resident?.apartment ?? p.candidates[0]?.apartment ?? '',
        payer: p.payer, amount: p.amount, day: localDay(p.paidAt || new Date().toISOString()),
      }]);
    const suspects = findSuspects(checkRows, priorPays.flatMap((g, index) => {
      const r = residentById.get(g.resident_id);
      return r && !usedPrior.has(index)
        ? [{ index, residentId: r.id, apartment: r.apartment, name: r.name, amount: g.amount, day: g.day }] : [];
    }));
    for (const p of out) {
      const s = suspects.get(p.rowNo);
      if (!s) continue;
      const g = priorPays[s.priorIndex];
      p.priorIdx = s.priorIndex;
      p.suspect = true;
      if (!rowErrors[p.rowNo]) p.reason = `Давхардал байж магадгүй: ${describe(g, residentById.get(g.resident_id)!)} бүртгэгдсэн байна. Энэ мөнгө мөн үү?`;
    }
    return out;
  })();

  // Хуваалтын нийлбэр гүйлгээний дүнтэй тэнцэхгүй бол аль ч хэсгийг бүртгэхгүй
  const splitBad = (p: ParsedRow) => !!p.split && Math.abs(p.split.sum - p.split.total) >= 0.5;
  const matched = parsed.filter(p => p.resident && !p.duplicate && !p.suspect && !splitBad(p));
  // Бусад орлого (зогсоол, түрээс…) — айлд биш, СӨХ-ийн орлогод (budget_items type='income')
  const otherIncomeRows = parsed.filter(p => !p.resident && !p.duplicate && p.incomeCat);
  const unmatched = parsed.filter(p => !p.duplicate && ((!p.resident && !p.incomeCat) || p.suspect || splitBad(p)));
  const duplicates = parsed.filter(p => p.duplicate);
  const matchedTotal = matched.reduce((s, p) => s + p.amount, 0);
  const problemRows = parsed.filter(p => !p.duplicate && ((!p.resident && !p.incomeCat) || p.suspect || splitBad(p) || rowErrors[p.rowNo]));

  // Банктай тулгах: хуулгын хугацаанд банк ↔ апп
  const recon = reconcile(
    parsed.filter(p => !p.fileDup).map(p => ({ day: p.paidAt ? localDay(p.paidAt) : null, amount: p.amount })), appByDay);
  const reconAfter = recon ? recon.diff + matchedTotal + otherIncomeRows.reduce((s, p) => s + p.amount, 0) : 0;
  // Апп-д бүртгэсэн ч энэ хуулгад таарах гүйлгээ нь олдоогүй кодгүй төлбөрүүд
  const seenPriors = new Set(parsed.map(p => p.priorIdx));
  const unbacked = recon ? priorPays.filter((g, i) => !seenPriors.has(i) && g.day >= recon.from && g.day <= recon.to) : [];
  const unitLabel = (id: number) => {
    const r = residents.find(x => x.id === id);
    return r ? [r.building, r.apartment].filter(Boolean).join(' ') : '';
  };
  const clearChoice = (rowNo: number) => {
    setForceNew(s => { const n = new Set(s); n.delete(rowNo); return n; });
    setSamePay(s => { const n = { ...s }; delete n[rowNo]; return n; });
  };

  const setFix = (rowNo: number, text: string) => {
    setFixes(s => ({ ...s, [rowNo]: text }));
    clearChoice(rowNo); // айл солигдвол давхардлыг дахин шалгана
    setPicks(s => { const n = { ...s }; delete n[rowNo]; return n; });
    setRowErrors(s => { const n = { ...s }; delete n[rowNo]; return n; });
  };

  const downloadProblems = () => {
    const data = problemRows.map(p => ({
      'Мөр': p.label,
      'Огноо': p.paidAt ? localDay(p.paidAt) : '',
      'Дүн': p.amount,
      'Код': p.code,
      'Гүйлгээний утга': p.memo,
      'Илгээгч': p.payer,
      'Шалтгаан': p.reason,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), 'Бүртгэгдээгүй');
    XLSX.writeFile(wb, 'бүртгэгдээгүй-гүйлгээ.xlsx');
  };

  const applyImport = async () => {
    if (!matched.length && !otherIncomeRows.length) return;
    const otherTotal = otherIncomeRows.reduce((s, p) => s + p.amount, 0);
    if (!confirm(
      `${matched.length} гүйлгээ, нийт ${matchedTotal.toLocaleString()}₮ айлуудад бүртгэгдэнэ.\n` +
      (otherIncomeRows.length ? `${otherIncomeRows.length} гүйлгээ (${otherTotal.toLocaleString()}₮) СӨХ-ийн бусад орлогод (зогсоол, түрээс…) орно.\n` : '') +
      (unmatched.length ? `${unmatched.length} мөр айл нь тодорхойгүй эсвэл давхардсан байж болзошгүй тул алгасна (засаад дараа нь оруулж болно).\n` : '') +
      `\nТухайн айлуудын өр энэ дүнгээр хасагдана. Үргэлжлүүлэх үү?`
    )) return;

    setApplying(true);
    setError('');

    // Сервер нээлттэй нэхэмжлэхүүдийг ХУУЧНААС нь хаана (өмнө нь payments-д шууд нэмж, нэхэмжлэх
    // «төлөөгүй» хэвээр үлддэг байв). Өрийг ч сервер хасна. Vercel-ийн хугацаанд багтаахаар хэсэглэнэ.
    const ok: ParsedRow[] = [];
    const errs: Record<number, string> = {};
    const residentsHit = new Set<number>();
    let debtFailed = 0;
    const CHUNK = 15;
    for (let i = 0; i < matched.length; i += CHUNK) {
      const chunk = matched.slice(i, i + CHUNK);
      try {
        const res = await fetch('/api/admin/payments/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rows: chunk.map(p => ({
              key: p.rowNo, resident_id: p.resident!.id, amount: p.amount, paid_at: p.paidAt,
              external_ref: p.externalRef,
              payer: p.split ? null : p.payer || null,
              description: p.split
                ? `${p.memo} (${p.split.isPos ? 'ПОС' : 'хуваалт'} ${p.split.part}/${p.split.n})`
                : p.memo || (p.matchedBy === 'manual' ? `Банкны хуулга (гараар: ${fixes[p.rowNo] || 'сонгосон'})`
                  : p.matchedBy === 'payer' ? `Банкны хуулга (илгээгч: ${p.payer})` : 'Банкны и-биллинг'),
            })),
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !Array.isArray(j.results)) {
          for (const p of chunk) errs[p.rowNo] = `Бүртгэхэд алдаа: ${j.error || res.status}`;
          continue;
        }
        debtFailed += Number(j.debtFailed) || 0;
        const byKey = new Map<number, { ok: boolean; error?: string }>(
          (j.results as { key: number; ok: boolean; error?: string }[]).map(r => [r.key, r]));
        for (const p of chunk) {
          const r = byKey.get(p.rowNo);
          if (r?.ok) { ok.push(p); residentsHit.add(p.resident!.id); }
          else errs[p.rowNo] = r?.error || 'Бүртгэгдсэнгүй';
        }
      } catch {
        for (const p of chunk) errs[p.rowNo] = 'Сүлжээний алдаа — дахин оролдоно уу';
      }
    }

    // Банкны кодыг айлд нь хадгална (кодгүй эсвэл тоотоор түр бөглөсөн бол) — дараагийн хуулгад шууд
    // танигдаж, банк руу илгээх нэхэмжлэх ч зөв кодтой гарна. Нэг код хоёр айлд очихгүй.
    const taken = new Set(residents.map(r => String(r.bank_customer_code || '').trim()).filter(c => /^\d{16}$/.test(c)));
    const learn = new Map<number, string>();
    for (const p of ok) {
      const c = p.bankCode;
      const r = p.resident!;
      if (!c || taken.has(c) || /^\d{16}$/.test(String(r.bank_customer_code || '').trim()) || learn.has(r.id)) continue;
      learn.set(r.id, c);
      taken.add(c);
    }
    for (const [id, c] of learn) {
      await adminFrom('residents').update({ bank_customer_code: c }).eq('id', id);
    }

    // «Өмнө бүртгэгдсэн» мөрүүдийн илгээгчийг ч суралцана — хуучин хуулгыг дахин оруулахад
    // QR-аар төлдөг айлуудын данс танигдаж эхэлнэ. (Шинээр бүртгэснийг сервер өөрөө суралцсан.)
    const learnDup = parsed.filter(p => p.duplicate && p.resident && !p.split && p.payer)
      .map(p => ({ payer: p.payer, resident_id: p.resident!.id }));
    if (learnDup.length) {
      await fetch('/api/admin/payer-links', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: learnDup }),
      }).catch(() => {});
    }

    // Бусад орлого → budget_items (type='income'). external_ref нь төлбөрийнхтэй ижил хэлбэр тул
    // дахин оруулахад «өмнө бүртгэгдсэн» гэж танигдана.
    let incOk = 0;
    if (otherIncomeRows.length) {
      const sokhId = await getAdminSokhId();
      const recI = (p: ParsedRow) => {
        const day = localDay(p.paidAt || new Date().toISOString());
        const [y, m] = day.split('-').map(Number);
        return {
          sokh_id: sokhId, type: 'income', category: p.incomeCat,
          name: (p.memo || getIncomeLabel(p.incomeCat!)).slice(0, 200), description: p.memo || null,
          amount: p.amount, year: y, month: m, paid_on: day,
          external_ref: p.externalRef, source: 'bank_statement', counterparty: p.payer || null,
        };
      };
      const { error: iErr } = await adminFrom('budget_items').insert(otherIncomeRows.map(recI));
      if (!iErr) incOk = otherIncomeRows.length;
      else for (const p of otherIncomeRows) {
        const { error } = await adminFrom('budget_items').insert(recI(p));
        if (!error) incOk++;
        else errs[p.rowNo] = /duplicate|unique|23505/i.test(error) ? 'Өмнө бүртгэгдсэн (давхардал)' : `Бусад орлого бүртгэхэд алдаа: ${error.slice(0, 100)}`;
      }
    }

    const okTotal = ok.reduce((s, p) => s + p.amount, 0);
    const left = unmatched.length + Object.keys(errs).length;
    setRowErrors(errs);
    setApplying(false);
    setResult(
      `✅ ${ok.length} гүйлгээ бүртгэгдэж, ${residentsHit.size} айлын өр, нэхэмжлэх шинэчлэгдлээ (${okTotal.toLocaleString()}₮).` +
      (learn.size ? ` ${learn.size} айлд банкны код хадгалагдлаа.` : '') +
      (incOk ? ` ${incOk} гүйлгээ бусад орлогод (зогсоол, түрээс…) орлоо.` : '') +
      (left ? ` ⚠️ ${left} мөр бүртгэгдсэнгүй — доорх «Асуудалтай» мөрүүдийн шалтгааныг харж, ард нь засаад дахин бүртгэнэ үү.` : '') +
      (debtFailed ? ` ⚠️ ${debtFailed} айлын өр шинэчлэгдсэнгүй — Оршин суугчид хэсгээс шалгана уу.` : '')
    );
    // Хуулгыг дэлгэцээс АРИЛГАХГҮЙ — доор нь зарлагын хэсэг байгаа. (Өмнө нь асуудалгүй бол
    // setRawRows([]) хийж, дарга зарлагаа оруулж чадахгүй үлддэг байв.) Орсон мөрүүд «өмнө оруулсан» болно.
    if (left) setView('problem');
    await load();
  };

  if (loading) return <div className="p-6 text-gray-400">Ачаалж байна...</div>;

  const headerCells = rawRows[headerRow] || [];

  return (
    <div className="p-6 max-w-5xl">
      <h1 className="text-2xl font-bold mb-1">📄 И-биллинг</h1>
      <p className="text-sm text-gray-500 mb-6">
        Сар бүрийн нэхэмжлэхийг банк руу өгөх файл болгон гаргаж, банкнаас ирсэн төлөлтийн
        тайланг оруулахад төлбөр автоматаар бүртгэгдэж, өр хасагдана.
      </p>

      <div className="flex gap-1 mb-6 bg-gray-100 rounded-xl p-1 max-w-md">
        {([['export', '📤 Нэхэмжлэх гаргах'], ['import', '📥 Төлөлт оруулах']] as const).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`flex-1 py-2.5 rounded-lg text-sm font-medium transition ${tab === k ? 'bg-white shadow' : 'text-gray-500'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ========== ЭКСПОРТ ========== */}
      {tab === 'export' && (
        <div className="bg-white border rounded-xl p-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            <Field label="Он">
              <input type="number" value={year} onChange={e => setYear(Number(e.target.value))}
                className="w-full border rounded-lg px-3 py-2 text-sm" />
            </Field>
            <Field label="Сар">
              <select value={month} onChange={e => setMonth(Number(e.target.value))}
                className="w-full border rounded-lg px-3 py-2 text-sm">
                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => <option key={m} value={m}>{m}-р сар</option>)}
              </select>
            </Field>
          </div>

          <div className="space-y-2 mb-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={includeDebt} onChange={e => setIncludeDebt(e.target.checked)} className="w-4 h-4" />
              Өмнөх өрийг нэхэмжлэх дүнд нэмэх
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={skipZero} onChange={e => setSkipZero(e.target.checked)} className="w-4 h-4" />
              Дүн нь 0 байгаа айлыг оруулахгүй
            </label>
          </div>

          <div className="bg-gray-50 rounded-xl p-4 mb-4 flex items-center gap-6">
            <div>
              <p className="text-xs text-gray-500">Нэхэмжлэх айл</p>
              <p className="text-xl font-bold">{exportRows.length}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Нийт дүн</p>
              <p className="text-xl font-bold">{exportTotal.toLocaleString()}₮</p>
            </div>
          </div>

          <button
            onClick={downloadInvoices}
            disabled={exportRows.length === 0}
            className="px-5 py-2.5 bg-blue-600 text-white rounded-lg text-sm font-medium disabled:opacity-50"
          >
            📥 Excel татах
          </button>

          {missingCode > 0 && (
            <p className="mt-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              ⚠️ {missingCode} айлд банкны хэрэглэгчийн дугаар алга. Тэднийг банк таних
              боломжгүй тул төлбөр нь бүртгэгдэхгүй. Оршин суугчид хэсгээс дугаарыг нь оруулна уу.
            </p>
          )}

          <div className="mt-5 pt-4 border-t text-xs text-gray-500 leading-relaxed space-y-1">
            <p className="font-medium text-gray-600">Файлын багана</p>
            <p>Хэрэглэгчийн № · Хороо · Байр · Корпус · Хаалга · Өрх · Нэх/Он · Нэх/Сар · Харилцагчийн нэр · Нэхэмжилсэн дүн</p>
            <p>
              Энэ нь <b>Төрийн банкны и-биллингийн файлтай яг ижил</b> бүтэц — багананы нэр,
              дараалал хүртэл адилхан. Татаад шууд банк руу өгнө.
            </p>
            <p>
              Хороо, байр, корпус, тоот нь хэрэглэгчийн дугаараас автоматаар гарна
              (жишээ нь <b>2005180067301010</b> = 18-р хороо, 67-р байр, 3-р корпус, 101 тоот).
            </p>
          </div>
        </div>
      )}

      {/* ========== ИМПОРТ ========== */}
      {tab === 'import' && (
        <div className="space-y-4">
          <div className="bg-white border rounded-xl p-5">
            <p className="text-sm text-gray-600 mb-3">
              Банкнаас ирсэн төлөлтийн тайлан эсвэл дансны хуулгыг оруулна уу — Excel, CSV, PDF, эсвэл зураг
              (хуулгын хуудас бүрийн зургийг зэрэг сонгож болно).
              Орлогыг хэрэглэгчийн код, тоот, гүйлгээний утган дахь тоотоор айлтай тулгана;
              зарлагыг ангиллаар нь зардлын бүртгэлд оруулна.
            </p>
            <input ref={fileRef} type="file" multiple accept={STATEMENT_ACCEPT} onChange={handleFile} className="hidden" />
            <button onClick={() => fileRef.current?.click()} disabled={!!reading}
              className="px-5 py-2.5 bg-blue-600 text-white rounded-lg text-sm font-medium disabled:opacity-60">
              {reading || 'Файл сонгох'}
            </button>
            <p className="text-xs text-gray-400 mt-2">
              Хамгийн найдвартай нь банкнаас татсан Excel эсвэл PDF. Зураг нь тод, эгц, бүх багана (үлдэгдэл хүртэл) багтсан байх ёстой.
            </p>
            {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
            {result && <p className="text-sm text-green-600 mt-3">{result}</p>}
          </div>

          {rawRows.length > 0 && ocrInfo && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-sm text-amber-900">
              <p className="font-semibold">⚠️ Зургаас уншсан хуулга — бүртгэхээс өмнө мөр бүрийг шалгана уу</p>
              <p className="mt-1 text-xs">
                Зургаас тоо, үсэг буруу уншигдаж болно. Дүн бүрийг үлдэгдлийн зөрүүгээр шалгасан.
                Гүйлгээний дугаар буруу уншигдаж болох тул <b>энэ хугацааны хуулгыг дараа нь Excel / PDF-ээр дахин оруулбал зарлага давхардаж болно</b> — нэг хугацааг нэг л хэлбэрээр оруулна уу.
              </p>
              {ocrInfo.warnings.length > 0 ? (
                <div className="mt-2">
                  <p className="text-xs font-semibold text-red-700">Шалгалтаар таараагүй {ocrInfo.warnings.length} мөр — хуулгатайгаа тулгана уу:</p>
                  <ul className="mt-1 text-xs list-disc pl-5 max-h-40 overflow-auto">
                    {ocrInfo.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              ) : (
                <p className="mt-2 text-xs text-green-700">✓ Бүх мөрийн дүн үлдэгдэлтэйгээ таарч байна.</p>
              )}
            </div>
          )}

          {rawRows.length > 0 && (
            <>
              {/* Багана тааруулах */}
              <div className="bg-white border rounded-xl p-5">
                <h3 className="font-semibold text-sm mb-1">Багана тааруулах</h3>
                <p className="text-xs text-gray-500 mb-4">
                  Автоматаар таньсан байдал. Буруу бол өөрчилнө үү — «Дүн» заавал сонгогдсон байх ёстой.
                </p>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-4">
                  <Field label="Толгой мөр">
                    <select
                      value={headerRow}
                      onChange={e => { const h = Number(e.target.value); setHeaderRow(h); setMapping(guessMapping(rawRows[h] || [])); }}
                      className="w-full border rounded-lg px-3 py-2 text-sm"
                    >
                      {rawRows.slice(0, HEADER_SCAN_ROWS).map((r, i) => (
                        <option key={i} value={i}>{i + 1}-р мөр: {r.slice(0, 4).map(c => String(c ?? '')).join(' | ').slice(0, 40)}</option>
                      ))}
                    </select>
                  </Field>
                  {(Object.keys(COLUMN_LABELS) as ColumnKey[]).map(key => (
                    <Field key={key} label={COLUMN_LABELS[key]} required={key === 'amount'}>
                      <select
                        value={mapping[key]}
                        onChange={e => setMapping({ ...mapping, [key]: Number(e.target.value) })}
                        className="w-full border rounded-lg px-3 py-2 text-sm"
                      >
                        <option value={-1}>— байхгүй —</option>
                        {headerCells.map((c, i) => (
                          <option key={i} value={i}>{String(c ?? '') || `${i + 1}-р багана`}</option>
                        ))}
                      </select>
                    </Field>
                  ))}
                </div>
              </div>

              {/* Урьдчилан харах */}
              <div className="bg-white border rounded-xl p-5">
                <div className="flex flex-wrap gap-6 mb-4">
                  <div>
                    <p className="text-xs text-gray-500">Бүртгэхэд бэлэн</p>
                    <p className="text-xl font-bold text-green-600">{matched.length}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500">Нийт дүн</p>
                    <p className="text-xl font-bold">{matchedTotal.toLocaleString()}₮</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500">Суваг</p>
                    <p className="text-xs mt-1 leading-5">
                      🏦 и-биллинг код <b>{matched.filter(p => p.matchedBy === 'code' && p.bankCode).length}</b><br />
                      шилжүүлэг · утгаас <b>{matched.filter(p => p.matchedBy === 'memo').length}</b>
                      {matched.some(p => p.matchedBy === 'payer') && <> · илгээгчээр <b>{matched.filter(p => p.matchedBy === 'payer').length}</b></>}
                      {matched.some(p => p.matchedBy === 'manual') && <> · гараар <b>{matched.filter(p => p.matchedBy === 'manual').length}</b></>}
                    </p>
                  </div>
                  {otherIncomeRows.length > 0 && (
                    <div>
                      <p className="text-xs text-gray-500">Бусад орлого</p>
                      <p className="text-xl font-bold text-green-700">{otherIncomeRows.length}</p>
                      <p className="text-[11px] text-gray-400">{otherIncomeRows.reduce((s, p) => s + p.amount, 0).toLocaleString()}₮ · зогсоол, түрээс…</p>
                    </div>
                  )}
                  <div>
                    <p className="text-xs text-gray-500">Асуудалтай</p>
                    <p className="text-xl font-bold text-amber-600">{problemRows.length}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500">Өмнө оруулсан</p>
                    <p className="text-xl font-bold text-gray-400">{duplicates.length}</p>
                  </div>
                </div>

                {recon && (
                  <div className={`text-xs rounded-lg px-3 py-2 mb-3 leading-relaxed border ${Math.abs(reconAfter) < 0.5 ? 'bg-green-50 border-green-200 text-green-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
                    <p className="font-semibold">Банктай тулгах ({recon.from} – {recon.to})</p>
                    <p>
                      Банк: <b>{recon.bank.toLocaleString()}₮</b> · Апп: <b>{recon.app.toLocaleString()}₮</b> · Зөрүү: <b>{recon.diff.toLocaleString()}₮</b>
                    </p>
                    {reconAfter !== recon.diff && <p>Бэлэн мөрүүдийг бүртгэсний дараах зөрүү: <b>{reconAfter.toLocaleString()}₮</b></p>}
                    <p>
                      {Math.abs(reconAfter) < 0.5 ? '✓ Банктай таарна.' : reconAfter > 0
                        ? 'Апп-д банкнаас илүү орлого байна: давхардсан, эсвэл банкинд ороогүй (бэлэн, QPay, өөр данс) төлбөр бий.'
                        : 'Банкны зарим орлого апп-д бүртгэгдээгүй — доорх асуудалтай мөрүүдийг шийднэ үү.'}
                    </p>
                    {unbacked.length > 0 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer">
                          Хуулгад гүйлгээ нь олдоогүй {unbacked.length} төлбөр ({unbacked.reduce((s, g) => s + g.amount, 0).toLocaleString()}₮) — {unmatched.length ? 'эхлээд асуудалтай мөрүүдийг шийднэ үү' : 'мөнгө орсон эсэхийг шалгаарай'}
                        </summary>
                        <ul className="mt-1 pl-4 list-disc max-h-40 overflow-auto">
                          {unbacked.map((g, i) => (
                            <li key={i}>{unitLabel(g.resident_id)} — {g.amount.toLocaleString()}₮, {g.day}, {g.label} бүртгэсэн</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                )}

                {problemRows.length > 0 && (
                  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 leading-relaxed">
                    Шар мөрүүд айл нь тодорхойгүй эсвэл давхардсан байж болзошгүй тул <b>бүртгэгдэхгүй</b>, бусад нь бүртгэгдэнэ. Мөр бүрийн ард
                    шалтгаан бичигдсэн. QPay эсвэл утгагүй гүйлгээ бол тэр мөрний ард <b>байр, тоотыг</b> бичээрэй
                    (жнь <b>{scheme ? '2-1 602' : '602'}</b>), тэгвэл ногоон болж бүртгэгдэнэ.
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 mb-3">
                  {([['all', `Бүгд (${parsed.length})`], ['problem', `Асуудалтай (${problemRows.length})`]] as const).map(([k, label]) => (
                    <button key={k} onClick={() => setView(k)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${view === k ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600'}`}>
                      {label}
                    </button>
                  ))}
                  {problemRows.length > 0 && (
                    <button onClick={downloadProblems} className="ml-auto px-3 py-1.5 rounded-lg text-xs border text-gray-600">
                      📥 Асуудалтай мөрүүдийг Excel-ээр татах
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto max-h-[32rem] overflow-y-auto border rounded-lg">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 sticky top-0 z-10">
                      <tr className="text-left text-xs text-gray-500">
                        <th className="px-3 py-2">Мөр</th>
                        <th className="px-3 py-2">Огноо</th>
                        <th className="px-3 py-2">Код</th>
                        <th className="px-3 py-2">Гүйлгээний утга</th>
                        <th className="px-3 py-2">Илгээгч</th>
                        <th className="px-3 py-2 text-right">Дүн</th>
                        <th className="px-3 py-2 min-w-[16rem]">Айл / засвар</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(view === 'problem' ? problemRows : parsed.slice(0, 500)).map(p => {
                        const err = rowErrors[p.rowNo];
                        const hasFix = fixes[p.rowNo] !== undefined;
                        const showEditor = !p.duplicate && (!p.resident || !!err || hasFix || editing.has(p.rowNo));
                        const asIncome = !p.duplicate && !p.resident && !!p.incomeCat && !err;
                        const bad = !p.duplicate && ((!p.resident && !p.incomeCat) || p.suspect || !!err || splitBad(p));
                        const src = p.split?.srcRow ?? p.rowNo;
                        return (
                          <tr key={p.rowNo} className={`border-t align-top ${p.duplicate ? 'bg-gray-50 text-gray-400' : asIncome ? 'bg-green-50' : bad ? 'bg-amber-50' : ''}`}>
                            <td className={`px-3 py-2 text-xs ${p.split ? 'text-blue-600 pl-5' : 'text-gray-400'}`}>{p.split ? `↳ ${p.label}` : p.label}</td>
                            <td className="px-3 py-2 text-xs text-gray-500 whitespace-nowrap">{p.paidAt ? localDay(p.paidAt) : '-'}</td>
                            <td className="px-3 py-2">{p.code || '-'}</td>
                            <td className="px-3 py-2 text-xs text-gray-500 max-w-xs break-words">{p.memo || <span className="text-amber-700">(хоосон)</span>}</td>
                            <td className="px-3 py-2 text-xs text-gray-500 max-w-[10rem] truncate">{p.payer || '-'}</td>
                            <td className="px-3 py-2 text-right font-medium whitespace-nowrap">
                              {p.split && !p.duplicate ? (
                                <input
                                  value={partAmt[p.rowNo] ?? String(p.amount)}
                                  onChange={e => setPartAmt(s => ({ ...s, [p.rowNo]: e.target.value }))}
                                  className="w-24 text-right text-sm border rounded px-1.5 py-0.5"
                                  inputMode="numeric" title="Энэ айлын төлсөн дүн"
                                />
                              ) : <>{p.amount.toLocaleString()}₮</>}
                              {p.split?.part === 1 && (
                                <p className="text-[10px] text-gray-400 mt-1">нийт {p.split.total.toLocaleString()}₮</p>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              {p.duplicate ? (
                                <div className="space-y-1">
                                  <span className="text-xs">{p.reason}</span>
                                  {p.priorDup && (
                                    <button onClick={() => { clearChoice(p.rowNo); setForceNew(s => new Set(s).add(p.rowNo)); }}
                                      className="block text-[11px] text-blue-600 hover:underline"
                                      title="Айл нэг сард хоёр удаа төлсөн гэх мэт — энэ гүйлгээ өөр мөнгө бол">
                                      Энэ өөр төлбөр — бүртгэх
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <div className="space-y-1">
                                  {p.split?.part === 1 && (
                                    <div className="flex items-center gap-1 text-[11px] text-blue-700">
                                      <span>{p.split.isPos ? 'ПОС' : 'Нийлбэр'} · айлын тоо:</span>
                                      <button onClick={() => setSplitN(s => ({ ...s, [src]: Math.max(1, p.split!.n - 1) }))}
                                        className="px-1.5 border rounded bg-white">−</button>
                                      <b>{p.split.n}</b>
                                      <button onClick={() => setSplitN(s => ({ ...s, [src]: Math.min(40, p.split!.n + 1) }))}
                                        className="px-1.5 border rounded bg-white">+</button>
                                      <button onClick={() => setSplitN(s => ({ ...s, [src]: 1 }))}
                                        className="ml-1 text-gray-400 hover:text-red-500">хуваахгүй</button>
                                    </div>
                                  )}
                                  {!p.split && !p.resident && !err && (
                                    <button onClick={() => setSplitN(s => ({ ...s, [src]: 2 }))}
                                      className={`text-[11px] ${p.isPos ? 'font-semibold text-blue-700' : 'text-gray-400 hover:text-blue-600'}`}
                                      title="Нэг гүйлгээнд хэд хэдэн айлын төлбөр орсон бол (ПОС, нийлж шилжүүлсэн)">
                                      ✂ айлуудад хуваах
                                    </button>
                                  )}
                                  {p.resident && (
                                    <div>
                                      <span className={err ? 'line-through text-gray-400' : ''}>
                                        {p.resident.name} <span className="text-gray-400">({[p.resident.building, p.resident.apartment].filter(Boolean).join(' ')})</span>
                                      </span>
                                      {p.matchedBy === 'code' && p.bankCode && (
                                        <span className="ml-1 text-[10px] px-1.5 rounded bg-emerald-50 text-emerald-700"
                                          title={`Төрийн банкны и-биллинг код ${p.bankCode}`}>🏦 и-биллинг код</span>
                                      )}
                                      {p.matchedBy === 'memo' && (
                                        <span className="ml-1 text-[10px] px-1.5 rounded bg-blue-50 text-blue-600"
                                          title="Өөр банк / сувгаар шилжүүлсэн — гүйлгээний утган дахь байр, тоотоор таньсан">шилжүүлэг · утгаас</span>
                                      )}
                                      {p.matchedBy === 'payer' && (
                                        <span className="ml-1 text-[10px] px-1.5 rounded bg-indigo-50 text-indigo-700"
                                          title="Утгад тоот алга — энэ данснаас ирсэн төлбөрийг өмнө нь энэ айлд бүртгэсэн тул илгээгчээр таньсан">илгээгчийн данс</span>
                                      )}
                                      {p.matchedBy === 'manual' && <span className="ml-1 text-[10px] text-purple-600">гараар</span>}
                                      {forceNew.has(p.rowNo) && (
                                        <button onClick={() => setForceNew(s => { const n = new Set(s); n.delete(p.rowNo); return n; })}
                                          className="ml-1 text-[10px] text-gray-400 hover:text-red-500"
                                          title="Өмнө бүртгэгдсэн төлбөрийн давхардал гэж үзэх">↩ давхардал</button>
                                      )}
                                      {!showEditor && (
                                        <button onClick={() => setEditing(s => new Set(s).add(p.rowNo))}
                                          className="ml-2 text-[11px] text-gray-400 hover:text-blue-600">✎ засах</button>
                                      )}
                                      {picks[p.rowNo] && !hasFix && (
                                        <button onClick={() => { clearChoice(p.rowNo); setPicks(s => { const n = { ...s }; delete n[p.rowNo]; return n; }); }}
                                          className="ml-1 text-[10px] text-gray-400 hover:text-red-500">✕ солих</button>
                                      )}
                                    </div>
                                  )}
                                  {asIncome ? (
                                    <p className="text-xs text-green-800">💵 СӨХ-ийн бусад орлогод бүртгэнэ — айлын төлбөр биш</p>
                                  ) : p.reason && <p className={`text-xs ${err ? 'text-red-600' : 'text-amber-800'}`}>⚠ {p.reason}</p>}
                                  {p.suspect && (
                                    <div className="flex flex-wrap gap-2">
                                      <button onClick={() => { clearChoice(p.rowNo); setSamePay(s => ({ ...s, [p.rowNo]: priorPays[p.priorIdx!].key })); }}
                                        className="text-[11px] px-2 py-0.5 rounded border border-amber-400 bg-white">Тийм — оруулахгүй</button>
                                      <button onClick={() => { clearChoice(p.rowNo); setForceNew(s => new Set(s).add(p.rowNo)); }}
                                        className="text-[11px] px-2 py-0.5 rounded border bg-white text-blue-700">{p.resident ? 'Үгүй, өөр төлбөр — бүртгэх' : 'Үгүй, өөр айлынх'}</button>
                                    </div>
                                  )}
                                  {!p.resident && !err && !p.split && (
                                    <select value={p.incomeCat || ''} onChange={e => setOtherInc(s => ({ ...s, [p.rowNo]: e.target.value }))}
                                      className={`text-xs border rounded px-1 py-0.5 bg-white max-w-[16rem] ${p.incomeCat ? 'border-green-400' : 'border-gray-300'}`}
                                      title="Айлын төлбөр биш бол СӨХ-ийн бусад орлого болгож бүртгэнэ">
                                      <option value="">— айлын төлбөр (тоот бичих) —</option>
                                      {INCOME_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
                                    </select>
                                  )}
                                  {showEditor && !asIncome && (
                                    <div className="flex items-center gap-1">
                                      <input
                                        value={fixes[p.rowNo] ?? ''}
                                        onChange={e => setFix(p.rowNo, e.target.value)}
                                        placeholder={scheme ? 'байр тоот, жнь 2-1 602' : 'тоот, жнь 602'}
                                        className="w-40 text-xs border border-amber-400 rounded px-2 py-1 bg-white"
                                      />
                                      {(hasFix || editing.has(p.rowNo)) && (
                                        <button
                                          onClick={() => {
                                            setFixes(s => { const n = { ...s }; delete n[p.rowNo]; return n; });
                                            setEditing(s => { const n = new Set(s); n.delete(p.rowNo); return n; });
                                          }}
                                          className="text-[11px] text-gray-400 hover:text-red-500" title="Засварыг болиулах">✕</button>
                                      )}
                                    </div>
                                  )}
                                  {!p.resident && p.candidates.length > 0 && (
                                    <select value="" onChange={e => setPicks(s => ({ ...s, [p.rowNo]: Number(e.target.value) }))}
                                      className="text-xs border border-amber-400 rounded px-1 py-0.5 bg-white max-w-[16rem]">
                                      <option value="">— айлаа сонгох —</option>
                                      {p.candidates.map(r => (
                                        <option key={r.id} value={r.id}>{[r.building, r.apartment].filter(Boolean).join(' ')} — {r.name}</option>
                                      ))}
                                    </select>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {view === 'all' && parsed.length > 500 && (
                  <p className="text-xs text-gray-400 mt-2">Эхний 500 мөрийг харуулав. Бүгд бүртгэгдэнэ. Асуудалтай мөрүүдийг бүгдийг нь «Асуудалтай» товчоор харна.</p>
                )}

                <div className="flex gap-2 mt-4">
                  <button onClick={() => setRawRows([])} className="px-4 py-2 border rounded-lg text-sm">Цуцлах</button>
                  <button
                    onClick={applyImport}
                    disabled={applying || (matched.length === 0 && otherIncomeRows.length === 0)}
                    className="px-5 py-2.5 bg-green-600 text-white rounded-lg text-sm font-medium disabled:opacity-50"
                  >
                    {applying ? 'Бүртгэж байна...' : `${matched.length + otherIncomeRows.length} гүйлгээг бүртгэх`}
                  </button>
                </div>
              </div>

              {/* Нэг хуулгын зарлага → зардлын бүртгэл (санхүүгийн/татварын тайлангийн суурь) */}
              <ExpenseImport rawRows={rawRows} headerRow={headerRow} dateCol={mapping.date}
                memoCol={mapping.memo} refCol={mapping.ref} amountCol={mapping.amount} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
