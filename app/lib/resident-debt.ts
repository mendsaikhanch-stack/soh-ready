// Оршин суугчийн өрийг НЭХЭМЖЛЭХЭЭС тооцно (админы «Төлбөр & Орлого»-той нэг эх сурвалж).
//
// Яагаад: residents.debt бол тусдаа хадгалсан тоо, зөвхөн auto_invoice_from-той СӨХ-д cron
// дахин тооцдог. Бусад СӨХ-д нэхэмжлэх «төлөгдсөн» болсон ч энэ тоо хоцорч үлдэн, админд
// төлсөн атлаа оршин суугчид өртэй харагддаг байв (Хос сувд, 2027-01-01: 22 айл).
// Нэхэмжлэхгүй айлд (зөвхөн эхний үлдэгдэл оруулсан СӨХ) хадгалсан тоо хэвээр.

export interface DebtInvoice {
  year: number;
  month: number;
  amount: number;
  previous_balance?: number | null;
  total_amount?: number | null;
  paid_amount: number | null;
  status: string;
  due_date?: string | null;
}

const OPEN = ['pending', 'overdue', 'partial'];

/** Өмнөх сарын болон хугацаа нь хэтэрсэн нэхэмжлэхийн үлдэгдэл */
export function residentPastDebt(
  storedDebt: number | null | undefined,
  invoices: DebtInvoice[],
  now: Date = new Date(),
): number {
  if (invoices.length === 0) return Number(storedDebt) || 0;
  const curKey = now.getFullYear() * 12 + now.getMonth() + 1;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return invoices
    .filter((i) => OPEN.includes(i.status))
    .filter((i) => i.year * 12 + i.month < curKey || (!!i.due_date && i.due_date.slice(0, 10) < today))
    .reduce((sum, i) => {
      const total = Number(i.total_amount ?? Number(i.amount) + Number(i.previous_balance || 0));
      return sum + Math.max(0, total - Number(i.paid_amount || 0));
    }, 0);
}
