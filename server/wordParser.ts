import crypto from 'crypto';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import type {
  AnswerConflict,
  AnswerEvidence,
  Exam,
  ExamMediaCrop,
  ExamMediaItem,
  ExamSection,
  ExamTableCell,
  ExamTableData,
  EssaySubItem,
  GradeLevel,
  McqOption,
  Question,
  QuestionType,
  SectionKey,
  TfScoringMode,
  TrueFalseSubItem,
  UnmatchedSolutionItem,
  WordImportIssue,
  WordImportStats,
  WordOriginalBlock,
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

function findDirectChild(nodes: OrderedNode[], localName: string): OrderedNode | undefined {
  return nodes.find((n) => !('#text' in n) && getLocal(getTag(n)) === localName);
}

function findDeep(nodes: OrderedNode[], localName: string): OrderedNode[] {
  const out: OrderedNode[] = [];
  const walk = (arr: OrderedNode[]) => {
    for (const n of arr) {
      if ('#text' in n) continue;
      if (getLocal(getTag(n)) === localName) out.push(n);
      walk(getChildren(n));
    }
  };
  walk(nodes);
  return out;
}

function findFirstDeep(nodes: OrderedNode[], localName: string): OrderedNode | undefined {
  for (const n of nodes) {
    if ('#text' in n) continue;
    if (getLocal(getTag(n)) === localName) return n;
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

// =============================================================================
// Styles.xml Underline Inheritance & Numbering.xml Auto-List Resolver
// =============================================================================
function readUnderlineFromRPr(rPrNode: OrderedNode | undefined): boolean | undefined {
  if (!rPrNode) return undefined;
  const uNode = findDirectChild(getChildren(rPrNode), 'u');
  if (!uNode) return undefined;
  const val = getAttr(uNode, 'val').toLowerCase().trim();
  // <w:u/> without val means single underline; w:val="none" explicitly disables underline!
  if (val === 'none' || val === '0' || val === 'false') return false;
  return true;
}

interface StyleResolver {
  resolve(styleId: string | undefined): boolean | undefined;
  docDefaultUnderline: boolean;
}

function buildStyleResolver(stylesXmlStr: string | null): StyleResolver {
  if (!stylesXmlStr) {
    return { resolve: () => undefined, docDefaultUnderline: false };
  }
  const parsed = xmlParser.parse(stylesXmlStr) as OrderedNode[];
  let docDefaultUnderline = false;
  const docDefaults = findFirstDeep(parsed, 'docDefaults');
  if (docDefaults) {
    const rPrDef = findFirstDeep(getChildren(docDefaults), 'rPrDefault');
    if (rPrDef) {
      const rPr = findFirstDeep(getChildren(rPrDef), 'rPr');
      if (readUnderlineFromRPr(rPr) === true) docDefaultUnderline = true;
    }
  }

  const rawStyles = new Map<string, { basedOn?: string; underline?: boolean }>();
  for (const st of findDeep(parsed, 'style')) {
    const id = getAttr(st, 'styleId');
    if (!id) continue;
    const ch = getChildren(st);
    const basedOnNode = findDirectChild(ch, 'basedOn');
    const basedOn = basedOnNode ? getAttr(basedOnNode, 'val') : undefined;
    const rPr = findDirectChild(ch, 'rPr');
    const underline = readUnderlineFromRPr(rPr);
    rawStyles.set(id, { basedOn, underline });
  }

  const cache = new Map<string, boolean | undefined>();
  const resolve = (styleId: string | undefined, seen = new Set<string>()): boolean | undefined => {
    if (!styleId) return undefined;
    if (cache.has(styleId)) return cache.get(styleId);
    if (seen.has(styleId)) return undefined;
    seen.add(styleId);
    const entry = rawStyles.get(styleId);
    if (!entry) return undefined;
    if (entry.underline !== undefined) {
      cache.set(styleId, entry.underline);
      return entry.underline;
    }
    const parent = entry.basedOn ? resolve(entry.basedOn, seen) : undefined;
    cache.set(styleId, parent);
    return parent;
  };

  return { resolve, docDefaultUnderline };
}

interface NumberingLevelDef {
  start: number;
  numFmt: string;
  lvlText: string;
}

interface NumberingTracker {
  nextPrefix(numId: string, ilvl: number): string;
}

function formatNumValue(val: number, fmt: string): string {
  const f = fmt.toLowerCase();
  if (f === 'lowerletter') {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    return val >= 1 && val <= 26 ? letters[val - 1] : String(val);
  }
  if (f === 'upperletter') {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    return val >= 1 && val <= 26 ? letters[val - 1] : String(val);
  }
  if (f === 'upperroman' || f === 'lowerroman') {
    const pairs: [number, string][] = [
      [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
    ];
    let n = val;
    let res = '';
    for (const [k, s] of pairs) {
      while (n >= k) {
        res += s;
        n -= k;
      }
    }
    return f === 'lowerroman' ? res.toLowerCase() : res;
  }
  if (f === 'bullet' || f === 'none') return '';
  return String(val);
}

function buildNumberingTracker(numberingXmlStr: string | null): NumberingTracker {
  if (!numberingXmlStr) return { nextPrefix: () => '' };
  const parsed = xmlParser.parse(numberingXmlStr) as OrderedNode[];
  const abstractMap = new Map<string, Map<number, NumberingLevelDef>>();
  const numToAbstract = new Map<string, { abstractId: string; overrides: Map<number, number> }>();

  for (const an of findDeep(parsed, 'abstractNum')) {
    const aid = getAttr(an, 'abstractNumId');
    if (!aid) continue;
    const lvls = new Map<number, NumberingLevelDef>();
    for (const lvl of findDeep(getChildren(an), 'lvl')) {
      const ilvl = parseInt(getAttr(lvl, 'ilvl') || '0', 10);
      const ch = getChildren(lvl);
      const startNode = findDirectChild(ch, 'start');
      const fmtNode = findDirectChild(ch, 'numFmt');
      const txtNode = findDirectChild(ch, 'lvlText');
      lvls.set(ilvl, {
        start: startNode ? parseInt(getAttr(startNode, 'val') || '1', 10) : 1,
        numFmt: fmtNode ? getAttr(fmtNode, 'val') || 'decimal' : 'decimal',
        lvlText: txtNode ? getAttr(txtNode, 'val') || '' : '',
      });
    }
    abstractMap.set(aid, lvls);
  }

  for (const num of findDeep(parsed, 'num')) {
    const nid = getAttr(num, 'numId');
    if (!nid) continue;
    const ch = getChildren(num);
    const aidNode = findDirectChild(ch, 'abstractNumId');
    const aid = aidNode ? getAttr(aidNode, 'val') : '';
    const overrides = new Map<number, number>();
    for (const ov of findDeep(ch, 'lvlOverride')) {
      const ilvl = parseInt(getAttr(ov, 'ilvl') || '0', 10);
      const so = findFirstDeep(getChildren(ov), 'startOverride');
      if (so) {
        const sv = parseInt(getAttr(so, 'val') || '1', 10);
        if (Number.isFinite(sv)) overrides.set(ilvl, sv);
      }
    }
    if (aid) numToAbstract.set(nid, { abstractId: aid, overrides });
  }

  const counters = new Map<string, Map<number, number>>();

  return {
    nextPrefix(numId: string, ilvl: number): string {
      const mapping = numToAbstract.get(numId);
      if (!mapping) return '';
      const lvls = abstractMap.get(mapping.abstractId);
      const def = lvls?.get(ilvl);
      if (!def || def.numFmt === 'bullet' || def.numFmt === 'none' || !def.lvlText) return '';

      let numCounters = counters.get(numId);
      if (!numCounters) {
        numCounters = new Map();
        counters.set(numId, numCounters);
      }
      const prev = numCounters.get(ilvl);
      const startVal = mapping.overrides.get(ilvl) ?? def.start;
      const cur = prev === undefined ? startVal : prev + 1;
      numCounters.set(ilvl, cur);
      // Reset deeper levels
      for (const k of Array.from(numCounters.keys())) {
        if (k > ilvl) numCounters.delete(k);
      }

      let rendered = def.lvlText.replace(/%(\d+)/g, (_m, g1) => {
        const lvlIdx = parseInt(g1, 10) - 1;
        const lDef = lvls?.get(lvlIdx);
        const lVal = numCounters!.get(lvlIdx) ?? (lDef?.start ?? 1);
        return formatNumValue(lVal, lDef?.numFmt || 'decimal');
      });
      if (!rendered.trim()) return '';
      if (!/\s$/.test(rendered)) rendered += ' ';
      return rendered;
    },
  };
}

// =============================================================================
// Core Document Block Types
// =============================================================================
interface ParsedParagraph {
  kind: 'p';
  blockIndex: number;
  display: string;          // exact preserved display string with [[media:id]], $...$, \t, \n
  underlineMask: boolean[]; // exact length === display.length
  matching: string;         // parallel string where [[media:id]] -> extractedText
  mediaIds: string[];       // occurrence IDs in this paragraph
  rightMediaIds: string[];  // occurrence IDs floated right via anchor/VML
  mathTypeCount: number;
  equation3Count?: number;
  imageCount: number;
  ommlCount: number;
  align?: 'left' | 'center' | 'right';
  pageBreakBefore?: boolean;
}

interface ParsedTableCell {
  paragraphs: ParsedParagraph[];
  display: string;
  underlineMask: boolean[];
  matching: string;
  mediaIds: string[];
  mathTypeCount: number;
  equation3Count?: number;
  imageCount: number;
  ommlCount: number;
  colSpan: number;
  vMerge?: 'restart' | 'continue';
  rowSpan: number;
  align?: 'left' | 'center' | 'right';
  bgFill?: string;
}

interface ParsedTable {
  kind: 'tbl';
  blockIndex: number;
  rows: ParsedTableCell[][];
  hasBorders: boolean;
  mathTypeCount: number;
  equation3Count?: number;
  imageCount: number;
  ommlCount: number;
}

type DocBlock = ParsedParagraph | ParsedTable;

function normForMatch(s: string): string {
  return removeDiacritics(s.normalize('NFC')).replace(/\s+/g, ' ').trim();
}

function isRangeUnderlined(mask: boolean[], start: number, end: number, text: string): boolean {
  let totalVisible = 0;
  let underlinedVisible = 0;
  const s = Math.max(0, start);
  const e = Math.min(text.length, mask.length, end);
  for (let i = s; i < e; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) continue;
    totalVisible++;
    if (mask[i]) underlinedVisible++;
  }
  return totalVisible > 0 && underlinedVisible / totalVisible >= 0.85;
}

function hasAnyUnderlinedLetter(mask: boolean[], start: number, end: number, text: string): boolean {
  const s = Math.max(0, start);
  const e = Math.min(text.length, mask.length, end);
  for (let i = s; i < e; i++) {
    if (/[A-Za-z0-9]/.test(text[i]) && mask[i]) return true;
  }
  return false;
}

function isEndOfExamMarker(display: string): boolean {
  const plain = display.replace(/\[\[media:[^\]]+\]\]/g, '').trim();
  if (!plain || plain.length > 48) return false;
  const n = removeDiacritics(plain.normalize('NFC')).toUpperCase().trim();
  return /^[-–—_=*•·~\s]*HET[-–—_=*•·~\s!.]*$/.test(n);
}

function isAnswerOrEndSolutionHeading(display: string): boolean {
  const plain = display.replace(/\[\[media:[^\]]+\]\]/g, '').trim();
  if (!plain || plain.length > 90) return false;
  const n = removeDiacritics(plain.normalize('NFC')).toUpperCase().replace(/\s+/g, ' ').trim();
  return /^(DAP AN(\s*(VA|&|-|–|—)?\s*(HUONG DAN CHAM|THANG DIEM|LOI GIAI CHI TIET|LOI GIAI|BIEU DIEM|HUONG DAN GIAI))?|HUONG DAN CHAM(\s*(VA|&|-|–|—)?\s*(THANG DIEM|DAP AN|BIEU DIEM))?|BANG DAP AN|HUONG DAN GIAI(\s*CHI TIET)?|LOI GIAI CHI TIET)\s*[:.\-–—]*$/.test(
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
  const norm = removeDiacritics(plainStart.normalize('NFC')).toUpperCase();
  const m = norm.match(/^PHAN\s+(IV|III|II|I)(?=\s*[\.\:\-\–\—\t]|\s|$)/);
  if (!m) return null;
  const key = m[1] as SectionKey;

  let questionType: QuestionType =
    key === 'I' ? 'mcq' : key === 'II' ? 'true_false' : key === 'III' ? 'short_answer' : 'essay';
  if (/TU\s*LUAN/.test(norm)) questionType = 'essay';
  else if (/DUNG\s*[\-\/]?\s*SAI/.test(norm)) questionType = 'true_false';
  else if (/TRA\s*LOI\s*NGAN/.test(norm)) questionType = 'short_answer';
  else if (/NHIEU\s*(PHUONG\s*AN|LUA\s*CHON)/.test(norm)) questionType = 'mcq';

  let headingPart = trimmed.trim();
  let instructionsPart = '';
  const instrMatch = trimmed
    .normalize('NFC')
    .match(/^(PHẦN\s+(?:IV|III|II|I)\s*[\.\:\-\–\—]?\s*[^\.\n]*\.?)\s+((?:Thí sinh|Học sinh|Mỗi câu|Trong mỗi|Trình bày)[\s\S]*)$/i);
  if (instrMatch) {
    headingPart = instrMatch[1].trim();
    instructionsPart = instrMatch[2].trim();
  }
  return { key, headingPart, instructionsPart, questionType };
}

function matchQuestionStart(display: string): {
  labelPrefix: 'Câu' | 'Bài';
  number: number;
  questionCode?: string;
  restStartIdx: number;
  rest: string;
} | null {
  const nfc = display.normalize('NFC');
  const leadMatch = nfc.match(/^([\t\s]*)(Câu|Cau|Bài|Bai)\s*(\d+)\s*([\.:\)])\s*/i);
  if (!leadMatch) return null;
  const num = parseInt(leadMatch[3], 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  const labelPrefix: 'Câu' | 'Bài' = /^b/i.test(leadMatch[2]) ? 'Bài' : 'Câu';

  // Compute offset in original display string by counting matched characters safely
  let rawPos = leadMatch[0].length;
  // Map accurately when combining marks could alter length
  if (nfc.length !== display.length) {
    const rawM = display.match(/^[\t\s]*(?:C[^\s\d]{1,4}u|B[^\s\d]{1,4}i)\s*\d+\s*[\.:\)]\s*/i);
    if (rawM) rawPos = rawM[0].length;
  }

  let rest = display.slice(rawPos);
  let questionCode: string | undefined;

  // Detect optional question code immediately after "Câu 1." like "[2D1N1-1]" or "[2H5H1-2]"
  const codeM = rest.match(/^\[\s*([A-Za-z0-9][A-Za-z0-9._-]{2,22})\s*\]\s*/);
  if (codeM && /[A-Za-z]/.test(codeM[1]) && /\d/.test(codeM[1]) && !codeM[1].includes(';')) {
    questionCode = codeM[1].trim();
    rawPos += codeM[0].length;
    rest = rest.slice(codeM[0].length);
  }

  return { labelPrefix, number: num, questionCode, restStartIdx: rawPos, rest };
}

function matchInlineSolutionStart(display: string): { content: string } | null {
  const nfc = display.normalize('NFC');
  const trimmed = nfc.replace(/^[\t\s]+/, '');
  // Match explicit Vietnamese solution labels; avoid false triggers like "Giải phương trình..."
  const m = trimmed.match(
    /^(?:Lời\s+giải\s+chi\s+tiết|Lời\s+giải|Hướng\s+dẫn\s+giải|Hướng\s+dẫn\s+chấm|Bài\s+giải|Cách\s+giải|Giải\s*[:.])\s*[:.\-–—]?\s*([\s\S]*)$/i,
  );
  if (!m) {
    // Also accept standalone "Giải" on its own line
    if (/^Giải\s*$/i.test(trimmed)) return { content: '' };
    return null;
  }
  return { content: m[1] || '' };
}

function matchInlineShortAnswerLine(
  display: string,
  mask: boolean[],
): { value: string; underlined: boolean } | null {
  const trimmed = display.replace(/^[\t\s]+/, '');
  const lead = display.length - trimmed.length;
  const nfc = trimmed.normalize('NFC');
  const m = nfc.match(/^(?:Đáp\s*số|Dap\s*so|Đáp\s*án|Dap\s*an|Kết\s*quả|Ket\s*qua|ĐS|DS|Trả\s*lời|Tra\s*loi)\s*[:=\-–—]\s*(.+)$/i);
  if (!m) return null;
  const rawVal = m[1].replace(/\t+/g, ' ').trim();
  if (!rawVal || rawVal.length > 60) return null;
  // Ignore if it's a long sentence rather than a short answer value
  if (rawVal.split(/\s+/).length > 5 && !/^\$[^$]+\$$/.test(rawVal)) return null;
  const valStart = lead + Math.max(0, trimmed.lastIndexOf(rawVal));
  const underlined = isRangeUnderlined(mask, valStart, valStart + rawVal.length, display);
  // Strip wrapping $...$ if answer was written as single OMML number like $10$
  const cleanVal = /^\$([+-]?\d+(?:[.,]\d+)?)\$$/.test(rawVal)
    ? rawVal.slice(1, -1).trim()
    : rawVal.replace(/\.$/, '').trim();
  return { value: cleanVal, underlined };
}

function extractTrailingReferenceAnswer(
  text: string,
  mask?: boolean[],
): { cleaned: string; refAnswer?: string; underlined?: boolean } {
  // Matches trailing "ĐS: 5" / "Đáp số: 5" at end of an essay or short-answer prompt line
  const nfc = text.normalize('NFC');
  const m = nfc.match(/([\s\t]+)(?:ĐS|DS|Đáp\s*số|Dap\s*so)\s*[:=]\s*([^\n]{1,40})$/i);
  if (!m) return { cleaned: text };
  const rawVal = m[2].trim();
  if (!rawVal) return { cleaned: text };
  const idx = text.length - m[0].length;
  const valStart = text.lastIndexOf(rawVal);
  const underlined = mask && valStart >= 0 ? isRangeUnderlined(mask, valStart, valStart + rawVal.length, text) : false;
  const cleanVal = /^\$([+-]?\d+(?:[.,]\d+)?)\$$/.test(rawVal)
    ? rawVal.slice(1, -1).trim()
    : rawVal.replace(/\.$/, '').trim();
  return {
    cleaned: text.slice(0, Math.max(0, idx)).trimEnd(),
    refAnswer: cleanVal,
    underlined,
  };
}

function extractExplicitSolutionKeyChoice(solutionText: string): string | null {
  // STRICT: only match explicit "Chọn A" / "Chọn đáp án B" / "Đáp án đúng là C" / "Đáp án: D"
  const norm = removeDiacritics(solutionText.normalize('NFC'));
  const matches: string[] = [];
  const re = /(?:^|[\s.,;()\-–—])(?:Chon(?:\s+dap\s+an|\s+phuong\s+an)?|Dap\s+an(?:\s+dung)?\s*(?:la)?)\s*[:.]?\s*([A-D])(?=\s*[.,;)\]]|\s*$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm)) !== null) {
    matches.push(m[1].toUpperCase());
  }
  const unique = Array.from(new Set(matches));
  return unique.length === 1 ? unique[0] : null;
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

