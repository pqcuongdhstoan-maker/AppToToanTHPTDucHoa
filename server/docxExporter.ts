/**
 * Genuine Microsoft Word (.docx) OOXML Generator with Editable OMML Equations.
 *
 * Strictly implements Sections 6 & 7:
 * - Produces real, valid OOXML .docx packages (A4, Times New Roman 13pt, Cambria Math OMML).
 * - Supports 3 independent variants:
 *   1. 'student'    — Built from a strictly stripped data clone; ZERO answers, solutions,
 *                     solution figures, underlines, hidden text, comments, or admin metadata!
 *   2. 'teacher'    — Complete exam + answers + solutions + solution figures + rubrics.
 *   3. 'answer_key' — Structured answer tables per part, exam code, scoring scale & solutions.
 * - True editable Word Equations (OMML <m:oMath>/<m:oMathPara>) in prompts, options,
 *   T/F statements, answers, solutions, and table cells. ZERO raw LaTeX leaks!
 * - Safe MathType OLE preservation when keeping original source equations (never executed).
 * - Legacy Equation 3.0 detection, optional verified conversion to OMML on copy, honest reporting.
 * - Self-contained 300+ PPI PNG figures embedded inside word/media/ (works 100% offline).
 */

import JSZip from 'jszip';
import type { Exam, ExamMediaItem, ExamTableData, Question, SectionKey } from '../src/types.ts';
import type { DocxExportOptions, FormulaInventory } from '../src/lib/aiExamTypes.ts';
import { latexToOmml } from './latexToOmml.ts';
import {
  buildMathTypeOleFromLatex,
  checkLatexMathTypeSupport,
  verifyDocxMathTypePackage,
} from './mathtypeOleBuilder.ts';
import { svgToHighResPng } from './figureRenderer.ts';

export type MediaLoader = (mediaId: string) => Promise<{
  mimeType: string;
  filename: string;
  buffer: Buffer;
} | null>;

export interface DocxExportResult {
  buffer: Buffer;
  filename: string;
  inventory: FormulaInventory;
  warnings: string[];
}

function escXml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeFilename(raw: string): string {
  return (raw || 'De_kiem_tra_Toan')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'De_kiem_tra_Toan';
}

type RichToken =
  | { type: 'text'; value: string }
  | { type: 'inline_math'; value: string }
  | { type: 'display_math'; value: string }
  | { type: 'media'; occId: string }
  | { type: 'table'; tableId: string };

function tokenizeRich(input: string): RichToken[] {
  const tokens: RichToken[] = [];
  const regex = /(\[\[media:[a-zA-Z0-9_-]+\]\]|\[\[table:[a-zA-Z0-9_-]+\]\]|\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+\$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(input || '')) !== null) {
    if (m.index > last) {
      tokens.push({ type: 'text', value: input.slice(last, m.index) });
    }
    const raw = m[0];
    if (raw.startsWith('[[media:') && raw.endsWith(']]')) {
      tokens.push({ type: 'media', occId: raw.slice(8, -2) });
    } else if (raw.startsWith('[[table:') && raw.endsWith(']]')) {
      tokens.push({ type: 'table', tableId: raw.slice(8, -2) });
    } else if (raw.startsWith('$$') && raw.endsWith('$$')) {
      tokens.push({ type: 'display_math', value: raw.slice(2, -2).trim() });
    } else {
      tokens.push({ type: 'inline_math', value: raw.slice(1, -1).trim() });
    }
    last = m.index + raw.length;
  }
  if (last < (input || '').length) {
    tokens.push({ type: 'text', value: input.slice(last) });
  }
  return tokens;
}

// =============================================================================
// 1. Pre-Export Formula Inventory (OMML vs MathType OLE vs Equation 3.0)
// =============================================================================

export function computeFormulaInventory(
  exam: Partial<Exam>,
  convertVerifiedLegacyToOmml = false,
  formulaMode: DocxExportOptions['formulaMode'] = 'omml',
): FormulaInventory {
  const inv: FormulaInventory = {
    ommlCount: 0,
    mathTypeOleCount: 0,
    equation3OleCount: 0,
    convertedToOmmlCount: 0,
    mathTypeOleGeneratedCount: 0,
    mathTypeOlePreservedCount: 0,
    mathTypeOleFailedCount: 0,
    totalFormulaCount: 0,
    unprocessedCount: 0,
    unprocessedDetails: [],
  };

  const isMtMode = formulaMode === 'mathtype_ole';
  const mediaMap = exam.mediaMap || {};
  const tableMap = exam.tableMap || {};
  const questions = exam.questions || [];

  const scanText = (text: string | undefined, qId: string, qLabel: string, fieldLabel: string) => {
    if (!text) return;
    for (const tok of tokenizeRich(text)) {
      if (tok.type === 'inline_math' || tok.type === 'display_math') {
        inv.totalFormulaCount = (inv.totalFormulaCount || 0) + 1;
        if (isMtMode) {
          const mtCheck = checkLatexMathTypeSupport(tok.value);
          if (mtCheck.ok) {
            inv.mathTypeOleGeneratedCount = (inv.mathTypeOleGeneratedCount || 0) + 1;
            inv.mathTypeOleCount++;
          } else {
            inv.mathTypeOleFailedCount = (inv.mathTypeOleFailedCount || 0) + 1;
            inv.unprocessedCount++;
            inv.unprocessedDetails.push({
              questionId: qId,
              questionLabel: qLabel,
              fieldLabel,
              format: 'mathtype_unsupported',
              reason: mtCheck.error || 'Chưa hỗ trợ chuyển sang MathType OLE (MTEF v5).',
              rawSnippet: tok.value.slice(0, 60),
            });
          }
        }
        const res = latexToOmml(tok.value, tok.type === 'display_math');
        if (res.ok) {
          if (!isMtMode) inv.ommlCount++;
        } else if (!isMtMode) {
          inv.unprocessedCount++;
          inv.unprocessedDetails.push({
            questionId: qId,
            questionLabel: qLabel,
            fieldLabel,
            format: 'latex_error',
            reason: res.error || 'Lỗi chuyển đổi công thức sang OMML.',
            rawSnippet: tok.value.slice(0, 60),
          });
        }
      } else if (tok.type === 'media') {
        const item = mediaMap[tok.occId];
        if (!item || item.kind !== 'formula') continue;
        inv.totalFormulaCount = (inv.totalFormulaCount || 0) + 1;
        const isEq3 =
          item.formulaFormat === 'equation3_ole' ||
          /^Equation\.3$/i.test(item.oleProgId || '');
        if (isEq3) {
          inv.equation3OleCount++;
          if (convertVerifiedLegacyToOmml && item.verifiedLatex) {
            const conv = latexToOmml(item.verifiedLatex, false);
            if (conv.ok) {
              inv.convertedToOmmlCount++;
            } else {
              inv.unprocessedCount++;
              inv.unprocessedDetails.push({
                questionId: qId,
                questionLabel: qLabel,
                fieldLabel,
                occId: tok.occId,
                format: 'equation3_ole',
                reason: `Equation 3.0 chưa chuyển được sang OMML: ${conv.error}`,
              });
            }
          } else {
            inv.unprocessedCount++;
            inv.unprocessedDetails.push({
              questionId: qId,
              questionLabel: qLabel,
              fieldLabel,
              occId: tok.occId,
              format: 'equation3_ole',
              reason:
                'Đối tượng Microsoft Equation 3.0 cũ — hiện chỉ có ảnh xem trước, chưa có mã toán đã đối chiếu.',
            });
          }
        } else {
          inv.mathTypeOleCount++;
          if (item.oleMediaId) {
            inv.mathTypeOlePreservedCount = (inv.mathTypeOlePreservedCount || 0) + 1;
          }
          if (convertVerifiedLegacyToOmml && item.verifiedLatex && !isMtMode) {
            const conv = latexToOmml(item.verifiedLatex, false);
            if (conv.ok) {
              inv.convertedToOmmlCount++;
            } else {
              inv.unprocessedCount++;
              inv.unprocessedDetails.push({
                questionId: qId,
                questionLabel: qLabel,
                fieldLabel,
                occId: tok.occId,
                format: 'mathtype_ole',
                reason: `MathType OLE có bản chuyển đổi lỗi: ${conv.error}`,
              });
            }
          } else if (!item.oleMediaId) {
            inv.unprocessedCount++;
            inv.unprocessedDetails.push({
              questionId: qId,
              questionLabel: qLabel,
              fieldLabel,
              occId: tok.occId,
              format: 'mathtype_ole',
              reason: 'Thiếu tệp nhúng MathType OLE gốc (.bin); chỉ còn ảnh xem trước.',
            });
          }
        }
      } else if (tok.type === 'table') {
        const tbl = tableMap[tok.tableId];
        if (tbl) {
          for (const row of tbl.rows) {
            for (const cell of row) scanText(cell.text, qId, qLabel, `${fieldLabel} (bảng)`);
          }
        }
      }
    }
  };

  for (const q of questions) {
    const qLabel = `${q.sectionKey ? `Phần ${q.sectionKey}, ` : ''}${q.labelPrefix || 'Câu'} ${q.originalNumber ?? q.number}`;
    scanText(q.prompt, q.id, qLabel, 'Câu dẫn');
    for (const o of q.options || []) scanText(o.text, q.id, qLabel, `Phương án ${o.key}`);
    for (const s of q.subItems || []) scanText(s.text, q.id, qLabel, `Ý ${s.key})`);
    for (const e of q.essaySubItems || []) scanText(e.text, q.id, qLabel, `Ý tự luận ${e.key})`);
    scanText(q.correctAnswer, q.id, qLabel, 'Đáp án');
    scanText(q.solution, q.id, qLabel, 'Lời giải');
    scanText(q.gradingRubric, q.id, qLabel, 'Hướng dẫn chấm');
  }

  return inv;
}

