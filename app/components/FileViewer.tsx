'use client';

// Зөвлөлийн тайлангийн хавсралтыг утсан дээр апп дотроо харах цонх.
//
// Яагаад: гишүүд бараг бүгд утаснаас хардаг. Өмнө нь файл шинэ табаар нээгдэж PDF/Excel/Word
// татагдаад утасны өөр аппаар нээгдэх шаардлагатай байсан, том хүснэгт уншигдахгүй байв.
// Одоо: зураг — бүтэн дэлгэц, шударч солих; PDF — хуудсаар нь дэлгэцийн өргөнд;
// Excel — хуудас (sheet) тус бүрийг гүйлгэх хүснэгтээр (толгой мөр, эхний багана тогтмол);
// Word (.docx) — текст, хүснэгтийг нь уншигдахуйц. Бусад файл — «Татах».
// Апп-д хуруугаар томруулах хаалттай (viewport userScalable:false) тул энд өөрийн
// pinch-zoom болон −/+ товч бий.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReportFile } from '@/app/components/BoardReportFiles';

type Kind = 'image' | 'pdf' | 'sheet' | 'docx' | 'other';

export function fileKind(f: Pick<ReportFile, 'file_name' | 'mime_type'>): Kind {
  const m = (f.mime_type || '').toLowerCase();
  const ext = (f.file_name.split('.').pop() || '').toLowerCase();
  if (m.startsWith('image/') && ext !== 'heic' && m !== 'image/heic') return 'image';
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (['xlsx', 'xls', 'csv'].includes(ext) || m.includes('spreadsheet') || m.includes('excel')) return 'sheet';
  if (ext === 'docx' || m.includes('wordprocessingml')) return 'docx';
  return 'other';
}


const MIN_Z = 1, MAX_Z = 4;
const clampZ = (z: number) => Math.min(MAX_Z, Math.max(MIN_Z, Math.round(z * 100) / 100));

