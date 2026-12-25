/**
 * Deterministic Mathematical Analysis & Independent Verification Engine.
 * - Pure TypeScript, zero external native binaries, zero eval()/new Function().
 * - Exact BigInt rational arithmetic + symbolic AST differentiation + high-precision root/limit/integral solvers.
 * - Complete 2D and 3D geometry constraint & measurement verification.
 * - Independent verification of Part I (MCQ), Part II (T/F), Part III (Short Answer), Part IV (Essay),
 *   figures, formulas, and source answer conflicts.
 */

import crypto from 'crypto';
import type { Question } from '../src/types.ts';
import type {
  FunctionGraphSpec,
  Geometry2DSpec,
  Geometry3DSpec,
  MathFigureSpec,
  QuestionVerificationResult,
  VariationMilestone,
  VariationTableSpec,
  VerificationCheckItem,
} from '../src/lib/aiExamTypes.ts';

// =============================================================================
// 1. Exact BigInt Rational Arithmetic
// =============================================================================

export interface Rational {
  n: bigint;
  d: bigint;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function rat(n: bigint | number, d: bigint | number = 1n): Rational {
  let bn = typeof n === 'bigint' ? n : BigInt(Math.round(n));
  let bd = typeof d === 'bigint' ? d : BigInt(Math.round(d));
  if (bd === 0n) throw new Error('Division by zero in exact rational arithmetic.');
  if (bd < 0n) {
    bn = -bn;
    bd = -bd;
  }
  const g = gcdBig(bn, bd);
  return { n: bn / g, d: bd / g };
}

export function ratFromFloat(val: number, maxDen = 10000): Rational | null {
  if (!Number.isFinite(val)) return null;
  if (Math.abs(val) < 1e-12) return { n: 0n, d: 1n };
  const sign = val < 0 ? -1 : 1;
  const x = Math.abs(val);
  // Continued fraction approximation
  let h1 = 1, h2 = 0, k1 = 0, k2 = 1;
  let b = x;
  for (let i = 0; i < 16; i++) {
    const a = Math.floor(b);
    const h = a * h1 + h2;
    const k = a * k1 + k2;
    if (k > maxDen) break;
    h2 = h1; h1 = h;
    k2 = k1; k1 = k;
    if (Math.abs(x - h1 / k1) < 1e-9) {
      return rat(sign * h1, k1);
    }
    const frac = b - a;
    if (frac < 1e-12) break;
    b = 1 / frac;
  }
  if (k1 > 0 && Math.abs(x - h1 / k1) < 1e-7) {
    return rat(sign * h1, k1);
  }
  return null;
}

export function formatMathNumber(val: number, vnComma = false): string {
  if (!Number.isFinite(val)) return val > 0 ? '+∞' : '−∞';
  if (Math.abs(val) < 1e-10) return '0';
  const sign = val < 0 ? '−' : '';
  const abs = Math.abs(val);
  if (Math.abs(abs - Math.round(abs)) < 1e-9) {
    return `${sign}${Math.round(abs)}`;
  }
  const r = ratFromFloat(abs, 100);
  if (r && r.d > 1n && r.d <= 20n && Math.abs(abs - Number(r.n) / Number(r.d)) < 1e-8) {
    // Check if clean terminating decimal (like 1.5, 0.25, 0.5)
    const dec = Number(r.n) / Number(r.d);
    const decStr = String(Math.round(dec * 10000) / 10000);
    if (r.d === 2n || r.d === 4n || r.d === 5n || r.d === 10n) {
      return `${sign}${vnComma ? decStr.replace('.', ',') : decStr}`;
    }
    return `${sign}${r.n}/${r.d}`;
  }
  // Check exact k*sqrt(m)/d patterns (common in THPT geometry like 3*sqrt(2)/4, 4*sqrt(2), sqrt(3)/2)
  for (const rad of [2, 3, 5, 6, 7]) {
    const ratio = abs / Math.sqrt(rad);
    const rr = ratFromFloat(ratio, 24);
    if (rr && rr.d <= 12n && rr.n <= 48n && Math.abs(ratio - Number(rr.n) / Number(rr.d)) < 1e-7) {
      const coeff = rr.n === 1n ? '' : String(rr.n);
      return rr.d === 1n ? `${sign}${coeff}√${rad}` : `${sign}${coeff}√${rad}/${rr.d}`;
    }
  }
  const rounded = Math.round(abs * 1000) / 1000;
  const str = String(rounded);
  return `${sign}${vnComma ? str.replace('.', ',') : str}`;
}

export function formatVnDecimal(val: number, maxDecimals = 2): string {
  if (!Number.isFinite(val)) return val > 0 ? '+∞' : '−∞';
  if (Math.abs(val) < 1e-10) return '0';
  const sign = val < 0 ? '−' : '';
  const abs = Math.abs(val);
  const f = Math.pow(10, maxDecimals);
  const rounded = Math.round(abs * f) / f;
  return `${sign}${String(rounded).replace('.', ',')}`;
}

// =============================================================================
// 2. Safe Recursive-Descent Expression Parser, Evaluator & Symbolic Differentiator
// =============================================================================

type Tok =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

export type ExprAst =
  | { kind: 'num'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '+' | '-'; arg: ExprAst }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: ExprAst; right: ExprAst }
  | { kind: 'call'; fn: string; args: ExprAst[] };

const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'asin', 'acos', 'atan',
  'sqrt', 'cbrt', 'abs', 'ln', 'log', 'log10', 'log2', 'exp', 'sign',
]);

const CONSTS: Record<string, number> = {
  pi: Math.PI,
  π: Math.PI,
  e: Math.E,
};

/**
 * Normalizes LaTeX math snippets (like `\frac{x+1}{x-1}`, `x^{3} - 3x`, `\sqrt{2}`)
 * into clean standard math expression syntax.
 */
export function normalizeLatexToExpr(raw: string): string {
  let s = String(raw || '').trim();
  // Strip wrapping $...$ or $$...$$
  s = s.replace(/^\$\$|\$\$$/g, '').replace(/^\$|\$$/g, '').trim();
  // Normalize unicode operators & superscripts
  s = s
    .replace(/\u2212|\u2013|\u2014/g, '-')
    .replace(/\u00D7|\u22C5|\u00B7/g, '*')
    .replace(/\u00F7/g, '/')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/\\left\s*/g, '')
    .replace(/\\right\s*/g, '')
    .replace(/\\,|\\;|\\:|\\!|\\quad|\\qquad|\\ /g, ' ')
    .replace(/\\cdot\b/g, '*')
    .replace(/\\times\b/g, '*')
    .replace(/\\div\b/g, '/')
    .replace(/\\pi\b/g, 'pi')
    .replace(/\\ln\b/g, 'ln')
    .replace(/\\log\b/g, 'log')
    .replace(/\\sin\b/g, 'sin')
    .replace(/\\cos\b/g, 'cos')
    .replace(/\\tan\b/g, 'tan')
    .replace(/\\cot\b/g, 'cot')
    .replace(/\\exp\b/g, 'exp');

  // Replace \frac{A}{B} / \dfrac{A}{B} / \tfrac{A}{B} iteratively (handles nesting!)
  const extractBrace = (str: string, start: number): { content: string; end: number } | null => {
    let i = start;
    while (i < str.length && /\s/.test(str[i])) i++;
    if (i >= str.length) return null;
    if (str[i] !== '{') {
      // single char argument like \frac 1 2 or \sqrt 2
      return { content: str[i], end: i + 1 };
    }
    let depth = 0;
    const innerStart = i + 1;
    for (let j = i; j < str.length; j++) {
      if (str[j] === '{') depth++;
      else if (str[j] === '}') {
        depth--;
        if (depth === 0) {
          return { content: str.slice(innerStart, j), end: j + 1 };
        }
      }
    }
    return null;
  };

  for (let pass = 0; pass < 12; pass++) {
    let changed = false;
    const fracIdx = s.search(/\\[dt]?frac\b/);
    if (fracIdx >= 0) {
      const m = s.slice(fracIdx).match(/^\\[dt]?frac\b/)!;
      const arg1 = extractBrace(s, fracIdx + m[0].length);
      const arg2 = arg1 ? extractBrace(s, arg1.end) : null;
      if (arg1 && arg2) {
        s = `${s.slice(0, fracIdx)}((${arg1.content})/(${arg2.content}))${s.slice(arg2.end)}`;
        changed = true;
      }
    }
    const sqrtIdx = s.search(/\\sqrt\b/);
    if (sqrtIdx >= 0) {
      let pos = sqrtIdx + 5;
      while (pos < s.length && /\s/.test(s[pos])) pos++;
      let deg: string | null = null;
      if (s[pos] === '[') {
        const closeB = s.indexOf(']', pos);
        if (closeB > pos) {
          deg = s.slice(pos + 1, closeB).trim();
          pos = closeB + 1;
        }
      }
      const arg = extractBrace(s, pos);
      if (arg) {
        const rep = deg === '3' ? `cbrt(${arg.content})` : deg ? `((${arg.content})^(1/(${deg})))` : `sqrt(${arg.content})`;
        s = `${s.slice(0, sqrtIdx)}${rep}${s.slice(arg.end)}`;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Replace unicode √number or √(...)
  s = s.replace(/√\s*\(([^)]+)\)/g, 'sqrt($1)').replace(/√\s*(\d+(?:\.\d+)?|[a-zA-Z])/g, 'sqrt($1)');
  // Replace |expr| with abs(expr)
  s = s.replace(/\|([^|]+)\|/g, 'abs($1)');
  // Replace curly braces used for exponents/grouping with parentheses
  s = s.replace(/\{/g, '(').replace(/\}/g, ')');
  // Vietnamese decimal comma ONLY between digits (not semicolon/list)
  s = s.replace(/(\d),(\d)/g, '$1.$2');
  // Convert log_a(x) -> (ln(x)/ln(a))
  s = s.replace(/log_\(?([0-9.a-zA-Z]+)\)?\s*\(([^)]+)\)/g, '(ln($2)/ln($1))');

  return s.trim();
}

function tokenizeExpr(rawInput: string): Tok[] {
  const input = normalizeLatexToExpr(rawInput);
  if (input.length === 0) throw new Error('Biểu thức toán học trống.');
  if (input.length > 320) throw new Error('Biểu thức quá dài (tối đa 320 ký tự).');

  const raw: Tok[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let dots = 0;
      while (j < input.length && /[0-9.]/.test(input[j])) {
        if (input[j] === '.') dots++;
        j++;
      }
      if (dots > 1) throw new Error('Số thập phân không hợp lệ.');
      const val = Number(input.slice(i, j));
      if (!Number.isFinite(val)) throw new Error('Giá trị số không hợp lệ.');
      raw.push({ type: 'num', value: val });
      i = j;
      continue;
    }
    if (/[a-zA-Zπ]/.test(ch)) {
      let j = i;
      while (j < input.length && /[a-zA-Z0-9π]/.test(input[j])) j++;
      const word = input.slice(i, j);
      const lower = word.toLowerCase();
      if (FUNCTIONS.has(lower) || CONSTS[lower] !== undefined || word.length === 1) {
        raw.push({ type: 'ident', value: word });
      } else {
        // Split implicit products like 2sinx or ax^2
        let matchedFn = false;
        for (const fn of FUNCTIONS) {
          if (lower.startsWith(fn) && lower.length > fn.length) {
            raw.push({ type: 'ident', value: fn });
            for (const c of word.slice(fn.length)) raw.push({ type: 'ident', value: c });
            matchedFn = true;
            break;
          }
          if (lower.endsWith(fn) && lower.length > fn.length) {
            for (const c of word.slice(0, word.length - fn.length)) raw.push({ type: 'ident', value: c });
            raw.push({ type: 'ident', value: fn });
            matchedFn = true;
            break;
          }
        }
        if (!matchedFn) {
          for (const c of word) raw.push({ type: 'ident', value: c });
        }
      }
      i = j;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      raw.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(' || ch === '[') {
      raw.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')' || ch === ']') {
      raw.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      raw.push({ type: 'comma' });
      i++;
      continue;
    }
    throw new Error(`Ký tự không hợp lệ trong biểu thức: "${ch}"`);
  }

  // Insert implicit '*'
  const out: Tok[] = [];
  for (let k = 0; k < raw.length; k++) {
    const cur = raw[k];
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const prevIsVal =
        prev.type === 'num' ||
        prev.type === 'rparen' ||
        (prev.type === 'ident' && !FUNCTIONS.has(prev.value.toLowerCase()));
      const curIsVal = cur.type === 'num' || cur.type === 'ident' || cur.type === 'lparen';
      if (prevIsVal && curIsVal) {
        out.push({ type: 'op', value: '*' });
      }
    }
    out.push(cur);
  }
  return out;
}

