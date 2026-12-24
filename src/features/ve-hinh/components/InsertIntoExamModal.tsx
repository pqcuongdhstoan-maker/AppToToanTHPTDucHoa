import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileText, Loader2, ShieldCheck, Undo2, X } from 'lucide-react';
import type { Exam, ExamMediaItem, Question } from '../../../types';
import type { DrawingScene } from '../types';
import { apiFetch, removeDiacritics } from '../../../lib/api';
import { getActiveStorageScope } from '../../../lib/geminiSettings';
import { uploadTeacherImageFile } from '../../../lib/mediaCache';
import { makeNewOccurrenceId } from '../../../components/exams/ImageAttachmentTools';
import { generateCleanSvgString, renderSceneToPngBlob, type ExportOptions } from '../engine/exportEngine';

export interface ActiveDraftBridge {
  examTitle: string;
  questions: Question[];
  mediaMap: Record<string, ExamMediaItem>;
  onInsertMediaIntoDraft: (
    questionId: string,
    targetField: InsertTargetField,
    mediaItem: ExamMediaItem,
    replaceOccId?: string,
  ) => void;
  onUndoLastInsertInDraft?: () => void;
}

export type InsertTargetField =
  | { kind: 'prompt' }
  | { kind: 'right_side' }
  | { kind: 'option'; key: string }
  | { kind: 'tf_sub'; key: 'a' | 'b' | 'c' | 'd' }
  | { kind: 'essay_sub'; key: string }
  | { kind: 'solution' };

interface InsertIntoExamModalProps {
  drawingTitle: string;
  scene: DrawingScene;
  viewportSize: { width: number; height: number };
  activeDraftBridge?: ActiveDraftBridge | null;
  onClose: () => void;
  onInserted?: (summary: string) => void;
}

function getScopedLastTargetKey(): string | null {
  const scope = getActiveStorageScope();
  return scope ? `apptotoan_ve_hinh_last_insert_target::${scope}` : null;
}

function formatSectionLabel(q: Question): string {
  if (q.sectionKey) return `Phần ${q.sectionKey}`;
  if (q.type === 'mcq') return 'Phần I (Trắc nghiệm)';
  if (q.type === 'true_false') return 'Phần II (Đúng/Sai)';
  if (q.type === 'short_answer') return 'Phần III (Trả lời ngắn)';
  return 'Phần IV (Tự luận)';
}

function formatTargetFieldLabel(tf: InsertTargetField): string {
  switch (tf.kind) {
    case 'prompt': return 'Thân câu hỏi';
    case 'right_side': return 'Đặt cạnh bên phải câu hỏi';
    case 'option': return `Phương án ${tf.key}`;
    case 'tf_sub': return `Ý ${tf.key})`;
    case 'essay_sub': return `Ý ${tf.key})`;
    case 'solution': return 'Lời giải (ẩn với học sinh đến khi công bố)';
  }
}

