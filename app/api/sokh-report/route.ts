// /api/sokh-report?sokhId=&year=&month= — оршин суугчийн аппын «Сарын санхүүгийн тайлан».
// /api/sokh-report?sokhId=&year=             — жилийн нэгтгэл (зөвхөн нийтлэгдсэн сарууд).
//
// Яагаад сервер тал вэ: өмнө нь апп өөрөө (anon client) тооцоолдог байсан —
//   - айлын тоог residents-ийн БҮХ мөрөөр (баталгаажаагүй, давхар бүртгүүлснийг
//     ч оруулж) тоолдог байсан → Гринландад 129 тоот байхад «137 айл» гарч байв;
//   - орлогыг «айлын тоо × хураамж» гэж ТААМАГЛАДАГ байсан → бодит цуглуулалтаас
//     хамаагүй их, «үлдэгдэл» нь хуурамчаар их харагдаж байв.
// Оршин суугч бусдын төлбөрийг RLS-ээр харж чадахгүй тул нийлбэрийг энд бодно.
//
// 2026-11-29:
//   - Тайлан тухайн сарын СҮҮЛИЙН ӨДӨР (UB)-өөс л харагдана (app/lib/finance/report-visibility.ts).
//   - Зөвхөн АНГИЛЛЫН НИЙЛБЭР буцаана. Банкны хуулгаас орсон зардлын тайлбарт ажилчдын нэр,
//     регистрийн дугаар байдаг тул гүйлгээ тус бүрийн тайлбарыг оршин суугчдад гаргахгүй.

import { NextRequest, NextResponse } from 'next/server';
import { accruedPayrollItems, type PayrollLike } from '@/app/lib/finance/accrued-payroll';
import { periodKey } from '@/app/lib/finance/period';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { rateLimit } from '@/app/lib/rate-limit';
import { clientIp } from '@/app/lib/council';
import { isIncomeItem } from '@/app/lib/budget-items';
import { isPublished, lastDayOf, latestPublished } from '@/app/lib/finance/report-visibility';

const limiter = rateLimit({ name: 'sokh-report', windowMs: 60 * 1000, maxRequests: 30 });
const PAGE = 1000;

async function allPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < PAGE) return out;
  }
}

type Item = { type: string | null; category: string | null; amount: number; year: number; month: number };

