import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  FileUp,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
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
  type GradeLevel,
  type PdfRedactionBox,
  type Question,
  type QuestionType,
} from '../../types';
import { apiFetch } from '../../lib/api';
import {
  PdfViewerCanvas,
  buildCleanStudentPdf,
  extractPdfQuestionHints,
} from './PdfViewerCanvas';

interface PdfExamEditorProps {
  initialExam?: Exam | null;
  onSaved: () => void;
  onCancel: () => void;
}

export const PdfExamEditor: React.FC<PdfExamEditorProps> = ({
  initialExam,
  onSaved,
  onCancel,
}) => {
  const [title, setTitle] = useState(initialExam?.title || '');
  const [grade, setGrade] = useState<GradeLevel>(initialExam?.grade || 12);
  const [category, setCategory] = useState<ExamCategory>(initialExam?.category || 'Bài tập về nhà');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(initialExam?.difficulty || 'Thông hiểu');
  const [topic, setTopic] = useState<string>(initialExam?.topic || MATH_TOPICS[0]);
  const [durationMinutes, setDurationMinutes] = useState(initialExam?.durationMinutes || 90);
  const [maxAttempts, setMaxAttempts] = useState(initialExam?.maxAttempts || 1);
  const [maxScore, setMaxScore] = useState(initialExam?.maxScore || 10);

  const [pdfMode, setPdfMode] = useState<'general_essay' | 'answer_sheet'>(
    initialExam?.pdfMode || 'answer_sheet',
  );
  const [pdfOriginalFileId, setPdfOriginalFileId] = useState(initialExam?.pdfOriginalFileId || '');
  const [pdfStudentFileId, setPdfStudentFileId] = useState(initialExam?.pdfStudentFileId || '');
  const [pdfPageCount, setPdfPageCount] = useState(initialExam?.pdfPageCount || 0);
  const [originalBytes, setOriginalBytes] = useState<ArrayBuffer | null>(null);
  const [studentPreviewBytes, setStudentPreviewBytes] = useState<ArrayBuffer | null>(null);
  const [studentPreviewConfirmed, setStudentPreviewConfirmed] = useState(
    Boolean(initialExam?.pdfStudentPreviewConfirmed),
  );

  const [excludedPages, setExcludedPages] = useState<number[]>(initialExam?.pdfExcludedPages || []);
  const [redactions, setRedactions] = useState<PdfRedactionBox[]>(initialExam?.pdfRedactions || []);
  const [questions, setQuestions] = useState<Question[]>(initialExam?.questions || []);

  const [uploading, setUploading] = useState(false);
  const [buildingStudentPdf, setBuildingStudentPdf] = useState(false);
  const [showStudentPreviewModal, setShowStudentPreviewModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const handleFileUpload = async (file: File) => {
    setError('');
    setInfo('');
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('Vui lòng chọn tệp có định dạng .pdf.');
      return;
    }
    setUploading(true);
    try {
      const buf = await file.arrayBuffer();
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch<{ fileId: string; pageCount: number }>('/api/teacher/pdfs/upload', {
        method: 'POST',
        body: formData,
      });
      setPdfOriginalFileId(res.fileId);
      setPdfPageCount(res.pageCount);
      setOriginalBytes(buf);
      setStudentPreviewConfirmed(false);
      setPdfStudentFileId('');
      if (!title.trim()) {
        setTitle(file.name.replace(/\.pdf$/i, ''));
      }

      // Attempt non-destructive structure hint detection via PDF.js text layer
      try {
        const hints = await extractPdfQuestionHints(buf);
        if (hints.length > 0 && questions.length === 0) {
          const pts = Math.round((maxScore / hints.length) * 100) / 100;
          setQuestions(
            hints.map((h, i) => ({
              id: `q_pdf_${Date.now()}_${i}`,
              number: h.number,
              type: h.type,
              prompt: h.snippet || `Câu ${h.number} (xem đề PDF gốc)`,
              options:
                h.type === 'mcq'
                  ? [
                      { key: 'A', text: 'A' },
                      { key: 'B', text: 'B' },
                      { key: 'C', text: 'C' },
                      { key: 'D', text: 'D' },
                    ]
                  : undefined,
              subItems:
                h.type === 'true_false'
                  ? [
                      { key: 'a', text: 'Ý a)', correct: true, points: Math.round((pts / 4) * 100) / 100 },
                      { key: 'b', text: 'Ý b)', correct: true, points: Math.round((pts / 4) * 100) / 100 },
                      { key: 'c', text: 'Ý c)', correct: false, points: Math.round((pts / 4) * 100) / 100 },
                      { key: 'd', text: 'Ý d)', correct: false, points: Math.round((pts / 4) * 100) / 100 },
                    ]
                  : undefined,
              correctAnswer: '',
              points: pts,
              answerApproved: false, // Teacher MUST approve explicitly!
              uncertainScan: h.uncertain,
            })),
          );
          setInfo(
            `Đã giữ nguyên PDF gốc (${res.pageCount} trang) và nhận diện gợi ý ${hints.length} câu. Thầy kiểm tra lại phiếu trả lời và duyệt đáp án trước khi lưu.`,
          );
        } else {
          setInfo(`Đã nạp PDF gốc riêng tư (${res.pageCount} trang). Bản gốc không bị chỉnh sửa.`);
        }
      } catch {
        setInfo(`Đã nạp PDF gốc (${res.pageCount} trang). Đây có thể là bản quét ảnh — thầy thêm dòng câu hỏi thủ công trên phiếu trả lời bên phải.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tải lên tệp PDF.');
    } finally {
      setUploading(false);
    }
  };

  const handleGenerateAndPreviewStudentPdf = async () => {
    if (!originalBytes) {
      setError('Vui lòng đợi trang PDF gốc tải xong trước khi tạo Bản học sinh.');
      return;
    }
    setError('');
    setBuildingStudentPdf(true);
    try {
      // Rasterize + permanently strip redacted areas & excluded pages (ZERO hidden text layer!)
      const { blob } = await buildCleanStudentPdf(originalBytes, excludedPages, redactions);
      const previewBuf = await blob.arrayBuffer();
      const fd = new FormData();
      fd.append('file', new File([blob], 'student_clean.pdf', { type: 'application/pdf' }));
      const res = await apiFetch<{ studentFileId: string; pageCount: number }>(
        '/api/teacher/pdfs/save-student-version',
        {
          method: 'POST',
          body: fd,
        },
      );
      setPdfStudentFileId(res.studentFileId);
      setStudentPreviewBytes(previewBuf);
      setShowStudentPreviewModal(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo Bản học sinh từ PDF.');
    } finally {
      setBuildingStudentPdf(false);
    }
  };

  const addAnswerRow = (type: QuestionType) => {
    const nextNum = questions.length + 1;
    setQuestions((prev) => [
      ...prev,
      {
        id: `q_pdf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        number: nextNum,
        type,
        prompt: `Câu ${nextNum} (xem đề PDF gốc)`,
        options:
          type === 'mcq'
            ? [
                { key: 'A', text: 'A' },
                { key: 'B', text: 'B' },
                { key: 'C', text: 'C' },
                { key: 'D', text: 'D' },
              ]
            : undefined,
        subItems:
          type === 'true_false'
            ? [
                { key: 'a', text: 'Ý a)', correct: true, points: 0.25 },
                { key: 'b', text: 'Ý b)', correct: true, points: 0.25 },
                { key: 'c', text: 'Ý c)', correct: false, points: 0.25 },
                { key: 'd', text: 'Ý d)', correct: false, points: 0.25 },
              ]
            : undefined,
        correctAnswer: '',
        points: 0.5,
        answerApproved: false,
      },
    ]);
  };

  const updateQuestion = (id: string, patch: Partial<Question>) => {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const approveAllFilledAnswers = () => {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.type === 'mcq' && q.correctAnswer) return { ...q, answerApproved: true };
        if (q.type === 'short_answer' && q.correctAnswer?.trim()) return { ...q, answerApproved: true };
        if (q.type === 'true_false' && q.subItems?.length) return { ...q, answerApproved: true };
        return q;
      }),
    );
  };

  const handleSave = async (status: 'draft' | 'published') => {
    setError('');
    if (!title.trim()) {
      setError('Vui lòng nhập tên đề.');
      return;
    }
    if (!pdfOriginalFileId) {
      setError('Vui lòng tải lên tệp PDF gốc.');
      return;
    }
    if (status === 'published' && (!pdfStudentFileId || !studentPreviewConfirmed)) {
      setError('Bắt buộc bấm “Tạo & Xem trước Bản học sinh” và xác nhận trước khi lưu đề để giao.');
      return;
    }

    setSaving(true);
    try {
      const finalQuestions =
        pdfMode === 'general_essay'
          ? [
              {
                id: 'q_pdf_general_essay',
                number: 1,
                type: 'essay' as const,
                prompt: 'Trình bày bài giải tự luận theo đề PDF gốc đính kèm.',
                points: maxScore,
                answerApproved: false,
              },
            ]
          : questions.map((q, idx) => ({ ...q, number: idx + 1 }));

      const payload = {
        title: title.trim(),
        grade,
        category,
        source: 'pdf',
        difficulty,
        topic,
        durationMinutes,
        maxAttempts,
        maxScore,
        status,
        pdfMode,
        pdfOriginalFileId,
        pdfStudentFileId,
        pdfPageCount,
        pdfStudentPreviewConfirmed: studentPreviewConfirmed,
        pdfRedactions: redactions,
        pdfExcludedPages: excludedPages,
        questions: finalQuestions,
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
      setError(err instanceof Error ? err.message : 'Không thể lưu đề PDF.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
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
              Nạp đề từ file PDF (Giữ nguyên 100% đề gốc)
            </h1>
            <p className="text-xs text-slate-500">
              Bản gốc lưu riêng tư · Kéo chuột trực tiếp trên trang để che &amp; loại bỏ hẳn vùng đáp án (kể cả lớp văn bản ẩn).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!pdfOriginalFileId || buildingStudentPdf}
            onClick={handleGenerateAndPreviewStudentPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] disabled:opacity-50 px-4 py-2.5 text-xs font-bold text-white cursor-pointer"
          >
            <Eye className="w-4 h-4" />
            {buildingStudentPdf ? 'Đang tạo Bản học sinh...' : 'Tạo & Xem trước Bản học sinh'}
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
      {info && (
        <div className="rounded-2xl bg-indigo-50 border border-indigo-200 px-4 py-3 text-xs font-semibold text-indigo-800">
          {info}
        </div>
      )}

      {/* Metadata Card */}
      <div className="rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-xs font-bold text-slate-700 mb-1">Tên đề bài *</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ví dụ: Đề ôn tập kiểm tra cuối kì 1 Toán 12"
            className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-semibold"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Khối &amp; Loại</label>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={grade}
              onChange={(e) => setGrade(Number(e.target.value) as GradeLevel)}
              className="h-10 px-2 rounded-xl border border-slate-200 bg-white text-xs font-bold"
            >
              <option value={10}>Khối 10</option>
              <option value={11}>Khối 11</option>
              <option value={12}>Khối 12</option>
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExamCategory)}
              className="h-10 px-2 rounded-xl border border-slate-200 bg-white text-xs"
            >
              {EXAM_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Chủ đề &amp; Mức độ</label>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              className="h-10 px-2 rounded-xl border border-slate-200 bg-white text-xs"
            >
              {MATH_TOPICS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
              className="h-10 px-2 rounded-xl border border-slate-200 bg-white text-xs"
            >
              {DIFFICULTY_LEVELS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Hình thức làm bài</label>
          <div className="flex rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setPdfMode('answer_sheet')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                pdfMode === 'answer_sheet' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Phiếu theo câu
            </button>
            <button
              type="button"
              onClick={() => setPdfMode('general_essay')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                pdfMode === 'general_essay' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Bài chung (Tự luận)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Phút</label>
            <input
              type="number"
              min={1}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="w-full h-10 px-2.5 rounded-xl border border-slate-200 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Lượt</label>
            <input
              type="number"
              min={1}
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
              className="w-full h-10 px-2.5 rounded-xl border border-slate-200 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Thang</label>
            <input
              type="number"
              min={1}
              value={maxScore}
              onChange={(e) => setMaxScore(Number(e.target.value))}
              className="w-full h-10 px-2.5 rounded-xl border border-slate-200 text-xs tabular-nums"
            />
          </div>
        </div>

        <div className="sm:col-span-2 flex items-end justify-end">
          <div className="flex items-center gap-2 text-xs font-bold">
            {studentPreviewConfirmed ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <ShieldCheck className="w-4 h-4" />
                Đã xem trước &amp; xác nhận Bản học sinh an toàn (loại bỏ lớp văn bản ẩn)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber-700">
                <AlertTriangle className="w-4 h-4" />
                Bắt buộc tạo &amp; xem trước Bản học sinh trước khi giao
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Split: Left PDF Viewer + Redaction, Right Answer Sheet & Approval */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: PDF Dropzone / Viewer */}
        <div className="xl:col-span-7 flex flex-col min-h-[600px] max-h-[760px]">
          {!pdfOriginalFileId ? (
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) handleFileUpload(f);
              }}
              className="flex-1 rounded-[22px] border-2 border-dashed border-rose-300 bg-white hover:bg-rose-50/30 flex flex-col items-center justify-center p-10 text-center cursor-pointer transition"
            >
              <div className="w-16 h-16 rounded-2xl bg-rose-100 text-[#e63956] flex items-center justify-center mb-4">
                <FileUp className="w-8 h-8" />
              </div>
              <div className="text-lg font-extrabold text-slate-900">
                {uploading ? 'Đang tải và kiểm tra tệp PDF...' : 'Kéo thả tệp PDF vào đây hoặc bấm để chọn'}
              </div>
              <p className="text-xs text-slate-500 mt-2 max-w-md">
                Giữ nguyên tuyệt đối công thức, bảng biến thiên, đồ thị, hình vẽ, dấu âm và dấu phẩy thập phân. Không vẽ lại hay tự sửa đề.
              </p>
              <input
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileUpload(f);
                }}
              />
            </label>
          ) : (
            <div className="flex flex-col h-full space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-600">
                  Mẹo: Kéo chuột vẽ khung đỏ đè lên vùng Đáp án / Lời giải để xóa vĩnh viễn khỏi Bản học sinh.
                </span>
                <label className="text-indigo-600 hover:underline font-bold cursor-pointer">
                  Đổi file PDF khác
                  <input
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f);
                    }}
                  />
                </label>
              </div>
              <div className="flex-1 min-h-0">
                <PdfViewerCanvas
                  fileId={pdfOriginalFileId}
                  pdfBytes={originalBytes}
                  interactiveRedact={true}
                  excludedPages={excludedPages}
                  redactions={redactions}
                  onToggleExcludePage={(p) => {
                    setStudentPreviewConfirmed(false);
                    setExcludedPages((prev) =>
                      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
                    );
                  }}
                  onAddRedaction={(box) => {
                    setStudentPreviewConfirmed(false);
                    setRedactions((prev) => [...prev, box]);
                  }}
                  onRemoveRedaction={(id) => {
                    setStudentPreviewConfirmed(false);
                    setRedactions((prev) => prev.filter((r) => r.id !== id));
                  }}
                  onLoadedBytes={(bytes, nPages) => {
                    setOriginalBytes(bytes);
                    setPdfPageCount(nPages);
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Right: Answer Sheet & Answer Key Approval */}
        <div className="xl:col-span-5 rounded-[22px] bg-white border border-slate-100 shadow-[0_6px_24px_rgba(30,41,59,0.05)] flex flex-col max-h-[760px] overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-extrabold text-slate-900 text-sm">
                {pdfMode === 'general_essay' ? 'Cấu hình Bài chung (Tự luận)' : 'Phiếu trả lời & Bảng đáp án riêng'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Không dùng đáp án chưa duyệt để chấm điểm.
              </p>
            </div>
            {pdfMode === 'answer_sheet' && questions.length > 0 && (
              <button
                type="button"
                onClick={approveAllFilledAnswers}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 px-2.5 py-1.5 text-xs font-bold cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Duyệt tất cả câu có đáp án
              </button>
            )}
          </div>

          {pdfMode === 'general_essay' ? (
            <div className="p-6 text-sm text-slate-600 space-y-3">
              <p>
                Chế độ <strong>Bài chung</strong>: Học sinh xem đúng trang đề PDF ở cột trái và nộp 01 bài giải tự luận tổng hợp ở cột phải.
              </p>
              <p className="text-xs text-slate-500">
                Giáo viên sẽ chấm điểm tự luận và viết nhận xét trực tiếp trong mục <strong>Giao bài → Tiến độ</strong>.
              </p>
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {questions.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Chưa có dòng câu hỏi nào trên phiếu. Bấm các nút bên dưới để thêm câu (Trắc nghiệm, Đúng/Sai, Trả lời ngắn, Tự luận).
                  </div>
                ) : (
                  questions.map((q, idx) => (
                    <div
                      key={q.id}
                      className={`rounded-xl border p-3 space-y-2 ${
                        q.uncertainScan ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-xs text-indigo-700">Câu {idx + 1}</span>
                          {q.uncertainScan && (
                            <span className="text-[10px] font-bold text-amber-700">· Cần đối chiếu PDF</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={q.type}
                            onChange={(e) => {
                              const t = e.target.value as QuestionType;
                              updateQuestion(q.id, {
                                type: t,
                                options:
                                  t === 'mcq'
                                    ? [
                                        { key: 'A', text: 'A' },
                                        { key: 'B', text: 'B' },
                                        { key: 'C', text: 'C' },
                                        { key: 'D', text: 'D' },
                                      ]
                                    : undefined,
                                subItems:
                                  t === 'true_false'
                                    ? [
                                        { key: 'a', text: 'Ý a)', correct: true, points: 0.25 },
                                        { key: 'b', text: 'Ý b)', correct: true, points: 0.25 },
                                        { key: 'c', text: 'Ý c)', correct: false, points: 0.25 },
                                        { key: 'd', text: 'Ý d)', correct: false, points: 0.25 },
                                      ]
                                    : undefined,
                              });
                            }}
                            className="h-7 px-2 rounded-lg border border-slate-200 text-[11px] font-bold bg-white"
                          >
                            <option value="mcq">A/B/C/D</option>
                            <option value="true_false">Đúng/Sai</option>
                            <option value="short_answer">Trả lời ngắn</option>
                            <option value="essay">Tự luận</option>
                          </select>
                          <input
                            type="number"
                            step="0.1"
                            min={0}
                            value={q.points}
                            onChange={(e) => updateQuestion(q.id, { points: Number(e.target.value) })}
                            className="w-14 h-7 px-1.5 rounded-lg border border-slate-200 text-[11px] font-bold tabular-nums"
                            title="Điểm câu này"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setQuestions((prev) =>
                                prev.filter((x) => x.id !== q.id).map((x, i) => ({ ...x, number: i + 1 })),
                              )
                            }
                            className="p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {q.type === 'mcq' && (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {(['A', 'B', 'C', 'D'] as const).map((k) => (
                              <button
                                key={k}
                                type="button"
                                onClick={() => updateQuestion(q.id, { correctAnswer: k })}
                                className={`w-8 h-8 rounded-lg text-xs font-extrabold cursor-pointer ${
                                  q.correctAnswer === k
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                }`}
                              >
                                {k}
                              </button>
                            ))}
                          </div>
                          <label className="inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={q.answerApproved}
                              onChange={(e) => updateQuestion(q.id, { answerApproved: e.target.checked })}
                            />
                            <span className={q.answerApproved ? 'text-emerald-700' : 'text-amber-600'}>
                              {q.answerApproved ? 'Đã duyệt' : 'Chưa duyệt'}
                            </span>
                          </label>
                        </div>
                      )}

                      {q.type === 'true_false' && q.subItems && (
                        <div className="space-y-1.5">
                          <div className="grid grid-cols-4 gap-1.5">
                            {q.subItems.map((sub) => (
                              <button
                                key={sub.key}
                                type="button"
                                onClick={() =>
                                  updateQuestion(q.id, {
                                    subItems: q.subItems?.map((s) =>
                                      s.key === sub.key ? { ...s, correct: !s.correct } : s,
                                    ),
                                  })
                                }
                                className={`py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                  sub.correct ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'
                                }`}
                              >
                                {sub.key}) {sub.correct ? 'Đúng' : 'Sai'}
                              </button>
                            ))}
                          </div>
                          <label className="inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={q.answerApproved}
                              onChange={(e) => updateQuestion(q.id, { answerApproved: e.target.checked })}
                            />
                            <span className={q.answerApproved ? 'text-emerald-700' : 'text-amber-600'}>
                              {q.answerApproved ? 'Đã duyệt' : 'Chưa duyệt'}
                            </span>
                          </label>
                        </div>
                      )}

                      {q.type === 'short_answer' && (
                        <div className="flex items-center justify-between gap-2">
                          <input
                            type="text"
                            value={q.correctAnswer || ''}
                            onChange={(e) => updateQuestion(q.id, { correctAnswer: e.target.value })}
                            placeholder="Đáp án ngắn..."
                            className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-bold"
                          />
                          <label className="inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={q.answerApproved}
                              onChange={(e) => updateQuestion(q.id, { answerApproved: e.target.checked })}
                            />
                            <span className={q.answerApproved ? 'text-emerald-700' : 'text-amber-600'}>
                              {q.answerApproved ? 'Đã duyệt' : 'Chưa duyệt'}
                            </span>
                          </label>
                        </div>
                      )}

                      {q.type === 'essay' && (
                        <div className="text-[11px] text-slate-500">Câu tự luận — Giáo viên chấm tay.</div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="p-3 border-t border-slate-100 bg-slate-50 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => addAnswerRow('mcq')}
                  className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-200 hover:bg-indigo-50 px-2.5 py-1.5 text-xs font-bold text-indigo-700 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Trắc nghiệm
                </button>
                <button
                  type="button"
                  onClick={() => addAnswerRow('true_false')}
                  className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-200 hover:bg-cyan-50 px-2.5 py-1.5 text-xs font-bold text-cyan-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Đúng/Sai
                </button>
                <button
                  type="button"
                  onClick={() => addAnswerRow('short_answer')}
                  className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-200 hover:bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Trả lời ngắn
                </button>
                <button
                  type="button"
                  onClick={() => addAnswerRow('essay')}
                  className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Tự luận
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Mandatory Student PDF Preview Confirmation Modal */}
      {showStudentPreviewModal && studentPreviewBytes && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  Xem trước Bản PDF dành cho Học sinh (Bắt buộc trước khi giao)
                </h3>
                <p className="text-xs text-emerald-700 font-semibold mt-0.5">
                  Các trang bị loại và vùng che đáp án đã được xử lý phẳng hoàn toàn (không còn lớp văn bản ẩn).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStudentPreviewModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 p-4">
              <PdfViewerCanvas pdfBytes={studentPreviewBytes} interactiveRedact={false} />
            </div>
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-600">
                Kiểm tra chắc chắn không còn lộ đáp án hay lời giải trên các trang bên trên.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowStudentPreviewModal(false)}
                  className="rounded-xl bg-white border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Quay lại chỉnh sửa vùng che
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStudentPreviewConfirmed(true);
                    setShowStudentPreviewModal(false);
                  }}
                  className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Xác nhận Bản học sinh đạt yêu cầu
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
