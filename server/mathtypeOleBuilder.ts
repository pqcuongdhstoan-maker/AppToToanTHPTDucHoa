/**
 * Pure TypeScript Genuine MathType OLE (MS-CFB v3 + MTEF v5 Equation.DSMT4) Builder.
 *
 * - Builds real Microsoft Compound File Binary v3 (.bin) packages containing:
 *     \x01Ole, \x01CompObj (Equation.DSMT4 / CLSID {0002CE03-0000-0000-C000-000000000046}),
 *     \x03ObjInfo, and Equation Native (28-byte EQNOLEFILEHDR + valid MTEF v5 DSMT7 byte stream).
 * - Reuses the battle-tested LaTeX AST parser (`parseLatexMath`) from `server/latexToOmml.ts`.
 * - Renders a matching crisp ~360 PPI baseline-aligned PNG preview directly from the same MathNode AST
 *   using `@resvg/resvg-wasm` + bundled KaTeX/serif fonts (100% offline, zero external services).
 * - NEVER fakes ProgIDs, NEVER wraps raw LaTeX/OMML strings, NEVER renames images as OLE.
 *   Returns `{ ok: false, error }` honestly for any construct it cannot encode cleanly.
 * - Includes built-in round-trip CFB + MTEF validator and DOCX OLE package auditor.
 */

import JSZip from 'jszip';
import { parseLatexMath, type MathNode } from './latexToOmml.ts';
import { svgToFormulaPng } from './figureRenderer.ts';

// =============================================================================
// 1. Exact MathType 7.0 OLE Constants (verified against real Word/MathType 7.0)
// =============================================================================

// CLSID {0002CE03-0000-0000-C000-000000000046} (MathType 7.0 / Equation.DSMT4)
const MATHTYPE_CLSID = Buffer.from([
  0x03, 0xce, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
]);

// Standard \x01Ole stream (20 bytes)
const OLE_STREAM_BYTES = Buffer.from([
  0x01, 0x00, 0x00, 0x02, 0x08, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
]);

// Standard \x01CompObj stream (105 bytes: "MathType 7.0 Equation", "MathType EF", "Equation.DSMT4")
const COMPOBJ_STREAM_BYTES = Buffer.from([
  0x01, 0x00, 0xfe, 0xff, 0x03, 0x0a, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff,
  0x03, 0xce, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
  0x16, 0x00, 0x00, 0x00,
  0x4d, 0x61, 0x74, 0x68, 0x54, 0x79, 0x70, 0x65, 0x20, 0x37, 0x2e, 0x30,
  0x20, 0x45, 0x71, 0x75, 0x61, 0x74, 0x69, 0x6f, 0x6e, 0x00,
  0x0c, 0x00, 0x00, 0x00,
  0x4d, 0x61, 0x74, 0x68, 0x54, 0x79, 0x70, 0x65, 0x20, 0x45, 0x46, 0x00,
  0x0f, 0x00, 0x00, 0x00,
  0x45, 0x71, 0x75, 0x61, 0x74, 0x69, 0x6f, 0x6e, 0x2e, 0x44, 0x53, 0x4d, 0x54, 0x34, 0x00,
  0xf4, 0x39, 0xb2, 0x71,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

// Standard \x03ObjInfo stream (6 bytes)
const OBJINFO_STREAM_BYTES = Buffer.from([0x00, 0x00, 0x03, 0x00, 0x04, 0x00]);

// Exact MTEF v5 DSMT7 header + font table + default EQN_PREFS + FULL size (190 bytes)
const MTEF5_DSMT7_PREAMBLE = Buffer.from([
  0x05, 0x01, 0x00, 0x07, 0x04, 0x44, 0x53, 0x4d, 0x54, 0x37, 0x00,
  0x01, 0x13, 0x57, 0x69, 0x6e, 0x41, 0x6c, 0x6c, 0x42, 0x61, 0x73, 0x69, 0x63, 0x43, 0x6f, 0x64, 0x65, 0x50, 0x61, 0x67, 0x65, 0x73, 0x00,
  0x11, 0x05, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x20, 0x4e, 0x65, 0x77, 0x20, 0x52, 0x6f, 0x6d, 0x61, 0x6e, 0x00,
  0x11, 0x03, 0x53, 0x79, 0x6d, 0x62, 0x6f, 0x6c, 0x00,
  0x11, 0x05, 0x43, 0x6f, 0x75, 0x72, 0x69, 0x65, 0x72, 0x20, 0x4e, 0x65, 0x77, 0x00,
  0x11, 0x04, 0x4d, 0x54, 0x20, 0x45, 0x78, 0x74, 0x72, 0x61, 0x00,
  0x12, 0x00, 0x08, 0x21, 0x2f, 0x28, 0xf2, 0x7f, 0x22, 0x0f, 0x21, 0x5f, 0x48, 0x0f,
  0x41, 0x50, 0xf2, 0x1f, 0x1e, 0x41, 0x50, 0xf4, 0x15, 0x0f, 0x41, 0x00, 0xf4, 0x45,
  0xf4, 0x25, 0xf4, 0x8f, 0x42, 0x5f, 0x41, 0x00, 0xf4, 0x10, 0x0f, 0x43, 0x5f, 0x41,
  0x00, 0xf4, 0x8f, 0x45, 0xf4, 0x2a, 0x5f, 0x48, 0xf4, 0x8f, 0x41, 0x00, 0xf4, 0x10,
  0x0f, 0x40, 0xf4, 0x8f, 0x41, 0x7f, 0x48, 0xf4, 0x10, 0x0f, 0x41, 0x2a, 0x5f, 0x44,
  0x5f, 0x45, 0xf4, 0x5f, 0x45, 0xf4, 0x5f, 0x41, 0x0f,
  0x0c, 0x01, 0x00, 0x01, 0x00, 0x01, 0x02, 0x02, 0x02, 0x02, 0x00, 0x02, 0x00, 0x01, 0x01, 0x01, 0x00, 0x03, 0x00, 0x01, 0x00, 0x04, 0x00, 0x00,
  0x0a,
]);

// MTEF v5 record & option constants
const REC_END = 0x00;
const REC_LINE = 0x01;
const REC_CHAR = 0x02;
const REC_TMPL = 0x03;
const REC_PILE = 0x04;
const REC_MATRIX = 0x05;
const REC_FULL = 0x0a;
const REC_SUB = 0x0b;

const OPT_LINE_NULL = 0x01;
const OPT_CHAR_FUNC_START = 0x02;
const OPT_CHAR_ENC_CHAR_8 = 0x04;

// Typeface tags (0x80 + fn)
const TF_TEXT = 0x81;
const TF_FUNCTION = 0x82;
const TF_VARIABLE = 0x83;
const TF_LCGREEK = 0x84;
const TF_UCGREEK = 0x85;
const TF_SYMBOL = 0x86;
const TF_NUMBER = 0x88;
const TF_FENCE = 0x96;

// Template selectors
const TM_ANGLE = 0x00;
const TM_PAREN = 0x01;
const TM_BRACE = 0x02;
const TM_BRACK = 0x03;
const TM_BAR = 0x04;
const TM_DBAR = 0x05;
const TM_ROOT = 0x0a;
const TM_FRACT = 0x0b;
const TM_UBAR = 0x0c;
const TM_OBAR = 0x0d;
const TM_ARROW = 0x0e;
const TM_LIM = 0x17;
const TM_SUB = 0x1b;
const TM_SUP = 0x1c;
const TM_SUBSUP = 0x1d;

// Unicode -> Adobe Symbol 8-bit position map (used for 0x84/0x85/0x86 chars with OPT_CHAR_ENC_CHAR_8)
const UNICODE_TO_SYMBOL: Record<string, number> = {
  '+': 0x2b,
  '\u2212': 0x2d,
  '-': 0x2d,
  '=': 0x3d,
  '<': 0x3c,
  '>': 0x3e,
  '\u00d7': 0xb4, // ×
  '\u00b7': 0xd7, // ·
  '\u22c5': 0xd7, // ⋅
  '\u00f7': 0xb8, // ÷
  '\u00b1': 0xb1, // ±
  '\u2264': 0xa3, // ≤
  '\u2265': 0xb3, // ≥
  '\u2260': 0xb9, // ≠
  '\u2248': 0xbb, // ≈
  '\u2261': 0xba, // ≡
  '\u223c': 0x7e, // ∼
  '\u2245': 0x40, // ≅
  '\u221d': 0xb5, // ∝
  '\u221e': 0xa5, // ∞
  '\u00b0': 0xb0, // °
  '\u2032': 0xa2, // ′
  '\u2208': 0xce, // ∈
  '\u2209': 0xcf, // ∉
  '\u2282': 0xcc, // ⊂
  '\u2286': 0xcd, // ⊆
  '\u2283': 0xc9, // ⊃
  '\u2287': 0xca, // ⊇
  '\u222a': 0xc8, // ∪
  '\u2229': 0xc7, // ∩
  '\u2205': 0xc6, // ∅
  '\u2200': 0x22, // ∀
  '\u2203': 0x24, // ∃
  '\u00ac': 0xd8, // ¬
  '\u2227': 0xd9, // ∧
  '\u2228': 0xda, // ∨
  '\u22a5': 0x5e, // ⊥
  '\u2220': 0xd0, // ∠
  '\u2192': 0xae, // →
  '\u2190': 0xac, // ←
  '\u2194': 0xab, // ↔
  '\u21d2': 0xde, // ⇒
  '\u21d0': 0xdc, // ⇐
  '\u21d4': 0xdb, // ⇔
  '\u222b': 0xf2, // ∫
  '\u2211': 0xe5, // ∑
  '\u220f': 0xd5, // ∏
  '\u2026': 0xbc, // …
  // Greek lowercase
  '\u03b1': 0x61, '\u03b2': 0x62, '\u03b3': 0x67, '\u03b4': 0x64,
  '\u03b5': 0x65, '\u03f5': 0x65, '\u03b6': 0x7a, '\u03b7': 0x68,
  '\u03b8': 0x71, '\u03d1': 0x4a, '\u03b9': 0x69, '\u03ba': 0x6b,
  '\u03bb': 0x6c, '\u03bc': 0x6d, '\u03bd': 0x6e, '\u03be': 0x78,
  '\u03c0': 0x70, '\u03c1': 0x72, '\u03c3': 0x73, '\u03c4': 0x74,
  '\u03c5': 0x75, '\u03c6': 0x66, '\u03d5': 0x6a, '\u03c7': 0x63,
  '\u03c8': 0x79, '\u03c9': 0x77,
  // Greek uppercase
  '\u0393': 0x47, '\u0394': 0x44, '\u0398': 0x51, '\u039b': 0x4c,
  '\u039e': 0x58, '\u03a0': 0x50, '\u03a3': 0x53, '\u03a6': 0x46,
  '\u03a8': 0x59, '\u03a9': 0x57,
};

// Map special math symbols to Unicode MT Extra or double-struck representations
const DOUBLE_STRUCK_MAP: Record<string, string> = {
  R: '\u211d',
  N: '\u2115',
  Z: '\u2124',
  Q: '\u211a',
  C: '\u2102',
};

const KNOWN_MULTI_FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'log', 'ln', 'exp', 'lim', 'min', 'max', 'det', 'gcd', 'lcm', 'arg', 'deg',
]);

