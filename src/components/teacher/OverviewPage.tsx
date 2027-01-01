import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, Send, Bot, FileText, FileUp, PenTool, RotateCcw, X } from 'lucide-react';
import type { DashboardStats, WorkspaceMode } from '../../types';

interface OverviewPageProps {
  stats: DashboardStats | null;
  mode: WorkspaceMode;
  canCreateExam?: boolean;
  canUseAi?: boolean;
  canAssign?: boolean;
  onCreateExam: (kind: 'ai' | 'manual' | 'pdf' | 'word') => void;
  onGoAssign: () => void;
  onResetDemo?: () => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  stats,
  mode,
  canCreateExam = true,
  canUseAi = true,
  canAssign = true,
  onCreateExam,
  onGoAssign,
  onResetDemo,
}) => {
  const [showCreatePicker, setShowCreatePicker] = useState(false);

  const s = stats || {
    classCount: 0,
    studentCount: 0,
    examCount: 0,
    assignmentCount: 0,
    submissionCount: 0,
    averageScore: 0,
    pendingCount: 0,
    examsByGrade: { 10: 0, 11: 0, 12: 0 },
    scoreDistribution: [],
    completionBreakdown: [],
    scoreTrend: [],
  };

  const totalCompletionSlots = s.completionBreakdown.reduce((acc, item) => acc + item.value, 0);

  return (
    <div className="space-y-7">
      {/* Page Title & Primary Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[32px] font-extrabold text-[#16261b] tracking-tight">Tổng quan</h1>
          <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#4d6b2d] to-[#86a856]" />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {mode === 'demo' && onResetDemo && (
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex items-center gap-2 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4 text-slate-500" />
              Đặt lại dữ liệu thử
            </button>
          )}
          {(canCreateExam || canUseAi) && (
            <button
              type="button"
              onClick={() => setShowCreatePicker(true)}
              className="btn-primary-gradient inline-flex items-center gap-2 rounded-2xl px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-[#3c5422]/20 transition cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-5 h-5" />
              Tạo đề mới
            </button>
          )}
          {canAssign && (
            <button
              type="button"
              onClick={onGoAssign}
              className="inline-flex items-center gap-2 rounded-2xl bg-[#3f6d52] hover:bg-[#315642] px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-[#254731]/20 transition cursor-pointer whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              Giao bài
            </button>
          )}
        </div>
      </div>

      {/* Top Row: 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="kpi-left-stripe rounded-[22px] bg-white px-6 py-5 shadow-[0_6px_24px_rgba(22,43,31,0.05)] border border-[#dce5d8]">
          <div className="text-sm font-medium text-[#546858]">Lớp học</div>
          <div className="mt-3 text-4xl font-extrabold text-[#365324] tabular-nums">{s.classCount}</div>
        </div>
        <div className="kpi-left-stripe rounded-[22px] bg-white px-6 py-5 shadow-[0_6px_24px_rgba(22,43,31,0.05)] border border-[#dce5d8]">
          <div className="text-sm font-medium text-[#546858]">Học sinh</div>
          <div className="mt-3 text-4xl font-extrabold text-[#365324] tabular-nums">{s.studentCount}</div>
        </div>
        <div className="kpi-left-stripe rounded-[22px] bg-white px-6 py-5 shadow-[0_6px_24px_rgba(22,43,31,0.05)] border border-[#dce5d8]">
          <div className="text-sm font-medium text-[#546858]">Đề bài</div>
          <div className="mt-3 text-4xl font-extrabold text-[#365324] tabular-nums">{s.examCount}</div>
        </div>
        <div className="kpi-left-stripe rounded-[22px] bg-white px-6 py-5 shadow-[0_6px_24px_rgba(22,43,31,0.05)] border border-[#dce5d8]">
          <div className="text-sm font-medium text-[#546858]">Đợt giao bài</div>
          <div className="mt-3 text-4xl font-extrabold text-[#365324] tabular-nums">{s.assignmentCount}</div>
        </div>
      </div>

      {/* Second Row: 3 KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="kpi-left-stripe rounded-[22px] bg-white px-6 py-5 shadow-[0_6px_24px_rgba(22,43,31,0.05)] border border-[#dce5d8]">
          <div className="text-sm font-medium text-[#546858]">Lượt nộp bài</div>
          <div className="mt-3 text-4xl font-extrabold text-[#365324] tabular-nums">{s.submissionCount}</div>
        </div>
        <div className="kpi-left-stripe rounded-[22px] bg-white px-6 py-5 shadow-[0_6px_24px_rgba(22,43,31,0.05)] border border-[#dce5d8]">
          <div className="text-sm font-medium text-[#546858]">Điểm trung bình</div>
          <div className="mt-3 text-4xl font-extrabold text-[#365324] tabular-nums">{s.averageScore}</div>
          <div className="mt-1.5 text-xs font-medium text-[#546858]">trên thang 10</div>
        </div>
        <div className="kpi-left-stripe rounded-[22px] bg-white px-6 py-5 shadow-[0_6px_24px_rgba(22,43,31,0.05)] border border-[#dce5d8]">
          <div className="text-sm font-medium text-[#546858]">Bài chờ nộp</div>
          <div className="mt-3 text-4xl font-extrabold text-[#365324] tabular-nums">{s.pendingCount}</div>
          <div className="mt-1.5 text-xs font-medium text-[#546858]">học sinh chưa nộp</div>
        </div>
      </div>

      {/* Số đề theo khối */}
      <div>
        <h2 className="text-xl font-extrabold text-[#16261b] mb-4">Số đề theo khối</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
          {([10, 11, 12] as const).map((grade) => (
            <div
              key={grade}
              className="rounded-[22px] bg-white px-6 py-5 shadow-[0_6px_24px_rgba(22,43,31,0.05)] border border-[#dce5d8] flex items-center justify-between"
            >
              <div>
                <div className="text-3xl sm:text-4xl font-extrabold text-[#365324] tabular-nums">{grade}</div>
                <div className="mt-1 text-sm font-semibold text-[#546858]">Khối lớp {grade}</div>
              </div>
              <div className="text-right">
                <div className="text-2xl font-extrabold text-[#16261b] tabular-nums">
                  {s.examsByGrade[grade] ?? 0}
                </div>
                <div className="text-xs text-[#546858]">đề đã tạo</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Statistical Charts Section */}
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-extrabold text-[#111827]">Biểu đồ thống kê học tập</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Số liệu tự động tổng hợp từ bài nộp thực tế của học sinh trong hệ thống.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Chart 1: Phổ điểm */}
          <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
            <h3 className="text-base font-extrabold text-slate-900">Phổ điểm (thang 10)</h3>
            <p className="text-xs text-slate-500 mt-0.5 mb-4">Phân bố số lượng bài nộp theo khoảng điểm</p>
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={s.scoreDistribution} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#dde6d8" vertical={false} />
                  <XAxis dataKey="range" tick={{ fontSize: 11, fill: '#546858' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#546858' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val: any) => [`${val} bài`, 'Số lượt']}
                    contentStyle={{ borderRadius: 12, border: '1px solid #d5e0d0', fontSize: 12 }}
                  />
                  <Bar dataKey="count" fill="#5c7c34" radius={[8, 8, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: Tỷ lệ hoàn thành bài tập */}
          <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
            <h3 className="text-base font-extrabold text-slate-900">Tỷ lệ hoàn thành bài tập</h3>
            <p className="text-xs text-slate-500 mt-0.5 mb-4">
              Tổng cộng {totalCompletionSlots} lượt giao bài cho học sinh
            </p>
            <div className="h-[240px] w-full">
              {totalCompletionSlots === 0 ? (
                <div className="h-full flex items-center justify-center text-sm text-slate-400">
                  Chưa có lượt giao bài nào
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={s.completionBreakdown}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="46%"
                      innerRadius={52}
                      outerRadius={80}
                      paddingAngle={2}
                    >
                      {s.completionBreakdown.map((entry, idx) => {
                        const olivePalette =
                          entry.name === 'Đã nộp bài'
                            ? '#4d6b2d'
                            : entry.name === 'Đang làm'
                              ? '#b5943c'
                              : '#d6e2cf';
                        return <Cell key={idx} fill={olivePalette} />;
                      })}
                    </Pie>
                    <Tooltip
                      formatter={(val: any, name: any) => [
                        `${val} lượt (${Math.round((Number(val) / totalCompletionSlots) * 100)}%)`,
                        name,
                      ]}
                      contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Chart 3: Xu hướng điểm số theo thời gian */}
          <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
            <h3 className="text-base font-extrabold text-slate-900">Xu hướng điểm số theo đợt</h3>
            <p className="text-xs text-slate-500 mt-0.5 mb-4">Điểm trung bình quy đổi thang 10 qua các đợt giao</p>
            <div className="h-[240px] w-full">
              {s.scoreTrend.length === 0 ? (
                <div className="h-full flex items-center justify-center text-sm text-slate-400">
                  Chưa có dữ liệu điểm theo thời gian
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={s.scoreTrend} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#dde6d8" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#546858' }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 10]} tick={{ fontSize: 11, fill: '#546858' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      labelFormatter={(v, payload) => payload?.[0]?.payload?.label || v}
                      formatter={(val: any) => [`${val} / 10`, 'Điểm TB']}
                      contentStyle={{ borderRadius: 12, border: '1px solid #d5e0d0', fontSize: 12 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="avgScore"
                      stroke="#4f6e2d"
                      strokeWidth={3}
                      dot={{ r: 5, fill: '#264732', strokeWidth: 2, stroke: '#ffffff' }}
                      activeDot={{ r: 7 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Modal picker for "+ Tạo đề mới" opening the 3 exam creation methods */}
      {showCreatePicker && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <div className="p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-xl font-extrabold text-slate-900">Chọn cách tạo đề Toán</h3>
                  <p className="text-sm text-slate-500 mt-1">
                    Hỗ trợ trắc nghiệm A-D, Đúng/Sai a-d, trả lời ngắn và tự luận.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreatePicker(false)}
                  className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="mt-5 space-y-3">
                {canUseAi && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreatePicker(false);
                      onCreateExam('ai');
                    }}
                    className="w-full flex items-center gap-4 p-4 rounded-2xl border border-cyan-100 bg-cyan-50/50 hover:bg-cyan-50 text-left transition cursor-pointer"
                  >
                    <div data-icon3d="box" className="w-12 h-12 rounded-xl bg-[#3f6d52] text-white flex items-center justify-center shrink-0">
                      <Bot className="w-6 h-6" />
                    </div>
                    <div>
                      <div className="font-bold text-slate-900">🤖 Tạo đề bằng AI (Công cụ độc lập cho Giáo viên)</div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        Soạn bằng Gemini hoặc sao chép yêu cầu / dán đề AI, duyệt đáp án trước khi lưu.
                      </div>
                    </div>
                  </button>
                )}

                {canCreateExam && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCreatePicker(false);
                        onCreateExam('manual');
                      }}
                      className="w-full flex items-center gap-4 p-4 rounded-2xl border border-indigo-100 bg-indigo-50/50 hover:bg-indigo-50 text-left transition cursor-pointer"
                    >
                      <div data-icon3d="box" className="w-12 h-12 rounded-xl btn-primary-gradient text-white flex items-center justify-center shrink-0">
                        <PenTool className="w-6 h-6" />
                      </div>
                      <div>
                        <div className="font-bold text-slate-900">+ Tạo đề thủ công (Bàn phím Toán MathLive &amp; KaTeX)</div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Gõ công thức trực quan, chèn hình minh họa, cấu hình điểm từng câu/ý.
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowCreatePicker(false);
                        onCreateExam('word');
                      }}
                      className="w-full flex items-center gap-4 p-4 rounded-2xl border border-emerald-100 bg-emerald-50/50 hover:bg-emerald-50 text-left transition cursor-pointer"
                    >
                      <div data-icon3d="box" className="w-12 h-12 rounded-xl bg-[#16a34a] text-white flex items-center justify-center shrink-0">
                        <FileText className="w-6 h-6" />
                      </div>
                      <div>
                        <div className="font-bold text-slate-900">Nạp đề từ Word (.docx · Không cần AI)</div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Tự đọc đề &amp; bảng đáp án 4 phần, giữ nguyên hình gốc và công thức MathType/OMML.
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowCreatePicker(false);
                        onCreateExam('pdf');
                      }}
                      className="w-full flex items-center gap-4 p-4 rounded-2xl border border-rose-100 bg-rose-50/50 hover:bg-rose-50 text-left transition cursor-pointer"
                    >
                      <div data-icon3d="box" className="w-12 h-12 rounded-xl bg-[#e63956] text-white flex items-center justify-center shrink-0">
                        <FileUp className="w-6 h-6" />
                      </div>
                      <div>
                        <div className="font-bold text-slate-900">Nạp đề từ file PDF (Giữ nguyên bản gốc)</div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Xem toàn bộ trang bằng PDF.js, che/loại hẳn vùng đáp án tạo Bản học sinh riêng.
                        </div>
                      </div>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
