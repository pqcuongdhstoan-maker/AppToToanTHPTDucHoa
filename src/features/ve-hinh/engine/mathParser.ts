import type { RealInterval } from '../types';

/**
 * Safe, bounded recursive-descent mathematical expression parser & evaluator.
 * - NEVER uses eval() or new Function().
 * - Limits token count and recursion depth to prevent ReDoS/DoS.
 * - Supports Vietnamese decimal format (`1,5` inside semicolons) as well as standard dot decimals.
 * - Supports implicit multiplication (`2x`, `3sin(x)`, `a*x^2`, `(x-1)(x+2)`).
 */

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

type ExprNode =
  | { kind: 'num'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '+' | '-'; arg: ExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: ExprNode; right: ExprNode }
  | { kind: 'call'; fn: string; args: ExprNode[] };

const KNOWN_FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh',
  'sqrt', 'cbrt', 'abs', 'ln', 'log', 'log10', 'log2',
  'exp', 'floor', 'ceil', 'round', 'sign', 'min', 'max',
]);

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  π: Math.PI,
  e: Math.E,
};

function tokenize(rawInput: string): Token[] {
  const input = rawInput
    .replace(/−|–|—/g, '-')
    .replace(/×|·/g, '*')
    .replace(/÷/g, '/')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .trim();

  if (input.length > 260) {
    throw new Error('Biểu thức quá dài (tối đa 260 ký tự).');
  }

  const rawTokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let j = i;
      let dots = 0;
      while (j < input.length && /[0-9.]/.test(input[j])) {
        if (input[j] === '.') dots += 1;
        j += 1;
      }
      if (dots > 1) throw new Error('Số thập phân không hợp lệ.');
      const num = Number(input.slice(i, j));
      if (!Number.isFinite(num)) throw new Error('Giá trị số không hợp lệ.');
      rawTokens.push({ type: 'num', value: num });
      i = j;
      continue;
    }

    if (/[a-zA-Zπ_]/.test(ch)) {
      let j = i;
      while (j < input.length && /[a-zA-Z0-9π_]/.test(input[j])) {
        j += 1;
      }
      const word = input.slice(i, j);
      const lower = word.toLowerCase();
      if (KNOWN_FUNCS.has(lower) || CONSTANTS[lower] !== undefined || word.length === 1) {
        rawTokens.push({ type: 'ident', value: word });
      } else {
        // Split implicit product like "ax" -> "a", "x" unless known identifier
        // Check if suffix is a known function like "asin" or ends with 'x'
        let splitDone = false;
        for (const fn of KNOWN_FUNCS) {
          if (lower.endsWith(fn) && lower.length > fn.length) {
            const prefix = word.slice(0, word.length - fn.length);
            for (const c of prefix) rawTokens.push({ type: 'ident', value: c });
            rawTokens.push({ type: 'ident', value: fn });
            splitDone = true;
            break;
          }
        }
        if (!splitDone) {
          if (word.includes('_')) {
            rawTokens.push({ type: 'ident', value: word });
          } else {
            for (const c of word) {
              rawTokens.push({ type: 'ident', value: c });
            }
          }
        }
      }
      i = j;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      rawTokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      rawTokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      rawTokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      rawTokens.push({ type: 'comma' });
      i += 1;
      continue;
    }

    throw new Error(`Ký tự không hợp lệ trong biểu thức: "${ch}"`);
  }

  // Insert implicit '*' tokens where appropriate (e.g., 2x, 2(x+1), (x)(y), a sin(x))
  const tokens: Token[] = [];
  for (let k = 0; k < rawTokens.length; k += 1) {
    const cur = rawTokens[k];
    if (tokens.length > 0) {
      const prev = tokens[tokens.length - 1];
      const prevIsVal =
        prev.type === 'num' ||
        prev.type === 'rparen' ||
        (prev.type === 'ident' && !KNOWN_FUNCS.has(prev.value.toLowerCase()));
      const curStartsVal =
        cur.type === 'num' || cur.type === 'ident' || cur.type === 'lparen';
      if (prevIsVal && curStartsVal) {
        tokens.push({ type: 'op', value: '*' });
      }
    }
    tokens.push(cur);
  }
  return tokens;
}