function cleanOptionText(raw: string): string {
  return raw.replace(/^[\t\s]+/, '').replace(/[\t\s]+$/, '');
}

function parseTfMarkCell(raw: string): boolean {
  const t = removeDiacritics(raw.normalize('NFC')).replace(/\s+/g, '').toLowerCase();
  return t === 'x' || t === '✓' || t === '✔' || t === 'v' || t === '1' || t === 'd' || t === 's' || t === '•';
}

function parseTfAnswerToken(raw: string): boolean | null | 'empty' {
  const cleaned = removeDiacritics(raw.normalize('NFC')).replace(/[^a-z]/gi, '').toLowerCase();
  if (!cleaned) return 'empty';
  if (cleaned === 'd' || cleaned === 'dung' || cleaned === 'true' || cleaned === 't') return true;
  if (cleaned === 's' || cleaned === 'sai' || cleaned === 'false' || cleaned === 'f') return false;
  return null;
}

// =============================================================================
// Rich Paragraph + Table Helpers for Questions
// =============================================================================
interface QuestionBlockItem {
  type: 'p' | 'tbl';
  text?: string;
  mask?: boolean[];
  rightMediaIds?: string[];
  tbl?: ParsedTable;
}

function extractMcqPromptAndOptions(
  blocks: QuestionBlockItem[],
  registerTable: (tbl: ParsedTable) => string,
  mediaMap: Record<string, ExamMediaItem>,
): {
  prompt: string;
  options: McqOption[];
  complete: boolean;
  rightSideMediaIds: string[];
  underlinedChoices: AnswerEvidence[];
} {
  const optMap: Partial<Record<'A' | 'B' | 'C' | 'D', string>> = {};
  const promptLines: string[] = [];
  const rightSideMediaIds: string[] = [];
  const underlinedChoices: AnswerEvidence[] = [];
  let inOptions = false;
  let lastOptKey: 'A' | 'B' | 'C' | 'D' | null = null;

  const recordUnderlineChoice = (key: 'A' | 'B' | 'C' | 'D', detail: string) => {
    if (!underlinedChoices.some((e) => e.value === key)) {
      underlinedChoices.push({ source: 'underline', value: key, detail });
    }
  };

  const parseLineForOptions = (line: string, mask: boolean[]): boolean => {
    const matches: Array<{
      key: 'A' | 'B' | 'C' | 'D';
      matchStart: number;
      letterIdx: number;
      labelEnd: number;
      contentStart: number;
    }> = [];
    const scanRe = /(^|[\t]|\s{2,}|[\.\,\;\?\!\]\)]\s+)([A-D])(\s*[\.\)])(?=\s|\t|\[\[media:|\$|$)/g;
    let m: RegExpExecArray | null;
    while ((m = scanRe.exec(line)) !== null) {
      const prefix = m[1];
      const key = m[2] as 'A' | 'B' | 'C' | 'D';
      const punctKeep = /^[\.\,\;\?\!\]\)]/.test(prefix) ? 1 : 0;
      const matchStart = m.index + punctKeep;
      const letterIdx = m.index + prefix.length;
      const labelEnd = letterIdx + 1 + m[3].length;
      const contentStart = m.index + m[0].length;
      matches.push({ key, matchStart, letterIdx, labelEnd, contentStart });
    }

    if (matches.length === 0) return false;

    const order: ('A' | 'B' | 'C' | 'D')[] = ['A', 'B', 'C', 'D'];
    const startIdx = !inOptions ? 0 : lastOptKey ? order.indexOf(lastOptKey) + 1 : 0;
    if (startIdx >= 4) return false;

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

    if (!inOptions && chosen.length === 1) {
      const leadingBeforeA = line.slice(0, chosen[0].matchStart).replace(/[\t\s]+/g, '');
      if (leadingBeforeA.length > 0) return false;
    }

    const before = line.slice(0, chosen[0].matchStart).replace(/[\t\s]+$/, '');
    if (before.trim()) {
      if (!inOptions) promptLines.push(before.trim());
      else if (lastOptKey) optMap[lastOptKey] = `${optMap[lastOptKey] || ''}\n${before.trim()}`.trim();
    }

    for (let i = 0; i < chosen.length; i++) {
      const cur = chosen[i];
      const nextStart = i + 1 < chosen.length ? chosen[i + 1].matchStart : line.length;
      const rawSlice = line.slice(cur.contentStart, nextStart);
      const text = cleanOptionText(rawSlice);
      optMap[cur.key] = text;
      lastOptKey = cur.key;

      // Detect underline on option letter (even ONLY the letter B while "." is not underlined!)
      // OR full option content underlined clearly!
      const letterUnderlined = Boolean(mask[cur.letterIdx]);
      const fullContentUnderlined =
        rawSlice.trim().length > 0 && isRangeUnderlined(mask, cur.contentStart, nextStart, line);
      if (letterUnderlined) {
        recordUnderlineChoice(cur.key, `Gạch chân nhãn phương án ${cur.key}`);
      } else if (fullContentUnderlined) {
        recordUnderlineChoice(cur.key, `Gạch chân toàn bộ phương án ${cur.key}`);
      }
    }
    inOptions = true;
    return true;
  };

  for (const blk of blocks) {
    if (blk.type === 'tbl' && blk.tbl) {
      const tbl = blk.tbl;
      // Check Case 1: 2-column layout table with options in one cell and ONLY image(s) in the other cell!
      // (Matches Câu 3 in De-thu-gach-chan-va-loi-giai.docx AND Image 02 layout!)
      let handledAsSideImageLayout = false;
      if (tbl.rows.length === 1 && tbl.rows[0].length === 2) {
        const c0 = tbl.rows[0][0];
        const c1 = tbl.rows[0][1];
        const c1Plain = c1.display.replace(/\[\[media:[^\]]+\]\]/g, '').trim();
        const c0Plain = c0.display.replace(/\[\[media:[^\]]+\]\]/g, '').trim();
        const c1ImageOnly = c1Plain === '' && c1.mediaIds.some((id) => mediaMap[id]?.kind === 'image');
        const c0ImageOnly = c0Plain === '' && c0.mediaIds.some((id) => mediaMap[id]?.kind === 'image');

        if (c1ImageOnly && c0.paragraphs.length > 0) {
          let matchedAny = false;
          for (const p of c0.paragraphs) {
            if (!p.display.trim()) continue;
            if (parseLineForOptions(p.display, p.underlineMask)) {
              matchedAny = true;
            } else {
              const cleaned = p.display.replace(/\t+/g, ' ').trim();
              if (!inOptions) promptLines.push(cleaned);
              else if (lastOptKey) optMap[lastOptKey] = `${optMap[lastOptKey] || ''}\n${cleaned}`.trim();
            }
          }
          if (matchedAny || c0Plain.length > 0) {
            for (const mid of c1.mediaIds) {
              if (mediaMap[mid]) mediaMap[mid].positionHint = 'right';
              rightSideMediaIds.push(mid);
            }
            handledAsSideImageLayout = true;
          }
        } else if (c0ImageOnly && c1.paragraphs.length > 0) {
          let matchedAny = false;
          for (const p of c1.paragraphs) {
            if (!p.display.trim()) continue;
            if (parseLineForOptions(p.display, p.underlineMask)) matchedAny = true;
            else {
              const cleaned = p.display.replace(/\t+/g, ' ').trim();
              if (!inOptions) promptLines.push(cleaned);
              else if (lastOptKey) optMap[lastOptKey] = `${optMap[lastOptKey] || ''}\n${cleaned}`.trim();
            }
          }
          if (matchedAny || c1Plain.length > 0) {
            for (const mid of c0.mediaIds) {
              if (mediaMap[mid]) mediaMap[mid].positionHint = 'right';
              rightSideMediaIds.push(mid);
            }
            handledAsSideImageLayout = true;
          }
        }
      }
      if (handledAsSideImageLayout) continue;

      // Case 2: Table where cells themselves are A., B., C., D. options
      const allCells = tbl.rows.flat().filter((c) => c.display.trim().length > 0);
      const cellOpts: Partial<Record<'A' | 'B' | 'C' | 'D', string>> = {};
      const cellUnderlined: Array<{ key: 'A' | 'B' | 'C' | 'D'; detail: string }> = [];
      let matchedCells = 0;
      for (const cell of allCells) {
        const trimmed = cell.display.replace(/^[\t\s]+/, '');
        const lead = cell.display.length - trimmed.length;
        const cm = trimmed.match(/^([A-D])\s*[\.\)]\s*([\s\S]*)$/);
        if (cm) {
          const key = cm[1] as 'A' | 'B' | 'C' | 'D';
          cellOpts[key] = cleanOptionText(cm[2]);
          matchedCells++;
          const letterUnderlined = Boolean(cell.underlineMask[lead]);
          const bodyStart = lead + cm[0].length - cm[2].length;
          const bodyUnderlined =
            cm[2].trim().length > 0 && isRangeUnderlined(cell.underlineMask, bodyStart, cell.display.length, cell.display);
          if (letterUnderlined) cellUnderlined.push({ key, detail: `Gạch chân nhãn ${key} trong bảng` });
          else if (bodyUnderlined) cellUnderlined.push({ key, detail: `Gạch chân nội dung ${key} trong bảng` });
        }
      }
      if (matchedCells >= 2) {
        for (const k of ['A', 'B', 'C', 'D'] as const) {
          if (cellOpts[k] !== undefined) {
            optMap[k] = cellOpts[k];
            lastOptKey = k;
          }
        }
        for (const u of cellUnderlined) recordUnderlineChoice(u.key, u.detail);
        inOptions = true;
      } else {
        // Genuine data table -> preserve full rich table!
        const tblToken = registerTable(tbl);
        if (!inOptions) promptLines.push(tblToken);
        else if (lastOptKey) optMap[lastOptKey] = `${optMap[lastOptKey] || ''}\n${tblToken}`.trim();
      }
      continue;
    }

    const line = blk.text || '';
    const mask = blk.mask || [];
    if (!line.trim()) continue;

    // Extract any right-floating images attached to this paragraph
    let cleanedLine = line;
    let cleanedMask = mask;
    if (blk.rightMediaIds && blk.rightMediaIds.length > 0) {
      for (const rmid of blk.rightMediaIds) {
        const tok = `[[media:${rmid}]]`;
        const idx = cleanedLine.indexOf(tok);
        if (idx >= 0) {
          cleanedLine = cleanedLine.slice(0, idx) + cleanedLine.slice(idx + tok.length);
          cleanedMask = [...cleanedMask.slice(0, idx), ...cleanedMask.slice(idx + tok.length)];
          rightSideMediaIds.push(rmid);
        }
      }
    }

    if (!cleanedLine.trim()) continue;
    const matched = parseLineForOptions(cleanedLine, cleanedMask);
    if (!matched) {
      const cleaned = cleanedLine.replace(/\t+/g, ' ').trim();
      if (!inOptions) promptLines.push(cleaned);
      else if (lastOptKey) optMap[lastOptKey] = `${optMap[lastOptKey] || ''}\n${cleaned}`.trim();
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
    rightSideMediaIds,
    underlinedChoices,
  };
}

