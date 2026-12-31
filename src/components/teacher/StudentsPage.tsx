import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Copy, Download, FileSpreadsheet, KeyRound, Plus, Search, Upload, X, Check } from 'lucide-react';
import type { Classroom, StudentRecord } from '../../types';
import { apiFetch, removeDiacritics } from '../../lib/api';

interface StudentWithClass extends StudentRecord {
  className: string;
  hasStoredStudentPin?: boolean;
  hasStoredParentPin?: boolean;
  pinChangedByStudent?: boolean;
}

interface ExportAccountRow {
  stt: number;
  id: string;
  code: string;
  fullName: string;
  classId: string;
  className: string;
  parentName: string;
  parentPhone: string;
  studentUsername: string;
  studentPin: string | null;
  parentUsername: string;
  parentPin: string | null;
  studentLocked: boolean;
  parentLocked: boolean;
  studentPinReset?: boolean;
  parentPinReset?: boolean;
  pinChangedByStudent?: boolean;
}

interface ExportAccountsResponse {
  scopeLabel: string;
  exportedAt: string;
  includeStudent: boolean;
  includeParent: boolean;
  pinMode: 'keep_existing' | 'reset_missing' | 'reset_all';
  totalCount: number;
  resetStudentCount: number;
  resetParentCount: number;
  missingStudentPinCount: number;
  missingParentPinCount: number;
  rows: ExportAccountRow[];
}

