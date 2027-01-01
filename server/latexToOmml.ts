/**
 * Pure TypeScript LaTeX Math -> Microsoft Word OMML (<m:oMath> / <m:oMathPara>) Compiler.
 * - Produces genuine, Word-editable Office Math Markup Language XML (Cambria Math 13pt).
 * - Supports fractions, radicals, sub/superscripts, integrals/sums/products, limits,
 *   trig/log functions, vectors/accents/bars, scalable delimiters, systems of equations (cases),
 *   matrices, aligned blocks, blackboard/calligraphic/bold styles, and all Vietnamese THPT symbols.
 * - NEVER silently falls back to raw LaTeX or fake images: returns { ok: false, error } on syntax errors.
 */

export interface OmmlConvertResult {
  ok: boolean;
  ommlXml: string;
  error?: string;
}

export type MathNode =
  | { kind: 'group'; items: MathNode[] }
  | { kind: 'run'; text: string; style?: 'i' | 'p' | 'b'; script?: 'double-struck' | 'script' }
  | { kind: 'frac'; num: MathNode; den: MathNode }
  | { kind: 'rad'; deg?: MathNode; body: MathNode }
  | { kind: 'sup'; base: MathNode; sup: MathNode }
  | { kind: 'sub'; base: MathNode; sub: MathNode }
  | { kind: 'subsup'; base: MathNode; sub: MathNode; sup: MathNode }
  | { kind: 'nary'; chr: string; sub?: MathNode; sup?: MathNode; body: MathNode }
  | { kind: 'func'; name: MathNode; body: MathNode }
  | { kind: 'limLow'; base: MathNode; lim: MathNode }
  | { kind: 'limUpp'; base: MathNode; lim: MathNode }
  | { kind: 'acc'; chr: string; body: MathNode }
  | { kind: 'bar'; pos: 'top' | 'bot'; body: MathNode }
  | { kind: 'delim'; beg: string; end: string; body: MathNode }
  | { kind: 'eqArr'; rows: MathNode[] }
  | { kind: 'matrix'; rows: MathNode[][] };