export default function FileViewer({ files, start, onClose }: { files: ReportFile[]; start: number; onClose: () => void }) {
  const [idx, setIdx] = useState(start);
  const [zoom, setZoom] = useState(1);
  const f = files[idx];
  const kind = fileKind(f);
  const go = useCallback((d: number) => {
    setIdx((i) => Math.min(files.length - 1, Math.max(0, i + d)));
    setZoom(1);
  }, [files.length]);

  // Арын хуудсыг гүйлгэхгүй, утасны «буцах» товчоор хаагдана (нэг л удаа history-д бичнэ)
  const closeRef = useRef(onClose);
  const goRef = useRef(go);
  useEffect(() => { closeRef.current = onClose; goRef.current = go; });
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    history.pushState({ fileViewer: true }, '');
    const onPop = () => closeRef.current();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') history.back();
      if (e.key === 'ArrowRight') goRef.current(1);
      if (e.key === 'ArrowLeft') goRef.current(-1);
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const close = () => history.back();
  const dark = kind === 'image';

  return (
    <div className={`fixed inset-0 z-[100] flex flex-col ${dark ? 'bg-black text-white' : 'bg-gray-100 text-gray-900'}`}>
      {/* Толгой */}
      <div className={`flex items-center gap-2 px-2 py-2 shrink-0 ${dark ? 'bg-black/80' : 'bg-white border-b'}`}
           style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
        <button onClick={close} className="w-10 h-10 flex items-center justify-center text-xl" aria-label="Хаах">✕</button>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">{f.file_name}</p>
          {files.length > 1 && <p className={`text-[11px] ${dark ? 'text-white/60' : 'text-gray-400'}`}>{idx + 1} / {files.length}</p>}
        </div>
        {kind !== 'other' && (
          <>
            <button onClick={() => setZoom((z) => clampZ(z / 1.25))} disabled={zoom <= MIN_Z}
              className="w-9 h-9 rounded-full text-lg disabled:opacity-30" aria-label="Жижигрүүлэх">−</button>
            <button onClick={() => setZoom((z) => clampZ(z * 1.25))} disabled={zoom >= MAX_Z}
              className="w-9 h-9 rounded-full text-lg disabled:opacity-30" aria-label="Томруулах">+</button>
          </>
        )}
        {f.url && (
          <a href={f.url} target="_blank" rel="noopener noreferrer" download={f.file_name}
            className={`w-10 h-10 flex items-center justify-center text-lg`} aria-label="Татах" title="Утсандаа татах">⬇</a>
        )}
      </div>

      {/* Агуулга */}
      <div className="flex-1 min-h-0 relative">
        {!f.url ? (
          <Msg text="Файлын линк хүчингүй болсон байна. Хуудсаа шинэчилнэ үү." dark={dark} />
        ) : kind === 'image' ? (
          <ImageView key={f.id} url={f.url} name={f.file_name} zoom={zoom} setZoom={setZoom} onSwipe={go} />
        ) : kind === 'pdf' ? (
          <PdfView key={f.id} url={f.url} zoom={zoom} setZoom={setZoom} />
        ) : kind === 'sheet' ? (
          <SheetView key={f.id} url={f.url} zoom={zoom} setZoom={setZoom} />
        ) : kind === 'docx' ? (
          <DocxView key={f.id} url={f.url} zoom={zoom} setZoom={setZoom} />
        ) : (
          <div className="h-full flex flex-col items-center justify-center gap-4 p-6 text-center">
            <span className="text-5xl">📎</span>
            <p className="text-sm text-gray-600">Энэ төрлийн файлыг апп дотор харуулах боломжгүй.</p>
            <a href={f.url} target="_blank" rel="noopener noreferrer" download={f.file_name}
              className="px-5 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-medium">⬇ Утсандаа татах</a>
          </div>
        )}

        {files.length > 1 && dark && (
          <>
            {idx > 0 && (
              <button onClick={() => go(-1)} aria-label="Өмнөх"
                className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/40 text-white text-xl">‹</button>
            )}
            {idx < files.length - 1 && (
              <button onClick={() => go(1)} aria-label="Дараах"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/40 text-white text-xl">›</button>
            )}
          </>
        )}
      </div>

      {/* Баримтын үед сумыг текстийн дээр биш, доод мөрөнд */}
      {files.length > 1 && !dark && (
        <div className="shrink-0 flex items-center justify-between bg-white border-t px-3 py-2"
             style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
          <button onClick={() => go(-1)} disabled={idx === 0} className="px-3 py-2 text-sm text-blue-600 disabled:text-gray-300">‹ Өмнөх</button>
          <span className="text-xs text-gray-400">{idx + 1} / {files.length}</span>
          <button onClick={() => go(1)} disabled={idx === files.length - 1} className="px-3 py-2 text-sm text-blue-600 disabled:text-gray-300">Дараах ›</button>
        </div>
      )}
    </div>
  );
}

function Msg({ text, dark }: { text: string; dark?: boolean }) {
  return <div className={`h-full flex items-center justify-center p-6 text-sm text-center ${dark ? 'text-white/70' : 'text-gray-500'}`}>{text}</div>;
}

/**
 * Гүйлгэх хайрцаг + хоёр хуруугаар томруулах. Агуулгын өргөнийг zoom×100% болгодог тул
 * томруулсан үед хөндлөн/босоо гүйлгэлт нь хөтчийн ердийн scroll хэвээр.
 */
function ZoomPane({ zoom, setZoom, children, className = '', onSwipe }: {
  zoom: number; setZoom: (z: number) => void; children: React.ReactNode; className?: string; onSwipe?: (d: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) { pinch.current = { d: dist(e.touches), z: zoomRef.current }; swipe.current = null; }
      else if (e.touches.length === 1) swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    };
    const move = (e: TouchEvent) => {
      if (pinch.current && e.touches.length === 2) {
        e.preventDefault();
        setZoom(clampZ(pinch.current.z * (dist(e.touches) / pinch.current.d)));
      }
    };
    const end = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch.current = null;
      const s = swipe.current;
      swipe.current = null;
      if (!s || !onSwipe || zoomRef.current > 1 || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy) && Date.now() - s.t < 600) onSwipe(dx < 0 ? 1 : -1);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end, { passive: true });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
    };
  }, [setZoom, onSwipe]);

  return (
    <div ref={ref} className={`absolute inset-0 overflow-auto overscroll-contain ${className}`} style={{ WebkitOverflowScrolling: 'touch' }}
      onDoubleClick={() => setZoom(zoom > 1 ? 1 : 2)}>
      <div style={{ width: `${zoom * 100}%` }}>{children}</div>
    </div>
  );
}