export const InsertIntoExamModal: React.FC<InsertIntoExamModalProps> = ({
  drawingTitle,
  scene,
  viewportSize,
  activeDraftBridge,
  onClose,
  onInserted,
}) => {
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSource, setSelectedSource] = useState<string>(''); // '__active_draft__' or exam.id
  const [selectedQuestionId, setSelectedQuestionId] = useState<string>('');
  const [targetField, setTargetField] = useState<InsertTargetField>({ kind: 'prompt' });
  const [displayWidthPx, setDisplayWidthPx] = useState(320);
  const [caption, setCaption] = useState('');
  const [printBw, setPrintBw] = useState(scene.viewport.printBwMode);
  const [includeAxes, setIncludeAxes] = useState(scene.viewport.showAxes);
  const [includeGrid, setIncludeGrid] = useState(scene.viewport.showGrid);
  const [replaceOccId, setReplaceOccId] = useState<string>('');
  const [suggestedNote, setSuggestedNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successInfo, setSuccessInfo] = useState<{
    summary: string;
    examId?: string;
    previousExamSnapshot?: Exam;
  } | null>(null);
  const insertLockRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiFetch<{ exams: Exam[] }>('/api/teacher/exams')
      .then((res) => {
        if (cancelled) return;
        const editable = (res.exams || []).filter((ex) => ex.source !== 'pdf' || ex.questions.length > 0);
        setExams(editable);

        // Suggest previously used target (without auto-inserting!)
        try {
          const tKey = getScopedLastTargetKey();
          const saved = tKey ? JSON.parse(window.sessionStorage.getItem(tKey) || 'null') : null;
          if (saved?.examId && editable.some((e) => e.id === saved.examId)) {
            setSuggestedNote(`Gợi ý vị trí gần nhất: ${saved.label}`);
          }
        } catch {
          // ignore
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Không thể tải danh sách đề.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedExamObj = useMemo(() => {
    if (selectedSource === '__active_draft__' && activeDraftBridge) {
      return {
        id: '__active_draft__',
        title: activeDraftBridge.examTitle || 'Đề đang soạn (chưa lưu)',
        questions: activeDraftBridge.questions,
        mediaMap: activeDraftBridge.mediaMap,
        isLiveDraft: true,
      };
    }
    const found = exams.find((e) => e.id === selectedSource);
    if (!found) return null;
    return {
      id: found.id,
      title: found.title,
      questions: found.questions,
      mediaMap: found.mediaMap || {},
      isLiveDraft: false,
      rawExam: found,
    };
  }, [selectedSource, exams, activeDraftBridge]);

  const selectedQuestion = useMemo(
    () => selectedExamObj?.questions.find((q) => q.id === selectedQuestionId) || null,
    [selectedExamObj, selectedQuestionId],
  );

  // Available existing image occurrences in the chosen question (so teacher can update a single occurrence cleanly!)
  const existingOccsInQuestion = useMemo(() => {
    if (!selectedQuestion || !selectedExamObj) return [];
    const blob = [
      selectedQuestion.prompt,
      ...(selectedQuestion.options || []).map((o) => o.text),
      ...(selectedQuestion.subItems || []).map((s) => s.text),
      ...(selectedQuestion.essaySubItems || []).map((s) => s.text),
      selectedQuestion.solution || '',
    ].join('\n');
    const matches = Array.from(blob.matchAll(/\[\[media:([a-zA-Z0-9_-]+)\]\]/g)).map((m) => m[1]);
    const unique = Array.from(new Set([...matches, ...(selectedQuestion.rightSideMediaIds || [])]));
    return unique
      .map((id) => selectedExamObj.mediaMap[id])
      .filter((item): item is ExamMediaItem => Boolean(item && item.kind === 'image'));
  }, [selectedQuestion, selectedExamObj]);

  const exportOpts: ExportOptions = useMemo(
    () => ({
      format: 'png',
      scale: 2,
      background: 'white',
      includeAxes,
      includeGrid,
      includeLabels: true,
      printBw,
      regionMode: 'auto_fit',
      paddingPx: 24,
      viewportWidthPx: viewportSize.width,
      viewportHeightPx: viewportSize.height,
    }),
    [includeAxes, includeGrid, printBw, viewportSize],
  );

  const previewSvg = useMemo(() => generateCleanSvgString(scene, exportOpts).svg, [scene, exportOpts]);

  const destinationSummary = useMemo(() => {
    if (!selectedExamObj || !selectedQuestion) return '';
    return `${selectedExamObj.title} · ${formatSectionLabel(selectedQuestion)} · Câu ${selectedQuestion.originalNumber ?? selectedQuestion.number} · ${formatTargetFieldLabel(targetField)}`;
  }, [selectedExamObj, selectedQuestion, targetField]);

  const applyTokenToExam = (exam: Exam, qId: string, tf: InsertTargetField, item: ExamMediaItem, replaceId?: string): Exam => {
    const nextMediaMap: Record<string, ExamMediaItem> = {
      ...(exam.mediaMap || {}),
      [item.id]: item,
    };
    const nextQuestions = exam.questions.map((q) => {
      if (q.id !== qId) return q;
      if (replaceId) {
        // Only update the mediaMap entry (keeps token at exact original spot without touching other exams!)
        return q;
      }
      const tok = `[[media:${item.id}]]`;
      if (tf.kind === 'right_side') {
        return { ...q, rightSideMediaIds: [...(q.rightSideMediaIds || []), item.id] };
      }
      if (tf.kind === 'prompt') {
        return { ...q, prompt: `${q.prompt}${q.prompt ? '\n' : ''}${tok}` };
      }
      if (tf.kind === 'option') {
        return {
          ...q,
          options: (q.options || []).map((o) =>
            o.key === tf.key ? { ...o, text: `${o.text}${o.text ? ' ' : ''}${tok}` } : o,
          ),
        };
      }
      if (tf.kind === 'tf_sub') {
        return {
          ...q,
          subItems: (q.subItems || []).map((s) =>
            s.key === tf.key ? { ...s, text: `${s.text}${s.text ? ' ' : ''}${tok}` } : s,
          ),
        };
      }
      if (tf.kind === 'essay_sub') {
        return {
          ...q,
          essaySubItems: (q.essaySubItems || []).map((s) =>
            s.key === tf.key ? { ...s, text: `${s.text}${s.text ? ' ' : ''}${tok}` } : s,
          ),
        };
      }
      // solution
      return { ...q, solution: `${q.solution || ''}${q.solution ? '\n' : ''}${tok}` };
    });

    return {
      ...exam,
      mediaMap: nextMediaMap,
      questions: nextQuestions,
    };
  };

  const handleConfirmInsert = async () => {
    if (insertLockRef.current) return; // Double-click guard!
    if (!selectedExamObj || !selectedQuestion) {
      setError('Vui lòng chọn đầy đủ đề thi và câu hỏi nhận hình.');
      return;
    }

    insertLockRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      const { blob } = await renderSceneToPngBlob(scene, exportOpts);
      const asciiBase = removeDiacritics(drawingTitle || 'hinh-ve')
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
      const safeName = `${asciiBase || 'hinh_ve'}.png`;
      const pngFile = new File([blob], safeName, { type: 'image/png' });
      const uploaded = await uploadTeacherImageFile(pngFile);

      const occId = replaceOccId || makeNewOccurrenceId();
      const mediaItem: ExamMediaItem = {
        id: occId,
        mediaId: uploaded.mediaId,
        mimeType: uploaded.mimeType,
        filename: uploaded.filename,
        kind: 'image',
        positionHint: targetField.kind === 'right_side' ? 'right' : 'block',
        displayWidthPx,
        caption: caption.trim() || undefined,
        alt: drawingTitle || 'Hình vẽ Toán học',
        status: 'ok',
      };

      if (selectedExamObj.isLiveDraft && activeDraftBridge) {
        activeDraftBridge.onInsertMediaIntoDraft(
          selectedQuestion.id,
          targetField,
          mediaItem,
          replaceOccId || undefined,
        );
        setSuccessInfo({ summary: destinationSummary });
        onInserted?.(destinationSummary);
      } else if ('rawExam' in selectedExamObj && selectedExamObj.rawExam) {
        const prevSnapshot: Exam = JSON.parse(JSON.stringify(selectedExamObj.rawExam));
        const updatedExam = applyTokenToExam(
          selectedExamObj.rawExam,
          selectedQuestion.id,
          targetField,
          mediaItem,
          replaceOccId || undefined,
        );
        await apiFetch(`/api/teacher/exams/${encodeURIComponent(updatedExam.id)}`, {
          method: 'PUT',
          body: JSON.stringify(updatedExam),
        });
        try {
          const tKey = getScopedLastTargetKey();
          if (tKey) {
            window.sessionStorage.setItem(
              tKey,
              JSON.stringify({ examId: updatedExam.id, label: destinationSummary }),
            );
          }
        } catch {
          // ignore
        }
        setExams((prev) => prev.map((ex) => (ex.id === updatedExam.id ? updatedExam : ex)));
        setSuccessInfo({ summary: destinationSummary, examId: updatedExam.id, previousExamSnapshot: prevSnapshot });
        onInserted?.(destinationSummary);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (Bản vẽ và đề thi vẫn giữ nguyên — thầy/cô có thể thử lại hoặc xuất PNG về máy.)`
          : 'Không thể chèn hình vào đề lúc này. Bản vẽ vẫn giữ nguyên.',
      );
    } finally {
      setSubmitting(false);
      insertLockRef.current = false;
    }
  };

  const handleUndoInsert = async () => {
    if (!successInfo) return;
    setSubmitting(true);
    setError('');
    try {
      if (successInfo.examId && successInfo.previousExamSnapshot) {
        await apiFetch(`/api/teacher/exams/${encodeURIComponent(successInfo.examId)}`, {
          method: 'PUT',
          body: JSON.stringify(successInfo.previousExamSnapshot),
        });
        setExams((prev) =>
          prev.map((ex) => (ex.id === successInfo.examId ? successInfo.previousExamSnapshot! : ex)),
        );
      } else if (activeDraftBridge?.onUndoLastInsertInDraft) {
        activeDraftBridge.onUndoLastInsertInDraft();
      }
      setSuccessInfo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hoàn tác lần chèn.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-indigo-600" />
            <h3 className="text-base font-extrabold text-slate-900">Chèn hình vào đề thi</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-700 font-semibold">
              {error}
            </div>
          )}

          {successInfo ? (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 space-y-3 text-center">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <div className="text-sm font-extrabold text-emerald-900">Đã chèn ảnh tĩnh PNG vào đúng vị trí!</div>
              <div className="text-xs font-semibold text-emerald-800">{successInfo.summary}</div>
              <p className="text-[11px] text-emerald-700">
                Các đợt giao bài đã phát hành trước đó vẫn giữ nguyên bản chụp cũ, không bị thay đổi.
              </p>
              <div className="flex items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleUndoInsert}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-amber-300 hover:bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Hoàn tác lần chèn vừa rồi
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  Quay về trang Vẽ hình
                </button>
              </div>
            </div>
          ) : loading ? (
            <div className="py-10 text-center text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
              Đang tải danh sách đề thi...
            </div>
          ) : exams.length === 0 && !activeDraftBridge ? (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-5 text-center space-y-2">
              <div className="font-extrabold text-amber-900 text-sm">Hiện chưa có đề thi nào để chèn</div>
              <p className="text-amber-800">
                Thầy/cô vẫn có thể <strong>Lưu bản vẽ</strong> hoặc <strong>Xuất PNG/SVG</strong> ngay trên trang Vẽ hình để dùng sau. Hệ thống không tự động tạo đề.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-[1fr_250px] gap-5">
              <div className="space-y-3.5">
                {suggestedNote && (
                  <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-1.5 text-[11px] text-indigo-800">
                    {suggestedNote} — vui lòng kiểm tra và chọn lại đích bên dưới.
                  </div>
                )}

                {/* Step 1: Select Exam */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">1. Chọn đề nhận hình</label>
                  <select
                    value={selectedSource}
                    onChange={(e) => {
                      setSelectedSource(e.target.value);
                      setSelectedQuestionId('');
                      setTargetField({ kind: 'prompt' });
                      setReplaceOccId('');
                    }}
                    className="w-full h-9 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                  >
                    <option value="">-- Chọn đề thi (không tự chọn sẵn) --</option>
                    {activeDraftBridge && (
                      <option value="__active_draft__">
                        [Đang soạn] {activeDraftBridge.examTitle || 'Bản nháp hiện tại'} ({activeDraftBridge.questions.length} câu)
                      </option>
                    )}
                    {exams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        [{ex.status === 'draft' ? 'Bản nháp' : 'Đã lưu'}] {ex.title} ({ex.questions.length} câu)
                      </option>
                    ))}
                  </select>
                </div>

                {/* Step 2: Select Question */}
                {selectedExamObj && (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">2. Chọn câu hỏi (Phần I, II, III, IV)</label>
                    <select
                      value={selectedQuestionId}
                      onChange={(e) => {
                        setSelectedQuestionId(e.target.value);
                        setTargetField({ kind: 'prompt' });
                        setReplaceOccId('');
                      }}
                      className="w-full h-9 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                    >
                      <option value="">-- Chọn câu hỏi --</option>
                      {selectedExamObj.questions.map((q) => (
                        <option key={q.id} value={q.id}>
                          {formatSectionLabel(q)} · Câu {q.originalNumber ?? q.number} —{' '}
                          {(q.prompt || '(Chưa nhập nội dung)').replace(/\[\[media:[^\]]+\]\]/g, '[Hình]').slice(0, 52)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Step 3: Select Field */}
                {selectedQuestion && (
                  <div className="space-y-2">
                    <label className="block font-bold text-slate-700">3. Chọn vị trí nhận hình trong câu</label>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setTargetField({ kind: 'prompt' }); setReplaceOccId(''); }}
                        className={`px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                          targetField.kind === 'prompt' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        Thân câu hỏi
                      </button>
                      <button
                        type="button"
                        onClick={() => { setTargetField({ kind: 'right_side' }); setReplaceOccId(''); }}
                        className={`px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                          targetField.kind === 'right_side' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        Đặt cạnh phải
                      </button>
                      {(selectedQuestion.options || []).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => { setTargetField({ kind: 'option', key: opt.key }); setReplaceOccId(''); }}
                          className={`px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                            targetField.kind === 'option' && targetField.key === opt.key
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          Phương án {opt.key}
                        </button>
                      ))}
                      {(selectedQuestion.subItems || []).map((sub) => (
                        <button
                          key={sub.key}
                          type="button"
                          onClick={() => { setTargetField({ kind: 'tf_sub', key: sub.key }); setReplaceOccId(''); }}
                          className={`px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                            targetField.kind === 'tf_sub' && targetField.key === sub.key
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          Ý {sub.key})
                        </button>
                      ))}
                      {(selectedQuestion.essaySubItems || []).map((es) => (
                        <button
                          key={es.key}
                          type="button"
                          onClick={() => { setTargetField({ kind: 'essay_sub', key: es.key }); setReplaceOccId(''); }}
                          className={`px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                            targetField.kind === 'essay_sub' && targetField.key === es.key
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          Ý {es.key})
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => { setTargetField({ kind: 'solution' }); setReplaceOccId(''); }}
                        className={`px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                          targetField.kind === 'solution'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        }`}
                      >
                        Lời giải
                      </button>
                    </div>

                    {existingOccsInQuestion.length > 0 && (
                      <div className="pt-1">
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Hoặc cập nhật đúng 1 ảnh đã chèn trong câu này (tùy chọn):
                        </label>
                        <select
                          value={replaceOccId}
                          onChange={(e) => setReplaceOccId(e.target.value)}
                          className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11.5px]"
                        >
                          <option value="">Chèn thêm thành ảnh mới (không ghi đè ảnh cũ)</option>
                          {existingOccsInQuestion.map((occ) => (
                            <option key={occ.id} value={occ.id}>
                              Cập nhật ảnh: {occ.filename || occ.caption || occ.id}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {/* Display size & caption */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Chiều rộng hiển thị (giữ tỉ lệ): {displayWidthPx}px
                    </label>
                    <input
                      type="range"
                      min={120}
                      max={640}
                      step={10}
                      value={displayWidthPx}
                      onChange={(e) => setDisplayWidthPx(Number(e.target.value))}
                      className="w-full accent-indigo-600"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Chú thích hình (tùy chọn)</label>
                    <input
                      type="text"
                      value={caption}
                      onChange={(e) => setCaption(e.target.value)}
                      placeholder="VD: Hình vẽ minh họa"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                </div>

                {/* Explicit destination confirmation banner */}
                {destinationSummary && (
                  <div className="rounded-xl bg-blue-50 border border-blue-200 p-3 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                      Đích nhận hình (chờ xác nhận)
                    </div>
                    <div className="text-xs font-extrabold text-slate-900">{destinationSummary}</div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>
                        Chỉ chèn ảnh tĩnh PNG đã lọc sạch đối tượng ẩn; tuyệt đối không lộ tệp dựng hay hình lời giải khi chưa công bố.
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Mini preview column */}
              <div className="space-y-2.5">
                <div className="rounded-xl border border-slate-200 bg-white p-2 min-h-[160px] flex items-center justify-center">
                  <div
                    className="max-w-full [&>svg]:max-w-full [&>svg]:max-h-[175px] [&>svg]:h-auto [&>svg]:w-auto"
                    dangerouslySetInnerHTML={{ __html: previewSvg }}
                  />
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeAxes} onChange={(e) => setIncludeAxes(e.target.checked)} />
                  <span>Gồm trục Ox, Oy</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeGrid} onChange={(e) => setIncludeGrid(e.target.checked)} />
                  <span>Gồm lưới</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={printBw} onChange={(e) => setPrintBw(e.target.checked)} />
                  <span>Nét đen rõ để in đề</span>
                </label>
              </div>
            </div>
          )}
        </div>

        {!successInfo && (
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-slate-200 hover:bg-slate-300 px-4 py-2 text-xs font-bold text-slate-800 cursor-pointer"
            >
              Hủy và về trang vẽ
            </button>
            <button
              type="button"
              disabled={submitting || !selectedExamObj || !selectedQuestion}
              onClick={handleConfirmInsert}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-5 py-2 text-xs font-bold text-white cursor-pointer"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {replaceOccId ? 'Xác nhận cập nhật ảnh' : 'Xác nhận chèn hình'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
