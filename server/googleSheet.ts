import { removeDiacritics } from './cryptoUtils.ts';

export interface SheetClassRow {
  rowNumber: number;
  className: string;
  grade: 10 | 11 | 12 | null;
  schoolYearName: string;
}

export interface ParsedSheet {
  rows: SheetClassRow[];
  skipped: { rowNumber: number; reason: string }[];
  totalDataRows: number;
}

/**
 * Accepts a Google Sheets URL (edit / view / pub / export link) and returns a
 * safe CSV export URL. Only docs.google.com is ever contacted (no SSRF).
 */
export function buildSheetCsvUrl(rawUrl: string): { csvUrl: string; sheetId: string; gid: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Đường dẫn Google Sheet không hợp lệ.');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
    throw new Error('Chỉ hỗ trợ liên kết Google Sheets (docs.google.com/spreadsheets/...).');
  }
  const idMatch = parsed.pathname.match(/\/spreadsheets\/d\/(?:e\/)?([a-zA-Z0-9-_]+)/);
  if (!idMatch) {
    throw new Error('Không tìm thấy mã Google Sheet trong đường dẫn.');
  }
  const sheetId = idMatch[1];
  const gidFromHash = parsed.hash.match(/gid=(\d+)/)?.[1];
  const gid = parsed.searchParams.get('gid') || gidFromHash || '0';
  if (!/^\d+$/.test(gid)) {
    throw new Error('Mã trang tính (gid) không hợp lệ.');
  }
  const isPublishedLink = /\/spreadsheets\/d\/e\//.test(parsed.pathname);
  const csvUrl = isPublishedLink
    ? `https://docs.google.com/spreadsheets/d/e/${sheetId}/pub?output=csv&gid=${gid}`
    : `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`;
  return { csvUrl, sheetId, gid };
}

export async function fetchSheetCsv(rawUrl: string): Promise<string> {
  const { csvUrl } = buildSheetCsvUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(csvUrl, { redirect: 'follow', signal: controller.signal });
    const contentType = res.headers.get('content-type') || '';
    const finalHost = new URL(res.url || csvUrl).hostname;
    const allowedHost = (h: string) =>
      h === 'google.com' ||
      h.endsWith('.google.com') ||
      h === 'googleusercontent.com' ||
      h.endsWith('.googleusercontent.com');
    if (!allowedHost(finalHost)) {
      throw new Error('Google Sheet bị chuyển hướng tới địa chỉ không được phép.');
    }
    if (!res.ok) {
      throw new Error(
        res.status === 404
          ? 'Không tìm thấy Google Sheet. Hãy kiểm tra lại đường dẫn.'
          : `Google Sheet trả về lỗi (${res.status}). Hãy chia sẻ sheet ở chế độ “Bất kỳ ai có đường liên kết đều xem được”.`,
      );
    }
    const text = await res.text();
    if (contentType.includes('text/html') || /^\s*<(!doctype|html)/i.test(text)) {
      throw new Error(
        'Không đọc được dữ liệu. Hãy mở Google Sheet → Chia sẻ → “Bất kỳ ai có đường liên kết” → Người xem.',
      );
    }
    return text;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Quá thời gian chờ khi kết nối Google Sheet.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Minimal RFC-4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function normalizeHeader(h: string): string {
  return removeDiacritics(h).replace(/[^a-z0-9]/g, '');
}

function findColumn(headers: string[], candidates: string[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const cand of candidates) {
    const idx = normalized.findIndex((h) => h === cand);
    if (idx >= 0) return idx;
  }
  for (const cand of candidates) {
    const idx = normalized.findIndex((h) => h.includes(cand));
    if (idx >= 0) return idx;
  }
  return -1;
}

function parseGrade(rawGrade: string, className: string): 10 | 11 | 12 | null {
  const fromCell = rawGrade.match(/(10|11|12)/)?.[1];
  const fromName = className.trim().match(/^(10|11|12)/)?.[1];
  const value = Number(fromCell || fromName);
  return value === 10 || value === 11 || value === 12 ? value : null;
}

/**
 * Expected header row (any order, diacritics ignored):
 *   Lớp (bắt buộc) | Khối (tùy chọn, suy ra từ tên lớp) | Năm học (tùy chọn)
 */
export function parseClassSheet(csv: string): ParsedSheet {
  const table = parseCsv(csv);
  if (table.length < 2) {
    throw new Error('Google Sheet không có dữ liệu. Dòng đầu tiên cần là tiêu đề cột (Lớp, Khối, Năm học).');
  }
  const headers = table[0];
  const classCol = findColumn(headers, ['lop', 'tenlop', 'lophoc', 'class', 'classname']);
  const gradeCol = findColumn(headers, ['khoi', 'khoilop', 'grade']);
  const yearCol = findColumn(headers, ['namhoc', 'nienkhoa', 'schoolyear', 'year']);
  if (classCol < 0) {
    throw new Error('Không tìm thấy cột “Lớp” ở dòng tiêu đề. Cần có cột tên: Lớp (hoặc Tên lớp).');
  }

  const rows: SheetClassRow[] = [];
  const skipped: { rowNumber: number; reason: string }[] = [];
  const seen = new Set<string>();

  for (let i = 1; i < table.length; i += 1) {
    const cells = table[i];
    const rowNumber = i + 1;
    const className = (cells[classCol] || '').trim();
    if (!className) {
      skipped.push({ rowNumber, reason: 'Thiếu tên lớp' });
      continue;
    }
    if (className.length > 40) {
      skipped.push({ rowNumber, reason: 'Tên lớp quá dài' });
      continue;
    }
    const grade = parseGrade(gradeCol >= 0 ? cells[gradeCol] || '' : '', className);
    if (!grade) {
      skipped.push({ rowNumber, reason: `Lớp “${className}”: không xác định được khối 10/11/12` });
      continue;
    }
    const schoolYearName = yearCol >= 0 ? (cells[yearCol] || '').trim().slice(0, 40) : '';
    const key = `${schoolYearName.toLowerCase()}|${className.toLowerCase()}`;
    if (seen.has(key)) {
      skipped.push({ rowNumber, reason: `Lớp “${className}” bị trùng trong sheet` });
      continue;
    }
    seen.add(key);
    rows.push({ rowNumber, className, grade, schoolYearName });
  }

  return { rows, skipped, totalDataRows: table.length - 1 };
}
