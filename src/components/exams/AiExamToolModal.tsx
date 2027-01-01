import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileJson,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  StopCircle,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  type DifficultyLevel,
  type Exam,
  type ExamMediaItem,
  type ExamSection,
  type ExamTableData,
  type GradeLevel,
  type Question,
  type TfScoringMode,
} from '../../types';
import {
  AI_DIFFICULTY_LEVELS,
  BASE_DIFFICULTY_ORDER,
  computeDifficultyAllocation,
  isAllDifficulty,
  normalizeQuestionDifficulty,
  sanitizeAiDifficulty,
  sanitizeManualDifficultyCounts,
  summarizeQuestionDifficultyDistribution,
  type AiDifficultyLevel,
} from '../../lib/aiDifficulty';
import {
  AI_PIPELINE_LABELS,
  type AiCreationMode,
  type AiDraftSourceFileRef,
  type AiExamDraft,
  type AiPipelineStage,
  type IngestedSourceFile,
  type MathFigureSpec,
  type SourceScopePrecheckResult,
  type SourceStructureBlueprint,
  type SourceUsageMode,
} from '../../lib/aiExamTypes';
import { apiFetch } from '../../lib/api';
import { AI_PROVIDERS } from '../../lib/aiProviders';
import { getActiveAiProvider, hasConfiguredAiKey } from '../../lib/geminiSettings';
import { filterValidLessonIdsForGrade, formatKnttLessonsDisplay } from '../../lib/knttCatalog';
import { getCachedMediaUrl, preloadMediaIds } from '../../lib/mediaCache';
import { OPEN_GEMINI_SETTINGS_EVENT } from '../ApiKeySettings';
import { KnttLessonPicker } from '../common/KnttLessonPicker';
import {
  SourceUploaderPanel,
  renderTransformedImageBase64,
} from './ai-tool/SourceUploaderPanel';
import { QuestionReviewCard } from './ai-tool/QuestionReviewCard';
import { FigureInspectorModal } from './ai-tool/FigureInspectorModal';
import { WordExportModal } from './ai-tool/WordExportModal';

interface AiExamToolModalProps {
  onImportIntoEditor: (draftExam: Exam) => void;
  onCancel: () => void;
}

const PIPELINE_STEPS: AiPipelineStage[] = [
  'reading_files',
  'recognizing',
  'drafting_questions',
  'rendering_figures',
  'verifying',
  'ready_for_review',
];