// =============================================================================
// 2. Strict Student Data Stripping (ZERO Leakage by Construction!)
// =============================================================================

function stripExamForStudentDocx(exam: Partial<Exam>): {
  questions: Question[];
  mediaMap: Record<string, ExamMediaItem>;
  tableMap: Record<string, ExamTableData>;
} {
  const allowedOccIds = new Set<string>();
  const allowedTableIds = new Set<string>();
  const sourceTables = exam.tableMap || {};
  const sourceMedia = exam.mediaMap || {};

  const collectRefs = (txt?: string) => {
    if (!txt) return;
    for (const t of tokenizeRich(txt)) {
      if (t.type === 'media') allowedOccIds.add(t.occId);
      else if (t.type === 'table') {
        allowedTableIds.add(t.tableId);
        const tbl = sourceTables[t.tableId];
        if (tbl) {
          for (const row of tbl.rows) for (const cell of row) collectRefs(cell.text);
        }
      }
    }
  };

  // Construct brand-new Question objects containing ZERO answer/solution/rubric/conflict fields!
  const cleanQuestions: Question[] = (exam.questions || []).map((q, idx) => {
    collectRefs(q.prompt);
    for (const o of q.options || []) collectRefs(o.text);
    for (const s of q.subItems || []) collectRefs(s.text);
    for (const e of q.essaySubItems || []) collectRefs(e.text);
    for (const r of q.rightSideMediaIds || []) allowedOccIds.add(r);

    return {
      id: q.id,
      number: idx + 1,
      originalNumber: q.originalNumber,
      labelPrefix: q.labelPrefix,
      questionCode: q.questionCode,
      sectionKey: q.sectionKey,
      section: q.section,
      type: q.type,
      prompt: q.prompt,
      rightSideMediaIds: q.rightSideMediaIds ? [...q.rightSideMediaIds] : undefined,
      options: q.options?.map((o) => ({ key: o.key, text: o.text })),
      subItems: q.subItems?.map((s) => ({ key: s.key, text: s.text })), // NO .correct!
      essaySubItems: q.essaySubItems?.map((e) => ({ key: e.key, text: e.text, points: e.points })), // NO .rubric!
      points: q.points,
      answerApproved: false,
      // Explicitly omitted: correctAnswer, referenceAnswer, solution, gradingRubric, answerEvidence, answerConflicts, aiMeta
    };
  });

  const cleanMediaMap: Record<string, ExamMediaItem> = {};
  for (const occId of allowedOccIds) {
    const it = sourceMedia[occId];
    if (it) {
      cleanMediaMap[occId] = {
        id: it.id,
        mediaId: it.mediaId,
        pngMediaId: it.pngMediaId,
        originalMediaId: it.originalMediaId,
        oleMediaId: it.oleMediaId,
        oleProgId: it.oleProgId,
        formulaFormat: it.formulaFormat,
        verifiedLatex: it.verifiedLatex,
        mimeType: it.mimeType,
        kind: it.kind,
        widthPt: it.widthPt,
        heightPt: it.heightPt,
        verticalOffsetPt: it.verticalOffsetPt,
        status: it.status,
        // Neutralized metadata: NO filename/alt/caption that could leak answers!
      };
    }
  }

  const cleanTableMap: Record<string, ExamTableData> = {};
  for (const tid of allowedTableIds) {
    if (sourceTables[tid]) cleanTableMap[tid] = sourceTables[tid];
  }

  return { questions: cleanQuestions, mediaMap: cleanMediaMap, tableMap: cleanTableMap };
}

// =============================================================================
// 3. OOXML Package Builder
// =============================================================================

const TEXT_RPR =
  '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>';
const TEXT_BOLD_RPR =
  '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>';
const TEXT_ITALIC_RPR =
  '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:i/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>';
const HEADING_RPR =
  '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr>';
const TITLE_RPR =
  '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr>';

function textRun(txt: string, bold = false, italic = false): string {
  if (!txt) return '';
  const rpr = bold ? TEXT_BOLD_RPR : italic ? TEXT_ITALIC_RPR : TEXT_RPR;
  return `<w:r>${rpr}<w:t xml:space="preserve">${escXml(txt)}</w:t></w:r>`;
}

