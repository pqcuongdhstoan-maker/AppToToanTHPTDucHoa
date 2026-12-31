import fs from 'fs';
import path from 'path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type {
  Assignment,
  Classroom,
  Exam,
  ParentReport,
  Question,
  SchoolYear,
  StaffTeacherAccount,
  StudentRecord,
  Submission,
} from '../src/types.ts';
import type { StoredTeacherAiSettings } from './aiProvider.ts';
import {
  encryptPinForTeacher,
  generatePin,
  hashSecret,
  type EncryptedPin,
  type PasswordHash,
} from './cryptoUtils.ts';

export interface StoredCredentials {
  studentHash: PasswordHash;
  parentHash: PasswordHash;
  studentPinEnc?: EncryptedPin;
  parentPinEnc?: EncryptedPin;
  studentPinSelfChangedAt?: string;
  tokenVersion?: number;
}

export function createStoredCredentials(studentPin: string, parentPin: string): StoredCredentials {
  return {
    studentHash: hashSecret(studentPin),
    parentHash: hashSecret(parentPin),
    studentPinEnc: encryptPinForTeacher(studentPin),
    parentPinEnc: encryptPinForTeacher(parentPin),
    tokenVersion: 0,
  };
}

export function updateStoredCredentialPin(
  existing: StoredCredentials | undefined,
  target: 'student' | 'parent',
  newPin: string,
): StoredCredentials {
  const base: StoredCredentials = existing
    ? { ...existing }
    : createStoredCredentials(generatePin(6), generatePin(6));
  if (target === 'parent') {
    base.parentHash = hashSecret(newPin);
    base.parentPinEnc = encryptPinForTeacher(newPin);
  } else {
    base.studentHash = hashSecret(newPin);
    base.studentPinEnc = encryptPinForTeacher(newPin);
    delete base.studentPinSelfChangedAt;
    base.tokenVersion = (base.tokenVersion || 0) + 1;
  }
  return base;
}

export const OWNER_ADMIN_KEY = 'owner_admin';

export function getStaffOwnerKey(teacherId: string): string {
  return `staff_${teacherId}`;
}

export interface SheetSyncConfig {
  url: string;
  lastSyncedAt?: string;
  lastSyncSummary?: string;
}

export interface TenantDataSlice {
  schoolYears: SchoolYear[];
  classrooms: Classroom[];
  students: StudentRecord[];
  credentials: Record<string, StoredCredentials>; // keyed by studentId
  exams: Exam[];
  assignments: Assignment[];
  submissions: Submission[];
  parentReports: ParentReport[];
  drawings?: any[];
  aiDrafts?: any[];
  aiSettings?: StoredTeacherAiSettings;
  sheetConfig?: SheetSyncConfig;
}

export interface TeacherTenantSpace extends TenantDataSlice {
  ownerKey: string;
  initializedAt: string;
  drawings: any[];
  aiDrafts: any[];
}

export function createEmptyTenantSpace(ownerKey: string, initializedAt = new Date().toISOString()): TeacherTenantSpace {
  return {
    ownerKey,
    initializedAt,
    schoolYears: [],
    classrooms: [],
    students: [],
    credentials: {},
    exams: [],
    assignments: [],
    submissions: [],
    parentReports: [],
    drawings: [],
    aiDrafts: [],
    aiSettings: undefined,
    sheetConfig: undefined,
  };
}

export interface WorkspaceData extends TenantDataSlice {
  teacher: {
    username: string;
    displayName: string;
    email: string;
    passwordHash: PasswordHash | null;
    ownerVerified: boolean;
    demoEnabled: boolean;
    cloudSyncedAt?: string;
  };
  staffTeachers?: StaffTeacherAccount[];
  staffCredentials?: Record<string, PasswordHash>; // keyed by staffTeacher.id
  /** Strictly isolated per-teacher workspaces keyed by ownerKey (e.g. 'staff_tch_...') */
  teacherWorkspaces?: Record<string, TeacherTenantSpace>;
}