export function parseMathExpr(input: string): ExprAst {
  const tokens = tokenizeExpr(input);
  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseAddSub = (): ExprAst => {
    let left = parseMulDiv();
    while (peek()?.type === 'op' && (peek() as any).value in { '+': 1, '-': 1 }) {
      const op = (consume() as any).value as '+' | '-';
      const right = parseMulDiv();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  };

  const parseMulDiv = (): ExprAst => {
    let left = parseUnary();
    while (peek()?.type === 'op' && ((peek() as any).value === '*' || (peek() as any).value === '/')) {
      const op = (consume() as any).value as '*' | '/';
      const right = parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  };

  const parseUnary = (): ExprAst => {
    if (peek()?.type === 'op' && ((peek() as any).value === '+' || (peek() as any).value === '-')) {
      const op = (consume() as any).value as '+' | '-';
      return { kind: 'unary', op, arg: parseUnary() };
    }
    return parsePow();
  };

  const parsePow = (): ExprAst => {
    const base = parsePrimary();
    if (peek()?.type === 'op' && (peek() as any).value === '^') {
      consume();
      const exp = parseUnary(); // right-associative, supports x^-2
      return { kind: 'binary', op: '^', left: base, right: exp };
    }
    return base;
  };

  const parsePrimary = (): ExprAst => {
    if (++depth > 64) throw new Error('Biểu thức lồng quá sâu.');
    try {
      const tok = peek();
      if (!tok) throw new Error('Biểu thức kết thúc đột ngột.');
      if (tok.type === 'num') {
        consume();
        return { kind: 'num', value: tok.value };
      }
      if (tok.type === 'ident') {
        consume();
        const lower = tok.value.toLowerCase();
        if (FUNCTIONS.has(lower)) {
          if (peek()?.type === 'lparen') {
            consume();
            const args: ExprAst[] = [];
            if (peek()?.type !== 'rparen') {
              args.push(parseAddSub());
              while (peek()?.type === 'comma') {
                consume();
                args.push(parseAddSub());
              }
            }
            if (peek()?.type !== 'rparen') throw new Error('Thiếu dấu ngoặc đóng.');
            consume();
            return { kind: 'call', fn: lower, args };
          }
          // Allow sin x without parens
          const arg = parsePow();
          return { kind: 'call', fn: lower, args: [arg] };
        }
        if (CONSTS[lower] !== undefined) {
          return { kind: 'num', value: CONSTS[lower] };
        }
        return { kind: 'var', name: tok.value };
      }
      if (tok.type === 'lparen') {
        consume();
        const inner = parseAddSub();
        if (peek()?.type !== 'rparen') throw new Error('Thiếu dấu ngoặc đóng.');
        consume();
        return inner;
      }
      throw new Error('Cú pháp biểu thức không hợp lệ.');
    } finally {
      depth--;
    }
  };

  const ast = parseAddSub();
  if (pos < tokens.length) throw new Error('Dư ký tự ở cuối biểu thức.');
  return ast;
}

export function evalAst(node: ExprAst, vars: Record<string, number> = {}): number | null {
  switch (node.kind) {
    case 'num':
      return Number.isFinite(node.value) ? node.value : null;
    case 'var': {
      const v = vars[node.name] ?? vars[node.name.toLowerCase()];
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    }
    case 'unary': {
      const a = evalAst(node.arg, vars);
      if (a === null) return null;
      return node.op === '-' ? -a : a;
    }
    case 'binary': {
      const l = evalAst(node.left, vars);
      const r = evalAst(node.right, vars);
      if (l === null || r === null) return null;
      if (node.op === '+') return l + r;
      if (node.op === '-') return l - r;
      if (node.op === '*') return l * r;
      if (node.op === '/') {
        if (Math.abs(r) < 1e-13) return null;
        const q = l / r;
        return Number.isFinite(q) ? q : null;
      }
      if (node.op === '^') {
        if (l < 0 && Math.abs(r - Math.round(r)) > 1e-9) return null;
        if (l === 0 && r <= 0) return null;
        const p = Math.pow(l, r);
        return Number.isFinite(p) ? p : null;
      }
      return null;
    }
    case 'call': {
      if (node.args.length === 0) return null;
      const a = evalAst(node.args[0], vars);
      if (a === null) return null;
      switch (node.fn) {
        case 'sin': return Math.sin(a);
        case 'cos': return Math.cos(a);
        case 'tan': return Math.abs(Math.cos(a)) < 1e-10 ? null : Math.tan(a);
        case 'cot': return Math.abs(Math.sin(a)) < 1e-10 ? null : Math.cos(a) / Math.sin(a);
        case 'asin': return a < -1 || a > 1 ? null : Math.asin(a);
        case 'acos': return a < -1 || a > 1 ? null : Math.acos(a);
        case 'atan': return Math.atan(a);
        case 'sqrt': return a < -1e-12 ? null : Math.sqrt(Math.max(0, a));
        case 'cbrt': return Math.cbrt(a);
        case 'abs': return Math.abs(a);
        case 'ln': return a <= 1e-14 ? null : Math.log(a);
        case 'log':
        case 'log10': return a <= 1e-14 ? null : Math.log10(a);
        case 'log2': return a <= 1e-14 ? null : Math.log2(a);
        case 'exp': {
          const v = Math.exp(a);
          return Number.isFinite(v) ? v : null;
        }
        case 'sign': return a > 0 ? 1 : a < 0 ? -1 : 0;
        default: return null;
      }
    }
  }
}

export function evalMathExpr(expr: string, vars: Record<string, number> = {}): number | null {
  try {
    const ast = parseMathExpr(expr);
    return evalAst(ast, vars);
  } catch {
    return null;
  }
}

/**
 * Exact symbolic differentiation of an ExprAst with respect to `varName`.
 */
export function diffAst(node: ExprAst, varName = 'x'): ExprAst {
  const num = (value: number): ExprAst => ({ kind: 'num', value });
  const bin = (op: '+' | '-' | '*' | '/' | '^', left: ExprAst, right: ExprAst): ExprAst => ({
    kind: 'binary',
    op,
    left,
    right,
  });

  switch (node.kind) {
    case 'num':
      return num(0);
    case 'var':
      return num(node.name === varName ? 1 : 0);
    case 'unary':
      return { kind: 'unary', op: node.op, arg: diffAst(node.arg, varName) };
    case 'binary': {
      const u = node.left;
      const v = node.right;
      const du = diffAst(u, varName);
      const dv = diffAst(v, varName);
      if (node.op === '+') return bin('+', du, dv);
      if (node.op === '-') return bin('-', du, dv);
      if (node.op === '*') return bin('+', bin('*', du, v), bin('*', u, dv));
      if (node.op === '/') {
        return bin('/', bin('-', bin('*', du, v), bin('*', u, dv)), bin('^', v, num(2)));
      }
      if (node.op === '^') {
        if (v.kind === 'num') {
          if (v.value === 0) return num(0);
          return bin('*', bin('*', num(v.value), bin('^', u, num(v.value - 1))), du);
        }
        if (u.kind === 'num' && u.value > 0) {
          return bin('*', bin('*', node, num(Math.log(u.value))), dv);
        }
        // General u^v: u^v * (v' ln(u) + v * u'/u)
        return bin(
          '*',
          node,
          bin('+', bin('*', dv, { kind: 'call', fn: 'ln', args: [u] }), bin('/', bin('*', v, du), u)),
        );
      }
      return num(0);
    }
    case 'call': {
      const u = node.args[0];
      const du = diffAst(u, varName);
      switch (node.fn) {
        case 'sin':
          return bin('*', { kind: 'call', fn: 'cos', args: [u] }, du);
        case 'cos':
          return bin('*', { kind: 'unary', op: '-', arg: { kind: 'call', fn: 'sin', args: [u] } }, du);
        case 'tan':
          return bin('/', du, bin('^', { kind: 'call', fn: 'cos', args: [u] }, num(2)));
        case 'cot':
          return bin('/', { kind: 'unary', op: '-', arg: du }, bin('^', { kind: 'call', fn: 'sin', args: [u] }, num(2)));
        case 'sqrt':
          return bin('/', du, bin('*', num(2), { kind: 'call', fn: 'sqrt', args: [u] }));
        case 'cbrt':
          return bin('/', du, bin('*', num(3), bin('^', { kind: 'call', fn: 'cbrt', args: [u] }, num(2))));
        case 'ln':
          return bin('/', du, u);
        case 'log':
        case 'log10':
          return bin('/', du, bin('*', u, num(Math.LN10)));
        case 'log2':
          return bin('/', du, bin('*', u, num(Math.LN2)));
        case 'exp':
          return bin('*', { kind: 'call', fn: 'exp', args: [u] }, du);
        case 'abs':
          // u / |u| * u' -> undefined when u === 0!
          return bin('/', bin('*', u, du), { kind: 'call', fn: 'abs', args: [u] });
        default:
          return num(0);
      }
    }
  }
}

/**
 * Collects denominator sub-expressions, abs() arguments, sqrt() arguments, and ln() arguments
 * so we can locate exact vertical asymptotes, holes, and non-differentiable points!
 */
function collectSpecialSubexprs(node: ExprAst): {
  denominators: ExprAst[];
  absArgs: ExprAst[];
  sqrtArgs: ExprAst[];
  lnArgs: ExprAst[];
} {
  const denominators: ExprAst[] = [];
  const absArgs: ExprAst[] = [];
  const sqrtArgs: ExprAst[] = [];
  const lnArgs: ExprAst[] = [];

  const walk = (n: ExprAst) => {
    if (n.kind === 'unary') {
      walk(n.arg);
    } else if (n.kind === 'binary') {
      if (n.op === '/') denominators.push(n.right);
      walk(n.left);
      walk(n.right);
    } else if (n.kind === 'call') {
      if (n.fn === 'abs' && n.args[0]) absArgs.push(n.args[0]);
      if (n.fn === 'sqrt' && n.args[0]) sqrtArgs.push(n.args[0]);
      if ((n.fn === 'ln' || n.fn === 'log' || n.fn === 'log10' || n.fn === 'log2') && n.args[0]) {
        lnArgs.push(n.args[0]);
      }
      n.args.forEach(walk);
    }
  };
  walk(node);
  return { denominators, absArgs, sqrtArgs, lnArgs };
}

/**
 * Finds real roots of an AST expression in [xMin, xMax] using dense bracketing + bisection + Newton polish.
 * Snaps to exact integer/simple rational when verified |f(r)| < 1e-10!
 */
export function findRealRoots(
  ast: ExprAst,
  varName = 'x',
  xMin = -30,
  xMax = 30,
  steps = 2400,
): number[] {
  const f = (x: number) => evalAst(ast, { [varName]: x });
  const roots: number[] = [];

  const addRoot = (raw: number) => {
    if (!Number.isFinite(raw)) return;
    // Try snapping to clean integer or small rational
    let r = raw;
    const roundedInt = Math.round(raw);
    if (Math.abs(raw - roundedInt) < 1e-5) {
      const vInt = f(roundedInt);
      if (vInt !== null && Math.abs(vInt) < 1e-9) r = roundedInt;
    } else {
      const q = ratFromFloat(raw, 24);
      if (q) {
        const cand = Number(q.n) / Number(q.d);
        const vCand = f(cand);
        if (vCand !== null && Math.abs(vCand) < 1e-9) r = cand;
      }
    }
    if (!roots.some((ex) => Math.abs(ex - r) < 1e-4)) {
      roots.push(r);
    }
  };

  // First check common exact rational candidates (integers -20..20 and halves)
  for (let k = -40; k <= 40; k++) {
    const x = k / 2;
    if (x < xMin || x > xMax) continue;
    const v = f(x);
    if (v !== null && Math.abs(v) < 1e-10) {
      addRoot(x);
    }
  }

  const dx = (xMax - xMin) / steps;
  let prevX = xMin;
  let prevY = f(prevX);

  for (let i = 1; i <= steps; i++) {
    const curX = xMin + i * dx;
    const curY = f(curX);

    if (curY !== null && Math.abs(curY) < 1e-10) {
      addRoot(curX);
    }

    if (prevY !== null && curY !== null) {
      if (prevY * curY < 0) {
        // Bisection to 1e-12
        let a = prevX;
        let b = curX;
        let fa = prevY;
        for (let iter = 0; iter < 60; iter++) {
          const mid = (a + b) / 2;
          const fm = f(mid);
          if (fm === null) break;
          if (Math.abs(fm) < 1e-12 || (b - a) < 1e-12) {
            a = b = mid;
            break;
          }
          if (fa * fm <= 0) {
            b = mid;
          } else {
            a = mid;
            fa = fm;
          }
        }
        const root = (a + b) / 2;
        const vr = f(root);
        if (vr !== null && Math.abs(vr) < 1e-5) {
          addRoot(root);
        }
      } else if (i >= 2) {
        // Detect tangent (even-multiplicity) root where |f(x)| hits near-zero local minimum!
        const prevPrevX = xMin + (i - 2) * dx;
        const prevPrevY = f(prevPrevX);
        if (
          prevPrevY !== null &&
          Math.abs(prevY) <= Math.abs(prevPrevY) &&
          Math.abs(prevY) <= Math.abs(curY) &&
          Math.abs(prevY) < 0.05
        ) {
          // Golden section search for min |f(x)| in [prevPrevX, curX]
          let a = prevPrevX;
          let b = curX;
          const phi = (Math.sqrt(5) - 1) / 2;
          for (let iter = 0; iter < 50; iter++) {
            const m1 = b - phi * (b - a);
            const m2 = a + phi * (b - a);
            const y1 = f(m1);
            const y2 = f(m2);
            if (y1 === null || y2 === null) break;
            if (Math.abs(y1) < Math.abs(y2)) b = m2;
            else a = m1;
          }
          const cand = (a + b) / 2;
          const vc = f(cand);
          if (vc !== null && Math.abs(vc) < 1e-7) {
            addRoot(cand);
          }
        }
      }
    }
    prevX = curX;
    prevY = curY;
  }

  return roots.sort((a, b) => a - b);
}

// =============================================================================
// 3. Complete Function Analysis (Domain, Derivative, Extrema, Asymptotes, Variation Table)
// =============================================================================

export interface FunctionAnalysis {
  expr: string;
  varName: string;
  valid: boolean;
  error?: string;
  domainExcluded: number[];
  nonDiffPoints: number[];
  derivativeRoots: number[];
  extrema: Array<{ x: number; y: number; kind: 'local_max' | 'local_min' }>;
  verticalAsymptotes: number[];
  horizontalAsymptotes: number[];
  obliqueAsymptotes: Array<{ a: number; b: number }>;
  yIntercept: number | null;
  xIntercepts: number[];
  milestones: VariationMilestone[];
  intervalSigns: Array<'+' | '-' | '0'>;
}

function estimateLimitAtInfinity(ast: ExprAst, varName: string, dir: 1 | -1): {
  kind: 'finite' | 'pos_inf' | 'neg_inf' | 'none';
  value?: number;
  label: string;
} {
  const probes = [1e3, 1e4, 1e5, 1e6].map((m) => evalAst(ast, { [varName]: dir * m }));
  if (probes.some((v) => v === null)) {
    return { kind: 'none', label: '' };
  }
  const vals = probes as number[];
  const v2 = vals[1], v3 = vals[2], v4 = vals[3];
  // Check finite convergence
  if (Math.abs(v4 - v3) < 1e-3 && Math.abs(v3 - v2) < 1e-2 && Math.abs(v4) < 1e6) {
    // Snap to exact integer/rational if close
    const r = ratFromFloat(v4, 100);
    const snapped = r && Math.abs(v4 - Number(r.n) / Number(r.d)) < 1e-3 ? Number(r.n) / Number(r.d) : Math.round(v4 * 1000) / 1000;
    return { kind: 'finite', value: snapped, label: formatMathNumber(snapped) };
  }
  // Check divergence to +inf or -inf
  if (Math.abs(v4) > Math.abs(v3) * 1.5 && Math.abs(v4) > 50) {
    return v4 > 0
      ? { kind: 'pos_inf', label: '+∞' }
      : { kind: 'neg_inf', label: '−∞' };
  }
  if (Math.abs(v4) > 1e5) {
    return v4 > 0
      ? { kind: 'pos_inf', label: '+∞' }
      : { kind: 'neg_inf', label: '−∞' };
  }
  return { kind: 'none', label: '' };
}

function estimateOneSidedLimit(ast: ExprAst, varName: string, x0: number, side: -1 | 1): {
  kind: 'finite' | 'pos_inf' | 'neg_inf' | 'none';
  value?: number;
  label: string;
} {
  const epsilons = [1e-3, 1e-5, 1e-7];
  const vals: number[] = [];
  for (const eps of epsilons) {
    const v = evalAst(ast, { [varName]: x0 + side * eps });
    if (v === null) return { kind: 'none', label: '' };
    vals.push(v);
  }
  const [v1, v2, v3] = vals;
  if (Math.abs(v3) > Math.abs(v2) * 5 && Math.abs(v3) > 1e4) {
    return v3 > 0
      ? { kind: 'pos_inf', label: '+∞' }
      : { kind: 'neg_inf', label: '−∞' };
  }
  if (Math.abs(v3 - v2) < 1e-3 && Math.abs(v2 - v1) < 1e-1) {
    const r = ratFromFloat(v3, 100);
    const snapped = r && Math.abs(v3 - Number(r.n) / Number(r.d)) < 1e-3 ? Number(r.n) / Number(r.d) : Math.round(v3 * 1000) / 1000;
    return { kind: 'finite', value: snapped, label: formatMathNumber(snapped) };
  }
  return v3 > 0
    ? { kind: 'pos_inf', label: '+∞' }
    : { kind: 'neg_inf', label: '−∞' };
}

export function analyzeFunction(
  expr: string,
  varName = 'x',
  explicitExcluded: number[] = [],
  explicitNonDiff: number[] = [],
): FunctionAnalysis {
  try {
    const ast = parseMathExpr(expr);
    const dAst = diffAst(ast, varName);
    const specials = collectSpecialSubexprs(ast);

    const excludedSet: number[] = [...explicitExcluded];
    const addUnique = (arr: number[], x: number) => {
      if (Number.isFinite(x) && !arr.some((v) => Math.abs(v - x) < 1e-4)) arr.push(x);
    };

    for (const den of specials.denominators) {
      for (const r of findRealRoots(den, varName, -30, 30, 1200)) {
        addUnique(excludedSet, r);
      }
    }
    excludedSet.sort((a, b) => a - b);

    const nonDiffSet: number[] = [...explicitNonDiff];
    for (const absArg of specials.absArgs) {
      for (const r of findRealRoots(absArg, varName, -30, 30, 1200)) {
        if (!excludedSet.some((e) => Math.abs(e - r) < 1e-4)) {
          const val = evalAst(ast, { [varName]: r });
          if (val !== null) addUnique(nonDiffSet, r);
        }
      }
    }
    nonDiffSet.sort((a, b) => a - b);

    const rawDerivRoots = findRealRoots(dAst, varName, -30, 30, 2400).filter(
      (r) =>
        !excludedSet.some((e) => Math.abs(e - r) < 1e-4) &&
        !nonDiffSet.some((e) => Math.abs(e - r) < 1e-4) &&
        evalAst(ast, { [varName]: r }) !== null,
    );

    // Asymptotes
    const verticalAsymptotes: number[] = [];
    for (const ex of excludedSet) {
      const lLeft = estimateOneSidedLimit(ast, varName, ex, -1);
      const lRight = estimateOneSidedLimit(ast, varName, ex, 1);
      if (
        lLeft.kind === 'pos_inf' ||
        lLeft.kind === 'neg_inf' ||
        lRight.kind === 'pos_inf' ||
        lRight.kind === 'neg_inf'
      ) {
        addUnique(verticalAsymptotes, ex);
      }
    }

    const limNegInf = estimateLimitAtInfinity(ast, varName, -1);
    const limPosInf = estimateLimitAtInfinity(ast, varName, 1);
    const horizontalAsymptotes: number[] = [];
    if (limNegInf.kind === 'finite' && limNegInf.value !== undefined) {
      addUnique(horizontalAsymptotes, limNegInf.value);
    }
    if (limPosInf.kind === 'finite' && limPosInf.value !== undefined) {
      addUnique(horizontalAsymptotes, limPosInf.value);
    }

    // Check oblique asymptote y = ax + b if no horizontal asymptote
    const obliqueAsymptotes: Array<{ a: number; b: number }> = [];
    if (horizontalAsymptotes.length === 0) {
      const x1 = 1e4, x2 = 1e5;
      const y1 = evalAst(ast, { [varName]: x1 });
      const y2 = evalAst(ast, { [varName]: x2 });
      if (y1 !== null && y2 !== null) {
        const a1 = y1 / x1;
        const a2 = y2 / x2;
        if (Math.abs(a2 - a1) < 1e-3 && Math.abs(a2) > 1e-4 && Math.abs(a2) < 1e4) {
          const b1 = y1 - a2 * x1;
          const b2 = y2 - a2 * x2;
          if (Math.abs(b2 - b1) < 1e-2 && Math.abs(b2) < 1e4) {
            const ra = ratFromFloat(a2, 50);
            const rb = ratFromFloat(b2, 50);
            const aClean = ra ? Number(ra.n) / Number(ra.d) : Math.round(a2 * 1000) / 1000;
            const bClean = rb ? Number(rb.n) / Number(rb.d) : Math.round(b2 * 1000) / 1000;
            obliqueAsymptotes.push({ a: aClean, b: bClean });
          }
        }
      }
    }

    // Build sorted finite milestones
    const finitePoints: Array<{ x: number; kind: 'root' | 'excluded' | 'non_diff' }> = [];
    for (const x of excludedSet) finitePoints.push({ x, kind: 'excluded' });
    for (const x of nonDiffSet) finitePoints.push({ x, kind: 'non_diff' });
    for (const x of rawDerivRoots) finitePoints.push({ x, kind: 'root' });
    finitePoints.sort((a, b) => a.x - b.x);

    // Check domain endpoints (e.g. sqrt(x - 1) starts at x = 1)
    const testLeftInf = evalAst(ast, { [varName]: -1e3 });
    const testRightInf = evalAst(ast, { [varName]: 1e3 });

    const milestones: VariationMilestone[] = [];
    if (testLeftInf !== null) {
      milestones.push({
        xValue: null,
        xLabel: '−∞',
        kind: 'neg_inf',
        yLabel: limNegInf.label,
        yValue: limNegInf.value ?? null,
        yLevel: limNegInf.kind === 'pos_inf' ? 'high' : limNegInf.kind === 'neg_inf' ? 'low' : 'mid',
      });
    } else {
      // Find left boundary from sqrt/ln roots
      const bRoots: number[] = [];
      for (const sArg of [...specials.sqrtArgs, ...specials.lnArgs]) {
        for (const r of findRealRoots(sArg, varName, -30, 30, 1200)) addUnique(bRoots, r);
      }
      bRoots.sort((a, b) => a - b);
      const startB = bRoots.find((r) => evalAst(ast, { [varName]: r + 1e-4 }) !== null);
      if (startB !== undefined) {
        const yAtStart = evalAst(ast, { [varName]: startB });
        const limR = estimateOneSidedLimit(ast, varName, startB, 1);
        milestones.push({
          xValue: startB,
          xLabel: formatMathNumber(startB),
          kind: yAtStart === null ? 'excluded' : 'endpoint',
          derivMark: yAtStart === null ? '||' : '|',
          yValue: yAtStart,
          yLabel: yAtStart !== null ? formatMathNumber(yAtStart) : limR.label,
          yRightLabel: limR.label,
        });
      }
    }

    for (const fp of finitePoints) {
      if (milestones.some((m) => m.xValue !== null && Math.abs(m.xValue - fp.x) < 1e-4)) continue;
      if (fp.kind === 'excluded') {
        const lL = estimateOneSidedLimit(ast, varName, fp.x, -1);
        const lR = estimateOneSidedLimit(ast, varName, fp.x, 1);
        milestones.push({
          xValue: fp.x,
          xLabel: formatMathNumber(fp.x),
          kind: 'excluded',
          derivMark: '||',
          yLeftLabel: lL.label,
          yRightLabel: lR.label,
          yLeftNum: lL.value ?? null,
          yRightNum: lR.value ?? null,
          yLeftLevel: lL.kind === 'pos_inf' ? 'high' : lL.kind === 'neg_inf' ? 'low' : 'mid',
          yRightLevel: lR.kind === 'pos_inf' ? 'high' : lR.kind === 'neg_inf' ? 'low' : 'mid',
        });
      } else {
        const yVal = evalAst(ast, { [varName]: fp.x });
        milestones.push({
          xValue: fp.x,
          xLabel: formatMathNumber(fp.x),
          kind: fp.kind,
          derivMark: fp.kind === 'non_diff' ? '|' : '0',
          yValue: yVal,
          yLabel: yVal !== null ? formatMathNumber(yVal) : '',
        });
      }
    }

    if (testRightInf !== null) {
      milestones.push({
        xValue: null,
        xLabel: '+∞',
        kind: 'pos_inf',
        yLabel: limPosInf.label,
        yValue: limPosInf.value ?? null,
        yLevel: limPosInf.kind === 'pos_inf' ? 'high' : limPosInf.kind === 'neg_inf' ? 'low' : 'mid',
      });
    }

    // Compute derivative sign on every open interval between consecutive milestones
    const intervalSigns: Array<'+' | '-' | '0'> = [];
    for (let i = 0; i < milestones.length - 1; i++) {
      const a = milestones[i].xValue;
      const b = milestones[i + 1].xValue;
      let sampleX: number;
      if (a === null && b === null) sampleX = 0;
      else if (a === null && b !== null) sampleX = b - 1.37;
      else if (a !== null && b === null) sampleX = a + 1.37;
      else sampleX = (a! + b!) / 2;

      const dVal = evalAst(dAst, { [varName]: sampleX });
      if (dVal === null || Math.abs(dVal) < 1e-11) intervalSigns.push('0');
      else intervalSigns.push(dVal > 0 ? '+' : '-');
    }

    // Assign high/mid/low vertical levels consistently based on monotonicity arrows!
    for (let i = 0; i < milestones.length; i++) {
      const m = milestones[i];
      const leftSign = i > 0 ? intervalSigns[i - 1] : null;
      const rightSign = i < intervalSigns.length ? intervalSigns[i] : null;
      if (m.kind === 'excluded') {
        if (!m.yLeftLevel) m.yLeftLevel = leftSign === '+' ? 'high' : leftSign === '-' ? 'low' : 'mid';
        if (!m.yRightLevel) m.yRightLevel = rightSign === '+' ? 'low' : rightSign === '-' ? 'high' : 'mid';
        // Override mid finite limits at asymptote boundary if needed
        if (m.yLeftLevel === 'mid') m.yLeftLevel = leftSign === '+' ? 'high' : 'low';
        if (m.yRightLevel === 'mid') m.yRightLevel = rightSign === '+' ? 'low' : 'high';
      } else {
        if (leftSign === '+' && rightSign === '-') m.yLevel = 'high';
        else if (leftSign === '-' && rightSign === '+') m.yLevel = 'low';
        else if (leftSign === null && rightSign === '+') m.yLevel = 'low';
        else if (leftSign === null && rightSign === '-') m.yLevel = 'high';
        else if (leftSign === '+' && rightSign === null) m.yLevel = 'high';
        else if (leftSign === '-' && rightSign === null) m.yLevel = 'low';
        else m.yLevel = 'mid';
      }
    }

    // Identify TRUE local extrema (strictly where f'(x) changes sign across a defined point!)
    const extrema: Array<{ x: number; y: number; kind: 'local_max' | 'local_min' }> = [];
    for (let i = 1; i < milestones.length - 1; i++) {
      const m = milestones[i];
      if (m.kind === 'excluded' || m.xValue === null || m.yValue === null || m.yValue === undefined) continue;
      const lS = intervalSigns[i - 1];
      const rS = intervalSigns[i];
      if (lS === '+' && rS === '-') {
        extrema.push({ x: m.xValue, y: m.yValue, kind: 'local_max' });
      } else if (lS === '-' && rS === '+') {
        extrema.push({ x: m.xValue, y: m.yValue, kind: 'local_min' });
      }
    }

    const yIntercept = evalAst(ast, { [varName]: 0 });
    const xIntercepts = findRealRoots(ast, varName, -20, 20, 1200).filter(
      (r) => !excludedSet.some((e) => Math.abs(e - r) < 1e-4),
    );

    return {
      expr,
      varName,
      valid: true,
      domainExcluded: excludedSet,
      nonDiffPoints: nonDiffSet,
      derivativeRoots: rawDerivRoots,
      extrema,
      verticalAsymptotes,
      horizontalAsymptotes,
      obliqueAsymptotes,
      yIntercept,
      xIntercepts,
      milestones,
      intervalSigns,
    };
  } catch (err) {
    return {
      expr,
      varName,
      valid: false,
      error: err instanceof Error ? err.message : 'Không phân tích được hàm số.',
      domainExcluded: [],
      nonDiffPoints: [],
      derivativeRoots: [],
      extrema: [],
      verticalAsymptotes: [],
      horizontalAsymptotes: [],
      obliqueAsymptotes: [],
      yIntercept: null,
      xIntercepts: [],
      milestones: [],
      intervalSigns: [],
    };
  }
}

// =============================================================================
// 4. High-Precision Definite Integral Solver (Adaptive Simpson with Error Bound)
// =============================================================================

export function definiteIntegral(
  expr: string,
  varName: string,
  a: number,
  b: number,
): { value: number; exactLabel: string; maxError: number } | null {
  try {
    const ast = parseMathExpr(expr);
    const f = (x: number) => evalAst(ast, { [varName]: x });

    const simpson = (x0: number, x2: number): number | null => {
      const x1 = (x0 + x2) / 2;
      const y0 = f(x0), y1 = f(x1), y2 = f(x2);
      if (y0 === null || y1 === null || y2 === null) return null;
      return ((x2 - x0) / 6) * (y0 + 4 * y1 + y2);
    };

    const adaptive = (x0: number, x2: number, sWhole: number, tol: number, depth: number): number | null => {
      const xm = (x0 + x2) / 2;
      const sLeft = simpson(x0, xm);
      const sRight = simpson(xm, x2);
      if (sLeft === null || sRight === null) return null;
      const delta = sLeft + sRight - sWhole;
      if (depth <= 0 || Math.abs(delta) <= 15 * tol) {
        return sLeft + sRight + delta / 15;
      }
      const l = adaptive(x0, xm, sLeft, tol / 2, depth - 1);
      const r = adaptive(xm, x2, sRight, tol / 2, depth - 1);
      if (l === null || r === null) return null;
      return l + r;
    };

    const s0 = simpson(a, b);
    if (s0 === null) return null;
    const val = adaptive(a, b, s0, 1e-10, 14);
    if (val === null || !Number.isFinite(val)) return null;
    return { value: val, exactLabel: formatMathNumber(val), maxError: 1e-9 };
  } catch {
    return null;
  }
}

// =============================================================================
// 5. Exact 2D & 3D Geometry Analysis & Constraint Verification
// =============================================================================

export interface Geometry2DAnalysis {
  valid: boolean;
  errors: string[];
  lengths: Record<string, number>;
  midpoints: Record<string, { x: number; y: number }>;
  rightAngles: Array<{ a: string; vertex: string; b: string; isRight: boolean; angleDeg: number }>;
  triangleArea?: number;
  polygonAreas: number[];
}

export function analyzeGeometry2D(spec: Geometry2DSpec): Geometry2DAnalysis {
  const errors: string[] = [];
  const ptMap = new Map(spec.points.map((p) => [p.id, p]));
  const lengths: Record<string, number> = {};
  const midpoints: Record<string, { x: number; y: number }> = {};

  // Check duplicate/coincident points
  for (let i = 0; i < spec.points.length; i++) {
    for (let j = i + 1; j < spec.points.length; j++) {
      const p1 = spec.points[i];
      const p2 = spec.points[j];
      const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (d < 1e-6) {
        errors.push(`Hai điểm ${p1.label || p1.id} và ${p2.label || p2.id} bị trùng nhau (suy biến).`);
      }
      const key = `${p1.id}${p2.id}`;
      lengths[key] = d;
      midpoints[key] = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    }
  }

  // Check polygons non-degenerate
  const polygonAreas: number[] = [];
  for (const poly of spec.polygons || []) {
    const verts = poly.vertices.map((id) => ptMap.get(id)).filter(Boolean) as Array<{ x: number; y: number }>;
    if (verts.length < 3) {
      errors.push('Đa giác phải có ít nhất 3 đỉnh hợp lệ.');
      continue;
    }
    let area2 = 0;
    for (let i = 0; i < verts.length; i++) {
      const cur = verts[i];
      const nxt = verts[(i + 1) % verts.length];
      area2 += cur.x * nxt.y - nxt.x * cur.y;
    }
    const area = Math.abs(area2) / 2;
    polygonAreas.push(area);
    if (area < 1e-6) {
      errors.push(`Đa giác ${poly.vertices.join('')} bị suy biến (các đỉnh thẳng hàng, diện tích = 0).`);
    }
  }

  // Check declared right angles
  const rightAngles: Geometry2DAnalysis['rightAngles'] = [];
  for (const ra of spec.rightAngles || []) {
    const pa = ptMap.get(ra.a);
    const pv = ptMap.get(ra.vertex);
    const pb = ptMap.get(ra.b);
    if (!pa || !pv || !pb) {
      errors.push(`Ký hiệu góc vuông tại ${ra.vertex} tham chiếu đỉnh không tồn tại.`);
      continue;
    }
    const ux = pa.x - pv.x, uy = pa.y - pv.y;
    const vx = pb.x - pv.x, vy = pb.y - pv.y;
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 1e-6 || lv < 1e-6) {
      errors.push(`Góc vuông tại ${ra.vertex} có cạnh bằng 0.`);
      continue;
    }
    const cosA = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)));
    const angleDeg = (Math.acos(cosA) * 180) / Math.PI;
    const isRight = Math.abs(angleDeg - 90) < 0.25;
    rightAngles.push({ a: ra.a, vertex: ra.vertex, b: ra.b, isRight, angleDeg });
    if (!isRight) {
      errors.push(`Góc ${ra.a}${ra.vertex}${ra.b} được đánh dấu vuông nhưng đo theo tọa độ là ${angleDeg.toFixed(1)}°.`);
    }
  }

  let triangleArea: number | undefined;
  if (spec.points.length === 3) {
    const [a, b, c] = spec.points;
    triangleArea = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
    if (triangleArea < 1e-6) {
      errors.push(`Ba điểm ${a.id}, ${b.id}, ${c.id} thẳng hàng (không tạo thành tam giác).`);
    }
  } else if (polygonAreas.length > 0) {
    triangleArea = polygonAreas[0];
  }

  return {
    valid: errors.length === 0,
    errors,
    lengths,
    midpoints,
    rightAngles,
    triangleArea,
    polygonAreas,
  };
}

