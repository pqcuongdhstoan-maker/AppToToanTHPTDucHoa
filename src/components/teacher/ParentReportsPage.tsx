import React, { useEffect, useMemo, useState } from 'react';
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
import { Check, Eye, Printer, Send, X } from 'lucide-react';
import type { Classroom } from '../../types';
import { apiFetch, formatVnDate, formatVnDateTime } from '../../lib/api';

interface ReportItem {
  assignmentId: string;
  assignmentTitle: string;
  openAt: string;
  submittedAt: string | null;
  score: number | null;
  maxScore: number;
  status: string;
  publishedToParent: boolean;
}

interface StudentReportCard {
  studentId: string;
  studentCode: string;
  studentName: string;
  className: string;
  parentName: string;
  parentUsername: string;
  assignedCount: number;
  submittedCount: number;
  missingCount: number;
  averageScore: number | null;
  items: ReportItem[];
  teacherComment: string;
  published: boolean;
  publishedAt: string | null;
}

export const ParentReportsPage: React.FC = () => {
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [reports, setReports] = useState<StudentReportCard[]>([]);
  const [classId, setClassId] = useState('all');
  const [studentId, setStudentId] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [previewCard, setPreviewCard] = useState<StudentReportCard | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (classId !== 'all') qs.set('classId', classId);
      if (studentId !== 'all') qs.set('studentId', studentId);
      if (fromDate) qs.set('fromDate', fromDate);
      if (toDate) qs.set('toDate', toDate);

      const [clsRes, repRes] = await Promise.all([
        apiFetch<{ classrooms: Classroom[] }>('/api/teacher/years-classes'),
        apiFetch<{ reports: StudentReportCard[] }>(`/api/teacher/reports?${qs.toString()}`),
      ]);
      setClassrooms(clsRes.classrooms);
      setReports(repRes.reports);
      const drafts: Record<string, string> = {};
      repRes.reports.forEach((r) => {
        drafts[r.studentId] = r.teacherComment || '';
      });
      setCommentDrafts(drafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải báo cáo phụ huynh.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [classId, studentId, fromDate, toDate]);

  const handleSaveReport = async (card: StudentReportCard, publish: boolean) => {
    setMessage('');
    setError('');
    try {
      await apiFetch('/api/teacher/reports/save', {
        method: 'POST',
        body: JSON.stringify({
          studentId: card.studentId,
          teacherComment: commentDrafts[card.studentId] ?? card.teacherComment,
          published: publish,
          fromDate,
          toDate,
        }),
      });
      setMessage(
        publish
          ? `Đã công bố báo cáo riêng cho phụ huynh em ${card.studentName} (${card.parentUsername}). Không gửi ra ngoài hệ thống.`
          : `Đã lưu nhận xét nháp cho em ${card.studentName}.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu báo cáo.');
    }
  };

  // Compute statistical chart datasets from current filtered reports
  const chartStats = useMemo(() => {
    const bins = [
      { range: '0 - 4', min: 0, max: 4, count: 0 },
      { range: '4 - 5', min: 4, max: 5, count: 0 },
      { range: '5 - 6.5', min: 5, max: 6.5, count: 0 },
      { range: '6.5 - 8', min: 6.5, max: 8, count: 0 },
      { range: '8 - 9', min: 8, max: 9, count: 0 },
      { range: '9 - 10', min: 9, max: 10.01, count: 0 },
    ];

    let totalSubmitted = 0;
    let totalMissing = 0;
    const trendMap = new Map<string, { label: string; sum: number; count: number; date: string }>();

    for (const r of reports) {
      totalSubmitted += r.submittedCount;
      totalMissing += r.missingCount;
      for (const item of r.items) {
        if (typeof item.score === 'number') {
          const norm10 = item.maxScore > 0 ? (item.score / item.maxScore) * 10 : item.score;
          const b = bins.find((x) => norm10 >= x.min && norm10 < x.max) || bins[bins.length - 1];
          b.count += 1;

          const existing = trendMap.get(item.assignmentId) || {
            label: item.assignmentTitle.slice(0, 20),
            sum: 0,
            count: 0,
            date: formatVnDate(item.openAt),
          };
          existing.sum += norm10;
          existing.count += 1;
          trendMap.set(item.assignmentId, existing);
        }
      }
    }

    const completionPie = [
      { name: 'Đã nộp', value: totalSubmitted, color: '#00a8cc' },
      { name: 'Còn thiếu', value: totalMissing, color: '#f59e0b' },
    ];

    const trendSeries = Array.from(trendMap.values()).map((t) => ({
      date: t.date,
      label: t.label,
      avgScore: Math.round((t.sum / t.count) * 100) / 100,
    }));

    return {
      scoreDistribution: bins.map(({ range, count }) => ({ range, count })),
      completionPie,
      trendSeries,
      totalSlots: totalSubmitted + totalMissing,
    };
  }, [reports]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl sm:text-[32px] font-extrabold text-[#111827] tracking-tight">
            Báo cáo phụ huynh
          </h1>
          <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
        </div>
      </div>

      {message && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-800 flex items-center gap-2 no-print">
          <Check className="w-4 h-4 shrink-0" />
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-semibold text-rose-700 no-print">
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <div className="rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
        <div>
          <label className="block text-xs font-bold text-slate-500 mb-1">Lớp học</label>
          <select
            value={classId}
            onChange={(e) => {
              setClassId(e.target.value);
              setStudentId('all');
            }}
            className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium"
          >
            <option value="all">Tất cả lớp</option>
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>
                Lớp {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-500 mb-1">Học sinh</label>
          <select
            value={studentId}
            onChange={(e) => setStudentId(e.target.value)}
            className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium"
          >
            <option value="all">Tất cả học sinh</option>
            {reports.map((r) => (
              <option key={r.studentId} value={r.studentId}>
                {r.studentName} ({r.studentCode})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-500 mb-1">Từ ngày</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-500 mb-1">Đến ngày</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
          />
        </div>
      </div>

      {/* Statistical Charts for Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 no-print">
        <div className="rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
          <h3 className="text-sm font-extrabold text-slate-900">Phổ điểm nhóm đang lọc</h3>
          <div className="h-[210px] mt-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartStats.scoreDistribution} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="range" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                <Bar dataKey="count" name="Số bài" fill="#4f46e5" radius={[7, 7, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
          <h3 className="text-sm font-extrabold text-slate-900">Tỷ lệ hoàn thành bài tập</h3>
          <div className="h-[210px] mt-3">
            {chartStats.totalSlots === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                Chưa có dữ liệu
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={chartStats.completionPie}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="46%"
                    innerRadius={45}
                    outerRadius={70}
                    paddingAngle={2}
                  >
                    {chartStats.completionPie.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
          <h3 className="text-sm font-extrabold text-slate-900">Xu hướng điểm số theo thời gian</h3>
          <div className="h-[210px] mt-3">
            {chartStats.trendSeries.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                Chưa có bài chấm điểm trong khoảng ngày
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartStats.trendSeries} margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 10]} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                  <Line
                    type="monotone"
                    dataKey="avgScore"
                    name="Điểm TB"
                    stroke="#00a8cc"
                    strokeWidth={3}
                    dot={{ r: 4, fill: '#4f46e5' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Student Report Cards List */}
      <div className="space-y-4 no-print">
        {loading ? (
          <div className="rounded-[22px] bg-white p-10 text-center text-slate-400">Đang tổng hợp báo cáo...</div>
        ) : reports.length === 0 ? (
          <div className="rounded-[22px] bg-white p-10 text-center text-slate-400">
            Không có học sinh nào trong bộ lọc.
          </div>
        ) : (
          reports.slice(0, 50).map((card) => (
            <div
              key={card.studentId}
              className="rounded-[22px] bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-900">{card.studentName}</h3>
                    <span className="font-mono text-xs text-slate-500">{card.studentCode}</span>
                    <span className="text-xs font-bold text-indigo-700">· Lớp {card.className}</span>
                    {card.published && (
                      <span className="text-xs font-bold text-emerald-700">· Đã công bố cho PH</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Phụ huynh: {card.parentName} (tài khoản <span className="font-mono">{card.parentUsername}</span>)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-center">
                  <div>
                    <div className="text-xs text-slate-500">Đã giao</div>
                    <div className="text-lg font-extrabold text-slate-900 tabular-nums">{card.assignedCount}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Đã nộp</div>
                    <div className="text-lg font-extrabold text-emerald-600 tabular-nums">{card.submittedCount}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Còn thiếu</div>
                    <div className="text-lg font-extrabold text-amber-600 tabular-nums">{card.missingCount}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Điểm TB</div>
                    <div className="text-lg font-extrabold text-indigo-700 tabular-nums">
                      {card.averageScore !== null ? `${card.averageScore}/10` : '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Per-assignment table */}
              {card.items.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-slate-100">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3">Đợt bài tập</th>
                        <th className="py-2.5 px-3">Trạng thái</th>
                        <th className="py-2.5 px-3">Điểm</th>
                        <th className="py-2.5 px-3">Thời điểm nộp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {card.items.map((it) => (
                        <tr key={it.assignmentId}>
                          <td className="py-2.5 px-3 font-semibold text-slate-800">{it.assignmentTitle}</td>
                          <td className="py-2.5 px-3">
                            <span
                              className={
                                it.status === 'Đã nộp'
                                  ? 'font-bold text-emerald-700'
                                  : 'font-semibold text-amber-600'
                              }
                            >
                              {it.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-bold text-indigo-700 tabular-nums">
                            {it.score !== null ? `${it.score}/${it.maxScore}` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 tabular-nums">
                            {formatVnDateTime(it.submittedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Teacher Comment & Actions */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-bold text-slate-600 mb-1">Nhận xét của Thầy Cường</label>
                  <textarea
                    rows={2}
                    value={commentDrafts[card.studentId] ?? ''}
                    onChange={(e) =>
                      setCommentDrafts((prev) => ({ ...prev, [card.studentId]: e.target.value }))
                    }
                    placeholder="Nhập nhận xét tiến bộ, điểm cần cải thiện cho phụ huynh..."
                    className="w-full rounded-xl border border-slate-200 p-2.5 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewCard({ ...card, teacherComment: commentDrafts[card.studentId] ?? '' })}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-3.5 py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                    Xem trước / In PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveReport(card, true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] px-4 py-2.5 text-xs font-bold text-white cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    Công bố riêng cho PH
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Printable Preview Modal */}
      {previewCard && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-[24px] bg-white shadow-2xl">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between no-print">
              <h3 className="font-extrabold text-slate-900">Xem trước phiếu báo cáo học tập</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl btn-primary-gradient px-4 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  In / Lưu PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewCard(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-8 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-200 pb-4">
                <div>
                  <div className="text-xs font-extrabold uppercase tracking-wider text-indigo-700">
                    HỆ THỐNG QUẢN LÝ LỚP HỌC &amp; ÔN LUYỆN TOÁN THPT
                  </div>
                  <h2 className="text-2xl font-extrabold text-slate-900 mt-1">
                    PHIẾU BÁO CÁO KẾT QUẢ HỌC TẬP
                  </h2>
                </div>
                <div className="text-right text-xs text-slate-500">
                  <div>Ngày lập: {formatVnDate(new Date().toISOString())}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm bg-slate-50 p-4 rounded-2xl">
                <div>
                  Học sinh: <strong>{previewCard.studentName}</strong>
                </div>
                <div>
                  Mã HS: <strong className="font-mono">{previewCard.studentCode}</strong>
                </div>
                <div>
                  Lớp: <strong>{previewCard.className}</strong>
                </div>
                <div>
                  Phụ huynh: <strong>{previewCard.parentName}</strong>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-3 text-center">
                <div className="p-3 rounded-xl border border-slate-200">
                  <div className="text-xs text-slate-500">Bài đã giao</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1">{previewCard.assignedCount}</div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200">
                  <div className="text-xs text-slate-500">Đã nộp</div>
                  <div className="text-xl font-extrabold text-emerald-600 mt-1">{previewCard.submittedCount}</div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200">
                  <div className="text-xs text-slate-500">Còn thiếu</div>
                  <div className="text-xl font-extrabold text-amber-600 mt-1">{previewCard.missingCount}</div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200">
                  <div className="text-xs text-slate-500">Điểm TB</div>
                  <div className="text-xl font-extrabold text-indigo-700 mt-1">
                    {previewCard.averageScore !== null ? `${previewCard.averageScore}/10` : '—'}
                  </div>
                </div>
              </div>

              <table className="w-full text-left text-xs border border-slate-200">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="p-2.5 border-b">Bài tập / Đề kiểm tra</th>
                    <th className="p-2.5 border-b">Trạng thái</th>
                    <th className="p-2.5 border-b">Điểm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {previewCard.items.map((it) => (
                    <tr key={it.assignmentId}>
                      <td className="p-2.5 font-semibold">{it.assignmentTitle}</td>
                      <td className="p-2.5">{it.status}</td>
                      <td className="p-2.5 font-bold">
                        {it.score !== null ? `${it.score}/${it.maxScore}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="rounded-xl border border-slate-200 p-4">
                <div className="text-xs font-extrabold uppercase text-slate-500 mb-1">Nhận xét của giáo viên</div>
                <p className="text-sm text-slate-800 whitespace-pre-wrap">
                  {previewCard.teacherComment || 'Học sinh có ý thức học tập tốt, cần duy trì hoàn thành bài tập đúng hạn.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