export const AiExamToolModal: React.FC<AiExamToolModalProps> = ({
  onImportIntoEditor,
  onCancel,
}) => {
  // Creation Mode: A (Prompt) vs B (Source Files)
  const [creationMode, setCreationMode] = useState<AiCreationMode>('prompt');

  // Mode A & shared KNTT scope configuration
  const [subject, setSubject] = useState('Toán');
  const [grade, setGrade] = useState<GradeLevel>(12);
  const [lessonIds, setLessonIds] = useState<string[]>([]);
  const [scopeDetails, setScopeDetails] = useState('');
  const [difficulty, setDifficulty] = useState<AiDifficultyLevel>('Thông hiểu');
  const [manualDiffCounts, setManualDiffCounts] = useState<Record<DifficultyLevel, number> | null>(null);
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [maxScore, setMaxScore] = useState(10);

  // Derived display topic from KNTT selection (backward-compatible with legacy topic strings)
  const topic = useMemo(
    () => formatKnttLessonsDisplay(grade, lessonIds, `Toán ${grade} · Kết nối tri thức`),
    [grade, lessonIds],
  );

  // Flexible 4-part toggles & counts (NOT forced to always have all 4 parts!)
  const [usePart1, setUsePart1] = useState(true);
  const [usePart2, setUsePart2] = useState(true);
  const [usePart3, setUsePart3] = useState(true);
  const [usePart4, setUsePart4] = useState(true);
  const [mcqCount, setMcqCount] = useState(4);
  const [trueFalseCount, setTrueFalseCount] = useState(1);
  const [shortAnswerCount, setShortAnswerCount] = useState(2);
  const [essayCount, setEssayCount] = useState(1);

  const [part1Pts, setPart1Pts] = useState(0.5);
  const [part2Pts, setPart2Pts] = useState(2);
  const [part3Pts, setPart3Pts] = useState(1.5);
  const [part4Pts, setPart4Pts] = useState(3);
  const [tfScoringMode, setTfScoringMode] = useState<TfScoringMode>('bgd_2025');

  const [autoFigures, setAutoFigures] = useState(true); // ON by default!
  const [figureInstructions, setFigureInstructions] = useState('');
  const [customInstructions, setCustomInstructions] = useState('');

  // Mode B: Source files configuration (preserved across mode/grade/lesson/config switches!)
  const [sources, setSources] = useState<IngestedSourceFile[]>([]);
  const [sourceUsageMode, setSourceUsageMode] = useState<SourceUsageMode>('keep_original');
  const [sourceDescription, setSourceDescription] = useState('');
  const [blueprint, setBlueprint] = useState<SourceStructureBlueprint | null>(null);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [precheck, setPrecheck] = useState<SourceScopePrecheckResult | null>(null);
  const [restoredMissingFiles, setRestoredMissingFiles] = useState<string[]>([]);

  const handleGradeChange = (nextGrade: GradeLevel) => {
    if (nextGrade === grade) return;
    if (lessonIds.length > 0 || scopeDetails.trim().length > 0) {
      const ok = window.confirm(
        'Đổi khối sẽ bỏ các bài học và phạm vi chi tiết của khối cũ (tệp đính kèm và mô tả yêu cầu tạo đề vẫn được giữ nguyên). Tiếp tục?',
      );
      if (!ok) return;
    }
    setGrade(nextGrade);
    setLessonIds([]);
    setScopeDetails('');
  };

  // Pipeline state
  const [stage, setStage] = useState<AiPipelineStage>('idle');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [modelUsed, setModelUsed] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  // Generated / Reviewed Exam State
  const [draftId, setDraftId] = useState<string | null>(null);
  const [generatedTitle, setGeneratedTitle] = useState('');
  const [generatedSections, setGeneratedSections] = useState<ExamSection[]>([]);
  const [generatedQuestions, setGeneratedQuestions] = useState<Question[]>([]);
  const [mediaMap, setMediaMap] = useState<Record<string, ExamMediaItem>>({});
  const [tableMap, setTableMap] = useState<Record<string, ExamTableData> | undefined>(undefined);

  // Per-question action states
  const [verifyingQId, setVerifyingQId] = useState<string | null>(null);
  const [regeneratingQId, setRegeneratingQId] = useState<string | null>(null);
  const [retryingErrors, setRetryingErrors] = useState(false);

  // Drafts Drawer / Bar
  const [savedDrafts, setSavedDrafts] = useState<AiExamDraft[]>([]);
  const [showDraftsPanel, setShowDraftsPanel] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftToast, setDraftToast] = useState('');

  // Modals & Helpers
  const [promptPreview, setPromptPreview] = useState('');
  const [copied, setCopied] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteInput, setPasteInput] = useState('');
  const [showWordExport, setShowWordExport] = useState(false);
  const [inspectFigureQId, setInspectFigureQId] = useState<string | null>(null);

  const effectiveMcq = usePart1 ? Math.max(0, mcqCount) : 0;
  const effectiveTf = usePart2 ? Math.max(0, trueFalseCount) : 0;
  const effectiveShort = usePart3 ? Math.max(0, shortAnswerCount) : 0;
  const effectiveEssay = usePart4 ? Math.max(0, essayCount) : 0;

  const configuredTotalQuestions = effectiveMcq + effectiveTf + effectiveShort + effectiveEssay;
  const configuredTotalScore =
    Math.round(
      (effectiveMcq * part1Pts +
        effectiveTf * part2Pts +
        effectiveShort * part3Pts +
        effectiveEssay * part4Pts) *
        100,
    ) / 100;

  // Live difficulty allocation preview (for Mode A & Mode B)
  const modeBSelectedSourceQuestions = useMemo(
    () =>
      sources
        .filter((s) => s.status !== 'error')
        .flatMap((s) => s.extractedQuestions.filter((q) => s.selectedQuestionIds.includes(q.id))),
    [sources],
  );
  const modeBPlannedTotal = useMemo(() => {
    if (creationMode !== 'source') return configuredTotalQuestions;
    if (sourceUsageMode === 'structure_new' && blueprint) {
      const bpSum = blueprint.sections
        .filter((s) => s.enabled && s.count > 0)
        .reduce((acc, s) => acc + s.count, 0);
      if (bpSum > 0) return bpSum;
    }
    if (configuredTotalQuestions > 0) return configuredTotalQuestions;
    if (sourceUsageMode === 'similar') return modeBSelectedSourceQuestions.length;
    return 0;
  }, [creationMode, sourceUsageMode, blueprint, configuredTotalQuestions, modeBSelectedSourceQuestions.length]);

  const liveAllocation = useMemo(
    () =>
      computeDifficultyAllocation(
        creationMode === 'prompt' ? configuredTotalQuestions : modeBPlannedTotal,
        difficulty,
        creationMode === 'prompt' ? customInstructions : sourceDescription,
        isAllDifficulty(difficulty) ? manualDiffCounts : null,
      ),
    [creationMode, configuredTotalQuestions, modeBPlannedTotal, difficulty, customInstructions, sourceDescription, manualDiffCounts],
  );

  const manualDiffSum = useMemo(
    () => BASE_DIFFICULTY_ORDER.reduce((sum, lvl) => sum + (liveAllocation.counts[lvl] || 0), 0),
    [liveAllocation.counts],
  );

  const handleManualDiffChange = (lvl: DifficultyLevel, rawValue: string) => {
    const parsed = rawValue === '' ? 0 : Math.floor(Number(rawValue));
    const safeVal = Number.isFinite(parsed) ? Math.max(0, Math.min(500, parsed)) : 0;
    setManualDiffCounts((prev) => {
      const base = prev ? { ...prev } : { ...liveAllocation.counts };
      base[lvl] = safeVal;
      return base;
    });
  };

  const modeBKeepOriginalSummary = useMemo(
    () => summarizeQuestionDifficultyDistribution(modeBSelectedSourceQuestions),
    [modeBSelectedSourceQuestions],
  );

  // Keep structure_new blueprint sections synchronized when teacher edits the 4-part structure cards in Mode B
  const syncBlueprintSection = (
    questionType: 'mcq' | 'true_false' | 'short_answer' | 'essay',
    patch: { enabled?: boolean; count?: number; pointsPerQuestion?: number },
  ) => {
    setBlueprint((prev) => {
      if (!prev) return prev;
      const hasMatch = prev.sections.some((s) => s.questionType === questionType);
      if (!hasMatch) return prev;
      const nextSections = prev.sections.map((s) => {
        if (s.questionType !== questionType) return s;
        const nextEnabled = patch.enabled !== undefined ? patch.enabled : s.enabled;
        const nextCount = patch.count !== undefined ? patch.count : nextEnabled ? s.count : 0;
        const nextPts = patch.pointsPerQuestion !== undefined ? patch.pointsPerQuestion : s.pointsPerQuestion;
        return {
          ...s,
          enabled: nextEnabled,
          count: nextEnabled ? nextCount : 0,
          pointsPerQuestion: nextPts,
          figureCount: Math.min(s.figureCount, nextEnabled ? nextCount : 0),
        };
      });
      const nextTotalPoints =
        Math.round(
          nextSections.reduce((acc, s) => acc + (s.enabled ? s.count * s.pointsPerQuestion : 0), 0) * 100,
        ) / 100;
      return {
        ...prev,
        sections: nextSections,
        totalPoints: nextTotalPoints > 0 ? nextTotalPoints : prev.totalPoints,
      };
    });
  };

  // Load teacher's own saved AI drafts
  const loadDrafts = () => {
    apiFetch<{ drafts: AiExamDraft[] }>('/api/teacher-ai-tool/drafts')
      .then((res) => setSavedDrafts(res.drafts || []))
      .catch(() => {});
  };

  useEffect(() => {
    loadDrafts();
  }, []);

  // Preload media URLs when mediaMap updates
  useEffect(() => {
    const ids = Object.values(mediaMap)
      .flatMap((m) => [m.mediaId, m.originalMediaId])
      .filter(Boolean) as string[];
    if (ids.length > 0) preloadMediaIds(ids);
  }, [mediaMap]);

  // Keep prompt preview synced for Mode A ("Sao chép yêu cầu")
  useEffect(() => {
    if (creationMode !== 'prompt') return;
    apiFetch<{ prompt: string }>('/api/teacher-ai-tool/prompt-preview', {
      method: 'POST',
      body: JSON.stringify({
        subject,
        grade,
        topic,
        knowledgeScope: {
          series: 'KNTT',
          grade,
          lessonIds,
          detail: scopeDetails,
        },
        scopeDetails,
        difficulty,
        manualDifficultyCounts: isAllDifficulty(difficulty) && manualDiffCounts ? manualDiffCounts : undefined,
        durationMinutes,
        maxScore,
        mcqCount: effectiveMcq,
        trueFalseCount: effectiveTf,
        shortAnswerCount: effectiveShort,
        essayCount: effectiveEssay,
        partPoints: {
          mcq: part1Pts,
          true_false: part2Pts,
          short_answer: part3Pts,
          essay: part4Pts,
        },
        tfScoringMode,
        autoFigures,
        figureInstructions,
        customInstructions,
      }),
    })
      .then((res) => setPromptPreview(res.prompt))
      .catch(() => {});
  }, [
    creationMode,
    subject,
    grade,
    topic,
    lessonIds,
    scopeDetails,
    difficulty,
    manualDiffCounts,
    durationMinutes,
    maxScore,
    effectiveMcq,
    effectiveTf,
    effectiveShort,
    effectiveEssay,
    part1Pts,
    part2Pts,
    part3Pts,
    part4Pts,
    tfScoringMode,
    autoFigures,
    figureInstructions,
    customInstructions,
  ]);

  // Live pre-generation scope & conflict check for Mode B
  const modeBPrecheckSignature = useMemo(
    () =>
      sources
        .filter((s) => s.status !== 'error')
        .map((s) => `${s.id}:${s.selectedQuestionIds.join(',')}:${s.extractedQuestions.length}`)
        .join('|'),
    [sources],
  );

  useEffect(() => {
    if (creationMode !== 'source') return;
    const valid = sources.filter((s) => s.status !== 'error');
    if (valid.length === 0) {
      setPrecheck(null);
      return;
    }
    const timer = window.setTimeout(() => {
      apiFetch<{ precheck: SourceScopePrecheckResult }>('/api/teacher-ai-tool/source/precheck', {
        method: 'POST',
        body: JSON.stringify({
          sources: valid.map((s) => ({
            id: s.id,
            filename: s.filename,
            kind: s.kind,
            selectedQuestionIds: s.selectedQuestionIds,
            extractedQuestions: s.extractedQuestions,
            rawTextSummary: s.rawTextSummary,
            hasScannedPages: s.hasScannedPages,
          })),
          usageMode: sourceUsageMode,
          sourceDescription,
          blueprint: sourceUsageMode === 'structure_new' ? blueprint : undefined,
        }),
      })
        .then((res) => setPrecheck(res.precheck || null))
        .catch(() => {});
    }, 220);
    return () => window.clearTimeout(timer);
  }, [
    creationMode,
    modeBPrecheckSignature,
    sourceUsageMode,
    sourceDescription,
    blueprint,
  ]);

  const currentExamSnapshot = useMemo<Partial<Exam>>(
    () => ({
      title: generatedTitle || `Đề Toán ${grade} - ${topic}`,
      grade,
      category: 'Đề ôn tập',
      source: 'ai',
      difficulty: isAllDifficulty(difficulty) ? 'Thông hiểu' : difficulty,
      aiDifficulty: difficulty,
      topic,
      lessonIds: lessonIds.length > 0 ? lessonIds : undefined,
      knowledgeScope:
        lessonIds.length > 0 || scopeDetails.trim()
          ? {
              series: 'KNTT',
              grade,
              lessonIds,
              detail: scopeDetails.trim() || undefined,
            }
          : undefined,
      durationMinutes,
      maxAttempts: 1,
      maxScore,
      status: 'draft',
      subjectName: `Môn: ${subject}`,
      sections: generatedSections.map((sec) =>
        sec.questionType === 'true_false' ? { ...sec, tfScoringMode } : sec,
      ),
      tfScoringMode,
      mediaMap,
      tableMap,
      questions: generatedQuestions,
    }),
    [
      generatedTitle,
      grade,
      difficulty,
      topic,
      lessonIds,
      scopeDetails,
      durationMinutes,
      maxScore,
      subject,
      generatedSections,
      tfScoringMode,
      mediaMap,
      tableMap,
      generatedQuestions,
    ],
  );

  const reviewSummary = useMemo(() => {
    let verified = 0;
    let confirmNeeded = 0;
    let errored = 0;
    let approved = 0;
    let totalPts = 0;
    const diffCounts: Record<DifficultyLevel, number> = {
      'Nhận biết': 0,
      'Thông hiểu': 0,
      'Vận dụng': 0,
      'Vận dụng cao': 0,
    };
    for (const q of generatedQuestions) {
      totalPts += Number(q.points) || 0;
      if (q.answerApproved) approved++;
      const d = normalizeQuestionDifficulty(q.difficulty, 'Thông hiểu');
      diffCounts[d] += 1;
      const st = q.aiMeta?.verification?.status;
      if (st === 'error') errored++;
      else if (st === 'verified') verified++;
      else confirmNeeded++;
    }
    const missingLevels = BASE_DIFFICULTY_ORDER.filter((lvl) => diffCounts[lvl] === 0);
    return {
      verified,
      confirmNeeded,
      errored,
      approved,
      totalPts: Math.round(totalPts * 100) / 100,
      diffCounts,
      missingLevels,
    };
  }, [generatedQuestions]);

  const handleCopyPrompt = () => {
    const jsonInstruction =
      '\n\nTrả về JSON theo mẫu:\n{"title":"Tên đề","questions":[{"type":"mcq","prompt":"Câu hỏi...","options":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."}],"correctAnswer":"A","solution":"Lời giải...","points":1}]}';
    navigator.clipboard?.writeText(promptPreview + jsonInstruction);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCancelGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setGenerating(false);
    setStage('cancelled');
  };

  const handleGenerate = async () => {
    setError('');
    setWarnings([]);

    if (sourceBusy) {
      setError('Vui lòng đợi xử lý xong các tệp đang tải lên trước khi tạo đề.');
      return;
    }

    const validSources = sources.filter((s) => s.status !== 'error');

    // Pre-generation validation (score, time, count, valid files)
    if (creationMode === 'prompt') {
      if (configuredTotalQuestions <= 0) {
        setError('Vui lòng chọn ít nhất 1 phần với số câu hỏi lớn hơn 0 trước khi tạo đề.');
        return;
      }
      if (durationMinutes < 5 || durationMinutes > 240) {
        setError('Thời gian làm bài cần nằm trong khoảng 5 đến 240 phút.');
        return;
      }
      if (!hasConfiguredAiKey()) {
        const pLabel = AI_PROVIDERS[getActiveAiProvider()].shortLabel;
        setError(`Chưa có API Key cho ${pLabel}. Vui lòng cấu hình trong Settings (API Key) rồi bấm tạo đề lại.`);
        window.dispatchEvent(new Event(OPEN_GEMINI_SETTINGS_EVENT));
        return;
      }
      if (liveAllocation.conflicts.length > 0) {
        setError(liveAllocation.conflicts[0]);
        return;
      }
    } else {
      if (sourceUsageMode !== 'keep_original' && liveAllocation.conflicts.length > 0) {
        setError(liveAllocation.conflicts[0]);
        return;
      }
      if (validSources.length === 0) {
        setError('Vui lòng đính kèm ít nhất 1 tệp nguồn hợp lệ (.docx, .pdf hoặc ảnh) trước khi tạo đề ở mục B.');
        return;
      }
      const alreadyExtractedCount = validSources.reduce(
        (acc, s) => acc + s.selectedQuestionIds.length,
        0,
      );
      const ocrNeededSources = validSources.filter(
        (s) =>
          (s.kind === 'image' || s.hasScannedPages) &&
          s.extractedQuestions.length === 0 &&
          !(s.rawTextSummary && s.rawTextSummary.trim().length > 40) &&
          s.previewMediaIds.length > 0,
      );
      const hasApiKey = hasConfiguredAiKey();
      const pLabel = AI_PROVIDERS[getActiveAiProvider()].shortLabel;
      if (sourceUsageMode !== 'keep_original' && !hasApiKey) {
        setError(
          `Chế độ "Tạo câu tương tự" và "Tạo đề theo cấu trúc tài liệu" cần API Key (${pLabel}). Hãy cấu hình trong Settings (API Key), hoặc chọn "Giữ nguyên câu gốc" với tệp Word/PDF có sẵn văn bản.`,
        );
        window.dispatchEvent(new Event(OPEN_GEMINI_SETTINGS_EVENT));
        return;
      }
      if (sourceUsageMode === 'keep_original' && alreadyExtractedCount === 0 && ocrNeededSources.length > 0 && !hasApiKey) {
        setError(
          `Tài liệu đính kèm là ảnh hoặc PDF quét cần API Key (${pLabel}) để nhận diện nội dung trước khi tạo đề. Vui lòng cấu hình trong Settings (API Key).`,
        );
        window.dispatchEvent(new Event(OPEN_GEMINI_SETTINGS_EVENT));
        return;
      }
    }

    const ac = new AbortController();
    abortRef.current = ac;
    setGenerating(true);
    setStage(creationMode === 'source' ? 'reading_files' : 'drafting_questions');

    const timers: number[] = [];

    try {
      let workingSources = [...sources];
      const skippedOcrWarnings: string[] = [];

      // Auto-run OCR for attached image / scanned PDF files that haven't been recognized yet (when API key is present)
      if (creationMode === 'source') {
        const ocrTargets = workingSources.filter(
          (s) =>
            s.status !== 'error' &&
            (s.kind === 'image' || s.hasScannedPages) &&
            s.extractedQuestions.length === 0 &&
            !(s.rawTextSummary && s.rawTextSummary.trim().length > 40) &&
            s.previewMediaIds.length > 0,
        );
        if (ocrTargets.length > 0 && !hasConfiguredAiKey()) {
          const pLabel = AI_PROVIDERS[getActiveAiProvider()].shortLabel;
          skippedOcrWarnings.push(
            `Chưa có API Key (${pLabel}) nên tạm bỏ qua nhận diện OCR cho tệp: ${ocrTargets.map((t) => t.filename).join(', ')}. Các câu hỏi từ tệp Word/PDF văn bản vẫn được trích xuất bình thường.`,
          );
        } else if (ocrTargets.length > 0) {
          setStage('recognizing');
          for (const targetSrc of ocrTargets) {
            const imagesToSend: Array<{ base64: string; mimeType: string; pageNumber: number; previewMediaId?: string }> = [];
            const pagesToProcess = targetSrc.kind === 'pdf' ? targetSrc.selectedPages : [1];
            await preloadMediaIds(targetSrc.previewMediaIds);
            for (const pageNum of pagesToProcess) {
              const mid = targetSrc.previewMediaIds[pageNum - 1];
              if (!mid) continue;
              const url = getCachedMediaUrl(mid);
              if (!url) continue;
              const pageCrops = (targetSrc.cropRegions || []).filter((c) => c.pageNumber === pageNum);
              if (pageCrops.length > 0) {
                for (const crop of pageCrops) {
                  const b64 = await renderTransformedImageBase64(url, targetSrc.rotateDeg || 0, crop);
                  imagesToSend.push({ base64: b64, mimeType: 'image/jpeg', pageNumber: pageNum });
                }
              } else {
                const b64 = await renderTransformedImageBase64(url, targetSrc.rotateDeg || 0);
                imagesToSend.push({ base64: b64, mimeType: 'image/jpeg', pageNumber: pageNum, previewMediaId: mid });
              }
            }
            if (imagesToSend.length > 0) {
              const ocrRes = await apiFetch<{
                questions: IngestedSourceFile['extractedQuestions'];
                warnings: string[];
              }>('/api/teacher-ai-tool/source/recognize', {
                method: 'POST',
                body: JSON.stringify({
                  sourceFileId: targetSrc.id,
                  sourceFileName: targetSrc.filename,
                  sourceKind: targetSrc.kind === 'pdf' ? 'pdf' : 'image',
                  images: imagesToSend,
                }),
                signal: ac.signal,
              });
              const updatedQs = ocrRes.questions || [];
              workingSources = workingSources.map((x) =>
                x.id === targetSrc.id
                  ? {
                      ...x,
                      extractedQuestions: updatedQs,
                      selectedQuestionIds: updatedQs.map((q) => q.id),
                      rawTextSummary:
                        x.rawTextSummary ||
                        updatedQs.map((q) => q.prompt).join('\n').slice(0, 24000),
                      warnings: ocrRes.warnings || [],
                      status: (ocrRes.warnings || []).length > 0 ? 'warning' : 'ok',
                    }
                  : x,
              );
              setSources(workingSources);
            }
          }
        }
      }

      // Stage progress animation while waiting for server pipeline
      if (creationMode === 'source' && sourceUsageMode === 'keep_original') {
        timers.push(window.setTimeout(() => setStage('verifying'), 350));
      } else {
        timers.push(window.setTimeout(() => setStage('drafting_questions'), 350));
        timers.push(window.setTimeout(() => setStage('rendering_figures'), 2800));
        timers.push(window.setTimeout(() => setStage('verifying'), 5200));
      }

      const validWorkingSources = workingSources.filter((s) => s.status !== 'error');
      const mergedSourceMedia: Record<string, ExamMediaItem> = {};
      let mergedSourceTables: Record<string, ExamTableData> | undefined;
      const selectedSourceQuestions: Question[] = [];
      const sourceDocuments: Array<{
        id: string;
        filename: string;
        kind: 'docx' | 'pdf' | 'image';
        pageCount: number;
        selectedPages: number[];
        rawText: string;
        extractedCount: number;
      }> = [];

      for (const s of validWorkingSources) {
        Object.assign(mergedSourceMedia, s.mediaMap || {});
        if (s.tableMap) {
          mergedSourceTables = { ...(mergedSourceTables || {}), ...s.tableMap };
        }
        const pickedQs = s.extractedQuestions.filter((q) => s.selectedQuestionIds.includes(q.id));
        selectedSourceQuestions.push(...pickedQs);

        const serializedQsFallback = pickedQs
          .map((q, idx) => {
            const opts = q.options ? '\n' + q.options.map((o) => `${o.key}. ${o.text}`).join(' | ') : '';
            const subs = q.subItems ? '\n' + q.subItems.map((sb) => `${sb.key}) ${sb.text}`).join(' | ') : '';
            return `Câu ${q.originalNumber ?? idx + 1}: ${q.prompt}${opts}${subs}`;
          })
          .join('\n\n');

        sourceDocuments.push({
          id: s.id,
          filename: s.filename,
          kind: s.kind,
          pageCount: s.pageCount,
          selectedPages: s.selectedPages,
          rawText: (s.rawTextSummary && s.rawTextSummary.trim().length > 0
            ? s.rawTextSummary
            : serializedQsFallback
          ).slice(0, 24000),
          extractedCount: pickedQs.length,
        });
      }

      if (creationMode === 'source') {
        const hasAnyTextOrQuestion =
          selectedSourceQuestions.length > 0 ||
          sourceDocuments.some((d) => d.rawText.trim().length >= 20);
        if (sourceUsageMode === 'keep_original' && selectedSourceQuestions.length === 0) {
          throw new Error(
            'Chưa có câu hỏi nào được trích chọn từ tệp nguồn để giữ nguyên. Hãy kiểm tra lại tệp đính kèm, bấm "Nhận diện AI" (với ảnh/PDF quét) hoặc chuyển sang chế độ "Tạo đề mới theo cấu trúc tài liệu nguồn".',
          );
        }
        if (!hasAnyTextOrQuestion) {
          throw new Error(
            'Không đọc được nội dung văn bản hoặc câu hỏi từ các tệp nguồn đã đính kèm. Vui lòng kiểm tra lại chất lượng tệp hoặc bấm "Nhận diện AI" trên ảnh/PDF quét.',
          );
        }
      }

      const knowledgeScope = {
        series: 'KNTT' as const,
        grade,
        lessonIds,
        detail: scopeDetails.trim(),
      };

      const payload =
        creationMode === 'prompt'
          ? {
              mode: 'prompt',
              subject,
              grade,
              topic,
              knowledgeScope,
              scopeDetails,
              difficulty,
              manualDifficultyCounts: isAllDifficulty(difficulty) && manualDiffCounts ? manualDiffCounts : undefined,
              durationMinutes,
              maxScore,
              mcqCount: effectiveMcq,
              trueFalseCount: effectiveTf,
              shortAnswerCount: effectiveShort,
              essayCount: effectiveEssay,
              partPoints: {
                mcq: part1Pts,
                true_false: part2Pts,
                short_answer: part3Pts,
                essay: part4Pts,
              },
              tfScoringMode,
              autoFigures,
              figureInstructions,
              customInstructions,
            }
          : {
              mode: sourceUsageMode,
              subject,
              grade: blueprint?.grade || grade,
              topic: blueprint?.topics?.[0] || 'Tổng hợp ôn thi',
              difficulty,
              manualDifficultyCounts:
                isAllDifficulty(difficulty) && sourceUsageMode !== 'keep_original' && manualDiffCounts
                  ? manualDiffCounts
                  : undefined,
              durationMinutes: blueprint?.durationMinutes || durationMinutes,
              maxScore: blueprint?.totalPoints || maxScore,
              mcqCount: effectiveMcq,
              trueFalseCount: effectiveTf,
              shortAnswerCount: effectiveShort,
              essayCount: effectiveEssay,
              partPoints: {
                mcq: part1Pts,
                true_false: part2Pts,
                short_answer: part3Pts,
                essay: part4Pts,
              },
              tfScoringMode,
              autoFigures,
              sourceDescription: sourceDescription.trim(),
              customInstructions: sourceDescription.trim(),
              sourceDocuments,
              sourceQuestions: selectedSourceQuestions,
              sourceMediaMap: mergedSourceMedia,
              sourceTableMap: mergedSourceTables,
              blueprint: sourceUsageMode === 'structure_new' ? blueprint : undefined,
              restrictToSourceKnowledge: blueprint?.restrictToSourceKnowledge ?? true,
              sourceTitle: validWorkingSources[0]?.filename.replace(/\.[^.]+$/, ''),
            };

      const res = await apiFetch<{
        title: string;
        grade: GradeLevel;
        topic: string;
        difficulty: AiDifficultyLevel;
        durationMinutes: number;
        maxScore: number;
        sections: ExamSection[];
        questions: Question[];
        mediaMap: Record<string, ExamMediaItem>;
        tableMap?: Record<string, ExamTableData>;
        warnings?: string[];
        modelUsed?: string;
      }>('/api/teacher-ai-tool/generate', {
        method: 'POST',
        body: JSON.stringify(payload),
        signal: ac.signal,
      });

      setGeneratedTitle(res.title);
      setGeneratedSections(res.sections || []);
      setGeneratedQuestions(res.questions || []);
      setMediaMap((prev) => ({ ...prev, ...(res.mediaMap || {}) }));
      setTableMap(res.tableMap);
      setDurationMinutes(res.durationMinutes || durationMinutes);
      setMaxScore(res.maxScore || maxScore);
      setWarnings([...skippedOcrWarnings, ...(res.warnings || [])]);
      setModelUsed(res.modelUsed || '');
      setStage('ready_for_review');
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setStage('cancelled');
      } else {
        setStage('error');
        setError(err instanceof Error ? err.message : 'Không thể tạo đề bằng AI.');
      }
    } finally {
      timers.forEach((t) => window.clearTimeout(t));
      setGenerating(false);
      abortRef.current = null;
    }
  };

  const handleUpdateQuestion = (qId: string, patch: Partial<Question>) => {
    setGeneratedQuestions((prev) => prev.map((q) => (q.id === qId ? { ...q, ...patch } : q)));
  };

  const handleVerifyQuestions = async (targetIds?: string[]) => {
    const list = targetIds
      ? generatedQuestions.filter((q) => targetIds.includes(q.id))
      : generatedQuestions;
    if (list.length === 0) return;
    if (targetIds && targetIds.length === 1) setVerifyingQId(targetIds[0]);
    try {
      const res = await apiFetch<{ results: Record<string, any> }>('/api/teacher-ai-tool/verify', {
        method: 'POST',
        body: JSON.stringify({ questions: list, mediaMap }),
      });
      setGeneratedQuestions((prev) =>
        prev.map((q) =>
          res.results?.[q.id]
            ? { ...q, aiMeta: { ...q.aiMeta, verification: res.results[q.id] } }
            : q,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể chạy kiểm tra toán học.');
    } finally {
      setVerifyingQId(null);
    }
  };

  const handleRegenerateSingle = async (q: Question) => {
    if (q.aiMeta?.locked) return;
    setError('');
    if (!hasConfiguredAiKey()) {
      const pLabel = AI_PROVIDERS[getActiveAiProvider()].shortLabel;
      setError(`Cần API Key (${pLabel}) để tạo câu thay thế.`);
      window.dispatchEvent(new Event(OPEN_GEMINI_SETTINGS_EVENT));
      return;
    }
    setRegeneratingQId(q.id);
    try {
      const res = await apiFetch<{
        question: Question;
        mediaMap: Record<string, ExamMediaItem>;
        warnings?: string[];
      }>('/api/teacher-ai-tool/regenerate-question', {
        method: 'POST',
        body: JSON.stringify({
          question: q,
          grade,
          topic,
          knowledgeScope: {
            series: 'KNTT',
            grade,
            lessonIds,
            detail: scopeDetails,
          },
          difficulty,
          autoFigures,
        }),
      });
      setMediaMap((prev) => ({ ...prev, ...(res.mediaMap || {}) }));
      setGeneratedQuestions((prev) => prev.map((x) => (x.id === q.id ? res.question : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thay thế câu hỏi.');
    } finally {
      setRegeneratingQId(null);
    }
  };

  const handleRetryErrorQuestions = async () => {
    const targets = generatedQuestions.filter(
      (q) => q.aiMeta?.verification?.status === 'error' && !q.aiMeta?.locked && q.aiMeta?.isNewGenerated !== false,
    );
    if (targets.length === 0) return;
    setRetryingErrors(true);
    try {
      for (const q of targets) {
        await handleRegenerateSingle(q);
      }
    } finally {
      setRetryingErrors(false);
    }
  };

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    setDraftToast('');
    try {
      const sourceFileRefs: AiDraftSourceFileRef[] = sources
        .filter((s) => s.status !== 'error')
        .map((s) => ({
          id: s.id,
          filename: s.filename,
          kind: s.kind,
          sizeBytes: s.sizeBytes,
          pageCount: s.pageCount,
          previewMediaIds: s.previewMediaIds,
          extractedCount: s.extractedQuestions.length,
          status: s.status,
        }));

      const saved = await apiFetch<AiExamDraft>('/api/teacher-ai-tool/drafts', {
        method: 'POST',
        body: JSON.stringify({
          id: draftId,
          title: generatedTitle || `Bản nháp Toán ${grade} - ${topic}`,
          mode: creationMode,
          sourceUsageMode: creationMode === 'source' ? sourceUsageMode : undefined,
          grade,
          topic,
          lessonIds,
          scopeDetails,
          sourceDescription,
          sourceFileRefs: creationMode === 'source' ? sourceFileRefs : undefined,
          difficulty,
          manualDifficultyCounts: isAllDifficulty(difficulty) && manualDiffCounts ? manualDiffCounts : undefined,
          durationMinutes,
          maxScore,
          tfScoringMode,
          autoFigures,
          exam: currentExamSnapshot,
        }),
      });
      setDraftId(saved.id);
      setDraftToast('Đã lưu bản nháp riêng tư vào tài khoản của thầy.');
      loadDrafts();
      setTimeout(() => setDraftToast(''), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu bản nháp.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleOpenDraft = (d: AiExamDraft) => {
    setDraftId(d.id);
    setCreationMode(d.mode);
    if (d.sourceUsageMode) setSourceUsageMode(d.sourceUsageMode);
    setGrade(d.grade);
    const restoredLessons = filterValidLessonIdsForGrade(
      d.grade,
      d.lessonIds || d.exam?.lessonIds || [],
    );
    setLessonIds(restoredLessons);
    setScopeDetails(d.scopeDetails || d.exam?.knowledgeScope?.detail || '');
    setSourceDescription(d.sourceDescription || '');
    if (d.mode === 'source' && Array.isArray(d.sourceFileRefs) && d.sourceFileRefs.length > 0) {
      const missingNames = d.sourceFileRefs
        .filter((ref) => !sources.some((s) => s.id === ref.id || (s.filename === ref.filename && s.sizeBytes === ref.sizeBytes)))
        .map((ref) => ref.filename);
      setRestoredMissingFiles(missingNames);
    } else {
      setRestoredMissingFiles([]);
    }
    setDifficulty(sanitizeAiDifficulty(d.difficulty, 'Thông hiểu'));
    setManualDiffCounts(sanitizeManualDifficultyCounts(d.manualDifficultyCounts) || null);
    setDurationMinutes(d.durationMinutes);
    setMaxScore(d.maxScore);
    setTfScoringMode(d.tfScoringMode || d.exam?.tfScoringMode || 'bgd_2025');
    setAutoFigures(d.autoFigures);
    setGeneratedTitle(d.exam?.title || d.title);
    setGeneratedSections(d.exam?.sections || []);
    setGeneratedQuestions(d.exam?.questions || []);
    setMediaMap(d.exam?.mediaMap || {});
    setTableMap(d.exam?.tableMap);
    setStage((d.exam?.questions?.length || 0) > 0 ? 'ready_for_review' : 'idle');
    setShowDraftsPanel(false);
  };

  const handleDeleteDraft = async (id: string) => {
    try {
      await apiFetch(`/api/teacher-ai-tool/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (draftId === id) setDraftId(null);
      loadDrafts();
    } catch {
      // ignore
    }
  };

  const parseExternalJson = (raw: string) => {
    setError('');
    try {
      const cleaned = raw.trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
      const parsed = JSON.parse(cleaned);
      if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        throw new Error('JSON cần có mảng "questions" chứa ít nhất 1 câu hỏi.');
      }
      const mapped: Question[] = parsed.questions.map((q: any, idx: number) => ({
        id: `q_ext_${Date.now()}_${idx}`,
        number: idx + 1,
        type: ['mcq', 'true_false', 'short_answer', 'essay'].includes(q.type) ? q.type : 'mcq',
        prompt: String(q.prompt || ''),
        options: q.type === 'mcq' ? q.options : undefined,
        subItems: q.type === 'true_false' ? q.subItems : undefined,
        correctAnswer: q.correctAnswer !== undefined ? String(q.correctAnswer) : undefined,
        solution: String(q.solution || ''),
        points: Number(q.points) || 1,
        difficulty: normalizeQuestionDifficulty(
          q.difficulty,
          isAllDifficulty(difficulty) ? BASE_DIFFICULTY_ORDER[idx % BASE_DIFFICULTY_ORDER.length] : difficulty,
        ),
        topic,
        answerApproved: false,
      }));
      setGeneratedTitle(String(parsed.title || `Đề AI Toán ${grade} - ${topic}`));
      setGeneratedQuestions(mapped);
      if (parsed.mediaMap) setMediaMap(parsed.mediaMap);
      if (parsed.tableMap) setTableMap(parsed.tableMap);
      setStage('ready_for_review');
      setShowPasteBox(false);
      setTimeout(() => handleVerifyQuestions(mapped.map((m) => m.id)), 100);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Lỗi kiểm tra mẫu JSON: ${err.message}`
          : 'Nội dung dán vào chưa đúng định dạng JSON mẫu.',
      );
    }
  };

  const handleExportExamJson = () => {
    const payload = {
      ...currentExamSnapshot,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DeToan_K${grade}_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportExamFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const text = await f.text();
    parseExternalJson(text);
    e.target.value = '';
  };

  const handleSendToExamBank = () => {
    const now = new Date().toISOString();
    const draftExam: Exam = {
      id: '',
      title: generatedTitle || `Đề Toán ${grade} - ${topic}`,
      grade,
      category: 'Đề ôn tập',
      source: 'ai',
      difficulty: isAllDifficulty(difficulty) ? 'Thông hiểu' : difficulty,
      aiDifficulty: difficulty,
      topic,
      lessonIds: lessonIds.length > 0 ? lessonIds : undefined,
      knowledgeScope:
        lessonIds.length > 0 || scopeDetails.trim()
          ? {
              series: 'KNTT',
              grade,
              lessonIds,
              detail: scopeDetails.trim() || undefined,
            }
          : undefined,
      durationMinutes,
      maxAttempts: 1,
      maxScore,
      status: 'draft',
      subjectName: `Môn: ${subject}`,
      sections: generatedSections.map((sec) =>
        sec.questionType === 'true_false' ? { ...sec, tfScoringMode } : sec,
      ),
      tfScoringMode,
      mediaMap,
      tableMap,
      questions: generatedQuestions,
      createdAt: now,
      updatedAt: now,
    };
    onImportIntoEditor(draftExam);
  };

  const inspectQ = inspectFigureQId
    ? generatedQuestions.find((q) => q.id === inspectFigureQId) || null
    : null;
  const inspectOccId = inspectQ
    ? (inspectQ.prompt.match(/\[\[media:([a-zA-Z0-9_-]+)\]\]/) || [])[1]
    : undefined;

  const difficultyAllocationPreview = (
    <div className="rounded-2xl bg-[#f4f8ff] border border-[#dce7fb] p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-extrabold text-[#1d3566]">
          {creationMode === 'source' && sourceUsageMode === 'keep_original'
            ? 'Chế độ "Giữ nguyên câu gốc" — phân loại mức độ thực tế'
            : isAllDifficulty(difficulty)
              ? `Phân bổ mục tiêu cho ${liveAllocation.totalQuestions} câu (${difficulty})`
              : `Mức độ đang chọn: ${difficulty}`}
        </span>
        {isAllDifficulty(difficulty) && !(creationMode === 'source' && sourceUsageMode === 'keep_original') && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            <span
              className={`rounded-full border px-2.5 py-0.5 tabular-nums ${
                manualDiffSum === liveAllocation.totalQuestions
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              Tổng nhập: {manualDiffSum} / {liveAllocation.totalQuestions} câu
            </span>
            <span className="text-[#2563eb]">
              {liveAllocation.source === 'manual_inputs'
                ? 'Nhập thủ công'
                : liveAllocation.source === 'explicit_counts'
                  ? 'Theo số câu giáo viên chỉ định'
                  : liveAllocation.source === 'explicit_ratios'
                    ? 'Theo tỉ lệ giáo viên chỉ định'
                    : 'Chia đều (phần dư: NB → TH → VD → VDC)'}
            </span>
            {manualDiffCounts && (
              <button
                type="button"
                onClick={() => setManualDiffCounts(null)}
                className="rounded-lg border border-blue-200 bg-white hover:bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-[#2563eb] cursor-pointer"
              >
                Chia đều lại
              </button>
            )}
          </div>
        )}
      </div>

      {creationMode === 'source' && sourceUsageMode === 'keep_original' ? (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-600">
            Hệ thống giữ nguyên nội dung, số liệu, hình vẽ, thứ tự và đáp án từ tài liệu nguồn; không thêm bớt hay sửa câu để đạt tỉ lệ.
          </p>
          {modeBSelectedSourceQuestions.length > 0 && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {BASE_DIFFICULTY_ORDER.map((lvl) => (
                  <div key={lvl} className="rounded-xl bg-white border border-[#d7e3f7] px-3 py-2">
                    <div className="text-[11px] font-semibold text-slate-600">{lvl}</div>
                    <div className="text-base font-extrabold text-[#2563eb] tabular-nums">
                      {modeBKeepOriginalSummary.counts[lvl]} câu
                    </div>
                  </div>
                ))}
              </div>
              {isAllDifficulty(difficulty) && modeBKeepOriginalSummary.missingLevels.length > 0 && (
                <div className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                  ⚠ Tài liệu nguồn đang thiếu mức: {modeBKeepOriginalSummary.missingLevels.join(', ')}. (Giữ nguyên không tự bù câu.)
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {BASE_DIFFICULTY_ORDER.map((lvl) => (
              <label key={lvl} className="rounded-xl bg-white border border-[#d7e3f7] px-3 py-2 block">
                <div className="text-[11px] font-semibold text-slate-600">{lvl}</div>
                {isAllDifficulty(difficulty) ? (
                  <div className="mt-1 flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={500}
                      step={1}
                      aria-label={`Số câu ${lvl}`}
                      value={liveAllocation.counts[lvl]}
                      onChange={(e) => handleManualDiffChange(lvl, e.target.value)}
                      className="w-20 h-8 px-2 rounded-lg border border-[#bdd0f2] bg-[#f8fbff] focus:bg-white focus:border-[#2563eb] focus:outline-none text-sm font-extrabold text-[#2563eb] tabular-nums"
                    />
                    <span className="text-xs font-bold text-[#2563eb]">câu</span>
                  </div>
                ) : (
                  <div className="text-base font-extrabold text-[#2563eb] tabular-nums">
                    {liveAllocation.counts[lvl]} câu
                  </div>
                )}
              </label>
            ))}
          </div>
          {liveAllocation.conflicts.map((msg, i) => (
            <div key={i} className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              ⚠ {msg}
            </div>
          ))}
          {liveAllocation.warnings.map((msg, i) => (
            <div key={i} className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              ⚠ {msg}
            </div>
          ))}
          {!isAllDifficulty(difficulty) && (
            <p className="text-[11px] text-slate-600">
              Chọn &ldquo;Tất cả các mức độ&rdquo; để phối hợp đủ bốn mức trong cùng một đề mà không nhân số câu.
            </p>
          )}
        </div>
      )}
    </div>
  );

  const partStructureSection = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-extrabold text-slate-700">
          Cấu trúc các phần (Chọn linh hoạt — không bắt buộc đủ 4 phần)
        </span>
        <span
          className={`font-bold ${
            Math.abs(configuredTotalScore - maxScore) > 0.05
              ? 'text-amber-700'
              : 'text-emerald-700'
          }`}
        >
          Tổng: {configuredTotalQuestions} câu · {configuredTotalScore} / {maxScore} điểm
          {Math.abs(configuredTotalScore - maxScore) > 0.05 && ' (Tổng điểm lệch thang điểm mục tiêu)'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {(
          [
            {
              qType: 'mcq' as const,
              label: 'Phần I · Trắc nghiệm A–D',
              enabled: usePart1,
              setEnabled: setUsePart1,
              count: mcqCount,
              setCount: setMcqCount,
              pts: part1Pts,
              setPts: setPart1Pts,
              max: 40,
            },
            {
              qType: 'true_false' as const,
              label: 'Phần II · Đúng/Sai (a–d)',
              enabled: usePart2,
              setEnabled: setUsePart2,
              count: trueFalseCount,
              setCount: setTrueFalseCount,
              pts: part2Pts,
              setPts: setPart2Pts,
              max: 10,
            },
            {
              qType: 'short_answer' as const,
              label: 'Phần III · Trả lời ngắn',
              enabled: usePart3,
              setEnabled: setUsePart3,
              count: shortAnswerCount,
              setCount: setShortAnswerCount,
              pts: part3Pts,
              setPts: setPart3Pts,
              max: 15,
            },
            {
              qType: 'essay' as const,
              label: 'Phần IV · Tự luận',
              enabled: usePart4,
              setEnabled: setUsePart4,
              count: essayCount,
              setCount: setEssayCount,
              pts: part4Pts,
              setPts: setPart4Pts,
              max: 10,
            },
          ] as const
        ).map((p) => (
          <div
            key={p.label}
            className={`rounded-2xl border p-3 space-y-2 transition ${
              p.enabled ? 'border-indigo-200 bg-indigo-50/30' : 'border-slate-200 bg-slate-50/60 opacity-70'
            }`}
          >
            <label className="flex items-center gap-2 text-xs font-extrabold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={p.enabled}
                onChange={(e) => {
                  const nextEnabled = e.target.checked;
                  p.setEnabled(nextEnabled);
                  syncBlueprintSection(p.qType, { enabled: nextEnabled, count: nextEnabled ? p.count : 0 });
                }}
              />
              {p.label}
            </label>
            {p.enabled && (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label>
                  <span className="text-[10px] font-bold text-slate-500">Số câu</span>
                  <input
                    type="number"
                    min={0}
                    max={p.max}
                    value={p.count}
                    onChange={(e) => {
                      const nextCount = Math.max(0, Number(e.target.value));
                      p.setCount(nextCount);
                      syncBlueprintSection(p.qType, { count: nextCount });
                    }}
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white tabular-nums"
                  />
                </label>
                <label>
                  <span className="text-[10px] font-bold text-slate-500">Điểm/câu</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0.1}
                    value={p.pts}
                    onChange={(e) => {
                      const nextPts = Math.max(0.05, Number(e.target.value));
                      p.setPts(nextPts);
                      syncBlueprintSection(p.qType, { pointsPerQuestion: nextPts });
                    }}
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* True/False 4-item Scoring Mode Selector (Shared across Mode A & Mode B) */}
      <div className="pt-1.5">
        <label className="block text-xs font-bold text-slate-700 mb-1">
          Cách chấm câu Đúng / Sai (4 ý)
        </label>
        <select
          value={tfScoringMode}
          onChange={(e) => {
            const nextMode = e.target.value as TfScoringMode;
            setTfScoringMode(nextMode);
            setGeneratedSections((prev) =>
              prev.map((sec) =>
                sec.questionType === 'true_false' ? { ...sec, tfScoringMode: nextMode } : sec,
              ),
            );
          }}
          className="w-full sm:w-auto h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 focus:outline-none focus:border-indigo-500"
        >
          <option value="bgd_2025">Chuẩn BGD 2025 (0→0 · 1 ý→0,1 · 2 ý→0,25 · 3 ý→0,5 · 4 ý→1,0đ)</option>
          <option value="linear">Cộng đều từng ý</option>
        </select>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Top Header */}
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
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
              <Bot className="w-6 h-6 text-[#00a8cc]" />
              Tạo đề bằng AI
            </h1>
            <p className="text-xs text-slate-500">
              Riêng tư theo tài khoản giáo viên · Dựng bảng biến thiên, đồ thị, hình học 2D/3D bằng công cụ toán học xác định · Kiểm tra độc lập trước khi dùng.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowDraftsPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <FolderOpen className="w-4 h-4 text-amber-600" />
            Bản nháp ({savedDrafts.length})
          </button>
          <label className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 cursor-pointer">
            <Upload className="w-4 h-4 text-indigo-600" />
            Nhập đề (.json)
            <input type="file" accept=".json" className="hidden" onChange={handleImportExamFile} />
          </label>
        </div>
      </div>

      {/* Saved Drafts Drawer (Strictly tenant-isolated) */}
      {showDraftsPanel && (
        <div className="rounded-[22px] bg-white p-5 border border-amber-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-extrabold text-slate-900">Bản nháp AI riêng tư của bạn</div>
            <button type="button" onClick={() => setShowDraftsPanel(false)} className="text-xs font-bold text-slate-500 hover:underline cursor-pointer">
              Đóng
            </button>
          </div>
          {savedDrafts.length === 0 ? (
            <div className="text-xs text-slate-500">Chưa có bản nháp nào được lưu.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {savedDrafts.map((d) => (
                <div key={d.id} className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 bg-slate-50/50">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-slate-900 truncate">{d.title}</div>
                    <div className="text-[11px] text-slate-500">
                      Khối {d.grade} · {d.exam?.questions?.length || 0} câu · {new Date(d.updatedAt).toLocaleString('vi-VN')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenDraft(d)}
                      className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                    >
                      Mở
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteDraft(d.id)}
                      className="p-1 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Xóa nháp"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Prominent 2-Choice Mode Switcher: A. Tạo từ yêu cầu | B. Tạo từ tệp nguồn */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setCreationMode('prompt')}
          className={`rounded-[20px] border-2 p-4 text-left transition cursor-pointer flex items-start gap-3 ${
            creationMode === 'prompt'
              ? 'border-[#00a8cc] bg-cyan-50/60 shadow-sm'
              : 'border-slate-200 bg-white hover:border-cyan-300'
          }`}
        >
          <div className="rounded-xl bg-[#00a8cc]/15 p-2.5 text-[#0090b0] shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm sm:text-base font-extrabold text-slate-900">A. Tạo từ yêu cầu</div>
            <p className="text-xs text-slate-600 mt-0.5">
              Nhập môn, khối lớp, chủ đề, phạm vi, mức độ, thời lượng, số câu, điểm từng phần và câu lệnh tiếng Việt. Tự động dựng bảng biến thiên, đồ thị và hình học.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCreationMode('source')}
          className={`rounded-[20px] border-2 p-4 text-left transition cursor-pointer flex items-start gap-3 ${
            creationMode === 'source'
              ? 'border-indigo-500 bg-indigo-50/60 shadow-sm'
              : 'border-slate-200 bg-white hover:border-indigo-300'
          }`}
        >
          <div className="rounded-xl bg-indigo-100 p-2.5 text-indigo-700 shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm sm:text-base font-extrabold text-slate-900">B. Tạo từ tệp nguồn (.docx, .pdf, ảnh)</div>
            <p className="text-xs text-slate-600 mt-0.5">
              Tải lên đề Word, PDF (kể cả PDF quét) hoặc ảnh chụp. Chọn giữ nguyên câu gốc, tạo câu tương tự hoặc tạo đề mới theo cấu trúc tài liệu nguồn.
            </p>
          </div>
        </button>
      </div>

      {/* Main Configuration Card */}
      <div className="rounded-[22px] bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-5">
        {creationMode === 'prompt' ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Môn học</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Khối lớp</label>
                <select
                  value={grade}
                  onChange={(e) => handleGradeChange(Number(e.target.value) as GradeLevel)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
                >
                  <option value={10}>Toán 10</option>
                  <option value={11}>Toán 11</option>
                  <option value={12}>Toán 12</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Mức độ chung</label>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(sanitizeAiDifficulty(e.target.value, 'Thông hiểu'))}
                  className="w-full h-11 px-3 rounded-xl border border-[#8daeee] bg-white text-sm font-semibold"
                >
                  {AI_DIFFICULTY_LEVELS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Thời lượng (phút)</label>
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Thang điểm</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={maxScore}
                    onChange={(e) => setMaxScore(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Unified 2-column KNTT Chapter & Lesson Picker + Phạm vi kiến thức chi tiết */}
            <KnttLessonPicker
              idPrefix="ai-mode-a-scope"
              grade={grade}
              selectedLessonIds={lessonIds}
              onSelectedLessonIdsChange={setLessonIds}
              label="Chương và bài học (SGK Toán Kết nối tri thức)"
              showDetailInput={true}
              detailValue={scopeDetails}
              onDetailChange={setScopeDetails}
              detailPlaceholder="VD: Chỉ xét tiệm cận đứng và tiệm cận ngang, không lấy tiệm cận xiên; cực trị bậc 3, tích phân quãng đường..."
            />

            {/* Flexible 4-Part Structure Selection */}
            {partStructureSection}

            {/* Live difficulty allocation preview */}
            {difficultyAllocationPreview}

            {/* Auto-Figures Toggle (ON by default) + Figure & Custom Instructions */}
            <div className="rounded-2xl bg-cyan-50/50 border border-cyan-200 p-4 space-y-3">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoFigures}
                  onChange={(e) => setAutoFigures(e.target.checked)}
                  className="mt-1"
                />
                <div>
                  <div className="text-xs sm:text-sm font-extrabold text-cyan-950 flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-[#00a8cc]" />
                    Tự động dựng hình cần thiết (Bật mặc định)
                  </div>
                  <p className="text-[11px] text-cyan-900 mt-0.5">
                    {autoFigures
                      ? 'Hệ thống tự động dựng bảng biến thiên, đồ thị, hình học phẳng và hình học không gian 3D bằng bộ tính toán toán học xác định (SVG + PNG ≥300 ppi in Word), đính kèm đúng vị trí câu hỏi, phương án hoặc lời giải.'
                      : 'Đang TẮT: AI chỉ tạo câu hỏi có thể hiểu và giải đầy đủ bằng lời & công thức (không sinh câu phụ thuộc hình vẽ nếu thầy không yêu cầu cụ thể).'}
                  </p>
                </div>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Yêu cầu cụ thể về hình vẽ (nếu có)</label>
                  <input
                    type="text"
                    value={figureInstructions}
                    onChange={(e) => setFigureInstructions(e.target.value)}
                    placeholder="VD: Có 1 câu bảng biến thiên phân thức, 1 câu 4 đồ thị A–D, 1 câu hình chóp SA ⊥ đáy..."
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Câu lệnh tiếng Việt tự nhiên / Yêu cầu riêng</label>
                  <input
                    type="text"
                    value={customInstructions}
                    onChange={(e) => setCustomInstructions(e.target.value)}
                    placeholder="VD: Số liệu đẹp, có 1 bài toán vận tốc thực tế, kiểm tra kỹ cực trị và đơn vị..."
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs"
                  />
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-5">
            <SourceUploaderPanel
              sources={sources}
              onSourcesChange={setSources}
              usageMode={sourceUsageMode}
              onUsageModeChange={setSourceUsageMode}
              blueprint={blueprint}
              onBlueprintChange={setBlueprint}
              sourceDescription={sourceDescription}
              onSourceDescriptionChange={setSourceDescription}
              precheck={precheck}
              restoredMissingFiles={restoredMissingFiles}
              onDismissMissingFiles={() => setRestoredMissingFiles([])}
              onBusyChange={(busy, st) => {
                setSourceBusy(busy);
                if (busy && st) setStage(st);
                else if (!busy && !generating) setStage(generatedQuestions.length > 0 ? 'ready_for_review' : 'idle');
              }}
            />

            {/* Mức độ chung cho mục B (giữ nguyên toàn bộ phần tải tệp, mô tả, bài học & cách dùng nguồn) */}
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Mức độ chung</label>
                  <select
                    value={difficulty}
                    onChange={(e) => setDifficulty(sanitizeAiDifficulty(e.target.value, 'Thông hiểu'))}
                    className="w-full h-11 px-3 rounded-xl border border-[#8daeee] bg-white text-sm font-semibold"
                  >
                    {AI_DIFFICULTY_LEVELS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 text-[11px] text-slate-600 pb-2">
                  Áp dụng cho cả “Tạo câu tương tự” và “Tạo đề mới theo cấu trúc”. Với “Giữ nguyên câu gốc”, hệ thống phân loại mức thực tế và báo mức còn thiếu mà không sửa câu.
                </div>
              </div>
              {difficultyAllocationPreview}
            </div>

            {/* Flexible 4-Part Structure Selection for Mode B */}
            <div className="pt-1 border-t border-slate-100">
              {partStructureSection}
            </div>
          </div>
        )}

        {/* Primary Action Buttons */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={generating || sourceBusy}
            onClick={handleGenerate}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#00a8cc] hover:bg-[#0090b0] disabled:opacity-60 px-5 py-3 text-sm font-bold text-white shadow-md cursor-pointer"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {generating
              ? `Đang xử lý: ${AI_PIPELINE_LABELS[stage]}...`
              : creationMode === 'source' && sourceUsageMode === 'keep_original'
                ? 'Tạo đề bằng AI · Giữ nguyên câu gốc'
                : creationMode === 'source' && sourceUsageMode === 'similar'
                  ? 'Tạo đề bằng AI · Câu tương tự + Dựng hình'
                  : creationMode === 'source'
                    ? 'Tạo đề bằng AI · Theo cấu trúc tài liệu'
                    : 'Tạo đề bằng AI + Tự dựng hình'}
          </button>

          {creationMode === 'source' && (
            <button
              type="button"
              disabled={savingDraft}
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 px-4 py-3 text-xs font-bold text-amber-900 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {savingDraft ? 'Đang lưu...' : 'Lưu nháp cấu hình'}
            </button>
          )}

          {generating && (
            <button
              type="button"
              onClick={handleCancelGeneration}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-rose-50 hover:bg-rose-100 border border-rose-200 px-4 py-3 text-xs font-bold text-rose-700 cursor-pointer"
            >
              <StopCircle className="w-4 h-4" />
              Hủy
            </button>
          )}

          {creationMode === 'prompt' && (
            <>
              <button
                type="button"
                onClick={handleCopyPrompt}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-4 py-3 text-xs font-bold text-slate-800 cursor-pointer"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Đã sao chép yêu cầu' : 'Sao chép yêu cầu'}
              </button>

              <button
                type="button"
                onClick={() => setShowPasteBox((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 px-4 py-3 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4 text-indigo-600" />
                Dán đề AI
              </button>
            </>
          )}
        </div>

        {/* 6-Stage Pipeline Progress Indicator */}
        {stage !== 'idle' && (
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-extrabold text-slate-700">
                Tiến trình xử lý:{' '}
                <span className={stage === 'error' ? 'text-rose-600' : stage === 'ready_for_review' ? 'text-emerald-700' : 'text-indigo-700'}>
                  {AI_PIPELINE_LABELS[stage]}
                </span>
              </span>
              {modelUsed && (
                <span className="text-[11px] font-mono text-slate-500">Bộ xử lý: {modelUsed}</span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5">
              {PIPELINE_STEPS.map((st, idx) => {
                const curIdx = PIPELINE_STEPS.indexOf(stage);
                const isErr = stage === 'error';
                const isDone = !isErr && stage !== 'cancelled' && curIdx > idx;
                const isCur = stage === st;
                const isReady = stage === 'ready_for_review' && st === 'ready_for_review';
                return (
                  <div
                    key={st}
                    className={`rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-center border ${
                      isErr
                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                        : isDone || isReady
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : isCur
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-white border-slate-200 text-slate-400'
                    }`}
                  >
                    {idx + 1}. {AI_PIPELINE_LABELS[st]}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs sm:text-sm font-bold text-rose-700 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs text-amber-900 space-y-0.5">
            {warnings.map((w, i) => (
              <div key={i}>⚠ {w}</div>
            ))}
          </div>
        )}

        {showPasteBox && (
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
            <div className="text-xs font-bold text-slate-700">
              Dán kết quả JSON từ công cụ AI riêng của thầy vào đây để kiểm tra và nạp:
            </div>
            <textarea
              rows={5}
              value={pasteInput}
              onChange={(e) => setPasteInput(e.target.value)}
              placeholder='{"title":"Đề ôn tập Toán 12","questions":[{"type":"mcq","prompt":"Tìm đạo hàm của $y=x^3$","options":[{"key":"A","text":"$3x^2$"},{"key":"B","text":"$x^2$"},{"key":"C","text":"$3x$"},{"key":"D","text":"$x^3$"}],"correctAnswer":"A","solution":"$(x^3)\x27 = 3x^2$","points":2}]}'
              className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs font-mono"
            />
            <button
              type="button"
              onClick={() => parseExternalJson(pasteInput)}
              className="btn-primary-gradient rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
            >
              Kiểm tra &amp; Đọc đề đã dán
            </button>
          </div>
        )}
      </div>

      {/* Review & Verification Panel */}
      {generatedQuestions.length > 0 && (
        <div className="rounded-[22px] bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="space-y-1 flex-1 min-w-[240px]">
              <input
                type="text"
                value={generatedTitle}
                onChange={(e) => setGeneratedTitle(e.target.value)}
                className="text-lg font-extrabold text-slate-900 bg-transparent border-b border-dashed border-slate-300 focus:border-indigo-500 focus:outline-none w-full pb-0.5"
              />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">
                  {generatedQuestions.length} câu · {reviewSummary.totalPts} điểm
                </span>
                <span className="rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 px-2 py-0.5 font-bold">
                  Đã kiểm tra: {reviewSummary.verified}
                </span>
                <span className="rounded-full bg-amber-50 border border-amber-200 text-amber-800 px-2 py-0.5 font-bold">
                  Cần GV xác nhận: {reviewSummary.confirmNeeded}
                </span>
                {reviewSummary.errored > 0 && (
                  <span className="rounded-full bg-rose-50 border border-rose-200 text-rose-700 px-2 py-0.5 font-extrabold">
                    Có lỗi: {reviewSummary.errored}
                  </span>
                )}
                <span className="text-slate-500">· Đã duyệt: {reviewSummary.approved}/{generatedQuestions.length}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] pt-1">
                {BASE_DIFFICULTY_ORDER.map((lvl) => (
                  <span
                    key={lvl}
                    className={`rounded-full border px-2 py-0.5 font-bold tabular-nums ${
                      reviewSummary.diffCounts[lvl] > 0
                        ? 'bg-blue-50 border-blue-200 text-blue-800'
                        : 'bg-slate-50 border-slate-200 text-slate-400'
                    }`}
                  >
                    {lvl}: {reviewSummary.diffCounts[lvl]}
                  </span>
                ))}
                {isAllDifficulty(difficulty) && reviewSummary.missingLevels.length > 0 && (
                  <span className="rounded-full bg-amber-50 border border-amber-200 text-amber-800 px-2 py-0.5 font-bold">
                    Thiếu mức: {reviewSummary.missingLevels.join(', ')}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingDraft}
                onClick={handleSaveDraft}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 px-3 py-2 text-xs font-bold text-amber-900 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {savingDraft ? 'Đang lưu...' : 'Lưu nháp'}
              </button>

              <button
                type="button"
                onClick={() => handleVerifyQuestions()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 px-3 py-2 text-xs font-bold text-indigo-700 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                Kiểm tra toàn đề
              </button>

              {reviewSummary.errored > 0 && (
                <button
                  type="button"
                  disabled={retryingErrors}
                  onClick={handleRetryErrorQuestions}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 px-3 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  {retryingErrors ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  Thử lại câu lỗi
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowWordExport(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#16a34a] hover:bg-[#15803d] px-4 py-2 text-xs font-extrabold text-white shadow-sm cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                Tải đề Word (.docx)
              </button>

              <button
                type="button"
                onClick={handleExportExamJson}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-2 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                JSON
              </button>

              <button
                type="button"
                onClick={() =>
                  setGeneratedQuestions((prev) =>
                    prev.map((q) =>
                      q.aiMeta?.verification?.status === 'error'
                        ? q
                        : { ...q, answerApproved: true },
                    ),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 px-3 py-2 text-xs font-bold text-emerald-700 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                Duyệt câu đạt
              </button>

              <button
                type="button"
                onClick={handleSendToExamBank}
                className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
              >
                <FileJson className="w-4 h-4" />
                Nạp vào kho đề
              </button>
            </div>
          </div>

          {draftToast && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2 text-xs font-bold text-emerald-700">
              {draftToast}
            </div>
          )}

          {reviewSummary.errored > 0 && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-800 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Đang có <strong>{reviewSummary.errored} câu báo lỗi toán học / hình vẽ</strong>. Hệ thống sẽ chặn giao bài và xuất bản đề học sinh chính thức cho tới khi thầy sửa hoặc thay thế các câu lỗi. Thầy vẫn có thể bấm <strong>Lưu nháp</strong> để làm tiếp sau.
              </span>
            </div>
          )}

          <div className="space-y-4">
            {generatedQuestions.map((q, idx) => (
              <QuestionReviewCard
                key={q.id}
                question={q}
                index={idx}
                mediaMap={mediaMap}
                tableMap={tableMap}
                verifying={verifyingQId === q.id}
                regenerating={regeneratingQId === q.id}
                onUpdateQuestion={(patch) => handleUpdateQuestion(q.id, patch)}
                onVerifySingle={() => handleVerifyQuestions([q.id])}
                onRegenerateSingle={() => handleRegenerateSingle(q)}
                onOpenFigureInspector={() => setInspectFigureQId(q.id)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Word (.docx) Export Modal */}
      <WordExportModal
        open={showWordExport}
        onClose={() => setShowWordExport(false)}
        exam={currentExamSnapshot}
        defaultFormulaMode="mathtype_ole"
      />

      {/* Figure Inspector & Rebuilder Modal */}
      <FigureInspectorModal
        open={Boolean(inspectQ)}
        onClose={() => setInspectFigureQId(null)}
        title={inspectQ ? `Câu ${inspectQ.originalNumber ?? inspectQ.number}` : ''}
        spec={inspectQ?.aiMeta?.figureSpec}
        solutionSpec={inspectQ?.aiMeta?.solutionFigureSpec}
        currentOccId={inspectOccId}
        mediaMap={mediaMap}
        originalMediaId={inspectOccId ? mediaMap[inspectOccId]?.originalMediaId : undefined}
        onApplied={(res) => {
          if (!inspectQ) return;
          const occId = inspectOccId || `aocc_${Date.now()}`;
          setMediaMap((prev) => ({
            ...prev,
            [occId]: {
              ...(prev[occId] || { id: occId, kind: 'image' as const }),
              id: occId,
              mediaId: res.svgMediaId,
              pngMediaId: res.pngMediaId,
              mimeType: 'image/svg+xml',
              kind: 'image',
              widthPt: res.widthPt,
              heightPt: res.heightPt,
              displayWidthPx: Math.min(480, Math.round(res.widthPt * 1.45)),
              status: 'ok',
            },
          }));
          const updatedPrompt = inspectQ.prompt.includes(`[[media:${occId}]]`)
            ? inspectQ.prompt
            : `${inspectQ.prompt.trim()}\n[[media:${occId}]]`;
          const nextQ: Question = {
            ...inspectQ,
            prompt: res.forSolution ? inspectQ.prompt : updatedPrompt,
            aiMeta: {
              ...inspectQ.aiMeta,
              ...(res.forSolution
                ? { solutionFigureSpec: res.spec }
                : { figureSpec: res.spec }),
            },
          };
          handleUpdateQuestion(inspectQ.id, nextQ);
          setTimeout(() => handleVerifyQuestions([inspectQ.id]), 100);
        }}
      />
    </div>
  );
};