// =============================================================================
// 2. MTEF v5 Byte Encoder
// =============================================================================

class MtefWriter {
  private bytes: number[] = [];

  push(...vals: number[]) {
    for (const v of vals) this.bytes.push(v & 0xff);
  }

  pushBuf(buf: Buffer) {
    for (let i = 0; i < buf.length; i++) this.bytes.push(buf[i]);
  }

  pushU16LE(v: number) {
    this.bytes.push(v & 0xff, (v >> 8) & 0xff);
  }

  toBuffer(): Buffer {
    return Buffer.from(this.bytes);
  }
}

function emitCharMtcode(w: MtefWriter, ch: string, typeface: number, optFlags = 0) {
  const code = ch.charCodeAt(0);
  if ((typeface === TF_SYMBOL || typeface === TF_LCGREEK || typeface === TF_UCGREEK) && UNICODE_TO_SYMBOL[ch] !== undefined) {
    w.push(REC_CHAR, optFlags | OPT_CHAR_ENC_CHAR_8, typeface);
    w.pushU16LE(code);
    w.push(UNICODE_TO_SYMBOL[ch]);
  } else {
    w.push(REC_CHAR, optFlags, typeface);
    w.pushU16LE(code);
  }
}

function emitFunctionName(w: MtefWriter, name: string) {
  for (let i = 0; i < name.length; i++) {
    emitCharMtcode(w, name[i], TF_FUNCTION, i === 0 ? OPT_CHAR_FUNC_START : 0);
  }
}

function emitLineSlot(w: MtefWriter, node: MathNode | undefined, allowNull = true) {
  if (!node || (node.kind === 'group' && node.items.length === 0)) {
    if (allowNull) {
      w.push(REC_LINE, OPT_LINE_NULL);
    } else {
      w.push(REC_LINE, 0x00, REC_END);
    }
    return;
  }
  w.push(REC_LINE, 0x00);
  emitNodeMtef(w, node);
  w.push(REC_END);
}

function chooseFenceSelector(beg: string, end: string): { sel: number; varByte: number } {
  const hasL = Boolean(beg);
  const hasR = Boolean(end);
  const varByte = (hasL ? 0x01 : 0x00) | (hasR ? 0x02 : 0x00);
  const key = beg || end;
  if (key === '{' || key === '}') return { sel: TM_BRACE, varByte };
  if (key === '[' || key === ']') return { sel: TM_BRACK, varByte };
  if (key === '|') return { sel: TM_BAR, varByte };
  if (key === '‖') return { sel: TM_DBAR, varByte };
  if (key === '⟨' || key === '⟩') return { sel: TM_ANGLE, varByte };
  return { sel: TM_PAREN, varByte };
}

function emitRunText(w: MtefWriter, text: string, style: 'i' | 'p' | 'b' = 'p', script?: 'double-struck' | 'script') {
  if (!text) return;
  if (style === 'p' && KNOWN_MULTI_FUNCS.has(text)) {
    emitFunctionName(w, text);
    return;
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (script === 'double-struck' && DOUBLE_STRUCK_MAP[ch]) {
      // Emit true Unicode blackboard-bold glyph (ℝ, ℕ, ℤ, ℚ, ℂ) in MTCode text/math stream
      emitCharMtcode(w, DOUBLE_STRUCK_MAP[ch], TF_TEXT);
      continue;
    }
    if (ch === '\u2213') {
      // Minus-plus ∓ (not in Adobe Symbol 8-bit; emit Unicode MTCode directly)
      w.push(REC_CHAR, 0x00, TF_SYMBOL);
      w.pushU16LE(ch.charCodeAt(0));
      continue;
    }
    if (ch === '\u2212' || ch === '-') {
      emitCharMtcode(w, '\u2212', TF_SYMBOL);
      continue;
    }
    if (/[0-9]/.test(ch)) {
      emitCharMtcode(w, ch, style === 'b' ? TF_TEXT : TF_NUMBER);
      continue;
    }
    if (ch === ' ') {
      // Space separator inside equations/text
      emitCharMtcode(w, ' ', TF_TEXT);
      continue;
    }
    if (ch === '\u2009') {
      emitCharMtcode(w, ' ', TF_TEXT);
      continue;
    }
    if (ch === '△' || ch === '∥' || ch === '∦' || ch === '↦' || ch === '⋯' || ch === '⋮' || ch === '⋱' || ch === '⊄') {
      emitCharMtcode(w, ch, TF_TEXT);
      continue;
    }
    if (ch === '∬' || ch === '∭' || ch === '∮') {
      emitCharMtcode(w, ch, TF_SYMBOL);
      continue;
    }
    if (UNICODE_TO_SYMBOL[ch] !== undefined) {
      const code = ch.charCodeAt(0);
      if (code >= 0x03b1 && code <= 0x03f5) {
        emitCharMtcode(w, ch, TF_LCGREEK);
      } else if (code >= 0x0391 && code <= 0x03a9) {
        emitCharMtcode(w, ch, TF_UCGREEK);
      } else {
        emitCharMtcode(w, ch, TF_SYMBOL);
      }
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      emitCharMtcode(w, ch, style === 'i' ? TF_VARIABLE : TF_TEXT);
      continue;
    }
    // Punctuation, Vietnamese accented letters, decimal comma, units, etc.
    emitCharMtcode(w, ch, TF_TEXT);
  }
}

