import crypto from 'crypto';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import type {
  Exam,
  ExamMediaCrop,
  ExamMediaItem,
  ExamSection,
  EssaySubItem,
  GradeLevel,
  McqOption,
  Question,
  QuestionType,
  SectionKey,
  TfScoringMode,
  TrueFalseSubItem,
  WordImportIssue,
  WordImportStats,
} from '../src/types.ts';
import { generateId, removeDiacritics } from './cryptoUtils.ts';
import { emfToSvg, wmfToSvg } from './metafileToSvg.ts';
import { ommlNodeToLatex } from './ommlToLatex.ts';

export interface ParsedMediaBlob {
  mediaId: string;
  mimeType: string;
  filename: string;
  buffer: Buffer;
}

export interface WordParseOutput {
  draftExam: Omit<Exam, 'id' | 'createdAt' | 'updatedAt'>;
  mediaBlobs: ParsedMediaBlob[];
  proposedScoring: {
    detectedFromRubric: boolean;
    needsConfirmation: boolean;
    part1PointsPerQuestion: number;
    part2PointsPerQuestion: number;
    part2TfScoringMode: TfScoringMode;
    part3PointsPerQuestion: number;
    part4DefaultPointsPerQuestion: number;
    recommendedMaxScore: number;
  };
  stats: WordImportStats;
  issues: WordImportIssue[];
}

type OrderedNode = Record<string, any>;

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
});

function getTag(node: OrderedNode): string {
  for (const k of Object.keys(node)) {
    if (k !== ':@' && k !== '#text') return k;
  }
  return '';
}