function extractTrueFalsePromptAndSubItems(
  blocks: QuestionBlockItem[],
  registerTable: (tbl: ParsedTable) => string,
): {
  prompt: string;
  subItems: TrueFalseSubItem[];
  complete: boolean;
  tableEvidences: AnswerEvidence[];
  underlinedSubKeys: string[];
  explicitUnderlinedTf: AnswerEvidence[];
  tableConflicts: string[];
} {
  const promptLines: string[] = [];
  const subMap: Partial<Record<'a' | 'b' | 'c' | 'd', string>> = {};
  const tableEvidences: AnswerEvidence[] = [];
  const underlinedSubKeys: string[] = [];
  const explicitUnderlinedTf: AnswerEvidence[] = [];
  const tableConflicts: string[] = [];
  let currentSub: 'a' | 'b' | 'c' | 'd' | null = null;

  for (const blk of blocks) {
    if (blk.type === 'tbl' && blk.tbl) {
      const tbl = blk.tbl;
      // Detect 4-column True/False table: Header row has "Ý" | "Phát biểu/Mệnh đề" | "Đúng" | "Sai"
      let handledAsTfTable = false;
      if (tbl.rows.length >= 2 && tbl.rows[0].length >= 4) {
        const hdrs = tbl.rows[0].map((c) => normForMatch(c.matching).toLowerCase());
        const dungCol = hdrs.findIndex((h) => /^dung$/.test(h));
        const saiCol = hdrs.findIndex((h) => /^sai$/.test(h));
        if (dungCol >= 2 && saiCol >= 2 && dungCol !== saiCol) {
          handledAsTfTable = true;
          for (let r = 1; r < tbl.rows.length; r++) {
            const row = tbl.rows[r];
            const keyRaw = normForMatch(row[0]?.matching || '');
            const km = keyRaw.match(/^([a-d])[\)\.]?$/i);
            const subKey = (km ? km[1].toLowerCase() : (['a', 'b', 'c', 'd'][r - 1] || '')) as 'a' | 'b' | 'c' | 'd';
            if (!['a', 'b', 'c', 'd'].includes(subKey)) continue;
            const stmtCell = row[1];
            subMap[subKey] = (stmtCell?.display || '').replace(/\t+/g, ' ').trim();
            currentSub = subKey;

            const hasDungMark = parseTfMarkCell(row[dungCol]?.matching || '');
            const hasSaiMark = parseTfMarkCell(row[saiCol]?.matching || '');
            if (hasDungMark && hasSaiMark) {
              tableConflicts.push(`Ý ${subKey}) đánh dấu đồng thời cả Đúng và Sai trong bảng.`);
            } else if (hasDungMark) {
              tableEvidences.push({
                source: 'tf_table_mark',
                subItemKey: subKey,
                value: 'true',
                detail: `Đánh dấu ở cột Đúng (ý ${subKey})`,
              });
            } else if (hasSaiMark) {
              tableEvidences.push({
                source: 'tf_table_mark',
                subItemKey: subKey,
                value: 'false',
                detail: `Đánh dấu ở cột Sai (ý ${subKey})`,
              });
            }
          }
        }
      }
      if (handledAsTfTable) continue;

      // Genuine data table
      const tblToken = registerTable(tbl);
      if (!currentSub) promptLines.push(tblToken);
      else subMap[currentSub] = `${subMap[currentSub] || ''}\n${tblToken}`.trim();
      continue;
    }

    const line = blk.text || '';
    const mask = blk.mask || [];
    if (!line.trim()) continue;

    const trimmed = line.replace(/^[\t\s]+/, '');
    const lead = line.length - trimmed.length;
    const subMatch = trimmed.match(/^([a-dA-D])\s*[\)\.]\s*([\s\S]*)$/);
    if (subMatch) {
      const k = subMatch[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
      // Check if label a)/b)/c)/d) itself is underlined
      if (mask[lead]) {
        if (!underlinedSubKeys.includes(k)) underlinedSubKeys.push(k);
      }

      // Check for trailing explicit underlined "Đúng/Sai" or "(Đ)/(S)" tag on the sub-item line
      let body = subMatch[2];
      const explicitEnd = body.match(/([\s\t]+)\(?(Đúng|Sai|Đ|S)\)?\s*$/i);
      if (explicitEnd) {
        const tokIdx = line.lastIndexOf(explicitEnd[2]);
        if (tokIdx >= 0 && isRangeUnderlined(mask, tokIdx, tokIdx + explicitEnd[2].length, line)) {
          const parsed = parseTfAnswerToken(explicitEnd[2]);
          if (parsed === true || parsed === false) {
            explicitUnderlinedTf.push({
              source: 'underline',
              subItemKey: k,
              value: String(parsed),
              detail: `Gạch chân chữ "${explicitEnd[2]}" ở ý ${k})`,
            });
            body = body.slice(0, body.length - explicitEnd[0].length).trimEnd();
          }
        }
      }

      const tabSplit = body.split(/\t+(?=[a-dA-D]\s*[\)\.]\s*)/);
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
  return {
    prompt: promptLines.join('\n').trim(),
    subItems,
    complete,
    tableEvidences,
    underlinedSubKeys,
    explicitUnderlinedTf,
    tableConflicts,
  };
}