const RPR_13PT =
  '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math" w:cs="Cambria Math"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>';

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const LATEX_SYMBOLS: Record<string, { ch: string; style?: 'p' | 'i' }> = {
  // Operators & relations
  times: { ch: '×', style: 'p' },
  cdot: { ch: '·', style: 'p' },
  div: { ch: '÷', style: 'p' },
  pm: { ch: '±', style: 'p' },
  mp: { ch: '∓', style: 'p' },
  le: { ch: '≤', style: 'p' },
  leq: { ch: '≤', style: 'p' },
  leqslant: { ch: '≤', style: 'p' },
  ge: { ch: '≥', style: 'p' },
  geq: { ch: '≥', style: 'p' },
  geqslant: { ch: '≥', style: 'p' },
  ne: { ch: '≠', style: 'p' },
  neq: { ch: '≠', style: 'p' },
  approx: { ch: '≈', style: 'p' },
  equiv: { ch: '≡', style: 'p' },
  sim: { ch: '∼', style: 'p' },
  cong: { ch: '≅', style: 'p' },
  propto: { ch: '∝', style: 'p' },
  infty: { ch: '∞', style: 'p' },
  circ: { ch: '°', style: 'p' },
  degree: { ch: '°', style: 'p' },
  prime: { ch: '′', style: 'p' },
  // Sets & logic
  in: { ch: '∈', style: 'p' },
  notin: { ch: '∉', style: 'p' },
  subset: { ch: '⊂', style: 'p' },
  subseteq: { ch: '⊆', style: 'p' },
  supset: { ch: '⊃', style: 'p' },
  supseteq: { ch: '⊇', style: 'p' },
  cup: { ch: '∪', style: 'p' },
  cap: { ch: '∩', style: 'p' },
  setminus: { ch: '\\', style: 'p' },
  emptyset: { ch: '∅', style: 'p' },
  varnothing: { ch: '∅', style: 'p' },
  forall: { ch: '∀', style: 'p' },
  exists: { ch: '∃', style: 'p' },
  neg: { ch: '¬', style: 'p' },
  land: { ch: '∧', style: 'p' },
  lor: { ch: '∨', style: 'p' },
  // Geometry
  perp: { ch: '⊥', style: 'p' },
  parallel: { ch: '∥', style: 'p' },
  angle: { ch: '∠', style: 'p' },
  triangle: { ch: '△', style: 'p' },
  // Arrows
  to: { ch: '→', style: 'p' },
  rightarrow: { ch: '→', style: 'p' },
  leftarrow: { ch: '←', style: 'p' },
  leftrightarrow: { ch: '↔', style: 'p' },
  Rightarrow: { ch: '⇒', style: 'p' },
  Leftarrow: { ch: '⇐', style: 'p' },
  Leftrightarrow: { ch: '⇔', style: 'p' },
  iff: { ch: '⇔', style: 'p' },
  implies: { ch: '⇒', style: 'p' },
  mapsto: { ch: '↦', style: 'p' },
  // Dots & spaces
  ldots: { ch: '…', style: 'p' },
  cdots: { ch: '⋯', style: 'p' },
  dots: { ch: '…', style: 'p' },
  vdots: { ch: '⋮', style: 'p' },
  ddots: { ch: '⋱', style: 'p' },
  ',': { ch: '\u2009', style: 'p' },
  ';': { ch: ' ', style: 'p' },
  ':': { ch: ' ', style: 'p' },
  '!': { ch: '', style: 'p' },
  ' ': { ch: ' ', style: 'p' },
  quad: { ch: '  ', style: 'p' },
  qquad: { ch: '    ', style: 'p' },
  // Braces & special chars
  '{': { ch: '{', style: 'p' },
  '}': { ch: '}', style: 'p' },
  '%': { ch: '%', style: 'p' },
  '&': { ch: '&', style: 'p' },
  _: { ch: '_', style: 'p' },
  mid: { ch: ' | ', style: 'p' },
  // Greek lowercase
  alpha: { ch: 'α', style: 'i' },
  beta: { ch: 'β', style: 'i' },
  gamma: { ch: 'γ', style: 'i' },
  delta: { ch: 'δ', style: 'i' },
  epsilon: { ch: 'ϵ', style: 'i' },
  varepsilon: { ch: 'ε', style: 'i' },
  zeta: { ch: 'ζ', style: 'i' },
  eta: { ch: 'η', style: 'i' },
  theta: { ch: 'θ', style: 'i' },
  vartheta: { ch: 'ϑ', style: 'i' },
  iota: { ch: 'ι', style: 'i' },
  kappa: { ch: 'κ', style: 'i' },
  lambda: { ch: 'λ', style: 'i' },
  mu: { ch: 'μ', style: 'i' },
  nu: { ch: 'ν', style: 'i' },
  xi: { ch: 'ξ', style: 'i' },
  pi: { ch: 'π', style: 'i' },
  rho: { ch: 'ρ', style: 'i' },
  sigma: { ch: 'σ', style: 'i' },
  tau: { ch: 'τ', style: 'i' },
  upsilon: { ch: 'υ', style: 'i' },
  phi: { ch: 'ϕ', style: 'i' },
  varphi: { ch: 'φ', style: 'i' },
  chi: { ch: 'χ', style: 'i' },
  psi: { ch: 'ψ', style: 'i' },
  omega: { ch: 'ω', style: 'i' },
  // Greek uppercase
  Gamma: { ch: 'Γ', style: 'p' },
  Delta: { ch: 'Δ', style: 'p' },
  Theta: { ch: 'Θ', style: 'p' },
  Lambda: { ch: 'Λ', style: 'p' },
  Xi: { ch: 'Ξ', style: 'p' },
  Pi: { ch: 'Π', style: 'p' },
  Sigma: { ch: 'Σ', style: 'p' },
  Phi: { ch: 'Φ', style: 'p' },
  Psi: { ch: 'Ψ', style: 'p' },
  Omega: { ch: 'Ω', style: 'p' },
};

