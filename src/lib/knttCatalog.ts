import type { DifficultyLevel, ExamCategory, GradeLevel, Question } from '../types';

export interface KnttLesson {
  grade: GradeLevel;
  volume: 1 | 2;
  chapter: string;
  chapterTitle: string;
  no: number;
  id: string;
  title: string;
}

export interface KnttChapterGroup {
  grade: GradeLevel;
  volume: 1 | 2;
  chapter: string;
  chapterTitle: string;
  lessons: KnttLesson[];
}

export interface KnttKnowledgeScope {
  series: 'KNTT';
  grade: GradeLevel;
  lessonIds: string[];
  detail?: string;
}

export interface CanonicalKnttScope {
  series: 'KNTT';
  grade: GradeLevel;
  lessonIds: string[];
  detail: string;
  lessons: KnttLesson[];
  limited: boolean;
}

/**
 * Official SGK Toán Kết nối tri thức với cuộc sống (79 lessons, 24 chapters, 6 volumes).
 * Toán 10: 9 chương, 27 bài (Tập 1: Bài 1–14, Tập 2: Bài 15–27)
 * Toán 11: 9 chương, 33 bài (Tập 1: Bài 1–17, Tập 2: Bài 18–33)
 * Toán 12: 6 chương, 19 bài (Tập 1: Bài 1–10, Tập 2: Bài 11–19)
 */
