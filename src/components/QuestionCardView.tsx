import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  FileSearch,
  Flag,
  ImagePlus,
  Keyboard,
  Loader2,
  MoreVertical,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
  Volume2,
  X,
  ZoomIn,
} from 'lucide-react';
import type {
  ExamMediaItem,
  ExamTableData,
  Question,
  StudentAttachmentRef,
  SubmissionAnswerValue,
  WordImportIssue,
} from '../types';
import { getCachedMediaUrl, preloadMediaIds, subscribeMediaCache, uploadStudentImageFile } from '../lib/mediaCache';
import { RichMathContent } from './RichMathContent';

export type QuestionCardMode = 'teacher_review' | 'student_taking' | 'student_result';

export interface QuestionCardViewProps {
  question: Question;
  mediaMap?: Record<string, ExamMediaItem>;
  tableMap?: Record<string, ExamTableData>;
  mode: QuestionCardMode;
  isActive?: boolean;
  canSeeScore?: boolean;
  canSeeAnswers?: boolean;
  canSeeSolutions?: boolean;
  studentAnswer?: SubmissionAnswerValue;
  studentQuestionScore?: number;
  onStudentAnswerChange?: (val: SubmissionAnswerValue) => void;
  onBeforeFilePicker?: () => void;
  onAfterFilePicker?: () => void;
  flagged?: boolean;
  onToggleFlag?: () => void;

  // Teacher-only controls (never passed or rendered in student modes)
  isEditing?: boolean;
  onToggleEdit?: () => void;
  onSelectCard?: () => void;
  onChangePoints?: (points: number) => void;
  onQuickSelectMcqAnswer?: (key: string) => void;
  onQuickSelectTfAnswer?: (subKey: 'a' | 'b' | 'c' | 'd', val: boolean) => void;
  onQuickChangeShortAnswer?: (val: string) => void;
  onResolveConflict?: (subItemKey: string | undefined, chosenValue: string) => void;
  onOpenWordCompare?: () => void;
  onReplaceMissingMedia?: (occId: string) => void;
  onUploadAudio?: (file: File) => void;
  onRemoveAudio?: () => void;
  onUpdateTags?: (tags: string[]) => void;
  onOpenSwapModal?: () => void;
  onAddMcqOption?: () => void;
  onOpenSolutionEditor?: () => void;
  onDuplicate?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDelete?: () => void;
  issues?: WordImportIssue[];
  renderEditPanel?: React.ReactNode;
}

const STUDENT_MATH_SNIPPETS: { label: string; tex: string }[] = [
  { label: 'a/b', tex: '$\\frac{a}{b}$' },
  { label: '√x', tex: '$\\sqrt{x}$' },
  { label: 'x²', tex: '$x^{2}$' },
  { label: 'aₙ', tex: '$a_{n}$' },
  { label: 'log', tex: '$\\log_{a} b$' },
  { label: '∫', tex: '$\\int_{a}^{b} f(x)\\,dx$' },
  { label: '≤', tex: '$\\le$' },
  { label: '≥', tex: '$\\ge$' },
  { label: '≠', tex: '$\\ne$' },
  { label: '⇔', tex: '$\\Leftrightarrow$' },
  { label: '⇒', tex: '$\\Rightarrow$' },
  { label: '⊥', tex: '$\\perp$' },
  { label: 'π', tex: '$\\pi$' },
  { label: '°', tex: '$^\\circ$' },
];

const OPTION_PALETTE: Record<
  string,
  { bg: string; border: string; badgeBg: string; badgeText: string }
> = {
  A: {
    bg: 'bg-[#F0F7FF]',
    border: 'border-[#D4E6FF]',
    badgeBg: 'bg-[#DCEBFF]',
    badgeText: 'text-[#1D4ED8]',
  },
  B: {
    bg: 'bg-[#F0FDF6]',
    border: 'border-[#CBEFD8]',
    badgeBg: 'bg-[#DCFCE7]',
    badgeText: 'text-[#15803D]',
  },
  C: {
    bg: 'bg-[#FFFBEB]',
    border: 'border-[#FDE5A4]',
    badgeBg: 'bg-[#FEF3C7]',
    badgeText: 'text-[#B45309]',
  },
  D: {
    bg: 'bg-[#FFF1F2]',
    border: 'border-[#FECDD3]',
    badgeBg: 'bg-[#FFE4E6]',
    badgeText: 'text-[#BE123C]',
  },
};

function getOptionPalette(key: string) {
  return (
    OPTION_PALETTE[key.toUpperCase()] || {
      bg: 'bg-slate-50',
      border: 'border-slate-200',
      badgeBg: 'bg-slate-200',
      badgeText: 'text-slate-700',
    }
  );
}

function estimateOptionVisualLength(text: string, mediaMap?: Record<string, ExamMediaItem>): {
  chars: number;
  hasBlockImage: boolean;
} {
  let hasBlockImage = false;
  const cleaned = (text || '')
    .replace(/\[\[table:[^\]]+\]\]/g, () => {
      hasBlockImage = true;
      return '                    ';
    })
    .replace(/\[\[media:([a-zA-Z0-9_-]+)\]\]/g, (_m, id) => {
      const item = mediaMap?.[id];
      if (item && item.kind === 'image') {
        hasBlockImage = true;
        return '                    ';
      }
      return 'xxxxxx';
    })
    .replace(/\$[^$]+\$/g, (m) => 'x'.repeat(Math.min(18, Math.max(4, Math.round(m.length * 0.45)))));
  return { chars: cleaned.trim().length, hasBlockImage };
}

/**
 * Character-box Short Answer Input matching Reference Image 04 (`04-Tra-loi-ngan.webp`):
 * - Always renders 4 rounded purple-bordered boxes by default; auto-expands when value length > 4.
 * - Backed by ONE real accessible text input (keyboard, paste, delete, edit all work seamlessly).
 * - In student_taking mode, ALWAYS starts with 4 empty boxes so answer length is NEVER leaked!
 */
