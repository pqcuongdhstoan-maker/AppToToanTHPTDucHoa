import React, { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ShieldCheck } from 'lucide-react';
import type { AuthSession, ParentReport } from '../../types';
import { apiFetch, formatVnDate, formatVnDateTime } from '../../lib/api';
import { FounderFooter } from '../common/FounderFooter';

interface ParentOverviewResponse {
  student: {
    id: string;
    code: string;
    fullName: string;
    className: string;
    parentName: string;
  };
  summary: {
    assignedCount: number;
    submittedCount: number;
    missingCount: number;
    averageScore: number | null;
  };
  publishedReport: ParentReport | null;
  results: {
    assignmentId: string;
    assignmentTitle: string;
    openAt: string;
    closeAt: string;
    status: string;
    submittedAt: string | null;
    score: number | null;
    maxScore: number;
    published: boolean;
    teacherFeedback: string;
  }[];
}

interface ParentPortalProps {
  session: AuthSession;
  onLogout: () => void;
}

export const ParentPortal: React.FC<ParentPortalProps> = ({ session, onLogout }) => {
  const [data, setData] = useState<ParentOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<ParentOverviewResponse>('/api/parent/overview')
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể tải báo cáo học tập của con.'))
      .finally(() => setLoading(false));
  }, []);

  const trendData = useMemo(() => {
    if (!data) return [];
    return data.results
      .filter((r) => r.published && typeof r.score === 'number')
      .map((r) => ({
        date: formatVnDate(r.submittedAt || r.openAt),
        title: r.assignmentTitle,
        score: Math.round(((r.score ?? 0) / (r.maxScore || 10)) * 1000) / 100,
      }));
  }, [data]);

  return (
    <div className="min-h-screen bg-[#f4f6fd] flex flex-col">
      <div className="rainbow-top-bar h-1 w-full" />
      <header className="bg-white border-b border-slate-100 px-4 sm:px-8 h-[72px] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3" data-icon3d-host="true">
          <div
            data-icon3d="box"
            className="brand-icon-gradient w-10 h-10 rounded-xl flex items-center justify-center text-white text-xl font-bold"
          >
            <span>∑</span>
          </div>
          <div>
            <div className="font-extrabold text-slate-900 leading-tight text-sm max-w-[260px]">HỆ THỐNG QUẢN LÝ LỚP HỌC &amp; ÔN LUYỆN TOÁN THPT</div>
            <div className="text-xs font-bold text-amber-600">
              Cổng Phụ huynh{session.mode === 'demo' ? ' (Dùng thử)' : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-sm font-bold text-slate-700">{session.displayName}</span>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-2xl bg-[#f3f5f9] hover:bg-[#e7ebf3] border border-slate-200 px-4 py-2 text-xs sm:text-sm font-extrabold text-slate-800 cursor-pointer"
          >
            Đăng xuất
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-8 space-y-6">
        {loading ? (
          <div className="rounded-[22px] bg-white p-10 text-center text-slate-400">
            Đang tải báo cáo kết quả học tập...
          </div>
        ) : error || !data ? (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 p-5 text-sm font-semibold text-rose-700">
            {error || 'Không có dữ liệu.'}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
                  Kết quả học tập em {data.student.fullName}
                </h1>
                <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
                <p className="text-sm text-slate-500 mt-2">
                  Lớp <strong>{data.student.className}</strong> · Mã HS:{' '}
                  <span className="font-mono">{data.student.code}</span>
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <ShieldCheck className="w-4 h-4" />
                Chỉ hiển thị dữ liệu riêng của gia đình &amp; đã được thầy Cường công bố
              </div>
            </div>

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="kpi-left-stripe rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
                <div className="text-xs font-semibold text-slate-500">Bài đã giao</div>
                <div className="mt-2 text-3xl font-extrabold text-[#3b4cca] tabular-nums">
                  {data.summary.assignedCount}
                </div>
              </div>
              <div className="kpi-left-stripe rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
                <div className="text-xs font-semibold text-slate-500">Đã nộp</div>
                <div className="mt-2 text-3xl font-extrabold text-emerald-600 tabular-nums">
                  {data.summary.submittedCount}
                </div>
              </div>
              <div className="kpi-left-stripe rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
                <div className="text-xs font-semibold text-slate-500">Còn thiếu</div>
                <div className="mt-2 text-3xl font-extrabold text-amber-600 tabular-nums">
                  {data.summary.missingCount}
                </div>
              </div>
              <div className="kpi-left-stripe rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
                <div className="text-xs font-semibold text-slate-500">Điểm TB (đã công bố)</div>
                <div className="mt-2 text-3xl font-extrabold text-[#3b4cca] tabular-nums">
                  {data.summary.averageScore !== null ? `${data.summary.averageScore}/10` : '—'}
                </div>
              </div>
            </div>

            {/* Published Teacher Report */}
            {data.publishedReport ? (
              <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-indigo-100 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-extrabold text-indigo-900">
                    Nhận xét mới nhất từ Thầy Cường
                  </h2>
                  <span className="text-xs text-slate-500 tabular-nums">
                    Công bố lúc {formatVnDateTime(data.publishedReport.publishedAt)}
                  </span>
                </div>
                <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {data.publishedReport.teacherComment || 'Học sinh đang tiến bộ tốt trong môn Toán.'}
                </p>
              </div>
            ) : (
              <div className="rounded-[22px] bg-white p-5 border border-slate-100 text-sm text-slate-500">
                Thầy Cường chưa công bố báo cáo nhận xét mới cho em {data.student.fullName}. Khi thầy bấm “Công bố riêng cho PH” trong mục Báo cáo phụ huynh, điểm và nhận xét sẽ xuất hiện tại đây.
              </div>
            )}

            {/* Published Score Trend Chart */}
            {trendData.length > 0 && (
              <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
                <h2 className="text-base font-extrabold text-slate-900 mb-3">
                  Biểu đồ xu hướng điểm số của con
                </h2>
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendData} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <YAxis domain={[0, 10]} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <Tooltip
                        labelFormatter={(v, payload) => payload?.[0]?.payload?.title || v}
                        formatter={(val: any) => [`${val}/10`, 'Điểm']}
                        contentStyle={{ borderRadius: 12, fontSize: 12 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="score"
                        stroke="#4f46e5"
                        strokeWidth={3}
                        dot={{ r: 5, fill: '#00a8cc' }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Results Table */}
            <div className="rounded-[22px] bg-white shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 overflow-hidden">
              <div className="p-5 border-b border-slate-100">
                <h2 className="text-base font-extrabold text-slate-900">Chi tiết các bài tập được giao</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[680px]">
                  <thead>
                    <tr className="bg-[#f8fafc] border-b border-slate-100 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                      <th className="py-3.5 px-5">BÀI TẬP</th>
                      <th className="py-3.5 px-5">TRẠNG THÁI</th>
                      <th className="py-3.5 px-5">ĐIỂM ĐÃ CÔNG BỐ</th>
                      <th className="py-3.5 px-5">THỜI ĐIỂM NỘP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {data.results.map((r) => (
                      <tr key={r.assignmentId}>
                        <td className="py-4 px-5">
                          <div className="font-bold text-slate-900">{r.assignmentTitle}</div>
                          {r.teacherFeedback && (
                            <div className="text-xs text-slate-500 mt-0.5">Nhận xét: {r.teacherFeedback}</div>
                          )}
                        </td>
                        <td className="py-4 px-5 text-xs font-bold">
                          <span className={r.status === 'Đã nộp' ? 'text-emerald-700' : 'text-amber-600'}>
                            {r.status}
                          </span>
                        </td>
                        <td className="py-4 px-5 font-extrabold text-indigo-700 tabular-nums">
                          {r.published && r.score !== null
                            ? `${r.score}/${r.maxScore}`
                            : r.status === 'Đã nộp'
                              ? 'Chờ thầy công bố'
                              : '—'}
                        </td>
                        <td className="py-4 px-5 text-xs text-slate-600 tabular-nums">
                          {formatVnDateTime(r.submittedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </main>
      <FounderFooter />
    </div>
  );
};
