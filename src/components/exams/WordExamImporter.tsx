import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Code2,
  Eye,
  FileSearch,
  FileText,
  FileUp,
  Filter,
  ImagePlus,
  Info,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sigma,
  SlidersHorizontal,
  Smartphone,
  Table2,
  Wrench,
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
  type ExamTableData,
  type GradeLevel,
  type Question,
  type QuestionType,
  type SectionKey,
  type SubmissionAnswerValue,
  type TfScoringMode,
  type TfScoringTiers,
  type UnmatchedSolutionItem,
  type WordImportIssue,
  type WordImportStats,
  type WordOriginalBlock,
} from '../../types';
import { apiFetch, getAuthToken } from '../../lib/api';
import { preloadMediaIds, uploadTeacherImageFile } from '../../lib/mediaCache';
import { RichMathContent } from '../RichMathContent';
import { QuestionCardView } from '../QuestionCardView';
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
  'Đọc gói OOXML (.docx): document.xml, styles.xml, numbering.xml và quan hệ tệp',
  'Xử lý công thức MathType OLE / Word Equation (OMML) và giữ nguyên hình vẽ gốc',
  'Tách các phần, câu hỏi, bảng biểu và đọc dấu gạch chân đáp án',
  'Tự động ghép đáp án, tách lời giải và đọc thang điểm chuẩn',
  'Kiểm tra lỗi thiếu hình, xung đột đáp án và mở màn hình duyệt thẻ',
];

const FORMULA_PRESETS: { label: string; tex: string }[] = [
  { label: 'Phân số a/b', tex: '\\frac{a}{b}' },
  { label: 'Căn bậc 2', tex: '\\sqrt{x}' },
  { label: 'Căn bậc 3', tex: '\\sqrt[3]{a^2}' },
  { label: 'Lũy thừa', tex: 'x^{2}' },
  { label: 'Chỉ số dưới', tex: 'u_{n}' },
  { label: 'Tích phân', tex: '\\int_{0}^{2} (3t^2+1)\\,dt' },
  { label: 'Giới hạn', tex: '\\lim_{x \\to +\\infty} f(x)' },
  { label: 'Vectơ AB', tex: '\\overrightarrow{AB}' },
  { label: 'Tập ℝ', tex: '\\mathbb{R}' },
  { label: 'Vô cùng ∞', tex: '\\infty' },
  { label: 'Tương đương ⇔', tex: '\\Leftrightarrow' },
  { label: 'Hệ phương trình', tex: '\\begin{cases} x + y = 1 \\\\ x - y = 3 \\end{cases}' },
];

function extractAllMediaIdsFromMap(mediaMap: Record<string, ExamMediaItem>, questions: Question[]): string[] {
  const ids: string[] = [];
  Object.values(mediaMap).forEach((m) => {
    if (m.mediaId) ids.push(m.mediaId);
  });
  questions.forEach((q) => {
    if (q.audioMediaId) ids.push(q.audioMediaId);
  });
  return Array.from(new Set(ids));
}

