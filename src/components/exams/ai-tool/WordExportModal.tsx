import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Info,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Exam } from '../../../types';
import type {
  DocxExportOptions,
  DocxExportVariant,
  DocxFormulaMode,
  FormulaInventory,
} from '../../../lib/aiExamTypes';
import { apiFetch, getAuthToken } from '../../../lib/api';

interface WordExportModalProps {
  open: boolean;
  onClose: () => void;
  /** Either pass an in-memory reviewed exam OR a savedExamId */
  exam?: Partial<Exam> | null;
  savedExamId?: string;
}

export const WordExportModal: React.FC<WordExportModalProps> = ({
  open,
  onClose,
  exam,
  savedExamId,
}) => {
  const [variant, setVariant] = useState<DocxExportVariant>('student');
  const [formulaMode, setFormulaMode] = useState<DocxFormulaMode>('omml');
  const [convertVerifiedLegacy, setConvertVerifiedLegacy] = useState(true);

  const [schoolName, setSchoolName] = useState(exam?.schoolName || 'TRƯỜNG THPT');
  const [examTitle, setExamTitle] = useState(exam?.title || 'ĐỀ KIỂM TRA MÔN TOÁN');
  const [subjectName, setSubjectName] = useState(exam?.subjectName || 'Môn: Toán');
  const [gradeLabel, setGradeLabel] = useState(`Khối ${exam?.grade || 12}`);
  const [durationMinutes, setDurationMinutes] = useState(exam?.durationMinutes || 45);
  const [examCode, setExamCode] = useState(exam?.examCode || '101');
  const [allowDraftExport, setAllowDraftExport] = useState(false);

  const [inventory, setInventory] = useState<FormulaInventory | null>(null);
  const [loadingInv, setLoadingInv] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setSuccessMsg('');
    if (exam) {
      setSchoolName(exam.schoolName || 'TRƯỜNG THPT');
      setExamTitle(exam.title || 'ĐỀ KIỂM TRA MÔN TOÁN');
      setSubjectName(exam.subjectName || 'Môn: Toán');
      setGradeLabel(`Khối ${exam.grade || 12}`);
      setDurationMinutes(exam.durationMinutes || 45);
      setExamCode(exam.examCode || '101');
    }
  }, [open, exam]);

  useEffect(() => {
    if (!open || !exam) return;
    setLoadingInv(true);
    apiFetch<{ inventory: FormulaInventory }>('/api/teacher/exams/formula-inventory', {
      method: 'POST',
      body: JSON.stringify({ exam, convertVerifiedLegacyToOmml: convertVerifiedLegacy }),
    })
      .then((res) => setInventory(res.inventory))
      .catch(() => setInventory(null))
      .finally(() => setLoadingInv(false));
  }, [open, exam, convertVerifiedLegacy]);

  if (!open) return null;

  const errorQuestions = (exam?.questions || []).filter(
    (q) => q.aiMeta?.verification?.status === 'error',
  );
  const latexErrors = (inventory?.unprocessedDetails || []).filter(
    (d) => d.format === 'latex_error',
  );
  const hasBlockingErrors = variant === 'student' && (errorQuestions.length > 0 || latexErrors.length > 0);
  const hasMathTypeOle = (inventory?.mathTypeOleCount || 0) > 0;
  const hasEquation3 = (inventory?.equation3OleCount || 0) > 0;

  const handleDownload = async () => {
    setError('');
    setSuccessMsg('');
    if (hasBlockingErrors && !allowDraftExport) {
      setError(
        'Đề vẫn còn câu có lỗi toán học hoặc công thức chưa chuyển được sang OMML. Hãy sửa các câu lỗi trước, hoặc đánh dấu "Xuất bản nháp để kiểm tra in".',
      );
      return;
    }

    setDownloading(true);
    try {
      const exportOptions: DocxExportOptions = {
        variant,
        formulaMode,
        convertVerifiedLegacyToOmml: convertVerifiedLegacy,
        schoolName: schoolName.trim(),
        examTitle: examTitle.trim(),
        subjectName: subjectName.trim(),
        gradeLabel: gradeLabel.trim(),
        durationMinutes: Math.max(5, Number(durationMinutes) || 45),
        examCode: examCode.trim(),
        allowDraftWithWarnings: allowDraftExport,
      };

      const url = savedExamId
        ? `/api/teacher/exams/${encodeURIComponent(savedExamId)}/export-docx`
        : '/api/teacher/exams/export-docx';

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = getAuthToken();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(savedExamId ? { options: exportOptions } : { exam, options: exportOptions }),
      });

      if (!res.ok) {
        let msg = `Không thể xuất tệp Word (${res.status})`;
        try {
          const data = await res.json();
          if (data?.error) msg = data.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }

      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const fnMatch = cd.match(/filename="([^"]+)"/i);
      const filename =
        fnMatch?.[1] ||
        res.headers.get('X-Export-Filename') ||
        `De_Toan_${variant}.docx`;

      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);

      setSuccessMsg(`Đã tải xuống tệp Word thực tế: ${filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi tạo tệp Word (.docx).');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print">
      <div className="w-full max-w-2xl rounded-[24px] bg-white shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        <div className="rainbow-top-bar h-1 w-full shrink-0" />
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-indigo-50 p-2 text-indigo-600">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-extrabold text-slate-900">Tải đề kiểm tra Word (.docx)</h3>
              <p className="text-xs text-slate-500">
                Xuất trực tiếp từ bản đã duyệt gần nhất (A4 · Times New Roman 13 · Công thức OMML sửa được trong Word · Không gọi lại AI).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* 1. Variant selection */}
          <div className="space-y-2">
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              1. Chọn phiên bản tài liệu xuất
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: 'student',
                    title: 'Đề học sinh',
                    desc: 'Chỉ đề, hình và bảng cần thiết. Loại bỏ hoàn toàn đáp án, lời giải, hình lời giải và dữ liệu ẩn.',
                  },
                  {
                    id: 'teacher',
                    title: 'Đề giáo viên',
                    desc: 'Đề đầy đủ + bảng đáp án + kết luận Đ/S + lời giải chi tiết + hình lời giải + hướng dẫn chấm.',
                  },
                  {
                    id: 'answer_key',
                    title: 'Đáp án & HDC',
                    desc: 'Bảng đáp án theo từng phần, số câu, mã đề, lời giải và thang điểm đã duyệt.',
                  },
                ] as const
              ).map((v) => {
                const active = variant === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setVariant(v.id)}
                    className={`rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                      active
                        ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-200'
                        : 'border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    <div className="text-sm font-extrabold text-slate-900 flex items-center justify-between">
                      {v.title}
                      {active && <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{v.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Editable Header Metadata */}
          <div className="space-y-2.5">
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              2. Thông tin đầu trang in (A4 · Times New Roman 13)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Tên trường / Đơn vị</label>
                <input
                  type="text"
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Tên kỳ kiểm tra / Tên đề</label>
                <input
                  type="text"
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs font-semibold"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Môn học</label>
                  <input
                    type="text"
                    value={subjectName}
                    onChange={(e) => setSubjectName(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Khối / Lớp</label>
                  <input
                    type="text"
                    value={gradeLabel}
                    onChange={(e) => setGradeLabel(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Thời gian (phút)</label>
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Mã đề</label>
                  <input
                    type="text"
                    value={examCode}
                    onChange={(e) => setExamCode(e.target.value)}
                    placeholder="VD: 101"
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 3. Formula Technologies & Statistics */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-indigo-600" />
                3. Định dạng công thức toán học trong Word
              </div>
              {loadingInv && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
            </div>

            {/* Formula Inventory Stats */}
            {inventory && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                <div className="rounded-xl bg-white border border-slate-200 p-2">
                  <div className="text-base font-extrabold text-indigo-700 tabular-nums">{inventory.ommlCount}</div>
                  <div className="text-[10px] font-bold text-slate-500">OMML</div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200 p-2">
                  <div className="text-base font-extrabold text-cyan-700 tabular-nums">{inventory.mathTypeOleCount}</div>
                  <div className="text-[10px] font-bold text-slate-500">MathType OLE</div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200 p-2">
                  <div className="text-base font-extrabold text-amber-700 tabular-nums">{inventory.equation3OleCount}</div>
                  <div className="text-[10px] font-bold text-slate-500">Equation 3.0</div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200 p-2">
                  <div className="text-base font-extrabold text-emerald-700 tabular-nums">{inventory.convertedToOmmlCount}</div>
                  <div className="text-[10px] font-bold text-slate-500">Đã đổi OMML</div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200 p-2">
                  <div className={`text-base font-extrabold tabular-nums ${inventory.unprocessedCount > 0 ? 'text-rose-600' : 'text-slate-600'}`}>
                    {inventory.unprocessedCount}
                  </div>
                  <div className="text-[10px] font-bold text-slate-500">Chưa xử lý</div>
                </div>
              </div>
            )}

            <div className="space-y-2 text-xs">
              <label className="flex items-start gap-2.5 rounded-xl bg-white border border-indigo-200 p-3 cursor-pointer">
                <input
                  type="radio"
                  name="docxFormulaMode"
                  checked={formulaMode === 'omml'}
                  onChange={() => setFormulaMode('omml')}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-extrabold text-slate-900">
                    Word Equation (OMML) — Mặc định bắt buộc (Khuyên dùng)
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Xuất đối tượng công thức Word thực (<code className="text-indigo-700">m:oMath</code> / <code className="text-indigo-700">m:oMathPara</code>). Bấm trực tiếp vào phân số, căn, tích phân, giới hạn, hệ phương trình để sửa trong Microsoft Word. Không xuất mã LaTeX thô hay ảnh giả công thức.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 rounded-xl bg-white border p-3 ${
                  hasMathTypeOle ? 'border-cyan-200 cursor-pointer' : 'border-slate-200 opacity-75'
                }`}
              >
                <input
                  type="radio"
                  name="docxFormulaMode"
                  disabled={!hasMathTypeOle}
                  checked={formulaMode === 'preserve_mathtype_ole'}
                  onChange={() => setFormulaMode('preserve_mathtype_ole')}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-extrabold text-slate-900 flex flex-wrap items-center gap-1.5">
                    <span>Giữ nguyên MathType OLE gốc (khi giữ câu từ Word)</span>
                    {!hasMathTypeOle && (
                      <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-[10px] font-bold">
                        Chưa hỗ trợ xuất MathType OLE trực tiếp cho công thức AI mới
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {hasMathTypeOle
                      ? `Bảo toàn an toàn ${inventory?.mathTypeOleCount} đối tượng MathType OLE gốc (.bin + ảnh xem trước) từ tài liệu nguồn mà không thực thi đối tượng; công thức AI tạo mới vẫn xuất chuẩn OMML.`
                      : 'Chưa hỗ trợ xuất MathType OLE trực tiếp cho công thức AI tạo mới do môi trường web chưa có bộ chuyển đổi MathType SDK bản quyền. Khuyến nghị dùng Word Equation (OMML) để sửa trực tiếp trong Word.'}
                  </p>
                </div>
              </label>

              {(hasEquation3 || hasMathTypeOle) && (
                <label className="flex items-start gap-2 rounded-xl bg-amber-50/70 border border-amber-200 p-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={convertVerifiedLegacy}
                    onChange={(e) => setConvertVerifiedLegacy(e.target.checked)}
                    className="mt-0.5"
                  />
                  <div className="text-[11px] text-amber-950">
                    <strong>Microsoft Equation 3.0 cũ / công thức cũ:</strong> Chuyển các công thức cũ đã được giáo viên đối chiếu mã toán sang Word Equation (OMML) trên bản sao. Không kích hoạt Equation Editor 3.0 cũ; công thức chỉ có ảnh xem trước sẽ được giữ nguyên ảnh và báo rõ ở mục Chưa xử lý.
                  </div>
                </label>
              )}
            </div>

            {inventory && inventory.unprocessedDetails.length > 0 && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Chi tiết {inventory.unprocessedDetails.length} công thức chưa chuyển đổi / cần lưu ý:
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                  {inventory.unprocessedDetails.slice(0, 6).map((d, idx) => (
                    <li key={idx}>
                      <strong>{d.questionLabel}:</strong> {d.reason}
                      {d.rawSnippet ? ` (${d.rawSnippet})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {hasBlockingErrors && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 space-y-2">
              <div className="font-extrabold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Chặn xuất Đề học sinh chính thức vì còn {errorQuestions.length} câu lỗi và {latexErrors.length} lỗi công thức:
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                {errorQuestions.slice(0, 5).map((q) => (
                  <li key={q.id}>
                    Câu {q.originalNumber ?? q.number}: {q.aiMeta?.verification?.summary}
                  </li>
                ))}
              </ul>
              <label className="inline-flex items-center gap-2 font-bold text-rose-900 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={allowDraftExport}
                  onChange={(e) => setAllowDraftExport(e.target.checked)}
                />
                Cho phép tải bản nháp Word để tôi tự kiểm tra (chưa phải bản chính thức)
              </label>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs font-bold text-rose-700">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-bold text-emerald-700 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {successMsg}
            </div>
          )}

          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[11px] text-slate-600 flex items-start gap-2">
            <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>
              Tất cả hình vẽ (bảng biến thiên, đồ thị, hình học) đều được nhúng trực tiếp dạng PNG chất lượng in ≥300 ppi bên trong tệp <code className="font-mono">.docx</code>, mở và in được hoàn toàn khi không có mạng Internet.
            </span>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-2.5 bg-slate-50/50">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white border border-slate-200 hover:bg-slate-100 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={downloading || (hasBlockingErrors && !allowDraftExport)}
            onClick={handleDownload}
            className="btn-primary-gradient inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
          >
            {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {downloading ? 'Đang tạo tệp .docx...' : 'Tải tệp Word (.docx)'}
          </button>
        </div>
      </div>
    </div>
  );
};
