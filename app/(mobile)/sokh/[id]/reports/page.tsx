'use client';

// Оршин суугчийн «Сарын санхүүгийн тайлан» — «Санхүү», «Зарцуулалт» хоёр цэс хоёулаа энд ирнэ.
//
// - Бүх тоо /api/sokh-report-оос (сервер): айлын тоо зөвхөн баталгаажсан мөрөөр, орлого нь
//   бодитоор орсон төлбөр (таамаг биш).
// - Тухайн сарын тайлан тэр сарын СҮҮЛИЙН ӨДӨР (UB)-өөс л харагдана — түүнээс өмнө «хэзээ гарах» л.
// - Зөвхөн ангиллын нийлбэр. Гүйлгээ тус бүрийн тайлбар (ажилчдын нэр, регистр орсон байдаг) гарахгүй.

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/app/lib/auth-context';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '@/app/lib/finance/expense-categories';

const CAT: Record<string, { label: string; icon: string; color: string }> = {
  ...Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.value, { label: c.label, icon: c.icon, color: c.color }])),
  ...Object.fromEntries(INCOME_CATEGORIES.map((c) => [c.value, { label: c.label, icon: c.icon, color: c.color }])),
};
const cat = (c: string) => CAT[c] || CAT.other;
const MONTHS = ['1-р сар', '2-р сар', '3-р сар', '4-р сар', '5-р сар', '6-р сар', '7-р сар', '8-р сар', '9-р сар', '10-р сар', '11-р сар', '12-р сар'];
const fmt = (n: number) => `${Math.round(n).toLocaleString('mn-MN')}₮`;
const pubText = (iso: string) => { const [, m, d] = iso.split('-').map(Number); return `${m}-р сарын ${d}`; };

interface Report {
  published: boolean;
  publishOn?: string;
  latest: { year: number; month: number };
  orgName?: string;
  months?: number[];
  households?: number;
  billed?: number;
  invoiceCount?: number;
  paidCount?: number;
  collected?: number;
  otherIncome?: number;
  otherIncomeByCategory?: { category: string; amount: number }[];
  expense?: number;
  expenseByCategory?: { category: string; amount: number }[];
  series?: { month: number; income: number; expense: number }[];
  cashEnd?: number | null;
  /** Зардалд багтсан, хараахан олгоогүй цалин (СӨХ-ийн өглөг) */
  accruedUnpaid?: number;
}