// Completely synthetic Vietnamese student & parent names (never copied from screenshots)
const SYNTHETIC_FAMILY_NAMES = [
  'Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng',
  'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương',
];
const SYNTHETIC_MIDDLE_NAMES = [
  'Minh', 'Gia', 'Bảo', 'Hoàng', 'Ngọc', 'Thanh', 'Thảo', 'Phương', 'Đức', 'Quốc',
  'Khánh', 'Hải', 'Anh', 'Tuấn', 'Lan',
];
const SYNTHETIC_GIVEN_NAMES = [
  'Khang', 'An', 'Linh', 'Huy', 'Vy', 'Nam', 'Trang', 'Phúc', 'Nhi', 'Quân',
  'Châu', 'Kiệt', 'My', 'Đạt', 'Hân', 'Tùng', 'Ngân', 'Khoa', 'Thư', 'Long',
  'Yến', 'Phong', 'Hà', 'Bình', 'Duyên', 'Tâm', 'Sơn', 'Oanh', 'Vinh', 'Mai',
  'Hòa', 'Chi', 'Thịnh', 'Nhung', 'Cường', 'Hương', 'Tài', 'Nga', 'Trung', 'Liên',
  'Dũng', 'Hiền', 'Kiên', 'Trinh', 'Toàn',
];
const PARENT_MIDDLE = ['Văn', 'Thị', 'Quang', 'Thu', 'Hữu', 'Mỹ', 'Tiến', 'Kim'];
const PARENT_GIVEN = ['Minh', 'Hùng', 'Lan', 'Hải', 'Dung', 'Sơn', 'Hoa', 'Tuấn', 'Nga', 'Thành'];