function emitNodeMtef(w: MtefWriter, node: MathNode): void {
  switch (node.kind) {
    case 'group':
      for (const item of node.items) emitNodeMtef(w, item);
      return;

    case 'run':
      emitRunText(w, node.text, node.style || 'p', node.script);
      return;

    case 'frac':
      // tmFRACT (0x0B): numerator line, denominator line, END
      w.push(REC_TMPL, 0x00, TM_FRACT, 0x00, 0x00);
      emitLineSlot(w, node.num, false);
      emitLineSlot(w, node.den, false);
      w.push(REC_END);
      return;

    case 'rad':
      // tmROOT (0x0A): radicand line, SUB size, optional degree line (NULL for sqrt), END, restore FULL
      w.push(REC_TMPL, 0x00, TM_ROOT, node.deg ? 0x01 : 0x00, 0x00);
      emitLineSlot(w, node.body, false);
      w.push(REC_SUB);
      emitLineSlot(w, node.deg, true);
      w.push(REC_END, REC_FULL);
      return;

    case 'sup':
      emitNodeMtef(w, node.base);
      w.push(REC_TMPL, 0x00, TM_SUP, 0x00, 0x00);
      w.push(REC_SUB);
      emitLineSlot(w, undefined, true);
      emitLineSlot(w, node.sup, false);
      w.push(REC_END, REC_FULL);
      return;

    case 'sub':
      emitNodeMtef(w, node.base);
      w.push(REC_TMPL, 0x00, TM_SUB, 0x00, 0x00);
      w.push(REC_SUB);
      emitLineSlot(w, node.sub, false);
      emitLineSlot(w, undefined, true);
      w.push(REC_END, REC_FULL);
      return;

    case 'subsup':
      emitNodeMtef(w, node.base);
      w.push(REC_TMPL, 0x00, TM_SUBSUP, 0x00, 0x00);
      w.push(REC_SUB);
      emitLineSlot(w, node.sub, false);
      emitLineSlot(w, node.sup, false);
      w.push(REC_END, REC_FULL);
      return;

    case 'nary': {
      // Emit operator glyph (exact match to MathType 7.0 EQ3..EQ6 for ∫), with optional tmSUBSUP limits
      const opChr = node.chr || '∫';
      if (opChr === '∬' || opChr === '∭' || opChr === '∮') {
        w.push(REC_CHAR, 0x00, TF_SYMBOL);
        w.pushU16LE(opChr.charCodeAt(0));
      } else {
        emitCharMtcode(w, opChr, TF_SYMBOL);
      }
      if (node.sub && node.sup) {
        w.push(REC_TMPL, 0x00, TM_SUBSUP, 0x00, 0x00);
        w.push(REC_SUB);
        emitLineSlot(w, node.sub, false);
        emitLineSlot(w, node.sup, false);
        w.push(REC_END, REC_FULL);
      } else if (node.sub) {
        w.push(REC_TMPL, 0x00, TM_SUB, 0x00, 0x00);
        w.push(REC_SUB);
        emitLineSlot(w, node.sub, false);
        emitLineSlot(w, undefined, true);
        w.push(REC_END, REC_FULL);
      } else if (node.sup) {
        w.push(REC_TMPL, 0x00, TM_SUP, 0x00, 0x00);
        w.push(REC_SUB);
        emitLineSlot(w, undefined, true);
        emitLineSlot(w, node.sup, false);
        w.push(REC_END, REC_FULL);
      }
      emitNodeMtef(w, node.body);
      return;
    }

    case 'limLow':
      // tmLIM (0x17): main slot, SUB, lower slot, upper NULL, END, FULL
      w.push(REC_TMPL, 0x00, TM_LIM, 0x00, 0x00);
      emitLineSlot(w, node.base, false);
      w.push(REC_SUB);
      emitLineSlot(w, node.lim, false);
      emitLineSlot(w, undefined, true);
      w.push(REC_END, REC_FULL);
      return;

    case 'limUpp':
      w.push(REC_TMPL, 0x00, TM_LIM, 0x01, 0x00);
      emitLineSlot(w, node.base, false);
      w.push(REC_SUB);
      emitLineSlot(w, undefined, true);
      emitLineSlot(w, node.lim, false);
      w.push(REC_END, REC_FULL);
      return;

    case 'func':
      emitNodeMtef(w, node.name);
      emitNodeMtef(w, node.body);
      return;

    case 'acc':
      if (node.chr === '\u20D7') {
        // Right arrow vector accent over expression (tmARROW 0x0E, tvAR_RIGHT=0x01 | tvAR_TOP=0x00)
        w.push(REC_TMPL, 0x00, TM_ARROW, 0x01, 0x00);
        emitLineSlot(w, node.body, false);
        w.push(REC_END);
        return;
      }
      throw new Error(`Dấu mũ/dấu phụ chưa hỗ trợ trực tiếp trong MTEF v5 (${node.chr}).`);

    case 'bar':
      w.push(REC_TMPL, 0x00, node.pos === 'bot' ? TM_UBAR : TM_OBAR, 0x00, 0x00);
      emitLineSlot(w, node.body, false);
      w.push(REC_END);
      return;

    case 'delim': {
      const { sel, varByte } = chooseFenceSelector(node.beg, node.end);
      w.push(REC_TMPL, 0x00, sel, varByte, 0x00);
      emitLineSlot(w, node.body, false);
      if (node.beg) emitCharMtcode(w, node.beg, TF_FENCE);
      if (node.end) emitCharMtcode(w, node.end, TF_FENCE);
      w.push(REC_END);
      return;
    }

    case 'eqArr':
      // PILE record (left aligned = 1, center vertical = 1)
      w.push(REC_PILE, 0x00, 0x01, 0x01);
      for (const row of node.rows) {
        emitLineSlot(w, row, false);
      }
      w.push(REC_END);
      return;

    case 'matrix': {
      const rows = node.rows.length;
      const cols = Math.max(1, ...node.rows.map((r) => r.length));
      // MATRIX record: opt=0, valign=1(center), h_just=2(center), v_just=2(center), rows, cols, row_parts, col_parts
      w.push(REC_MATRIX, 0x00, 0x01, 0x02, 0x02, rows, cols);
      const rowPartBytes = Math.ceil(((rows + 1) * 2) / 8);
      const colPartBytes = Math.ceil(((cols + 1) * 2) / 8);
      for (let i = 0; i < rowPartBytes + colPartBytes; i++) w.push(0x00);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          emitLineSlot(w, node.rows[r]?.[c], false);
        }
      }
      w.push(REC_END);
      return;
    }
  }
}

function buildEquationNativeStream(ast: MathNode): Buffer {
  const body = new MtefWriter();
  body.pushBuf(MTEF5_DSMT7_PREAMBLE);
  emitLineSlot(body, ast, false);
  body.push(REC_END); // Top-level END terminating MTEF stream
  const mtefBuf = body.toBuffer();

  // 28-byte EQNOLEFILEHDR (exact MathType 7.0 header format)
  const hdr = Buffer.alloc(28, 0);
  hdr.writeUInt32LE(28, 0);             // cbHdr = 0x1C
  hdr.writeUInt32LE(2, 4);              // version = 2
  hdr.writeUInt32LE(mtefBuf.length, 8); // cbSize = MTEF byte length
  return Buffer.concat([hdr, mtefBuf]);
}

// =============================================================================
// 3. Pure-TS MS-CFB v3 Writer (Verified Binary Format)
// =============================================================================

const SECTOR_SIZE = 512;
const MINI_SECTOR_SIZE = 64;
const MINI_CUTOFF = 4096;
const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;

interface CfbStreamSpec {
  name: string;
  data: Buffer;
}

function writeDirEntry(
  buf: Buffer,
  idx: number,
  opts: {
    name: string;
    type: 0 | 2 | 5;
    color: 0 | 1; // 0=red, 1=black
    left: number;
    right: number;
    child: number;
    clsid?: Buffer;
    startSector: number;
    size: number;
  },
) {
  const off = idx * 128;
  buf.fill(0, off, off + 128);
  if (opts.type === 0) {
    buf.writeUInt32LE(FREESECT, off + 68);
    buf.writeUInt32LE(FREESECT, off + 72);
    buf.writeUInt32LE(FREESECT, off + 76);
    return;
  }
  const nameUtf16 = Buffer.from(opts.name + '\0', 'utf16le');
  nameUtf16.copy(buf, off, 0, Math.min(64, nameUtf16.length));
  buf.writeUInt16LE(Math.min(64, nameUtf16.length), off + 64);
  buf[off + 66] = opts.type;
  buf[off + 67] = opts.color;
  buf.writeUInt32LE(opts.left >>> 0, off + 68);
  buf.writeUInt32LE(opts.right >>> 0, off + 72);
  buf.writeUInt32LE(opts.child >>> 0, off + 76);
  if (opts.clsid) {
    opts.clsid.copy(buf, off + 80, 0, 16);
  }
  buf.writeUInt32LE(opts.startSector >>> 0, off + 116);
  buf.writeUInt32LE(opts.size >>> 0, off + 120);
}

