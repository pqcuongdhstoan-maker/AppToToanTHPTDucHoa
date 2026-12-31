import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
  onSuccessRelogin: () => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  open,
  onClose,
  onSuccessRelogin,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  if (!open) return null;

  const clearFields = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowCurrent(false);
    setShowNew(false);
    setShowConfirm(false);
  };

  const handleClose = () => {
    if (submitting) return;
    if (successMsg) {
      clearFields();
      onSuccessRelogin();
      return;
    }
    clearFields();
    setError('');
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || successMsg) return;
    setError('');

    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('Vui lòng nhập đầy đủ cả 3 ô mật khẩu.');
      return;
    }
    if (newPassword.trim().length < 6 || newPassword.length > 32) {
      setError('Mật khẩu mới phải dài từ 6 đến 32 ký tự và không chỉ chứa khoảng trắng.');
      return;
    }
    if (newPassword !== newPassword.trim()) {
      setError('Mật khẩu mới không được bắt đầu hoặc kết thúc bằng khoảng trắng.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('Mật khẩu mới phải khác mật khẩu hiện tại.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Mật khẩu mới và ô nhập lại không khớp.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; requireRelogin?: boolean; message: string }>(
        '/api/student/change-password',
        {
          method: 'POST',
          body: JSON.stringify({
            currentPassword,
            newPassword,
            confirmPassword,
          }),
        },
      );
      clearFields();
      setSuccessMsg(
        res?.message || 'Đổi mật khẩu thành công. Em vui lòng đăng nhập lại bằng mật khẩu mới.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi mật khẩu lúc này.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-change-pw-title"
    >
      <div className="w-full max-w-md rounded-[26px] bg-white shadow-2xl overflow-hidden">
        <div className="rainbow-top-bar h-1 w-full" />
        <div className="p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 id="student-change-pw-title" className="text-lg font-extrabold text-slate-900">
                  Đổi mật khẩu
                </h3>
                <p className="text-xs text-slate-500">Bảo vệ tài khoản học sinh của em</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Đóng hộp thoại đổi mật khẩu"
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {successMsg ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-900 flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">{successMsg}</p>
                  <p className="text-xs text-emerald-800">
                    Các phiên đăng nhập cũ đã được vô hiệu hóa. Mật khẩu mới chỉ được mã hóa một chiều — giáo viên không thể xem được mật khẩu mới của em.
                  </p>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    clearFields();
                    onSuccessRelogin();
                  }}
                  className="btn-primary-gradient rounded-xl px-5 py-2.5 text-sm font-bold text-white cursor-pointer"
                >
                  Đăng nhập lại
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5" autoComplete="off">
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600">
                Chính sách: Dài từ <strong>6 đến 32 ký tự</strong> (có thể dùng số PIN hoặc chữ + số), không trùng mật khẩu cũ, không có khoảng trắng ở đầu/cuối.
              </div>

              {error && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1" htmlFor="cpw-current">
                  Mật khẩu hiện tại
                </label>
                <div className="relative">
                  <input
                    id="cpw-current"
                    type={showCurrent ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={submitting}
                    autoComplete="current-password"
                    placeholder="Nhập mật khẩu hoặc mã PIN hiện tại"
                    className="w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((v) => !v)}
                    aria-label={showCurrent ? 'Ẩn mật khẩu hiện tại' : 'Hiện mật khẩu hiện tại'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1" htmlFor="cpw-new">
                  Mật khẩu mới
                </label>
                <div className="relative">
                  <input
                    id="cpw-new"
                    type={showNew ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={submitting}
                    autoComplete="new-password"
                    placeholder="6–32 ký tự"
                    className="w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((v) => !v)}
                    aria-label={showNew ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1" htmlFor="cpw-confirm">
                  Nhập lại mật khẩu mới
                </label>
                <div className="relative">
                  <input
                    id="cpw-confirm"
                    type={showConfirm ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={submitting}
                    autoComplete="new-password"
                    placeholder="Nhập lại đúng mật khẩu mới"
                    className="w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={showConfirm ? 'Ẩn xác nhận mật khẩu' : 'Hiện xác nhận mật khẩu'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={submitting}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs sm:text-sm font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Cập nhật mật khẩu
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
