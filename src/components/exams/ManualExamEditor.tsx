import React, { useEffect, useMemo, useRef, useState } from 'react';
import 'mathlive';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  Keyboard,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { WordExportModal } from './ai-tool/WordExportModal';
import { UnifiedMcqOptions, UnifiedTrueFalseRows } from '../student/UnifiedChoiceControls';
import {
  DIFFICULTY_LEVELS,
  EXAM_CATEGORIES,
  type DifficultyLevel,
  type Exam,
  type ExamCategory,
  type ExamMediaItem,
  type GradeLevel,
  type Question,
  type QuestionType,
  type TfScoringMode,
} from '../../types';
import { apiFetch } from '../../lib/api';
import {
  canonicalizeCategoryLabel,
  filterValidLessonIdsForGrade,
  formatKnttLessonsDisplay,
} from '../../lib/knttCatalog';
import { preloadMediaIds, uploadTeacherImageFile } from '../../lib/mediaCache';
import { KnttLessonPicker } from '../common/KnttLessonPicker';
import { RichMathContent } from '../RichMathContent';
import {
  ImageAttachButton,
  QuestionMediaManager,
  makeNewOccurrenceId,
  moveTokenParagraph,
  removeOccurrenceTokenFromQuestion,
} from './ImageAttachmentTools';

interface ManualExamEditorProps {
  initialExam?: Exam | null;
  sourceOverride?: 'manual' | 'ai';
  onSaved: () => void;
  onCancel: () => void;
}

const MATH_SYMBOLS: { label: string; latex: string; title: string }[] = [
  { label: 'a/b', latex: '$\\frac{a}{b}$', title: 'Phân số' },
  { label: '√x', latex: '$\\sqrt{x}$', title: 'Căn bậc hai' },
  { label: 'ⁿ√x', latex: '$\\sqrt[n]{x}$', title: 'Căn bậc n' },
  { label: 'xⁿ', latex: '$x^{2}$', title: 'Lũy thừa' },
  { label: 'aₙ', latex: '$a_{n}$', title: 'Chỉ số dưới' },
  { label: 'logₐb', latex: '$\\log_{a} b$', title: 'Logarit' },
  { label: 'ln x', latex: '$\\ln x$', title: 'Logarit tự nhiên' },
  { label: 'sin/cos', latex: '$\\sin^2 x + \\cos^2 x = 1$', title: 'Lượng giác' },
  { label: '∫ f(x)dx', latex: '$\\int_{a}^{b} f(x)\\,dx$', title: 'Tích phân' },
  { label: 'lim', latex: '$\\lim_{x \\to x_0} f(x)$', title: 'Giới hạn' },
  { label: 'u⃗', latex: '$\\vec{u} = (x; y; z)$', title: 'Vectơ' },
  { label: 'Hệ PT', latex: '$\\begin{cases} x + y = 2 \\\\ 2x - y = 1 \\end{cases}$', title: 'Hệ phương trình' },
  { label: 'ℝ / ∈', latex: '$x \\in \\mathbb{R}$', title: 'Tập hợp' },
  { label: '(-∞;+∞)', latex: '$(-\\infty; +\\infty)$', title: 'Khoảng' },
  { label: '≤ ≥ ≠', latex: '$\\le$', title: 'Bất đẳng thức ≤' },
  { label: '⇔', latex: '$\\Leftrightarrow$', title: 'Tương đương' },
  { label: 'π', latex: '$\\pi$', title: 'Số Pi' },
];

