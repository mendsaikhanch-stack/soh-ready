// Төсөв (төлөвлөгөө) ба бодит зарлагын тулгалт — төлөгдөөгүй ҮҮРЭГ дараа сард ӨГЛӨГ болж шилжинэ.
//
// Яагаад: ICTown-ий дарга (2026-12-01) — 10-р сарын лифтний төлбөр 11/19-нд төлөгдсөн. Сар тус
// бүрийг тусад нь харьцуулахад 10-р сард «төлөвлөгөө 1,496,000 / бодит 0 = хэмнэлт», 11-р сард
// «гүйцэтгэл 100%» гэж гарч, 11-р сарын лифтний төлбөр төлөгдөөгүй үлдсэн нь харагдахгүй байв.
//
// Дүрэм:
//   - Бодит зарлага = тухайн сард ДАНСНААС ГАРСАН мөнгө (budget_items.year/month = төлсөн сар).
//   - ҮҮРЭГ ангилал (цалин, НДШ, татвар, лифт, хог, цахилгаан…): тухайн сард төлөх ёстой =
//     сарын төлөвлөгөө + өмнөх сараас шилжсэн өглөг. Төлбөр эхлээд хуучин өглөгийг хаана
//     (айлын нэхэмжлэхтэй ижил — хамгийн хуучнаас). Дутуу нь дараа сард шилжинэ.
//   - ЧӨЛӨӨТ ангилал (засвар, материал, бичиг хэрэг…): зарцуулаагүй төсөв өр БИШ — хэмнэлт, шилжихгүй.
//   - Төлөвлөгөөнөөс хэтэрсэн төлбөр дараа сард «урьдчилгаа» болж шилжихгүй (хэтрэлт гэж харагдана).

/** Сар бүр заавал төлөх үүрэгтэй ангилал — төлөгдөөгүй бол өглөг болно */
export const OBLIGATION_CATEGORIES = new Set([
  'salary', 'contract', 'si', 'tax', 'elevator', 'garbage', 'electricity', 'water',
  'heating', 'security', 'software', 'insurance',
]);

export interface PlanLike { year: number; month: number; category: string; planned_amount: number | string }
export interface ExpenseLike { year: number; month: number; category?: string | null; amount: number | string }

export interface PlanCarryRow {
  category: string;
  /** Үүрэг (өглөг болж шилждэг) эсэх */
  obligation: boolean;
  /** Энэ сарын төлөвлөгөө (байхгүй бол 0) */
  planned: number;
  hasPlan: boolean;
  /** Өмнөх саруудаас шилжсэн төлөгдөөгүй өглөг */
  carryIn: number;
  /** Нийт төлөх = planned + carryIn */
  due: number;
  /** Энэ сард бодитоор төлсөн */
  paid: number;
  /** Төлсний дотор өмнөх сарын өглөгт тооцогдсон хэсэг */
  paidToCarry: number;
  /** due − paid (эерэг үед): үүрэг бол шилжих өглөг, чөлөөт бол хэмнэлт */
  remaining: number;
  /** paid − due (эерэг үед): хэтрэлт */
  over: number;
  /** Дараа сард шилжих өглөг (зөвхөн үүрэг ангилал) */
  carryOut: number;
}

const key = (y: number, m: number) => y * 12 + (m - 1);

/** Тухайн сарын ангилал бүрийн төлөвлөгөө / шилжсэн өглөг / бодит төлөлт. Төлөвлөгөө, зардал аль нь ч байхгүй ангилал орохгүй. */
export function planCarry(plans: PlanLike[], expenses: ExpenseLike[], year: number, month: number): PlanCarryRow[] {
  const target = key(year, month);
  const planBy = new Map<string, Map<number, number>>();
  const paidBy = new Map<string, Map<number, number>>();
  const add = (by: Map<string, Map<number, number>>, cat: string, k: number, v: number) => {
    const m = by.get(cat) || new Map<number, number>();
    m.set(k, (m.get(k) || 0) + v);
    by.set(cat, m);
  };
  for (const p of plans) add(planBy, p.category, key(p.year, p.month), Number(p.planned_amount) || 0);
  for (const e of expenses) add(paidBy, e.category || 'other', key(e.year, e.month), Number(e.amount) || 0);

  const rows: PlanCarryRow[] = [];
  for (const category of new Set([...planBy.keys(), ...paidBy.keys()])) {
    const planM = planBy.get(category) || new Map<number, number>();
    const paidM = paidBy.get(category) || new Map<number, number>();
    const obligation = OBLIGATION_CATEGORIES.has(category);

    let carryIn = 0;
    if (obligation && planM.size) {
      const first = Math.min(...planM.keys());
      for (let k = first; k < target; k++) {
        carryIn = Math.max(0, carryIn + (planM.get(k) || 0) - (paidM.get(k) || 0));
      }
    }
    const hasPlan = planM.has(target);
    const planned = planM.get(target) || 0;
    const paid = paidM.get(target) || 0;
    if (!hasPlan && !paid && !carryIn) continue;

    const due = planned + carryIn;
    const remaining = Math.max(0, due - paid);
    rows.push({
      category, obligation, planned, hasPlan, carryIn, due, paid,
      paidToCarry: Math.min(paid, carryIn),
      remaining,
      over: Math.max(0, paid - due),
      carryOut: obligation ? remaining : 0,
    });
  }
  // Том дүнтэй нь дээр
  return rows.sort((a, b) => Math.max(b.due, b.paid) - Math.max(a.due, a.paid));
}

export interface PlanCarryTotals { planned: number; carryIn: number; due: number; paid: number; carryOut: number; saved: number; over: number }

export function planCarryTotals(rows: PlanCarryRow[]): PlanCarryTotals {
  const t: PlanCarryTotals = { planned: 0, carryIn: 0, due: 0, paid: 0, carryOut: 0, saved: 0, over: 0 };
  for (const r of rows) {
    t.planned += r.planned; t.carryIn += r.carryIn; t.due += r.due; t.paid += r.paid;
    t.carryOut += r.carryOut; t.over += r.over;
    if (!r.obligation) t.saved += r.remaining;
  }
  return t;
}
