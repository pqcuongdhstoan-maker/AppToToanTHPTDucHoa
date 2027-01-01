import React, { useEffect, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, ShieldCheck, FlaskConical, UserCheck, Users, GraduationCap, X } from 'lucide-react';
import type { AuthSession, Role } from '../types';
import { apiFetch, setAuthToken } from '../lib/api';
import { FounderFooter } from './common/FounderFooter';

interface LoginPageProps {
  onLoginSuccess: (session: AuthSession) => void;
}

interface SystemStatus {
  ownerClaimed: boolean;
  demoEnabled: boolean;
  ownerEmailHint: string;
  aiConfigured: boolean;
  ephemeralStorage?: boolean;
  sessionSecretConfigured?: boolean;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [sysStatus, setSysStatus] = useState<SystemStatus>({
    ownerClaimed: true,
    demoEnabled: true,
    ownerEmailHint: 'pq******@gmail.com',
    aiConfigured: false,
  });

  const [showDemoModal, setShowDemoModal] = useState(false);
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [claimEmail, setClaimEmail] = useState('');
  const [claimUser, setClaimUser] = useState('thaycuong');
  const [claimDisplay, setClaimDisplay] = useState('Thầy Cường');
  const [claimPass, setClaimPass] = useState('');
  const [claimError, setClaimError] = useState('');
  const [claimLoading, setClaimLoading] = useState(false);

