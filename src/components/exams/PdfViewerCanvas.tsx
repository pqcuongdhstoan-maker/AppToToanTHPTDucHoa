import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument } from 'pdf-lib';
import { ZoomIn, ZoomOut, Trash2, EyeOff, Eye } from 'lucide-react';
import type { PdfRedactionBox } from '../../types';
import { fetchAuthorizedPdfBytes } from '../../lib/api';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

/**
 * Generates a brand-new flattened PDF from selected pages with redaction regions painted white
 * directly on high-DPI canvas pixels, permanently eliminating any hidden text layer.
 */
export async function buildCleanStudentPdf(
  originalBytes: ArrayBuffer,
  excludedPages: number[],
  redactions: PdfRedactionBox[],
): Promise<{ blob: Blob; pageCount: number }> {
  const loadingTask = pdfjsLib.getDocument({ data: originalBytes.slice(0) });
  const pdf = await loadingTask.promise;
  const outDoc = await PDFDocument.create();
  let keptPages = 0;

  for (let p = 1; p <= pdf.numPages; p++) {
    if (excludedPages.includes(p)) continue;
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1.8 });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport, canvas }).promise;

    // Permanently burn redaction masks into pixel buffer (no underlying text layer exists in output)
    const pageBoxes = redactions.filter((r) => r.page === p);
    for (const box of pageBoxes) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(
        box.x * canvas.width,
        box.y * canvas.height,
        box.w * canvas.width,
        box.h * canvas.height,
      );
    }

    const jpgDataUrl = canvas.toDataURL('image/jpeg', 0.92);
    const jpgBytes = await fetch(jpgDataUrl).then((r) => r.arrayBuffer());
    const embedded = await outDoc.embedJpg(jpgBytes);

    const origVp = page.getViewport({ scale: 1 });
    const newPage = outDoc.addPage([origVp.width, origVp.height]);
    newPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: origVp.width,
      height: origVp.height,
    });
    keptPages += 1;
  }

  if (keptPages === 0) {
    throw new Error('Phải giữ lại ít nhất 1 trang trong Bản học sinh.');
  }

  const outBytes = await outDoc.save();
  const safeBuffer = new Uint8Array(outBytes).buffer;
  return {
    blob: new Blob([safeBuffer], { type: 'application/pdf' }),
    pageCount: keptPages,
  };
}

/**
 * Extracts raw text lines from PDF pages to propose question numbers/types without altering the PDF.
 */
export async function extractPdfQuestionHints(
  pdfBytes: ArrayBuffer,
): Promise<{ number: number; type: 'mcq' | 'true_false' | 'short_answer' | 'essay'; snippet: string; uncertain: boolean }[]> {
  const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice(0) });
  const pdf = await loadingTask.promise;
  let fullText = '';

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const pageStr = tc.items.map((it: any) => ('str' in it ? it.str : '')).join(' ');
    fullText += `\n${pageStr}`;
  }

  const matches = Array.from(fullText.matchAll(/(?:Câu|Cau|Bài|Bai)\s*(\d{1,2})\s*[:.]/gi));
  const seen = new Set<number>();
  const hints: { number: number; type: 'mcq' | 'true_false' | 'short_answer' | 'essay'; snippet: string; uncertain: boolean }[] = [];

  matches.forEach((m, idx) => {
    const num = Number(m[1]);
    if (!num || seen.has(num)) return;
    seen.add(num);
    const start = m.index ?? 0;
    const end = idx + 1 < matches.length ? (matches[idx + 1].index ?? start + 220) : Math.min(fullText.length, start + 260);
    const chunk = fullText.slice(start, Math.min(end, start + 260)).replace(/\s+/g, ' ').trim();

    let type: 'mcq' | 'true_false' | 'short_answer' | 'essay' = 'mcq';
    let uncertain = false;
    if (/a\)\s*.*b\)\s*/i.test(chunk)) {
      type = 'true_false';
    } else if (/A\.\s*.*B\.\s*/.test(chunk)) {
      type = 'mcq';
    } else if (/trả lời ngắn|tra loi ngan|điền|dien/i.test(chunk)) {
      type = 'short_answer';
    } else {
      type = 'essay';
      uncertain = true;
    }

    hints.push({ number: num, type, snippet: chunk.slice(0, 140), uncertain });
  });

  return hints.sort((a, b) => a.number - b.number);
}

interface PdfViewerCanvasProps {
  fileId?: string;
  pdfBytes?: ArrayBuffer | null;
  interactiveRedact?: boolean;
  excludedPages?: number[];
  redactions?: PdfRedactionBox[];
  onToggleExcludePage?: (page: number) => void;
  onAddRedaction?: (box: PdfRedactionBox) => void;
  onRemoveRedaction?: (id: string) => void;
  onLoadedBytes?: (bytes: ArrayBuffer, numPages: number) => void;
}

