'use client';

import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { supabase } from '@/app/lib/supabase';
import { useAuth } from '@/app/lib/auth-context';
import { PAYMENTS_ENABLED } from '@/app/lib/auth-flags';

interface BillItem {
  id: number;
  name: string;
  icon: string;
  amount: number;
  paid: boolean;
  color: string;
  /** Нийлүүлсэн нэхэмжлэхийн задаргаа: «10-р сар (хоцорсон) 55,000₮» гэх мэт */
  detail?: { label: string; amount: number; paid?: boolean }[];
}

interface QPayInvoice {
  invoice_id: string;
  qr_image: string;
  urls: { name: string; logo: string; link: string }[];
}

interface BankAccount {
  id: number;
  sort_order?: number | null;
  bank_name: string;
  account_number: string;
  account_holder: string;
  qr_image_url: string | null;
  note: string | null;
}

/** Даргатай тохирсон өр төлөх хуваарь (debt_agreements).
 *  agreed_payment_plan-ыг CreateDebtAgreementModal ийм бүтэцтэй бичдэг. */
interface PaymentPlan {
  months?: number;
  monthly_amount?: number;
  start_date?: string;
  installments?: { no: number; due_date: string; amount: number }[];
  note?: string;
}

interface DebtAgreement {
  id: string;
  total_debt: number;
  status: string;
  agreed_payment_plan: PaymentPlan | null;
  signed_at: string | null;
  created_at: string;
}

interface MyInvoice {
  id: number;
  year: number;
  month: number;
  amount: number;
  paid_amount: number | null;
  due_date: string;
  status: string;
  paid_at: string | null;
  description: string;
}

/** Нэхэмжлэхийн төлөгдөөгүй үлдэгдэл (partial үед хэсэгчлэн төлсөнийг хасна). */
const invoiceRemaining = (inv: MyInvoice) =>
  inv.status === 'paid' ? 0 : Math.max(0, Number(inv.amount) - Number(inv.paid_amount || 0));

const BILL_COLORS: Record<string, string> = {
  'service': 'bg-blue-50 border-blue-200',
  'utility': 'bg-orange-50 border-orange-200',
  'other': 'bg-gray-50 border-gray-200',
};