export const KNTT_CATALOG: readonly KnttLesson[] = [
  // ===================== TOÁN 10 =====================
  { grade: 10, volume: 1, chapter: 'I', chapterTitle: 'Mệnh đề và tập hợp', no: 1, id: 'KNTT-10-B01', title: 'Mệnh đề' },
  { grade: 10, volume: 1, chapter: 'I', chapterTitle: 'Mệnh đề và tập hợp', no: 2, id: 'KNTT-10-B02', title: 'Tập hợp và các phép toán trên tập hợp' },
  { grade: 10, volume: 1, chapter: 'II', chapterTitle: 'Bất phương trình và hệ bất phương trình bậc nhất hai ẩn', no: 3, id: 'KNTT-10-B03', title: 'Bất phương trình bậc nhất hai ẩn' },
  { grade: 10, volume: 1, chapter: 'II', chapterTitle: 'Bất phương trình và hệ bất phương trình bậc nhất hai ẩn', no: 4, id: 'KNTT-10-B04', title: 'Hệ bất phương trình bậc nhất hai ẩn' },
  { grade: 10, volume: 1, chapter: 'III', chapterTitle: 'Hệ thức lượng trong tam giác', no: 5, id: 'KNTT-10-B05', title: 'Giá trị lượng giác của một góc từ 0° đến 180°' },
  { grade: 10, volume: 1, chapter: 'III', chapterTitle: 'Hệ thức lượng trong tam giác', no: 6, id: 'KNTT-10-B06', title: 'Hệ thức lượng trong tam giác' },
  { grade: 10, volume: 1, chapter: 'IV', chapterTitle: 'Vectơ', no: 7, id: 'KNTT-10-B07', title: 'Các khái niệm mở đầu' },
  { grade: 10, volume: 1, chapter: 'IV', chapterTitle: 'Vectơ', no: 8, id: 'KNTT-10-B08', title: 'Tổng và hiệu của hai vectơ' },
  { grade: 10, volume: 1, chapter: 'IV', chapterTitle: 'Vectơ', no: 9, id: 'KNTT-10-B09', title: 'Tích của một vectơ với một số' },
  { grade: 10, volume: 1, chapter: 'IV', chapterTitle: 'Vectơ', no: 10, id: 'KNTT-10-B10', title: 'Vectơ trong mặt phẳng toạ độ' },
  { grade: 10, volume: 1, chapter: 'IV', chapterTitle: 'Vectơ', no: 11, id: 'KNTT-10-B11', title: 'Tích vô hướng của hai vectơ' },
  { grade: 10, volume: 1, chapter: 'V', chapterTitle: 'Các số đặc trưng của mẫu số liệu không ghép nhóm', no: 12, id: 'KNTT-10-B12', title: 'Số gần đúng và sai số' },
  { grade: 10, volume: 1, chapter: 'V', chapterTitle: 'Các số đặc trưng của mẫu số liệu không ghép nhóm', no: 13, id: 'KNTT-10-B13', title: 'Các số đặc trưng đo xu thế trung tâm' },
  { grade: 10, volume: 1, chapter: 'V', chapterTitle: 'Các số đặc trưng của mẫu số liệu không ghép nhóm', no: 14, id: 'KNTT-10-B14', title: 'Các số đặc trưng đo độ phân tán' },
  { grade: 10, volume: 2, chapter: 'VI', chapterTitle: 'Hàm số, đồ thị và ứng dụng', no: 15, id: 'KNTT-10-B15', title: 'Hàm số' },
  { grade: 10, volume: 2, chapter: 'VI', chapterTitle: 'Hàm số, đồ thị và ứng dụng', no: 16, id: 'KNTT-10-B16', title: 'Hàm số bậc hai' },
  { grade: 10, volume: 2, chapter: 'VI', chapterTitle: 'Hàm số, đồ thị và ứng dụng', no: 17, id: 'KNTT-10-B17', title: 'Dấu của tam thức bậc hai' },
  { grade: 10, volume: 2, chapter: 'VI', chapterTitle: 'Hàm số, đồ thị và ứng dụng', no: 18, id: 'KNTT-10-B18', title: 'Phương trình quy về phương trình bậc hai' },
  { grade: 10, volume: 2, chapter: 'VII', chapterTitle: 'Phương pháp toạ độ trong mặt phẳng', no: 19, id: 'KNTT-10-B19', title: 'Phương trình đường thẳng' },
  { grade: 10, volume: 2, chapter: 'VII', chapterTitle: 'Phương pháp toạ độ trong mặt phẳng', no: 20, id: 'KNTT-10-B20', title: 'Vị trí tương đối giữa hai đường thẳng. Góc và khoảng cách' },
  { grade: 10, volume: 2, chapter: 'VII', chapterTitle: 'Phương pháp toạ độ trong mặt phẳng', no: 21, id: 'KNTT-10-B21', title: 'Đường tròn trong mặt phẳng toạ độ' },
  { grade: 10, volume: 2, chapter: 'VII', chapterTitle: 'Phương pháp toạ độ trong mặt phẳng', no: 22, id: 'KNTT-10-B22', title: 'Ba đường conic' },
  { grade: 10, volume: 2, chapter: 'VIII', chapterTitle: 'Đại số tổ hợp', no: 23, id: 'KNTT-10-B23', title: 'Quy tắc đếm' },
  { grade: 10, volume: 2, chapter: 'VIII', chapterTitle: 'Đại số tổ hợp', no: 24, id: 'KNTT-10-B24', title: 'Hoán vị, chỉnh hợp và tổ hợp' },
  { grade: 10, volume: 2, chapter: 'VIII', chapterTitle: 'Đại số tổ hợp', no: 25, id: 'KNTT-10-B25', title: 'Nhị thức Newton' },
  { grade: 10, volume: 2, chapter: 'IX', chapterTitle: 'Tính xác suất theo định nghĩa cổ điển', no: 26, id: 'KNTT-10-B26', title: 'Biến cố và định nghĩa cổ điển của xác suất' },
  { grade: 10, volume: 2, chapter: 'IX', chapterTitle: 'Tính xác suất theo định nghĩa cổ điển', no: 27, id: 'KNTT-10-B27', title: 'Thực hành tính xác suất theo định nghĩa cổ điển' },

  // ===================== TOÁN 11 =====================
  { grade: 11, volume: 1, chapter: 'I', chapterTitle: 'Hàm số lượng giác và phương trình lượng giác', no: 1, id: 'KNTT-11-B01', title: 'Giá trị lượng giác của góc lượng giác' },
  { grade: 11, volume: 1, chapter: 'I', chapterTitle: 'Hàm số lượng giác và phương trình lượng giác', no: 2, id: 'KNTT-11-B02', title: 'Công thức lượng giác' },
  { grade: 11, volume: 1, chapter: 'I', chapterTitle: 'Hàm số lượng giác và phương trình lượng giác', no: 3, id: 'KNTT-11-B03', title: 'Hàm số lượng giác' },
  { grade: 11, volume: 1, chapter: 'I', chapterTitle: 'Hàm số lượng giác và phương trình lượng giác', no: 4, id: 'KNTT-11-B04', title: 'Phương trình lượng giác cơ bản' },
  { grade: 11, volume: 1, chapter: 'II', chapterTitle: 'Dãy số. Cấp số cộng và cấp số nhân', no: 5, id: 'KNTT-11-B05', title: 'Dãy số' },
  { grade: 11, volume: 1, chapter: 'II', chapterTitle: 'Dãy số. Cấp số cộng và cấp số nhân', no: 6, id: 'KNTT-11-B06', title: 'Cấp số cộng' },
  { grade: 11, volume: 1, chapter: 'II', chapterTitle: 'Dãy số. Cấp số cộng và cấp số nhân', no: 7, id: 'KNTT-11-B07', title: 'Cấp số nhân' },
  { grade: 11, volume: 1, chapter: 'III', chapterTitle: 'Các số đặc trưng đo xu thế trung tâm của mẫu số liệu ghép nhóm', no: 8, id: 'KNTT-11-B08', title: 'Mẫu số liệu ghép nhóm' },
  { grade: 11, volume: 1, chapter: 'III', chapterTitle: 'Các số đặc trưng đo xu thế trung tâm của mẫu số liệu ghép nhóm', no: 9, id: 'KNTT-11-B09', title: 'Các số đặc trưng đo xu thế trung tâm' },
  { grade: 11, volume: 1, chapter: 'IV', chapterTitle: 'Quan hệ song song trong không gian', no: 10, id: 'KNTT-11-B10', title: 'Đường thẳng và mặt phẳng trong không gian' },
  { grade: 11, volume: 1, chapter: 'IV', chapterTitle: 'Quan hệ song song trong không gian', no: 11, id: 'KNTT-11-B11', title: 'Hai đường thẳng song song' },
  { grade: 11, volume: 1, chapter: 'IV', chapterTitle: 'Quan hệ song song trong không gian', no: 12, id: 'KNTT-11-B12', title: 'Đường thẳng và mặt phẳng song song' },
  { grade: 11, volume: 1, chapter: 'IV', chapterTitle: 'Quan hệ song song trong không gian', no: 13, id: 'KNTT-11-B13', title: 'Hai mặt phẳng song song' },
  { grade: 11, volume: 1, chapter: 'IV', chapterTitle: 'Quan hệ song song trong không gian', no: 14, id: 'KNTT-11-B14', title: 'Phép chiếu song song' },
  { grade: 11, volume: 1, chapter: 'V', chapterTitle: 'Giới hạn. Hàm số liên tục', no: 15, id: 'KNTT-11-B15', title: 'Giới hạn của dãy số' },
  { grade: 11, volume: 1, chapter: 'V', chapterTitle: 'Giới hạn. Hàm số liên tục', no: 16, id: 'KNTT-11-B16', title: 'Giới hạn của hàm số' },
  { grade: 11, volume: 1, chapter: 'V', chapterTitle: 'Giới hạn. Hàm số liên tục', no: 17, id: 'KNTT-11-B17', title: 'Hàm số liên tục' },
  { grade: 11, volume: 2, chapter: 'VI', chapterTitle: 'Hàm số mũ và hàm số lôgarit', no: 18, id: 'KNTT-11-B18', title: 'Luỹ thừa với số mũ thực' },
  { grade: 11, volume: 2, chapter: 'VI', chapterTitle: 'Hàm số mũ và hàm số lôgarit', no: 19, id: 'KNTT-11-B19', title: 'Lôgarit' },
  { grade: 11, volume: 2, chapter: 'VI', chapterTitle: 'Hàm số mũ và hàm số lôgarit', no: 20, id: 'KNTT-11-B20', title: 'Hàm số mũ và hàm số lôgarit' },
  { grade: 11, volume: 2, chapter: 'VI', chapterTitle: 'Hàm số mũ và hàm số lôgarit', no: 21, id: 'KNTT-11-B21', title: 'Phương trình, bất phương trình mũ và lôgarit' },
  { grade: 11, volume: 2, chapter: 'VII', chapterTitle: 'Quan hệ vuông góc trong không gian', no: 22, id: 'KNTT-11-B22', title: 'Hai đường thẳng vuông góc' },
  { grade: 11, volume: 2, chapter: 'VII', chapterTitle: 'Quan hệ vuông góc trong không gian', no: 23, id: 'KNTT-11-B23', title: 'Đường thẳng vuông góc với mặt phẳng' },
  { grade: 11, volume: 2, chapter: 'VII', chapterTitle: 'Quan hệ vuông góc trong không gian', no: 24, id: 'KNTT-11-B24', title: 'Phép chiếu vuông góc. Góc giữa đường thẳng và mặt phẳng' },
  { grade: 11, volume: 2, chapter: 'VII', chapterTitle: 'Quan hệ vuông góc trong không gian', no: 25, id: 'KNTT-11-B25', title: 'Hai mặt phẳng vuông góc' },
  { grade: 11, volume: 2, chapter: 'VII', chapterTitle: 'Quan hệ vuông góc trong không gian', no: 26, id: 'KNTT-11-B26', title: 'Khoảng cách' },
  { grade: 11, volume: 2, chapter: 'VII', chapterTitle: 'Quan hệ vuông góc trong không gian', no: 27, id: 'KNTT-11-B27', title: 'Thể tích' },
  { grade: 11, volume: 2, chapter: 'VIII', chapterTitle: 'Các quy tắc tính xác suất', no: 28, id: 'KNTT-11-B28', title: 'Biến cố hợp, biến cố giao, biến cố độc lập' },
  { grade: 11, volume: 2, chapter: 'VIII', chapterTitle: 'Các quy tắc tính xác suất', no: 29, id: 'KNTT-11-B29', title: 'Công thức cộng xác suất' },
  { grade: 11, volume: 2, chapter: 'VIII', chapterTitle: 'Các quy tắc tính xác suất', no: 30, id: 'KNTT-11-B30', title: 'Công thức nhân xác suất cho hai biến cố độc lập' },
  { grade: 11, volume: 2, chapter: 'IX', chapterTitle: 'Đạo hàm', no: 31, id: 'KNTT-11-B31', title: 'Định nghĩa và ý nghĩa của đạo hàm' },
  { grade: 11, volume: 2, chapter: 'IX', chapterTitle: 'Đạo hàm', no: 32, id: 'KNTT-11-B32', title: 'Các quy tắc tính đạo hàm' },
  { grade: 11, volume: 2, chapter: 'IX', chapterTitle: 'Đạo hàm', no: 33, id: 'KNTT-11-B33', title: 'Đạo hàm cấp hai' },

  // ===================== TOÁN 12 =====================
  { grade: 12, volume: 1, chapter: 'I', chapterTitle: 'Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số', no: 1, id: 'KNTT-12-B01', title: 'Tính đơn điệu và cực trị của hàm số' },
  { grade: 12, volume: 1, chapter: 'I', chapterTitle: 'Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số', no: 2, id: 'KNTT-12-B02', title: 'Giá trị lớn nhất và giá trị nhỏ nhất của hàm số' },
  { grade: 12, volume: 1, chapter: 'I', chapterTitle: 'Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số', no: 3, id: 'KNTT-12-B03', title: 'Đường tiệm cận của đồ thị hàm số' },
  { grade: 12, volume: 1, chapter: 'I', chapterTitle: 'Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số', no: 4, id: 'KNTT-12-B04', title: 'Khảo sát sự biến thiên và vẽ đồ thị của hàm số' },
  { grade: 12, volume: 1, chapter: 'I', chapterTitle: 'Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số', no: 5, id: 'KNTT-12-B05', title: 'Ứng dụng đạo hàm để giải quyết một số vấn đề liên quan đến thực tiễn' },
  { grade: 12, volume: 1, chapter: 'II', chapterTitle: 'Vectơ và hệ trục toạ độ trong không gian', no: 6, id: 'KNTT-12-B06', title: 'Vectơ trong không gian' },
  { grade: 12, volume: 1, chapter: 'II', chapterTitle: 'Vectơ và hệ trục toạ độ trong không gian', no: 7, id: 'KNTT-12-B07', title: 'Hệ trục toạ độ trong không gian' },
  { grade: 12, volume: 1, chapter: 'II', chapterTitle: 'Vectơ và hệ trục toạ độ trong không gian', no: 8, id: 'KNTT-12-B08', title: 'Biểu thức toạ độ của các phép toán vectơ' },
  { grade: 12, volume: 1, chapter: 'III', chapterTitle: 'Các số đặc trưng đo mức độ phân tán của mẫu số liệu ghép nhóm', no: 9, id: 'KNTT-12-B09', title: 'Khoảng biến thiên và khoảng tứ phân vị' },
  { grade: 12, volume: 1, chapter: 'III', chapterTitle: 'Các số đặc trưng đo mức độ phân tán của mẫu số liệu ghép nhóm', no: 10, id: 'KNTT-12-B10', title: 'Phương sai và độ lệch chuẩn' },
  { grade: 12, volume: 2, chapter: 'IV', chapterTitle: 'Nguyên hàm và tích phân', no: 11, id: 'KNTT-12-B11', title: 'Nguyên hàm' },
  { grade: 12, volume: 2, chapter: 'IV', chapterTitle: 'Nguyên hàm và tích phân', no: 12, id: 'KNTT-12-B12', title: 'Tích phân' },
  { grade: 12, volume: 2, chapter: 'IV', chapterTitle: 'Nguyên hàm và tích phân', no: 13, id: 'KNTT-12-B13', title: 'Ứng dụng hình học của tích phân' },
  { grade: 12, volume: 2, chapter: 'V', chapterTitle: 'Phương pháp toạ độ trong không gian', no: 14, id: 'KNTT-12-B14', title: 'Phương trình mặt phẳng' },
  { grade: 12, volume: 2, chapter: 'V', chapterTitle: 'Phương pháp toạ độ trong không gian', no: 15, id: 'KNTT-12-B15', title: 'Phương trình đường thẳng trong không gian' },
  { grade: 12, volume: 2, chapter: 'V', chapterTitle: 'Phương pháp toạ độ trong không gian', no: 16, id: 'KNTT-12-B16', title: 'Công thức tính góc trong không gian' },
  { grade: 12, volume: 2, chapter: 'V', chapterTitle: 'Phương pháp toạ độ trong không gian', no: 17, id: 'KNTT-12-B17', title: 'Phương trình mặt cầu' },
  { grade: 12, volume: 2, chapter: 'VI', chapterTitle: 'Xác suất có điều kiện', no: 18, id: 'KNTT-12-B18', title: 'Xác suất có điều kiện' },
  { grade: 12, volume: 2, chapter: 'VI', chapterTitle: 'Xác suất có điều kiện', no: 19, id: 'KNTT-12-B19', title: 'Công thức xác suất toàn phần và công thức Bayes' },
] as const;