const byCategory = (items: Item[]) => {
  const m = new Map<string, number>();
  for (const i of items) m.set(i.category || 'other', (m.get(i.category || 'other') || 0) + Number(i.amount));
  return [...m.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
};

export async function GET(req: NextRequest) {
  const rl = limiter.check(clientIp(req));
  if (!rl.allowed) return NextResponse.json({ error: 'Хэт олон хүсэлт' }, { status: 429 });
  const sp = req.nextUrl.searchParams;
  const sokhId = parseInt(sp.get('sokhId') || '', 10);
  const year = parseInt(sp.get('year') || '', 10);
  const month = sp.get('month') ? parseInt(sp.get('month') || '', 10) : null;
  if (!sokhId || !year || (month !== null && !(month >= 1 && month <= 12))) {
    return NextResponse.json({ error: 'sokhId, year (month) шаардлагатай' }, { status: 400 });
  }
  const latest = latestPublished();

  // Нийтлэгдээгүй сар — тоо огт тооцохгүй, хэзээ гарахыг л хэлнэ
  if (month !== null && !isPublished(year, month)) {
    return NextResponse.json({ published: false, publishOn: lastDayOf(year, month), latest });
  }
  // Жилийн горимд зөвхөн нийтлэгдсэн сарууд
  const months = month !== null ? [month] : Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => isPublished(year, m));
  if (!months.length) {
    return NextResponse.json({ published: false, publishOn: lastDayOf(year, 1), latest });
  }
  const keys = new Set(months.map((m) => year * 100 + m));

  try {
    const { data: org } = await supabaseAdmin.from('sokh_organizations')
      .select('*').eq('id', sokhId).maybeSingle();
    if (!org) return NextResponse.json({ error: 'СӨХ олдсонгүй' }, { status: 404 });

    const residents = await allPages<{ id: number; unit_kind: string | null; pending_claim: boolean | null }>((f, t) =>
      supabaseAdmin.from('residents').select('id, unit_kind, pending_claim').eq('sokh_id', sokhId).order('id').range(f, t));
    // Баталгаажаагүй (өөрөө бүртгүүлсэн) мөр айлын тоонд орохгүй
    const households = residents.filter((r) => !r.pending_claim && r.unit_kind !== 'business').length;

    // Төлбөрийг resident_id-аар авна: гараар бүртгэсэн төлбөрт sokh_id хоосон байдаг
    const payments: { amount: number; paid_at: string }[] = [];
    const rIds = residents.map((r) => r.id);
    for (let i = 0; i < rIds.length; i += 150) {
      const chunk = rIds.slice(i, i + 150);
      payments.push(...await allPages<{ amount: number; paid_at: string }>((f, t) =>
        supabaseAdmin.from('payments').select('amount, paid_at').in('resident_id', chunk).eq('status', 'paid').order('id').range(f, t)));
    }

    const [items, invoices] = await Promise.all([
      allPages<Item>((f, t) =>
        supabaseAdmin.from('budget_items').select('type, category, amount, year, month').eq('sokh_id', sokhId).order('id').range(f, t)),
      allPages<{ month: number; amount: number; paid_amount: number | null; status: string }>((f, t) =>
        supabaseAdmin.from('invoices').select('month, amount, paid_amount, status').eq('sokh_id', sokhId).eq('year', year)
          .in('month', months).order('id').range(f, t)),
    ]);

    // Тооцсон, олгоогүй цалин (payroll draft) — зардалд сар сардаа орно, дансны үлдэгдэлд (cashEnd) ОРОХГҮЙ.
    // Хүснэгт байхгүй / алдаа гарвал хоосон гэж үзнэ.
    const { data: drafts } = await supabaseAdmin.from('payroll_entries')
      .select('id, staff_name, role, year, month, base_salary, bonus, si_employer, status')
      .eq('sokh_id', sokhId).eq('status', 'draft').eq('year', year);
    const accrued = accruedPayrollItems((drafts as PayrollLike[] | null) || []).filter((i) => keys.has(i.year * 100 + i.month));

    const inPeriod = [...items.filter((i) => keys.has(i.year * 100 + i.month)), ...accrued];
    const incomeItems = inPeriod.filter(isIncomeItem);
    const expenseItems = inPeriod.filter((i) => !isIncomeItem(i));
    const collectedOf = (k: number) => payments.filter((p) => periodKey(sokhId, p.paid_at) === k).reduce((s, p) => s + Number(p.amount), 0);

    const series = months.map((m) => {
      const k = year * 100 + m;
      const mi = inPeriod.filter((i) => i.year * 100 + i.month === k);
      return {
        month: m,
        income: collectedOf(k) + mi.filter(isIncomeItem).reduce((s, i) => s + Number(i.amount), 0),
        expense: mi.filter((i) => !isIncomeItem(i)).reduce((s, i) => s + Number(i.amount), 0),
      };
    });
    const collected = months.reduce((s, m) => s + collectedOf(year * 100 + m), 0);

    // Дансны үлдэгдэл (сүүлийн нийтлэгдсэн сарын эцэст) — зөвхөн дарга эхний үлдэгдлээ огноотой нь
    // оруулсан үед. Эс бөгөөс «0-ээс эхэлсэн» дүн бодит данстай таарахгүй тул харуулахгүй.
    let cashEnd: number | null = null;
    const target = year * 100 + months[months.length - 1];
    const openDate: string | null = org.opening_balance_date ?? null;
    if (openDate) {
      const [oy, om] = openDate.split('-').map(Number);
      const from = oy * 100 + om;
      if (target >= from) {
        const inc = payments.filter((p) => { const k = periodKey(sokhId, p.paid_at); return k >= from && k <= target; })
          .reduce((s, p) => s + Number(p.amount), 0);
        const rng = items.filter((i) => { const k = i.year * 100 + i.month; return k >= from && k <= target; });
        cashEnd = Number(org.opening_balance || 0) + inc
          + rng.filter(isIncomeItem).reduce((s, i) => s + Number(i.amount), 0)
          - rng.filter((i) => !isIncomeItem(i)).reduce((s, i) => s + Number(i.amount), 0);
      }
    }

    return NextResponse.json({
      published: true,
      latest,
      orgName: org.name,
      months,
      households,
      billed: invoices.reduce((s, i) => s + Number(i.amount || 0), 0),
      invoiceCount: invoices.length,
      paidCount: invoices.filter((i) => i.status === 'paid').length,
      collected,
      otherIncome: incomeItems.reduce((s, i) => s + Number(i.amount), 0),
      otherIncomeByCategory: byCategory(incomeItems),
      expense: expenseItems.reduce((s, i) => s + Number(i.amount), 0),
      expenseByCategory: byCategory(expenseItems),
      series,
      cashEnd,
      openingDate: openDate,
      // expense-д багтсан, гэхдээ хараахан олгоогүй цалин (СӨХ-ийн өглөг)
      accruedUnpaid: accrued.reduce((s, i) => s + Number(i.amount), 0),
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