export function compileExpression(expr: string): ExprNode {
  const tokens = tokenize(expr);
  if (tokens.length === 0) {
    throw new Error('Biểu thức trống.');
  }
  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseAddSub(): ExprNode {
    if (++depth > 64) throw new Error('Biểu thức lồng nhau quá sâu.');
    let left = parseMulDiv();
    while (peek()?.type === 'op' && ((peek() as any).value === '+' || (peek() as any).value === '-')) {
      const op = (consume() as { type: 'op'; value: '+' | '-' }).value;
      const right = parseMulDiv();
      left = { kind: 'binary', op, left, right };
    }
    depth -= 1;
    return left;
  }

  function parseMulDiv(): ExprNode {
    let left = parseUnary();
    while (peek()?.type === 'op' && ((peek() as any).value === '*' || (peek() as any).value === '/')) {
      const op = (consume() as { type: 'op'; value: '*' | '/' }).value;
      const right = parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseUnary(): ExprNode {
    const t = peek();
    if (t?.type === 'op' && (t.value === '+' || t.value === '-')) {
      consume();
      return { kind: 'unary', op: t.value, arg: parseUnary() };
    }
    return parsePower();
  }

  function parsePower(): ExprNode {
    const base = parsePrimary();
    if (peek()?.type === 'op' && (peek() as any).value === '^') {
      consume();
      const exp = parseUnary();
      return { kind: 'binary', op: '^', left: base, right: exp };
    }
    return base;
  }

  function parsePrimary(): ExprNode {
    const t = peek();
    if (!t) throw new Error('Thiếu toán hạng trong biểu thức.');

    if (t.type === 'num') {
      consume();
      return { kind: 'num', value: t.value };
    }

    if (t.type === 'ident') {
      consume();
      const lower = t.value.toLowerCase();
      if (KNOWN_FUNCS.has(lower)) {
        if (peek()?.type === 'lparen') {
          consume();
          const args: ExprNode[] = [];
          if (peek()?.type !== 'rparen') {
            args.push(parseAddSub());
            while (peek()?.type === 'comma') {
              consume();
              args.push(parseAddSub());
            }
          }
          if (peek()?.type !== 'rparen') throw new Error(`Thiếu dấu đóng ngoặc cho hàm ${t.value}.`);
          consume();
          return { kind: 'call', fn: lower, args };
        }
        // Allow shorthand like "sin x" or "sqrt 2"
        const arg = parseUnary();
        return { kind: 'call', fn: lower, args: [arg] };
      }
      if (CONSTANTS[lower] !== undefined) {
        return { kind: 'num', value: CONSTANTS[lower] };
      }
      return { kind: 'var', name: t.value };
    }

    if (t.type === 'lparen') {
      consume();
      const inner = parseAddSub();
      if (peek()?.type !== 'rparen') throw new Error('Thiếu dấu đóng ngoặc ")".');
      consume();
      return inner;
    }

    throw new Error('Cú pháp biểu thức không hợp lệ.');
  }

  const ast = parseAddSub();
  if (pos < tokens.length) {
    throw new Error('Biểu thức có phần dư không hợp lệ.');
  }
  return ast;
}

export function evalAst(node: ExprNode, scope: Record<string, number>): number {
  switch (node.kind) {
    case 'num':
      return node.value;
    case 'var': {
      if (scope[node.name] !== undefined) return scope[node.name];
      const lower = node.name.toLowerCase();
      if (scope[lower] !== undefined) return scope[lower];
      if (CONSTANTS[lower] !== undefined) return CONSTANTS[lower];
      return NaN;
    }
    case 'unary': {
      const v = evalAst(node.arg, scope);
      return node.op === '-' ? -v : v;
    }
    case 'binary': {
      const l = evalAst(node.left, scope);
      const r = evalAst(node.right, scope);
      switch (node.op) {
        case '+':
          return l + r;
        case '-':
          return l - r;
        case '*':
          return l * r;
        case '/':
          return Math.abs(r) < 1e-12 ? NaN : l / r;
        case '^': {
          if (l < 0 && !Number.isInteger(r)) {
            // Support odd-root real cube roots like x^(1/3)
            const inv = 1 / r;
            if (Math.abs(inv - Math.round(inv)) < 1e-9 && Math.round(inv) % 2 !== 0) {
              return -Math.pow(-l, r);
            }
            return NaN;
          }
          return Math.pow(l, r);
        }
      }
    }
    case 'call': {
      const a = node.args.map((arg) => evalAst(arg, scope));
      const x = a[0];
      switch (node.fn) {
        case 'sin': return Math.sin(x);
        case 'cos': return Math.cos(x);
        case 'tan': return Math.abs(Math.cos(x)) < 1e-9 ? NaN : Math.tan(x);
        case 'cot': return Math.abs(Math.sin(x)) < 1e-9 ? NaN : Math.cos(x) / Math.sin(x);
        case 'sec': return Math.abs(Math.cos(x)) < 1e-9 ? NaN : 1 / Math.cos(x);
        case 'csc': return Math.abs(Math.sin(x)) < 1e-9 ? NaN : 1 / Math.sin(x);
        case 'asin': return Math.asin(x);
        case 'acos': return Math.acos(x);
        case 'atan': return Math.atan(x);
        case 'sinh': return Math.sinh(x);
        case 'cosh': return Math.cosh(x);
        case 'tanh': return Math.tanh(x);
        case 'sqrt': return x < 0 ? NaN : Math.sqrt(x);
        case 'cbrt': return Math.cbrt(x);
        case 'abs': return Math.abs(x);
        case 'ln': return x <= 0 ? NaN : Math.log(x);
        case 'log': return x <= 0 ? NaN : Math.log(x);
        case 'log10': return x <= 0 ? NaN : Math.log10(x);
        case 'log2': return x <= 0 ? NaN : Math.log2(x);
        case 'exp': return Math.exp(x);
        case 'floor': return Math.floor(x);
        case 'ceil': return Math.ceil(x);
        case 'round': return Math.round(x);
        case 'sign': return Math.sign(x);
        case 'min': return a.length >= 2 ? Math.min(...a) : x;
        case 'max': return a.length >= 2 ? Math.max(...a) : x;
        default: return NaN;
      }
    }
  }
}

const astCache = new Map<string, ExprNode>();

export function safeEvalMath(expr: string, scope: Record<string, number> = {}): number {
  const normalized = normalizeVnNumberIfSimple(expr);
  try {
    let ast = astCache.get(normalized);
    if (!ast) {
      ast = compileExpression(normalized);
      if (astCache.size > 300) astCache.clear();
      astCache.set(normalized, ast);
    }
    const v = evalAst(ast, scope);
    return Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}

export function normalizeVnNumberIfSimple(raw: string): string {
  const s = raw.trim();
  // Convert Vietnamese decimal comma like "1,5" or "-2,75" when not inside function argument list
  if (/^[+-]?\d+,\d+$/.test(s)) {
    return s.replace(',', '.');
  }
  return s;
}

/**
 * Splits a coordinate pair `(x, y)` or Vietnamese `(1,5; 2,5)`:
 * If `;` is present, semicolon separates x and y (and commas are treated as decimal points!).
 * Otherwise `,` separates x and y.
 */
export function parseCoordinatePair(
  rawInsideParens: string,
  scope: Record<string, number> = {},
): { x: number; y: number } | null {
  const inner = rawInsideParens.trim();
  let xPart = '';
  let yPart = '';
  if (inner.includes(';')) {
    const parts = inner.split(';');
    if (parts.length !== 2) return null;
    xPart = parts[0].trim().replace(/(\d),(\d)/g, '$1.$2');
    yPart = parts[1].trim().replace(/(\d),(\d)/g, '$1.$2');
  } else {
    // Split on top-level comma (not inside nested parens)
    let depth = 0;
    let splitIdx = -1;
    for (let i = 0; i < inner.length; i += 1) {
      if (inner[i] === '(') depth += 1;
      else if (inner[i] === ')') depth -= 1;
      else if (inner[i] === ',' && depth === 0) {
        if (splitIdx !== -1) return null;
        splitIdx = i;
      }
    }
    if (splitIdx === -1) return null;
    xPart = inner.slice(0, splitIdx).trim();
    yPart = inner.slice(splitIdx + 1).trim();
  }
  const x = safeEvalMath(xPart, scope);
  const y = safeEvalMath(yPart, scope);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

/**
 * Interval algebra for Vietnamese THPT OXY tools (Hop, Giao, PhanBu, BXD)
 */
export function parseSingleInterval(raw: string): RealInterval | null {
  const s = raw
    .trim()
    .replace(/−|–|—/g, '-')
    .replace(/\s+/g, '');
  if (!s) return null;
  const openCh = s[0];
  const closeCh = s[s.length - 1];
  if (!['(', '[', ']'].includes(openCh) || ![')', ']', '['].includes(closeCh)) return null;
  const lowClosed = openCh === '[';
  const highClosed = closeCh === ']';
  const body = s.slice(1, -1);

  let sep = body.includes(';') ? ';' : ',';
  const parts = body.split(sep);
  if (parts.length !== 2) return null;

  const parseBound = (token: string, isHigh: boolean): number => {
    const t = token.replace(/(\d),(\d)/g, '$1.$2').toLowerCase();
    if (t === '-∞' || t === '-oo' || t === '-inf' || t === '-infinity') return -Infinity;
    if (t === '+∞' || t === '∞' || t === '+oo' || t === 'oo' || t === '+inf' || t === 'inf') return Infinity;
    const v = safeEvalMath(t);
    if (!Number.isFinite(v)) return isHigh ? NaN : NaN;
    return v;
  };

  const low = parseBound(parts[0], false);
  const high = parseBound(parts[1], true);
  if (Number.isNaN(low) || Number.isNaN(high)) return null;
  if (low > high) return null;
  if (low === high && !(lowClosed && highClosed)) return null;

  return {
    low,
    high,
    lowClosed: Number.isFinite(low) ? lowClosed : false,
    highClosed: Number.isFinite(high) ? highClosed : false,
  };
}

export function normalizeIntervals(list: RealInterval[]): RealInterval[] {
  const valid = list
    .filter((iv) => iv.low < iv.high || (iv.low === iv.high && iv.lowClosed && iv.highClosed))
    .map((iv) => ({
      ...iv,
      lowClosed: Number.isFinite(iv.low) ? iv.lowClosed : false,
      highClosed: Number.isFinite(iv.high) ? iv.highClosed : false,
    }))
    .sort((a, b) => {
      if (a.low !== b.low) return a.low - b.low;
      return (b.lowClosed ? 1 : 0) - (a.lowClosed ? 1 : 0);
    });

  const merged: RealInterval[] = [];
  for (const iv of valid) {
    if (merged.length === 0) {
      merged.push({ ...iv });
      continue;
    }
    const last = merged[merged.length - 1];
    const touches =
      iv.low < last.high ||
      (iv.low === last.high && (iv.lowClosed || last.highClosed));
    if (touches) {
      if (iv.high > last.high) {
        last.high = iv.high;
        last.highClosed = iv.highClosed;
      } else if (iv.high === last.high) {
        last.highClosed = last.highClosed || iv.highClosed;
      }
    } else {
      merged.push({ ...iv });
    }
  }
  return merged;
}

export function unionIntervals(a: RealInterval[], b: RealInterval[]): RealInterval[] {
  return normalizeIntervals([...a, ...b]);
}

export function intersectIntervals(a: RealInterval[], b: RealInterval[]): RealInterval[] {
  const out: RealInterval[] = [];
  for (const x of a) {
    for (const y of b) {
      const low = Math.max(x.low, y.low);
      const high = Math.min(x.high, y.high);
      const lowClosed =
        x.low === y.low
          ? x.lowClosed && y.lowClosed
          : x.low > y.low
            ? x.lowClosed
            : y.lowClosed;
      const highClosed =
        x.high === y.high
          ? x.highClosed && y.highClosed
          : x.high < y.high
            ? x.highClosed
            : y.highClosed;
      if (low < high || (low === high && lowClosed && highClosed)) {
        out.push({
          low,
          high,
          lowClosed: Number.isFinite(low) ? lowClosed : false,
          highClosed: Number.isFinite(high) ? highClosed : false,
        });
      }
    }
  }
  return normalizeIntervals(out);
}

export function complementIntervals(
  subset: RealInterval[],
  universe: RealInterval[] = [{ low: -Infinity, high: Infinity, lowClosed: false, highClosed: false }],
): RealInterval[] {
  const normSub = normalizeIntervals(subset);
  let current = normalizeIntervals(universe);

  for (const sub of normSub) {
    const next: RealInterval[] = [];
    for (const u of current) {
      // No overlap
      if (
        sub.high < u.low ||
        sub.low > u.high ||
        (sub.high === u.low && !(sub.highClosed && u.lowClosed)) ||
        (sub.low === u.high && !(sub.lowClosed && u.highClosed))
      ) {
        next.push(u);
        continue;
      }
      // Left remainder
      if (sub.low > u.low || (sub.low === u.low && u.lowClosed && !sub.lowClosed)) {
        next.push({
          low: u.low,
          high: sub.low,
          lowClosed: u.lowClosed,
          highClosed: !sub.lowClosed,
        });
      }
      // Right remainder
      if (sub.high < u.high || (sub.high === u.high && u.highClosed && !sub.highClosed)) {
        next.push({
          low: sub.high,
          high: u.high,
          lowClosed: !sub.highClosed,
          highClosed: u.highClosed,
        });
      }
    }
    current = normalizeIntervals(next);
  }
  return current;
}

export function formatIntervalList(intervals: RealInterval[]): string {
  if (intervals.length === 0) return '∅';
  const fmtNum = (n: number) => {
    if (n === -Infinity) return '−∞';
    if (n === Infinity) return '+∞';
    return formatVnNumber(n);
  };
  return intervals
    .map((iv) => {
      if (iv.low === iv.high && iv.lowClosed && iv.highClosed) {
        return `{${fmtNum(iv.low)}}`;
      }
      return `${iv.lowClosed ? '[' : '('}${fmtNum(iv.low)}; ${fmtNum(iv.high)}${iv.highClosed ? ']' : ')'}`;
    })
    .join(' ∪ ');
}

export function formatVnNumber(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '?';
  const rounded = Math.abs(v) < 1e-9 ? 0 : Math.round(v * Math.pow(10, digits)) / Math.pow(10, digits);
  return String(rounded).replace('.', ',');
}

export type ParsedInputCommand =
  | { kind: 'point'; name?: string; x: number; y: number }
  | { kind: 'complex'; name?: string; x: number; y: number }
  | { kind: 'slider'; name: string; value: number }
  | { kind: 'function'; name?: string; expression: string }
  | { kind: 'implicit_line'; name?: string; a: number; b: number; c: number }
  | { kind: 'implicit_circle'; name?: string; cx: number; cy: number; r: number }
  | { kind: 'interval_set'; intervals: RealInterval[]; rawLabel: string; op: 'raw' | 'union' | 'intersect' | 'complement' }
  | { kind: 'command'; fn: string; args: string[] };

export function parseInputBarCommand(
  rawInput: string,
  sliderScope: Record<string, number> = {},
): ParsedInputCommand | { error: string } {
  const input = rawInput.trim().replace(/−|–|—/g, '-');
  if (!input) return { error: 'Vui lòng nhập tọa độ, phương trình hoặc hàm số.' };

  // 1. Interval operations: e.g. (-∞,2] ∩ (1,+∞) or [0,2) U (3,5] or (1,2]
  if (/[(\[]/.test(input[0]) && (input.includes('∩') || input.includes('∪') || /\b(giao|hop|and|or)\b/i.test(input) || /^[(\[][^=]+[)\]]$/.test(input))) {
    if (input.includes('∩') || /\bgiao\b/i.test(input)) {
      const parts = input.split(/∩|\bgiao\b/i).map((p) => parseSingleInterval(p));
      if (parts.length >= 2 && parts.every(Boolean)) {
        let acc = [parts[0]!];
        for (let i = 1; i < parts.length; i += 1) {
          acc = intersectIntervals(acc, [parts[i]!]);
        }
        return { kind: 'interval_set', intervals: acc, rawLabel: input, op: 'intersect' };
      }
    } else if (input.includes('∪') || /\bhop\b/i.test(input)) {
      const parts = input.split(/∪|\bhop\b/i).map((p) => parseSingleInterval(p));
      if (parts.length >= 2 && parts.every(Boolean)) {
        let acc = [parts[0]!];
        for (let i = 1; i < parts.length; i += 1) {
          acc = unionIntervals(acc, [parts[i]!]);
        }
        return { kind: 'interval_set', intervals: acc, rawLabel: input, op: 'union' };
      }
    } else {
      const single = parseSingleInterval(input);
      if (single) {
        return { kind: 'interval_set', intervals: [single], rawLabel: input, op: 'raw' };
      }
    }
  }

  // 2. Named point: A=(0,0) or P=(1,5;2,5) or unnamed (2,3)
  const ptMatch = input.match(/^(?:([A-Za-z][A-Za-z0-9_']*)\s*=\s*)?\(([^()]+)\)$/);
  if (ptMatch) {
    const pair = parseCoordinatePair(ptMatch[2], sliderScope);
    if (pair) {
      return { kind: 'point', name: ptMatch[1] || undefined, x: pair.x, y: pair.y };
    }
  }

  // 3. Complex number: z = 2 + 3i or 2 - 4i
  const complexMatch = input.match(/^(?:([a-zA-Z][a-zA-Z0-9_]*)\s*=\s*)?([+-]?\d+(?:[.,]\d+)?)\s*([+-])\s*(\d+(?:[.,]\d+)?)?i$/i);
  if (complexMatch) {
    const re = Number(complexMatch[2].replace(',', '.'));
    const sign = complexMatch[3] === '-' ? -1 : 1;
    const im = complexMatch[4] ? Number(complexMatch[4].replace(',', '.')) * sign : sign;
    if (Number.isFinite(re) && Number.isFinite(im)) {
      return { kind: 'complex', name: complexMatch[1] || undefined, x: re, y: im };
    }
  }

  // 4. Function: f(x) = ..., g(x) = ..., y = ...
  const fnMatch = input.match(/^([a-zA-Z][a-zA-Z0-9_]*)\s*\(\s*x\s*\)\s*=\s*(.+)$/);
  if (fnMatch) {
    const expr = fnMatch[2].trim().replace(/(\d),(\d)/g, '$1.$2');
    try {
      compileExpression(expr);
      return { kind: 'function', name: fnMatch[1], expression: expr };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Hàm số không hợp lệ.' };
    }
  }
  const yEqMatch = input.match(/^y\s*=\s*(.+)$/i);
  if (yEqMatch) {
    const expr = yEqMatch[1].trim().replace(/(\d),(\d)/g, '$1.$2');
    try {
      compileExpression(expr);
      return { kind: 'function', expression: expr };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Phương trình y = ... không hợp lệ.' };
    }
  }

  // 5. Named command call: Midpoint(A, B), Circle(A, 3), Polygon(A, B, C)...
  const cmdMatch = input.match(/^([A-Za-zÀ-ỹ][A-Za-z0-9_À-ỹ]*)\s*\((.+)\)$/);
  if (cmdMatch && !KNOWN_FUNCS.has(cmdMatch[1].toLowerCase())) {
    const args = cmdMatch[2].split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    return { kind: 'command', fn: cmdMatch[1], args };
  }

  // 6. Slider / scalar variable: a = 2 or m = -1,5
  const sliderMatch = input.match(/^([a-zA-Z][a-zA-Z0-9_]*)\s*=\s*([^=]+)$/);
  if (sliderMatch && sliderMatch[1].toLowerCase() !== 'x' && sliderMatch[1].toLowerCase() !== 'y') {
    const rhs = sliderMatch[2].trim().replace(/(\d),(\d)/g, '$1.$2');
    if (!/\bx\b/i.test(rhs)) {
      const val = safeEvalMath(rhs, sliderScope);
      if (Number.isFinite(val)) {
        return { kind: 'slider', name: sliderMatch[1], value: val };
      }
    }
  }

  // 7. Implicit circle: (x-h)^2 + (y-k)^2 = r^2 or x^2 + y^2 = R
  const eqParts = input.split('=');
  if (eqParts.length === 2) {
    const lhs = eqParts[0].trim().replace(/(\d),(\d)/g, '$1.$2');
    const rhs = eqParts[1].trim().replace(/(\d),(\d)/g, '$1.$2');
    // Sample quadratic/linear equation F(x,y) = lhs - rhs at 6 points
    const fxy = (x: number, y: number) => {
      const lv = safeEvalMath(lhs, { ...sliderScope, x, y });
      const rv = safeEvalMath(rhs, { ...sliderScope, x, y });
      return lv - rv;
    };
    const f00 = fxy(0, 0);
    const f10 = fxy(1, 0);
    const fm10 = fxy(-1, 0);
    const f01 = fxy(0, 1);
    const f0m1 = fxy(0, -1);
    if ([f00, f10, fm10, f01, f0m1].every(Number.isFinite)) {
      const A = (f10 + fm10 - 2 * f00) / 2;
      const C = (f01 + f0m1 - 2 * f00) / 2;
      const D = (f10 - fm10) / 2;
      const E = (f01 - f0m1) / 2;
      const F = f00;
      if (Math.abs(A) < 1e-7 && Math.abs(C) < 1e-7 && (Math.abs(D) > 1e-7 || Math.abs(E) > 1e-7)) {
        return { kind: 'implicit_line', a: D, b: E, c: F };
      }
      if (Math.abs(A) > 1e-7 && Math.abs(A - C) < 1e-6) {
        const cx = -D / (2 * A);
        const cy = -E / (2 * A);
        const r2 = cx * cx + cy * cy - F / A;
        if (r2 > 0) {
          return { kind: 'implicit_circle', cx, cy, r: Math.sqrt(r2) };
        }
        return { error: 'Phương trình đường tròn có bán kính không dương (r² ≤ 0).' };
      }
    }
  }

  // 8. Bare expression in x -> plot as function f(x)
  const bare = input.replace(/(\d),(\d)/g, '$1.$2');
  try {
    compileExpression(bare);
    return { kind: 'function', expression: bare };
  } catch (e) {
    return {
      error:
        e instanceof Error
          ? e.message
          : 'Không nhận diện được lệnh. Thử: A=(0,0), P=(1,5;2,5), y=2x+1, f(x)=x^2-4, y=1/x, a=2',
    };
  }
}
