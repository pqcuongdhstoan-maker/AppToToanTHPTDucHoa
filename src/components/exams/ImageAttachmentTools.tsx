import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Copy,
  ImagePlus,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { ExamMediaItem, Question } from '../../types';
import {
  getCachedMediaUrl,
  preloadMediaIds,
  subscribeMediaCache,
  uploadTeacherImageFile,
} from '../../lib/mediaCache';

export function makeNewOccurrenceId(): string {
  return `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function extractOccurrenceIdsFromText(text: string | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  const re = /\[\[media:([a-zA-Z0-9_-]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push(m[1]);
  }
  return out;
}

export interface QuestionImageSlot {
  occId: string;
  fieldLabel: string;
  fieldKind: 'prompt' | 'option' | 'tf_sub' | 'essay_sub' | 'solution' | 'rubric';
  subKey?: string;
}

export function collectQuestionImageSlots(
  q: Question,
  mediaMap: Record<string, ExamMediaItem>,
): QuestionImageSlot[] {
  const slots: QuestionImageSlot[] = [];
  const scan = (
    text: string | undefined,
    fieldKind: QuestionImageSlot['fieldKind'],
    fieldLabel: string,
    subKey?: string,
  ) => {
    for (const occId of extractOccurrenceIdsFromText(text)) {
      const item = mediaMap[occId];
      // Show all images + any missing/unrenderable formula so teacher can fix/replace it
      if (!item || item.kind === 'image' || item.status === 'missing' || item.status === 'unrenderable') {
        slots.push({ occId, fieldKind, fieldLabel, subKey });
      }
    }
  };

  scan(q.prompt, 'prompt', 'Phần dẫn câu hỏi');
  for (const rId of q.rightSideMediaIds || []) {
    if (!slots.some((s) => s.occId === rId)) {
      const item = mediaMap[rId];
      if (!item || item.kind === 'image' || item.status === 'missing' || item.status === 'unrenderable') {
        slots.push({ occId: rId, fieldKind: 'prompt', fieldLabel: 'Hình vẽ bên phải' });
      }
    }
  }
  for (const opt of q.options || []) {
    scan(opt.text, 'option', `Phương án ${opt.key}`, opt.key);
  }
  for (const sub of q.subItems || []) {
    scan(sub.text, 'tf_sub', `Ý ${sub.key})`, sub.key);
  }
  for (const es of q.essaySubItems || []) {
    scan(es.text, 'essay_sub', `Ý ${es.key})`, es.key);
  }
  scan(q.solution, 'solution', 'Lời giải');
  scan(q.gradingRubric, 'rubric', 'Hướng dẫn chấm');
  return slots;
}

export function removeOccurrenceTokenFromQuestion(q: Question, occId: string): Question {
  const tok = `[[media:${occId}]]`;
  const strip = (s?: string) =>
    s ? s.replace(tok, '').replace(/\n{3,}/g, '\n\n').trim() : s;
  return {
    ...q,
    prompt: strip(q.prompt) || '',
    options: q.options?.map((o) => ({ ...o, text: strip(o.text) || '' })),
    subItems: q.subItems?.map((s) => ({ ...s, text: strip(s.text) || '' })),
    essaySubItems: q.essaySubItems?.map((s) => ({ ...s, text: strip(s.text) || '' })),
    solution: q.solution !== undefined ? strip(q.solution) : undefined,
    gradingRubric: q.gradingRubric !== undefined ? strip(q.gradingRubric) : undefined,
  };
}

/**
 * Moves a `[[media:occId]]` token up or down across paragraphs inside a multiline text field.
 */
export function moveTokenParagraph(text: string, occId: string, direction: 'up' | 'down'): string {
  const tok = `[[media:${occId}]]`;
  if (!text.includes(tok)) return text;
  const lines = text.split('\n');
  const idx = lines.findIndex((l) => l.includes(tok));
  if (idx === -1) return text;

  // If token shares line with text, split it onto its own paragraph line first
  if (lines[idx].trim() !== tok) {
    const before = lines[idx].slice(0, lines[idx].indexOf(tok)).trim();
    const after = lines[idx].slice(lines[idx].indexOf(tok) + tok.length).trim();
    const replacement = [before, tok, after].filter(Boolean);
    lines.splice(idx, 1, ...replacement);
    return lines.join('\n');
  }

  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= lines.length) return text;
  const copy = [...lines];
  const [moved] = copy.splice(idx, 1);
  copy.splice(targetIdx, 0, moved);
  return copy.join('\n');
}

interface ImageAttachButtonProps {
  label?: string;
  compact?: boolean;
  onUploaded: (item: ExamMediaItem) => void;
  onError: (msg: string) => void;
}

export const ImageAttachButton: React.FC<ImageAttachButtonProps> = ({
  label = 'Đính kèm hình ảnh',
  compact = false,
  onUploaded,
  onError,
}) => {
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const res = await uploadTeacherImageFile(file);
        const occId = makeNewOccurrenceId();
        onUploaded({
          id: occId,
          mediaId: res.mediaId,
          mimeType: res.mimeType,
          filename: res.filename,
          kind: 'image',
          displayWidthPx: 320,
          status: 'ok',
        });
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Tải ảnh thất bại. Vui lòng thử lại.');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <label
      className={`inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 font-bold cursor-pointer transition ${
        compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
      } ${uploading ? 'opacity-60 pointer-events-none' : ''}`}
      title="Chọn ảnh PNG, JPG/JPEG hoặc WebP (cũng có thể kéo thả hoặc dán Ctrl+V vào ô nhập)"
    >
      {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
      <span>{uploading ? 'Đang tải...' : label}</span>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />
    </label>
  );
};

interface QuestionMediaManagerProps {
  question: Question;
  mediaMap: Record<string, ExamMediaItem>;
  reusableImages: ExamMediaItem[]; // unique uploaded images in this exam so teacher can reuse in another slot
  onUpdateMediaItem: (occId: string, patch: Partial<ExamMediaItem>) => void;
  onReplaceMediaItemFile: (occId: string, file: File) => Promise<void>;
  onRemoveOccurrence: (occId: string) => void;
  onMovePromptToken: (occId: string, dir: 'up' | 'down') => void;
  onReuseExistingImage?: (sourceItem: ExamMediaItem) => void;
}

export const QuestionMediaManager: React.FC<QuestionMediaManagerProps> = ({
  question,
  mediaMap,
  reusableImages,
  onUpdateMediaItem,
  onReplaceMediaItemFile,
  onRemoveOccurrence,
  onMovePromptToken,
  onReuseExistingImage,
}) => {
  const [, setTick] = useState(0);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [replaceErr, setReplaceErr] = useState('');

  const slots = collectQuestionImageSlots(question, mediaMap);

  useEffect(() => {
    const unsub = subscribeMediaCache(() => setTick((n) => n + 1));
    const ids = slots.map((s) => mediaMap[s.occId]?.mediaId).filter(Boolean) as string[];
    if (ids.length > 0) preloadMediaIds(ids);
    return unsub;
  }, [slots.map((s) => s.occId).join(',')]);

  if (slots.length === 0 && reusableImages.length === 0) return null;

  return (
    <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-extrabold text-slate-700">
          Hình ảnh đính kèm trong câu ({slots.length})
        </div>
        {onReuseExistingImage && reusableImages.length > 0 && (
          <div className="flex items-center gap-1.5">
            <Copy className="w-3.5 h-3.5 text-slate-400" />
            <select
              defaultValue=""
              onChange={(e) => {
                const chosen = reusableImages.find((im) => im.mediaId === e.target.value);
                if (chosen) onReuseExistingImage(chosen);
                e.currentTarget.value = '';
              }}
              className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700"
            >
              <option value="" disabled>
                Chèn lại ảnh đã có vào vị trí con trỏ...
              </option>
              {reusableImages.map((im) => (
                <option key={im.mediaId} value={im.mediaId}>
                  {im.filename || im.caption || im.mediaId}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {replaceErr && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700">
          {replaceErr}
        </div>
      )}

      {slots.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {slots.map((slot) => {
            const item = mediaMap[slot.occId];
            const isBroken = !item || item.status === 'missing' || item.status === 'unrenderable' || !item.mediaId;
            const url = item?.mediaId ? getCachedMediaUrl(item.mediaId) : undefined;
            const curWidth =
              item?.displayWidthPx ||
              (item?.widthPt ? Math.round(item.widthPt * 1.55) : 320);

            return (
              <div
                key={slot.occId}
                className={`rounded-xl border p-3 bg-white flex flex-col gap-2.5 ${
                  isBroken ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-20 h-20 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                    {isBroken ? (
                      <AlertTriangle className="w-6 h-6 text-rose-500" />
                    ) : url ? (
                      <img src={url} alt={item.filename || 'Ảnh'} className="max-w-full max-h-full object-contain" />
                    ) : (
                      <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-extrabold text-indigo-700">
                        {slot.fieldLabel}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500 truncate">
                        {item?.filename || slot.occId}
                      </span>
                    </div>

                    {isBroken && (
                      <div className="text-[11px] font-bold text-rose-700">
                        {item?.errorMessage || 'Ảnh gốc bị thiếu hoặc hỏng — vui lòng gắn lại ảnh.'}
                      </div>
                    )}

                    {/* Width slider (aspect ratio locked!) */}
                    {!isBroken && (
                      <div className="flex items-center gap-2 pt-1">
                        <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                          Rộng (khóa tỉ lệ):
                        </span>
                        <input
                          type="range"
                          min={80}
                          max={640}
                          step={10}
                          value={Math.min(640, Math.max(80, curWidth))}
                          onChange={(e) =>
                            onUpdateMediaItem(slot.occId, { displayWidthPx: Number(e.target.value) })
                          }
                          className="flex-1 accent-indigo-600"
                        />
                        <span className="text-[11px] font-bold tabular-nums text-slate-700 w-11 text-right">
                          {curWidth}px
                        </span>
                      </div>
                    )}

                    {/* Caption input */}
                    <input
                      type="text"
                      value={item?.caption || ''}
                      onChange={(e) => onUpdateMediaItem(slot.occId, { caption: e.target.value })}
                      placeholder="Chú thích riêng cho vị trí ảnh này (tùy chọn)..."
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                {/* Per-occurrence actions */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-1">
                    {slot.fieldKind === 'prompt' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onMovePromptToken(slot.occId, 'up')}
                          className="inline-flex items-center gap-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 px-2 py-1 text-[11px] font-bold text-slate-700 cursor-pointer"
                          title="Đưa ảnh lên trước đoạn trên"
                        >
                          <ArrowUp className="w-3 h-3" />
                          Lên
                        </button>
                        <button
                          type="button"
                          onClick={() => onMovePromptToken(slot.occId, 'down')}
                          className="inline-flex items-center gap-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 px-2 py-1 text-[11px] font-bold text-slate-700 cursor-pointer"
                          title="Đưa ảnh xuống sau đoạn dưới"
                        >
                          <ArrowDown className="w-3 h-3" />
                          Xuống
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                        isBroken
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {replacingId === slot.occId ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      {isBroken ? 'Gắn lại ảnh' : 'Thay ảnh'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          setReplaceErr('');
                          setReplacingId(slot.occId);
                          try {
                            await onReplaceMediaItemFile(slot.occId, file);
                          } catch (err) {
                            setReplaceErr(err instanceof Error ? err.message : 'Thay ảnh thất bại.');
                          } finally {
                            setReplacingId(null);
                            e.currentTarget.value = '';
                          }
                        }}
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => onRemoveOccurrence(slot.occId)}
                      className="inline-flex items-center gap-1 rounded-lg bg-rose-50 hover:bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      Gỡ
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
