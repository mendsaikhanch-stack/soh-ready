// Давхар төлбөрөөс сэргийлэх цэвэр функцууд (DB-гүй, тесттэй: tests/payment-duplicate.test.ts).
//
// ICTown 2026-12-30-ны аудит: нэг шилжүүлэг хоёр замаар орж давхардсан —
// «Би шилжүүлсэн» мэдэгдэл (банкны кодгүй) + хуулгын импорт. Мөн нэг хуулгыг дугаарын
// баганагүй дахин оруулахад түлхүүр нь «bank:SX…» биш «bank:огноо:дүн:SX…» болж, яг
// таарах шалгалтаар баригдаагүй. Тиймээс түлхүүрийн ХЭЛБЭРЭЭР биш банкны КОДООР тулгана.

/** Банкны гүйлгээний код (SX…/XB…), давхардалгүй */
export const bankCodes = (text: string | null | undefined): string[] =>
  [...new Set(String(text || '').toUpperCase().match(/(?<![A-Z0-9])(?:SX|XB)\d{6,}/g) || [])];

/** ПОС нэгтгэлийн хуваасан хэсэг («bank:XB0106832~3») — нэг код олон айлд байх нь зөв */
export const isSplitRef = (ref: string) => /~\d+(\|\d+)?$/.test(ref);

export interface PriorPayment { external_ref: string | null; description: string | null }

/** Шинэ мөрийн гүйлгээ аль хэдийн бүртгэгдсэн үү (түлхүүрийн хэлбэрээс үл хамаарна) */
export function alreadyImported(ref: string, prior: PriorPayment[]): boolean {
  const codes = bankCodes(ref);
  if (!codes.length) return false;
  return prior.some((p) => {
    if (!bankCodes(`${p.external_ref || ''} ${p.description || ''}`).some((c) => codes.includes(c))) return false;
    // Хоёулаа хуваалтын хэсэг бол зөвхөн ижил хэсэг давхардал болно
    if (isSplitRef(ref) && p.external_ref && isSplitRef(p.external_ref)) {
      return p.external_ref.replace(/\|\d+$/, '') === ref.replace(/\|\d+$/, '');
    }
    return true;
  });
}

const DAY = 86400_000;

/** Мэдэгдэл өгсөн өдрийн орчимд (−4…+10 хоног) энэ айлд банкаар орсон төлбөрийн нийлбэр */
export function bankPaidNear(
  noticeCreatedAt: string,
  pays: { amount: number; paid_at: string | null; external_ref: string | null; provider: string | null }[],
): number {
  const t = Date.parse(noticeCreatedAt);
  return pays.reduce((s, p) => {
    if (!p.paid_at || !(p.provider === 'bank_sms' || p.external_ref?.startsWith('bank:'))) return s;
    const diff = Date.parse(p.paid_at) - t;
    return diff >= -4 * DAY && diff <= 10 * DAY ? s + Number(p.amount) : s;
  }, 0);
}
