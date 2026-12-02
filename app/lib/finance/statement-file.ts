// Банкны хуулгын ФАЙЛ → хүснэгтийн мөрүүд. Зөвхөн хөтөч дээр (client) ажиллана.
//
//   Excel / CSV  — шууд (xlsx).
//   PDF          — текстэн давхаргаас (pdfjs), байрлалаар нь багана болгоно. Найдвартай.
//   Скан PDF     — текстгүй бол хуудас бүрийг зураг болгож OCR.
//   Зураг        — OCR (tesseract.js, монгол + англи). Тоо, үсэг буруу танигдаж болно —
//                  дуудсан тал хэрэглэгчид «мөр бүрийг шалга» гэж анхааруулах ЁСТОЙ (ocr: true).
//
// Гаралт нь аль ч тохиолдолд `unknown[][]` (Excel-ийн header:1 хэлбэр) тул и-биллингийн урсгал нэг.

import * as XLSX from 'xlsx';
import { boxesToRows, ocrLinesToRows, type OcrLine, type TextBox } from './statement-layout';

export type StatementSource = 'excel' | 'pdf' | 'image';
export interface StatementFile {
  rows: unknown[][]; source: StatementSource; pages: number;
  /** Зургаас таньсан — тоо, үсэг буруу байж болно; хэрэглэгчид анхааруулна */
  ocr: boolean;
  /** OCR: үлдэгдлийн шалгалтаар таараагүй / уншигдаагүй мөрүүд */
  warnings: string[];
}

export const STATEMENT_ACCEPT = '.xlsx,.xls,.csv,.pdf,image/*';
const MAX_PAGES = 60;
/** Текстэн давхаргатай гэж үзэх доод хэмжээ (хуудас тутамд) — үүнээс бага бол скан */
const MIN_TEXT_ITEMS_PER_PAGE = 8;

type Progress = (message: string) => void;

const kindOf = (file: File): StatementSource => {
  const n = file.name.toLowerCase();
  if (file.type === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|heic)$/.test(n)) return 'image';
  return 'excel';
};

async function ocrLines(images: (File | HTMLCanvasElement)[], onProgress: Progress): Promise<OcrLine[]> {
  const Tesseract = await import('tesseract.js');
  let pageNo = 0;
  // Танилтын файлууд public/tesseract/-д (node_modules/tesseract.js, tesseract.js-core-оос хуулсан — хувилбар
  // ахиулбал дахин хуулна). CDN биш: сайтын CSP гадны скрипт, blob worker-ийг хаадаг.
  const worker = await Tesseract.createWorker(['mon', 'eng'], 1, {
    workerPath: '/tesseract/worker.min.js',
    corePath: '/tesseract/core',
    langPath: '/tesseract/lang',
    workerBlobURL: false,
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress(`Зургаас уншиж байна… ${pageNo + 1}/${images.length} (${Math.round(m.progress * 100)}%)`);
    },
  });
  try {
    // PSM 6 = нэг жигд блок: хүснэгтийг мөр мөрөөр нь уншина (автомат горим багануудыг тусад нь блок болгодог)
    await worker.setParameters({ tessedit_pageseg_mode: '6' as never, preserve_interword_spaces: '1' });
    const lines: OcrLine[] = [];
    for (; pageNo < images.length; pageNo++) {
      const { data } = await worker.recognize(images[pageNo], {}, { blocks: true });
      for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
        lines.push({
          page: pageNo + 1,
          words: l.words.map((w): TextBox => ({ text: w.text, x: w.bbox.x0, y: l.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: l.bbox.y1 - l.bbox.y0, page: pageNo + 1 })),
        });
      }
    }
    return lines;
  } finally {
    await worker.terminate();
  }
}

/** Нэг файл, эсвэл хуулгын хуудаснуудын ОЛОН ЗУРАГ (дарааллаар нь). */
export async function readStatementFile(input: File | File[], onProgress: Progress = () => {}): Promise<StatementFile> {
  const files = Array.isArray(input) ? input : [input];
  const file = files[0];
  const source = kindOf(file);
  if (files.length > 1 && !files.every((f) => kindOf(f) === 'image')) throw new Error('MULTI');

  if (source === 'excel') {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    return { rows, source, ocr: false, pages: 1, warnings: [] };
  }

  if (source === 'image') {
    onProgress('Зургаас уншиж байна…');
    // Нэрээр нь эрэмбэлнэ (IMG_001, IMG_002 …) — үлдэгдлийн шалгалт хуудасны дарааллаас хамаарна
    const sorted = files.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const r = ocrLinesToRows(await ocrLines(sorted, onProgress));
    return { rows: r.rows, source, ocr: true, pages: sorted.length, warnings: r.warnings };
  }

  // ---- PDF ----
  onProgress('PDF уншиж байна…');
  const pdfjs = await import('pdfjs-dist');
  // Worker-ийг public/-ээс (FileViewer-тэй ижил; хувилбар нь pdfjs-dist-тэй таарах ёстой)
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = Math.min(doc.numPages, MAX_PAGES);
  const boxes: TextBox[] = [];
  for (let n = 1; n <= pages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    for (const it of tc.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      boxes.push({ text: it.str, x: it.transform[4], y: vp.height - it.transform[5], w: it.width, h: it.height || 8, page: n });
    }
  }
  if (boxes.length >= pages * MIN_TEXT_ITEMS_PER_PAGE) {
    return { rows: boxesToRows(boxes), source, ocr: false, pages, warnings: [] };
  }

  // Скан хийсэн PDF: хуудас бүрийг зураг болгож OCR
  const canvases: HTMLCanvasElement[] = [];
  for (let n = 1; n <= pages; n++) {
    onProgress(`Скан PDF-ийг зураг болгож байна… ${n}/${pages}`);
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 2.5 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
    await page.render({ canvas, viewport: vp }).promise;
    canvases.push(canvas);
  }
  const r = ocrLinesToRows(await ocrLines(canvases, onProgress));
  return { rows: r.rows, source, ocr: true, pages, warnings: r.warnings };
}