function collectMediaTokens(text?: string): string[] {
  if (!text) return [];
  const out: string[] = [];
  const re = /\[\[media:([a-zA-Z0-9_-]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[1]);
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

  // Core Shared Exam State (shared between Thẻ and Mã modes!)
  const [title, setTitle] = useState(initialExam?.title || '');
  const [editingTitleInline, setEditingTitleInline] = useState(false);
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
  const [tfScoringTiers, setTfScoringTiers] = useState<TfScoringTiers>(
    initialExam?.tfScoringTiers || { one: 0.1, two: 0.25, three: 0.5, four: 1.0 },
  );
  const [scoringConfirmed, setScoringConfirmed] = useState(Boolean(initialExam?.scoringConfirmed ?? true));
  const [boundaryConfirmed, setBoundaryConfirmed] = useState(Boolean(initialExam?.boundaryConfirmed ?? true));
  const [tfUnderlineDetected, setTfUnderlineDetected] = useState(Boolean(initialExam?.tfUnderlineConventionDetected));
  const [tfUnderlineConfirmed, setTfUnderlineConfirmed] = useState(Boolean(initialExam?.tfUnderlineConventionConfirmed));

  const [sections, setSections] = useState<ExamSection[]>(initialExam?.sections || []);
  const [questions, setQuestions] = useState<Question[]>(initialExam?.questions || []);
  const [mediaMap, setMediaMap] = useState<Record<string, ExamMediaItem>>(initialExam?.mediaMap || {});
  const [tableMap, setTableMap] = useState<Record<string, ExamTableData>>(initialExam?.tableMap || {});
  const [wordOriginalBlocks, setWordOriginalBlocks] = useState<WordOriginalBlock[]>(
    initialExam?.wordOriginalBlocks || [],
  );
  const [unmatchedSolutions, setUnmatchedSolutions] = useState<UnmatchedSolutionItem[]>(
    initialExam?.unmatchedSolutions || [],
  );
  const [wordStats, setWordStats] = useState<WordImportStats | undefined>(initialExam?.wordStats);
  const [proposedScoring, setProposedScoring] = useState<ProposedScoring | null>(null);

  // Per-section bulk point controls (inside "Chia điểm" modal)
  const [p1Pt, setP1Pt] = useState<number>(0.25);
  const [p2Pt, setP2Pt] = useState<number>(1);
  const [p3Pt, setP3Pt] = useState<number>(0.5);
  const [p4Pt, setP4Pt] = useState<number>(1);

  // Editor View & Interaction State
  const [viewMode, setViewMode] = useState<'cards' | 'code'>('cards');
  const [codeText, setCodeText] = useState('');
  const [codeError, setCodeError] = useState('');
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(initialExam?.questions[0]?.id || null);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [filterNeedsReview, setFilterNeedsReview] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveToast, setSaveToast] = useState('');
  const [saveError, setSaveError] = useState('');

  // Dropdowns, Drawers & Modals
  const [insertMenuOpen, setInsertMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [mobileListOpen, setMobileListOpen] = useState(false);
  const [showWordCompare, setShowWordCompare] = useState(false);
  const [showScoringModal, setShowScoringModal] = useState(false);
  const [showExamInfoModal, setShowExamInfoModal] = useState(false);
  const [showFormulaModal, setShowFormulaModal] = useState(false);
  const [formulaDraft, setFormulaDraft] = useState('');
  const [showTableModal, setShowTableModal] = useState(false);
  const [tableRowsDraft, setTableRowsDraft] = useState(3);
  const [tableColsDraft, setTableColsDraft] = useState(3);
  const [showStudentPreview, setShowStudentPreview] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, SubmissionAnswerValue>>({});
  const [showErrorPanel, setShowErrorPanel] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [confirmRenumberOpen, setConfirmRenumberOpen] = useState(false);

  // "Đổi câu khác" Swap Modal state
  const [swapTargetQId, setSwapTargetQId] = useState<string | null>(null);
  const [bankExams, setBankExams] = useState<Exam[]>([]);
  const [loadingBank, setLoadingBank] = useState(false);
  const [swapSearch, setSwapSearch] = useState('');
  const [selectedSwapCandidate, setSelectedSwapCandidate] = useState<{
    examTitle: string;
    question: Question;
    mediaMap?: Record<string, ExamMediaItem>;
    tableMap?: Record<string, ExamTableData>;
  } | null>(null);

  // Unmatched solution target mapping
  const [unmatchedTargets, setUnmatchedTargets] = useState<Record<string, string>>({});

  // Scroll container & position preservation across Thẻ <-> Mã switches
  const cardsScrollRef = useRef<HTMLDivElement>(null);
  const savedScrollTopRef = useRef<number>(0);

  // Hidden file inputs
  const quickReplaceOccRef = useRef<string | null>(null);
  const quickReplaceInputRef = useRef<HTMLInputElement>(null);
  const toolbarImageInputRef = useRef<HTMLInputElement>(null);

  // Active text field cursor tracker for + Chèn image / table / Σ Công thức
  const activeFieldRef = useRef<{
    questionId: string;
    el: HTMLTextAreaElement | HTMLInputElement | null;
    currentVal: () => string;
    apply: (nextVal: string) => void;
    inlineMode?: boolean;
  } | null>(null);

  useEffect(() => {
    const ids = extractAllMediaIdsFromMap(mediaMap, questions);
    if (ids.length > 0) preloadMediaIds(ids);
  }, [mediaMap, questions]);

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

  // Close top dropdown menus on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInsertMenuOpen(false);
        setToolsMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Track active card while scrolling left cards container
  const handleCardsScroll = useCallback(() => {
    const container = cardsScrollRef.current;
    if (!container || questions.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    let bestId = questions[0].id;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const q of questions) {
      const el = document.getElementById(`question-card-${q.id}`);
      if (!el) continue;
      const dist = Math.abs(el.getBoundingClientRect().top - (containerTop + 28));
      if (dist < bestDist) {
        bestDist = dist;
        bestId = q.id;
      }
    }
    setActiveQuestionId(bestId);
  }, [questions]);

  // =========================================================================
  // Live Recomputed Issues & Stats
  // =========================================================================
  const liveIssues = useMemo<WordImportIssue[]>(() => {
    const list: WordImportIssue[] = [];

    if (wordStats?.boundaryStatus === 'ambiguous' && !boundaryConfirmed) {
      list.push({
        id: 'live_boundary',
        severity: 'error',
        code: 'AMBIGUOUS_BOUNDARY',
        message: 'Ranh giới vùng đề thi và vùng đáp án mơ hồ — cần kiểm tra và xác nhận trước khi giao bài.',
      });
    }

    const seenKeys = new Map<string, number>();
    for (const q of questions) {
      const cKey = `${q.sectionKey || 'I'}:${q.originalNumber ?? q.number}`;
      seenKeys.set(cKey, (seenKeys.get(cKey) || 0) + 1);
    }

    for (const q of questions) {
      const qLabel = `${q.sectionKey ? `Phần ${q.sectionKey} – ` : ''}${q.labelPrefix || 'Câu'} ${q.originalNumber ?? q.number}`;
      const cKey = `${q.sectionKey || 'I'}:${q.originalNumber ?? q.number}`;
      if ((seenKeys.get(cKey) || 0) > 1) {
        list.push({
          id: `live_dup_${q.id}`,
          severity: 'error',
          code: 'DUPLICATE_QUESTION_NUMBER',
          message: `${qLabel}: bị trùng số câu trong cùng một phần.`,
          sectionKey: q.sectionKey,
          questionId: q.id,
          questionNumber: q.originalNumber ?? q.number,
        });
      }

      // Check missing/unrenderable media
      const qParts = [
        { label: 'Phần dẫn', txt: q.prompt },
        ...(q.rightSideMediaIds || []).map((id) => ({ label: 'Hình bên phải', txt: `[[media:${id}]]` })),
        ...(q.options || []).map((o) => ({ label: `Phương án ${o.key}`, txt: o.text })),
        ...(q.subItems || []).map((s) => ({ label: `Ý ${s.key})`, txt: s.text })),
        ...(q.essaySubItems || []).map((s) => ({ label: `Ý ${s.key})`, txt: s.text })),
      ];
      for (const part of qParts) {
        for (const occId of collectMediaTokens(part.txt)) {
          const item = mediaMap[occId];
          if (!item || item.status === 'missing' || item.status === 'unrenderable' || !item.mediaId) {
            list.push({
              id: `live_med_${occId}`,
              severity: 'error',
              code: item?.status === 'unrenderable' ? 'UNRENDERABLE_MEDIA' : 'MISSING_MEDIA',
              message: `${qLabel} (${part.label}): ${item?.errorMessage || 'Thiếu hình ảnh/công thức gốc'} — cần gắn lại ảnh.`,
              sectionKey: q.sectionKey,
              questionId: q.id,
              questionNumber: q.originalNumber ?? q.number,
              positionHint: part.label,
              mediaOccurrenceId: occId,
            });
          }
        }
      }

      if (q.answerConflicts && q.answerConflicts.length > 0) {
        for (const conf of q.answerConflicts) {
          list.push({
            id: `live_conf_${conf.id}`,
            severity: 'error',
            code: 'CONFLICTING_ANSWER',
            message: `${qLabel}: ${conf.message}`,
            sectionKey: q.sectionKey,
            questionId: q.id,
            questionNumber: q.originalNumber ?? q.number,
            subItemKey: conf.subItemKey,
          });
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
        if (!q.correctAnswer || !/^[A-Z]$/.test(q.correctAnswer.trim().toUpperCase())) {
          list.push({
            id: `live_ans_${q.id}`,
            severity: 'error',
            code: 'MISSING_ANSWER',
            message: `${qLabel}: thiếu đáp án đúng (cần chọn A/B/C/D).`,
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
                message: `${qLabel} ý ${sub.key}): chưa có đáp án Đúng/Sai (ô trống không mặc nhiên là Sai).`,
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
      }
    }

    if (unmatchedSolutions.length > 0) {
      list.push({
        id: 'live_unmatched_sols',
        severity: 'warning',
        code: 'UNMATCHED_SOLUTION',
        message: `Còn ${unmatchedSolutions.length} lời giải ở cuối file chưa rõ câu đích — xem mục "Lời giải chưa ghép".`,
      });
    }

    return list;
  }, [questions, mediaMap, wordStats, boundaryConfirmed, unmatchedSolutions]);

  const blockingIssues = useMemo(() => liveIssues.filter((i) => i.severity === 'error'), [liveIssues]);
  const issuesByQuestionId = useMemo(() => {
    const map = new Map<string, WordImportIssue[]>();
    for (const iss of liveIssues) {
      if (iss.questionId) {
        const arr = map.get(iss.questionId) || [];
        arr.push(iss);
        map.set(iss.questionId, arr);
      }
    }
    return map;
  }, [liveIssues]);

  const totalQuestionPoints = useMemo(
    () => Math.round(questions.reduce((acc, q) => acc + (Number(q.points) || 0), 0) * 100) / 100,
    [questions],
  );

  const summaryStats = useMemo(() => {
    let withAnswer = 0;
    let withSolution = 0;
    for (const q of questions) {
      if (q.type === 'mcq' && q.correctAnswer) withAnswer++;
      else if (q.type === 'true_false' && q.subItems?.length && q.subItems.every((s) => typeof s.correct === 'boolean')) {
        withAnswer++;
      } else if (q.type === 'short_answer' && q.correctAnswer !== undefined && q.correctAnswer !== '') {
        withAnswer++;
      } else if (q.type === 'essay' && (q.referenceAnswer || q.solution || q.gradingRubric)) {
        withAnswer++;
      }
      if (q.solution && q.solution.trim() !== '') withSolution++;
    }
    const imageCount = Object.values(mediaMap).filter((m) => m.kind === 'image' && m.status !== 'missing').length;
    const formulaCount = (wordStats?.mathTypeInExam || 0) + (wordStats?.ommlCount || 0);
    return { withAnswer, withSolution, imageCount, formulaCount };
  }, [questions, mediaMap, wordStats]);

  // =========================================================================
  // Upload & Parse .docx Handler (100% Zero-AI)
  // =========================================================================
  const handleFileChosen = async (file: File) => {
    setUploadError('');
    setSaveError('');
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
      setUploadError(
        'Tệp này đang ở định dạng Word cũ (.doc). Vui lòng mở tệp trong Microsoft Word, chọn File → Save As (Lưu thành) và chọn Word Document (.docx), sau đó nạp lại lên hệ thống.',
      );
      return;
    }
    if (!lower.endsWith('.docx')) {
      setUploadError('Vui lòng chọn đúng tệp Microsoft Word định dạng .docx.');
      return;
    }

    setSelectedFileName(file.name);
    setParsing(true);
    setParseStageIdx(0);

    const controller = new AbortController();
    abortRef.current = controller;

    const timer = window.setInterval(() => {
      setParseStageIdx((prev) => (prev < PARSE_STAGES.length - 1 ? prev + 1 : prev));
    }, 350);

    try {
      const fd = new FormData();
      fd.append('file', file);
      const token = getAuthToken();
      const resp = await fetch('/api/teacher/word/parse', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
        signal: controller.signal,
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || `Không thể đọc tệp Word (HTTP ${resp.status}).`);
      }

      const draft = data.draftExam as Omit<Exam, 'id' | 'createdAt' | 'updatedAt'>;
      const ps = data.proposedScoring as ProposedScoring;

      setTitle(draft.title || 'Đề kiểm tra nạp từ Word');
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
      setTfScoringTiers(draft.tfScoringTiers || { one: 0.1, two: 0.25, three: 0.5, four: 1.0 });
      setScoringConfirmed(Boolean(draft.scoringConfirmed));
      setBoundaryConfirmed(Boolean(draft.boundaryConfirmed));
      setTfUnderlineDetected(Boolean(draft.tfUnderlineConventionDetected));
      setTfUnderlineConfirmed(Boolean(draft.tfUnderlineConventionConfirmed));
      setSections(draft.sections || []);
      setQuestions(draft.questions || []);
      setMediaMap(draft.mediaMap || {});
      setTableMap(draft.tableMap || {});
      setWordOriginalBlocks(draft.wordOriginalBlocks || []);
      setUnmatchedSolutions(draft.unmatchedSolutions || []);
      setWordStats(data.stats);
      setProposedScoring(ps);
      if (ps) {
        setP1Pt(ps.part1PointsPerQuestion);
        setP2Pt(ps.part2PointsPerQuestion);
        setP3Pt(ps.part3PointsPerQuestion);
        setP4Pt(ps.part4DefaultPointsPerQuestion);
      }

      setParseStageIdx(PARSE_STAGES.length - 1);
      setActiveQuestionId(draft.questions?.[0]?.id || null);
      setEditingQuestionId(null);
      setViewMode('cards');
      setFilterNeedsReview(false);
      setIsDirty(true);
      setPhase('review');
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setUploadError('Đã hủy quá trình đọc tệp Word. Thầy có thể chọn lại tệp khác.');
      } else {
        setUploadError(err instanceof Error ? err.message : 'Lỗi khi đọc tệp Word.');
      }
    } finally {
      window.clearInterval(timer);
      setParsing(false);
      abortRef.current = null;
    }
  };

  const handleCancelParse = () => {
    abortRef.current?.abort();
  };

  // =========================================================================
  // Question Mutation Helpers
  // =========================================================================
  const updateQuestion = useCallback((qId: string, patch: Partial<Question>) => {
    setIsDirty(true);
    setQuestions((prev) => prev.map((q) => (q.id === qId ? { ...q, ...patch } : q)));
  }, []);

  const jumpToQuestion = useCallback((qId: string) => {
    setViewMode('cards');
    setFilterNeedsReview(false);
    setActiveQuestionId(qId);
    setMobileListOpen(false);
    window.setTimeout(() => {
      const el = document.getElementById(`question-card-${qId}`);
      const container = cardsScrollRef.current;
      if (el && container) {
        const offset = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 16;
        container.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
      } else if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 30);
  }, []);

  const handleQuickSelectMcqAnswer = (qId: string, key: string) => {
    const q = questions.find((x) => x.id === qId);
    if (!q) return;
    updateQuestion(qId, {
      correctAnswer: key.toUpperCase(),
      answerApproved: true,
      answerConflicts: undefined,
      needsReview: false,
    });
  };

  const handleQuickSelectTfAnswer = (qId: string, subKey: 'a' | 'b' | 'c' | 'd', val: boolean) => {
    const q = questions.find((x) => x.id === qId);
    if (!q || !q.subItems) return;
    const nextSubs = q.subItems.map((s) => (s.key === subKey ? { ...s, correct: val } : s));
    const allSet = nextSubs.every((s) => typeof s.correct === 'boolean');
    const nextConflicts = q.answerConflicts?.filter((c) => c.subItemKey !== subKey);
    updateQuestion(qId, {
      subItems: nextSubs,
      answerApproved: allSet,
      answerConflicts: nextConflicts && nextConflicts.length > 0 ? nextConflicts : undefined,
      needsReview: !allSet,
    });
  };

  const handleQuickChangeShortAnswer = (qId: string, val: string) => {
    updateQuestion(qId, {
      correctAnswer: val,
      answerApproved: val.trim() !== '',
      answerConflicts: undefined,
      needsReview: val.trim() === '',
    });
  };

  const handleResolveConflict = (qId: string, subItemKey: string | undefined, chosenVal: string) => {
    const q = questions.find((x) => x.id === qId);
    if (!q) return;
    if (q.type === 'mcq') {
      handleQuickSelectMcqAnswer(qId, chosenVal);
    } else if (q.type === 'true_false' && subItemKey) {
      handleQuickSelectTfAnswer(qId, subItemKey as 'a' | 'b' | 'c' | 'd', chosenVal === 'true');
    } else if (q.type === 'short_answer') {
      handleQuickChangeShortAnswer(qId, chosenVal);
    }
  };

  // Confirm file-wide TF underline convention ("Ý gạch chân là Đúng, ý không gạch chân là Sai")
  const handleConfirmTfUnderlineConvention = () => {
    setIsDirty(true);
    setTfUnderlineConfirmed(true);
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.type !== 'true_false' || !q.subItems) return q;
        const underlinedSet = new Set(
          (q.answerEvidence || [])
            .filter((e) => e.source === 'underline' && e.subItemKey)
            .map((e) => e.subItemKey!),
        );
        if (underlinedSet.size === 0) return q;
        const nextSubs = q.subItems.map((s) => ({
          ...s,
          correct: typeof s.correct === 'boolean' ? s.correct : underlinedSet.has(s.key),
        }));
        return { ...q, subItems: nextSubs, answerApproved: true, needsReview: false };
      }),
    );
  };

  const handleAttachUnmatchedSolution = (solItem: UnmatchedSolutionItem) => {
    const targetQId = unmatchedTargets[solItem.id];
    if (!targetQId) return;
    const targetQ = questions.find((q) => q.id === targetQId);
    if (!targetQ) return;
    const mergedSol = targetQ.solution?.trim()
      ? `${targetQ.solution.trim()}\n\n${solItem.content}`
      : solItem.content;
    updateQuestion(targetQId, {
      solution: mergedSol,
      ...(targetQ.type === 'essay' && !targetQ.gradingRubric ? { gradingRubric: mergedSol } : {}),
    });
    setUnmatchedSolutions((prev) => prev.filter((x) => x.id !== solItem.id));
  };

  // =========================================================================
  // Media & Audio Upload + Image Insertion at Cursor
  // =========================================================================
  const insertTokenAtActiveOrPrompt = (token: string, fallbackQId?: string) => {
    const af = activeFieldRef.current;
    const targetId = fallbackQId || activeQuestionId || questions[0]?.id;
    if (af && (!fallbackQId || af.questionId === fallbackQId)) {
      const cur = af.currentVal();
      const el = af.el;
      const start = el?.selectionStart ?? cur.length;
      const end = el?.selectionEnd ?? cur.length;
      const sep = af.inlineMode ? ' ' : '\n';
      const prefix = start > 0 && !cur.slice(0, start).endsWith('\n') && !af.inlineMode ? sep : '';
      const suffix = end < cur.length && !cur.slice(end).startsWith('\n') && !af.inlineMode ? sep : '';
      const next = `${cur.slice(0, start)}${prefix}${token}${suffix}${cur.slice(end)}`;
      af.apply(next);
      return;
    }
    if (!targetId) return;
    const q = questions.find((x) => x.id === targetId);
    if (!q) return;
    updateQuestion(targetId, { prompt: q.prompt ? `${q.prompt}\n${token}` : token });
  };

  const insertUploadedImageIntoQuestion = (
    qId: string,
    uploaded: { id?: string; mediaId?: string; mimeType: string; filename?: string; displayWidthPx?: number },
  ) => {
    const occId = uploaded.id || makeNewOccurrenceId();
    const newItem: ExamMediaItem = {
      id: occId,
      mediaId: uploaded.mediaId || '',
      mimeType: uploaded.mimeType,
      filename: uploaded.filename || 'image.png',
      kind: 'image',
      displayWidthPx: uploaded.displayWidthPx,
      status: 'ok',
      alt: uploaded.filename,
    };
    setMediaMap((prev) => ({ ...prev, [occId]: newItem }));
    if (uploaded.mediaId) preloadMediaIds([uploaded.mediaId]);
    insertTokenAtActiveOrPrompt(`[[media:${occId}]]`, qId);
  };

  const handlePasteOrDropImage = async (
    qId: string,
    file: File,
    fieldCurrentVal: string,
    el: HTMLTextAreaElement | HTMLInputElement | null,
    apply: (next: string) => void,
    inlineMode = false,
  ) => {
    try {
      const uploaded = await uploadTeacherImageFile(file);
      const occId = makeNewOccurrenceId();
      const newItem: ExamMediaItem = {
        id: occId,
        mediaId: uploaded.mediaId,
        mimeType: uploaded.mimeType,
        filename: uploaded.filename,
        kind: 'image',
        status: 'ok',
        alt: uploaded.filename,
      };
      setMediaMap((prev) => ({ ...prev, [occId]: newItem }));
      preloadMediaIds([uploaded.mediaId]);
      const token = `[[media:${occId}]]`;
      const start = el?.selectionStart ?? fieldCurrentVal.length;
      const end = el?.selectionEnd ?? fieldCurrentVal.length;
      const sep = inlineMode ? ' ' : '\n';
      const prefix = start > 0 && !fieldCurrentVal.slice(0, start).endsWith('\n') && !inlineMode ? sep : '';
      const suffix = end < fieldCurrentVal.length && !fieldCurrentVal.slice(end).startsWith('\n') && !inlineMode ? sep : '';
      apply(`${fieldCurrentVal.slice(0, start)}${prefix}${token}${suffix}${fieldCurrentVal.slice(end)}`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Tải ảnh thất bại. Nội dung đang soạn vẫn được giữ nguyên.');
    }
  };

  const handleUploadAudioForQuestion = async (qId: string, file: File) => {
    setSaveError('');
    try {
      const uploaded = await uploadTeacherImageFile(file);
      preloadMediaIds([uploaded.mediaId]);
      updateQuestion(qId, { audioMediaId: uploaded.mediaId, audioFilename: uploaded.filename });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Tải tệp âm thanh thất bại.');
    }
  };

  const handleQuickReplaceMissing = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const occId = quickReplaceOccRef.current;
    e.target.value = '';
    if (!file || !occId) return;
    try {
      const uploaded = await uploadTeacherImageFile(file);
      setIsDirty(true);
      setMediaMap((prev) => ({
        ...prev,
        [occId]: {
          ...(prev[occId] || { id: occId, kind: 'image' }),
          id: occId,
          mediaId: uploaded.mediaId,
          mimeType: uploaded.mimeType,
          filename: uploaded.filename,
          status: 'ok',
          errorMessage: undefined,
        },
      }));
      preloadMediaIds([uploaded.mediaId]);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Không thể gắn lại hình ảnh.');
    }
  };

  // =========================================================================
  // Toolbar Operations: + Chèn, Σ Công thức, Công cụ, Thẻ / Mã, Đổi câu khác
  // =========================================================================
  const handleAddNewQuestion = (qType: QuestionType) => {
    setInsertMenuOpen(false);
    setIsDirty(true);
    const secKey: SectionKey =
      qType === 'mcq' ? 'I' : qType === 'true_false' ? 'II' : qType === 'short_answer' ? 'III' : 'IV';
    const secTitleMap: Record<SectionKey, string> = {
      I: 'PHẦN I. Trắc nghiệm nhiều phương án lựa chọn',
      II: 'PHẦN II. Trắc nghiệm đúng/sai',
      III: 'PHẦN III. Trắc nghiệm trả lời ngắn',
      IV: 'PHẦN IV. Tự luận',
    };

    if (!sections.some((s) => s.key === secKey)) {
      setSections((prev) => [
        ...prev,
        {
          key: secKey,
          title: secTitleMap[secKey],
          questionType: qType,
          pointsPerQuestion: qType === 'mcq' ? p1Pt : qType === 'true_false' ? p2Pt : qType === 'short_answer' ? p3Pt : p4Pt,
          tfScoringMode: qType === 'true_false' ? tfScoringMode : undefined,
        },
      ]);
    }

    const secQs = questions.filter((q) => (q.sectionKey || 'I') === secKey);
    const maxOrig = secQs.reduce((m, q) => Math.max(m, q.originalNumber ?? q.number), 0);
    const newId = `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newQ: Question = {
      id: newId,
      number: questions.length + 1,
      originalNumber: maxOrig + 1,
      labelPrefix: qType === 'essay' ? 'Bài' : 'Câu',
      sectionKey: secKey,
      section: secTitleMap[secKey],
      type: qType,
      prompt: '',
      options:
        qType === 'mcq'
          ? [
              { key: 'A', text: '' },
              { key: 'B', text: '' },
              { key: 'C', text: '' },
              { key: 'D', text: '' },
            ]
          : undefined,
      subItems:
        qType === 'true_false'
          ? [
              { key: 'a', text: '', correct: undefined },
              { key: 'b', text: '', correct: undefined },
              { key: 'c', text: '', correct: undefined },
              { key: 'd', text: '', correct: undefined },
            ]
          : undefined,
      points: qType === 'mcq' ? p1Pt : qType === 'true_false' ? p2Pt : qType === 'short_answer' ? p3Pt : p4Pt,
      answerApproved: false,
      needsReview: true,
    };
    setQuestions((prev) => [...prev, newQ]);
    setEditingQuestionId(newId);
    jumpToQuestion(newId);
  };

  const handleInsertTableConfirm = () => {
    const rCount = Math.max(2, Math.min(8, tableRowsDraft));
    const cCount = Math.max(2, Math.min(6, tableColsDraft));
    const tid = `tbl_u_${Date.now().toString(36)}`;
    const rows = Array.from({ length: rCount }).map((_, r) =>
      Array.from({ length: cCount }).map((__, c) => ({
        text: r === 0 ? `Cột ${c + 1}` : '',
        align: 'center' as const,
        bgFill: r === 0 ? 'F1F5F9' : undefined,
        isHeader: r === 0,
      })),
    );
    setTableMap((prev) => ({ ...prev, [tid]: { id: tid, rows, hasBorders: true } }));
    setIsDirty(true);
    insertTokenAtActiveOrPrompt(`[[table:${tid}]]`);
    setShowTableModal(false);
  };

  const handleInsertFormulaConfirm = () => {
    const clean = formulaDraft.trim();
    if (!clean) return;
    const wrapped = clean.startsWith('$') ? clean : `$${clean}$`;
    setIsDirty(true);
    insertTokenAtActiveOrPrompt(wrapped);
    setFormulaDraft('');
    setShowFormulaModal(false);
  };

  const handleApplyBulkScoring = () => {
    setIsDirty(true);
    const updatedQs = questions.map((q) => {
      if (q.type === 'mcq') return { ...q, points: p1Pt };
      if (q.type === 'true_false') return { ...q, points: p2Pt };
      if (q.type === 'short_answer') return { ...q, points: p3Pt };
      if (q.type === 'essay') return { ...q, points: p4Pt };
      return q;
    });
    setQuestions(updatedQs);
    setSections((prev) =>
      prev.map((sec) => {
        const secQs = updatedQs.filter((q) => q.sectionKey === sec.key);
        const sum = Math.round(secQs.reduce((a, b) => a + b.points, 0) * 100) / 100;
        return {
          ...sec,
          pointsPerQuestion:
            sec.questionType === 'mcq'
              ? p1Pt
              : sec.questionType === 'true_false'
                ? p2Pt
                : sec.questionType === 'short_answer'
                  ? p3Pt
                  : p4Pt,
          tfScoringMode: sec.questionType === 'true_false' ? tfScoringMode : sec.tfScoringMode,
          totalPoints: sum,
        };
      }),
    );
    const newTotal = Math.round(updatedQs.reduce((a, b) => a + b.points, 0) * 100) / 100;
    if (newTotal > 0) setMaxScore(newTotal);
    setScoringConfirmed(true);
    setShowScoringModal(false);
  };

  const handleRenumberExplicit = () => {
    setIsDirty(true);
    const counters: Record<string, number> = {};
    setQuestions((prev) =>
      prev.map((q, idx) => {
        const sk = q.sectionKey || 'I';
        counters[sk] = (counters[sk] || 0) + 1;
        return { ...q, number: idx + 1, originalNumber: counters[sk] };
      }),
    );
    setConfirmRenumberOpen(false);
  };

  // Switch Thẻ <-> Mã preserving ALL images, formulas, tables, answers, points & scroll position!
  const buildStructuredCodePayload = () =>
    JSON.stringify(
      {
        title,
        subjectName: subjectName || undefined,
        grade,
        durationMinutes,
        maxScore,
        tfScoringMode,
        tfScoringTiers,
        sections: sections.map((s) => ({
          key: s.key,
          title: s.title,
          instructions: s.instructions,
          questionType: s.questionType,
        })),
        questions: questions.map((q) => ({
          id: q.id,
          sectionKey: q.sectionKey,
          labelPrefix: q.labelPrefix || 'Câu',
          originalNumber: q.originalNumber ?? q.number,
          questionCode: q.questionCode || undefined,
          type: q.type,
          points: q.points,
          prompt: q.prompt,
          rightSideMediaIds: q.rightSideMediaIds,
          options: q.options,
          correctAnswer: q.correctAnswer,
          subItems: q.subItems,
          essaySubItems: q.essaySubItems,
          referenceAnswer: q.referenceAnswer,
          solution: q.solution,
          gradingRubric: q.gradingRubric,
          tags: q.tags,
        })),
      },
      null,
      2,
    );

  const switchToCodeMode = () => {
    if (cardsScrollRef.current) {
      savedScrollTopRef.current = cardsScrollRef.current.scrollTop;
    }
    setCodeError('');
    setCodeText(buildStructuredCodePayload());
    setViewMode('code');
  };

  const applyCodeAndSwitchToCards = (switchBack = true): boolean => {
    setCodeError('');
    let parsed: any;
    try {
      parsed = JSON.parse(codeText);
    } catch (err) {
      setCodeError(`Lỗi cú pháp JSON: ${err instanceof Error ? err.message : 'Không hợp lệ'}. Vui lòng kiểm tra dấu ngoặc/dấu phẩy trước khi áp dụng.`);
      return false;
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.questions)) {
      setCodeError('Dữ liệu mã đề phải là đối tượng JSON hợp lệ có mảng "questions".');
      return false;
    }
    const validTypes = new Set<QuestionType>(['mcq', 'true_false', 'short_answer', 'essay']);
    const existingById = new Map(questions.map((q) => [q.id, q]));
    const nextQs: Question[] = [];
    for (let i = 0; i < parsed.questions.length; i++) {
      const rq = parsed.questions[i];
      if (!rq || typeof rq !== 'object' || !validTypes.has(rq.type)) {
        setCodeError(`Câu thứ ${i + 1}: trường "type" phải là mcq, true_false, short_answer hoặc essay.`);
        return false;
      }
      const prev = existingById.get(String(rq.id || ''));
      const pts = Number(rq.points);
      if (!Number.isFinite(pts) || pts < 0) {
        setCodeError(`Câu thứ ${i + 1}: điểm "points" không hợp lệ.`);
        return false;
      }
      nextQs.push({
        ...(prev || {}),
        id: String(rq.id || prev?.id || `q_${i + 1}`),
        number: i + 1,
        originalNumber: Number.isFinite(Number(rq.originalNumber)) ? Number(rq.originalNumber) : i + 1,
        labelPrefix: rq.labelPrefix === 'Bài' ? 'Bài' : 'Câu',
        questionCode: typeof rq.questionCode === 'string' ? rq.questionCode.trim() || undefined : undefined,
        sectionKey: rq.sectionKey || prev?.sectionKey || 'I',
        section: prev?.section,
        type: rq.type,
        points: pts,
        prompt: String(rq.prompt ?? ''),
        rightSideMediaIds: Array.isArray(rq.rightSideMediaIds) ? rq.rightSideMediaIds.map(String) : prev?.rightSideMediaIds,
        options: Array.isArray(rq.options) ? rq.options : undefined,
        correctAnswer: rq.correctAnswer !== undefined && rq.correctAnswer !== null ? String(rq.correctAnswer) : undefined,
        subItems: Array.isArray(rq.subItems) ? rq.subItems : undefined,
        essaySubItems: Array.isArray(rq.essaySubItems) ? rq.essaySubItems : undefined,
        referenceAnswer: typeof rq.referenceAnswer === 'string' ? rq.referenceAnswer : undefined,
        solution: typeof rq.solution === 'string' ? rq.solution : undefined,
        gradingRubric: typeof rq.gradingRubric === 'string' ? rq.gradingRubric : undefined,
        tags: Array.isArray(rq.tags) ? rq.tags.map(String) : prev?.tags,
        answerApproved:
          rq.type === 'mcq'
            ? Boolean(rq.correctAnswer)
            : rq.type === 'true_false'
              ? Boolean(Array.isArray(rq.subItems) && rq.subItems.every((s: any) => typeof s.correct === 'boolean'))
              : rq.type === 'short_answer'
                ? rq.correctAnswer !== undefined && String(rq.correctAnswer).trim() !== ''
                : true,
      });
    }

    if (typeof parsed.title === 'string' && parsed.title.trim()) setTitle(parsed.title.trim());
    if (typeof parsed.subjectName === 'string') setSubjectName(parsed.subjectName);
    if ([10, 11, 12].includes(Number(parsed.grade))) setGrade(Number(parsed.grade) as GradeLevel);
    if (Number.isFinite(Number(parsed.durationMinutes)) && Number(parsed.durationMinutes) > 0) {
      setDurationMinutes(Number(parsed.durationMinutes));
    }
    if (Number.isFinite(Number(parsed.maxScore)) && Number(parsed.maxScore) > 0) {
      setMaxScore(Number(parsed.maxScore));
    }
    if (Array.isArray(parsed.sections)) {
      setSections(parsed.sections);
    }
    setQuestions(nextQs);
    setIsDirty(true);

    if (switchBack) {
      setViewMode('cards');
      window.setTimeout(() => {
        if (cardsScrollRef.current) {
          cardsScrollRef.current.scrollTop = savedScrollTopRef.current;
        }
      }, 30);
    }
    return true;
  };

  // "Đổi câu khác" modal opener (loads saved exams from bank; teacher explicitly picks & confirms!)
  const openSwapQuestionModal = async (qId: string) => {
    setSwapTargetQId(qId);
    setSelectedSwapCandidate(null);
    setSwapSearch('');
    setLoadingBank(true);
    try {
      const res = await apiFetch<{ exams: Exam[] }>('/api/teacher/exams');
      setBankExams(res.exams || []);
    } catch {
      setBankExams([]);
    } finally {
      setLoadingBank(false);
    }
  };

  const confirmSwapQuestion = () => {
    if (!swapTargetQId || !selectedSwapCandidate) return;
    const targetQ = questions.find((q) => q.id === swapTargetQId);
    if (!targetQ) return;
    const srcQ = selectedSwapCandidate.question;
    // Merge any media/table assets from source exam safely
    if (selectedSwapCandidate.mediaMap) {
      setMediaMap((prev) => ({ ...selectedSwapCandidate.mediaMap!, ...prev }));
    }
    if (selectedSwapCandidate.tableMap) {
      setTableMap((prev) => ({ ...selectedSwapCandidate.tableMap!, ...prev }));
    }
    updateQuestion(swapTargetQId, {
      prompt: srcQ.prompt,
      type: srcQ.type,
      questionCode: srcQ.questionCode,
      rightSideMediaIds: srcQ.rightSideMediaIds,
      options: srcQ.options ? JSON.parse(JSON.stringify(srcQ.options)) : undefined,
      subItems: srcQ.subItems ? JSON.parse(JSON.stringify(srcQ.subItems)) : undefined,
      essaySubItems: srcQ.essaySubItems ? JSON.parse(JSON.stringify(srcQ.essaySubItems)) : undefined,
      correctAnswer: srcQ.correctAnswer,
      referenceAnswer: srcQ.referenceAnswer,
      solution: srcQ.solution,
      gradingRubric: srcQ.gradingRubric,
      answerApproved: srcQ.answerApproved,
      answerConflicts: undefined,
      needsReview: false,
    });
    setSwapTargetQId(null);
    setSelectedSwapCandidate(null);
  };

  // =========================================================================
  // Save Draft / Save Exam / Tiếp tục (Assign step)
  // =========================================================================
  const handleSave = async (targetStatus: 'draft' | 'published', goAssign = false) => {
    setSaveError('');
    setSaveToast('');

    if (viewMode === 'code') {
      const ok = applyCodeAndSwitchToCards(true);
      if (!ok) return;
    }

    if (!title.trim()) {
      setSaveError('Vui lòng nhập tên đề bài trước khi lưu.');
      return;
    }
    if (questions.length === 0) {
      setSaveError('Đề chưa có câu hỏi nào.');
      return;
    }
    if (targetStatus === 'published' && blockingIssues.length > 0) {
      setShowErrorPanel(true);
      const firstErr = blockingIssues[0];
      setSaveError(`Còn ${blockingIssues.length} lỗi cần xử lý trước khi tiếp tục giao bài: ${firstErr.message}`);
      if (firstErr.questionId) jumpToQuestion(firstErr.questionId);
      return;
    }

    setSaving(true);
    try {
      const preparedQuestions: Question[] = questions.map((q, idx) => {
        const hasQErr = liveIssues.some((i) => i.severity === 'error' && i.questionId === q.id);
        return {
          ...q,
          number: idx + 1,
          answerApproved:
            q.type === 'essay'
              ? true
              : !hasQErr &&
                (q.type === 'mcq'
                  ? Boolean(q.correctAnswer)
                  : q.type === 'true_false'
                    ? Boolean(q.subItems?.every((s) => typeof s.correct === 'boolean'))
                    : q.correctAnswer !== undefined && q.correctAnswer.trim() !== ''),
          needsReview: hasQErr,
        };
      });

      const payload: Partial<Exam> = {
        title: title.trim(),
        schoolName: schoolName.trim() || undefined,
        examSubtitle: examSubtitle.trim() || undefined,
        subjectName: subjectName.trim() || undefined,
        schoolYearLabel: schoolYearLabel.trim() || undefined,
        grade,
        category,
        source: 'word',
        difficulty,
        topic,
        durationMinutes,
        maxAttempts,
        maxScore,
        status: targetStatus,
        sections,
        tfScoringMode,
        tfScoringTiers,
        scoringConfirmed,
        boundaryConfirmed,
        tfUnderlineConventionDetected: tfUnderlineDetected,
        tfUnderlineConventionConfirmed: tfUnderlineConfirmed,
        mediaMap,
        tableMap: Object.keys(tableMap).length > 0 ? tableMap : undefined,
        wordOriginalBlocks: wordOriginalBlocks.length > 0 ? wordOriginalBlocks : undefined,
        unmatchedSolutions: unmatchedSolutions.length > 0 ? unmatchedSolutions : undefined,
        importIssues: liveIssues,
        wordStats,
        questions: preparedQuestions,
      };

      let saved: Exam;
      if (isEditingExisting && initialExam?.id) {
        saved = await apiFetch<Exam>(`/api/teacher/exams/${initialExam.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        saved = await apiFetch<Exam>('/api/teacher/exams', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setIsDirty(false);
      if (targetStatus === 'draft' && !goAssign) {
        setSaveToast('Đã lưu bản nháp thành công.');
        onSaved(saved, false);
      } else {
        onSaved(saved, goAssign);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Không thể lưu đề bài. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  };

  const requestExit = () => {
    if (isDirty) setConfirmExitOpen(true);
    else onCancel();
  };

  // Must remain BEFORE any conditional early return (Rules of Hooks!)
  const visibleQuestions = useMemo(
    () =>
      filterNeedsReview
        ? questions.filter((q) => (issuesByQuestionId.get(q.id)?.length || 0) > 0 || Boolean(q.answerConflicts?.length))
        : questions,
    [filterNeedsReview, questions, issuesByQuestionId],
  );

  // Group questions by section (if >1 section, show PHẦN I..IV; if only 1 section, render single continuous grid!)
  const sectionGroups = useMemo(() => {
    const groups: Array<{ section: ExamSection; questions: Question[] }> = [];
    for (const sec of sections) {
      const qs = visibleQuestions.filter((q) => (q.sectionKey || 'I') === sec.key);
      if (qs.length > 0) groups.push({ section: sec, questions: qs });
    }
    const groupedIds = new Set(groups.flatMap((g) => g.questions.map((q) => q.id)));
    const leftovers = visibleQuestions.filter((q) => !groupedIds.has(q.id));
    if (leftovers.length > 0) {
      groups.push({
        section: { key: 'I', title: 'Danh sách câu hỏi', questionType: leftovers[0].type },
        questions: leftovers,
      });
    }
    return groups;
  }, [sections, visibleQuestions]);

  // All questions grouped for right-panel navigator (always shows full exam counts!)
  const navGroups = useMemo(() => {
    const groups: Array<{ key: SectionKey; label: string; questions: Question[] }> = [];
    for (const sec of sections) {
      const qs = questions.filter((q) => (q.sectionKey || 'I') === sec.key);
      if (qs.length > 0) {
        groups.push({ key: sec.key, label: `PHẦN ${sec.key}`, questions: qs });
      }
    }
    const groupedIds = new Set(groups.flatMap((g) => g.questions.map((q) => q.id)));
    const leftovers = questions.filter((q) => !groupedIds.has(q.id));
    if (leftovers.length > 0) {
      groups.push({ key: 'I', label: 'PHẦN I', questions: leftovers });
    }
    return groups;
  }, [sections, questions]);

  // =========================================================================
  // PHASE 1: UPLOAD .DOCX SCREEN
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
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">Nạp đề từ Word (.docx)</h1>
              <p className="text-xs text-slate-500">
                Đọc trực tiếp OOXML, MathType OLE, Word Equation, hình vẽ gốc, bảng biểu, đáp án gạch chân &amp; lời giải — không cần Gemini API Key.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-[24px] bg-white p-6 sm:p-10 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFileChosen(f);
            }}
            className={`rounded-[22px] border-2 border-dashed p-8 sm:p-12 text-center transition ${
              dragOver
                ? 'border-[#2D3BA6] bg-[#EEF0FF]/70'
                : 'border-slate-300 bg-slate-50/60 hover:border-[#6D28D9]/60'
            }`}
          >
            {parsing ? (
              <div className="max-w-lg mx-auto space-y-4">
                <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[#EEF0FF] text-[#2D3BA6]">
                  <Loader2 className="w-7 h-7 animate-spin" />
                </div>
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">Đang đọc file Word: {selectedFileName}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Xử lý hoàn toàn trên máy chủ ứng dụng, không gửi đề cho dịch vụ AI bên ngoài.
                  </p>
                </div>

                <div className="text-left space-y-2 rounded-2xl bg-white border border-slate-200 p-4">
                  {PARSE_STAGES.map((label, idx) => {
                    const done = idx < parseStageIdx;
                    const active = idx === parseStageIdx;
                    return (
                      <div key={label} className="flex items-center gap-2.5 text-xs">
                        {done ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : active ? (
                          <Loader2 className="w-4 h-4 text-[#2D3BA6] animate-spin shrink-0" />
                        ) : (
                          <span className="w-4 h-4 rounded-full border border-slate-300 shrink-0" />
                        )}
                        <span
                          className={
                            done
                              ? 'text-emerald-700 font-semibold'
                              : active
                                ? 'text-[#2D3BA6] font-extrabold'
                                : 'text-slate-400'
                          }
                        >
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleCancelParse}
                  className="rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 px-4 py-2 text-xs font-bold text-rose-700 cursor-pointer"
                >
                  Hủy đọc file
                </button>
              </div>
            ) : (
              <div className="max-w-xl mx-auto space-y-4">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-[#EEF0FF] text-[#2D3BA6]">
                  <FileText className="w-8 h-8" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-extrabold text-slate-900">
                    Kéo thả file Word (.docx) vào đây hoặc bấm chọn tệp
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1.5">
                    Hỗ trợ đề BGD 2025 (4 phần: Trắc nghiệm, Đúng/Sai, Trả lời ngắn, Tự luận), nhận tự động đáp án gạch chân, bảng đáp án cuối đề, lời giải chi tiết, công thức MathType/Word Equation và hình vẽ gốc.
                  </p>
                </div>

                <label className="inline-flex items-center gap-2 rounded-2xl bg-[#2D3BA6] hover:bg-[#232F8A] px-6 py-3.5 text-sm font-bold text-white shadow-md cursor-pointer">
                  <FileUp className="w-5 h-5" />
                  Chọn file Word (.docx)
                  <input
                    type="file"
                    accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileChosen(f);
                      e.target.value = '';
                    }}
                  />
                </label>

                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-left text-xs text-amber-950 space-y-1">
                  <div className="font-extrabold flex items-center gap-1.5">
                    <Info className="w-4 h-4 text-amber-600 shrink-0" />
                    Lưu ý với file Word cũ đuôi .doc
                  </div>
                  <p>
                    Nếu đề đang lưu ở định dạng <code>.doc</code> cũ, thầy mở file trong <strong>Microsoft Word</strong> → chọn <strong>File → Save As (Lưu thành)</strong> → chọn định dạng <strong>Word Document (*.docx)</strong> rồi tải lên lại. Không cần đổi MathType sang ảnh.
                  </p>
                </div>
              </div>
            )}
          </div>

          {uploadError && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm font-semibold text-rose-800 flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>{uploadError}</div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // PHASE 2: FULL-WORKSPACE TEACHER CARD / CODE EDITOR (Matching Screenshots!)
  // =========================================================================

  const renderRightNavPanel = () => (
    <div className="rounded-[16px] bg-white border border-[#E5E7F2] shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-5 flex flex-col max-h-[calc(100vh-108px)]">
      {/* Header: Danh sách câu hỏi + actual total count */}
      <div className="flex items-center justify-between gap-2 pb-3.5 shrink-0">
        <h2 className="font-extrabold text-[17px] text-slate-900">Danh sách câu hỏi</h2>
        <span className="inline-flex items-center justify-center min-w-[32px] h-7 px-2.5 rounded-full bg-[#EEF1FF] text-[#2D3BA6] text-xs font-extrabold tabular-nums">
          {questions.length}
        </span>
      </div>

      {/* Two side-by-side buttons: Chia điểm & Thông tin đề */}
      <div className="grid grid-cols-2 gap-2.5 pb-4 shrink-0">
        <button
          type="button"
          onClick={() => {
            setMobileListOpen(false);
            setShowScoringModal(true);
          }}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#EEF0FF] hover:bg-[#E1E5FF] px-3 py-2.5 text-xs sm:text-sm font-bold text-[#2D3BA6] transition cursor-pointer"
        >
          <SlidersHorizontal className="w-4 h-4 shrink-0" />
          Chia điểm
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileListOpen(false);
            setShowExamInfoModal(true);
          }}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs sm:text-sm font-bold text-slate-700 transition cursor-pointer"
        >
          <Info className="w-4 h-4 shrink-0 text-slate-500" />
          Thông tin đề
        </button>
      </div>

      <div className="border-t border-[#E8EBF5] mb-3.5 shrink-0" />

      {/* Scrollable Numbered Grid (6 columns on wide screen!) */}
      <div className="flex-1 overflow-y-auto space-y-4 pr-0.5">
        {navGroups.length <= 1 ? (
          <div className="grid grid-cols-6 gap-2">
            {questions.map((q) => {
              const qIssues = issuesByQuestionId.get(q.id) || [];
              const hasErr = qIssues.some((i) => i.severity === 'error');
              const hasWarn = !hasErr && qIssues.length > 0;
              const isAct = activeQuestionId === q.id;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => jumpToQuestion(q.id)}
                  title={
                    hasErr
                      ? qIssues.map((i) => i.message).join(' | ')
                      : `${q.labelPrefix || 'Câu'} ${q.originalNumber ?? q.number} (${q.points}đ)`
                  }
                  className={`relative h-10 rounded-[10px] border text-sm font-bold tabular-nums transition cursor-pointer flex items-center justify-center ${
                    isAct
                      ? 'bg-[#2D3BA6] border-[#2D3BA6] text-white shadow-xs'
                      : hasErr
                        ? 'bg-rose-50 border-rose-300 text-rose-700 hover:bg-rose-100'
                        : hasWarn
                          ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                          : 'bg-white border-[#E4E7F2] text-slate-800 hover:border-[#6D28D9] hover:text-[#6D28D9]'
                  }`}
                >
                  {q.originalNumber ?? q.number}
                  {(hasErr || hasWarn) && (
                    <span
                      className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 border-white ${
                        hasErr ? 'bg-rose-600' : 'bg-amber-500'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          navGroups.map((grp) => (
            <div key={grp.key} className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                <span>{grp.label}</span>
                <span className="tabular-nums">{grp.questions.length} câu</span>
              </div>
              <div className="grid grid-cols-6 gap-2">
                {grp.questions.map((q) => {
                  const qIssues = issuesByQuestionId.get(q.id) || [];
                  const hasErr = qIssues.some((i) => i.severity === 'error');
                  const hasWarn = !hasErr && qIssues.length > 0;
                  const isAct = activeQuestionId === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => jumpToQuestion(q.id)}
                      title={
                        hasErr
                          ? qIssues.map((i) => i.message).join(' | ')
                          : `${grp.label} · ${q.labelPrefix || 'Câu'} ${q.originalNumber ?? q.number} (${q.points}đ)`
                      }
                      className={`relative h-10 rounded-[10px] border text-sm font-bold tabular-nums transition cursor-pointer flex items-center justify-center ${
                        isAct
                          ? 'bg-[#2D3BA6] border-[#2D3BA6] text-white shadow-xs'
                          : hasErr
                            ? 'bg-rose-50 border-rose-300 text-rose-700 hover:bg-rose-100'
                            : hasWarn
                              ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                              : 'bg-white border-[#E4E7F2] text-slate-800 hover:border-[#6D28D9] hover:text-[#6D28D9]'
                      }`}
                    >
                      {q.originalNumber ?? q.number}
                      {(hasErr || hasWarn) && (
                        <span
                          className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 border-white ${
                            hasErr ? 'bg-rose-600' : 'bg-amber-500'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer summary inside right panel */}
      <div className="pt-3.5 mt-3.5 border-t border-[#E8EBF5] space-y-1.5 text-xs text-slate-600 shrink-0">
        <div className="flex items-center justify-between">
          <span>Tổng điểm hiện tại:</span>
          <strong className={Math.abs(totalQuestionPoints - maxScore) > 0.01 ? 'text-rose-600 tabular-nums' : 'text-[#2D3BA6] tabular-nums'}>
            {totalQuestionPoints} / {maxScore} đ
          </strong>
        </div>
        <div className="flex items-center justify-between">
          <span>Đã có đáp án / Lời giải:</span>
          <strong className="text-slate-800 tabular-nums">
            {summaryStats.withAnswer}/{questions.length} · {summaryStats.withSolution}/{questions.length}
          </strong>
        </div>
      </div>
    </div>
  );

  // Inline Edit Panel rendered inside a QuestionCardView when teacher clicks ✎
  const renderCardEditPanel = (q: Question) => {
    const qImages = collectMediaTokens(
      [
        q.prompt,
        ...(q.rightSideMediaIds || []).map((id) => `[[media:${id}]]`),
        ...(q.options || []).map((o) => o.text),
        ...(q.subItems || []).map((s) => s.text),
        ...(q.essaySubItems || []).map((s) => s.text),
        q.solution || '',
      ].join('\n'),
    );

    return (
      <div className="rounded-2xl bg-[#F8F9FE] border border-[#DDD6FE] p-4 space-y-4">
        {/* Metadata row: Label prefix, number, question code, type */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={q.labelPrefix || 'Câu'}
              onChange={(e) => updateQuestion(q.id, { labelPrefix: e.target.value as 'Câu' | 'Bài' })}
              className="h-8 px-2 rounded-lg border border-slate-200 bg-white font-bold text-slate-800"
            >
              <option value="Câu">Câu</option>
              <option value="Bài">Bài</option>
            </select>
            <input
              type="number"
              min="1"
              value={q.originalNumber ?? q.number}
              onChange={(e) => updateQuestion(q.id, { originalNumber: Math.max(1, Number(e.target.value) || 1) })}
              className="w-16 h-8 px-2 rounded-lg border border-slate-200 bg-white font-bold text-slate-800 tabular-nums"
              title="Số thứ tự hiển thị gốc"
            />
            <input
              type="text"
              value={q.questionCode || ''}
              onChange={(e) => updateQuestion(q.id, { questionCode: e.target.value.trim() || undefined })}
              placeholder="Mã câu (nếu có)"
              className="w-32 h-8 px-2.5 rounded-lg border border-slate-200 bg-white font-semibold text-slate-700"
            />
            <select
              value={q.type}
              onChange={(e) => {
                const nt = e.target.value as QuestionType;
                updateQuestion(q.id, {
                  type: nt,
                  options:
                    nt === 'mcq' && !q.options
                      ? [
                          { key: 'A', text: '' },
                          { key: 'B', text: '' },
                          { key: 'C', text: '' },
                          { key: 'D', text: '' },
                        ]
                      : q.options,
                  subItems:
                    nt === 'true_false' && !q.subItems
                      ? [
                          { key: 'a', text: '', correct: undefined },
                          { key: 'b', text: '', correct: undefined },
                          { key: 'c', text: '', correct: undefined },
                          { key: 'd', text: '', correct: undefined },
                        ]
                      : q.subItems,
                });
              }}
              className="h-8 px-2 rounded-lg border border-slate-200 bg-white font-bold text-slate-800"
            >
              <option value="mcq">Trắc nghiệm</option>
              <option value="true_false">Đúng/Sai</option>
              <option value="short_answer">Trả lời ngắn</option>
              <option value="essay">Tự luận</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <ImageAttachButton
              label="Đính kèm hình ảnh"
              compact
              onUploaded={(up) => insertUploadedImageIntoQuestion(q.id, up)}
              onError={setSaveError}
            />
            <button
              type="button"
              onClick={() => setEditingQuestionId(null)}
              className="rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              Xong sửa
            </button>
          </div>
        </div>

        {/* Prompt Textarea (supports Ctrl+V paste & drag-drop image without destroying formulas!) */}
        <div className="space-y-1.5">
          <label className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
            Nội dung đề bài (hỗ trợ kéo thả / Ctrl+V dán ảnh trực tiếp, giữ nguyên công thức [[media:...]] và $...$)
          </label>
          <textarea
            rows={3}
            value={q.prompt}
            onFocus={(e) => {
              activeFieldRef.current = {
                questionId: q.id,
                el: e.currentTarget,
                currentVal: () => questions.find((x) => x.id === q.id)?.prompt || '',
                apply: (nextVal) => updateQuestion(q.id, { prompt: nextVal }),
              };
            }}
            onChange={(e) => updateQuestion(q.id, { prompt: e.target.value })}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items || []);
              const imgItem = items.find((it) => it.type.startsWith('image/'));
              if (imgItem) {
                const f = imgItem.getAsFile();
                if (f) {
                  e.preventDefault();
                  handlePasteOrDropImage(q.id, f, q.prompt, e.currentTarget, (next) =>
                    updateQuestion(q.id, { prompt: next }),
                  );
                }
              }
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const f = Array.from(e.dataTransfer.files || []).find((x) => x.type.startsWith('image/'));
              if (f) {
                e.preventDefault();
                handlePasteOrDropImage(q.id, f, q.prompt, e.currentTarget, (next) =>
                  updateQuestion(q.id, { prompt: next }),
                );
              }
            }}
            className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm font-mono focus:outline-none focus:border-[#6D28D9]"
          />
          <div className="rounded-xl bg-white border border-slate-200/80 p-3 text-sm text-slate-800">
            <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Xem trước phần dẫn</div>
            <RichMathContent
              text={q.prompt}
              mediaMap={mediaMap}
              tableMap={tableMap}
              enableLightbox
              onReplaceMissingMedia={(occId) => {
                quickReplaceOccRef.current = occId;
                quickReplaceInputRef.current?.click();
              }}
            />
          </div>
        </div>

        {/* MCQ Option Editors */}
        {q.type === 'mcq' && q.options && (
          <div className="space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              Các phương án (bấm ô chữ để đổi đáp án đúng, sửa chữ bên phải không làm đổi đáp án)
            </div>
            {q.options.map((opt, oi) => {
              const isCorrect = (q.correctAnswer || '').toUpperCase() === opt.key.toUpperCase();
              return (
                <div
                  key={opt.key}
                  className={`rounded-xl border p-2.5 flex items-start gap-2.5 ${
                    isCorrect ? 'bg-[#ECFDF5] border-[#087B54]' : 'bg-white border-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleQuickSelectMcqAnswer(q.id, opt.key)}
                    className={`w-8 h-8 rounded-lg font-extrabold text-sm shrink-0 cursor-pointer ${
                      isCorrect ? 'bg-[#087B54] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {opt.key}
                  </button>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <input
                      type="text"
                      value={opt.text}
                      onFocus={(e) => {
                        activeFieldRef.current = {
                          questionId: q.id,
                          el: e.currentTarget,
                          inlineMode: true,
                          currentVal: () => questions.find((x) => x.id === q.id)?.options?.[oi]?.text || '',
                          apply: (nextVal) => {
                            const nextOpts = (questions.find((x) => x.id === q.id)?.options || []).map((o, idx) =>
                              idx === oi ? { ...o, text: nextVal } : o,
                            );
                            updateQuestion(q.id, { options: nextOpts });
                          },
                        };
                      }}
                      onChange={(e) => {
                        const nextOpts = q.options!.map((o, idx) => (idx === oi ? { ...o, text: e.target.value } : o));
                        updateQuestion(q.id, { options: nextOpts });
                      }}
                      onPaste={(e) => {
                        const imgItem = Array.from(e.clipboardData?.items || []).find((it) =>
                          it.type.startsWith('image/'),
                        );
                        if (imgItem) {
                          const f = imgItem.getAsFile();
                          if (f) {
                            e.preventDefault();
                            handlePasteOrDropImage(
                              q.id,
                              f,
                              opt.text,
                              e.currentTarget,
                              (nextVal) => {
                                const nextOpts = q.options!.map((o, idx) =>
                                  idx === oi ? { ...o, text: nextVal } : o,
                                );
                                updateQuestion(q.id, { options: nextOpts });
                              },
                              true,
                            );
                          }
                        }
                      }}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:border-[#6D28D9]"
                      placeholder={`Nội dung phương án ${opt.key}...`}
                    />
                    <div className="text-xs text-slate-700 px-1">
                      <RichMathContent text={opt.text} mediaMap={mediaMap} tableMap={tableMap} enableLightbox />
                    </div>
                  </div>
                  <ImageAttachButton
                    label=""
                    compact
                    onUploaded={(up) => {
                      const occId = up.id || makeNewOccurrenceId();
                      setMediaMap((prev) => ({
                        ...prev,
                        [occId]: { ...up, id: occId, kind: 'image', status: 'ok' },
                      }));
                      if (up.mediaId) preloadMediaIds([up.mediaId]);
                      const nextOpts = q.options!.map((o, idx) =>
                        idx === oi ? { ...o, text: `${o.text} [[media:${occId}]]`.trim() } : o,
                      );
                      updateQuestion(q.id, { options: nextOpts });
                    }}
                    onError={setSaveError}
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* True/False Sub-item Editors */}
        {q.type === 'true_false' && q.subItems && (
          <div className="space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              Các mệnh đề Đúng / Sai
            </div>
            {q.subItems.map((sub, si) => (
              <div key={sub.key} className="rounded-xl border border-slate-200 bg-white p-2.5 flex flex-wrap items-start gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-[#F5F3FF] text-[#6D28D9] font-extrabold text-xs flex items-center justify-center shrink-0">
                  {sub.key})
                </span>
                <div className="flex-1 min-w-[200px] space-y-1">
                  <input
                    type="text"
                    value={sub.text}
                    onFocus={(e) => {
                      activeFieldRef.current = {
                        questionId: q.id,
                        el: e.currentTarget,
                        inlineMode: true,
                        currentVal: () => questions.find((x) => x.id === q.id)?.subItems?.[si]?.text || '',
                        apply: (nextVal) => {
                          const nextSubs = (questions.find((x) => x.id === q.id)?.subItems || []).map((s, idx) =>
                            idx === si ? { ...s, text: nextVal } : s,
                          );
                          updateQuestion(q.id, { subItems: nextSubs });
                        },
                      };
                    }}
                    onChange={(e) => {
                      const nextSubs = q.subItems!.map((s, idx) => (idx === si ? { ...s, text: e.target.value } : s));
                      updateQuestion(q.id, { subItems: nextSubs });
                    }}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:border-[#6D28D9]"
                  />
                  <div className="text-xs text-slate-700 px-1">
                    <RichMathContent text={sub.text} mediaMap={mediaMap} tableMap={tableMap} enableLightbox />
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleQuickSelectTfAnswer(q.id, sub.key, true)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      sub.correct === true ? 'bg-[#16A34A] text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    Đúng
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickSelectTfAnswer(q.id, sub.key, false)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      sub.correct === false ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    Sai
                  </button>
                  <ImageAttachButton
                    label=""
                    compact
                    onUploaded={(up) => {
                      const occId = up.id || makeNewOccurrenceId();
                      setMediaMap((prev) => ({
                        ...prev,
                        [occId]: { ...up, id: occId, kind: 'image', status: 'ok' },
                      }));
                      if (up.mediaId) preloadMediaIds([up.mediaId]);
                      const nextSubs = q.subItems!.map((s, idx) =>
                        idx === si ? { ...s, text: `${s.text} [[media:${occId}]]`.trim() } : s,
                      );
                      updateQuestion(q.id, { subItems: nextSubs });
                    }}
                    onError={setSaveError}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Short Answer direct input */}
        {q.type === 'short_answer' && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-extrabold text-slate-700">Đáp án đúng (chuỗi gốc, giữ cả số 0 / dấu âm / dấu phẩy):</label>
            <input
              type="text"
              value={q.correctAnswer ?? ''}
              onChange={(e) => handleQuickChangeShortAnswer(q.id, e.target.value)}
              placeholder="Ví dụ: 0, 10, -12,5"
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm font-bold text-[#DC2626] w-44 focus:outline-none focus:border-[#6D28D9]"
            />
          </div>
        )}

        {/* Essay reference answer & sub-items */}
        {q.type === 'essay' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-extrabold text-slate-700">Đáp số tham khảo (nhãn ĐS, ẩn với học sinh khi thi):</label>
              <input
                type="text"
                value={q.referenceAnswer ?? ''}
                onChange={(e) => updateQuestion(q.id, { referenceAnswer: e.target.value || undefined })}
                placeholder="Ví dụ: 5"
                className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm font-bold text-slate-800 w-40"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
                Hướng dẫn chấm / Thang điểm (chỉ giáo viên thấy)
              </label>
              <textarea
                rows={2}
                value={q.gradingRubric || ''}
                onChange={(e) =>
                  updateQuestion(q.id, {
                    gradingRubric: e.target.value || undefined,
                    manualGradingConfirmed: true,
                  })
                }
                placeholder="Ghi chú biểu điểm từng ý cho giáo viên..."
                className="w-full rounded-xl border border-amber-200 bg-white p-2.5 text-sm focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>
        )}

        {/* Solution Editor (supports pasting/attaching images in solution!) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-extrabold uppercase tracking-wider text-[#0369A1]">
              Lời giải chi tiết (hiển thị ngay dưới thẻ, chỉ gửi học sinh khi giáo viên cho phép)
            </label>
            <ImageAttachButton
              label="Ảnh lời giải"
              compact
              onUploaded={(up) => {
                const occId = up.id || makeNewOccurrenceId();
                setMediaMap((prev) => ({
                  ...prev,
                  [occId]: { ...up, id: occId, kind: 'image', status: 'ok' },
                }));
                if (up.mediaId) preloadMediaIds([up.mediaId]);
                updateQuestion(q.id, { solution: `${q.solution || ''}\n[[media:${occId}]]`.trim() });
              }}
              onError={setSaveError}
            />
          </div>
          <textarea
            rows={3}
            value={q.solution || ''}
            onFocus={(e) => {
              activeFieldRef.current = {
                questionId: q.id,
                el: e.currentTarget,
                currentVal: () => questions.find((x) => x.id === q.id)?.solution || '',
                apply: (nextVal) => updateQuestion(q.id, { solution: nextVal || undefined }),
              };
            }}
            onChange={(e) => updateQuestion(q.id, { solution: e.target.value || undefined })}
            onPaste={(e) => {
              const imgItem = Array.from(e.clipboardData?.items || []).find((it) => it.type.startsWith('image/'));
              if (imgItem) {
                const f = imgItem.getAsFile();
                if (f) {
                  e.preventDefault();
                  handlePasteOrDropImage(q.id, f, q.solution || '', e.currentTarget, (next) =>
                    updateQuestion(q.id, { solution: next }),
                  );
                }
              }
            }}
            placeholder="Nhập lời giải chi tiết hoặc dán ảnh/công thức..."
            className="w-full rounded-xl border border-sky-200 bg-white p-2.5 text-sm focus:outline-none focus:border-sky-500"
          />
        </div>

        {/* Media Manager (resize locked aspect ratio, caption, reorder, reuse, replace/remove independently!) */}
        {qImages.some((id) => mediaMap[id]?.kind === 'image' || mediaMap[id]?.status === 'missing') && (
          <QuestionMediaManager
            question={q}
            mediaMap={mediaMap}
            reusableImages={Array.from(
              new Map(
                Object.values(mediaMap)
                  .filter((m) => m.kind === 'image' && m.mediaId && m.status !== 'missing')
                  .map((m) => [m.mediaId!, m]),
              ).values(),
            )}
            onUpdateMediaItem={(occId, patch) => {
              setIsDirty(true);
              setMediaMap((prev) => ({
                ...prev,
                [occId]: { ...prev[occId], ...patch },
              }));
            }}
            onReplaceMediaItemFile={async (occId, file) => {
              const uploaded = await uploadTeacherImageFile(file);
              setIsDirty(true);
              setMediaMap((prev) => ({
                ...prev,
                [occId]: {
                  ...(prev[occId] || { id: occId, kind: 'image' }),
                  id: occId,
                  mediaId: uploaded.mediaId,
                  mimeType: uploaded.mimeType,
                  filename: uploaded.filename,
                  status: 'ok',
                  errorMessage: undefined,
                },
              }));
              preloadMediaIds([uploaded.mediaId]);
            }}
            onRemoveOccurrence={(occId) => {
              setIsDirty(true);
              const cleaned = removeOccurrenceTokenFromQuestion(q, occId);
              const nextRight = q.rightSideMediaIds?.filter((id) => id !== occId);
              updateQuestion(q.id, {
                ...cleaned,
                rightSideMediaIds: nextRight && nextRight.length > 0 ? nextRight : undefined,
              });
            }}
            onMovePromptToken={(occId, dir) => {
              setIsDirty(true);
              updateQuestion(q.id, { prompt: moveTokenParagraph(q.prompt, occId, dir) });
            }}
            onReuseExistingImage={(sourceItem) => {
              setIsDirty(true);
              const newOcc = makeNewOccurrenceId();
              setMediaMap((prev) => ({
                ...prev,
                [newOcc]: { ...sourceItem, id: newOcc },
              }));
              insertTokenAtActiveOrPrompt(`[[media:${newOcc}]]`, q.id);
            }}
          />
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-40 bg-[#F5F5FC] flex flex-col overflow-hidden">
      {/* Hidden inputs for quick missing-media replace & toolbar image insertion */}
      <input
        ref={quickReplaceInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handleQuickReplaceMissing}
      />
      <input
        ref={toolbarImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const targetId = activeQuestionId || questions[0]?.id;
          if (!targetId) return;
          try {
            const up = await uploadTeacherImageFile(f);
            insertUploadedImageIntoQuestion(targetId, up);
          } catch (err) {
            setSaveError(err instanceof Error ? err.message : 'Tải ảnh thất bại.');
          }
        }}
      />

      {/* =================================================================== */}
      {/* TOP FIXED WHITE TOOLBAR (~68px) MATCHING SCREENSHOT EXACTLY         */}
      {/* =================================================================== */}
      <header className="h-[68px] shrink-0 bg-white border-b border-[#E5E7F2] px-3 sm:px-5 lg:px-7 flex items-center justify-between gap-2 z-30">
        {/* Left: Back arrow + Exam Title + Pencil */}
        <div className="flex items-center gap-2 min-w-0 flex-1 max-w-[44%]">
          <button
            type="button"
            onClick={requestExit}
            aria-label="Quay lại"
            className="w-9 h-9 rounded-xl hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          {editingTitleInline ? (
            <input
              type="text"
              autoFocus
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setIsDirty(true);
              }}
              onBlur={() => setEditingTitleInline(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') setEditingTitleInline(false);
              }}
              className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-[#2D3BA6] text-sm sm:text-base font-extrabold text-slate-900 focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitleInline(true)}
              className="group flex items-center gap-2 min-w-0 text-left cursor-pointer"
              title="Bấm để sửa tên đề"
            >
              <span className="font-extrabold text-sm sm:text-[16px] text-slate-900 truncate">
                {title || 'Đề kiểm tra chưa đặt tên'}
              </span>
              <Pencil className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#2D3BA6] shrink-0" />
            </button>
          )}
        </div>

        {/* Right: EXACT ORDER -> "+ Chèn ▾", "Σ Công thức", "Công cụ ▾", "Thẻ / Mã", "Hủy", "Tiếp tục" */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Mobile-only "Danh sách câu hỏi" Drawer trigger */}
          <button
            type="button"
            onClick={() => setMobileListOpen(true)}
            className="lg:hidden inline-flex items-center gap-1 rounded-xl bg-[#EEF0FF] px-2.5 py-2 text-xs font-bold text-[#2D3BA6] cursor-pointer"
          >
            <List className="w-4 h-4" />
            <span className="hidden xs:inline">Danh sách</span> ({questions.length})
          </button>

          {/* 1. + Chèn ▾ */}
          <div className="relative hidden md:block">
            <button
              type="button"
              onClick={() => {
                setInsertMenuOpen((v) => !v);
                setToolsMenuOpen(false);
              }}
              className="inline-flex items-center gap-1 rounded-xl hover:bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Chèn
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
            {insertMenuOpen && (
              <div className="absolute right-0 top-11 z-40 w-60 rounded-2xl bg-white border border-slate-200 shadow-xl py-1.5 text-xs font-semibold text-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setInsertMenuOpen(false);
                    toolbarImageInputRef.current?.click();
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4 text-emerald-600" />
                  Chèn hình ảnh tại con trỏ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInsertMenuOpen(false);
                    setShowTableModal(true);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                >
                  <Table2 className="w-4 h-4 text-indigo-600" />
                  Chèn bảng dữ liệu
                </button>
                <div className="border-t border-slate-100 my-1" />
                <div className="px-4 py-1 text-[10px] font-extrabold uppercase text-slate-400">Thêm câu hỏi mới</div>
                <button
                  type="button"
                  onClick={() => handleAddNewQuestion('mcq')}
                  className="w-full px-4 py-2 text-left hover:bg-slate-50 cursor-pointer"
                >
                  + Trắc nghiệm (1 ĐA)
                </button>
                <button
                  type="button"
                  onClick={() => handleAddNewQuestion('true_false')}
                  className="w-full px-4 py-2 text-left hover:bg-slate-50 cursor-pointer"
                >
                  + Trắc nghiệm Đúng / Sai
                </button>
                <button
                  type="button"
                  onClick={() => handleAddNewQuestion('short_answer')}
                  className="w-full px-4 py-2 text-left hover:bg-slate-50 cursor-pointer"
                >
                  + Trả lời ngắn
                </button>
                <button
                  type="button"
                  onClick={() => handleAddNewQuestion('essay')}
                  className="w-full px-4 py-2 text-left hover:bg-slate-50 cursor-pointer"
                >
                  + Tự luận
                </button>
              </div>
            )}
          </div>

          {/* 2. Σ Công thức */}
          <button
            type="button"
            onClick={() => {
              setInsertMenuOpen(false);
              setToolsMenuOpen(false);
              setShowFormulaModal(true);
            }}
            className="hidden md:inline-flex items-center gap-1 rounded-xl hover:bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700 cursor-pointer"
          >
            <Sigma className="w-4 h-4" />
            Công thức
          </button>

          {/* 3. Công cụ ▾ */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setToolsMenuOpen((v) => !v);
                setInsertMenuOpen(false);
              }}
              className="inline-flex items-center gap-1 rounded-xl hover:bg-slate-100 px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 cursor-pointer"
            >
              <Wrench className="w-4 h-4" />
              <span className="hidden sm:inline">Công cụ</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
            {toolsMenuOpen && (
              <div className="absolute right-0 top-11 z-40 w-64 rounded-2xl bg-white border border-slate-200 shadow-xl py-1.5 text-xs font-semibold text-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setShowErrorPanel((v) => !v);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-600" />
                    Kiểm tra lỗi &amp; cảnh báo
                  </span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[11px] font-extrabold ${blockingIssues.length > 0 ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {liveIssues.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setShowWordCompare((v) => !v);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <FileSearch className="w-4 h-4 text-indigo-600" />
                  {showWordCompare ? 'Ẩn đối chiếu Word gốc' : 'Đối chiếu Word gốc'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setShowStudentPreview(true);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <Eye className="w-4 h-4 text-sky-600" />
                  Xem như học sinh
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    handleSave('draft', false);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4 text-emerald-600" />
                  Lưu nháp ngay
                </button>
                <div className="border-t border-slate-100 my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    toolbarImageInputRef.current?.click();
                  }}
                  className="md:hidden w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4 text-emerald-600" />
                  Chèn hình ảnh
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setShowFormulaModal(true);
                  }}
                  className="md:hidden w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <Sigma className="w-4 h-4 text-indigo-600" />
                  Chèn công thức Toán
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setConfirmRenumberOpen(true);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4 text-slate-500" />
                  Đánh số lại câu hỏi (1..N)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setPhase('upload');
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <FileUp className="w-4 h-4 text-slate-500" />
                  Nạp file Word khác
                </button>
              </div>
            )}
          </div>

          {/* 4. Thẻ / Mã segmented switch */}
          <div className="inline-flex items-center rounded-xl bg-[#F3F4FA] border border-[#E5E7F2] p-0.5">
            <button
              type="button"
              onClick={() => {
                if (viewMode === 'code') applyCodeAndSwitchToCards(true);
              }}
              className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-bold transition cursor-pointer ${
                viewMode === 'cards'
                  ? 'bg-white text-[#2D3BA6] shadow-xs border border-[#DCE0F4]'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Thẻ
            </button>
            <button
              type="button"
              onClick={() => {
                if (viewMode === 'cards') switchToCodeMode();
              }}
              className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-bold transition cursor-pointer ${
                viewMode === 'code'
                  ? 'bg-white text-[#2D3BA6] shadow-xs border border-[#DCE0F4]'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Mã
            </button>
          </div>

          {/* 5. Hủy */}
          <button
            type="button"
            onClick={requestExit}
            className="hidden sm:inline-flex items-center justify-center rounded-xl bg-white hover:bg-slate-50 border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 cursor-pointer"
          >
            Hủy
          </button>

          {/* 6. Tiếp tục (#2D3BA6) */}
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave('published', canAssign)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2D3BA6] hover:bg-[#232F8A] disabled:opacity-60 px-4 sm:px-5 py-2 text-xs sm:text-sm font-bold text-white shadow-xs transition cursor-pointer whitespace-nowrap"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Tiếp tục
          </button>
        </div>
      </header>

      {/* =================================================================== */}
      {/* MAIN 74 / 26 WORKSPACE (1918x828 -> 46px outer padding, 1328/455)   */}
      {/* =================================================================== */}
      <div className="flex-1 min-h-0 overflow-hidden px-3 sm:px-5 lg:px-7 2xl:px-[46px] py-4 sm:py-5">
        <div className="h-full max-w-[1826px] mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,74fr)_minmax(290px,26fr)] gap-5">
          {/* LEFT COLUMN (74%): Scrollable Cards OR Code Editor (with optional Word Original Split) */}
          <div className={`h-full min-h-0 flex gap-4 ${showWordCompare ? 'flex-col xl:flex-row' : 'flex-col'}`}>
            <div
              ref={cardsScrollRef}
              onScroll={handleCardsScroll}
              className="flex-1 min-h-0 overflow-y-auto pr-1 sm:pr-2 space-y-5 pb-12"
            >
              {/* Status / Save Alerts */}
              {saveError && (
                <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs sm:text-sm font-bold text-rose-800 flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{saveError}</span>
                  </div>
                  <button type="button" onClick={() => setSaveError('')} className="text-rose-500 cursor-pointer">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
              {saveToast && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs sm:text-sm font-bold text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{saveToast}</span>
                </div>
              )}

              {/* Compact Stats & Quick Filter Strip */}
              <div className="rounded-[16px] bg-white border border-[#E5E7F2] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shadow-[0_2px_8px_rgba(15,23,42,0.02)]">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-semibold text-slate-600">
                  <span>
                    Đáp án: <strong className="text-emerald-700 tabular-nums">{summaryStats.withAnswer}/{questions.length}</strong>
                  </span>
                  <span>
                    Lời giải: <strong className="text-sky-700 tabular-nums">{summaryStats.withSolution}/{questions.length}</strong>
                  </span>
                  <span>
                    Hình ảnh: <strong className="text-slate-900 tabular-nums">{summaryStats.imageCount}</strong>
                  </span>
                  <span>
                    Công thức: <strong className="text-indigo-700 tabular-nums">{summaryStats.formulaCount}</strong>
                    {wordStats?.mathTypeTotal ? ` (${wordStats.mathTypeTotal} MathType)` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowErrorPanel((v) => !v)}
                    className={`inline-flex items-center gap-1 font-extrabold cursor-pointer ${
                      blockingIssues.length > 0 ? 'text-rose-600' : 'text-emerald-600'
                    }`}
                  >
                    Lỗi: {blockingIssues.length}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFilterNeedsReview((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold border transition cursor-pointer ${
                      filterNeedsReview
                        ? 'bg-rose-600 border-rose-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Filter className="w-3.5 h-3.5" />
                    Cần kiểm tra ({issuesByQuestionId.size})
                  </button>
                  {wordOriginalBlocks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowWordCompare((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold border transition cursor-pointer ${
                        showWordCompare
                          ? 'bg-[#6D28D9] border-[#6D28D9] text-white'
                          : 'bg-[#F5F3FF] border-[#DDD6FE] text-[#6D28D9] hover:bg-[#EDE9FE]'
                      }`}
                    >
                      <FileSearch className="w-3.5 h-3.5" />
                      Đối chiếu Word gốc
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSave('draft', false)}
                    disabled={saving}
                    className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Lưu nháp
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowStudentPreview(true)}
                    className="inline-flex items-center gap-1 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 px-3 py-1.5 text-xs font-bold text-sky-800 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Xem như học sinh
                  </button>
                </div>
              </div>

              {/* Optional TF Underline Convention Confirmation Banner (Section 4) */}
              {tfUnderlineDetected && !tfUnderlineConfirmed && (
                <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950">
                  <div className="space-y-0.5">
                    <div className="font-extrabold">Phát hiện câu Đúng/Sai có gạch chân nhãn ý a)/b)/c)/d)</div>
                    <div>
                      Hệ thống không tự mặc định ý không gạch chân là Sai. Nếu đề dùng quy ước <strong>“Ý gạch chân là Đúng, ý không gạch chân là Sai”</strong>, hãy xác nhận một lần cho cả tệp:
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleConfirmTfUnderlineConvention}
                    className="rounded-xl bg-amber-600 hover:bg-amber-700 px-4 py-2 text-xs font-bold text-white cursor-pointer shrink-0"
                  >
                    Xác nhận áp dụng cho cả tệp
                  </button>
                </div>
              )}

              {/* Ambiguous Boundary Confirmation Banner */}
              {wordStats?.boundaryStatus === 'ambiguous' && !boundaryConfirmed && (
                <div className="rounded-2xl bg-rose-50 border border-rose-300 p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-rose-900">
                  <div>
                    <strong>Cần kiểm tra ranh giới đề / đáp án:</strong> Vui lòng rà soát các câu cuối đề và bấm xác nhận không lộ đáp án trước khi giao bài.
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setBoundaryConfirmed(true);
                      setIsDirty(true);
                    }}
                    className="rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-bold text-white cursor-pointer shrink-0"
                  >
                    Đã kiểm tra · Xác nhận ranh giới
                  </button>
                </div>
              )}

              {/* Expandable Clickable Issues List */}
              {(showErrorPanel || blockingIssues.length > 0) && liveIssues.length > 0 && (
                <div className="rounded-[16px] bg-white border border-rose-200 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="font-extrabold text-sm text-rose-800 flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4" />
                      Danh sách cần kiểm tra ({blockingIssues.length} lỗi chặn · {liveIssues.length - blockingIssues.length} cảnh báo)
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowErrorPanel(false)}
                      className="text-xs font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      Thu gọn
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {liveIssues.map((iss) => (
                      <button
                        key={iss.id}
                        type="button"
                        onClick={() => iss.questionId && jumpToQuestion(iss.questionId)}
                        className={`w-full text-left rounded-xl px-3 py-2 text-xs font-semibold flex items-start gap-2 cursor-pointer transition ${
                          iss.severity === 'error'
                            ? 'bg-rose-50 hover:bg-rose-100 text-rose-900'
                            : 'bg-amber-50 hover:bg-amber-100 text-amber-900'
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{iss.message}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Unmatched End-of-File Solutions Panel ("Lời giải chưa ghép" - Section 5) */}
              {unmatchedSolutions.length > 0 && (
                <div className="rounded-[16px] bg-sky-50 border border-sky-200 p-4 space-y-3">
                  <div className="font-extrabold text-sm text-sky-900">
                    Lời giải chưa ghép ({unmatchedSolutions.length}) — chọn câu đích để gắn vào đúng thẻ:
                  </div>
                  {unmatchedSolutions.map((us) => (
                    <div key={us.id} className="rounded-xl bg-white border border-sky-200 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-sky-800">{us.label}</span>
                        <div className="flex items-center gap-2">
                          <select
                            value={unmatchedTargets[us.id] || ''}
                            onChange={(e) =>
                              setUnmatchedTargets((prev) => ({ ...prev, [us.id]: e.target.value }))
                            }
                            className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold"
                          >
                            <option value="">-- Chọn câu đích --</option>
                            {questions.map((q) => (
                              <option key={q.id} value={q.id}>
                                {q.sectionKey ? `Phần ${q.sectionKey} · ` : ''}
                                {q.labelPrefix || 'Câu'} {q.originalNumber ?? q.number}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!unmatchedTargets[us.id]}
                            onClick={() => handleAttachUnmatchedSolution(us)}
                            className="rounded-lg bg-[#2D3BA6] disabled:opacity-40 text-white px-3 py-1.5 text-xs font-bold cursor-pointer"
                          >
                            Gắn lời giải
                          </button>
                          <button
                            type="button"
                            onClick={() => setUnmatchedSolutions((prev) => prev.filter((x) => x.id !== us.id))}
                            className="text-xs text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Bỏ qua lời giải này"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div className="text-xs text-slate-700">
                        <RichMathContent text={us.content} mediaMap={mediaMap} tableMap={tableMap} enableLightbox />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* VIEW MODE: CODE ("Mã") */}
              {viewMode === 'code' ? (
                <div className="rounded-[16px] bg-white border border-[#E5E7F2] p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-extrabold text-base text-slate-900">Chế độ Mã (JSON có cấu trúc)</h3>
                      <p className="text-xs text-slate-500">
                        Dùng chung dữ liệu với chế độ Thẻ; kiểm tra cú pháp an toàn trước khi áp dụng, bảo toàn toàn bộ token ảnh <code>[[media:...]]</code>, bảng <code>[[table:...]]</code> và công thức.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCodeText(buildStructuredCodePayload());
                          setCodeError('');
                        }}
                        className="rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        Khôi phục từ Thẻ
                      </button>
                      <button
                        type="button"
                        onClick={() => applyCodeAndSwitchToCards(true)}
                        className="rounded-xl bg-[#2D3BA6] hover:bg-[#232F8A] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        Kiểm tra &amp; Áp dụng sang Thẻ
                      </button>
                    </div>
                  </div>

                  {codeError && (
                    <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs font-bold text-rose-700">
                      {codeError}
                    </div>
                  )}

                  <textarea
                    rows={24}
                    value={codeText}
                    onChange={(e) => setCodeText(e.target.value)}
                    spellCheck={false}
                    className="w-full rounded-xl border border-slate-200 bg-slate-950 text-emerald-200 font-mono text-xs leading-relaxed p-4 focus:outline-none focus:border-[#6D28D9]"
                  />
                </div>
              ) : (
                /* VIEW MODE: CARDS ("Thẻ") */
                <div className="space-y-5">
                  {sectionGroups.length === 0 ? (
                    <div className="rounded-[16px] bg-white border border-[#E5E7F2] p-10 text-center text-slate-500 text-sm">
                      {filterNeedsReview
                        ? 'Không có câu hỏi nào cần kiểm tra. Tuyệt vời!'
                        : 'Chưa có câu hỏi nào trong đề.'}
                    </div>
                  ) : (
                    sectionGroups.map((grp) => (
                      <div key={grp.section.key} className="space-y-5">
                        {/* Section Header & Verbatim Instructions (only when section exists) */}
                        {(sections.length > 1 || grp.section.instructions) && (
                          <div className="rounded-[14px] bg-white border-l-4 border-[#6D28D9] border border-[#E5E7F2] px-5 py-3.5 space-y-1 shadow-[0_1px_6px_rgba(15,23,42,0.02)]">
                            <div className="font-extrabold text-sm sm:text-base text-[#2D3BA6]">
                              {grp.section.title}
                            </div>
                            {grp.section.instructions && (
                              <div className="text-xs sm:text-sm text-slate-600 whitespace-pre-wrap">
                                <RichMathContent
                                  text={grp.section.instructions}
                                  mediaMap={mediaMap}
                                  tableMap={tableMap}
                                  enableLightbox
                                />
                              </div>
                            )}
                          </div>
                        )}

                        {grp.questions.map((q) => {
                          const globalIdx = questions.findIndex((x) => x.id === q.id);
                          return (
                            <QuestionCardView
                              key={q.id}
                              question={q}
                              mediaMap={mediaMap}
                              tableMap={tableMap}
                              mode="teacher_review"
                              isActive={activeQuestionId === q.id}
                              isEditing={editingQuestionId === q.id}
                              issues={issuesByQuestionId.get(q.id) || []}
                              onSelectCard={() => setActiveQuestionId(q.id)}
                              onToggleEdit={() =>
                                setEditingQuestionId((prev) => (prev === q.id ? null : q.id))
                              }
                              onChangePoints={(pts) => updateQuestion(q.id, { points: pts })}
                              onQuickSelectMcqAnswer={(key) => handleQuickSelectMcqAnswer(q.id, key)}
                              onQuickSelectTfAnswer={(sk, val) => handleQuickSelectTfAnswer(q.id, sk, val)}
                              onQuickChangeShortAnswer={(val) => handleQuickChangeShortAnswer(q.id, val)}
                              onResolveConflict={(sk, val) => handleResolveConflict(q.id, sk, val)}
                              onOpenWordCompare={
                                wordOriginalBlocks.length > 0
                                  ? () => {
                                      setActiveQuestionId(q.id);
                                      setShowWordCompare(true);
                                    }
                                  : undefined
                              }
                              onReplaceMissingMedia={(occId) => {
                                quickReplaceOccRef.current = occId;
                                quickReplaceInputRef.current?.click();
                              }}
                              onUploadAudio={(file) => handleUploadAudioForQuestion(q.id, file)}
                              onRemoveAudio={() =>
                                updateQuestion(q.id, { audioMediaId: undefined, audioFilename: undefined })
                              }
                              onUpdateTags={(tags) => updateQuestion(q.id, { tags })}
                              onOpenSwapModal={() => openSwapQuestionModal(q.id)}
                              onAddMcqOption={() => {
                                const cur = q.options || [];
                                const nextChar = String.fromCharCode(65 + cur.length);
                                if (cur.length >= 8) return;
                                updateQuestion(q.id, { options: [...cur, { key: nextChar, text: '' }] });
                                setEditingQuestionId(q.id);
                              }}
                              onOpenSolutionEditor={() => setEditingQuestionId(q.id)}
                              onDuplicate={() => {
                                setIsDirty(true);
                                const clone: Question = {
                                  ...JSON.parse(JSON.stringify(q)),
                                  id: `q_dup_${Date.now().toString(36)}`,
                                  originalNumber: (q.originalNumber ?? q.number) + 1,
                                };
                                setQuestions((prev) => {
                                  const next = [...prev];
                                  next.splice(globalIdx + 1, 0, clone);
                                  return next;
                                });
                              }}
                              onMoveUp={
                                globalIdx > 0
                                  ? () => {
                                      setIsDirty(true);
                                      setQuestions((prev) => {
                                        const next = [...prev];
                                        [next[globalIdx - 1], next[globalIdx]] = [next[globalIdx], next[globalIdx - 1]];
                                        return next;
                                      });
                                    }
                                  : undefined
                              }
                              onMoveDown={
                                globalIdx < questions.length - 1
                                  ? () => {
                                      setIsDirty(true);
                                      setQuestions((prev) => {
                                        const next = [...prev];
                                        [next[globalIdx], next[globalIdx + 1]] = [next[globalIdx + 1], next[globalIdx]];
                                        return next;
                                      });
                                    }
                                  : undefined
                              }
                              onDelete={() => {
                                setIsDirty(true);
                                setQuestions((prev) => prev.filter((x) => x.id !== q.id));
                                if (editingQuestionId === q.id) setEditingQuestionId(null);
                              }}
                              renderEditPanel={renderCardEditPanel(q)}
                            />
                          );
                        })}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* OPTIONAL TEACHER-ONLY SIDE PANEL: "Đối chiếu Word gốc" */}
            {showWordCompare && wordOriginalBlocks.length > 0 && (
              <div className="xl:w-[44%] h-[42vh] xl:h-full rounded-[16px] bg-white border border-[#DDD6FE] shadow-sm flex flex-col overflow-hidden shrink-0">
                <div className="px-4 py-3 border-b border-slate-200 bg-[#F8F7FF] flex items-center justify-between gap-2 shrink-0">
                  <div>
                    <div className="font-extrabold text-sm text-[#4C1D95] flex items-center gap-1.5">
                      <FileSearch className="w-4 h-4" />
                      Đối chiếu Word gốc (chỉ giáo viên)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Bố cục đoạn, bảng, công thức và hình ảnh theo thứ tự nguyên bản trong tệp Word.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowWordCompare(false)}
                    className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-sm leading-relaxed text-slate-800">
                  {wordOriginalBlocks.map((blk, i) => {
                    const isHighlighted = Boolean(activeQuestionId && blk.questionId === activeQuestionId);
                    if (blk.kind === 'page_break') {
                      return (
                        <div key={`pb_${i}`} className="flex items-center gap-2 py-1 text-[10px] font-bold uppercase text-slate-400">
                          <div className="flex-1 border-t border-dashed border-slate-300" />
                          <span>Sang trang</span>
                          <div className="flex-1 border-t border-dashed border-slate-300" />
                        </div>
                      );
                    }
                    return (
                      <div
                        key={`ob_${blk.index}_${i}`}
                        className={`rounded-lg px-2.5 py-1.5 transition ${
                          isHighlighted
                            ? 'bg-[#F5F3FF] ring-2 ring-[#6D28D9]/40'
                            : blk.isAnswerRegion
                              ? 'bg-amber-50/50 border-l-2 border-amber-300'
                              : ''
                        } ${blk.align === 'center' ? 'text-center' : blk.align === 'right' ? 'text-right' : 'text-left'} ${
                          blk.isHeading ? 'font-extrabold text-indigo-950' : ''
                        }`}
                      >
                        {blk.kind === 'tbl' && blk.tableId ? (
                          <RichMathContent
                            text={`[[table:${blk.tableId}]]`}
                            mediaMap={mediaMap}
                            tableMap={tableMap}
                            enableLightbox
                          />
                        ) : (
                          <RichMathContent
                            text={blk.text || ''}
                            mediaMap={mediaMap}
                            tableMap={tableMap}
                            enableLightbox
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN (26%): Pinned "Danh sách câu hỏi" panel on desktop */}
          <aside className="hidden lg:block min-w-0">{renderRightNavPanel()}</aside>
        </div>
      </div>

      {/* =================================================================== */}
      {/* MOBILE DRAWER: "Danh sách câu hỏi" (390 × 844)                      */}
      {/* =================================================================== */}
      {mobileListOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex justify-end bg-slate-950/50 backdrop-blur-xs">
          <div className="w-[330px] max-w-[90vw] h-full bg-[#F5F5FC] p-3 flex flex-col">
            <div className="flex justify-end mb-2">
              <button
                type="button"
                onClick={() => setMobileListOpen(false)}
                className="inline-flex items-center gap-1 rounded-xl bg-white border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
                Đóng
              </button>
            </div>
            <div className="flex-1 min-h-0">{renderRightNavPanel()}</div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: "Chia điểm"                                                  */}
      {/* =================================================================== */}
      {showScoringModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[24px] bg-white shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">Chia điểm &amp; Thang điểm đề thi</h3>
              <button type="button" onClick={() => setShowScoringModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            {proposedScoring && (
              <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3 text-xs text-indigo-900">
                {proposedScoring.detectedFromRubric
                  ? 'Hệ thống đã tự đọc thang điểm từ hướng dẫn chấm trong file Word. Thầy có thể chỉnh sửa lại bên dưới.'
                  : 'Hệ thống đã đề xuất thang điểm chuẩn BGD 2025 để thầy kiểm tra và xác nhận.'}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Phần I – Mỗi câu TN (đ)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={p1Pt}
                  onChange={(e) => setP1Pt(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Phần II – Mỗi câu Đúng/Sai (đ)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={p2Pt}
                  onChange={(e) => setP2Pt(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Phần III – Mỗi câu TLN (đ)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={p3Pt}
                  onChange={(e) => setP3Pt(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Phần IV – Mỗi câu Tự luận (đ)</label>
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  value={p4Pt}
                  onChange={(e) => setP4Pt(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                />
              </div>
            </div>

            <div className="space-y-2 rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs">
              <label className="font-extrabold text-slate-800 block">Quy tắc chấm Phần II (Đúng/Sai)</label>
              <select
                value={tfScoringMode}
                onChange={(e) => setTfScoringMode(e.target.value as TfScoringMode)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white font-semibold"
              >
                <option value="bgd_2025">Theo bậc BGD 2025 (mặc định 0,1 / 0,25 / 0,5 / 1,0)</option>
                <option value="linear">Chia đều điểm cho 4 ý</option>
              </select>
              {tfScoringMode === 'bgd_2025' && (
                <div className="grid grid-cols-4 gap-2 pt-1">
                  {([
                    ['one', 'Đúng 1 ý'],
                    ['two', 'Đúng 2 ý'],
                    ['three', 'Đúng 3 ý'],
                    ['four', 'Đúng 4 ý'],
                  ] as const).map(([k, lbl]) => (
                    <div key={k}>
                      <div className="text-[11px] font-semibold text-slate-500 mb-0.5">{lbl}</div>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="1"
                        value={tfScoringTiers[k]}
                        onChange={(e) =>
                          setTfScoringTiers((prev) => ({
                            ...prev,
                            [k]: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-bold"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 text-xs">
              <label className="font-bold text-slate-700">Tổng điểm mục tiêu của đề:</label>
              <input
                type="number"
                step="0.5"
                min="1"
                value={maxScore}
                onChange={(e) => {
                  setMaxScore(Math.max(1, Number(e.target.value) || 10));
                  setIsDirty(true);
                }}
                className="w-24 h-9 px-3 rounded-xl border border-slate-200 text-center font-extrabold text-[#2D3BA6]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowScoringModal(false)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={handleApplyBulkScoring}
                className="rounded-xl bg-[#2D3BA6] hover:bg-[#232F8A] px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Áp dụng chia điểm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: "Thông tin đề"                                               */}
      {/* =================================================================== */}
      {showExamInfoModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-[24px] bg-white shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">Thông tin đề kiểm tra</h3>
              <button type="button" onClick={() => setShowExamInfoModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">Tên đề bài</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Môn học / Bộ sách</label>
                <input
                  type="text"
                  value={subjectName}
                  onChange={(e) => {
                    setSubjectName(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="Ví dụ: TOÁN 11 – KẾT NỐI TRI THỨC"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Trường / Sở GD</label>
                <input
                  type="text"
                  value={schoolName}
                  onChange={(e) => {
                    setSchoolName(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Khối lớp</label>
                <select
                  value={grade}
                  onChange={(e) => {
                    setGrade(Number(e.target.value) as GradeLevel);
                    setIsDirty(true);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold"
                >
                  <option value={10}>Khối 10</option>
                  <option value={11}>Khối 11</option>
                  <option value={12}>Khối 12</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Thời gian làm bài (phút)</label>
                <input
                  type="number"
                  min="1"
                  max="360"
                  value={durationMinutes}
                  onChange={(e) => {
                    setDurationMinutes(Math.max(1, Number(e.target.value) || 45));
                    setIsDirty(true);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Năm học</label>
                <input
                  type="text"
                  value={schoolYearLabel}
                  onChange={(e) => {
                    setSchoolYearLabel(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="2025 – 2026"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Loại đề</label>
                <select
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value as ExamCategory);
                    setIsDirty(true);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white"
                >
                  {EXAM_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Chủ đề Toán</label>
                <select
                  value={topic}
                  onChange={(e) => {
                    setTopic(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white"
                >
                  {MATH_TOPICS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Mức độ</label>
                <select
                  value={difficulty}
                  onChange={(e) => {
                    setDifficulty(e.target.value as DifficultyLevel);
                    setIsDirty(true);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white"
                >
                  {DIFFICULTY_LEVELS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowExamInfoModal(false)}
                className="rounded-xl bg-[#2D3BA6] hover:bg-[#232F8A] px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Lưu thông tin
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: "Σ Công thức"                                                */}
      {/* =================================================================== */}
      {showFormulaModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">Bộ gõ công thức Toán (LaTeX / KaTeX)</h3>
              <button type="button" onClick={() => setShowFormulaModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {FORMULA_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setFormulaDraft((prev) => `${prev}${prev ? ' ' : ''}${p.tex}`)}
                  className="rounded-lg bg-[#F5F3FF] hover:bg-[#EDE9FE] border border-[#DDD6FE] px-2.5 py-1 text-xs font-bold text-[#6D28D9] cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={formulaDraft}
              onChange={(e) => setFormulaDraft(e.target.value)}
              placeholder="Ví dụ: f'(x) = x^2 - 1"
              className="w-full rounded-xl border border-slate-200 p-3 font-mono text-sm focus:outline-none focus:border-[#6D28D9]"
            />

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 min-h-[60px] flex items-center justify-center">
              {formulaDraft.trim() ? (
                <span
                  dangerouslySetInnerHTML={{
                    __html: katex.renderToString(formulaDraft.trim(), {
                      throwOnError: false,
                      strict: false,
                    }),
                  }}
                />
              ) : (
                <span className="text-xs text-slate-400">Xem trước công thức tại đây...</span>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowFormulaModal(false)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleInsertFormulaConfirm}
                className="rounded-xl bg-[#2D3BA6] hover:bg-[#232F8A] px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Chèn công thức
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: "Chèn bảng dữ liệu"                                          */}
      {/* =================================================================== */}
      {showTableModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Chèn bảng dữ liệu mới</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Số hàng (2–8)</label>
                <input
                  type="number"
                  min="2"
                  max="8"
                  value={tableRowsDraft}
                  onChange={(e) => setTableRowsDraft(Number(e.target.value) || 3)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Số cột (2–6)</label>
                <input
                  type="number"
                  min="2"
                  max="6"
                  value={tableColsDraft}
                  onChange={(e) => setTableColsDraft(Number(e.target.value) || 3)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowTableModal(false)}
                className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleInsertTableConfirm}
                className="rounded-xl bg-[#2D3BA6] px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Chèn bảng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: "Đổi câu khác" (Teacher actively chooses & confirms!)        */}
      {/* =================================================================== */}
      {swapTargetQId && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] rounded-[24px] bg-white shadow-2xl flex flex-col overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Đổi câu khác từ kho đề của thầy</h3>
                <p className="text-xs text-slate-500">
                  Hệ thống chỉ thay thế khi thầy chủ động chọn câu cụ thể và bấm xác nhận.
                </p>
              </div>
              <button type="button" onClick={() => setSwapTargetQId(null)} className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100">
              <input
                type="text"
                value={swapSearch}
                onChange={(e) => setSwapSearch(e.target.value)}
                placeholder="Tìm nội dung câu hỏi hoặc tên đề trong kho..."
                className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-[#2D3BA6]"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {loadingBank ? (
                <div className="py-10 text-center text-sm text-slate-400">Đang tải câu hỏi từ kho đề...</div>
              ) : (
                (() => {
                  const targetQ = questions.find((x) => x.id === swapTargetQId);
                  const candidates = bankExams.flatMap((ex) =>
                    (ex.questions || [])
                      .filter((q) => (!targetQ || q.type === targetQ.type) && q.id !== targetQ?.id)
                      .filter((q) => {
                        if (!swapSearch.trim()) return true;
                        const s = swapSearch.trim().toLowerCase();
                        return ex.title.toLowerCase().includes(s) || q.prompt.toLowerCase().includes(s);
                      })
                      .map((q) => ({
                        examTitle: ex.title,
                        question: q,
                        mediaMap: ex.mediaMap,
                        tableMap: ex.tableMap,
                      })),
                  );
                  if (candidates.length === 0) {
                    return (
                      <div className="py-10 text-center text-sm text-slate-400">
                        Chưa có câu cùng dạng trong kho đề. Thầy có thể sửa trực tiếp trên thẻ hiện tại.
                      </div>
                    );
                  }
                  return candidates.slice(0, 40).map((cand) => {
                    const isPicked = selectedSwapCandidate?.question.id === cand.question.id;
                    return (
                      <button
                        key={`${cand.examTitle}_${cand.question.id}`}
                        type="button"
                        onClick={() => setSelectedSwapCandidate(cand)}
                        className={`w-full text-left rounded-xl border p-3.5 transition cursor-pointer space-y-1 ${
                          isPicked
                            ? 'border-2 border-[#2D3BA6] bg-[#EEF0FF]/50'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-[11px] font-bold text-[#2D3BA6]">
                          {cand.examTitle} · {cand.question.labelPrefix || 'Câu'} {cand.question.originalNumber ?? cand.question.number}
                        </div>
                        <div className="text-sm text-slate-800 line-clamp-3">
                          <RichMathContent text={cand.question.prompt} mediaMap={cand.mediaMap} tableMap={cand.tableMap} enableLightbox={false} />
                        </div>
                      </button>
                    );
                  });
                })()
              )}
            </div>

            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSwapTargetQId(null)}
                className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!selectedSwapCandidate}
                onClick={confirmSwapQuestion}
                className="rounded-xl bg-[#2D3BA6] disabled:opacity-40 px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Xác nhận đổi câu này
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: "Xem như học sinh" (Zero answers, zero solutions, zero tools) */}
      {/* =================================================================== */}
      {showStudentPreview && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex flex-col items-center p-3 sm:p-5">
          <div className="w-full max-w-5xl bg-white rounded-2xl px-4 py-3 mb-3 flex flex-wrap items-center justify-between gap-2 shadow-xl">
            <div className="flex items-center gap-2">
              <Eye className="w-4 h-4 text-[#2D3BA6]" />
              <span className="font-extrabold text-sm text-slate-900">
                Xem như học sinh đang làm bài (không hiện đáp án, dấu ✓, X, ĐS hay lời giải)
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewViewport('desktop')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer ${
                    previewViewport === 'desktop' ? 'bg-white text-[#2D3BA6] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  Máy tính
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewViewport('mobile')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer ${
                    previewViewport === 'mobile' ? 'bg-white text-[#2D3BA6] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Điện thoại
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowStudentPreview(false)}
                className="rounded-xl bg-rose-600 hover:bg-rose-700 px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
              >
                Đóng xem thử
              </button>
            </div>
          </div>

          <div
            className={`flex-1 overflow-y-auto rounded-[24px] bg-[#F5F5FC] p-4 sm:p-6 shadow-2xl transition-all ${
              previewViewport === 'mobile' ? 'w-[390px] max-w-full' : 'w-full max-w-5xl'
            }`}
          >
            <div className="rounded-2xl bg-white border border-[#E5E7F2] p-4 mb-4 flex items-center justify-between">
              <div>
                <div className="font-extrabold text-base text-slate-900">{title}</div>
                <div className="text-xs text-slate-500">
                  Khối {grade} · Thời gian {durationMinutes} phút · {questions.length} câu
                </div>
              </div>
              <div className="rounded-xl bg-[#EEF0FF] px-3 py-1.5 font-mono font-extrabold text-sm text-[#2D3BA6]">
                {String(durationMinutes).padStart(2, '0')}:00
              </div>
            </div>

            <div className="space-y-4">
              {questions.map((q) => (
                <QuestionCardView
                  key={`preview_${q.id}`}
                  question={{
                    ...q,
                    correctAnswer: undefined,
                    referenceAnswer: undefined,
                    solution: undefined,
                    gradingRubric: undefined,
                    subItems: q.subItems?.map((s) => ({ ...s, correct: undefined })),
                  }}
                  mediaMap={mediaMap}
                  tableMap={tableMap}
                  mode="student_taking"
                  canSeeAnswers={false}
                  canSeeSolutions={false}
                  studentAnswer={previewAnswers[q.id]}
                  onStudentAnswerChange={(val) =>
                    setPreviewAnswers((prev) => ({ ...prev, [q.id]: val }))
                  }
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* CONFIRMATION MODALS (Unsaved Exit & Explicit Renumbering)           */}
      {/* =================================================================== */}
      {confirmExitOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Có thay đổi chưa lưu</h3>
            <p className="text-sm text-slate-600">
              Thầy có muốn lưu nháp trước khi thoát màn hình biên tập đề không? Nếu bỏ qua, các chỉnh sửa vừa thực hiện sẽ không được lưu.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmExitOpen(false)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Ở lại sửa tiếp
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExitOpen(false);
                  handleSave('draft', false);
                }}
                className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Lưu nháp &amp; thoát
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExitOpen(false);
                  onCancel();
                }}
                className="rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Bỏ thay đổi
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmRenumberOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Xác nhận đánh số lại câu hỏi?</h3>
            <p className="text-sm text-slate-600">
              Mặc định hệ thống giữ nguyên số thứ tự gốc trong file Word (ví dụ Câu 10–19). Chỉ bấm xác nhận nếu thầy thực sự muốn đánh số lại từ 1 trong từng phần.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRenumberOpen(false)}
                className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleRenumberExplicit}
                className="rounded-xl bg-[#2D3BA6] px-4 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Đánh số lại
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
