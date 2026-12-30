'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { adminFrom, adminSelectAll } from '@/app/lib/admin-db';
import { withPeriod } from '@/app/lib/finance/period';
import { getAdminSokhId } from '@/app/lib/admin-config';
import { residentDueDate } from '@/app/lib/resident-billing/due-date';
import * as XLSX from 'xlsx';
import { accruedPayrollItems, type PayrollLike } from '@/app/lib/finance/accrued-payroll';
import { isIncomeItem } from '@/app/lib/budget-items';
import { EXPENSE_CATEGORIES } from '@/app/lib/finance/expense-categories';
import { planCarry, planCarryTotals } from '@/app/lib/finance/plan-carry';

type Tab = 'overview' | 'income' | 'expenses' | 'budget' | 'invoices' | 'reserve' | 'debts' | 'payables' | 'annual';

// accrued = тооцсон, олгоогүй цалин (payroll_entries draft) — budget_items-д БАЙХГҮЙ, засах/устгах боломжгүй
interface BudgetItem { id: number; category: string; amount: number; month: number; year: number; description: string; type?: string; name?: string; accrued?: boolean; }
interface BudgetPlan { id: number; category: string; planned_amount: number; month: number; year: number; notes: string; }
// period_year/period_month = тайлант сар (СӨХ-ийн тасалбараар, app/lib/finance/period.ts)
interface Payment { id: number; resident_id: number; amount: number; description: string; paid_at: string; period_year: number; period_month: number; }
interface Invoice { id: number; resident_id: number; year: number; month: number; amount: number; status: string; paid_amount: number; due_date: string; paid_at: string | null; description: string; }
interface Resident { id: number; name: string; apartment: string; building?: string | null; phone?: string | null; debt: number; entrance: number | null; monthly_fee: number | null; pending_claim: boolean; }
interface ReserveEntry { id: number; type: string; amount: number; description: string; occurred_at: string; }
// Өглөг — СӨХ ХЭНД өртэй (авлагын эсрэг тал). supabase-payables-migration.sql
interface Payable { id: number; vendor: string; category: string; amount: number; paid_amount: number; due_date: string | null; status: string; paid_at: string | null; description: string; }

// Нийтлэг жагсаалт — банкны хуулгын зарлагын импорт, тайлангуудтай ижил (НДШ, татвар, гэрээт ажил орсон)
const categoryOptions = EXPENSE_CATEGORIES;

const months = ['1-р сар','2-р сар','3-р сар','4-р сар','5-р сар','6-р сар','7-р сар','8-р сар','9-р сар','10-р сар','11-р сар','12-р сар'];
const getCat = (c: string) => categoryOptions.find(o => o.value === c) || categoryOptions[categoryOptions.length - 1];

const STATUS_LABEL: Record<string, { label: string; color: string }> = {
  pending: { label: 'Хүлээгдэж буй', color: 'bg-amber-100 text-amber-700' },
  paid: { label: 'Төлөгдсөн', color: 'bg-green-100 text-green-700' },
  overdue: { label: 'Хугацаа хэтэрсэн', color: 'bg-red-100 text-red-700' },
  partial: { label: 'Хэсэгчилсэн', color: 'bg-blue-100 text-blue-700' },
};