const ShortAnswerCharBoxes: React.FC<{
  value: string;
  readOnly?: boolean;
  accent: 'teacher' | 'student' | 'correct';
  placeholder?: string;
  onChange?: (next: string) => void;
}> = ({ value, readOnly = false, accent, placeholder, onChange }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const chars = Array.from(value || '');
  const boxCount = Math.max(4, chars.length);

  const textCls =
    accent === 'teacher'
      ? 'text-[#DC2626]'
      : accent === 'correct'
        ? 'text-[#15803D]'
        : 'text-[#6D28D9]';
  const borderCls =
    accent === 'correct'
      ? 'border-[#16A34A] bg-[#F0FDF4]'
      : focused
        ? 'border-[#6D28D9] bg-[#F5F3FF] ring-2 ring-[#6D28D9]/20'
        : 'border-[#7C3AED] bg-[#FAF8FF]';

  return (
    <div
      className="relative inline-flex items-center gap-1.5 flex-wrap cursor-text"
      onClick={() => {
        if (!readOnly) inputRef.current?.focus();
      }}
    >
      {!readOnly && (
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          aria-label={placeholder || 'Đáp số trả lời ngắn'}
          className="absolute inset-0 w-full h-full opacity-0 cursor-text z-10"
        />
      )}
      {Array.from({ length: boxCount }).map((_, i) => {
        const ch = chars[i] ?? '';
        const isCursorBox = !readOnly && focused && i === Math.min(chars.length, boxCount - 1) && ch === '';
        return (
          <div
            key={i}
            className={`w-10 h-10 sm:w-11 sm:h-11 rounded-[12px] border-2 flex items-center justify-center font-extrabold text-base sm:text-lg select-none transition ${borderCls} ${textCls}`}
          >
            {ch || (isCursorBox ? <span className="w-0.5 h-5 bg-[#6D28D9] animate-pulse" /> : '')}
          </div>
        );
      })}
    </div>
  );
};

