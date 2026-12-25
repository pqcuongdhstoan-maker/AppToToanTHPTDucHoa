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
  DIFFICULTY_LEVELS,
  MATH_TOPICS,
  type DifficultyLevel,
  type Exam,
  type ExamMediaItem,
  type ExamSection,
  type ExamTableData,
  type GradeLevel,
  type Question,
} from '../../types';
import {
  AI_PIPELINE_LABELS,
  type AiCreationMode,
  type AiExamDraft,
  type AiPipelineStage,
  type IngestedSourceFile,
  type MathFigureSpec,
  type SourceStructureBlueprint,
  type SourceUsageMode,
} from '../../lib/aiExamTypes';
import { apiFetch } from '../../lib/api';
import { getGeminiApiKey } from '../../lib/geminiSettings';
import { preloadMediaIds } from '../../lib/mediaCache';
import { OPEN_GEMINI_SETTINGS_EVENT } from '../ApiKeySettings';
import { SourceUploaderPanel } from './ai-tool/SourceUploaderPanel';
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

  // Mode A: Prompt configuration
  const [subject, setSubject] = useState('Toán');
  const [grade, setGrade] = useState<GradeLevel>(12);
  const [topic, setTopic] = useState<string>(MATH_TOPICS[0]);
  const [scopeDetails, setScopeDetails] = useState('');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('Thông hiểu');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [maxScore, setMaxScore] = useState(10);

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

  const [autoFigures, setAutoFigures] = useState(true); // ON by default!
  const [figureInstructions, setFigureInstructions] = useState('');
  const [customInstructions, setCustomInstructions] = useState('');

  // Mode B: Source files configuration
  const [sources, setSources] = useState<IngestedSourceFile[]>([]);
  const [sourceUsageMode, setSourceUsageMode] = useState<SourceUsageMode>('keep_original');
  const [blueprint, setBlueprint] = useState<SourceStructureBlueprint | null>(null);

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
        scopeDetails,
        difficulty,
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
    scopeDetails,
    difficulty,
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
    autoFigures,
    figureInstructions,
    customInstructions,
  ]);

  const currentExamSnapshot = useMemo<Partial<Exam>>(
    () => ({
      title: generatedTitle || `Đề Toán ${grade} - ${topic}`,
      grade,
      category: 'Đề ôn tập',
      source: 'ai',
      difficulty,
      topic,
      durationMinutes,
      maxAttempts: 1,
      maxScore,
      status: 'draft',
      subjectName: `Môn: ${subject}`,
      sections: generatedSections,
      tfScoringMode: 'bgd_2025',
      mediaMap,
      tableMap,
      questions: generatedQuestions,
    }),
    [
      generatedTitle,
      grade,
      difficulty,
      topic,
      durationMinutes,
      maxScore,
      subject,
      generatedSections,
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
    for (const q of generatedQuestions) {
      totalPts += Number(q.points) || 0;
      if (q.answerApproved) approved++;
      const st = q.aiMeta?.verification?.status;
      if (st === 'error') errored++;
      else if (st === 'verified') verified++;
      else confirmNeeded++;
    }
    return {
      verified,
      confirmNeeded,
      errored,
      approved,
      totalPts: Math.round(totalPts * 100) / 100,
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

    // Pre-generation validation (score, time, count)
    if (creationMode === 'prompt') {
      if (configuredTotalQuestions <= 0) {
        setError('Vui lòng chọn ít nhất 1 phần với số câu hỏi lớn hơn 0 trước khi tạo đề.');
        return;
      }
      if (durationMinutes < 5 || durationMinutes > 240) {
        setError('Thời gian làm bài cần nằm trong khoảng 5 đến 240 phút.');
        return;
      }
      if (!getGeminiApiKey()) {
        setError('Chưa có API key Gemini. Vui lòng nhập key trong Settings (API Key) rồi bấm tạo đề lại.');
        window.dispatchEvent(new Event(OPEN_GEMINI_SETTINGS_EVENT));
        return;
      }
    } else {
      if (sources.length === 0) {
        setError('Vui lòng tải lên ít nhất 1 tệp nguồn (.docx, .pdf hoặc ảnh) trước khi tạo đề.');
        return;
      }
      const selectedQs = sources.flatMap((s) =>
        s.extractedQuestions.filter((q) => s.selectedQuestionIds.includes(q.id)),
      );
      if (sourceUsageMode !== 'structure_new' && selectedQs.length === 0) {
        setError(
          'Chưa có câu hỏi nào được chọn từ tệp nguồn. Nếu tải ảnh chụp hoặc PDF quét, hãy bấm nút "Nhận diện AI" trên thẻ tệp nguồn trước.',
        );
        return;
      }
      if (sourceUsageMode !== 'keep_original' && !getGeminiApiKey()) {
        setError(
          'Chế độ "Tạo câu tương tự" và "Tạo đề theo cấu trúc tài liệu" cần API key Gemini. Hãy nhập key trong Settings (API Key), hoặc chọn "Giữ nguyên câu gốc" (chạy không cần AI).',
        );
        window.dispatchEvent(new Event(OPEN_GEMINI_SETTINGS_EVENT));
        return;
      }
    }

    const ac = new AbortController();
    abortRef.current = ac;
    setGenerating(true);
    setStage(creationMode === 'source' ? 'reading_files' : 'drafting_questions');

    // Stage progress animation while waiting for server pipeline
    const timers: number[] = [];
    if (creationMode === 'source' && sourceUsageMode === 'keep_original') {
      timers.push(window.setTimeout(() => setStage('verifying'), 350));
    } else {
      timers.push(window.setTimeout(() => setStage('drafting_questions'), 400));
      timers.push(window.setTimeout(() => setStage('rendering_figures'), 2800));
      timers.push(window.setTimeout(() => setStage('verifying'), 5200));
    }

    try {
      const mergedSourceMedia: Record<string, ExamMediaItem> = {};
      let mergedSourceTables: Record<string, ExamTableData> | undefined;
      const selectedSourceQuestions: Question[] = [];
      for (const s of sources) {
        Object.assign(mergedSourceMedia, s.mediaMap || {});
        if (s.tableMap) {
          mergedSourceTables = { ...(mergedSourceTables || {}), ...s.tableMap };
        }
        for (const q of s.extractedQuestions) {
          if (s.selectedQuestionIds.includes(q.id)) selectedSourceQuestions.push(q);
        }
      }

      const payload =
        creationMode === 'prompt'
          ? {
              mode: 'prompt',
              subject,
              grade,
              topic,
              scopeDetails,
              difficulty,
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
              autoFigures,
              figureInstructions,
              customInstructions,
            }
          : {
              mode: sourceUsageMode,
              subject,
              grade: blueprint?.grade || grade,
              topic: blueprint?.topics?.[0] || topic,
              difficulty,
              durationMinutes: blueprint?.durationMinutes || durationMinutes,
              maxScore: blueprint?.totalPoints || maxScore,
              mcqCount: effectiveMcq,
              trueFalseCount: effectiveTf,
              shortAnswerCount: effectiveShort,
              essayCount: effectiveEssay,
              autoFigures,
              customInstructions,
              sourceQuestions: selectedSourceQuestions,
              sourceMediaMap: mergedSourceMedia,
              sourceTableMap: mergedSourceTables,
              blueprint: sourceUsageMode === 'structure_new' ? blueprint : undefined,
              restrictToSourceKnowledge: blueprint?.restrictToSourceKnowledge ?? true,
              sourceTitle: sources[0]?.filename.replace(/\.[^.]+$/, ''),
            };

      const res = await apiFetch<{
        title: string;
        grade: GradeLevel;
        topic: string;
        difficulty: DifficultyLevel;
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

      // Preserve any locked questions if regenerating over an existing draft?
      // Here fresh generation populates clean result while keeping drafts safe!
      setGeneratedTitle(res.title);
      setGeneratedSections(res.sections || []);
      setGeneratedQuestions(res.questions || []);
      setMediaMap((prev) => ({ ...prev, ...(res.mediaMap || {}) }));
      setTableMap(res.tableMap);
      setDurationMinutes(res.durationMinutes || durationMinutes);
      setMaxScore(res.maxScore || maxScore);
      setWarnings(res.warnings || []);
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
    if (!getGeminiApiKey()) {
      setError('Cần API key Gemini để tạo câu thay thế.');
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
      const saved = await apiFetch<AiExamDraft>('/api/teacher-ai-tool/drafts', {
        method: 'POST',
        body: JSON.stringify({
          id: draftId,
          title: generatedTitle || `Bản nháp Toán ${grade} - ${topic}`,
          mode: creationMode,
          sourceUsageMode: creationMode === 'source' ? sourceUsageMode : undefined,
          grade,
          topic,
          difficulty,
          durationMinutes,
          maxScore,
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
    setTopic(d.topic);
    setDifficulty(d.difficulty);
    setDurationMinutes(d.durationMinutes);
    setMaxScore(d.maxScore);
    setAutoFigures(d.autoFigures);
    setGeneratedTitle(d.exam?.title || d.title);
    setGeneratedSections(d.exam?.sections || []);
    setGeneratedQuestions(d.exam?.questions || []);
    setMediaMap(d.exam?.mediaMap || {});
    setTableMap(d.exam?.tableMap);
    setStage('ready_for_review');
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
        difficulty: q.difficulty || difficulty,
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
      difficulty,
      topic,
      durationMinutes,
      maxAttempts: 1,
      maxScore,
      status: 'draft',
      subjectName: `Môn: ${subject}`,
      sections: generatedSections,
      tfScoringMode: 'bgd_2025',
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
              Tạo đề bằng AI (Toán THPT · Tự dựng hình &amp; Xuất Word OMML)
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
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Khối lớp</label>
                <select
                  value={grade}
                  onChange={(e) => setGrade(Number(e.target.value) as GradeLevel)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
                >
                  <option value={10}>Toán 10</option>
                  <option value={11}>Toán 11</option>
                  <option value={12}>Toán 12</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Chủ đề Toán học</label>
                <select
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
                >
                  {MATH_TOPICS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Mức độ chung</label>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
                >
                  {DIFFICULTY_LEVELS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">Phạm vi kiến thức chi tiết</label>
                <input
                  type="text"
                  value={scopeDetails}
                  onChange={(e) => setScopeDetails(e.target.value)}
                  placeholder="VD: Cực trị bậc 3, tiệm cận hàm phân thức, tích phân quãng đường, thể tích hình chóp có cạnh bên vuông góc đáy..."
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Thời lượng (phút)</label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Thang điểm mục tiêu</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={maxScore}
                  onChange={(e) => setMaxScore(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
                />
              </div>
            </div>

            {/* Flexible 4-Part Structure Selection */}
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
                {[
                  { label: 'Phần I · Trắc nghiệm A–D', enabled: usePart1, setEnabled: setUsePart1, count: mcqCount, setCount: setMcqCount, pts: part1Pts, setPts: setPart1Pts, max: 40 },
                  { label: 'Phần II · Đúng/Sai (a–d)', enabled: usePart2, setEnabled: setUsePart2, count: trueFalseCount, setCount: setTrueFalseCount, pts: part2Pts, setPts: setPart2Pts, max: 10 },
                  { label: 'Phần III · Trả lời ngắn', enabled: usePart3, setEnabled: setUsePart3, count: shortAnswerCount, setCount: setShortAnswerCount, pts: part3Pts, setPts: setPart3Pts, max: 15 },
                  { label: 'Phần IV · Tự luận', enabled: usePart4, setEnabled: setUsePart4, count: essayCount, setCount: setEssayCount, pts: part4Pts, setPts: setPart4Pts, max: 10 },
                ].map((p) => (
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
                        onChange={(e) => p.setEnabled(e.target.checked)}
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
                            onChange={(e) => p.setCount(Math.max(0, Number(e.target.value)))}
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
                            onChange={(e) => p.setPts(Math.max(0.05, Number(e.target.value)))}
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white tabular-nums"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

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
          <SourceUploaderPanel
            sources={sources}
            onSourcesChange={setSources}
            usageMode={sourceUsageMode}
            onUsageModeChange={setSourceUsageMode}
            blueprint={blueprint}
            onBlueprintChange={setBlueprint}
            onBusyChange={(busy, st) => {
              if (busy && st) setStage(st);
              else if (!busy && !generating) setStage(generatedQuestions.length > 0 ? 'ready_for_review' : 'idle');
            }}
          />
        )}

        {/* Primary Action Buttons */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={generating}
            onClick={handleGenerate}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#00a8cc] hover:bg-[#0090b0] disabled:opacity-60 px-5 py-3 text-sm font-bold text-white shadow-md cursor-pointer"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {generating
              ? `Đang xử lý: ${AI_PIPELINE_LABELS[stage]}...`
              : creationMode === 'source' && sourceUsageMode === 'keep_original'
                ? 'Trích & Kiểm tra câu gốc từ tài liệu'
                : creationMode === 'source' && sourceUsageMode === 'similar'
                  ? 'Tạo đề câu tương tự + Dựng hình mới'
                  : creationMode === 'source'
                    ? 'Tạo đề mới theo cấu trúc tài liệu'
                    : 'Soạn đề bằng AI + Tự dựng hình'}
          </button>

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
