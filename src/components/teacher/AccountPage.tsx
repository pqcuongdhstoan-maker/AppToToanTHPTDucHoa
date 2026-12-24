import React, { useEffect, useState } from 'react';
import { Check, Database, Download, KeyRound, Lock, ShieldCheck, Unlock, UserCheck } from 'lucide-react';
import {
  TEACHER_PERMISSION_META,
  type StudentRecord,
  type TeacherPermission,
  type TeacherProfile,
  type WorkspaceMode,
} from '../../types';
import { apiFetch, formatVnDateTime } from '../../lib/api';

interface AccountPageProps {
  mode: WorkspaceMode;
  isAdmin?: boolean;
  permissions?: TeacherPermission[];
  onProfileUpdated: (displayName: string) => void;
  onPermissionsSynced?: (permissions: TeacherPermission[]) => void;
}

export const AccountPage: React.FC<AccountPageProps> = ({
  mode,
  isAdmin = true,
  permissions = [],
  onProfileUpdated,
  onPermissionsSynced,
}) => {
  const canManageStudents = isAdmin || permissions.includes('students');
  const [profile, setProfile] = useState<TeacherProfile | null>(null);
  const [students, setStudents] = useState<(StudentRecord & { className: string })[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [storage, setStorage] = useState<'postgres' | 'disk' | 'ephemeral' | ''>('');

  const loadData = async () => {
    try {
      const [accRes, stuRes, sysRes] = await Promise.all([
        apiFetch<{ profile: TeacherProfile }>('/api/teacher/account'),
        canManageStudents
          ? apiFetch<{ students: (StudentRecord & { className: string })[] }>('/api/teacher/students')
          : Promise.resolve({ students: [] }),
        isAdmin
          ? apiFetch<{ storage?: 'postgres' | 'disk' | 'ephemeral' }>('/api/system/status').catch(() => ({
              storage: undefined,
            }))
          : Promise.resolve({ storage: undefined }),
      ]);
      setProfile(accRes.profile);
      setDisplayName(accRes.profile.displayName);
      setEmail(accRes.profile.email);
      setStudents(stuRes.students);
      if (sysRes.storage) setStorage(sysRes.storage);
      if (onPermissionsSynced && Array.isArray(accRes.profile.permissions)) {
        onPermissionsSynced(accRes.profile.permissions);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải thông tin tài khoản.');
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    setError('');
    try {
      const res = await apiFetch<{ profile: TeacherProfile }>('/api/teacher/account', {
        method: 'PUT',
        body: JSON.stringify({ displayName, email }),
      });
      setProfile(res.profile);
      onProfileUpdated(res.profile.displayName);
      setMessage('Đã cập nhật thông tin giáo viên.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi cập nhật thông tin.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    setError('');
    if (newPassword !== confirmPassword) {
      setError('Xác nhận mật khẩu mới chưa khớp.');
      return;
    }
    try {
      await apiFetch('/api/teacher/account/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage('Đổi mật khẩu giáo viên thành công.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi mật khẩu.');
    }
  };

  const handleToggleDemoMode = async () => {
    if (!profile) return;
    setMessage('');
    setError('');
    try {
      const res = await apiFetch<{ profile: TeacherProfile }>('/api/teacher/account', {
        method: 'PUT',
        body: JSON.stringify({ demoEnabled: !profile.demoEnabled }),
      });
      setProfile(res.profile);
      setMessage(
        res.profile.demoEnabled
          ? 'Đã bật nút Dùng thử trên trang đăng nhập.'
          : 'Đã tắt chế độ Dùng thử trên trang đăng nhập.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi cài đặt Dùng thử.');
    }
  };

  const handleDownloadBackup = async () => {
    setExporting(true);
    setMessage('');
    setError('');
    try {
      const snapshot = await apiFetch<Record<string, unknown>>('/api/teacher/cloud-sync/export');
      const nowIso = new Date().toISOString();
      const dateStamp = nowIso.slice(0, 10);
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sao-luu-toan-thpt-${dateStamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      if (mode === 'real') {
        try {
          const res = await apiFetch<{ profile: TeacherProfile }>('/api/teacher/account', {
            method: 'PUT',
            body: JSON.stringify({ cloudSyncedAt: nowIso }),
          });
          setProfile(res.profile);
        } catch {
          // backup file already downloaded
        }
      }
      setMessage('Đã tải bản sao lưu dữ liệu (.json) về máy (không bao gồm mật khẩu/PIN).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất bản sao lưu dữ liệu.');
    } finally {
      setExporting(false);
    }
  };

  const handleToggleLock = async (studentId: string, target: 'student' | 'parent') => {
    setError('');
    try {
      await apiFetch(`/api/teacher/students/${studentId}/toggle-lock`, {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi trạng thái khóa.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-[32px] font-extrabold text-[#111827] tracking-tight">Tài khoản</h1>
        <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
      </div>

      {message && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-800 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {/* Teacher Info & Password */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleSaveProfile}
          className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <UserCheck className="w-5 h-5 text-indigo-600" />
            <h2 className="text-lg font-extrabold text-slate-900">Thông tin giáo viên</h2>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Tên đăng nhập</label>
            <input
              type="text"
              disabled
              value={profile?.username || ''}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono text-slate-600"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Tên hiển thị</label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {isAdmin ? 'Email chủ ứng dụng' : 'Email giáo viên'}
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
          <button
            type="submit"
            className="btn-primary-gradient rounded-xl px-5 py-2.5 text-sm font-bold text-white cursor-pointer"
          >
            Lưu thông tin
          </button>
        </form>

        <form
          onSubmit={handleChangePassword}
          className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-5 h-5 text-amber-500" />
            <h2 className="text-lg font-extrabold text-slate-900">Đổi mật khẩu giáo viên</h2>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Mật khẩu hiện tại</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Mật khẩu mới (≥ 6 ký tự)</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Nhập lại mật khẩu mới</label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] px-5 py-2.5 text-sm font-bold text-white cursor-pointer"
          >
            Cập nhật mật khẩu
          </button>
        </form>
      </div>

      {/* Assigned permissions summary for non-admin staff teachers */}
      {!isAdmin && (
        <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Quyền tính năng được cấp</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Liên hệ quản trị viên nếu bạn cần mở thêm hoặc thay đổi quyền truy cập tính năng.
              </p>
            </div>
          </div>
          {permissions.length === 0 ? (
            <p className="text-xs italic text-slate-400">Tài khoản chưa được cấp quyền tính năng nào.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {TEACHER_PERMISSION_META.filter((m) => permissions.includes(m.id)).map((m) => (
                <span
                  key={m.id}
                  className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-800"
                >
                  {m.label}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Database Storage Status, Backup & Demo Mode Control (Admin only) */}
      {isAdmin && (
      <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Lưu trữ dữ liệu &amp; Chế độ Dùng thử
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {mode === 'demo'
                  ? 'Bạn đang ở chế độ Dùng thử (dữ liệu giả tách biệt hoàn toàn với dữ liệu thật).'
                  : 'Bạn đang làm việc trên dữ liệu thật của lớp học. Mọi thay đổi được lưu tự động.'}
              </p>
              {mode === 'real' && storage && (
                <p
                  className={`text-xs font-semibold mt-1 inline-flex items-center gap-1.5 ${
                    storage === 'ephemeral' ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      storage === 'ephemeral' ? 'bg-amber-500' : 'bg-emerald-500'
                    }`}
                  />
                  {storage === 'postgres'
                    ? 'Đang lưu tự động trên Neon Postgres'
                    : storage === 'disk'
                      ? 'Đang lưu trên ổ đĩa máy chủ'
                      : 'Đang lưu tạm (chưa kết nối cơ sở dữ liệu)'}
                  {profile?.cloudSyncedAt ? ` · Sao lưu gần nhất: ${formatVnDateTime(profile.cloudSyncedAt)}` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={exporting}
              onClick={handleDownloadBackup}
              className="inline-flex items-center gap-2 rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] px-4 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              {exporting ? 'Đang xuất...' : 'Tải bản sao lưu (.json)'}
            </button>

            <button
              type="button"
              onClick={handleToggleDemoMode}
              className={`rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer ${
                profile?.demoEnabled
                  ? 'bg-amber-400 hover:bg-amber-500 text-slate-900'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              {profile?.demoEnabled ? 'Tắt chế độ Dùng thử' : 'Bật lại chế độ Dùng thử'}
            </button>
          </div>
        </div>
      </div>
      )}

      {/* Lock / Unlock Student & Parent Accounts */}
      {canManageStudents && (
      <div className="rounded-[22px] bg-white shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 overflow-hidden">
        <div className="p-6 border-b border-slate-100">
          <h2 className="text-lg font-extrabold text-slate-900">Quản lý trạng thái khóa tài khoản Học sinh &amp; Phụ huynh</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Giáo viên có thể khóa hoặc mở khóa quyền đăng nhập riêng biệt cho từng học sinh và phụ huynh.
          </p>
        </div>
        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead className="sticky top-0 bg-[#f8fafc] border-b border-slate-100 text-xs font-extrabold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-3.5 px-5">HỌC SINH</th>
                <th className="py-3.5 px-5">LỚP</th>
                <th className="py-3.5 px-5">TÀI KHOẢN HS</th>
                <th className="py-3.5 px-5">TÀI KHOẢN PH</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {students.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="py-3.5 px-5 font-bold text-slate-900">{s.fullName}</td>
                  <td className="py-3.5 px-5 text-slate-600">{s.className}</td>
                  <td className="py-3.5 px-5">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs text-slate-700">{s.studentUsername}</span>
                      <button
                        type="button"
                        onClick={() => handleToggleLock(s.id, 'student')}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer ${
                          s.studentLocked
                            ? 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {s.studentLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                        {s.studentLocked ? 'Đang khóa' : 'Đang mở'}
                      </button>
                    </div>
                  </td>
                  <td className="py-3.5 px-5">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs text-slate-700">{s.parentUsername}</span>
                      <button
                        type="button"
                        onClick={() => handleToggleLock(s.id, 'parent')}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer ${
                          s.parentLocked
                            ? 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {s.parentLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                        {s.parentLocked ? 'Đang khóa' : 'Đang mở'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
};
