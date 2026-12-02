// Тооцсон боловч ОЛГООГҮЙ цалин (payroll_entries.status = 'draft') — зардалд тухайн сардаа орно.
//
// Яагаад (хэрэглэгч 2026-12-02, Өрнөлт СӨХ-ээс эхэлсэн, бүх СӨХ-д): жижиг СӨХ-ийн дарга мөнгө хүрэлцэхгүйгээс
// цалингаа авдаггүй. Гэвч тэр цалин СӨХ-ийн ЗАРДАЛ мөн — тайланд сар бүр харагдаж, аваагүй хэсэг нь
// СӨХ-ийн өглөг (хасах) болж үлдэх ёстой. Эс бөгөөс СӨХ «ашигтай» мэт харагдана.
//
// Дүрэм:
//   - «Цалин» хуудсанд «Бодсон» (draft) мөр = тооцсон, олгоогүй → тухайн сарын зардалд «олгоогүй» тэмдэгтэй орно.
//   - «Олгосон» дарахад payroll хуудас budget_items-д жинхэнэ зардал бичнэ, мөр нь paid болж эндээс гарна
//     (давхар тоологдохгүй).
//   - Дансны МӨНГӨН үлдэгдэлд НӨЛӨӨЛӨХГҮЙ — дансаас гараагүй. Үлдэгдлийг budget_items-ээс л тооцно.
//   - Удирдлагын (дарга, гүйцэтгэх захирал, менежер) цалин → «Удирдлагын зардал» (admin), бусад нь «Цалин».

/** Удирдлагын албан тушаал — цалин нь «Удирдлагын зардал» ангилалд орно */
export const MANAGEMENT_ROLES = new Set(['director', 'manager']);

export const payrollCategory = (role: string | null | undefined): 'admin' | 'salary' =>
  MANAGEMENT_ROLES.has(String(role || '')) ? 'admin' : 'salary';

export interface PayrollLike {
  id: number; staff_name: string; role?: string | null; year: number; month: number;
  base_salary: number | string; bonus?: number | string | null; si_employer?: number | string | null;
  status: string;
}

/** СӨХ-д ногдох нийт өртөг = үндсэн цалин + нэмэгдэл + ажил олгогчийн НДШ («Олгосон» дарахад бичигддэгтэй ижил) */
export const payrollCost = (e: PayrollLike): number =>
  (Number(e.base_salary) || 0) + (Number(e.bonus) || 0) + (Number(e.si_employer) || 0);

export interface AccruedItem {
  /** Сөрөг id — budget_items-ийн мөртэй давхцахгүй, засах/устгах боломжгүйг илтгэнэ */
  id: number; accrued: true; type: 'expense';
  category: string; name: string; description: string; amount: number; month: number; year: number;
}

/** Олгоогүй (draft) цалингийн мөрүүдийг зардлын мөрийн хэлбэрт оруулна. Олгосон мөр орохгүй. */
export function accruedPayrollItems(entries: PayrollLike[]): AccruedItem[] {
  return entries
    .filter((e) => e.status === 'draft' && payrollCost(e) > 0)
    .map((e) => ({
      id: -e.id, accrued: true as const, type: 'expense' as const,
      category: payrollCategory(e.role),
      name: `Цалин — ${e.staff_name} (олгоогүй)`,
      description: `${e.staff_name} — тооцсон, олгоогүй цалин (СӨХ-ийн өглөг)`,
      amount: payrollCost(e), month: Number(e.month), year: Number(e.year),
    }));
}