export async function ensureDemoSamplePdfs(pdfDir: string): Promise<void> {
  fs.mkdirSync(pdfDir, { recursive: true });
  await createSamplePdf(
    path.join(pdfDir, 'demo_pdf_essay_4p.pdf'),
    'DE ON TAP KIEM TRA CUOI KI 1 TOAN 12 - TU LUAN (4 TRANG)',
    [
      'Phan I. Khao sat su bien thien va ve do thi ham so\n\nBai 1 (3.0 diem): Cho ham so y = x^3 - 3x^2 + 2.\na) Tim tap xac dinh va tinh dao ham y\'.\nb) Lap bang bien thien va tim cac diem cuc tri cua ham so.\nc) Ve do thi (C) cua ham so.',
      'Phan II. Gia tri lon nhat va gia tri nho nhat\n\nBai 2 (2.5 diem): Tim gia tri lon nhat va gia tri nho nhat cua ham so\nf(x) = x + 4/x tren doan [1; 5].\n\nBai 3 (2.0 diem): Tim tham so m de ham so y = (mx + 1)/(x - 1)\ndong bien tren tung khoang xac dinh.',
      'Phan III. Hinh hoc khong gian - The tich khoi da dien\n\nBai 4 (2.5 diem): Cho hinh chop S.ABCD co day ABCD la hinh vuong\ncanh a, SA vuong goc voi mat phang (ABCD) va SA = a*sqrt(3).\na) Tinh the tich khoi chop S.ABCD theo a.\nb) Tinh goc giua duong thang SC va mat phang (ABCD).',
      'PHAN HUONG DAN CHAM & DAP AN THAM KHAO (CHI DANH CHO GIAO VIEN)\n\nBai 1: y\' = 3x^2 - 6x = 0 <=> x = 0 hoac x = 2.\nCuc dai tai (0; 2), cuc tieu tai (2; -2).\nBai 2: Max f(x) = 29/5 tai x = 5; Min f(x) = 4 tai x = 2.\nBai 4: V = (1/3) * a^2 * a*sqrt(3) = (a^3 * sqrt(3))/3.',
    ],
  );
  await createSamplePdf(
    path.join(pdfDir, 'demo_pdf_essay_4p_student.pdf'),
    'DE ON TAP KIEM TRA CUOI KI 1 TOAN 12 - BAN HOC SINH',
    [
      'Phan I. Khao sat su bien thien va ve do thi ham so\n\nBai 1 (3.0 diem): Cho ham so y = x^3 - 3x^2 + 2.\na) Tim tap xac dinh va tinh dao ham y\'.\nb) Lap bang bien thien va tim cac diem cuc tri cua ham so.\nc) Ve do thi (C) cua ham so.',
      'Phan II. Gia tri lon nhat va gia tri nho nhat\n\nBai 2 (2.5 diem): Tim gia tri lon nhat va gia tri nho nhat cua ham so\nf(x) = x + 4/x tren doan [1; 5].\n\nBai 3 (2.0 diem): Tim tham so m de ham so y = (mx + 1)/(x - 1)\ndong bien tren tung khoang xac dinh.',
      'Phan III. Hinh hoc khong gian - The tich khoi da dien\n\nBai 4 (2.5 diem): Cho hinh chop S.ABCD co day ABCD la hinh vuong\ncanh a, SA vuong goc voi mat phang (ABCD) va SA = a*sqrt(3).\na) Tinh the tich khoi chop S.ABCD theo a.\nb) Tinh goc giua duong thang SC va mat phang (ABCD).',
    ],
  );
  await createSamplePdf(
    path.join(pdfDir, 'demo_pdf_mcq_4p.pdf'),
    'DE ON TAP KIEM TRA CUOI KI 1 TOAN 12 - TRAC NGHIEM (4 TRANG)',
    [
      'PHAN I. TRAC NGHIEM NHIEU LUA CHON (Cau 1 - Cau 7)\n\nCau 1: Tap xac dinh cua ham so y = log_2(x - 1) la:\nA. (1; +oo)    B. [1; +oo)    C. R\\{1}    D. (0; +oo)\n\nCau 2: Nghiem cua phuong trinh 2^(x+1) = 8 la:\nA. x = 1    B. x = 2    C. x = 3    D. x = 4\n\nCau 3: Dao ham cua ham so y = e^(2x) la:\nA. e^(2x)    B. 2e^(2x)    C. 2xe^(2x-1)    D. e^(2x)/2',
      'PHAN I (TIEP THEO) (Cau 8 - Cau 14)\n\nCau 8: Cho a > 0, a != 1. Gia tri log_a(a^5) bang:\nA. 5    B. 1/5    C. a^5    D. 5a\n\nCau 9: Tap nghiem cua bat phuong trinh 3^x > 9 la:\nA. (2; +oo)    B. (-oo; 2)    C. (3; +oo)    D. [2; +oo)\n\nCau 10: So diem cuc tri cua ham so y = x^4 - 2x^2 + 3 la:\nA. 1    B. 2    C. 3    D. 0',
      'PHAN II. DUNG / SAI & TRA LOI NGAN (Cau 15 - Cau 21)\n\nCau 15: Cho ham so f(x) = ln(x^2 + 1). Xet tinh dung sai:\na) Tap xac dinh D = R.\nb) f\'(x) = 2x / (x^2 + 1).\nc) Ham so dong bien tren (0; +oo).\nd) Gia tri nho nhat cua f(x) bang 1.\n\nCau 21 (Tra loi ngan): Tinh gia tri bieu thuc P = log_2(16) + log_3(27).',
      'BANG DAP AN CHI TIET (DA AN KHOI BAN HOC SINH)\n\n1.A  2.B  3.B  4.C  5.A  6.D  7.B\n8.A  9.A  10.C 11.B 12.D 13.A 14.C\n15: a-D, b-D, c-D, d-S | 21: 7',
    ],
  );
  await createSamplePdf(
    path.join(pdfDir, 'demo_pdf_mcq_4p_student.pdf'),
    'DE ON TAP KIEM TRA CUOI KI 1 TOAN 12 - TRAC NGHIEM (BAN HOC SINH)',
    [
      'PHAN I. TRAC NGHIEM NHIEU LUA CHON (Cau 1 - Cau 7)\n\nCau 1: Tap xac dinh cua ham so y = log_2(x - 1) la:\nA. (1; +oo)    B. [1; +oo)    C. R\\{1}    D. (0; +oo)\n\nCau 2: Nghiem cua phuong trinh 2^(x+1) = 8 la:\nA. x = 1    B. x = 2    C. x = 3    D. x = 4\n\nCau 3: Dao ham cua ham so y = e^(2x) la:\nA. e^(2x)    B. 2e^(2x)    C. 2xe^(2x-1)    D. e^(2x)/2',
      'PHAN I (TIEP THEO) (Cau 8 - Cau 14)\n\nCau 8: Cho a > 0, a != 1. Gia tri log_a(a^5) bang:\nA. 5    B. 1/5    C. a^5    D. 5a\n\nCau 9: Tap nghiem cua bat phuong trinh 3^x > 9 la:\nA. (2; +oo)    B. (-oo; 2)    C. (3; +oo)    D. [2; +oo)\n\nCau 10: So diem cuc tri cua ham so y = x^4 - 2x^2 + 3 la:\nA. 1    B. 2    C. 3    D. 0',
      'PHAN II. DUNG / SAI & TRA LOI NGAN (Cau 15 - Cau 21)\n\nCau 15: Cho ham so f(x) = ln(x^2 + 1). Xet tinh dung sai:\na) Tap xac dinh D = R.\nb) f\'(x) = 2x / (x^2 + 1).\nc) Ham so dong bien tren (0; +oo).\nd) Gia tri nho nhat cua f(x) bang 1.\n\nCau 21 (Tra loi ngan): Tinh gia tri bieu thuc P = log_2(16) + log_3(27).',
    ],
  );
}

