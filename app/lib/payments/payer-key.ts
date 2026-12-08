// Банкны хуулгын «Мөнгө илгээгч / Харьцсан данс» нүднээс тогтвортой түлхүүр гаргана.
//
// Яагаад: СӨХ-ийн дансны QR-аар төлсөн гүйлгээний утга нь «QPAY 2000007… КЮ-ПЕЙ ДАНС» гэх мэт
// тоотгүй ирдэг (ICTown 2026-12). Нэг айл ихэвчлэн нэг данснаас төлдөг тул дарга нэг удаа айлыг нь
// оноосны дараа тэр данснаас ирсэн гүйлгээг дараагийн хуулгад өөрөө таньна
// (`resident_payer_links`, `supabase-payer-links-migration.sql`).
//
//  - `acc:<цифр>` — дансны дугаар (IBAN «MN12 0005 00 5012345678»-ийн сүүлийн хэсэг ч мөн).
//    Автоматаар оноох эрхтэй цорын ганц түлхүүр.
//  - `name:<үсэг>` — данс алга, зөвхөн нэр бол. Нэр давхцдаг тул зөвхөн САНАЛ болгоно.
//
// QPay / карт / ПОС-ын нэгдсэн данс олон айлд таардаг: сервер нэг түлхүүр хоёр өөр айлд
// оноогдвол `ambiguous` болгож цаашид ашиглахгүй.

export type PayerKey = { key: string; kind: 'acc' | 'name' };

/** Нэгдсэн (олон айлын мөнгө дамждаг) илгээгч — суралцахгүй */
const POOLED_RE = /qpay|кю-?пе[йи]|кюпэй|monpay|мон ?пэй|socialpay|сошиал|pos|пос|сеттлемент|settlement|карт/i;

export function payerKey(raw: string | null | undefined): PayerKey | null {
  const s = String(raw ?? '').trim();
  if (!s || POOLED_RE.test(s)) return null;
  // Дансны дугаар: 8–20 оронтой цифр (зай, зураасаар тасарсан байж болно). IBAN бол сүүлийн 10–12 орон
  // нь банкны доторх дансны дугаар — банкны угтвар өөр бичигдсэн ч ижил түлхүүр гарахын тулд сүүлийн 10-ыг авна.
  const digits = s.toUpperCase().replace(/^MN\d{2}/, '').replace(/[\s-]/g, '').match(/\d{8,20}/g);
  if (digits?.length) {
    const longest = digits.sort((a, b) => b.length - a.length)[0];
    return { key: `acc:${longest.slice(-10)}`, kind: 'acc' };
  }
  const letters = s.toUpperCase().replace(/[^А-ЯЁӨҮA-Z]/g, '');
  if (letters.length >= 6) return { key: `name:${letters.slice(0, 40)}`, kind: 'name' };
  return null;
}

/** Илгээгчийн нэрийн үгс (≥4 үсэг) — айлын бүртгэлийн нэртэй тулгахад */
export function payerNameWords(raw: string | null | undefined): string[] {
  return String(raw ?? '').toUpperCase()
    .replace(/\d+/g, ' ')
    // «Бат-Эрдэнэ»-г бүтнээр нь (хэсэг «ЭРДЭНЭ» нь олон айлд таарна)
    .split(/[^А-ЯЁӨҮA-Z-]+/)
    .map(w => w.replace(/^-+|-+$/g, ''))
    .filter(w => w.length >= 4 && !POOLED_RE.test(w) && !/^(ДАНС|ХХК|ХУВЬ|БАНК|BANK|LLC)$/.test(w));
}