const LESSON_BY_ID = new Map<string, KnttLesson>(KNTT_CATALOG.map((l) => [l.id, l]));

export function cleanVnText(t: unknown): string {
  return String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getKnttLessonsByGrade(grade: GradeLevel): KnttLesson[] {
  if (![10, 11, 12].includes(grade)) {
    throw new Error('Chọn đúng khối 10, 11 hoặc 12.');
  }
  return KNTT_CATALOG.filter((l) => l.grade === grade);
}

export function getKnttLessonById(id: string): KnttLesson | undefined {
  return LESSON_BY_ID.get(id);
}

export function getKnttChaptersByGrade(grade: GradeLevel): KnttChapterGroup[] {
  const lessons = getKnttLessonsByGrade(grade);
  const groups: KnttChapterGroup[] = [];
  for (const l of lessons) {
    let g = groups.find((x) => x.chapter === l.chapter && x.volume === l.volume);
    if (!g) {
      g = {
        grade: l.grade,
        volume: l.volume,
        chapter: l.chapter,
        chapterTitle: l.chapterTitle,
        lessons: [],
      };
      groups.push(g);
    }
    g.lessons.push(l);
  }
  return groups;
}

/**
 * Validates and canonicalizes a KNTT scope object.
 * Strictly rejects any lesson ID that does not belong to the chosen grade.
 */
export function canonicalizeKnttScope(raw: {
  series?: string;
  grade: GradeLevel;
  lessonIds?: string[];
  detail?: string;
}): CanonicalKnttScope {
  if (!raw || (raw.series && raw.series !== 'KNTT')) {
    throw new Error('Phạm vi kiến thức chưa hợp lệ.');
  }
  const grade = Number(raw.grade) as GradeLevel;
  if (![10, 11, 12].includes(grade)) {
    throw new Error('Chọn đúng khối 10, 11 hoặc 12.');
  }
  const rawIds = Array.isArray(raw.lessonIds) ? raw.lessonIds : [];
  const detail = typeof raw.detail === 'string' ? raw.detail : '';
  if (detail.length > 1200) {
    throw new Error('Phạm vi kiến thức chi tiết tối đa 1.200 ký tự.');
  }
  const idSet = new Set(rawIds.map((x) => String(x || '').trim()).filter(Boolean));
  const gradeLessons = getKnttLessonsByGrade(grade);
  const lessons = gradeLessons.filter((l) => idSet.has(l.id));
  if (lessons.length !== idSet.size) {
    throw new Error('Bài học không thuộc khối đã chọn.');
  }
  const trimmedDetail = detail.trim();
  return {
    series: 'KNTT',
    grade,
    lessonIds: lessons.map((l) => l.id),
    detail: trimmedDetail,
    lessons,
    limited: Boolean(lessons.length || trimmedDetail),
  };
}

/**
 * Safe variant that filters out invalid/mismatched lesson IDs (used when loading legacy or partial data).
 */
export function filterValidLessonIdsForGrade(grade: GradeLevel, rawIds: unknown): string[] {
  if (!Array.isArray(rawIds) || ![10, 11, 12].includes(grade)) return [];
  const validSet = new Set(getKnttLessonsByGrade(grade).map((l) => l.id));
  const unique = new Set<string>();
  for (const id of rawIds) {
    const s = String(id || '').trim();
    if (validSet.has(s)) unique.add(s);
  }
  return getKnttLessonsByGrade(grade)
    .filter((l) => unique.has(l.id))
    .map((l) => l.id);
}

/**
 * Official Vietnamese explanation of the scope (always built from server/shared catalog titles, never browser labels).
 */
export function explainKnttScope(scope: KnttKnowledgeScope): string {
  const d = canonicalizeKnttScope(scope);
  const lines: string[] = [`Toán ${d.grade} · Kết nối tri thức với cuộc sống`];
  if (!d.limited) {
    lines.push('Chưa giới hạn theo bài.');
    return lines.join('\n');
  }
  if (d.lessons.length > 0) {
    lines.push('Chỉ ra đề trong các bài đã chọn:');
    for (const l of d.lessons) {
      lines.push(`- Bài ${l.no}. ${l.title} (Chương ${l.chapter}, tập ${l.volume})`);
    }
  }
  if (d.detail) {
    lines.push(`Yêu cầu chi tiết: ${d.detail}`);
  }
  lines.push('Nếu thiếu câu phù hợp, báo số câu thiếu. Không tự mở rộng phạm vi.');
  return lines.join('\n');
}

/**
 * Builds a concise display string for exam/assignment cards and fallback `topic` field.
 */
export function formatKnttLessonsDisplay(
  grade: GradeLevel | null | undefined,
  lessonIds: string[] | undefined,
  fallbackTopic?: string,
): string {
  if (grade && Array.isArray(lessonIds) && lessonIds.length > 0) {
    const valid = filterValidLessonIdsForGrade(grade, lessonIds);
    if (valid.length > 0) {
      const labels = valid
        .map((id) => LESSON_BY_ID.get(id))
        .filter((x): x is KnttLesson => Boolean(x))
        .map((l) => `Bài ${l.no}. ${l.title}`);
      if (labels.length <= 2) return labels.join(' · ');
      return `${labels[0]} · ${labels[1]} (+${labels.length - 2} bài)`;
    }
  }
  return fallbackTopic || 'Chưa chọn bài cụ thể';
}

export function normalizeCategoryKey(name: string): string {
  return cleanVnText(name)
    .replace(/\bky\b/g, 'ki')
    .replace(/\bki 1\b/g, 'ki i')
    .replace(/\bki 2\b/g, 'ki ii')
    .replace(/tot nghiep thpt/g, 'tn thpt')
    .replace(/15\s*p(?:hut)?$/g, '15 phut');
}

export const REQUIRED_NEW_CATEGORIES: readonly ExamCategory[] = [
  'Kiểm tra giữa kì I',
  'Kiểm tra cuối kì I',
  'Kiểm tra giữa kì II',
  'Kiểm tra cuối kì II',
  'Ôn tập TN THPT',
  'Kiểm tra 15 phút',
] as const;

/**
 * Normalizes legacy category spellings (e.g. "Kiểm tra cuối kỳ 1") into the standard Roman-numeral label.
 */
export function canonicalizeCategoryLabel(raw: string | undefined): ExamCategory {
  const s = String(raw || '').trim();
  if (!s) return 'Bài tập về nhà';
  const key = normalizeCategoryKey(s);
  for (const std of REQUIRED_NEW_CATEGORIES) {
    if (normalizeCategoryKey(std) === key) return std;
  }
  if (key === normalizeCategoryKey('Bài tập về nhà')) return 'Bài tập về nhà';
  if (key === normalizeCategoryKey('Kiểm tra 1 tiết')) return 'Kiểm tra 1 tiết';
  if (key === normalizeCategoryKey('Đề ôn tập')) return 'Đề ôn tập';
  if (key === normalizeCategoryKey('Đề thi thử')) return 'Đề thi thử';
  return s as ExamCategory;
}

export interface AssignmentFilterSpec {
  grade: GradeLevel | null;
  lessonIds: string[];
  category: string;
  difficulty: 'all' | DifficultyLevel;
  status: string;
  query: string;
}

export interface FilterableAssignmentRow {
  title: string;
  examTitle: string;
  examGrade: number;
  examCategory?: string;
  examLessonIds?: string[];
  examTopic: string;
  examDifficulty: DifficultyLevel;
  classNames: string[];
  completionStatus: string;
}

/**
 * Shared filter matcher matching pham-vi.js specification:
 * - Lesson filter matches if row has the same grade AND shares at least one selected lessonId.
 * - All other filters (grade, category, difficulty, status, query) must simultaneously match.
 * - Legacy rows without lessonIds still show when no lessonIds are selected.
 */
export function matchesAssignmentFilter(
  row: FilterableAssignmentRow,
  filter: AssignmentFilterSpec,
): boolean {
  if (filter.grade && row.examGrade !== filter.grade) return false;
  if (filter.category && filter.category !== 'all') {
    const rowCat = normalizeCategoryKey(canonicalizeCategoryLabel(row.examCategory));
    const filterCat = normalizeCategoryKey(filter.category);
    if (rowCat !== filterCat) return false;
  }
  if (filter.lessonIds.length > 0) {
    if (!filter.grade) return false;
    if (!Array.isArray(row.examLessonIds) || row.examLessonIds.length === 0) return false;
    const validGradeIds = new Set(getKnttLessonsByGrade(filter.grade).map((l) => l.id));
    if (!filter.lessonIds.every((id) => validGradeIds.has(id))) return false;
    if (!filter.lessonIds.some((id) => row.examLessonIds!.includes(id))) return false;
  }
  if (filter.difficulty !== 'all' && row.examDifficulty !== filter.difficulty) return false;
  if (filter.status !== 'all' && row.completionStatus !== filter.status) return false;
  if (filter.query.trim()) {
    const q = cleanVnText(filter.query);
    const lessonNames = (row.examLessonIds || [])
      .map((id) => LESSON_BY_ID.get(id))
      .filter((x): x is KnttLesson => Boolean(x))
      .map((l) => `bai ${l.no} ${l.title} chuong ${l.chapter} ${l.chapterTitle}`)
      .join(' ');
    const hay = cleanVnText(
      `${row.title} ${row.examTitle} ${row.examTopic} ${row.examCategory || ''} ${lessonNames} ${row.classNames.join(' ')}`,
    );
    if (!hay.includes(q)) return false;
  }
  return true;
}

// =============================================================================
// Real Content-Based KNTT Lesson Classifier & Scope Auditor
// =============================================================================

interface LessonSignature {
  id: string;
  patterns: RegExp[];
}

const KNTT_LESSON_SIGNATURES: LessonSignature[] = [
  // ---- TOÁN 10 ----
  { id: 'KNTT-10-B01', patterns: [/mệnh đề|phủ định|kéo theo|tương đương|với mọi|tồn tại|\\forall|\\exists/i] },
  { id: 'KNTT-10-B02', patterns: [/tập hợp|tập con|giao của hai tập|hợp của hai tập|hiệu của hai tập|phần bù|\\cup|\\cap|\\subset/i] },
  { id: 'KNTT-10-B03', patterns: [/bất phương trình bậc nhất hai ẩn|miền nghiệm.*bất phương trình/i] },
  { id: 'KNTT-10-B04', patterns: [/hệ bất phương trình bậc nhất hai ẩn|miền nghiệm của hệ/i] },
  { id: 'KNTT-10-B05', patterns: [/giá trị lượng giác của.*góc.*180|góc tù.*(?:sin|cos|tan|cot)|bù nhau/i] },
  { id: 'KNTT-10-B06', patterns: [/định lí côsin|định lí cosin|định lí sin|hệ thức lượng trong tam giác|công thức heron|bán kính đường tròn ngoại tiếp/i] },
  { id: 'KNTT-10-B07', patterns: [/vectơ cùng phương|vectơ cùng hướng|vectơ đối|độ dài vectơ|khái niệm.*vectơ/i] },
  { id: 'KNTT-10-B08', patterns: [/tổng.*hai vectơ|hiệu.*hai vectơ|quy tắc ba điểm|quy tắc hình bình hành/i] },
  { id: 'KNTT-10-B09', patterns: [/tích của.*vectơ với một số|trọng tâm.*vectơ|trung điểm.*vectơ/i] },
  { id: 'KNTT-10-B10', patterns: [/mặt phẳng tọa độ oxy|tọa độ.*vectơ.*\(.*;.*\)|hệ trục.*oxy/i] },
  { id: 'KNTT-10-B11', patterns: [/tích vô hướng.*hai vectơ|góc giữa hai vectơ/i] },
  { id: 'KNTT-10-B12', patterns: [/số gần đúng|sai số tuyệt đối|sai số tương đối|quy tròn/i] },
  { id: 'KNTT-10-B13', patterns: [/số trung bình|trung vị|tứ phân vị|mốt.*mẫu số liệu/i] },
  { id: 'KNTT-10-B14', patterns: [/khoảng biến thiên|khoảng tứ phân vị|phương sai|độ lệch chuẩn|giá trị bất thường/i] },
  { id: 'KNTT-10-B15', patterns: [/tập xác định của hàm số|đồ thị hàm số|đồng biến.*nghịch biến.*trên khoảng/i] },
  { id: 'KNTT-10-B16', patterns: [/hàm số bậc hai|parabol|đỉnh parabol|trục đối xứng/i] },
  { id: 'KNTT-10-B17', patterns: [/tam thức bậc hai|dấu của tam thức|bất phương trình bậc hai/i] },
  { id: 'KNTT-10-B18', patterns: [/phương trình.*\\sqrt\{.*x.*\}|phương trình quy về.*bậc hai/i] },
  { id: 'KNTT-10-B19', patterns: [/phương trình đường thẳng|vectơ pháp tuyến|vectơ chỉ phương|phương trình tham số.*đường thẳng|phương trình tổng quát.*đường thẳng/i] },
  { id: 'KNTT-10-B20', patterns: [/vị trí tương đối.*hai đường thẳng|góc giữa hai đường thẳng|khoảng cách từ.*điểm đến đường thẳng/i] },
  { id: 'KNTT-10-B21', patterns: [/phương trình đường tròn|tâm và bán kính.*đường tròn|tiếp tuyến của đường tròn/i] },
  { id: 'KNTT-10-B22', patterns: [/elip|hypebol|parabol.*tiêu điểm|đường chuẩn|ba đường conic/i] },
  { id: 'KNTT-10-B23', patterns: [/quy tắc cộng|quy tắc nhân|sơ đồ hình cây/i] },
  { id: 'KNTT-10-B24', patterns: [/hoán vị|chỉnh hợp|tổ hợp|A_n\^k|C_n\^k|P_n/i] },
  { id: 'KNTT-10-B25', patterns: [/nhị thức newton|khai triển.*\(.*\)\^\{?[45]\}?/i] },
  { id: 'KNTT-10-B26', patterns: [/không gian mẫu|biến cố đối|xác suất cổ điển|xác suất của biến cố/i] },
  { id: 'KNTT-10-B27', patterns: [/thực hành tính xác suất|gieo.*xúc xắc|rút.*lá bài|chọn ngẫu nhiên/i] },

  // ---- TOÁN 11 ----
  { id: 'KNTT-11-B01', patterns: [/góc lượng giác|đường tròn lượng giác|rađian|radian|giá trị lượng giác/i] },
  { id: 'KNTT-11-B02', patterns: [/công thức cộng|công thức nhân đôi|công thức biến đổi tích thành tổng|công thức biến đổi tổng thành tích/i] },
  { id: 'KNTT-11-B03', patterns: [/hàm số lượng giác|tuần hoàn.*chu kì|tập giá trị.*\\sin|\\cos.*đồng biến/i] },
  { id: 'KNTT-11-B04', patterns: [/phương trình lượng giác|\\sin\s*x\s*=|\\cos\s*x\s*=|\\tan\s*x\s*=|\\cot\s*x\s*=/i] },
  { id: 'KNTT-11-B05', patterns: [/dãy số|dãy số tăng|dãy số giảm|dãy số bị chặn|số hạng tổng quát/i] },
  { id: 'KNTT-11-B06', patterns: [/cấp số cộng|công sai/i] },
  { id: 'KNTT-11-B07', patterns: [/cấp số nhân|công bội/i] },
  { id: 'KNTT-11-B08', patterns: [/mẫu số liệu ghép nhóm|nhóm số liệu|giá trị đại diện|tần số tích lũy/i] },
  { id: 'KNTT-11-B09', patterns: [/mẫu số liệu ghép nhóm.*(?:trung bình|trung vị|tứ phân vị|mốt)/i] },
  { id: 'KNTT-11-B10', patterns: [/giao tuyến của hai mặt phẳng|giao điểm của đường thẳng và mặt phẳng|thiết diện/i] },
  { id: 'KNTT-11-B11', patterns: [/hai đường thẳng song song|hai đường thẳng chéo nhau/i] },
  { id: 'KNTT-11-B12', patterns: [/đường thẳng song song với mặt phẳng|song song với mặt phẳng/i] },
  { id: 'KNTT-11-B13', patterns: [/hai mặt phẳng song song|định lí thalès trong không gian/i] },
  { id: 'KNTT-11-B14', patterns: [/phép chiếu song song|hình biểu diễn.*không gian/i] },
  { id: 'KNTT-11-B15', patterns: [/giới hạn.*dãy số|\\lim\s*(?:_\{n|n\\to)|cấp số nhân lùi vô hạn/i] },
  { id: 'KNTT-11-B16', patterns: [/giới hạn.*hàm số|\\lim_\{x\\to/i] },
  { id: 'KNTT-11-B17', patterns: [/hàm số liên tục|liên tục tại điểm|liên tục trên/i] },
  { id: 'KNTT-11-B18', patterns: [/luỹ thừa|lũy thừa với số mũ thực|căn bậc n/i] },
  { id: 'KNTT-11-B19', patterns: [/lôgarit|logarit|\\log_|\\ln\s/i] },
  { id: 'KNTT-11-B20', patterns: [/hàm số mũ|hàm số lôgarit|đồ thị.*y\s*=\s*a\^x|đồ thị.*\\log/i] },
  { id: 'KNTT-11-B21', patterns: [/phương trình mũ|phương trình lôgarit|bất phương trình mũ|bất phương trình lôgarit/i] },
  { id: 'KNTT-11-B22', patterns: [/hai đường thẳng vuông góc|góc giữa hai đường thẳng trong không gian/i] },
  { id: 'KNTT-11-B23', patterns: [/đường thẳng vuông góc với mặt phẳng|SA\s*(?:\\perp|⊥)\s*\(/i] },
  { id: 'KNTT-11-B24', patterns: [/phép chiếu vuông góc|góc giữa đường thẳng và mặt phẳng/i] },
  { id: 'KNTT-11-B25', patterns: [/hai mặt phẳng vuông góc|góc nhị diện|góc phẳng nhị diện/i] },
  { id: 'KNTT-11-B26', patterns: [/khoảng cách từ điểm.*đến mặt phẳng|khoảng cách giữa hai đường thẳng chéo nhau/i] },
  { id: 'KNTT-11-B27', patterns: [/thể tích khối chóp|thể tích khối lăng trụ|thể tích khối chóp cụt|khối hộp/i] },
  { id: 'KNTT-11-B28', patterns: [/biến cố hợp|biến cố giao|biến cố độc lập|xung khắc/i] },
  { id: 'KNTT-11-B29', patterns: [/công thức cộng xác suất|P\(A\\cup B\)|P\(A \cup B\)/i] },
  { id: 'KNTT-11-B30', patterns: [/công thức nhân xác suất|hai biến cố độc lập/i] },
  { id: 'KNTT-11-B31', patterns: [/định nghĩa.*đạo hàm|ý nghĩa hình học.*đạo hàm|phương trình tiếp tuyến|vận tốc tức thời/i] },
  { id: 'KNTT-11-B32', patterns: [/quy tắc tính đạo hàm|đạo hàm của hàm hợp|tính đạo hàm của hàm số/i] },
  { id: 'KNTT-11-B33', patterns: [/đạo hàm cấp hai|y''|f''\(x\)|gia tốc tức thời/i] },

  // ---- TOÁN 12 ----
  { id: 'KNTT-12-B01', patterns: [/đơn điệu|đồng biến|nghịch biến|cực trị|cực đại|cực tiểu|điểm cực trị|giá trị cực đại|giá trị cực tiểu/i] },
  { id: 'KNTT-12-B02', patterns: [/giá trị lớn nhất|giá trị nhỏ nhất|GTLN|GTNN|\\max_|\\min_/i] },
  { id: 'KNTT-12-B03', patterns: [/tiệm cận|tiệm cận đứng|tiệm cận ngang|tiệm cận xiên/i] },
  { id: 'KNTT-12-B04', patterns: [/khảo sát.*vẽ đồ thị|đồ thị.*hàm số.*như hình vẽ|bảng biến thiên.*của hàm số nào|đường cong trong hình/i] },
  { id: 'KNTT-12-B05', patterns: [/chi phí.*nhỏ nhất|lợi nhuận.*lớn nhất|doanh thu.*lớn nhất|thể tích.*lớn nhất|vận tốc.*lớn nhất|tối ưu|thực tiễn/i] },
  { id: 'KNTT-12-B06', patterns: [/vectơ trong không gian|quy tắc hình hộp|tích vô hướng.*không gian/i] },
  { id: 'KNTT-12-B07', patterns: [/hệ trục tọa độ.*oxyz|tọa độ điểm.*trong không gian oxyz|hình chiếu.*lên mặt phẳng \(Oxy\)|tọa độ vectơ.*oxyz/i] },
  { id: 'KNTT-12-B08', patterns: [/biểu thức tọa độ.*vectơ|tích vô hướng.*oxyz|góc giữa hai vectơ.*oxyz|tọa độ trung điểm.*oxyz|tọa độ trọng tâm.*oxyz/i] },
  { id: 'KNTT-12-B09', patterns: [/khoảng biến thiên|khoảng tứ phân vị|tứ phân vị thứ nhất|tứ phân vị thứ ba|Q_3\s*-\s*Q_1/i] },
  { id: 'KNTT-12-B10', patterns: [/phương sai|độ lệch chuẩn|s\^2|mẫu số liệu ghép nhóm/i] },
  { id: 'KNTT-12-B11', patterns: [/nguyên hàm|họ nguyên hàm|\\int\s+(?!_)/i] },
  { id: 'KNTT-12-B12', patterns: [/tích phân|\\int_\{?[-0-9a-z]/i] },
  { id: 'KNTT-12-B13', patterns: [/diện tích hình phẳng|thể tích khối tròn xoay|ứng dụng hình học của tích phân|quay quanh trục Ox/i] },
  { id: 'KNTT-12-B14', patterns: [/phương trình mặt phẳng|vectơ pháp tuyến.*mặt phẳng|khoảng cách từ.*điểm đến mặt phẳng.*\(P\)|Ax\s*\+\s*By\s*\+\s*Cz/i] },
  { id: 'KNTT-12-B15', patterns: [/phương trình đường thẳng trong không gian|phương trình chính tắc|phương trình tham số.*z\s*=/i] },
  { id: 'KNTT-12-B16', patterns: [/công thức tính góc trong không gian|góc giữa hai đường thẳng.*oxyz|góc giữa đường thẳng và mặt phẳng.*oxyz|góc giữa hai mặt phẳng.*oxyz/i] },
  { id: 'KNTT-12-B17', patterns: [/phương trình mặt cầu|tâm và bán kính.*mặt cầu|\(x.*?\)\^2\s*\+\s*\(y.*?\)\^2\s*\+\s*\(z.*?\)\^2/i] },
  { id: 'KNTT-12-B18', patterns: [/xác suất có điều kiện|P\(A\|B\)|P\(B\|A\)|biết rằng.*đã xảy ra/i] },
  { id: 'KNTT-12-B19', patterns: [/xác suất toàn phần|công thức bayes|định lí bayes/i] },
];

export interface QuestionScopeCheckResult {
  status: 'in_scope' | 'out_of_scope' | 'uncertain' | 'unrestricted';
  matchedLessonIds: string[];
  outsideLessonIds: string[];
  reason: string;
}

/**
 * Classifies a question's actual full text (prompt + options + subItems a-d + essaySubItems + solution)
 * against KNTT lessons for the chosen grade.
 */
export function classifyQuestionAgainstKnttScope(
  q: Pick<Question, 'prompt' | 'options' | 'subItems' | 'essaySubItems' | 'solution' | 'topic'>,
  scope: KnttKnowledgeScope | null | undefined,
): QuestionScopeCheckResult {
  if (!scope || !Array.isArray(scope.lessonIds) || scope.lessonIds.length === 0) {
    return {
      status: 'unrestricted',
      matchedLessonIds: [],
      outsideLessonIds: [],
      reason: 'Chưa giới hạn theo bài học KNTT.',
    };
  }
  const canonical = canonicalizeKnttScope(scope);
  const fullText = [
    q.prompt || '',
    ...(q.options || []).map((o) => o.text || ''),
    ...(q.subItems || []).map((s) => s.text || ''),
    ...(q.essaySubItems || []).map((e) => e.text || ''),
    q.solution || '',
  ]
    .join('\n')
    .replace(/\[\[media:[^\]]+\]\]/g, ' ')
    .replace(/\[\[table:[^\]]+\]\]/g, ' ');

  const gradeSigs = KNTT_LESSON_SIGNATURES.filter((sig) => sig.id.startsWith(`KNTT-${canonical.grade}-`));
  const detectedIds: string[] = [];
  for (const sig of gradeSigs) {
    if (sig.patterns.some((re) => re.test(fullText))) {
      detectedIds.push(sig.id);
    }
  }

  // Also check explicit lesson title / number matches in text
  for (const lesson of getKnttLessonsByGrade(canonical.grade)) {
    const cleanTitle = cleanVnText(lesson.title);
    if (cleanTitle.length >= 10 && cleanVnText(fullText).includes(cleanTitle)) {
      if (!detectedIds.includes(lesson.id)) detectedIds.push(lesson.id);
    }
  }

  const allowedSet = new Set(canonical.lessonIds);
  const matched = detectedIds.filter((id) => allowedSet.has(id));
  const outside = detectedIds.filter((id) => !allowedSet.has(id));

  // Special guard for closely related chapters (e.g., Grade 12 Bài 1/3 vs Bài 2 GTLN-GTNN):
  // If a question explicitly tests GTLN/GTNN on [a; b] and Bài 2 is NOT selected, mark as out_of_scope!
  if (outside.length > 0 && matched.length === 0) {
    const outLabels = outside
      .map((id) => LESSON_BY_ID.get(id))
      .filter((x): x is KnttLesson => Boolean(x))
      .map((l) => `Bài ${l.no}. ${l.title}`);
    return {
      status: 'out_of_scope',
      matchedLessonIds: matched,
      outsideLessonIds: outside,
      reason: `Nội dung có dấu hiệu thuộc ngoài phạm vi đã chọn (${outLabels.join(', ')}).`,
    };
  }

  if (outside.length > 0 && matched.length > 0) {
    // Mixed question (e.g. True/False a-d with one statement from outside lesson) -> warn teacher!
    const outLabels = outside
      .map((id) => LESSON_BY_ID.get(id))
      .filter((x): x is KnttLesson => Boolean(x))
      .map((l) => `Bài ${l.no}. ${l.title}`);
    // If true_false or essay has a sub-item strictly outside, flag out_of_scope
    const subTexts = [
      ...(q.subItems || []).map((s) => s.text || ''),
      ...(q.essaySubItems || []).map((e) => e.text || ''),
    ];
    for (const subText of subTexts) {
      for (const outId of outside) {
        const sig = gradeSigs.find((s) => s.id === outId);
        const matchesAllowedInSub = matched.some((mId) =>
          gradeSigs.find((s) => s.id === mId)?.patterns.some((re) => re.test(subText)),
        );
        if (sig && sig.patterns.some((re) => re.test(subText)) && !matchesAllowedInSub) {
          return {
            status: 'out_of_scope',
            matchedLessonIds: matched,
            outsideLessonIds: outside,
            reason: `Có ý thành phần thuộc bài ngoài phạm vi (${outLabels.join(', ')}).`,
          };
        }
      }
    }
    return {
      status: 'uncertain',
      matchedLessonIds: matched,
      outsideLessonIds: outside,
      reason: `Có nhắc tới kiến thức liên quan ngoài bài đã chọn (${outLabels.join(', ')}) — cần giáo viên đối chiếu.`,
    };
  }

  if (matched.length > 0) {
    const inLabels = matched
      .map((id) => LESSON_BY_ID.get(id))
      .filter((x): x is KnttLesson => Boolean(x))
      .map((l) => `Bài ${l.no}`);
    return {
      status: 'in_scope',
      matchedLessonIds: matched,
      outsideLessonIds: [],
      reason: `Phù hợp phạm vi đã chọn (${inLabels.join(', ')}).`,
    };
  }

  return {
    status: 'uncertain',
    matchedLessonIds: [],
    outsideLessonIds: [],
    reason: 'Chưa nhận diện rõ mã bài KNTT từ văn bản — cần giáo viên duyệt.',
  };
}

/**
 * Parses requested question counts mentioned explicitly in teacher's Vietnamese description
 * (e.g. "12 câu trắc nghiệm, 2 câu đúng sai, 4 câu trả lời ngắn, 1 câu tự luận").
 */
export function parseRequestedCountsFromDescription(description: string): {
  mcq?: number;
  true_false?: number;
  short_answer?: number;
  essay?: number;
  totalMentioned?: number;
} {
  const clean = cleanVnText(description);
  if (!clean) return {};
  const out: { mcq?: number; true_false?: number; short_answer?: number; essay?: number; totalMentioned?: number } = {};

  const mcqM = clean.match(/(\d+)\s*cau\s*(?:trac nghiem(?:\s*(?:nhieu lua chon|4 dap an|a-d))?|tn\b)/);
  if (mcqM) out.mcq = parseInt(mcqM[1], 10);

  const tfM = clean.match(/(\d+)\s*cau\s*(?:trac nghiem\s*)?(?:dung\s*[\/\-]?\s*sai|d\/s)/);
  if (tfM) out.true_false = parseInt(tfM[1], 10);

  const shortM = clean.match(/(\d+)\s*cau\s*(?:tra loi ngan|dien so|tln)/);
  if (shortM) out.short_answer = parseInt(shortM[1], 10);

  const essayM = clean.match(/(\d+)\s*(?:cau|bai)\s*tu luan/);
  if (essayM) out.essay = parseInt(essayM[1], 10);

  const sumParts = (out.mcq || 0) + (out.true_false || 0) + (out.short_answer || 0) + (out.essay || 0);
  if (sumParts > 0) {
    out.totalMentioned = sumParts;
  } else {
    const genM = clean.match(/(?:tao|gom|soan|chon|lay)\s*(\d+)\s*cau\b/);
    if (genM) out.totalMentioned = parseInt(genM[1], 10);
  }
  return out;
}

/**
 * Detects if teacher's description asks to alter numbers / generate new questions while in `keep_original` mode,
 * or references lesson numbers that conflict with selected KNTT lessons.
 */
export function detectDescriptionConflicts(params: {
  description: string;
  usageMode: 'keep_original' | 'similar' | 'structure_new';
  scope?: KnttKnowledgeScope | null;
}): string[] {
  const warnings: string[] = [];
  const raw = (params.description || '').trim();
  if (!raw) return warnings;
  const clean = cleanVnText(raw);

  if (
    params.usageMode === 'keep_original' &&
    /(?:thay so lieu|doi so lieu|tao cau tuong tu|sinh cau moi|viet lai de moi|thay du kien|doi ham so)/i.test(clean)
  ) {
    warnings.push(
      'Ô mô tả có yêu cầu thay đổi số liệu hoặc tạo câu mới, nhưng thầy đang chọn chế độ "Giữ nguyên câu gốc". Chế độ "Giữ nguyên câu gốc" tuyệt đối không sửa dữ kiện gốc — hãy chuyển sang "Tạo câu tương tự" hoặc "Tạo đề theo cấu trúc tài liệu" nếu muốn sinh số liệu mới.',
    );
  }

  if (params.scope && params.scope.lessonIds.length > 0) {
    const canonical = canonicalizeKnttScope(params.scope);
    const selectedNos = new Set(canonical.lessons.map((l) => l.no));
    const mentionedNos = new Set<number>();
    for (const m of clean.matchAll(/\bbai\s*(\d{1,2})\b/g)) {
      const no = parseInt(m[1], 10);
      if (no >= 1 && no <= 35) mentionedNos.add(no);
    }
    const conflictingNos = Array.from(mentionedNos).filter((no) => !selectedNos.has(no));
    if (conflictingNos.length > 0) {
      warnings.push(
        `Ô mô tả có nhắc tới ${conflictingNos.map((n) => `Bài ${n}`).join(', ')} (Toán ${canonical.grade}), nhưng các bài này chưa được chọn trong ô "Chương và bài học". Hãy kiểm tra và đồng bộ phạm vi kiến thức trước khi tạo đề.`,
      );
    }
  }

  return warnings;
}