async function createSamplePdf(filePath: string, headerTitle: string, pagesContent: string[]): Promise<void> {
  if (fs.existsSync(filePath)) return;
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  pagesContent.forEach((content, idx) => {
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const { width, height } = page.getSize();

    // Header band
    page.drawRectangle({
      x: 40,
      y: height - 92,
      width: width - 80,
      height: 52,
      color: rgb(0.94, 0.96, 1),
    });
    page.drawText('TOAN THAY CUONG - THPT LOP 10, 11, 12', {
      x: 54,
      y: height - 60,
      size: 11,
      font: fontBold,
      color: rgb(0.24, 0.25, 0.72),
    });
    page.drawText(headerTitle, {
      x: 54,
      y: height - 78,
      size: 10,
      font: fontRegular,
      color: rgb(0.12, 0.16, 0.28),
    });

    const lines = content.split('\n');
    let y = height - 132;
    for (const line of lines) {
      const isHeading = line.startsWith('Phan') || line.startsWith('PHAN') || line.startsWith('BANG DAP AN');
      page.drawText(line, {
        x: 54,
        y,
        size: isHeading ? 12 : 11,
        font: isHeading ? fontBold : fontRegular,
        color: isHeading ? rgb(0.15, 0.22, 0.55) : rgb(0.1, 0.12, 0.18),
      });
      y -= isHeading ? 24 : 20;
    }

    page.drawText(`Trang ${idx + 1} / ${pagesContent.length}`, {
      x: width / 2 - 30,
      y: 32,
      size: 9,
      font: fontRegular,
      color: rgb(0.45, 0.5, 0.6),
    });
  });

  const bytes = await pdfDoc.save();
  fs.writeFileSync(filePath, bytes);
}