function extractEssayPromptAndSubItems(
  blocks: QuestionBlockItem[],
  registerTable: (tbl: ParsedTable) => string,
): { prompt: string; essaySubItems: EssaySubItem[]; pointHint?: number; referenceAnswer?: string } {
  const promptLines: string[] = [];
  const subList: EssaySubItem[] = [];
  let currentSub: EssaySubItem | null = null;
  let referenceAnswer: string | undefined;

  for (const blk of blocks) {
    if (blk.type === 'tbl' && blk.tbl) {
      const tblToken = registerTable(blk.tbl);
      if (!currentSub) promptLines.push(tblToken);
      else currentSub.text = `${currentSub.text}\n${tblToken}`.trim();
      continue;
    }
    const line = blk.text || '';
    const mask = blk.mask || [];
    if (!line.trim()) continue;

    // Standalone "ĐS: 5" / "Đáp số: 5" line in essay question
    const standaloneRef = matchInlineShortAnswerLine(line, mask);
    if (standaloneRef) {
      referenceAnswer = standaloneRef.value;
      continue;
    }

    // Trailing "ĐS: 5" at end of essay prompt line
    const trailing = extractTrailingReferenceAnswer(line, mask);
    if (trailing.refAnswer) {
      referenceAnswer = trailing.refAnswer;
    }
    const effectiveLine = trailing.cleaned;
    if (!effectiveLine.trim()) continue;

    const sm = matchSubItemStart(effectiveLine);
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
      const cleaned = effectiveLine.replace(/\t+/g, ' ').trim();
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

  return { prompt, essaySubItems: subList, pointHint, referenceAnswer };
}

function formatBlocksToRichText(
  blocks: QuestionBlockItem[],
  registerTable: (tbl: ParsedTable) => string,
): string {
  return blocks
    .map((b) => {
      if (b.type === 'tbl' && b.tbl) return registerTable(b.tbl);
      return (b.text || '').replace(/\t+/g, ' ').trim();
    })
    .filter(Boolean)
    .join('\n')
    .trim();
}

// =============================================================================
// Main Parser Entry Point
// =============================================================================
export async function parseWordDocxBuffer(
  fileBuffer: Buffer,
  _originalFilename = 'de-thi.docx',
): Promise<WordParseOutput> {
  // Detect legacy binary .doc (OLE Compound Document magic bytes D0 CF 11 E0)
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
  const stylesXmlFile = zip.file('word/styles.xml');
  const stylesXmlStr = stylesXmlFile ? await stylesXmlFile.async('string') : null;
  const numberingXmlFile = zip.file('word/numbering.xml');
  const numberingXmlStr = numberingXmlFile ? await numberingXmlFile.async('string') : null;

  const styleResolver = buildStyleResolver(stylesXmlStr);
  const numberingTracker = buildNumberingTracker(numberingXmlStr);

  // Read relationships (preserving both target path and relationship type!)
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const relMap = new Map<string, { target: string; type: string }>();
  if (relsFile) {
    const relsStr = await relsFile.async('string');
    const relsParsed = xmlParser.parse(relsStr) as OrderedNode[];
    for (const rn of findDeep(relsParsed, 'Relationship')) {
      const id = getAttr(rn, 'Id');
      const target = getAttr(rn, 'Target');
      const type = getAttr(rn, 'Type');
      if (id && target) {
        relMap.set(id, { target: normalizeZipPath(target), type });
      }
    }
  }

  const mediaMap: Record<string, ExamMediaItem> = {};
  const tableMap: Record<string, ExamTableData> = {};
  const mediaBlobs: ParsedMediaBlob[] = [];
  const storedOleByTarget = new Map<string, string>();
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
  let tableSeq = 0;
  const issues: WordImportIssue[] = [];
  const pendingMediaIssues: Array<{
    occId: string;
    code: string;
    message: string;
    sourceTarget: string;
    kind: 'image' | 'formula';
  }> = [];

  const registerRichTable = (tbl: ParsedTable): string => {
    tableSeq++;
    const tid = `tbl_${tableSeq}_${crypto.randomBytes(2).toString('hex')}`;
    const outRows: ExamTableCell[][] = [];
    for (let r = 0; r < tbl.rows.length; r++) {
      const rowCells: ExamTableCell[] = [];
      for (let c = 0; c < tbl.rows[r].length; c++) {
        const cell = tbl.rows[r][c];
        if (cell.vMerge === 'continue') continue;
        rowCells.push({
          text: cell.display,
          colSpan: cell.colSpan > 1 ? cell.colSpan : undefined,
          rowSpan: cell.rowSpan > 1 ? cell.rowSpan : undefined,
          align: cell.align,
          bgFill: cell.bgFill,
          isHeader: r === 0 && Boolean(cell.bgFill && cell.bgFill.toUpperCase() !== 'FFFFFF'),
        });
      }
      if (rowCells.length > 0) outRows.push(rowCells);
    }
    tableMap[tid] = {
      id: tid,
      rows: outRows,
      hasBorders: tbl.hasBorders,
    };
    return `[[table:${tid}]]`;
  };

  // Store untouched MathType/OLE .bin file separately (teacher-only, NEVER executed!)
  const storeOleBinary = async (oleRelId: string): Promise<string | undefined> => {
    if (!oleRelId) return undefined;
    const rel = relMap.get(oleRelId);
    if (!rel) return undefined;
    if (storedOleByTarget.has(rel.target)) return storedOleByTarget.get(rel.target);
    const entry = zip.file(rel.target);
    if (!entry) return undefined;
    const buf = await entry.async('nodebuffer');
    if (!buf || buf.length === 0) return undefined;
    const oleMediaId = generateId('wole');
    const basename = rel.target.split('/').pop() || 'oleObject.bin';
    mediaBlobs.push({
      mediaId: oleMediaId,
      mimeType: 'application/octet-stream',
      filename: basename,
      buffer: buf,
    });
    storedOleByTarget.set(rel.target, oleMediaId);
    return oleMediaId;
  };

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
      oleMediaId?: string;
      oleProgId?: string;
      formulaFormat?: 'omml' | 'mathtype_ole' | 'equation3_ole';
      positionHint?: 'inline' | 'block' | 'right';
    },
  ): Promise<{ occId: string; extractedText: string }> => {
    mediaSeq++;
    const occId = `${kind === 'formula' ? 'mt' : 'img'}_${mediaSeq}_${crypto.randomBytes(3).toString('hex')}`;
    const rel = rId ? relMap.get(rId) : undefined;
    const zipTarget = rel?.target || '';

    if (!rId || !zipTarget) {
      const msg =
        kind === 'formula'
          ? `Không tìm thấy quan hệ rId (${rId || 'trống'}) cho đối tượng công thức trong word/_rels/document.xml.rels.`
          : `Không tìm thấy quan hệ rId (${rId || 'trống'}) cho hình ảnh trong word/_rels/document.xml.rels.`;
      mediaMap[occId] = {
        id: occId,
        mediaId: '',
        oleMediaId: opts.oleMediaId,
        oleProgId: opts.oleProgId,
        formulaFormat: opts.formulaFormat,
        mimeType: 'image/png',
        kind,
        positionHint: opts.positionHint,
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
                errorMessage:
                  conv.warning ||
                  `Không thể chuyển đổi tệp ${ext.toUpperCase()} "${zipTarget}" sang định dạng hiển thị trình duyệt.`,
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
        oleMediaId: opts.oleMediaId,
        oleProgId: opts.oleProgId,
        formulaFormat: opts.formulaFormat,
        mimeType: cached.mimeType,
        filename: cached.filename,
        kind,
        positionHint: opts.positionHint,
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
      oleMediaId: opts.oleMediaId,
      oleProgId: opts.oleProgId,
      formulaFormat: opts.formulaFormat,
      mimeType: cached.mimeType,
      filename: cached.filename,
      kind,
      positionHint: opts.positionHint,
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

  let nextBlockIdx = 0;

  const parseParagraph = async (pNode: OrderedNode, assignBlockIdx = true): Promise<ParsedParagraph> => {
    let display = '';
    const underlineMask: boolean[] = [];
    let matching = '';
    const mediaIds: string[] = [];
    const rightMediaIds: string[] = [];
    let mathTypeCount = 0;
    let equation3Count = 0;
    let imageCount = 0;
    let ommlCount = 0;

    const appendText = (txt: string, underlined: boolean) => {
      display += txt;
      for (let i = 0; i < txt.length; i++) underlineMask.push(underlined);
    };

    const pChildren = getChildren(pNode);
    const pPr = findDirectChild(pChildren, 'pPr');
    let pStyleUnderline: boolean | undefined;
    let pOwnUnderline: boolean | undefined;
    let align: 'left' | 'center' | 'right' | undefined;
    let pageBreakBefore = false;

    if (pPr) {
      const pPrCh = getChildren(pPr);
      const pStyleNode = findDirectChild(pPrCh, 'pStyle');
      if (pStyleNode) {
        pStyleUnderline = styleResolver.resolve(getAttr(pStyleNode, 'val'));
      }
      const pRPr = findDirectChild(pPrCh, 'rPr');
      if (pRPr) {
        pOwnUnderline = readUnderlineFromRPr(pRPr);
      }
      const jcNode = findDirectChild(pPrCh, 'jc');
      if (jcNode) {
        const jv = getAttr(jcNode, 'val').toLowerCase();
        if (jv === 'center') align = 'center';
        else if (jv === 'right') align = 'right';
        else if (jv === 'left') align = 'left';
      }
      if (findDirectChild(pPrCh, 'pageBreakBefore')) {
        pageBreakBefore = true;
      }
      const numPr = findDirectChild(pPrCh, 'numPr');
      if (numPr) {
        const numCh = getChildren(numPr);
        const numIdNode = findDirectChild(numCh, 'numId');
        const ilvlNode = findDirectChild(numCh, 'ilvl');
        const numId = numIdNode ? getAttr(numIdNode, 'val') : '';
        const ilvl = ilvlNode ? parseInt(getAttr(ilvlNode, 'val') || '0', 10) : 0;
        if (numId && numId !== '0') {
          const prefix = numberingTracker.nextPrefix(numId, ilvl);
          if (prefix) {
            const pUnd = pOwnUnderline ?? pStyleUnderline ?? styleResolver.docDefaultUnderline;
            appendText(prefix, pUnd);
            matching += prefix;
          }
        }
      }
    }

    const paragraphDefaultUnderline = pOwnUnderline ?? pStyleUnderline ?? styleResolver.docDefaultUnderline;

    const walkChildren = async (
      nodes: OrderedNode[],
      rPosHalfPt?: number,
      runUnderlined = paragraphDefaultUnderline,
      inHyperlink = false,
    ) => {
      for (const n of nodes) {
        if ('#text' in n) continue;
        const local = getLocal(getTag(n));
        const children = getChildren(n);

        if (local === 'r') {
          let runPos: number | undefined = rPosHalfPt;
          let effUnderlined = runUnderlined;
          const rPr = findDirectChild(children, 'rPr');
          if (rPr) {
            const rPrCh = getChildren(rPr);
            const posNode = findDirectChild(rPrCh, 'position');
            if (posNode) {
              const v = parseFloat(getAttr(posNode, 'val'));
              if (Number.isFinite(v)) runPos = v;
            }
            const ownU = readUnderlineFromRPr(rPr);
            if (ownU !== undefined) {
              effUnderlined = ownU;
            } else {
              const rStyleNode = findDirectChild(rPrCh, 'rStyle');
              if (rStyleNode) {
                const stU = styleResolver.resolve(getAttr(rStyleNode, 'val'));
                if (stU !== undefined) effUnderlined = stU;
              }
            }
          }
          if (inHyperlink) effUnderlined = false;
          await walkChildren(children, runPos, effUnderlined, inHyperlink);
        } else if (local === 't') {
          const txt = children.map((c) => (typeof c['#text'] === 'string' ? c['#text'] : '')).join('');
          appendText(txt, inHyperlink ? false : runUnderlined);
          matching += txt;
        } else if (local === 'tab') {
          appendText('\t', false);
          matching += '\t';
        } else if (local === 'br') {
          const brType = getAttr(n, 'type').toLowerCase();
          if (brType !== 'page' && brType !== 'column') {
            appendText('\n', false);
            matching += '\n';
          }
        } else if (local === 'cr') {
          appendText('\n', false);
          matching += '\n';
        } else if (local === 'noBreakHyphen') {
          appendText('-', inHyperlink ? false : runUnderlined);
          matching += '-';
        } else if (local === 'oMathPara' || local === 'oMath') {
          const latex = ommlNodeToLatex(n);
          if (latex) {
            const wrapped = local === 'oMathPara' ? `$$${latex}$$` : `$${latex}$`;
            appendText(wrapped, inHyperlink ? false : runUnderlined);
            matching += ` ${latex} `;
            ommlCount++;
          }
        } else if (local === 'object') {
          const oleObj = findFirstDeep(children, 'OLEObject');
          const progId = oleObj ? getAttr(oleObj, 'ProgID') : '';
          const oleRelId = oleObj ? getAttr(oleObj, 'id') : '';
          const isEquation = /Equation/i.test(progId) || /MathType/i.test(progId) || Boolean(oleObj);
          const imgData = findFirstDeep(children, 'imagedata');
          const blip = !imgData ? findFirstDeep(children, 'blip') : undefined;
          const imgRelId = imgData ? getAttr(imgData, 'id') : blip ? getAttr(blip, 'embed') : '';
          const shape = findFirstDeep(children, 'shape');
          const style = shape ? getAttr(shape, 'style') : '';
          const widthPt = parseStylePt(style, 'width');
          const heightPt = parseStylePt(style, 'height');
          const verticalOffsetPt = rPosHalfPt !== undefined ? rPosHalfPt / 2 : undefined;

          const isEq3 = /^Equation\.3$/i.test(progId.trim());
          const isMathType = /MathType|Equation\.DSMT/i.test(progId) || (!isEq3 && /Equation/i.test(progId));
          if (isEq3) {
            equation3Count++;
          } else if (isMathType) {
            mathTypeCount++;
          }
          // Preserve raw OLE .bin independently from preview image r:id (never executed!)
          const oleMediaId = oleRelId && oleRelId !== imgRelId ? await storeOleBinary(oleRelId) : undefined;
          const { occId, extractedText } = await resolveZipMedia(imgRelId, isEquation ? 'formula' : 'image', {
            widthPt,
            heightPt,
            verticalOffsetPt,
            oleMediaId,
            oleProgId: progId || undefined,
            formulaFormat: isEq3 ? 'equation3_ole' : isMathType ? 'mathtype_ole' : undefined,
            positionHint: 'inline',
            alt: extractedTextHint(progId),
          });
          mediaIds.push(occId);
          const token = `[[media:${occId}]]`;
          appendText(token, inHyperlink ? false : runUnderlined);
          matching += extractedText ? ` ${extractedText} ` : ' ';
        } else if (local === 'pict') {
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
              const isFloatRight = /mso-position-horizontal\s*:\s*right|float\s*:\s*right/i.test(style);
              const { occId, extractedText } = await resolveZipMedia(rId, 'image', {
                widthPt,
                heightPt,
                rotateDeg,
                positionHint: isFloatRight ? 'right' : 'block',
              });
              imageCount++;
              mediaIds.push(occId);
              if (isFloatRight) rightMediaIds.push(occId);
              const token = `[[media:${occId}]]`;
              appendText(token, false);
              if (extractedText) matching += ` ${extractedText} `;
            }
          }
        } else if (local === 'drawing') {
          const anchorNode = findFirstDeep(children, 'anchor');
          let isFloatRight = false;
          if (anchorNode) {
            const posH = findFirstDeep(getChildren(anchorNode), 'positionH');
            if (posH) {
              const alignNode = findFirstDeep(getChildren(posH), 'align');
              const offsetNode = findFirstDeep(getChildren(posH), 'posOffset');
              const alignVal = alignNode
                ? getChildren(alignNode).map((c) => c['#text'] || '').join('').trim().toLowerCase()
                : '';
              const offsetNum = offsetNode
                ? parseInt(getChildren(offsetNode).map((c) => c['#text'] || '').join('').trim(), 10)
                : NaN;
              if (alignVal === 'right' || (Number.isFinite(offsetNum) && offsetNum > 3000000)) {
                isFloatRight = true;
              }
            }
          }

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
              positionHint: isFloatRight ? 'right' : 'block',
            });
            imageCount++;
            mediaIds.push(occId);
            if (isFloatRight) rightMediaIds.push(occId);
            const token = `[[media:${occId}]]`;
            appendText(token, false);
            if (extractedText) matching += ` ${extractedText} `;
          }

          // Also extract text inside DrawingML TextBox (<w:txbxContent>) if no picture blip matched
          if (blips.length === 0) {
            const txbxList = findDeep(children, 'txbxContent');
            for (const txbx of txbxList) {
              for (const tp of getChildren(txbx)) {
                if (getLocal(getTag(tp)) === 'p') {
                  const subP = await parseParagraph(tp, false);
                  if (subP.display.trim()) {
                    appendText((display ? '\n' : '') + subP.display, false);
                    matching += ' ' + subP.matching;
                    mediaIds.push(...subP.mediaIds);
                    mathTypeCount += subP.mathTypeCount;
                    equation3Count += subP.equation3Count || 0;
                    imageCount += subP.imageCount;
                    ommlCount += subP.ommlCount;
                  }
                }
              }
            }
          }
        } else if (local === 'AlternateContent') {
          // NEVER duplicate Choice + Fallback branches of the same object!
          const choice = findDirectChild(children, 'Choice');
          const fallback = findDirectChild(children, 'Fallback');
          const beforeLen = display.length + mediaIds.length;
          if (choice) {
            await walkChildren(getChildren(choice), rPosHalfPt, runUnderlined, inHyperlink);
          }
          if (display.length + mediaIds.length === beforeLen && fallback) {
            await walkChildren(getChildren(fallback), rPosHalfPt, runUnderlined, inHyperlink);
          }
        } else if (local === 'hyperlink') {
          await walkChildren(children, rPosHalfPt, false, true);
        } else if (
          local === 'ins' ||
          local === 'smartTag' ||
          local === 'sdt' ||
          local === 'sdtContent' ||
          local === 'fldSimple'
        ) {
          await walkChildren(children, rPosHalfPt, runUnderlined, inHyperlink);
        }
      }
    };

    await walkChildren(pChildren, undefined, paragraphDefaultUnderline, false);
    const blockIndex = assignBlockIdx ? nextBlockIdx++ : -1;
    return {
      kind: 'p',
      blockIndex,
      display,
      underlineMask,
      matching,
      mediaIds,
      rightMediaIds,
      mathTypeCount,
      equation3Count,
      imageCount,
      ommlCount,
      align,
      pageBreakBefore,
    };
  };

  const parseTable = async (tblNode: OrderedNode, assignBlockIdx = true): Promise<ParsedTable> => {
    const rows: ParsedTableCell[][] = [];
    let mathTypeCount = 0;
    let equation3Count = 0;
    let imageCount = 0;
    let ommlCount = 0;
    let hasBorders = true;

    const tblChildren = getChildren(tblNode);
    const tblPr = findDirectChild(tblChildren, 'tblPr');
    if (tblPr) {
      const borders = findDirectChild(getChildren(tblPr), 'tblBorders');
      if (borders) {
        const bNodes = getChildren(borders);
        const allNone =
          bNodes.length > 0 &&
          bNodes.every((bn) => {
            const v = getAttr(bn, 'val').toLowerCase();
            return v === 'none' || v === 'nil';
          });
        if (allNone) hasBorders = false;
      }
    }

    for (const child of tblChildren) {
      if (getLocal(getTag(child)) !== 'tr') continue;
      const rowCells: ParsedTableCell[] = [];
      for (const tc of getChildren(child)) {
        if (getLocal(getTag(tc)) !== 'tc') continue;
        const tcChildren = getChildren(tc);
        const tcPr = findDirectChild(tcChildren, 'tcPr');
        let colSpan = 1;
        let vMerge: 'restart' | 'continue' | undefined;
        let bgFill: string | undefined;

        if (tcPr) {
          const prCh = getChildren(tcPr);
          const gs = findDirectChild(prCh, 'gridSpan');
          if (gs) {
            const v = parseInt(getAttr(gs, 'val'), 10);
            if (Number.isFinite(v) && v > 1) colSpan = v;
          }
          const vm = findDirectChild(prCh, 'vMerge');
          if (vm) {
            const v = getAttr(vm, 'val').toLowerCase();
            vMerge = v === 'restart' ? 'restart' : 'continue';
          }
          const shd = findDirectChild(prCh, 'shd');
          if (shd) {
            const fill = getAttr(shd, 'fill').trim();
            if (fill && fill.toLowerCase() !== 'auto' && /^[0-9a-f]{6}$/i.test(fill)) {
              bgFill = fill.toUpperCase();
            }
          }
        }

        const paras: ParsedParagraph[] = [];
        const cellMedia: string[] = [];
        let cMt = 0;
        let cEq3 = 0;
        let cImg = 0;
        let cOmml = 0;
        for (const tcChild of tcChildren) {
          const l = getLocal(getTag(tcChild));
          if (l === 'p') {
            const p = await parseParagraph(tcChild, false);
            paras.push(p);
            cellMedia.push(...p.mediaIds);
            cMt += p.mathTypeCount;
            cEq3 += p.equation3Count || 0;
            cImg += p.imageCount;
            cOmml += p.ommlCount;
          } else if (l === 'tbl') {
            const nested = await parseTable(tcChild, false);
            const tok = registerRichTable(nested);
            paras.push({
              kind: 'p',
              blockIndex: -1,
              display: tok,
              underlineMask: Array(tok.length).fill(false),
              matching: tok,
              mediaIds: [],
              rightMediaIds: [],
              mathTypeCount: nested.mathTypeCount,
              equation3Count: nested.equation3Count || 0,
              imageCount: nested.imageCount,
              ommlCount: nested.ommlCount,
            });
            cMt += nested.mathTypeCount;
            cEq3 += nested.equation3Count || 0;
            cImg += nested.imageCount;
            cOmml += nested.ommlCount;
          }
        }

        const nonEmpty = paras.filter((p) => p.display.trim().length > 0);
        let display = '';
        const underlineMask: boolean[] = [];
        nonEmpty.forEach((p, idx) => {
          const trimmedStart = p.display.length - p.display.replace(/^[\t\s]+/, '').length;
          const trimmedEnd = p.display.replace(/[\t\s]+$/, '').length;
          const sliceText = p.display.slice(trimmedStart, trimmedEnd);
          const sliceMask = p.underlineMask.slice(trimmedStart, trimmedEnd);
          if (idx > 0) {
            display += '\n';
            underlineMask.push(false);
          }
          display += sliceText;
          underlineMask.push(...sliceMask);
        });
        const matching = nonEmpty.map((p) => p.matching.trim()).join('\n');
        const cellAlign = nonEmpty[0]?.align;

        rowCells.push({
          paragraphs: paras,
          display,
          underlineMask,
          matching,
          mediaIds: cellMedia,
          mathTypeCount: cMt,
          equation3Count: cEq3,
          imageCount: cImg,
          ommlCount: cOmml,
          colSpan,
          vMerge,
          rowSpan: 1,
          align: cellAlign,
          bgFill,
        });
        mathTypeCount += cMt;
        equation3Count += cEq3;
        imageCount += cImg;
        ommlCount += cOmml;
      }
      rows.push(rowCells);
    }

    // Resolve vertical merges (vMerge -> rowSpan) accurately across column positions
    const activeVMergeByCol = new Map<number, ParsedTableCell>();
    for (let r = 0; r < rows.length; r++) {
      let colPos = 0;
      for (const cell of rows[r]) {
        if (cell.vMerge === 'restart') {
          for (let k = 0; k < cell.colSpan; k++) activeVMergeByCol.set(colPos + k, cell);
        } else if (cell.vMerge === 'continue') {
          const master = activeVMergeByCol.get(colPos);
          if (master) master.rowSpan += 1;
        } else {
          for (let k = 0; k < cell.colSpan; k++) activeVMergeByCol.delete(colPos + k);
        }
        colPos += cell.colSpan;
      }
    }

    const blockIndex = assignBlockIdx ? nextBlockIdx++ : -1;
    return { kind: 'tbl', blockIndex, rows, hasBorders, mathTypeCount, equation3Count, imageCount, ommlCount };
  };

  // Walk document body in exact order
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
        blocks.push(await parseParagraph(n, true));
      } else if (local === 'tbl') {
        blocks.push(await parseTable(n, true));
      } else if (local === 'sdt') {
        const content = findFirstDeep(getChildren(n), 'sdtContent');
        if (content) await collectBodyBlocks(getChildren(content));
      }
    }
  };
  await collectBodyBlocks(getChildren(bodyNode));

  // =========================================================================
  // 1. Split Exam Region vs End-of-File Answer / Solution Region
  // =========================================================================
  let endMarkerIdx = -1;
  let answerHeadingIdx = -1;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind !== 'p') continue;
    if (endMarkerIdx === -1 && isEndOfExamMarker(b.display)) {
      endMarkerIdx = i;
    }
    if (answerHeadingIdx === -1 && isAnswerOrEndSolutionHeading(b.display)) {
      // If before HẾT, ensure it's truly a section-level heading (followed by PHẦN, Câu/Bài, or table)
      // rather than an inline "Lời giải" for a single question.
      const nextNonEmpty = blocks.slice(i + 1).find((nb) =>
        nb.kind === 'tbl' ? nb.rows.length > 0 : nb.display.trim().length > 0,
      );
      const looksLikeEndSection =
        endMarkerIdx >= 0 ||
        !nextNonEmpty ||
        nextNonEmpty.kind === 'tbl' ||
        matchSectionHeader(nextNonEmpty.display) !== null ||
        matchQuestionStart(nextNonEmpty.display) !== null ||
        /^DAP AN|BANG DAP AN|HUONG DAN CHAM/i.test(normForMatch(b.display));
      if (looksLikeEndSection) {
        answerHeadingIdx = i;
      }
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
          'Tìm thấy dòng kết thúc "HẾT" nhưng không có tiêu đề "ĐÁP ÁN" / "HƯỚNG DẪN GIẢI" rõ ràng phía sau. Vui lòng kiểm tra ranh giới đề thi và đáp án trước khi giao bài.',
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
  }

  // Exact MathType occurrence counts (exam region vs answer region; NOT unique file count!)
  const countBlocks = (arr: DocBlock[]) => ({
    mt: arr.reduce((acc, b) => acc + b.mathTypeCount, 0),
    eq3: arr.reduce((acc, b) => acc + (b.equation3Count || 0), 0),
    img: arr.reduce((acc, b) => acc + b.imageCount, 0),
    omml: arr.reduce((acc, b) => acc + b.ommlCount, 0),
  });
  const examCounts = countBlocks(examBlocks);
  const answerCounts = countBlocks(answerBlocks);
  const wordStats: WordImportStats = {
    mathTypeTotal: examCounts.mt + answerCounts.mt,
    mathTypeInExam: examCounts.mt,
    mathTypeInAnswer: answerCounts.mt,
    equation3Count: examCounts.eq3 + answerCounts.eq3,
    imageCount: examCounts.img,
    ommlCount: examCounts.omml + answerCounts.omml,
    boundaryStatus,
  };

  // =========================================================================
  // 2. Build Teacher-Only Original Document View Blocks ("Đối chiếu Word gốc")
  // =========================================================================
  const answerRegionStartBlockIdx =
    answerBlocks.length > 0 ? answerBlocks[0].blockIndex : Number.MAX_SAFE_INTEGER;
  const wordOriginalBlocks: WordOriginalBlock[] = [];
  for (const blk of blocks) {
    const isAnswerRegion = blk.blockIndex >= answerRegionStartBlockIdx;
    if (blk.kind === 'p') {
      if (blk.pageBreakBefore) {
        wordOriginalBlocks.push({ index: blk.blockIndex, kind: 'page_break', isAnswerRegion });
      }
      if (!blk.display.trim()) continue;
      const isHeading =
        matchSectionHeader(blk.display) !== null ||
        isEndOfExamMarker(blk.display) ||
        isAnswerOrEndSolutionHeading(blk.display);
      wordOriginalBlocks.push({
        index: blk.blockIndex,
        kind: 'p',
        text: blk.display,
        align: blk.align,
        isHeading,
        isAnswerRegion,
      });
    } else {
      const tblToken = registerRichTable(blk);
      const tid = tblToken.slice(8, -2);
      wordOriginalBlocks.push({
        index: blk.blockIndex,
        kind: 'tbl',
        tableId: tid,
        isAnswerRegion,
      });
    }
  }

  // =========================================================================
  // 3. Extract Header Metadata strictly from INSIDE the document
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
    const clean = line.normalize('NFC').replace(/\s+/g, ' ').trim();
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
    if (
      !examSubtitle &&
      /(DE\s*(THI|KIEM\s*TRA|KIEM\s*THU|ON)|MAU\s*\d+|THI\s*THU|GIUA\s*KI|CUOI\s*KI|HOC\s*KI|KTTX)/i.test(upper)
    ) {
      examSubtitle = clean;
    }
    const gradeMatch = clean.match(/(?:TOÁN|TOAN|LỚP|LOP|KHỐI|KHOI)\s*(10|11|12)\b/i);
    if (gradeMatch && !gradeDetected) {
      grade = Number(gradeMatch[1]) as GradeLevel;
      gradeDetected = true;
    }
  }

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
  // 4. Parse Exam Sections, Questions & Inline Solutions
  // =========================================================================
  const sections: ExamSection[] = [];
  const sectionMap = new Map<SectionKey, ExamSection>();

  interface RawQuestionAcc {
    id: string;
    sectionKey: SectionKey;
    sectionTitle: string;
    type: QuestionType;
    labelPrefix: 'Câu' | 'Bài';
    originalNumber: number;
    questionCode?: string;
    startBlockIdx: number;
    endBlockIdx: number;
    blocks: QuestionBlockItem[];
    inlineSolutionBlocks: QuestionBlockItem[];
    inInlineSolution: boolean;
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
          const fallbackSec: ExamSection = {
            key: 'I',
            title: 'PHẦN I',
            questionType: 'mcq',
          };
          sections.push(fallbackSec);
          sectionMap.set('I', fallbackSec);
          currentSection = fallbackSec;
        }
        const restMask = blk.underlineMask.slice(qMatch.restStartIdx);
        currentQ = {
          id: generateId('q'),
          sectionKey: currentSection.key,
          sectionTitle: currentSection.title,
          type: currentSection.questionType,
          labelPrefix: qMatch.labelPrefix,
          originalNumber: qMatch.number,
          questionCode: qMatch.questionCode,
          startBlockIdx: blk.blockIndex,
          endBlockIdx: blk.blockIndex,
          blocks: qMatch.rest.trim()
            ? [
                {
                  type: 'p',
                  text: qMatch.rest,
                  mask: restMask,
                  rightMediaIds: blk.rightMediaIds,
                },
              ]
            : [],
          inlineSolutionBlocks: [],
          inInlineSolution: false,
          mediaIds: [...blk.mediaIds],
        };
        rawQuestions.push(currentQ);
        continue;
      }

      if (currentQ) {
        currentQ.endBlockIdx = blk.blockIndex;
        // Check if this paragraph starts an inline solution (e.g., "Lời giải.", "Lời giải" after pageBreakBefore, etc.)
        if (!currentQ.inInlineSolution && currentQ.blocks.length > 0) {
          const solMatch = matchInlineSolutionStart(blk.display);
          if (solMatch) {
            currentQ.inInlineSolution = true;
            if (solMatch.content.trim()) {
              currentQ.inlineSolutionBlocks.push({ type: 'p', text: solMatch.content.trim() });
            }
            currentQ.mediaIds.push(...blk.mediaIds);
            continue;
          }
        }

        if (currentQ.inInlineSolution) {
          currentQ.inlineSolutionBlocks.push({ type: 'p', text: blk.display, mask: blk.underlineMask });
        } else {
          currentQ.blocks.push({
            type: 'p',
            text: blk.display,
            mask: blk.underlineMask,
            rightMediaIds: blk.rightMediaIds,
          });
        }
        currentQ.mediaIds.push(...blk.mediaIds);
      } else if (currentSection) {
        if (blk.imageCount > 0) {
          for (const mid of blk.mediaIds) {
            if (mediaMap[mid]?.kind === 'image') {
              orphanImages.push({ occId: mid, context: currentSection.title });
            }
          }
        }
        currentSection.instructions = currentSection.instructions
          ? `${currentSection.instructions}\n${trimmed}`
          : trimmed;
      }
    } else {
      if (currentQ) {
        currentQ.endBlockIdx = blk.blockIndex;
        if (currentQ.inInlineSolution) {
          currentQ.inlineSolutionBlocks.push({ type: 'tbl', tbl: blk });
        } else {
          currentQ.blocks.push({ type: 'tbl', tbl: blk });
        }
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

  // Convert RawQuestionAcc -> structured Question[] and track evidences per question
  const questions: Question[] = [];
  const questionByComposite = new Map<string, Question>(); // `${sectionKey}:${originalNumber}`
  const questionByCode = new Map<string, Question>();
  const questionsByNum = new Map<number, Question[]>();

  // Multi-source evidence buckets keyed by `${q.id}` (or `${q.id}:${subKey}` for TF)
  const evidenceBucket = new Map<string, AnswerEvidence[]>();
  const addEvidence = (bucketKey: string, ev: AnswerEvidence) => {
    const arr = evidenceBucket.get(bucketKey) || [];
    arr.push(ev);
    evidenceBucket.set(bucketKey, arr);
  };

  let tfUnderlineConventionDetected = false;
  const tfUnderlinedKeysByQ = new Map<string, string[]>();

  rawQuestions.forEach((rq, idx) => {
    const compositeKey = `${rq.sectionKey}:${rq.originalNumber}`;
    if (questionByComposite.has(compositeKey)) {
      issues.push({
        id: generateId('iss'),
        severity: 'error',
        code: 'DUPLICATE_QUESTION_NUMBER',
        message: `Trùng số câu: Phần ${rq.sectionKey} có nhiều hơn một ${rq.labelPrefix} ${rq.originalNumber}.`,
        sectionKey: rq.sectionKey,
        questionId: rq.id,
        questionNumber: rq.originalNumber,
      });
    }

    const inlineSolText = formatBlocksToRichText(rq.inlineSolutionBlocks, registerRichTable);

    let q: Question;
    if (rq.type === 'mcq') {
      const { prompt, options, complete, rightSideMediaIds, underlinedChoices } = extractMcqPromptAndOptions(
        rq.blocks,
        registerRichTable,
        mediaMap,
      );
      q = {
        id: rq.id,
        number: idx + 1,
        originalNumber: rq.originalNumber,
        labelPrefix: rq.labelPrefix,
        questionCode: rq.questionCode,
        sectionKey: rq.sectionKey,
        section: rq.sectionTitle,
        type: 'mcq',
        prompt,
        rightSideMediaIds: rightSideMediaIds.length > 0 ? rightSideMediaIds : undefined,
        options,
        correctAnswer: undefined,
        solution: inlineSolText || undefined,
        sourceBlockRange: [rq.startBlockIdx, rq.endBlockIdx],
        points: 0.25,
        answerApproved: false,
        needsReview: !complete,
        reviewReason: !complete ? 'Chưa tách đủ 4 phương án A, B, C, D.' : undefined,
      };
      for (const ev of underlinedChoices) addEvidence(q.id, ev);
      if (inlineSolText) {
        const solKey = extractExplicitSolutionKeyChoice(inlineSolText);
        if (solKey) {
          addEvidence(q.id, { source: 'solution_key', value: solKey, detail: `Lời giải ghi Chọn ${solKey}` });
        }
      }
      if (!complete) {
        issues.push({
          id: generateId('iss'),
          severity: 'error',
          code: 'INCOMPLETE_MCQ_OPTIONS',
          message: `Phần ${rq.sectionKey} – ${rq.labelPrefix} ${rq.originalNumber}: chưa nhận diện đủ 4 phương án A, B, C, D.`,
          sectionKey: rq.sectionKey,
          questionId: rq.id,
          questionNumber: rq.originalNumber,
        });
      }
    } else if (rq.type === 'true_false') {
      const {
        prompt,
        subItems,
        complete,
        tableEvidences,
        underlinedSubKeys,
        explicitUnderlinedTf,
        tableConflicts,
      } = extractTrueFalsePromptAndSubItems(rq.blocks, registerRichTable);
      q = {
        id: rq.id,
        number: idx + 1,
        originalNumber: rq.originalNumber,
        labelPrefix: rq.labelPrefix,
        questionCode: rq.questionCode,
        sectionKey: rq.sectionKey,
        section: rq.sectionTitle,
        type: 'true_false',
        prompt,
        subItems,
        solution: inlineSolText || undefined,
        sourceBlockRange: [rq.startBlockIdx, rq.endBlockIdx],
        points: 1,
        answerApproved: false,
        needsReview: !complete || tableConflicts.length > 0,
        reviewReason: !complete
          ? 'Chưa tách đủ 4 ý a), b), c), d).'
          : tableConflicts.length > 0
            ? tableConflicts.join(' ')
            : undefined,
      };
      for (const ev of tableEvidences) {
        if (ev.subItemKey) addEvidence(`${q.id}:${ev.subItemKey}`, ev);
      }
      for (const ev of explicitUnderlinedTf) {
        if (ev.subItemKey) addEvidence(`${q.id}:${ev.subItemKey}`, ev);
      }
      if (underlinedSubKeys.length > 0 && tableEvidences.length === 0 && explicitUnderlinedTf.length === 0) {
        tfUnderlineConventionDetected = true;
        tfUnderlinedKeysByQ.set(q.id, underlinedSubKeys);
        for (const sk of underlinedSubKeys) {
          addEvidence(`${q.id}:${sk}`, {
            source: 'underline',
            subItemKey: sk,
            value: 'true',
            detail: `Nhãn ý ${sk}) được gạch chân (chờ giáo viên xác nhận quy ước)`,
          });
        }
      }
      for (const tc of tableConflicts) {
        issues.push({
          id: generateId('iss'),
          severity: 'error',
          code: 'CONFLICTING_ANSWER',
          message: `Phần ${rq.sectionKey} – ${rq.labelPrefix} ${rq.originalNumber}: ${tc}`,
          sectionKey: rq.sectionKey,
          questionId: rq.id,
          questionNumber: rq.originalNumber,
        });
      }
      if (!complete) {
        issues.push({
          id: generateId('iss'),
          severity: 'error',
          code: 'INCOMPLETE_TF_SUBITEMS',
          message: `Phần ${rq.sectionKey} – ${rq.labelPrefix} ${rq.originalNumber}: chưa nhận diện đủ 4 ý a), b), c), d).`,
          sectionKey: rq.sectionKey,
          questionId: rq.id,
          questionNumber: rq.originalNumber,
        });
      }
    } else if (rq.type === 'short_answer') {
      const promptLines: string[] = [];
      let inlineShortAns: { value: string; underlined: boolean } | null = null;
      for (const b of rq.blocks) {
        if (b.type === 'tbl' && b.tbl) {
          promptLines.push(registerRichTable(b.tbl));
          continue;
        }
        const rawText = b.text || '';
        const rawMask = b.mask || [];
        const standalone = matchInlineShortAnswerLine(rawText, rawMask);
        if (standalone) {
          inlineShortAns = standalone;
          continue;
        }
        const trailing = extractTrailingReferenceAnswer(rawText, rawMask);
        if (trailing.refAnswer) {
          inlineShortAns = { value: trailing.refAnswer, underlined: Boolean(trailing.underlined) };
          if (trailing.cleaned.trim()) promptLines.push(trailing.cleaned.replace(/\t+/g, ' ').trim());
        } else if (rawText.trim()) {
          promptLines.push(rawText.replace(/\t+/g, ' ').trim());
        }
      }
      q = {
        id: rq.id,
        number: idx + 1,
        originalNumber: rq.originalNumber,
        labelPrefix: rq.labelPrefix,
        questionCode: rq.questionCode,
        sectionKey: rq.sectionKey,
        section: rq.sectionTitle,
        type: 'short_answer',
        prompt: promptLines.join('\n').trim(),
        correctAnswer: undefined,
        solution: inlineSolText || undefined,
        sourceBlockRange: [rq.startBlockIdx, rq.endBlockIdx],
        points: 0.5,
        answerApproved: false,
      };
      if (inlineShortAns) {
        addEvidence(q.id, {
          source: inlineShortAns.underlined ? 'underline' : 'inline_label',
          value: inlineShortAns.value,
          detail: inlineShortAns.underlined
            ? `Đáp số gạch chân: ${inlineShortAns.value}`
            : `Đáp số liền câu: ${inlineShortAns.value}`,
        });
      }
    } else {
      const { prompt, essaySubItems, pointHint, referenceAnswer } = extractEssayPromptAndSubItems(
        rq.blocks,
        registerRichTable,
      );
      q = {
        id: rq.id,
        number: idx + 1,
        originalNumber: rq.originalNumber,
        labelPrefix: rq.labelPrefix,
        questionCode: rq.questionCode,
        sectionKey: rq.sectionKey,
        section: rq.sectionTitle,
        type: 'essay',
        prompt,
        essaySubItems: essaySubItems.length > 0 ? essaySubItems : undefined,
        referenceAnswer,
        solution: inlineSolText || undefined,
        gradingRubric: inlineSolText || undefined,
        sourceBlockRange: [rq.startBlockIdx, rq.endBlockIdx],
        points: pointHint ?? 1,
        answerApproved: Boolean(inlineSolText || referenceAnswer),
        manualGradingConfirmed: Boolean(inlineSolText || referenceAnswer),
      };
    }

    // Link source blocks to questionId for "Đối chiếu Word gốc"
    for (const ob of wordOriginalBlocks) {
      if (ob.index >= rq.startBlockIdx && ob.index <= rq.endBlockIdx && !ob.isAnswerRegion) {
        ob.questionId = q.id;
      }
    }

    questions.push(q);
    if (!questionByComposite.has(compositeKey)) questionByComposite.set(compositeKey, q);
    if (q.questionCode && !questionByCode.has(q.questionCode)) questionByCode.set(q.questionCode, q);
    const numArr = questionsByNum.get(rq.originalNumber) || [];
    numArr.push(q);
    questionsByNum.set(rq.originalNumber, numArr);
  });

  // Map every missing/unrenderable media item to exact section, question, sub-item/option & position!
  for (const pm of pendingMediaIssues) {
    let foundSection: SectionKey | undefined;
    let foundQ: Question | undefined;
    let foundSub: string | undefined;
    let posHint = 'Nội dung tài liệu';
    const token = `[[media:${pm.occId}]]`;

    for (const q of questions) {
      if (q.prompt.includes(token) || q.rightSideMediaIds?.includes(pm.occId)) {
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
      if (q.solution?.includes(token)) {
        foundQ = q;
        foundSection = q.sectionKey;
        posHint = 'Lời giải';
        break;
      }
    }

    if (foundQ) {
      foundQ.needsReview = true;
      foundQ.reviewReason = foundQ.reviewReason ? `${foundQ.reviewReason} | ${pm.message}` : pm.message;
    }
    const locLabel = foundQ
      ? `Phần ${foundSection || '?'} – ${foundQ.labelPrefix || 'Câu'} ${foundQ.originalNumber ?? foundQ.number} (${posHint})`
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
  // 5. Parse End-of-File Answer / Solution / Rubric Region
  // =========================================================================
  let ansSection: SectionKey | null = null;
  let detectedPart1Pt: number | null = null;
  let detectedPart3Pt: number | null = null;
  const detectedTfTiers: Partial<Record<1 | 2 | 3 | 4, number>> = {};
  const essayRubricBlocks: DocBlock[] = [];
  const unmatchedSolutions: UnmatchedSolutionItem[] = [];

  // Track end-of-file per-question solution accumulator
  interface EndSolAcc {
    sectionKey?: SectionKey;
    questionNumber: number;
    labelPrefix: 'Câu' | 'Bài';
    questionCode?: string;
    blocks: QuestionBlockItem[];
  }
  const endSolutions: EndSolAcc[] = [];
  let curEndSol: EndSolAcc | null = null;

  const recordAnswerIssue = (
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
      let effectiveDisplay = blk.display;
      let effectiveMask = blk.underlineMask;
      const secM = matchSectionHeader(effectiveDisplay);
      if (secM) {
        ansSection = secM.key;
        curEndSol = null;
        // Support inline section + question lines like "Phần I. Câu 1. Chọn B..." or "Phần IV. Bài 1. a)..."
        const afterSec = effectiveDisplay.replace(
          /^[\t\s]*(?:Ph[aầăảãạâầấẩẫậ]n|PH[AẦĂẢÃẠÂẦẤẨẪẬ]N|Phan|PHAN)\s+(?:IV|III|II|I)\s*[\.\:\-\–\—]?\s*/i,
          '',
        );
        if (afterSec && matchQuestionStart(afterSec)) {
          const offset = effectiveDisplay.length - afterSec.length;
          effectiveDisplay = afterSec;
          effectiveMask = effectiveMask.slice(offset);
        } else {
          continue;
        }
      }

      const plainMatch = blk.matching.replace(/\s+/g, ' ').trim();
      if (!plainMatch && !effectiveDisplay.trim()) continue;

      if (ansSection === 'IV') {
        essayRubricBlocks.push({
          ...blk,
          display: effectiveDisplay,
          underlineMask: effectiveMask,
        });
        continue;
      }

      // Check if this starts a per-question solution entry in the end-of-file region (e.g. "Câu 2. Với a > 0...")
      const solQStart = matchQuestionStart(effectiveDisplay);
      if (solQStart) {
        curEndSol = {
          sectionKey: ansSection || undefined,
          questionNumber: solQStart.number,
          labelPrefix: solQStart.labelPrefix,
          questionCode: solQStart.questionCode,
          blocks: solQStart.rest.trim() ? [{ type: 'p', text: solQStart.rest.trim() }] : [],
        };
        endSolutions.push(curEndSol);
        continue;
      }

      if (curEndSol) {
        // Check if this is actually a scoring rubric sentence rather than solution continuation
        const normP = removeDiacritics(plainMatch.normalize('NFC')).toLowerCase();
        const isScoringRule =
          /(?:moi cau|thang diem|tra loi dung|dat)\s+\d/.test(normP) && /diem/.test(normP);
        if (!isScoringRule) {
          curEndSol.blocks.push({ type: 'p', text: blk.display, mask: blk.underlineMask });
          continue;
        }
        curEndSol = null;
      }

      if (ansSection && sectionMap.has(ansSection)) {
        const sObj = sectionMap.get(ansSection)!;
        sObj.rubricText = sObj.rubricText ? `${sObj.rubricText}\n${blk.display.trim()}` : blk.display.trim();
      }

      // Extract scoring numbers from rubric sentences (works even when numbers are MathType WMF!)
      const normP = removeDiacritics(plainMatch.normalize('NFC')).toLowerCase();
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

    // Table inside end-of-file region
    if (curEndSol) {
      curEndSol.blocks.push({ type: 'tbl', tbl: blk });
      continue;
    }
    if (ansSection === 'IV') {
      essayRubricBlocks.push(blk);
      continue;
    }

    const rows = blk.rows;
    if (rows.length === 0) continue;

    // Infer section if answer table appeared without explicit PHẦN heading
    const effectiveSec: SectionKey = ansSection || (sectionMap.has('I') ? 'I' : 'III');

    if (effectiveSec === 'I' || effectiveSec === 'III') {
      let parsedHorizontal = false;
      for (let r = 0; r + 1 < rows.length; r++) {
        const first0 = normForMatch(rows[r][0]?.matching || '');
        const first1 = normForMatch(rows[r + 1][0]?.matching || '');
        if (/^cau(\s*hoi)?$/i.test(first0) && /^(chon|dap\s*an|dap\s*so)$/i.test(first1)) {
          parsedHorizontal = true;
          const maxCols = Math.max(rows[r].length, rows[r + 1].length);
          for (let c = 1; c < maxCols; c++) {
            const qCell = (rows[r][c]?.matching || '').trim();
            const aCellRaw = (rows[r + 1][c]?.matching || '').trim();
            const qNumM = qCell.match(/(\d+)/);
            if (!qNumM) continue;
            const qNum = parseInt(qNumM[1], 10);
            const targetQ = questionByComposite.get(`${effectiveSec}:${qNum}`);

            if (effectiveSec === 'I') {
              if (!aCellRaw) {
                recordAnswerIssue('I', qNum, undefined, `Bảng đáp án Phần I – Câu ${qNum} đang bị bỏ trống.`, 'MISSING_ANSWER');
                continue;
              }
              const letterM = aCellRaw.toUpperCase().match(/^([A-D])$/);
              if (!letterM) {
                recordAnswerIssue('I', qNum, undefined, `Bảng đáp án Phần I – Câu ${qNum} có giá trị không hợp lệ ("${aCellRaw}").`, 'INVALID_ANSWER');
                continue;
              }
              if (targetQ) {
                addEvidence(targetQ.id, {
                  source: 'answer_table',
                  value: letterM[1],
                  detail: `Bảng đáp án Phần I – Câu ${qNum}: ${letterM[1]}`,
                });
              }
            } else {
              if (aCellRaw === '') {
                recordAnswerIssue('III', qNum, undefined, `Bảng đáp án Phần III – Câu ${qNum} đang bị bỏ trống.`, 'MISSING_ANSWER');
                continue;
              }
              if (targetQ) {
                addEvidence(targetQ.id, {
                  source: 'answer_table',
                  value: aCellRaw,
                  detail: `Bảng đáp án Phần III – Câu ${qNum}: ${aCellRaw}`,
                });
              }
            }
          }
          r++;
        }
      }

      if (!parsedHorizontal && rows.length >= 2 && rows[0].length >= 2) {
        const h0 = normForMatch(rows[0][0]?.matching || '');
        const h1 = normForMatch(rows[0][1]?.matching || '');
        if (/^cau/i.test(h0) && /(chon|dap\s*an|dap\s*so)/i.test(h1)) {
          for (let r = 1; r < rows.length; r++) {
            const qNumM = (rows[r][0]?.matching || '').match(/(\d+)/);
            if (!qNumM) continue;
            const qNum = parseInt(qNumM[1], 10);
            const aRaw = (rows[r][1]?.matching || '').trim();
            const targetQ = questionByComposite.get(`${effectiveSec}:${qNum}`);
            if (effectiveSec === 'I') {
              const lm = aRaw.toUpperCase().match(/^([A-D])$/);
              if (!lm) {
                recordAnswerIssue('I', qNum, undefined, `Bảng đáp án Phần I – Câu ${qNum} thiếu hoặc không hợp lệ ("${aRaw}").`, 'MISSING_ANSWER');
              } else if (targetQ) {
                addEvidence(targetQ.id, {
                  source: 'answer_table',
                  value: lm[1],
                  detail: `Bảng đáp án Phần I – Câu ${qNum}: ${lm[1]}`,
                });
              }
            } else {
              if (aRaw === '') {
                recordAnswerIssue('III', qNum, undefined, `Bảng đáp án Phần III – Câu ${qNum} bị bỏ trống.`, 'MISSING_ANSWER');
              } else if (targetQ) {
                addEvidence(targetQ.id, {
                  source: 'answer_table',
                  value: aRaw,
                  detail: `Bảng đáp án Phần III – Câu ${qNum}: ${aRaw}`,
                });
              }
            }
          }
        }
      }
    } else if (effectiveSec === 'II') {
      const colQuestionMap = new Map<number, number>();
      for (let c = 0; c < rows[0].length; c++) {
        const hdr = (rows[0][c]?.matching || '').trim();
        const cm = removeDiacritics(hdr.normalize('NFC')).match(/^cau\s*(\d+)/i);
        if (cm) colQuestionMap.set(c, parseInt(cm[1], 10));
      }

      if (colQuestionMap.size > 0) {
        for (const [colIdx, qNum] of colQuestionMap.entries()) {
          const targetQ = questionByComposite.get(`II:${qNum}`);
          for (let r = 1; r < rows.length; r++) {
            const cellStr = (rows[r][colIdx]?.matching || '').trim();
            if (!cellStr) {
              const fallbackSubKey = (['a', 'b', 'c', 'd'] as const)[r - 1];
              if (fallbackSubKey) {
                recordAnswerIssue('II', qNum, fallbackSubKey, `Bảng đáp án Phần II – Câu ${qNum} ý ${fallbackSubKey}) đang bị bỏ trống.`, 'MISSING_ANSWER');
              }
              continue;
            }
            const subLines = cellStr.split(/\n+/).map((l) => l.trim()).filter(Boolean);
            for (const sl of subLines) {
              const sm = sl.match(/^([a-dA-D])\s*[\)\.\:\-]?\s*(.*)$/);
              if (!sm) {
                recordAnswerIssue('II', qNum, undefined, `Bảng đáp án Phần II – Câu ${qNum} có ô không rõ ký hiệu ý ("${sl}").`, 'INVALID_ANSWER');
                continue;
              }
              const subKey = sm[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
              const parsed = parseTfAnswerToken(sm[2]);
              if (parsed === 'empty') {
                recordAnswerIssue('II', qNum, subKey, `Bảng đáp án Phần II – Câu ${qNum} ý ${subKey}) chưa có giá trị Đúng/Sai.`, 'MISSING_ANSWER');
              } else if (parsed === null) {
                recordAnswerIssue('II', qNum, subKey, `Bảng đáp án Phần II – Câu ${qNum} ý ${subKey}) có giá trị không hợp lệ ("${sm[2]}").`, 'INVALID_ANSWER');
              } else if (targetQ) {
                addEvidence(`${targetQ.id}:${subKey}`, {
                  source: 'answer_table',
                  subItemKey: subKey,
                  value: String(parsed),
                  detail: `Bảng đáp án Phần II – Câu ${qNum} ý ${subKey}): ${parsed ? 'Đúng' : 'Sai'}`,
                });
              }
            }
          }
        }
      } else if (rows.length >= 2) {
        const headerSubs: Array<{ col: number; key: 'a' | 'b' | 'c' | 'd' }> = [];
        for (let c = 1; c < rows[0].length; c++) {
          const hm = (rows[0][c]?.matching || '').trim().match(/^([a-dA-D])[\)\.]?$/);
          if (hm) headerSubs.push({ col: c, key: hm[1].toLowerCase() as 'a' | 'b' | 'c' | 'd' });
        }
        for (let r = 1; r < rows.length; r++) {
          const qm = removeDiacritics((rows[r][0]?.matching || '').normalize('NFC')).match(/(\d+)/);
          if (!qm) continue;
          const qNum = parseInt(qm[1], 10);
          const targetQ = questionByComposite.get(`II:${qNum}`);
          for (const hs of headerSubs) {
            const rawVal = (rows[r][hs.col]?.matching || '').trim();
            const parsed = parseTfAnswerToken(rawVal);
            if (parsed === true || parsed === false) {
              if (targetQ) {
                addEvidence(`${targetQ.id}:${hs.key}`, {
                  source: 'answer_table',
                  subItemKey: hs.key,
                  value: String(parsed),
                  detail: `Bảng đáp án Phần II – Câu ${qNum} ý ${hs.key}): ${parsed ? 'Đúng' : 'Sai'}`,
                });
              }
            } else {
              recordAnswerIssue('II', qNum, hs.key, `Bảng đáp án Phần II – Câu ${qNum} ý ${hs.key}) thiếu hoặc không hợp lệ ("${rawVal}").`, 'MISSING_ANSWER');
            }
          }
        }
      }
    }
  }

  // Attach End-of-File Per-Question Solutions Safely (NO blind order guessing!)
  for (const es of endSolutions) {
    const solText = formatBlocksToRichText(es.blocks, registerRichTable);
    if (!solText) continue;

    let targetQ: Question | undefined;
    if (es.questionCode && questionByCode.has(es.questionCode)) {
      targetQ = questionByCode.get(es.questionCode);
    } else if (es.sectionKey) {
      targetQ = questionByComposite.get(`${es.sectionKey}:${es.questionNumber}`);
    } else {
      const candidates = questionsByNum.get(es.questionNumber) || [];
      if (candidates.length === 1) {
        targetQ = candidates[0];
      }
    }

    if (!targetQ) {
      const label = `${es.sectionKey ? `Phần ${es.sectionKey} – ` : ''}${es.labelPrefix} ${es.questionNumber}${es.questionCode ? ` [${es.questionCode}]` : ''}`;
      unmatchedSolutions.push({
        id: generateId('usol'),
        label,
        sectionKey: es.sectionKey,
        questionNumber: es.questionNumber,
        questionCode: es.questionCode,
        content: solText,
      });
      issues.push({
        id: generateId('iss'),
        severity: 'warning',
        code: 'UNMATCHED_SOLUTION',
        message: `Lời giải "${label}" ở cuối file không đủ căn cứ xác định duy nhất câu đích — đã đưa vào mục "Lời giải chưa ghép" để giáo viên chọn.`,
        sectionKey: es.sectionKey,
        questionNumber: es.questionNumber,
      });
      continue;
    }

    // Attach solution without duplicating identical text; preserve both if two different solutions exist!
    if (!targetQ.solution) {
      targetQ.solution = solText;
    } else if (normForMatch(targetQ.solution) !== normForMatch(solText)) {
      targetQ.solution = `${targetQ.solution}\n\n— Lời giải bổ sung từ cuối đề —\n${solText}`;
    }

    // Cross-check explicit "Chọn A/B/C/D" in solution
    if (targetQ.type === 'mcq') {
      const keyChoice = extractExplicitSolutionKeyChoice(solText);
      if (keyChoice) {
        addEvidence(targetQ.id, {
          source: 'solution_key',
          value: keyChoice,
          detail: `Hướng dẫn giải cuối đề ghi Chọn ${keyChoice}`,
        });
      }
    } else if (targetQ.type === 'true_false') {
      // Parse inline T/F conclusions like "a) Đúng. b) Sai. c) Đúng. d) Sai."
      const firstLine = solText.split('\n')[0] || solText;
      const tfMatches = Array.from(
        firstLine.matchAll(/(?:^|[\s.;,])([a-dA-D])\s*[\)\.\:\-]\s*(Đúng|Dung|Sai|Đ|S|True|False)(?=$|[\s.;,])/gi),
      );
      for (const tm of tfMatches) {
        const subKey = tm[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
        const parsedVal = parseTfAnswerToken(tm[2]);
        if (parsedVal === true || parsedVal === false) {
          addEvidence(`${targetQ.id}:${subKey}`, {
            source: 'solution_key',
            subItemKey: subKey,
            value: String(parsedVal),
            detail: `Lời giải cuối đề ghi ${subKey}) ${parsedVal ? 'Đúng' : 'Sai'}`,
          });
        }
      }
    } else if (targetQ.type === 'short_answer') {
      // Extract explicit short answer value from end-of-file solution (e.g. "Đáp số: 10" or "... = 10 (m).")
      const dsMatch = solText.match(/(?:Đáp\s*số|Đáp\s*án|Kết\s*quả|ĐS)\s*[:=]\s*\$?([+-−]?\d+(?:[.,]\d+)?)\$?/i);
      const eqTailMatch = !dsMatch
        ? solText.match(/=\s*([+-−]?\d+(?:[.,]\d+)?)\s*\$?\s*(?:\([^)]+\)|m|cm|km|đvdt|đvtt|giây|s|phút|giờ|%)?\s*\.?\s*$/m)
        : null;
      const rawAns = (dsMatch?.[1] ?? eqTailMatch?.[1] ?? '').replace(/\u2212/g, '-').trim();
      if (rawAns) {
        addEvidence(targetQ.id, {
          source: 'solution_key',
          value: rawAns,
          detail: `Lời giải cuối đề cho kết quả ${rawAns}`,
        });
      }
    }
  }

  // =========================================================================
  // 6. Parse Phần IV Essay Rubrics (paragraphs OR tables, teacher-only!)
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
      for (const row of blk.rows) {
        const c0 = (row[0]?.display || '').trim();
        const c1 = (row[1]?.display || '').trim();
        const c2 = (row[2]?.matching || '').trim();
        const norm0 = normForMatch(c0);
        if (/^(cau|bai|phan)\s*\/?\s*(y)?$/i.test(norm0) && /(noi dung|loi giai|dap an)/i.test(normForMatch(c1))) {
          continue;
        }
        const qm = removeDiacritics(c0.normalize('NFC')).match(/(?:cau|bai)\s*(\d+)/i);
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
  // 7. Reconcile Multi-Source Answer Evidences & Apply Scoring
  // =========================================================================
  const part1Pt = detectedPart1Pt ?? 0.25;
  const part3Pt = detectedPart3Pt ?? 0.5;
  const hasBgdTiers =
    detectedTfTiers[1] === 0.1 &&
    detectedTfTiers[2] === 0.25 &&
    detectedTfTiers[3] === 0.5 &&
    (detectedTfTiers[4] === 1 || detectedTfTiers[4] === undefined);
  const part2TfMode: TfScoringMode = hasBgdTiers || sectionMap.has('II') ? 'bgd_2025' : 'linear';
  const scoringDetectedFromRubric =
    (!sectionMap.has('I') || detectedPart1Pt !== null) &&
    (!sectionMap.has('II') || hasBgdTiers) &&
    (!sectionMap.has('III') || detectedPart3Pt !== null);

  for (const q of questions) {
    const qNum = q.originalNumber ?? q.number;
    const secKey = q.sectionKey ?? 'I';
    const qLabel = `Phần ${secKey} – ${q.labelPrefix || 'Câu'} ${qNum}`;

    if (q.type === 'mcq') {
      q.points = part1Pt;
      const evs = evidenceBucket.get(q.id) || [];
      q.answerEvidence = evs.length > 0 ? evs : undefined;
      const distinctVals = Array.from(new Set(evs.map((e) => e.value.toUpperCase())));

      if (distinctVals.length === 1) {
        q.correctAnswer = distinctVals[0];
        q.answerApproved = !q.needsReview;
      } else if (distinctVals.length > 1) {
        // CONFLICT between underline / answer table / solution key -> DO NOT pick one silently!
        q.correctAnswer = undefined;
        q.needsReview = true;
        q.answerApproved = false;
        const summary = evs.map((e) => `${e.detail} (${e.value})`).join(' ≠ ');
        const conflict: AnswerConflict = {
          id: generateId('conf'),
          evidences: evs,
          message: `Xung đột đáp án giữa các nguồn: ${summary}. Giáo viên cần chọn đáp án cuối cùng.`,
        };
        q.answerConflicts = [conflict];
        q.reviewReason = q.reviewReason ? `${q.reviewReason} | ${conflict.message}` : conflict.message;
        issues.push({
          id: generateId('iss'),
          severity: 'error',
          code: 'CONFLICTING_ANSWER',
          message: `${qLabel}: ${conflict.message}`,
          sectionKey: secKey,
          questionId: q.id,
          questionNumber: qNum,
        });
      } else {
        q.needsReview = true;
        q.answerApproved = false;
        const alreadyReported = issues.some(
          (i) => i.questionId === q.id && (i.code === 'MISSING_ANSWER' || i.code === 'INVALID_ANSWER' || i.code === 'CONFLICTING_ANSWER'),
        );
        if (!alreadyReported) {
          issues.push({
            id: generateId('iss'),
            severity: 'error',
            code: 'MISSING_ANSWER',
            message: `${qLabel}: chưa ghép được đáp án trắc nghiệm (A/B/C/D).`,
            sectionKey: secKey,
            questionId: q.id,
            questionNumber: qNum,
          });
        }
      }
    } else if (q.type === 'true_false') {
      q.points = 1;
      const allQEvs: AnswerEvidence[] = [];
      const conflicts: AnswerConflict[] = [];
      let allMatched = true;
      const pendingUnderlineConvention = tfUnderlinedKeysByQ.has(q.id);

      for (const sub of q.subItems || []) {
        const evs = evidenceBucket.get(`${q.id}:${sub.key}`) || [];
        allQEvs.push(...evs);
        // If only convention-based underline exists (no table/explicit answer), wait for teacher confirmation!
        const nonConventionEvs = evs.filter(
          (e) => !(e.source === 'underline' && pendingUnderlineConvention && e.detail.includes('chờ giáo viên xác nhận')),
        );
        const effectiveEvs = nonConventionEvs.length > 0 ? nonConventionEvs : [];
        const distinctVals = Array.from(new Set(effectiveEvs.map((e) => e.value)));

        if (distinctVals.length === 1) {
          sub.correct = distinctVals[0] === 'true';
        } else if (distinctVals.length > 1) {
          sub.correct = undefined;
          allMatched = false;
          const msg = `Ý ${sub.key}) xung đột đáp án: ${effectiveEvs.map((e) => e.detail).join(' ≠ ')}`;
          conflicts.push({ id: generateId('conf'), subItemKey: sub.key, evidences: effectiveEvs, message: msg });
          issues.push({
            id: generateId('iss'),
            severity: 'error',
            code: 'CONFLICTING_ANSWER',
            message: `${qLabel} – ${msg}`,
            sectionKey: secKey,
            questionId: q.id,
            questionNumber: qNum,
            subItemKey: sub.key,
          });
        } else {
          sub.correct = undefined;
          allMatched = false;
          const alreadyReported = issues.some(
            (i) =>
              i.questionId === q.id &&
              i.subItemKey === sub.key &&
              (i.code === 'MISSING_ANSWER' || i.code === 'INVALID_ANSWER' || i.code === 'CONFLICTING_ANSWER'),
          );
          if (!alreadyReported) {
            issues.push({
              id: generateId('iss'),
              severity: 'error',
              code: pendingUnderlineConvention ? 'TF_UNDERLINE_NEEDS_CONFIRM' : 'MISSING_ANSWER',
              message: pendingUnderlineConvention
                ? `${qLabel} ý ${sub.key}): chờ giáo viên xác nhận quy ước "Ý gạch chân là Đúng, ý không gạch chân là Sai".`
                : `${qLabel} ý ${sub.key}): chưa ghép được đáp án Đúng/Sai (ô trống không mặc nhiên là Sai).`,
              sectionKey: secKey,
              questionId: q.id,
              questionNumber: qNum,
              subItemKey: sub.key,
            });
          }
        }
      }

      if (allQEvs.length > 0) q.answerEvidence = allQEvs;
      if (conflicts.length > 0) q.answerConflicts = conflicts;
      if (!allMatched) {
        q.needsReview = true;
        q.answerApproved = false;
      } else {
        q.answerApproved = !q.needsReview;
      }
    } else if (q.type === 'short_answer') {
      q.points = part3Pt;
      const evs = evidenceBucket.get(q.id) || [];
      q.answerEvidence = evs.length > 0 ? evs : undefined;
      const distinctVals = Array.from(new Set(evs.map((e) => e.value.trim())));

      if (distinctVals.length === 1) {
        q.correctAnswer = distinctVals[0]; // "0" and negative decimals preserved verbatim!
        q.answerApproved = !q.needsReview;
      } else if (distinctVals.length > 1) {
        q.correctAnswer = undefined;
        q.needsReview = true;
        q.answerApproved = false;
        const msg = `Xung đột đáp số giữa các nguồn: ${evs.map((e) => e.detail).join(' ≠ ')}`;
        q.answerConflicts = [{ id: generateId('conf'), evidences: evs, message: msg }];
        q.reviewReason = q.reviewReason ? `${q.reviewReason} | ${msg}` : msg;
        issues.push({
          id: generateId('iss'),
          severity: 'error',
          code: 'CONFLICTING_ANSWER',
          message: `${qLabel}: ${msg}`,
          sectionKey: secKey,
          questionId: q.id,
          questionNumber: qNum,
        });
      } else {
        q.needsReview = true;
        q.answerApproved = false;
        const alreadyReported = issues.some(
          (i) => i.questionId === q.id && (i.code === 'MISSING_ANSWER' || i.code === 'CONFLICTING_ANSWER'),
        );
        if (!alreadyReported) {
          issues.push({
            id: generateId('iss'),
            severity: 'error',
            code: 'MISSING_ANSWER',
            message: `${qLabel}: chưa ghép được đáp án trả lời ngắn.`,
            sectionKey: secKey,
            questionId: q.id,
            questionNumber: qNum,
          });
        }
      }
    } else if (q.type === 'essay') {
      const rub = essayRubricsByQ.get(qNum);
      if (rub && rub.textParts.length > 0) {
        const rubText = rub.textParts.join('\n').trim();
        q.gradingRubric = q.gradingRubric && normForMatch(q.gradingRubric) !== normForMatch(rubText)
          ? `${q.gradingRubric}\n\n${rubText}`
          : rubText;
        if (!q.solution) q.solution = rubText;
        if (q.essaySubItems) {
          for (const sub of q.essaySubItems) {
            if (rub.subRubrics[sub.key]) sub.rubric = rub.subRubrics[sub.key];
          }
        }
        if (rub.pointHint && (!q.points || q.points === 1)) {
          q.points = rub.pointHint;
        }
        q.manualGradingConfirmed = true;
        q.answerApproved = true;
      } else if (!q.gradingRubric && !q.solution) {
        q.manualGradingConfirmed = false;
        issues.push({
          id: generateId('iss'),
          severity: 'warning',
          code: 'MISSING_ESSAY_RUBRIC',
          message: `${qLabel} (Tự luận): chưa có hướng dẫn chấm trong file Word. Giáo viên có thể bổ sung hướng dẫn chấm hoặc xác nhận chấm thủ công.`,
          sectionKey: secKey,
          questionId: q.id,
          questionNumber: qNum,
        });
      }
    }
  }

  // Only add NO_ANSWER_SECTION warning if truly NO answers were found via underline/inline/table!
  const anyAutoAnswerFound = questions.some(
    (q) =>
      (q.type === 'mcq' && Boolean(q.correctAnswer)) ||
      (q.type === 'true_false' && Boolean(q.subItems?.some((s) => typeof s.correct === 'boolean'))) ||
      (q.type === 'short_answer' && q.correctAnswer !== undefined && q.correctAnswer !== '') ||
      (q.type === 'essay' && Boolean(q.referenceAnswer || q.solution || q.gradingRubric)),
  );
  if (boundaryStatus === 'no_answer_section' && !anyAutoAnswerFound) {
    issues.push({
      id: generateId('iss'),
      severity: 'warning',
      code: 'NO_ANSWER_SECTION',
      message: 'Không phát hiện tiêu đề "ĐÁP ÁN" hay dấu gạch chân đáp án trong file Word. Giáo viên có thể chọn đáp án trực tiếp hoặc lưu nháp.',
    });
  }

  if (tfUnderlineConventionDetected) {
    issues.push({
      id: generateId('iss'),
      severity: 'warning',
      code: 'TF_UNDERLINE_CONVENTION',
      message:
        'Phát hiện câu Đúng/Sai có gạch chân nhãn ý a)/b)/c)/d). Vui lòng bấm xác nhận quy ước "Ý gạch chân là Đúng, ý không gạch chân là Sai" cho cả tệp nếu đúng ý đồ ra đề.',
    });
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
    category: /THI\s*THU|GIUA\s*KI|CUOI\s*KI/i.test(removeDiacritics(title.normalize('NFC')))
      ? 'Đề thi thử'
      : 'Đề ôn tập',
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
    tfScoringTiers: {
      one: detectedTfTiers[1] ?? 0.1,
      two: detectedTfTiers[2] ?? 0.25,
      three: detectedTfTiers[3] ?? 0.5,
      four: detectedTfTiers[4] ?? 1.0,
    },
    scoringConfirmed: scoringDetectedFromRubric,
    boundaryConfirmed: boundaryStatus !== 'ambiguous',
    tfUnderlineConventionDetected,
    tfUnderlineConventionConfirmed: false,
    mediaMap,
    tableMap: Object.keys(tableMap).length > 0 ? tableMap : undefined,
    wordOriginalBlocks,
    unmatchedSolutions: unmatchedSolutions.length > 0 ? unmatchedSolutions : undefined,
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