function paragraph(
  innerXml: string,
  opts: {
    align?: 'left' | 'center' | 'right' | 'both';
    before?: number;
    after?: number;
    keepNext?: boolean;
    keepLines?: boolean;
    pageBreakBefore?: boolean;
  } = {},
): string {
  const pPr: string[] = [];
  if (opts.pageBreakBefore) pPr.push('<w:pageBreakBefore/>');
  if (opts.keepNext) pPr.push('<w:keepNext/>');
  if (opts.keepLines !== false) pPr.push('<w:keepLines/>');
  pPr.push(`<w:spacing w:before="${opts.before ?? 40}" w:after="${opts.after ?? 80}" w:line="276" w:lineRule="auto"/>`);
  if (opts.align) pPr.push(`<w:jc w:val="${opts.align}"/>`);
  return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${innerXml}</w:p>`;
}

interface RelEntry {
  rId: string;
  type: string;
  target: string;
}

class DocxAssetManager {
  private relSeq = 10;
  private docPrSeq = 1;
  private mediaSeq = 0;
  private oleSeq = 0;
  private rels: RelEntry[] = [];
  private mediaFiles = new Map<string, Buffer>();
  private oleFiles = new Map<string, Buffer>();
  private usedExtensions = new Set<string>(['rels', 'xml']);
  private cachedMediaRel = new Map<string, { rId: string; ext: string; widthPt: number; heightPt: number }>();

  constructor(private loadMedia: MediaLoader) {}

  private nextRelId(): string {
    return `rId${this.relSeq++}`;
  }

  nextDocPrId(): number {
    return this.docPrSeq++;
  }

  private getImageDimensionsFromBuffer(buf: Buffer, mime: string): { wPx?: number; hPx?: number } {
    if (mime === 'image/png' && buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50) {
      return { wPx: buf.readUInt32BE(16), hPx: buf.readUInt32BE(20) };
    }
    return {};
  }

  async embedImage(
    item: ExamMediaItem,
    isStudentVariant: boolean,
    maxWidthPt = 390,
  ): Promise<{ rId: string; cx: number; cy: number; neutralName: string } | null> {
    // Prefer 300+ ppi PNG twin if available (so Word displays crisp print quality on every OS!)
    const targetMediaId = item.pngMediaId || item.mediaId;
    if (!targetMediaId) return null;

    const cacheKey = `${targetMediaId}:${maxWidthPt}`;
    let cached = this.cachedMediaRel.get(cacheKey);
    if (!cached) {
      let rec = await this.loadMedia(targetMediaId);
      if (!rec && item.mediaId && item.mediaId !== targetMediaId) {
        rec = await this.loadMedia(item.mediaId);
      }
      if (!rec || !rec.buffer || rec.buffer.length === 0) return null;

      let outBuf = rec.buffer;
      let outMime = rec.mimeType;

      // Convert SVG figures to crisp 320 PPI PNG on-the-fly for Word embedding!
      if (outMime === 'image/svg+xml') {
        const wPt = Math.min(maxWidthPt, item.widthPt || 300);
        const rast = await svgToHighResPng(outBuf.toString('utf8'), wPt, 320);
        if (!rast) return null;
        outBuf = rast.png;
        outMime = 'image/png';
      }

      const ext =
        outMime === 'image/jpeg'
          ? 'jpg'
          : outMime === 'image/gif'
            ? 'gif'
            : outMime === 'image/x-wmf'
              ? 'wmf'
              : outMime === 'image/x-emf'
                ? 'emf'
                : 'png';

      this.mediaSeq++;
      this.usedExtensions.add(ext);
      const filename = `image${this.mediaSeq}.${ext}`;
      const zipPath = `word/media/${filename}`;
      this.mediaFiles.set(zipPath, outBuf);

      const rId = this.nextRelId();
      this.rels.push({
        rId,
        type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
        target: `media/${filename}`,
      });

      const dims = this.getImageDimensionsFromBuffer(outBuf, outMime);
      let wPt = item.widthPt || (dims.wPx ? Math.min(maxWidthPt, Math.round((dims.wPx / 300) * 72)) : 280);
      let hPt =
        item.heightPt ||
        (dims.wPx && dims.hPx ? Math.round((wPt * dims.hPx) / dims.wPx) : Math.round(wPt * 0.62));
      if (wPt > maxWidthPt) {
        const scale = maxWidthPt / wPt;
        wPt = maxWidthPt;
        hPt = Math.max(24, Math.round(hPt * scale));
      }

      cached = { rId, ext, widthPt: wPt, heightPt: hPt };
      this.cachedMediaRel.set(cacheKey, cached);
    }

    const cx = Math.round(cached.widthPt * 12700);
    const cy = Math.round(cached.heightPt * 12700);
    const neutralName = isStudentVariant ? `figure_${this.docPrSeq}.${cached.ext}` : `math_fig_${this.docPrSeq}.${cached.ext}`;
    return { rId: cached.rId, cx, cy, neutralName };
  }

  /**
   * Safely embeds untouched MathType OLE binary (.bin) + its preview image (NEVER executed!).
   */
  async embedMathTypeOle(
    item: ExamMediaItem,
  ): Promise<{ oleRId: string; imgRId: string; widthPt: number; heightPt: number; progId: string; vPosHalfPt?: number } | null> {
    if (!item.oleMediaId) return null;
    const oleRec = await this.loadMedia(item.oleMediaId);
    if (!oleRec || oleRec.buffer.length < 8) return null;
    // Verify MS-CFB magic bytes before preserving untouched binary
    if (
      oleRec.buffer[0] !== 0xd0 ||
      oleRec.buffer[1] !== 0xcf ||
      oleRec.buffer[2] !== 0x11 ||
      oleRec.buffer[3] !== 0xe0
    ) {
      return null;
    }

    // Preview image: prefer original WMF/PNG preview so Word/MathType renders identically
    const previewId = item.originalMediaId || item.pngMediaId || item.mediaId;
    if (!previewId) return null;
    const prevRec = await this.loadMedia(previewId);
    if (!prevRec || prevRec.buffer.length === 0) return null;

    let prevBuf = prevRec.buffer;
    let prevExt = 'png';
    if (prevRec.mimeType === 'image/x-wmf') prevExt = 'wmf';
    else if (prevRec.mimeType === 'image/x-emf') prevExt = 'emf';
    else if (prevRec.mimeType === 'image/jpeg') prevExt = 'jpg';
    else if (prevRec.mimeType === 'image/svg+xml') {
      const rast = await svgToHighResPng(prevBuf.toString('utf8'), item.widthPt || 48, 300);
      if (!rast) return null;
      prevBuf = rast.png;
      prevExt = 'png';
    }

    this.mediaSeq++;
    this.usedExtensions.add(prevExt);
    const imgName = `eqprev${this.mediaSeq}.${prevExt}`;
    this.mediaFiles.set(`word/media/${imgName}`, prevBuf);
    const imgRId = this.nextRelId();
    this.rels.push({
      rId: imgRId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
      target: `media/${imgName}`,
    });

    this.oleSeq++;
    this.usedExtensions.add('bin');
    const oleName = `oleObject${this.oleSeq}.bin`;
    this.oleFiles.set(`word/embeddings/${oleName}`, oleRec.buffer);
    const oleRId = this.nextRelId();
    this.rels.push({
      rId: oleRId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject',
      target: `embeddings/${oleName}`,
    });

    const widthPt = Math.max(8, Math.round((item.widthPt || 36) * 10) / 10);
    const heightPt = Math.max(8, Math.round((item.heightPt || 16) * 10) / 10);
    const progId = item.oleProgId && /^Equation\.DSMT/i.test(item.oleProgId) ? item.oleProgId : 'Equation.DSMT4';
    const vPosHalfPt = typeof item.verticalOffsetPt === 'number' ? Math.round(item.verticalOffsetPt * 2) : undefined;

    return { oleRId, imgRId, widthPt, heightPt, progId, vPosHalfPt };
  }

  /**
   * Embeds a freshly compiled MathType OLE (MS-CFB v3 + MTEF v5 Equation.DSMT4) binary
   * paired with its unique baseline-aligned PNG preview image.
   */
  embedGeneratedMathTypeOle(
    oleBuffer: Buffer,
    previewPng: Buffer,
    widthPt: number,
    heightPt: number,
    progId = 'Equation.DSMT4',
    vPosHalfPt?: number,
  ): { oleRId: string; imgRId: string; widthPt: number; heightPt: number; progId: string; vPosHalfPt?: number } {
    this.mediaSeq++;
    this.usedExtensions.add('png');
    const imgName = `eqprev${this.mediaSeq}.png`;
    this.mediaFiles.set(`word/media/${imgName}`, previewPng);
    const imgRId = this.nextRelId();
    this.rels.push({
      rId: imgRId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
      target: `media/${imgName}`,
    });

    this.oleSeq++;
    this.usedExtensions.add('bin');
    const oleName = `oleObject${this.oleSeq}.bin`;
    this.oleFiles.set(`word/embeddings/${oleName}`, oleBuffer);
    const oleRId = this.nextRelId();
    this.rels.push({
      rId: oleRId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject',
      target: `embeddings/${oleName}`,
    });

    return {
      oleRId,
      imgRId,
      widthPt: Math.max(8, Math.round(widthPt * 10) / 10),
      heightPt: Math.max(8, Math.round(heightPt * 10) / 10),
      progId,
      vPosHalfPt,
    };
  }

  getRelsXml(): string {
    const baseRels = [
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>',
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/>',
      ...this.rels.map(
        (r) => `<Relationship Id="${r.rId}" Type="${r.type}" Target="${escXml(r.target)}"/>`,
      ),
    ];
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${baseRels.join('')}</Relationships>`;
  }

  getContentTypesXml(): string {
    const mimeByExt: Record<string, string> = {
      rels: 'application/vnd.openxmlformats-package.relationships+xml',
      xml: 'application/xml',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      wmf: 'image/x-wmf',
      emf: 'image/x-emf',
      bin: 'application/vnd.openxmlformats-officedocument.oleObject',
    };
    const defaults = Array.from(this.usedExtensions)
      .filter((e) => mimeByExt[e])
      .map((e) => `<Default Extension="${e}" ContentType="${mimeByExt[e]}"/>`);

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      defaults.join('') +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
      `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>` +
      `<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>` +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
      `</Types>`
    );
  }

  writeAssetsToZip(zip: JSZip) {
    for (const [p, b] of this.mediaFiles.entries()) zip.file(p, b);
    for (const [p, b] of this.oleFiles.entries()) zip.file(p, b);
  }
}

