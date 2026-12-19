/**
 * Pure TypeScript WMF & EMF to SVG converter (zero native binaries, Vercel Serverless safe).
 * Faithfully translates source Windows GDI vector/text/DIB records into SVG without AI or redrawing.
 */

export interface MetafileConversionResult {
  ok: boolean;
  svg: string;
  width: number;
  height: number;
  extractedText: string;
  warning?: string;
}

// Complete Adobe Symbol font encoding (Windows-1252 byte -> Unicode)
const SYMBOL_TO_UNICODE: Record<number, string> = {
  0x20: ' ', 0x21: '!', 0x22: '\u2200', 0x23: '#', 0x24: '\u2203', 0x25: '%', 0x26: '&', 0x27: '\u220B',
  0x28: '(', 0x29: ')', 0x2A: '\u2217', 0x2B: '+', 0x2C: ',', 0x2D: '\u2212', 0x2E: '.', 0x2F: '/',
  0x30: '0', 0x31: '1', 0x32: '2', 0x33: '3', 0x34: '4', 0x35: '5', 0x36: '6', 0x37: '7',
  0x38: '8', 0x39: '9', 0x3A: ':', 0x3B: ';', 0x3C: '<', 0x3D: '=', 0x3E: '>', 0x3F: '?',
  0x40: '\u2245', 0x41: '\u0391', 0x42: '\u0392', 0x43: '\u03A7', 0x44: '\u0394', 0x45: '\u0395', 0x46: '\u03A6', 0x47: '\u0393',
  0x48: '\u0397', 0x49: '\u0399', 0x4A: '\u03D1', 0x4B: '\u039A', 0x4C: '\u039B', 0x4D: '\u039C', 0x4E: '\u039D', 0x4F: '\u039F',
  0x50: '\u03A0', 0x51: '\u0398', 0x52: '\u03A1', 0x53: '\u03A3', 0x54: '\u03A4', 0x55: '\u03A5', 0x56: '\u03C2', 0x57: '\u03A9',
  0x58: '\u039E', 0x59: '\u03A8', 0x5A: '\u0396', 0x5B: '[', 0x5C: '\u2234', 0x5D: ']', 0x5E: '\u22A5', 0x5F: '_',
  0x60: '\uF8E5', 0x61: '\u03B1', 0x62: '\u03B2', 0x63: '\u03C7', 0x64: '\u03B4', 0x65: '\u03B5', 0x66: '\u03C6', 0x67: '\u03B3',
  0x68: '\u03B7', 0x69: '\u03B9', 0x6A: '\u03D5', 0x6B: '\u03BA', 0x6C: '\u03BB', 0x6D: '\u03BC', 0x6E: '\u03BD', 0x6F: '\u03BF',
  0x70: '\u03C0', 0x71: '\u03B8', 0x72: '\u03C1', 0x73: '\u03C3', 0x74: '\u03C4', 0x75: '\u03C5', 0x76: '\u03D6', 0x77: '\u03C9',
  0x78: '\u03BE', 0x79: '\u03C8', 0x7A: '\u03B6', 0x7B: '{', 0x7C: '|', 0x7D: '}', 0x7E: '\u223C',
  0xA0: '\u20AC', 0xA1: '\u03D2', 0xA2: '\u2032', 0xA3: '\u2264', 0xA4: '\u2044', 0xA5: '\u221E', 0xA6: '\u0192', 0xA7: '\u2663',
  0xA8: '\u2666', 0xA9: '\u2665', 0xAA: '\u2660', 0xAB: '\u2194', 0xAC: '\u2190', 0xAD: '\u2191', 0xAE: '\u2192', 0xAF: '\u2193',
  0xB0: '\u00B0', 0xB1: '\u00B1', 0xB2: '\u2033', 0xB3: '\u2265', 0xB4: '\u00D7', 0xB5: '\u221D', 0xB6: '\u2202', 0xB7: '\u2022',
  0xB8: '\u00F7', 0xB9: '\u2260', 0xBA: '\u2261', 0xBB: '\u2248', 0xBC: '\u2026', 0xBD: '\u23D0', 0xBE: '\u23AF', 0xBF: '\u21B5',
  0xC0: '\u2135', 0xC1: '\u2111', 0xC2: '\u211C', 0xC3: '\u2118', 0xC4: '\u2297', 0xC5: '\u2295', 0xC6: '\u2205', 0xC7: '\u2229',
  0xC8: '\u222A', 0xC9: '\u2283', 0xCA: '\u2287', 0xCB: '\u2284', 0xCC: '\u2282', 0xCD: '\u2286', 0xCE: '\u2208', 0xCF: '\u2209',
  0xD0: '\u2220', 0xD1: '\u2207', 0xD2: '\u00AE', 0xD3: '\u00A9', 0xD4: '\u2122', 0xD5: '\u220F', 0xD6: '\u221A', 0xD7: '\u22C5',
  0xD8: '\u00AC', 0xD9: '\u2227', 0xDA: '\u2228', 0xDB: '\u21D4', 0xDC: '\u21D0', 0xDD: '\u21D1', 0xDE: '\u21D2', 0xDF: '\u21D3',
  0xE0: '\u25CA', 0xE1: '\u2329', 0xE2: '\u00AE', 0xE3: '\u00A9', 0xE4: '\u2122', 0xE5: '\u2211',
  0xE6: '\u239B', 0xE7: '\u239C', 0xE8: '\u239D', 0xE9: '\u23A1', 0xEA: '\u23A2', 0xEB: '\u23A3',
  0xEC: '\u23A7', 0xED: '\u23A8', 0xEE: '\u23A9', 0xEF: '\u23AA',
  0xF1: '\u232A', 0xF2: '\u222B', 0xF3: '\u2320', 0xF4: '\u23AE', 0xF5: '\u2321',
  0xF6: '\u239E', 0xF7: '\u239F', 0xF8: '\u23A0', 0xF9: '\u23A4', 0xFA: '\u23A5', 0xFB: '\u23A6',
  0xFC: '\u23AB', 0xFD: '\u23AC', 0xFE: '\u23AD',
};

// MathType MT Extra font encoding (common bytes -> Unicode)
const MT_EXTRA_TO_UNICODE: Record<number, string> = {
  0x21: '\u211D', // blackboard R variant
  0x23: '\u2259',
  0x24: '\u2225', // parallel
  0x28: '\u2322', // frown
  0x29: '\u2323', // smile
  0x2F: '\u2216',
  0x31: '\u2115', // N
  0x32: '\u2124', // Z
  0x33: '\u211A', // Q
  0x34: '\u211D', // R
  0x35: '\u2102', // C
  0x3C: '\u226A',
  0x3E: '\u226B',
  0x43: '\u2218', // ring
  0x49: '\u2229',
  0x4A: '\u222A',
  0x4B: '\u22EF', // mid dots
  0x4C: '\u2026', // low dots
  0x4D: '\u22EE', // vdots
  0x4E: '\u22F0', // utdots
  0x4F: '\u22F1', // dtdots
  0x50: '\u22B2',
  0x51: '\u22B3',
  0x52: '\u25B3', // triangle
  0x53: '\u25A1', // square
  0x54: '\u2220', // angle
  0x55: '\u2221', // measured angle
  0x56: '\u2222', // spherical angle
  0x61: '\u2192', // arrow accent
  0x62: '\u2190',
  0x63: '\u2194',
  0x64: '\u20D7',
  0x66: '\u23DC', // overparen
  0x67: '\u23DD', // underparen
  0x68: '\u210F', // hbar
  0x6C: '\u2113', // ell
  0x70: '\u2225', // parallel
  0x71: '\u2226', // not parallel
  0x72: '\u223C',
  0x73: '\u2243',
  0x74: '\u2245',
  0x75: '\u2248',
  0x7B: '\u23DE',
  0x7D: '\u23DF',
  0xA1: '\u211D', // ℝ (confirmed via MTEF U+211D in MathType 6/7 MT Extra!)
  0xA2: '\u2115', // ℕ
  0xA3: '\u2124', // ℤ
  0xA4: '\u211A', // ℚ
  0xA5: '\u2102', // ℂ
};

const WIN1252_HIGH: Record<number, string> = {
  0x80: '\u20AC', 0x82: '\u201A', 0x83: '\u0192', 0x84: '\u201E', 0x85: '\u2026',
  0x86: '\u2020', 0x87: '\u2021', 0x88: '\u02C6', 0x89: '\u2030', 0x8A: '\u0160',
  0x8B: '\u2039', 0x8C: '\u0152', 0x8E: '\u017D', 0x91: '\u2018', 0x92: '\u2019',
  0x93: '\u201C', 0x94: '\u201D', 0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014',
  0x98: '\u02DC', 0x99: '\u2122', 0x9A: '\u0161', 0x9B: '\u203A', 0x9C: '\u0153',
  0x9E: '\u017E', 0x9F: '\u0178',
};