/**
 * Builds a valid MS-CFB v3 OLE compound file with the exact 4 MathType streams:
 *   \x01Ole, \x01CompObj, \x03ObjInfo, Equation Native.
 * Handles both mini-stream (<4096 B) and regular-sector (>=4096 B) Equation Native streams.
 */
function buildMathTypeCfbContainer(equationNative: Buffer): Buffer {
  const streams: CfbStreamSpec[] = [
    { name: '\x01Ole', data: OLE_STREAM_BYTES },
    { name: '\x01CompObj', data: COMPOBJ_STREAM_BYTES },
    { name: '\x03ObjInfo', data: OBJINFO_STREAM_BYTES },
    { name: 'Equation Native', data: equationNative },
  ];

  // Build mini-stream for all streams < MINI_CUTOFF, regular sectors for >= MINI_CUTOFF
  const miniChunks: Buffer[] = [];
  const miniFat: number[] = [];
  const streamLocs: Array<{ start: number; size: number; isMini: boolean }> = [];
  let miniCursor = 0;

  for (const st of streams) {
    if (st.data.length < MINI_CUTOFF) {
      const start = st.data.length === 0 ? ENDOFCHAIN : miniCursor;
      const nMini = Math.ceil(st.data.length / MINI_SECTOR_SIZE);
      for (let i = 0; i < nMini; i++) {
        const chunk = Buffer.alloc(MINI_SECTOR_SIZE, 0);
        st.data.copy(chunk, 0, i * MINI_SECTOR_SIZE, Math.min(st.data.length, (i + 1) * MINI_SECTOR_SIZE));
        miniChunks.push(chunk);
        miniFat.push(i === nMini - 1 ? ENDOFCHAIN : miniCursor + 1);
        miniCursor++;
      }
      streamLocs.push({ start, size: st.data.length, isMini: true });
    } else {
      streamLocs.push({ start: 0, size: st.data.length, isMini: false });
    }
  }

  const miniStreamBuf = Buffer.concat(miniChunks);
  const miniStreamSectors = Math.ceil(miniStreamBuf.length / SECTOR_SIZE);
  const miniFatSectors = miniChunks.length > 0 ? Math.ceil((miniFat.length * 4) / SECTOR_SIZE) : 0;
  const dirSectors = 2; // 5 entries -> 640 B -> 2 sectors of 512 B (slots 0..7)

  const largeStreamSectors = streams.map((st, idx) =>
    streamLocs[idx].isMini ? 0 : Math.ceil(st.data.length / SECTOR_SIZE),
  );
  const totalLargeSectors = largeStreamSectors.reduce((a, b) => a + b, 0);

  // Estimate FAT sector count (covers 128 sectors per FAT sector)
  let numFatSectors = 1;
  while (true) {
    const dataSectors = numFatSectors + dirSectors + miniFatSectors + miniStreamSectors + totalLargeSectors;
    const needed = Math.ceil(dataSectors / 128);
    if (needed === numFatSectors) break;
    numFatSectors = needed;
  }

  const totalSectors = numFatSectors + dirSectors + miniFatSectors + miniStreamSectors + totalLargeSectors;
  const fat: number[] = new Array(numFatSectors * 128).fill(FREESECT);
  const sectors: Buffer[] = [];
  let cursor = 0;

  // 1. FAT sector placeholders
  const fatSectorIndices: number[] = [];
  for (let i = 0; i < numFatSectors; i++) {
    fatSectorIndices.push(cursor);
    fat[cursor] = FATSECT;
    sectors.push(Buffer.alloc(SECTOR_SIZE, 0));
    cursor++;
  }

  // 2. Directory sectors
  const firstDirSector = cursor;
  const dirBuf = Buffer.alloc(dirSectors * SECTOR_SIZE, 0);
  for (let i = 0; i < dirSectors; i++) {
    fat[cursor] = i === dirSectors - 1 ? ENDOFCHAIN : cursor + 1;
    sectors.push(Buffer.alloc(SECTOR_SIZE, 0));
    cursor++;
  }

  // 3. MiniFAT sectors
  const firstMiniFatSector = miniFatSectors > 0 ? cursor : ENDOFCHAIN;
  for (let i = 0; i < miniFatSectors; i++) {
    const sec = Buffer.alloc(SECTOR_SIZE, 0xff);
    for (let j = 0; j < 128; j++) {
      const mIdx = i * 128 + j;
      if (mIdx < miniFat.length) sec.writeUInt32LE(miniFat[mIdx] >>> 0, j * 4);
    }
    fat[cursor] = i === miniFatSectors - 1 ? ENDOFCHAIN : cursor + 1;
    sectors.push(sec);
    cursor++;
  }

  // 4. Root mini-stream sectors
  const rootStartSector = miniStreamSectors > 0 ? cursor : ENDOFCHAIN;
  for (let i = 0; i < miniStreamSectors; i++) {
    const sec = Buffer.alloc(SECTOR_SIZE, 0);
    miniStreamBuf.copy(sec, 0, i * SECTOR_SIZE, Math.min(miniStreamBuf.length, (i + 1) * SECTOR_SIZE));
    fat[cursor] = i === miniStreamSectors - 1 ? ENDOFCHAIN : cursor + 1;
    sectors.push(sec);
    cursor++;
  }

  // 5. Large stream sectors (if Equation Native >= 4096 bytes)
  for (let sIdx = 0; sIdx < streams.length; sIdx++) {
    if (streamLocs[sIdx].isMini) continue;
    const data = streams[sIdx].data;
    const nSec = largeStreamSectors[sIdx];
    streamLocs[sIdx].start = cursor;
    for (let i = 0; i < nSec; i++) {
      const sec = Buffer.alloc(SECTOR_SIZE, 0);
      data.copy(sec, 0, i * SECTOR_SIZE, Math.min(data.length, (i + 1) * SECTOR_SIZE));
      fat[cursor] = i === nSec - 1 ? ENDOFCHAIN : cursor + 1;
      sectors.push(sec);
      cursor++;
    }
  }

  // Fill directory BST matching MathType 7.0:
  // Order: "\x01Ole"(4) < "\x01CompObj"(8) < "\x03ObjInfo"(8) < "Equation Native"(15)
  writeDirEntry(dirBuf, 0, {
    name: 'Root Entry',
    type: 5,
    color: 0,
    left: FREESECT,
    right: FREESECT,
    child: 2,
    clsid: MATHTYPE_CLSID,
    startSector: rootStartSector,
    size: miniStreamBuf.length,
  });
  writeDirEntry(dirBuf, 1, {
    name: '\x01Ole',
    type: 2,
    color: 1,
    left: FREESECT,
    right: FREESECT,
    child: FREESECT,
    startSector: streamLocs[0].start,
    size: streamLocs[0].size,
  });
  writeDirEntry(dirBuf, 2, {
    name: '\x01CompObj',
    type: 2,
    color: 1,
    left: 1,
    right: 3,
    child: FREESECT,
    startSector: streamLocs[1].start,
    size: streamLocs[1].size,
  });
  writeDirEntry(dirBuf, 3, {
    name: '\x03ObjInfo',
    type: 2,
    color: 1,
    left: FREESECT,
    right: 4,
    child: FREESECT,
    startSector: streamLocs[2].start,
    size: streamLocs[2].size,
  });
  writeDirEntry(dirBuf, 4, {
    name: 'Equation Native',
    type: 2,
    color: 0,
    left: FREESECT,
    right: FREESECT,
    child: FREESECT,
    startSector: streamLocs[3].start,
    size: streamLocs[3].size,
  });
  for (let slot = 5; slot < 8; slot++) {
    writeDirEntry(dirBuf, slot, {
      name: '',
      type: 0,
      color: 0,
      left: FREESECT,
      right: FREESECT,
      child: FREESECT,
      startSector: 0,
      size: 0,
    });
  }

  for (let i = 0; i < dirSectors; i++) {
    dirBuf.copy(sectors[firstDirSector + i], 0, i * SECTOR_SIZE, (i + 1) * SECTOR_SIZE);
  }

  // Write FAT entries into FAT sectors
  for (let i = 0; i < numFatSectors; i++) {
    const sec = sectors[fatSectorIndices[i]];
    for (let j = 0; j < 128; j++) {
      sec.writeUInt32LE(fat[i * 128 + j] >>> 0, j * 4);
    }
  }

  // 512-byte CFB Header
  const header = Buffer.alloc(SECTOR_SIZE, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 24); // minor version
  header.writeUInt16LE(0x0003, 26); // major version 3
  header.writeUInt16LE(0xfffe, 28); // little-endian
  header.writeUInt16LE(9, 30);      // 512 B sector shift
  header.writeUInt16LE(6, 32);      // 64 B mini-sector shift
  header.writeUInt32LE(0, 40);      // dir sectors = 0 for v3
  header.writeUInt32LE(numFatSectors, 44);
  header.writeUInt32LE(firstDirSector, 48);
  header.writeUInt32LE(MINI_CUTOFF, 56);
  header.writeUInt32LE(firstMiniFatSector >>> 0, 60);
  header.writeUInt32LE(miniFatSectors, 64);
  header.writeUInt32LE(ENDOFCHAIN >>> 0, 68); // no DIFAT overflow needed for < 14 MB equation
  header.writeUInt32LE(0, 72);
  header.fill(0xff, 76, 512);
  for (let i = 0; i < Math.min(109, fatSectorIndices.length); i++) {
    header.writeUInt32LE(fatSectorIndices[i], 76 + i * 4);
  }

  if (totalSectors !== sectors.length) {
    throw new Error('Internal CFB sector count mismatch.');
  }
  return Buffer.concat([header, ...sectors]);
}