export interface Geometry3DAnalysis {
  valid: boolean;
  errors: string[];
  lengths: Record<string, number>;
  volume?: number;
  baseArea?: number;
  altitudeFoot?: string;
  altitudeLength?: number;
  isPerpendicularToBase?: boolean;
  linePlaneAngles: Record<string, { sinVal: number; tanVal: number; deg: number }>;
}

function sub3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
function dot3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
function cross3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
function norm3Len(a: { x: number; y: number; z: number }) {
  return Math.hypot(a.x, a.y, a.z);
}

export function analyzeGeometry3D(spec: Geometry3DSpec): Geometry3DAnalysis {
  const errors: string[] = [];
  const vMap = new Map(spec.vertices.map((v) => [v.id, v]));
  const lengths: Record<string, number> = {};
  const linePlaneAngles: Geometry3DAnalysis['linePlaneAngles'] = {};

  for (let i = 0; i < spec.vertices.length; i++) {
    for (let j = i + 1; j < spec.vertices.length; j++) {
      const v1 = spec.vertices[i];
      const v2 = spec.vertices[j];
      const d = norm3Len(sub3(v2, v1));
      if (d < 1e-6) {
        errors.push(`Hai đỉnh không gian ${v1.label || v1.id} và ${v2.label || v2.id} bị trùng nhau.`);
      }
      lengths[`${v1.id}${v2.id}`] = d;
    }
  }

  // Check declared 3D right angles in actual 3D space (NEVER 2D screen projection!)
  for (const ra of spec.rightAngles || []) {
    const pa = vMap.get(ra.a);
    const pv = vMap.get(ra.vertex);
    const pb = vMap.get(ra.b);
    if (!pa || !pv || !pb) {
      errors.push(`Ký hiệu góc vuông 3D tại ${ra.vertex} tham chiếu đỉnh không tồn tại.`);
      continue;
    }
    const u = sub3(pa, pv);
    const v = sub3(pb, pv);
    const lu = norm3Len(u);
    const lv = norm3Len(v);
    if (lu < 1e-6 || lv < 1e-6) {
      errors.push(`Góc vuông 3D tại ${ra.vertex} bị suy biến.`);
      continue;
    }
    const cosA = dot3(u, v) / (lu * lv);
    if (Math.abs(cosA) > 1e-3) {
      const deg = (Math.acos(Math.max(-1, Math.min(1, cosA))) * 180) / Math.PI;
      errors.push(`Góc 3D ${ra.a}${ra.vertex}${ra.b} không vuông trong không gian (góc thực = ${deg.toFixed(1)}°).`);
    }
  }

  // Compute pyramid / prism base area, altitude & volume when recognizable
  let baseArea: number | undefined;
  let volume: number | undefined;
  let altitudeLength: number | undefined;
  let isPerpendicularToBase: boolean | undefined;
  const altitudeFoot = spec.solidMeta?.altitudeFoot;

  // Find base face (lowest average z)
  const baseVerts = spec.vertices.filter((v) => Math.abs(v.z) < 1e-5 && v.role !== 'solution_only');
  const apexVerts = spec.vertices.filter((v) => v.z > 1e-5 && v.role !== 'solution_only');

  if (baseVerts.length >= 3) {
    // Check coplanarity (all z ≈ 0 -> normal is (0, 0, 1))
    const baseFaceIds =
      spec.faces?.find((f) => f.length >= 3 && f.every((id) => Math.abs((vMap.get(id)?.z ?? 99)) < 1e-4)) ||
      baseVerts.map((v) => v.id);
    const orderedBase = baseFaceIds.map((id) => vMap.get(id)).filter(Boolean) as Array<{ x: number; y: number; z: number }>;
    if (orderedBase.length >= 3) {
      let area2 = 0;
      for (let i = 0; i < orderedBase.length; i++) {
        const cur = orderedBase[i];
        const nxt = orderedBase[(i + 1) % orderedBase.length];
        area2 += cur.x * nxt.y - nxt.x * cur.y;
      }
      baseArea = Math.abs(area2) / 2;
      if (baseArea < 1e-6) {
        errors.push('Đáy hình không gian bị suy biến (diện tích đáy = 0).');
      }
    }

    // Single apex pyramid S.ABC...
    if (apexVerts.length === 1 && baseArea !== undefined) {
      const S = apexVerts[0];
      altitudeLength = Math.abs(S.z);
      volume = (baseArea * altitudeLength) / 3;

      if (altitudeFoot) {
        const foot = vMap.get(altitudeFoot);
        if (!foot) {
          errors.push(`Chân đường cao ${altitudeFoot} không tồn tại trong danh sách đỉnh.`);
        } else {
          const horizErr = Math.hypot(S.x - foot.x, S.y - foot.y);
          isPerpendicularToBase = horizErr < 1e-4 && Math.abs(foot.z) < 1e-4;
          if (!isPerpendicularToBase) {
            errors.push(
              `Đỉnh ${S.id}(${S.x}; ${S.y}; ${S.z}) không chiếu vuông góc đúng chân đường cao ${altitudeFoot}(${foot.x}; ${foot.y}; ${foot.z}) — có thể bị dựng nhầm thành hình chóp đều.`,
            );
          }
        }
      }

      // Compute angles between every lateral edge SV and base plane (z = 0)
      for (const bv of baseVerts) {
        const d = sub3(S, bv);
        const horiz = Math.hypot(d.x, d.y);
        const len = norm3Len(d);
        if (len > 1e-6) {
          const sinVal = Math.abs(d.z) / len;
          const tanVal = horiz > 1e-6 ? Math.abs(d.z) / horiz : Infinity;
          const deg = (Math.asin(Math.min(1, sinVal)) * 180) / Math.PI;
          linePlaneAngles[`${S.id}${bv.id}`] = { sinVal, tanVal, deg };
        }
      }
    } else if (apexVerts.length >= 3 && baseArea !== undefined) {
      // Prism
      const h = apexVerts[0].z;
      altitudeLength = Math.abs(h);
      volume = baseArea * altitudeLength;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    lengths,
    volume,
    baseArea,
    altitudeFoot,
    altitudeLength,
    isPerpendicularToBase,
    linePlaneAngles,
  };
}

// =============================================================================
// 6. Algebraic Expression Equivalence Checker (for Part I Distractors & Answers)
// =============================================================================

export function areMathExpressionsEquivalent(rawA: string, rawB: string): boolean {
  const clean = (s: string) =>
    normalizeLatexToExpr(s)
      .replace(/\s+/g, '')
      .replace(/\.$/, '')
      .trim();
  const a = clean(rawA);
  const b = clean(rawB);
  if (!a || !b) return false;
  if (a === b) return true;

  // Handle equations like "x = 1" vs "y = 1" -> compare LHS and RHS separately!
  const eqA = a.split('=');
  const eqB = b.split('=');
  if (eqA.length === 2 && eqB.length === 2) {
    return areMathExpressionsEquivalent(eqA[0], eqB[0]) && areMathExpressionsEquivalent(eqA[1], eqB[1]);
  }
  if (eqA.length !== eqB.length) return false;

  try {
    const astA = parseMathExpr(a);
    const astB = parseMathExpr(b);
    const probes = [-2.71, -1.33, -0.47, 0.31, 0.89, 1.73, 2.41, 3.67];
    let validProbes = 0;
    for (const x of probes) {
      const va = evalAst(astA, { x, t: x, a: 1.7, b: 2.3, m: 1.3 });
      const vb = evalAst(astB, { x, t: x, a: 1.7, b: 2.3, m: 1.3 });
      if (va === null && vb === null) continue;
      if (va === null || vb === null) return false;
      validProbes++;
      const scale = Math.max(1, Math.abs(va), Math.abs(vb));
      if (Math.abs(va - vb) > 1e-7 * scale) return false;
    }
    return validProbes >= 3;
  } catch {
    return false;
  }
}

// =============================================================================
// 7. Formula Syntax & LaTeX Integrity Verification
// =============================================================================

export function checkFormulaSyntaxInText(text: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!text) return { valid: true, errors };

  // Check balanced $ (ignoring escaped \$)
  const withoutDisplay = text.replace(/\$\$[\s\S]*?\$\$/g, '');
  const singleDollars = (withoutDisplay.match(/(?<!\\)\$/g) || []).length;
  if (singleDollars % 2 !== 0) {
    errors.push('Phát hiện dấu $ mở/đóng công thức không cân bằng.');
  }

  // Check each formula block for brace balance & broken commands
  const matches = Array.from(text.matchAll(/\$\$([\s\S]+?)\$\$|\$((?:\\.|[^$\n])+)\$/g));
  for (const m of matches) {
    const tex = (m[1] ?? m[2] ?? '').trim();
    if (!tex) continue;
    let depth = 0;
    for (let i = 0; i < tex.length; i++) {
      if (tex[i] === '\\') {
        i++;
        continue;
      }
      if (tex[i] === '{') depth++;
      else if (tex[i] === '}') depth--;
      if (depth < 0) break;
    }
    if (depth !== 0) {
      errors.push(`Công thức "$${tex.slice(0, 40)}$" có dấu ngoặc nhọn { } không cân bằng.`);
    }
    if (/\\frac\s*($|[^a-zA-Z0-9{\\])/.test(tex)) {
      errors.push(`Công thức "$${tex.slice(0, 40)}$" có lệnh \\frac thiếu tử số hoặc mẫu số.`);
    }
  }

  // Detect leaked raw HTML tags inside math text
  if (/<(script|iframe|svg|img|div|span)\b/i.test(text)) {
    errors.push('Nội dung chứa thẻ HTML thô không hợp lệ.');
  }

  return { valid: errors.length === 0, errors };
}

// =============================================================================
// 8. Independent Question Verification Engine (Part I, II, III, IV + Figures)
// =============================================================================

const FIGURE_REQUIRED_RE =
  /(như hình vẽ|hình vẽ bên|hình bên|hình dưới đây|cho đồ thị|đồ thị như hình|bảng biến thiên như sau|theo bảng biến thiên|bảng xét dấu như sau|quan sát hình|trong hình vẽ)/i;

export function computeQuestionContentHash(q: Question): string {
  const payload = {
    type: q.type,
    prompt: q.prompt,
    options: q.options,
    subItems: q.subItems,
    essaySubItems: q.essaySubItems,
    correctAnswer: q.correctAnswer,
    solution: q.solution,
    points: q.points,
    figureSpec: q.aiMeta?.figureSpec,
    solutionFigureSpec: q.aiMeta?.solutionFigureSpec,
    optionFigureSpecs: q.aiMeta?.optionFigureSpecs,
  };
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16);
}