export function buildDemoWorkspace(): WorkspaceData {
  const now = new Date();
  const createdAt = now.toISOString();
  const yearId = 'sy_demo_2026_2027';
  const classId = 'cls_demo_12a2';

  const schoolYears: SchoolYear[] = [
    { id: yearId, name: '2026-2027', createdAt },
  ];

  const classrooms: Classroom[] = [
    { id: classId, name: '12A2', grade: 12, schoolYearId: yearId, createdAt },
  ];

  const students: StudentRecord[] = [];
  const credentials: Record<string, StoredCredentials> = {};

  // Hash once for demo speed (45 students) — demo PINs: 123456 (student), 654321 (parent)
  const demoStudentPinHash = hashSecret('123456');
  const demoParentPinHash = hashSecret('654321');

  for (let i = 1; i <= 45; i++) {
    const padded = String(i).padStart(4, '0');
    const id = `stu_demo_${padded}`;
    const code = `TC12A2-${padded}`;
    const studentUsername = `tc12a2-${padded}`;
    const parentUsername = `ph.tc12a2-${padded}`;

    const fam = SYNTHETIC_FAMILY_NAMES[(i - 1) % SYNTHETIC_FAMILY_NAMES.length];
    const mid = SYNTHETIC_MIDDLE_NAMES[(i - 1) % SYNTHETIC_MIDDLE_NAMES.length];
    const given = SYNTHETIC_GIVEN_NAMES[(i - 1) % SYNTHETIC_GIVEN_NAMES.length];
    const fullName = i === 1 ? 'Nguyễn Minh Khang' : `${fam} ${mid} ${given}`;

    const pMid = PARENT_MIDDLE[(i - 1) % PARENT_MIDDLE.length];
    const pGiven = PARENT_GIVEN[(i - 1) % PARENT_GIVEN.length];
    const parentName = i === 1 ? 'Nguyễn Văn Minh' : `${fam} ${pMid} ${pGiven}`;

    students.push({
      id,
      code,
      fullName,
      classId,
      parentName,
      parentPhone: `090${String(1000000 + i * 7919).slice(0, 7)}`,
      studentUsername,
      parentUsername,
      studentLocked: false,
      parentLocked: false,
      createdAt,
    });

    credentials[id] = {
      studentHash: demoStudentPinHash,
      parentHash: demoParentPinHash,
      studentPinEnc: encryptPinForTeacher('123456'),
      parentPinEnc: encryptPinForTeacher('654321'),
    };
  }

  const allStudentIds = students.map((s) => s.id);
  const demoPrimaryStudentId = students[0].id; // TC12A2-0001

  // Build 21 questions for Exam 2 (PDF 4 trang)
  const exam2Questions: Question[] = [];
  const mcqKeys: ('A' | 'B' | 'C' | 'D')[] = ['A', 'B', 'B', 'C', 'A', 'D', 'B', 'A', 'A', 'C', 'B', 'D', 'A', 'C'];
  for (let q = 1; q <= 14; q++) {
    exam2Questions.push({
      id: `q_demo_ex2_${q}`,
      number: q,
      section: 'Phần I. Trắc nghiệm nhiều lựa chọn',
      type: 'mcq',
      prompt: `Câu ${q} (xem nội dung chi tiết trên trang đề PDF gốc)`,
      options: [
        { key: 'A', text: 'Phương án A' },
        { key: 'B', text: 'Phương án B' },
        { key: 'C', text: 'Phương án C' },
        { key: 'D', text: 'Phương án D' },
      ],
      correctAnswer: mcqKeys[q - 1],
      points: 0.4,
      difficulty: q <= 7 ? 'Nhận biết' : 'Thông hiểu',
      topic: 'Mũ & Logarit',
      answerApproved: true,
    });
  }
  for (let q = 15; q <= 18; q++) {
    exam2Questions.push({
      id: `q_demo_ex2_${q}`,
      number: q,
      section: 'Phần II. Trắc nghiệm đúng / sai',
      type: 'true_false',
      prompt: `Câu ${q} (xem các mệnh đề a, b, c, d trên đề PDF gốc)`,
      subItems: [
        { key: 'a', text: 'Ý a)', correct: true, points: 0.15 },
        { key: 'b', text: 'Ý b)', correct: true, points: 0.15 },
        { key: 'c', text: 'Ý c)', correct: true, points: 0.15 },
        { key: 'd', text: 'Ý d)', correct: false, points: 0.15 },
      ],
      points: 0.6,
      difficulty: 'Vận dụng',
      topic: 'Hàm số & Đạo hàm',
      answerApproved: true,
    });
  }
  for (let q = 19; q <= 21; q++) {
    exam2Questions.push({
      id: `q_demo_ex2_${q}`,
      number: q,
      section: 'Phần III. Trả lời ngắn',
      type: 'short_answer',
      prompt: `Câu ${q} (nhập kết quả số theo đề PDF gốc)`,
      correctAnswer: q === 21 ? '7' : String(q - 15),
      points: q === 21 ? 0.8 : 0.6,
      difficulty: 'Vận dụng cao',
      topic: 'Mũ & Logarit',
      answerApproved: true,
    });
  }

  const exams: Exam[] = [
    {
      id: 'exam_demo_pdf_essay',
      title: 'ĐỀ ÔN TẬP KIỂM TRA CUỐI KÌ 1 TOÁN 12 (TỰ LUẬN)',
      grade: 12,
      category: 'Bài tập về nhà',
      source: 'pdf',
      difficulty: 'Thông hiểu',
      topic: 'Hàm số & Đạo hàm',
      durationMinutes: 30,
      maxAttempts: 1,
      maxScore: 10,
      status: 'published',
      pdfMode: 'general_essay',
      pdfOriginalFileId: 'demo_pdf_essay_4p',
      pdfStudentFileId: 'demo_pdf_essay_4p_student',
      pdfPageCount: 4,
      pdfStudentPreviewConfirmed: true,
      pdfExcludedPages: [4],
      pdfRedactions: [],
      questions: [
        {
          id: 'q_demo_essay_main',
          number: 1,
          type: 'essay',
          prompt: 'Làm toàn bộ bài tự luận theo đề PDF đính kèm và nộp bài giải của em.',
          points: 10,
          difficulty: 'Thông hiểu',
          topic: 'Hàm số & Đạo hàm',
          answerApproved: false,
        },
      ],
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'exam_demo_pdf_mcq',
      title: 'ĐỀ ÔN TẬP KIỂM TRA CUỐI KÌ 1 TOÁN 12 (21 CÂU)',
      grade: 12,
      category: 'Bài tập về nhà',
      source: 'pdf',
      difficulty: 'Vận dụng',
      topic: 'Mũ & Logarit',
      durationMinutes: 90,
      maxAttempts: 1,
      maxScore: 10,
      status: 'published',
      pdfMode: 'answer_sheet',
      pdfOriginalFileId: 'demo_pdf_mcq_4p',
      pdfStudentFileId: 'demo_pdf_mcq_4p_student',
      pdfPageCount: 4,
      pdfStudentPreviewConfirmed: true,
      pdfExcludedPages: [4],
      pdfRedactions: [],
      questions: exam2Questions,
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'exam_demo_trial_2q',
      title: 'Bài thử 2 câu',
      grade: 12,
      category: 'Kiểm tra 15 phút',
      source: 'manual',
      difficulty: 'Nhận biết',
      topic: 'Số học & Đại số cơ bản',
      durationMinutes: 15,
      maxAttempts: 1,
      maxScore: 10,
      status: 'published',
      questions: [
        {
          id: 'q_trial_1',
          number: 1,
          section: 'Phần I. Trắc nghiệm',
          type: 'mcq',
          prompt: '2 + 3 bằng bao nhiêu?',
          options: [
            { key: 'A', text: '4' },
            { key: 'B', text: '5' },
            { key: 'C', text: '6' },
            { key: 'D', text: '7' },
          ],
          correctAnswer: 'B',
          solution: 'Ta có $2 + 3 = 5$. Chọn đáp án B.',
          points: 5,
          difficulty: 'Nhận biết',
          topic: 'Số học & Đại số cơ bản',
          answerApproved: true,
        },
        {
          id: 'q_trial_2',
          number: 2,
          section: 'Phần II. Trả lời ngắn',
          type: 'short_answer',
          prompt: 'Tính $3^2$',
          correctAnswer: '9',
          solution: 'Ta có $3^2 = 3 \\times 3 = 9$.',
          points: 5,
          difficulty: 'Nhận biết',
          topic: 'Số học & Đại số cơ bản',
          answerApproved: true,
        },
      ],
      createdAt,
      updatedAt: createdAt,
    },
  ];

  const openTime = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const closeTime = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();

  // Exactly 3 assignments: 45 recipients, 45 recipients, and 1 recipient -> 91 pending initially!
  const assignments: Assignment[] = [
    {
      id: 'asg_demo_trial_2q',
      title: 'Bài thử 2 câu',
      examId: 'exam_demo_trial_2q',
      classIds: [],
      studentIds: [demoPrimaryStudentId],
      recipientIds: [demoPrimaryStudentId],
      openAt: openTime,
      closeAt: closeTime,
      durationMinutes: 15,
      maxAttempts: 1,
      showScorePolicy: 'after_submit',
      showAnswerPolicy: 'after_submit',
      closedManually: false,
      createdAt,
    },
    {
      id: 'asg_demo_essay_45',
      title: 'ĐỀ ÔN TẬP KIỂM TRA CUỐI KÌ 1 TOÁN 12 (TỰ LUẬN)',
      examId: 'exam_demo_pdf_essay',
      classIds: [classId],
      studentIds: [],
      recipientIds: [...allStudentIds],
      openAt: openTime,
      closeAt: closeTime,
      durationMinutes: 30,
      maxAttempts: 1,
      showScorePolicy: 'teacher_publish',
      showAnswerPolicy: 'after_close',
      closedManually: false,
      createdAt,
    },
    {
      id: 'asg_demo_mcq_45',
      title: 'ĐỀ ÔN TẬP KIỂM TRA CUỐI KÌ 1 TOÁN 12 (21 CÂU)',
      examId: 'exam_demo_pdf_mcq',
      classIds: [classId],
      studentIds: [],
      recipientIds: [...allStudentIds],
      openAt: openTime,
      closeAt: closeTime,
      durationMinutes: 90,
      maxAttempts: 1,
      showScorePolicy: 'after_submit',
      showAnswerPolicy: 'after_close',
      closedManually: false,
      createdAt,
    },
  ];

  return {
    teacher: {
      username: 'thaycuong.demo',
      displayName: 'Thầy Cường (Dùng thử)',
      email: 'demo@toanthaycuong.local',
      passwordHash: hashSecret('Demo@2026'),
      ownerVerified: true,
      demoEnabled: true,
    },
    schoolYears,
    classrooms,
    students,
    credentials,
    exams,
    assignments,
    submissions: [],
    parentReports: [],
    drawings: [],
    staffTeachers: [],
    staffCredentials: {},
    teacherWorkspaces: {},
  };
}

export function buildEmptyRealWorkspace(): WorkspaceData {
  const ownerEmail = process.env.OWNER_EMAIL || 'pqcuong.dhstoan@gmail.com';
  const envPass = process.env.TEACHER_ADMIN_PASSCODE?.trim();
  return {
    teacher: {
      username: 'thaycuong',
      displayName: 'Thầy Cường',
      email: ownerEmail,
      passwordHash: envPass ? hashSecret(envPass) : null,
      ownerVerified: Boolean(envPass),
      demoEnabled: true,
    },
    schoolYears: [],
    classrooms: [],
    students: [],
    credentials: {},
    exams: [],
    assignments: [],
    submissions: [],
    parentReports: [],
    drawings: [],
    staffTeachers: [],
    staffCredentials: {},
    teacherWorkspaces: {},
  };
}
