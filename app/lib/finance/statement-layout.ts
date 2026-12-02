// PDF-ийн текстийн ХАЙРЦГУУДЫГ (байрлалтай өгүүлбэр) хүснэгтийн мөр болгоно. Зургийнх (OCR) — файлын төгсгөлд.
//
// Гаралт нь Excel-ийн `sheet_to_json({ header: 1 })`-тэй ижил `string[][]` тул и-биллингийн
// одоогийн урсгал (толгой мөр таних → айлтай тулгах → зарлага ангилах) өөрчлөлтгүй ажиллана.
//
// Арга (банк бүрийн загварт тусгай дүрэм бичихгүй):
//   1. Хайрцгуудыг хуудас, y-ээр МӨР болгоно.
//   2. ТОЛГОЙ мөрийг түлхүүр үгээр олно («Огноо», «Гүйлгээний утга», «Орлого», «Зарлага»…).
//   3. Толгойноос доошхи бүх мөрийн x-ийн бүрхэлтээс БАГАНЫН ЗААГИЙГ олно — аль ч мөрөнд текст
//      байхгүй босоо зурвас = заагч. Толгойг оролцуулдаг тул толгойн нэр, доорх утга нэг баганад орно.
//   4. Огноогоор эхэлсэн мөр = шинэ гүйлгээ. Огноогүй, ойрхон мөр = өмнөх гүйлгээний үргэлжлэл
//      (утга, харьцсан данс 2–4 мөр эзэлдэг) — багана багананд нь залгана.
//
// Хэмжээс нь нэгжээс хамаарахгүй (PDF-ийн цэг ч, зургийн пиксел ч) — бүх босго мөрийн өндрөөр.

export interface TextBox {
  text: string;
  /** Зүүн дээд булангаас; y доошоо өснө */
  x: number; y: number; w: number; h: number;
  page: number;
}

const HEADER_WORDS = [
  'огноо', 'date', 'утга', 'тайлбар', 'description', 'орлого', 'кредит', 'credit', 'зарлага', 'дебит', 'debit',
  'үлдэгдэл', 'balance', 'дүн', 'amount', 'данс', 'дугаар', 'харьцсан', 'гүйлгээ',
];
const DATE_RE = /^\s*(\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})/;

interface Line { page: number; y: number; h: number; boxes: TextBox[] }

const median = (a: number[]) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** Хайрцгуудыг хуудас → мөр болгон бүлэглэнэ (дээрээс доош, зүүнээс баруун) */
export function groupLines(boxes: TextBox[]): Line[] {
  const clean = boxes.filter((b) => b.text.trim() && b.h > 0);
  const tol = (median(clean.map((b) => b.h)) || 8) * 0.45;
  const lines: Line[] = [];
  const sorted = clean.slice().sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  for (const b of sorted) {
    const last = lines[lines.length - 1];
    if (last && last.page === b.page && Math.abs(last.y - b.y) <= tol) last.boxes.push(b);
    else lines.push({ page: b.page, y: b.y, h: b.h, boxes: [b] });
  }
  for (const l of lines) l.boxes.sort((a, b) => a.x - b.x);
  return lines;
}

const lineText = (l: Line) => l.boxes.map((b) => b.text).join(' ');
const headerScore = (l: Line) => { const t = lineText(l).toLowerCase(); return HEADER_WORDS.filter((w) => t.includes(w)).length; };