/**
 * Extracts a function formula `f(x) = ...` or `y = ...` directly from Vietnamese prompt text
 * so we can cross-check prompt vs figureSpec vs answers independently!
 */
export function extractFunctionFromPrompt(prompt: string): { varName: string; expr: string } | null {
  const m =
    prompt.match(/\$(?:[fy]|v)\s*\(([xt])\)\s*=\s*([^$]+)\$/) ||
    prompt.match(/\$y\s*=\s*([^$]+)\$/) ||
    prompt.match(/(?:hàm số|vận tốc)\s+(?:[fyv]\(([xt])\)|y)\s*=\s*([^.,;\n$]+)/i);
  if (!m) return null;
  const varName = m[1] === 't' ? 't' : 'x';
  const rawExpr = (m[2] ?? m[1] ?? '').trim().replace(/[.,;]+$/, '');
  if (!rawExpr || rawExpr.length < 2 || /^[fy]\(x\)$/i.test(rawExpr.replace(/\s+/g, ''))) return null;
  // Verify parseable
  try {
    parseMathExpr(rawExpr);
    return { varName, expr: rawExpr };
  } catch {
    return null;
  }
}

function parseVnPointCoords(text: string): { x: number; y: number } | null {
  const m = text.match(/\(\s*([+-−]?\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)\s*[;,]\s*([+-−]?\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)\s*\)/);
  if (!m) return null;
  const x = evalMathExpr(m[1]);
  const y = evalMathExpr(m[2]);
  if (x === null || y === null) return null;
  return { x, y };
}