function createEmptyQuestion(num: number, type: QuestionType = 'mcq'): Question {
  const id = `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  if (type === 'mcq') {
    return {
      id,
      number: num,
      type: 'mcq',
      prompt: '',
      options: [
        { key: 'A', text: '' },
        { key: 'B', text: '' },
        { key: 'C', text: '' },
        { key: 'D', text: '' },
      ],
      correctAnswer: 'A',
      solution: '',
      points: 1,
      answerApproved: true,
    };
  }
  if (type === 'true_false') {
    return {
      id,
      number: num,
      type: 'true_false',
      prompt: '',
      subItems: [
        { key: 'a', text: '', correct: true, points: 0.25 },
        { key: 'b', text: '', correct: false, points: 0.25 },
        { key: 'c', text: '', correct: true, points: 0.25 },
        { key: 'd', text: '', correct: false, points: 0.25 },
      ],
      solution: '',
      points: 1,
      answerApproved: true,
    };
  }
  if (type === 'short_answer') {
    return {
      id,
      number: num,
      type: 'short_answer',
      prompt: '',
      correctAnswer: '',
      solution: '',
      points: 1,
      answerApproved: true,
    };
  }
  return {
    id,
    number: num,
    type: 'essay',
    prompt: '',
    solution: '',
    points: 2,
    answerApproved: false,
  };
}

export const ManualExamEditor: React.FC<ManualExamEditorProps> = ({
  initialExam,
  sourceOverride,
  onSaved,
  onCancel,
}) => {
  const [title, setTitle] = useState(initialExam?.title || '');
  const [grade, setGrade] = useState<GradeLevel>(initialExam?.grade || 12);
  const [category, setCategory] = useState<ExamCategory>(
    initialExam?.category ? canonicalizeCategoryLabel(initialExam.category) : 'Bài tập về nhà',
  );
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(initialExam?.difficulty || 'Thông hiểu');
  const [lessonIds, setLessonIds] = useState<string[]>(() =>
    filterValidLessonIdsForGrade(
      initialExam?.grade || 12,
      initialExam?.lessonIds || initialExam?.knowledgeScope?.lessonIds || [],
    ),
  );
  const [legacyTopic] = useState<string>(initialExam?.topic || '');
  const [durationMinutes, setDurationMinutes] = useState(initialExam?.durationMinutes || 90);
  const [maxAttempts, setMaxAttempts] = useState(initialExam?.maxAttempts || 1);
  const [maxScore, setMaxScore] = useState(initialExam?.maxScore || 10);
  const [tfScoringMode, setTfScoringMode] = useState<TfScoringMode>(initialExam?.tfScoringMode || 'bgd_2025');
  const [mediaMap, setMediaMap] = useState<Record<string, ExamMediaItem>>(initialExam?.mediaMap || {});
  const [questions, setQuestions] = useState<Question[]>(
    initialExam?.questions && initialExam.questions.length > 0
      ? initialExam.questions
      : [createEmptyQuestion(1, 'mcq')],
  );

  const topic = useMemo(
    () =>
      lessonIds.length > 0
        ? formatKnttLessonsDisplay(grade, lessonIds, legacyTopic || `Toán ${grade} · Kết nối tri thức`)
        : legacyTopic || `Toán ${grade} · Kết nối tri thức`,
    [grade, lessonIds, legacyTopic],
  );

  const handleGradeChange = (nextGrade: GradeLevel) => {
    if (nextGrade === grade) return;
    if (lessonIds.length > 0) {
      const ok = window.confirm(
        'Đổi khối sẽ bỏ các bài học đã chọn không tương thích của khối cũ (câu hỏi và dữ liệu đề vẫn được giữ nguyên). Tiếp tục?',
      );
      if (!ok) return;
    }
    setGrade(nextGrade);
    setLessonIds([]);
  };

  const handleCategoryChange = (nextCategory: ExamCategory) => {
    setCategory(nextCategory);
    // For NEW exams only, suggest 15 minutes when selecting "Kiểm tra 15 phút" (never overwrite saved exams or other categories!)
    if (!initialExam?.id && nextCategory === 'Kiểm tra 15 phút') {
      setDurationMinutes(15);
    }
  };

  useEffect(() => {
    const ids = Object.values(mediaMap).map((m) => m.mediaId).filter(Boolean);
    if (ids.length > 0) preloadMediaIds(ids);
  }, [mediaMap]);

  const reusableImages = useMemo(() => {
    const seen = new Set<string>();
    const out: ExamMediaItem[] = [];
    for (const item of Object.values(mediaMap)) {
      if (item.kind === 'image' && item.status !== 'missing' && item.mediaId && !seen.has(item.mediaId)) {
        seen.add(item.mediaId);
        out.push(item);
      }
    }
    return out;
  }, [mediaMap]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showStudentPreview, setShowStudentPreview] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<
    Record<string, { choice?: string; tf?: Partial<Record<'a' | 'b' | 'c' | 'd', boolean>> }>
  >({});
  const [showWordExport, setShowWordExport] = useState(false);

  // Track currently focused textarea/input to insert math symbols OR images at exact cursor position
  const activeFieldRef = useRef<{
    questionId?: string;
    el: HTMLTextAreaElement | HTMLInputElement | null;
    apply: (newVal: string) => void;
    currentVal: () => string;
    inlineMode?: boolean;
  } | null>(null);

  // MathLive interactive formula builder modal
  const [showMathLive, setShowMathLive] = useState(false);
  const mathFieldRef = useRef<any>(null);
  const [mathLiveLatex, setMathLiveLatex] = useState('\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}');

  useEffect(() => {
    if (showMathLive && mathFieldRef.current) {
      mathFieldRef.current.value = mathLiveLatex;
    }
  }, [showMathLive]);

  const insertAtCursor = (snippet: string) => {
    const active = activeFieldRef.current;
    if (!active || !active.el) {
      // Fallback: append to first question prompt
      if (questions.length > 0) {
        updateQuestion(questions[0].id, { prompt: `${questions[0].prompt} ${snippet}`.trim() });
      }
      return;
    }
    const el = active.el;
    const val = active.currentVal();
    const start = el.selectionStart ?? val.length;
    const end = el.selectionEnd ?? val.length;
    const updated = `${val.slice(0, start)}${snippet}${val.slice(end)}`;
    active.apply(updated);
    setTimeout(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const updateQuestion = (id: string, patch: Partial<Question>) => {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const addQuestion = (type: QuestionType) => {
    setQuestions((prev) => [...prev, createEmptyQuestion(prev.length + 1, type)]);
  };

  const duplicateQuestion = (q: Question) => {
    const copy: Question = {
      ...JSON.parse(JSON.stringify(q)),
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      number: questions.length + 1,
    };
    setQuestions((prev) => [...prev, copy]);
  };

  const removeQuestion = (id: string) => {
    setQuestions((prev) =>
      prev.filter((q) => q.id !== id).map((q, idx) => ({ ...q, number: idx + 1 })),
    );
  };

  const updateMediaItem = (occId: string, patch: Partial<ExamMediaItem>) => {
    setMediaMap((prev) => ({
      ...prev,
      [occId]: { ...(prev[occId] || { id: occId, mediaId: '', mimeType: 'image/png', kind: 'image' }), ...patch },
    }));
  };

  const insertImageIntoQuestion = (qId: string, item: ExamMediaItem) => {
    setMediaMap((prev) => ({ ...prev, [item.id]: item }));
    const active = activeFieldRef.current;
    if (active && active.questionId === qId && active.el) {
      const el = active.el;
      const val = active.currentVal();
      const start = el.selectionStart ?? val.length;
      const end = el.selectionEnd ?? val.length;
      const tok = active.inlineMode ? `[[media:${item.id}]]` : `\n[[media:${item.id}]]\n`;
      const updated = `${val.slice(0, start)}${tok}${val.slice(end)}`.replace(/\n{3,}/g, '\n\n');
      active.apply(updated);
      setTimeout(() => {
        el.focus();
        const pos = Math.min(updated.length, start + tok.length);
        el.setSelectionRange(pos, pos);
      }, 0);
      return;
    }
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === qId ? { ...q, prompt: `${q.prompt}${q.prompt ? '\n' : ''}[[media:${item.id}]]` } : q,
      ),
    );
  };

  const handleReplaceMediaFile = async (occId: string, file: File) => {
    const res = await uploadTeacherImageFile(file);
    updateMediaItem(occId, {
      mediaId: res.mediaId,
      originalMediaId: undefined,
      mimeType: res.mimeType,
      filename: res.filename,
      kind: 'image',
      status: 'ok',
      errorMessage: undefined,
    });
  };

  const handleRemoveOccurrence = (qId: string, occId: string) => {
    setQuestions((prev) => prev.map((q) => (q.id === qId ? removeOccurrenceTokenFromQuestion(q, occId) : q)));
    setMediaMap((prev) => {
      const copy = { ...prev };
      delete copy[occId];
      return copy;
    });
  };

  const handlePasteOrDropOnField = async (
    files: FileList | File[],
    apply: (val: string) => void,
    getCurrent: () => string,
    el: HTMLTextAreaElement | HTMLInputElement | null,
    inlineMode = false,
  ) => {
    const imgFiles = Array.from(files).filter((f) =>
      ['image/png', 'image/jpeg', 'image/webp'].includes(f.type),
    );
    if (imgFiles.length === 0) return;
    setError('');
    try {
      let curText = getCurrent();
      let cursor = el?.selectionStart ?? curText.length;
      for (const f of imgFiles) {
        const res = await uploadTeacherImageFile(f);
        const occId = makeNewOccurrenceId();
        setMediaMap((prev) => ({
          ...prev,
          [occId]: {
            id: occId,
            mediaId: res.mediaId,
            mimeType: res.mimeType,
            filename: res.filename,
            kind: 'image',
            displayWidthPx: 320,
            status: 'ok',
          },
        }));
        const tok = inlineMode ? `[[media:${occId}]]` : `\n[[media:${occId}]]\n`;
        curText = `${curText.slice(0, cursor)}${tok}${curText.slice(cursor)}`.replace(/\n{3,}/g, '\n\n');
        cursor += tok.length;
      }
      apply(curText);
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (Nội dung đang soạn vẫn được giữ nguyên — vui lòng thử lại.)`
          : 'Tải ảnh thất bại. Nội dung đang soạn vẫn được giữ nguyên.',
      );
    }
  };

  const totalConfiguredPoints = Math.round(questions.reduce((acc, q) => acc + (Number(q.points) || 0), 0) * 100) / 100;

  const handleSave = async (status: 'draft' | 'published') => {
    setError('');
    if (!title.trim()) {
      setError('Vui lòng nhập tên đề bài.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        grade,
        category,
        source: sourceOverride || initialExam?.source || 'manual',
        difficulty,
        topic,
        lessonIds,
        knowledgeScope:
          lessonIds.length > 0 || initialExam?.knowledgeScope?.detail
            ? {
                series: 'KNTT' as const,
                grade,
                lessonIds,
                detail: initialExam?.knowledgeScope?.detail || '',
              }
            : undefined,
        durationMinutes,
        maxAttempts,
        maxScore,
        tfScoringMode,
        sections: initialExam?.sections,
        mediaMap,
        tableMap: initialExam?.tableMap,
        status,
        questions: questions.map((q, idx) => ({ ...q, number: idx + 1 })),
      };

      if (initialExam?.id) {
        await apiFetch(`/api/teacher/exams/${initialExam.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/teacher/exams', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu đề bài.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
              {initialExam?.id ? 'Chỉnh sửa đề Toán' : 'Soạn đề Toán thủ công'}
            </h1>
            <p className="text-xs text-slate-500">
              Tổng điểm các câu: <strong className="text-indigo-700">{totalConfiguredPoints}</strong> / {maxScore} · Không tự đảo câu hoặc đáp án
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowWordExport(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3.5 py-2.5 text-xs font-bold text-emerald-800 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Tải đề Word (.docx)
          </button>
          <button
            type="button"
            onClick={() => setShowStudentPreview(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-4 py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
          >
            <Eye className="w-4 h-4" />
            Xem như học sinh
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave('draft')}
            className="rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
          >
            Lưu nháp
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave('published')}
            className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Đang lưu...' : 'Lưu đề'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Exam Metadata Card */}
      <div className="rounded-[22px] bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="sm:col-span-2 lg:col-span-2">
          <label className="block text-xs font-bold text-slate-700 mb-1">Tên đề bài *</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ví dụ: Kiểm tra 1 tiết Chương 1 — Ứng dụng đạo hàm"
            className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-semibold focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Khối</label>
          <select
            value={grade}
            onChange={(e) => handleGradeChange(Number(e.target.value) as GradeLevel)}
            className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value={10}>Khối 10</option>
            <option value={11}>Khối 11</option>
            <option value={12}>Khối 12</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Loại bài</label>
          <select
            value={category}
            onChange={(e) => handleCategoryChange(e.target.value as ExamCategory)}
            className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            {EXAM_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2 lg:col-span-2">
          <KnttLessonPicker
            idPrefix="manual-exam-scope"
            grade={grade}
            selectedLessonIds={lessonIds}
            onSelectedLessonIdsChange={setLessonIds}
            label="Chương và bài học"
          />
          {lessonIds.length === 0 && legacyTopic && initialExam?.id && (
            <p className="mt-1 text-[11px] text-slate-500">
              Chủ đề cũ đã lưu: <span className="font-semibold text-slate-700">{legacyTopic}</span> (có thể chọn bài KNTT cụ thể ở trên khi cần)
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Mức độ</label>
          <select
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
            className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            {DIFFICULTY_LEVELS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:col-span-2">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Thời lượng (phút)</label>
            <input
              type="number"
              min={1}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Số lần làm</label>
            <input
              type="number"
              min={1}
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Thang điểm</label>
            <input
              type="number"
              min={1}
              value={maxScore}
              onChange={(e) => setMaxScore(Number(e.target.value))}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
        </div>
        <div className="sm:col-span-2 lg:col-span-4">
          <label className="block text-xs font-bold text-slate-700 mb-1">Cách chấm câu Đúng / Sai (4 ý)</label>
          <select
            value={tfScoringMode}
            onChange={(e) => setTfScoringMode(e.target.value as TfScoringMode)}
            className="w-full sm:w-auto h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
          >
            <option value="bgd_2025">Chuẩn BGD 2025 (0→0 · 1 ý→0,1 · 2 ý→0,25 · 3 ý→0,5 · 4 ý→1,0đ)</option>
            <option value="linear">Cộng đều từng ý</option>
          </select>
        </div>
      </div>

      {/* Sticky Visual Math Keyboard Toolbar */}
      <div className="sticky top-[78px] z-10 rounded-2xl bg-white/95 backdrop-blur-md p-3.5 shadow-md border border-indigo-100 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-extrabold text-indigo-800 flex items-center gap-1.5">
            <Keyboard className="w-4 h-4" />
            Bàn phím Toán học trực quan (bấm để chèn vào vị trí con trỏ)
          </div>
          <button
            type="button"
            onClick={() => setShowMathLive(true)}
            className="rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-1.5 text-xs font-bold cursor-pointer"
          >
            Mở trình soạn công thức MathLive
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {MATH_SYMBOLS.map((sym) => (
            <button
              key={sym.label}
              type="button"
              title={sym.title}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertAtCursor(sym.latex)}
              className="rounded-lg bg-[#f4f6fd] hover:bg-indigo-100 border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-800 transition cursor-pointer"
            >
              {sym.label}
            </button>
          ))}
        </div>
      </div>

      {/* Questions List */}
      <div className="space-y-4">
        {questions.map((q, idx) => (
          <div
            key={q.id}
            className="rounded-[22px] bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-extrabold text-base text-indigo-700">Câu {idx + 1}</span>
                <select
                  value={q.type}
                  onChange={(e) => {
                    const nextType = e.target.value as QuestionType;
                    const fresh = createEmptyQuestion(idx + 1, nextType);
                    updateQuestion(q.id, {
                      type: nextType,
                      options: fresh.options,
                      subItems: fresh.subItems,
                      correctAnswer: fresh.correctAnswer,
                    });
                  }}
                  className="h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800"
                >
                  <option value="mcq">Trắc nghiệm A, B, C, D</option>
                  <option value="true_false">Đúng / Sai (ý a, b, c, d)</option>
                  <option value="short_answer">Trả lời ngắn</option>
                  <option value="essay">Tự luận</option>
                </select>

                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-500">Điểm:</span>
                  <input
                    type="number"
                    step="0.25"
                    min={0}
                    value={q.points}
                    onChange={(e) => updateQuestion(q.id, { points: Number(e.target.value) })}
                    className="w-18 h-9 px-2.5 rounded-xl border border-slate-200 text-xs font-bold tabular-nums"
                  />
                </div>

                {q.type !== 'essay' && (
                  <label className="inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={q.answerApproved}
                      onChange={(e) => updateQuestion(q.id, { answerApproved: e.target.checked })}
                    />
                    <span className={q.answerApproved ? 'text-emerald-700' : 'text-amber-600'}>
                      {q.answerApproved ? 'Đã duyệt đáp án (tự chấm)' : 'Chưa duyệt đáp án'}
                    </span>
                  </label>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <ImageAttachButton
                  label="Đính kèm hình ảnh"
                  onUploaded={(item) => insertImageIntoQuestion(q.id, item)}
                  onError={(msg) => setError(msg)}
                />
                <button
                  type="button"
                  onClick={() => duplicateQuestion(q)}
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Sao chép
                </button>
                <button
                  type="button"
                  onClick={() => removeQuestion(q.id)}
                  className="inline-flex items-center gap-1 rounded-xl bg-rose-50 hover:bg-rose-100 px-3 py-1.5 text-xs font-bold text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa
                </button>
              </div>
            </div>

            {/* Question Prompt + Live KaTeX & Image Preview */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Nội dung câu hỏi (dùng $...$ cho công thức · kéo thả hoặc dán Ctrl+V ảnh PNG/JPG/WebP)
                </label>
                <textarea
                  rows={3}
                  value={q.prompt}
                  onFocus={(e) => {
                    activeFieldRef.current = {
                      questionId: q.id,
                      el: e.currentTarget,
                      apply: (v) => updateQuestion(q.id, { prompt: v }),
                      currentVal: () => q.prompt,
                      inlineMode: false,
                    };
                  }}
                  onChange={(e) => updateQuestion(q.id, { prompt: e.target.value })}
                  onPaste={(e) => {
                    const files = e.clipboardData?.files;
                    if (files && files.length > 0) {
                      e.preventDefault();
                      handlePasteOrDropOnField(
                        files,
                        (v) => updateQuestion(q.id, { prompt: v }),
                        () => q.prompt,
                        e.currentTarget,
                        false,
                      );
                    }
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    if (e.dataTransfer?.files?.length) {
                      e.preventDefault();
                      handlePasteOrDropOnField(
                        e.dataTransfer.files,
                        (v) => updateQuestion(q.id, { prompt: v }),
                        () => q.prompt,
                        e.currentTarget,
                        false,
                      );
                    }
                  }}
                  placeholder="Ví dụ: Tính tích phân $I = \int_0^1 (2x + 1)\,dx$"
                  className="w-full rounded-xl border border-slate-200 p-3 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="rounded-xl bg-[#f8fafc] border border-slate-200 p-3">
                <div className="text-[11px] font-bold uppercase text-slate-400 mb-1">
                  Hiển thị trực tiếp (KaTeX &amp; Hình gốc)
                </div>
                <div className="text-sm text-slate-900 min-h-[56px]">
                  {q.prompt ? (
                    <RichMathContent text={q.prompt} mediaMap={mediaMap} enableLightbox />
                  ) : (
                    <span className="text-slate-400">Xem trước công thức và hình ảnh tại đây...</span>
                  )}
                </div>
                {q.imageDataUrl && (
                  <div className="mt-2 relative inline-block">
                    <img src={q.imageDataUrl} alt="Hình minh họa câu hỏi" className="max-h-36 rounded-lg border" />
                    <button
                      type="button"
                      onClick={() => updateQuestion(q.id, { imageDataUrl: undefined })}
                      className="absolute -top-2 -right-2 bg-rose-600 text-white rounded-full p-1 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Type-specific Answer Config */}
            {q.type === 'mcq' && q.options && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {q.options.map((opt) => (
                  <div
                    key={opt.key}
                    className={`rounded-xl border p-2.5 space-y-1.5 ${
                      q.correctAnswer === opt.key ? 'border-emerald-400 bg-emerald-50/40' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name={`correct_${q.id}`}
                        checked={q.correctAnswer === opt.key}
                        onChange={() => updateQuestion(q.id, { correctAnswer: opt.key })}
                      />
                      <span className="font-extrabold text-sm text-slate-800 w-5">{opt.key}.</span>
                      <input
                        type="text"
                        value={opt.text}
                        onFocus={(e) => {
                          activeFieldRef.current = {
                            questionId: q.id,
                            el: e.currentTarget,
                            apply: (v) =>
                              updateQuestion(q.id, {
                                options: q.options?.map((o) => (o.key === opt.key ? { ...o, text: v } : o)),
                              }),
                            currentVal: () => opt.text,
                            inlineMode: true,
                          };
                        }}
                        onChange={(e) =>
                          updateQuestion(q.id, {
                            options: q.options?.map((o) => (o.key === opt.key ? { ...o, text: e.target.value } : o)),
                          })
                        }
                        onPaste={(e) => {
                          const files = e.clipboardData?.files;
                          if (files && files.length > 0) {
                            e.preventDefault();
                            handlePasteOrDropOnField(
                              files,
                              (v) =>
                                updateQuestion(q.id, {
                                  options: q.options?.map((o) => (o.key === opt.key ? { ...o, text: v } : o)),
                                }),
                              () => opt.text,
                              e.currentTarget,
                              true,
                            );
                          }
                        }}
                        placeholder={`Nội dung hoặc ảnh phương án ${opt.key}`}
                        className="flex-1 bg-transparent text-sm focus:outline-none min-w-0"
                      />
                      <ImageAttachButton
                        label="Ảnh"
                        compact
                        onUploaded={(item) => {
                          setMediaMap((prev) => ({ ...prev, [item.id]: item }));
                          updateQuestion(q.id, {
                            options: q.options?.map((o) =>
                              o.key === opt.key
                                ? { ...o, text: `${o.text}${o.text ? ' ' : ''}[[media:${item.id}]]` }
                                : o,
                            ),
                          });
                        }}
                        onError={(msg) => setError(msg)}
                      />
                    </div>
                    {opt.text.includes('[[media:') && (
                      <div className="pl-7 text-xs">
                        <RichMathContent text={opt.text} mediaMap={mediaMap} enableLightbox />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {q.type === 'true_false' && q.subItems && (
              <div className="space-y-2">
                {q.subItems.map((sub) => (
                  <div key={sub.key} className="rounded-xl border border-slate-200 p-2.5 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-sm text-indigo-700 w-6">{sub.key})</span>
                      <input
                        type="text"
                        value={sub.text}
                        onFocus={(e) => {
                          activeFieldRef.current = {
                            questionId: q.id,
                            el: e.currentTarget,
                            apply: (v) =>
                              updateQuestion(q.id, {
                                subItems: q.subItems?.map((s) => (s.key === sub.key ? { ...s, text: v } : s)),
                              }),
                            currentVal: () => sub.text,
                            inlineMode: true,
                          };
                        }}
                        onChange={(e) =>
                          updateQuestion(q.id, {
                            subItems: q.subItems?.map((s) =>
                              s.key === sub.key ? { ...s, text: e.target.value } : s,
                            ),
                          })
                        }
                        onPaste={(e) => {
                          const files = e.clipboardData?.files;
                          if (files && files.length > 0) {
                            e.preventDefault();
                            handlePasteOrDropOnField(
                              files,
                              (v) =>
                                updateQuestion(q.id, {
                                  subItems: q.subItems?.map((s) => (s.key === sub.key ? { ...s, text: v } : s)),
                                }),
                              () => sub.text,
                              e.currentTarget,
                              true,
                            );
                          }
                        }}
                        placeholder={`Mệnh đề ý ${sub.key})`}
                        className="flex-1 min-w-[200px] text-sm focus:outline-none"
                      />
                      <ImageAttachButton
                        label="Ảnh"
                        compact
                        onUploaded={(item) => {
                          setMediaMap((prev) => ({ ...prev, [item.id]: item }));
                          updateQuestion(q.id, {
                            subItems: q.subItems?.map((s) =>
                              s.key === sub.key
                                ? { ...s, text: `${s.text}${s.text ? ' ' : ''}[[media:${item.id}]]` }
                                : s,
                            ),
                          });
                        }}
                        onError={(msg) => setError(msg)}
                      />
                      <select
                        value={sub.correct ? 'true' : 'false'}
                        onChange={(e) =>
                          updateQuestion(q.id, {
                            subItems: q.subItems?.map((s) =>
                              s.key === sub.key ? { ...s, correct: e.target.value === 'true' } : s,
                            ),
                          })
                        }
                        className="h-8 px-2 rounded-lg border border-slate-200 text-xs font-bold bg-white"
                      >
                        <option value="true">Đúng</option>
                        <option value="false">Sai</option>
                      </select>
                      <input
                        type="number"
                        step="0.05"
                        min={0}
                        value={sub.points ?? 0.25}
                        onChange={(e) =>
                          updateQuestion(q.id, {
                            subItems: q.subItems?.map((s) =>
                              s.key === sub.key ? { ...s, points: Number(e.target.value) } : s,
                            ),
                          })
                        }
                        className="w-16 h-8 px-2 rounded-lg border border-slate-200 text-xs tabular-nums"
                        title="Điểm ý này"
                      />
                    </div>
                    {sub.text.includes('[[media:') && (
                      <div className="pl-7 text-xs">
                        <RichMathContent text={sub.text} mediaMap={mediaMap} enableLightbox />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Attached Image Manager for this Question */}
            <QuestionMediaManager
              question={q}
              mediaMap={mediaMap}
              reusableImages={reusableImages}
              onUpdateMediaItem={updateMediaItem}
              onReplaceMediaItemFile={handleReplaceMediaFile}
              onRemoveOccurrence={(occId) => handleRemoveOccurrence(q.id, occId)}
              onMovePromptToken={(occId, dir) =>
                updateQuestion(q.id, { prompt: moveTokenParagraph(q.prompt, occId, dir) })
              }
              onReuseExistingImage={(src) => {
                insertImageIntoQuestion(q.id, {
                  id: makeNewOccurrenceId(),
                  mediaId: src.mediaId,
                  mimeType: src.mimeType,
                  filename: src.filename,
                  kind: 'image',
                  displayWidthPx: src.displayWidthPx || 320,
                  status: 'ok',
                });
              }}
            />

            {q.type === 'short_answer' && (
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Đáp án chuẩn (Trả lời ngắn)</label>
                <input
                  type="text"
                  value={q.correctAnswer || ''}
                  onChange={(e) => updateQuestion(q.id, { correctAnswer: e.target.value })}
                  placeholder="Ví dụ: 9 hoặc 2.5"
                  className="w-full max-w-xs h-10 px-3.5 rounded-xl border border-emerald-300 bg-emerald-50/30 text-sm font-bold focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}

            {/* Solution */}
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">Lời giải chi tiết (tùy chọn)</label>
              <textarea
                rows={2}
                value={q.solution || ''}
                onFocus={(e) => {
                  activeFieldRef.current = {
                    el: e.currentTarget,
                    apply: (v) => updateQuestion(q.id, { solution: v }),
                    currentVal: () => q.solution || '',
                  };
                }}
                onChange={(e) => updateQuestion(q.id, { solution: e.target.value })}
                placeholder="Hướng dẫn giải chi tiết để học sinh đối chiếu sau khi được mở đáp án..."
                className="w-full rounded-xl border border-slate-200 p-2.5 text-xs focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>
        ))}
      </div>

      {/* Add Question Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => addQuestion('mcq')}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-indigo-200 hover:bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-700 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Thêm câu Trắc nghiệm
        </button>
        <button
          type="button"
          onClick={() => addQuestion('true_false')}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-cyan-200 hover:bg-cyan-50 px-4 py-2.5 text-xs font-bold text-cyan-800 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Thêm câu Đúng / Sai
        </button>
        <button
          type="button"
          onClick={() => addQuestion('short_answer')}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-amber-200 hover:bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-800 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Thêm câu Trả lời ngắn
        </button>
        <button
          type="button"
          onClick={() => addQuestion('essay')}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Thêm câu Tự luận
        </button>
      </div>

      {/* MathLive Interactive Modal */}
      {showMathLive && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">Trình soạn công thức MathLive</h3>
              <button
                type="button"
                onClick={() => setShowMathLive(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Gõ trực tiếp công thức Toán bên dưới (hoặc bấm biểu tượng bàn phím ảo ở góc phải ô nhập), sau đó bấm “Chèn vào câu hỏi”.
            </p>
            <div className="rounded-xl border-2 border-indigo-200 p-3 bg-indigo-50/20">
              {React.createElement('math-field', {
                ref: mathFieldRef,
                style: { width: '100%', fontSize: '20px', padding: '6px' },
                onInput: (evt: any) => setMathLiveLatex(evt.target.value),
              })}
            </div>
            <div className="rounded-xl bg-slate-50 p-3 text-xs font-mono text-slate-600 break-all">
              LaTeX: ${mathLiveLatex}$
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMathLive(false)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => {
                  const val = mathFieldRef.current?.value || mathLiveLatex;
                  insertAtCursor(`$${val}$`);
                  setShowMathLive(false);
                }}
                className="btn-primary-gradient rounded-xl px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Chèn vào câu hỏi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Teacher Preview as Student Modal (Does NOT trigger anti-cheat!) */}
      {showStudentPreview && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  Xem như học sinh: {title || 'Đề chưa đặt tên'}
                </h3>
                <p className="text-xs text-slate-500">
                  Khối {grade} · {durationMinutes} phút · {questions.length} câu · Đáp án đã được ẩn trong chế độ xem thử này.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStudentPreview(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-5">
              {questions.map((q, i) => (
                <div key={q.id} className="rounded-2xl border border-slate-200 p-4 space-y-3">
                  <div className="font-bold text-slate-900 flex items-start gap-2">
                    <span className="text-indigo-700 shrink-0">Câu {i + 1}:</span>
                    <RichMathContent text={q.prompt || '(Chưa nhập nội dung)'} mediaMap={mediaMap} enableLightbox />
                  </div>
                  {q.imageDataUrl && (
                    <img src={q.imageDataUrl} alt="Minh họa" className="max-h-48 rounded-lg border" />
                  )}
                  {q.type === 'mcq' && q.options && (
                    <UnifiedMcqOptions
                      questionId={`manual_prev_${q.id}`}
                      options={q.options}
                      selectedKey={previewAnswers[q.id]?.choice}
                      onSelect={(key) =>
                        setPreviewAnswers((prev) => ({
                          ...prev,
                          [q.id]: { ...prev[q.id], choice: key },
                        }))
                      }
                      mediaMap={mediaMap}
                      enableLightbox
                    />
                  )}
                  {q.type === 'true_false' && q.subItems && (
                    <UnifiedTrueFalseRows
                      questionId={`manual_prev_${q.id}`}
                      subItems={q.subItems}
                      tfValue={previewAnswers[q.id]?.tf}
                      onSelect={(subKey, val) =>
                        setPreviewAnswers((prev) => ({
                          ...prev,
                          [q.id]: {
                            ...prev[q.id],
                            tf: { ...(prev[q.id]?.tf || {}), [subKey]: val },
                          },
                        }))
                      }
                      mediaMap={mediaMap}
                      enableLightbox
                    />
                  )}
                  {q.type === 'short_answer' && (
                    <input
                      disabled
                      placeholder="Học sinh nhập đáp án ngắn tại đây..."
                      className="w-full max-w-xs h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                    />
                  )}
                  {q.type === 'essay' && (
                    <div className="rounded-xl border border-dashed border-slate-300 p-3 text-xs text-slate-400">
                      Học sinh trình bày bài giải tự luận tại đây...
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setShowStudentPreview(false)}
                className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                Đóng xem thử
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Word (.docx) Export Modal */}
      <WordExportModal
        open={showWordExport}
        onClose={() => setShowWordExport(false)}
        exam={{
          ...initialExam,
          title: title || 'Đề kiểm tra môn Toán',
          grade,
          category,
          difficulty,
          topic,
          durationMinutes,
          maxScore,
          tfScoringMode,
          mediaMap,
          questions,
        }}
      />
    </div>
  );
};
