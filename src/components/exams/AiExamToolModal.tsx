import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileJson,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  DIFFICULTY_LEVELS,
  MATH_TOPICS,
  type DifficultyLevel,
  type Exam,
  type GradeLevel,
  type Question,
} from '../../types';
import { apiFetch } from '../../lib/api';
import { getGeminiApiKey } from '../../lib/geminiSettings';
import { OPEN_GEMINI_SETTINGS_EVENT } from '../ApiKeySettings';
import { MathText } from '../MathText';

interface AiExamToolModalProps {
  onImportIntoEditor: (draftExam: Exam) => void;
  onCancel: () => void;
}

export const AiExamToolModal: React.FC<AiExamToolModalProps> = ({
  onImportIntoEditor,
  onCancel,
}) => {
  const [grade, setGrade] = useState<GradeLevel>(12);
  const [topic, setTopic] = useState<string>(MATH_TOPICS[0]);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('Thông hiểu');
  const [mcqCount, setMcqCount] = useState(4);
  const [trueFalseCount, setTrueFalseCount] = useState(1);
  const [shortAnswerCount, setShortAnswerCount] = useState(2);
  const [essayCount, setEssayCount] = useState(1);
  const [customInstructions, setCustomInstructions] = useState('');

  const [promptPreview, setPromptPreview] = useState('');
  const [copied, setCopied] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [generatedTitle, setGeneratedTitle] = useState('');
  const [generatedQuestions, setGeneratedQuestions] = useState<Question[]>([]);

  // Paste AI JSON/text workflow
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteInput, setPasteInput] = useState('');

  useEffect(() => {
    apiFetch<{ prompt: string }>('/api/teacher-ai-tool/prompt-preview', {
      method: 'POST',
      body: JSON.stringify({
        grade,
        topic,
        difficulty,
        mcqCount,
        trueFalseCount,
        shortAnswerCount,
        essayCount,
        customInstructions,
      }),
    })
      .then((res) => setPromptPreview(res.prompt))
      .catch(() => {});
  }, [grade, topic, difficulty, mcqCount, trueFalseCount, shortAnswerCount, essayCount, customInstructions]);

  const handleCopyPrompt = () => {
    const jsonInstruction =
      '\n\nTrả về JSON theo mẫu:\n{"title":"Tên đề","questions":[{"type":"mcq","prompt":"Câu hỏi...","options":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."}],"correctAnswer":"A","solution":"Lời giải...","points":2}]}';
    navigator.clipboard?.writeText(promptPreview + jsonInstruction);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleGenerateGemini = async () => {
    setError('');
    if (!getGeminiApiKey()) {
      setError('Chưa có API key Gemini. Vui lòng nhập key trong hộp thoại Thiết lập rồi bấm soạn đề lại.');
      window.dispatchEvent(new Event(OPEN_GEMINI_SETTINGS_EVENT));
      return;
    }
    setGenerating(true);
    try {
      const res = await apiFetch<{
        title: string;
        grade: GradeLevel;
        topic: string;
        difficulty: DifficultyLevel;
        questions: Question[];
      }>('/api/teacher-ai-tool/generate', {
        method: 'POST',
        body: JSON.stringify({
          grade,
          topic,
          difficulty,
          mcqCount,
          trueFalseCount,
          shortAnswerCount,
          essayCount,
          customInstructions,
        }),
      });
      setGeneratedTitle(res.title);
      setGeneratedQuestions(res.questions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gọi Gemini từ công cụ giáo viên.');
    } finally {
      setGenerating(false);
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
        answerApproved: false, // Must review and approve!
      }));
      setGeneratedTitle(String(parsed.title || `Đề AI Toán ${grade} - ${topic}`));
      setGeneratedQuestions(mapped);
      setShowPasteBox(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Lỗi kiểm tra mẫu JSON: ${err.message}`
          : 'Nội dung dán vào chưa đúng định dạng JSON mẫu.',
      );
    }
  };

  const handleExportExamFile = () => {
    const payload = {
      title: generatedTitle || `Đề Toán ${grade} - ${topic}`,
      grade,
      topic,
      difficulty,
      questions: generatedQuestions,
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
      durationMinutes: 90,
      maxAttempts: 1,
      maxScore: 10,
      status: 'draft',
      questions: generatedQuestions,
      createdAt: now,
      updatedAt: now,
    };
    onImportIntoEditor(draftExam);
  };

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
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
              <Bot className="w-6 h-6 text-[#00a8cc]" />
              Công cụ Soạn đề AI độc lập (Chỉ dành cho Giáo viên)
            </h1>
            <p className="text-xs text-slate-500">
              Chạy tách biệt khỏi ứng dụng học sinh · Chỉ gửi cấu trúc Toán học, tuyệt đối không gửi tên lớp, điểm hay thông tin học sinh cho AI.
            </p>
          </div>
        </div>

        <label className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer">
          <Upload className="w-4 h-4 text-indigo-600" />
          Nhập tệp đề (.json)
          <input type="file" accept=".json" className="hidden" onChange={handleImportExamFile} />
        </label>
      </div>

      {/* Privacy Notice */}
      <div className="rounded-2xl bg-cyan-50/70 border border-cyan-200 px-4 py-3 text-xs text-cyan-950 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-[#00a8cc] shrink-0 mt-0.5" />
        <div>
          <strong>Cách dùng:</strong> Thầy chọn cấu trúc đề bên dưới rồi bấm <strong>“Soạn đề bằng Gemini”</strong> (gọi từ máy chủ giáo viên), hoặc bấm <strong>“Sao chép yêu cầu”</strong> để chạy trên công cụ AI riêng rồi bấm <strong>“Dán đề AI”</strong>. Mọi câu hỏi tạo ra đều ở trạng thái <em>Chưa duyệt</em> để thầy xem, sửa, duyệt đáp án trước khi nạp vào kho đề.
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Configuration Card */}
      <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Khối lớp</label>
            <select
              value={grade}
              onChange={(e) => setGrade(Number(e.target.value) as GradeLevel)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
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
              className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
            >
              {MATH_TOPICS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Mức độ</label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
            >
              {DIFFICULTY_LEVELS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Trắc nghiệm A-D</label>
            <input
              type="number"
              min={0}
              max={30}
              value={mcqCount}
              onChange={(e) => setMcqCount(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Đúng / Sai (4 ý)</label>
            <input
              type="number"
              min={0}
              max={8}
              value={trueFalseCount}
              onChange={(e) => setTrueFalseCount(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Trả lời ngắn</label>
            <input
              type="number"
              min={0}
              max={10}
              value={shortAnswerCount}
              onChange={(e) => setShortAnswerCount(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Tự luận</label>
            <input
              type="number"
              min={0}
              max={6}
              value={essayCount}
              onChange={(e) => setEssayCount(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Yêu cầu riêng của giáo viên</label>
          <textarea
            rows={2}
            value={customInstructions}
            onChange={(e) => setCustomInstructions(e.target.value)}
            placeholder="Ví dụ: Có 1 bài toán thực tế tối ưu chi phí, số liệu đẹp, không có tham số quá cồng kềnh..."
            className="w-full rounded-xl border border-slate-200 p-3 text-sm focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            disabled={generating}
            onClick={handleGenerateGemini}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#00a8cc] hover:bg-[#0090b0] disabled:opacity-60 px-5 py-3 text-sm font-bold text-white shadow-md cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            {generating ? 'Đang soạn đề bằng Gemini...' : 'Soạn đề bằng Gemini (Máy chủ GV)'}
          </button>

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
        </div>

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

      {/* Review Generated Questions */}
      {generatedQuestions.length > 0 && (
        <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Xem trước &amp; Duyệt đề AI: {generatedTitle}
              </h2>
              <p className="text-xs text-slate-500">
                {generatedQuestions.length} câu hỏi · Bấm duyệt đáp án từng câu hoặc mở trong trình sửa để tinh chỉnh công thức trước khi lưu vào kho đề.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportExamFile}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 px-3.5 py-2 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Xuất tệp đề (.json)
              </button>
              <button
                type="button"
                onClick={() =>
                  setGeneratedQuestions((prev) => prev.map((q) => ({ ...q, answerApproved: q.type !== 'essay' })))
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 px-3.5 py-2 text-xs font-bold text-emerald-700 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                Duyệt nhanh toàn bộ đáp án
              </button>
              <button
                type="button"
                onClick={handleSendToExamBank}
                className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                <FileJson className="w-4 h-4" />
                Nạp vào kho đề để sửa &amp; lưu
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {generatedQuestions.map((q, idx) => (
              <div key={q.id} className="rounded-2xl border border-slate-200 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-sm text-indigo-700">
                    Câu {idx + 1} ({q.points}đ)
                  </span>
                  {q.type !== 'essay' && (
                    <label className="inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={q.answerApproved}
                        onChange={(e) =>
                          setGeneratedQuestions((prev) =>
                            prev.map((x) => (x.id === q.id ? { ...x, answerApproved: e.target.checked } : x)),
                          )
                        }
                      />
                      <span className={q.answerApproved ? 'text-emerald-700' : 'text-amber-600'}>
                        {q.answerApproved ? 'Đã duyệt đáp án' : 'Chưa duyệt'}
                      </span>
                    </label>
                  )}
                </div>

                <div className="text-sm text-slate-900">
                  <MathText text={q.prompt} />
                </div>

                {q.type === 'mcq' && q.options && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                    {q.options.map((o) => (
                      <div
                        key={o.key}
                        className={`px-3 py-1.5 rounded-lg border ${
                          q.correctAnswer === o.key
                            ? 'border-emerald-400 bg-emerald-50 font-bold'
                            : 'border-slate-200'
                        }`}
                      >
                        {o.key}. <MathText text={o.text} />
                      </div>
                    ))}
                  </div>
                )}

                {q.type === 'true_false' && q.subItems && (
                  <div className="space-y-1 text-xs">
                    {q.subItems.map((s) => (
                      <div key={s.key} className="flex justify-between bg-slate-50 px-3 py-1.5 rounded-lg">
                        <span>
                          <strong>{s.key})</strong> <MathText text={s.text} />
                        </span>
                        <span className={s.correct ? 'font-bold text-emerald-700' : 'font-bold text-rose-600'}>
                          {s.correct ? 'Đúng' : 'Sai'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {q.type === 'short_answer' && (
                  <div className="text-xs font-bold text-emerald-700">
                    Đáp án đề xuất: {q.correctAnswer}
                  </div>
                )}

                {q.solution && (
                  <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                    <strong>Lời giải:</strong> <MathText text={q.solution} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