function ImageView({ url, name, zoom, setZoom, onSwipe }: {
  url: string; name: string; zoom: number; setZoom: (z: number) => void; onSwipe: (d: number) => void;
}) {
  return (
    <ZoomPane zoom={zoom} setZoom={setZoom} onSwipe={onSwipe}>
      <div className="min-h-full flex items-center justify-center" style={{ minHeight: zoom === 1 ? 'calc(100dvh - 60px)' : undefined }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={name} className="w-full h-auto select-none" draggable={false} />
      </div>
    </ZoomPane>
  );
}

/** Файлыг (signed URL) татна — ачааллын төлөвтэй */
function useFile(url: string) {
  const [buf, setBuf] = useState<ArrayBuffer | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let off = false;
    fetch(url)
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
      .then((b) => { if (!off) setBuf(b); })
      .catch(() => { if (!off) setErr('Файлыг татаж чадсангүй. Хуудсаа шинэчлээд дахин оролдоно уу (линк 1 цаг хүчинтэй).'); });
    return () => { off = true; };
  }, [url]);
  return { buf, err };
}

// ---------------- PDF ----------------
const MAX_PDF_PAGES = 60;

function PdfView({ url, zoom, setZoom }: { url: string; zoom: number; setZoom: (z: number) => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ done: number; total: number; err: string }>({ done: 0, total: 0, err: '' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        // Worker-ийг public/-ээс (node_modules/pdfjs-dist/build-ээс хуулсан, хувилбар нь ижил байх ёстой)
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        const doc = await pdfjs.getDocument({ url }).promise;
        const total = Math.min(doc.numPages, MAX_PDF_PAGES);
        if (cancelled) return;
        setState({ done: 0, total, err: '' });
        // Утасны дэлгэцийн өргөнд, ×2 нягтралаар — томруулахад бүдгэрэхгүй
        const target = Math.min(2400, (holder.current?.clientWidth || 400) * Math.min(3, (window.devicePixelRatio || 1) * 1.5));
        for (let n = 1; n <= total; n++) {
          const page = await doc.getPage(n);
          if (cancelled) return;
          const base = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: target / base.width });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(vp.width);
          canvas.height = Math.floor(vp.height);
          canvas.className = 'block w-full h-auto bg-white shadow-sm mb-2';
          holder.current?.appendChild(canvas);
          await page.render({ canvas, viewport: vp }).promise;
          if (!cancelled) setState((s) => ({ ...s, done: n }));
        }
        if (doc.numPages > MAX_PDF_PAGES && !cancelled) {
          setState((s) => ({ ...s, err: `Эхний ${MAX_PDF_PAGES} хуудсыг харуулав. Бүтнээр нь харах бол ⬇ татна уу.` }));
        }
      } catch {
        if (!cancelled) setState((s) => ({ ...s, err: 'PDF-ийг нээж чадсангүй. ⬇ товчоор татаж үзнэ үү.' }));
      }
    })();
    const el = holder.current;
    return () => { cancelled = true; if (el) el.innerHTML = ''; };
  }, [url]);

  return (
    <ZoomPane zoom={zoom} setZoom={setZoom} className="bg-gray-200">
      <div className="p-2">
        <div ref={holder} />
        {state.done < state.total && (
          <p className="text-center text-xs text-gray-500 py-3">Хуудас ачаалж байна… {state.done}/{state.total}</p>
        )}
        {!state.total && !state.err && <p className="text-center text-xs text-gray-500 py-8">PDF ачаалж байна…</p>}
        {state.err && <p className="text-center text-xs text-amber-700 py-3">{state.err}</p>}
      </div>
    </ZoomPane>
  );
}

// ---------------- Excel ----------------
const MAX_SHEET_ROWS = 3000;