export const PdfViewerCanvas: React.FC<PdfViewerCanvasProps> = ({
  fileId,
  pdfBytes,
  interactiveRedact = false,
  excludedPages = [],
  redactions = [],
  onToggleExcludePage,
  onAddRedaction,
  onRemoveRedaction,
  onLoadedBytes,
}) => {
  const [docProxy, setDocProxy] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [zoom, setZoom] = useState(1.1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setError('');
      let data: ArrayBuffer | null = pdfBytes || null;
      if (!data && fileId) {
        setLoading(true);
        try {
          data = await fetchAuthorizedPdfBytes(fileId);
        } catch (err) {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : 'Không thể tải tệp PDF.');
            setLoading(false);
          }
          return;
        }
      }
      if (!data) {
        setDocProxy(null);
        setNumPages(0);
        return;
      }

      setLoading(true);
      try {
        const task = pdfjsLib.getDocument({ data: data.slice(0) });
        const pdf = await task.promise;
        if (!cancelled) {
          setDocProxy(pdf);
          setNumPages(pdf.numPages);
          onLoadedBytes?.(data, pdf.numPages);
        }
      } catch (err) {
        if (!cancelled) {
          setError('Không thể hiển thị PDF. Tệp có thể bị lỗi hoặc mã hóa.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [fileId, pdfBytes]);

  return (
    <div className="flex flex-col h-full bg-slate-100 rounded-2xl border border-slate-200 overflow-hidden">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-white border-b border-slate-200 shrink-0">
        <div className="text-xs font-bold text-slate-700">
          {numPages > 0 ? `Tài liệu PDF · ${numPages} trang` : 'Chưa tải tệp PDF'}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            title="Thu nhỏ"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono font-bold text-slate-700 w-12 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            title="Phóng to"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Pages Scroll Area */}
      <div className="flex-1 overflow-auto p-4 space-y-5">
        {loading && (
          <div className="py-12 text-center text-sm font-medium text-slate-500">
            Đang kết xuất trang PDF gốc bằng PDF.js...
          </div>
        )}
        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700 font-medium">
            {error}
          </div>
        )}
        {!loading &&
          !error &&
          docProxy &&
          Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => (
            <PdfSinglePage
              key={`${pageNum}-${zoom}`}
              pdf={docProxy}
              pageNum={pageNum}
              zoom={zoom}
              interactiveRedact={interactiveRedact}
              excluded={excludedPages.includes(pageNum)}
              redactions={redactions.filter((r) => r.page === pageNum)}
              onToggleExclude={() => onToggleExcludePage?.(pageNum)}
              onAddRedaction={onAddRedaction}
              onRemoveRedaction={onRemoveRedaction}
            />
          ))}
      </div>
    </div>
  );
};

interface PdfSinglePageProps {
  pdf: pdfjsLib.PDFDocumentProxy;
  pageNum: number;
  zoom: number;
  interactiveRedact: boolean;
  excluded: boolean;
  redactions: PdfRedactionBox[];
  onToggleExclude: () => void;
  onAddRedaction?: (box: PdfRedactionBox) => void;
  onRemoveRedaction?: (id: string) => void;
}

const PdfSinglePage: React.FC<PdfSinglePageProps> = ({
  pdf,
  pageNum,
  zoom,
  interactiveRedact,
  excluded,
  redactions,
  onToggleExclude,
  onAddRedaction,
  onRemoveRedaction,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function renderPage() {
      const page = await pdf.getPage(pageNum);
      if (cancelled) return;
      const viewport = page.getViewport({ scale: zoom });
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    }
    renderPage().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pdf, pageNum, zoom]);

  const getRelPoint = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactiveRedact || excluded) return;
    const pt = getRelPoint(e);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    setDragCurrent(getRelPoint(e));
  };

  const handleMouseUp = () => {
    if (!dragStart || !dragCurrent) {
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const w = Math.abs(dragCurrent.x - dragStart.x);
    const h = Math.abs(dragCurrent.y - dragStart.y);
    if (w > 0.02 && h > 0.015) {
      onAddRedaction?.({
        id: `red_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        page: pageNum,
        x,
        y,
        w,
        h,
      });
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  return (
    <div className="flex flex-col items-center">
      <div className="w-full max-w-fit flex items-center justify-between gap-4 mb-1.5 text-xs">
        <span className="font-bold text-slate-600">
          Trang {pageNum} {excluded ? '(Đã loại khỏi Bản học sinh)' : ''}
        </span>
        {interactiveRedact && (
          <button
            type="button"
            onClick={onToggleExclude}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer ${
              excluded
                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                : 'bg-rose-100 text-rose-700 hover:bg-rose-200'
            }`}
          >
            {excluded ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            {excluded ? 'Giữ lại trang này' : 'Loại bỏ trang đáp án'}
          </button>
        )}
      </div>

      <div
        className={`relative bg-white shadow-md border border-slate-200 inline-block ${
          excluded ? 'opacity-40 grayscale' : ''
        }`}
      >
        <canvas ref={canvasRef} className="block max-w-full h-auto" />

        {interactiveRedact && !excluded && (
          <div
            ref={overlayRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            className="absolute inset-0 cursor-crosshair select-none"
          >
            {redactions.map((box) => (
              <div
                key={box.id}
                style={{
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.w * 100}%`,
                  height: `${box.h * 100}%`,
                }}
                className="absolute bg-rose-500/35 border-2 border-rose-600 flex items-start justify-end p-0.5"
              >
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveRedaction?.(box.id);
                  }}
                  className="bg-rose-600 text-white rounded p-0.5 hover:bg-rose-700 cursor-pointer"
                  title="Xóa vùng che"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}

            {dragStart && dragCurrent && (
              <div
                style={{
                  left: `${Math.min(dragStart.x, dragCurrent.x) * 100}%`,
                  top: `${Math.min(dragStart.y, dragCurrent.y) * 100}%`,
                  width: `${Math.abs(dragCurrent.x - dragStart.x) * 100}%`,
                  height: `${Math.abs(dragCurrent.y - dragStart.y) * 100}%`,
                }}
                className="absolute bg-indigo-500/25 border-2 border-dashed border-indigo-600 pointer-events-none"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
};