const NARY_OPS: Record<string, string> = {
  int: '∫',
  iint: '∬',
  iiint: '∭',
  oint: '∮',
  sum: '∑',
  prod: '∏',
};

const KNOWN_FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'log', 'ln', 'exp', 'min', 'max', 'det', 'gcd', 'lcm', 'arg', 'deg',
]);

// =============================================================================
// Recursive-Descent LaTeX Math Parser
// =============================================================================

export function parseLatexMath(raw: string): MathNode {
  const s = raw
    .replace(/\r\n/g, '\n')
    .replace(/\\displaystyle\b/g, '')
    .replace(/\\textstyle\b/g, '')
    .replace(/\\limits\b/g, '')
    .replace(/\\nolimits\b/g, '')
    .trim();

  let pos = 0;
  let depth = 0;

  const skipWs = () => {
    while (pos < s.length && /\s/.test(s[pos])) pos++;
  };

  const readCommand = (): string => {
    // Assumes s[pos] === '\\'
    pos++;
    if (pos >= s.length) return '';
    if (!/[a-zA-Z]/.test(s[pos])) {
      return s[pos++];
    }
    const start = pos;
    while (pos < s.length && /[a-zA-Z]/.test(s[pos])) pos++;
    return s.slice(start, pos);
  };

  const readDelimChar = (): string => {
    skipWs();
    if (pos >= s.length) return '';
    if (s[pos] === '.') {
      pos++;
      return '';
    }
    if (s[pos] === '\\') {
      const cmd = readCommand();
      if (cmd === '{' || cmd === 'lbrace') return '{';
      if (cmd === '}' || cmd === 'rbrace') return '}';
      if (cmd === '|' || cmd === 'Vert') return '‖';
      if (cmd === 'vert') return '|';
      if (cmd === 'langle') return '⟨';
      if (cmd === 'rangle') return '⟩';
      return LATEX_SYMBOLS[cmd]?.ch || cmd;
    }
    return s[pos++];
  };

  const readPlainBracedText = (): string => {
    skipWs();
    if (s[pos] !== '{') return '';
    pos++;
    let d = 1;
    const start = pos;
    while (pos < s.length && d > 0) {
      if (s[pos] === '\\') {
        pos += 2;
        continue;
      }
      if (s[pos] === '{') d++;
      else if (s[pos] === '}') d--;
      pos++;
    }
    if (d !== 0) throw new Error('Thiếu dấu ngoặc nhọn đóng }.');
    return s.slice(start, pos - 1);
  };

  const readRequiredArg = (): MathNode => {
    skipWs();
    if (pos >= s.length) throw new Error('Thiếu đối số bắt buộc cho lệnh LaTeX.');
    if (s[pos] === '{') {
      pos++;
      const inner = parseSequence(['}']);
      if (s[pos] !== '}') throw new Error('Thiếu dấu ngoặc nhọn đóng }.');
      pos++;
      return inner;
    }
    return parseAtom();
  };

  const readOptionalBracketArg = (): MathNode | undefined => {
    skipWs();
    if (s[pos] !== '[') return undefined;
    pos++;
    const inner = parseSequence([']']);
    if (s[pos] !== ']') throw new Error('Thiếu dấu ngoặc vuông đóng ].');
    pos++;
    return inner;
  };

  const parseEnvironment = (envName: string): MathNode => {
    const endTag = `\\end{${envName}}`;
    const endIdx = s.indexOf(endTag, pos);
    if (endIdx < 0) throw new Error(`Thiếu ${endTag}.`);
    const bodyStr = s.slice(pos, endIdx);
    pos = endIdx + endTag.length;

    // Split rows by \\ at top brace level
    const splitTopLevel = (text: string, sep: '\\\\' | '&'): string[] => {
      const chunks: string[] = [];
      let cur = '';
      let bDepth = 0;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === '{') bDepth++;
        else if (text[i] === '}') bDepth = Math.max(0, bDepth - 1);
        if (bDepth === 0) {
          if (sep === '\\\\' && text[i] === '\\' && text[i + 1] === '\\') {
            chunks.push(cur.trim());
            cur = '';
            i++;
            continue;
          }
          if (sep === '&' && text[i] === '&' && text[i - 1] !== '\\') {
            chunks.push(cur.trim());
            cur = '';
            continue;
          }
        }
        cur += text[i];
      }
      if (cur.trim() || chunks.length > 0) chunks.push(cur.trim());
      return chunks.filter((c, idx, arr) => !(idx === arr.length - 1 && c === ''));
    };

    const rawRows = splitTopLevel(bodyStr, '\\\\');
    if (envName === 'cases') {
      const rows = rawRows.map((r) => parseLatexMath(r.replace(/\s*&\s*/g, ' \\; ')));
      return { kind: 'delim', beg: '{', end: '', body: { kind: 'eqArr', rows } };
    }
    if (envName === 'aligned' || envName === 'align' || envName === 'align*' || envName === 'gathered') {
      const rows = rawRows.map((r) => parseLatexMath(r.replace(/\s*&\s*/g, ' ')));
      return { kind: 'eqArr', rows };
    }
    const matrixRows = rawRows.map((r) => splitTopLevel(r, '&').map((cell) => parseLatexMath(cell)));
    const matNode: MathNode = { kind: 'matrix', rows: matrixRows };
    if (envName === 'pmatrix') return { kind: 'delim', beg: '(', end: ')', body: matNode };
    if (envName === 'bmatrix') return { kind: 'delim', beg: '[', end: ']', body: matNode };
    if (envName === 'Bmatrix') return { kind: 'delim', beg: '{', end: '}', body: matNode };
    if (envName === 'vmatrix') return { kind: 'delim', beg: '|', end: '|', body: matNode };
    if (envName === 'Vmatrix') return { kind: 'delim', beg: '‖', end: '‖', body: matNode };
    return matNode;
  };

  const parseAtom = (): MathNode => {
    if (++depth > 80) throw new Error('Công thức lồng quá sâu.');
    try {
      skipWs();
      if (pos >= s.length) return { kind: 'group', items: [] };

      const ch = s[pos];
      if (ch === '{') {
        pos++;
        const inner = parseSequence(['}']);
        if (s[pos] !== '}') throw new Error('Thiếu dấu } đóng nhóm.');
        pos++;
        return inner;
      }

      if (ch === '\\') {
        const cmd = readCommand();
        if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac') {
          const num = readRequiredArg();
          const den = readRequiredArg();
          return { kind: 'frac', num, den };
        }
        if (cmd === 'sqrt') {
          const deg = readOptionalBracketArg();
          const body = readRequiredArg();
          return { kind: 'rad', deg, body };
        }
        if (cmd === 'left') {
          const beg = readDelimChar();
          const body = parseSequence(['\\right']);
          if (s.slice(pos, pos + 6) !== '\\right') {
            throw new Error('Thiếu lệnh \\right tương ứng với \\left.');
          }
          pos += 6;
          const end = readDelimChar();
          return { kind: 'delim', beg, end, body };
        }
        if (cmd === 'begin') {
          const env = readPlainBracedText().trim();
          return parseEnvironment(env);
        }
        if (cmd === 'mathbb') {
          const txt = readPlainBracedText().trim();
          return { kind: 'run', text: txt, style: 'p', script: 'double-struck' };
        }
        if (cmd === 'mathcal') {
          const txt = readPlainBracedText().trim();
          return { kind: 'run', text: txt, style: 'i', script: 'script' };
        }
        if (cmd === 'mathbf' || cmd === 'boldsymbol' || cmd === 'textbf') {
          const txt = readPlainBracedText().trim();
          return { kind: 'run', text: txt, style: 'b' };
        }
        if (cmd === 'text' || cmd === 'mathrm' || cmd === 'operatorname' || cmd === 'mbox') {
          const txt = readPlainBracedText();
          return { kind: 'run', text: txt, style: 'p' };
        }
        if (cmd === 'vec' || cmd === 'overrightarrow') {
          const body = readRequiredArg();
          return { kind: 'acc', chr: '\u20D7', body };
        }
        if (cmd === 'widehat' || cmd === 'hat') {
          const body = readRequiredArg();
          return { kind: 'acc', chr: '\u0302', body };
        }
        if (cmd === 'widetilde' || cmd === 'tilde') {
          const body = readRequiredArg();
          return { kind: 'acc', chr: '\u0303', body };
        }
        if (cmd === 'overline' || cmd === 'bar') {
          const body = readRequiredArg();
          return { kind: 'bar', pos: 'top', body };
        }
        if (cmd === 'underline') {
          const body = readRequiredArg();
          return { kind: 'bar', pos: 'bot', body };
        }
        if (cmd === 'lim') {
          let limSub: MathNode | undefined;
          skipWs();
          if (s[pos] === '_') {
            pos++;
            limSub = readRequiredArg();
          }
          const limLabel: MathNode = { kind: 'run', text: 'lim', style: 'p' };
          const fName: MathNode = limSub ? { kind: 'limLow', base: limLabel, lim: limSub } : limLabel;
          // Capture limit expression until relation (=, <, >, \le, \ge) or delimiter end
          const arg = parseUntilRelation(['}', ']', '\\right']);
          return { kind: 'func', name: fName, body: arg };
        }
        if (NARY_OPS[cmd]) {
          let sub: MathNode | undefined;
          let sup: MathNode | undefined;
          for (let k = 0; k < 2; k++) {
            skipWs();
            if (s[pos] === '_' && !sub) {
              pos++;
              sub = readRequiredArg();
            } else if (s[pos] === '^' && !sup) {
              pos++;
              sup = readRequiredArg();
            }
          }
          const body = parseUntilRelation(['}', ']', '\\right']);
          return { kind: 'nary', chr: NARY_OPS[cmd], sub, sup, body };
        }
        if (KNOWN_FUNCS.has(cmd)) {
          return { kind: 'run', text: cmd, style: 'p' };
        }
        if (LATEX_SYMBOLS[cmd]) {
          const sym = LATEX_SYMBOLS[cmd];
          return { kind: 'run', text: sym.ch, style: sym.style || 'p' };
        }
        if (cmd === 'not') {
          skipWs();
          if (s[pos] === '\\') {
            const nextCmd = readCommand();
            if (nextCmd === 'in') return { kind: 'run', text: '∉', style: 'p' };
            if (nextCmd === 'subset') return { kind: 'run', text: '⊄', style: 'p' };
          }
          if (s[pos] === '=') {
            pos++;
            return { kind: 'run', text: '≠', style: 'p' };
          }
          return { kind: 'run', text: '¬', style: 'p' };
        }
        if (cmd === 'big' || cmd === 'Big' || cmd === 'bigg' || cmd === 'Bigg' || cmd === 'bigl' || cmd === 'bigr') {
          return { kind: 'run', text: readDelimChar(), style: 'p' };
        }
        throw new Error(`Lệnh LaTeX chưa được hỗ trợ trong OMML: \\${cmd}`);
      }

      // Numbers (upright run)
      if (/[0-9]/.test(ch)) {
        const start = pos;
        while (pos < s.length && /[0-9]/.test(s[pos])) pos++;
        return { kind: 'run', text: s.slice(start, pos), style: 'p' };
      }

      // Single ASCII variable letter (math italic)
      if (/[a-zA-Z]/.test(ch)) {
        pos++;
        return { kind: 'run', text: ch, style: 'i' };
      }

      // Prime apostrophe '
      if (ch === "'" || ch === '′') {
        pos++;
        return { kind: 'run', text: '′', style: 'p' };
      }

      // Minus sign -> true Unicode mathematical minus U+2212
      if (ch === '-' || ch === '\u2212') {
        pos++;
        return { kind: 'run', text: '\u2212', style: 'p' };
      }

      // Other punctuation / operators / Unicode chars
      pos++;
      const uprightChars = ch;
      return { kind: 'run', text: uprightChars, style: 'p' };
    } finally {
      depth--;
    }
  };

  const parseScripted = (): MathNode => {
    let base = parseAtom();
    let sub: MathNode | undefined;
    let sup: MathNode | undefined;
    while (true) {
      skipWs();
      if (s[pos] === '_' && !sub) {
        pos++;
        sub = readRequiredArg();
      } else if (s[pos] === '^' && !sup) {
        pos++;
        sup = readRequiredArg();
      } else {
        break;
      }
    }
    if (sub && sup) return { kind: 'subsup', base, sub, sup };
    if (sup) return { kind: 'sup', base, sup };
    if (sub) return { kind: 'sub', base, sub };
    return base;
  };

  const isStop = (stops: string[]): boolean => {
    skipWs();
    if (pos >= s.length) return true;
    for (const st of stops) {
      if (s.startsWith(st, pos)) return true;
    }
    return false;
  };

  const isRelationAhead = (): boolean => {
    skipWs();
    if (pos >= s.length) return true;
    const ch = s[pos];
    if (ch === '=' || ch === '<' || ch === '>' || ch === ';' || ch === ',') return true;
    const rest = s.slice(pos);
    return /^\\(le|leq|leqslant|ge|geq|geqslant|ne|neq|approx|equiv|Rightarrow|Leftrightarrow|iff|implies)\b/.test(rest);
  };

  const parseUntilRelation = (stops: string[]): MathNode => {
    const items: MathNode[] = [];
    while (!isStop(stops) && !isRelationAhead()) {
      const before = pos;
      items.push(parseScripted());
      if (pos === before) break;
    }
    return items.length === 1 ? items[0] : { kind: 'group', items };
  };

  const parseSequence = (stops: string[]): MathNode => {
    const items: MathNode[] = [];
    while (!isStop(stops)) {
      const before = pos;
      items.push(parseScripted());
      if (pos === before) break;
    }
    return items.length === 1 ? items[0] : { kind: 'group', items };
  };

  const root = parseSequence([]);
  skipWs();
  if (pos < s.length) {
    throw new Error(`Ký tự dư thừa ở cuối công thức: "${s.slice(pos, pos + 16)}"`);
  }
  return root;
}

