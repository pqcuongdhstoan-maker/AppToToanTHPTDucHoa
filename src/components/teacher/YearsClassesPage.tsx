import React, { useEffect, useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import type { Classroom, GradeLevel, SchoolYear } from '../../types';
import { apiFetch } from '../../lib/api';
import { SheetSyncCard } from './SheetSyncCard';

interface ClassroomItem extends Classroom {
  studentCount: number;
  schoolYearName: string;
}

interface YearsClassesPageProps {
  onDataChanged: () => void;
}

export const YearsClassesPage: React.FC<YearsClassesPageProps> = ({ onDataChanged }) => {
  const [schoolYears, setSchoolYears] = useState<SchoolYear[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Year modal
  const [yearModal, setYearModal] = useState<{ open: boolean; editing: SchoolYear | null }>({
    open: false,
    editing: null,
  });
  const [yearName, setYearName] = useState('');

  // Class modal
  const [classModal, setClassModal] = useState<{ open: boolean; editing: ClassroomItem | null }>({
    open: false,
    editing: null,
  });
  const [className, setClassName] = useState('');
  const [classGrade, setClassGrade] = useState<GradeLevel>(12);
  const [classYearId, setClassYearId] = useState('');

  // Confirm delete modal
  const [confirmDelete, setConfirmDelete] = useState<{
    type: 'year' | 'class';
    id: string;
    label: string;
  } | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ schoolYears: SchoolYear[]; classrooms: ClassroomItem[] }>(
        '/api/teacher/years-classes',
      );
      setSchoolYears(res.schoolYears);
      setClassrooms(res.classrooms);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách năm học & lớp.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openAddYear = () => {
    setYearName('2026-2027');
    setYearModal({ open: true, editing: null });
    setError('');
  };

  const openEditYear = (y: SchoolYear) => {
    setYearName(y.name);
    setYearModal({ open: true, editing: y });
    setError('');
  };

  const saveYear = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (yearModal.editing) {
        await apiFetch(`/api/teacher/years/${yearModal.editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: yearName.trim() }),
        });
      } else {
        await apiFetch('/api/teacher/years', {
          method: 'POST',
          body: JSON.stringify({ name: yearName.trim() }),
        });
      }
      setYearModal({ open: false, editing: null });
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu năm học.');
    }
  };

  const openAddClass = () => {
    setClassName('');
    setClassGrade(12);
    setClassYearId(schoolYears[0]?.id || '');
    setClassModal({ open: true, editing: null });
    setError('');
  };

  const openEditClass = (c: ClassroomItem) => {
    setClassName(c.name);
    setClassGrade(c.grade);
    setClassYearId(c.schoolYearId);
    setClassModal({ open: true, editing: c });
    setError('');
  };

  const saveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (classModal.editing) {
        await apiFetch(`/api/teacher/classes/${classModal.editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: className.trim(),
            grade: classGrade,
            schoolYearId: classYearId,
          }),
        });
      } else {
        await apiFetch('/api/teacher/classes', {
          method: 'POST',
          body: JSON.stringify({
            name: className.trim(),
            grade: classGrade,
            schoolYearId: classYearId,
          }),
        });
      }
      setClassModal({ open: false, editing: null });
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu lớp học.');
    }
  };

  const executeDelete = async () => {
    if (!confirmDelete) return;
    setError('');
    try {
      if (confirmDelete.type === 'year') {
        await apiFetch(`/api/teacher/years/${confirmDelete.id}`, { method: 'DELETE' });
      } else {
        await apiFetch(`/api/teacher/classes/${confirmDelete.id}`, { method: 'DELETE' });
      }
      setConfirmDelete(null);
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa mục này.');
      setConfirmDelete(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[32px] font-extrabold text-[#111827] tracking-tight">
            Năm học &amp; Lớp
          </h1>
          <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={openAddYear}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#f1f3f9] hover:bg-[#e5e8f2] border border-slate-200/80 px-5 py-3 text-sm sm:text-base font-bold text-slate-800 transition cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-indigo-600" />
            Năm học
          </button>
          <button
            type="button"
            onClick={openAddClass}
            className="btn-primary-gradient inline-flex items-center gap-2 rounded-2xl px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-indigo-500/20 transition cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-5 h-5" />
            Lớp học
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      <SheetSyncCard
        onSynced={() => {
          loadData();
          onDataChanged();
        }}
      />

      {/* School Years Card */}
      <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100">
        <div className="text-sm font-medium text-slate-500 mb-3">Năm học (bấm để sửa)</div>
        {schoolYears.length === 0 ? (
          <p className="text-sm text-slate-400">Chưa có năm học nào. Bấm “+ Năm học” để tạo.</p>
        ) : (
          <div className="flex flex-wrap gap-2.5">
            {schoolYears.map((y) => (
              <button
                key={y.id}
                type="button"
                onClick={() => openEditYear(y)}
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/40 px-4 py-2 text-sm font-bold text-slate-900 transition cursor-pointer"
              >
                <span>{y.name}</span>
                <Pencil className="w-3.5 h-3.5 text-slate-600" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Classrooms Table */}
      <div className="rounded-[22px] bg-white shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-slate-100 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                <th className="py-4 px-6">LỚP</th>
                <th className="py-4 px-6">KHỐI</th>
                <th className="py-4 px-6">NĂM HỌC</th>
                <th className="py-4 px-6">SĨ SỐ</th>
                <th className="py-4 px-6 text-right">THAO TÁC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    Đang tải danh sách lớp...
                  </td>
                </tr>
              ) : classrooms.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    Chưa có lớp học nào. Bấm “+ Lớp học” để thêm lớp mới.
                  </td>
                </tr>
              ) : (
                classrooms.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-4 px-6 font-extrabold text-slate-900 text-base">{c.name}</td>
                    <td className="py-4 px-6">
                      <span className="inline-flex items-center rounded-full bg-[#eef2ff] px-3 py-1 text-xs font-bold text-[#4338ca]">
                        Khối {c.grade}
                      </span>
                    </td>
                    <td className="py-4 px-6 text-slate-700 font-medium tabular-nums">{c.schoolYearName}</td>
                    <td className="py-4 px-6 font-bold text-slate-900 tabular-nums">{c.studentCount}</td>
                    <td className="py-4 px-6">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => openEditClass(c)}
                          className="rounded-xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-4 py-2 text-xs font-bold text-slate-800 transition cursor-pointer"
                        >
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDelete({ type: 'class', id: c.id, label: `lớp ${c.name}` })
                          }
                          className="rounded-xl bg-[#dc2646] hover:bg-[#be1b38] px-4 py-2 text-xs font-bold text-white transition cursor-pointer"
                        >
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

      {/* Add/Edit Year Modal */}
      {yearModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <form onSubmit={saveYear} className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-extrabold text-slate-900">
                  {yearModal.editing ? 'Chỉnh sửa năm học' : 'Thêm năm học mới'}
                </h3>
                <button
                  type="button"
                  onClick={() => setYearModal({ open: false, editing: null })}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Tên năm học</label>
                <input
                  type="text"
                  required
                  value={yearName}
                  onChange={(e) => setYearName(e.target.value)}
                  placeholder="Ví dụ: 2026-2027"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex items-center justify-between gap-2 pt-2">
                {yearModal.editing ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = yearModal.editing!;
                      setYearModal({ open: false, editing: null });
                      setConfirmDelete({ type: 'year', id: target.id, label: `năm học ${target.name}` });
                    }}
                    className="rounded-xl bg-rose-50 hover:bg-rose-100 px-4 py-2.5 text-xs font-bold text-rose-700 cursor-pointer"
                  >
                    Xóa năm học
                  </button>
                ) : (
                  <div />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setYearModal({ open: false, editing: null })}
                    className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
                  >
                    Lưu năm học
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add/Edit Class Modal */}
      {classModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <form onSubmit={saveClass} className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-extrabold text-slate-900">
                  {classModal.editing ? 'Chỉnh sửa lớp học' : 'Thêm lớp học mới'}
                </h3>
                <button
                  type="button"
                  onClick={() => setClassModal({ open: false, editing: null })}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Tên lớp</label>
                <input
                  type="text"
                  required
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="Ví dụ: 12A1, 11B2, 10C3"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Khối</label>
                  <select
                    value={classGrade}
                    onChange={(e) => setClassGrade(Number(e.target.value) as GradeLevel)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value={10}>Khối 10</option>
                    <option value={11}>Khối 11</option>
                    <option value={12}>Khối 12</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Năm học</label>
                  <select
                    required
                    value={classYearId}
                    onChange={(e) => setClassYearId(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="" disabled>
                      Chọn năm học
                    </option>
                    {schoolYears.map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setClassModal({ open: false, editing: null })}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
                >
                  Lưu lớp học
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Delete Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Xác nhận xóa</h3>
            <p className="text-sm text-slate-600">
              Thầy có chắc muốn xóa <strong className="text-slate-900">{confirmDelete.label}</strong>? Toàn bộ lịch sử bài nộp và điểm số của học sinh vẫn được bảo toàn.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={executeDelete}
                className="rounded-xl bg-[#dc2646] hover:bg-[#be1b38] px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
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
