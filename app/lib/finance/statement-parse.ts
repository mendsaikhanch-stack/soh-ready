// Банкны хуулга (Excel/CSV) задлах нийтлэг функцууд — орлого (и-биллинг) ба зарлагын импорт.

export const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

// Банкны хуулгын огноо: Excel-ийн тоо, «2026.11.27 14:05», «27.11.2026», «2026-11-27T…».
// `new Date('27.11.2026')` хүчингүй болдог тул огноогүй мөрүүд олон өдрийн хуулгад
// ижил түлхүүртэй болж давхцдаг байв.
export const parseDate = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  const s = String(v).trim();
  const time = (h?: string, mi?: string, se?: string) => [Number(h || 0), Number(mi || 0), Number(se || 0)] as const;
  let m = s.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const d = new Date(+m[1], +m[2] - 1, +m[3], ...time(m[4], m[5], m[6]));
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    // Өдөр түрүүлдэг (27.11.2026); хоёр дахь нь 12-оос их бол сар түрүүлсэн (11/27/2026)
    const [a, b] = [+m[1], +m[2]];
    const [day, mon] = b > 12 ? [b, a] : [a, b];
    const d = new Date(+m[3], mon - 1, day, ...time(m[4], m[5], m[6]));
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString();
};

export const HEADER_SCAN_ROWS = 25;

/** ISO → хэрэглэгчийн орон нутгийн «YYYY-MM-DD» (UTC-ээр таслахад өдөр хоцордог) */
export const localDay = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');