/** Мөрүүдийн x-бүрхэлтээс баганын муж [эхлэл, төгсгөл]-үүдийг олно */
function findColumns(lines: Line[], minGap: number, header: Line | null, h: number): [number, number][] {
  const boxes = lines.flatMap((l) => l.boxes);
  if (!boxes.length) return [];
  // Цөөн мөр (хөл хэсгийн өргөн бичвэр) заагийг дарахаас сэргийлж, ≥2% мөрөнд бүрхэгдсэн x-ийг л тоолно
  const need = Math.max(1, Math.floor(lines.length * 0.02));
  const x0 = Math.floor(Math.min(...boxes.map((b) => b.x)));
  const x1 = Math.ceil(Math.max(...boxes.map((b) => b.x + b.w)));
  const cover = new Uint32Array(x1 - x0 + 2);
  for (const l of lines) {
    const seen = new Uint8Array(cover.length);
    for (const b of l.boxes) for (let x = Math.floor(b.x) - x0; x <= Math.ceil(b.x + b.w) - x0; x++) seen[x] = 1;
    for (let i = 0; i < seen.length; i++) cover[i] += seen[i];
  }
  const cols: [number, number][] = [];
  let start = -1, gap = 0;
  for (let i = 0; i < cover.length; i++) {
    if (cover[i] >= need) { if (start < 0) start = i; gap = 0; }
    else if (start >= 0 && ++gap >= minGap) { cols.push([start + x0, i - gap + x0]); start = -1; gap = 0; }
  }
  if (start >= 0) cols.push([start + x0, cover.length - 1 - gap + x0]);
  if (!header) return cols;
  // Урт нэр зэрэг хэдхэн мөр заагийг дарж хоёр баганыг нийлүүлдэг (ХасБанк: «Харьцсан данс» + «Гүйлгээний дугаар»).
  // Нэг баганад толгойн ХОЁР нэр хол зайтай орсон бол тэр хоёрын хооронд хамгийн сийрэг x-ээр хуваана.
  const split: [number, number][] = [];
  for (const [s, e] of cols) {
    const hb = header.boxes.filter((b) => { const c = b.x + b.w / 2; return c >= s && c <= e; });
    let from = s;
    for (let i = 0; i + 1 < hb.length; i++) {
      const a = Math.ceil(hb[i].x + hb[i].w), b = Math.floor(hb[i + 1].x);
      if (b - a < h * 1.5) continue;
      let cut = a, min = Infinity;
      for (let x = a; x <= b; x++) { const c = cover[x - x0] ?? 0; if (c < min) { min = c; cut = x; } }
      split.push([from, cut - 1]); from = cut;
    }
    split.push([from, e]);
  }
  // Толгойгүй нарийн багана (ихэвчлэн хоосон дүнгийн «-» тэмдэг) → хамгийн ойр толгойтой хөрш рүүгээ нийлнэ
  // (толгойн нэр баганынхаа утгуудаас хажуу тийш байж болох тул «дотор нь» биш «хамгийн ойр» баганаар)
  const namedIdx = new Set(header.boxes.map((b) => colOf(split, b)));
  const merged: [number, number][] = [];
  let pendingStart: number | null = null; // дараагийн толгойтой багана руу нийлэх толгойгүй баганын эхлэл
  for (let i = 0; i < split.length; i++) {
    const c: [number, number] = [pendingStart ?? split[i][0], split[i][1]];
    if (namedIdx.has(i)) { merged.push(c); pendingStart = null; continue; }
    const prev = merged[merged.length - 1];
    const nextIdx = split.findIndex((_, k) => k > i && namedIdx.has(k));
    const toPrev = prev ? split[i][0] - prev[1] : Infinity;
    const toNext = nextIdx >= 0 ? split[i + 1][0] - split[i][1] : Infinity;
    if (prev && toPrev <= toNext) prev[1] = split[i][1];
    else if (nextIdx >= 0) pendingStart = c[0];
    else merged.push(c);
  }
  return merged;
}

function colOf(cols: [number, number][], b: TextBox) {
  const c = b.x + b.w / 2;
  let best = 0, bestD = Infinity;
  cols.forEach(([s, e], i) => { const d = c < s ? s - c : c > e ? c - e : 0; if (d < bestD) { bestD = d; best = i; } });
  return best;
}

export interface LayoutOptions {
  /** Баганын заагийн хамгийн бага өргөн, мөрийн өндрийн үржвэрээр (анхдагч 0.25) */
  minGapRatio?: number;
}