export default function ResidentFinanceReport() {
  const params = useParams();
  const router = useRouter();
  const { profile } = useAuth();
  const [mode, setMode] = useState<'month' | 'year'>('month');
  const [period, setPeriod] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  });
  // Анх нээхэд энэ сар нийтлэгдээгүй бол сүүлийн нийтлэгдсэн сар руу нэг удаа шилжинэ
  const jumped = useRef(false);
  const [latest, setLatest] = useState<{ year: number; month: number } | null>(null);
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let off = false;
    const run = async () => {
      setLoading(true);
      setError('');
      const q = mode === 'year' ? `year=${period.year}` : `year=${period.year}&month=${period.month}`;
      try {
        const r = await fetch(`/api/sokh-report?sokhId=${params.id}&${q}`);
        const j = await r.json();
        if (off) return;
        if (!r.ok) { setError(j.error || 'Тайлан ачаалж чадсангүй'); setData(null); setLoading(false); return; }
        setLatest(j.latest);
        if (!jumped.current && !j.published && mode === 'month') { jumped.current = true; setPeriod(j.latest); return; }
        jumped.current = true;
        setData(j);
      } catch {
        if (!off) setError('Сервертэй холбогдож чадсангүй');
      }
      if (!off) setLoading(false);
    };
    run();
    return () => { off = true; };
  }, [params.id, mode, period]);

  const p = period;
  const atLatest = !!(p && latest && p.year * 12 + p.month >= latest.year * 12 + latest.month);
  const step = (d: number) => {
    if (!p) return;
    if (mode === 'year') { setPeriod({ year: p.year + d, month: p.month }); return; }
    const k = p.year * 12 + (p.month - 1) + d;
    setPeriod({ year: Math.floor(k / 12), month: (k % 12) + 1 });
  };

  const income = (data?.collected || 0) + (data?.otherIncome || 0);
  const expense = data?.expense || 0;
  const net = income - expense;
  const paidPct = data?.invoiceCount ? Math.round(((data.paidCount || 0) / data.invoiceCount) * 100) : null;
  const maxBar = Math.max(1, ...(data?.series || []).flatMap((s) => [s.income, s.expense]));

  return (
    <div className="min-h-screen bg-gray-50 pb-8">
      <div className="bg-cyan-700 text-white px-4 py-4">
        <button onClick={() => router.push(`/sokh/${params.id}`)} className="text-white/80 text-sm mb-1">← Буцах</button>
        <h1 className="text-lg font-bold">📊 Санхүүгийн тайлан</h1>
        {data?.orgName && <p className="text-xs text-white/70 mt-0.5">{data.orgName} — ил тод санхүү</p>}
        <div className="flex gap-1 mt-3 bg-white/15 rounded-lg p-0.5">
          {(['month', 'year'] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)}
              className={`flex-1 py-1.5 rounded-md text-xs font-semibold transition ${mode === m ? 'bg-white text-cyan-700' : 'text-white/80'}`}>
              {m === 'month' ? 'Сараар' : 'Жилээр'}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4 py-4 space-y-4">
        {/* Хугацаа сонгох */}
        <div className="flex items-center justify-between">
          <button onClick={() => step(-1)} className="w-10 h-10 bg-white rounded-xl border text-sm" aria-label="Өмнөх">←</button>
          <span className="font-bold">{p ? (mode === 'year' ? `${p.year} он` : `${p.year} · ${MONTHS[p.month - 1]}`) : '…'}</span>
          <button onClick={() => step(1)} disabled={mode === 'month' ? atLatest : !!(p && latest && p.year >= latest.year)}
            className="w-10 h-10 bg-white rounded-xl border text-sm disabled:opacity-30" aria-label="Дараах">→</button>
        </div>

        {loading ? (
          <p className="text-gray-400 text-center py-10">Ачаалж байна...</p>
        ) : error ? (
          <p className="text-red-500 text-center py-10 text-sm">{error}</p>
        ) : !data?.published ? (
          <div className="bg-white rounded-2xl p-6 text-center shadow-sm">
            <p className="text-4xl mb-2">📅</p>
            <p className="font-semibold text-gray-800">
              {mode === 'month' && p ? `${MONTHS[p.month - 1]}ын тайлан` : 'Тайлан'} хараахан гараагүй байна
            </p>
            {data?.publishOn && (
              <p className="text-sm text-gray-500 mt-1">
                Сарын тайлан тухайн сарын сүүлийн өдөр гарна — <b>{pubText(data.publishOn)}</b>-нд.
              </p>
            )}
            {latest && (
              <button onClick={() => { setMode('month'); setPeriod(latest); }}
                className="mt-4 px-4 py-2 bg-cyan-700 text-white rounded-xl text-sm">
                {latest.year} · {MONTHS[latest.month - 1]}ын тайлан харах
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Гол үзүүлэлт */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-white rounded-xl p-4 shadow-sm">
                <p className="text-xs text-gray-500">Орсон орлого</p>
                <p className="text-xl font-bold text-green-600">{fmt(income)}</p>
                <p className="text-[10px] text-gray-400 mt-1">хураамж {fmt(data.collected || 0)}{data.otherIncome ? ` · бусад ${fmt(data.otherIncome)}` : ''}</p>
              </div>
              <div className="bg-white rounded-xl p-4 shadow-sm">
                <p className="text-xs text-gray-500">Зарцуулсан</p>
                <p className="text-xl font-bold text-red-500">{fmt(expense)}</p>
                <p className="text-[10px] text-gray-400 mt-1">{data.expenseByCategory?.length || 0} ангилал{data.accruedUnpaid ? ` · үүнээс олгоогүй цалин ${fmt(data.accruedUnpaid)}` : ''}</p>
              </div>
            </div>

            <div className="bg-gray-800 text-white rounded-xl p-4">
              <div className="flex justify-between items-center">
                <p className="text-sm text-gray-300">{mode === 'year' ? 'Жилийн' : 'Сарын'} зөрүү</p>
                <p className={`text-lg font-bold ${net >= 0 ? 'text-green-400' : 'text-red-400'}`}>{net >= 0 ? '+' : ''}{fmt(net)}</p>
              </div>
              {data.cashEnd != null && (
                <div className="flex justify-between items-center mt-2 pt-2 border-t border-gray-700">
                  <p className="text-sm text-gray-300">Дансны үлдэгдэл ({mode === 'year' ? 'сүүлийн тайлант сарын' : 'сарын'} эцэст)</p>
                  <p className="text-sm font-bold">{fmt(data.cashEnd)}</p>
                </div>
              )}
            </div>

            {/* Цуглуулалт */}
            {paidPct !== null && (
              <div className="bg-white rounded-xl p-4 shadow-sm">
                <div className="flex justify-between text-sm mb-1.5">
                  <span className="text-gray-600">Хураамжаа бүрэн төлсөн айл</span>
                  <span className="font-bold">{data.paidCount}/{data.invoiceCount} · {paidPct}%</span>
                </div>
                <div className="w-full bg-gray-100 rounded-full h-2.5">
                  <div className="h-2.5 rounded-full bg-green-500" style={{ width: `${paidPct}%` }} />
                </div>
                <p className="text-[11px] text-gray-400 mt-1.5">
                  Нэхэмжилсэн {fmt(data.billed || 0)} · {data.households} айл
                  {profile?.monthly_fee != null && ` · Таны сарын хураамж ${fmt(Number(profile.monthly_fee))}`}
                </p>
              </div>
            )}

            {/* Жилийн горим: сар бүрийн орлого/зарлага */}
            {mode === 'year' && (data.series?.length || 0) > 1 && (
              <div className="bg-white rounded-xl p-4 shadow-sm">
                <h2 className="text-sm font-semibold text-gray-700 mb-3">Сар бүрээр</h2>
                <div className="space-y-2">
                  {data.series!.map((s) => (
                    <div key={s.month} className="grid grid-cols-[3.5rem_1fr] gap-2 items-center">
                      <span className="text-xs text-gray-500">{MONTHS[s.month - 1]}</span>
                      <div className="space-y-0.5">
                        <div className="h-2 rounded-full bg-green-500" style={{ width: `${(s.income / maxBar) * 100}%` }} title={fmt(s.income)} />
                        <div className="h-2 rounded-full bg-red-400" style={{ width: `${(s.expense / maxBar) * 100}%` }} title={fmt(s.expense)} />
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-gray-400 mt-2"><span className="text-green-600">■</span> орлого · <span className="text-red-500">■</span> зарлага</p>
              </div>
            )}

            {/* Зардлын задаргаа */}
            <div className="bg-white rounded-xl p-4 shadow-sm">
              <div className="flex justify-between items-center mb-3">
                <h2 className="text-sm font-semibold text-gray-700">Юунд зарцуулсан бэ</h2>
                <span className="font-bold text-red-500 text-sm">{fmt(expense)}</span>
              </div>
              {!data.expenseByCategory?.length ? (
                <p className="text-gray-400 text-center text-sm py-4">Энэ хугацаанд зардал бүртгэгдээгүй</p>
              ) : (
                <div className="space-y-3">
                  {data.expenseByCategory.map((r) => {
                    const c = cat(r.category);
                    const pct = expense > 0 ? (r.amount / expense) * 100 : 0;
                    return (
                      <div key={r.category}>
                        <div className="flex justify-between text-sm mb-1">
                          <span>{c.icon} {c.label}</span>
                          <span className="font-medium">{fmt(r.amount)} <span className="text-gray-400 text-xs">{pct.toFixed(0)}%</span></span>
                        </div>
                        <div className="w-full bg-gray-100 rounded-full h-2">
                          <div className="h-2 rounded-full" style={{ width: `${pct}%`, backgroundColor: c.color }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Хураамжаас бусад орлого */}
            {(data.otherIncomeByCategory?.length || 0) > 0 && (
              <div className="bg-green-50 border border-green-200 rounded-xl p-4">
                <h2 className="text-sm font-semibold text-green-800 mb-2">Хураамжаас бусад орлого</h2>
                {data.otherIncomeByCategory!.map((r) => (
                  <div key={r.category} className="flex justify-between text-sm py-0.5">
                    <span className="text-green-800">{cat(r.category).icon} {cat(r.category).label}</span>
                    <span className="font-semibold text-green-700">+{fmt(r.amount)}</span>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[11px] text-gray-400 text-center px-4">
              Сарын тайлан тухайн сарын сүүлийн өдөр гарна. Дэлгэрэнгүй баримтыг СӨХ-ийн удирдлага,
              Хяналтын зөвлөлөөс асууна уу.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