  useEffect(() => {
    apiFetch<SystemStatus>('/api/system/status')
      .then((res) => setSysStatus(res))
      .catch(() => {});
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const session = await apiFetch<AuthSession>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), secret: secret.trim() }),
      });
      setAuthToken(session.token);
      onLoginSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập không thành công.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (role: Role) => {
    setError('');
    setLoading(true);
    try {
      const session = await apiFetch<AuthSession>('/api/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ role }),
      });
      setAuthToken(session.token);
      setShowDemoModal(false);
      onLoginSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mở chế độ dùng thử.');
    } finally {
      setLoading(false);
    }
  };

  const handleOwnerClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaimError('');
    setClaimLoading(true);
    try {
      const session = await apiFetch<AuthSession>('/api/auth/claim-owner', {
        method: 'POST',
        body: JSON.stringify({
          email: claimEmail.trim(),
          username: claimUser.trim(),
          displayName: claimDisplay.trim(),
          password: claimPass,
        }),
      });
      setAuthToken(session.token);
      setShowClaimModal(false);
      onLoginSuccess(session);
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Xác minh chủ ứng dụng thất bại.');
    } finally {
      setClaimLoading(false);
    }
  };

  return (
    <div className="login-bg-gradient relative min-h-screen w-full overflow-x-hidden flex flex-col">
      <div className="flex-1 flex flex-col items-center justify-center px-4 pt-8 pb-6 w-full">
      {/* Subtle decorative math formulas in 4 corners matching reference screenshot */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute top-10 left-8 sm:left-16 text-white/[0.11] font-serif font-bold text-4xl sm:text-6xl tracking-tight rotate-[2deg]"
      >
        ∫ f(x)dx
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute top-24 right-8 sm:right-20 text-white/[0.10] font-serif font-bold text-3xl sm:text-5xl tracking-tight rotate-[2deg]"
      >
        sin²x + cos²x = 1
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute bottom-12 left-10 sm:left-24 text-white/[0.10] font-serif font-bold text-3xl sm:text-5xl"
      >
        πr²
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute bottom-12 right-8 sm:right-20 text-white/[0.11] font-serif font-bold text-3xl sm:text-6xl"
      >
        y = ax² + bx + c
      </div>

      {/* Centered Off-White Login Card (max-w 735px, rounded 40px) */}
      <div className="relative z-10 w-full max-w-[735px] bg-[#fbfcff] rounded-[32px] sm:rounded-[40px] shadow-[0_28px_70px_rgba(7,15,48,0.45)] overflow-hidden">
        {/* Thin top rainbow accent strip */}
        <div className="rainbow-top-bar h-[5px] w-full" />

        <div className="px-6 py-8 sm:px-12 sm:py-11">
          {/* Header with ∑ Logo + Titles */}
          <div className="flex items-center gap-5 sm:gap-6" data-icon3d-host="true">
            <div className="relative shrink-0">
              <div className="absolute -inset-2 rounded-[26px] border border-dashed border-indigo-300/60 rotate-[-6deg]" />
              <div
                data-icon3d="box"
                className="brand-icon-gradient relative w-[70px] h-[70px] sm:w-[82px] sm:h-[82px] rounded-[22px] shadow-lg shadow-indigo-500/25 flex items-center justify-center"
              >
                <span className="text-white text-4xl sm:text-[42px] font-semibold leading-none select-none">
                  ∑
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.12em] text-[#4338ca]">
                HỆ THỐNG HỌC TẬP THÔNG MINH
              </p>
              <h1 className="mt-1 text-xl sm:text-[28px] font-extrabold text-[#111827] leading-tight tracking-tight">
                HỆ THỐNG QUẢN LÝ LỚP HỌC &amp; ÔN LUYỆN TOÁN THPT
              </h1>
              <p className="mt-1 text-sm sm:text-base text-slate-500 font-medium">
                Lớp 10 · 11 · 12 — Học chắc, hiểu sâu
              </p>
            </div>
          </div>

          {/* 3 Rounded Subject Labels */}
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef2ff] px-4 py-1.5 text-sm font-bold text-[#3730a3]">
              <span>∑</span> Toán 10
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef2ff] px-4 py-1.5 text-sm font-bold text-[#3730a3]">
              <span>π</span> Toán 11
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef2ff] px-4 py-1.5 text-sm font-bold text-[#3730a3]">
              <span>∫</span> Toán 12
            </span>
          </div>

          {/* Login Form */}
          <form onSubmit={handleLogin} className="mt-7 space-y-5">
            <div>
              <label htmlFor="login-username" className="block text-sm sm:text-base font-bold text-slate-800 mb-2">
                Tài khoản
              </label>
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Tài khoản giáo viên / học sinh / phụ huynh"
                className="w-full h-14 px-5 rounded-2xl border border-slate-200 bg-white text-slate-900 text-base placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition"
                required
              />
            </div>

            <div>
              <label htmlFor="login-secret" className="block text-sm sm:text-base font-bold text-slate-800 mb-2">
                Mật khẩu / PIN
              </label>
              <div className="relative">
                <input
                  id="login-secret"
                  type={showSecret ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="Nhập mật khẩu hoặc PIN"
                  className="w-full h-14 pl-5 pr-12 rounded-2xl border border-slate-200 bg-white text-slate-900 text-base placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  aria-label={showSecret ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                >
                  {showSecret ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn-primary-gradient w-full h-14 rounded-2xl text-white font-extrabold text-base sm:text-lg tracking-wider shadow-lg shadow-indigo-600/25 active:scale-[0.99] transition disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'ĐANG KIỂM TRA...' : 'ĐĂNG NHẬP'}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-500">
            Giáo viên, học sinh và phụ huynh dùng tài khoản do quản trị viên / giáo viên cấp.
          </p>
        </div>
      </div>

      {/* Subtle Bottom Action Strip: "Dùng thử" (preview only) & Owner first-run verification */}
      <div className="relative z-10 mt-5 flex flex-wrap items-center justify-center gap-3">
        {sysStatus.demoEnabled && (
          <button
            type="button"
            onClick={() => setShowDemoModal(true)}
            className="inline-flex items-center gap-2 rounded-full bg-white/12 hover:bg-white/20 backdrop-blur-md border border-white/20 px-4 py-2 text-xs sm:text-sm font-semibold text-white transition cursor-pointer"
          >
            <FlaskConical className="w-4 h-4 text-cyan-300" />
            Dùng thử
          </button>
        )}

        {!sysStatus.ownerClaimed && (
          <button
            type="button"
            onClick={() => setShowClaimModal(true)}
            className="inline-flex items-center gap-2 rounded-full bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/40 px-4 py-2 text-xs sm:text-sm font-semibold text-amber-100 transition cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-amber-300" />
            Thiết lập tài khoản giáo viên chủ ứng dụng
          </button>
        )}
      </div>

      {sysStatus.ephemeralStorage && (
        <div className="relative z-10 mt-4 max-w-xl w-full rounded-2xl bg-amber-950/55 backdrop-blur-md border border-amber-300/40 px-4 py-3 text-xs text-amber-100 flex items-start gap-2.5 leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div>
            <strong>Lưu ý lưu trữ tạm (Vercel):</strong> Chế độ <strong>Dùng thử</strong> hoạt động ngay, nhưng dữ liệu thật (lớp, học sinh, đề, PDF, bài nộp) sẽ bị mất khi máy chủ khởi động lại. Để dùng lâu dài, hãy triển khai backend có ổ đĩa bền (Railway/Render/Fly.io) theo hướng dẫn trong <code className="font-mono text-amber-200">AI_INSTRUCTIONS.md</code>.
            {sysStatus.sessionSecretConfigured === false && (
              <span> Ngoài ra, hãy thêm biến môi trường <code className="font-mono text-amber-200">SESSION_SECRET</code> trên Vercel để tránh bị đăng xuất giữa chừng.</span>
            )}
          </div>
        </div>
      )}

      </div>

      <div className="relative z-10 w-full mt-auto">
        <FounderFooter className="!mt-0" />
      </div>

      {/* Demo 3-Role Switcher Modal */}
      {showDemoModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[28px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <div className="p-6 sm:p-7">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-extrabold text-slate-900">Chế độ Dùng thử (Dữ liệu giả tách biệt)</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Chọn vai trò để trải nghiệm ngay với lớp 12A2 (45 học sinh giả, 3 đề, 3 đợt giao = 91 bài chờ nộp).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDemoModal(false)}
                  className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="mt-5 space-y-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoLogin('teacher')}
                  className="w-full flex items-center gap-4 p-4 rounded-2xl border border-indigo-100 bg-indigo-50/50 hover:bg-indigo-50 text-left transition cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-xl btn-primary-gradient text-white flex items-center justify-center shrink-0">
                    <UserCheck className="w-6 h-6" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900">Vai Giáo viên — Thầy Cường</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Quản lý 7 mục, tạo đề (AI / Thủ công / PDF), giao bài, chấm bài &amp; công bố báo cáo.
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoLogin('student')}
                  className="w-full flex items-center gap-4 p-4 rounded-2xl border border-cyan-100 bg-cyan-50/50 hover:bg-cyan-50 text-left transition cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-xl bg-[#00a8cc] text-white flex items-center justify-center shrink-0">
                    <GraduationCap className="w-6 h-6" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900">Vai Học sinh — Nguyễn Minh Khang (12A2)</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Mã TC12A2-0001 · Có sẵn đợt “Bài thử 2 câu” để làm và nộp lấy điểm 10/10 ngay.
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoLogin('parent')}
                  className="w-full flex items-center gap-4 p-4 rounded-2xl border border-amber-100 bg-amber-50/50 hover:bg-amber-50 text-left transition cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                    <Users className="w-6 h-6" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900">Vai Phụ huynh — Nguyễn Văn Minh (PH em Khang)</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Tài khoản ph.tc12a2-0001 · Đối chiếu trực tiếp kết quả đã công bố của em Khang.
                    </div>
                  </div>
                </button>
              </div>

              <p className="mt-4 text-xs text-slate-400">
                Dữ liệu dùng thử tách biệt hoàn toàn với dữ liệu thật và có thể tắt trong mục Tài khoản của giáo viên.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Owner First-Run Verification Modal */}
      {showClaimModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[28px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <form onSubmit={handleOwnerClaim} className="p-6 sm:p-7 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">Xác minh chủ ứng dụng</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Chỉ chạy một lần duy nhất để tạo tài khoản giáo viên thật (khớp email {sysStatus.ownerEmailHint}).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowClaimModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Email chủ ứng dụng</label>
                <input
                  type="email"
                  required
                  value={claimEmail}
                  onChange={(e) => setClaimEmail(e.target.value)}
                  placeholder="Nhập email chủ sở hữu đã đăng ký"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Tên đăng nhập</label>
                  <input
                    type="text"
                    required
                    value={claimUser}
                    onChange={(e) => setClaimUser(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Tên hiển thị</label>
                  <input
                    type="text"
                    required
                    value={claimDisplay}
                    onChange={(e) => setClaimDisplay(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Mật khẩu giáo viên (≥ 6 ký tự)</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={claimPass}
                  onChange={(e) => setClaimPass(e.target.value)}
                  placeholder="Đặt mật khẩu mạnh cho giáo viên"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>

              {claimError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-medium text-rose-700">
                  {claimError}
                </div>
              )}

              <button
                type="submit"
                disabled={claimLoading}
                className="btn-primary-gradient w-full h-11 rounded-xl text-white font-bold text-sm cursor-pointer disabled:opacity-60"
              >
                {claimLoading ? 'Đang thiết lập...' : 'Xác minh & Tạo tài khoản giáo viên'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