function decodeByte(byte: number, fontName: string): string {
  const lower = fontName.toLowerCase();
  if (lower === 'symbol' || lower.startsWith('symbol')) {
    return SYMBOL_TO_UNICODE[byte] ?? (byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '');
  }
  if (lower.includes('mt extra') || lower === 'mtextra') {
    return MT_EXTRA_TO_UNICODE[byte] ?? SYMBOL_TO_UNICODE[byte] ?? (byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '');
  }
  if (byte >= 0x80 && byte <= 0x9f && WIN1252_HIGH[byte]) {
    return WIN1252_HIGH[byte];
  }
  return String.fromCharCode(byte);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function colorRefToHex(colorRef: number): string {
  const r = colorRef & 0xff;
  const g = (colorRef >> 8) & 0xff;
  const b = (colorRef >> 16) & 0xff;
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 100) / 100);
}

/**
 * Renders Symbol font extensible bracket pieces (0xE6..0xEE, 0xF6..0xFE) as crisp SVG vector paths
 * so tall parentheses/brackets/braces render seamlessly across every OS and mobile browser without font gaps.
 */
function renderSymbolExtensiblePiece(
  byte: number,
  x: number,
  baselineY: number,
  fontSize: number,
  fill: string,
): string | null {
  // In Windows GDI Symbol font, baseline is ~0.82*fontSize below cell top, and extensible pieces span ~1.05*fontSize vertically.
  const h = fontSize;
  const top = baselineY - h * 0.86;
  const bot = baselineY + h * 0.22;
  const mid = (top + bot) / 2;
  const w = h * 0.34;
  const sw = Math.max(h * 0.055, 1);

  switch (byte) {
    case 0xE6: // ⎛ LEFT PAREN UPPER HOOK
      return `<path d="M ${fmt(x + w * 0.92)} ${fmt(top)} Q ${fmt(x + w * 0.25)} ${fmt(top + h * 0.14)} ${fmt(x + w * 0.25)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}" stroke-linecap="round"/>`;
    case 0xE7: // ⎜ LEFT PAREN EXTENSION
      return `<line x1="${fmt(x + w * 0.25)}" y1="${fmt(top)}" x2="${fmt(x + w * 0.25)}" y2="${fmt(bot)}" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xE8: // ⎝ LEFT PAREN LOWER HOOK
      return `<path d="M ${fmt(x + w * 0.25)} ${fmt(top)} Q ${fmt(x + w * 0.25)} ${fmt(bot - h * 0.14)} ${fmt(x + w * 0.92)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}" stroke-linecap="round"/>`;
    case 0xF6: // ⎞ RIGHT PAREN UPPER HOOK
      return `<path d="M ${fmt(x + w * 0.08)} ${fmt(top)} Q ${fmt(x + w * 0.75)} ${fmt(top + h * 0.14)} ${fmt(x + w * 0.75)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}" stroke-linecap="round"/>`;
    case 0xF7: // ⎟ RIGHT PAREN EXTENSION
      return `<line x1="${fmt(x + w * 0.75)}" y1="${fmt(top)}" x2="${fmt(x + w * 0.75)}" y2="${fmt(bot)}" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xF8: // ⎠ RIGHT PAREN LOWER HOOK
      return `<path d="M ${fmt(x + w * 0.75)} ${fmt(top)} Q ${fmt(x + w * 0.75)} ${fmt(bot - h * 0.14)} ${fmt(x + w * 0.08)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}" stroke-linecap="round"/>`;
    case 0xE9: // ⎡ LEFT SQUARE BRACKET UPPER CORNER
      return `<path d="M ${fmt(x + w * 0.92)} ${fmt(top)} L ${fmt(x + w * 0.25)} ${fmt(top)} L ${fmt(x + w * 0.25)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xEA: // ⎢ LEFT SQUARE BRACKET EXTENSION
      return `<line x1="${fmt(x + w * 0.25)}" y1="${fmt(top)}" x2="${fmt(x + w * 0.25)}" y2="${fmt(bot)}" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xEB: // ⎣ LEFT SQUARE BRACKET LOWER CORNER
      return `<path d="M ${fmt(x + w * 0.25)} ${fmt(top)} L ${fmt(x + w * 0.25)} ${fmt(bot)} L ${fmt(x + w * 0.92)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xF9: // ⎤ RIGHT SQUARE BRACKET UPPER CORNER
      return `<path d="M ${fmt(x + w * 0.08)} ${fmt(top)} L ${fmt(x + w * 0.75)} ${fmt(top)} L ${fmt(x + w * 0.75)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xFA: // ⎥ RIGHT SQUARE BRACKET EXTENSION
      return `<line x1="${fmt(x + w * 0.75)}" y1="${fmt(top)}" x2="${fmt(x + w * 0.75)}" y2="${fmt(bot)}" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xFB: // ⎦ RIGHT SQUARE BRACKET LOWER CORNER
      return `<path d="M ${fmt(x + w * 0.75)} ${fmt(top)} L ${fmt(x + w * 0.75)} ${fmt(bot)} L ${fmt(x + w * 0.08)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xEC: // ⎧ LEFT CURLY BRACKET UPPER HOOK
      return `<path d="M ${fmt(x + w * 0.95)} ${fmt(top)} Q ${fmt(x + w * 0.45)} ${fmt(top)} ${fmt(x + w * 0.45)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xED: // ⎨ LEFT CURLY BRACKET MIDDLE PIECE
      return `<path d="M ${fmt(x + w * 0.45)} ${fmt(top)} Q ${fmt(x + w * 0.45)} ${fmt(mid)} ${fmt(x + w * 0.05)} ${fmt(mid)} Q ${fmt(x + w * 0.45)} ${fmt(mid)} ${fmt(x + w * 0.45)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xEE: // ⎩ LEFT CURLY BRACKET LOWER HOOK
      return `<path d="M ${fmt(x + w * 0.45)} ${fmt(top)} Q ${fmt(x + w * 0.45)} ${fmt(bot)} ${fmt(x + w * 0.95)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xEF: // ⎪ CURLY BRACKET EXTENSION
      return `<line x1="${fmt(x + w * 0.45)}" y1="${fmt(top)}" x2="${fmt(x + w * 0.45)}" y2="${fmt(bot)}" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xFC: // ⎫ RIGHT CURLY BRACKET UPPER HOOK
      return `<path d="M ${fmt(x + w * 0.05)} ${fmt(top)} Q ${fmt(x + w * 0.55)} ${fmt(top)} ${fmt(x + w * 0.55)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xFD: // ⎬ RIGHT CURLY BRACKET MIDDLE PIECE
      return `<path d="M ${fmt(x + w * 0.55)} ${fmt(top)} Q ${fmt(x + w * 0.55)} ${fmt(mid)} ${fmt(x + w * 0.95)} ${fmt(mid)} Q ${fmt(x + w * 0.55)} ${fmt(mid)} ${fmt(x + w * 0.55)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    case 0xFE: // ⎭ RIGHT CURLY BRACKET LOWER HOOK
      return `<path d="M ${fmt(x + w * 0.55)} ${fmt(top)} Q ${fmt(x + w * 0.55)} ${fmt(bot)} ${fmt(x + w * 0.05)} ${fmt(bot)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw)}"/>`;
    default:
      return null;
  }
}

function mapFontFamily(face: string): string {
  const f = face.trim().toLowerCase();
  if (f === 'symbol' || f.includes('mt extra') || f === 'mtextra') {
    return '"Times New Roman", "STIX Two Math", "Cambria Math", "Liberation Serif", "DejaVu Serif", serif';
  }
  if (f.includes('times') || f.includes('cambria') || f.includes('georgia') || f.includes('euclid')) {
    return '"Times New Roman", "Liberation Serif", "Noto Serif", "STIX Two Math", Georgia, serif';
  }
  if (f.includes('courier') || f.includes('consolas')) {
    return '"Courier New", monospace';
  }
  if (f.includes('arial') || f.includes('calibri') || f.includes('helvetica') || f.includes('tahoma') || f.includes('segoe')) {
    return 'Arial, "Liberation Sans", "Noto Sans", sans-serif';
  }
  return `"${escapeXml(face)}", "Times New Roman", "STIX Two Math", serif`;
}