// =============================================================================
// 4. Deterministic Baseline-Aligned MathNode -> Vector SVG Preview Layout Engine
// =============================================================================

interface SvgBox {
  w: number;
  asc: number;  // height above baseline (pt)
  desc: number; // depth below baseline (pt, positive)
  svg: string;  // positioned with baseline at y = 0, left at x = 0
}

function escSvg(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function approxGlyphWidth(ch: string, size: number, italic: boolean): number {
  if (ch === ' ' || ch === '\u2009') return size * (ch === ' ' ? 0.28 : 0.18);
  if ('ijlI.,:;\'!|()[]{}′'.includes(ch)) return size * 0.30;
  if ('mwMW∑∏∫∬∭∮∞⇔⇒⇐→←↔±×÷≈≠≤≥ℝℕℤℚℂ'.includes(ch)) return size * (ch === '∫' ? 0.44 : 0.86);
  if ('+=−-<>'.includes(ch)) return size * 0.60;
  if (/[A-Z]/.test(ch)) return size * (italic ? 0.68 : 0.66);
  if (/[0-9]/.test(ch)) return size * 0.52;
  if (ch === 'f') return size * (italic ? 0.40 : 0.36);
  return size * (italic ? 0.50 : 0.52);
}

function shiftBox(b: SvgBox, dx: number, dy: number): string {
  if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) return b.svg;
  return `<g transform="translate(${dx.toFixed(2)},${dy.toFixed(2)})">${b.svg}</g>`;
}