export default function PaymentsPage() {
  const params = useParams();
  const router = useRouter();
  const { profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [totalDebt, setTotalDebt] = useState(0);
  const [activeTab, setActiveTab] = useState<'bills' | 'history'>('bills');
  const [payingBill, setPayingBill] = useState<BillItem | null>(null);
  const [paySuccess, setPaySuccess] = useState(false);
  const [payments, setPayments] = useState<any[]>([]);
  const [bills, setBills] = useState<BillItem[]>([]);
  const [qpayInvoice, setQpayInvoice] = useState<QPayInvoice | null>(null);
  const [qpayLoading, setQpayLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Unmount-д QPay polling зогсоох (өмнө нь хуудаснаас гарсны дараа 5 мин үргэлжилдэг байсан)
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, []);
  const [paymentStep, setPaymentStep] = useState<'select' | 'qpay'>('select');
  const [receiptPayment, setReceiptPayment] = useState<any>(null);
  const [myInvoices, setMyInvoices] = useState<MyInvoice[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [bankIdx, setBankIdx] = useState(0);
  const [copied, setCopied] = useState('');
  const [agreements, setAgreements] = useState<DebtAgreement[]>([]);
  const [signingId, setSigningId] = useState<string | null>(null);
  const [signError, setSignError] = useState('');
  const [noticeSending, setNoticeSending] = useState(false);
  const [noticeSent, setNoticeSent] = useState(false);
  const [noticeError, setNoticeError] = useState('');

  useEffect(() => {
    const fetchData = async () => {
      const currentMonth = new Date().getMonth() + 1;
      const currentYear = new Date().getFullYear();

      // 1. Суурь төлбөрүүд (billing_items)
      const { data: billingItems } = await supabase
        .from('billing_items')
        .select('*')
        .eq('sokh_id', params.id)
        .eq('is_active', true)
        .order('sort_order');

      let baseBills: BillItem[];
      if (billingItems && billingItems.length > 0) {
        baseBills = billingItems.map(item => ({
          id: item.id,
          name: item.name,
          icon: item.icon || '💰',
          amount: Number(item.amount) || 0,
          paid: false,
          color: BILL_COLORS[item.category] || BILL_COLORS['other'],
        }));
      } else {
        baseBills = [
          { id: 1, name: 'СӨХ хураамж', icon: '🏢', amount: 0, paid: false, color: 'bg-blue-50 border-blue-200' },
          { id: 2, name: 'Ус', icon: '💧', amount: 0, paid: false, color: 'bg-cyan-50 border-cyan-200' },
          { id: 3, name: 'Дулаан', icon: '🔥', amount: 0, paid: false, color: 'bg-orange-50 border-orange-200' },
          { id: 4, name: 'Цахилгаан', icon: '⚡', amount: 0, paid: false, color: 'bg-yellow-50 border-yellow-200' },
          { id: 5, name: 'Ашиглалт', icon: '🔧', amount: 0, paid: false, color: 'bg-gray-50 border-gray-200' },
        ];
      }

      // 2. ОСНААК нэхэмжлэх — тухайн айлын бодит тооцоо (utility_bills)
      if (profile) {
        const { data: utilityBills } = await supabase
          .from('utility_bills')
          .select('*')
          .eq('resident_id', profile.id)
          .eq('year', currentYear)
          .eq('month', currentMonth);

        if (utilityBills && utilityBills.length > 0) {
          const typeToName: Record<string, string> = { water: 'Ус', heating: 'Дулаан', electricity: 'Цахилгаан' };
          const typeToIcon: Record<string, string> = { water: '💧', heating: '🔥', electricity: '⚡' };
          const typeToColor: Record<string, string> = {
            water: 'bg-cyan-50 border-cyan-200',
            heating: 'bg-orange-50 border-orange-200',
            electricity: 'bg-yellow-50 border-yellow-200',
          };

          for (const ub of utilityBills) {
            const billName = typeToName[ub.utility_type];
            if (!billName) continue;

            const idx = baseBills.findIndex(b => b.name === billName);
            if (idx >= 0) {
              // Байгаа billing item-г ОСНААК дүнгээр солих
              baseBills[idx].amount = Number(ub.amount);
              baseBills[idx].paid = ub.status === 'paid';
            } else {
              // Байхгүй бол шинээр нэмэх
              baseBills.push({
                id: ub.id + 10000,
                name: billName,
                icon: typeToIcon[ub.utility_type],
                amount: Number(ub.amount),
                paid: ub.status === 'paid',
                color: typeToColor[ub.utility_type] || 'bg-gray-50 border-gray-200',
              });
            }
          }
        }
      }

      // 2.5. Тухайн хэрэглэгчийн нэхэмжлэх (invoices) — СӨХ хураамжийн бодит дүн
      if (profile) {
        const { data: invs } = await supabase
          .from('invoices')
          .select('*')
          .eq('resident_id', profile.id)
          .order('year', { ascending: false })
          .order('month', { ascending: false })
          .limit(12);
        setMyInvoices(invs || []);

        const thisMonthInv = invs?.find(i => i.year === currentYear && i.month === currentMonth);
        if (thisMonthInv) {
          const sokhBillIdx = baseBills.findIndex(b => /СӨХ|хураамж/i.test(b.name));
          const isPaid = thisMonthInv.status === 'paid';
          const due = isPaid ? Number(thisMonthInv.amount) : invoiceRemaining(thisMonthInv);
          if (sokhBillIdx >= 0) {
            baseBills[sokhBillIdx].amount = due;
            baseBills[sokhBillIdx].paid = isPaid;
            baseBills[sokhBillIdx].id = thisMonthInv.id + 50000;
          } else {
            baseBills.unshift({
              id: thisMonthInv.id + 50000,
              name: 'СӨХ сарын хураамж',
              icon: '🏢',
              amount: due,
              paid: isPaid,
              color: 'bg-blue-50 border-blue-200',
            });
          }
        }

        // Өмнөх сарын төлөгдөөгүй нэхэмжлэх (эхний үлдэгдэл, хоцорсон сар).
        // Нэхэмжлэх сар бүр тусдаа хадгалагддаг ч айлаас НИЙЛҮҮЛЖ нэг дүнгээр нэхнэ:
        // «СӨХ хураамж — нийт төлөх» = өмнөх саруудын үлдэгдэл + энэ сар, доор нь задаргаа.
        // Төлбөр орж ирэхэд хамгийн хуучин сараас нь эхэлж хаагдана.
        const pastUnpaid = (invs || [])
          .filter(i => i !== thisMonthInv && invoiceRemaining(i) > 0)
          .sort((a, b) => a.year - b.year || a.month - b.month);
        if (pastUnpaid.length > 0) {
          const sokhIdx = baseBills.findIndex(b => /СӨХ|хураамж/i.test(b.name));
          const cur = sokhIdx >= 0 ? baseBills[sokhIdx] : null;
          const detail: NonNullable<BillItem['detail']> = pastUnpaid.map(inv => ({
            label: `${inv.month}-р сар — ${/үлдэгдэл/i.test(inv.description || '') ? 'өмнөх үлдэгдэл' : 'хоцорсон'}`,
            amount: invoiceRemaining(inv),
          }));
          if (cur) detail.push({ label: `${currentMonth}-р сар`, amount: cur.amount, paid: cur.paid });
          const merged: BillItem = {
            id: (thisMonthInv?.id ?? pastUnpaid[pastUnpaid.length - 1].id) + 50000,
            name: 'СӨХ хураамж — нийт төлөх',
            icon: '🏢',
            amount: detail.reduce((s, d) => s + (d.paid ? 0 : d.amount), 0),
            paid: false,
            color: 'bg-red-50 border-red-200',
            detail,
          };
          if (sokhIdx >= 0) baseBills[sokhIdx] = merged; else baseBills.unshift(merged);
        }
      }

      // 0₮ төлбөрүүдийг нуух (ОСНААК тооцоогүй бол)
      setBills(baseBills.filter(b => b.amount > 0 || b.paid));

      // 3. Тухайн хэрэглэгчийн өр
      if (profile) {
        const { data: myResident } = await supabase
          .from('residents')
          .select('id, debt')
          .eq('sokh_id', params.id)
          .eq('phone', profile.phone)
          .limit(1)
          .single();

        if (myResident) {
          setTotalDebt(Number(myResident.debt || 0));
        }
      }

      // 4. Тухайн хэрэглэгчийн төлбөрийн түүх
      let payQuery = supabase
        .from('payments')
        .select('*')
        .eq('status', 'paid')
        .order('created_at', { ascending: false })
        .limit(20);

      if (profile) {
        payQuery = payQuery.eq('resident_id', profile.id);
      }

      const { data: payData } = await payQuery;
      setPayments(payData || []);

      // 5. СӨХ-ийн хураамж хүлээн авах данс (QR + дансны дугаар).
      //    RLS нь зөвхөн өөрийн СӨХ-ийн мөрийг л буцаана.
      const { data: bank } = await supabase
        .from('sokh_bank_accounts')
        .select('id, bank_name, account_number, account_holder, qr_image_url, note')
        .eq('sokh_id', params.id)
        .eq('is_active', true);
      // СӨХ олон данстай байж болно — оршин суугч өөрийн банкаа сонгоно.
      // sort_order-оор SQL талд эрэмбэлбэл миграц ажиллаагүй үед бүх мөр алга
      // болох тул эрэмбийг энд хийнэ (багана байхгүй бол id-гаар).
      setBankAccounts(((bank as BankAccount[]) || [])
        .slice().sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id));

      // 6. Даргатай тохирсон өр төлөх гэрээ.
      //    RLS (debt_agreements_select_own) нь өөрийн мөрийг л буцаадаг ч,
      //    resident_id-г мөн шүүнэ — policy тавигдаагүй тохиолдолд ч бусдын
      //    гэрээ харагдахгүй байх хоёр дахь хамгаалалт.
      if (profile) {
        const { data: agr } = await supabase
          .from('debt_agreements')
          .select('id, total_debt, status, agreed_payment_plan, signed_at, created_at')
          .eq('resident_id', profile.id)
          .in('status', ['pending', 'signed'])
          .order('created_at', { ascending: false });
        setAgreements((agr as DebtAgreement[]) || []);
      }

      setLoading(false);
    };
    fetchData();
  }, [params.id, profile]);

  // Гэрээг зөвшөөрөх. Клиент шууд UPDATE хийж чадахгүй (бичих эрхийг татсан)
  // тул сервер маршрутаар — тэнд өөрийн гэрээ мөн эсэхийг дахин шалгана.
  const signAgreement = async (a: DebtAgreement) => {
    const plan = a.agreed_payment_plan || {};
    if (!confirm(
      `${Number(a.total_debt).toLocaleString()}₮-ийг ${plan.months || 0} сард хуваан, ` +
      `сар бүр ${Number(plan.monthly_amount || 0).toLocaleString()}₮ төлөхөөр зөвшөөрөх үү?\n\n` +
      'Зөвшөөрсний дараа өөрчлөх бол СӨХ-ийн даргатайгаа ярина.'
    )) return;

    setSigningId(a.id);
    setSignError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setSignError('Дахин нэвтэрнэ үү.');
        setSigningId(null);
        return;
      }
      const res = await fetch('/api/residents/debt-agreement/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ agreementId: a.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSignError(data.error || 'Зөвшөөрч чадсангүй');
      } else {
        setAgreements(prev => prev.map(x =>
          x.id === a.id ? { ...x, status: 'signed', signed_at: data.agreement?.signed_at ?? null } : x
        ));
      }
    } catch {
      setSignError('Сервертэй холбогдож чадсангүй');
    }
    setSigningId(null);
  };

  const unpaidBills = bills.filter(b => !b.paid);
  const paidBills = bills.filter(b => b.paid);
  const unpaidTotal = unpaidBills.reduce((s, b) => s + b.amount, 0);

  // Өмнөх саруудын төлөгдсөн нэхэмжлэх. Үүнгүй бол сар солигдмогц «Төлсөн» жагсаалт
  // хоосорч, өчигдөр төлсөн нь алга болсон мэт харагддаг байв.
  const now = new Date();
  const pastPaid = myInvoices.filter(i =>
    i.status === 'paid' && i.year * 12 + i.month < now.getFullYear() * 12 + now.getMonth() + 1);

  // Сонгосон данс. СӨХ ганц данстай бол сонголт харагдахгүй — өмнөхтэй адил.
  const bankAccount = bankAccounts[Math.min(bankIdx, bankAccounts.length - 1)] || null;

  const startPay = (bill: BillItem) => {
    setPayingBill(bill);
    setQpayInvoice(null);
    setPaySuccess(false);
    setPaymentStep('select');
    setNoticeSent(false);
    setNoticeError('');
  };

  const selectQPay = async () => {
    if (!payingBill) return;
    setPaymentStep('qpay');
    setQpayLoading(true);

    try {
      const res = await fetch('/api/qpay/invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: payingBill.amount,
          description: `Хотол — ${payingBill.name}`,
          sokhId: Number(params.id),
          entityType: 'sokh',
        }),
      });
      const data = await res.json();
      if (data.invoice_id) {
        setQpayInvoice(data);
        startPolling(data.invoice_id, payingBill);
      }
    } catch (err) {
      console.error('QPay error:', err);
    }
    setQpayLoading(false);
  };

  const payAll = () => {
    startPay({ id: 0, name: 'Бүх төлбөр', icon: '💰', amount: unpaidTotal, paid: false, color: '' });
  };

  const startPolling = (invoiceId: string, bill: BillItem) => {
    setChecking(true);
    if (pollingRef.current) clearInterval(pollingRef.current);
    const interval = setInterval(async () => {
      try {
        const res = await fetch('/api/qpay/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ invoice_id: invoiceId }),
        });
        const data = await res.json();
        if (data.paid) {
          clearInterval(interval);
          setChecking(false);
          setPaySuccess(true);

          if (bill.id === 0) {
            setBills(prev => prev.map(b => ({ ...b, paid: true })));
          } else {
            setBills(prev => prev.map(b => b.id === bill.id ? { ...b, paid: true } : b));
          }

          // ⚠️ Төлбөрийн төлөвийг ЭНД бичихгүй. Дээрх өөрчлөлт нь зөвхөн
          // дэлгэц дээрх түр харагдац. Нэхэмжлэхийг "төлсөн" болгох, төлбөрийн
          // түүхэнд бичих ажлыг ЗӨВХӨН сервер (QPay callback / Wire webhook,
          // service_role) гүйцэтгэнэ — эс тэгвэл мөнгө төлөөгүй байж өрөө
          // арилгах боломж үүснэ.

          setTimeout(() => {
            setPayingBill(null);
            setPaySuccess(false);
            setQpayInvoice(null);
          }, 2500);
        }
      } catch {
        // QPay polling алдаа — дараагийн interval дахин шалгана
      }
    }, 3000);
    pollingRef.current = interval;

    // 5 минутын дараа polling зогсоох
    setTimeout(() => {
      clearInterval(interval);
      setChecking(false);
    }, 5 * 60 * 1000);
  };

  const closePayModal = () => {
    setPayingBill(null);
    setQpayInvoice(null);
    setChecking(false);
    setPaymentStep('select');
  };

  // Гүйлгээний утга — дарга мөнгө хэн төлснийг үүгээр таних тул тоот заавал орно
  // Байргүй «806 тоот» нь олон байртай СӨХ-д (ICTown: 6 блок) хэн болохыг тодорхойлдоггүй байв.
  // «2-1 806 тоот» / «33Б 73 тоот» хэлбэрийг хуулга оруулахад шууд таньдаг.
  const transferRef = profile?.apartment
    ? `${profile.building ? `${profile.building} ` : ''}${profile.apartment} тоот`
    : 'Тоотоо бичнэ үү';

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(''), 1500);
    } catch {
      // Клипбоард хаалттай хөтөч дээр — хэрэглэгч гараар хуулна
    }
  };

  // "Би шилжүүлсэн" — даргад мэдэгдэнэ. Өрийг ЭНД хасахгүй: төлбөрийн төлөв
  // солих эрх зөвхөн даргад (RLS нь ч status='pending'-ээс өөрөөр бичихийг хориглоно).
  const sendNotice = async () => {
    if (!payingBill || !profile) return;
    setNoticeError('');
    setNoticeSending(true);
    // Нэг төлбөрт нэг л мэдэгдэл. Өмнө нь товчийг дахин дарахад даргын самбарт
    // нэг айлын 5–6 мэдэгдэл давхардаж байсан (2026-11-04, ICTown).
    const { data: existing } = await supabase
      .from('payment_notices')
      .select('id')
      .eq('resident_id', profile.id)
      .eq('status', 'pending')
      .limit(1);
    if (existing && existing.length > 0) {
      setNoticeSending(false);
      setNoticeSent(true);
      return;
    }
    const { error } = await supabase.from('payment_notices').insert([{
      sokh_id: Number(params.id),
      resident_id: profile.id,
      amount: payingBill.amount,
      description: `${payingBill.name} — ${transferRef}`,
      status: 'pending',
    }]);
    setNoticeSending(false);
    if (error) {
      setNoticeError('Мэдэгдэл илгээж чадсангүй. Дахин оролдоно уу.');
      return;
    }
    setNoticeSent(true);
  };

  const PAYMENT_METHODS = [
    { name: 'QPay', color: '#00B140', textColor: 'white', action: 'qpay' },
  ];

  const timeAgo = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleDateString('mn-MN') + ' ' + d.toLocaleTimeString('mn-MN', { hour: '2-digit', minute: '2-digit' });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <p className="text-gray-400">Ачаалж байна...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-green-600 text-white px-4 py-4">
        <button onClick={() => router.push(`/sokh/${params.id}`)} className="text-white/80 text-sm mb-1">
          ← Буцах
        </button>
        <h1 className="text-lg font-bold">💰 Төлбөр</h1>
      </div>

      {/* Нийт үлдэгдэл */}
      <div className="px-4 -mt-3">
        <div className="bg-white rounded-xl shadow-sm p-4">
          <div className="flex justify-between items-center mb-1">
            <p className="text-xs text-gray-500">Нийт төлбөр</p>
            <p className="text-xs text-gray-500">Төлөгдөөгүй</p>
          </div>
          <div className="flex justify-between items-center">
            <p className="text-xl font-bold">{bills.reduce((s, b) => s + b.amount, 0).toLocaleString()}₮</p>
            <p className={`text-xl font-bold ${unpaidTotal > 0 ? 'text-red-500' : 'text-green-500'}`}>
              {unpaidTotal > 0 ? `${unpaidTotal.toLocaleString()}₮` : 'Төлсөн ✓'}
            </p>
          </div>
          {(bankAccount || PAYMENTS_ENABLED) && unpaidTotal > 0 && (
            <button
              onClick={payAll}
              className="w-full mt-3 bg-green-600 text-white py-3 rounded-xl font-medium active:bg-green-700 transition"
            >
              Бүгдийг төлөх ({unpaidTotal.toLocaleString()}₮)
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mx-4 mt-4 bg-gray-100 rounded-xl p-1">
        <button
          onClick={() => setActiveTab('bills')}
          className={`flex-1 py-2 rounded-lg text-sm font-medium transition ${
            activeTab === 'bills' ? 'bg-white shadow-sm' : 'text-gray-500'
          }`}
        >
          Төлбөрүүд
        </button>
        <button
          onClick={() => setActiveTab('history')}
          className={`flex-1 py-2 rounded-lg text-sm font-medium transition ${
            activeTab === 'history' ? 'bg-white shadow-sm' : 'text-gray-500'
          }`}
        >
          Түүх
        </button>
      </div>

      {/* Bills tab */}
      {activeTab === 'bills' && (
        <div className="px-4 py-4">
          {/* Төлөгдөөгүй */}
          {unpaidBills.length > 0 && (
            <>
              <h2 className="text-sm font-semibold text-gray-500 mb-3">ТӨЛӨГДӨӨГҮЙ</h2>
              <div className="space-y-2 mb-6">
                {unpaidBills.map(bill => (
                  <div key={bill.id} className={`rounded-xl p-3 border ${bill.color}`}>
                    <div className="flex items-center gap-3">
                      <span className="text-xl">{bill.icon}</span>
                      <div className="flex-1">
                        <p className="font-medium text-sm">{bill.name}</p>
                        {bill.detail && (
                          <div className="mt-0.5 mb-1 space-y-0.5">
                            {bill.detail.map(d => (
                              <p key={d.label} className="text-[11px] text-gray-500 flex justify-between gap-2">
                                <span>{d.label}</span>
                                <span className={d.paid ? 'text-green-600' : ''}>{d.paid ? 'төлсөн' : `${d.amount.toLocaleString()}₮`}</span>
                              </p>
                            ))}
                          </div>
                        )}
                        <p className="text-red-500 font-semibold text-sm">{bill.amount.toLocaleString()}₮</p>
                      </div>
                      {(bankAccount || PAYMENTS_ENABLED) && (
                        <button
                          onClick={() => startPay(bill)}
                          className="px-4 py-2 bg-green-600 text-white text-xs font-medium rounded-lg active:bg-green-700"
                        >
                          Төлөх
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Төлсөн */}
          {(paidBills.length > 0 || pastPaid.length > 0) && (
            <>
              <h2 className="text-sm font-semibold text-gray-500 mb-3">ТӨЛСӨН ✓</h2>
              <div className="space-y-2">
                {paidBills.map(bill => (
                  <div key={bill.id} className="rounded-xl p-3 border bg-green-50 border-green-200 opacity-75">
                    <div className="flex items-center gap-3">
                      <span className="text-xl">{bill.icon}</span>
                      <div className="flex-1">
                        <p className="font-medium text-sm text-gray-600">{bill.name}</p>
                        <p className="text-green-600 text-sm">{bill.amount.toLocaleString()}₮</p>
                      </div>
                      <span className="text-green-500 text-sm font-medium">Төлсөн ✓</span>
                    </div>
                  </div>
                ))}
                {pastPaid.map(inv => (
                  <div key={`inv-${inv.id}`} className="rounded-xl p-3 border bg-green-50 border-green-200 opacity-75">
                    <div className="flex items-center gap-3">
                      <span className="text-xl">🏢</span>
                      <div className="flex-1">
                        <p className="font-medium text-sm text-gray-600">{inv.year} оны {inv.month}-р сар</p>
                        <p className="text-green-600 text-sm">{Number(inv.amount).toLocaleString()}₮</p>
                      </div>
                      <span className="text-green-500 text-sm font-medium">Төлсөн ✓</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* History tab */}
      {activeTab === 'history' && (
        <div className="px-4 py-4">
          {/* Даргатай тохирсон өр төлөх хуваарь */}
          {agreements.length > 0 && (
            <div className="mb-6">
              <h2 className="text-sm font-semibold text-gray-500 mb-3">МИНИЙ ТОХИРОЛЦСОН ГЭРЭЭ</h2>
              {agreements.map(a => {
                const plan = a.agreed_payment_plan || {};
                const items = plan.installments || [];
                const nextItem = items.find(it => new Date(it.due_date) >= new Date());
                return (
                  <div key={a.id} className="bg-white rounded-xl border border-amber-200 overflow-hidden mb-3">
                    <div className="bg-amber-50 px-4 py-3 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-semibold text-amber-900">
                          🤝 {Number(a.total_debt).toLocaleString()}₮-ийг {plan.months || items.length} сард хуваан төлөх
                        </p>
                        <p className="text-[11px] text-amber-700 mt-0.5">
                          {a.status === 'signed'
                            ? `Зөвшөөрсөн${a.signed_at ? ' · ' + new Date(a.signed_at).toLocaleDateString('mn-MN') : ''}`
                            : 'СӨХ-ийн даргаас санал болгосон — хараахан баталгаажаагүй'}
                        </p>
                      </div>
                      <span className={`text-[10px] px-2 py-1 rounded-full font-medium shrink-0 ${
                        a.status === 'signed' ? 'bg-green-100 text-green-700' : 'bg-amber-200 text-amber-800'
                      }`}>
                        {a.status === 'signed' ? 'Хүчинтэй' : 'Хүлээгдэж буй'}
                      </span>
                    </div>

                    {items.length > 0 ? (
                      <div className="divide-y">
                        {items.map(it => {
                          const isNext = nextItem && it.no === nextItem.no;
                          const isPast = new Date(it.due_date) < new Date();
                          return (
                            <div
                              key={it.no}
                              className={`px-4 py-2.5 flex items-center justify-between ${isNext ? 'bg-blue-50' : ''}`}
                            >
                              <div className="flex items-center gap-2.5">
                                <span className={`w-6 h-6 rounded-full text-[11px] flex items-center justify-center font-medium ${
                                  isNext ? 'bg-blue-600 text-white' : isPast ? 'bg-gray-100 text-gray-400' : 'bg-gray-100 text-gray-600'
                                }`}>
                                  {it.no}
                                </span>
                                <div>
                                  <p className={`text-sm ${isPast && !isNext ? 'text-gray-400' : 'text-gray-800'}`}>
                                    {new Date(it.due_date).toLocaleDateString('mn-MN', { year: 'numeric', month: 'long' })}
                                  </p>
                                  {isNext && <p className="text-[10px] text-blue-600 font-medium">Дараагийн төлөлт</p>}
                                </div>
                              </div>
                              <span className={`text-sm font-semibold ${isPast && !isNext ? 'text-gray-400' : 'text-gray-800'}`}>
                                {Number(it.amount).toLocaleString()}₮
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="px-4 py-3 text-xs text-gray-400">Хуваарь оруулаагүй байна.</p>
                    )}

                    {plan.note && (
                      <p className="px-4 py-2.5 text-xs text-gray-500 bg-gray-50 border-t">📝 {plan.note}</p>
                    )}

                    {a.status === 'pending' ? (
                      <div className="px-4 py-3 border-t bg-gray-50">
                        <p className="text-[11px] text-gray-600 mb-2.5">
                          Энэ хуваарийг хүлээн зөвшөөрч байвал доорх товчийг дарна уу.
                          Зөвшөөрсний дараа хуваарь тань баталгаажна.
                        </p>
                        <button
                          onClick={() => signAgreement(a)}
                          disabled={signingId === a.id}
                          className="w-full bg-green-600 text-white py-3 rounded-xl text-sm font-semibold active:bg-green-700 disabled:opacity-50"
                        >
                          {signingId === a.id ? 'Илгээж байна...' : '✓ Гэрээг зөвшөөрөх'}
                        </button>
                        {signError && <p className="text-xs text-red-600 mt-2">{signError}</p>}
                      </div>
                    ) : (
                      <p className="px-4 py-2.5 text-[11px] text-gray-500 bg-gray-50 border-t">
                        Хуваарийн дагуу төлбөрөө хийхэд өр тань буурна. Асуух зүйл байвал
                        СӨХ-ийн даргатайгаа холбогдоно уу.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <h2 className="text-sm font-semibold text-gray-500 mb-3">ТӨЛБӨРИЙН ТҮҮХ</h2>
          {payments.length === 0 ? (
            <div className="bg-white rounded-xl p-6 text-center">
              <p className="text-gray-400">Төлбөрийн түүх байхгүй</p>
            </div>
          ) : (
            <div className="space-y-2">
              {payments.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setReceiptPayment(p)}
                  className="w-full bg-white rounded-xl p-3 flex justify-between items-center hover:bg-gray-50 active:scale-[0.99] transition text-left"
                >
                  <div>
                    <p className="font-medium text-sm">{p.description || 'Сарын төлбөр'}</p>
                    <p className="text-xs text-gray-400">{timeAgo(p.created_at)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-green-600 font-semibold text-sm">
                      -{(p.amount || 0).toLocaleString()}₮
                    </span>
                    <span className="text-gray-300 text-xs">›</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Төлбөр төлөх modal */}
      {payingBill && !paySuccess && (
        <div className="fixed inset-0 bg-black/50 flex items-end justify-center z-50" onClick={closePayModal}>
          <div
            className="bg-white w-full max-w-[430px] rounded-t-2xl p-6 max-h-[85vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-4"></div>
            <h2 className="text-lg font-bold mb-1">Төлбөр төлөх</h2>
            <p className="text-sm text-gray-500 mb-4">{payingBill.name} — {payingBill.amount.toLocaleString()}₮</p>

            {/* Step 1: Төлбөрийн арга сонгох */}
            {paymentStep === 'select' && (
              <>
                {/* СӨХ-ийн данс руу шууд шилжүүлэх — банкны QR */}
                {bankAccount && (
                  <div className="border-2 border-green-200 bg-green-50/50 rounded-2xl p-4 mb-5">
                    {/* СӨХ олон данстай бол банкаа сонгоно — өөрийн банкны
                        дотор шилжүүлбэл шимтгэлгүй, шууд ордог. */}
                    {bankAccounts.length > 1 && (
                      <>
                        <p className="text-[11px] text-gray-500 mb-1.5">Банкаа сонгоно уу</p>
                        <div className="flex flex-wrap gap-1.5 mb-3">
                          {bankAccounts.map((b, i) => (
                            <button
                              key={b.account_number}
                              onClick={() => setBankIdx(i)}
                              className={`px-3 py-1.5 rounded-full text-xs border transition ${
                                i === bankIdx
                                  ? 'bg-green-600 text-white border-green-600'
                                  : 'bg-white text-gray-600 border-gray-200'}`}
                            >
                              {b.bank_name}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    {/* Гүйлгээний утга — QR-аас ӨМНӨ: QR уншуулахад утга автоматаар бөглөгддөггүй тул
                        эхлээд хуулж аваад банкны аппын «утга» талбарт буулгана. */}
                    <div className="bg-white border-2 border-amber-300 rounded-xl px-3 py-2.5 mb-3">
                      <p className="text-[11px] text-amber-800 font-medium">1. Гүйлгээний утгаа хуулж аваарай</p>
                      <div className="flex items-center justify-between gap-2 mt-1">
                        <p className="font-bold text-lg truncate">{transferRef}</p>
                        <button
                          onClick={() => copy(transferRef, 'ref')}
                          className={`text-sm font-semibold shrink-0 px-3 py-1.5 rounded-lg ${
                            copied === 'ref' ? 'bg-green-600 text-white' : 'bg-amber-500 text-white'}`}
                        >
                          {copied === 'ref' ? 'Хууллаа ✓' : '📋 Хуулах'}
                        </button>
                      </div>
                      <p className="text-[11px] text-gray-500 mt-1">
                        2. Банкны аппад {bankAccount.qr_image_url ? 'QR уншуулаад' : 'шилжүүлэхдээ'} «Гүйлгээний утга» талбарт буулгана уу
                      </p>
                    </div>

                    {bankAccount.qr_image_url ? (
                      <>
                        <div className="bg-white rounded-xl p-3 mb-3">
                          <img
                            src={bankAccount.qr_image_url}
                            alt="СӨХ-ийн банкны QR"
                            className="w-44 h-44 mx-auto object-contain"
                          />
                        </div>
                        <p className="text-xs text-gray-600 text-center mb-4">
                          Банкны аппаараа QR-ыг уншуулж, дүн болон хуулсан утгаа оруулна уу
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-gray-600 mb-3">
                        Банкны аппаараа доорх данс руу шилжүүлнэ үү
                      </p>
                    )}

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="text-[10px] text-gray-400">Дүн</p>
                          <p className="font-bold text-base">{payingBill.amount.toLocaleString()}₮</p>
                        </div>
                        <button
                          onClick={() => copy(String(payingBill.amount), 'amount')}
                          className="text-xs text-blue-600 font-medium shrink-0 px-2 py-1"
                        >
                          {copied === 'amount' ? 'Хууллаа ✓' : 'Хуулах'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="text-[10px] text-gray-400">{bankAccount.bank_name} · данс</p>
                          <p className="font-bold text-base truncate">{bankAccount.account_number}</p>
                          <p className="text-[11px] text-gray-500 truncate">{bankAccount.account_holder}</p>
                        </div>
                        <button
                          onClick={() => copy(bankAccount.account_number, 'acc')}
                          className="text-xs text-blue-600 font-medium shrink-0 px-2 py-1"
                        >
                          {copied === 'acc' ? 'Хууллаа ✓' : 'Хуулах'}
                        </button>
                      </div>

                    </div>

                    <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg p-2.5 mt-3 leading-relaxed">
                      ⚠️ Гүйлгээний утгад <b>тоотоо заавал</b> бичнэ үү. Эс бөгөөс таны төлбөр
                      хэн төлснийг СӨХ таних боломжгүй.
                      {bankAccount.note && <><br />{bankAccount.note}</>}
                    </p>
                    {/* Шилжүүлсний дараа даргад мэдэгдэх — өрийг ЭНД хасахгүй,
                        зөвхөн дарга банкны хуулгатай тулгаж баталгаажуулна */}
                    {noticeSent ? (
                      <div className="bg-green-100 border border-green-300 rounded-xl p-3 mt-3 text-center">
                        <p className="text-sm text-green-800 font-medium">✓ СӨХ-д мэдэгдлээ</p>
                        <p className="text-[11px] text-green-700 mt-0.5">
                          Дарга банкны хуулгатай тулгаж баталгаажуулмагц төлбөрийн түүхэнд орно.
                          Дахин мэдэгдэх шаардлагагүй.
                        </p>
                      </div>
                    ) : (
                      <button
                        onClick={sendNotice}
                        disabled={noticeSending || !profile}
                        className="w-full mt-3 bg-green-600 text-white py-3 rounded-xl font-semibold text-sm active:bg-green-700 disabled:opacity-50"
                      >
                        {noticeSending ? 'Илгээж байна...' : 'Би шилжүүлсэн — СӨХ-д мэдэгдэх'}
                      </button>
                    )}
                    {noticeError && <p className="text-xs text-red-600 mt-2">{noticeError}</p>}

                    <p className="text-[11px] text-gray-500 mt-2 leading-relaxed">
                      Шилжүүлээд дээрх товчийг дарвал СӨХ-ийн даргад мэдэгдэл очно.
                      Баталгаажуулалт ихэвчлэн 1 ажлын өдөрт багтдаг.
                    </p>
                  </div>
                )}

                {/* QPay — production түлхүүр бэлэн болоход л харагдана */}
                {PAYMENTS_ENABLED && (
                  <>
                    <h3 className="text-xs font-semibold text-gray-400 mb-3">ТӨЛБӨРИЙН СИСТЕМ</h3>
                    <div className="grid grid-cols-2 gap-3 mb-5">
                      {PAYMENT_METHODS.map(pm => (
                        <button
                          key={pm.name}
                          onClick={pm.action === 'qpay' ? selectQPay : undefined}
                          className="flex flex-col items-center gap-2 p-4 rounded-2xl border-2 border-gray-100 hover:border-gray-300 active:scale-95 transition"
                        >
                          <div
                            className="w-14 h-14 rounded-2xl flex items-center justify-center shadow-sm"
                            style={{ backgroundColor: pm.color }}
                          >
                            <span className="text-white font-bold text-xs">{pm.name}</span>
                          </div>
                          <span className="text-sm font-medium text-gray-700">{pm.name}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {!bankAccount && !PAYMENTS_ENABLED && (
                  <div className="bg-gray-50 border rounded-2xl p-4 mb-4">
                    <p className="text-sm text-gray-600 leading-relaxed">
                      Танай СӨХ төлбөр хүлээн авах дансаа хараахан оруулаагүй байна.
                      СӨХ-ийнхөө даргад хандаж, дансны мэдээллийг нь асууна уу.
                    </p>
                  </div>
                )}
              </>
            )}

            {/* Step 2: QPay QR */}
            {paymentStep === 'qpay' && (
              <>
                {qpayLoading && (
                  <div className="text-center py-8">
                    <div className="animate-spin text-3xl mb-3">⏳</div>
                    <p className="text-gray-500 text-sm">QPay invoice үүсгэж байна...</p>
                  </div>
                )}

                {qpayInvoice && !qpayLoading && (
                  <>
                    <div className="text-center mb-4">
                      <div className="bg-white border-2 border-gray-200 rounded-2xl p-4 inline-block">
                        <img
                          src={`data:image/png;base64,${qpayInvoice.qr_image}`}
                          alt="QPay QR"
                          className="w-48 h-48 mx-auto"
                        />
                      </div>
                      <p className="text-xs text-gray-500 mt-2">QR кодыг банкны апп-аар уншуулна уу</p>
                    </div>

                    {checking && (
                      <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 mb-4 flex items-center gap-2">
                        <div className="animate-spin text-lg">⏳</div>
                        <p className="text-sm text-blue-700">Төлбөр хүлээж байна...</p>
                      </div>
                    )}

                    {qpayInvoice.urls && qpayInvoice.urls.length > 0 && (
                      <>
                        <h3 className="text-xs font-semibold text-gray-400 mb-3">АПП-ААР НЭЭХ</h3>
                        <div className="grid grid-cols-4 gap-2 mb-4">
                          {qpayInvoice.urls.slice(0, 12).map((bank, i) => (
                            <a
                              key={i}
                              href={bank.link}
                              className="flex flex-col items-center gap-1 p-2 rounded-xl hover:bg-gray-50 active:scale-95 transition"
                            >
                              {bank.logo ? (
                                <img src={bank.logo} alt={bank.name} className="w-11 h-11 rounded-xl" />
                              ) : (
                                <div className="w-11 h-11 bg-blue-600 rounded-xl flex items-center justify-center">
                                  <span className="text-white text-xs font-bold">{bank.name.slice(0, 2)}</span>
                                </div>
                              )}
                              <span className="text-[10px] text-gray-600 text-center leading-tight">{bank.name}</span>
                            </a>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                )}

                <button
                  onClick={() => setPaymentStep('select')}
                  className="w-full py-3 rounded-xl font-semibold text-sm border border-gray-300 text-gray-600 mb-2"
                >
                  ← Буцах
                </button>
              </>
            )}

            <button
              onClick={closePayModal}
              className="w-full py-3 rounded-xl font-semibold text-sm border border-gray-300 text-gray-600"
            >
              Цуцлах
            </button>
          </div>
        </div>
      )}

      {/* Амжилттай */}
      {paySuccess && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl p-8 mx-4 text-center max-w-[350px]">
            <div className="text-5xl mb-3">✅</div>
            <h2 className="text-lg font-bold mb-1">Амжилттай!</h2>
            <p className="text-sm text-gray-500">{payingBill?.name} — {payingBill?.amount.toLocaleString()}₮ төлөгдлөө</p>
          </div>
        </div>
      )}

      {/* Receipt Modal */}
      {receiptPayment && (
        <div className="fixed inset-0 bg-black/50 flex items-end justify-center z-50" onClick={() => setReceiptPayment(null)}>
          <div
            className="bg-white w-full max-w-[430px] rounded-t-2xl p-6"
            onClick={e => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-4"></div>

            {/* Receipt card */}
            <div id="receipt-content" className="bg-gray-50 rounded-2xl p-5 mb-4">
              <div className="text-center mb-4">
                <div className="text-3xl mb-1">🧾</div>
                <h3 className="font-bold text-lg">Төлбөрийн баримт</h3>
                <p className="text-xs text-gray-400">#{String(receiptPayment.id).padStart(6, '0')}</p>
              </div>

              <div className="border-t border-dashed border-gray-300 my-3"></div>

              <div className="space-y-2.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-500">Төлбөр</span>
                  <span className="font-medium">{receiptPayment.description || 'Сарын төлбөр'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Дүн</span>
                  <span className="font-bold text-green-600">{(receiptPayment.amount || 0).toLocaleString()}₮</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Огноо</span>
                  <span className="font-medium">{timeAgo(receiptPayment.created_at || receiptPayment.paid_at)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Төлөв</span>
                  <span className="text-green-600 font-medium">Төлөгдсөн ✓</span>
                </div>
                {profile && (
                  <>
                    <div className="border-t border-dashed border-gray-300 my-2"></div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Нэр</span>
                      <span className="font-medium">{profile.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Тоот</span>
                      <span className="font-medium">{profile.apartment}</span>
                    </div>
                  </>
                )}
              </div>

              <div className="border-t border-dashed border-gray-300 my-3"></div>
              <p className="text-center text-[10px] text-gray-400">Баримт автоматаар үүсгэгдсэн</p>
            </div>

            {/* Actions */}
            <div className="grid grid-cols-2 gap-3 mb-3">
              <button
                onClick={() => {
                  const text = `🧾 Төлбөрийн баримт #${String(receiptPayment.id).padStart(6, '0')}\n${receiptPayment.description || 'Сарын төлбөр'}\nДүн: ${(receiptPayment.amount || 0).toLocaleString()}₮\nОгноо: ${timeAgo(receiptPayment.created_at || receiptPayment.paid_at)}\nТөлөв: Төлөгдсөн ✓${profile ? `\nНэр: ${profile.name}\nТоот: ${profile.apartment}` : ''}`;
                  if (navigator.share) {
                    navigator.share({ title: 'Төлбөрийн баримт', text });
                  } else {
                    navigator.clipboard.writeText(text);
                    alert('Хуулагдлаа!');
                  }
                }}
                className="py-3 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 transition"
              >
                📤 Хуваалцах
              </button>
              <button
                onClick={() => {
                  const text = `🧾 Төлбөрийн баримт #${String(receiptPayment.id).padStart(6, '0')}\n${receiptPayment.description || 'Сарын төлбөр'}\nДүн: ${(receiptPayment.amount || 0).toLocaleString()}₮\nОгноо: ${timeAgo(receiptPayment.created_at || receiptPayment.paid_at)}\nТөлөв: Төлөгдсөн ✓${profile ? `\nНэр: ${profile.name}\nТоот: ${profile.apartment}` : ''}`;
                  navigator.clipboard.writeText(text);
                  alert('Хуулагдлаа!');
                }}
                className="py-3 rounded-xl text-sm font-medium bg-gray-100 text-gray-700 hover:bg-gray-200 transition"
              >
                📋 Хуулах
              </button>
            </div>

            <button
              onClick={() => setReceiptPayment(null)}
              className="w-full py-3 rounded-xl text-sm font-medium border border-gray-300 text-gray-600"
            >
              Хаах
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