function SheetView({ url, zoom, setZoom }: { url: string; zoom: number; setZoom: (z: number) => void }) {
  const { buf, err } = useFile(url);
  const [sheets, setSheets] = useState<{ name: string; rows: string[][] }[] | null>(null);
  const [active, setActive] = useState(0);
  const [parseErr, setParseErr] = useState('');

  useEffect(() => {
    if (!buf) return;
    (async () => {
      try {
        const XLSX = await import('xlsx');
        const wb = XLSX.read(buf, { type: 'array', cellDates: true });
        const out = wb.SheetNames.map((name) => {
          // raw:false — Excel дээр харагддаг хэлбэрээр (₮, %, огноо)
          const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '', raw: false, blankrows: false })
            .slice(0, MAX_SHEET_ROWS)
            .map((r) => r.map((c) => String(c ?? '')));
          // Хоосон сүүлийн багануудыг хасна
          let w = 0;
          for (const r of rows) for (let i = r.length - 1; i >= 0; i--) if (r[i].trim()) { w = Math.max(w, i + 1); break; }
          return { name, rows: rows.map((r) => r.slice(0, w)).filter((r) => r.some((c) => c.trim())) };
        }).filter((s) => s.rows.length);
        setSheets(out);
      } catch {
        setParseErr('Excel файлыг уншиж чадсангүй. ⬇ товчоор татаж үзнэ үү.');
      }
    })();
  }, [buf]);

  if (err || parseErr) return <Msg text={err || parseErr} />;
  if (!sheets) return <Msg text="Хүснэгт ачаалж байна…" />;
  if (!sheets.length) return <Msg text="Хүснэгт хоосон байна." />;
  const s = sheets[Math.min(active, sheets.length - 1)];
  const width = Math.max(...s.rows.map((r) => r.length));
  const fs = Math.round(12 * zoom);

  return (
    <div className="absolute inset-0 flex flex-col">
      {sheets.length > 1 && (
        <div className="flex gap-1 overflow-x-auto px-2 py-1.5 bg-white border-b shrink-0">
          {sheets.map((sh, i) => (
            <button key={sh.name} onClick={() => setActive(i)}
              className={`px-3 py-1 rounded-full text-xs whitespace-nowrap ${i === active ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600'}`}>
              {sh.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 min-h-0 relative">
        <PinchOnly zoom={zoom} setZoom={setZoom}>
          <table className="border-collapse bg-white" style={{ fontSize: fs }}>
            <thead>
              <tr>
                {Array.from({ length: width }, (_, i) => (
                  <th key={i} className={`sticky top-0 z-10 bg-gray-100 border border-gray-300 px-2 py-1 text-left font-semibold whitespace-nowrap ${i === 0 ? 'left-0 z-20' : ''}`}>
                    {s.rows[0][i] || ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.rows.slice(1).map((r, ri) => (
                <tr key={ri} className={ri % 2 ? 'bg-gray-50' : ''}>
                  {Array.from({ length: width }, (_, i) => {
                    const raw = r[i] || '';
                    // Формат хийгээгүй том тоог (1501000) мянгатын таслалтай болгоно
                    const v = /^-?\d{4,}(\.\d+)?$/.test(raw.trim()) ? Number(raw).toLocaleString('en-US', { maximumFractionDigits: 2 }) : raw;
                    const numeric = /^-?[\d\s,.'₮%]+$/.test(v.trim()) && /\d/.test(v);
                    return (
                      <td key={i} className={`border border-gray-200 px-2 py-1 align-top ${numeric ? 'text-right tabular-nums whitespace-nowrap' : 'min-w-[6rem] max-w-[16rem]'} ${i === 0 ? 'sticky left-0 bg-white font-medium' : ''}`}>
                        {v}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {s.rows.length >= MAX_SHEET_ROWS && <p className="text-xs text-gray-500 p-2">Эхний {MAX_SHEET_ROWS} мөрийг харуулав.</p>}
        </PinchOnly>
      </div>
    </div>
  );
}

/** Хүснэгтийг өргөнөөр нь биш үсгийн хэмжээгээр томруулна — sticky толгой/багана ажилласаар байна */
function PinchOnly({ zoom, setZoom, children }: { zoom: number; setZoom: (z: number) => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => { if (e.touches.length === 2) pinch.current = { d: dist(e.touches), z: zoomRef.current }; };
    const move = (e: TouchEvent) => {
      if (pinch.current && e.touches.length === 2) { e.preventDefault(); setZoom(Math.min(3, Math.max(0.6, pinch.current.z * dist(e.touches) / pinch.current.d))); }
    };
    const end = (e: TouchEvent) => { if (e.touches.length < 2) pinch.current = null; };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end, { passive: true });
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); };
  }, [setZoom]);
  return <div ref={ref} className="absolute inset-0 overflow-auto overscroll-contain">{children}</div>;
}

// ---------------- Word (.docx) ----------------
type DocBlock = { t: 'p'; text: string; bold: boolean; heading: boolean } | { t: 'table'; rows: string[][] };

function parseDocx(buf: ArrayBuffer, CFB: { read: (d: Uint8Array, o: object) => { FullPaths: string[]; FileIndex: { content: Uint8Array }[] } }): DocBlock[] {
  const c = CFB.read(new Uint8Array(buf), { type: 'array' });
  const i = c.FullPaths.findIndex((p) => p.endsWith('/word/document.xml'));
  if (i < 0) throw new Error('no document.xml');
  const xml = new TextDecoder().decode(c.FileIndex[i].content);
  const dom = new DOMParser().parseFromString(xml, 'application/xml');
  const body = Array.from(dom.getElementsByTagName('*')).find((e) => e.localName === 'body');
  if (!body) return [];
  const kids = (e: Element, name: string) => Array.from(e.children).filter((k) => k.localName === name);
  const textOf = (e: Element) => Array.from(e.getElementsByTagName('*'))
    .map((n) => (n.localName === 't' ? n.textContent || '' : n.localName === 'tab' ? '\t' : n.localName === 'br' ? '\n' : ''))
    .join('');
  const out: DocBlock[] = [];
  for (const el of Array.from(body.children)) {
    if (el.localName === 'p') {
      const text = textOf(el);
      const style = Array.from(el.getElementsByTagName('*')).find((n) => n.localName === 'pStyle')?.getAttribute('w:val') || '';
      const runs = kids(el, 'r');
      const bold = runs.length > 0 && runs.every((r) => Array.from(r.getElementsByTagName('*')).some((n) => n.localName === 'b' && n.getAttribute('w:val') !== '0'));
      out.push({ t: 'p', text, bold, heading: /heading|title|гарчиг/i.test(style) });
    } else if (el.localName === 'tbl') {
      out.push({ t: 'table', rows: kids(el, 'tr').map((tr) => kids(tr, 'tc').map((tc) => kids(tc, 'p').map(textOf).join('\n'))) });
    }
  }
  return out;
}

function DocxView({ url, zoom, setZoom }: { url: string; zoom: number; setZoom: (z: number) => void }) {
  const { buf, err } = useFile(url);
  const [blocks, setBlocks] = useState<DocBlock[] | null>(null);
  const [parseErr, setParseErr] = useState('');
  useEffect(() => {
    if (!buf) return;
    (async () => {
      try {
        const XLSX = await import('xlsx');
        setBlocks(parseDocx(buf, XLSX.CFB));
      } catch {
        setParseErr('Word файлыг уншиж чадсангүй. ⬇ товчоор татаж үзнэ үү.');
      }
    })();
  }, [buf]);

  if (err || parseErr) return <Msg text={err || parseErr} />;
  if (!blocks) return <Msg text="Баримт ачаалж байна…" />;
  return (
    <PinchOnly zoom={zoom} setZoom={setZoom}>
      <article className="bg-white max-w-3xl mx-auto px-4 py-5 leading-relaxed text-gray-900" style={{ fontSize: Math.round(15 * zoom) }}>
        {blocks.map((b, i) => b.t === 'p' ? (
          b.text.trim()
            ? <p key={i} className={`mb-2 whitespace-pre-wrap ${b.heading ? 'text-[1.15em] font-bold mt-3' : b.bold ? 'font-semibold' : ''}`}>{b.text}</p>
            : <div key={i} className="h-2" />
        ) : (
          <div key={i} className="overflow-x-auto my-3">
            <table className="border-collapse text-[0.85em]">
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri} className={ri === 0 ? 'bg-gray-50 font-semibold' : ''}>
                    {r.map((cell, ci) => <td key={ci} className="border border-gray-300 px-2 py-1 align-top whitespace-pre-wrap min-w-[5rem]">{cell}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </article>
    </PinchOnly>
  );
}