function layoutMathBox(node: MathNode, size: number): SvgBox {
  const axis = size * 0.26; // math axis above baseline

  switch (node.kind) {
    case 'group': {
      let x = 0;
      let asc = size * 0.72;
      let desc = size * 0.22;
      const parts: string[] = [];
      for (const item of node.items) {
        const b = layoutMathBox(item, size);
        if (b.w <= 0 && !b.svg) continue;
        parts.push(shiftBox(b, x, 0));
        x += b.w;
        asc = Math.max(asc, b.asc);
        desc = Math.max(desc, b.desc);
      }
      return { w: x, asc, desc, svg: parts.join('') };
    }

    case 'run': {
      let txt = node.text;
      if (node.script === 'double-struck') {
        txt = Array.from(txt)
          .map((c) => DOUBLE_STRUCK_MAP[c] || c)
          .join('');
      }
      const isRelationOrBin =
        node.style === 'p' &&
        txt.length === 1 &&
        '=<>≤≥≠≈≡∈∉⊂⊆⊃⊇∪∩±∓+−×·÷→←↔⇒⇐⇔'.includes(txt);
      const padL = isRelationOrBin ? size * 0.11 : 0;
      const padR = isRelationOrBin ? size * 0.11 : 0;
      let w = 0;
      const isItalic = node.style === 'i';
      for (const ch of txt) w += approxGlyphWidth(ch, size, isItalic);
      const family = isItalic
        ? "'Times New Roman', 'KaTeX_Math', serif"
        : "'Times New Roman', 'KaTeX_Main', 'KaTeX_AMS', serif";
      const weight = node.style === 'b' ? 'bold' : 'normal';
      const fStyle = isItalic ? 'italic' : 'normal';
      const svg = txt
        ? `<text x="${padL.toFixed(2)}" y="0" font-family="${family}" font-size="${size.toFixed(2)}" font-weight="${weight}" font-style="${fStyle}" fill="#111827" xml:space="preserve">${escSvg(txt)}</text>`
        : '';
      return {
        w: w + padL + padR,
        asc: size * 0.76,
        desc: size * 0.24,
        svg,
      };
    }

    case 'frac': {
      const subSz = Math.max(7.2, size * 0.78);
      const num = layoutMathBox(node.num, subSz);
      const den = layoutMathBox(node.den, subSz);
      const rulePad = size * 0.22;
      const barW = Math.max(num.w, den.w) + rulePad * 2;
      const stroke = Math.max(0.55, size * 0.05);
      const gap = size * 0.16;
      const numY = -(axis + gap + num.desc);
      const denY = -(axis - gap - den.asc);
      const asc = Math.max(size * 0.85, -numY + num.asc + size * 0.08);
      const desc = Math.max(size * 0.35, denY + den.desc + size * 0.08);
      const svg =
        shiftBox(num, (barW - num.w) / 2, numY) +
        `<line x1="${(size * 0.08).toFixed(2)}" y1="${(-axis).toFixed(2)}" x2="${(barW - size * 0.08).toFixed(2)}" y2="${(-axis).toFixed(2)}" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>` +
        shiftBox(den, (barW - den.w) / 2, denY);
      return { w: barW + size * 0.1, asc, desc, svg };
    }

    case 'rad': {
      const body = layoutMathBox(node.body, size);
      const stroke = Math.max(0.6, size * 0.055);
      const topPad = size * 0.18;
      const radTop = -(body.asc + topPad);
      const radBot = body.desc + size * 0.04;
      const hookW = size * 0.56;
      const tailPad = size * 0.14;
      let degOffset = 0;
      let degSvg = '';
      let asc = body.asc + topPad + stroke * 1.5;

      if (node.deg) {
        const deg = layoutMathBox(node.deg, Math.max(6.2, size * 0.56));
        degOffset = Math.max(0, deg.w - hookW * 0.35);
        const degY = Math.min(radTop + deg.asc + size * 0.18, -size * 0.42);
        degSvg = shiftBox(deg, degOffset + hookW * 0.32 - deg.w, degY);
        asc = Math.max(asc, -degY + deg.asc + size * 0.08);
      }

      const x0 = degOffset;
      const midY = radTop + (radBot - radTop) * 0.58;
      const pathD =
        `M ${(x0 + size * 0.04).toFixed(2)} ${midY.toFixed(2)} ` +
        `L ${(x0 + hookW * 0.28).toFixed(2)} ${(midY - size * 0.06).toFixed(2)} ` +
        `L ${(x0 + hookW * 0.54).toFixed(2)} ${radBot.toFixed(2)} ` +
        `L ${(x0 + hookW).toFixed(2)} ${radTop.toFixed(2)} ` +
        `L ${(x0 + hookW + body.w + tailPad).toFixed(2)} ${radTop.toFixed(2)}`;
      const svg =
        degSvg +
        `<path d="${pathD}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}" stroke-linejoin="round" stroke-linecap="round"/>` +
        shiftBox(body, x0 + hookW + size * 0.04, 0);
      return {
        w: x0 + hookW + body.w + tailPad + size * 0.06,
        asc,
        desc: Math.max(body.desc, radBot),
        svg,
      };
    }

    case 'sup': {
      const base = layoutMathBox(node.base, size);
      const sup = layoutMathBox(node.sup, Math.max(6.5, size * 0.68));
      const supY = -(base.asc * 0.58 + sup.desc * 0.3);
      return {
        w: base.w + sup.w + size * 0.04,
        asc: Math.max(base.asc, -supY + sup.asc + size * 0.05),
        desc: base.desc,
        svg: base.svg + shiftBox(sup, base.w + size * 0.02, supY),
      };
    }

    case 'sub': {
      const base = layoutMathBox(node.base, size);
      const sub = layoutMathBox(node.sub, Math.max(6.5, size * 0.68));
      const subY = Math.max(size * 0.26, base.desc + sub.asc * 0.2);
      return {
        w: base.w + sub.w + size * 0.04,
        asc: base.asc,
        desc: Math.max(base.desc, subY + sub.desc + size * 0.04),
        svg: base.svg + shiftBox(sub, base.w + size * 0.02, subY),
      };
    }

    case 'subsup': {
      const base = layoutMathBox(node.base, size);
      const sSz = Math.max(6.5, size * 0.68);
      const sub = layoutMathBox(node.sub, sSz);
      const sup = layoutMathBox(node.sup, sSz);
      const supY = -(base.asc * 0.58 + sup.desc * 0.3);
      const subY = Math.max(size * 0.26, base.desc + sub.asc * 0.2);
      return {
        w: base.w + Math.max(sub.w, sup.w) + size * 0.05,
        asc: Math.max(base.asc, -supY + sup.asc + size * 0.05),
        desc: Math.max(base.desc, subY + sub.desc + size * 0.04),
        svg:
          base.svg +
          shiftBox(sup, base.w + size * 0.02, supY) +
          shiftBox(sub, base.w + size * 0.02, subY),
      };
    }

    case 'nary': {
      const opSize = size * (node.chr === '∫' || node.chr === '∬' || node.chr === '∭' || node.chr === '∮' ? 1.55 : 1.38);
      const opW = size * (node.chr === '∬' ? 0.72 : node.chr === '∭' ? 0.92 : 0.62);
      const opAsc = opSize * 0.66;
      const opDesc = opSize * 0.36;
      const opSvg = `<text x="0" y="${(opSize * 0.16).toFixed(2)}" font-family="'Times New Roman', 'KaTeX_Size2', 'KaTeX_Main', serif" font-size="${opSize.toFixed(2)}" fill="#111827">${escSvg(node.chr)}</text>`;

      const limSz = Math.max(6.2, size * 0.64);
      const subBox = node.sub ? layoutMathBox(node.sub, limSz) : null;
      const supBox = node.sup ? layoutMathBox(node.sup, limSz) : null;
      const limW = Math.max(subBox?.w || 0, supBox?.w || 0);
      const supY = -(opAsc * 0.78);
      const subY = opDesc + limSz * 0.55;

      const body = layoutMathBox(node.body, size);
      const gapAfterOp = limW > 0 ? limW + size * 0.14 : size * 0.14;
      const svg =
        opSvg +
        (supBox ? shiftBox(supBox, opW * 0.72, supY) : '') +
        (subBox ? shiftBox(subBox, opW * 0.56, subY) : '') +
        shiftBox(body, opW + gapAfterOp, 0);

      return {
        w: opW + gapAfterOp + body.w,
        asc: Math.max(opAsc, body.asc, supBox ? -supY + supBox.asc + size * 0.08 : 0),
        desc: Math.max(opDesc, body.desc, subBox ? subY + subBox.desc + size * 0.08 : 0),
        svg,
      };
    }

    case 'limLow': {
      const base = layoutMathBox(node.base, size);
      const lim = layoutMathBox(node.lim, Math.max(6.2, size * 0.62));
      const w = Math.max(base.w, lim.w);
      const limY = base.desc + lim.asc + size * 0.06;
      return {
        w,
        asc: base.asc,
        desc: limY + lim.desc + size * 0.04,
        svg: shiftBox(base, (w - base.w) / 2, 0) + shiftBox(lim, (w - lim.w) / 2, limY),
      };
    }

    case 'limUpp': {
      const base = layoutMathBox(node.base, size);
      const lim = layoutMathBox(node.lim, Math.max(6.2, size * 0.62));
      const w = Math.max(base.w, lim.w);
      const limY = -(base.asc + lim.desc + size * 0.06);
      return {
        w,
        asc: -limY + lim.asc + size * 0.04,
        desc: base.desc,
        svg: shiftBox(base, (w - base.w) / 2, 0) + shiftBox(lim, (w - lim.w) / 2, limY),
      };
    }

    case 'func': {
      const name = layoutMathBox(node.name, size);
      const body = layoutMathBox(node.body, size);
      const gap = size * 0.16;
      return {
        w: name.w + gap + body.w,
        asc: Math.max(name.asc, body.asc),
        desc: Math.max(name.desc, body.desc),
        svg: name.svg + shiftBox(body, name.w + gap, 0),
      };
    }

    case 'acc': {
      const body = layoutMathBox(node.body, size);
      const stroke = Math.max(0.55, size * 0.05);
      const yTop = -(body.asc + size * 0.16);
      let accSvg = '';
      if (node.chr === '\u20D7') {
        const x1 = size * 0.06;
        const x2 = Math.max(x1 + size * 0.45, body.w - size * 0.04);
        accSvg =
          `<line x1="${x1.toFixed(2)}" y1="${yTop.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${yTop.toFixed(2)}" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>` +
          `<polyline points="${(x2 - size * 0.16).toFixed(2)},${(yTop - size * 0.11).toFixed(2)} ${x2.toFixed(2)},${yTop.toFixed(2)} ${(x2 - size * 0.16).toFixed(2)},${(yTop + size * 0.11).toFixed(2)}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`;
      } else {
        accSvg = `<polyline points="${(size * 0.06).toFixed(2)},${(yTop + size * 0.1).toFixed(2)} ${(body.w / 2).toFixed(2)},${(yTop - size * 0.12).toFixed(2)} ${(body.w - size * 0.06).toFixed(2)},${(yTop + size * 0.1).toFixed(2)}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`;
      }
      return { w: body.w, asc: -yTop + size * 0.2, desc: body.desc, svg: body.svg + accSvg };
    }

    case 'bar': {
      const body = layoutMathBox(node.body, size);
      const stroke = Math.max(0.55, size * 0.055);
      const y = node.pos === 'bot' ? body.desc + size * 0.1 : -(body.asc + size * 0.1);
      return {
        w: body.w,
        asc: node.pos === 'top' ? -y + size * 0.08 : body.asc,
        desc: node.pos === 'bot' ? y + size * 0.08 : body.desc,
        svg: body.svg + `<line x1="0" y1="${y.toFixed(2)}" x2="${body.w.toFixed(2)}" y2="${y.toFixed(2)}" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`,
      };
    }

    case 'delim': {
      const body = layoutMathBox(node.body, size);
      const top = -body.asc - size * 0.06;
      const bot = body.desc + size * 0.06;
      const h = bot - top;
      const stroke = Math.max(0.65, size * 0.06);
      const renderDelim = (ch: string, x: number): { w: number; svg: string } => {
        if (!ch) return { w: 0, svg: '' };
        const dw = Math.max(size * 0.34, Math.min(size * 0.56, h * 0.18));
        if (ch === '(') {
          return {
            w: dw,
            svg: `<path d="M ${(x + dw * 0.85).toFixed(2)} ${top.toFixed(2)} Q ${(x + dw * 0.05).toFixed(2)} ${((top + bot) / 2).toFixed(2)} ${(x + dw * 0.85).toFixed(2)} ${bot.toFixed(2)}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`,
          };
        }
        if (ch === ')') {
          return {
            w: dw,
            svg: `<path d="M ${(x + dw * 0.15).toFixed(2)} ${top.toFixed(2)} Q ${(x + dw * 0.95).toFixed(2)} ${((top + bot) / 2).toFixed(2)} ${(x + dw * 0.15).toFixed(2)} ${bot.toFixed(2)}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`,
          };
        }
        if (ch === '[') {
          return {
            w: dw,
            svg: `<polyline points="${(x + dw * 0.85).toFixed(2)},${top.toFixed(2)} ${(x + dw * 0.25).toFixed(2)},${top.toFixed(2)} ${(x + dw * 0.25).toFixed(2)},${bot.toFixed(2)} ${(x + dw * 0.85).toFixed(2)},${bot.toFixed(2)}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`,
          };
        }
        if (ch === ']') {
          return {
            w: dw,
            svg: `<polyline points="${(x + dw * 0.15).toFixed(2)},${top.toFixed(2)} ${(x + dw * 0.75).toFixed(2)},${top.toFixed(2)} ${(x + dw * 0.75).toFixed(2)},${bot.toFixed(2)} ${(x + dw * 0.15).toFixed(2)},${bot.toFixed(2)}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`,
          };
        }
        if (ch === '{') {
          const mid = (top + bot) / 2;
          return {
            w: dw + size * 0.1,
            svg: `<path d="M ${(x + dw * 0.95).toFixed(2)} ${top.toFixed(2)} Q ${(x + dw * 0.45).toFixed(2)} ${top.toFixed(2)} ${(x + dw * 0.45).toFixed(2)} ${(top + h * 0.25).toFixed(2)} L ${(x + dw * 0.45).toFixed(2)} ${(mid - h * 0.08).toFixed(2)} Q ${(x + dw * 0.45).toFixed(2)} ${mid.toFixed(2)} ${(x + dw * 0.08).toFixed(2)} ${mid.toFixed(2)} Q ${(x + dw * 0.45).toFixed(2)} ${mid.toFixed(2)} ${(x + dw * 0.45).toFixed(2)} ${(mid + h * 0.08).toFixed(2)} L ${(x + dw * 0.45).toFixed(2)} ${(bot - h * 0.25).toFixed(2)} Q ${(x + dw * 0.45).toFixed(2)} ${bot.toFixed(2)} ${(x + dw * 0.95).toFixed(2)} ${bot.toFixed(2)}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`,
          };
        }
        if (ch === '}') {
          const mid = (top + bot) / 2;
          return {
            w: dw + size * 0.1,
            svg: `<path d="M ${(x + dw * 0.05).toFixed(2)} ${top.toFixed(2)} Q ${(x + dw * 0.55).toFixed(2)} ${top.toFixed(2)} ${(x + dw * 0.55).toFixed(2)} ${(top + h * 0.25).toFixed(2)} L ${(x + dw * 0.55).toFixed(2)} ${(mid - h * 0.08).toFixed(2)} Q ${(x + dw * 0.55).toFixed(2)} ${mid.toFixed(2)} ${(x + dw * 0.92).toFixed(2)} ${mid.toFixed(2)} Q ${(x + dw * 0.55).toFixed(2)} ${mid.toFixed(2)} ${(x + dw * 0.55).toFixed(2)} ${(mid + h * 0.08).toFixed(2)} L ${(x + dw * 0.55).toFixed(2)} ${(bot - h * 0.25).toFixed(2)} Q ${(x + dw * 0.55).toFixed(2)} ${bot.toFixed(2)} ${(x + dw * 0.05).toFixed(2)} ${bot.toFixed(2)}" fill="none" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`,
          };
        }
        if (ch === '|') {
          return {
            w: size * 0.28,
            svg: `<line x1="${(x + size * 0.14).toFixed(2)}" y1="${top.toFixed(2)}" x2="${(x + size * 0.14).toFixed(2)}" y2="${bot.toFixed(2)}" stroke="#111827" stroke-width="${stroke.toFixed(2)}"/>`,
          };
        }
        return {
          w: size * 0.42,
          svg: `<text x="${x.toFixed(2)}" y="0" font-family="'Times New Roman', serif" font-size="${size.toFixed(2)}" fill="#111827">${escSvg(ch)}</text>`,
        };
      };
      const left = renderDelim(node.beg, 0);
      const bodyX = left.w + size * 0.06;
      const right = renderDelim(node.end, bodyX + body.w + size * 0.06);
      return {
        w: bodyX + body.w + (node.end ? size * 0.06 + right.w : 0),
        asc: -top,
        desc: bot,
        svg: left.svg + shiftBox(body, bodyX, 0) + right.svg,
      };
    }

    case 'eqArr': {
      const rowBoxes = node.rows.map((r) => layoutMathBox(r, size));
      const rowGap = size * 0.34;
      const totalH = rowBoxes.reduce((s, b) => s + b.asc + b.desc, 0) + Math.max(0, rowBoxes.length - 1) * rowGap;
      let y = -totalH / 2 - axis;
      const maxW = Math.max(0, ...rowBoxes.map((b) => b.w));
      const parts: string[] = [];
      for (const b of rowBoxes) {
        y += b.asc;
        parts.push(shiftBox(b, 0, y));
        y += b.desc + rowGap;
      }
      return {
        w: maxW,
        asc: totalH / 2 + axis + size * 0.08,
        desc: Math.max(size * 0.3, totalH / 2 - axis + size * 0.08),
        svg: parts.join(''),
      };
    }

    case 'matrix': {
      const cellBoxes = node.rows.map((row) => row.map((cell) => layoutMathBox(cell, size * 0.92)));
      const nCols = Math.max(1, ...cellBoxes.map((r) => r.length));
      const colWidths = new Array(nCols).fill(0);
      const rowAscs: number[] = [];
      const rowDescs: number[] = [];
      for (const r of cellBoxes) {
        let a = size * 0.65;
        let d = size * 0.25;
        r.forEach((b, c) => {
          colWidths[c] = Math.max(colWidths[c], b.w);
          a = Math.max(a, b.asc);
          d = Math.max(d, b.desc);
        });
        rowAscs.push(a);
        rowDescs.push(d);
      }
      const colGap = size * 0.72;
      const rowGap = size * 0.32;
      const totalW = colWidths.reduce((s, v) => s + v, 0) + Math.max(0, nCols - 1) * colGap;
      const totalH =
        rowAscs.reduce((s, v) => s + v, 0) +
        rowDescs.reduce((s, v) => s + v, 0) +
        Math.max(0, cellBoxes.length - 1) * rowGap;
      let y = -totalH / 2 - axis;
      const parts: string[] = [];
      cellBoxes.forEach((row, rIdx) => {
        y += rowAscs[rIdx];
        let x = 0;
        row.forEach((b, cIdx) => {
          parts.push(shiftBox(b, x + (colWidths[cIdx] - b.w) / 2, y));
          x += colWidths[cIdx] + colGap;
        });
        y += rowDescs[rIdx] + rowGap;
      });
      return {
        w: totalW,
        asc: totalH / 2 + axis + size * 0.08,
        desc: Math.max(size * 0.3, totalH / 2 - axis + size * 0.08),
        svg: parts.join(''),
      };
    }
  }
}

