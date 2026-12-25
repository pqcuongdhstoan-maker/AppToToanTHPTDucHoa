import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileSearch,
  Image as ImageIcon,
  Loader2,
  Lock,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import type { ExamMediaItem, ExamTableData, Question } from '../../../types';
import { getCachedMediaUrl } from '../../../lib/mediaCache';
import { RichMathContent } from '../../RichMathContent';

interface QuestionReviewCardProps {
  question: Question;
  index: number;
  mediaMap: Record<string, ExamMediaItem>;
  tableMap?: Record<string, ExamTableData>;
  regenerating?: boolean;
  verifying?: boolean;
  onUpdateQuestion: (patch: Partial<Question>) => void;
  onVerifySingle: () => void;
  onRegenerateSingle: () => void;
  onOpenFigureInspector: () => void;
}

export const QuestionReviewCard: React.FC<QuestionReviewCardProps> = ({
  question: q,
  index,
  mediaMap,
  tableMap,
  regenerating = false,
  verifying = false,
  onUpdateQuestion,
  onVerifySingle,
  onRegenerateSingle,
  onOpenFigureInspector,
}) => {
  const [editing, setEditing] = useState(false);
  const [showChecks, setShowChecks] = useState(false);
  const [showSourceModal, setShowSourceModal] = useState(false);

  const ver = q.aiMeta?.verification;
  const prov = q.aiMeta?.provenance;
  const locked = Boolean(q.aiMeta?.locked);

  const statusBadge =
    ver?.status === 'error'
      ? { label: 'Có lỗi', cls: 'bg-rose-100 text-rose-800 border-rose-300', icon: AlertTriangle }
      : ver?.status === 'verified'
        ? { label: 'Đã kiểm tra', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300', icon: ShieldCheck }
        : {
            label: ver?.manuallyConfirmed ? 'GV đã xác nhận thủ công' : 'Cần giáo viên xác nhận',
            cls: ver?.manuallyConfirmed
              ? 'bg-cyan-100 text-cyan-800 border-cyan-300'
              : 'bg-amber-100 text-amber-800 border-amber-300',
            icon: ShieldAlert,
          };
  const StatusIcon = statusBadge.icon;

  const hasOptionGraphs =
    q.type === 'mcq' && (q.options || []).some((o) => /\[\[media:/.test(o.text || ''));

  const handleFieldEdit = (patch: Partial<Question>) => {
    // Any edit to math data invalidates previous verification hash so teacher/system re-checks!
    onUpdateQuestion({
      ...patch,
      answerApproved: false,
      aiMeta: {
        ...q.aiMeta,
        verification: ver
          ? {
              ...ver,
              status: 'needs_teacher_confirm',
              manuallyConfirmed: false,
              summary: 'Nội dung vừa được chỉnh sửa — hãy bấm "Kiểm tra lại" để xác minh.',
            }
          : undefined,
      },
    });
  };

  const handleResolveSourceConflict = (choice: 'source' | 'computed') => {
    const conf = prov?.sourceAnswerConflict;
    if (!conf) return;
    const chosenVal = choice === 'source' ? conf.sourceAnswer : conf.computedAnswer;
    const nextPatch: Partial<Question> = {
      aiMeta: {
        ...q.aiMeta,
        provenance: {
          ...prov,
          sourceAnswerConflict: { ...conf, resolvedByTeacher: choice },
        },
      },
    };
    if (q.type === 'mcq' || q.type === 'short_answer') {
      nextPatch.correctAnswer = chosenVal;
    }
    onUpdateQuestion(nextPatch);
  };

  const sourceCropUrl = prov?.cropMediaId ? getCachedMediaUrl(prov.cropMediaId) : undefined;

  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 space-y-3 transition ${
        ver?.status === 'error'
          ? 'border-rose-300 bg-rose-50/20'
          : locked
            ? 'border-indigo-300 bg-indigo-50/15'
            : 'border-slate-200 bg-white'
      }`}
    >
      {/* Top Header Row: Number, Section, Origin, Verification Status, Action Buttons */}
      <div className="flex flex-wrap items-start justify-between gap-2.5 pb-2.5 border-b border-slate-100">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-extrabold text-sm text-indigo-700">
            {q.sectionKey ? `Phần ${q.sectionKey} · ` : ''}
            {q.labelPrefix || 'Câu'} {q.originalNumber ?? index + 1} ({q.points}đ)
          </span>
          {prov?.originLabel && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold border ${
                q.aiMeta?.isNewGenerated
                  ? 'bg-cyan-50 text-cyan-800 border-cyan-200'
                  : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              {prov.originLabel}
            </span>
          )}
          {prov?.aiProposedSolution && (
            <span className="rounded-full bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 text-[10px] font-bold">
              Lời giải do AI đề xuất
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowChecks((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold cursor-pointer ${statusBadge.cls}`}
          >
            <StatusIcon className="w-3.5 h-3.5" />
            {statusBadge.label}
            {ver && ver.checks.length > 0 && (showChecks ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
          </button>
        </div>

        {/* Action Toolbar: Xem nguồn, Kiểm tra lại, Dựng lại hình, Sửa câu, Thay câu, Khóa, Duyệt */}
        <div className="flex flex-wrap items-center gap-1.5">
          {prov && (
            <button
              type="button"
              onClick={() => setShowSourceModal(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700 cursor-pointer"
            >
              <FileSearch className="w-3.5 h-3.5" />
              Xem nguồn
            </button>
          )}
          <button
            type="button"
            disabled={verifying}
            onClick={onVerifySingle}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 text-[11px] font-bold text-indigo-700 cursor-pointer disabled:opacity-50"
          >
            {verifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            Kiểm tra lại
          </button>
          {(q.aiMeta?.figureSpec || q.aiMeta?.solutionFigureSpec || /\[\[media:/.test(q.prompt || '')) && (
            <button
              type="button"
              onClick={onOpenFigureInspector}
              className="inline-flex items-center gap-1 rounded-lg bg-cyan-50 hover:bg-cyan-100 px-2.5 py-1 text-[11px] font-bold text-cyan-800 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Dựng lại hình
            </button>
          )}
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
              editing ? 'bg-indigo-600 text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Pencil className="w-3.5 h-3.5" />
            {editing ? 'Đóng sửa' : 'Sửa câu'}
          </button>
          <button
            type="button"
            disabled={locked || regenerating}
            onClick={onRegenerateSingle}
            title={locked ? 'Câu đã khóa — hãy mở khóa trước khi thay câu' : 'Tạo câu mới thay thế câu này'}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-50 hover:bg-amber-100 disabled:opacity-40 px-2.5 py-1 text-[11px] font-bold text-amber-800 cursor-pointer"
          >
            {regenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Thay câu
          </button>
          <button
            type="button"
            onClick={() => onUpdateQuestion({ aiMeta: { ...q.aiMeta, locked: !locked } })}
            title={locked ? 'Mở khóa câu hỏi' : 'Khóa câu hỏi để không bị thay khi tạo lại'}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold cursor-pointer ${
              locked ? 'bg-indigo-600 text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
            }`}
          >
            {locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            disabled={ver?.status === 'error'}
            onClick={() => {
              const nextApproved = !q.answerApproved;
              onUpdateQuestion({
                answerApproved: nextApproved,
                aiMeta: {
                  ...q.aiMeta,
                  verification: ver
                    ? {
                        ...ver,
                        manuallyConfirmed: nextApproved && ver.status !== 'verified' ? true : ver.manuallyConfirmed,
                        confirmedNote:
                          nextApproved && ver.status !== 'verified'
                            ? 'Giáo viên đã kiểm tra và xác nhận thủ công.'
                            : ver.confirmedNote,
                      }
                    : undefined,
                },
              });
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-extrabold cursor-pointer disabled:opacity-40 ${
              q.answerApproved
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {q.answerApproved ? 'Đã duyệt' : 'Duyệt'}
          </button>
        </div>
      </div>

      {/* Verification summary / details */}
      {ver && (ver.status === 'error' || showChecks) && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-1 ${
            ver.status === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : ver.status === 'verified'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="font-bold">{ver.summary}</div>
          {ver.checks.length > 0 && (
            <ul className="space-y-0.5 text-[11px] pt-1">
              {ver.checks.map((c) => (
                <li key={c.id} className="flex items-start gap-1.5">
                  <span>{c.passed ? '✓' : c.severity === 'error' ? '✕' : '⚠'}</span>
                  <span>{c.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Side-by-Side Source Answer Conflict Resolver */}
      {prov?.sourceAnswerConflict && !prov.sourceAnswerConflict.resolvedByTeacher && (
        <div className="rounded-xl bg-rose-50 border border-rose-300 p-3 text-xs space-y-2">
          <div className="font-extrabold text-rose-800 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Phát hiện mâu thuẫn giữa đáp án tài liệu nguồn và phép kiểm tra toán học — chờ giáo viên quyết định:
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="rounded-lg bg-white border border-slate-200 p-2.5">
              <div className="text-[10px] uppercase font-bold text-slate-500">Đáp án trong tài liệu nguồn</div>
              <div className="text-sm font-extrabold text-slate-900 mt-0.5">{prov.sourceAnswerConflict.sourceAnswer}</div>
              <button
                type="button"
                onClick={() => handleResolveSourceConflict('source')}
                className="mt-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white px-2.5 py-1 text-[11px] font-bold cursor-pointer"
              >
                Giữ đáp án nguồn
              </button>
            </div>
            <div className="rounded-lg bg-white border border-indigo-200 p-2.5">
              <div className="text-[10px] uppercase font-bold text-indigo-600">Phép tính kiểm tra độc lập</div>
              <div className="text-sm font-extrabold text-indigo-900 mt-0.5">{prov.sourceAnswerConflict.computedAnswer}</div>
              <button
                type="button"
                onClick={() => handleResolveSourceConflict('computed')}
                className="mt-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 text-[11px] font-bold cursor-pointer"
              >
                Chọn kết quả kiểm tra
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Uncertain OCR spans warning */}
      {prov?.uncertainSpans && prov.uncertainSpans.length > 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2 text-xs text-amber-950 space-y-1">
          <div className="font-extrabold">Vị trí nhận dạng từ ảnh/PDF chưa chắc chắn (hãy đối chiếu ảnh gốc):</div>
          <div className="flex flex-wrap gap-1.5">
            {prov.uncertainSpans.map((sp, i) => (
              <span key={i} className="rounded-md bg-amber-200/70 px-2 py-0.5 font-mono text-[11px]" title={sp.reason}>
                {sp.text} ({sp.reason})
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Inline Editor Mode */}
      {editing ? (
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block sm:col-span-2">
              <span className="font-bold text-slate-700">Nội dung câu hỏi (LaTeX đặt trong $...$)</span>
              <textarea
                rows={4}
                value={q.prompt}
                onChange={(e) => handleFieldEdit({ prompt: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 font-mono text-xs"
              />
            </label>
            <label className="block">
              <span className="font-bold text-slate-700">Điểm câu hỏi</span>
              <input
                type="number"
                step={0.05}
                min={0.1}
                value={q.points}
                onChange={(e) => handleFieldEdit({ points: Math.max(0.1, Number(e.target.value)) })}
                className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-white tabular-nums"
              />
            </label>
          </div>

          {q.type === 'mcq' && q.options && (
            <div className="space-y-1.5">
              <div className="font-bold text-slate-700">Các phương án A–D &amp; Đáp án đúng:</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {q.options.map((opt, oi) => (
                  <div key={opt.key} className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name={`mcq_ans_${q.id}`}
                      checked={q.correctAnswer === opt.key}
                      onChange={() => handleFieldEdit({ correctAnswer: opt.key })}
                    />
                    <span className="font-extrabold text-indigo-700 w-5">{opt.key}.</span>
                    <input
                      type="text"
                      value={opt.text}
                      onChange={(e) => {
                        const next = q.options!.map((o, i) => (i === oi ? { ...o, text: e.target.value } : o));
                        handleFieldEdit({ options: next });
                      }}
                      className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {q.type === 'true_false' && q.subItems && (
            <div className="space-y-1.5">
              <div className="font-bold text-slate-700">Các mệnh đề a–d (Đúng / Sai):</div>
              {q.subItems.map((sub, si) => (
                <div key={sub.key} className="flex items-center gap-2">
                  <span className="font-extrabold text-indigo-700 w-5">{sub.key})</span>
                  <input
                    type="text"
                    value={sub.text}
                    onChange={(e) => {
                      const next = q.subItems!.map((s, i) => (i === si ? { ...s, text: e.target.value } : s));
                      handleFieldEdit({ subItems: next });
                    }}
                    className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                  />
                  <select
                    value={sub.correct === true ? 'true' : sub.correct === false ? 'false' : ''}
                    onChange={(e) => {
                      const val = e.target.value === 'true' ? true : e.target.value === 'false' ? false : undefined;
                      const next = q.subItems!.map((s, i) => (i === si ? { ...s, correct: val } : s));
                      handleFieldEdit({ subItems: next });
                    }}
                    className="h-8 px-2 rounded-lg border border-slate-200 bg-white font-bold"
                  >
                    <option value="">?</option>
                    <option value="true">Đúng</option>
                    <option value="false">Sai</option>
                  </select>
                </div>
              ))}
            </div>
          )}

          {q.type === 'short_answer' && (
            <label className="block">
              <span className="font-bold text-slate-700">Đáp số trả lời ngắn</span>
              <input
                type="text"
                value={q.correctAnswer || ''}
                onChange={(e) => handleFieldEdit({ correctAnswer: e.target.value })}
                className="mt-1 w-full sm:w-64 h-9 px-3 rounded-xl border border-slate-200 bg-white font-bold"
              />
            </label>
          )}

          <label className="block">
            <span className="font-bold text-slate-700">Lời giải chi tiết (tách riêng khỏi đề học sinh)</span>
            <textarea
              rows={3}
              value={q.solution || ''}
              onChange={(e) => handleFieldEdit({ solution: e.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2.5 font-mono text-xs"
            />
          </label>
        </div>
      ) : null}

      {/* Question Prompt & Figures */}
      <div className="text-sm text-slate-900">
        <RichMathContent text={q.prompt} mediaMap={mediaMap} tableMap={tableMap} />
      </div>

      {/* Part I: MCQ Options (2x2 for graphs or medium text, clean highlight for correct answer) */}
      {q.type === 'mcq' && q.options && (
        <div className={`grid gap-2.5 text-sm ${hasOptionGraphs ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'}`}>
          {q.options.map((o) => (
            <div
              key={o.key}
              className={`px-3.5 py-2.5 rounded-xl border ${
                q.correctAnswer === o.key
                  ? 'border-emerald-400 bg-emerald-50/80 font-semibold'
                  : 'border-slate-200 bg-slate-50/40'
              }`}
            >
              <span className="font-extrabold text-indigo-700 mr-1.5">{o.key}.</span>
              <RichMathContent text={o.text} mediaMap={mediaMap} tableMap={tableMap} />
            </div>
          ))}
        </div>
      )}

      {/* Part II: True/False Statements */}
      {q.type === 'true_false' && q.subItems && (
        <div className="space-y-1.5 text-xs sm:text-sm">
          {q.subItems.map((s) => (
            <div key={s.key} className="flex items-start justify-between gap-3 bg-slate-50 border border-slate-200/70 px-3.5 py-2 rounded-xl">
              <div className="min-w-0">
                <strong className="text-indigo-700 mr-1.5">{s.key})</strong>
                <RichMathContent text={s.text} mediaMap={mediaMap} tableMap={tableMap} />
              </div>
              <span
                className={`shrink-0 rounded-lg px-2.5 py-0.5 text-xs font-extrabold ${
                  s.correct === true
                    ? 'bg-emerald-100 text-emerald-800'
                    : s.correct === false
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-amber-100 text-amber-800'
                }`}
              >
                {s.correct === true ? 'Đúng' : s.correct === false ? 'Sai' : 'Chưa rõ'}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Part III: Short Answer */}
      {q.type === 'short_answer' && (
        <div className="inline-flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-1.5 text-xs font-extrabold text-emerald-800">
          Đáp án: {q.correctAnswer || '(Chưa có)'}
        </div>
      )}

      {/* Part IV: Essay Sub-Items */}
      {q.type === 'essay' && q.essaySubItems && q.essaySubItems.length > 0 && (
        <div className="space-y-1.5 text-sm">
          {q.essaySubItems.map((es) => (
            <div key={es.key} className="pl-2">
              <strong className="text-indigo-700 mr-1.5">{es.key})</strong>
              <RichMathContent text={es.text} mediaMap={mediaMap} tableMap={tableMap} />
              {es.points ? <span className="ml-1.5 text-xs font-bold text-slate-500">({es.points}đ)</span> : null}
            </div>
          ))}
        </div>
      )}

      {/* Separate Solution Box (with solution-only figures kept strictly inside!) */}
      {(q.solution || q.gradingRubric) && (
        <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 text-xs text-slate-700 space-y-1.5">
          <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
            Lời giải &amp; Hướng dẫn chấm (Chỉ hiện ở Bản giáo viên / Đáp án):
          </div>
          <RichMathContent text={q.solution || q.gradingRubric || ''} mediaMap={mediaMap} tableMap={tableMap} />
        </div>
      )}

      {/* Source Comparison Modal ("Đối chiếu nguồn") */}
      {showSourceModal && prov && (
        <div className="fixed inset-0 z-[75] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-[24px] bg-white shadow-2xl border border-slate-200 max-h-[88vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-indigo-600" />
                <h4 className="text-sm font-extrabold text-slate-900">
                  Đối chiếu tài liệu nguồn — {q.labelPrefix || 'Câu'} {q.originalNumber ?? index + 1}
                </h4>
              </div>
              <button type="button" onClick={() => setShowSourceModal(false)} className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div><strong>Mã câu ổn định:</strong> <code className="text-indigo-700">{q.id}</code></div>
                <div><strong>Tệp nguồn:</strong> {prov.sourceFileName}</div>
                <div><strong>Chế độ nguồn:</strong> {prov.originLabel || prov.usageMode}</div>
                <div>
                  <strong>Vị trí:</strong>{' '}
                  {prov.pageNumber
                    ? `Trang ${prov.pageNumber}`
                    : prov.blockRange
                      ? `Đoạn/bảng #${prov.blockRange[0]}–#${prov.blockRange[1]}`
                      : 'Tài liệu nguồn'}
                </div>
              </div>
              {sourceCropUrl && (
                <div className="space-y-1">
                  <div className="font-bold text-slate-700">Ảnh cắt từ trang nguồn gốc:</div>
                  <img src={sourceCropUrl} alt="Ảnh cắt nguồn" className="max-h-72 rounded-xl border border-slate-200" />
                </div>
              )}
              {prov.originalTextSnippet && (
                <div className="space-y-1">
                  <div className="font-bold text-slate-700">Trích đoạn gốc:</div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 whitespace-pre-wrap text-slate-700">
                    {prov.originalTextSnippet}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