function getLocal(tag: string): string {
  const idx = tag.indexOf(':');
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function getChildren(node: OrderedNode): OrderedNode[] {
  const t = getTag(node);
  const v = t ? node[t] : undefined;
  return Array.isArray(v) ? v : [];
}

function getAttrs(node: OrderedNode): Record<string, string> {
  const raw = node[':@'];
  return raw && typeof raw === 'object' ? raw : {};
}

function getAttr(node: OrderedNode, localName: string): string {
  const attrs = getAttrs(node);
  if (attrs[`@_${localName}`] !== undefined) return String(attrs[`@_${localName}`]);
  const suffix = `:${localName}`;
  for (const [k, v] of Object.entries(attrs)) {
    if (k === localName || k === `@_${localName}` || k.endsWith(suffix)) {
      return String(v);
    }
  }
  return '';
}

function findDeep(nodes: OrderedNode[], localName: string): OrderedNode[] {
  const out: OrderedNode[] = [];
  const walk = (arr: OrderedNode[]) => {
    for (const n of arr) {
      if ('#text' in n) continue;
      const t = getTag(n);
      if (getLocal(t) === localName) out.push(n);
      walk(getChildren(n));
    }
  };
  walk(nodes);
  return out;
}

function findFirstDeep(nodes: OrderedNode[], localName: string): OrderedNode | undefined {
  for (const n of nodes) {
    if ('#text' in n) continue;
    const t = getTag(n);
    if (getLocal(t) === localName) return n;
    const sub = findFirstDeep(getChildren(n), localName);
    if (sub) return sub;
  }
  return undefined;
}

function parseStylePt(style: string, prop: 'width' | 'height'): number | undefined {
  const m = style.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([\\d.]+)\\s*(pt|px|in|cm|mm)?`, 'i'));
  if (!m) return undefined;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val)) return undefined;
  const unit = (m[2] || 'pt').toLowerCase();
  if (unit === 'pt') return val;
  if (unit === 'px') return val * 0.75;
  if (unit === 'in') return val * 72;
  if (unit === 'cm') return val * 28.3465;
  if (unit === 'mm') return val * 2.83465;
  return val;
}

function parseStyleRotation(style: string): number | undefined {
  const m = style.match(/(?:^|;)\s*rotation\s*:\s*([-\d.]+)/i);
  if (!m) return undefined;
  const deg = parseFloat(m[1]);
  return Number.isFinite(deg) && deg !== 0 ? deg : undefined;
}

function normalizeZipPath(target: string): string {
  const clean = target.replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.startsWith('word/')) return clean;
  if (clean.startsWith('../')) return clean.replace(/^(\.\.\/)+/, '');
  return `word/${clean}`;
}

function detectMimeFromExt(filename: string, buf?: Buffer): string {
  if (buf && buf.length >= 12) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
    if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  }
  const ext = filename.toLowerCase().split('.').pop() || '';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'wmf') return 'image/x-wmf';
  if (ext === 'emf') return 'image/x-emf';
  return 'application/octet-stream';
}

interface ParsedParagraph {
  kind: 'p';
  display: string;     // exact preserved display string with [[media:id]] and \t and \n
  matching: string;    // parallel string where [[media:id]] is replaced by extractedText (for rubric number detection!)
  mediaIds: string[];  // occurrence IDs in this paragraph
  mathTypeCount: number;
  imageCount: number;
  ommlCount: number;
}

interface ParsedTableCell {
  paragraphs: ParsedParagraph[];
  display: string;
  matching: string;
  mediaIds: string[];
  mathTypeCount: number;
  imageCount: number;
  ommlCount: number;
}

interface ParsedTable {
  kind: 'tbl';
  rows: ParsedTableCell[][];
  mathTypeCount: number;
  imageCount: number;
  ommlCount: number;
}

type DocBlock = ParsedParagraph | ParsedTable;

function normForMatch(s: string): string {
  return removeDiacritics(s).replace(/\s+/g, ' ').trim();
}

function isEndOfExamMarker(display: string): boolean {
  const plain = display.replace(/\[\[media:[^\]]+\]\]/g, '').trim();
  if (!plain || plain.length > 45) return false;
  const n = removeDiacritics(plain).toUpperCase().trim();
  // Matches "------ HẾT ------", "--- HẾT ---", "=== HET ===", or standalone "HẾT"
  if (/^[-–—_=*•·~\s]*HET[-–—_=*•·~\s!.]*$/.test(n)) {
    return true;
  }
  return false;
}

function isAnswerHeading(display: string): boolean {
  const plain = display.replace(/\[\[media:[^\]]+\]\]/g, '').trim();
  if (!plain || plain.length > 80) return false;
  const n = removeDiacritics(plain).toUpperCase().replace(/\s+/g, ' ').trim();
  return /^(DAP AN(\s*(VA|&|-|–|—)?\s*(HUONG DAN CHAM|THANG DIEM|LOI GIAI CHI TIET|BIEU DIEM))?|HUONG DAN CHAM(\s*(VA|&|-|–|—)?\s*(THANG DIEM|DAP AN|BIEU DIEM))?|BANG DAP AN)\s*[:.\-–—]*$/.test(
    n,
  );
}

interface SectionMatch {
  key: SectionKey;
  headingPart: string;
  instructionsPart: string;
  questionType: QuestionType;
}

function matchSectionHeader(display: string): SectionMatch | null {
  const trimmed = display.replace(/^[\t\s]+/, '');
  const plainStart = trimmed.replace(/\[\[media:[^\]]+\]\]/g, '');
  const norm = removeDiacritics(plainStart).toUpperCase();
  // Strict full Roman numeral match (IV | III | II | I) followed by delimiter or whitespace/end
  const m = norm.match(/^PHAN\s+(IV|III|II|I)(?=\s*[\.\:\-\–\—\t]|\s|$)/);
  if (!m) return null;
  const key = m[1] as SectionKey;

  // Determine question type from both Roman numeral & Vietnamese keywords
  let questionType: QuestionType =
    key === 'I' ? 'mcq' : key === 'II' ? 'true_false' : key === 'III' ? 'short_answer' : 'essay';
  if (/TU\s*LUAN/.test(norm)) questionType = 'essay';
  else if (/DUNG\s*[\-\/]?\s*SAI/.test(norm)) questionType = 'true_false';
  else if (/TRA\s*LOI\s*NGAN/.test(norm)) questionType = 'short_answer';
  else if (/NHIEU\s*(PHUONG\s*AN|LUA\s*CHON)/.test(norm)) questionType = 'mcq';

  // Split title vs instruction sentence cleanly while preserving verbatim text
  let headingPart = trimmed.trim();
  let instructionsPart = '';
  const instrMatch = trimmed.match(/^(PHẦN\s+(?:IV|III|II|I)\s*[\.\:\-\–\—]?\s*[^\.\n]*\.?)\s+((?:Thí sinh|Học sinh|Mỗi câu|Trong mỗi|Trình bày)[\s\S]*)$/i);
  if (instrMatch) {
    headingPart = instrMatch[1].trim();
    instructionsPart = instrMatch[2].trim();
  }
  return { key, headingPart, instructionsPart, questionType };
}

function matchQuestionStart(display: string): { number: number; rest: string } | null {
  const trimmed = display.replace(/^[\t\s]+/, '');
  const m = trimmed.match(/^(?:Câu|Cau|Bài|Bai)\s*(\d+)\s*([\.:\)])\s*([\s\S]*)$/i);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  return { number: num, rest: m[3] };
}

function matchSubItemStart(display: string): { key: string; rest: string } | null {
  const trimmed = display.replace(/^[\t\s]+/, '');
  const m = trimmed.match(/^([a-hA-H])\s*[\)\.]\s*([\s\S]*)$/);
  if (!m) return null;
  return { key: m[1].toLowerCase(), rest: m[2] };
}

function parseVnNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '.');
  const m = cleaned.match(/^-?\d+(?:\.\d+)?$/);
  if (!m) return null;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function formatTableAsReadableText(tbl: ParsedTable): string {
  const lines: string[] = [];
  for (const row of tbl.rows) {
    const cells = row.map((c) => c.display.replace(/\t+/g, ' ').replace(/\s*\n\s*/g, ' / ').trim());
    if (cells.some((c) => c.length > 0)) {
      lines.push(`| ${cells.join(' | ')} |`);
    }
  }
  return lines.join('\n');
}

function cleanOptionText(raw: string): string {
  // Trim outer spaces/tabs; preserve trailing math/text/images verbatim
  let s = raw.replace(/^[\t\s]+/, '').replace(/[\t\s]+$/, '');
  return s;
}

/**
 * Splits a single MCQ question's accumulated paragraphs & optional tables into prompt + A/B/C/D options.
 * Supports: 1-line tab/space separated, 2-line (A,B then C,D like Q9), 4-paragraph (like Q12), table options, formula/image-only options.
 */
function extractMcqPromptAndOptions(
  blocks: Array<{ type: 'p'; text: string } | { type: 'tbl'; tbl: ParsedTable }>,
): { prompt: string; options: McqOption[]; complete: boolean } {
  const optMap: Partial<Record<'A' | 'B' | 'C' | 'D', string>> = {};
  const promptLines: string[] = [];
  let inOptions = false;
  let lastOptKey: 'A' | 'B' | 'C' | 'D' | null = null;

  const parseLineForOptions = (line: string): boolean => {
    // Find candidate option markers A., B., C., D. (or A), B), C), D))
    // Valid positions: start of line, after \t, after >=2 spaces, or after '.', ',', ';', ']', ')' + space when next letters follow
    const markerRegex = /(?:^|[\t]|(?<=[\s.,;\]\)])(?=\s*[A-D]\s*[\.\)]))[\t\s]*([A-D])\s*[\.\)](?=\s|$|\[\[media:)/g;
    // Simpler & more reliable scanner: split on explicit markers preceded by start, tab, or whitespace
    const matches: Array<{ key: 'A' | 'B' | 'C' | 'D'; matchStart: number; contentStart: number }> = [];
    const scanRe = /(^|[\t]|\s{2,}|[\.\,\;\?\!\]\)]\s+)([A-D])\s*[\.\)](?=\s|\t|\[\[media:|$)/g;
    let m: RegExpExecArray | null;
    while ((m = scanRe.exec(line)) !== null) {
      const prefix = m[1];
      const key = m[2] as 'A' | 'B' | 'C' | 'D';
      // Ensure the matchStart is right after prefix punctuation (keep punctuation belonging to previous option/prompt!)
      const punctKeep = /^[\.\,\;\?\!\]\)]/.test(prefix) ? 1 : 0;
      const matchStart = m.index + punctKeep;
      const contentStart = m.index + m[0].length;
      matches.push({ key, matchStart, contentStart });
    }

    if (matches.length === 0) return false;

    // Validate sequential order starting at expected next option letter (or 'A' if not in options yet)
    const order: ('A' | 'B' | 'C' | 'D')[] = ['A', 'B', 'C', 'D'];
    const startIdx = !inOptions
      ? 0
      : lastOptKey
        ? order.indexOf(lastOptKey) + 1
        : 0;
    if (startIdx >= 4) return false;

    // Find a contiguous increasing subsequence starting with order[startIdx]
    const firstPos = matches.findIndex((x) => x.key === order[startIdx]);
    if (firstPos === -1) return false;

    const chosen: typeof matches = [];
    let expectedIdx = startIdx;
    for (let i = firstPos; i < matches.length && expectedIdx < 4; i++) {
      if (matches[i].key === order[expectedIdx]) {
        chosen.push(matches[i]);
        expectedIdx++;
      }
    }

    // If not yet in options and only matched a single 'A.' mid-sentence (not at line start / after tab), reject false positive like "điểm A."
    if (!inOptions && chosen.length === 1) {
      const leadingBeforeA = line.slice(0, chosen[0].matchStart).replace(/[\t\s]+/g, '');
      if (leadingBeforeA.length > 0) {
        return false;
      }
    }

    // Everything before chosen[0].matchStart goes to prompt (if not yet in options) or appends to lastOptKey
    const before = line.slice(0, chosen[0].matchStart).replace(/[\t\s]+$/, '');
    if (before.trim()) {
      if (!inOptions) promptLines.push(before.trim());
      else if (lastOptKey) optMap[lastOptKey] = `${optMap[lastOptKey] || ''}\n${before.trim()}`.trim();
    }

    for (let i = 0; i < chosen.length; i++) {
      const cur = chosen[i];
      const nextStart = i + 1 < chosen.length ? chosen[i + 1].matchStart : line.length;
      const text = cleanOptionText(line.slice(cur.contentStart, nextStart));
      optMap[cur.key] = text;
      lastOptKey = cur.key;
    }
    inOptions = true;
    return true;
  };

  for (const blk of blocks) {
    if (blk.type === 'tbl') {
      // Check if table cells contain A., B., C., D. options
      const allCells = blk.tbl.rows.flat().map((c) => c.display.trim()).filter(Boolean);
      const cellOpts: Partial<Record<'A' | 'B' | 'C' | 'D', string>> = {};
      let matchedCells = 0;
      for (const cellText of allCells) {
        const cm = cellText.match(/^([A-D])\s*[\.\)]\s*([\s\S]*)$/);
        if (cm) {
          cellOpts[cm[1] as 'A' | 'B' | 'C' | 'D'] = cleanOptionText(cm[2]);
          matchedCells++;
        }
      }
      if (matchedCells >= 2) {
        for (const k of ['A', 'B', 'C', 'D'] as const) {
          if (cellOpts[k] !== undefined) {
            optMap[k] = cellOpts[k];
            lastOptKey = k;
          }
        }
        inOptions = true;
      } else {
        const readable = formatTableAsReadableText(blk.tbl);
        if (readable) {
          if (!inOptions) promptLines.push(readable);
          else if (lastOptKey) optMap[lastOptKey] = `${optMap[lastOptKey] || ''}\n${readable}`.trim();
        }
      }
      continue;
    }

    const line = blk.text;
    if (!line.trim()) continue;
    const matched = parseLineForOptions(line);
    if (!matched) {
      const cleaned = line.replace(/\t+/g, ' ').trim();
      if (!inOptions) {
        promptLines.push(cleaned);
      } else if (lastOptKey) {
        optMap[lastOptKey] = `${optMap[lastOptKey] || ''}\n${cleaned}`.trim();
      }
    }
  }

  const options: McqOption[] = (['A', 'B', 'C', 'D'] as const).map((key) => ({
    key,
    text: optMap[key] ?? '',
  }));
  const complete = (['A', 'B', 'C', 'D'] as const).every((k) => optMap[k] !== undefined && optMap[k]!.length > 0);
  return {
    prompt: promptLines.join('\n').trim(),
    options,
    complete,
  };
}

/**
 * Splits a Phần II True/False question's accumulated blocks into shared prompt + a), b), c), d) sub-items.
 */
function extractTrueFalsePromptAndSubItems(
  blocks: Array<{ type: 'p'; text: string } | { type: 'tbl'; tbl: ParsedTable }>,
): { prompt: string; subItems: TrueFalseSubItem[]; complete: boolean } {
  const promptLines: string[] = [];
  const subMap: Partial<Record<'a' | 'b' | 'c' | 'd', string>> = {};
  let currentSub: 'a' | 'b' | 'c' | 'd' | null = null;

  for (const blk of blocks) {
    if (blk.type === 'tbl') {
      const readable = formatTableAsReadableText(blk.tbl);
      if (readable) {
        if (!currentSub) promptLines.push(readable);
        else subMap[currentSub] = `${subMap[currentSub] || ''}\n${readable}`.trim();
      }
      continue;
    }
    const line = blk.text;
    if (!line.trim()) continue;

    // Check if paragraph starts with a) / b) / c) / d) (or contains tab-separated a) ... [TAB] b) ...)
    const subMatch = line.replace(/^[\t\s]+/, '').match(/^([a-dA-D])\s*[\)\.]\s*([\s\S]*)$/);
    if (subMatch) {
      const k = subMatch[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
      // Check if additional tab-separated sub-items sit on the same line
      const rest = subMatch[2];
      const tabSplit = rest.split(/\t+(?=[a-dA-D]\s*[\)\.]\s*)/);
      subMap[k] = tabSplit[0].replace(/\t+/g, ' ').trim();
      currentSub = k;
      for (let i = 1; i < tabSplit.length; i++) {
        const extra = tabSplit[i].match(/^([a-dA-D])\s*[\)\.]\s*([\s\S]*)$/);
        if (extra) {
          const ek = extra[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
          subMap[ek] = extra[2].replace(/\t+/g, ' ').trim();
          currentSub = ek;
        }
      }
    } else {
      const cleaned = line.replace(/\t+/g, ' ').trim();
      if (!currentSub) promptLines.push(cleaned);
      else subMap[currentSub] = `${subMap[currentSub] || ''}\n${cleaned}`.trim();
    }
  }

  const subItems: TrueFalseSubItem[] = (['a', 'b', 'c', 'd'] as const).map((key) => ({
    key,
    text: subMap[key] ?? '',
    correct: undefined,
  }));
  const complete = (['a', 'b', 'c', 'd'] as const).every((k) => subMap[k] !== undefined && subMap[k]!.length > 0);
  return { prompt: promptLines.join('\n').trim(), subItems, complete };
}

/**
 * Splits a Phần IV Essay question into shared stem + optional a), b), c)... essay sub-items (NEVER True/False!).
 */
function extractEssayPromptAndSubItems(
  blocks: Array<{ type: 'p'; text: string } | { type: 'tbl'; tbl: ParsedTable }>,
): { prompt: string; essaySubItems: EssaySubItem[]; pointHint?: number } {
  const promptLines: string[] = [];
  const subList: EssaySubItem[] = [];
  let currentSub: EssaySubItem | null = null;

  for (const blk of blocks) {
    if (blk.type === 'tbl') {
      const readable = formatTableAsReadableText(blk.tbl);
      if (readable) {
        if (!currentSub) promptLines.push(readable);
        else currentSub.text = `${currentSub.text}\n${readable}`.trim();
      }
      continue;
    }
    const line = blk.text;
    if (!line.trim()) continue;
    const sm = matchSubItemStart(line);
    if (sm) {
      const cleaned = sm.rest.replace(/\t+/g, ' ').trim();
      const ptM = cleaned.match(/\(\s*(\d+(?:[.,]\d+)?)\s*(?:điểm|diem|đ)\s*\)/i);
      const item: EssaySubItem = {
        key: sm.key,
        text: cleaned,
        points: ptM ? parseVnNumber(ptM[1]) ?? undefined : undefined,
      };
      subList.push(item);
      currentSub = item;
    } else {
      const cleaned = line.replace(/\t+/g, ' ').trim();
      if (!currentSub) promptLines.push(cleaned);
      else currentSub.text = `${currentSub.text}\n${cleaned}`.trim();
    }
  }

  const prompt = promptLines.join('\n').trim();
  const stemPt = prompt.match(/\(\s*(\d+(?:[.,]\d+)?)\s*(?:điểm|diem|đ)\s*\)/i);
  const subPtSum = subList.reduce((acc, s) => acc + (s.points || 0), 0);
  const pointHint = stemPt
    ? parseVnNumber(stemPt[1]) ?? undefined
    : subPtSum > 0
      ? Math.round(subPtSum * 100) / 100
      : undefined;

  return { prompt, essaySubItems: subList, pointHint };
}

function parseTfAnswerToken(raw: string): boolean | null | 'empty' {
  const cleaned = removeDiacritics(raw).replace(/[^a-z]/g, '').toLowerCase();
  if (!cleaned) return 'empty';
  if (cleaned === 'd' || cleaned === 'dung' || cleaned === 'true' || cleaned === 't') return true;
  if (cleaned === 's' || cleaned === 'sai' || cleaned === 'false' || cleaned === 'f') return false;
  return null;
}

/**
 * Main entry point: parses a `.docx` Buffer completely server-side without AI or local desktop tools.
 */
export async function parseWordDocxBuffer(
  fileBuffer: Buffer,
  originalFilename = 'de-thi.docx',
): Promise<WordParseOutput> {
  // Detect legacy binary .doc (OLE Compound Document magic bytes D0 CF 11 E0 A1 B1 1A E1)
  if (
    fileBuffer.length >= 8 &&
    fileBuffer[0] === 0xd0 &&
    fileBuffer[1] === 0xcf &&
    fileBuffer[2] === 0x11 &&
    fileBuffer[3] === 0xe0
  ) {
    throw new Error(
      'Tệp này đang ở định dạng Word cũ (.doc). Vui lòng mở tệp trong Microsoft Word, chọn File → Save As (Lưu thành) và chọn định dạng Word Document (.docx), sau đó nạp lại lên hệ thống.',
    );
  }

  // Must be a valid ZIP (PK\x03\x04)
  if (fileBuffer.length < 4 || fileBuffer[0] !== 0x50 || fileBuffer[1] !== 0x4b) {
    throw new Error('Tệp tải lên không đúng định dạng Word (.docx) hợp lệ.');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(fileBuffer);
  } catch {
    throw new Error('Không thể giải nén tệp .docx. Tệp có thể bị hỏng hoặc không phải định dạng Word .docx.');
  }

  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Tệp .docx thiếu phần nội dung word/document.xml.');
  }

  const docXmlStr = await docXmlFile.async('string');
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const relMap = new Map<string, string>();
  if (relsFile) {
    const relsStr = await relsFile.async('string');
    const relsParsed = xmlParser.parse(relsStr) as OrderedNode[];
    const relNodes = findDeep(relsParsed, 'Relationship');
    for (const rn of relNodes) {
      const id = getAttr(rn, 'Id');
      const target = getAttr(rn, 'Target');
      if (id && target) {
        relMap.set(id, normalizeZipPath(target));
      }
    }
  }

  const mediaMap: Record<string, ExamMediaItem> = {};
  const mediaBlobs: ParsedMediaBlob[] = [];
  const storedBlobByZipTarget = new Map<
    string,
    {
      displayMediaId: string;
      originalMediaId?: string;
      mimeType: string;
      filename: string;
      extractedText: string;
      widthPx?: number;
      heightPx?: number;
      ok: boolean;
      errorMessage?: string;
    }
  >();

  let mediaSeq = 0;
  const issues: WordImportIssue[] = [];
  const pendingMediaIssues: Array<{
    occId: string;
    code: string;
    message: string;
    sourceTarget: string;
    kind: 'image' | 'formula';
  }> = [];

  // Helper to resolve & store a zip media target once (while each occurrence gets its own unique ExamMediaItem!)
  const resolveZipMedia = async (
    rId: string,
    kind: 'image' | 'formula',
    opts: {
      widthPt?: number;
      heightPt?: number;
      verticalOffsetPt?: number;
      crop?: ExamMediaCrop;
      rotateDeg?: number;
      alt?: string;
    },
  ): Promise<{ occId: string; extractedText: string }> => {
    mediaSeq++;
    const occId = `${kind === 'formula' ? 'mt' : 'img'}_${mediaSeq}_${crypto.randomBytes(3).toString('hex')}`;
    const zipTarget = rId ? relMap.get(rId) || '' : '';

    if (!rId || !zipTarget) {
      const msg =
        kind === 'formula'
          ? `Không tìm thấy quan hệ rId (${rId || 'trống'}) cho đối tượng công thức trong word/_rels/document.xml.rels.`
          : `Không tìm thấy quan hệ rId (${rId || 'trống'}) cho hình ảnh trong word/_rels/document.xml.rels.`;
      mediaMap[occId] = {
        id: occId,
        mediaId: '',
        mimeType: 'image/png',
        kind,
        widthPt: opts.widthPt,
        heightPt: opts.heightPt,
        status: 'missing',
        errorMessage: msg,
        sourceTarget: rId || 'unknown',
      };
      pendingMediaIssues.push({ occId, code: 'MISSING_MEDIA', message: msg, sourceTarget: rId || 'unknown', kind });
      return { occId, extractedText: '' };
    }

    let cached = storedBlobByZipTarget.get(zipTarget);
    if (!cached) {
      const entry = zip.file(zipTarget);
      const basename = zipTarget.split('/').pop() || zipTarget;
      if (!entry) {
        const msg = `Thiếu tệp nguồn "${zipTarget}" trong file Word (.docx).`;
        cached = {
          displayMediaId: '',
          mimeType: detectMimeFromExt(basename),
          filename: basename,
          extractedText: '',
          ok: false,
          errorMessage: msg,
        };
        storedBlobByZipTarget.set(zipTarget, cached);
      } else {
        const rawBuf = await entry.async('nodebuffer');
        if (!rawBuf || rawBuf.length === 0) {
          const msg = `Tệp nguồn "${zipTarget}" rỗng hoặc bị hỏng.`;
          cached = {
            displayMediaId: '',
            mimeType: detectMimeFromExt(basename),
            filename: basename,
            extractedText: '',
            ok: false,
            errorMessage: msg,
          };
          storedBlobByZipTarget.set(zipTarget, cached);
        } else {
          const ext = basename.toLowerCase().split('.').pop() || '';
          const detectedMime = detectMimeFromExt(basename, rawBuf);
          if (ext === 'wmf' || ext === 'emf') {
            // Convert WMF/EMF faithfully from source GDI records -> SVG; keep original bytes untouched in originalMediaId!
            const conv = ext === 'wmf' ? wmfToSvg(rawBuf) : emfToSvg(rawBuf);
            const origId = generateId(`worig_${ext}`);
            mediaBlobs.push({
              mediaId: origId,
              mimeType: detectedMime,
              filename: basename,
              buffer: rawBuf,
            });
            if (conv.ok && conv.svg) {
              const svgId = generateId(`wsvg_${ext}`);
              mediaBlobs.push({
                mediaId: svgId,
                mimeType: 'image/svg+xml',
                filename: `${basename}.svg`,
                buffer: Buffer.from(conv.svg, 'utf8'),
              });
              cached = {
                displayMediaId: svgId,
                originalMediaId: origId,
                mimeType: 'image/svg+xml',
                filename: basename,
                extractedText: conv.extractedText,
                widthPx: conv.width,
                heightPx: conv.height,
                ok: true,
              };
            } else {
              cached = {
                displayMediaId: '',
                originalMediaId: origId,
                mimeType: detectedMime,
                filename: basename,
                extractedText: conv.extractedText,
                ok: false,
                errorMessage: conv.warning || `Không thể chuyển đổi tệp ${ext.toUpperCase()} "${zipTarget}" sang định dạng hiển thị trình duyệt.`,
              };
            }
            storedBlobByZipTarget.set(zipTarget, cached);
          } else if (
            detectedMime === 'image/png' ||
            detectedMime === 'image/jpeg' ||
            detectedMime === 'image/webp' ||
            detectedMime === 'image/gif' ||
            detectedMime === 'image/svg+xml'
          ) {
            // Store untouched original binary bytes directly!
            const imgId = generateId('wimg');
            mediaBlobs.push({
              mediaId: imgId,
              mimeType: detectedMime,
              filename: basename,
              buffer: rawBuf,
            });
            cached = {
              displayMediaId: imgId,
              mimeType: detectedMime,
              filename: basename,
              extractedText: '',
              ok: true,
            };
            storedBlobByZipTarget.set(zipTarget, cached);
          } else {
            const origId = generateId('wraw');
            mediaBlobs.push({
              mediaId: origId,
              mimeType: detectedMime,
              filename: basename,
              buffer: rawBuf,
            });
            cached = {
              displayMediaId: '',
              originalMediaId: origId,
              mimeType: detectedMime,
              filename: basename,
              extractedText: '',
              ok: false,
              errorMessage: `Định dạng ảnh "${basename}" (${detectedMime}) không được trình duyệt hỗ trợ trực tiếp.`,
            };
            storedBlobByZipTarget.set(zipTarget, cached);
          }
        }
      }
    }

    if (!cached.ok) {
      const code = cached.originalMediaId ? 'UNRENDERABLE_MEDIA' : 'MISSING_MEDIA';
      mediaMap[occId] = {
        id: occId,
        mediaId: '',
        originalMediaId: cached.originalMediaId,
        mimeType: cached.mimeType,
        filename: cached.filename,
        kind,
        widthPt: opts.widthPt,
        heightPt: opts.heightPt,
        verticalOffsetPt: opts.verticalOffsetPt,
        crop: opts.crop,
        rotateDeg: opts.rotateDeg,
        alt: opts.alt,
        status: cached.originalMediaId ? 'unrenderable' : 'missing',
        errorMessage: cached.errorMessage,
        sourceTarget: zipTarget,
      };
      pendingMediaIssues.push({
        occId,
        code,
        message: cached.errorMessage || `Lỗi đối tượng "${zipTarget}".`,
        sourceTarget: zipTarget,
        kind,
      });
      return { occId, extractedText: cached.extractedText };
    }

    mediaMap[occId] = {
      id: occId,
      mediaId: cached.displayMediaId,
      originalMediaId: cached.originalMediaId,
      mimeType: cached.mimeType,
      filename: cached.filename,
      kind,
      widthPt: opts.widthPt ?? (cached.widthPx ? cached.widthPx * 0.75 : undefined),
      heightPt: opts.heightPt ?? (cached.heightPx ? cached.heightPx * 0.75 : undefined),
      verticalOffsetPt: opts.verticalOffsetPt,
      crop: opts.crop,
      rotateDeg: opts.rotateDeg,
      alt: opts.alt,
      status: 'ok',
      sourceTarget: zipTarget,
    };
    return { occId, extractedText: cached.extractedText };
  };

  // Parse paragraph children recursively in exact OOXML document order
  const parseParagraph = async (pNode: OrderedNode): Promise<ParsedParagraph> => {
    let display = '';
    let matching = '';
    const mediaIds: string[] = [];
    let mathTypeCount = 0;
    let imageCount = 0;
    let ommlCount = 0;

    const walkChildren = async (nodes: OrderedNode[], rPosHalfPt?: number) => {
      for (const n of nodes) {
        if ('#text' in n) continue;
        const tag = getTag(n);
        const local = getLocal(tag);
        const children = getChildren(n);

        if (local === 'r') {
          let runPos: number | undefined = rPosHalfPt;
          const rPr = children.find((c) => getLocal(getTag(c)) === 'rPr');
          if (rPr) {
            const posNode = findFirstDeep(getChildren(rPr), 'position');
            if (posNode) {
              const v = parseFloat(getAttr(posNode, 'val'));
              if (Number.isFinite(v)) runPos = v;
            }
          }
          await walkChildren(children, runPos);
        } else if (local === 't' || local === 'delText') {
          if (local === 't') {
            const txt = children.map((c) => (typeof c['#text'] === 'string' ? c['#text'] : '')).join('');
            display += txt;
            matching += txt;
          }
        } else if (local === 'tab') {
          display += '\t';
          matching += '\t';
        } else if (local === 'br') {
          const brType = getAttr(n, 'type').toLowerCase();
          if (brType !== 'page' && brType !== 'column') {
            display += '\n';
            matching += '\n';
          }
        } else if (local === 'cr') {
          display += '\n';
          matching += '\n';
        } else if (local === 'noBreakHyphen') {
          display += '-';
          matching += '-';
        } else if (local === 'oMathPara' || local === 'oMath') {
          const latex = ommlNodeToLatex(n);
          if (latex) {
            const wrapped = local === 'oMathPara' ? `$$${latex}$$` : `$${latex}$`;
            display += wrapped;
            matching += ` ${latex} `;
            ommlCount++;
          }
        } else if (local === 'object') {
          // MathType OLE (Equation.DSMT4) or embedded object with preview v:imagedata
          const oleObj = findFirstDeep(children, 'OLEObject');
          const progId = oleObj ? getAttr(oleObj, 'ProgID') : '';
          const isEquation = /Equation/i.test(progId) || /MathType/i.test(progId) || Boolean(oleObj);
          const imgData = findFirstDeep(children, 'imagedata');
          const rId = imgData ? getAttr(imgData, 'id') : '';
          const shape = findFirstDeep(children, 'shape');
          const style = shape ? getAttr(shape, 'style') : '';
          const widthPt = parseStylePt(style, 'width');
          const heightPt = parseStylePt(style, 'height');
          const verticalOffsetPt = rPosHalfPt !== undefined ? rPosHalfPt / 2 : undefined;

          if (/Equation/i.test(progId) || /MathType/i.test(progId)) {
            mathTypeCount++;
          }
          const { occId, extractedText } = await resolveZipMedia(rId, isEquation ? 'formula' : 'image', {
            widthPt,
            heightPt,
            verticalOffsetPt,
            alt: extractedTextHint(progId),
          });
          mediaIds.push(occId);
          display += `[[media:${occId}]]`;
          matching += extractedText ? ` ${extractedText} ` : ' ';
        } else if (local === 'pict') {
          // VML picture or grouped shapes with imagedata
          const imgDatas = findDeep(children, 'imagedata');
          const shapes = findDeep(children, 'shape');
          if (imgDatas.length > 0) {
            for (let i = 0; i < imgDatas.length; i++) {
              const img = imgDatas[i];
              const rId = getAttr(img, 'id');
              const sh = shapes[i] || shapes[0];
              const style = sh ? getAttr(sh, 'style') : '';
              const widthPt = parseStylePt(style, 'width');
              const heightPt = parseStylePt(style, 'height');
              const rotateDeg = parseStyleRotation(style);
              const { occId, extractedText } = await resolveZipMedia(rId, 'image', {
                widthPt,
                heightPt,
                rotateDeg,
              });
              imageCount++;
              mediaIds.push(occId);
              display += `[[media:${occId}]]`;
              if (extractedText) matching += ` ${extractedText} `;
            }
          }
        } else if (local === 'drawing') {
          // DrawingML (inline, anchor, grouped pictures)
          const blips = findDeep(children, 'blip');
          const extents = findDeep(children, 'extent');
          const srcRects = findDeep(children, 'srcRect');
          const xfrms = findDeep(children, 'xfrm');
          for (let i = 0; i < blips.length; i++) {
            const blip = blips[i];
            const rId = getAttr(blip, 'embed') || getAttr(blip, 'link');
            const ext = extents[i] || extents[0];
            const cx = ext ? parseFloat(getAttr(ext, 'cx')) : NaN;
            const cy = ext ? parseFloat(getAttr(ext, 'cy')) : NaN;
            const widthPt = Number.isFinite(cx) && cx > 0 ? Math.round((cx / 12700) * 10) / 10 : undefined;
            const heightPt = Number.isFinite(cy) && cy > 0 ? Math.round((cy / 12700) * 10) / 10 : undefined;

            let crop: ExamMediaCrop | undefined;
            const sr = srcRects[i] || srcRects[0];
            if (sr) {
              const t = parseFloat(getAttr(sr, 't')) / 1000;
              const r = parseFloat(getAttr(sr, 'r')) / 1000;
              const b = parseFloat(getAttr(sr, 'b')) / 1000;
              const l = parseFloat(getAttr(sr, 'l')) / 1000;
              if ([t, r, b, l].some((v) => Number.isFinite(v) && v > 0.1)) {
                crop = {
                  top: Number.isFinite(t) && t > 0 ? Math.round(t * 10) / 10 : 0,
                  right: Number.isFinite(r) && r > 0 ? Math.round(r * 10) / 10 : 0,
                  bottom: Number.isFinite(b) && b > 0 ? Math.round(b * 10) / 10 : 0,
                  left: Number.isFinite(l) && l > 0 ? Math.round(l * 10) / 10 : 0,
                };
              }
            }

            let rotateDeg: number | undefined;
            const xf = xfrms[i] || xfrms[0];
            if (xf) {
              const rotRaw = parseFloat(getAttr(xf, 'rot'));
              if (Number.isFinite(rotRaw) && rotRaw !== 0) {
                rotateDeg = Math.round((rotRaw / 60000) * 10) / 10;
              }
            }

            const { occId, extractedText } = await resolveZipMedia(rId, 'image', {
              widthPt,
              heightPt,
              crop,
              rotateDeg,
            });
            imageCount++;
            mediaIds.push(occId);
            display += `[[media:${occId}]]`;
            if (extractedText) matching += ` ${extractedText} `;
          }
        } else if (local === 'AlternateContent') {
          // Choose Choice first; only fallback if Choice produced nothing (prevents duplicate drawings/picts!)
          const choice = children.find((c) => getLocal(getTag(c)) === 'Choice');
          const fallback = children.find((c) => getLocal(getTag(c)) === 'Fallback');
          const beforeLen = display.length + mediaIds.length;
          if (choice) {
            await walkChildren(getChildren(choice), rPosHalfPt);
          }
          if (display.length + mediaIds.length === beforeLen && fallback) {
            await walkChildren(getChildren(fallback), rPosHalfPt);
          }
        } else if (
          local === 'hyperlink' ||
          local === 'ins' ||
          local === 'smartTag' ||
          local === 'sdt' ||
          local === 'sdtContent' ||
          local === 'fldSimple'
        ) {
          await walkChildren(children, rPosHalfPt);
        }
        // Skip w:del, w:pPr, w:rPr, w:bookmarkStart, w:proofErr, etc.
      }
    };

    await walkChildren(getChildren(pNode));
    return { kind: 'p', display, matching, mediaIds, mathTypeCount, imageCount, ommlCount };
  };

  const parseTable = async (tblNode: OrderedNode): Promise<ParsedTable> => {
    const rows: ParsedTableCell[][] = [];
    let mathTypeCount = 0;
    let imageCount = 0;
    let ommlCount = 0;

    for (const child of getChildren(tblNode)) {
      if (getLocal(getTag(child)) !== 'tr') continue;
      const rowCells: ParsedTableCell[] = [];
      for (const tc of getChildren(child)) {
        if (getLocal(getTag(tc)) !== 'tc') continue;
        const paras: ParsedParagraph[] = [];
        const cellMedia: string[] = [];
        let cMt = 0;
        let cImg = 0;
        let cOmml = 0;
        for (const tcChild of getChildren(tc)) {
          const l = getLocal(getTag(tcChild));
          if (l === 'p') {
            const p = await parseParagraph(tcChild);
            paras.push(p);
            cellMedia.push(...p.mediaIds);
            cMt += p.mathTypeCount;
            cImg += p.imageCount;
            cOmml += p.ommlCount;
          } else if (l === 'tbl') {
            // Nested table flattened into readable paragraph
            const nested = await parseTable(tcChild);
            const txt = formatTableAsReadableText(nested);
            paras.push({
              kind: 'p',
              display: txt,
              matching: txt,
              mediaIds: [],
              mathTypeCount: nested.mathTypeCount,
              imageCount: nested.imageCount,
              ommlCount: nested.ommlCount,
            });
            cMt += nested.mathTypeCount;
            cImg += nested.imageCount;
            cOmml += nested.ommlCount;
          }
        }
        const display = paras
          .map((p) => p.display.trim())
          .filter(Boolean)
          .join('\n');
        const matching = paras
          .map((p) => p.matching.trim())
          .filter(Boolean)
          .join('\n');
        rowCells.push({
          paragraphs: paras,
          display,
          matching,
          mediaIds: cellMedia,
          mathTypeCount: cMt,
          imageCount: cImg,
          ommlCount: cOmml,
        });
        mathTypeCount += cMt;
        imageCount += cImg;
        ommlCount += cOmml;
      }
      rows.push(rowCells);
    }

    return { kind: 'tbl', rows, mathTypeCount, imageCount, ommlCount };
  };

  // Parse document.xml body blocks in exact order
  const parsedDoc = xmlParser.parse(docXmlStr) as OrderedNode[];
  const bodyNode = findFirstDeep(parsedDoc, 'body');
  if (!bodyNode) {
    throw new Error('Không tìm thấy thẻ w:body trong word/document.xml.');
  }

  const blocks: DocBlock[] = [];
  const collectBodyBlocks = async (nodes: OrderedNode[]) => {
    for (const n of nodes) {
      if ('#text' in n) continue;
      const local = getLocal(getTag(n));
      if (local === 'p') {
        blocks.push(await parseParagraph(n));
      } else if (local === 'tbl') {
        blocks.push(await parseTable(n));
      } else if (local === 'sdt') {
        const content = findFirstDeep(getChildren(n), 'sdtContent');
        if (content) await collectBodyBlocks(getChildren(content));
      }
    }
  };
  await collectBodyBlocks(getChildren(bodyNode));

  // =========================================================================
  // 1. Split Exam Region vs Answer Region
  // =========================================================================
  let endMarkerIdx = -1;
  let answerHeadingIdx = -1;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind !== 'p') continue;
    if (endMarkerIdx === -1 && isEndOfExamMarker(b.display)) {
      endMarkerIdx = i;
    }
    if (answerHeadingIdx === -1 && isAnswerHeading(b.display)) {
      answerHeadingIdx = i;
    }
  }

  let boundaryStatus: WordImportStats['boundaryStatus'] = 'no_answer_section';
  let examBlocks: DocBlock[] = blocks;
  let answerBlocks: DocBlock[] = [];

  if (endMarkerIdx >= 0 && answerHeadingIdx > endMarkerIdx) {
    boundaryStatus = 'exact';
    examBlocks = blocks.slice(0, endMarkerIdx);
    answerBlocks = blocks.slice(answerHeadingIdx + 1);
  } else if (endMarkerIdx === -1 && answerHeadingIdx >= 0) {
    boundaryStatus = 'answer_heading_only';
    examBlocks = blocks.slice(0, answerHeadingIdx);
    answerBlocks = blocks.slice(answerHeadingIdx + 1);
  } else if (endMarkerIdx >= 0 && answerHeadingIdx === -1) {
    const trailingNonEmpty = blocks
      .slice(endMarkerIdx + 1)
      .some((b) => (b.kind === 'p' ? b.display.trim().length > 0 : b.rows.length > 0));
    if (trailingNonEmpty) {
      boundaryStatus = 'ambiguous';
      examBlocks = blocks.slice(0, endMarkerIdx);
      answerBlocks = blocks.slice(endMarkerIdx + 1);
      issues.push({
        id: generateId('iss'),
        severity: 'error',
        code: 'AMBIGUOUS_BOUNDARY',
        message:
          'Tìm thấy dòng kết thúc "HẾT" nhưng không có tiêu đề độc lập "ĐÁP ÁN" rõ ràng phía sau. Vui lòng kiểm tra ranh giới đề thi và đáp án trước khi giao bài.',
      });
    } else {
      boundaryStatus = 'no_answer_section';
      examBlocks = blocks.slice(0, endMarkerIdx);
      answerBlocks = [];
    }
  } else if (endMarkerIdx >= 0 && answerHeadingIdx >= 0 && answerHeadingIdx < endMarkerIdx) {
    boundaryStatus = 'ambiguous';
    examBlocks = blocks.slice(0, answerHeadingIdx);
    answerBlocks = blocks.slice(answerHeadingIdx + 1);
    issues.push({
      id: generateId('iss'),
      severity: 'error',
      code: 'AMBIGUOUS_BOUNDARY',
      message:
        'Tiêu đề "ĐÁP ÁN" xuất hiện trước dòng "HẾT". Vui lòng kiểm tra lại ranh giới giữa vùng đề thi và vùng đáp án trước khi giao bài.',
    });
  } else {
    boundaryStatus = 'no_answer_section';
    examBlocks = blocks;
    answerBlocks = [];
    issues.push({
      id: generateId('iss'),
      severity: 'warning',
      code: 'NO_ANSWER_SECTION',
      message: 'Không phát hiện tiêu đề "ĐÁP ÁN" trong file Word. Giáo viên có thể nhập đáp án trực tiếp hoặc lưu nháp.',
    });
  }

  // Exact MathType occurrence counts (exam region vs answer region; NOT unique file count!)
  const countBlocks = (arr: DocBlock[]) => ({
    mt: arr.reduce((acc, b) => acc + b.mathTypeCount, 0),
    img: arr.reduce((acc, b) => acc + b.imageCount, 0),
    omml: arr.reduce((acc, b) => acc + b.ommlCount, 0),
  });
  const examCounts = countBlocks(examBlocks);
  const answerCounts = countBlocks(answerBlocks);
  const wordStats: WordImportStats = {
    mathTypeTotal: examCounts.mt + answerCounts.mt,
    mathTypeInExam: examCounts.mt,
    mathTypeInAnswer: answerCounts.mt,
    imageCount: examCounts.img,
    ommlCount: examCounts.omml + answerCounts.omml,
    boundaryStatus,
  };

  // =========================================================================
  // 2. Extract Header Metadata strictly from INSIDE the document
  // =========================================================================
  let firstContentIdx = examBlocks.findIndex(
    (b) => b.kind === 'p' && (matchSectionHeader(b.display) !== null || matchQuestionStart(b.display) !== null),
  );
  if (firstContentIdx === -1) firstContentIdx = 0;

  const headerBlocks = examBlocks.slice(0, firstContentIdx);
  const headerLines: string[] = [];
  for (const hb of headerBlocks) {
    if (hb.kind === 'p') {
      const t = hb.display.replace(/\[\[media:[^\]]+\]\]/g, '').trim();
      if (t) headerLines.push(t);
    } else {
      for (const row of hb.rows) {
        for (const cell of row) {
          for (const p of cell.paragraphs) {
            const t = p.display.replace(/\[\[media:[^\]]+\]\]/g, '').trim();
            if (t) headerLines.push(t);
          }
        }
      }
    }
  }

  let schoolName = '';
  let examSubtitle = '';
  let subjectName = '';
  let schoolYearLabel = '';
  let durationMinutes = 90;
  let grade: GradeLevel = 12;
  let gradeDetected = false;

  for (const line of headerLines) {
    const clean = line.replace(/\s+/g, ' ').trim();
    const upper = removeDiacritics(clean).toUpperCase();
    if (!schoolName && /(TRUONG|SO GD|PHONG GD|THPT|THCS)/.test(upper)) {
      schoolName = clean;
    }
    const yearMatch = clean.match(/NĂM\s*HỌC\s*[:\-]?\s*([0-9]{4}\s*[–—\-]\s*[0-9]{4})/i);
    if (yearMatch) {
      schoolYearLabel = yearMatch[1].trim();
    }
    const subjMatch = clean.match(/Môn\s*(?:thi|học)?\s*[:\-]\s*(.+)$/i);
    if (subjMatch) {
      subjectName = subjMatch[1].trim();
    }
    const durMatch = clean.match(/Thời\s*gian\s*(?:làm\s*bài)?\s*[:\-]?\s*(\d+)\s*phút/i);
    if (durMatch) {
      const mins = parseInt(durMatch[1], 10);
      if (mins > 0 && mins <= 360) durationMinutes = mins;
    }
    if (!examSubtitle && /(DE\s*(THI|KIEM\s*TRA|ON)|MAU\s*\d+|THI\s*THU|GIUA\s*KI|CUOI\s*KI|HOC\s*KI)/i.test(upper)) {
      examSubtitle = clean;
    }
    const gradeMatch = clean.match(/(?:TOÁN|TOAN|LỚP|LOP|KHỐI|KHOI)\s*(10|11|12)\b/i);
    if (gradeMatch && !gradeDetected) {
      grade = Number(gradeMatch[1]) as GradeLevel;
      gradeDetected = true;
    }
  }

  // Never infer subject or school year from filename! Build title strictly from inner header lines.
  const titleParts: string[] = [];
  if (examSubtitle) titleParts.push(examSubtitle);
  if (subjectName && !examSubtitle.toLowerCase().includes(subjectName.toLowerCase())) {
    titleParts.push(subjectName);
  }
  const title =
    titleParts.join(' — ').trim() ||
    headerLines.find((l) => l.length > 4) ||
    'Đề kiểm tra nạp từ file Word';

  // =========================================================================
  // 3. Parse Exam Sections & Questions (Preserving exact numbers, order, inline media)
  // =========================================================================
  const sections: ExamSection[] = [];
  const sectionMap = new Map<SectionKey, ExamSection>();

  interface RawQuestionAcc {
    id: string;
    sectionKey: SectionKey;
    sectionTitle: string;
    type: QuestionType;
    originalNumber: number;
    blocks: Array<{ type: 'p'; text: string } | { type: 'tbl'; tbl: ParsedTable }>;
    mediaIds: string[];
  }

  const rawQuestions: RawQuestionAcc[] = [];
  let currentSection: ExamSection | null = null;
  let currentQ: RawQuestionAcc | null = null;
  const orphanImages: Array<{ occId: string; context: string }> = [];

  for (let i = firstContentIdx; i < examBlocks.length; i++) {
    const blk = examBlocks[i];
    if (blk.kind === 'p') {
      const trimmed = blk.display.trim();
      if (!trimmed) continue;

      const secMatch = matchSectionHeader(blk.display);
      if (secMatch) {
        currentQ = null;
        const sec: ExamSection = {
          key: secMatch.key,
          title: secMatch.headingPart,
          instructions: secMatch.instructionsPart || undefined,
          questionType: secMatch.questionType,
        };
        sections.push(sec);
        sectionMap.set(sec.key, sec);
        currentSection = sec;
        continue;
      }

      const qMatch = matchQuestionStart(blk.display);
      if (qMatch) {
        if (!currentSection) {
          // Document has questions without an explicit PHẦN header -> infer single section I
          const fallbackSec: ExamSection = {
            key: 'I',
            title: 'PHẦN I',
            questionType: 'mcq',
          };
          sections.push(fallbackSec);
          sectionMap.set('I', fallbackSec);
          currentSection = fallbackSec;
        }
        currentQ = {
          id: generateId('q'),
          sectionKey: currentSection.key,
          sectionTitle: currentSection.title,
          type: currentSection.questionType,
          originalNumber: qMatch.number,
          blocks: qMatch.rest.trim() ? [{ type: 'p', text: qMatch.rest }] : [],
          mediaIds: [...blk.mediaIds],
        };
        rawQuestions.push(currentQ);
        continue;
      }

      // Continuation paragraph
      if (currentQ) {
        currentQ.blocks.push({ type: 'p', text: blk.display });
        currentQ.mediaIds.push(...blk.mediaIds);
      } else if (currentSection) {
        // Check if this is an orphan image appearing before the first question of a section
        if (blk.imageCount > 0) {
          for (const mid of blk.mediaIds) {
            if (mediaMap[mid]?.kind === 'image') {
              orphanImages.push({ occId: mid, context: currentSection.title });
            }
          }
        }
        // Otherwise it's a continuation line of section instructions (never treat as a question!)
        currentSection.instructions = currentSection.instructions
          ? `${currentSection.instructions}\n${trimmed}`
          : trimmed;
      }
    } else {
      // Table inside exam region
      if (currentQ) {
        currentQ.blocks.push({ type: 'tbl', tbl: blk });
        for (const row of blk.rows) {
          for (const cell of row) currentQ.mediaIds.push(...cell.mediaIds);
        }
      }
    }
  }

  for (const orph of orphanImages) {
    issues.push({
      id: generateId('iss'),
      severity: 'warning',
      code: 'AMBIGUOUS_IMAGE_POSITION',
      message: `Có hình ảnh nằm ngoài câu hỏi (gần "${orph.context}"). Vui lòng kiểm tra và chọn câu hỏi cho hình này.`,
      mediaOccurrenceId: orph.occId,
    });
  }

  // Convert RawQuestionAcc -> structured Question[]
  const questions: Question[] = [];
  const questionByComposite = new Map<string, Question>(); // `${sectionKey}:${originalNumber}`

  rawQuestions.forEach((rq, idx) => {
    const compositeKey = `${rq.sectionKey}:${rq.originalNumber}`;
    if (questionByComposite.has(compositeKey)) {
      issues.push({
        id: generateId('iss'),
        severity: 'error',
        code: 'DUPLICATE_QUESTION_NUMBER',
        message: `Trùng số câu: Phần ${rq.sectionKey} có nhiều hơn một Câu ${rq.originalNumber}.`,
        sectionKey: rq.sectionKey,
        questionId: rq.id,
        questionNumber: rq.originalNumber,
      });
    }

    let q: Question;
    if (rq.type === 'mcq') {
      const { prompt, options, complete } = extractMcqPromptAndOptions(rq.blocks);
      q = {
        id: rq.id,
        number: idx + 1,
        originalNumber: rq.originalNumber,
        sectionKey: rq.sectionKey,
        section: rq.sectionTitle,
        type: 'mcq',
        prompt,
        options,
        correctAnswer: undefined,
        points: 0.25,
        answerApproved: false,
        needsReview: !complete,
        reviewReason: !complete ? 'Chưa tách đủ 4 phương án A, B, C, D.' : undefined,
      };
      if (!complete) {
        issues.push({
          id: generateId('iss'),
          severity: 'error',
          code: 'INCOMPLETE_MCQ_OPTIONS',
          message: `Phần ${rq.sectionKey} – Câu ${rq.originalNumber}: chưa nhận diện đủ 4 phương án A, B, C, D.`,
          sectionKey: rq.sectionKey,
          questionId: rq.id,
          questionNumber: rq.originalNumber,
        });
      }
    } else if (rq.type === 'true_false') {
      const { prompt, subItems, complete } = extractTrueFalsePromptAndSubItems(rq.blocks);
      q = {
        id: rq.id,
        number: idx + 1,
        originalNumber: rq.originalNumber,
        sectionKey: rq.sectionKey,
        section: rq.sectionTitle,
        type: 'true_false',
        prompt,
        subItems,
        points: 1,
        answerApproved: false,
        needsReview: !complete,
        reviewReason: !complete ? 'Chưa tách đủ 4 ý a), b), c), d).' : undefined,
      };
      if (!complete) {
        issues.push({
          id: generateId('iss'),
          severity: 'error',
          code: 'INCOMPLETE_TF_SUBITEMS',
          message: `Phần ${rq.sectionKey} – Câu ${rq.originalNumber}: chưa nhận diện đủ 4 ý a), b), c), d).`,
          sectionKey: rq.sectionKey,
          questionId: rq.id,
          questionNumber: rq.originalNumber,
        });
      }
    } else if (rq.type === 'short_answer') {
      const prompt = rq.blocks
        .map((b) => (b.type === 'p' ? b.text.replace(/\t+/g, ' ').trim() : formatTableAsReadableText(b.tbl)))
        .filter(Boolean)
        .join('\n')
        .trim();
      q = {
        id: rq.id,
        number: idx + 1,
        originalNumber: rq.originalNumber,
        sectionKey: rq.sectionKey,
        section: rq.sectionTitle,
        type: 'short_answer',
        prompt,
        correctAnswer: undefined,
        points: 0.5,
        answerApproved: false,
      };
    } else {
      const { prompt, essaySubItems, pointHint } = extractEssayPromptAndSubItems(rq.blocks);
      q = {
        id: rq.id,
        number: idx + 1,
        originalNumber: rq.originalNumber,
        sectionKey: rq.sectionKey,
        section: rq.sectionTitle,
        type: 'essay',
        prompt,
        essaySubItems: essaySubItems.length > 0 ? essaySubItems : undefined,
        points: pointHint ?? 1,
        answerApproved: false,
        manualGradingConfirmed: false,
      };
    }

    questions.push(q);
    if (!questionByComposite.has(compositeKey)) {
      questionByComposite.set(compositeKey, q);
    }
  });

  // Map every missing/unrenderable media item to its exact section, question, sub-item/option & position!
  for (const pm of pendingMediaIssues) {
    let foundSection: SectionKey | undefined;
    let foundQ: Question | undefined;
    let foundSub: string | undefined;
    let posHint = 'Nội dung tài liệu';
    const token = `[[media:${pm.occId}]]`;

    for (const q of questions) {
      if (q.prompt.includes(token)) {
        foundQ = q;
        foundSection = q.sectionKey;
        posHint = 'Phần dẫn câu hỏi';
        break;
      }
      const opt = q.options?.find((o) => o.text.includes(token));
      if (opt) {
        foundQ = q;
        foundSection = q.sectionKey;
        foundSub = opt.key;
        posHint = `Phương án ${opt.key}`;
        break;
      }
      const tf = q.subItems?.find((s) => s.text.includes(token));
      if (tf) {
        foundQ = q;
        foundSection = q.sectionKey;
        foundSub = tf.key;
        posHint = `Ý ${tf.key})`;
        break;
      }
      const es = q.essaySubItems?.find((s) => s.text.includes(token));
      if (es) {
        foundQ = q;
        foundSection = q.sectionKey;
        foundSub = es.key;
        posHint = `Ý ${es.key})`;
        break;
      }
    }

    if (foundQ) {
      foundQ.needsReview = true;
      foundQ.reviewReason = foundQ.reviewReason
        ? `${foundQ.reviewReason} | ${pm.message}`
        : pm.message;
    }
    const locLabel = foundQ
      ? `Phần ${foundSection || '?'} – Câu ${foundQ.originalNumber ?? foundQ.number}${foundSub ? ` (${posHint})` : ` (${posHint})`}`
      : 'Vùng đề / đáp án';
    issues.push({
      id: generateId('iss'),
      severity: 'error',
      code: pm.code,
      message: `${locLabel}: ${pm.message} Vui lòng gắn lại ảnh trước khi giao bài.`,
      sectionKey: foundSection,
      questionId: foundQ?.id,
      questionNumber: foundQ?.originalNumber ?? foundQ?.number,
      subItemKey: foundSub,
      positionHint: posHint,
      mediaOccurrenceId: pm.occId,
    });
  }

  // =========================================================================
  // 4. Parse Answer Region (Scoring Rules + Tables for I/II/III + Rubrics for IV)
  // =========================================================================
  let ansSection: SectionKey | null = null;

  let detectedPart1Pt: number | null = null;
  let detectedPart3Pt: number | null = null;
  const detectedTfTiers: Partial<Record<1 | 2 | 3 | 4, number>> = {};

  const matchedMcq = new Map<string, string>(); // `I:num` -> 'A'|'B'|'C'|'D'
  const matchedTf = new Map<string, boolean>(); // `II:num:a` -> boolean
  const matchedShort = new Map<string, string>(); // `III:num` -> raw string

  // For Phần IV rubric extraction
  const essayRubricBlocks: DocBlock[] = [];

  const recordAnswerConflict = (
    sec: SectionKey,
    qNum: number,
    subKey: string | undefined,
    msg: string,
    code = 'ANSWER_ISSUE',
  ) => {
    const target = questionByComposite.get(`${sec}:${qNum}`);
    if (target) {
      target.needsReview = true;
      target.reviewReason = target.reviewReason ? `${target.reviewReason} | ${msg}` : msg;
    }
    issues.push({
      id: generateId('iss'),
      severity: 'error',
      code,
      message: msg,
      sectionKey: sec,
      questionId: target?.id,
      questionNumber: qNum,
      subItemKey: subKey,
    });
  };

  for (const blk of answerBlocks) {
    if (blk.kind === 'p') {
      const secM = matchSectionHeader(blk.display);
      if (secM) {
        ansSection = secM.key;
        continue;
      }

      const plainMatch = blk.matching.replace(/\s+/g, ' ').trim();
      if (!plainMatch) continue;

      if (ansSection === 'IV') {
        essayRubricBlocks.push(blk);
        continue;
      }

      // Append rubric text to section metadata (teacher-only!)
      if (ansSection && sectionMap.has(ansSection)) {
        const sObj = sectionMap.get(ansSection)!;
        sObj.rubricText = sObj.rubricText ? `${sObj.rubricText}\n${blk.display.trim()}` : blk.display.trim();
      }

      // Extract scoring numbers from rubric sentences (works even when numbers are MathType WMF objects!)
      const normP = removeDiacritics(plainMatch).toLowerCase();
      if (ansSection === 'I') {
        const m = normP.match(/(?:duoc|dat)\s+(\d+(?:[.,]\d+)?)\s*diem/);
        if (m) detectedPart1Pt = parseVnNumber(m[1]);
      } else if (ansSection === 'II') {
        const mTier = normP.match(/(?:0?([1-4]))\s*y[\s\S]{0,40}?(?:duoc|dat)\s+(\d+(?:[.,]\d+)?)\s*diem/);
        if (mTier) {
          const tierCount = parseInt(mTier[1], 10) as 1 | 2 | 3 | 4;
          const val = parseVnNumber(mTier[2]);
          if (val !== null) detectedTfTiers[tierCount] = val;
        }
      } else if (ansSection === 'III') {
        const m = normP.match(/(?:duoc|dat)\s+(\d+(?:[.,]\d+)?)\s*diem/);
        if (m) detectedPart3Pt = parseVnNumber(m[1]);
      }
      continue;
    }

    // Table in answer region
    if (ansSection === 'IV') {
      essayRubricBlocks.push(blk);
      continue;
    }

    const rows = blk.rows;
    if (rows.length === 0) continue;

    if (ansSection === 'I' || ansSection === 'III') {
      const targetSec = ansSection;
      // Check horizontal paired rows: row starting with "Câu" paired with row starting with "Chọn" / "Đáp án"
      let parsedHorizontal = false;
      for (let r = 0; r + 1 < rows.length; r++) {
        const first0 = normForMatch(rows[r][0]?.matching || '');
        const first1 = normForMatch(rows[r + 1][0]?.matching || '');
        if (/^cau(\s*hoi)?$/.test(first0) && /^(chon|dap\s*an)$/.test(first1)) {
          parsedHorizontal = true;
          const maxCols = Math.max(rows[r].length, rows[r + 1].length);
          for (let c = 1; c < maxCols; c++) {
            const qCell = (rows[r][c]?.matching || '').trim();
            const aCellRaw = (rows[r + 1][c]?.matching || '').trim();
            const qNumM = qCell.match(/(\d+)/);
            if (!qNumM) continue;
            const qNum = parseInt(qNumM[1], 10);
            const cKey = `${targetSec}:${qNum}`;

            if (targetSec === 'I') {
              if (!aCellRaw) {
                recordAnswerConflict(
                  'I',
                  qNum,
                  undefined,
                  `Bảng đáp án Phần I – Câu ${qNum} đang bị bỏ trống.`,
                  'MISSING_ANSWER',
                );
                continue;
              }
              const letterM = aCellRaw.toUpperCase().match(/^([A-D])$/);
              if (!letterM) {
                recordAnswerConflict(
                  'I',
                  qNum,
                  undefined,
                  `Bảng đáp án Phần I – Câu ${qNum} có giá trị không hợp lệ ("${aCellRaw}").`,
                  'INVALID_ANSWER',
                );
                continue;
              }
              const letter = letterM[1];
              if (matchedMcq.has(cKey) && matchedMcq.get(cKey) !== letter) {
                recordAnswerConflict(
                  'I',
                  qNum,
                  undefined,
                  `Bảng đáp án Phần I – Câu ${qNum} bị trùng/mâu thuẫn (${matchedMcq.get(cKey)} và ${letter}).`,
                  'CONFLICTING_ANSWER',
                );
                matchedMcq.delete(cKey);
              } else {
                matchedMcq.set(cKey, letter);
              }
            } else {
              // Phần III: store raw trimmed string verbatim ("0" is valid! Blank is missing!)
              if (aCellRaw === '') {
                recordAnswerConflict(
                  'III',
                  qNum,
                  undefined,
                  `Bảng đáp án Phần III – Câu ${qNum} đang bị bỏ trống.`,
                  'MISSING_ANSWER',
                );
                continue;
              }
              if (matchedShort.has(cKey) && matchedShort.get(cKey) !== aCellRaw) {
                recordAnswerConflict(
                  'III',
                  qNum,
                  undefined,
                  `Bảng đáp án Phần III – Câu ${qNum} bị trùng/mâu thuẫn ("${matchedShort.get(cKey)}" và "${aCellRaw}").`,
                  'CONFLICTING_ANSWER',
                );
                matchedShort.delete(cKey);
              } else {
                matchedShort.set(cKey, aCellRaw);
              }
            }
          }
          r++; // advance past paired Chọn row
        }
      }

      // Vertical 2-column fallback (Header: Câu | Chọn/Đáp án)
      if (!parsedHorizontal && rows.length >= 2 && rows[0].length >= 2) {
        const h0 = normForMatch(rows[0][0]?.matching || '');
        const h1 = normForMatch(rows[0][1]?.matching || '');
        if (/^cau/.test(h0) && /(chon|dap\s*an)/.test(h1)) {
          for (let r = 1; r < rows.length; r++) {
            const qNumM = (rows[r][0]?.matching || '').match(/(\d+)/);
            if (!qNumM) continue;
            const qNum = parseInt(qNumM[1], 10);
            const aRaw = (rows[r][1]?.matching || '').trim();
            const cKey = `${targetSec}:${qNum}`;
            if (targetSec === 'I') {
              const lm = aRaw.toUpperCase().match(/^([A-D])$/);
              if (!lm) {
                recordAnswerConflict('I', qNum, undefined, `Bảng đáp án Phần I – Câu ${qNum} thiếu hoặc không hợp lệ ("${aRaw}").`, 'MISSING_ANSWER');
              } else {
                matchedMcq.set(cKey, lm[1]);
              }
            } else {
              if (aRaw === '') {
                recordAnswerConflict('III', qNum, undefined, `Bảng đáp án Phần III – Câu ${qNum} bị bỏ trống.`, 'MISSING_ANSWER');
              } else {
                matchedShort.set(cKey, aRaw);
              }
            }
          }
        }
      }
    } else if (ansSection === 'II') {
      // Phần II Answer Table:
      // Mode A (Sample BGD 2025): Column-oriented — Row 0 headers are "Câu 1.", "Câu 2.", ... (in ANY order!)
      // and Rows 1..N in each column hold "a) S", "b) S", "c) Đ", "d) Đ"
      const colQuestionMap = new Map<number, number>(); // colIdx -> qNum
      for (let c = 0; c < rows[0].length; c++) {
        const hdr = (rows[0][c]?.matching || '').trim();
        const cm = removeDiacritics(hdr).match(/^cau\s*(\d+)/i);
        if (cm) {
          colQuestionMap.set(c, parseInt(cm[1], 10));
        }
      }

      if (colQuestionMap.size > 0) {
        for (const [colIdx, qNum] of colQuestionMap.entries()) {
          for (let r = 1; r < rows.length; r++) {
            const cellStr = (rows[r][colIdx]?.matching || '').trim();
            if (!cellStr) {
              // Blank cell in a labeled column — do NOT default to Sai!
              const fallbackSubKey = (['a', 'b', 'c', 'd'] as const)[r - 1];
              if (fallbackSubKey) {
                recordAnswerConflict(
                  'II',
                  qNum,
                  fallbackSubKey,
                  `Bảng đáp án Phần II – Câu ${qNum} ý ${fallbackSubKey}) đang bị bỏ trống.`,
                  'MISSING_ANSWER',
                );
              }
              continue;
            }
            // Cell may have multiple lines (e.g. "a) Đ\nb) S") or single line "a) S"
            const subLines = cellStr.split(/\n+/).map((l) => l.trim()).filter(Boolean);
            for (const sl of subLines) {
              const sm = sl.match(/^([a-dA-D])\s*[\)\.\:\-]?\s*(.*)$/);
              if (!sm) {
                recordAnswerConflict(
                  'II',
                  qNum,
                  undefined,
                  `Bảng đáp án Phần II – Câu ${qNum} có ô không rõ ký hiệu ý ("${sl}").`,
                  'INVALID_ANSWER',
                );
                continue;
              }
              const subKey = sm[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
              const parsed = parseTfAnswerToken(sm[2]);
              const tfKey = `II:${qNum}:${subKey}`;
              if (parsed === 'empty') {
                recordAnswerConflict(
                  'II',
                  qNum,
                  subKey,
                  `Bảng đáp án Phần II – Câu ${qNum} ý ${subKey}) chưa có giá trị Đúng/Sai (ô trống).`,
                  'MISSING_ANSWER',
                );
              } else if (parsed === null) {
                recordAnswerConflict(
                  'II',
                  qNum,
                  subKey,
                  `Bảng đáp án Phần II – Câu ${qNum} ý ${subKey}) có giá trị không hợp lệ ("${sm[2]}").`,
                  'INVALID_ANSWER',
                );
              } else if (matchedTf.has(tfKey) && matchedTf.get(tfKey) !== parsed) {
                recordAnswerConflict(
                  'II',
                  qNum,
                  subKey,
                  `Bảng đáp án Phần II – Câu ${qNum} ý ${subKey}) bị trùng/mâu thuẫn.`,
                  'CONFLICTING_ANSWER',
                );
                matchedTf.delete(tfKey);
              } else {
                matchedTf.set(tfKey, parsed);
              }
            }
          }
        }
      } else if (rows.length >= 2) {
        // Mode B fallback: Row-oriented table (col 0 = Câu N, cols 1..4 = a), b), c), d))
        const headerSubs: Array<{ col: number; key: 'a' | 'b' | 'c' | 'd' }> = [];
        for (let c = 1; c < rows[0].length; c++) {
          const hm = (rows[0][c]?.matching || '').trim().match(/^([a-dA-D])[\)\.]?$/);
          if (hm) headerSubs.push({ col: c, key: hm[1].toLowerCase() as 'a' | 'b' | 'c' | 'd' });
        }
        for (let r = 1; r < rows.length; r++) {
          const qm = removeDiacritics(rows[r][0]?.matching || '').match(/(\d+)/);
          if (!qm) continue;
          const qNum = parseInt(qm[1], 10);
          for (const hs of headerSubs) {
            const rawVal = (rows[r][hs.col]?.matching || '').trim();
            const parsed = parseTfAnswerToken(rawVal);
            const tfKey = `II:${qNum}:${hs.key}`;
            if (parsed === true || parsed === false) {
              matchedTf.set(tfKey, parsed);
            } else {
              recordAnswerConflict(
                'II',
                qNum,
                hs.key,
                `Bảng đáp án Phần II – Câu ${qNum} ý ${hs.key}) thiếu hoặc không hợp lệ ("${rawVal}").`,
                'MISSING_ANSWER',
              );
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // 5. Parse Phần IV Essay Rubrics / Solutions (paragraphs OR tables, teacher-only!)
  // =========================================================================
  const essayRubricsByQ = new Map<number, { textParts: string[]; subRubrics: Record<string, string>; pointHint?: number }>();
  let curRubricQ: number | null = null;
  let curRubricSub: string | null = null;

  const ensureEssayRubric = (qNum: number) => {
    let entry = essayRubricsByQ.get(qNum);
    if (!entry) {
      entry = { textParts: [], subRubrics: {} };
      essayRubricsByQ.set(qNum, entry);
    }
    return entry;
  };

  for (const blk of essayRubricBlocks) {
    if (blk.kind === 'p') {
      const txt = blk.display.trim();
      if (!txt) continue;
      const qm = matchQuestionStart(txt);
      if (qm) {
        curRubricQ = qm.number;
        curRubricSub = null;
        const entry = ensureEssayRubric(curRubricQ);
        if (qm.rest.trim()) entry.textParts.push(qm.rest.trim());
        const ptM = blk.matching.match(/\(\s*(\d+(?:[.,]\d+)?)\s*(?:điểm|diem|đ)\s*\)/i);
        if (ptM) entry.pointHint = parseVnNumber(ptM[1]) ?? entry.pointHint;
        continue;
      }
      if (curRubricQ !== null) {
        const entry = ensureEssayRubric(curRubricQ);
        const sm = matchSubItemStart(txt);
        if (sm) {
          curRubricSub = sm.key;
          entry.subRubrics[sm.key] = sm.rest.trim();
        } else if (curRubricSub) {
          entry.subRubrics[curRubricSub] = `${entry.subRubrics[curRubricSub]}\n${txt}`.trim();
        }
        entry.textParts.push(txt);
      }
    } else {
      // Table rubric for Phần IV (e.g., Col 0 = Câu/Ý, Col 1 = Nội dung/Lời giải, Col 2 = Điểm)
      for (const row of blk.rows) {
        const c0 = (row[0]?.display || '').trim();
        const c1 = (row[1]?.display || '').trim();
        const c2 = (row[2]?.matching || '').trim();
        const norm0 = normForMatch(c0);
        if (/^(cau|bai|phan)\s*\/?\s*(y)?$/.test(norm0) && /(noi dung|loi giai|dap an)/.test(normForMatch(c1))) {
          continue; // skip table header row
        }
        const qm = removeDiacritics(c0).match(/(?:cau|bai)\s*(\d+)/i);
        if (qm) {
          curRubricQ = parseInt(qm[1], 10);
          curRubricSub = null;
        }
        if (curRubricQ !== null) {
          const entry = ensureEssayRubric(curRubricQ);
          const subM = c0.match(/(?:^|\s|ý\s*)([a-hA-H])\s*[\)\.]?/i);
          const line = [c0, c1, c2 ? `(${c2} điểm)` : ''].filter(Boolean).join(' — ');
          if (line) entry.textParts.push(line);
          if (subM && !qm) {
            const sk = subM[1].toLowerCase();
            entry.subRubrics[sk] = [c1, c2 ? `(${c2} điểm)` : ''].filter(Boolean).join(' ').trim();
          }
          if (c2) {
            const pVal = parseVnNumber(c2.replace(/[^\d.,]/g, ''));
            if (pVal !== null) {
              entry.pointHint = Math.round(((entry.pointHint || 0) + pVal) * 100) / 100;
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // 6. Attach Matched Answers & Rubrics to Questions via Composite Keys
  // =========================================================================
  const part1Pt = detectedPart1Pt ?? 0.25;
  const part3Pt = detectedPart3Pt ?? 0.5;
  const hasBgdTiers =
    detectedTfTiers[1] === 0.1 &&
    detectedTfTiers[2] === 0.25 &&
    detectedTfTiers[3] === 0.5 &&
    (detectedTfTiers[4] === 1 || detectedTfTiers[4] === undefined);
  const part2TfMode: TfScoringMode =
    hasBgdTiers || sectionMap.has('II') ? 'bgd_2025' : 'linear';
  const scoringDetectedFromRubric =
    (!sectionMap.has('I') || detectedPart1Pt !== null) &&
    (!sectionMap.has('II') || hasBgdTiers) &&
    (!sectionMap.has('III') || detectedPart3Pt !== null);

  for (const q of questions) {
    const qNum = q.originalNumber ?? q.number;
    const secKey = q.sectionKey ?? 'I';
    const cKey = `${secKey}:${qNum}`;

    if (q.type === 'mcq') {
      q.points = part1Pt;
      const ans = matchedMcq.get(cKey);
      if (ans) {
        q.correctAnswer = ans;
        q.answerApproved = !q.needsReview;
      } else {
        q.needsReview = true;
        q.answerApproved = false;
        const alreadyReported = issues.some((i) => i.questionId === q.id && (i.code === 'MISSING_ANSWER' || i.code === 'INVALID_ANSWER' || i.code === 'CONFLICTING_ANSWER'));
        if (!alreadyReported) {
          issues.push({
            id: generateId('iss'),
            severity: 'error',
            code: 'MISSING_ANSWER',
            message: `Phần ${secKey} – Câu ${qNum}: chưa ghép được đáp án trắc nghiệm (A/B/C/D).`,
            sectionKey: secKey,
            questionId: q.id,
            questionNumber: qNum,
          });
        }
      }
    } else if (q.type === 'true_false') {
      q.points = 1;
      let allMatched = true;
      for (const sub of q.subItems || []) {
        const tfKey = `${secKey}:${qNum}:${sub.key}`;
        if (matchedTf.has(tfKey)) {
          sub.correct = matchedTf.get(tfKey);
        } else {
          sub.correct = undefined;
          allMatched = false;
          const alreadyReported = issues.some(
            (i) => i.questionId === q.id && i.subItemKey === sub.key && (i.code === 'MISSING_ANSWER' || i.code === 'INVALID_ANSWER' || i.code === 'CONFLICTING_ANSWER'),
          );
          if (!alreadyReported) {
            issues.push({
              id: generateId('iss'),
              severity: 'error',
              code: 'MISSING_ANSWER',
              message: `Phần ${secKey} – Câu ${qNum} ý ${sub.key}): chưa ghép được đáp án Đúng/Sai.`,
              sectionKey: secKey,
              questionId: q.id,
              questionNumber: qNum,
              subItemKey: sub.key,
            });
          }
        }
      }
      if (!allMatched) {
        q.needsReview = true;
        q.answerApproved = false;
      } else {
        q.answerApproved = !q.needsReview;
      }
    } else if (q.type === 'short_answer') {
      q.points = part3Pt;
      if (matchedShort.has(cKey)) {
        q.correctAnswer = matchedShort.get(cKey)!; // "0" preserved verbatim!
        q.answerApproved = !q.needsReview;
      } else {
        q.needsReview = true;
        q.answerApproved = false;
        const alreadyReported = issues.some((i) => i.questionId === q.id && (i.code === 'MISSING_ANSWER' || i.code === 'CONFLICTING_ANSWER'));
        if (!alreadyReported) {
          issues.push({
            id: generateId('iss'),
            severity: 'error',
            code: 'MISSING_ANSWER',
            message: `Phần ${secKey} – Câu ${qNum}: chưa ghép được đáp án trả lời ngắn.`,
            sectionKey: secKey,
            questionId: q.id,
            questionNumber: qNum,
          });
        }
      }
    } else if (q.type === 'essay') {
      const rub = essayRubricsByQ.get(qNum);
      if (rub && rub.textParts.length > 0) {
        q.gradingRubric = rub.textParts.join('\n').trim();
        if (q.essaySubItems) {
          for (const sub of q.essaySubItems) {
            if (rub.subRubrics[sub.key]) {
              sub.rubric = rub.subRubrics[sub.key];
            }
          }
        }
        if (rub.pointHint && (!q.points || q.points === 1)) {
          q.points = rub.pointHint;
        }
        q.manualGradingConfirmed = true;
      } else {
        q.manualGradingConfirmed = false;
        issues.push({
          id: generateId('iss'),
          severity: 'warning',
          code: 'MISSING_ESSAY_RUBRIC',
          message: `Phần ${secKey} – Câu ${qNum} (Tự luận): chưa có hướng dẫn chấm trong file Word. Giáo viên có thể bổ sung hướng dẫn chấm hoặc xác nhận chấm thủ công.`,
          sectionKey: secKey,
          questionId: q.id,
          questionNumber: qNum,
        });
      }
    }
  }

  // Compute section totals & recommended maxScore
  for (const sec of sections) {
    const secQs = questions.filter((q) => q.sectionKey === sec.key);
    sec.totalPoints = Math.round(secQs.reduce((acc, q) => acc + (q.points || 0), 0) * 100) / 100;
    if (sec.questionType === 'mcq') sec.pointsPerQuestion = part1Pt;
    else if (sec.questionType === 'true_false') {
      sec.pointsPerQuestion = 1;
      sec.tfScoringMode = part2TfMode;
    } else if (sec.questionType === 'short_answer') sec.pointsPerQuestion = part3Pt;
    else if (sec.questionType === 'essay') sec.pointsPerQuestion = secQs[0]?.points ?? 1;
  }

  const totalPts = Math.round(questions.reduce((acc, q) => acc + (q.points || 0), 0) * 100) / 100;
  const maxScore = totalPts > 0 ? totalPts : 10;

  if (!scoringDetectedFromRubric && questions.some((q) => q.type !== 'essay')) {
    issues.push({
      id: generateId('iss'),
      severity: 'warning',
      code: 'SCORING_NEEDS_CONFIRMATION',
      message:
        'Một số mức điểm trong hướng dẫn chấm chưa xác định chắc chắn hoàn toàn. Hệ thống đã đề xuất thang điểm chuẩn để giáo viên kiểm tra và xác nhận.',
    });
  }

  const draftExam: Omit<Exam, 'id' | 'createdAt' | 'updatedAt'> = {
    title,
    grade,
    category: /THI\s*THU|GIUA\s*KI|CUOI\s*KI/i.test(removeDiacritics(title)) ? 'Đề thi thử' : 'Đề ôn tập',
    source: 'word',
    difficulty: 'Thông hiểu',
    topic: 'Tổng hợp ôn thi',
    durationMinutes,
    maxAttempts: 1,
    maxScore,
    status: 'draft',
    schoolName: schoolName || undefined,
    examSubtitle: examSubtitle || undefined,
    subjectName: subjectName || undefined,
    schoolYearLabel: schoolYearLabel || undefined,
    sections,
    tfScoringMode: part2TfMode,
    scoringConfirmed: scoringDetectedFromRubric,
    boundaryConfirmed: boundaryStatus === 'exact' || boundaryStatus === 'answer_heading_only',
    mediaMap,
    importIssues: issues,
    wordStats,
    questions,
  };

  return {
    draftExam,
    mediaBlobs,
    proposedScoring: {
      detectedFromRubric: scoringDetectedFromRubric,
      needsConfirmation: !scoringDetectedFromRubric,
      part1PointsPerQuestion: part1Pt,
      part2PointsPerQuestion: 1,
      part2TfScoringMode: part2TfMode,
      part3PointsPerQuestion: part3Pt,
      part4DefaultPointsPerQuestion: 1,
      recommendedMaxScore: maxScore,
    },
    stats: wordStats,
    issues,
  };
}

function extractedTextHint(progId: string): string {
  return progId ? `Công thức (${progId})` : 'Công thức Toán';
}
