import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  FileText,
  FileUp,
  Info,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  DIFFICULTY_LEVELS,
  EXAM_CATEGORIES,
  MATH_TOPICS,
  type DifficultyLevel,
  type Exam,
  type ExamCategory,
  type ExamMediaItem,
  type ExamSection,
  type GradeLevel,
  type Question,
  type QuestionType,
  type SectionKey,
  type TfScoringMode,
  type WordImportIssue,
  type WordImportStats,
} from '../../types';
import { apiFetch, getAuthToken } from '../../lib/api';
import { preloadMediaIds, uploadTeacherImageFile } from '../../lib/mediaCache';
import { RichMathContent } from '../RichMathContent';
import {
  ImageAttachButton,
  QuestionMediaManager,
  makeNewOccurrenceId,
  moveTokenParagraph,
  removeOccurrenceTokenFromQuestion,
} from './ImageAttachmentTools';

interface WordExamImporterProps {
  initialExam?: Exam | null;
  canAssign?: boolean;
  onSaved: (savedExam: Exam, goAssign?: boolean) => void;
  onCancel: () => void;
}

interface ProposedScoring {
  detectedFromRubric: boolean;
  needsConfirmation: boolean;
  part1PointsPerQuestion: number;
  part2PointsPerQuestion: number;
  part2TfScoringMode: TfScoringMode;
  part3PointsPerQuestion: number;
  part4DefaultPointsPerQuestion: number;
  recommendedMaxScore: number;
}

const PARSE_STAGES = [
  'Đọc cấu trúc OOXML tệp Word (.docx)',
  'Tách vùng đề thi / đáp án và nhận diện các phần',
  'Xử lý công thức MathType / OMML và bảo toàn hình gốc',
  'Ghép đáp án theo Phần + Số câu + Ý và đọc thang điểm',
  'Kiểm tra lỗi thiếu hình, thiếu đáp án và tạo bản xem trước',
];

function extractAllMediaIdsFromMap(mediaMap: Record<string, ExamMediaItem>): string[] {
  return Object.values(mediaMap)
    .map((m) => m.mediaId)
    .filter(Boolean);
}

function extractOccIdsFromExam(questions: Question[], sections: ExamSection[]): Set<string> {
  const out = new Set<string>();
  const scan = (s?: string) => {
    if (!s) return;
    const re = /\[\[media:([a-zA-Z0-9_-]+)\]\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s)) !== null) out.add(m[1]);
  };
  for (const sec of sections) {
    scan(sec.title);
    scan(sec.instructions);
  }
  for (const q of questions) {
    scan(q.prompt);
    q.options?.forEach((o) => scan(o.text));
    q.subItems?.forEach((s) => scan(s.text));
    q.essaySubItems?.forEach((s) => scan(s.text));
  }
  return out;
}