function buildDrawingRun(rId: string, cx: number, cy: number, docPrId: number, neutralName: string): string {
  return (
    `<w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${docPrId}" name="${escXml(neutralName)}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="0" name="${escXml(neutralName)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

const VML_OLE_SHAPETYPE_XML =
  `<v:shapetype id="_x0000_t75" coordsize="21600,21600" o:spt="75" o:preferrelative="t" ` +
  `path="m@4@5l@4@11@9@11@9@5xe" filled="f" stroked="f">` +
  `<v:stroke joinstyle="miter"/>` +
  `<v:formulas><v:f eqn="if lineDrawn pixelLineWidth 0"/><v:f eqn="sum @0 1 0"/><v:f eqn="sum 0 0 @1"/>` +
  `<v:f eqn="prod @2 1 2"/><v:f eqn="prod @3 21600 pixelWidth"/><v:f eqn="prod @3 21600 pixelHeight"/>` +
  `<v:f eqn="sum @0 0 1"/><v:f eqn="prod @6 1 2"/><v:f eqn="prod @7 21600 pixelWidth"/>` +
  `<v:f eqn="sum @8 21600 0"/><v:f eqn="prod @7 21600 pixelHeight"/><v:f eqn="sum @10 21600 0"/></v:formulas>` +
  `<v:path o:extrusionok="f" gradientshapeok="t" o:connecttype="rect"/>` +
  `<o:lock v:ext="edit" aspectratio="t"/></v:shapetype>`;

function buildMathTypeOleRun(
  oleRId: string,
  imgRId: string,
  widthPt: number,
  heightPt: number,
  progId: string,
  shapeIdx: number,
  vPosHalfPt?: number,
  includeShapeType = false,
): string {
  const shapeId = `_x0000_i${1025 + shapeIdx}`;
  const posXml = typeof vPosHalfPt === 'number' ? `<w:position w:val="${vPosHalfPt}"/>` : '';
  return (
    `<w:r><w:rPr>${posXml}</w:rPr><w:object w:dxaOrig="${Math.round(widthPt * 20)}" w:dyaOrig="${Math.round(heightPt * 20)}">` +
    `${includeShapeType ? VML_OLE_SHAPETYPE_XML : ''}` +
    `<v:shape id="${shapeId}" type="#_x0000_t75" style="width:${widthPt}pt;height:${heightPt}pt" o:ole="">` +
    `<v:imagedata r:id="${imgRId}" o:title=""/></v:shape>` +
    `<o:OLEObject Type="Embed" ProgID="${escXml(progId)}" ShapeID="${shapeId}" DrawAspect="Content" ObjectID="_${1700000000 + shapeIdx}" r:id="${oleRId}"/>` +
    `</w:object></w:r>`
  );
}

// =============================================================================
// 4. Main Export Function
// =============================================================================

export async function exportExamToDocx(
  rawExam: Partial<Exam>,
  options: DocxExportOptions,
  loadMedia: MediaLoader,
): Promise<DocxExportResult> {
  const isStudent = options.variant === 'student';
  const convertLegacy = Boolean(options.convertVerifiedLegacyToOmml);
  const formulaMode = options.formulaMode || 'omml';
  const generateMathTypeOle = formulaMode === 'mathtype_ole';
  const preserveMathTypeOle = formulaMode === 'preserve_mathtype_ole' || generateMathTypeOle;

  const stripped = isStudent ? stripExamForStudentDocx(rawExam) : null;
  const questions: Question[] = stripped ? stripped.questions : (rawExam.questions || []);
  const mediaMap: Record<string, ExamMediaItem> = stripped ? stripped.mediaMap : (rawExam.mediaMap || {});
  const tableMap: Record<string, ExamTableData> = stripped ? stripped.tableMap : (rawExam.tableMap || {});

  // Compute inventory strictly on the content belonging to the exported variant
  const inventoryTarget: Partial<Exam> = stripped
    ? { ...rawExam, questions: stripped.questions, mediaMap: stripped.mediaMap, tableMap: stripped.tableMap }
    : rawExam;
  const inventory = computeFormulaInventory(inventoryTarget, convertLegacy, formulaMode);

  // Strict zero-leakage gate for conversion errors (never fake MathType OLE or dump raw LaTeX!)
  const blockingFormulas = inventory.unprocessedDetails.filter((d) =>
    generateMathTypeOle ? d.format === 'mathtype_unsupported' : d.format === 'latex_error',
  );
  if (blockingFormulas.length > 0 && !options.allowDraftWithWarnings) {
    const first = blockingFormulas[0];
    throw new Error(
      generateMathTypeOle
        ? `Có ${blockingFormulas.length} công thức chưa tạo được đối tượng MathType OLE hợp lệ (${first.questionLabel}${first.fieldLabel ? ` · ${first.fieldLabel}` : ''}: ${first.reason}). Đề vẫn được lưu trên ứng dụng; thầy có thể chỉnh công thức hoặc chủ động chuyển sang Word Equation (OMML).`
        : `Có ${blockingFormulas.length} công thức chưa chuyển được sang OMML (${first.questionLabel}: ${first.reason}). Vui lòng sửa công thức trước khi xuất Word.`,
    );
  }

  const assets = new DocxAssetManager(loadMedia);
  const warnings: string[] = [];
  let oleShapeCounter = 0;
  let generatedOleCount = 0;
  let preservedOleCount = 0;
  let failedOleCount = 0;

  const emitOleFromLatex = async (latex: string, displayMode: boolean): Promise<string | null> => {
    const built = await buildMathTypeOleFromLatex(latex, displayMode);
    if (!built.ok || !built.oleBuffer || !built.previewPng || !built.widthPt || !built.heightPt) {
      failedOleCount++;
      warnings.push(`Chưa tạo được MathType OLE cho "${latex.slice(0, 48)}": ${built.error || 'Lỗi không xác định'}`);
      return null;
    }
    const emb = assets.embedGeneratedMathTypeOle(
      built.oleBuffer,
      built.previewPng,
      built.widthPt,
      built.heightPt,
      built.progId,
      built.vPosHalfPt,
    );
    oleShapeCounter++;
    generatedOleCount++;
    return buildMathTypeOleRun(
      emb.oleRId,
      emb.imgRId,
      emb.widthPt,
      emb.heightPt,
      emb.progId,
      oleShapeCounter,
      emb.vPosHalfPt,
      oleShapeCounter === 1,
    );
  };

  // Convert rich text string into sequence of Word paragraphs (preserving inline OMML, block images, tables!)
  const buildRichParagraphs = async (
    text: string,
    opts: {
      prefixBold?: string;
      keepNext?: boolean;
      maxImgWidthPt?: number;
      align?: 'left' | 'center' | 'right';
    } = {},
  ): Promise<string[]> => {
    const outParas: string[] = [];
    const lines = String(text || '').split(/\n/);
    let usedPrefix = false;

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const tokens = tokenizeRich(line);
      let inlineRuns = '';
      if (!usedPrefix && opts.prefixBold) {
        inlineRuns += textRun(opts.prefixBold, true);
        usedPrefix = true;
      }

      const flushInline = (keepNextHere = false) => {
        if (inlineRuns.trim()) {
          outParas.push(
            paragraph(inlineRuns, {
              align: opts.align,
              keepNext: keepNextHere || opts.keepNext,
              before: 40,
              after: 80,
            }),
          );
          inlineRuns = '';
        }
      };

      for (const tok of tokens) {
        if (tok.type === 'text') {
          if (tok.value) inlineRuns += textRun(tok.value);
        } else if (tok.type === 'inline_math') {
          if (generateMathTypeOle) {
            const oleXml = await emitOleFromLatex(tok.value, false);
            if (oleXml) {
              inlineRuns += oleXml;
            } else {
              inlineRuns += textRun(`[CHƯA CHUYỂN MATHTYPE: ${tok.value.slice(0, 40)}]`, true);
            }
          } else {
            const conv = latexToOmml(tok.value, false);
            if (conv.ok) {
              inlineRuns += conv.ommlXml;
            } else {
              warnings.push(`Công thức lỗi OMML: ${conv.error}`);
              inlineRuns += textRun(`[CÔNG THỨC LỖI: ${conv.error}]`, true);
            }
          }
        } else if (tok.type === 'display_math') {
          flushInline(true);
          if (generateMathTypeOle) {
            const oleXml = await emitOleFromLatex(tok.value, true);
            if (oleXml) {
              outParas.push(paragraph(oleXml, { align: 'center', keepNext: opts.keepNext, before: 60, after: 80 }));
            } else {
              outParas.push(paragraph(textRun(`[CHƯA CHUYỂN MATHTYPE: ${tok.value.slice(0, 40)}]`, true)));
            }
          } else {
            const conv = latexToOmml(tok.value, true);
            if (conv.ok) {
              outParas.push(paragraph(conv.ommlXml, { align: 'center', keepNext: opts.keepNext, before: 60, after: 80 }));
            } else {
              warnings.push(`Công thức display lỗi OMML: ${conv.error}`);
              outParas.push(paragraph(textRun(`[CÔNG THỨC LỖI: ${conv.error}]`, true)));
            }
          }
        } else if (tok.type === 'table') {
          flushInline(true);
          const tbl = tableMap[tok.tableId];
          if (tbl) {
            outParas.push(await buildWordTableXml(tbl));
          }
        } else if (tok.type === 'media') {
          const item = mediaMap[tok.occId];
          if (!item) continue;
          if (item.kind === 'formula') {
            const isEq3 =
              item.formulaFormat === 'equation3_ole' || /^Equation\.3$/i.test(item.oleProgId || '');
            // Convert verified legacy formula to fresh MathType OLE when in mathtype_ole mode
            if (generateMathTypeOle && convertLegacy && item.verifiedLatex && isEq3) {
              const oleXml = await emitOleFromLatex(item.verifiedLatex, false);
              if (oleXml) {
                inlineRuns += oleXml;
                continue;
              }
            }
            // Convert verified Equation 3.0 / MathType to editable OMML on copy when requested (non-MT mode)
            if (!generateMathTypeOle && convertLegacy && item.verifiedLatex) {
              const conv = latexToOmml(item.verifiedLatex, false);
              if (conv.ok) {
                inlineRuns += conv.ommlXml;
                continue;
              }
            }
            // Preserve valid MathType OLE safely (never Equation 3.0 creation!)
            if (preserveMathTypeOle && !isEq3 && item.oleMediaId) {
              const ole = await assets.embedMathTypeOle(item);
              if (ole) {
                oleShapeCounter++;
                preservedOleCount++;
                inlineRuns += buildMathTypeOleRun(
                  ole.oleRId,
                  ole.imgRId,
                  ole.widthPt,
                  ole.heightPt,
                  ole.progId,
                  oleShapeCounter,
                  ole.vPosHalfPt,
                  oleShapeCounter === 1,
                );
                continue;
              }
            }
            // If in mathtype_ole mode and verifiedLatex exists (source image/missing OLE), compile real OLE
            if (generateMathTypeOle && item.verifiedLatex) {
              const oleXml = await emitOleFromLatex(item.verifiedLatex, false);
              if (oleXml) {
                inlineRuns += oleXml;
                continue;
              }
            }
            // Safe static preview fallback for legacy Equation 3.0 without verified conversion
            const img = await assets.embedImage(item, isStudent, 240);
            if (img) {
              inlineRuns += buildDrawingRun(img.rId, img.cx, img.cy, assets.nextDocPrId(), img.neutralName);
            }
          } else {
            // Regular math figure (variation table, graph, 2D/3D geometry, source image)
            const img = await assets.embedImage(item, isStudent, opts.maxImgWidthPt ?? 360);
            if (img) {
              flushInline(true);
              outParas.push(
                paragraph(
                  buildDrawingRun(img.rId, img.cx, img.cy, assets.nextDocPrId(), img.neutralName),
                  { align: 'center', keepNext: opts.keepNext, before: 60, after: 80 },
                ),
              );
            }
          }
        }
      }
      flushInline(li < lines.length - 1);
    }

    if (outParas.length === 0 && opts.prefixBold) {
      outParas.push(paragraph(textRun(opts.prefixBold, true), { keepNext: opts.keepNext }));
    }
    return outParas;
  };

  // Render inline rich text inside a table cell (for options or regular Word tables)
  const buildCellContentXml = async (
    text: string,
    prefixBold?: string,
    maxImgWidthPt = 175,
    align: 'left' | 'center' | 'right' = 'left',
  ): Promise<string> => {
    const paras = await buildRichParagraphs(text, { prefixBold, maxImgWidthPt, align });
    return paras.join('') || paragraph(textRun(''));
  };

  const buildWordTableXml = async (tbl: ExamTableData): Promise<string> => {
    const hasBorders = tbl.hasBorders !== false;
    const borderVal = hasBorders ? 'single' : 'none';
    const borderXml =
      `<w:tblBorders>` +
      `<w:top w:val="${borderVal}" w:sz="4" w:space="0" w:color="334155"/>` +
      `<w:left w:val="${borderVal}" w:sz="4" w:space="0" w:color="334155"/>` +
      `<w:bottom w:val="${borderVal}" w:sz="4" w:space="0" w:color="334155"/>` +
      `<w:right w:val="${borderVal}" w:sz="4" w:space="0" w:color="334155"/>` +
      `<w:insideH w:val="${borderVal}" w:sz="4" w:space="0" w:color="334155"/>` +
      `<w:insideV w:val="${borderVal}" w:sz="4" w:space="0" w:color="334155"/>` +
      `</w:tblBorders>`;

    const rowXmls: string[] = [];
    for (const row of tbl.rows) {
      const cellXmls: string[] = [];
      for (const cell of row) {
        const tcPr: string[] = [];
        if (cell.colSpan && cell.colSpan > 1) tcPr.push(`<w:gridSpan w:val="${cell.colSpan}"/>`);
        if (cell.bgFill) tcPr.push(`<w:shd w:val="clear" w:color="auto" w:fill="${escXml(cell.bgFill)}"/>`);
        tcPr.push('<w:vAlign w:val="center"/>');
        const cellInner = await buildCellContentXml(cell.text, undefined, 200, cell.align || 'center');
        cellXmls.push(`<w:tc><w:tcPr>${tcPr.join('')}</w:tcPr>${cellInner}</w:tc>`);
      }
      rowXmls.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellXmls.join('')}</w:tr>`);
    }

    return (
      `<w:tbl><w:tblPr><w:tblW w:w="9500" w:type="dxa"/><w:jc w:val="center"/>` +
      `${borderXml}<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/>` +
      `<w:left w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
      rowXmls.join('') +
      `</w:tbl>`
    );
  };

  // Adaptive 1 / 2 / 4 column borderless table for MCQ options A-D
  const buildMcqOptionsXml = async (q: Question): Promise<string> => {
    const opts = q.options || [];
    if (opts.length === 0) return '';

    const hasMedia = opts.some((o) => /\[\[media:/.test(o.text));
    const maxLen = Math.max(
      ...opts.map((o) =>
        o.text
          .replace(/\[\[media:[^\]]+\]\]/g, 'xxxxxxxxxxxx')
          .replace(/\$[^$]+\$/g, (m) => 'x'.repeat(Math.max(4, Math.round(m.length * 0.45))))
          .trim().length,
      ),
    );

    // 4 graph options -> 2x2 grid with equal width; short text -> 4 columns; medium -> 2x2; long -> 1 column
    const cols = hasMedia ? 2 : maxLen <= 14 && opts.length === 4 ? 4 : maxLen <= 36 ? 2 : 1;
    const totalW = 9500;
    const colW = Math.floor(totalW / cols);
    const maxImgW = cols === 2 ? 195 : 320;

    const noBorders =
      `<w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>` +
      `<w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders>`;

    const rowsXml: string[] = [];
    for (let i = 0; i < opts.length; i += cols) {
      const cells: string[] = [];
      for (let c = 0; c < cols; c++) {
        const opt = opts[i + c];
        if (!opt) {
          cells.push(`<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr>${paragraph('')}</w:tc>`);
          continue;
        }
        const inner = await buildCellContentXml(opt.text, `${opt.key}. `, maxImgW, 'left');
        cells.push(`<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/><w:vAlign w:val="top"/></w:tcPr>${inner}</w:tc>`);
      }
      rowsXml.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join('')}</w:tr>`);
    }

    return (
      `<w:tbl><w:tblPr><w:tblW w:w="${totalW}" w:type="dxa"/>${noBorders}` +
      `<w:tblCellMar><w:top w:w="30" w:type="dxa"/><w:bottom w:w="30" w:type="dxa"/>` +
      `<w:left w:w="50" w:type="dxa"/><w:right w:w="50" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
      rowsXml.join('') +
      `</w:tbl>`
    );
  };

  // =========================================================================
  // Assemble Document Body
  // =========================================================================
  const bodyBlocks: string[] = [];

  const schoolName = (options.schoolName || rawExam.schoolName || 'TRƯỜNG THPT').trim();
  const examTitle = (options.examTitle || rawExam.title || 'ĐỀ KIỂM TRA MÔN TOÁN').trim();
  const subjectName = (options.subjectName || rawExam.subjectName || 'Môn: Toán').trim();
  const gradeLabel = (options.gradeLabel || `Khối ${rawExam.grade || 12}`).trim();
  const durationMin = options.durationMinutes || rawExam.durationMinutes || 45;
  const examCode = (options.examCode || rawExam.examCode || '').trim();

  // Official Vietnamese 2-column exam header table
  const variantSubtitle =
    options.variant === 'answer_key'
      ? 'ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM'
      : options.variant === 'teacher'
        ? 'BẢN GIÁO VIÊN (KÈM ĐÁP ÁN & LỜI GIẢI)'
        : `${subjectName} — ${gradeLabel}`;

  const noBorders =
    `<w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>` +
    `<w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders>`;

  bodyBlocks.push(
    `<w:tbl><w:tblPr><w:tblW w:w="9500" w:type="dxa"/>${noBorders}</w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr>` +
      `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>` +
      paragraph(textRun(schoolName.toUpperCase(), true), { align: 'center', before: 0, after: 40 }) +
      paragraph(textRun('TỔ TOÁN', true), { align: 'center', before: 0, after: 40 }) +
      (examCode ? paragraph(textRun(`Mã đề: ${examCode}`, true), { align: 'center', before: 20, after: 40 }) : '') +
      `</w:tc>` +
      `<w:tc><w:tcPr><w:tcW w:w="5500" w:type="dxa"/></w:tcPr>` +
      paragraph(`<w:r>${TITLE_RPR}<w:t xml:space="preserve">${escXml(examTitle.toUpperCase())}</w:t></w:r>`, {
        align: 'center',
        before: 0,
        after: 40,
      }) +
      paragraph(textRun(variantSubtitle, true), { align: 'center', before: 0, after: 40 }) +
      paragraph(textRun(`Thời gian làm bài: ${durationMin} phút`, false, true), { align: 'center', before: 0, after: 40 }) +
      `</w:tc></w:tr></w:tbl>`,
  );

  if (isStudent) {
    bodyBlocks.push(
      paragraph(
        textRun('Họ và tên học sinh: ....................................................  Lớp: ..............  SBD: ..............'),
        { before: 80, after: 120 },
      ),
    );
  }

  // Group questions by SectionKey (preserve exact order & section structure!)
  const SECTION_META: Record<SectionKey, { title: string; type: Question['type'] }> = {
    I: { title: 'PHẦN I. Trắc nghiệm nhiều lựa chọn', type: 'mcq' },
    II: { title: 'PHẦN II. Trắc nghiệm đúng hoặc sai', type: 'true_false' },
    III: { title: 'PHẦN III. Trả lời ngắn', type: 'short_answer' },
    IV: { title: 'PHẦN IV. Tự luận', type: 'essay' },
  };
  const inferSec = (q: Question): SectionKey =>
    q.sectionKey ||
    (q.type === 'mcq' ? 'I' : q.type === 'true_false' ? 'II' : q.type === 'short_answer' ? 'III' : 'IV');

  const orderedSections: SectionKey[] = [];
  for (const q of questions) {
    const sk = inferSec(q);
    if (!orderedSections.includes(sk)) orderedSections.push(sk);
  }

  // Render Exam Questions (for 'student' and 'teacher' variants)
  if (options.variant === 'student' || options.variant === 'teacher') {
    for (const sk of orderedSections) {
      const secObj = rawExam.sections?.find((s) => s.key === sk);
      const secTitle = secObj?.title || SECTION_META[sk].title;
      bodyBlocks.push(
        paragraph(`<w:r>${HEADING_RPR}<w:t xml:space="preserve">${escXml(secTitle)}</w:t></w:r>`, {
          before: 180,
          after: 80,
          keepNext: true,
        }),
      );
      if (secObj?.instructions) {
        const instrParas = await buildRichParagraphs(secObj.instructions, { keepNext: true });
        bodyBlocks.push(...instrParas);
      }

      const secQs = questions.filter((q) => inferSec(q) === sk);
      for (let i = 0; i < secQs.length; i++) {
        const q = secQs[i];
        const prefix = `${q.labelPrefix || (sk === 'IV' ? 'Bài' : 'Câu')} ${q.originalNumber ?? i + 1}${q.questionCode ? ` [${q.questionCode}]` : ''}. `;
        const promptParas = await buildRichParagraphs(q.prompt, {
          prefixBold: prefix,
          keepNext: true,
        });
        bodyBlocks.push(...promptParas);

        if (q.type === 'mcq' && q.options) {
          bodyBlocks.push(await buildMcqOptionsXml(q));
        } else if (q.type === 'true_false' && q.subItems) {
          for (const sub of q.subItems) {
            const subParas = await buildRichParagraphs(sub.text, {
              prefixBold: `${sub.key}) `,
              keepNext: false,
            });
            bodyBlocks.push(...subParas);
          }
        } else if (q.type === 'essay' && q.essaySubItems && q.essaySubItems.length > 0) {
          for (const sub of q.essaySubItems) {
            const ptLabel = sub.points ? ` (${sub.points} điểm)` : '';
            const subParas = await buildRichParagraphs(`${sub.text}${ptLabel}`, {
              prefixBold: `${sub.key}) `,
            });
            bodyBlocks.push(...subParas);
          }
        }
      }
    }

    bodyBlocks.push(
      paragraph(textRun('--- HẾT ---', true), { align: 'center', before: 160, after: 120 }),
    );
  }

  // Render Answer Key Summary Tables & Solutions (ONLY for 'teacher' and 'answer_key' — NEVER 'student'!)
  if (options.variant === 'teacher' || options.variant === 'answer_key') {
    bodyBlocks.push(
      paragraph(
        `<w:r>${TITLE_RPR}<w:t xml:space="preserve">ĐÁP ÁN VÀ HƯỚNG DẪN GIẢI CHI TIẾT</w:t></w:r>`,
        {
          align: 'center',
          before: 120,
          after: 120,
          pageBreakBefore: options.variant === 'teacher',
          keepNext: true,
        },
      ),
    );

    // Quick Answer Key Table per section (especially useful in 'answer_key' and top of teacher key!)
    for (const sk of orderedSections) {
      const secQs = questions.filter((q) => inferSec(q) === sk);
      if (sk === 'I' && secQs.length > 0) {
        bodyBlocks.push(paragraph(textRun('Bảng đáp án Phần I (Trắc nghiệm nhiều lựa chọn)', true), { keepNext: true }));
        const rows: ExamTableData['rows'] = [
          [{ text: 'Câu', align: 'center', bgFill: 'EEF2FF' }, ...secQs.map((q, i) => ({ text: String(q.originalNumber ?? i + 1), align: 'center' as const, bgFill: 'EEF2FF' }))],
          [{ text: 'Đáp án', align: 'center' }, ...secQs.map((q) => ({ text: q.correctAnswer || '—', align: 'center' as const }))],
        ];
        bodyBlocks.push(await buildWordTableXml({ id: 'key_p1', rows, hasBorders: true }));
      } else if (sk === 'II' && secQs.length > 0) {
        bodyBlocks.push(paragraph(textRun('Bảng đáp án Phần II (Trắc nghiệm Đúng / Sai)', true), { before: 120, keepNext: true }));
        const rows: ExamTableData['rows'] = [
          [
            { text: 'Câu', align: 'center', bgFill: 'EEF2FF' },
            { text: 'Ý a)', align: 'center', bgFill: 'EEF2FF' },
            { text: 'Ý b)', align: 'center', bgFill: 'EEF2FF' },
            { text: 'Ý c)', align: 'center', bgFill: 'EEF2FF' },
            { text: 'Ý d)', align: 'center', bgFill: 'EEF2FF' },
          ],
          ...secQs.map((q, i) => [
            { text: `Câu ${q.originalNumber ?? i + 1}`, align: 'center' as const },
            ...(['a', 'b', 'c', 'd'] as const).map((k) => {
              const sub = q.subItems?.find((s) => s.key === k);
              return {
                text: sub?.correct === true ? 'Đúng' : sub?.correct === false ? 'Sai' : '—',
                align: 'center' as const,
              };
            }),
          ]),
        ];
        bodyBlocks.push(await buildWordTableXml({ id: 'key_p2', rows, hasBorders: true }));
      } else if (sk === 'III' && secQs.length > 0) {
        bodyBlocks.push(paragraph(textRun('Bảng đáp án Phần III (Trả lời ngắn)', true), { before: 120, keepNext: true }));
        const rows: ExamTableData['rows'] = [
          [{ text: 'Câu', align: 'center', bgFill: 'EEF2FF' }, ...secQs.map((q, i) => ({ text: String(q.originalNumber ?? i + 1), align: 'center' as const, bgFill: 'EEF2FF' }))],
          [{ text: 'Đáp số', align: 'center' }, ...secQs.map((q) => ({ text: q.correctAnswer ?? '—', align: 'center' as const }))],
        ];
        bodyBlocks.push(await buildWordTableXml({ id: 'key_p3', rows, hasBorders: true }));
      }
    }

    // Detailed Solutions & Essay Grading Rubrics (including solution-only figures!)
    bodyBlocks.push(
      paragraph(`<w:r>${HEADING_RPR}<w:t xml:space="preserve">HƯỚNG DẪN GIẢI CHI TIẾT</w:t></w:r>`, {
        before: 180,
        after: 80,
        keepNext: true,
      }),
    );

    for (const sk of orderedSections) {
      const secQs = questions.filter((q) => inferSec(q) === sk);
      for (let i = 0; i < secQs.length; i++) {
        const q = secQs[i];
        const qHeading = `Phần ${sk}. ${q.labelPrefix || (sk === 'IV' ? 'Bài' : 'Câu')} ${q.originalNumber ?? i + 1} (${q.points} điểm). `;
        let ansLead = '';
        if (q.type === 'mcq' && q.correctAnswer) ansLead = `Chọn ${q.correctAnswer}. `;
        else if (q.type === 'true_false' && q.subItems) {
          ansLead =
            q.subItems
              .map((s) => `${s.key}) ${s.correct === true ? 'Đúng' : s.correct === false ? 'Sai' : '?'}.`)
              .join('  ') + '\n';
        } else if (q.type === 'short_answer' && q.correctAnswer) {
          ansLead = `Đáp số: ${q.correctAnswer}.\n`;
        }

        const solBody = `${ansLead}${q.solution || q.gradingRubric || '(Chưa có lời giải chi tiết)'}`.trim();
        const solParas = await buildRichParagraphs(solBody, { prefixBold: qHeading });
        bodyBlocks.push(...solParas);

        if (q.gradingRubric && q.solution && q.gradingRubric.trim() !== q.solution.trim()) {
          const rubParas = await buildRichParagraphs(q.gradingRubric, { prefixBold: 'Hướng dẫn chấm: ' });
          bodyBlocks.push(...rubParas);
        }
      }
    }
  }

  // Assemble OOXML document.xml
  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:document xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" ` +
    `xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ` +
    `xmlns:o="urn:schemas-microsoft-com:office:office" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" ` +
    `xmlns:v="urn:schemas-microsoft-com:vml" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>` +
    bodyBlocks.join('') +
    `<w:sectPr>` +
    `<w:pgSz w:w="11906" w:h="16838"/>` + // A4: 210mm x 297mm
    `<w:pgMar w:top="1020" w:right="1020" w:bottom="1020" w:left="1134" w:header="720" w:footer="720" w:gutter="0"/>` +
    `</w:sectPr></w:body></w:document>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults><w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>` +
    `<w:sz w:val="26"/><w:szCs w:val="26"/><w:lang w:val="vi-VN"/>` +
    `</w:rPr></w:rPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
    `</w:styles>`;

  const settingsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">` +
    `<m:mathPr><m:mathFont m:val="Cambria Math"/><m:brkBin m:val="before"/><m:brkBinSub m:val="--"/>` +
    `<m:smallFrac m:val="0"/><m:dispDef/><m:lMargin m:val="0"/><m:rMargin m:val="0"/>` +
    `<m:defJc m:val="centerGroup"/><m:wrapIndent m:val="1440"/><m:intLim m:val="subSup"/>` +
    `<m:naryLim m:val="undOvr"/></m:mathPr></w:settings>`;

  const fontTableXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:font w:name="Times New Roman"><w:family w:val="roman"/></w:font>` +
    `<w:font w:name="Cambria Math"><w:family w:val="roman"/></w:font>` +
    `</w:fonts>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
    `</Relationships>`;

  // Neutral metadata — NEVER leak teacher/admin personal name or answers into core.xml!
  const coreXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${escXml(isStudent ? examTitle : `${examTitle} (${options.variant})`)}</dc:title>` +
    `<dc:creator></dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>` +
    `</cp:coreProperties>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', assets.getContentTypesXml());
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('docProps/core.xml', coreXml);
  zip.file('word/document.xml', documentXml);
  zip.file('word/_rels/document.xml.rels', assets.getRelsXml());
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/settings.xml', settingsXml);
  zip.file('word/fontTable.xml', fontTableXml);
  assets.writeAssetsToZip(zip);

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  if (generateMathTypeOle) {
    if (failedOleCount > 0 && !options.allowDraftWithWarnings) {
      throw new Error(
        `Có ${failedOleCount} công thức không thể xuất thành đối tượng MathType OLE hợp lệ (${warnings[0] || 'lỗi biên dịch OLE/PNG'}). Đề vẫn được lưu trên ứng dụng; thầy có thể chủ động chọn Word Equation (OMML).`,
      );
    }
    if (generatedOleCount + preservedOleCount > 0) {
      const pkgCheck = await verifyDocxMathTypePackage(buffer);
      inventory.mathTypeOleGeneratedCount = generatedOleCount;
      inventory.mathTypeOlePreservedCount = preservedOleCount;
      inventory.mathTypeOleFailedCount = failedOleCount + (pkgCheck.totalOleObjects - pkgCheck.validOleObjects);
      inventory.mathTypeOleCount = pkgCheck.validOleObjects;
      if (!pkgCheck.ok) {
        warnings.push(...pkgCheck.errors.slice(0, 6));
        if (!options.allowDraftWithWarnings) {
          throw new Error(
            `Kiểm tra lại gói DOCX phát hiện ${pkgCheck.errors.length} đối tượng OLE không hợp lệ (${pkgCheck.errors[0]}). Không xác nhận xuất MathType thành công.`,
          );
        }
      }
    }
  }
  const suffix =
    options.variant === 'student'
      ? 'De_hoc_sinh'
      : options.variant === 'teacher'
        ? 'De_giao_vien'
        : 'Dap_an_va_HDC';
  const filename = `${sanitizeFilename(examTitle)}_${suffix}${examCode ? `_MaDe_${sanitizeFilename(examCode)}` : ''}.docx`;

  return { buffer, filename, inventory, warnings };
}
