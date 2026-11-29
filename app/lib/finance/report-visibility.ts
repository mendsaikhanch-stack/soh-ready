// Оршин суугчдад харагдах сарын санхүүгийн товч тайлангийн нийтлэх дүрэм.
//
// Хэрэглэгчийн шийдвэр (2026-11-29): тухайн сарын тайлан оршин суугчдад зөвхөн тэр сарын
// СҮҮЛИЙН ӨДӨР (Улаанбаатарын цагаар 00:00)-өөс эхэлж харагдана. Сарын дундуур бүрэн бус,
// хуулга оруулаагүй тоо гарч төөрөгдүүлэхээс сэргийлнэ. Дарга өөрийн хуудаснаас үргэлж харна.

import { ubDate } from '@/app/lib/finance/period';

/** Сарын сүүлийн өдөр 'YYYY-MM-DD' */
export function lastDayOf(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0)).getUTCDate(); // month: 1–12 → дараа сарын 0 = энэ сарын сүүлч
  return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Улаанбаатарын өнөөдөр 'YYYY-MM-DD' */
export const ubToday = (now: Date = new Date()) => ubDate(now.toISOString());

export function isPublished(year: number, month: number, now: Date = new Date()): boolean {
  return ubToday(now) >= lastDayOf(year, month);
}

/** Хамгийн сүүлд нийтлэгдсэн сар: өнөөдөр сарын сүүлийн өдөр бол энэ сар, үгүй бол өмнөх сар */
export function latestPublished(now: Date = new Date()): { year: number; month: number } {
  const [y, m] = ubToday(now).split('-').map(Number);
  if (isPublished(y, m, now)) return { year: y, month: m };
  return m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 };
}