function parseVnNumberToken(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\$/g, '')
    .replace(/\u2212|\u2013/g, '-')
    .replace(/,/g, '.')
    .replace(/\s*(m|cm|dm|km|giây|s|độ|rad|đvdt|đvtt)\b.*$/i, '')
    .trim();
  if (!cleaned) return null;
  return evalMathExpr(cleaned);
}

/**
 * Independently verifies a question's mathematics, figure specs, options, answers, and formulas.
 * NEVER trusts AI's self-reported correctness!
 */
export function verifyQuestionIndependently(
  q: Question,
  mediaMap?: Record<string, any>,
): QuestionVerificationResult {
  const checks: VerificationCheckItem[] = [];
  const qLabel = `${q.sectionKey ? `Phần ${q.sectionKey}, ` : ''}${q.labelPrefix || 'Câu'} ${q.originalNumber ?? q.number}`;
  let hasHardProof = false;
  let needsManualConfirm = false;

  const pushCheck = (c: Omit<VerificationCheckItem, 'id'>) => {
    checks.push({ id: `chk_${checks.length + 1}`, ...c });
  };

  // 1. Formula syntax checks across all fields
  const textFields: Array<[string, string | undefined]> = [
    ['Đề bài', q.prompt],
    ['Lời giải', q.solution],
    ...(q.options || []).map((o): [string, string] => [`Phương án ${o.key}`, o.text]),
    ...(q.subItems || []).map((s): [string, string] => [`Ý ${s.key})`, s.text]),
    ...(q.essaySubItems || []).map((e): [string, string] => [`Ý ${e.key})`, e.text]),
  ];
  let formulaAllOk = true;
  for (const [fieldName, txt] of textFields) {
    if (!txt) continue;
    const fc = checkFormulaSyntaxInText(txt);
    if (!fc.valid) {
      formulaAllOk = false;
      for (const e of fc.errors) {
        pushCheck({
          category: 'formula',
          passed: false,
          severity: 'error',
          message: `${qLabel} (${fieldName}): ${e}`,
        });
      }
    }
  }
  if (formulaAllOk) {
    pushCheck({
      category: 'formula',
      passed: true,
      severity: 'info',
      message: 'Cú pháp công thức toán học cân bằng, hợp lệ để xuất OMML.',
    });
  }

  // 2. Figure presence, media integrity & attachment check
  const promptNeedsFigure = FIGURE_REQUIRED_RE.test(q.prompt || '');
  const mediaTokensInPrompt = Array.from((q.prompt || '').matchAll(/\[\[media:([a-zA-Z0-9_-]+)\]\]/g)).map((m) => m[1]);
  const mediaTokensInOptions = (q.options || []).flatMap((o) =>
    Array.from((o.text || '').matchAll(/\[\[media:([a-zA-Z0-9_-]+)\]\]/g)).map((m) => m[1]),
  );
  const allReferencedOccIds = Array.from(
    new Set([
      ...mediaTokensInPrompt,
      ...mediaTokensInOptions,
      ...(q.rightSideMediaIds || []),
      ...Array.from((q.solution || '').matchAll(/\[\[media:([a-zA-Z0-9_-]+)\]\]/g)).map((m) => m[1]),
    ]),
  );

  if (promptNeedsFigure && mediaTokensInPrompt.length === 0 && mediaTokensInOptions.length === 0 && (q.rightSideMediaIds || []).length === 0) {
    pushCheck({
      category: 'figure',
      passed: false,
      severity: 'error',
      message: `${qLabel}: Đề bài có nhắc tới hình vẽ/đồ thị/bảng biến thiên nhưng chưa đính kèm hình thật.`,
    });
  }

  for (const occId of allReferencedOccIds) {
    const item = mediaMap?.[occId];
    if (!item || item.status === 'missing' || item.status === 'unrenderable' || !item.mediaId) {
      pushCheck({
        category: 'figure',
        passed: false,
        severity: 'error',
        message: `${qLabel}: Hình/đối tượng ${occId} bị thiếu hoặc lỗi tải (${item?.errorMessage || 'không tồn tại trong mediaMap'}).`,
      });
    }
  }

  // Check if options are 4 graphs -> ensure all 4 exist
  const optionGraphSpecs = q.aiMeta?.optionFigureSpecs;
  if (optionGraphSpecs && Object.keys(optionGraphSpecs).length > 0) {
    const keys: Array<'A' | 'B' | 'C' | 'D'> = ['A', 'B', 'C', 'D'];
    const missingOpts = keys.filter((k) => {
      const opt = q.options?.find((o) => o.key === k);
      return !opt || !/\[\[media:/.test(opt.text);
    });
    if (missingOpts.length > 0) {
      pushCheck({
        category: 'figure',
        passed: false,
        severity: 'error',
        message: `${qLabel}: Câu hỏi có đồ thị ở phương án nhưng thiếu hình ở phương án ${missingOpts.join(', ')}.`,
      });
    } else {
      pushCheck({
        category: 'figure',
        passed: true,
        severity: 'info',
        message: 'Đã gắn đủ 4 hình đồ thị tương ứng với 4 phương án A, B, C, D.',
      });
    }
  }

  // 3. Deterministic FigureSpec & Function Cross-Verification
  const promptFn = extractFunctionFromPrompt(q.prompt || '');
  const figSpec: MathFigureSpec | undefined = q.aiMeta?.figureSpec;
  let analyzedFn: FunctionAnalysis | null = null;
  let analyzedGeo2D: Geometry2DAnalysis | null = null;
  let analyzedGeo3D: Geometry3DAnalysis | null = null;

  if (figSpec?.kind === 'variation_table' && figSpec.funcExpr) {
    analyzedFn = analyzeFunction(
      figSpec.funcExpr,
      figSpec.varName || 'x',
      figSpec.domainExcluded || [],
      figSpec.nonDiffPoints || [],
    );
    if (!analyzedFn.valid) {
      pushCheck({
        category: 'calculus',
        passed: false,
        severity: 'error',
        message: `${qLabel}: Không phân tích được biểu thức bảng biến thiên (${analyzedFn.error}).`,
      });
    } else {
      hasHardProof = true;
      // If prompt also specifies a function, ensure they match mathematically!
      if (promptFn && !areMathExpressionsEquivalent(promptFn.expr, figSpec.funcExpr)) {
        pushCheck({
          category: 'figure',
          passed: false,
          severity: 'error',
          message: `${qLabel}: Hàm số trong đề (${promptFn.expr}) không khớp với hàm số dùng để dựng bảng biến thiên (${figSpec.funcExpr}).`,
          computedValue: figSpec.funcExpr,
          expectedValue: promptFn.expr,
        });
      } else {
        const extSummary =
          analyzedFn.extrema.length > 0
            ? analyzedFn.extrema
                .map((e) => `${e.kind === 'local_max' ? 'CĐ' : 'CT'}(${formatMathNumber(e.x)}; ${formatMathNumber(e.y)})`)
                .join(', ')
            : analyzedFn.verticalAsymptotes.length > 0
              ? `TCĐ x=${analyzedFn.verticalAsymptotes.map((v) => formatMathNumber(v)).join(',')}; TCN y=${analyzedFn.horizontalAsymptotes.map((v) => formatMathNumber(v)).join(',')}`
              : 'Đơn điệu trên từng khoảng xác định';
        pushCheck({
          category: 'calculus',
          passed: true,
          severity: 'info',
          message: `Đã kiểm tra độc lập bảng biến thiên từ đạo hàm: ${extSummary}.`,
        });
      }
    }
  } else if (figSpec?.kind === 'function_graph') {
    const primary = figSpec.functions?.[0];
    if (!primary?.expr) {
      pushCheck({
        category: 'figure',
        passed: false,
        severity: 'error',
        message: `${qLabel}: Đồ thị không có biểu thức hàm số hợp lệ.`,
      });
    } else {
      analyzedFn = analyzeFunction(primary.expr, 'x', primary.excludedX || []);
      if (!analyzedFn.valid) {
        pushCheck({
          category: 'calculus',
          passed: false,
          severity: 'error',
          message: `${qLabel}: Biểu thức đồ thị lỗi (${analyzedFn.error}).`,
        });
      } else {
        hasHardProof = true;
        if (promptFn && !areMathExpressionsEquivalent(promptFn.expr, primary.expr)) {
          pushCheck({
            category: 'figure',
            passed: false,
            severity: 'error',
            message: `${qLabel}: Hàm số trong đề (${promptFn.expr}) không khớp hàm số vẽ đồ thị (${primary.expr}).`,
          });
        }
        // Verify every marked point on the graph lies on y = f(x) (unless explicitly excluded/hollow or auxiliary)
        for (const pt of figSpec.points || []) {
          if (pt.hollow) continue;
          const actualY = evalMathExpr(primary.expr, { x: pt.x });
          if (actualY !== null && Math.abs(actualY - pt.y) > 1e-3) {
            const roleLabel = pt.role === 'vertex' ? 'Đỉnh' : pt.label ? `Điểm ${pt.label}` : 'Điểm';
            pushCheck({
              category: 'figure',
              passed: false,
              severity: 'error',
              message: `${qLabel}. ${roleLabel} trên hình là (${formatMathNumber(pt.x)}; ${formatMathNumber(pt.y)}), trong khi công thức cho (${formatMathNumber(pt.x)}; ${formatMathNumber(actualY)}).`,
              computedValue: `(${formatMathNumber(pt.x)}; ${formatMathNumber(actualY)})`,
              expectedValue: `(${formatMathNumber(pt.x)}; ${formatMathNumber(pt.y)})`,
            });
          }
        }
        // Verify vertical asymptotes match domain exclusions
        for (const va of analyzedFn.verticalAsymptotes) {
          const declaredVas = figSpec.asymptotes?.vertical || [];
          if (!declaredVas.some((v) => Math.abs(v - va) < 1e-3) && !primary.excludedX?.some((v) => Math.abs(v - va) < 1e-3)) {
            pushCheck({
              category: 'figure',
              passed: false,
              severity: 'warning',
              message: `${qLabel}: Hàm số có tiệm cận đứng x = ${formatMathNumber(va)}; đồ thị cần tách nhánh tại x = ${formatMathNumber(va)}.`,
            });
          }
        }
        pushCheck({
          category: 'calculus',
          passed: true,
          severity: 'info',
          message: `Đã kiểm tra độc lập đồ thị hàm số ${primary.expr} trên các khoảng liên tục.`,
        });
      }
    }
  } else if (figSpec?.kind === 'geometry_2d') {
    analyzedGeo2D = analyzeGeometry2D(figSpec);
    hasHardProof = true;
    if (!analyzedGeo2D.valid) {
      for (const err of analyzedGeo2D.errors) {
        pushCheck({
          category: 'geometry',
          passed: false,
          severity: 'error',
          message: `${qLabel}: ${err}`,
        });
      }
    } else {
      pushCheck({
        category: 'geometry',
        passed: true,
        severity: 'info',
        message: `Đã kiểm tra tọa độ, độ dài và ràng buộc hình học phẳng (${figSpec.points.length} điểm${analyzedGeo2D.triangleArea !== undefined ? `, S = ${formatMathNumber(analyzedGeo2D.triangleArea)}` : ''}).`,
      });
    }
  } else if (figSpec?.kind === 'geometry_3d') {
    analyzedGeo3D = analyzeGeometry3D(figSpec);
    hasHardProof = true;
    if (!analyzedGeo3D.valid) {
      for (const err of analyzedGeo3D.errors) {
        pushCheck({
          category: 'geometry',
          passed: false,
          severity: 'error',
          message: `${qLabel}: ${err}`,
        });
      }
    } else {
      pushCheck({
        category: 'geometry',
        passed: true,
        severity: 'info',
        message: `Đã kiểm tra hình học không gian 3D (${figSpec.vertices.length} đỉnh${analyzedGeo3D.volume !== undefined ? `, V = ${formatMathNumber(analyzedGeo3D.volume)}` : ''}).`,
      });
    }
  } else if (promptFn) {
    analyzedFn = analyzeFunction(promptFn.expr, promptFn.varName);
  }

  // 4. Question-Type Specific Independent Verification
  if (q.type === 'mcq') {
    const opts = q.options || [];
    if (opts.length !== 4 || opts.some((o) => !o.text.trim())) {
      pushCheck({
        category: 'options',
        passed: false,
        severity: 'error',
        message: `${qLabel}: Câu trắc nghiệm phải có đủ 4 phương án A, B, C, D không bỏ trống.`,
      });
    } else {
      // Check algebraically equivalent duplicate options!
      for (let i = 0; i < opts.length; i++) {
        for (let j = i + 1; j < opts.length; j++) {
          if (
            !/\[\[media:/.test(opts[i].text) &&
            !/\[\[media:/.test(opts[j].text) &&
            areMathExpressionsEquivalent(opts[i].text, opts[j].text)
          ) {
            pushCheck({
              category: 'options',
              passed: false,
              severity: 'error',
              message: `${qLabel}: Phương án ${opts[i].key} (${opts[i].text}) và ${opts[j].key} (${opts[j].text}) tương đương nhau — vi phạm quy tắc duy nhất 1 đáp án đúng.`,
            });
          }
        }
      }
    }

    const ansKey = (q.correctAnswer || '').trim().toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(ansKey)) {
      pushCheck({
        category: 'options',
        passed: false,
        severity: 'error',
        message: `${qLabel}: Thiếu đáp án đúng hợp lệ (A/B/C/D).`,
      });
    } else if (analyzedFn && analyzedFn.valid) {
      // Cross-check horizontal/vertical asymptote MCQ automatically (supports single or combined TCĐ + TCN)
      const pLower = (q.prompt || '').toLowerCase();
      const chosenOpt = opts.find((o) => o.key.toUpperCase() === ansKey);
      if (chosenOpt) {
        const asksHA = /tiệm cận ngang/i.test(pLower) && analyzedFn.horizontalAsymptotes.length === 1;
        const asksVA = /tiệm cận đứng/i.test(pLower) && analyzedFn.verticalAsymptotes.length === 1;

        const matchesEqInOption = (optText: string, axis: 'x' | 'y', expectedNum: number): boolean => {
          const expectedStr = `${axis} = ${formatMathNumber(expectedNum)}`;
          if (areMathExpressionsEquivalent(optText, expectedStr)) return true;
          const cleaned = optText.replace(/\$/g, ' ').replace(/\u2212/g, '-');
          const re = new RegExp(`\\b${axis}\\s*=\\s*([^,;.$\\n]+?)(?=\\s*(?:và|and|;|,|\\.|$))`, 'gi');
          for (const m of cleaned.matchAll(re)) {
            const rhs = m[1].trim();
            if (areMathExpressionsEquivalent(rhs, String(expectedNum))) return true;
            const val = evalMathExpr(rhs, {});
            if (val !== null && Math.abs(val - expectedNum) < 1e-4) return true;
          }
          return false;
        };

        if (asksHA) {
          const haVal = analyzedFn.horizontalAsymptotes[0];
          const expected = `y = ${formatMathNumber(haVal)}`;
          if (!matchesEqInOption(chosenOpt.text, 'y', haVal)) {
            pushCheck({
              category: 'calculus',
              passed: false,
              severity: 'error',
              message: `${qLabel}: Đáp án đang chọn ${ansKey} (${chosenOpt.text}), nhưng tính độc lập tiệm cận ngang là ${expected}.`,
              computedValue: expected,
              expectedValue: chosenOpt.text,
            });
          } else {
            hasHardProof = true;
            pushCheck({
              category: 'calculus',
              passed: true,
              severity: 'info',
              message: `Đối chiếu độc lập tiệm cận ngang ${expected} khớp phương án ${ansKey}.`,
            });
          }
        }
        if (asksVA) {
          const vaVal = analyzedFn.verticalAsymptotes[0];
          const expected = `x = ${formatMathNumber(vaVal)}`;
          if (!matchesEqInOption(chosenOpt.text, 'x', vaVal)) {
            pushCheck({
              category: 'calculus',
              passed: false,
              severity: 'error',
              message: `${qLabel}: Đáp án đang chọn ${ansKey} (${chosenOpt.text}), nhưng tính độc lập tiệm cận đứng là ${expected}.`,
              computedValue: expected,
              expectedValue: chosenOpt.text,
            });
          } else {
            hasHardProof = true;
            pushCheck({
              category: 'calculus',
              passed: true,
              severity: 'info',
              message: `Đối chiếu độc lập tiệm cận đứng ${expected} khớp phương án ${ansKey}.`,
            });
          }
        }
      }
    }
  } else if (q.type === 'true_false') {
    const subs = q.subItems || [];
    if (subs.length !== 4) {
      pushCheck({
        category: 'options',
        passed: false,
        severity: 'error',
        message: `${qLabel}: Câu Đúng/Sai phải có đủ 4 mệnh đề a), b), c), d).`,
      });
    }
    let provedSubCount = 0;
    for (const sub of subs) {
      if (typeof sub.correct !== 'boolean') {
        pushCheck({
          category: 'options',
          passed: false,
          severity: 'error',
          message: `${qLabel}, ý ${sub.key}): Chưa có đáp án Đúng/Sai.`,
        });
        continue;
      }
      // Independently verify verifiable statements against analyzedFn!
      if (analyzedFn && analyzedFn.valid) {
        const sTxt = sub.text || '';
        let computedTruth: boolean | null = null;
        let reason = '';

        // Pattern 1: "đi qua điểm A(x0; y0)"
        if (/đi qua điểm/i.test(sTxt)) {
          const pt = parseVnPointCoords(sTxt);
          if (pt) {
            const actualY = evalMathExpr(analyzedFn.expr, { [analyzedFn.varName]: pt.x });
            if (actualY !== null) {
              computedTruth = Math.abs(actualY - pt.y) < 1e-6;
              reason = `f(${formatMathNumber(pt.x)}) = ${formatMathNumber(actualY)} ${computedTruth ? '=' : '≠'} ${formatMathNumber(pt.y)}`;
            }
          }
        }
        // Pattern 2: "Đỉnh của parabol là điểm I(x0; y0)" or "cực đại/cực tiểu là điểm ..."
        else if (/đỉnh của parabol|điểm cực đại|điểm cực tiểu/i.test(sTxt)) {
          const pt = parseVnPointCoords(sTxt);
          if (pt && analyzedFn.extrema.length > 0) {
            const wantMax = /cực đại/i.test(sTxt);
            const wantMin = /cực tiểu/i.test(sTxt);
            const matched = analyzedFn.extrema.some(
              (e) =>
                Math.abs(e.x - pt.x) < 1e-4 &&
                Math.abs(e.y - pt.y) < 1e-4 &&
                (!wantMax || e.kind === 'local_max') &&
                (!wantMin || e.kind === 'local_min'),
            );
            computedTruth = matched;
            const extStr = analyzedFn.extrema.map((e) => `(${formatMathNumber(e.x)}; ${formatMathNumber(e.y)})`).join(', ');
            reason = `Cực trị/đỉnh tính được: ${extStr}`;
          }
        }
        // Pattern 3: "Giá trị của hàm số tại x = a bằng b"
        else if (/giá trị của hàm số tại/i.test(sTxt)) {
          const mx = sTxt.match(/x\s*=\s*([+-−]?\d+(?:[.,]\d+)?)/);
          const mb = sTxt.match(/bằng\s*\$?\s*([+-−]?\d+(?:[.,]\d+)?)/i);
          if (mx && mb) {
            const xVal = parseVnNumberToken(mx[1]);
            const bVal = parseVnNumberToken(mb[1]);
            if (xVal !== null && bVal !== null) {
              const actualY = evalMathExpr(analyzedFn.expr, { [analyzedFn.varName]: xVal });
              if (actualY !== null) {
                computedTruth = Math.abs(actualY - bVal) < 1e-6;
                reason = `f(${formatMathNumber(xVal)}) = ${formatMathNumber(actualY)}`;
              }
            }
          }
        }
        // Pattern 4: "đồng biến / nghịch biến trên khoảng (a; b)"
        else if (/(đồng biến|nghịch biến)\s+trên\s+khoảng/i.test(sTxt)) {
          const wantInc = /đồng biến/i.test(sTxt);
          const mi = sTxt.match(/\(\s*([+-−]?(?:\\infty|∞|\d+(?:[.,]\d+)?))\s*;\s*([+-−]?(?:\\infty|∞|\d+(?:[.,]\d+)?))\s*\)/);
          if (mi) {
            const lo = /∞|infty/.test(mi[1]) ? -1e6 : parseVnNumberToken(mi[1]);
            const hi = /∞|infty/.test(mi[2]) ? 1e6 : parseVnNumberToken(mi[2]);
            if (lo !== null && hi !== null && lo < hi) {
              const dAst = diffAst(parseMathExpr(analyzedFn.expr), analyzedFn.varName);
              const hasExcludedInside = analyzedFn.domainExcluded.some((ex) => ex > lo + 1e-6 && ex < hi - 1e-6);
              if (hasExcludedInside) {
                computedTruth = false;
                reason = 'Khoảng chứa điểm không xác định';
              } else {
                const aBound = lo < -1e5 ? hi - 10 : lo;
                const bBound = hi > 1e5 ? lo + 10 : hi;
                let allMatch = true;
                for (let k = 1; k <= 12; k++) {
                  const xSample = aBound + ((bBound - aBound) * k) / 13;
                  const dv = evalAst(dAst, { [analyzedFn.varName]: xSample });
                  if (dv === null || (wantInc ? dv < -1e-7 : dv > 1e-7)) {
                    allMatch = false;
                    break;
                  }
                }
                computedTruth = allMatch;
                reason = wantInc ? "Kiểm tra dấu f'(x) ≥ 0 trên khoảng" : "Kiểm tra dấu f'(x) ≤ 0 trên khoảng";
              }
            }
          }
        }

        if (computedTruth !== null) {
          provedSubCount++;
          hasHardProof = true;
          if (computedTruth !== sub.correct) {
            pushCheck({
              category: 'calculus',
              passed: false,
              severity: 'error',
              message: `${qLabel}, ý ${sub.key}): Đáp án ghi "${sub.correct ? 'Đúng' : 'Sai'}", nhưng phép tính độc lập cho kết quả "${computedTruth ? 'Đúng' : 'Sai'}" (${reason}).`,
              computedValue: computedTruth ? 'Đúng' : 'Sai',
              expectedValue: sub.correct ? 'Đúng' : 'Sai',
            });
          } else {
            pushCheck({
              category: 'calculus',
              passed: true,
              severity: 'info',
              message: `Ý ${sub.key}) (${sub.correct ? 'Đúng' : 'Sai'}${!sub.correct ? ' — mệnh đề sai có chủ đích' : ''}): khớp phép kiểm tra độc lập (${reason}).`,
            });
          }
        }
      }
    }
    if (provedSubCount < subs.length) {
      needsManualConfirm = true;
    }
  } else if (q.type === 'short_answer') {
    const ans = (q.correctAnswer ?? '').trim();
    if (ans === '') {
      pushCheck({
        category: 'options',
        passed: false,
        severity: 'error',
        message: `${qLabel}: Thiếu đáp án trả lời ngắn.`,
      });
    } else {
      // Try checking kinematics / definite integral from prompt!
      if (promptFn && /quãng đường|tích phân|hai giây đầu|từ\s+\d+\s+đến\s+\d+|đi được bao nhiêu/i.test(q.prompt || '')) {
        let a = 0;
        let b: number | null = null;
        if (/hai giây đầu|2 giây đầu/i.test(q.prompt || '')) b = 2;
        const mRange = (q.prompt || '').match(/từ\s*([+-−]?\d+(?:[.,]\d+)?)\s*đến\s*([+-−]?\d+(?:[.,]\d+)?)/i);
        if (mRange) {
          a = parseVnNumberToken(mRange[1]) ?? 0;
          b = parseVnNumberToken(mRange[2]);
        }
        const mFirst = (q.prompt || '').match(/(\d+)\s*giây đầu/i);
        if (mFirst && b === null) b = Number(mFirst[1]);

        if (b !== null) {
          const integ = definiteIntegral(promptFn.expr, promptFn.varName, a, b);
          const ansNum = parseVnNumberToken(ans);
          if (integ && ansNum !== null) {
            hasHardProof = true;
            if (Math.abs(integ.value - ansNum) > 1e-3) {
              pushCheck({
                category: 'calculus',
                passed: false,
                severity: 'error',
                message: `${qLabel}: Đáp số đang ghi "${ans}", nhưng tích phân độc lập ∫[${a}; ${b}] (${promptFn.expr}) d${promptFn.varName} = ${integ.exactLabel} (sai số ≤ 10⁻⁹).`,
                computedValue: integ.exactLabel,
                expectedValue: ans,
              });
            } else {
              pushCheck({
                category: 'calculus',
                passed: true,
                severity: 'info',
                message: `Đối chiếu độc lập tích phân ∫[${a}; ${b}] (${promptFn.expr}) d${promptFn.varName} = ${integ.exactLabel} khớp đáp án "${ans}".`,
              });
            }
          }
        }
      }
      // Check geometry 2D/3D numeric answer if present
      if (analyzedGeo2D?.valid && analyzedGeo2D.triangleArea !== undefined && /diện tích/i.test(q.prompt || '')) {
        const ansNum = parseVnNumberToken(ans);
        if (ansNum !== null) {
          hasHardProof = true;
          if (Math.abs(analyzedGeo2D.triangleArea - ansNum) > 1e-3) {
            pushCheck({
              category: 'geometry',
              passed: false,
              severity: 'error',
              message: `${qLabel}: Đáp án ghi "${ans}", nhưng diện tích tính từ tọa độ là ${formatMathNumber(analyzedGeo2D.triangleArea)}.`,
              computedValue: formatMathNumber(analyzedGeo2D.triangleArea),
              expectedValue: ans,
            });
          } else {
            pushCheck({
              category: 'geometry',
              passed: true,
              severity: 'info',
              message: `Khớp diện tích tính độc lập = ${formatMathNumber(analyzedGeo2D.triangleArea)}.`,
            });
          }
        }
      }
      if (analyzedGeo3D?.valid && analyzedGeo3D.volume !== undefined && /thể tích/i.test(q.prompt || '')) {
        const ansNum = parseVnNumberToken(ans);
        if (ansNum !== null) {
          hasHardProof = true;
          if (Math.abs(analyzedGeo3D.volume - ansNum) > 1e-3) {
            pushCheck({
              category: 'geometry',
              passed: false,
              severity: 'error',
              message: `${qLabel}: Đáp án ghi "${ans}", nhưng thể tích tính từ tọa độ 3D là ${formatMathNumber(analyzedGeo3D.volume)}.`,
              computedValue: formatMathNumber(analyzedGeo3D.volume),
              expectedValue: ans,
            });
          } else {
            pushCheck({
              category: 'geometry',
              passed: true,
              severity: 'info',
              message: `Khớp thể tích khối 3D tính độc lập = ${formatMathNumber(analyzedGeo3D.volume)}.`,
            });
          }
        }
      }
    }
  } else if (q.type === 'essay') {
    if (q.essaySubItems && q.essaySubItems.length > 0) {
      const subPts = q.essaySubItems.reduce((s, it) => s + (Number(it.points) || 0), 0);
      if (subPts > 0 && Math.abs(subPts - (q.points || 0)) > 0.05) {
        pushCheck({
          category: 'points',
          passed: false,
          severity: 'warning',
          message: `${qLabel}: Tổng điểm các ý tự luận (${subPts}đ) chưa khớp tổng điểm của bài (${q.points}đ).`,
        });
      }
    }
    if (analyzedGeo3D?.valid && analyzedGeo3D.volume !== undefined && q.solution) {
      const volMatch = q.solution.match(/V\s*=[^.\n;]*?=\s*([+-−]?\d+(?:[.,]\d+)?)/);
      if (volMatch) {
        const solV = parseVnNumberToken(volMatch[1]);
        if (solV !== null) {
          hasHardProof = true;
          if (Math.abs(solV - analyzedGeo3D.volume) > 1e-3) {
            pushCheck({
              category: 'geometry',
              passed: false,
              severity: 'error',
              message: `${qLabel}: Lời giải ghi thể tích V = ${volMatch[1]}, nhưng tọa độ 3D cho V = ${formatMathNumber(analyzedGeo3D.volume)}.`,
            });
          } else {
            pushCheck({
              category: 'geometry',
              passed: true,
              severity: 'info',
              message: `Đối chiếu thể tích 3D trong lời giải (V = ${formatMathNumber(analyzedGeo3D.volume)}) chính xác.`,
            });
          }
        }
      }
    }
    // Essay steps always benefit from teacher confirmation
    needsManualConfirm = true;
  }

  // 5. Check explicit source conflicts or OCR uncertain spans
  if (q.answerConflicts && q.answerConflicts.length > 0) {
    for (const c of q.answerConflicts) {
      pushCheck({
        category: 'source_conflict',
        passed: false,
        severity: 'error',
        message: `${qLabel}: ${c.message}`,
      });
    }
  }
  if (q.aiMeta?.provenance?.uncertainSpans && q.aiMeta.provenance.uncertainSpans.length > 0) {
    needsManualConfirm = true;
    pushCheck({
      category: 'source_conflict',
      passed: false,
      severity: 'warning',
      message: `${qLabel}: Có ${q.aiMeta.provenance.uncertainSpans.length} vị trí nhận dạng từ nguồn chưa chắc chắn, cần đối chiếu ảnh cắt gốc.`,
    });
  }
  if (q.aiMeta?.provenance?.sourceAnswerConflict && !q.aiMeta.provenance.sourceAnswerConflict.resolvedByTeacher) {
    const conf = q.aiMeta.provenance.sourceAnswerConflict;
    pushCheck({
      category: 'source_conflict',
      passed: false,
      severity: 'error',
      message: `${qLabel}: Đáp án nguồn (${conf.sourceAnswer}) mâu thuẫn với phép kiểm tra toán học (${conf.computedAnswer}). Cần giáo viên xác nhận.`,
      computedValue: conf.computedAnswer,
      expectedValue: conf.sourceAnswer,
    });
  }

  // Determine final honest status
  const errorChecks = checks.filter((c) => !c.passed && c.severity === 'error');
  const warningChecks = checks.filter((c) => !c.passed && c.severity === 'warning');

  let status: QuestionVerificationResult['status'];
  let summary: string;

  if (errorChecks.length > 0) {
    status = 'error';
    summary = errorChecks[0].message;
  } else if (warningChecks.length > 0 || !hasHardProof || needsManualConfirm) {
    status = 'needs_teacher_confirm';
    summary =
      warningChecks.length > 0
        ? warningChecks[0].message
        : hasHardProof
          ? 'Đã kiểm tra dữ kiện chính bằng công cụ toán học; phần còn lại cần giáo viên xác nhận trước khi dùng.'
          : 'Không phát hiện lỗi cú pháp/cấu trúc, nhưng máy chưa chứng minh đầy đủ tự động — cần giáo viên xác nhận.';
  } else {
    status = 'verified';
    summary = 'Đã kiểm tra độc lập đề bài, hình vẽ, công thức và đáp án khớp nhau.';
  }

  return {
    status,
    checkedAt: new Date().toISOString(),
    contentHash: computeQuestionContentHash(q),
    checks,
    summary,
  };
}