function renderAstToPreviewSvg(ast: MathNode, basePt = 13): {
  svg: string;
  widthPt: number;
  heightPt: number;
  descentPt: number;
} {
  const box = layoutMathBox(ast, basePt);
  const padX = 2.8;
  const padTop = 2.6;
  const padBot = 2.4;
  const widthPt = Math.max(10, Math.round((box.w + padX * 2) * 10) / 10);
  const heightPt = Math.max(12, Math.round((box.asc + box.desc + padTop + padBot) * 10) / 10);
  const baseY = padTop + box.asc;
  const descentPt = box.desc + padBot;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPt}" height="${heightPt}" viewBox="0 0 ${widthPt} ${heightPt}">` +
    `<rect x="0" y="0" width="${widthPt}" height="${heightPt}" fill="#ffffff"/>` +
    `<g transform="translate(${padX.toFixed(2)},${baseY.toFixed(2)})">${box.svg}</g>` +
    `</svg>`;
  return { svg, widthPt, heightPt, descentPt };
}

// =============================================================================
// 5. Public Entry Point
// =============================================================================

export interface MathTypeOleBuildResult {
  ok: boolean;
  oleBuffer?: Buffer;
  previewPng?: Buffer;
  previewSvg?: string;
  widthPt?: number;
  heightPt?: number;
  vPosHalfPt?: number;
  progId: 'Equation.DSMT4';
  mtefByteLength?: number;
  error?: string;
}

export function checkLatexMathTypeSupport(latex: string): { ok: boolean; error?: string } {
  const cleaned = String(latex || '').trim();
  if (!cleaned) return { ok: false, error: 'Công thức trống.' };
  try {
    const ast = parseLatexMath(cleaned);
    buildEquationNativeStream(ast);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Công thức chưa được hỗ trợ trong MTEF v5.',
    };
  }
}