function dibToBmpDataUrl(dibBytes: Buffer): string | null {
  if (dibBytes.length < 40) return null;
  const headerSize = dibBytes.readUInt32LE(0);
  if (headerSize < 40) return null;
  const bitCount = dibBytes.readUInt16LE(14);
  let clrUsed = dibBytes.readUInt32LE(32);
  if (clrUsed === 0 && bitCount <= 8) {
    clrUsed = 1 << bitCount;
  }
  const paletteBytes = bitCount <= 8 ? clrUsed * 4 : 0;
  const pixelOffset = 14 + headerSize + paletteBytes;
  const bmp = Buffer.alloc(14 + dibBytes.length);
  bmp.write('BM', 0, 'ascii');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(0, 6);
  bmp.writeUInt32LE(pixelOffset, 10);
  dibBytes.copy(bmp, 14);
  return `data:image/bmp;base64,${bmp.toString('base64')}`;
}

interface GdiPen {
  type: 'pen';
  style: number;
  width: number;
  color: string;
  dashArray?: string;
}

interface GdiBrush {
  type: 'brush';
  style: number; // 0 = solid, 1 = hollow/null
  color: string;
}

interface GdiFont {
  type: 'font';
  height: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  escapement: number; // tenths of a degree
  face: string;
}

type GdiObj = GdiPen | GdiBrush | GdiFont | null;

function penDashArray(style: number, width: number): string | undefined {
  const baseStyle = style & 0x0f;
  const u = Math.max(width, 1);
  if (baseStyle === 1) return `${fmt(u * 4)},${fmt(u * 2)}`; // PS_DASH
  if (baseStyle === 2) return `${fmt(u)},${fmt(u * 2)}`; // PS_DOT
  if (baseStyle === 3) return `${fmt(u * 4)},${fmt(u * 2)},${fmt(u)},${fmt(u * 2)}`; // PS_DASHDOT
  if (baseStyle === 4) return `${fmt(u * 4)},${fmt(u * 2)},${fmt(u)},${fmt(u * 2)},${fmt(u)},${fmt(u * 2)}`; // PS_DASHDOTDOT
  return undefined;
}

/**
 * Converts a Windows Metafile (.wmf) buffer (including Aldus Placeable MathType previews) to SVG.
 */