export const QuestionCardView: React.FC<QuestionCardViewProps> = ({
  question,
  mediaMap,
  tableMap,
  mode,
  isActive = false,
  canSeeScore = false,
  canSeeAnswers = false,
  canSeeSolutions = false,
  studentAnswer,
  studentQuestionScore,
  onStudentAnswerChange,
  onBeforeFilePicker,
  onAfterFilePicker,
  flagged = false,
  onToggleFlag,
  isEditing = false,
  onToggleEdit,
  onSelectCard,
  onChangePoints,
  onQuickSelectMcqAnswer,
  onQuickSelectTfAnswer,
  onQuickChangeShortAnswer,
  onResolveConflict,
  onOpenWordCompare,
  onReplaceMissingMedia,
  onUploadAudio,
  onRemoveAudio,
  onUpdateTags,
  onOpenSwapModal,
  onAddMcqOption,
  onOpenSolutionEditor,
  onDuplicate,
  onMoveUp,
  onMoveDown,
  onDelete,
  issues = [],
  renderEditPanel,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tagPopoverOpen, setTagPopoverOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [showMathBar, setShowMathBar] = useState(false);
  const [studentSolutionOpen, setStudentSolutionOpen] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoErr, setPhotoErr] = useState('');
  const [photoDragOver, setPhotoDragOver] = useState(false);
  const [previewLightbox, setPreviewLightbox] = useState<{ url: string; name: string } | null>(null);
  const [, setCacheTick] = useState(0);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const essayTextareaRef = useRef<HTMLTextAreaElement>(null);

  const isTeacher = mode === 'teacher_review';
  const isStudentTaking = mode === 'student_taking';
  const isStudentResult = mode === 'student_result';
  const revealAnswers = isTeacher || (isStudentResult && canSeeAnswers);
  const revealSolutions = isTeacher || (isStudentResult && canSeeSolutions);

  useEffect(() => {
    const unsub = subscribeMediaCache(() => setCacheTick((n) => n + 1));
    if (question.audioMediaId) preloadMediaIds([question.audioMediaId]);
    if (question.rightSideMediaIds?.length && mediaMap) {
      const ids = question.rightSideMediaIds.map((occ) => mediaMap[occ]?.mediaId).filter(Boolean) as string[];
      if (ids.length > 0) preloadMediaIds(ids);
    }
    const attIds = (studentAnswer?.attachments || []).map((a) => a.mediaId).filter(Boolean);
    if (attIds.length > 0) preloadMediaIds(attIds);
    return unsub;
  }, [
    question.audioMediaId,
    question.rightSideMediaIds?.join(','),
    (studentAnswer?.attachments || []).map((a) => a.mediaId).join(','),
  ]);

  const errorIssues = issues.filter((i) => i.severity === 'error');
  const warningIssues = issues.filter((i) => i.severity === 'warning');
  const hasBlockingIssue = errorIssues.length > 0 || Boolean(question.answerConflicts?.length);

  const typeBadge = useMemo(() => {
    if (question.type === 'mcq') return { label: 'Trắc nghiệm', cls: 'bg-[#EFE9FF] text-[#6D28D9]' };
    if (question.type === 'true_false') return { label: 'Đúng/Sai', cls: 'bg-[#E6F8EE] text-[#15803D]' };
    if (question.type === 'short_answer') return { label: 'Trả lời ngắn', cls: 'bg-[#FEF3C7] text-[#B45309]' };
    return { label: 'Tự luận', cls: 'bg-[#F1F5F9] text-[#475569]' };
  }, [question.type]);

  const hasRightImage = Boolean(question.rightSideMediaIds && question.rightSideMediaIds.length > 0);

  const mcqGridClass = useMemo(() => {
    if (question.type !== 'mcq' || !question.options) return 'grid-cols-1 sm:grid-cols-2 gap-3';
    if (hasRightImage) return 'grid-cols-1 sm:grid-cols-2 gap-3';
    const stats = question.options.map((o) => estimateOptionVisualLength(o.text, mediaMap));
    const anyBlockImg = stats.some((s) => s.hasBlockImage);
    const maxChars = Math.max(0, ...stats.map((s) => s.chars));
    if (!anyBlockImg && maxChars <= 26 && question.options.length <= 4) {
      return 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3';
    }
    if (!anyBlockImg && maxChars <= 72) {
      return 'grid-cols-1 sm:grid-cols-2 gap-3';
    }
    return 'grid-cols-1 gap-2.5';
  }, [question.type, question.options, hasRightImage, mediaMap]);

  const audioUrl = question.audioMediaId ? getCachedMediaUrl(question.audioMediaId) : undefined;
  const studentAttachments: StudentAttachmentRef[] = studentAnswer?.attachments || [];

  const insertEssayMath = (tex: string) => {
    const el = essayTextareaRef.current;
    const cur = studentAnswer?.essayText || '';
    if (!el) {
      onStudentAnswerChange?.({ ...studentAnswer, essayText: `${cur} ${tex}`.trim() });
      return;
    }
    const start = el.selectionStart ?? cur.length;
    const end = el.selectionEnd ?? cur.length;
    const updated = `${cur.slice(0, start)}${tex}${cur.slice(end)}`;
    onStudentAnswerChange?.({ ...studentAnswer, essayText: updated });
    setTimeout(() => {
      el.focus();
      const pos = start + tex.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const uploadEssayFiles = async (fileList: File[]) => {
    const imgFiles = fileList.filter((f) => !f.type || f.type.startsWith('image/'));
    if (imgFiles.length === 0) {
      setPhotoErr('Vui lòng chọn tệp hình ảnh (PNG, JPG/JPEG hoặc WebP).');
      return;
    }
    setPhotoErr('');
    setUploadingPhoto(true);
    try {
      const added: StudentAttachmentRef[] = [];
      for (const f of imgFiles) {
        const res = await uploadStudentImageFile(f);
        added.push({ mediaId: res.mediaId, filename: res.filename, mimeType: res.mimeType });
      }
      onStudentAnswerChange?.({
        ...studentAnswer,
        attachments: [...studentAttachments, ...added],
      });
    } catch (err) {
      setPhotoErr(err instanceof Error ? err.message : 'Tải ảnh bài làm thất bại.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleStudentPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    onAfterFilePicker?.();
    if (!files || files.length === 0) return;
    await uploadEssayFiles(Array.from(files));
    e.target.value = '';
  };

  const handleEssayPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedImgs = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (pastedImgs.length > 0) {
      e.preventDefault();
      await uploadEssayFiles(pastedImgs);
    }
  };

  const renderMcqOptionsGrid = () => {
    if (!question.options) return null;
    return (
      <div className={`grid ${mcqGridClass} mt-3.5`}>
        {question.options.map((opt) => {
          const pal = getOptionPalette(opt.key);
          const isKeyCorrect =
            revealAnswers &&
            Boolean(question.correctAnswer) &&
            question.correctAnswer!.trim().toUpperCase() === opt.key.toUpperCase();
          const isStudentPick = (studentAnswer?.choice || '').toUpperCase() === opt.key.toUpperCase();
          const showGradeColor = isStudentResult && canSeeScore && revealAnswers;
          const isWrongStudentPick = showGradeColor && isStudentPick && !isKeyCorrect;

          let boxCls = `${pal.bg} ${pal.border} border`;
          let badgeCls = `${pal.badgeBg} ${pal.badgeText}`;
          if (isStudentTaking && isStudentPick) {
            boxCls = 'border-2 border-[#6D28D9] bg-[#F5F3FF] ring-2 ring-[#6D28D9]/15';
            badgeCls = 'bg-[#6D28D9] text-white';
          } else if (isKeyCorrect) {
            boxCls = 'border-2 border-[#16A34A] bg-[#DCFCE7]/80 shadow-xs';
            badgeCls = 'bg-[#16A34A] text-white';
          } else if (isWrongStudentPick) {
            boxCls = 'border-2 border-rose-500 bg-rose-50';
            badgeCls = 'bg-rose-600 text-white';
          } else if (isStudentResult && !canSeeScore && isStudentPick) {
            boxCls = 'border-2 border-blue-500 bg-blue-50/70';
            badgeCls = 'bg-blue-600 text-white';
          }

          return (
            <div
              key={opt.key}
              role={isStudentTaking ? 'button' : undefined}
              tabIndex={isStudentTaking ? 0 : undefined}
              aria-pressed={isStudentTaking ? isStudentPick : undefined}
              onClick={(e) => {
                if (isStudentTaking) {
                  e.stopPropagation();
                  onStudentAnswerChange?.({ ...studentAnswer, choice: opt.key });
                }
              }}
              onKeyDown={(e) => {
                if (isStudentTaking && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onStudentAnswerChange?.({ ...studentAnswer, choice: opt.key });
                }
              }}
              className={`min-h-[56px] rounded-[12px] px-3.5 py-2.5 flex items-center gap-3 transition ${boxCls} ${
                isStudentTaking ? 'cursor-pointer hover:border-[#6D28D9]' : ''
              }`}
            >
              <button
                type="button"
                disabled={!isTeacher && !isStudentTaking}
                onClick={(e) => {
                  e.stopPropagation();
                  if (isTeacher) onQuickSelectMcqAnswer?.(opt.key);
                  else if (isStudentTaking) onStudentAnswerChange?.({ ...studentAnswer, choice: opt.key });
                }}
                title={isTeacher ? `Đặt ${opt.key} là đáp án đúng` : `Chọn phương án ${opt.key}`}
                className={`w-8 h-8 rounded-[8px] flex items-center justify-center font-extrabold text-sm shrink-0 transition ${badgeCls} ${
                  isTeacher || isStudentTaking ? 'cursor-pointer hover:opacity-90' : ''
                }`}
              >
                {opt.key}
              </button>

              <div
                className="min-w-0 flex-1 text-[16px] sm:text-[17px] lg:text-[18px] text-slate-900 leading-snug"
                onClick={(e) => {
                  if (isTeacher && !isEditing) {
                    e.stopPropagation();
                    onToggleEdit?.();
                  }
                }}
              >
                {opt.text.trim() ? (
                  <RichMathContent
                    text={opt.text}
                    mediaMap={mediaMap}
                    tableMap={tableMap}
                    enableLightbox
                    onReplaceMissingMedia={isTeacher ? onReplaceMissingMedia : undefined}
                  />
                ) : (
                  <span className="text-xs italic text-rose-600">(Phương án trống)</span>
                )}
              </div>

              {isKeyCorrect && (
                <span
                  className="shrink-0 inline-flex items-center gap-1 text-[#16A34A] font-extrabold text-xs sm:text-sm"
                  title="Đáp án đúng"
                >
                  <Check className="w-5 h-5 stroke-[2.75]" />
                  {isStudentResult && (
                    <span className="hidden sm:inline">
                      {isStudentPick ? 'Đáp án đúng · Em chọn' : 'Đáp án đúng'}
                    </span>
                  )}
                </span>
              )}
              {isWrongStudentPick && (
                <span className="shrink-0 inline-flex items-center gap-0.5 text-rose-600 text-xs font-extrabold">
                  <X className="w-4 h-4" />
                  Em chọn
                </span>
              )}
              {isStudentResult && !canSeeScore && isStudentPick && !isKeyCorrect && (
                <span className="shrink-0 inline-flex items-center gap-0.5 text-blue-700 text-xs font-extrabold">
                  Em chọn
                </span>
              )}
              {isStudentTaking && isStudentPick && (
                <span className="shrink-0 w-2.5 h-2.5 rounded-full bg-[#6D28D9]" aria-hidden="true" />
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderRightSideFigures = () => {
    if (!question.rightSideMediaIds || question.rightSideMediaIds.length === 0) return null;
    return (
      <div className="flex flex-col items-center justify-center gap-2">
        {question.rightSideMediaIds.map((occId) => (
          <RichMathContent
            key={occId}
            text={`[[media:${occId}]]`}
            mediaMap={mediaMap}
            tableMap={tableMap}
            enableLightbox
            onReplaceMissingMedia={isTeacher ? onReplaceMissingMedia : undefined}
          />
        ))}
      </div>
    );
  };

  const renderTrueFalseTable = () => {
    if (!question.subItems) return null;
    return (
      <div className="mt-3.5 overflow-x-auto -mx-1 px-1">
        <table className="w-full min-w-[520px] border-separate border-spacing-x-1.5 border-spacing-y-1.5">
          <thead>
            <tr>
              <th className="w-12 rounded-[10px] bg-[#6D28D9] text-white font-extrabold text-sm py-2.5 text-center">
                Ý
              </th>
              <th className="rounded-[10px] bg-[#6D28D9] text-white font-extrabold text-sm py-2.5 px-4 text-center">
                Phát biểu
              </th>
              <th className="w-20 rounded-[10px] bg-[#6D28D9] text-white font-extrabold text-sm py-2.5 text-center">
                Đúng
              </th>
              <th className="w-20 rounded-[10px] bg-[#6D28D9] text-white font-extrabold text-sm py-2.5 text-center">
                Sai
              </th>
            </tr>
          </thead>
          <tbody>
            {question.subItems.map((sub, rIdx) => {
              const rowBg = rIdx % 2 === 0 ? 'bg-white' : 'bg-[#F5F3FF]/80';
              const keyVal = revealAnswers ? sub.correct : undefined;
              const stuVal = studentAnswer?.tf?.[sub.key];
              const isUnsetTeacher = isTeacher && typeof sub.correct !== 'boolean';

              const renderChoiceCell = (colVal: boolean) => {
                const isKeyCell = revealAnswers && keyVal === colVal;
                const isStudentCell = (isStudentTaking || isStudentResult) && stuVal === colVal;
                const showTfGrade = isStudentResult && canSeeScore && revealAnswers;
                const isWrongStudent = showTfGrade && isStudentCell && keyVal !== colVal;
                const isRightStudent = showTfGrade && isStudentCell && keyVal === colVal;

                return (
                  <td
                    className={`rounded-[10px] border ${
                      isUnsetTeacher
                        ? 'border-amber-300 bg-amber-50/40'
                        : isStudentTaking && isStudentCell
                          ? 'border-2 border-[#6D28D9] bg-[#F5F3FF]'
                          : isRightStudent
                            ? 'border-2 border-[#16A34A] bg-[#DCFCE7]/70'
                            : isWrongStudent
                              ? 'border-2 border-rose-500 bg-rose-50'
                              : isStudentResult && !canSeeScore && isStudentCell
                                ? 'border-2 border-blue-500 bg-blue-50/70'
                                : `border-[#DDD6FE] ${rowBg}`
                    } text-center align-middle p-0`}
                  >
                    <button
                      type="button"
                      disabled={!isTeacher && !isStudentTaking}
                      aria-label={`Ý ${sub.key} chọn ${colVal ? 'Đúng' : 'Sai'}`}
                      aria-pressed={isStudentTaking ? isStudentCell : isTeacher ? isKeyCell : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isTeacher) {
                          onQuickSelectTfAnswer?.(sub.key, colVal);
                        } else if (isStudentTaking) {
                          onStudentAnswerChange?.({
                            ...studentAnswer,
                            tf: { ...(studentAnswer?.tf || {}), [sub.key]: colVal },
                          });
                        }
                      }}
                      className={`w-full h-full min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-[10px] transition ${
                        isTeacher || isStudentTaking ? 'cursor-pointer hover:bg-[#EDE9FE]/50' : ''
                      }`}
                    >
                      {/* Teacher review or allowed student result key mark: bold red X matching Image 03 */}
                      {isTeacher && isKeyCell && (
                        <span
                          className="text-[#DC2626] font-black text-xl leading-none"
                          title={`Đáp án khóa: ${colVal ? 'Đúng' : 'Sai'}`}
                        >
                          X
                        </span>
                      )}
                      {isStudentTaking && isStudentCell && (
                        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-[#6D28D9] text-white font-extrabold text-sm">
                          ✓
                        </span>
                      )}
                      {isStudentResult && (
                        <>
                          {revealAnswers && isKeyCell && (
                            <span className="text-[#DC2626] font-black text-lg leading-none" title="Đáp án đúng">
                              X
                            </span>
                          )}
                          {isStudentCell && (
                            <span
                              className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full ${
                                isRightStudent
                                  ? 'bg-[#16A34A] text-white'
                                  : isWrongStudent
                                    ? 'bg-rose-600 text-white'
                                    : 'bg-[#6D28D9] text-white'
                              }`}
                            >
                              Em chọn
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  </td>
                );
              };

              return (
                <tr key={sub.key}>
                  <td
                    className={`rounded-[10px] border border-[#DDD6FE] ${
                      rIdx % 2 === 0 ? 'bg-[#F5F3FF]' : 'bg-[#EDE9FE]'
                    } text-center align-middle font-extrabold text-[#6D28D9] text-base py-2.5`}
                  >
                    {sub.key}
                  </td>
                  <td
                    className={`rounded-[10px] border border-[#DDD6FE] ${rowBg} px-4 py-2.5 align-middle text-[16px] sm:text-[17px] text-slate-900`}
                  >
                    <RichMathContent
                      text={sub.text}
                      mediaMap={mediaMap}
                      tableMap={tableMap}
                      enableLightbox
                      onReplaceMissingMedia={isTeacher ? onReplaceMissingMedia : undefined}
                    />
                    {isStudentResult && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 border ${
                            stuVal === undefined
                              ? 'bg-slate-100 border-slate-200 text-slate-600'
                              : 'bg-blue-50 border-blue-200 text-blue-800'
                          }`}
                        >
                          {stuVal === undefined
                            ? 'Chưa trả lời'
                            : `Em chọn: ${stuVal ? 'Đúng' : 'Sai'}`}
                        </span>
                        {revealAnswers && typeof keyVal === 'boolean' && (
                          <span className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800">
                            Đáp án: {keyVal ? 'Đúng' : 'Sai'}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  {renderChoiceCell(true)}
                  {renderChoiceCell(false)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div
      id={`question-card-${question.id}`}
      onClick={() => isTeacher && onSelectCard?.()}
      className={`rounded-[18px] bg-white p-[18px] sm:p-[22px] transition-all border ${
        isActive
          ? 'border-[#6D28D9] ring-2 ring-[#6D28D9]/15 shadow-[0_6px_24px_rgba(109,40,217,0.08)]'
          : hasBlockingIssue && isTeacher
            ? 'border-rose-300 shadow-[0_2px_12px_rgba(225,29,72,0.06)]'
            : 'border-[#E5E7F2] shadow-[0_2px_10px_rgba(15,23,42,0.03)]'
      }`}
    >
      {/* Hidden teacher audio picker */}
      {isTeacher && (
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/webm,.mp3,.wav,.ogg,.m4a"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUploadAudio?.(f);
            e.target.value = '';
          }}
        />
      )}

      {/* Card Header Row matching Reference Images 01-05 */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed((v) => !v);
            }}
            aria-label={collapsed ? 'Mở rộng câu hỏi' : 'Thu gọn câu hỏi'}
            className="w-8 h-8 rounded-[10px] border border-slate-200 hover:bg-slate-50 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          <span className="font-extrabold text-[18px] sm:text-[19px] text-slate-900 whitespace-nowrap">
            {question.labelPrefix || 'Câu'} {question.originalNumber ?? question.number}
          </span>

          <span className={`inline-flex items-center rounded-full px-3 py-0.5 text-xs sm:text-[13px] font-bold whitespace-nowrap ${typeBadge.cls}`}>
            {typeBadge.label}
          </span>

          {question.questionCode && (
            <span className="inline-flex items-center rounded-full bg-[#E3F3FB] text-[#0E7490] px-2.5 py-0.5 text-xs sm:text-[13px] font-bold whitespace-nowrap">
              {question.questionCode}
            </span>
          )}

          {isTeacher && (
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-0.5 text-xs font-semibold text-slate-700"
              onClick={(e) => e.stopPropagation()}
            >
              <input
                type="number"
                step="0.05"
                min="0"
                max="100"
                aria-label="Điểm câu hỏi"
                placeholder="Nhập điểm"
                value={Number.isFinite(question.points) ? question.points : ''}
                onChange={(e) => onChangePoints?.(Math.max(0, Number(e.target.value) || 0))}
                className="w-14 bg-transparent text-center font-bold text-slate-800 focus:outline-none tabular-nums"
              />
              <span className="text-[11px] text-slate-400">đ</span>
            </div>
          )}

          {!isTeacher && (
            <span className="text-xs font-bold text-slate-400 tabular-nums">({question.points}đ)</span>
          )}

          {isTeacher && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                audioInputRef.current?.click();
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition cursor-pointer ${
                question.audioMediaId
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600'
              }`}
              title="Đính kèm tệp âm thanh (Audio)"
            >
              <Paperclip className="w-3.5 h-3.5" />
              Audio
            </button>
          )}

          {isTeacher && (
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setTagPopoverOpen((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition cursor-pointer ${
                  question.tags?.length
                    ? 'border-purple-200 bg-purple-50 text-purple-700'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-500'
                }`}
                title="Gắn nhãn phân loại câu hỏi"
              >
                <Tag className="w-3.5 h-3.5" />
                {question.tags?.length ? question.tags.join(', ') : ''}
              </button>
              {tagPopoverOpen && (
                <div className="absolute left-0 top-9 z-30 w-60 rounded-xl bg-white border border-slate-200 shadow-xl p-3 space-y-2">
                  <div className="text-xs font-bold text-slate-700">Nhãn câu hỏi</div>
                  <div className="flex flex-wrap gap-1">
                    {['Nhận biết', 'Thông hiểu', 'Vận dụng', 'Vận dụng cao'].map((preset) => {
                      const active = question.tags?.includes(preset);
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            const cur = question.tags || [];
                            const next = active ? cur.filter((x) => x !== preset) : [...cur, preset];
                            onUpdateTags?.(next);
                          }}
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold cursor-pointer ${
                            active ? 'bg-[#6D28D9] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      placeholder="Thêm nhãn riêng..."
                      className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-slate-200 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = tagDraft.trim();
                        if (!clean) return;
                        const cur = question.tags || [];
                        if (!cur.includes(clean)) onUpdateTags?.([...cur, clean]);
                        setTagDraft('');
                      }}
                      className="rounded-lg bg-[#2D3BA6] text-white px-2.5 text-xs font-bold cursor-pointer"
                    >
                      Thêm
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {isTeacher && (hasBlockingIssue || warningIssues.length > 0) && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                hasBlockingIssue
                  ? 'bg-rose-100 text-rose-700 border border-rose-200'
                  : 'bg-amber-100 text-amber-800 border border-amber-200'
              }`}
              title={issues.map((i) => i.message).join(' | ')}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Cần kiểm tra
            </span>
          )}
        </div>

        {/* Right Header Actions */}
        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          {isStudentTaking && onToggleFlag && (
            <button
              type="button"
              onClick={onToggleFlag}
              className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold cursor-pointer ${
                flagged ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
              }`}
            >
              <Flag className="w-3.5 h-3.5" />
              {flagged ? 'Đã đánh dấu' : 'Đánh dấu'}
            </button>
          )}

          {isStudentResult && canSeeScore && typeof studentQuestionScore === 'number' && (
            <span className="inline-flex items-center rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 text-xs font-extrabold tabular-nums">
              {studentQuestionScore} / {question.points}đ
            </span>
          )}

          {isTeacher && onOpenWordCompare && (
            <button
              type="button"
              onClick={onOpenWordCompare}
              className="hidden sm:inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              title="Đối chiếu vị trí trong Word gốc"
            >
              <FileSearch className="w-3.5 h-3.5" />
              Đối chiếu gốc
            </button>
          )}

          {isTeacher && onOpenSwapModal && (
            <button
              type="button"
              onClick={onOpenSwapModal}
              className="hidden md:inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold text-[#2D3BA6] hover:bg-[#EEF0FF] cursor-pointer"
              title="Chủ động chọn câu khác để thay thế"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Đổi câu khác
            </button>
          )}

          {isTeacher && onToggleEdit && (
            <button
              type="button"
              onClick={onToggleEdit}
              aria-label={isEditing ? 'Xong chỉnh sửa câu hỏi' : 'Sửa câu hỏi'}
              title={isEditing ? 'Đóng khung sửa' : 'Chỉnh sửa câu hỏi, ảnh, đáp án và lời giải'}
              className={`w-9 h-9 rounded-[10px] border flex items-center justify-center transition cursor-pointer ${
                isEditing
                  ? 'bg-[#6D28D9] border-[#6D28D9] text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-[#6D28D9] hover:text-[#6D28D9]'
              }`}
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}

          {isTeacher && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="Thêm thao tác câu hỏi"
                className="w-8 h-9 rounded-[10px] hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-10 z-30 w-48 rounded-xl bg-white border border-slate-200 shadow-xl py-1.5 text-xs font-semibold text-slate-700">
                  {onOpenWordCompare && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenWordCompare();
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                    >
                      <FileSearch className="w-3.5 h-3.5 text-indigo-600" />
                      Đối chiếu Word gốc
                    </button>
                  )}
                  {onOpenSwapModal && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenSwapModal();
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-[#2D3BA6]" />
                      Đổi câu khác
                    </button>
                  )}
                  {onDuplicate && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onDuplicate();
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      Nhân bản câu hỏi
                    </button>
                  )}
                  {onMoveUp && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onMoveUp();
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-slate-50 cursor-pointer"
                    >
                      ↑ Di chuyển lên
                    </button>
                  )}
                  {onMoveDown && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onMoveDown();
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-slate-50 cursor-pointer"
                    >
                      ↓ Di chuyển xuống
                    </button>
                  )}
                  {onDelete && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onDelete();
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-rose-50 text-rose-600 flex items-center gap-2 border-t border-slate-100 mt-1 pt-2 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Xóa câu hỏi
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Attached Audio Player (visible when teacher attached audio) */}
      {!collapsed && question.audioMediaId && (
        <div className="mb-3 flex items-center gap-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200/70 px-3 py-2">
          <Volume2 className="w-4 h-4 text-indigo-700 shrink-0" />
          {audioUrl ? (
            <audio controls src={audioUrl} className="h-8 flex-1 max-w-md" />
          ) : (
            <span className="text-xs text-indigo-700">Đang tải âm thanh ({question.audioFilename || 'Audio'})...</span>
          )}
          {isTeacher && onRemoveAudio && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveAudio();
              }}
              className="p-1 rounded-lg text-rose-600 hover:bg-rose-100 cursor-pointer"
              title="Gỡ tệp âm thanh"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Teacher Conflict Banner (when underline & answer table disagree!) */}
      {!collapsed && isTeacher && question.answerConflicts && question.answerConflicts.length > 0 && (
        <div
          className="mb-3.5 rounded-xl bg-rose-50 border border-rose-200 p-3.5 space-y-2 text-xs text-rose-900"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="font-extrabold flex items-center gap-1.5 text-rose-700">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Xung đột đáp án giữa các nguồn — vui lòng chọn đáp án chính xác:
          </div>
          {question.answerConflicts.map((conf) => (
            <div key={conf.id} className="space-y-1.5 pl-1">
              <div className="text-rose-800">{conf.message}</div>
              <div className="flex flex-wrap gap-2">
                {Array.from(new Map(conf.evidences.map((e) => [e.value, e])).values()).map((ev) => (
                  <button
                    key={`${conf.id}_${ev.value}`}
                    type="button"
                    onClick={() => onResolveConflict?.(conf.subItemKey, ev.value)}
                    className="rounded-lg bg-white hover:bg-emerald-50 border border-rose-300 hover:border-emerald-500 px-3 py-1 font-bold text-slate-800 cursor-pointer"
                  >
                    Chọn {ev.value === 'true' ? 'Đúng' : ev.value === 'false' ? 'Sai' : ev.value} ({ev.detail})
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Card Body */}
      {!collapsed && (
        <div className="space-y-3">
          {/* Teacher Inline Edit Panel (when pencil is toggled) */}
          {isTeacher && isEditing && renderEditPanel ? (
            <div onClick={(e) => e.stopPropagation()}>{renderEditPanel}</div>
          ) : (
            <>
              {/* MCQ with Right-Side Image (Reference Image 02) */}
              {question.type === 'mcq' && hasRightImage ? (
                <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(210px,35%)] gap-5 items-center">
                  <div className="min-w-0">
                    <div className="text-[16px] sm:text-[18px] lg:text-[19px] leading-[1.65] text-slate-900">
                      <RichMathContent
                        text={question.prompt}
                        mediaMap={mediaMap}
                        tableMap={tableMap}
                        enableLightbox
                        onReplaceMissingMedia={isTeacher ? onReplaceMissingMedia : undefined}
                      />
                    </div>
                    {/* Mobile-only image placement: right under prompt BEFORE the 4 options */}
                    <div className="md:hidden my-3">{renderRightSideFigures()}</div>
                    {renderMcqOptionsGrid()}
                  </div>
                  {/* Desktop right-side image centered vertically */}
                  <div className="hidden md:flex items-center justify-center">{renderRightSideFigures()}</div>
                </div>
              ) : (
                <>
                  {/* Standard Prompt Block */}
                  <div className="text-[16px] sm:text-[18px] lg:text-[19px] leading-[1.65] text-slate-900">
                    <RichMathContent
                      text={question.prompt}
                      mediaMap={mediaMap}
                      tableMap={tableMap}
                      enableLightbox
                      onReplaceMissingMedia={isTeacher ? onReplaceMissingMedia : undefined}
                    />
                    {/* Image 05: Lime-green ĐS pill inline right after essay prompt ONLY when allowed to see answers */}
                    {question.type === 'essay' && revealAnswers && question.referenceAnswer && (
                      <span className="inline-flex items-center rounded-lg bg-[#ECFCCB] border border-[#BEF264] px-2.5 py-0.5 text-[15px] sm:text-[16px] font-extrabold text-slate-900 ml-2 align-baseline">
                        ĐS: {question.referenceAnswer}
                      </span>
                    )}
                  </div>

                  {question.imageDataUrl && (
                    <img
                      src={question.imageDataUrl}
                      alt={`Hình minh họa ${question.labelPrefix || 'Câu'} ${question.originalNumber ?? question.number}`}
                      className="max-h-72 rounded-xl border border-slate-200"
                    />
                  )}

                  {/* Phần I: MCQ Options (Image 01) */}
                  {question.type === 'mcq' && renderMcqOptionsGrid()}

                  {/* Phần II: 4-Column True/False Table (Image 03) */}
                  {question.type === 'true_false' && renderTrueFalseTable()}

                  {/* Phần III: Short Answer 4-Box Input (Image 04) */}
                  {question.type === 'short_answer' && (
                    <div className="pt-2 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-end gap-3">
                        <span className="font-extrabold text-[#6D28D9] text-[16px] sm:text-[17px]">Đáp số:</span>
                        {isTeacher && (
                          <ShortAnswerCharBoxes
                            value={question.correctAnswer ?? ''}
                            accent="teacher"
                            placeholder="Đáp án trả lời ngắn"
                            onChange={(val) => onQuickChangeShortAnswer?.(val)}
                          />
                        )}
                        {isStudentTaking && (
                          <ShortAnswerCharBoxes
                            value={studentAnswer?.shortText ?? ''}
                            accent="student"
                            placeholder="Nhập đáp số của em"
                            onChange={(val) => onStudentAnswerChange?.({ ...studentAnswer, shortText: val })}
                          />
                        )}
                        {isStudentResult && (
                          <ShortAnswerCharBoxes
                            value={studentAnswer?.shortText ?? ''}
                            readOnly
                            accent="student"
                          />
                        )}
                      </div>
                      {isStudentResult && revealAnswers && question.correctAnswer !== undefined && question.correctAnswer !== '' && (
                        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                          <span className="font-extrabold text-[#15803D] text-sm">Đáp án đúng:</span>
                          <ShortAnswerCharBoxes value={question.correctAnswer} readOnly accent="correct" />
                        </div>
                      )}
                      {isStudentResult && (!studentAnswer?.shortText || !studentAnswer.shortText.trim()) && (
                        <div className="text-right text-xs font-semibold text-slate-500">
                          (Chưa trả lời)
                        </div>
                      )}
                    </div>
                  )}

                  {/* Phần IV: Essay Sub-items & Student Multiline Editor / Result (Image 05) */}
                  {question.type === 'essay' && (
                    <div className="space-y-3 pt-1">
                      {question.essaySubItems && question.essaySubItems.length > 0 && (
                        <div className="space-y-1.5 pl-3.5 border-l-2 border-[#C4B5FD]">
                          {question.essaySubItems.map((es) => (
                            <div key={es.key} className="text-[16px] sm:text-[17px] text-slate-800">
                              <strong className="text-[#6D28D9] mr-1.5">{es.key})</strong>
                              <RichMathContent
                                text={es.text}
                                mediaMap={mediaMap}
                                tableMap={tableMap}
                                enableLightbox
                                onReplaceMissingMedia={isTeacher ? onReplaceMissingMedia : undefined}
                              />
                              {es.points !== undefined && (
                                <span className="ml-1.5 text-xs font-semibold text-slate-400">({es.points}đ)</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {isStudentTaking && (
                        <div className="space-y-2.5 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setShowMathBar((v) => !v)}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#F5F3FF] hover:bg-[#EDE9FE] border border-[#DDD6FE] px-3 py-1.5 text-xs font-bold text-[#6D28D9] cursor-pointer"
                            >
                              <Keyboard className="w-3.5 h-3.5" />
                              {showMathBar ? 'Ẩn bàn phím Toán' : 'Bàn phím Toán'}
                            </button>

                            <label
                              onClick={() => onBeforeFilePicker?.()}
                              className={`inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs cursor-pointer transition ${
                                uploadingPhoto ? 'opacity-60 pointer-events-none' : ''
                              }`}
                            >
                              {uploadingPhoto ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <ImagePlus className="w-3.5 h-3.5" />
                              )}
                              <span>{uploadingPhoto ? 'Đang tải ảnh...' : 'Tải ảnh bài làm'}</span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/*"
                                multiple
                                className="hidden"
                                onChange={handleStudentPhotoUpload}
                              />
                            </label>

                            <label
                              onClick={() => onBeforeFilePicker?.()}
                              className={`inline-flex items-center gap-1.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 px-3 py-1.5 text-xs font-bold text-cyan-800 cursor-pointer transition ${
                                uploadingPhoto ? 'opacity-60 pointer-events-none' : ''
                              }`}
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>Chụp ảnh</span>
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                className="hidden"
                                onChange={handleStudentPhotoUpload}
                              />
                            </label>

                            {studentAttachments.length > 0 && (
                              <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
                                Đã tải {studentAttachments.length} ảnh
                              </span>
                            )}
                          </div>

                          {showMathBar && (
                            <div className="flex flex-wrap gap-1.5 rounded-xl bg-slate-50 border border-slate-200 p-2">
                              {STUDENT_MATH_SNIPPETS.map((s) => (
                                <button
                                  key={s.label}
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => insertEssayMath(s.tex)}
                                  className="rounded-lg bg-white hover:bg-[#F5F3FF] border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-800 cursor-pointer"
                                >
                                  {s.label}
                                </button>
                              ))}
                            </div>
                          )}

                          <textarea
                            ref={essayTextareaRef}
                            rows={5}
                            value={studentAnswer?.essayText || ''}
                            onChange={(e) =>
                              onStudentAnswerChange?.({ ...studentAnswer, essayText: e.target.value })
                            }
                            onPaste={handleEssayPaste}
                            placeholder="Trình bày lời giải tự luận nhiều dòng tại đây (hoặc dán ảnh trực tiếp bằng Ctrl+V / tải ảnh bài làm bên dưới)..."
                            className="w-full rounded-xl border border-slate-200 bg-white p-3.5 text-sm sm:text-base focus:outline-none focus:border-[#6D28D9]"
                          />

                          {/* Drag-and-drop & click upload box for student handwritten essay photos */}
                          <div
                            onDragOver={(e) => {
                              e.preventDefault();
                              setPhotoDragOver(true);
                            }}
                            onDragLeave={() => setPhotoDragOver(false)}
                            onDrop={(e) => {
                              e.preventDefault();
                              setPhotoDragOver(false);
                              const dropped = Array.from(e.dataTransfer.files || []);
                              if (dropped.length > 0) uploadEssayFiles(dropped);
                            }}
                            className={`rounded-xl border-2 border-dashed px-3.5 py-2.5 text-xs transition flex flex-wrap items-center justify-between gap-2 ${
                              photoDragOver
                                ? 'border-emerald-500 bg-emerald-50/80 text-emerald-900'
                                : 'border-emerald-200 bg-emerald-50/35 text-slate-600'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <ImagePlus className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>
                                Kéo thả ảnh chụp vở bài làm vào đây, dán <strong className="text-slate-800">Ctrl+V</strong> hoặc bấm <strong className="text-emerald-700">Tải ảnh bài làm</strong> (PNG, JPG, WebP · có thể tải nhiều ảnh).
                              </span>
                            </div>
                          </div>

                          {photoErr && <div className="text-xs font-semibold text-rose-700">{photoErr}</div>}

                          {studentAttachments.length > 0 && (
                            <div className="flex flex-wrap gap-2.5">
                              {studentAttachments.map((att) => {
                                const u = getCachedMediaUrl(att.mediaId);
                                return (
                                  <div
                                    key={att.mediaId}
                                    className="rounded-xl border border-emerald-200 bg-white p-1.5 flex items-center gap-2 shadow-2xs"
                                  >
                                    {u ? (
                                      <button
                                        type="button"
                                        onClick={() => setPreviewLightbox({ url: u, name: att.filename })}
                                        className="relative group rounded-lg overflow-hidden cursor-pointer shrink-0"
                                        title="Bấm để phóng to ảnh bài làm"
                                      >
                                        <img src={u} alt={att.filename} className="w-16 h-16 object-cover" />
                                        <span className="absolute inset-0 bg-slate-900/35 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white">
                                          <ZoomIn className="w-4 h-4" />
                                        </span>
                                      </button>
                                    ) : (
                                      <div className="w-16 h-16 rounded-lg bg-slate-100 flex items-center justify-center text-[10px] text-slate-500">
                                        Đang tải...
                                      </div>
                                    )}
                                    <div className="text-[11px] max-w-[130px] truncate font-semibold text-slate-700">
                                      {att.filename}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onStudentAnswerChange?.({
                                          ...studentAnswer,
                                          attachments: studentAttachments.filter((x) => x.mediaId !== att.mediaId),
                                        })
                                      }
                                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-100 cursor-pointer"
                                      title="Gỡ ảnh bài làm"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {isStudentResult && (
                        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-sm space-y-2">
                          <div className="font-bold text-slate-700">Bài làm của em:</div>
                          <div className="whitespace-pre-wrap text-slate-800">
                            {studentAnswer?.essayText?.trim() ? (
                              <RichMathContent text={studentAnswer.essayText} enableLightbox />
                            ) : (
                              <span className="italic text-slate-400">
                                {studentAttachments.length > 0 ? '(Làm bài bằng ảnh đính kèm)' : '(Không nhập nội dung chữ)'}
                              </span>
                            )}
                          </div>
                          {studentAttachments.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {studentAttachments.map((att) => {
                                const u = getCachedMediaUrl(att.mediaId);
                                return u ? (
                                  <button
                                    key={att.mediaId}
                                    type="button"
                                    onClick={() => setPreviewLightbox({ url: u, name: att.filename })}
                                    className="rounded-lg border border-slate-200 overflow-hidden hover:border-indigo-400 transition cursor-pointer"
                                    title="Bấm để xem ảnh lớn"
                                  >
                                    <img
                                      src={u}
                                      alt={att.filename}
                                      className="max-h-40 object-contain bg-white"
                                    />
                                  </button>
                                ) : (
                                  <span key={att.mediaId} className="text-xs text-slate-400 italic">
                                    Đang tải ảnh ({att.filename})...
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {previewLightbox && (
                        <div
                          className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
                          onClick={() => setPreviewLightbox(null)}
                        >
                          <div
                            className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-3 shadow-2xl flex flex-col gap-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-between gap-3 px-1">
                              <span className="text-xs font-bold text-slate-700 truncate">{previewLightbox.name}</span>
                              <button
                                type="button"
                                onClick={() => setPreviewLightbox(null)}
                                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                            <img
                              src={previewLightbox.url}
                              alt={previewLightbox.name}
                              className="max-h-[80vh] max-w-full object-contain rounded-xl"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* Teacher Bottom Action Row (+ Thêm đáp án / Thêm lời giải) */}
              {isTeacher && (
                <div className="flex flex-wrap items-center gap-4 pt-2" onClick={(e) => e.stopPropagation()}>
                  {question.type === 'mcq' && onAddMcqOption && (
                    <button
                      type="button"
                      onClick={onAddMcqOption}
                      className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold text-[#2D3BA6] hover:underline cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Thêm đáp án
                    </button>
                  )}
                  {!question.solution?.trim() && onOpenSolutionEditor && (
                    <button
                      type="button"
                      onClick={onOpenSolutionEditor}
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#2D3BA6] hover:underline cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Thêm lời giải
                    </button>
                  )}
                </div>
              )}

              {/* Essay approved reference answer (shown in student review when answers published, never auto-regrades) */}
              {isStudentResult && revealAnswers && question.type === 'essay' && question.referenceAnswer?.trim() && (
                <div className="mt-3 rounded-xl bg-emerald-50/70 border border-emerald-200 px-4 py-3 space-y-1">
                  <div className="text-xs font-extrabold uppercase text-emerald-800">Đáp án mẫu</div>
                  <div className="text-sm sm:text-[15px] text-slate-800">
                    <RichMathContent
                      text={question.referenceAnswer}
                      mediaMap={mediaMap}
                      tableMap={tableMap}
                      enableLightbox
                    />
                  </div>
                </div>
              )}

              {/* Full-Width Solution Box ("Lời giải"): expanded for teacher, collapsible toggle for student review */}
              {isTeacher && question.solution && question.solution.trim() !== '' && (
                <div className="mt-4 rounded-xl bg-[#F0F9FF] border-l-4 border-[#38BDF8] px-4 py-3.5 space-y-1.5">
                  <div className="text-sm sm:text-[15px] font-extrabold text-[#0369A1]">Lời giải</div>
                  <div className="text-[15px] sm:text-[17px] leading-relaxed text-slate-800">
                    <RichMathContent
                      text={question.solution}
                      mediaMap={mediaMap}
                      tableMap={tableMap}
                      enableLightbox
                      onReplaceMissingMedia={onReplaceMissingMedia}
                    />
                  </div>
                </div>
              )}

              {isStudentResult && revealSolutions && (
                question.solution && question.solution.trim() !== '' ? (
                  <div className="mt-4 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setStudentSolutionOpen((v) => !v)}
                      aria-expanded={studentSolutionOpen}
                      className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left text-sm font-extrabold text-[#0369A1] hover:bg-[#E0F2FE]/70 transition cursor-pointer"
                    >
                      <span>{studentSolutionOpen ? 'Thu gọn lời giải' : 'Xem lời giải chi tiết'}</span>
                      {studentSolutionOpen ? (
                        <ChevronUp className="w-4 h-4 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 shrink-0" />
                      )}
                    </button>
                    {studentSolutionOpen && (
                      <div className="px-4 pb-3.5 pt-1 text-[15px] sm:text-[17px] leading-relaxed text-slate-800 border-t border-[#BAE6FD]/60">
                        <RichMathContent
                          text={question.solution}
                          mediaMap={mediaMap}
                          tableMap={tableMap}
                          enableLightbox
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-3 rounded-xl bg-slate-50 border border-slate-200 px-4 py-2.5 text-xs font-medium text-slate-500">
                    Chưa có lời giải cho câu này.
                  </div>
                )
              )}

              {/* Teacher-only extra Grading Rubric (when distinct from Solution on essay questions) */}
              {isTeacher &&
                question.type === 'essay' &&
                question.gradingRubric &&
                question.gradingRubric.trim() !== '' &&
                question.gradingRubric.trim() !== (question.solution || '').trim() && (
                  <div className="mt-2 rounded-xl bg-amber-50/70 border border-amber-200 px-4 py-3 space-y-1">
                    <div className="text-xs font-extrabold uppercase text-amber-800">
                      Hướng dẫn chấm (chỉ giáo viên thấy)
                    </div>
                    <div className="text-sm text-slate-800">
                      <RichMathContent
                        text={question.gradingRubric}
                        mediaMap={mediaMap}
                        tableMap={tableMap}
                        enableLightbox
                        onReplaceMissingMedia={onReplaceMissingMedia}
                      />
                    </div>
                  </div>
                )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