// =============================================================================
// OMML XML Emitter
// =============================================================================

function emitRun(text: string, style: 'i' | 'p' | 'b' = 'p', script?: 'double-struck' | 'script'): string {
  if (!text) return '';
  const mPrParts: string[] = [];
  if (script) mPrParts.push(`<m:scr m:val="${script}"/>`);
  if (style === 'p' || style === 'b') {
    mPrParts.push(`<m:sty m:val="${style}"/>`);
  }
  const mRPr = mPrParts.length > 0 ? `<m:rPr>${mPrParts.join('')}</m:rPr>` : '';
  return `<m:r>${mRPr}${RPR_13PT}<m:t xml:space="preserve">${escXml(text)}</m:t></m:r>`;
}

function emitNode(node: MathNode): string {
  switch (node.kind) {
    case 'group':
      return node.items.map(emitNode).join('');

    case 'run':
      return emitRun(node.text, node.style || 'p', node.script);

    case 'frac':
      return (
        `<m:f><m:fPr><m:type m:val="bar"/><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:fPr>` +
        `<m:num>${emitNode(node.num)}</m:num>` +
        `<m:den>${emitNode(node.den)}</m:den></m:f>`
      );

    case 'rad': {
      const degHide = node.deg ? '0' : '1';
      return (
        `<m:rad><m:radPr><m:degHide m:val="${degHide}"/><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:radPr>` +
        `<m:deg>${node.deg ? emitNode(node.deg) : ''}</m:deg>` +
        `<m:e>${emitNode(node.body)}</m:e></m:rad>`
      );
    }

    case 'sup':
      return (
        `<m:sSup><m:sSupPr><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:sSupPr>` +
        `<m:e>${emitNode(node.base)}</m:e>` +
        `<m:sup>${emitNode(node.sup)}</m:sup></m:sSup>`
      );

    case 'sub':
      return (
        `<m:sSub><m:sSubPr><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:sSubPr>` +
        `<m:e>${emitNode(node.base)}</m:e>` +
        `<m:sub>${emitNode(node.sub)}</m:sub></m:sSub>`
      );

    case 'subsup':
      return (
        `<m:sSubSup><m:sSubSupPr><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:sSubSupPr>` +
        `<m:e>${emitNode(node.base)}</m:e>` +
        `<m:sub>${emitNode(node.sub)}</m:sub>` +
        `<m:sup>${emitNode(node.sup)}</m:sup></m:sSubSup>`
      );

    case 'nary': {
      const subHide = node.sub ? '0' : '1';
      const supHide = node.sup ? '0' : '1';
      return (
        `<m:nary><m:naryPr><m:chr m:val="${escXml(node.chr)}"/><m:limLoc m:val="subSup"/>` +
        `<m:subHide m:val="${subHide}"/><m:supHide m:val="${supHide}"/><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:naryPr>` +
        `<m:sub>${node.sub ? emitNode(node.sub) : ''}</m:sub>` +
        `<m:sup>${node.sup ? emitNode(node.sup) : ''}</m:sup>` +
        `<m:e>${emitNode(node.body)}</m:e></m:nary>`
      );
    }

    case 'func':
      return (
        `<m:func><m:funcPr><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:funcPr>` +
        `<m:fName>${emitNode(node.name)}</m:fName>` +
        `<m:e>${emitNode(node.body)}</m:e></m:func>`
      );

    case 'limLow':
      return (
        `<m:limLow><m:limLowPr><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:limLowPr>` +
        `<m:e>${emitNode(node.base)}</m:e>` +
        `<m:lim>${emitNode(node.lim)}</m:lim></m:limLow>`
      );

    case 'limUpp':
      return (
        `<m:limUpp><m:limUppPr><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:limUppPr>` +
        `<m:e>${emitNode(node.base)}</m:e>` +
        `<m:lim>${emitNode(node.lim)}</m:lim></m:limUpp>`
      );

    case 'acc':
      return (
        `<m:acc><m:accPr><m:chr m:val="${escXml(node.chr)}"/><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:accPr>` +
        `<m:e>${emitNode(node.body)}</m:e></m:acc>`
      );

    case 'bar':
      return (
        `<m:bar><m:barPr><m:pos m:val="${node.pos}"/><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:barPr>` +
        `<m:e>${emitNode(node.body)}</m:e></m:bar>`
      );

    case 'delim':
      return (
        `<m:d><m:dPr><m:begChr m:val="${escXml(node.beg)}"/><m:endChr m:val="${escXml(node.end)}"/><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:dPr>` +
        `<m:e>${emitNode(node.body)}</m:e></m:d>`
      );

    case 'eqArr':
      return (
        `<m:eqArr><m:eqArrPr><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:eqArrPr>` +
        node.rows.map((r) => `<m:e>${emitNode(r)}</m:e>`).join('') +
        `</m:eqArr>`
      );

    case 'matrix':
      return (
        `<m:m><m:mPr><m:ctrlPr>${RPR_13PT}</m:ctrlPr></m:mPr>` +
        node.rows
          .map((row) => `<m:mr>${row.map((cell) => `<m:e>${emitNode(cell)}</m:e>`).join('')}</m:mr>`)
          .join('') +
        `</m:m>`
      );
  }
}

export function latexToOmml(latex: string, displayMode = false): OmmlConvertResult {
  const cleaned = String(latex || '').trim();
  if (!cleaned) {
    return { ok: false, ommlXml: '', error: 'Công thức trống.' };
  }
  try {
    const ast = parseLatexMath(cleaned);
    const inner = emitNode(ast);
    const omml = `<m:oMath>${inner}</m:oMath>`;
    return {
      ok: true,
      ommlXml: displayMode ? `<m:oMathPara>${omml}</m:oMathPara>` : omml,
    };
  } catch (err) {
    return {
      ok: false,
      ommlXml: '',
      error: err instanceof Error ? err.message : 'Không chuyển đổi được công thức sang OMML.',
    };
  }
}