function sanitizeExcelText(value: string): string {
  const s = String(value ?? '');
  if (!s) return '';
  // Prevent accidental spreadsheet formula evaluation while keeping normal names/text clean
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function sanitizeFileSegment(raw: string): string {
  const ascii = removeDiacritics(raw)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return ascii || 'TatCaLop';
}

function buildAccountsWorkbookAndDownload(options: {
  rows: ExportAccountRow[];
  scopeLabel: string;
  includeStudent: boolean;
  includeParent: boolean;
  titleOverride?: string;
  filePrefix?: string;
}): string {
  const { rows, scopeLabel, includeStudent, includeParent, titleOverride, filePrefix } = options;
  const now = new Date();
  const dateIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const dateVi = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;

  type ColDef = {
    header: string;
    width: number;
    forceText?: boolean;
    getValue: (r: ExportAccountRow, idx: number) => string | number;
  };

  const cols: ColDef[] = [
    { header: 'STT', width: 6, getValue: (_r, idx) => idx + 1 },
    { header: 'Mã HS', width: 16, forceText: true, getValue: (r) => r.code },
    { header: 'Họ và tên', width: 26, getValue: (r) => sanitizeExcelText(r.fullName) },
    { header: 'Lớp', width: 11, forceText: true, getValue: (r) => sanitizeExcelText(r.className) },
  ];

  if (includeStudent) {
    cols.push(
      { header: 'Tài khoản HS', width: 18, forceText: true, getValue: (r) => r.studentUsername },
      {
        header: 'Mật khẩu HS (PIN)',
        width: 20,
        forceText: true,
        getValue: (r) =>
          r.studentPin ||
          (r.pinChangedByStudent
            ? '(HS đã tự đổi - GV không xem được)'
            : '(Chưa lưu - cần cấp mới)'),
      },
    );
  }

  if (includeParent) {
    cols.push(
      { header: 'Phụ huynh', width: 24, getValue: (r) => sanitizeExcelText(r.parentName || '') },
      { header: 'SĐT phụ huynh', width: 15, forceText: true, getValue: (r) => r.parentPhone || '' },
      { header: 'Tài khoản PH', width: 21, forceText: true, getValue: (r) => r.parentUsername },
      {
        header: 'Mật khẩu PH (PIN)',
        width: 20,
        forceText: true,
        getValue: (r) => r.parentPin || '(Chưa lưu - cần cấp mới)',
      },
    );
  }

  cols.push({
    header: 'Trạng thái',
    width: 20,
    getValue: (r) => {
      const notes: string[] = [];
      if (includeStudent && r.studentLocked) notes.push('HS đang khóa');
      if (includeParent && r.parentLocked) notes.push('PH đang khóa');
      return notes.length > 0 ? notes.join('; ') : 'Đang hoạt động';
    },
  });

  const titleText = titleOverride || 'DANH SÁCH TÀI KHOẢN & MẬT KHẨU HỌC SINH';
  const infoText = `Phạm vi: ${scopeLabel}  |  Tổng số: ${rows.length} học sinh  |  Ngày xuất: ${dateVi}`;

  const aoa: (string | number)[][] = [
    [titleText],
    [infoText],
    [],
    cols.map((c) => c.header),
    ...rows.map((r, idx) => cols.map((c) => c.getValue(r, idx))),
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const lastColIdx = cols.length - 1;
  ws['!cols'] = cols.map((c) => ({ wch: c.width }));
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastColIdx } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: lastColIdx } },
  ];

  const headerRowIndex = 3; // 0-based (Row 4 in Excel)
  const lastRowIndex = headerRowIndex + rows.length;
  ws['!autofilter'] = {
    ref: XLSX.utils.encode_range({
      s: { r: headerRowIndex, c: 0 },
      e: { r: Math.max(headerRowIndex, lastRowIndex), c: lastColIdx },
    }),
  };

  // Force text format (@) on PIN, phone, code, username columns to preserve leading zeros (e.g. 012345, 090...)
  for (let r = headerRowIndex + 1; r <= lastRowIndex; r++) {
    for (let c = 0; c < cols.length; c++) {
      if (!cols[c].forceText) continue;
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
        cell.z = '@';
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'TaiKhoanHocSinh');
  const scopeSlug = sanitizeFileSegment(scopeLabel === 'Tất cả lớp' ? 'TatCaLop' : `Lop_${scopeLabel}`);
  const filename = `${filePrefix || 'TaiKhoan_HocSinh'}_${scopeSlug}_${dateIso}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

interface ImportPreviewRow {
  rowNum: number;
  code: string;
  fullName: string;
  className: string;
  parentName: string;
  parentPhone: string;
  error?: string;
}

interface StudentsPageProps {
  onDataChanged: () => void;
}

export const StudentsPage: React.FC<StudentsPageProps> = ({ onDataChanged }) => {
  const [students, setStudents] = useState<StudentWithClass[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [selectedClass, setSelectedClass] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Modals
  const [editModal, setEditModal] = useState<{ open: boolean; editing: StudentWithClass | null }>({
    open: false,
    editing: null,
  });
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formClassId, setFormClassId] = useState('');
  const [formParentName, setFormParentName] = useState('');
  const [formParentPhone, setFormParentPhone] = useState('');

  const [detailStudent, setDetailStudent] = useState<StudentWithClass | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<StudentWithClass | null>(null);

  // One-time PIN modal (shown ONLY ONCE after creation or reset)
  const [pinReveal, setPinReveal] = useState<{
    title: string;
    items: { label: string; username: string; pin: string }[];
    exportPayload?: {
      rows: ExportAccountRow[];
      scopeLabel: string;
      includeStudent: boolean;
      includeParent: boolean;
    };
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState('');
  const [exportNotice, setExportNotice] = useState('');

  // Export accounts Excel modal
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportScope, setExportScope] = useState<string>('all'); // 'all' | 'filtered' | classroomId
  const [exportIncludeStudent, setExportIncludeStudent] = useState(true);
  const [exportIncludeParent, setExportIncludeParent] = useState(true);
  const [exportPinMode, setExportPinMode] = useState<'keep_existing' | 'reset_missing' | 'reset_all'>('keep_existing');
  const [exporting, setExporting] = useState(false);
  const [exportModalError, setExportModalError] = useState('');

  // Bulk import modal
  const [showImport, setShowImport] = useState(false);
  const [importDefaultClass, setImportDefaultClass] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [previewRows, setPreviewRows] = useState<ImportPreviewRow[]>([]);
  const [importing, setImporting] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const [stuRes, clsRes] = await Promise.all([
        apiFetch<{ students: StudentWithClass[] }>('/api/teacher/students'),
        apiFetch<{ classrooms: Classroom[] }>('/api/teacher/years-classes'),
      ]);
      setStudents(stuRes.students);
      setClassrooms(clsRes.classrooms);
      if (clsRes.classrooms.length > 0 && !importDefaultClass) {
        setImportDefaultClass(clsRes.classrooms[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách học sinh.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const filteredStudents = useMemo(() => {
    const q = removeDiacritics(searchQuery.trim());
    return students.filter((s) => {
      if (selectedClass !== 'all' && s.classId !== selectedClass) return false;
      if (!q) return true;
      const hay = removeDiacritics(
        `${s.code} ${s.fullName} ${s.parentName} ${s.studentUsername} ${s.parentUsername} ${s.className}`,
      );
      return hay.includes(q);
    });
  }, [students, selectedClass, searchQuery]);

  const openAddModal = () => {
    setFormName('');
    setFormCode('');
    setFormClassId(classrooms[0]?.id || '');
    setFormParentName('');
    setFormParentPhone('');
    setEditModal({ open: true, editing: null });
    setError('');
  };

  const openEditModal = (s: StudentWithClass) => {
    setFormName(s.fullName);
    setFormCode(s.code);
    setFormClassId(s.classId);
    setFormParentName(s.parentName);
    setFormParentPhone(s.parentPhone || '');
    setEditModal({ open: true, editing: s });
    setError('');
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (editModal.editing) {
        await apiFetch(`/api/teacher/students/${editModal.editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            fullName: formName.trim(),
            classId: formClassId,
            parentName: formParentName.trim(),
            parentPhone: formParentPhone.trim(),
          }),
        });
        setEditModal({ open: false, editing: null });
      } else {
        const res = await apiFetch<{
          student: StudentRecord;
          oneTimePins: { studentUsername: string; studentPin: string; parentUsername: string; parentPin: string };
        }>('/api/teacher/students', {
          method: 'POST',
          body: JSON.stringify({
            fullName: formName.trim(),
            code: formCode.trim(),
            classId: formClassId,
            parentName: formParentName.trim(),
            parentPhone: formParentPhone.trim(),
          }),
        });
        const clsName = classrooms.find((c) => c.id === res.student.classId)?.name || 'Chưa xếp lớp';
        setEditModal({ open: false, editing: null });
        setPinReveal({
          title: `Cấp tài khoản mới cho em ${res.student.fullName}`,
          items: [
            { label: 'Học sinh', username: res.oneTimePins.studentUsername, pin: res.oneTimePins.studentPin },
            { label: 'Phụ huynh', username: res.oneTimePins.parentUsername, pin: res.oneTimePins.parentPin },
          ],
          exportPayload: {
            scopeLabel: clsName,
            includeStudent: true,
            includeParent: true,
            rows: [
              {
                stt: 1,
                id: res.student.id,
                code: res.student.code,
                fullName: res.student.fullName,
                classId: res.student.classId,
                className: clsName,
                parentName: res.student.parentName || '',
                parentPhone: res.student.parentPhone || '',
                studentUsername: res.oneTimePins.studentUsername,
                studentPin: res.oneTimePins.studentPin,
                parentUsername: res.oneTimePins.parentUsername,
                parentPin: res.oneTimePins.parentPin,
                studentLocked: Boolean(res.student.studentLocked),
                parentLocked: Boolean(res.student.parentLocked),
              },
            ],
          },
        });
      }
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu học sinh.');
    }
  };

  const handleResetPin = async (s: StudentWithClass, target: 'student' | 'parent') => {
    setError('');
    try {
      const res = await apiFetch<{
        target: string;
        username: string;
        studentName: string;
        newPin: string;
      }>(`/api/teacher/students/${s.id}/reset-pin`, {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      setPinReveal({
        title: `Mã PIN mới (${target === 'parent' ? 'Phụ huynh' : 'Học sinh'}) — ${res.studentName}`,
        items: [
          {
            label: target === 'parent' ? 'Tài khoản Phụ huynh' : 'Tài khoản Học sinh',
            username: res.username,
            pin: res.newPin,
          },
        ],
        exportPayload: {
          scopeLabel: s.className || 'HocSinh',
          includeStudent: target === 'student',
          includeParent: target === 'parent',
          rows: [
            {
              stt: 1,
              id: s.id,
              code: s.code,
              fullName: s.fullName,
              classId: s.classId,
              className: s.className,
              parentName: s.parentName || '',
              parentPhone: s.parentPhone || '',
              studentUsername: s.studentUsername,
              studentPin: target === 'student' ? res.newPin : null,
              parentUsername: s.parentUsername,
              parentPin: target === 'parent' ? res.newPin : null,
              studentLocked: false,
              parentLocked: false,
            },
          ],
        },
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cấp lại mã PIN.');
    }
  };

  const handleDeleteStudent = async () => {
    if (!confirmDelete) return;
    try {
      await apiFetch(`/api/teacher/students/${confirmDelete.id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa học sinh.');
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  // Download Excel Template
  const downloadTemplate = () => {
    const sample = [
      { 'Họ tên': 'Nguyễn Minh Anh', 'Lớp': classrooms[0]?.name || '12A2', 'Mã HS (tùy chọn)': '', 'Phụ huynh': 'Nguyễn Văn Hùng', 'SĐT phụ huynh': '0901234567' },
      { 'Họ tên': 'Trần Gia Bảo', 'Lớp': classrooms[0]?.name || '12A2', 'Mã HS (tùy chọn)': '', 'Phụ huynh': 'Trần Thị Hoa', 'SĐT phụ huynh': '0912345678' },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DanhSachHocSinh');
    XLSX.writeFile(wb, 'Mau_Nhap_Hoc_Sinh_ToanThayCuong.xlsx');
  };

  const validateImportRows = (rawList: Omit<ImportPreviewRow, 'rowNum' | 'error'>[]): ImportPreviewRow[] => {
    const existingCodes = new Set(students.map((s) => s.code.toUpperCase()));
    const seenInBatch = new Set<string>();
    const classNames = new Set(classrooms.map((c) => c.name.toLowerCase()));

    return rawList.map((r, i) => {
      let err: string | undefined;
      if (!r.fullName.trim()) {
        err = 'Thiếu họ tên';
      } else if (r.code.trim()) {
        const up = r.code.trim().toUpperCase();
        if (existingCodes.has(up)) err = `Trùng mã đã có (${up})`;
        else if (seenInBatch.has(up)) err = `Trùng mã trong danh sách (${up})`;
        seenInBatch.add(up);
      } else if (r.className.trim() && !classNames.has(r.className.trim().toLowerCase())) {
        err = `Lớp "${r.className}" chưa tồn tại`;
      }
      return {
        rowNum: i + 1,
        ...r,
        error: err,
      };
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });
      const mapped = rows.map((row) => ({
        fullName: String(row['Họ tên'] || row['Ho ten'] || row['fullName'] || Object.values(row)[0] || '').trim(),
        className: String(row['Lớp'] || row['Lop'] || row['className'] || '').trim(),
        code: String(row['Mã HS (tùy chọn)'] || row['Mã'] || row['Ma'] || row['code'] || '').trim(),
        parentName: String(row['Phụ huynh'] || row['Phu huynh'] || row['parentName'] || '').trim(),
        parentPhone: String(row['SĐT phụ huynh'] || row['SDT'] || row['parentPhone'] || '').trim(),
      }));
      setPreviewRows(validateImportRows(mapped));
    } catch {
      setError('Không thể đọc tệp Excel/CSV. Hãy dùng tệp mẫu.');
    }
  };

  const parsePastedText = (text: string) => {
    setPasteText(text);
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const mapped = lines.map((line) => {
      const cols = line.includes('\t') ? line.split('\t') : line.split(',');
      return {
        fullName: (cols[0] || '').trim(),
        className: (cols[1] || '').trim(),
        parentName: (cols[2] || '').trim(),
        parentPhone: (cols[3] || '').trim(),
        code: (cols[4] || '').trim(),
      };
    });
    setPreviewRows(validateImportRows(mapped));
  };

  const submitImport = async () => {
    const validRows = previewRows.filter((r) => !r.error);
    if (validRows.length === 0) return;
    setImporting(true);
    setError('');
    try {
      const res = await apiFetch<{
        createdCount: number;
        created: { student: StudentRecord; studentPin: string; parentPin: string }[];
      }>('/api/teacher/students/import', {
        method: 'POST',
        body: JSON.stringify({
          defaultClassId: importDefaultClass,
          rows: validRows,
        }),
      });
      setShowImport(false);
      setPasteText('');
      setPreviewRows([]);
      await loadAll();
      onDataChanged();

      if (res.created.length > 0) {
        const classLookup = new Map(classrooms.map((c) => [c.id, c.name]));
        const uniqueClasses = Array.from(new Set(res.created.map((c) => classLookup.get(c.student.classId) || 'Chưa xếp lớp')));
        const scopeLabel = uniqueClasses.length === 1 ? uniqueClasses[0] : 'NhieuLop';
        setPinReveal({
          title: `Đã nhập thành công ${res.createdCount} học sinh (Có thể tải ngay file Excel tài khoản & PIN)`,
          items: res.created.flatMap((c) => [
            { label: `HS · ${c.student.fullName}`, username: c.student.studentUsername, pin: c.studentPin },
            { label: `PH · ${c.student.fullName}`, username: c.student.parentUsername, pin: c.parentPin },
          ]),
          exportPayload: {
            scopeLabel,
            includeStudent: true,
            includeParent: true,
            rows: res.created.map((c, idx) => ({
              stt: idx + 1,
              id: c.student.id,
              code: c.student.code,
              fullName: c.student.fullName,
              classId: c.student.classId,
              className: classLookup.get(c.student.classId) || 'Chưa xếp lớp',
              parentName: c.student.parentName || '',
              parentPhone: c.student.parentPhone || '',
              studentUsername: c.student.studentUsername,
              studentPin: c.studentPin,
              parentUsername: c.student.parentUsername,
              parentPin: c.parentPin,
              studentLocked: Boolean(c.student.studentLocked),
              parentLocked: Boolean(c.student.parentLocked),
            })),
          },
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nhập danh sách thất bại.');
    } finally {
      setImporting(false);
    }
  };

  const exportTargetStudents = useMemo(() => {
    if (exportScope === 'filtered') return filteredStudents;
    if (exportScope === 'all') return students;
    return students.filter((s) => s.classId === exportScope);
  }, [exportScope, filteredStudents, students]);

  const exportPinStats = useMemo(() => {
    let missingStudent = 0;
    let missingParent = 0;
    for (const s of exportTargetStudents) {
      if (exportIncludeStudent && !s.hasStoredStudentPin) missingStudent += 1;
      if (exportIncludeParent && !s.hasStoredParentPin) missingParent += 1;
    }
    const missingAnyStudents = exportTargetStudents.filter(
      (s) => (exportIncludeStudent && !s.hasStoredStudentPin) || (exportIncludeParent && !s.hasStoredParentPin),
    ).length;
    return {
      total: exportTargetStudents.length,
      missingStudent,
      missingParent,
      missingAnyStudents,
    };
  }, [exportTargetStudents, exportIncludeStudent, exportIncludeParent]);

  useEffect(() => {
    if (exportPinMode === 'reset_missing' && exportPinStats.missingAnyStudents === 0) {
      setExportPinMode('keep_existing');
    }
  }, [exportPinMode, exportPinStats.missingAnyStudents]);

  const openExportModal = () => {
    setExportModalError('');
    setExportNotice('');
    const initialScope = searchQuery.trim() ? 'filtered' : selectedClass;
    setExportScope(initialScope);
    setExportIncludeStudent(true);
    setExportIncludeParent(true);
    setExportPinMode('keep_existing');
    setShowExportModal(true);
  };

  const handleExportAccountsExcel = async () => {
    if (!exportIncludeStudent && !exportIncludeParent) {
      setExportModalError('Vui lòng chọn ít nhất một loại tài khoản (Học sinh hoặc Phụ huynh).');
      return;
    }
    if (exportTargetStudents.length === 0) {
      setExportModalError('Không có học sinh nào trong phạm vi đã chọn để xuất.');
      return;
    }
    setExporting(true);
    setExportModalError('');
    setError('');
    try {
      const payload: {
        classId: string;
        studentIds?: string[];
        includeStudent: boolean;
        includeParent: boolean;
        pinMode: 'keep_existing' | 'reset_missing' | 'reset_all';
      } = {
        classId: exportScope === 'filtered' ? selectedClass : exportScope,
        includeStudent: exportIncludeStudent,
        includeParent: exportIncludeParent,
        pinMode: exportPinMode,
      };
      if (exportScope === 'filtered') {
        payload.studentIds = filteredStudents.map((s) => s.id);
      }

      const res = await apiFetch<ExportAccountsResponse>('/api/teacher/students/export-accounts', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const scopeLabel =
        exportScope === 'filtered'
          ? `${res.scopeLabel} (đang lọc)`
          : res.scopeLabel;

      const filename = buildAccountsWorkbookAndDownload({
        rows: res.rows,
        scopeLabel,
        includeStudent: res.includeStudent,
        includeParent: res.includeParent,
      });

      setShowExportModal(false);
      const resetNotes: string[] = [];
      if (res.resetStudentCount > 0) resetNotes.push(`đã cấp mới ${res.resetStudentCount} PIN HS`);
      if (res.resetParentCount > 0) resetNotes.push(`đã cấp mới ${res.resetParentCount} PIN PH`);
      const extra = resetNotes.length > 0 ? ` (${resetNotes.join(', ')})` : '';
      setExportNotice(`Đã xuất thành công file ${filename} gồm ${res.totalCount} học sinh${extra}.`);

      if (res.resetStudentCount > 0 || res.resetParentCount > 0) {
        await loadAll();
      }
    } catch (err) {
      setExportModalError(err instanceof Error ? err.message : 'Không thể xuất file Excel tài khoản học sinh.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[32px] font-extrabold text-[#111827] tracking-tight">Học sinh</h1>
          <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            disabled={students.length === 0}
            onClick={openExportModal}
            className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 sm:px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-emerald-600/20 transition cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Xuất tài khoản Excel
          </button>
          <button
            type="button"
            onClick={() => setShowImport(true)}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#00a8cc] hover:bg-[#0090b0] px-4 sm:px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-cyan-500/20 transition cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Nhập danh sách
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="btn-primary-gradient inline-flex items-center gap-2 rounded-2xl px-4 sm:px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-indigo-500/20 transition cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-5 h-5" />
            Thêm học sinh
          </button>
        </div>
      </div>

      {exportNotice && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-800 flex items-center justify-between gap-3">
          <span>{exportNotice}</span>
          <button
            type="button"
            onClick={() => setExportNotice('')}
            className="p-1 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer shrink-0"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={selectedClass}
          onChange={(e) => setSelectedClass(e.target.value)}
          className="h-12 px-4 rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 shadow-sm focus:outline-none focus:border-indigo-500"
        >
          <option value="all">Tất cả lớp</option>
          {classrooms.map((c) => (
            <option key={c.id} value={c.id}>
              Lớp {c.name}
            </option>
          ))}
        </select>

        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm theo tên, mã, phụ huynh..."
            className="w-full h-12 pl-11 pr-4 rounded-2xl border border-slate-200 bg-white text-sm text-slate-800 placeholder:text-slate-400 shadow-sm focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="text-xs font-semibold text-slate-500 ml-auto tabular-nums">
          Hiển thị {filteredStudents.length} / {students.length} học sinh
        </div>
      </div>

      {/* Students Table */}
      <div className="rounded-[22px] bg-white shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[920px]">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-slate-100 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                <th className="py-4 px-5">MÃ</th>
                <th className="py-4 px-5">HỌ TÊN</th>
                <th className="py-4 px-5">LỚP</th>
                <th className="py-4 px-5">PHỤ HUYNH</th>
                <th className="py-4 px-5">TÀI KHOẢN</th>
                <th className="py-4 px-5 text-right">THAO TÁC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    Đang tải danh sách học sinh...
                  </td>
                </tr>
              ) : filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    Không tìm thấy học sinh phù hợp.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-4 px-5 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">
                      {s.code}
                    </td>
                    <td className="py-4 px-5 font-extrabold text-slate-900">{s.fullName}</td>
                    <td className="py-4 px-5 font-semibold text-slate-700">{s.className}</td>
                    <td className="py-4 px-5 text-slate-600">{s.parentName || '—'}</td>
                    <td className="py-4 px-5">
                      <div className="font-mono text-xs font-semibold text-slate-800">{s.studentUsername}</div>
                      {s.pinChangedByStudent && (
                        <div className="text-[10px] font-semibold text-indigo-600">
                          HS đã tự đổi mật khẩu
                        </div>
                      )}
                      <div className="font-mono text-xs text-slate-500 mt-0.5">PH: {s.parentUsername}</div>
                    </td>
                    <td className="py-4 px-5">
                      <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailStudent(s)}
                          className="rounded-xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-3 py-2 text-xs font-bold text-slate-800 transition cursor-pointer"
                        >
                          Chi tiết
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(s)}
                          className="rounded-xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-3 py-2 text-xs font-bold text-slate-800 transition cursor-pointer"
                        >
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetPin(s, 'student')}
                          className="rounded-xl bg-[#f59e0b] hover:bg-[#d97706] px-3 py-2 text-xs font-bold text-slate-900 transition cursor-pointer"
                        >
                          PIN HS
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetPin(s, 'parent')}
                          className="rounded-xl bg-[#f59e0b] hover:bg-[#d97706] px-3 py-2 text-xs font-bold text-slate-900 transition cursor-pointer"
                        >
                          PIN PH
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(s)}
                          className="rounded-xl bg-[#dc2646] hover:bg-[#be1b38] px-3 py-2 text-xs font-bold text-white transition cursor-pointer"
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

      {/* Add / Edit Student Modal */}
      {editModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[24px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <form onSubmit={handleSaveStudent} className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-extrabold text-slate-900">
                  {editModal.editing ? 'Chỉnh sửa học sinh' : 'Thêm học sinh mới'}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditModal({ open: false, editing: null })}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Họ và tên học sinh *</label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Ví dụ: Nguyễn Minh Khang"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Lớp học *</label>
                  <select
                    required
                    value={formClassId}
                    onChange={(e) => setFormClassId(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="" disabled>
                      Chọn lớp
                    </option>
                    {classrooms.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} (Khối {c.grade})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Mã học sinh {editModal.editing ? '(cố định)' : '(để trống tự tạo)'}
                  </label>
                  <input
                    type="text"
                    disabled={Boolean(editModal.editing)}
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    placeholder="Tự động tạo duy nhất"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm disabled:bg-slate-50 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Họ tên phụ huynh</label>
                  <input
                    type="text"
                    value={formParentName}
                    onChange={(e) => setFormParentName(e.target.value)}
                    placeholder="Ví dụ: Nguyễn Văn Minh"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">SĐT phụ huynh</label>
                  <input
                    type="text"
                    value={formParentPhone}
                    onChange={(e) => setFormParentPhone(e.target.value)}
                    placeholder="09xx..."
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditModal({ open: false, editing: null })}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
                >
                  Lưu thông tin
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {detailStudent && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">Hồ sơ học sinh</h3>
              <button
                type="button"
                onClick={() => setDetailStudent(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between py-2 border-b border-slate-100">
                <span className="text-slate-500">Họ và tên</span>
                <span className="font-bold text-slate-900">{detailStudent.fullName}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100">
                <span className="text-slate-500">Mã học sinh</span>
                <span className="font-mono font-bold text-slate-800">{detailStudent.code}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100">
                <span className="text-slate-500">Lớp</span>
                <span className="font-bold text-slate-800">{detailStudent.className}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100">
                <span className="text-slate-500">Phụ huynh</span>
                <span className="font-semibold text-slate-800">{detailStudent.parentName || '—'}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100">
                <span className="text-slate-500">SĐT phụ huynh</span>
                <span className="font-mono text-slate-700">{detailStudent.parentPhone || '—'}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100">
                <span className="text-slate-500">Tài khoản HS</span>
                <span className="font-mono font-bold text-indigo-700">
                  {detailStudent.studentUsername} {detailStudent.studentLocked ? '(Đang khóa)' : ''}
                </span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-500">Tài khoản PH</span>
                <span className="font-mono font-bold text-cyan-700">
                  {detailStudent.parentUsername} {detailStudent.parentLocked ? '(Đang khóa)' : ''}
                </span>
              </div>
            </div>
            <p className="text-xs text-slate-400">
              Mã PIN được bảo mật an toàn trên máy chủ. Dùng nút “PIN HS” / “PIN PH” để cấp mã mới, hoặc dùng “Xuất tài khoản Excel” để tải danh sách tài khoản và mật khẩu.
            </p>
          </div>
        </div>
      )}

      {/* One-time PIN Reveal Modal */}
      {pinReveal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[24px] bg-white shadow-2xl overflow-hidden">
            <div className="bg-amber-400 px-6 py-4 flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-950">{pinReveal.title}</h3>
              <button
                type="button"
                onClick={() => setPinReveal(null)}
                className="p-1 rounded-lg hover:bg-amber-500/40 text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs font-semibold text-amber-900">
                Lưu ý bảo mật: Mã PIN mới chỉ hiển thị <strong>duy nhất một lần</strong> tại đây. Hãy sao chép gửi cho học sinh / phụ huynh trước khi đóng cửa sổ này.
              </div>
              <div className="max-h-72 overflow-y-auto space-y-2.5">
                {pinReveal.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 bg-slate-50"
                  >
                    <div>
                      <div className="text-xs font-bold text-slate-500">{item.label}</div>
                      <div className="font-mono text-sm font-bold text-slate-900 mt-0.5">
                        TK: {item.username} &nbsp;·&nbsp; PIN: <span className="text-indigo-700">{item.pin}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(String(idx), `Tài khoản: ${item.username} | PIN: ${item.pin}`)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      {copiedKey === String(idx) ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === String(idx) ? 'Đã chép' : 'Sao chép'}
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {pinReveal.exportPayload && pinReveal.exportPayload.rows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const filename = buildAccountsWorkbookAndDownload(pinReveal.exportPayload!);
                      setExportNotice(`Đã tải file ${filename} (${pinReveal.exportPayload!.rows.length} học sinh).`);
                    }}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white transition cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Xuất file Excel (.xlsx)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPinReveal(null)}
                  className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
                >
                  Tôi đã lưu mã PIN
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Excel / CSV / Paste Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900">Nhập danh sách học sinh (Excel / CSV / Dán trực tiếp)</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tự kiểm tra trùng mã, báo dòng lỗi và tự cấp 2 tài khoản riêng (Học sinh &amp; Phụ huynh ph.).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={downloadTemplate}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-indigo-600" />
                  Tải tệp mẫu (.xlsx)
                </button>

                <label className="inline-flex items-center gap-2 rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] px-4 py-2.5 text-xs font-bold text-white cursor-pointer">
                  <Upload className="w-4 h-4" />
                  Chọn tệp Excel / CSV
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleImportFile} className="hidden" />
                </label>

                <div className="flex items-center gap-2 ml-auto">
                  <span className="text-xs font-bold text-slate-600">Lớp mặc định:</span>
                  <select
                    value={importDefaultClass}
                    onChange={(e) => setImportDefaultClass(e.target.value)}
                    className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                  >
                    {classrooms.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Hoặc dán trực tiếp từ Excel (mỗi dòng: Họ tên [Tab] Lớp [Tab] Phụ huynh [Tab] SĐT [Tab] Mã HS)
                </label>
                <textarea
                  rows={4}
                  value={pasteText}
                  onChange={(e) => parsePastedText(e.target.value)}
                  placeholder={'Nguyễn Văn A\t12A2\tNguyễn Văn B\t0901112222\nTrần Thị C\t12A2\tTrần Văn D\t0903334444'}
                  className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              {previewRows.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-slate-700">
                      Xem trước: {previewRows.length} dòng · Hợp lệ:{' '}
                      <span className="text-emerald-600">{previewRows.filter((r) => !r.error).length}</span> · Lỗi:{' '}
                      <span className="text-rose-600">{previewRows.filter((r) => r.error).length}</span>
                    </span>
                  </div>
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="p-2.5">#</th>
                          <th className="p-2.5">Họ tên</th>
                          <th className="p-2.5">Lớp</th>
                          <th className="p-2.5">Phụ huynh</th>
                          <th className="p-2.5">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {previewRows.map((r) => (
                          <tr key={r.rowNum} className={r.error ? 'bg-rose-50/70' : ''}>
                            <td className="p-2.5 tabular-nums">{r.rowNum}</td>
                            <td className="p-2.5 font-bold text-slate-900">{r.fullName || '—'}</td>
                            <td className="p-2.5">{r.className || 'Theo lớp mặc định'}</td>
                            <td className="p-2.5">{r.parentName || '—'}</td>
                            <td className="p-2.5">
                              {r.error ? (
                                <span className="font-bold text-rose-600">{r.error}</span>
                              ) : (
                                <span className="font-bold text-emerald-600">Hợp lệ</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="p-5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="rounded-xl bg-white border border-slate-200 hover:bg-slate-100 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={importing || previewRows.filter((r) => !r.error).length === 0}
                onClick={submitImport}
                className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
              >
                {importing
                  ? 'Đang nhập...'
                  : `Lưu ${previewRows.filter((r) => !r.error).length} học sinh hợp lệ`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Student Accounts Excel Modal */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <div className="p-6 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900">Xuất tài khoản &amp; mật khẩu học sinh (Excel)</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tải file .xlsx đầy đủ tên đăng nhập, mã PIN (giữ nguyên số 0 ở đầu) để gửi cho lớp.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
              {exportModalError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-semibold text-rose-700">
                  {exportModalError}
                </div>
              )}

              {/* Scope */}
              <div>
                <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2">
                  1. Chọn phạm vi học sinh
                </label>
                <select
                  value={exportScope}
                  onChange={(e) => setExportScope(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 focus:outline-none focus:border-emerald-500"
                >
                  <option value="all">Tất cả lớp ({students.length} học sinh)</option>
                  {searchQuery.trim() && (
                    <option value="filtered">
                      Theo kết quả tìm kiếm hiện tại ({filteredStudents.length} học sinh)
                    </option>
                  )}
                  {classrooms.map((c) => {
                    const count = students.filter((s) => s.classId === c.id).length;
                    return (
                      <option key={c.id} value={c.id}>
                        Lớp {c.name} ({count} học sinh)
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Account Types */}
              <div>
                <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2">
                  2. Nội dung xuất trong file Excel
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 px-3.5 py-3 cursor-pointer hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={exportIncludeStudent}
                      onChange={(e) => setExportIncludeStudent(e.target.checked)}
                      className="w-4 h-4 rounded accent-emerald-600"
                    />
                    <span className="text-sm font-bold text-slate-800">Tài khoản &amp; PIN Học sinh</span>
                  </label>
                  <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 px-3.5 py-3 cursor-pointer hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={exportIncludeParent}
                      onChange={(e) => setExportIncludeParent(e.target.checked)}
                      className="w-4 h-4 rounded accent-emerald-600"
                    />
                    <span className="text-sm font-bold text-slate-800">Kèm tài khoản &amp; PIN Phụ huynh</span>
                  </label>
                </div>
              </div>

              {/* Password Mode */}
              <div>
                <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2">
                  3. Xử lý mật khẩu (mã PIN 6 số)
                </label>
                <div className="space-y-2.5">
                  <label
                    className={`flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition ${
                      exportPinMode === 'keep_existing'
                        ? 'border-emerald-500 bg-emerald-50/60'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="exportPinMode"
                      checked={exportPinMode === 'keep_existing'}
                      onChange={() => setExportPinMode('keep_existing')}
                      className="mt-0.5 accent-emerald-600"
                    />
                    <div className="text-xs">
                      <div className="font-extrabold text-slate-900 text-sm">
                        Giữ nguyên mật khẩu hiện tại (không đổi PIN đang dùng)
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        {exportPinStats.missingAnyStudents === 0 ? (
                          <span className="text-emerald-700 font-semibold">
                            Đã có sẵn mật khẩu cho đủ {exportPinStats.total}/{exportPinStats.total} học sinh.
                          </span>
                        ) : (
                          <span>
                            Có <strong className="text-amber-700">{exportPinStats.missingAnyStudents}/{exportPinStats.total} học sinh</strong> được tạo trước bản cập nhật này nên chưa có mã PIN lưu sẵn (file sẽ ghi chú cần cấp mới).
                          </span>
                        )}
                      </div>
                    </div>
                  </label>

                  {exportPinStats.missingAnyStudents > 0 && (
                    <label
                      className={`flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition ${
                        exportPinMode === 'reset_missing'
                          ? 'border-indigo-500 bg-indigo-50/60'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="exportPinMode"
                        checked={exportPinMode === 'reset_missing'}
                        onChange={() => setExportPinMode('reset_missing')}
                        className="mt-0.5 accent-indigo-600"
                      />
                      <div className="text-xs">
                        <div className="font-extrabold text-slate-900 text-sm">
                          Chỉ cấp PIN mới cho {exportPinStats.missingAnyStudents} học sinh chưa lưu mật khẩu
                        </div>
                        <div className="text-slate-600 mt-0.5">
                          Giữ nguyên PIN của các em đã có sẵn; chỉ tạo mã PIN 6 số mới cho tài khoản cũ để file Excel đủ 100% mật khẩu.
                        </div>
                      </div>
                    </label>
                  )}

                  <label
                    className={`flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition ${
                      exportPinMode === 'reset_all'
                        ? 'border-amber-500 bg-amber-50/70'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="exportPinMode"
                      checked={exportPinMode === 'reset_all'}
                      onChange={() => setExportPinMode('reset_all')}
                      className="mt-0.5 accent-amber-600"
                    />
                    <div className="text-xs">
                      <div className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                        Cấp lại mật khẩu (PIN) mới cho toàn bộ {exportPinStats.total} học sinh
                      </div>
                      <div className="text-amber-800 mt-0.5">
                        Lưu ý: Mã PIN cũ sẽ hết hiệu lực ngay lập tức sau khi xuất; hãy gửi file Excel mới cho học sinh / phụ huynh.
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            <div className="p-5 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
              <span className="text-xs font-bold text-slate-500 tabular-nums">
                Sẽ xuất: {exportPinStats.total} học sinh
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowExportModal(false)}
                  className="rounded-xl bg-white border border-slate-200 hover:bg-slate-100 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={exporting || exportPinStats.total === 0 || (!exportIncludeStudent && !exportIncludeParent)}
                  onClick={handleExportAccountsExcel}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-5 py-2.5 text-xs font-bold text-white shadow-sm cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  {exporting ? 'Đang tạo file Excel...' : 'Tải file Excel (.xlsx)'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Xác nhận xóa học sinh</h3>
            <p className="text-sm text-slate-600">
              Xóa tài khoản học sinh <strong className="text-slate-900">{confirmDelete.fullName}</strong> ({confirmDelete.code}) và tài khoản phụ huynh đi kèm?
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
                onClick={handleDeleteStudent}
                className="rounded-xl bg-[#dc2646] hover:bg-[#be1b38] px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
              >
                Xóa học sinh
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