export const WordExamImporter: React.FC<WordExamImporterProps> = ({
  initialExam,
  canAssign = true,
  onSaved,
  onCancel,
}) => {
  const isEditingExisting = Boolean(initialExam?.id);

  // Upload & Parse Progress State
  const [phase, setPhase] = useState<'upload' | 'review'>(initialExam ? 'review' : 'upload');
  const [dragOver, setDragOver] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseStageIdx, setParseStageIdx] = useState(0);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [uploadError, setUploadError] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  // Exam Editable State
  const [title, setTitle] = useState(initialExam?.title || '');
  const [schoolName, setSchoolName] = useState(initialExam?.schoolName || '');
  const [examSubtitle, setExamSubtitle] = useState(initialExam?.examSubtitle || '');
  const [subjectName, setSubjectName] = useState(initialExam?.subjectName || '');
  const [schoolYearLabel, setSchoolYearLabel] = useState(initialExam?.schoolYearLabel || '');
  const [grade, setGrade] = useState<GradeLevel>(initialExam?.grade || 11);
  const [category, setCategory] = useState<ExamCategory>(initialExam?.category || 'Đề thi thử');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(initialExam?.difficulty || 'Thông hiểu');
  const [topic, setTopic] = useState<string>(initialExam?.topic || 'Tổng hợp ôn thi');
  const [durationMinutes, setDurationMinutes] = useState(initialExam?.durationMinutes || 90);
  const [maxAttempts, setMaxAttempts] = useState(initialExam?.maxAttempts || 1);
  const [maxScore, setMaxScore] = useState(initialExam?.maxScore || 10);
  const [tfScoringMode, setTfScoringMode] = useState<TfScoringMode>(initialExam?.tfScoringMode || 'bgd_2025');
  const [scoringConfirmed, setScoringConfirmed] = useState(Boolean(initialExam?.scoringConfirmed ?? true));
  const [boundaryConfirmed, setBoundaryConfirmed] = useState(Boolean(initialExam?.boundaryConfirmed ?? true));

  const [sections, setSections] = useState<ExamSection[]>(initialExam?.sections || []);
  const [questions, setQuestions] = useState<Question[]>(initialExam?.questions || []);
  const [mediaMap, setMediaMap] = useState<Record<string, ExamMediaItem>>(initialExam?.mediaMap || {});
  const [wordStats, setWordStats] = useState<WordImportStats | undefined>(initialExam?.wordStats);
  const [rawImportIssues, setRawImportIssues] = useState<WordImportIssue[]>(initialExam?.importIssues || []);
  const [proposedScoring, setProposedScoring] = useState<ProposedScoring | null>(null);

  // Per-section bulk point controls
  const [p1Pt, setP1Pt] = useState<number>(0.25);
  const [p2Pt, setP2Pt] = useState<number>(1);
  const [p3Pt, setP3Pt] = useState<number>(0.5);
  const [p4Pt, setP4Pt] = useState<number>(1);

  // UI Helpers
  const [highlightedQId, setHighlightedQId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [showStudentPreview, setShowStudentPreview] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');

  // Hidden file input for 1-click "Gắn lại ảnh" directly on broken media placeholder
  const quickReplaceOccRef = useRef<string | null>(null);
  const quickReplaceInputRef = useRef<HTMLInputElement>(null);

  // Active text field cursor tracker for inserting images at exact cursor position
  const activeFieldRef = useRef<{
    questionId: string;
    el: HTMLTextAreaElement | HTMLInputElement | null;
    currentVal: () => string;
    apply: (nextVal: string) => void;
    inlineMode?: boolean;
  } | null>(null);

  useEffect(() => {
    const ids = extractAllMediaIdsFromMap(mediaMap);
    if (ids.length > 0) preloadMediaIds(ids);
  }, [mediaMap]);

  // Sync per-section point helpers when editing existing exam
  useEffect(() => {
    if (!initialExam) return;
    const q1 = initialExam.questions.find((q) => q.type === 'mcq');
    const q2 = initialExam.questions.find((q) => q.type === 'true_false');
    const q3 = initialExam.questions.find((q) => q.type === 'short_answer');
    const q4 = initialExam.questions.find((q) => q.type === 'essay');
    if (q1) setP1Pt(q1.points);
    if (q2) setP2Pt(q2.points);
    if (q3) setP3Pt(q3.points);
    if (q4) setP4Pt(q4.points);
  }, [initialExam]);

  // =========================================================================
  // Live Recomputed Issues & Blocking Validation
  // =========================================================================
  const liveIssues = useMemo<WordImportIssue[]>(() => {
    const list: WordImportIssue[] = [];

    if (wordStats?.boundaryStatus === 'ambiguous' && !boundaryConfirmed) {
      list.push({
        id: 'live_boundary',
        severity: 'error',
        code: 'AMBIGUOUS_BOUNDARY',
        message: 'Ranh giới vùng đề thi và vùng đáp án mơ hồ — cần kiểm tra và đánh dấu xác nhận trước khi giao bài.',
      });
    }

    const usedOccIds = extractOccIdsFromExam(questions, sections);
    for (const q of questions) {
      const qLabel = `${q.sectionKey ? `Phần ${q.sectionKey} – ` : ''}Câu ${q.originalNumber ?? q.number}`;

      // Check missing/unrenderable media referenced in this question
      const qTexts = [
        { label: 'Phần dẫn', txt: q.prompt },
        ...(q.options || []).map((o) => ({ label: `Phương án ${o.key}`, txt: o.text })),
        ...(q.subItems || []).map((s) => ({ label: `Ý ${s.key})`, txt: s.text })),
        ...(q.essaySubItems || []).map((s) => ({ label: `Ý ${s.key})`, txt: s.text })),
      ];
      for (const part of qTexts) {
        const re = /\[\[media:([a-zA-Z0-9_-]+)\]\]/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(part.txt || '')) !== null) {
          const occId = m[1];
          const item = mediaMap[occId];
          if (!item || item.status === 'missing' || item.status === 'unrenderable' || !item.mediaId) {
            list.push({
              id: `live_med_${occId}`,
              severity: 'error',
              code: item?.status === 'unrenderable' ? 'UNRENDERABLE_MEDIA' : 'MISSING_MEDIA',
              message: `${qLabel} (${part.label}): ${item?.errorMessage || 'Thiếu hình ảnh/công thức gốc'} — cần gắn lại ảnh trước khi giao bài.`,
              sectionKey: q.sectionKey,
              questionId: q.id,
              questionNumber: q.originalNumber ?? q.number,
              positionHint: part.label,
              mediaOccurrenceId: occId,
            });
          }
        }
      }

      if (q.type === 'mcq') {
        if (!q.options || q.options.length < 4 || q.options.some((o) => !o.text.trim())) {
          list.push({
            id: `live_opt_${q.id}`,
            severity: 'error',
            code: 'INCOMPLETE_MCQ_OPTIONS',
            message: `${qLabel}: chưa đủ 4 phương án A, B, C, D.`,
            sectionKey: q.sectionKey,
            questionId: q.id,
            questionNumber: q.originalNumber ?? q.number,
          });
        }
        if (!q.correctAnswer || !/^[A-D]$/.test(q.correctAnswer.trim().toUpperCase())) {
          list.push({
            id: `live_ans_${q.id}`,
            severity: 'error',
            code: 'MISSING_ANSWER',
            message: `${qLabel}: thiếu đáp án đúng (A/B/C/D) — cần kiểm tra trước khi giao bài.`,
            sectionKey: q.sectionKey,
            questionId: q.id,
            questionNumber: q.originalNumber ?? q.number,
          });
        }
      } else if (q.type === 'true_false') {
        if (!q.subItems || q.subItems.length < 4) {
          list.push({
            id: `live_tf_sub_${q.id}`,
            severity: 'error',
            code: 'INCOMPLETE_TF_SUBITEMS',
            message: `${qLabel}: chưa đủ 4 ý a), b), c), d).`,
            sectionKey: q.sectionKey,
            questionId: q.id,
            questionNumber: q.originalNumber ?? q.number,
          });
        } else {
          for (const sub of q.subItems) {
            if (typeof sub.correct !== 'boolean') {
              list.push({
                id: `live_tf_ans_${q.id}_${sub.key}`,
                severity: 'error',
                code: 'MISSING_ANSWER',
                message: `${qLabel} ý ${sub.key}): chưa có đáp án Đúng/Sai (ô trống không tự coi là Sai).`,
                sectionKey: q.sectionKey,
                questionId: q.id,
                questionNumber: q.originalNumber ?? q.number,
                subItemKey: sub.key,
              });
            }
          }
        }
      } else if (q.type === 'short_answer') {
        if (q.correctAnswer === undefined || q.correctAnswer.trim() === '') {
          list.push({
            id: `live_sa_ans_${q.id}`,
            severity: 'error',
            code: 'MISSING_ANSWER',
            message: `${qLabel}: thiếu đáp án trả lời ngắn (ô trống không tự coi là 0).`,
            sectionKey: q.sectionKey,
            questionId: q.id,
            questionNumber: q.originalNumber ?? q.number,
          });
        }
      } else if (q.type === 'essay') {
        if (!q.gradingRubric?.trim() && !q.manualGradingConfirmed) {
          list.push({
            id: `live_essay_rubric_${q.id}`,
            severity: 'warning',
            code: 'MISSING_ESSAY_RUBRIC',
            message: `${qLabel} (Tự luận): chưa có hướng dẫn chấm — vui lòng bổ sung hướng dẫn chấm hoặc đánh dấu "Xác nhận chấm thủ công".`,
            sectionKey: q.sectionKey,
            questionId: q.id,
            questionNumber: q.originalNumber ?? q.number,
          });
        }
      }
    }

    // Keep orphan image warnings from initial parse if still unplaced
    for (const iss of rawImportIssues) {
      if (iss.code === 'AMBIGUOUS_IMAGE_POSITION' && iss.mediaOccurrenceId && !usedOccIds.has(iss.mediaOccurrenceId)) {
        list.push(iss);
      }
    }

    return list;
  }, [questions, sections, mediaMap, wordStats, boundaryConfirmed, rawImportIssues]);

  const blockingErrors = useMemo(
    () =>
      liveIssues.filter(
        (i) => i.severity === 'error' || i.code === 'MISSING_ESSAY_RUBRIC',
      ),
    [liveIssues],
  );

  // Live statistics
  const summaryStats = useMemo(() => {
    const mcqQs = questions.filter((q) => q.type === 'mcq');
    const tfQs = questions.filter((q) => q.type === 'true_false');
    const saQs = questions.filter((q) => q.type === 'short_answer');
    const essayQs = questions.filter((q) => q.type === 'essay');
    const mcqOptionsCount = mcqQs.reduce(
      (acc, q) => acc + (q.options?.filter((o) => o.text.trim().length > 0).length || 0),
      0,
    );
    const tfSubCount = tfQs.reduce((acc, q) => acc + (q.subItems?.length || 0), 0);
    const totalPoints = Math.round(questions.reduce((acc, q) => acc + (Number(q.points) || 0), 0) * 100) / 100;
    return {
      sectionCount: sections.length,
      totalQuestions: questions.length,
      mcqCount: mcqQs.length,
      mcqOptionsCount,
      tfCount: tfQs.length,
      tfSubCount,
      saCount: saQs.length,
      essayCount: essayQs.length,
      totalPoints,
    };
  }, [questions, sections]);

  // Unique reusable uploaded/extracted images for teacher convenience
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

  // =========================================================================
  // File Upload & Server-Side OOXML Parsing (100% Offline from AI!)
  // =========================================================================
  const handleSelectWordFile = async (file: File | null) => {
    if (!file) return;
    setUploadError('');
    setSaveError('');
    setSelectedFileName(file.name);

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
      setUploadError(
        'Tệp bạn chọn có định dạng Word cũ (.doc). Vui lòng mở tệp trong Microsoft Word → chọn File → Save As (Lưu thành) → chọn định dạng Word Document (.docx), sau đó nạp lại lên hệ thống.',
      );
      return;
    }
    if (!lower.endsWith('.docx')) {
      setUploadError('Vui lòng chọn tệp Word có phần mở rộng .docx.');
      return;
    }

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setParsing(true);
    setParseStageIdx(0);

    // Smooth visual progress steps while server parses OOXML & saves media
    const stageTimer = window.setInterval(() => {
      setParseStageIdx((prev) => (prev < PARSE_STAGES.length - 1 ? prev + 1 : prev));
    }, 380);

    try {
      const fd = new FormData();
      fd.append('file', file);
      const headers: Record<string, string> = {};
      const token = getAuthToken();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/teacher/word/parse', {
        method: 'POST',
        headers,
        body: fd,
        signal: ctrl.signal,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Lỗi máy chủ (${res.status}) khi đọc file Word.`);
      }

      setParseStageIdx(PARSE_STAGES.length - 1);
      const draft: Omit<Exam, 'id' | 'createdAt' | 'updatedAt'> = data.draftExam;
      const prop: ProposedScoring | null = data.proposedScoring || null;

      setTitle(draft.title || '');
      setSchoolName(draft.schoolName || '');
      setExamSubtitle(draft.examSubtitle || '');
      setSubjectName(draft.subjectName || '');
      setSchoolYearLabel(draft.schoolYearLabel || '');
      setGrade(draft.grade || 11);
      setCategory(draft.category || 'Đề thi thử');
      setDifficulty(draft.difficulty || 'Thông hiểu');
      setTopic(draft.topic || 'Tổng hợp ôn thi');
      setDurationMinutes(draft.durationMinutes || 90);
      setMaxAttempts(draft.maxAttempts || 1);
      setMaxScore(draft.maxScore || 10);
      setTfScoringMode(draft.tfScoringMode || 'bgd_2025');
      setScoringConfirmed(Boolean(draft.scoringConfirmed));
      setBoundaryConfirmed(Boolean(draft.boundaryConfirmed));
      setSections(draft.sections || []);
      setQuestions(draft.questions || []);
      setMediaMap(draft.mediaMap || {});
      setWordStats(data.stats || draft.wordStats);
      setRawImportIssues(data.issues || draft.importIssues || []);
      setProposedScoring(prop);

      if (prop) {
        setP1Pt(prop.part1PointsPerQuestion);
        setP2Pt(prop.part2PointsPerQuestion);
        setP3Pt(prop.part3PointsPerQuestion);
        setP4Pt(prop.part4DefaultPointsPerQuestion);
      }

      // Immediately preload all extracted formula & image SVGs/PNGs in 1 batch request!
      const ids = extractAllMediaIdsFromMap(draft.mediaMap || {});
      if (ids.length > 0) {
        preloadMediaIds(ids);
      }

      setPhase('review');
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setUploadError('Đã hủy quá trình đọc file Word. Bạn có thể chọn lại file khác.');
      } else {
        setUploadError(err instanceof Error ? err.message : 'Không thể đọc tệp Word (.docx).');
      }
    } finally {
      window.clearInterval(stageTimer);
      setParsing(false);
      abortRef.current = null;
    }
  };

  const handleCancelParse = () => {
    abortRef.current?.abort();
  };

  // =========================================================================
  // Question & Media Mutation Helpers
  // =========================================================================
  const updateQuestion = (qId: string, patch: Partial<Question>) => {
    setQuestions((prev) => prev.map((q) => (q.id === qId ? { ...q, ...patch } : q)));
  };

  const updateMediaItem = (occId: string, patch: Partial<ExamMediaItem>) => {
    setMediaMap((prev) => ({
      ...prev,
      [occId]: { ...(prev[occId] || { id: occId, mediaId: '', mimeType: 'image/png', kind: 'image' }), ...patch },
    }));
  };

  const insertImageIntoQuestion = (qId: string, newItem: ExamMediaItem) => {
    setMediaMap((prev) => ({ ...prev, [newItem.id]: newItem }));
    const active = activeFieldRef.current;
    if (active && active.questionId === qId && active.el) {
      const el = active.el;
      const val = active.currentVal();
      const start = el.selectionStart ?? val.length;
      const end = el.selectionEnd ?? val.length;
      const token = active.inlineMode ? `[[media:${newItem.id}]]` : `\n[[media:${newItem.id}]]\n`;
      const updated = `${val.slice(0, start)}${token}${val.slice(end)}`.replace(/\n{3,}/g, '\n\n');
      active.apply(updated);
      setTimeout(() => {
        el.focus();
        const pos = Math.min(updated.length, start + token.length);
        el.setSelectionRange(pos, pos);
      }, 0);
      return;
    }
    // Fallback: insert at end of question prompt
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === qId
          ? { ...q, prompt: `${q.prompt}${q.prompt ? '\n' : ''}[[media:${newItem.id}]]` }
          : q,
      ),
    );
  };

  const handleReplaceMediaFile = async (occId: string, file: File) => {
    const res = await uploadTeacherImageFile(file);
    // Replace ONLY this occurrence's mediaId — other occurrences referencing the old mediaId remain untouched!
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
    qId: string,
    files: FileList | File[],
    targetApply: (val: string) => void,
    getCurrent: () => string,
    el: HTMLTextAreaElement | HTMLInputElement | null,
    inlineMode = false,
  ) => {
    const imgFiles = Array.from(files).filter((f) =>
      ['image/png', 'image/jpeg', 'image/webp'].includes(f.type),
    );
    if (imgFiles.length === 0) return;
    setSaveError('');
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
      targetApply(curText);
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? `${err.message} (Nội dung đang soạn vẫn được giữ nguyên — bạn có thể thử lại.)`
          : 'Tải ảnh thất bại. Nội dung đang soạn vẫn được giữ nguyên.',
      );
    }
  };

  const applySectionScoring = () => {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.type === 'mcq') return { ...q, points: p1Pt };
        if (q.type === 'true_false') return { ...q, points: p2Pt };
        if (q.type === 'short_answer') return { ...q, points: p3Pt };
        if (q.type === 'essay') return { ...q, points: p4Pt };
        return q;
      }),
    );
    setSections((prev) =>
      prev.map((s) => ({
        ...s,
        tfScoringMode: s.questionType === 'true_false' ? tfScoringMode : s.tfScoringMode,
        pointsPerQuestion:
          s.questionType === 'mcq'
            ? p1Pt
            : s.questionType === 'true_false'
              ? p2Pt
              : s.questionType === 'short_answer'
                ? p3Pt
                : p4Pt,
      })),
    );
    setScoringConfirmed(true);
  };

  const jumpToQuestion = (qId?: string) => {
    if (!qId) return;
    setHighlightedQId(qId);
    const el = document.getElementById(`word-q-${qId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => setHighlightedQId((cur) => (cur === qId ? null : cur)), 2600);
  };

  const handleSave = async (targetStatus: 'draft' | 'published', goAssign = false) => {
    setSaveError('');
    if (!title.trim()) {
      setSaveError('Vui lòng nhập tên đề bài.');
      return;
    }
    if (questions.length === 0) {
      setSaveError('Đề chưa có câu hỏi nào.');
      return;
    }
    if (targetStatus === 'published' && blockingErrors.length > 0) {
      setSaveError(
        `Chưa thể ${goAssign ? 'giao bài' : 'lưu đề chính thức'} vì còn ${blockingErrors.length} lỗi cần xử lý: ${blockingErrors[0].message}`,
      );
      if (blockingErrors[0].questionId) jumpToQuestion(blockingErrors[0].questionId);
      return;
    }

    setSaving(true);
    try {
      // Mark objective questions with complete answers as answerApproved = true
      const preparedQuestions: Question[] = questions.map((q, idx) => {
        const hasValidObjAns =
          q.type === 'mcq'
            ? Boolean(q.correctAnswer && /^[A-D]$/.test(q.correctAnswer.trim().toUpperCase()))
            : q.type === 'true_false'
              ? Boolean(q.subItems?.length && q.subItems.every((s) => typeof s.correct === 'boolean'))
              : q.type === 'short_answer'
                ? q.correctAnswer !== undefined && q.correctAnswer.trim() !== ''
                : false;
        return {
          ...q,
          number: idx + 1,
          answerApproved: q.type === 'essay' ? false : hasValidObjAns,
        };
      });

      const updatedSections: ExamSection[] = sections.map((sec) => {
        const secQs = preparedQuestions.filter((q) => q.sectionKey === sec.key);
        return {
          ...sec,
          tfScoringMode: sec.questionType === 'true_false' ? tfScoringMode : sec.tfScoringMode,
          totalPoints: Math.round(secQs.reduce((a, b) => a + (b.points || 0), 0) * 100) / 100,
        };
      });

      const payload = {
        title: title.trim(),
        grade,
        category,
        source: 'word' as const,
        difficulty,
        topic,
        durationMinutes,
        maxAttempts,
        maxScore,
        status: targetStatus,
        schoolName: schoolName.trim() || undefined,
        examSubtitle: examSubtitle.trim() || undefined,
        subjectName: subjectName.trim() || undefined,
        schoolYearLabel: schoolYearLabel.trim() || undefined,
        sections: updatedSections,
        tfScoringMode,
        scoringConfirmed,
        boundaryConfirmed,
        mediaMap,
        importIssues: liveIssues,
        wordStats,
        questions: preparedQuestions,
      };

      const saved: Exam = isEditingExisting && initialExam?.id
        ? await apiFetch<Exam>(`/api/teacher/exams/${initialExam.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiFetch<Exam>('/api/teacher/exams', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      onSaved(saved, goAssign);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Không thể lưu đề bài.');
    } finally {
      setSaving(false);
    }
  };

  // Group questions by actual sections in original order
  const groupedSections = useMemo(() => {
    if (sections.length === 0) {
      return [
        {
          section: { key: 'I' as SectionKey, title: 'Danh sách câu hỏi', questionType: 'mcq' as QuestionType },
          items: questions,
        },
      ];
    }
    return sections.map((sec) => ({
      section: sec,
      items: questions.filter((q) => q.sectionKey === sec.key),
    }));
  }, [sections, questions]);

  // =========================================================================
  // PHASE 1: UPLOAD & PROGRESS SCREEN
  // =========================================================================
  if (phase === 'upload') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Quay lại kho đề
            </button>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">Nạp đề từ file Word (.docx)</h1>
              <p className="text-xs text-slate-500">
                Đọc trực tiếp bố cục Word, công thức MathType/OMML, hình minh họa gốc và bảng đáp án — hoạt động không cần AI / Gemini API Key.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-[24px] bg-white p-6 sm:p-8 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-6">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (!parsing) {
                handleSelectWordFile(e.dataTransfer.files?.[0] || null);
              }
            }}
            className={`rounded-2xl border-2 border-dashed p-8 sm:p-12 text-center transition ${
              dragOver
                ? 'border-indigo-500 bg-indigo-50/70'
                : 'border-slate-300 bg-slate-50/60 hover:border-indigo-400'
            }`}
          >
            <div className="mx-auto w-16 h-16 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center mb-4">
              {parsing ? <Loader2 className="w-8 h-8 animate-spin" /> : <FileUp className="w-8 h-8" />}
            </div>

            {parsing ? (
              <div className="max-w-lg mx-auto space-y-4">
                <h2 className="text-lg font-extrabold text-slate-900">
                  Đang nạp đề: {selectedFileName}
                </h2>
                <div className="space-y-2 text-left">
                  {PARSE_STAGES.map((label, idx) => {
                    const done = idx < parseStageIdx;
                    const active = idx === parseStageIdx;
                    return (
                      <div
                        key={label}
                        className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2 text-xs font-bold ${
                          done
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : active
                              ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                              : 'bg-white text-slate-400 border border-slate-100'
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : active ? (
                          <Loader2 className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />
                        ) : (
                          <span className="w-4 h-4 rounded-full border border-slate-300 shrink-0" />
                        )}
                        <span>{label}</span>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={handleCancelParse}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 px-4 py-2 text-xs font-bold text-rose-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  Hủy đọc file
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <h2 className="text-lg sm:text-xl font-extrabold text-slate-900">
                  Kéo thả file Word (.docx) vào đây hoặc bấm để chọn tệp
                </h2>
                <p className="text-sm text-slate-600 max-w-xl mx-auto">
                  Hỗ trợ đầy đủ 4 phần chuẩn BGD 2025 (Trắc nghiệm A–D, Đúng/Sai a–d, Trả lời ngắn, Tự luận), công thức MathType, Word Equation (OMML) và bảo toàn nguyên bản hình minh họa (PNG, JPG, WebP, EMF, WMF).
                </p>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  <label className="btn-primary-gradient inline-flex items-center gap-2 rounded-2xl px-6 py-3 text-sm font-bold text-white shadow-md cursor-pointer">
                    <FileText className="w-4 h-4" />
                    Chọn file Word (.docx)
                    <input
                      type="file"
                      accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      className="hidden"
                      onChange={(e) => {
                        handleSelectWordFile(e.target.files?.[0] || null);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {uploadError && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm font-semibold text-rose-800 flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
              <div>{uploadError}</div>
            </div>
          )}

          {/* .doc guidance & guarantees */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="rounded-2xl bg-amber-50/80 border border-amber-200 p-4 space-y-1.5 text-amber-950">
              <div className="font-extrabold flex items-center gap-1.5">
                <Info className="w-4 h-4 text-amber-600" />
                Nếu thầy/cô đang dùng file Word cũ (.doc)
              </div>
              <p>
                Mở file bằng Microsoft Word → chọn <strong>File</strong> → <strong>Save As (Lưu thành)</strong> → chọn định dạng <strong>Word Document (*.docx)</strong> → nhấn Lưu rồi nạp lại tệp <code>.docx</code> đó.
              </p>
            </div>
            <div className="rounded-2xl bg-emerald-50/80 border border-emerald-200 p-4 space-y-1.5 text-emerald-950">
              <div className="font-extrabold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Cam kết bảo toàn dữ liệu gốc
              </div>
              <p>
                Hệ thống giữ nguyên câu chữ, số câu, hình vẽ gốc và bảng đáp án trong file Word; <strong>không gửi đề lên AI</strong>, <strong>không vẽ lại hình</strong> và <strong>không ghi đè đề cũ</strong>.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // PHASE 2: FULL REVIEW, EDIT, IMAGE ATTACH, STUDENT PREVIEW & SAVE/ASSIGN
  // =========================================================================
  return (
    <div className="space-y-6">
      {/* Hidden input for quick broken image replacement */}
      <input
        ref={quickReplaceInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          const occId = quickReplaceOccRef.current;
          e.currentTarget.value = '';
          if (!f || !occId) return;
          try {
            await handleReplaceMediaFile(occId, f);
          } catch (err) {
            setSaveError(err instanceof Error ? err.message : 'Gắn lại ảnh thất bại.');
          }
        }}
      />

      {/* Top Sticky Action Header */}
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
              {isEditingExisting ? 'Chỉnh sửa đề Word' : 'Duyệt đề nạp từ file Word'}
            </h1>
            <p className="text-xs text-slate-500">
              Tổng điểm các câu: <strong className={summaryStats.totalPoints !== maxScore ? 'text-rose-600' : 'text-emerald-700'}>{summaryStats.totalPoints}</strong> / {maxScore}
              {!isEditingExisting && ' · Tạo đề mới, không ghi đè đề cũ'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isEditingExisting && (
            <button
              type="button"
              onClick={() => {
                setPhase('upload');
                setUploadError('');
                setSaveError('');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Chọn lại file
            </button>
          )}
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
            onClick={() => handleSave('draft', false)}
            className="rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            Lưu nháp
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave('published', false)}
            className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Đang lưu...' : 'Lưu đề'}
          </button>
          {canAssign && (
            <button
              type="button"
              disabled={saving || blockingErrors.length > 0}
              onClick={() => handleSave('published', true)}
              title={
                blockingErrors.length > 0
                  ? `Cần xử lý ${blockingErrors.length} lỗi trước khi giao bài`
                  : 'Lưu đề và chuyển sang màn hình Giao bài'
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] disabled:bg-slate-300 disabled:cursor-not-allowed px-4 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
              <Send className="w-4 h-4" />
              Giao bài
            </button>
          )}
        </div>
      </div>

      {saveError && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-semibold text-rose-700 flex items-start gap-2">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div className="rounded-2xl bg-white border border-slate-100 p-3.5 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">Số phần / Số câu</div>
          <div className="mt-1 text-xl font-extrabold text-indigo-700 tabular-nums">
            {summaryStats.sectionCount} phần · {summaryStats.totalQuestions} câu
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-100 p-3.5 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">Phần I (A–D)</div>
          <div className="mt-1 text-xl font-extrabold text-slate-900 tabular-nums">
            {summaryStats.mcqCount} câu <span className="text-xs font-semibold text-slate-500">({summaryStats.mcqOptionsCount} PA)</span>
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-100 p-3.5 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">Phần II (Đúng/Sai)</div>
          <div className="mt-1 text-xl font-extrabold text-slate-900 tabular-nums">
            {summaryStats.tfCount} câu <span className="text-xs font-semibold text-slate-500">({summaryStats.tfSubCount} ý)</span>
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-100 p-3.5 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">Phần III (Trả lời ngắn)</div>
          <div className="mt-1 text-xl font-extrabold text-slate-900 tabular-nums">
            {summaryStats.saCount} câu
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-100 p-3.5 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">Phần IV (Tự luận)</div>
          <div className="mt-1 text-xl font-extrabold text-slate-900 tabular-nums">
            {summaryStats.essayCount} câu
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-100 p-3.5 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">MathType / Hình gốc</div>
          <div className="mt-1 text-sm font-extrabold text-emerald-700 tabular-nums">
            {wordStats
              ? `${wordStats.mathTypeTotal} MT (${wordStats.mathTypeInExam}+${wordStats.mathTypeInAnswer}) · ${wordStats.imageCount} hình`
              : `${Object.values(mediaMap).filter((m) => m.kind === 'image').length} hình`}
          </div>
        </div>
      </div>

      {/* Clickable Issues & Blocking Alert Panel */}
      {liveIssues.length > 0 && (
        <div
          className={`rounded-[22px] border p-5 space-y-3 ${
            blockingErrors.length > 0
              ? 'bg-rose-50/70 border-rose-200'
              : 'bg-amber-50/70 border-amber-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-extrabold text-sm text-slate-900">
              <ShieldAlert className={`w-5 h-5 ${blockingErrors.length > 0 ? 'text-rose-600' : 'text-amber-600'}`} />
              <span>
                Danh sách kiểm tra ({liveIssues.length} mục
                {blockingErrors.length > 0 ? ` — ${blockingErrors.length} lỗi đang chặn Giao bài` : ''})
              </span>
            </div>
            {wordStats?.boundaryStatus === 'ambiguous' && (
              <label className="inline-flex items-center gap-2 text-xs font-bold text-rose-800 cursor-pointer bg-white px-3 py-1.5 rounded-xl border border-rose-200">
                <input
                  type="checkbox"
                  checked={boundaryConfirmed}
                  onChange={(e) => setBoundaryConfirmed(e.target.checked)}
                />
                Tôi đã kiểm tra và xác nhận ranh giới Đề thi / Đáp án
              </label>
            )}
          </div>

          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {liveIssues.map((iss) => (
              <div
                key={iss.id}
                onClick={() => jumpToQuestion(iss.questionId)}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold border transition ${
                  iss.questionId ? 'cursor-pointer hover:bg-white' : ''
                } ${
                  iss.severity === 'error'
                    ? 'bg-white/85 border-rose-200 text-rose-800'
                    : 'bg-white/85 border-amber-200 text-amber-900'
                }`}
              >
                <span>{iss.message}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {iss.mediaOccurrenceId && (iss.code === 'MISSING_MEDIA' || iss.code === 'UNRENDERABLE_MEDIA') && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        quickReplaceOccRef.current = iss.mediaOccurrenceId!;
                        quickReplaceInputRef.current?.click();
                      }}
                      className="rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                    >
                      Gắn lại ảnh ngay
                    </button>
                  )}
                  {iss.questionId && (
                    <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                      Tới câu →
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Header Metadata & Scoring Config */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Metadata Card */}
        <div className="xl:col-span-2 rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-xs font-bold text-slate-700 mb-1">Tên đề bài (đọc từ nội dung file) *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-bold focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Môn / Bộ sách</label>
            <input
              type="text"
              value={subjectName}
              onChange={(e) => setSubjectName(e.target.value)}
              placeholder="Ví dụ: TOÁN 11 – KẾT NỐI TRI THỨC"
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Trường / Đơn vị</label>
            <input
              type="text"
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Năm học</label>
            <input
              type="text"
              value={schoolYearLabel}
              onChange={(e) => setSchoolYearLabel(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Khối</label>
            <select
              value={grade}
              onChange={(e) => setGrade(Number(e.target.value) as GradeLevel)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold"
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
              onChange={(e) => setCategory(e.target.value as ExamCategory)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs"
            >
              {EXAM_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Chủ đề / Mức độ</label>
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                className="h-10 px-2 rounded-xl border border-slate-200 bg-white text-xs"
              >
                {MATH_TOPICS.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                className="h-10 px-2 rounded-xl border border-slate-200 bg-white text-xs"
              >
                {DIFFICULTY_LEVELS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:col-span-2 lg:col-span-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Thời gian (phút)</label>
              <input
                type="number"
                min={1}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Số lần làm</label>
              <input
                type="number"
                min={1}
                value={maxAttempts}
                onChange={(e) => setMaxAttempts(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Tổng thang điểm</label>
              <input
                type="number"
                min={1}
                step="0.5"
                value={maxScore}
                onChange={(e) => setMaxScore(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-bold tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Scoring Scale Card */}
        <div className="rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-slate-900">Thang điểm từng phần</h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                scoringConfirmed ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
              }`}
            >
              {scoringConfirmed ? 'Đã xác nhận' : 'Cần GV xác nhận'}
            </span>
          </div>

          {proposedScoring?.needsConfirmation && !scoringConfirmed && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900">
              Một số mức điểm trong hướng dẫn chấm chưa rõ hoàn toàn. Vui lòng kiểm tra mức đề xuất bên dưới rồi bấm <strong>Áp dụng &amp; Xác nhận</strong>.
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div>
              <label className="block font-bold text-slate-600 mb-1">Phần I / câu</label>
              <input
                type="number"
                step="0.05"
                min={0}
                value={p1Pt}
                onChange={(e) => setP1Pt(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-xl border border-slate-200 font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Phần II / câu</label>
              <input
                type="number"
                step="0.1"
                min={0}
                value={p2Pt}
                onChange={(e) => setP2Pt(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-xl border border-slate-200 font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Phần III / câu</label>
              <input
                type="number"
                step="0.05"
                min={0}
                value={p3Pt}
                onChange={(e) => setP3Pt(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-xl border border-slate-200 font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Phần IV / câu</label>
              <input
                type="number"
                step="0.25"
                min={0}
                value={p4Pt}
                onChange={(e) => setP4Pt(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-xl border border-slate-200 font-bold tabular-nums"
              />
            </div>
          </div>

          <div className="text-xs">
            <label className="block font-bold text-slate-600 mb-1">Cách chấm Phần II (Đúng/Sai)</label>
            <select
              value={tfScoringMode}
              onChange={(e) => setTfScoringMode(e.target.value as TfScoringMode)}
              className="w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-white font-semibold"
            >
              <option value="bgd_2025">Chuẩn BGD 2025 (0→0 · 1→0,1 · 2→0,25 · 3→0,5 · 4→1đ)</option>
              <option value="linear">Chia đều từng ý (mỗi ý 0,25đ)</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="text-xs font-bold">
              Tổng điểm:{' '}
              <span className={summaryStats.totalPoints !== maxScore ? 'text-rose-600' : 'text-emerald-700'}>
                {summaryStats.totalPoints} / {maxScore}
              </span>
            </div>
            <button
              type="button"
              onClick={applySectionScoring}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              Áp dụng &amp; Xác nhận
            </button>
          </div>

          {summaryStats.totalPoints !== maxScore && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] font-semibold text-rose-700">
              Cảnh báo: Tổng điểm các câu ({summaryStats.totalPoints}) đang lệch với thang điểm đã chọn ({maxScore}).
            </div>
          )}
        </div>
      </div>

      {/* Section-by-Section Questions Editor */}
      {groupedSections.map(({ section, items }) => (
        <div key={section.key} className="space-y-4">
          {/* Section Banner */}
          <div className="rounded-2xl bg-gradient-to-r from-[#eef2ff] to-[#ecfeff] border border-indigo-200/70 p-4 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-extrabold text-base text-indigo-950">{section.title}</div>
              <span className="rounded-full bg-white px-3 py-0.5 text-xs font-bold text-indigo-700 border border-indigo-100">
                {items.length} câu ·{' '}
                {Math.round(items.reduce((a, q) => a + (q.points || 0), 0) * 100) / 100} điểm
              </span>
            </div>
            {section.instructions && (
              <div className="text-xs text-slate-700 whitespace-pre-wrap">{section.instructions}</div>
            )}
          </div>

          {items.map((q) => {
            const qIssues = liveIssues.filter((i) => i.questionId === q.id);
            const hasErr = qIssues.some((i) => i.severity === 'error');
            const isHighlighted = highlightedQId === q.id;

            return (
              <div
                id={`word-q-${q.id}`}
                key={q.id}
                className={`rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border transition space-y-4 ${
                  isHighlighted
                    ? 'border-indigo-500 ring-4 ring-indigo-500/20'
                    : hasErr
                      ? 'border-rose-300'
                      : 'border-slate-100'
                }`}
              >
                {/* Question Header Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-extrabold text-base text-indigo-700">
                      Câu {q.originalNumber ?? q.number}
                    </span>
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700">
                      {q.type === 'mcq'
                        ? 'Trắc nghiệm A–D'
                        : q.type === 'true_false'
                          ? 'Đúng / Sai (4 ý)'
                          : q.type === 'short_answer'
                            ? 'Trả lời ngắn'
                            : 'Tự luận'}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="text-xs font-bold text-slate-500">Điểm:</span>
                      <input
                        type="number"
                        step="0.05"
                        min={0}
                        value={q.points}
                        onChange={(e) => updateQuestion(q.id, { points: Number(e.target.value) })}
                        className="w-16 h-8 px-2 rounded-lg border border-slate-200 text-xs font-bold tabular-nums"
                      />
                    </div>
                    {hasErr && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-extrabold text-rose-700">
                        <AlertTriangle className="w-3 h-3" />
                        Cần kiểm tra
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <ImageAttachButton
                      label="Đính kèm hình ảnh"
                      onUploaded={(item) => insertImageIntoQuestion(q.id, item)}
                      onError={(msg) => setSaveError(msg)}
                    />
                    <button
                      type="button"
                      onClick={() => setQuestions((prev) => prev.filter((x) => x.id !== q.id))}
                      className="inline-flex items-center gap-1 rounded-xl bg-rose-50 hover:bg-rose-100 px-2.5 py-1.5 text-xs font-bold text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Xóa câu
                    </button>
                  </div>
                </div>

                {/* Per-question inline errors */}
                {qIssues.length > 0 && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 space-y-1 text-xs font-semibold text-rose-800">
                    {qIssues.map((iss) => (
                      <div key={iss.id}>• {iss.message}</div>
                    ))}
                  </div>
                )}

                {/* Prompt Editor + Live Faithful Preview */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Nội dung câu hỏi (dán ảnh Ctrl+V hoặc kéo thả ảnh PNG/JPG/WebP trực tiếp vào đây)
                    </label>
                    <textarea
                      rows={4}
                      value={q.prompt}
                      onFocus={(e) => {
                        activeFieldRef.current = {
                          questionId: q.id,
                          el: e.currentTarget,
                          currentVal: () => q.prompt,
                          apply: (v) => updateQuestion(q.id, { prompt: v }),
                          inlineMode: false,
                        };
                      }}
                      onChange={(e) => updateQuestion(q.id, { prompt: e.target.value })}
                      onPaste={(e) => {
                        const files = e.clipboardData?.files;
                        if (files && files.length > 0) {
                          e.preventDefault();
                          handlePasteOrDropOnField(
                            q.id,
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
                            q.id,
                            e.dataTransfer.files,
                            (v) => updateQuestion(q.id, { prompt: v }),
                            () => q.prompt,
                            e.currentTarget,
                            false,
                          );
                        }
                      }}
                      className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono leading-relaxed focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div className="rounded-xl bg-[#f8fafc] border border-slate-200 p-3.5">
                    <div className="text-[11px] font-bold uppercase text-slate-400 mb-1.5">
                      Xem trước đúng bố cục Word
                    </div>
                    <div className="text-sm text-slate-900">
                      <RichMathContent
                        text={q.prompt}
                        mediaMap={mediaMap}
                        enableLightbox
                        onReplaceMissingMedia={(occId) => {
                          quickReplaceOccRef.current = occId;
                          quickReplaceInputRef.current?.click();
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Phần I: MCQ Options A-D */}
                {q.type === 'mcq' && q.options && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {q.options.map((opt) => {
                      const isCorrect = q.correctAnswer?.toUpperCase() === opt.key;
                      return (
                        <div
                          key={opt.key}
                          className={`rounded-xl border p-3 space-y-2 ${
                            isCorrect ? 'border-emerald-400 bg-emerald-50/40' : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="radio"
                                name={`word_mcq_${q.id}`}
                                checked={isCorrect}
                                onChange={() => updateQuestion(q.id, { correctAnswer: opt.key, needsReview: false })}
                              />
                              <span className="font-extrabold text-sm text-slate-900">Phương án {opt.key}</span>
                              {isCorrect && (
                                <span className="rounded-md bg-emerald-600 text-white px-2 py-0.5 text-[10px] font-bold">
                                  Đáp án đúng
                                </span>
                              )}
                            </label>
                            <ImageAttachButton
                              label="Ảnh PA"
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
                              onError={(msg) => setSaveError(msg)}
                            />
                          </div>

                          <input
                            type="text"
                            value={opt.text}
                            onFocus={(e) => {
                              activeFieldRef.current = {
                                questionId: q.id,
                                el: e.currentTarget,
                                currentVal: () => opt.text,
                                apply: (v) =>
                                  updateQuestion(q.id, {
                                    options: q.options?.map((o) => (o.key === opt.key ? { ...o, text: v } : o)),
                                  }),
                                inlineMode: true,
                              };
                            }}
                            onChange={(e) =>
                              updateQuestion(q.id, {
                                options: q.options?.map((o) =>
                                  o.key === opt.key ? { ...o, text: e.target.value } : o,
                                ),
                              })
                            }
                            onPaste={(e) => {
                              const files = e.clipboardData?.files;
                              if (files && files.length > 0) {
                                e.preventDefault();
                                handlePasteOrDropOnField(
                                  q.id,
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
                            className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-mono focus:outline-none focus:border-indigo-500"
                          />

                          <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-sm min-h-[34px]">
                            <RichMathContent
                              text={opt.text}
                              mediaMap={mediaMap}
                              enableLightbox
                              onReplaceMissingMedia={(occId) => {
                                quickReplaceOccRef.current = occId;
                                quickReplaceInputRef.current?.click();
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Phần II: True/False Sub-Items a), b), c), d) */}
                {q.type === 'true_false' && q.subItems && (
                  <div className="space-y-2.5">
                    {q.subItems.map((sub) => (
                      <div
                        key={sub.key}
                        className={`rounded-xl border p-3 space-y-2 ${
                          typeof sub.correct !== 'boolean'
                            ? 'border-rose-300 bg-rose-50/30'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-sm text-indigo-700">Ý {sub.key})</span>
                            <select
                              value={sub.correct === true ? 'true' : sub.correct === false ? 'false' : ''}
                              onChange={(e) => {
                                const v = e.target.value;
                                updateQuestion(q.id, {
                                  subItems: q.subItems?.map((s) =>
                                    s.key === sub.key
                                      ? { ...s, correct: v === 'true' ? true : v === 'false' ? false : undefined }
                                      : s,
                                  ),
                                });
                              }}
                              className={`h-8 px-2.5 rounded-lg border text-xs font-bold ${
                                sub.correct === true
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : sub.correct === false
                                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                                    : 'border-amber-300 bg-amber-50 text-amber-800'
                              }`}
                            >
                              <option value="">-- Chưa có đáp án --</option>
                              <option value="true">Đúng (Đ)</option>
                              <option value="false">Sai (S)</option>
                            </select>
                          </div>

                          <ImageAttachButton
                            label={`Ảnh ý ${sub.key})`}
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
                            onError={(msg) => setSaveError(msg)}
                          />
                        </div>

                        <input
                          type="text"
                          value={sub.text}
                          onFocus={(e) => {
                            activeFieldRef.current = {
                              questionId: q.id,
                              el: e.currentTarget,
                              currentVal: () => sub.text,
                              apply: (v) =>
                                updateQuestion(q.id, {
                                  subItems: q.subItems?.map((s) => (s.key === sub.key ? { ...s, text: v } : s)),
                                }),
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
                                q.id,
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
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-mono"
                        />

                        <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-sm">
                          <RichMathContent
                            text={sub.text}
                            mediaMap={mediaMap}
                            enableLightbox
                            onReplaceMissingMedia={(occId) => {
                              quickReplaceOccRef.current = occId;
                              quickReplaceInputRef.current?.click();
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Phần III: Short Answer */}
                {q.type === 'short_answer' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="text-xs font-bold text-slate-700">
                      Đáp số gốc (lưu dạng chuỗi — giữ nguyên "0", dấu âm, dấu phẩy):
                    </label>
                    <input
                      type="text"
                      value={q.correctAnswer ?? ''}
                      onChange={(e) => updateQuestion(q.id, { correctAnswer: e.target.value })}
                      placeholder="Ví dụ: 0 hoặc -2,5 hoặc 640"
                      className={`w-48 h-10 px-3 rounded-xl border text-sm font-extrabold ${
                        q.correctAnswer !== undefined && q.correctAnswer.trim() !== ''
                          ? 'border-emerald-400 bg-emerald-50/40 text-emerald-900'
                          : 'border-rose-300 bg-rose-50/40 text-rose-900'
                      }`}
                    />
                  </div>
                )}

                {/* Phần IV: Essay Sub-Items & Teacher-Only Rubric */}
                {q.type === 'essay' && (
                  <div className="space-y-3">
                    {q.essaySubItems && q.essaySubItems.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-extrabold text-slate-700">
                          Các ý tự luận trực thuộc câu (không tạo nút Đúng/Sai):
                        </div>
                        {q.essaySubItems.map((es) => (
                          <div key={es.key} className="rounded-xl border border-slate-200 p-3 space-y-1.5 bg-slate-50/60">
                            <div className="flex items-center gap-2">
                              <span className="font-extrabold text-sm text-indigo-700">{es.key})</span>
                              <input
                                type="text"
                                value={es.text}
                                onFocus={(e) => {
                                  activeFieldRef.current = {
                                    questionId: q.id,
                                    el: e.currentTarget,
                                    currentVal: () => es.text,
                                    apply: (v) =>
                                      updateQuestion(q.id, {
                                        essaySubItems: q.essaySubItems?.map((x) =>
                                          x.key === es.key ? { ...x, text: v } : x,
                                        ),
                                      }),
                                    inlineMode: true,
                                  };
                                }}
                                onChange={(e) =>
                                  updateQuestion(q.id, {
                                    essaySubItems: q.essaySubItems?.map((x) =>
                                      x.key === es.key ? { ...x, text: e.target.value } : x,
                                    ),
                                  })
                                }
                                className="flex-1 h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                              />
                              <ImageAttachButton
                                label={`Ảnh ${es.key})`}
                                compact
                                onUploaded={(item) => {
                                  setMediaMap((prev) => ({ ...prev, [item.id]: item }));
                                  updateQuestion(q.id, {
                                    essaySubItems: q.essaySubItems?.map((x) =>
                                      x.key === es.key
                                        ? { ...x, text: `${x.text}${x.text ? ' ' : ''}[[media:${item.id}]]` }
                                        : x,
                                    ),
                                  });
                                }}
                                onError={(msg) => setSaveError(msg)}
                              />
                            </div>
                            <div className="text-sm pl-6">
                              <RichMathContent text={es.text} mediaMap={mediaMap} enableLightbox />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="rounded-xl bg-amber-50/60 border border-amber-200 p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-extrabold text-amber-950">
                          Hướng dẫn chấm / Lời giải tự luận (Lưu riêng cho giáo viên — KHÔNG gửi cho học sinh)
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(q.manualGradingConfirmed)}
                            onChange={(e) => updateQuestion(q.id, { manualGradingConfirmed: e.target.checked })}
                          />
                          Xác nhận chấm thủ công
                        </label>
                      </div>
                      <textarea
                        rows={3}
                        value={q.gradingRubric || ''}
                        onChange={(e) => updateQuestion(q.id, { gradingRubric: e.target.value })}
                        placeholder="Nhập lời giải chi tiết và biểu điểm chấm tự luận (hoặc đánh dấu Xác nhận chấm thủ công nếu chưa có hướng dẫn chấm)..."
                        className="w-full rounded-xl border border-amber-200 bg-white p-2.5 text-xs"
                      />
                    </div>
                  </div>
                )}

                {/* Per-Question Image Attachment Manager (Resize locked ratio, Caption, Move, Replace, Reuse, Remove) */}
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
                    const newOcc: ExamMediaItem = {
                      id: makeNewOccurrenceId(),
                      mediaId: src.mediaId,
                      mimeType: src.mimeType,
                      filename: src.filename,
                      kind: 'image',
                      displayWidthPx: src.displayWidthPx || 320,
                      status: 'ok',
                    };
                    insertImageIntoQuestion(q.id, newOcc);
                  }}
                />
              </div>
            );
          })}
        </div>
      ))}

      {/* Student Preview Modal (Desktop & Mobile simulation, ZERO answers/rubrics shown!) */}
      {showStudentPreview && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-[26px] bg-[#f4f6fd] shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="bg-white px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Xem như học sinh (Đã ẩn toàn bộ đáp án &amp; hướng dẫn chấm)
                </h3>
                <p className="text-xs text-slate-500">
                  Bấm vào bất kỳ hình minh họa nào để kiểm tra phóng to tại chỗ.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewViewport('desktop')}
                  className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                    previewViewport === 'desktop' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  Máy tính
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewViewport('mobile')}
                  className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                    previewViewport === 'mobile' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Điện thoại
                </button>
                <button
                  type="button"
                  onClick={() => setShowStudentPreview(false)}
                  className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex justify-center">
              <div
                className={`w-full space-y-5 transition-all ${
                  previewViewport === 'mobile' ? 'max-w-[390px] bg-[#f4f6fd] rounded-3xl border-4 border-slate-800 p-3 shadow-xl' : 'max-w-4xl'
                }`}
              >
                <div className="rounded-2xl bg-white p-5 border border-slate-200 text-center space-y-1">
                  {schoolName && <div className="text-xs font-bold uppercase text-slate-500">{schoolName}</div>}
                  <div className="text-lg font-extrabold text-slate-900">{title}</div>
                  <div className="text-xs font-semibold text-indigo-700">
                    {subjectName && `${subjectName} · `}Thời gian: {durationMinutes} phút · Thang điểm {maxScore}
                  </div>
                </div>

                {groupedSections.map(({ section, items }) => (
                  <div key={section.key} className="space-y-3">
                    <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-3.5">
                      <div className="font-extrabold text-sm text-indigo-950">{section.title}</div>
                      {section.instructions && (
                        <div className="text-xs text-slate-700 mt-0.5">{section.instructions}</div>
                      )}
                    </div>

                    {items.map((q) => (
                      <div key={q.id} className="rounded-2xl bg-white p-4 sm:p-5 border border-slate-200 space-y-3">
                        <div className="text-sm text-slate-900">
                          <strong className="text-indigo-700 mr-1.5">Câu {q.originalNumber ?? q.number}.</strong>
                          <RichMathContent text={q.prompt} mediaMap={mediaMap} enableLightbox />
                        </div>

                        {q.type === 'mcq' && q.options && (
                          <div className={previewViewport === 'mobile' ? 'space-y-2' : 'grid grid-cols-2 gap-2.5'}>
                            {q.options.map((opt) => (
                              <div
                                key={opt.key}
                                className="rounded-xl border border-slate-200 px-3 py-2 text-sm flex items-center gap-2"
                              >
                                <span className="w-6 h-6 rounded-md bg-slate-100 text-slate-700 text-xs font-extrabold flex items-center justify-center shrink-0">
                                  {opt.key}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <RichMathContent text={opt.text} mediaMap={mediaMap} enableLightbox />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {q.type === 'true_false' && q.subItems && (
                          <div className="space-y-2">
                            {q.subItems.map((sub) => (
                              <div
                                key={sub.key}
                                className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-sm"
                              >
                                <div className="flex-1 min-w-[160px]">
                                  <strong className="text-indigo-700 mr-1.5">{sub.key})</strong>
                                  <RichMathContent text={sub.text} mediaMap={mediaMap} enableLightbox />
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-600">
                                    Đúng
                                  </span>
                                  <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-600">
                                    Sai
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {q.type === 'short_answer' && (
                          <input
                            type="text"
                            disabled
                            placeholder="Ô nhập đáp số của học sinh..."
                            className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                          />
                        )}

                        {q.type === 'essay' && (
                          <div className="space-y-2">
                            {q.essaySubItems?.map((es) => (
                              <div key={es.key} className="text-sm pl-3 border-l-2 border-indigo-200">
                                <strong className="text-indigo-700 mr-1.5">{es.key})</strong>
                                <RichMathContent text={es.text} mediaMap={mediaMap} enableLightbox />
                              </div>
                            ))}
                            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500">
                              Khu vực học sinh nhập lời giải tự luận nhiều dòng, gõ công thức Toán và đính kèm ảnh bài làm.
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
