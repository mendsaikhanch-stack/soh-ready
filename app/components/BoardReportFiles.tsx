'use client';

// Зөвлөлийн тайлангийн хавсралт: зургийг grid-ээр, бусдыг жагсаалтаар.
// URL нь серверээс олгосон 1 цагийн signed URL (private bucket).
// Дарахад апп дотроо утсанд тохирсон харагчаар (FileViewer) нээгдэнэ — шинэ таб, татах шаардлагагүй.

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { fileKind } from '@/app/components/FileViewer';

const FileViewer = dynamic(() => import('@/app/components/FileViewer'), { ssr: false });

export interface ReportFile {
  id: number;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  url: string | null;
}

export function fmtSize(n: number | null) {
  if (!n) return '';
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.round(n / 1024)}KB`;
}

const KIND_LABEL = { image: 'Зураг', pdf: 'PDF', sheet: 'Excel хүснэгт', docx: 'Word баримт', other: 'Файл' } as const;
const KIND_ICON = { image: '🖼', pdf: '📄', sheet: '📊', docx: '📝', other: '📎' } as const;

export default function BoardReportFiles({ files }: { files: ReportFile[] }) {
  const [open, setOpen] = useState<number | null>(null);
  // Харагч дотор бүх файлыг нэг дараалалд — зураг эхэнд, дараа нь баримтууд
  const images = files.filter((f) => fileKind(f) === 'image' && f.url);
  const docs = files.filter((f) => !(fileKind(f) === 'image' && f.url));
  const ordered = [...images, ...docs];

  return (
    <div className="mt-3 space-y-2">
      {images.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {images.map((f, i) => (
            <button key={f.id} type="button" onClick={() => setOpen(i)}
              className="block aspect-square rounded-lg overflow-hidden bg-gray-100 active:opacity-80">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.url!} alt={f.file_name} className="w-full h-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {docs.map((f, i) => {
        const k = fileKind(f);
        return (
          <button
            key={f.id}
            type="button"
            onClick={() => setOpen(images.length + i)}
            className="w-full flex items-center gap-3 text-left bg-gray-50 rounded-xl px-3 py-2.5 active:bg-gray-100"
          >
            <span className="text-2xl">{KIND_ICON[k]}</span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-gray-800 truncate">{f.file_name}</span>
              <span className="block text-[11px] text-gray-400">{KIND_LABEL[k]}{f.size_bytes ? ` · ${fmtSize(f.size_bytes)}` : ''}</span>
            </span>
            <span className="text-xs font-medium text-blue-600 shrink-0">{k === 'other' ? 'Татах' : 'Харах'} ›</span>
          </button>
        );
      })}
      {open !== null && <FileViewer files={ordered} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