/** Байрлалтай текст → хүснэгтийн мөрүүд. Толгой олдоогүй бол бүх мөрийг хүснэгт гэж үзнэ. */
export function boxesToRows(boxes: TextBox[], opts: LayoutOptions = {}): string[][] {
  const lines = groupLines(boxes);
  if (!lines.length) return [];
  const h = median(lines.map((l) => l.h)) || 8;

  let headerIdx = -1, best = 2;
  lines.slice(0, 80).forEach((l, i) => { const s = headerScore(l); if (s > best) { best = s; headerIdx = i; } });
  const body = headerIdx >= 0 ? lines.slice(headerIdx) : lines;
  const cols = findColumns(body, Math.max(1, h * (opts.minGapRatio ?? 0.25)), headerIdx >= 0 ? body[0] : null, h);
  if (!cols.length) return [];

  const cells = (l: Line) => {
    const row: string[] = cols.map(() => '');
    for (const b of l.boxes) { const i = colOf(cols, b); row[i] = row[i] ? `${row[i]} ${b.text.trim()}` : b.text.trim(); }
    return row;
  };

  const out: string[][] = [];
  // Толгойн өмнөх мөрүүд (эзэмшигч, данс, хугацаа) — мэдээлэл болгож нэг нүдэнд
  if (headerIdx > 0) for (const l of lines.slice(0, headerIdx)) out.push([lineText(l)]);

  const headerRow = headerIdx >= 0 ? cells(body[0]) : null;
  if (headerRow) out.push(headerRow);
  const headerKey = headerRow ? headerRow.join('|') : '';
  // Ихэнх гүйлгээ аль баганаас огноогоор эхэлж байгааг олно (ихэвчлэн 0)
  const dataLines = headerRow ? body.slice(1) : body;
  const dateCol = (() => {
    const hits = cols.map(() => 0);
    for (const l of dataLines) { const r = cells(l); const i = r.findIndex((c) => DATE_RE.test(c)); if (i >= 0) hits[i]++; }
    return hits.indexOf(Math.max(...hits));
  })();

  let cur: string[] | null = null, prev: Line | null = null;
  for (const l of dataLines) {
    const r = cells(l);
    if (headerKey && r.join('|') === headerKey) { cur = null; prev = null; continue; } // хуудас бүрд давтагдсан толгой
    if (DATE_RE.test(r[dateCol])) { cur = r; out.push(cur); prev = l; continue; }
    // Огноогүй мөр: ойрхон бол өмнөх гүйлгээний үргэлжлэл, хол бол тусдаа (нийт дүн, хөл хэсэг)
    const near = cur && prev && prev.page === l.page && l.y - prev.y <= h * 2.6;
    if (near && cur) { r.forEach((c, i) => { if (c) cur![i] = cur![i] ? `${cur![i]} ${c}` : c; }); prev = l; }
    else { cur = null; prev = null; out.push(r); }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// ЗУРАГ (OCR). Зургаас толгой мөр, баганын зааг, «-» тэмдэг найдвартай танигддаггүй тул баганаар
// биш УТГААР задална: мөрийн төгсгөлийн мөнгөн дүнгүүд = [гүйлгээний дүн, үлдэгдэл]. Орлого уу,
// зарлага уу гэдгийг ҮЛДЭГДЛИЙН ЗӨРҮҮГЭЭР тогтооно (өмнөх үлдэгдэл ± дүн = энэ үлдэгдэл) — энэ нь
// буруу уншсан тоог мөн илрүүлнэ. Таарахгүй мөр бүрийг `warnings`-д буцаана: хүн нүдээр шалгана.
// ---------------------------------------------------------------------------------------------

export interface OcrLine { page: number; words: TextBox[] }
export interface OcrResult { rows: string[][]; warnings: string[]; transactions: number }

export const OCR_HEADER = ['Огноо', 'Гүйлгээний утга', 'Гүйлгээний дугаар', 'Орлого', 'Зарлага', 'Үлдэгдэл', 'Шалгалт'];

const JUNK_RE = /^[|;:.,_\]\[!¦—–-]+$/;
const strip = (s: string) => s.replace(/^[|\]\[;:!¦]+|[|\]\[;:!¦]+$/g, '');
const MONEY_RE = /^-?\d{1,3}(?:[,.\s]\d{3})*[.,]\d{2}$|^-?\d{1,3}(?:,\d{3})+$/;

/** «55,000.00», «1.040.221,93», «55,000» → тоо; мөнгө биш бол null */
export function parseMoney(raw: string): number | null {
  const s = strip(raw.trim());
  if (!MONEY_RE.test(s)) return null;
  const dec = /[.,]\d{2}$/.test(s) ? Number(s.slice(-2)) / 100 : 0;
  const int = Number((dec || /[.,]\d{2}$/.test(s) ? s.slice(0, -3) : s).replace(/\D/g, ''));
  return Number.isFinite(int) ? int + dec : null;
}

/** «2026-11-11», «2026.11.11», «202611:11» (OCR), «11/12/2026» → «YYYY-MM-DD»; огноо биш бол null */
export function parseOcrDate(raw: string): string | null {
  const s = strip(raw.trim());
  let m = s.match(/^(20\d{2})\D?(\d{2})\D?(\d{2})$/);
  if (!m) { const d = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](20\d{2})$/); if (d) m = [d[0], d[3], d[2].padStart(2, '0'), d[1].padStart(2, '0')] as RegExpMatchArray; }
  if (!m) return null;
  const [mo, da] = [+m[2], +m[3]];
  return mo >= 1 && mo <= 12 && da >= 1 && da <= 31 ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const near = (a: number, b: number) => Math.abs(a - b) < 0.011;

export function ocrLinesToRows(lines: OcrLine[]): OcrResult {
  interface Tx { date: string; text: string[]; ref: string; nums: number[]; dashFirst: boolean }
  const info: string[] = [];
  const txs: Tx[] = [];
  let cur: Tx | null = null, lastY = 0, lastH = 0, lastPage = 0;

  for (const l of lines) {
    const words = l.words.map((w) => ({ ...w, text: w.text.trim() })).filter((w) => w.text && !JUNK_RE.test(w.text) || w.text === '-');
    if (!words.length) continue;
    const y = words[0].y, h = words[0].h;
    const date = parseOcrDate(words[0].text);
    if (date) {
      // Мөрийн төгсгөлөөс мөнгөн дүн, «-» тэмдгүүдийг авна
      const rest = words.slice(1);
      const tail: string[] = [];
      while (rest.length && (rest[rest.length - 1].text === '-' || parseMoney(rest[rest.length - 1].text) !== null)) tail.unshift(rest.pop()!.text);
      const nums = tail.map(parseMoney).filter((n): n is number => n !== null);
      // Гүйлгээний дугаар: дүнгийн өмнөх «SX6310265» маягийн үг
      let ref = '';
      const lastWord = rest.length ? strip(rest[rest.length - 1].text) : '';
      if (/^[0-9A-ZА-ЯӨҮЁ]{1,3}\d{6,8}$/.test(lastWord) && lastWord.length <= 10 && !/^\d+$/.test(lastWord)) { ref = lastWord; rest.pop(); }
      cur = { date, text: [rest.map((w) => strip(w.text)).filter(Boolean).join(' ')], ref, nums, dashFirst: tail[0] === '-' };
      txs.push(cur);
    } else if (cur && l.page === lastPage && y - lastY <= lastH * 2.6) {
      cur.text.push(words.map((w) => strip(w.text)).filter(Boolean).join(' '));
    } else {
      cur = null;
      if (!txs.length) info.push(words.map((w) => w.text).join(' '));
    }
    lastY = y; lastH = h; lastPage = l.page;
  }

  const rows: string[][] = [...info.map((t) => [t]), OCR_HEADER];
  const warnings: string[] = [];
  let prevBal: number | null = null, n = 0;
  for (const t of txs) {
    const memo = t.text.filter(Boolean).join(' ');
    const bal = t.nums.length ? t.nums[t.nums.length - 1] : null;
    if (t.nums.length <= 1) {
      // Зөвхөн үлдэгдэлтэй мөр («Эхний үлдэгдэл», «Эцсийн үлдэгдэл») эсвэл дүн нь уншигдаагүй гүйлгээ
      const isBalanceRow = /үлдэгдэл|balance/i.test(memo) || (bal !== null && prevBal !== null && near(bal, prevBal));
      if (isBalanceRow || (bal !== null && prevBal === null && !n)) { rows.push([t.date, memo, '', '', '', bal === null ? '' : fmt(bal), '']); if (bal !== null) prevBal = bal; continue; }
      n++;
      const delta = bal !== null && prevBal !== null ? bal - prevBal : null;
      const note = delta === null ? 'Дүн уншигдсангүй' : 'Дүнг үлдэгдлийн зөрүүгээр бодов — шалгана уу';
      rows.push([t.date, memo, t.ref, delta !== null && delta > 0 ? fmt(delta) : '', delta !== null && delta < 0 ? fmt(-delta) : '', bal === null ? '' : fmt(bal), note]);
      warnings.push(`${t.date} · ${memo.slice(0, 40) || '—'}: ${note}`);
      if (bal !== null) prevBal = bal; else prevBal = null;
      continue;
    }
    n++;
    const amt = t.nums[t.nums.length - 2];
    let dir: 'in' | 'out' | null = null, note = '';
    if (prevBal !== null && bal !== null) {
      if (near(prevBal + amt, bal)) dir = 'in';
      else if (near(prevBal - amt, bal)) dir = 'out';
      else note = 'Дүн, үлдэгдэл хоёр таарахгүй — тоог шалгана уу';
    } else note = 'Өмнөх үлдэгдэлгүй тул шалгаж чадсангүй';
    // Үлдэгдлээр тогтоож чадаагүй бол «-» тэмдгээр: «- 97,000.00 үлд» = зарлага
    if (!dir) dir = t.dashFirst ? 'out' : 'in';
    rows.push([t.date, memo, t.ref, dir === 'in' ? fmt(amt) : '', dir === 'out' ? fmt(amt) : '', bal === null ? '' : fmt(bal), note]);
    if (note) warnings.push(`${t.date} · ${fmt(amt)} · ${memo.slice(0, 40) || '—'}: ${note}`);
    prevBal = bal;
  }
  return { rows, warnings, transactions: n };
}