export function wmfToSvg(buf: Buffer): MetafileConversionResult {
  try {
    if (!buf || buf.length < 24) {
      return { ok: false, svg: '', width: 0, height: 0, extractedText: '', warning: 'Tệp WMF quá ngắn hoặc hỏng.' };
    }

    let pos = 0;
    let placeableW = 0;
    let placeableH = 0;
    let inch = 96;

    // Aldus Placeable Header (0x9AC6CDD7)
    if (buf[0] === 0xd7 && buf[1] === 0xcd && buf[2] === 0xc6 && buf[3] === 0x9a) {
      const left = buf.readInt16LE(6);
      const top = buf.readInt16LE(8);
      const right = buf.readInt16LE(10);
      const bottom = buf.readInt16LE(12);
      inch = buf.readUInt16LE(14) || 96;
      placeableW = Math.abs(right - left);
      placeableH = Math.abs(bottom - top);
      pos = 22;
    }

    if (pos + 18 > buf.length) {
      return { ok: false, svg: '', width: 0, height: 0, extractedText: '', warning: 'Header WMF không hợp lệ.' };
    }

    const mtHeaderSize = buf.readUInt16LE(pos + 2);
    pos += mtHeaderSize * 2;

    let winOrgX = 0;
    let winOrgY = 0;
    let winExtX = placeableW || 1000;
    let winExtY = placeableH || 500;
    let hasWinExt = false;

    let cpX = 0;
    let cpY = 0;
    let textAlign = 0;
    let textColor = '#000000';
    let bkColor = '#ffffff';
    let bkMode = 1; // 1 = TRANSPARENT, 2 = OPAQUE
    let polyFillRule: 'evenodd' | 'nonzero' = 'evenodd';

    const defaultPen: GdiPen = { type: 'pen', style: 0, width: 1, color: '#000000' };
    const defaultBrush: GdiBrush = { type: 'brush', style: 1, color: '#ffffff' };
    const defaultFont: GdiFont = { type: 'font', height: 200, weight: 400, italic: false, underline: false, escapement: 0, face: 'Times New Roman' };

    let curPen: GdiPen = defaultPen;
    let curBrush: GdiBrush = defaultBrush;
    let curFont: GdiFont = defaultFont;

    const objs: GdiObj[] = [];
    const dcStack: Array<{
      winOrgX: number; winOrgY: number; winExtX: number; winExtY: number;
      cpX: number; cpY: number; textAlign: number; textColor: string; bkColor: string; bkMode: number;
      curPen: GdiPen; curBrush: GdiBrush; curFont: GdiFont;
    }> = [];

    const addObj = (o: GdiObj) => {
      const idx = objs.findIndex((x) => x === null);
      if (idx >= 0) objs[idx] = o;
      else objs.push(o);
    };

    const elements: string[] = [];
    const textChunks: string[] = [];

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const trackPt = (x: number, y: number) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };

    const strokeAttrs = () => {
      if ((curPen.style & 0x0f) === 5) return 'stroke="none"'; // PS_NULL
      const sw = curPen.width > 0 ? curPen.width : Math.max(Math.abs(winExtY) * 0.015, 1);
      const dash = curPen.dashArray ? ` stroke-dasharray="${curPen.dashArray}"` : '';
      return `stroke="${curPen.color}" stroke-width="${fmt(sw)}" stroke-linecap="butt" stroke-linejoin="miter"${dash}`;
    };

    const fillAttrs = () => {
      if (curBrush.style === 1) return 'fill="none"';
      return `fill="${curBrush.color}"`;
    };

    const emitText = (
      baseX: number,
      baseY: number,
      bytes: Buffer,
      dxs: number[] | null,
    ) => {
      if (bytes.length === 0) return;
      const useCp = (textAlign & 0x01) !== 0;
      const x0 = useCp ? cpX : baseX;
      const y0 = useCp ? cpY : baseY;
      const fontSize = Math.max(Math.abs(curFont.height) || 16, 1);
      const fontFace = curFont.face || 'Times New Roman';
      const isSymbol = fontFace.toLowerCase() === 'symbol' || fontFace.toLowerCase().startsWith('symbol');
      const family = mapFontFamily(fontFace);
      const weight = curFont.weight >= 600 ? 'bold' : 'normal';
      const style = curFont.italic ? 'italic' : 'normal';

      const hAlign = textAlign & 0x06;
      const anchor = hAlign === 0x06 ? 'middle' : hAlign === 0x02 ? 'end' : 'start';
      const vAlign = textAlign & 0x18;
      // TA_BASELINE=0x18, TA_BOTTOM=0x08, TA_TOP=0x00
      let drawY = y0;
      if (vAlign === 0x00) {
        drawY = y0 + fontSize * 0.82;
      } else if (vAlign === 0x08) {
        drawY = y0 - fontSize * 0.15;
      }

      const decodedAll: string[] = [];
      for (let i = 0; i < bytes.length; i++) {
        decodedAll.push(decodeByte(bytes[i], fontFace));
      }
      const chunkStr = decodedAll.join('');
      if (chunkStr.trim()) textChunks.push(chunkStr);

      // If Symbol extensible piece or explicit Dx array exists with multiple characters, render per-char at exact X!
      const hasExtensible = isSymbol && Array.from(bytes).some((b) => renderSymbolExtensiblePiece(b, 0, 0, 10, '#000') !== null);
      if ((dxs && dxs.length === bytes.length && bytes.length > 1) || hasExtensible) {
        let curX = x0;
        for (let i = 0; i < bytes.length; i++) {
          const b = bytes[i];
          const ch = decodedAll[i];
          const adv = dxs && i < dxs.length ? dxs[i] : fontSize * 0.55;
          if (isSymbol) {
            const pathSvg = renderSymbolExtensiblePiece(b, curX, drawY, fontSize, textColor);
            if (pathSvg) {
              elements.push(pathSvg);
              trackPt(curX, drawY - fontSize);
              trackPt(curX + fontSize * 0.4, drawY + fontSize * 0.25);
              curX += adv;
              continue;
            }
          }
          if (ch) {
            const rot = curFont.escapement ? ` transform="rotate(${fmt(-curFont.escapement / 10)} ${fmt(curX)} ${fmt(drawY)})"` : '';
            elements.push(
              `<text x="${fmt(curX)}" y="${fmt(drawY)}" font-family='${family}' font-size="${fmt(fontSize)}" font-weight="${weight}" font-style="${style}" fill="${textColor}" text-anchor="${anchor}"${rot}>${escapeXml(ch)}</text>`,
            );
            trackPt(curX, drawY - fontSize * 0.85);
            trackPt(curX + Math.max(adv, fontSize * 0.5), drawY + fontSize * 0.25);
          }
          curX += adv;
        }
        if (useCp) cpX = curX;
      } else {
        const rot = curFont.escapement ? ` transform="rotate(${fmt(-curFont.escapement / 10)} ${fmt(x0)} ${fmt(drawY)})"` : '';
        const textLen = dxs && dxs.length > 0 ? dxs.reduce((a, b) => a + b, 0) : fontSize * 0.55 * bytes.length;
        elements.push(
          `<text x="${fmt(x0)}" y="${fmt(drawY)}" font-family='${family}' font-size="${fmt(fontSize)}" font-weight="${weight}" font-style="${style}" fill="${textColor}" text-anchor="${anchor}"${rot}>${escapeXml(chunkStr)}</text>`,
        );
        trackPt(x0, drawY - fontSize * 0.85);
        trackPt(x0 + Math.max(textLen, fontSize * 0.5), drawY + fontSize * 0.25);
        if (useCp) cpX = x0 + textLen;
      }
    };

    let guard = 0;
    while (pos + 6 <= buf.length && guard < 100000) {
      guard++;
      const sizeWords = buf.readUInt32LE(pos);
      const fn = buf.readUInt16LE(pos + 4);
      if (sizeWords < 3 || fn === 0x0000) break;
      const recEnd = Math.min(buf.length, pos + sizeWords * 2);

      switch (fn) {
        case 0x001E: // META_SAVEDC
          dcStack.push({ winOrgX, winOrgY, winExtX, winExtY, cpX, cpY, textAlign, textColor, bkColor, bkMode, curPen, curBrush, curFont });
          break;
        case 0x0127: { // META_RESTOREDC
          const saved = dcStack.pop();
          if (saved) {
            ({ winOrgX, winOrgY, winExtX, winExtY, cpX, cpY, textAlign, textColor, bkColor, bkMode, curPen, curBrush, curFont } = saved);
          }
          break;
        }
        case 0x0102: // META_SETBKMODE
          if (pos + 8 <= recEnd) bkMode = buf.readUInt16LE(pos + 6);
          break;
        case 0x0106: // META_SETPOLYFILLMODE
          if (pos + 8 <= recEnd) polyFillRule = buf.readUInt16LE(pos + 6) === 2 ? 'nonzero' : 'evenodd';
          break;
        case 0x012E: // META_SETTEXTALIGN
          if (pos + 8 <= recEnd) textAlign = buf.readUInt16LE(pos + 6);
          break;
        case 0x0201: // META_SETBKCOLOR
          if (pos + 10 <= recEnd) bkColor = colorRefToHex(buf.readUInt32LE(pos + 6));
          break;
        case 0x0209: // META_SETTEXTCOLOR
          if (pos + 10 <= recEnd) textColor = colorRefToHex(buf.readUInt32LE(pos + 6));
          break;
        case 0x020B: // META_SETWINDOWORG
          if (pos + 10 <= recEnd) {
            winOrgY = buf.readInt16LE(pos + 6);
            winOrgX = buf.readInt16LE(pos + 8);
          }
          break;
        case 0x020C: // META_SETWINDOWEXT
          if (pos + 10 <= recEnd) {
            winExtY = buf.readInt16LE(pos + 6);
            winExtX = buf.readInt16LE(pos + 8);
            hasWinExt = true;
          }
          break;
        case 0x0412: // META_SCALEWINDOWEXT
          if (pos + 14 <= recEnd) {
            const yDenom = buf.readInt16LE(pos + 6) || 1;
            const yNum = buf.readInt16LE(pos + 8) || 1;
            const xDenom = buf.readInt16LE(pos + 10) || 1;
            const xNum = buf.readInt16LE(pos + 12) || 1;
            winExtY = (winExtY * yNum) / yDenom;
            winExtX = (winExtX * xNum) / xDenom;
          }
          break;
        case 0x0214: // META_MOVETO
          if (pos + 10 <= recEnd) {
            cpY = buf.readInt16LE(pos + 6);
            cpX = buf.readInt16LE(pos + 8);
          }
          break;
        case 0x0213: // META_LINETO
          if (pos + 10 <= recEnd) {
            const y = buf.readInt16LE(pos + 6);
            const x = buf.readInt16LE(pos + 8);
            elements.push(`<line x1="${fmt(cpX)}" y1="${fmt(cpY)}" x2="${fmt(x)}" y2="${fmt(y)}" ${strokeAttrs()}/>`);
            trackPt(cpX, cpY);
            trackPt(x, y);
            cpX = x;
            cpY = y;
          }
          break;
        case 0x02FA: // META_CREATEPENINDIRECT
          if (pos + 16 <= recEnd) {
            const style = buf.readUInt16LE(pos + 6);
            const width = Math.abs(buf.readInt16LE(pos + 8));
            const color = colorRefToHex(buf.readUInt32LE(pos + 12));
            addObj({ type: 'pen', style, width, color, dashArray: penDashArray(style, width || 1) });
          } else {
            addObj(defaultPen);
          }
          break;
        case 0x02FC: // META_CREATEBRUSHINDIRECT
          if (pos + 12 <= recEnd) {
            const style = buf.readUInt16LE(pos + 6);
            const color = colorRefToHex(buf.readUInt32LE(pos + 8));
            addObj({ type: 'brush', style, color });
          } else {
            addObj(defaultBrush);
          }
          break;
        case 0x02FB: // META_CREATEFONTINDIRECT
          if (pos + 24 <= recEnd) {
            const height = buf.readInt16LE(pos + 6);
            const escapement = buf.readInt16LE(pos + 10);
            const weight = buf.readInt16LE(pos + 14);
            const italic = buf[pos + 16] !== 0;
            const underline = buf[pos + 17] !== 0;
            const rawFace = buf.subarray(pos + 24, Math.min(recEnd, pos + 56));
            const z = rawFace.indexOf(0);
            const face = (z >= 0 ? rawFace.subarray(0, z) : rawFace).toString('latin1').trim() || 'Times New Roman';
            addObj({ type: 'font', height, weight, italic, underline, escapement, face });
          } else {
            addObj(defaultFont);
          }
          break;
        case 0x012D: // META_SELECTOBJECT
          if (pos + 8 <= recEnd) {
            const idx = buf.readUInt16LE(pos + 6);
            const obj = objs[idx];
            if (obj) {
              if (obj.type === 'pen') curPen = obj;
              else if (obj.type === 'brush') curBrush = obj;
              else if (obj.type === 'font') curFont = obj;
            }
          }
          break;
        case 0x01F0: // META_DELETEOBJECT
          if (pos + 8 <= recEnd) {
            const idx = buf.readUInt16LE(pos + 6);
            if (idx < objs.length) objs[idx] = null;
          }
          break;
        case 0x0324: // META_POLYGON
        case 0x0325: // META_POLYLINE
          if (pos + 8 <= recEnd) {
            const n = buf.readInt16LE(pos + 6);
            const pts: string[] = [];
            for (let i = 0; i < n && pos + 12 + i * 4 <= recEnd; i++) {
              const px = buf.readInt16LE(pos + 8 + i * 4);
              const py = buf.readInt16LE(pos + 10 + i * 4);
              pts.push(`${fmt(px)},${fmt(py)}`);
              trackPt(px, py);
            }
            if (pts.length >= 2) {
              if (fn === 0x0324) {
                elements.push(`<polygon points="${pts.join(' ')}" ${fillAttrs()} fill-rule="${polyFillRule}" ${strokeAttrs()}/>`);
              } else {
                elements.push(`<polyline points="${pts.join(' ')}" fill="none" ${strokeAttrs()}/>`);
              }
            }
          }
          break;
        case 0x0538: // META_POLYPOLYGON
          if (pos + 8 <= recEnd) {
            const nPolys = buf.readUInt16LE(pos + 6);
            const counts: number[] = [];
            let off = pos + 8;
            for (let p = 0; p < nPolys && off + 2 <= recEnd; p++) {
              counts.push(buf.readUInt16LE(off));
              off += 2;
            }
            const dParts: string[] = [];
            for (const cnt of counts) {
              for (let i = 0; i < cnt && off + 4 <= recEnd; i++) {
                const px = buf.readInt16LE(off);
                const py = buf.readInt16LE(off + 2);
                off += 4;
                dParts.push(`${i === 0 ? 'M' : 'L'} ${fmt(px)} ${fmt(py)}`);
                trackPt(px, py);
              }
              if (cnt > 0) dParts.push('Z');
            }
            if (dParts.length > 0) {
              elements.push(`<path d="${dParts.join(' ')}" ${fillAttrs()} fill-rule="${polyFillRule}" ${strokeAttrs()}/>`);
            }
          }
          break;
        case 0x041B: // META_RECTANGLE
          if (pos + 14 <= recEnd) {
            const b = buf.readInt16LE(pos + 6);
            const r = buf.readInt16LE(pos + 8);
            const t = buf.readInt16LE(pos + 10);
            const l = buf.readInt16LE(pos + 12);
            const x = Math.min(l, r);
            const y = Math.min(t, b);
            const w = Math.abs(r - l);
            const h = Math.abs(b - t);
            elements.push(`<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" ${fillAttrs()} ${strokeAttrs()}/>`);
            trackPt(x, y);
            trackPt(x + w, y + h);
          }
          break;
        case 0x0418: // META_ELLIPSE
          if (pos + 14 <= recEnd) {
            const b = buf.readInt16LE(pos + 6);
            const r = buf.readInt16LE(pos + 8);
            const t = buf.readInt16LE(pos + 10);
            const l = buf.readInt16LE(pos + 12);
            const cx = (l + r) / 2;
            const cy = (t + b) / 2;
            const rx = Math.abs(r - l) / 2;
            const ry = Math.abs(b - t) / 2;
            elements.push(`<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(rx)}" ry="${fmt(ry)}" ${fillAttrs()} ${strokeAttrs()}/>`);
            trackPt(cx - rx, cy - ry);
            trackPt(cx + rx, cy + ry);
          }
          break;
        case 0x061C: // META_ROUNDRECT
          if (pos + 18 <= recEnd) {
            const eh = Math.abs(buf.readInt16LE(pos + 6)) / 2;
            const ew = Math.abs(buf.readInt16LE(pos + 8)) / 2;
            const b = buf.readInt16LE(pos + 10);
            const r = buf.readInt16LE(pos + 12);
            const t = buf.readInt16LE(pos + 14);
            const l = buf.readInt16LE(pos + 16);
            const x = Math.min(l, r);
            const y = Math.min(t, b);
            const w = Math.abs(r - l);
            const h = Math.abs(b - t);
            elements.push(`<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(ew)}" ry="${fmt(eh)}" ${fillAttrs()} ${strokeAttrs()}/>`);
            trackPt(x, y);
            trackPt(x + w, y + h);
          }
          break;
        case 0x0521: // META_TEXTOUT
          if (pos + 8 <= recEnd) {
            const len = buf.readInt16LE(pos + 6);
            if (len > 0 && pos + 8 + len + (len % 2) + 4 <= recEnd) {
              const strBytes = buf.subarray(pos + 8, pos + 8 + len);
              const coordOff = pos + 8 + len + (len % 2);
              const y = buf.readInt16LE(coordOff);
              const x = buf.readInt16LE(coordOff + 2);
              emitText(x, y, strBytes, null);
            }
          }
          break;
        case 0x0A32: // META_EXTTEXTOUT
          if (pos + 14 <= recEnd) {
            const y = buf.readInt16LE(pos + 6);
            const x = buf.readInt16LE(pos + 8);
            const len = buf.readInt16LE(pos + 10);
            const opts = buf.readUInt16LE(pos + 12);
            let off = pos + 14;
            if ((opts & 0x0006) !== 0) {
              off += 8; // optional clip/opaque rect
            }
            if (len > 0 && off + len <= recEnd) {
              const strBytes = buf.subarray(off, off + len);
              const dxOff = off + len + (len % 2);
              let dxs: number[] | null = null;
              if (dxOff + len * 2 <= recEnd) {
                dxs = [];
                for (let i = 0; i < len; i++) {
                  dxs.push(buf.readInt16LE(dxOff + i * 2));
                }
              }
              emitText(x, y, strBytes, dxs);
            }
          }
          break;
        case 0x0F43: // META_STRETCHDIB
          if (pos + 28 <= recEnd) {
            const dstH = buf.readInt16LE(pos + 20);
            const dstW = buf.readInt16LE(pos + 22);
            const dstY = buf.readInt16LE(pos + 24);
            const dstX = buf.readInt16LE(pos + 26);
            const dib = buf.subarray(pos + 28, recEnd);
            const uri = dibToBmpDataUrl(dib);
            if (uri) {
              elements.push(`<image x="${fmt(dstX)}" y="${fmt(dstY)}" width="${fmt(Math.abs(dstW))}" height="${fmt(Math.abs(dstH))}" href="${uri}" preserveAspectRatio="none"/>`);
              trackPt(dstX, dstY);
              trackPt(dstX + Math.abs(dstW), dstY + Math.abs(dstH));
            }
          }
          break;
        case 0x0B41: // META_DIBSTRETCHBLT
          if (pos + 26 <= recEnd) {
            const dstH = buf.readInt16LE(pos + 18);
            const dstW = buf.readInt16LE(pos + 20);
            const dstY = buf.readInt16LE(pos + 22);
            const dstX = buf.readInt16LE(pos + 24);
            const dib = buf.subarray(pos + 26, recEnd);
            const uri = dibToBmpDataUrl(dib);
            if (uri) {
              elements.push(`<image x="${fmt(dstX)}" y="${fmt(dstY)}" width="${fmt(Math.abs(dstW))}" height="${fmt(Math.abs(dstH))}" href="${uri}" preserveAspectRatio="none"/>`);
              trackPt(dstX, dstY);
              trackPt(dstX + Math.abs(dstW), dstY + Math.abs(dstH));
            }
          }
          break;
        default:
          // Safely ignore META_ESCAPE (0x0626) & unsupported non-drawing state opcodes; never execute embedded data
          break;
      }

      pos = recEnd;
    }

    if (elements.length === 0) {
      return {
        ok: false,
        svg: '',
        width: 0,
        height: 0,
        extractedText: textChunks.join(' ').trim(),
        warning: 'Không trích xuất được phần tử đồ họa nào từ tệp WMF.',
      };
    }

    const vbX = hasWinExt ? winOrgX : Number.isFinite(minX) ? minX : 0;
    const vbY = hasWinExt ? winOrgY : Number.isFinite(minY) ? minY : 0;
    const vbW = hasWinExt && Math.abs(winExtX) > 0 ? Math.abs(winExtX) : Math.max(10, maxX - minX);
    const vbH = hasWinExt && Math.abs(winExtY) > 0 ? Math.abs(winExtY) : Math.max(10, maxY - minY);

    // Physical pixel size from Aldus placeable header (if available), else proportional
    const pxW = placeableW > 0 ? Math.max(8, Math.round((placeableW / inch) * 96)) : Math.max(16, Math.round(vbW / 24));
    const pxH = placeableH > 0 ? Math.max(8, Math.round((placeableH / inch) * 96)) : Math.max(12, Math.round(vbH / 24));

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(vbX)} ${fmt(vbY)} ${fmt(vbW)} ${fmt(vbH)}" width="${pxW}" height="${pxH}" preserveAspectRatio="xMidYMid meet">${elements.join('')}</svg>`;

    return {
      ok: true,
      svg,
      width: pxW,
      height: pxH,
      extractedText: textChunks.join(' ').trim(),
    };
  } catch (err) {
    return {
      ok: false,
      svg: '',
      width: 0,
      height: 0,
      extractedText: '',
      warning: `Lỗi đọc tệp WMF: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

type Matrix2D = [number, number, number, number, number, number]; // [m11, m12, m21, m22, dx, dy]

function matIdentity(): Matrix2D {
  return [1, 0, 0, 1, 0, 0];
}

function matMul(a: Matrix2D, b: Matrix2D): Matrix2D {
  // Windows GDI XFORM row-vector multiplication: x' = x*m11 + y*m21 + dx
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

function applyMat(m: Matrix2D, x: number, y: number): [number, number] {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
}

function matScaleFactor(m: Matrix2D): number {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  return (sx + sy) / 2 || 1;
}

/**
 * Converts an Enhanced Metafile (.emf) buffer to faithful SVG (vector paths, dashed lines, fills, vertex labels, DIBs).
 */
export function emfToSvg(buf: Buffer): MetafileConversionResult {
  try {
    if (!buf || buf.length < 88) {
      return { ok: false, svg: '', width: 0, height: 0, extractedText: '', warning: 'Tệp EMF quá ngắn hoặc hỏng.' };
    }
    const headerType = buf.readUInt32LE(0);
    if (headerType !== 1) {
      return { ok: false, svg: '', width: 0, height: 0, extractedText: '', warning: 'Header EMF không hợp lệ.' };
    }

    const bL = buf.readInt32LE(8);
    const bT = buf.readInt32LE(12);
    const bR = buf.readInt32LE(16);
    const bB = buf.readInt32LE(20);
    const fL = buf.readInt32LE(24);
    const fT = buf.readInt32LE(28);
    const fR = buf.readInt32LE(32);
    const fB = buf.readInt32LE(36);

    const objs = new Map<number, GdiObj>();

    const defaultPen: GdiPen = { type: 'pen', style: 0, width: 1, color: '#000000' };
    const defaultBrush: GdiBrush = { type: 'brush', style: 0, color: '#ffffff' };
    const defaultFont: GdiFont = { type: 'font', height: -16, weight: 400, italic: false, underline: false, escapement: 0, face: 'Times New Roman' };

    let world: Matrix2D = matIdentity();
    let cpX = 0;
    let cpY = 0;
    let textColor = '#000000';
    let textAlign = 0;
    let polyFillRule: 'evenodd' | 'nonzero' = 'evenodd';
    let curPen: GdiPen = defaultPen;
    let curBrush: GdiBrush = defaultBrush;
    let curFont: GdiFont = defaultFont;

    let inPath = false;
    let pathParts: string[] = [];

    const dcStack: Array<{
      world: Matrix2D; cpX: number; cpY: number; textColor: string; textAlign: number;
      polyFillRule: 'evenodd' | 'nonzero'; curPen: GdiPen; curBrush: GdiBrush; curFont: GdiFont;
    }> = [];

    const elements: string[] = [];
    const textChunks: string[] = [];

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const pt = (x: number, y: number): [number, number] => {
      const [tx, ty] = applyMat(world, x, y);
      if (tx < minX) minX = tx;
      if (ty < minY) minY = ty;
      if (tx > maxX) maxX = tx;
      if (ty > maxY) maxY = ty;
      return [tx, ty];
    };

    const strokeAttrs = () => {
      if ((curPen.style & 0x0f) === 5) return 'stroke="none"';
      const scale = matScaleFactor(world);
      const sw = Math.max((curPen.width > 0 ? curPen.width : 1) * scale, 1);
      const dash = curPen.dashArray
        ? ` stroke-dasharray="${curPen.dashArray}"`
        : '';
      return `stroke="${curPen.color}" stroke-width="${fmt(sw)}" stroke-linecap="round" stroke-linejoin="round"${dash}`;
    };

    const fillAttrs = () => {
      if (curBrush.style === 1) return 'fill="none"';
      return `fill="${curBrush.color}"`;
    };

    const selectStockObject = (stock: number) => {
      switch (stock) {
        case 0: curBrush = { type: 'brush', style: 0, color: '#ffffff' }; break; // WHITE_BRUSH
        case 1: curBrush = { type: 'brush', style: 0, color: '#c0c0c0' }; break; // LTGRAY_BRUSH
        case 2: curBrush = { type: 'brush', style: 0, color: '#808080' }; break; // GRAY_BRUSH
        case 3: curBrush = { type: 'brush', style: 0, color: '#404040' }; break; // DKGRAY_BRUSH
        case 4: curBrush = { type: 'brush', style: 0, color: '#000000' }; break; // BLACK_BRUSH
        case 5: curBrush = { type: 'brush', style: 1, color: '#ffffff' }; break; // NULL_BRUSH
        case 6: curPen = { type: 'pen', style: 0, width: 1, color: '#ffffff' }; break; // WHITE_PEN
        case 7: curPen = { type: 'pen', style: 0, width: 1, color: '#000000' }; break; // BLACK_PEN
        case 8: curPen = { type: 'pen', style: 5, width: 0, color: '#000000' }; break; // NULL_PEN
        default: break;
      }
    };

    const readPts = (offset: number, count: number, is16: boolean, recEnd: number): [number, number][] => {
      const res: [number, number][] = [];
      const stride = is16 ? 4 : 8;
      for (let i = 0; i < count && offset + (i + 1) * stride <= recEnd; i++) {
        const x = is16 ? buf.readInt16LE(offset + i * 4) : buf.readInt32LE(offset + i * 8);
        const y = is16 ? buf.readInt16LE(offset + i * 4 + 2) : buf.readInt32LE(offset + i * 8 + 4);
        res.push([x, y]);
      }
      return res;
    };

    const emitBezier = (pts: [number, number][], fromCurrent: boolean) => {
      if (pts.length === 0) return;
      const d: string[] = [];
      let idx = 0;
      if (fromCurrent) {
        const [sx, sy] = pt(cpX, cpY);
        d.push(`M ${fmt(sx)} ${fmt(sy)}`);
      } else {
        const [sx, sy] = pt(pts[0][0], pts[0][1]);
        d.push(`M ${fmt(sx)} ${fmt(sy)}`);
        idx = 1;
      }
      while (idx + 2 < pts.length) {
        const [x1, y1] = pt(pts[idx][0], pts[idx][1]);
        const [x2, y2] = pt(pts[idx + 1][0], pts[idx + 1][1]);
        const [x3, y3] = pt(pts[idx + 2][0], pts[idx + 2][1]);
        d.push(`C ${fmt(x1)} ${fmt(y1)}, ${fmt(x2)} ${fmt(y2)}, ${fmt(x3)} ${fmt(y3)}`);
        cpX = pts[idx + 2][0];
        cpY = pts[idx + 2][1];
        idx += 3;
      }
      if (inPath) {
        pathParts.push(...d);
      } else {
        elements.push(`<path d="${d.join(' ')}" fill="none" ${strokeAttrs()}/>`);
      }
    };

    const emitPolyline = (pts: [number, number][], fromCurrent: boolean, close: boolean) => {
      if (pts.length === 0) return;
      const d: string[] = [];
      if (fromCurrent) {
        const [sx, sy] = pt(cpX, cpY);
        d.push(`M ${fmt(sx)} ${fmt(sy)}`);
        for (const [x, y] of pts) {
          const [tx, ty] = pt(x, y);
          d.push(`L ${fmt(tx)} ${fmt(ty)}`);
          cpX = x;
          cpY = y;
        }
      } else {
        pts.forEach(([x, y], i) => {
          const [tx, ty] = pt(x, y);
          d.push(`${i === 0 ? 'M' : 'L'} ${fmt(tx)} ${fmt(ty)}`);
          cpX = x;
          cpY = y;
        });
      }
      if (close) d.push('Z');
      if (inPath) {
        pathParts.push(...d);
      } else {
        elements.push(`<path d="${d.join(' ')}" ${close ? `${fillAttrs()} fill-rule="${polyFillRule}"` : 'fill="none"'} ${strokeAttrs()}/>`);
      }
    };

    let pos = 0;
    let guard = 0;
    while (pos + 8 <= buf.length && guard < 200000) {
      guard++;
      const rtype = buf.readUInt32LE(pos);
      const rsize = buf.readUInt32LE(pos + 4);
      if (rsize < 8 || pos + rsize > buf.length) break;
      const recEnd = pos + rsize;

      if (rtype === 14) break; // EMR_EOF

      switch (rtype) {
        case 18: // EMR_SETTEXTCOLOR
          if (pos + 12 <= recEnd) textColor = colorRefToHex(buf.readUInt32LE(pos + 8));
          break;
        case 19: // EMR_SETPOLYFILLMODE
          if (pos + 12 <= recEnd) polyFillRule = buf.readUInt32LE(pos + 8) === 2 ? 'nonzero' : 'evenodd';
          break;
        case 24: // EMR_SETTEXTALIGN
          if (pos + 12 <= recEnd) textAlign = buf.readUInt32LE(pos + 8);
          break;
        case 27: // EMR_MOVETOEX
          if (pos + 16 <= recEnd) {
            cpX = buf.readInt32LE(pos + 8);
            cpY = buf.readInt32LE(pos + 12);
          }
          break;
        case 33: // EMR_SAVEDC
          dcStack.push({ world: [...world] as Matrix2D, cpX, cpY, textColor, textAlign, polyFillRule, curPen, curBrush, curFont });
          break;
        case 34: { // EMR_RESTOREDC
          const rel = pos + 12 <= recEnd ? buf.readInt32LE(pos + 8) : -1;
          const popCount = rel < 0 ? Math.abs(rel) : 1;
          for (let k = 0; k < popCount && dcStack.length > 0; k++) {
            const saved = dcStack.pop();
            if (saved && k === popCount - 1) {
              ({ world, cpX, cpY, textColor, textAlign, polyFillRule, curPen, curBrush, curFont } = saved);
            }
          }
          break;
        }
        case 35: // EMR_SETWORLDTRANSFORM
          if (pos + 32 <= recEnd) {
            world = [
              buf.readFloatLE(pos + 8), buf.readFloatLE(pos + 12),
              buf.readFloatLE(pos + 16), buf.readFloatLE(pos + 20),
              buf.readFloatLE(pos + 24), buf.readFloatLE(pos + 28),
            ];
          }
          break;
        case 36: // EMR_MODIFYWORLDTRANSFORM
          if (pos + 36 <= recEnd) {
            const m: Matrix2D = [
              buf.readFloatLE(pos + 8), buf.readFloatLE(pos + 12),
              buf.readFloatLE(pos + 16), buf.readFloatLE(pos + 20),
              buf.readFloatLE(pos + 24), buf.readFloatLE(pos + 28),
            ];
            const mode = buf.readUInt32LE(pos + 32);
            if (mode === 1) world = matIdentity();
            else if (mode === 2) world = matMul(m, world); // MWT_LEFTMULTIPLY
            else if (mode === 3) world = matMul(world, m); // MWT_RIGHTMULTIPLY
            else if (mode === 4) world = m; // MWT_SET
          }
          break;
        case 37: // EMR_SELECTOBJECT
          if (pos + 12 <= recEnd) {
            const ih = buf.readUInt32LE(pos + 8);
            if ((ih & 0x80000000) !== 0) {
              selectStockObject(ih & 0x7fffffff);
            } else {
              const obj = objs.get(ih);
              if (obj) {
                if (obj.type === 'pen') curPen = obj;
                else if (obj.type === 'brush') curBrush = obj;
                else if (obj.type === 'font') curFont = obj;
              }
            }
          }
          break;
        case 38: // EMR_CREATEPEN
          if (pos + 28 <= recEnd) {
            const ih = buf.readUInt32LE(pos + 8);
            const style = buf.readUInt32LE(pos + 12);
            const width = buf.readUInt32LE(pos + 16);
            const color = colorRefToHex(buf.readUInt32LE(pos + 24));
            objs.set(ih, { type: 'pen', style, width, color, dashArray: penDashArray(style, width || 1) });
          }
          break;
        case 39: // EMR_CREATEBRUSHINDIRECT
          if (pos + 24 <= recEnd) {
            const ih = buf.readUInt32LE(pos + 8);
            const style = buf.readUInt32LE(pos + 12);
            const color = colorRefToHex(buf.readUInt32LE(pos + 16));
            objs.set(ih, { type: 'brush', style, color });
          }
          break;
        case 40: // EMR_DELETEOBJECT
          if (pos + 12 <= recEnd) objs.delete(buf.readUInt32LE(pos + 8));
          break;
        case 95: // EMR_EXTCREATEPEN
          if (pos + 52 <= recEnd) {
            const ih = buf.readUInt32LE(pos + 8);
            const penStyle = buf.readUInt32LE(pos + 28);
            const width = buf.readUInt32LE(pos + 32);
            const color = colorRefToHex(buf.readUInt32LE(pos + 40));
            const nDash = buf.readUInt32LE(pos + 48);
            let dashArray = penDashArray(penStyle, width || 1);
            if (nDash > 0 && pos + 52 + nDash * 4 <= recEnd) {
              const dashes: string[] = [];
              const sc = matScaleFactor(world);
              for (let i = 0; i < nDash; i++) {
                dashes.push(fmt(buf.readUInt32LE(pos + 52 + i * 4) * sc));
              }
              dashArray = dashes.join(',');
            }
            objs.set(ih, { type: 'pen', style: penStyle, width, color, dashArray });
          }
          break;
        case 82: // EMR_EXTCREATEFONTINDIRECTW
          if (pos + 104 <= recEnd) {
            const ih = buf.readUInt32LE(pos + 8);
            const height = buf.readInt32LE(pos + 12);
            const escapement = buf.readInt32LE(pos + 20);
            const weight = buf.readInt32LE(pos + 28);
            const italic = buf[pos + 32] !== 0;
            const underline = buf[pos + 33] !== 0;
            const faceRaw = buf.subarray(pos + 40, Math.min(recEnd, pos + 104)).toString('utf16le');
            const face = faceRaw.split('\0')[0].trim() || 'Times New Roman';
            objs.set(ih, { type: 'font', height, weight, italic, underline, escapement, face });
          }
          break;
        case 59: // EMR_BEGINPATH
          inPath = true;
          pathParts = [];
          break;
        case 60: // EMR_ENDPATH
          inPath = false;
          break;
        case 61: // EMR_CLOSEFIGURE
          if (inPath) pathParts.push('Z');
          break;
        case 62: // EMR_FILLPATH
          if (pathParts.length > 0) {
            elements.push(`<path d="${pathParts.join(' ')} Z" ${fillAttrs()} fill-rule="${polyFillRule}" stroke="none"/>`);
            pathParts = [];
          }
          break;
        case 63: // EMR_STROKEANDFILLPATH
          if (pathParts.length > 0) {
            elements.push(`<path d="${pathParts.join(' ')} Z" ${fillAttrs()} fill-rule="${polyFillRule}" ${strokeAttrs()}/>`);
            pathParts = [];
          }
          break;
        case 64: // EMR_STROKEPATH
          if (pathParts.length > 0) {
            elements.push(`<path d="${pathParts.join(' ')}" fill="none" ${strokeAttrs()}/>`);
            pathParts = [];
          }
          break;
        case 54: // EMR_LINETO
          if (pos + 16 <= recEnd) {
            const x = buf.readInt32LE(pos + 8);
            const y = buf.readInt32LE(pos + 12);
            emitPolyline([[x, y]], true, false);
          }
          break;
        case 42: // EMR_ELLIPSE
        case 43: // EMR_RECTANGLE
          if (pos + 24 <= recEnd) {
            const l = buf.readInt32LE(pos + 8);
            const t = buf.readInt32LE(pos + 12);
            const r = buf.readInt32LE(pos + 16);
            const b = buf.readInt32LE(pos + 20);
            const [x1, y1] = pt(l, t);
            const [x2, y2] = pt(r, b);
            const x = Math.min(x1, x2);
            const y = Math.min(y1, y2);
            const w = Math.abs(x2 - x1);
            const h = Math.abs(y2 - y1);
            if (rtype === 42) {
              elements.push(`<ellipse cx="${fmt(x + w / 2)}" cy="${fmt(y + h / 2)}" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" ${fillAttrs()} ${strokeAttrs()}/>`);
            } else {
              elements.push(`<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" ${fillAttrs()} ${strokeAttrs()}/>`);
            }
          }
          break;
        case 2: case 5: case 85: case 88: { // POLYBEZIER / POLYBEZIERTO (32/16)
          const is16 = rtype >= 85;
          const fromCurrent = rtype === 5 || rtype === 88;
          if (pos + 28 <= recEnd) {
            const count = buf.readUInt32LE(pos + 24);
            emitBezier(readPts(pos + 28, count, is16, recEnd), fromCurrent);
          }
          break;
        }
        case 3: case 4: case 6: case 86: case 87: case 89: { // POLYGON / POLYLINE / POLYLINETO (32/16)
          const is16 = rtype >= 86;
          const close = rtype === 3 || rtype === 86;
          const fromCurrent = rtype === 6 || rtype === 89;
          if (pos + 28 <= recEnd) {
            const count = buf.readUInt32LE(pos + 24);
            emitPolyline(readPts(pos + 28, count, is16, recEnd), fromCurrent, close);
          }
          break;
        }
        case 7: case 8: case 90: case 91: { // POLYPOLYLINE / POLYPOLYGON (32/16)
          const is16 = rtype >= 90;
          const close = rtype === 8 || rtype === 91;
          if (pos + 32 <= recEnd) {
            const nPolys = buf.readUInt32LE(pos + 24);
            const counts: number[] = [];
            let off = pos + 32;
            for (let p = 0; p < nPolys && off + 4 <= recEnd; p++) {
              counts.push(buf.readUInt32LE(off));
              off += 4;
            }
            const dAll: string[] = [];
            const stride = is16 ? 4 : 8;
            for (const cnt of counts) {
              const pts = readPts(off, cnt, is16, recEnd);
              off += cnt * stride;
              pts.forEach(([x, y], i) => {
                const [tx, ty] = pt(x, y);
                dAll.push(`${i === 0 ? 'M' : 'L'} ${fmt(tx)} ${fmt(ty)}`);
              });
              if (close && pts.length > 0) dAll.push('Z');
            }
            if (dAll.length > 0) {
              if (inPath) {
                pathParts.push(...dAll);
              } else {
                elements.push(
                  `<path d="${dAll.join(' ')}" ${close ? `${fillAttrs()} fill-rule="${polyFillRule}"` : 'fill="none"'} ${strokeAttrs()}/>`,
                );
              }
            }
          }
          break;
        }
        case 83: // EMR_EXTTEXTOUTA
        case 84: // EMR_EXTTEXTOUTW
          if (pos + 76 <= recEnd) {
            const refX = buf.readInt32LE(pos + 36);
            const refY = buf.readInt32LE(pos + 40);
            const nChars = buf.readUInt32LE(pos + 44);
            const offString = buf.readUInt32LE(pos + 48);
            const strStart = pos + offString;
            if (nChars > 0 && strStart < recEnd) {
              const face = curFont.face || 'Times New Roman';
              let text = '';
              if (rtype === 84) {
                const byteLen = Math.min(nChars * 2, recEnd - strStart);
                const rawStr = buf.subarray(strStart, strStart + byteLen).toString('utf16le');
                if (face.toLowerCase() === 'symbol' || face.toLowerCase().includes('mt extra')) {
                  text = Array.from(rawStr)
                    .map((ch) => decodeByte(ch.charCodeAt(0) & 0xff, face))
                    .join('');
                } else {
                  text = rawStr;
                }
              } else {
                const byteLen = Math.min(nChars, recEnd - strStart);
                const rawBytes = buf.subarray(strStart, strStart + byteLen);
                text = Array.from(rawBytes)
                  .map((b) => decodeByte(b, face))
                  .join('');
              }
              if (text.trim()) textChunks.push(text.trim());
              const [tx, ty] = pt(refX, refY);
              const scale = matScaleFactor(world);
              const fontSize = Math.max(Math.abs(curFont.height) * scale, 8);
              const vAlign = textAlign & 0x18;
              let drawY = ty;
              if (vAlign === 0x00) drawY = ty + fontSize * 0.82;
              else if (vAlign === 0x08) drawY = ty - fontSize * 0.15;
              const hAlign = textAlign & 0x06;
              const anchor = hAlign === 0x06 ? 'middle' : hAlign === 0x02 ? 'end' : 'start';
              const family = mapFontFamily(face);
              const weight = curFont.weight >= 600 ? 'bold' : 'normal';
              const style = curFont.italic ? 'italic' : 'normal';
              elements.push(
                `<text x="${fmt(tx)}" y="${fmt(drawY)}" font-family='${family}' font-size="${fmt(fontSize)}" font-weight="${weight}" font-style="${style}" fill="${textColor}" text-anchor="${anchor}">${escapeXml(text)}</text>`,
              );
              pt(refX + Math.abs(curFont.height) * text.length * 0.6, refY + Math.abs(curFont.height));
            }
          }
          break;
        case 81: // EMR_STRETCHDIBITS
          if (pos + 80 <= recEnd) {
            const xDest = buf.readInt32LE(pos + 24);
            const yDest = buf.readInt32LE(pos + 28);
            const offBmi = buf.readUInt32LE(pos + 48);
            const cbBmi = buf.readUInt32LE(pos + 52);
            const offBits = buf.readUInt32LE(pos + 56);
            const cbBits = buf.readUInt32LE(pos + 60);
            const cxDest = buf.readInt32LE(pos + 72);
            const cyDest = buf.readInt32LE(pos + 76);
            if (cbBmi >= 40 && cbBits > 0 && pos + offBmi + cbBmi <= recEnd && pos + offBits + cbBits <= recEnd) {
              const dib = Buffer.concat([
                buf.subarray(pos + offBmi, pos + offBmi + cbBmi),
                buf.subarray(pos + offBits, pos + offBits + cbBits),
              ]);
              const uri = dibToBmpDataUrl(dib);
              if (uri) {
                const [x1, y1] = pt(xDest, yDest);
                const [x2, y2] = pt(xDest + cxDest, yDest + cyDest);
                elements.push(
                  `<image x="${fmt(Math.min(x1, x2))}" y="${fmt(Math.min(y1, y2))}" width="${fmt(Math.abs(x2 - x1))}" height="${fmt(Math.abs(y2 - y1))}" href="${uri}" preserveAspectRatio="none"/>`,
                );
              }
            }
          }
          break;
        case 76: // EMR_BITBLT
          if (pos + 100 <= recEnd) {
            const rop = buf.readUInt32LE(pos + 40);
            if (rop !== 0x00aa0029) {
              const xDest = buf.readInt32LE(pos + 24);
              const yDest = buf.readInt32LE(pos + 28);
              const cxDest = buf.readInt32LE(pos + 32);
              const cyDest = buf.readInt32LE(pos + 36);
              const offBmi = buf.readUInt32LE(pos + 84);
              const cbBmi = buf.readUInt32LE(pos + 88);
              const offBits = buf.readUInt32LE(pos + 92);
              const cbBits = buf.readUInt32LE(pos + 96);
              if (cbBmi >= 40 && cbBits > 0 && pos + offBmi + cbBmi <= recEnd && pos + offBits + cbBits <= recEnd) {
                const dib = Buffer.concat([
                  buf.subarray(pos + offBmi, pos + offBmi + cbBmi),
                  buf.subarray(pos + offBits, pos + offBits + cbBits),
                ]);
                const uri = dibToBmpDataUrl(dib);
                if (uri) {
                  const [x1, y1] = pt(xDest, yDest);
                  const [x2, y2] = pt(xDest + cxDest, yDest + cyDest);
                  elements.push(
                    `<image x="${fmt(Math.min(x1, x2))}" y="${fmt(Math.min(y1, y2))}" width="${fmt(Math.abs(x2 - x1))}" height="${fmt(Math.abs(y2 - y1))}" href="${uri}" preserveAspectRatio="none"/>`,
                  );
                }
              }
            }
          }
          break;
        default:
          break;
      }

      pos = recEnd;
    }

    if (elements.length === 0) {
      return {
        ok: false,
        svg: '',
        width: 0,
        height: 0,
        extractedText: textChunks.join(' ').trim(),
        warning: 'Không trích xuất được phần tử đồ họa nào từ tệp EMF.',
      };
    }

    const hasBounds = bR > bL && bB > bT;
    const rawMinX = hasBounds ? Math.min(bL, minX) : minX;
    const rawMinY = hasBounds ? Math.min(bT, minY) : minY;
    const rawMaxX = hasBounds ? Math.max(bR, maxX) : maxX;
    const rawMaxY = hasBounds ? Math.max(bB, maxY) : maxY;
    const padX = Math.max((rawMaxX - rawMinX) * 0.04, 16);
    const padY = Math.max((rawMaxY - rawMinY) * 0.04, 16);
    const vbX = rawMinX - padX;
    const vbY = rawMinY - padY;
    const vbW = Math.max(20, rawMaxX - rawMinX + padX * 2);
    const vbH = Math.max(20, rawMaxY - rawMinY + padY * 2);

    // Physical size from rclFrame (0.01mm units -> 96 DPI px)
    const frameW = fR > fL ? Math.round(((fR - fL) / 2540) * 96) : Math.round(vbW / 4);
    const frameH = fB > fT ? Math.round(((fB - fT) / 2540) * 96) : Math.round(vbH / 4);
    const pxW = Math.max(24, Math.min(1200, frameW || 240));
    const pxH = Math.max(24, Math.min(1200, frameH || Math.round((pxW * vbH) / vbW)));

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(vbX)} ${fmt(vbY)} ${fmt(vbW)} ${fmt(vbH)}" width="${pxW}" height="${pxH}" preserveAspectRatio="xMidYMid meet">${elements.join('')}</svg>`;

    return {
      ok: true,
      svg,
      width: pxW,
      height: pxH,
      extractedText: textChunks.join(' ').trim(),
    };
  } catch (err) {
    return {
      ok: false,
      svg: '',
      width: 0,
      height: 0,
      extractedText: '',
      warning: `Lỗi đọc tệp EMF: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