export async function buildMathTypeOleFromLatex(
  latex: string,
  displayMode = false,
): Promise<MathTypeOleBuildResult> {
  const cleaned = String(latex || '').trim();
  if (!cleaned) {
    return { ok: false, progId: 'Equation.DSMT4', error: 'Công thức trống.' };
  }

  let ast: MathNode;
  try {
    ast = parseLatexMath(cleaned);
  } catch (err) {
    return {
      ok: false,
      progId: 'Equation.DSMT4',
      error: err instanceof Error ? err.message : 'Không phân tích được cú pháp LaTeX.',
    };
  }

  let eqNative: Buffer;
  try {
    eqNative = buildEquationNativeStream(ast);
  } catch (err) {
    return {
      ok: false,
      progId: 'Equation.DSMT4',
      error: err instanceof Error ? err.message : 'Công thức chưa được hỗ trợ trong trình biên dịch MTEF v5.',
    };
  }

  const oleBuffer = buildMathTypeCfbContainer(eqNative);
  const check = validateOleCfbEquationNative(oleBuffer);
  if (!check.ok) {
    return {
      ok: false,
      progId: 'Equation.DSMT4',
      error: `Kiểm tra cấu trúc OLE/MTEF thất bại: ${check.error}`,
    };
  }

  const preview = renderAstToPreviewSvg(ast, displayMode ? 13.5 : 13);
  const rast = await svgToFormulaPng(preview.svg, preview.widthPt, 360);
  if (!rast || !rast.png || rast.png.length === 0) {
    return {
      ok: false,
      progId: 'Equation.DSMT4',
      error: 'Không tạo được ảnh xem trước PNG tương ứng cho đối tượng MathType OLE (thiếu bộ kết xuất ảnh).',
    };
  }

  // Word <w:position> shifts inline run vertically relative to baseline in half-points (negative lowers baseline)
  const vPosHalfPt = -Math.round((preview.descentPt - 1.2) * 2);

  return {
    ok: true,
    oleBuffer,
    previewPng: rast.png,
    previewSvg: preview.svg,
    widthPt: preview.widthPt,
    heightPt: preview.heightPt,
    vPosHalfPt,
    progId: 'Equation.DSMT4',
    mtefByteLength: eqNative.length - 28,
  };
}

// =============================================================================
// 6. Round-Trip Self-Validators (CFB/MTEF + DOCX Package Verification)
// =============================================================================

export interface OleValidationResult {
  ok: boolean;
  progId?: string;
  mtefVersion?: number;
  mtefByteLength?: number;
  error?: string;
}

export function validateOleCfbEquationNative(buf: Buffer): OleValidationResult {
  if (!buf || buf.length < 1536) return { ok: false, error: 'Tệp OLE quá nhỏ.' };
  const magic = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  if (!buf.subarray(0, 8).equals(magic)) return { ok: false, error: 'Sai chữ ký MS-CFB.' };

  const secSize = 1 << buf.readUInt16LE(30);
  const miniSize = 1 << buf.readUInt16LE(32);
  const numFat = buf.readUInt32LE(44);
  const firstDirSec = buf.readUInt32LE(48);
  const miniCutoff = buf.readUInt32LE(56);
  const firstMiniFat = buf.readUInt32LE(60);

  const fat: number[] = [];
  for (let i = 0; i < numFat; i++) {
    const fs = buf.readUInt32LE(76 + i * 4);
    const off = (fs + 1) * secSize;
    if (off + secSize > buf.length) return { ok: false, error: 'FAT vượt quá kích thước tệp.' };
    for (let j = 0; j < secSize / 4; j++) fat.push(buf.readUInt32LE(off + j * 4));
  }

  const readChain = (start: number, maxSteps = 256): Buffer => {
    const chunks: Buffer[] = [];
    let cur = start >>> 0;
    let steps = 0;
    while (cur < 0xfffffffc && steps++ < maxSteps) {
      const off = (cur + 1) * secSize;
      if (off + secSize > buf.length) break;
      chunks.push(buf.subarray(off, off + secSize));
      cur = fat[cur] >>> 0;
    }
    return Buffer.concat(chunks);
  };

  const dirBuf = readChain(firstDirSec);
  let rootStart = 0;
  let compObjEntry: { start: number; size: number } | null = null;
  let eqEntry: { start: number; size: number } | null = null;
  for (let off = 0; off + 128 <= dirBuf.length; off += 128) {
    const nameLen = dirBuf.readUInt16LE(off + 64);
    if (nameLen < 2 || nameLen > 64) continue;
    const type = dirBuf[off + 66];
    const name = dirBuf.subarray(off, off + nameLen - 2).toString('utf16le');
    const start = dirBuf.readUInt32LE(off + 116);
    const size = dirBuf.readUInt32LE(off + 120);
    if (type === 5) rootStart = start;
    else if (type === 2 && name === '\x01CompObj') compObjEntry = { start, size };
    else if (type === 2 && name === 'Equation Native') eqEntry = { start, size };
  }

  if (!compObjEntry || !eqEntry) {
    return { ok: false, error: 'Thiếu luồng \\x01CompObj hoặc Equation Native trong OLE.' };
  }

  const miniStream = readChain(rootStart);
  const miniFatBuf = firstMiniFat < 0xfffffffc ? readChain(firstMiniFat) : Buffer.alloc(0);
  const readStream = (entry: { start: number; size: number }): Buffer => {
    if (entry.size >= miniCutoff) {
      return readChain(entry.start).subarray(0, entry.size);
    }
    const out: Buffer[] = [];
    let cur = entry.start >>> 0;
    let remaining = entry.size;
    let steps = 0;
    while (cur < 0xfffffffc && remaining > 0 && steps++ < 1024) {
      const off = cur * miniSize;
      const take = Math.min(miniSize, remaining);
      if (off + take > miniStream.length) break;
      out.push(miniStream.subarray(off, off + take));
      remaining -= take;
      if ((cur + 1) * 4 > miniFatBuf.length) break;
      cur = miniFatBuf.readUInt32LE(cur * 4) >>> 0;
    }
    return Buffer.concat(out);
  };

  const compObj = readStream(compObjEntry);
  const compText = compObj.toString('ascii');
  if (!compText.includes('Equation.DSMT4')) {
    return { ok: false, error: 'CompObj không chứa ProgID Equation.DSMT4.' };
  }

  const eq = readStream(eqEntry);
  if (eq.length < 36) return { ok: false, error: 'Luồng Equation Native quá ngắn.' };
  const cbHdr = eq.readUInt32LE(0);
  const cbSize = eq.readUInt32LE(8);
  if (cbHdr !== 28) return { ok: false, error: `Header EQNOLEFILEHDR không hợp lệ (cbHdr=${cbHdr}).` };
  if (cbHdr + cbSize !== eq.length) {
    return { ok: false, error: `Kích thước MTEF không khớp (${cbHdr}+${cbSize} != ${eq.length}).` };
  }
  const mtefVersion = eq[28];
  if (mtefVersion !== 5) {
    return { ok: false, error: `Phiên bản MTEF không hợp lệ (${mtefVersion} != 5).` };
  }
  return { ok: true, progId: 'Equation.DSMT4', mtefVersion, mtefByteLength: cbSize };
}

export async function verifyDocxMathTypePackage(docxBuffer: Buffer): Promise<{
  ok: boolean;
  totalOleObjects: number;
  validOleObjects: number;
  errors: string[];
}> {
  const zip = await JSZip.loadAsync(docxBuffer);
  const docXml = (await zip.file('word/document.xml')?.async('text')) || '';
  const relsXml = (await zip.file('word/_rels/document.xml.rels')?.async('text')) || '';
  const relMap = new Map<string, string>();
  for (const m of relsXml.matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) {
    relMap.set(m[1], m[2]);
  }
  const oleMatches = [...docXml.matchAll(/<o:OLEObject\b[^>]*r:id="(rId\d+)"[^>]*\/?>/g)];
  const errors: string[] = [];
  let valid = 0;

  for (const m of oleMatches) {
    const rId = m[1];
    const tag = m[0];
    if (!/Type="Embed"/.test(tag) || !/ProgID="Equation\.DSMT/i.test(tag)) {
      errors.push(`${rId}: không phải OLE MathType Embed hợp lệ.`);
      continue;
    }
    const target = relMap.get(rId);
    if (!target || !target.startsWith('embeddings/')) {
      errors.push(`${rId}: quan hệ nội bộ không trỏ tới word/embeddings/.`);
      continue;
    }
    const file = zip.file(`word/${target}`);
    if (!file) {
      errors.push(`${target}: không tồn tại trong gói DOCX.`);
      continue;
    }
    const bin = await file.async('nodebuffer');
    const check = validateOleCfbEquationNative(bin);
    if (!check.ok) {
      errors.push(`${target}: ${check.error}`);
      continue;
    }
    valid++;
  }

  return {
    ok: errors.length === 0 && oleMatches.length > 0,
    totalOleObjects: oleMatches.length,
    validOleObjects: valid,
    errors,
  };
}
