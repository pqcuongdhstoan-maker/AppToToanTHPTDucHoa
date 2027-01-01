import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react';
import {
  TEACHER_PERMISSION_META,
  TEACHER_PERMISSIONS,
  type StaffTeacherAccount,
  type TeacherPermission,
} from '../../types';
import { apiFetch, formatVnDateTime } from '../../lib/api';

const DEFAULT_NEW_PERMISSIONS: TeacherPermission[] = [...TEACHER_PERMISSIONS];

function generateRandomPassword(length = 10): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

const PERM_LABEL: Record<TeacherPermission, string> = TEACHER_PERMISSION_META.reduce(
  (acc, item) => {
    acc[item.id] = item.label;
    return acc;
  },
  {} as Record<TeacherPermission, string>,
);

export const TeachersPage: React.FC = () => {
  const [teachers, setTeachers] = useState<StaffTeacherAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [issuedNotice, setIssuedNotice] = useState<{
    title: string;
    username: string;
    password: string;
  } | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  // Create / Edit modal
  const [formModal, setFormModal] = useState<{ open: boolean; editing: StaffTeacherAccount | null }>({
    open: false,
    editing: null,
  });
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [permissions, setPermissions] = useState<TeacherPermission[]>(DEFAULT_NEW_PERMISSIONS);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState('');

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<StaffTeacherAccount | null>(null);
  const [resetPass, setResetPass] = useState('');
  const [showResetPass, setShowResetPass] = useState(false);

  // Delete confirm modal
  const [deleteTarget, setDeleteTarget] = useState<StaffTeacherAccount | null>(null);

  const loadTeachers = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ teachers: StaffTeacherAccount[] }>('/api/admin/teachers');
      setTeachers(res.teachers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách giáo viên.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTeachers();
  }, []);

  const openCreate = () => {
    setUsername('');
    setDisplayName('');
    setEmail('');
    setPassword(generateRandomPassword());
    setShowPassword(true);
    setPermissions([...DEFAULT_NEW_PERMISSIONS]);
    setModalError('');
    setFormModal({ open: true, editing: null });
  };

  const openEdit = (t: StaffTeacherAccount) => {
    setUsername(t.username);
    setDisplayName(t.displayName);
    setEmail(t.email || '');
    setPassword('');
    setShowPassword(false);
    setPermissions([...t.permissions]);
    setModalError('');
    setFormModal({ open: true, editing: t });
  };

  const togglePerm = (perm: TeacherPermission) => {
    setPermissions((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const saveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError('');
    try {
      if (formModal.editing) {
        await apiFetch(`/api/admin/teachers/${formModal.editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            displayName: displayName.trim(),
            email: email.trim(),
            permissions,
          }),
        });
      } else {
        const cleanUser = username.trim().toLowerCase();
        await apiFetch('/api/admin/teachers', {
          method: 'POST',
          body: JSON.stringify({
            username: cleanUser,
            displayName: displayName.trim(),
            email: email.trim(),
            password,
            permissions,
          }),
        });
        setIssuedNotice({
          title: `Đã cấp tài khoản cho ${displayName.trim()}`,
          username: cleanUser,
          password,
        });
        setCopiedNotice(false);
      }
      setFormModal({ open: false, editing: null });
      await loadTeachers();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Không thể lưu tài khoản giáo viên.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleLock = async (t: StaffTeacherAccount) => {
    setError('');
    try {
      await apiFetch(`/api/admin/teachers/${t.id}`, {
        method: 'PUT',
        body: JSON.stringify({ locked: !t.locked }),
      });
      await loadTeachers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi trạng thái khóa.');
    }
  };

  const openResetPassword = (t: StaffTeacherAccount) => {
    setResetTarget(t);
    setResetPass(generateRandomPassword());
    setShowResetPass(true);
    setModalError('');
  };

  const confirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setSaving(true);
    setModalError('');
    try {
      await apiFetch(`/api/admin/teachers/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPass }),
      });
      setIssuedNotice({
        title: `Đã đặt lại mật khẩu cho ${resetTarget.displayName}`,
        username: resetTarget.username,
        password: resetPass,
      });
      setCopiedNotice(false);
      setResetTarget(null);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Không thể đặt lại mật khẩu.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setError('');
    try {
      await apiFetch(`/api/admin/teachers/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadTeachers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa tài khoản giáo viên.');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const copyIssued = () => {
    if (!issuedNotice) return;
    const loginOrigin =
      window.location.hostname === 'app-to-toan-thpt-duc-hoa.vercel.app'
        ? 'https://toanduchoa.vercel.app'
        : window.location.origin;
    const text = `Tài khoản: ${issuedNotice.username}\nMật khẩu: ${issuedNotice.password}\nĐăng nhập tại: ${loginOrigin}`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2000);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[32px] font-extrabold text-[#111827] tracking-tight">
            Quản lý giáo viên
          </h1>
          <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="btn-primary-gradient inline-flex items-center gap-2 rounded-2xl px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-indigo-500/20 transition cursor-pointer whitespace-nowrap"
        >
          <UserPlus className="w-5 h-5" />
          Cấp tài khoản giáo viên
        </button>
      </div>

      <div className="rounded-2xl bg-indigo-50/70 border border-indigo-200/80 px-4 py-3 text-xs sm:text-sm text-indigo-950 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
        <div>
          <strong>Chỉ quản trị viên mới thấy mục này.</strong> Mỗi tài khoản giáo viên mới được khởi tạo một <strong>không gian dữ liệu hoàn toàn trống và độc lập riêng</strong> (0 lớp học, 0 học sinh, 0 đề thi, 0 bài tập, không dùng chung dữ liệu hay API Key với quản trị viên và giáo viên khác). Giáo viên chỉ dùng đúng các tính năng được tích chọn và luôn có mục <em>Tài khoản</em> để tự đổi mật khẩu.
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {issuedNotice && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-emerald-900 space-y-0.5">
            <div className="font-extrabold">{issuedNotice.title} (chỉ hiển thị một lần)</div>
            <div className="text-xs sm:text-sm">
              Tên đăng nhập: <code className="font-mono font-bold bg-white px-1.5 py-0.5 rounded">{issuedNotice.username}</code>
              {' · '}
              Mật khẩu: <code className="font-mono font-bold bg-white px-1.5 py-0.5 rounded">{issuedNotice.password}</code>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyIssued}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white cursor-pointer"
            >
              {copiedNotice ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copiedNotice ? 'Đã sao chép' : 'Sao chép gửi GV'}
            </button>
            <button
              type="button"
              onClick={() => setIssuedNotice(null)}
              aria-label="Đóng"
              className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="rounded-[22px] bg-white shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-slate-100 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                <th className="py-4 px-5">Giáo viên</th>
                <th className="py-4 px-5">Tài khoản</th>
                <th className="py-4 px-5">Tính năng được cấp</th>
                <th className="py-4 px-5">Trạng thái</th>
                <th className="py-4 px-5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    Đang tải danh sách giáo viên...
                  </td>
                </tr>
              ) : teachers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    Chưa có tài khoản giáo viên nào được cấp. Bấm “Cấp tài khoản giáo viên” để tạo mới.
                  </td>
                </tr>
              ) : (
                teachers.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70 transition align-top">
                    <td className="py-4 px-5">
                      <div className="font-extrabold text-slate-900">{t.displayName}</div>
                      {t.email && <div className="text-xs text-slate-500 mt-0.5">{t.email}</div>}
                      <div className="text-[11px] text-slate-400 mt-0.5">Tạo: {formatVnDateTime(t.createdAt)}</div>
                    </td>
                    <td className="py-4 px-5 font-mono text-xs font-bold text-slate-700">{t.username}</td>
                    <td className="py-4 px-5">
                      {t.permissions.length === 0 ? (
                        <span className="text-xs italic text-slate-400">Chưa cấp tính năng nào</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {t.permissions.map((p) => (
                            <span
                              key={p}
                              className="inline-flex items-center rounded-full bg-[#eef2ff] px-2.5 py-0.5 text-[11px] font-bold text-[#4338ca]"
                            >
                              {PERM_LABEL[p] || p}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-4 px-5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                          t.locked ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {t.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        {t.locked ? 'Đang khóa' : 'Đang mở'}
                      </span>
                    </td>
                    <td className="py-4 px-5">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(t)}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-3 py-1.5 text-xs font-bold text-slate-800 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Sửa quyền
                        </button>
                        <button
                          type="button"
                          onClick={() => openResetPassword(t)}
                          className="inline-flex items-center gap-1 rounded-xl bg-cyan-50 hover:bg-cyan-100 px-3 py-1.5 text-xs font-bold text-cyan-800 cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          Đổi MK
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleLock(t)}
                          className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                            t.locked
                              ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                              : 'bg-amber-50 hover:bg-amber-100 text-amber-800'
                          }`}
                        >
                          {t.locked ? 'Mở khóa' : 'Khóa'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(t)}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#dc2646] hover:bg-[#be1b38] px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Xóa
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {formModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-[24px] bg-white shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
            <div className="rainbow-top-bar h-1 w-full" />
            <form onSubmit={saveForm} className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-extrabold text-slate-900">
                  {formModal.editing ? `Phân quyền: ${formModal.editing.displayName}` : 'Cấp tài khoản giáo viên mới'}
                </h3>
                <button
                  type="button"
                  onClick={() => setFormModal({ open: false, editing: null })}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Họ và tên</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ví dụ: Cô Nguyễn Thị Lan"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Email (tùy chọn)</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="gv@truong.edu.vn"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {!formModal.editing && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Tên đăng nhập</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={40}
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))}
                      placeholder="Ví dụ: colan.toan"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Mật khẩu ban đầu (≥ 6 ký tự)</label>
                    <div className="flex gap-1.5">
                      <div className="relative flex-1">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full h-11 pl-3 pr-9 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:border-indigo-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label="Hiện/ẩn mật khẩu"
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPassword(generateRandomPassword());
                          setShowPassword(true);
                        }}
                        title="Tạo mật khẩu ngẫu nhiên"
                        className="px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      >
                        <RefreshCw className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                    Tính năng được phép truy cập
                  </label>
                  <div className="flex gap-2 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setPermissions([...TEACHER_PERMISSIONS])}
                      className="text-indigo-600 hover:underline cursor-pointer"
                    >
                      Chọn tất cả
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setPermissions([])}
                      className="text-slate-500 hover:underline cursor-pointer"
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {TEACHER_PERMISSION_META.map((item) => {
                    const checked = permissions.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition ${
                          checked ? 'border-indigo-500 bg-indigo-50/50' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePerm(item.id)}
                          className="mt-0.5 h-4 w-4 accent-indigo-600 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-900">{item.label}</div>
                          <div className="text-[11px] text-slate-500 leading-snug">{item.description}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
                {permissions.includes('ai_tool') && !permissions.includes('exams') && (
                  <p className="text-[11px] text-amber-700 font-medium">
                    Gợi ý: nên tích kèm quyền <strong>Đề bài</strong> để giáo viên có thể mở và lưu đề AI vừa soạn.
                  </p>
                )}
              </div>

              {modalError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                  {modalError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormModal({ open: false, editing: null })}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Đang lưu...' : formModal.editing ? 'Lưu thay đổi' : 'Tạo tài khoản'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <form onSubmit={confirmResetPassword} className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-extrabold text-slate-900">Đặt lại mật khẩu</h3>
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs text-slate-600">
                Giáo viên: <strong>{resetTarget.displayName}</strong> (<code className="font-mono">{resetTarget.username}</code>)
              </p>
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <input
                    type={showResetPass ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={resetPass}
                    onChange={(e) => setResetPass(e.target.value)}
                    className="w-full h-11 pl-3 pr-9 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPass((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 cursor-pointer"
                  >
                    {showResetPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setResetPass(generateRandomPassword());
                    setShowResetPass(true);
                  }}
                  className="px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
              {modalError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2 text-xs font-semibold text-rose-700">
                  {modalError}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Đang lưu...' : 'Cập nhật mật khẩu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Xác nhận xóa tài khoản</h3>
            <p className="text-sm text-slate-600">
              Bạn có chắc muốn xóa tài khoản giáo viên <strong className="text-slate-900">{deleteTarget.displayName}</strong> (<code className="font-mono">{deleteTarget.username}</code>)? Tài khoản này sẽ không thể đăng nhập nữa; dữ liệu của quản trị viên và các giáo viên khác không bị ảnh hưởng.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={confirmDelete}
                className="rounded-xl bg-[#dc2646] hover:bg-[#be1b38] px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
              >
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
