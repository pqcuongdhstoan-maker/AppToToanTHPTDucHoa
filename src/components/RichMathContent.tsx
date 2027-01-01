import React, { useEffect, useMemo, useState } from 'react';
import katex from 'katex';
import { AlertTriangle, RotateCcw, Upload, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { ExamMediaItem, ExamTableData } from '../types';
import {
  getCachedMediaUrl,
  preloadMediaIds,
  subscribeMediaCache,
} from '../lib/mediaCache';

interface RichMathContentProps {
  text: string;
  mediaMap?: Record<string, ExamMediaItem>;
  tableMap?: Record<string, ExamTableData>;
  className?: string;
  enableLightbox?: boolean;
  onReplaceMissingMedia?: (occId: string) => void;
}

type Token =
  | { type: 'text'; content: string }
  | { type: 'inline_math'; content: string }
  | { type: 'display_math'; content: string }
  | { type: 'media'; occId: string }
  | { type: 'table'; tableId: string };

function tokenizeRichContent(input: string): Token[] {
  const tokens: Token[] = [];
  const regex = /(\[\[media:[a-zA-Z0-9_-]+\]\]|\[\[table:[a-zA-Z0-9_-]+\]\]|\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', content: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('[[media:') && raw.endsWith(']]')) {
      tokens.push({ type: 'media', occId: raw.slice(8, -2) });
    } else if (raw.startsWith('[[table:') && raw.endsWith(']]')) {
      tokens.push({ type: 'table', tableId: raw.slice(8, -2) });
    } else if (raw.startsWith('$$') && raw.endsWith('$$')) {
      tokens.push({ type: 'display_math', content: raw.slice(2, -2).trim() });
    } else {
      tokens.push({ type: 'inline_math', content: raw.slice(1, -1).trim() });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', content: input.slice(lastIndex) });
  }
  return tokens;
}

export const RichMathContent: React.FC<RichMathContentProps> = ({
  text,
  mediaMap,
  tableMap,
  className = '',
  enableLightbox = true,
  onReplaceMissingMedia,
}) => {
  const [, setCacheTick] = useState(0);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string; alt?: string } | null>(null);
  const [zoom, setZoom] = useState(1);

  const tokens = useMemo(() => tokenizeRichContent(text || ''), [text]);

  const referencedMediaIds = useMemo(() => {
    if (!mediaMap) return [];
    const ids: string[] = [];
    for (const t of tokens) {
      if (t.type === 'media') {
        const item = mediaMap[t.occId];
        if (item?.mediaId) ids.push(item.mediaId);
      }
    }
    return ids;
  }, [tokens, mediaMap]);

  useEffect(() => {
    const unsub = subscribeMediaCache(() => setCacheTick((n) => n + 1));
    if (referencedMediaIds.length > 0) {
      preloadMediaIds(referencedMediaIds);
    }
    return unsub;
  }, [referencedMediaIds.join(',')]);

  // Close lightbox with Escape key without leaving page or exiting fullscreen
  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLightbox(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [lightbox]);

  return (
    <>
      <span className={`rich-math-content whitespace-pre-wrap break-words leading-relaxed ${className}`}>
        {tokens.map((tok, idx) => {
          if (tok.type === 'text') {
            return <React.Fragment key={idx}>{tok.content}</React.Fragment>;
          }

          if (tok.type === 'inline_math' || tok.type === 'display_math') {
            try {
              const html = katex.renderToString(tok.content, {
                displayMode: tok.type === 'display_math',
                throwOnError: false,
                strict: false,
                trust: false,
              });
              const isLongInline = tok.type === 'inline_math' && tok.content.length > 75;
              return (
                <span
                  key={idx}
                  className={
                    tok.type === 'display_math'
                      ? 'block my-2 overflow-x-auto overflow-y-hidden max-w-full py-0.5'
                      : isLongInline
                        ? 'inline-block align-middle mx-0.5 max-w-full overflow-x-auto overflow-y-hidden py-[2px]'
                        : 'inline align-baseline mx-0.5'
                  }
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              );
            } catch {
              return (
                <code key={idx} className="px-1 py-0.5 bg-slate-100 rounded text-indigo-700 text-sm">
                  {tok.content}
                </code>
              );
            }
          }

          if (tok.type === 'table') {
            const tbl = tableMap?.[tok.tableId];
            if (!tbl || tbl.rows.length === 0) return null;
            return (
              <span key={idx} className="block my-3 overflow-x-auto max-w-full">
                <table
                  className={`min-w-[260px] w-full text-sm border-collapse ${
                    tbl.hasBorders !== false ? 'border border-slate-300' : ''
                  }`}
                >
                  <tbody>
                    {tbl.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => {
                          const alignCls =
                            cell.align === 'center'
                              ? 'text-center'
                              : cell.align === 'right'
                                ? 'text-right'
                                : 'text-left';
                          const bgStyle = cell.bgFill ? { backgroundColor: `#${cell.bgFill}` } : undefined;
                          const isDarkBg =
                            cell.bgFill &&
                            parseInt(cell.bgFill.slice(0, 2), 16) * 0.299 +
                              parseInt(cell.bgFill.slice(2, 4), 16) * 0.587 +
                              parseInt(cell.bgFill.slice(4, 6), 16) * 0.114 <
                              145;
                          return (
                            <td
                              key={cIdx}
                              colSpan={cell.colSpan}
                              rowSpan={cell.rowSpan}
                              style={bgStyle}
                              className={`px-3 py-2 align-middle ${alignCls} ${
                                tbl.hasBorders !== false ? 'border border-slate-300' : ''
                              } ${isDarkBg ? 'text-white font-bold' : 'text-slate-800'}`}
                            >
                              <RichMathContent
                                text={cell.text}
                                mediaMap={mediaMap}
                                tableMap={tableMap}
                                enableLightbox={enableLightbox}
                                onReplaceMissingMedia={onReplaceMissingMedia}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </span>
            );
          }

          // Media token: [[media:occId]]
          const item = mediaMap?.[tok.occId];
          if (!item || item.status === 'missing' || item.status === 'unrenderable' || !item.mediaId) {
            return (
              <span
                key={idx}
                className="inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-rose-50 border border-rose-300 px-2.5 py-1 text-xs font-bold text-rose-700 my-1 mx-0.5 align-middle"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{item?.errorMessage || `Thiếu hình ảnh/công thức (${tok.occId})`}</span>
                {onReplaceMissingMedia && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onReplaceMissingMedia(tok.occId);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white px-2 py-0.5 text-[11px] font-bold cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    Gắn lại ảnh
                  </button>
                )}
              </span>
            );
          }

          const url = getCachedMediaUrl(item.mediaId);

          if (item.kind === 'formula') {
            // Word body font is typically 12pt; MathType WMF Times New Roman (cap-height ~0.66em)
            // aligns visually with modern sans-serif UI text (cap-height ~0.71em) at ~11.5pt per 1em.
            // Scaling BOTH height and Word's <w:position> verticalOffsetPt by the exact same em ratio
            // preserves exact baseline alignment across desktop, tablet, mobile, and option/table sizes.
            const PT_PER_EM = 11.5;
            const heightEm = item.heightPt
              ? Math.max(0.75, Math.round((item.heightPt / PT_PER_EM) * 1000) / 1000)
              : 1.25;
            const vAlignEm =
              typeof item.verticalOffsetPt === 'number'
                ? Math.round((item.verticalOffsetPt / PT_PER_EM) * 1000) / 1000
                : -0.24;
            const isWideFormula = typeof item.widthPt === 'number' && item.widthPt > 200;

            if (!url) {
              const widthEm = item.widthPt
                ? Math.max(1.2, Math.round((item.widthPt / PT_PER_EM) * 1000) / 1000)
                : 2;
              return (
                <span
                  key={idx}
                  className="inline-block bg-slate-100 animate-pulse rounded mx-[1px]"
                  style={{ width: `${widthEm}em`, height: `${heightEm}em`, verticalAlign: `${vAlignEm}em` }}
                />
              );
            }

            if (isWideFormula) {
              return (
                <span
                  key={idx}
                  className="inline-block max-w-full overflow-x-auto overflow-y-hidden mx-[1px]"
                  style={{ verticalAlign: `${vAlignEm}em`, lineHeight: 0 }}
                >
                  <img
                    src={url}
                    alt={item.alt || 'Công thức Toán'}
                    draggable={false}
                    style={{ height: `${heightEm}em`, width: 'auto', maxWidth: 'none' }}
                    className="block select-none"
                  />
                </span>
              );
            }

            return (
              <img
                key={idx}
                src={url}
                alt={item.alt || 'Công thức Toán'}
                draggable={false}
                style={{
                  height: `${heightEm}em`,
                  width: 'auto',
                  maxWidth: '100%',
                  verticalAlign: `${vAlignEm}em`,
                }}
                className="inline select-none mx-[1px]"
              />
            );
          }

          // Image illustration or teacher-attached image
          const targetW =
            item.displayWidthPx ||
            (item.widthPt ? Math.min(560, Math.max(80, Math.round(item.widthPt * 1.55))) : undefined);

          const hasCrop =
            item.crop &&
            ((item.crop.top || 0) > 0 ||
              (item.crop.right || 0) > 0 ||
              (item.crop.bottom || 0) > 0 ||
              (item.crop.left || 0) > 0);

          const clipInset = hasCrop
            ? `inset(${item.crop!.top || 0}% ${item.crop!.right || 0}% ${item.crop!.bottom || 0}% ${item.crop!.left || 0}%)`
            : undefined;

          return (
            <span key={idx} className="block my-2.5">
              <span className="inline-flex flex-col items-start max-w-full">
                {url ? (
                  <span
                    className={`relative inline-block overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs max-w-full ${
                      enableLightbox ? 'cursor-zoom-in hover:border-indigo-400 transition' : ''
                    }`}
                    onClick={(e) => {
                      if (!enableLightbox) return;
                      e.stopPropagation();
                      setZoom(1);
                      setLightbox({
                        src: url,
                        caption: item.caption,
                        alt: item.alt || item.filename || 'Hình minh họa đề thi',
                      });
                    }}
                    title={enableLightbox ? 'Bấm để phóng to hình ảnh' : undefined}
                  >
                    <img
                      src={url}
                      alt={item.alt || item.caption || 'Hình minh họa'}
                      draggable={false}
                      style={{
                        width: targetW ? `${targetW}px` : undefined,
                        maxWidth: '100%',
                        height: 'auto',
                        clipPath: clipInset,
                        transform: item.rotateDeg ? `rotate(${item.rotateDeg}deg)` : undefined,
                      }}
                      className="block rounded-lg object-contain"
                    />
                  </span>
                ) : (
                  <span className="inline-block w-48 h-28 rounded-xl bg-slate-100 animate-pulse border border-slate-200" />
                )}
                {item.caption && (
                  <span className="mt-1 text-xs italic text-slate-500 max-w-full">{item.caption}</span>
                )}
              </span>
            </span>
          );
        })}
      </span>

      {/* In-page Lightbox Modal (never exits fullscreen, never loses answers or triggers tab-switch!) */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[95] bg-slate-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-4"
          onClick={() => setLightbox(null)}
        >
          <div
            className="flex items-center gap-2 mb-3 bg-white/95 rounded-2xl px-3 py-2 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-bold text-slate-800 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
              Thu nhỏ
            </button>
            <span className="text-xs font-extrabold text-indigo-700 tabular-nums px-2">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-bold text-slate-800 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
              Phóng to
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
              title="Kích thước gốc"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="inline-flex items-center gap-1 rounded-xl bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
              Đóng ảnh
            </button>
          </div>

          <div
            className="max-w-[95vw] max-h-[82vh] overflow-auto rounded-2xl bg-white p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightbox.src}
              alt={lightbox.alt || 'Hình phóng to'}
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: 'top left',
                maxWidth: zoom <= 1 ? '88vw' : 'none',
                maxHeight: zoom <= 1 ? '76vh' : 'none',
              }}
              className="block object-contain transition-transform"
            />
          </div>
          {lightbox.caption && (
            <div className="mt-2 text-xs font-medium text-white/90 text-center max-w-2xl">
              {lightbox.caption}
            </div>
          )}
        </div>
      )}
    </>
  );
};
