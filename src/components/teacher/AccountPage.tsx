import React, { useEffect, useState } from 'react';
import { Cloud, KeyRound, Lock, ShieldCheck, Unlock, UserCheck, Check } from 'lucide-react';
import type { StudentRecord, TeacherProfile, WorkspaceMode } from '../../types';
import { apiFetch, formatVnDateTime } from '../../lib/api';
import {
  auth,
  signInOwnerWithGoogle,
  syncWorkspaceSummaryToFirestore,
} from '../../lib/firebase';

interface AccountPageProps {
  mode: WorkspaceMode;
  onProfileUpdated: (displayName: string) => void;
}

export const AccountPage: React.FC<AccountPageProps> = ({ mode, onProfileUpdated }) => {
  const [profile, setProfile] = useState<TeacherProfile | null>(null);
  const [students, setStudents] = useState<(StudentRecord & { className: string })[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [googleEmail, setGoogleEmail] = useState<string>(auth.currentUser?.email || '');

  const loadData = async () => {
    try {
      const [accRes, stuRes] = await Promise.all([
        apiFetch<{ profile: TeacherProfile }>('/api/teacher/account'),
        apiFetch<{ students: (StudentRecord & { className: string })[] }>('/api/teacher/students'),
      ]);
      setProfile(accRes.profile);
      setDisplayName(accRes.profile.displayName);
      setEmail(accRes.profile.email);
      setStudents(stuRes.students);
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

  const handleGoogleSync = async () => {
    setSyncing(true);
    setMessage('');
    setError('');
    try {
      const user = auth.currentUser || (await signInOwnerWithGoogle());
      setGoogleEmail(user.email || '');
      const snapshot = await apiFetch<{
        schoolYears: any[];
        classrooms: any[];
        students: any[];
        exams: any[];
        assignments: any[];
        submissions: any[];
      }>('/api/teacher/cloud-sync/export');

      const syncedAt = await syncWorkspaceSummaryToFirestore({
        schoolYearsCount: snapshot.schoolYears.length,
        classroomsCount: snapshot.classrooms.length,
        studentsCount: snapshot.students.length,
        examsCount: snapshot.exams.length,
        assignmentsCount: snapshot.assignments.length,
        submissionsCount: snapshot.submissions.length,
        displayName: displayName || 'Thầy Cường',
      });

      const res = await apiFetch<{ profile: TeacherProfile }>('/api/teacher/account', {
        method: 'PUT',
        body: JSON.stringify({ cloudSyncedAt: syncedAt }),
      });
      setProfile(res.profile);
      setMessage('Đã xác minh tài khoản Google chủ sở hữu và đồng bộ dữ liệu lên Firebase Firestore.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể kết nối Firebase Firestore.');
    } finally {
      setSyncing(false);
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
            <label className="block text-xs font-bold text-slate-600 mb-1">Email chủ ứng dụng</label>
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

      {/* Firebase Firestore Cloud Sync & Demo Mode Control */}
      <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Đồng bộ Firebase Firestore &amp; Chế độ Dùng thử
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {mode === 'demo'
                  ? 'Bạn đang ở chế độ Dùng thử (dữ liệu giả tách biệt hoàn toàn với dữ liệu thật).'
                  : 'Bạn đang làm việc trên dữ liệu thật của lớp học.'}
              </p>
              {googleEmail && (
                <p className="text-xs font-semibold text-emerald-700 mt-1">
                  Tài khoản Google đã xác minh: {googleEmail}
                  {profile?.cloudSyncedAt ? ` · Đồng bộ gần nhất: ${formatVnDateTime(profile.cloudSyncedAt)}` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={syncing}
              onClick={handleGoogleSync}
              className="inline-flex items-center gap-2 rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] px-4 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              {syncing ? 'Đang đồng bộ...' : 'Xác minh Google & Đồng bộ Firestore'}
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

      {/* Lock / Unlock Student & Parent Accounts */}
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
    </div>
  );
};