export default function AdminFinanceHub() {
  const [tab, setTab] = useState<Tab>('overview');
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [year, setYear] = useState(new Date().getFullYear());

  // data
  const [residents, setResidents] = useState<Resident[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [allPayments, setAllPayments] = useState<Payment[]>([]);
  // Зардлыг ЖИЛЭЭР нь татна — сарын жагсаалт үүнээс шүүгдэнэ (Жилийн нэгтгэлд хэрэгтэй)
  // Бүх оны мөр — шилжих өглөгийг эхний төлөвлөгөөнөөс хойш тооцно (plan-carry.ts)
  const [allBudgetItems, setAllBudgetItems] = useState<BudgetItem[]>([]);
  const [allBudgetPlans, setAllBudgetPlans] = useState<BudgetPlan[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invFilter, setInvFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [filterByMonth, setFilterByMonth] = useState(false);
  const [reserveEntries, setReserveEntries] = useState<ReserveEntry[]>([]);
  const [payables, setPayables] = useState<Payable[]>([]);
  const [draftPayroll, setDraftPayroll] = useState<PayrollLike[]>([]);
  // Миграц гараар ажиллуулдаг тул хүснэгт үүсээгүй байж болно — чимээгүй
  // хоосон харагдвал дарга «ажиллахгүй байна» гэж ойлгоно. Тиймээс хэлнэ.
  const [payablesError, setPayablesError] = useState('');
  const [monthlyFee, setMonthlyFee] = useState(0);
  const [feeInput, setFeeInput] = useState('');
  const [feeEditing, setFeeEditing] = useState(false);
  const [savingFee, setSavingFee] = useState(false);

  // forms
  const [showExpForm, setShowExpForm] = useState(false);
  const [expCat, setExpCat] = useState('cleaning');
  const [expAmount, setExpAmount] = useState('');
  const [expDesc, setExpDesc] = useState('');

  const [showIncForm, setShowIncForm] = useState(false);
  const [incName, setIncName] = useState('');
  const [incCat] = useState('other');
  const [incAmount, setIncAmount] = useState('');

  const [showPlanForm, setShowPlanForm] = useState(false);
  const [planCat, setPlanCat] = useState('cleaning');
  const [planAmount, setPlanAmount] = useState('');
  const [planNotes, setPlanNotes] = useState('');

  const [showPayForm, setShowPayForm] = useState(false);
  const [payVendor, setPayVendor] = useState('');
  const [payCat, setPayCat] = useState('other');
  const [payAmount, setPayAmount] = useState('');
  const [payDue, setPayDue] = useState('');
  const [payDesc, setPayDesc] = useState('');

  const [showReserveForm, setShowReserveForm] = useState(false);
  const [resType, setResType] = useState<'deposit' | 'withdrawal'>('deposit');
  const [resAmount, setResAmount] = useState('');
  const [resDesc, setResDesc] = useState('');

  const [generating, setGenerating] = useState(false);
  const [genMessage, setGenMessage] = useState('');

  // Айлын сарын хураамж: тухайн айлд тусгай тариф байвал түүнийг, эс бөгөөс
  // СӨХ-ийн ерөнхий хураамжийг хэрэглэнэ. (Зарим СӨХ давхар/зориулалтаар
  // ялгавартай тариф тогтоодог — жишээ нь эхний давхрын албан байгууллагууд.)
  const feeOf = (r: Resident) => Number(r.monthly_fee ?? monthlyFee) || 0;


  const fetchAll = useCallback(async () => {
    setLoading(true);
    const sokhId = await getAdminSokhId();
    if (!sokhId) { setLoading(false); return; }

    // Админ нь Supabase Auth хэрэглэгч БИШ тул anon client-д RLS 0 мөр буцаана.
    // Бүх уншилт adminFrom proxy-гоор (service_role + tenant scope) явна.
    const [{ data: org }, { data: res }] = await Promise.all([
      adminFrom('sokh_organizations').select('monthly_fee, name, address, phone').eq('id', sokhId).single(),
      adminFrom('residents').select('id,name,apartment,building,phone,debt,entrance,monthly_fee,pending_claim').eq('sokh_id', sokhId).order('apartment', { ascending: true }),
    ]);

    // Дарга баталгаажуулаагүй (өөрөө бүртгүүлсэн) хүнд нэхэмжлэх үүсгэхгүй,
    // хүлээгдэх орлогод ч тооцохгүй. Оршин суугчид цэснээс баталгаажуулна.
    const residentList = ((res as unknown as Resident[]) || []).filter(r => !r.pending_claim);
    const residentIds = residentList.map(r => r.id);

    // payments-д sokh_id байхгүй — proxy нь resident_id-ээр tenant scope хийдэг
    const [{ data: allPay }, { data: items }, { data: plans }, { data: inv }, { data: rf }, { data: pyb, error: pybErr }] = await Promise.all([
      residentIds.length
        ? adminSelectAll(() => adminFrom('payments').select('*').in('resident_id', residentIds).eq('status', 'paid').order('id', { ascending: true }))
        : Promise.resolve({ data: [] }),
      adminSelectAll(() => adminFrom('budget_items').select('*').eq('sokh_id', sokhId).order('id', { ascending: true })),
      adminSelectAll(() => adminFrom('budget_plans').select('*').eq('sokh_id', sokhId).order('id', { ascending: true })),
      // БҮХ төлөвийн нэхэмжлэх (хуудаслаж). 11-25-наас зөвхөн нээлттэйг ачаалдаг болсноор «Нэхэмжлэх» таб
      // төлсөн айлыг огт харуулахгүй, Excel-ийн «Төлсөн» хуудас хоосон, бүх сар холилдож гардаг байсан.
      // Өр/авлагын тооцоо төлөгдсөнийг өөрөө алгасдаг (invPaid).
      adminSelectAll(() => adminFrom('invoices').select('*').eq('sokh_id', sokhId).order('id', { ascending: true })),
      adminFrom('reserve_fund').select('*').eq('sokh_id', sokhId).order('occurred_at', { ascending: false }).limit(100),
      adminFrom('payables').select('*').eq('sokh_id', sokhId).order('due_date', { ascending: true }),
    ]);
    // Тооцсон, олгоогүй цалин. Хүснэгт байхгүй (миграц хийгээгүй) бол чимээгүй хоосон.
    const { data: drafts } = await adminFrom('payroll_entries').select('id,staff_name,role,year,month,base_salary,bonus,si_employer,status').eq('sokh_id', sokhId).eq('status', 'draft');
    setDraftPayroll((drafts as unknown as PayrollLike[]) || []);

    // Тухайн сарын төлбөрийг JS талд шүүнэ (proxy нь огнооны хязгаар дэмждэггүй)
    const allPayList = withPeriod(sokhId, (allPay as unknown as Payment[]) || [])
      .sort((a, b) => (b.paid_at || '').localeCompare(a.paid_at || ''));
    // Тайлант сараар (тасалбартай СӨХ-д хуанлийн сараас өөр байж болно)
    const monthPayments = allPayList.filter(p => p.period_year === year && p.period_month === month);

    const orgRow = org as unknown as { monthly_fee?: number } | null;
    setMonthlyFee(orgRow?.monthly_fee || 0);
    setFeeInput(String(orgRow?.monthly_fee || ''));
    setResidents(residentList);
    setPayments(monthPayments);
    setAllPayments(allPayList);
    setAllBudgetItems((items as unknown as BudgetItem[]) || []);
    setAllBudgetPlans((plans as unknown as BudgetPlan[]) || []);
    setInvoices((inv as unknown as Invoice[]) || []);
    setReserveEntries((rf as unknown as ReserveEntry[]) || []);
    setPayables((pyb as unknown as Payable[]) || []);
    setPayablesError(pybErr || '');
    setLoading(false);
  }, [month, year]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const saveFee = async () => {
    setSavingFee(true);
    const sokhId = await getAdminSokhId();
    await adminFrom('sokh_organizations').update({ monthly_fee: Number(feeInput) }).eq('id', sokhId);
    setMonthlyFee(Number(feeInput));
    setFeeEditing(false);
    setSavingFee(false);
  };

  const addExpense = async () => {
    if (!expAmount) return;
    const sokhId = await getAdminSokhId();
    // budget_items.name нь NOT NULL. Өмнө нь энэ талбаргүй бичдэг байсан тул
    // «Нэмэх» дарахад бичилт чимээгүй унаж, дарга нар зардлаа огт оруулж
    // чаддаггүй байв. Тайлбар байхгүй бол ангиллын нэрийг тавина.
    const res = await adminFrom('budget_items').insert([{
      sokh_id: sokhId, type: 'expense', name: expDesc.trim() || getCat(expCat).label,
      category: expCat, amount: Number(expAmount), month, year, description: expDesc,
    }]);
    if (res.error) { alert(`Зардал хадгалагдсангүй: ${res.error}`); return; }
    setExpAmount(''); setExpDesc(''); setShowExpForm(false);
    await fetchAll();
  };

  // Хураамжаас БУСАД орлого — түрээс, зар сурталчилгаа, алданги гэх мэт.
  // Татварын тайланд гишүүдийн хураамжаас эрс өөрөөр ордог тул тусад нь бүртгэнэ.
  const addIncome = async () => {
    if (!incAmount || !incName.trim()) return;
    const sokhId = await getAdminSokhId();
    const res = await adminFrom('budget_items').insert([{
      sokh_id: sokhId, type: 'income', name: incName.trim(),
      category: incCat, amount: Number(incAmount), month, year, description: incName.trim(),
    }]);
    if (res.error) { alert(`Орлого хадгалагдсангүй: ${res.error}`); return; }
    setIncName(''); setIncAmount(''); setShowIncForm(false);
    await fetchAll();
  };

  const delIncome = async (id: number) => {
    if (!confirm('Орлогын бүртгэл устгах уу?')) return;
    await adminFrom('budget_items').delete().eq('id', id);
    await fetchAll();
  };

  const delExpense = async (id: number) => {
    if (!confirm('Зардал устгах уу?')) return;
    await adminFrom('budget_items').delete().eq('id', id);
    await fetchAll();
  };

  const addPlan = async () => {
    if (!planAmount) return;
    const sokhId = await getAdminSokhId();
    await adminFrom('budget_plans').upsert([{ sokh_id: sokhId, category: planCat, planned_amount: Number(planAmount), month, year, notes: planNotes }]);
    setPlanAmount(''); setPlanNotes(''); setShowPlanForm(false);
    await fetchAll();
  };

  const delPlan = async (id: number) => {
    if (!confirm('План устгах уу?')) return;
    await adminFrom('budget_plans').delete().eq('id', id);
    await fetchAll();
  };

  const addReserve = async () => {
    if (!resAmount) return;
    const sokhId = await getAdminSokhId();
    await adminFrom('reserve_fund').insert([{ sokh_id: sokhId, type: resType, amount: Number(resAmount), description: resDesc, occurred_at: new Date().toISOString().slice(0, 10) }]);
    setResAmount(''); setResDesc(''); setShowReserveForm(false);
    await fetchAll();
  };

  const delReserve = async (id: number) => {
    if (!confirm('Бүртгэл устгах уу?')) return;
    await adminFrom('reserve_fund').delete().eq('id', id);
    await fetchAll();
  };

  // ===== Өглөг =====
  const addPayable = async () => {
    if (!payVendor.trim() || !payAmount) return;
    const sokhId = await getAdminSokhId();
    const res = await adminFrom('payables').insert([{
      sokh_id: sokhId, vendor: payVendor.trim(), category: payCat,
      amount: Number(payAmount), due_date: payDue || null, description: payDesc,
    }]);
    if (res.error) { alert(`Өглөг хадгалагдсангүй: ${res.error}`); return; }
    setPayVendor(''); setPayAmount(''); setPayDue(''); setPayDesc(''); setShowPayForm(false);
    await fetchAll();
  };

  // Төлсөн гэж тэмдэглэхэд ТӨЛСӨН САРЫН зардалд автоматаар бичигдэнэ.
  // Иймд өглөгөө бүртгэсэн бол зардлыг гараар давхар оруулах шаардлагагүй —
  // тэгвэл жилийн нэгтгэлд нэг зардал 2 удаа орно.
  const markPayablePaid = async (p: Payable) => {
    const remain = Number(p.amount) - Number(p.paid_amount);
    if (remain <= 0) return;
    if (!confirm(`«${p.vendor}» — ${remain.toLocaleString()}₮ төлөгдсөн гэж тэмдэглэх үү?

Энэ дүн зардлын бүртгэлд автоматаар нэмэгдэнэ.`)) return;
    const now = new Date();
    const sokhId = await getAdminSokhId();
    await adminFrom('payables').update({
      status: 'paid', paid_amount: Number(p.amount), paid_at: now.toISOString(),
    }).eq('id', p.id);
    await adminFrom('budget_items').insert([{
      sokh_id: sokhId, type: 'expense', name: p.vendor,
      category: p.category, amount: remain,
      month: now.getMonth() + 1, year: now.getFullYear(),
      description: `Өглөг төлсөн: ${p.vendor}${p.description ? ' — ' + p.description : ''}`,
    }]);
    await fetchAll();
  };

  const delPayable = async (id: number) => {
    if (!confirm('Өглөг устгах уу?')) return;
    await adminFrom('payables').delete().eq('id', id);
    await fetchAll();
  };

  const generateInvoices = async () => {
    if (!residents.length) { alert('Оршин суугч бүртгэгдээгүй байна.'); return; }
    const noFee = residents.filter(r => !feeOf(r));
    if (noFee.length === residents.length) { alert('Эхлээд сарын хураамжаа тохируулна уу.'); return; }
    if (noFee.length) {
      if (!confirm(`${noFee.length} айлд хураамж тогтоогоогүй байна (${noFee.slice(0, 8).map(r => r.apartment).join(', ')}${noFee.length > 8 ? '…' : ''}).\nТэднийг алгасаад үлдсэн ${residents.length - noFee.length} нэхэмжлэхийг үүсгэх үү?`)) return;
    } else if (!confirm(`${months[month - 1]} сарын ${residents.length} нэхэмжлэх (нийт ${expectedMonthly.toLocaleString()}₮) үүсгэх үү?`)) return;
    setGenerating(true);
    setGenMessage('');
    const sokhId = await getAdminSokhId();
    // Төлөх хугацаа = дараа сарын 5, эсвэл СӨХ-ийн хуваарь (автомат замтай ижил дүрэм)
    const dueDate = residentDueDate(year, month, sokhId);
    const rows = residents.filter(r => feeOf(r) > 0).map(r => ({
      sokh_id: sokhId,
      resident_id: r.id,
      year, month,
      amount: feeOf(r),          // айл бүрийн өөрийн тариф (байхгүй бол СӨХ-ийн ерөнхий дүн)
      due_date: dueDate,
      status: 'pending',
      description: `${months[month - 1]} ${year} - сарын хураамж`,
    }));
    const result = await adminFrom('invoices').upsert(rows);
    setGenerating(false);
    if (result.error) {
      setGenMessage(`Алдаа: ${result.error}`);
    } else {
      setGenMessage(`✅ ${rows.length} нэхэмжлэх амжилттай үүслээ.`);
      await fetchAll();
    }
    setTimeout(() => setGenMessage(''), 4000);
  };

  const markInvoicePaid = async (inv: Invoice) => {
    await adminFrom('invoices').update({ status: 'paid', paid_amount: inv.amount, paid_at: new Date().toISOString() }).eq('id', inv.id);
    await adminFrom('payments').insert([{ resident_id: inv.resident_id, sokh_id: await getAdminSokhId(), invoice_id: inv.id, amount: inv.amount, description: `Нэхэмжлэх: ${inv.description}` }]);
    const r = residents.find(x => x.id === inv.resident_id);
    if (r) await adminFrom('residents').update({ debt: Math.max(0, (r.debt || 0) - inv.amount) }).eq('id', inv.resident_id);
    await fetchAll();
  };

  const delInvoice = async (id: number) => {
    if (!confirm('Нэхэмжлэх устгах уу?')) return;
    await adminFrom('invoices').delete().eq('id', id);
    await fetchAll();
  };

  const getResidentName = (id: number) => {
    const r = residents.find(x => x.id === id);
    return r ? `${r.apartment} - ${r.name}` : 'Тодорхойгүй';
  };

  // ===== Тооцоо =====
  // Сарын зардал = жилийн жагсаалтаас тухайн сарынх (нэмэлт хүсэлт хийхгүй)
  // budget_items нь одоо ЗАРДАЛ ба БУСАД ОРЛОГО хоёуланг агуулна — type эсвэл *_income ангиллаар салгана
  const yearBudgetItems = allBudgetItems.filter(i => i.year === year).sort((a, b) => Number(b.amount) - Number(a.amount));
  const budgetPlans = allBudgetPlans.filter(p => p.year === year && p.month === month);
  // Зардал = дансаас гарсан (budget_items) + тооцсон, олгоогүй цалин. Төсвийн «төлсөн» ба мөнгөн үлдэгдэлд
  // олгоогүй цалин ОРОХГҮЙ (allBudgetItems-ээс тооцно) — тэнд төлөгдөөгүй өглөг болж харагдана.
  const accruedAll: BudgetItem[] = accruedPayrollItems(draftPayroll);
  const accruedTotal = accruedAll.reduce((s, i) => s + i.amount, 0);
  const yearExpenseItems = [...yearBudgetItems.filter(i => !isIncomeItem(i)), ...accruedAll.filter(i => i.year === year)]
    .sort((a, b) => Number(b.amount) - Number(a.amount));
  const yearIncomeItems = yearBudgetItems.filter(isIncomeItem);
  const budgetItems = yearExpenseItems
    .filter(i => i.month === month)
    .sort((a, b) => Number(b.amount) - Number(a.amount));
  const monthIncomeItems = yearIncomeItems.filter(i => i.month === month);

  const monthIncome = payments.reduce((s, p) => s + Number(p.amount), 0);
  const monthExpense = budgetItems.reduce((s, i) => s + Number(i.amount), 0);
  const monthAccrued = budgetItems.filter(i => i.accrued).reduce((s, i) => s + Number(i.amount), 0);
  const monthNet = monthIncome - monthExpense;
  const expectedMonthly = residents.reduce((s, r) => s + feeOf(r), 0);
  // Тарифын хураангуй: бүх айл ижил дүнтэй юу, эсвэл ялгавартай юу
  const feeVariants = Array.from(new Set(residents.map(feeOf).filter(Boolean))).sort((a, b) => a - b);
  const feeSummary = feeVariants.length === 0
    ? '—'
    : feeVariants.length === 1
      ? `${residents.length} айл × ${feeVariants[0].toLocaleString()}₮`
      : `${residents.length} айл, ${feeVariants.length} янзын тариф (${feeVariants[0].toLocaleString()}–${feeVariants[feeVariants.length - 1].toLocaleString()}₮)`;
  const collectionRate = expectedMonthly > 0 ? (monthIncome / expectedMonthly * 100) : 0;
  const reserveBalance = reserveEntries.reduce((s, e) => s + (e.type === 'deposit' ? e.amount : -e.amount), 0);
  const yearFeeIncome = allPayments.filter(p => p.period_year === year).reduce((s, p) => s + Number(p.amount), 0);
  // Нэхэмжлэхийн тулгалт: төлсөн / төлөөгүй (хэсэгчлэн төлсөн нь төлөөгүйд)
  const invPaid = (i: Invoice) => i.status === 'paid';
  const invLeft = (i: Invoice) => Math.max(0, Number(i.amount) - Number(i.paid_amount || 0));
  const allOpenDue: Record<number, number> = {}; const scopedOpenDue: Record<number, number> = {}; for (const inv of invoices) { if (!invPaid(inv)) { const left = Math.max(0, Number(inv.amount || 0) - Number(inv.paid_amount || 0)); allOpenDue[inv.resident_id] = (allOpenDue[inv.resident_id] || 0) + left; if (inv.year === year && inv.month === month) scopedOpenDue[inv.resident_id] = (scopedOpenDue[inv.resident_id] || 0) + left; } } const activeDebtOf = (r: Resident) => filterByMonth ? (scopedOpenDue[r.id] || 0) : Math.max(Number(r.debt || 0), allOpenDue[r.id] || 0);
  // Авлага = бүх сарын төлөгдөөгүй нэхэмжлэх (residents.debt нь нэхэмжлэхээр шинэчлэгддэггүй — ICTown-д 0).
  const debtOf = (r: Resident) => Math.max(Number(r.debt || 0), allOpenDue[r.id] || 0);
  // Айл бүрийн төлөгдөөгүй сарууд («2026-09, 2026-10») — Авлагын жагсаалтад сараар харуулна
  const openMonthsOf: Record<number, string[]> = {};
  for (const inv of invoices.slice().sort((a, b) => a.year - b.year || a.month - b.month)) {
    if (invPaid(inv) || invLeft(inv) <= 0) continue;
    (openMonthsOf[inv.resident_id] ||= []).push(`${inv.year}-${String(inv.month).padStart(2, '0')}`);
  }
  const totalDebt = residents.reduce((s, r) => s + debtOf(r), 0);
  const debtors = residents.filter(r => debtOf(r) > 0).length;
  const unitOf = (r?: Resident) => (r ? [r.building, r.apartment].filter(Boolean).join('-') : '—');
  const unitSort = (a: Invoice, b: Invoice) => {
    const ra = residents.find(x => x.id === a.resident_id), rb = residents.find(x => x.id === b.resident_id);
    return (ra?.building || '').localeCompare(rb?.building || '') || (Number(ra?.apartment) || 0) - (Number(rb?.apartment) || 0);
  };
  // «Нэхэмжлэх» таб, түүний Excel нь ҮРГЭЛЖ сонгосон сараар тасална (гарчиг нь «N-р сар YYYY нэхэмжлэх»)
  const monthScopedInvoices = invoices.filter(i => i.year === year && i.month === month);
  const shownInvoices = monthScopedInvoices
    .filter(i => invFilter === 'all' || (invFilter === 'paid' ? invPaid(i) : !invPaid(i)))
    .slice().sort(unitSort);

  // Дарга банкны хуулгатай гараар тулгахад зориулсан файл: «Төлсөн», «Төлөөгүй» тусдаа хуудас
  const exportInvoiceStatus = () => {
    const row = (i: Invoice) => {
      const r = residents.find(x => x.id === i.resident_id);
      return {
        'Байр': r?.building || '',
        'Тоот': r?.apartment || '',
        'Нэр': r?.name || 'Тодорхойгүй',
        'Утас': r?.phone || '',
        'Нэхэмжилсэн (₮)': Number(i.amount),
        'Төлсөн (₮)': Number(i.paid_amount || 0),
        'Үлдэгдэл (₮)': invLeft(i),
        'Төлсөн огноо': i.paid_at ? new Date(i.paid_at).toLocaleDateString('mn-MN') : '',
      };
    };
    const sorted = monthScopedInvoices.slice().sort(unitSort);
    const paid = sorted.filter(invPaid), unpaid = sorted.filter(i => !invPaid(i));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(paid.map(row)), `Төлсөн (${paid.length})`);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(unpaid.map(row)), `Төлөөгүй (${unpaid.length})`);
    XLSX.writeFile(wb, `төлөлт-${year}-${String(month).padStart(2, '0')}.xlsx`);
  };

  // Өртэй айлын жагсаалт (бүх сарын төлөгдөөгүй нэхэмжлэх, debtOf) — байр, тоотоор эрэмбэлж
  // утастай нь гаргана: дарга залгаж, мсж явуулахад
  const debtorList = residents
    .filter(r => debtOf(r) > 0)
    .slice()
    .sort((a, b) => (a.building || '').localeCompare(b.building || '', undefined, { numeric: true })
      || (Number(a.apartment) || 0) - (Number(b.apartment) || 0) || String(a.apartment).localeCompare(String(b.apartment)));
  const exportDebtors = () => {
    const rows = debtorList.map(r => {
      const fee = feeOf(r);
      return {
        'Байр': r.building || '',
        'Тоот': r.apartment || '',
        'Нэр': r.name || '',
        'Утас': r.phone || '',
        'Өр (₮)': debtOf(r),
        'Хэдэн сар': openMonthsOf[r.id]?.length || (fee > 0 ? Math.round(debtOf(r) / fee * 10) / 10 : ''),
        'Төлөөгүй сарууд': (openMonthsOf[r.id] || []).join(', '),
      };
    });
    rows.push({ 'Байр': 'НИЙТ', 'Тоот': `${debtorList.length} айл`, 'Нэр': '', 'Утас': '', 'Өр (₮)': totalDebt, 'Хэдэн сар': '', 'Төлөөгүй сарууд': '' });
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [{ wch: 8 }, { wch: 8 }, { wch: 28 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 40 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Өртэй айл (${debtorList.length})`);
    const d = new Date();
    XLSX.writeFile(wb, `өртэй-айл-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.xlsx`);
  };

  const pendingInvoices = monthScopedInvoices.filter(i => i.status === 'pending' || i.status === 'overdue').length;

  // Жилийн нийт орлого = гишүүдийн хураамж + бусад орлого
  const yearIncome = yearFeeIncome + yearIncomeItems.reduce((s, i) => s + Number(i.amount), 0);

  // ===== Төсөв: төлөвлөгөө / шилжсэн өглөг / бодит төлөлт =====
  const carryRows = planCarry(allBudgetPlans, allBudgetItems.filter(i => !isIncomeItem(i)), year, month);
  const carryTotals = planCarryTotals(carryRows);
  const planIdOf = (category: string) => budgetPlans.find(p => p.category === category)?.id;

  // ===== Өглөг =====
  const payablesOpen = payables.filter(p => p.status !== 'paid');
  const payablesTotal = payablesOpen.reduce((s, p) => s + (Number(p.amount) - Number(p.paid_amount)), 0);
  const payablesOverdue = payablesOpen.filter(p => p.due_date && new Date(p.due_date) < new Date()).length;
  const payablesPaidYear = payables
    .filter(p => p.status === 'paid' && p.paid_at && new Date(p.paid_at).getFullYear() === year)
    .reduce((s, p) => s + Number(p.paid_amount), 0);

  // ===== Жилийн нэгтгэл =====
  const yearExpense = yearExpenseItems.reduce((s, i) => s + Number(i.amount), 0);
  const yearNet = yearIncome - yearExpense;
  // Жилд хүлээгдэх хураамж — одоогийн айлын бүрэлдэхүүнээр (айл нэмэгдвэл өөрчлөгдөнө)
  const yearExpected = expectedMonthly * 12;
  const yearCollectionRate = yearExpected > 0 ? (yearIncome / yearExpected * 100) : 0;
  const yearExpenseByCat = categoryOptions
    .map(c => ({ ...c, total: yearExpenseItems.filter(i => i.category === c.value).reduce((s, i) => s + Number(i.amount), 0) }))
    .filter(c => c.total > 0)
    .sort((a, b) => b.total - a.total);

  // 12 сарын chart дата
  const monthlyHistory = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    const inc = allPayments.filter(p => p.period_year === year && p.period_month === m).reduce((s, p) => s + Number(p.amount), 0);
    const exp = yearExpenseItems.filter(i => i.month === m).reduce((s, i) => s + Number(i.amount), 0);
    const other = yearIncomeItems.filter(i => i.month === m).reduce((s, i) => s + Number(i.amount), 0);
    return { month: m, income: inc + other, expense: exp, fees: inc, other };
  });
  const maxMonthlyInc = Math.max(...monthlyHistory.map(h => h.income), 1);

  const exportYearReport = () => {
    const wb = XLSX.utils.book_new();
    const incomeSheet = XLSX.utils.json_to_sheet(
      allPayments.filter(p => p.period_year === year).map(p => ({
        'Огноо': new Date(p.paid_at).toLocaleDateString('mn-MN'),
        'Айл': getResidentName(p.resident_id),
        'Тайлбар': p.description,
        'Дүн': Number(p.amount),
      }))
    );
    XLSX.utils.book_append_sheet(wb, incomeSheet, `${year} - Орлого`);

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
      yearExpenseItems.map(i => ({
        'Сар': months[i.month - 1],
        'Ангилал': getCat(i.category).label,
        'Дүн': Number(i.amount),
        'Тайлбар': i.description,
        'Төлөв': i.accrued ? 'Тооцсон, олгоогүй' : 'Төлсөн',
      }))
    ), `${year} - Зардал`);

    // Сарын нэгтгэл — орлого, зардал, зөрүү (SPEC #6)
    const summaryRows = monthlyHistory.map(h => ({
      'Сар': months[h.month - 1],
      'Орлого': h.income,
      'Зардал': h.expense,
      'Зөрүү': h.income - h.expense,
    }));
    summaryRows.push({ 'Сар': 'НИЙТ', 'Орлого': yearIncome, 'Зардал': yearExpense, 'Зөрүү': yearNet });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), `${year} - Сараар`);

    // Авлага (айл СӨХ-д өртэй)
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
      residents.filter(r => activeDebtOf(r) > 0).sort((a, b) => activeDebtOf(b) - activeDebtOf(a))
        .map(r => ({ 'Байр': r.building || '', 'Тоот': r.apartment, 'Нэр': r.name, 'Утас': r.phone || '', 'Өр (₮)': activeDebtOf(r) }))
    ), 'Авлага');

    // Өглөг (СӨХ хэнд өртэй)
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
      payables.map(p => ({
        'Хэнд': p.vendor,
        'Ангилал': getCat(p.category).label,
        'Дүн': Number(p.amount),
        'Төлсөн': Number(p.paid_amount),
        'Хугацаа': p.due_date ? new Date(p.due_date).toLocaleDateString('mn-MN') : '',
        'Төлөв': p.status === 'paid' ? 'Төлсөн' : 'Төлөгдөөгүй',
      }))
    ), 'Өглөг');

    XLSX.writeFile(wb, `санхүү-${year}.xlsx`);
  };

  const tabs: { key: Tab; label: string; icon: string }[] = [
    { key: 'overview', label: 'Хяналт', icon: '📊' },
    { key: 'income', label: 'Орлого', icon: '💵' },
    { key: 'expenses', label: 'Зардал', icon: '📋' },
    { key: 'budget', label: 'Төсөв', icon: '🎯' },
    { key: 'invoices', label: `Нэхэмжлэх${pendingInvoices ? ` (${pendingInvoices})` : ''}`, icon: '🧾' },
    { key: 'reserve', label: 'Нөөц сан', icon: '🏦' },
    { key: 'debts', label: `Авлага${debtors ? ` (${debtors})` : ''}`, icon: '👥' },
    { key: 'payables', label: `Өглөг${payablesOpen.length ? ` (${payablesOpen.length})` : ''}`, icon: '📄' },
    { key: 'annual', label: 'Жилийн нэгтгэл', icon: '📆' },
  ];

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">💰 Санхүүгийн систем</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => { if (month === 1) { setMonth(12); setYear(y => y - 1); } else setMonth(m => m - 1); }} className="px-3 py-1.5 bg-gray-100 rounded-lg text-sm">←</button>
          <select value={year} onChange={e => setYear(Number(e.target.value))} className="px-2 py-1.5 bg-white border rounded-lg text-sm font-bold">
            {[2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y} он</option>)}
          </select>
          <select value={month} onChange={e => setMonth(Number(e.target.value))} className="px-2 py-1.5 bg-white border rounded-lg text-sm font-bold">
            {months.map((m, idx) => <option key={idx + 1} value={idx + 1}>{m}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-xs font-medium text-gray-700 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg cursor-pointer select-none">
            <input type="checkbox" checked={!filterByMonth} onChange={e => setFilterByMonth(!e.target.checked)} className="w-3.5 h-3.5" />
            Бүх сар хамт
          </label>
          <button onClick={() => { if (month === 12) { setMonth(1); setYear(y => y + 1); } else setMonth(m => m + 1); }} className="px-3 py-1.5 bg-gray-100 rounded-lg text-sm">→</button>
          <Link href={`/admin/finance/report?year=${year}`} className="ml-2 px-3 py-1.5 bg-blue-600 text-white rounded-lg text-sm hover:bg-blue-700">📄 Жилийн тайлан</Link>
          <Link href={`/admin/finance/statements?year=${year}`} className="px-3 py-1.5 bg-slate-700 text-white rounded-lg text-sm hover:bg-slate-800">🏛 Албан ёсны тайлан</Link>
          <label className="flex items-center gap-1.5 text-xs font-medium text-gray-700 bg-gray-50 border px-2.5 py-1.5 rounded-lg cursor-pointer select-none"><input type="checkbox" checked={filterByMonth} onChange={e => setFilterByMonth(e.target.checked)} className="w-3.5 h-3.5" />Он сараар шүүх</label>
          <button onClick={exportYearReport} className="px-3 py-1.5 bg-green-600 text-white rounded-lg text-sm hover:bg-green-700">📥 Excel</button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 bg-gray-100 rounded-xl p-1 overflow-x-auto">
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`flex-1 min-w-fit flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg text-sm font-medium transition whitespace-nowrap ${tab === t.key ? 'bg-white shadow text-blue-600' : 'text-gray-500'}`}>
            <span>{t.icon}</span><span>{t.label}</span>
          </button>
        ))}
      </div>

      {loading ? <p className="text-gray-400 text-center py-12">Ачаалж байна...</p> : (
        <>
          {/* ============ OVERVIEW ============ */}
          {tab === 'overview' && (
            <div className="space-y-6">
              {/* Сарын хураамжийн тохиргоо */}
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs text-blue-600 mb-0.5">СӨХ-ийн сарын тогтсон хураамж</p>
                  {feeEditing ? (
                    <div className="flex items-center gap-2">
                      <input type="number" value={feeInput} onChange={e => setFeeInput(e.target.value)} className="border rounded-lg px-3 py-1.5 text-sm w-40" placeholder="Дүн" />
                      <button onClick={saveFee} disabled={savingFee} className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-sm disabled:opacity-50">{savingFee ? '...' : 'Хадгалах'}</button>
                      <button onClick={() => { setFeeEditing(false); setFeeInput(String(monthlyFee)); }} className="px-3 py-1.5 border rounded-lg text-sm">Цуцлах</button>
                    </div>
                  ) : (
                    <>
                      <p className="text-2xl font-bold text-blue-700">{monthlyFee.toLocaleString()}₮</p>
                      {feeVariants.length > 1 && (
                        <p className="text-xs text-blue-600 mt-1">
                          Тусгай тарифтай айлууд байгаа тул нийт хүлээгдэх дүн: <b>{expectedMonthly.toLocaleString()}₮</b> ({feeSummary})
                        </p>
                      )}
                    </>
                  )}
                </div>
                {!feeEditing && (
                  <button onClick={() => setFeeEditing(true)} className="px-3 py-1.5 bg-white border border-blue-300 rounded-lg text-sm hover:bg-blue-50">✏️ Засах</button>
                )}
              </div>

              {/* KPI */}
              <div className="grid grid-cols-4 gap-4">
                <KpiCard label="Энэ сарын орлого" value={`${monthIncome.toLocaleString()}₮`} sub={`${months[month - 1]}`} color="green" />
                <KpiCard label="Энэ сарын зардал" value={`${monthExpense.toLocaleString()}₮`} sub={`${budgetItems.length} ангилал`} color="orange" />
                <KpiCard label="Цэвэр" value={`${monthNet.toLocaleString()}₮`} sub={monthNet >= 0 ? 'Ашигтай' : 'Алдагдалтай'} color={monthNet >= 0 ? 'blue' : 'red'} />
                <KpiCard label="Цуглуулалт" value={`${collectionRate.toFixed(1)}%`} sub={`${monthIncome.toLocaleString()} / ${expectedMonthly.toLocaleString()}`} color="cyan" />
              </div>

              <div className="grid grid-cols-3 gap-4">
                <KpiCard label="Нийт өр" value={`${totalDebt.toLocaleString()}₮`} sub={`${debtors} / ${residents.length} айл`} color="red" />
                <KpiCard label="Нөөц сан" value={`${reserveBalance.toLocaleString()}₮`} sub={`${reserveEntries.length} бүртгэл`} color="indigo" />
                <KpiCard label={`${year} оны нийт орлого`} value={`${yearIncome.toLocaleString()}₮`} sub="" color="purple" />
              </div>

              {/* 12 сарын chart */}
              <div className="bg-white border rounded-xl p-4">
                <h3 className="font-semibold text-sm mb-3">{year} оны сарын орлого</h3>
                <div className="flex items-end gap-2 h-40">
                  {monthlyHistory.map(h => (
                    <div key={h.month} className="flex-1 flex flex-col items-center gap-1">
                      <div className="w-full flex items-end h-32">
                        <div className={`w-full rounded-t ${h.month === month ? 'bg-blue-600' : 'bg-blue-200'}`} style={{ height: `${(h.income / maxMonthlyInc * 100).toFixed(1)}%`, minHeight: h.income > 0 ? '3px' : '0' }} title={`${h.income.toLocaleString()}₮`} />
                      </div>
                      <span className="text-[10px] text-gray-500">{h.month}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Зардлын ангилалын dynagiv */}
              {budgetItems.length > 0 && (
                <div className="bg-white border rounded-xl p-4">
                  <h3 className="font-semibold text-sm mb-3">Энэ сарын зардлын задаргаа</h3>
                  <div className="space-y-2">
                    {budgetItems.map(i => {
                      const c = getCat(i.category);
                      const pct = monthExpense > 0 ? (i.amount / monthExpense * 100) : 0;
                      return (
                        <div key={i.id}>
                          <div className="flex justify-between text-xs mb-0.5">
                            <span>{c.icon} {c.label}</span>
                            <span className="font-medium">{i.amount.toLocaleString()}₮ ({pct.toFixed(0)}%)</span>
                          </div>
                          <div className="w-full bg-gray-100 rounded-full h-2">
                            <div className="h-2 rounded-full" style={{ width: `${pct}%`, backgroundColor: c.color }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ============ INCOME ============ */}
          {tab === 'income' && (
            <div>
              <div className="grid grid-cols-3 gap-4 mb-4">
                <KpiCard label="Энэ сарын орлого" value={`${monthIncome.toLocaleString()}₮`} sub={`${payments.length} төлөлт`} color="green" />
                <KpiCard label="Хүлээгдсэн" value={`${expectedMonthly.toLocaleString()}₮`} sub={feeSummary} color="blue" />
                <KpiCard label="Үлдэгдэл" value={`${Math.max(0, expectedMonthly - monthIncome).toLocaleString()}₮`} sub={`${(100 - collectionRate).toFixed(1)}%`} color="red" />
              </div>

              <h3 className="font-semibold text-sm text-gray-500 mb-3">{months[month - 1]} {year} - ГИШҮҮДИЙН ХУРААМЖ</h3>
              <div className="bg-white rounded-xl border overflow-hidden">
                <table className="w-full">
                  <thead className="bg-gray-50">
                    <tr className="text-left text-sm text-gray-500">
                      <th className="px-4 py-3">Огноо</th>
                      <th className="px-4 py-3">Айл</th>
                      <th className="px-4 py-3">Тайлбар</th>
                      <th className="px-4 py-3 text-right">Дүн</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.length === 0 ? (
                      <tr><td colSpan={4} className="px-4 py-8 text-center text-gray-400">Орлого бүртгэгдээгүй</td></tr>
                    ) : payments.map(p => (
                      <tr key={p.id} className="border-t hover:bg-gray-50">
                        <td className="px-4 py-3 text-sm">{new Date(p.paid_at).toLocaleDateString('mn-MN')}</td>
                        <td className="px-4 py-3 text-sm">{getResidentName(p.resident_id)}</td>
                        <td className="px-4 py-3 text-sm text-gray-500">{p.description}</td>
                        <td className="px-4 py-3 text-sm text-right font-semibold text-green-600">+{Number(p.amount).toLocaleString()}₮</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Хураамжаас бусад орлого — түрээс, зар сурталчилгаа, алданги */}
              <div className="flex items-center justify-between mt-6 mb-3">
                <div>
                  <h3 className="font-semibold text-sm text-gray-500">БУСАД ОРЛОГО</h3>
                  <p className="text-xs text-gray-400">Түрээс, зар сурталчилгаа, алданги — хураамжид ороогүй орлого. Татварын тайланд тусад нь ордог.</p>
                </div>
                <button onClick={() => setShowIncForm(!showIncForm)} className="bg-green-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-green-700 whitespace-nowrap ml-4">+ Орлого нэмэх</button>
              </div>

              {showIncForm && (
                <div className="bg-white border rounded-xl p-4 mb-4">
                  <div className="grid grid-cols-4 gap-3">
                    <input placeholder="Юуны орлого вэ (жнь: Подвалын түрээс)" value={incName} onChange={e => setIncName(e.target.value)} className="border rounded-lg px-3 py-2 text-sm col-span-2" />
                    <input type="number" placeholder="Дүн (₮)" value={incAmount} onChange={e => setIncAmount(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <div className="flex gap-2">
                      <button onClick={() => setShowIncForm(false)} className="flex-1 py-2 rounded-lg border text-sm">Цуцлах</button>
                      <button onClick={addIncome} disabled={!incName.trim() || !incAmount} className="flex-1 py-2 rounded-lg bg-green-600 text-white text-sm disabled:opacity-50">Нэмэх</button>
                    </div>
                  </div>
                </div>
              )}

              <div className="bg-white border rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Нэр</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Дүн</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthIncomeItems.map(i => (
                      <tr key={i.id} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-3">{i.name || i.description}</td>
                        <td className="px-4 py-3 text-right font-semibold text-green-600">+{Number(i.amount).toLocaleString()}₮</td>
                        <td className="px-4 py-3 text-right"><button onClick={() => delIncome(i.id)} className="text-xs text-red-400 hover:underline">Устгах</button></td>
                      </tr>
                    ))}
                    {monthIncomeItems.length === 0 && <tr><td colSpan={3} className="px-4 py-6 text-center text-gray-400">Бусад орлого бүртгээгүй</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ============ EXPENSES ============ */}
          {tab === 'expenses' && (
            <div>
              <div className="flex items-center justify-between mb-4">
                <p className="text-sm text-gray-500">Нийт зардал: <span className="font-bold text-orange-600">{monthExpense.toLocaleString()}₮</span>
                  {monthAccrued > 0 && <span className="ml-2 text-xs text-red-600">үүнээс тооцсон, олгоогүй цалин −{monthAccrued.toLocaleString()}₮ (дансаас гараагүй)</span>}
                </p>
                <button onClick={() => setShowExpForm(!showExpForm)} className="bg-orange-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-orange-700">+ Зардал нэмэх</button>
              </div>

              {showExpForm && (
                <div className="bg-white border rounded-xl p-4 mb-4">
                  <div className="grid grid-cols-4 gap-3">
                    <select value={expCat} onChange={e => setExpCat(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
                      {categoryOptions.map(c => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
                    </select>
                    <input type="number" placeholder="Дүн (₮)" value={expAmount} onChange={e => setExpAmount(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <input placeholder="Тайлбар" value={expDesc} onChange={e => setExpDesc(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <div className="flex gap-2">
                      <button onClick={() => setShowExpForm(false)} className="flex-1 py-2 rounded-lg border text-sm">Цуцлах</button>
                      <button onClick={addExpense} disabled={!expAmount} className="flex-1 py-2 rounded-lg bg-orange-600 text-white text-sm disabled:opacity-50">Нэмэх</button>
                    </div>
                  </div>
                </div>
              )}

              <div className="bg-white border rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Ангилал</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Дүн</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Хувь</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Тайлбар</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {budgetItems.map(i => {
                      const c = getCat(i.category);
                      const pct = monthExpense > 0 ? (i.amount / monthExpense * 100).toFixed(1) : '0';
                      return (
                        <tr key={i.id} className="border-b hover:bg-gray-50">
                          <td className="px-4 py-3">{c.icon} {c.label}{i.accrued && <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded-full bg-red-50 text-red-600 border border-red-200">олгоогүй</span>}</td>
                          <td className={`px-4 py-3 text-right font-medium ${i.accrued ? 'text-red-600' : ''}`}>{i.accrued ? '−' : ''}{i.amount.toLocaleString()}₮</td>
                          <td className="px-4 py-3 text-right text-gray-500">{pct}%</td>
                          <td className="px-4 py-3 text-gray-500">{i.description}</td>
                          <td className="px-4 py-3 text-right">
                            {i.accrued
                              ? <Link href="/admin/payroll" className="text-xs text-blue-600 hover:underline">Цалин хуудас →</Link>
                              : <button onClick={() => delExpense(i.id)} className="text-xs text-red-400 hover:underline">Устгах</button>}
                          </td>
                        </tr>
                      );
                    })}
                    {budgetItems.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-400">Зардал байхгүй</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ============ BUDGET (PLAN vs ACTUAL) ============ */}
          {tab === 'budget' && (
            <div>
              <div className="flex items-center justify-between mb-4">
                <p className="text-sm text-gray-500">Төлөвлөгөө, бодит зарлага, шилжих өглөг — {months[month - 1]} {year}</p>
                <button onClick={() => setShowPlanForm(!showPlanForm)} className="bg-purple-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-purple-700">+ Төсөв нэмэх</button>
              </div>

              {showPlanForm && (
                <div className="bg-white border rounded-xl p-4 mb-4">
                  <div className="grid grid-cols-4 gap-3">
                    <select value={planCat} onChange={e => setPlanCat(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
                      {categoryOptions.map(c => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
                    </select>
                    <input type="number" placeholder="Төлөвлөсөн дүн (₮)" value={planAmount} onChange={e => setPlanAmount(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <input placeholder="Тайлбар" value={planNotes} onChange={e => setPlanNotes(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <div className="flex gap-2">
                      <button onClick={() => setShowPlanForm(false)} className="flex-1 py-2 rounded-lg border text-sm">Цуцлах</button>
                      <button onClick={addPlan} disabled={!planAmount} className="flex-1 py-2 rounded-lg bg-purple-600 text-white text-sm disabled:opacity-50">Нэмэх</button>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-4 gap-4 mb-4">
                <KpiCard label="Энэ сарын төлөвлөгөө" value={`${carryTotals.planned.toLocaleString()}₮`} sub={`${budgetPlans.length} ангилал`} color="purple" />
                <KpiCard label="Өмнөх сараас шилжсэн өглөг" value={`${carryTotals.carryIn.toLocaleString()}₮`} sub="төлөгдөөгүй үлдсэн үүрэг" color={carryTotals.carryIn ? 'red' : 'green'} />
                <KpiCard label="Бодит зарлага" value={`${carryTotals.paid.toLocaleString()}₮`} sub={`нийт төлөх ${carryTotals.due.toLocaleString()}₮`} color="orange" />
                <KpiCard label="Дараа сард шилжих өглөг" value={`${carryTotals.carryOut.toLocaleString()}₮`} sub={carryTotals.saved ? `хэмнэлт ${carryTotals.saved.toLocaleString()}₮` : ''} color={carryTotals.carryOut ? 'red' : 'green'} />
              </div>

              <div className="bg-white border rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Ангилал</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Төлөвлөгөө</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Өмнөх сарын өглөг</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Нийт төлөх</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Төлсөн (бодит)</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Үлдэгдэл</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Гүйцэтгэл</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {carryRows.map(r => {
                      const c = getCat(r.category);
                      const pct = r.due > 0 ? (r.paid / r.due * 100) : 0;
                      const planId = planIdOf(r.category);
                      return (
                        <tr key={r.category} className="border-b hover:bg-gray-50">
                          <td className="px-4 py-3">{c.icon} {c.label}{!r.hasPlan && !r.carryIn && <span className="ml-1.5 text-[10px] text-gray-400">төлөвлөөгүй</span>}</td>
                          <td className="px-4 py-3 text-right font-medium">{r.hasPlan ? `${r.planned.toLocaleString()}₮` : '—'}</td>
                          <td className={`px-4 py-3 text-right ${r.carryIn ? 'text-red-600 font-medium' : 'text-gray-300'}`}>{r.carryIn ? `${r.carryIn.toLocaleString()}₮` : '—'}</td>
                          <td className="px-4 py-3 text-right">{r.due.toLocaleString()}₮</td>
                          <td className="px-4 py-3 text-right">
                            {r.paid.toLocaleString()}₮
                            {r.paidToCarry > 0 && <div className="text-[10px] text-gray-400">үүнээс өмнөх сарынх {r.paidToCarry.toLocaleString()}₮</div>}
                          </td>
                          <td className="px-4 py-3 text-right font-medium">
                            {r.over > 0 ? (
                              <span className="text-red-600">−{r.over.toLocaleString()}₮<div className="text-[10px] font-normal">{r.hasPlan || r.carryIn ? 'хэтрэлт' : 'төлөвлөөгүй зардал'}</div></span>
                            ) : r.remaining === 0 ? (
                              <span className="text-green-600">0₮</span>
                            ) : r.obligation ? (
                              <span className="text-red-600">{r.remaining.toLocaleString()}₮<div className="text-[10px] font-normal">өглөг — дараа сард шилжинэ</div></span>
                            ) : (
                              <span className="text-green-600">{r.remaining.toLocaleString()}₮<div className="text-[10px] font-normal">хэмнэлт</div></span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {r.due > 0 && (
                              <div className="flex items-center gap-2">
                                <div className="flex-1 bg-gray-100 rounded-full h-2 max-w-[120px]">
                                  <div className={`h-2 rounded-full ${pct > 100 ? 'bg-red-500' : 'bg-green-500'}`} style={{ width: `${Math.min(100, pct)}%` }} />
                                </div>
                                <span className={`text-xs font-medium ${pct > 100 ? 'text-red-600' : 'text-gray-500'}`}>{pct.toFixed(0)}%</span>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {planId != null && <button onClick={() => delPlan(planId)} className="text-xs text-red-400 hover:underline">Устгах</button>}
                          </td>
                        </tr>
                      );
                    })}
                    {carryRows.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-gray-400">Төсвийн төлөвлөгөө оруулаагүй</td></tr>}
                  </tbody>
                  {carryRows.length > 0 && (
                    <tfoot className="bg-gray-50 font-semibold">
                      <tr>
                        <td className="px-4 py-3">Нийт</td>
                        <td className="px-4 py-3 text-right">{carryTotals.planned.toLocaleString()}₮</td>
                        <td className="px-4 py-3 text-right text-red-600">{carryTotals.carryIn.toLocaleString()}₮</td>
                        <td className="px-4 py-3 text-right">{carryTotals.due.toLocaleString()}₮</td>
                        <td className="px-4 py-3 text-right">{carryTotals.paid.toLocaleString()}₮</td>
                        <td className="px-4 py-3 text-right text-red-600">{carryTotals.carryOut.toLocaleString()}₮<div className="text-[10px] font-normal">шилжих өглөг</div></td>
                        <td colSpan={2}></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              <p className="text-xs text-gray-400 mt-3">
                «Төлсөн» нь тухайн сард данснаас гарсан мөнгө. Цалин, НДШ, татвар, лифт, хог, цахилгаан, дулаан, ус, харуул, программ, даатгал зэрэг
                сар бүрийн үүргийн төлөгдөөгүй үлдэгдэл дараа сард өглөг болж шилжинэ; төлбөр эхлээд хуучин өглөгийг хаана.
                Засвар, материал, бичиг хэргийн зарцуулаагүй төсөв нь хэмнэлт — шилжихгүй.
              </p>
            </div>
          )}

          {/* ============ INVOICES ============ */}
          {tab === 'invoices' && (
            <div>
              <div className="flex items-center justify-between mb-4">
                <div>
                  <p className="text-sm text-gray-500">{months[month - 1]} {year} нэхэмжлэх</p>
                  <p className="text-xs text-gray-400">{feeSummary} = {expectedMonthly.toLocaleString()}₮</p>
                </div>
                <button onClick={generateInvoices} disabled={generating} className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-blue-700 disabled:opacity-50">
                  {generating ? 'Үүсгэж байна...' : `🧾 ${months[month - 1]} сарын нэхэмжлэх үүсгэх`}
                </button>
              </div>

              {genMessage && <div className={`p-3 rounded-lg text-sm mb-4 ${genMessage.startsWith('✅') ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>{genMessage}</div>}

              {!expectedMonthly && (
                <div className="bg-amber-50 border border-amber-200 text-amber-700 p-3 rounded-lg text-sm mb-4">
                  ⚠️ Сарын тогтсон хураамжаа Хяналт цэснээс эхлээд тохируулна уу.
                </div>
              )}

              <div className="grid grid-cols-4 gap-3 mb-4">
                <KpiCard label="Нийт нэхэмжлэх" value={String(monthScopedInvoices.length)} sub="" color="blue" />
                <KpiCard label="Төлөгдсөн" value={String(monthScopedInvoices.filter(i => i.status === 'paid').length)} sub="" color="green" />
                <KpiCard label="Хүлээгдэж буй" value={String(monthScopedInvoices.filter(i => i.status === 'pending').length)} sub="" color="amber" />
                <KpiCard label="Хугацаа хэтэрсэн" value={String(monthScopedInvoices.filter(i => i.status === 'overdue').length)} sub="" color="red" />
              </div>

              <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                <div className="flex gap-1">
                  {([['all', `Бүгд (${monthScopedInvoices.length})`], ['paid', `Төлсөн (${monthScopedInvoices.filter(invPaid).length})`], ['unpaid', `Төлөөгүй (${monthScopedInvoices.filter(i => !invPaid(i)).length})`]] as const).map(([k, label]) => (
                    <button key={k} onClick={() => setInvFilter(k)}
                      className={`text-xs px-3 py-1.5 rounded-lg border ${invFilter === k ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                <button onClick={exportInvoiceStatus} disabled={monthScopedInvoices.length === 0}
                  className="text-xs px-3 py-1.5 rounded-lg bg-green-600 text-white disabled:opacity-50">
                  📥 Төлсөн / төлөөгүй Excel
                </button>
              </div>

              <div className="bg-white border rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Тоот</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Айл</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Утас</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Дүн</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Төлөв</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Хугацаа</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownInvoices.map(inv => {
                      const r = residents.find(x => x.id === inv.resident_id);
                      const st = STATUS_LABEL[inv.status] || STATUS_LABEL.pending;
                      const overdue = inv.status === 'pending' && inv.due_date && new Date(inv.due_date) < new Date();
                      return (
                        <tr key={inv.id} className="border-b hover:bg-gray-50">
                          <td className="px-4 py-3 font-mono text-xs">{unitOf(r)}</td>
                          <td className="px-4 py-3">{r?.name || 'Тодорхойгүй'}</td>
                          <td className="px-4 py-3 font-mono text-xs">
                            {r?.phone ? <a href={`tel:${r.phone}`} className="text-blue-600 hover:underline">{r.phone}</a> : <span className="text-gray-400">—</span>}
                          </td>
                          <td className="px-4 py-3 text-right font-medium">{inv.amount.toLocaleString()}₮</td>
                          <td className="px-4 py-3"><span className={`text-xs px-2 py-0.5 rounded-full ${overdue ? STATUS_LABEL.overdue.color : st.color}`}>{overdue ? 'Хугацаа хэтэрсэн' : st.label}</span></td>
                          <td className="px-4 py-3 text-gray-500">{inv.due_date ? new Date(inv.due_date).toLocaleDateString('mn-MN') : '—'}</td>
                          <td className="px-4 py-3 text-right">
                            {inv.status !== 'paid' && (
                              <button onClick={() => markInvoicePaid(inv)} className="text-xs px-2 py-1 bg-green-100 text-green-700 rounded mr-1">✓ Төлсөн</button>
                            )}
                            <button onClick={() => delInvoice(inv.id)} className="text-xs text-red-400 hover:underline">Устгах</button>
                          </td>
                        </tr>
                      );
                    })}
                    {monthScopedInvoices.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-400">Энэ сарын нэхэмжлэх үүсгээгүй байна</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ============ RESERVE FUND ============ */}
          {tab === 'reserve' && (
            <div>
              <div className="grid grid-cols-3 gap-4 mb-4">
                <KpiCard label="Үлдэгдэл" value={`${reserveBalance.toLocaleString()}₮`} sub="одоогийн" color="indigo" />
                <KpiCard label="Орлого" value={`${reserveEntries.filter(e => e.type === 'deposit').reduce((s, e) => s + e.amount, 0).toLocaleString()}₮`} sub={`${reserveEntries.filter(e => e.type === 'deposit').length} бүртгэл`} color="green" />
                <KpiCard label="Зарцуулалт" value={`${reserveEntries.filter(e => e.type === 'withdrawal').reduce((s, e) => s + e.amount, 0).toLocaleString()}₮`} sub={`${reserveEntries.filter(e => e.type === 'withdrawal').length} бүртгэл`} color="red" />
              </div>

              <div className="flex justify-end mb-4">
                <button onClick={() => setShowReserveForm(!showReserveForm)} className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-indigo-700">+ Нөөц сангийн бүртгэл</button>
              </div>

              {showReserveForm && (
                <div className="bg-white border rounded-xl p-4 mb-4">
                  <div className="grid grid-cols-4 gap-3">
                    <select value={resType} onChange={e => setResType(e.target.value as 'deposit' | 'withdrawal')} className="border rounded-lg px-3 py-2 text-sm">
                      <option value="deposit">📥 Орлого</option>
                      <option value="withdrawal">📤 Зарлага</option>
                    </select>
                    <input type="number" placeholder="Дүн (₮)" value={resAmount} onChange={e => setResAmount(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <input placeholder="Тайлбар" value={resDesc} onChange={e => setResDesc(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <div className="flex gap-2">
                      <button onClick={() => setShowReserveForm(false)} className="flex-1 py-2 rounded-lg border text-sm">Цуцлах</button>
                      <button onClick={addReserve} disabled={!resAmount} className="flex-1 py-2 rounded-lg bg-indigo-600 text-white text-sm disabled:opacity-50">Нэмэх</button>
                    </div>
                  </div>
                </div>
              )}

              <div className="bg-white border rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Огноо</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Төрөл</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Тайлбар</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Дүн</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {reserveEntries.map(e => (
                      <tr key={e.id} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-3 text-gray-500">{new Date(e.occurred_at).toLocaleDateString('mn-MN')}</td>
                        <td className="px-4 py-3">{e.type === 'deposit' ? '📥 Орлого' : '📤 Зарлага'}</td>
                        <td className="px-4 py-3 text-gray-500">{e.description}</td>
                        <td className={`px-4 py-3 text-right font-semibold ${e.type === 'deposit' ? 'text-green-600' : 'text-red-600'}`}>{e.type === 'deposit' ? '+' : '-'}{e.amount.toLocaleString()}₮</td>
                        <td className="px-4 py-3 text-right">
                          <button onClick={() => delReserve(e.id)} className="text-xs text-red-400 hover:underline">Устгах</button>
                        </td>
                      </tr>
                    ))}
                    {reserveEntries.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-400">Бүртгэл байхгүй</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ============ DEBTS ============ */}

          {tab === 'debts' && (
            <div>
              <div className="grid grid-cols-3 gap-4 mb-4">
                <KpiCard label="Нийт өр" value={`${totalDebt.toLocaleString()}₮`} sub="" color="red" />
                <KpiCard label="Өртэй айл" value={`${debtors}`} sub={`${residents.length}-аас`} color="orange" />
                <KpiCard label="Дундаж өр" value={`${(debtors > 0 ? totalDebt / debtors : 0).toLocaleString()}₮`} sub="айл бүрд" color="amber" />
              </div>

              <div className="flex items-center justify-between mb-2">
                <p className="text-xs text-gray-500">Хугацаа нь хэтэрсэн, төлөгдөөгүй нэхэмжлэхтэй айлууд — байр, тоотын дарааллаар.</p>
                <button onClick={exportDebtors} disabled={debtors === 0}
                  className="px-3 py-1.5 text-sm rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-40">
                  ⬇ Excel (утастай)
                </button>
              </div>
              <div className="bg-white border rounded-xl overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Байр</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Тоот</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Нэр</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Утас</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Төлөөгүй сарууд</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Өр</th>
                    </tr>
                  </thead>
                  <tbody>
                    {debtorList.map(r => (
                      <tr key={r.id} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-3 text-gray-500">{r.building || '—'}</td>
                        <td className="px-4 py-3 font-mono">{r.apartment}</td>
                        <td className="px-4 py-3">{r.name}</td>
                        <td className="px-4 py-3 font-mono">
                          {r.phone ? <a href={`tel:${r.phone}`} className="text-blue-600 hover:underline">{r.phone}</a> : <span className="text-gray-400">—</span>}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-600">{(openMonthsOf[r.id] || []).join(', ') || '—'}</td>
                        <td className="px-4 py-3 text-right font-semibold text-red-600">{debtOf(r).toLocaleString()}₮</td>
                      </tr>
                    ))}
                    {debtors === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">Өртэй айл байхгүй ✓</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ============ PAYABLES (ӨГЛӨГ) ============ */}
          {tab === 'payables' && (
            <div>
              <div className="grid grid-cols-3 gap-4 mb-4">
                <KpiCard label="Төлөх өглөг" value={`${payablesTotal.toLocaleString()}₮`} sub={`${payablesOpen.length} бүртгэл`} color="orange" />
                <KpiCard label="Хугацаа хэтэрсэн" value={String(payablesOverdue)} sub={payablesOverdue ? 'яаралтай' : 'байхгүй'} color={payablesOverdue ? 'red' : 'green'} />
                <KpiCard label={`${year} онд төлсөн`} value={`${payablesPaidYear.toLocaleString()}₮`} sub="" color="blue" />
              </div>
              {accruedTotal > 0 && (
                <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm mb-4 flex items-center justify-between gap-3">
                  <span>Тооцсон, олгоогүй цалин: <b>−{accruedTotal.toLocaleString()}₮</b> ({accruedAll.length} мөр) — СӨХ ажилтнууддаа өртэй. Сар сарынхаа зардалд орсон, дансны үлдэгдэлд нөлөөлөөгүй.</span>
                  <Link href="/admin/payroll" className="shrink-0 text-xs px-3 py-1.5 bg-white border border-red-200 rounded-lg hover:bg-red-100">Цалин хуудас →</Link>
                </div>
              )}

              {payablesError && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-3 text-sm mb-4">
                  Өглөгийн хүснэгт бэлэн болоогүй байна. Supabase → SQL Editor дээр
                  <b> supabase-payables-migration.sql</b> файлыг нэг удаа ажиллуулна уу.
                </div>
              )}

              <div className="flex items-center justify-between mb-4">
                <p className="text-xs text-gray-500">СӨХ хэнд өртэй вэ — нийлүүлэгч, цалин, үйлчилгээний төлөгдөөгүй нэхэмжлэх. «Төлсөн» дарахад зардлын бүртгэлд автоматаар орно.</p>
                <button onClick={() => setShowPayForm(!showPayForm)} className="bg-orange-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-orange-700 whitespace-nowrap ml-4">+ Өглөг нэмэх</button>
              </div>

              {showPayForm && (
                <div className="bg-white border rounded-xl p-4 mb-4">
                  <div className="grid grid-cols-5 gap-3">
                    <input placeholder="Хэнд өртэй (жнь: Лифт ХХК)" value={payVendor} onChange={e => setPayVendor(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <select value={payCat} onChange={e => setPayCat(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
                      {categoryOptions.map(c => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
                    </select>
                    <input type="number" placeholder="Дүн (₮)" value={payAmount} onChange={e => setPayAmount(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
                    <input type="date" value={payDue} onChange={e => setPayDue(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" title="Хэзээ хүртэл төлөх" />
                    <div className="flex gap-2">
                      <button onClick={() => setShowPayForm(false)} className="flex-1 py-2 rounded-lg border text-sm">Цуцлах</button>
                      <button onClick={addPayable} disabled={!payVendor.trim() || !payAmount} className="flex-1 py-2 rounded-lg bg-orange-600 text-white text-sm disabled:opacity-50">Нэмэх</button>
                    </div>
                  </div>
                  <input placeholder="Тайлбар (заавал биш)" value={payDesc} onChange={e => setPayDesc(e.target.value)} className="border rounded-lg px-3 py-2 text-sm w-full mt-3" />
                </div>
              )}

              <div className="bg-white border rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Хэнд</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Ангилал</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500">Дүн</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Хугацаа</th>
                      <th className="px-4 py-3 text-left text-xs text-gray-500">Төлөв</th>
                      <th className="px-4 py-3 text-right text-xs text-gray-500"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {payables.map(p => {
                      const c = getCat(p.category);
                      const paid = p.status === 'paid';
                      const overdue = !paid && p.due_date && new Date(p.due_date) < new Date();
                      return (
                        <tr key={p.id} className="border-b hover:bg-gray-50">
                          <td className="px-4 py-3 font-medium">{p.vendor}{p.description && <span className="block text-xs text-gray-400">{p.description}</span>}</td>
                          <td className="px-4 py-3">{c.icon} {c.label}</td>
                          <td className={`px-4 py-3 text-right font-semibold ${paid ? 'text-gray-400' : 'text-orange-600'}`}>{Number(p.amount).toLocaleString()}₮</td>
                          <td className="px-4 py-3 text-gray-500">{p.due_date ? new Date(p.due_date).toLocaleDateString('mn-MN') : '—'}</td>
                          <td className="px-4 py-3">
                            <span className={`text-xs px-2 py-0.5 rounded-full ${paid ? 'bg-green-100 text-green-700' : overdue ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                              {paid ? 'Төлсөн' : overdue ? 'Хугацаа хэтэрсэн' : 'Төлөгдөөгүй'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {!paid && <button onClick={() => markPayablePaid(p)} className="text-xs px-2 py-1 bg-green-100 text-green-700 rounded mr-1">✓ Төлсөн</button>}
                            <button onClick={() => delPayable(p.id)} className="text-xs text-red-400 hover:underline">Устгах</button>
                          </td>
                        </tr>
                      );
                    })}
                    {payables.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">Өглөг бүртгээгүй байна</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ============ ANNUAL (ЖИЛИЙН НЭГТГЭЛ) ============ */}
          {tab === 'annual' && (
            <div className="space-y-6">
              <div className="grid grid-cols-4 gap-4">
                <KpiCard label={`${year} оны орлого`} value={`${yearIncome.toLocaleString()}₮`} sub={`${allPayments.filter(p => p.period_year === year).length} төлөлт`} color="green" />
                <KpiCard label={`${year} оны зардал`} value={`${yearExpense.toLocaleString()}₮`} sub={`${yearBudgetItems.length} бүртгэл`} color="orange" />
                <KpiCard label="Цэвэр дүн" value={`${yearNet.toLocaleString()}₮`} sub={yearNet >= 0 ? 'Ашигтай' : 'Алдагдалтай'} color={yearNet >= 0 ? 'blue' : 'red'} />
                <KpiCard label="Жилийн цуглуулалт" value={`${yearCollectionRate.toFixed(1)}%`} sub={`хүлээгдэх ${yearExpected.toLocaleString()}₮`} color="cyan" />
              </div>

              <div className="grid grid-cols-3 gap-4">
                <KpiCard label="Авлага (айл өртэй)" value={`${totalDebt.toLocaleString()}₮`} sub={`${debtors} айл`} color="red" />
                <KpiCard label="Өглөг (СӨХ өртэй)" value={`${payablesTotal.toLocaleString()}₮`} sub={`${payablesOpen.length} бүртгэл`} color="amber" />
                <KpiCard label="Нөөц сангийн үлдэгдэл" value={`${reserveBalance.toLocaleString()}₮`} sub="" color="indigo" />
              </div>

              <div className="bg-white border rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b bg-gray-50 flex items-center justify-between">
                  <h3 className="font-semibold text-sm">{year} оны сар бүрийн нэгтгэл</h3>
                  <Link href={`/admin/finance/report?year=${year}`} className="text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700">📄 Хэвлэх тайлан</Link>
                </div>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-4 py-2.5 text-left text-xs text-gray-500">Сар</th>
                      <th className="px-4 py-2.5 text-right text-xs text-gray-500">Орлого</th>
                      <th className="px-4 py-2.5 text-right text-xs text-gray-500">Зардал</th>
                      <th className="px-4 py-2.5 text-right text-xs text-gray-500">Зөрүү</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyHistory.map(h => {
                      const diff = h.income - h.expense;
                      const empty = h.income === 0 && h.expense === 0;
                      return (
                        <tr key={h.month} className={`border-b ${h.month === month ? 'bg-blue-50/50' : ''}`}>
                          <td className="px-4 py-2.5">{months[h.month - 1]}</td>
                          <td className="px-4 py-2.5 text-right text-green-600">{h.income.toLocaleString()}₮</td>
                          <td className="px-4 py-2.5 text-right text-orange-600">{h.expense.toLocaleString()}₮</td>
                          <td className={`px-4 py-2.5 text-right font-medium ${empty ? 'text-gray-300' : diff >= 0 ? 'text-blue-600' : 'text-red-600'}`}>{diff.toLocaleString()}₮</td>
                        </tr>
                      );
                    })}
                    <tr className="bg-gray-50 font-bold">
                      <td className="px-4 py-3">НИЙТ</td>
                      <td className="px-4 py-3 text-right text-green-700">{yearIncome.toLocaleString()}₮</td>
                      <td className="px-4 py-3 text-right text-orange-700">{yearExpense.toLocaleString()}₮</td>
                      <td className={`px-4 py-3 text-right ${yearNet >= 0 ? 'text-blue-700' : 'text-red-700'}`}>{yearNet.toLocaleString()}₮</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="bg-white border rounded-xl p-4">
                <h3 className="font-semibold text-sm mb-3">{year} оны зардлын задаргаа</h3>
                {yearExpenseByCat.length === 0 ? (
                  <p className="text-gray-400 text-sm py-4 text-center">Зардал бүртгээгүй байна. «Зардал» цэснээс сар бүрийн зарлагаа оруулбал энэ тайлан бүрдэнэ.</p>
                ) : (
                  <div className="space-y-2">
                    {yearExpenseByCat.map(c => {
                      const pct = yearExpense > 0 ? (c.total / yearExpense * 100) : 0;
                      return (
                        <div key={c.value}>
                          <div className="flex justify-between text-xs mb-0.5">
                            <span>{c.icon} {c.label}</span>
                            <span className="font-medium">{c.total.toLocaleString()}₮ ({pct.toFixed(0)}%)</span>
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
            </div>
          )}
        </>
      )}
    </div>
  );
}

function KpiCard({ label, value, sub, color }: { label: string; value: string; sub: string; color: 'green' | 'blue' | 'red' | 'orange' | 'amber' | 'purple' | 'cyan' | 'indigo' }) {
  const colorMap: Record<string, { bg: string; border: string; text: string }> = {
    green: { bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-700' },
    blue: { bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-700' },
    red: { bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-700' },
    orange: { bg: 'bg-orange-50', border: 'border-orange-200', text: 'text-orange-700' },
    amber: { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700' },
    purple: { bg: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-700' },
    cyan: { bg: 'bg-cyan-50', border: 'border-cyan-200', text: 'text-cyan-700' },
    indigo: { bg: 'bg-indigo-50', border: 'border-indigo-200', text: 'text-indigo-700' },
  };
  const c = colorMap[color];
  return (
    <div className={`${c.bg} border ${c.border} rounded-xl p-4`}>
      <p className="text-xs text-gray-600">{label}</p>
      <p className={`text-2xl font-bold ${c.text} mt-0.5`}>{value}</p>
      {sub && <p className="text-xs text-gray-500 mt-0.5">{sub}</p>}
    </div>
  );
}
