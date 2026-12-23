import type { ResolvedCircle, ResolvedConic, ResolvedLine, Vec2 } from '../types';
import { safeEvalMath } from './mathParser';

export const EPS = 1e-8;

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function midpoint(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function lineFromTwoPoints(p1: Vec2, p2: Vec2): { a: number; b: number; c: number } | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < EPS) return null;
  // Normal (dy, -dx), normalized
  const a = dy / len;
  const b = -dx / len;
  const c = -(a * p1.x + b * p1.y);
  return { a, b, c };
}

export function distancePointToLine(p: Vec2, l: { a: number; b: number; c: number }): number {
  const denom = Math.hypot(l.a, l.b);
  if (denom < EPS) return Infinity;
  return Math.abs(l.a * p.x + l.b * p.y + l.c) / denom;
}

export function projectPointToLine(p: Vec2, l: { a: number; b: number; c: number }): Vec2 {
  const denom = l.a * l.a + l.b * l.b;
  if (denom < EPS) return { ...p };
  const t = (l.a * p.x + l.b * p.y + l.c) / denom;
  return { x: p.x - l.a * t, y: p.y - l.b * t };
}

export function reflectPointOverLine(p: Vec2, l: { a: number; b: number; c: number }): Vec2 {
  const proj = projectPointToLine(p, l);
  return { x: 2 * proj.x - p.x, y: 2 * proj.y - p.y };
}

export function reflectPointOverPoint(p: Vec2, center: Vec2): Vec2 {
  return { x: 2 * center.x - p.x, y: 2 * center.y - p.y };
}

export function invertPointOverCircle(p: Vec2, c: { cx: number; cy: number; r: number }): Vec2 | null {
  const dx = p.x - c.cx;
  const dy = p.y - c.cy;
  const d2 = dx * dx + dy * dy;
  if (d2 < EPS || c.r <= EPS) return null;
  const factor = (c.r * c.r) / d2;
  return { x: c.cx + dx * factor, y: c.cy + dy * factor };
}

export function rotatePointAround(p: Vec2, center: Vec2, angleRad: number): Vec2 {
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  const cs = Math.cos(angleRad);
  const sn = Math.sin(angleRad);
  return {
    x: center.x + dx * cs - dy * sn,
    y: center.y + dx * sn + dy * cs,
  };
}

export function dilatePointFrom(p: Vec2, center: Vec2, k: number): Vec2 {
  return {
    x: center.x + k * (p.x - center.x),
    y: center.y + k * (p.y - center.y),
  };
}

export function triangleAreaSigned(a: Vec2, b: Vec2, c: Vec2): number {
  return 0.5 * ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
}

export function polygonAreaAndPerimeter(verts: Vec2[]): { area: number; perimeter: number } {
  if (verts.length < 2) return { area: 0, perimeter: 0 };
  let sum = 0;
  let perim = 0;
  for (let i = 0; i < verts.length; i += 1) {
    const cur = verts[i];
    const nxt = verts[(i + 1) % verts.length];
    sum += cur.x * nxt.y - nxt.x * cur.y;
    perim += dist(cur, nxt);
  }
  return { area: Math.abs(sum) * 0.5, perimeter: perim };
}

export function circumcircleOfThreePoints(a: Vec2, b: Vec2, c: Vec2): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-7) return null; // collinear or coincident
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - cx, a.y - cy);
  if (!Number.isFinite(r) || r <= EPS) return null;
  return { cx, cy, r };
}

export function incircleOfTriangle(a: Vec2, b: Vec2, c: Vec2): { cx: number; cy: number; r: number } | null {
  const area = Math.abs(triangleAreaSigned(a, b, c));
  if (area < 1e-7) return null;
  const la = dist(b, c);
  const lb = dist(c, a);
  const lc = dist(a, b);
  const perim = la + lb + lc;
  if (perim < EPS) return null;
  return {
    cx: (la * a.x + lb * b.x + lc * c.x) / perim,
    cy: (la * a.y + lb * b.y + lc * c.y) / perim,
    r: (2 * area) / perim,
  };
}

/** Excircle opposite vertex `a` (tangent to BC and extensions of AB, AC) */
export function excircleOppositeA(a: Vec2, b: Vec2, c: Vec2): { cx: number; cy: number; r: number } | null {
  const area = Math.abs(triangleAreaSigned(a, b, c));
  if (area < 1e-7) return null;
  const la = dist(b, c);
  const lb = dist(c, a);
  const lc = dist(a, b);
  const denom = lb + lc - la;
  if (Math.abs(denom) < EPS) return null;
  return {
    cx: (-la * a.x + lb * b.x + lc * c.x) / denom,
    cy: (-la * a.y + lb * b.y + lc * c.y) / denom,
    r: (2 * area) / denom,
  };
}

export function isPointWithinLineBounds(p: Vec2, l: ResolvedLine): boolean {
  if (l.subKind === 'line') return true;
  const vx = l.p2.x - l.p1.x;
  const vy = l.p2.y - l.p1.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < EPS) return false;
  const t = ((p.x - l.p1.x) * vx + (p.y - l.p1.y) * vy) / len2;
  if (l.subKind === 'ray') return t >= -1e-6;
  return t >= -1e-6 && t <= 1 + 1e-6;
}

export function intersectTwoLines(l1: ResolvedLine, l2: ResolvedLine): Vec2[] {
  const det = l1.a * l2.b - l2.a * l1.b;
  if (Math.abs(det) < 1e-9) return [];
  const x = (l1.b * l2.c - l2.b * l1.c) / det;
  const y = (l2.a * l1.c - l1.a * l2.c) / det;
  const pt = { x, y };
  if (!isPointWithinLineBounds(pt, l1) || !isPointWithinLineBounds(pt, l2)) return [];
  return [pt];
}

export function intersectLineCircle(l: ResolvedLine, c: ResolvedCircle): Vec2[] {
  const norm2 = l.a * l.a + l.b * l.b;
  if (norm2 < EPS || c.r <= EPS) return [];
  const norm = Math.sqrt(norm2);
  const a = l.a / norm;
  const b = l.b / norm;
  const cc = l.c / norm;
  const d = a * c.cx + b * c.cy + cc;
  const absD = Math.abs(d);
  if (absD > c.r + 1e-6) return [];
  const x0 = c.cx - a * d;
  const y0 = c.cy - b * d;
  const h = Math.sqrt(Math.max(0, c.r * c.r - d * d));
  const candidates: Vec2[] =
    h < 1e-6
      ? [{ x: x0, y: y0 }]
      : [
          { x: x0 - b * h, y: y0 + a * h },
          { x: x0 + b * h, y: y0 - a * h },
        ];
  return candidates.filter((pt) => isPointWithinLineBounds(pt, l));
}

export function intersectTwoCircles(c1: ResolvedCircle, c2: ResolvedCircle): Vec2[] {
  const dx = c2.cx - c1.cx;
  const dy = c2.cy - c1.cy;
  const d = Math.hypot(dx, dy);
  if (d < 1e-7) return []; // concentric
  if (d > c1.r + c2.r + 1e-6 || d < Math.abs(c1.r - c2.r) - 1e-6) return [];
  const a = (c1.r * c1.r - c2.r * c2.r + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, c1.r * c1.r - a * a));
  const xm = c1.cx + (a * dx) / d;
  const ym = c1.cy + (a * dy) / d;
  if (h < 1e-6) return [{ x: xm, y: ym }];
  const rx = (-dy * h) / d;
  const ry = (dx * h) / d;
  return [
    { x: xm + rx, y: ym + ry },
    { x: xm - rx, y: ym - ry },
  ];
}

export function intersectLineConic(l: ResolvedLine, q: ResolvedConic): Vec2[] {
  // Parameterize line p(t) = p0 + t * dir
  const norm = Math.hypot(l.a, l.b);
  if (norm < EPS) return [];
  const a = l.a / norm;
  const b = l.b / norm;
  const c = l.c / norm;
  const p0 = { x: -a * c, y: -b * c };
  const dir = { x: -b, y: a };
  // Plug x = p0.x + t*dir.x, y = p0.y + t*dir.y into A x^2 + B xy + C y^2 + D x + E y + F = 0
  const qa = q.A * dir.x * dir.x + q.B * dir.x * dir.y + q.C * dir.y * dir.y;
  const qb =
    2 * q.A * p0.x * dir.x +
    q.B * (p0.x * dir.y + p0.y * dir.x) +
    2 * q.C * p0.y * dir.y +
    q.D * dir.x +
    q.E * dir.y;
  const qc =
    q.A * p0.x * p0.x +
    q.B * p0.x * p0.y +
    q.C * p0.y * p0.y +
    q.D * p0.x +
    q.E * p0.y +
    q.F;

  const ts: number[] = [];
  if (Math.abs(qa) < 1e-9) {
    if (Math.abs(qb) > 1e-9) ts.push(-qc / qb);
  } else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc >= -1e-7) {
      const sq = Math.sqrt(Math.max(0, disc));
      ts.push((-qb - sq) / (2 * qa));
      if (sq > 1e-6) ts.push((-qb + sq) / (2 * qa));
    }
  }
  return ts
    .map((t) => ({ x: p0.x + t * dir.x, y: p0.y + t * dir.y }))
    .filter((pt) => isPointWithinLineBounds(pt, l));
}

export function tangentsFromPointToCircle(p: Vec2, c: ResolvedCircle): Array<{ a: number; b: number; c: number; touch: Vec2 }> {
  const dx = p.x - c.cx;
  const dy = p.y - c.cy;
  const d2 = dx * dx + dy * dy;
  const r2 = c.r * c.r;
  if (d2 < r2 - 1e-5 || c.r <= EPS) return [];
  if (Math.abs(d2 - r2) <= 1e-4) {
    // Point on circle: single tangent perpendicular to radius
    const d = Math.sqrt(d2);
    const a = dx / d;
    const b = dy / d;
    return [{ a, b, c: -(a * p.x + b * p.y), touch: { ...p } }];
  }
  const d = Math.sqrt(d2);
  const baseAngle = Math.atan2(dy, dx);
  const alpha = Math.acos(Math.min(1, c.r / d));
  const out: Array<{ a: number; b: number; c: number; touch: Vec2 }> = [];
  for (const sgn of [1, -1]) {
    const theta = baseAngle + sgn * alpha;
    const tx = c.cx + c.r * Math.cos(theta);
    const ty = c.cy + c.r * Math.sin(theta);
    const ln = lineFromTwoPoints(p, { x: tx, y: ty });
    if (ln) out.push({ ...ln, touch: { x: tx, y: ty } });
  }
  return out;
}

export function commonTangentsOfCircles(
  c1: ResolvedCircle,
  c2: ResolvedCircle,
  tangentType: 'external' | 'internal',
): Array<{ a: number; b: number; c: number; p1: Vec2; p2: Vec2 }> {
  const dx = c2.cx - c1.cx;
  const dy = c2.cy - c1.cy;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return [];
  const dr = tangentType === 'external' ? c1.r - c2.r : c1.r + c2.r;
  if (Math.abs(dr) > d + 1e-6) return [];
  const ratio = Math.max(-1, Math.min(1, dr / d));
  const base = Math.atan2(dy, dx);
  const phi = Math.acos(ratio);
  const sign2 = tangentType === 'external' ? 1 : -1;
  const results: Array<{ a: number; b: number; c: number; p1: Vec2; p2: Vec2 }> = [];
  for (const s of [1, -1]) {
    const ang1 = base + s * phi;
    const ang2 = sign2 === 1 ? ang1 : ang1 + Math.PI;
    const p1 = { x: c1.cx + c1.r * Math.cos(ang1), y: c1.cy + c1.r * Math.sin(ang1) };
    const p2 = { x: c2.cx + c2.r * Math.cos(ang2), y: c2.cy + c2.r * Math.sin(ang2) };
    const ln = lineFromTwoPoints(p1, p2);
    if (ln) {
      results.push({ ...ln, p1, p2 });
    } else {
      // Internally or externally tangent at a single shared point -> perpendicular to center line
      const nx = dx / d;
      const ny = dy / d;
      results.push({ a: nx, b: ny, c: -(nx * p1.x + ny * p1.y), p1, p2: { x: p1.x - ny, y: p1.y + nx } });
      break;
    }
  }
  return results;
}

/** Polar line of point P w.r.t conic Ax^2 + Bxy + Cy^2 + Dx + Ey + F = 0 */
export function polarLineOfPointConic(p: Vec2, q: ResolvedConic): { a: number; b: number; c: number } | null {
  const a = 2 * q.A * p.x + q.B * p.y + q.D;
  const b = q.B * p.x + 2 * q.C * p.y + q.E;
  const c = q.D * p.x + q.E * p.y + 2 * q.F;
  const norm = Math.hypot(a, b);
  if (norm < 1e-8) return null;
  return { a: a / norm, b: b / norm, c: c / norm };
}

/** Conjugate diameter line of direction (dx, dy) w.r.t conic */
export function diameterLineOfConic(dir: Vec2, q: ResolvedConic): { a: number; b: number; c: number } | null {
  // Polar of point at infinity (dx, dy, 0)
  const a = 2 * q.A * dir.x + q.B * dir.y;
  const b = q.B * dir.x + 2 * q.C * dir.y;
  const c = q.D * dir.x + q.E * dir.y;
  const norm = Math.hypot(a, b);
  if (norm < 1e-8) return null;
  return { a: a / norm, b: b / norm, c: c / norm };
}

/** Solve conic Ax^2 + Bxy + Cy^2 + Dx + Ey + F = 0 passing through 5 points via 5x6 Gaussian elimination */
export function solveConicThroughFivePoints(pts: Vec2[]): ResolvedConic | null {
  if (pts.length !== 5) return null;
  const M = pts.map((p) => [p.x * p.x, p.x * p.y, p.y * p.y, p.x, p.y, 1]);
  const rows = 5;
  const cols = 6;
  const pivotCols: number[] = [];
  let r = 0;

  for (let c = 0; c < cols && r < rows; c += 1) {
    let best = r;
    for (let i = r + 1; i < rows; i += 1) {
      if (Math.abs(M[i][c]) > Math.abs(M[best][c])) best = i;
    }
    if (Math.abs(M[best][c]) < 1e-9) continue;
    [M[r], M[best]] = [M[best], M[r]];
    const piv = M[r][c];
    for (let j = c; j < cols; j += 1) M[r][j] /= piv;
    for (let i = 0; i < rows; i += 1) {
      if (i !== r && Math.abs(M[i][c]) > 1e-12) {
        const f = M[i][c];
        for (let j = c; j < cols; j += 1) M[i][j] -= f * M[r][j];
      }
    }
    pivotCols.push(c);
    r += 1;
  }

  if (pivotCols.length < 5) return null;
  const freeCol = [0, 1, 2, 3, 4, 5].find((c) => !pivotCols.includes(c));
  if (freeCol === undefined) return null;

  const sol = [0, 0, 0, 0, 0, 0];
  sol[freeCol] = 1;
  for (let i = 0; i < pivotCols.length; i += 1) {
    sol[pivotCols[i]] = -M[i][freeCol];
  }

  const [A, B, C, D, E, F] = sol;
  const disc = B * B - 4 * A * C;
  const kind: ResolvedConic['kind'] =
    disc < -1e-6 ? 'ellipse' : disc > 1e-6 ? 'hyperbola' : 'parabola';

  return { A, B, C, D, E, F, kind, defined: true };
}

/** OLS Best Fit Line through a set of points */
export function bestFitLine(pts: Vec2[]): { a: number; b: number; c: number; p1: Vec2; p2: Vec2 } | null {
  if (pts.length < 2) return null;
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (const p of pts) {
    sxx += (p.x - mx) * (p.x - mx);
    sxy += (p.x - mx) * (p.y - my);
  }
  if (sxx < 1e-9) {
    // Vertical line x = mx
    return { a: 1, b: 0, c: -mx, p1: { x: mx, y: my - 1 }, p2: { x: mx, y: my + 1 } };
  }
  const m = sxy / sxx;
  const intercept = my - m * mx;
  const p1 = { x: mx - 1, y: m * (mx - 1) + intercept };
  const p2 = { x: mx + 1, y: m * (mx + 1) + intercept };
  const ln = lineFromTwoPoints(p1, p2);
  if (!ln) return null;
  return { ...ln, p1, p2 };
}

/** Numerical roots of f(x) in [xMin, xMax] using sign-change scan + bisection */
export function findFunctionRoots(
  expr: string,
  scope: Record<string, number>,
  xMin: number,
  xMax: number,
): Vec2[] {
  const N = 420;
  const dx = (xMax - xMin) / N;
  const roots: Vec2[] = [];
  const evalF = (x: number) => safeEvalMath(expr, { ...scope, x });

  const pushUnique = (xr: number) => {
    const clean = Math.abs(xr) < 1e-7 ? 0 : xr;
    if (!roots.some((r) => Math.abs(r.x - clean) < 1e-3)) {
      roots.push({ x: clean, y: 0 });
    }
  };

  let prevX = xMin;
  let prevY = evalF(prevX);

  for (let i = 1; i <= N; i += 1) {
    const x = xMin + i * dx;
    const y = evalF(x);
    if (Number.isFinite(y) && Math.abs(y) < 1e-7) {
      pushUnique(x);
    } else if (Number.isFinite(prevY) && Number.isFinite(y) && prevY * y < 0) {
      // Avoid false roots across vertical asymptotes (huge jump)
      if (Math.abs(y - prevY) < 120) {
        let lo = prevX;
        let hi = x;
        let flo = prevY;
        for (let iter = 0; iter < 36; iter += 1) {
          const mid = 0.5 * (lo + hi);
          const fmid = evalF(mid);
          if (!Number.isFinite(fmid)) break;
          if (flo * fmid <= 0) {
            hi = mid;
          } else {
            lo = mid;
            flo = fmid;
          }
        }
        const xr = 0.5 * (lo + hi);
        const yr = evalF(xr);
        if (Number.isFinite(yr) && Math.abs(yr) < 1e-2) {
          pushUnique(xr);
        }
      }
    } else if (Number.isFinite(prevY) && Number.isFinite(y) && i >= 2) {
      // Check touching root (even multiplicity like (x-1)^2)
      const prev2X = xMin + (i - 2) * dx;
      const prev2Y = evalF(prev2X);
      if (
        Number.isFinite(prev2Y) &&
        Math.abs(prevY) < 0.08 &&
        ((prevY >= 0 && prevY <= prev2Y && prevY <= y) || (prevY <= 0 && prevY >= prev2Y && prevY >= y))
      ) {
        // Golden section refine on |f(x)|
        let a = prev2X;
        let b = x;
        for (let iter = 0; iter < 28; iter += 1) {
          const m1 = a + (b - a) / 3;
          const m2 = b - (b - a) / 3;
          if (Math.abs(evalF(m1)) < Math.abs(evalF(m2))) b = m2;
          else a = m1;
        }
        const xr = 0.5 * (a + b);
        if (Math.abs(evalF(xr)) < 1e-4) pushUnique(xr);
      }
    }
    prevX = x;
    prevY = y;
  }
  return roots;
}

/** Numerical local extrema of f(x) in [xMin, xMax] */
export function findFunctionExtrema(
  expr: string,
  scope: Record<string, number>,
  xMin: number,
  xMax: number,
): Vec2[] {
  const N = 420;
  const dx = (xMax - xMin) / N;
  const h = 1e-5;
  const evalF = (x: number) => safeEvalMath(expr, { ...scope, x });
  const evalDeriv = (x: number) => {
    const f1 = evalF(x + h);
    const f2 = evalF(x - h);
    if (!Number.isFinite(f1) || !Number.isFinite(f2)) return NaN;
    return (f1 - f2) / (2 * h);
  };

  const extrema: Vec2[] = [];
  let prevX = xMin;
  let prevD = evalDeriv(prevX);

  for (let i = 1; i <= N; i += 1) {
    const x = xMin + i * dx;
    const d = evalDeriv(x);
    if (Number.isFinite(prevD) && Number.isFinite(d) && prevD * d <= 0 && Math.abs(d - prevD) < 500) {
      let lo = prevX;
      let hi = x;
      let dlo = prevD;
      for (let iter = 0; iter < 32; iter += 1) {
        const mid = 0.5 * (lo + hi);
        const dmid = evalDeriv(mid);
        if (!Number.isFinite(dmid)) break;
        if (dlo * dmid <= 0) {
          hi = mid;
        } else {
          lo = mid;
          dlo = dmid;
        }
      }
      const xm = 0.5 * (lo + hi);
      const ym = evalF(xm);
      const dm = evalDeriv(xm);
      if (Number.isFinite(ym) && Number.isFinite(dm) && Math.abs(dm) < 0.05) {
        const cleanX = Math.abs(xm) < 1e-6 ? 0 : xm;
        const cleanY = Math.abs(ym) < 1e-6 ? 0 : ym;
        if (!extrema.some((e) => Math.abs(e.x - cleanX) < 1e-2)) {
          extrema.push({ x: cleanX, y: cleanY });
        }
      }
    }
    prevX = x;
    prevD = d;
  }
  return extrema;
}

/** Intersect line with function y = f(x) numerically in [xMin, xMax] */
export function intersectLineWithFunction(
  line: ResolvedLine,
  expr: string,
  scope: Record<string, number>,
  xMin: number,
  xMax: number,
): Vec2[] {
  const evalF = (x: number) => safeEvalMath(expr, { ...scope, x });
  if (Math.abs(line.b) < 1e-8) {
    // Vertical line x = -c/a
    const x0 = -line.c / line.a;
    const y0 = evalF(x0);
    if (!Number.isFinite(y0)) return [];
    const pt = { x: x0, y: y0 };
    return isPointWithinLineBounds(pt, line) ? [pt] : [];
  }
  const N = 400;
  const dx = (xMax - xMin) / N;
  const g = (x: number) => evalF(x) - (-(line.a * x + line.c) / line.b);
  const pts: Vec2[] = [];
  let px = xMin;
  let pg = g(px);
  for (let i = 1; i <= N; i += 1) {
    const x = xMin + i * dx;
    const gv = g(x);
    if (Number.isFinite(pg) && Number.isFinite(gv) && pg * gv <= 0 && Math.abs(gv - pg) < 120) {
      let lo = px;
      let hi = x;
      let glo = pg;
      for (let it = 0; it < 30; it += 1) {
        const mid = 0.5 * (lo + hi);
        const gm = g(mid);
        if (!Number.isFinite(gm)) break;
        if (glo * gm <= 0) hi = mid;
        else {
          lo = mid;
          glo = gm;
        }
      }
      const xr = 0.5 * (lo + hi);
      const yr = evalF(xr);
      if (Number.isFinite(yr)) {
        const pt = { x: xr, y: yr };
        if (isPointWithinLineBounds(pt, line) && !pts.some((p) => dist(p, pt) < 1e-2)) {
          pts.push(pt);
        }
      }
    }
    px = x;
    pg = gv;
  }
  return pts;
}

/** Intersect two functions f(x) and g(x) numerically in [xMin, xMax] */
export function intersectTwoFunctions(
  expr1: string,
  expr2: string,
  scope: Record<string, number>,
  xMin: number,
  xMax: number,
): Vec2[] {
  const N = 400;
  const dx = (xMax - xMin) / N;
  const f1 = (x: number) => safeEvalMath(expr1, { ...scope, x });
  const f2 = (x: number) => safeEvalMath(expr2, { ...scope, x });
  const diff = (x: number) => f1(x) - f2(x);
  const pts: Vec2[] = [];
  let px = xMin;
  let pd = diff(px);
  for (let i = 1; i <= N; i += 1) {
    const x = xMin + i * dx;
    const dv = diff(x);
    if (Number.isFinite(pd) && Number.isFinite(dv) && pd * dv <= 0 && Math.abs(dv - pd) < 120) {
      let lo = px;
      let hi = x;
      let dlo = pd;
      for (let it = 0; it < 30; it += 1) {
        const mid = 0.5 * (lo + hi);
        const dm = diff(mid);
        if (!Number.isFinite(dm)) break;
        if (dlo * dm <= 0) hi = mid;
        else {
          lo = mid;
          dlo = dm;
        }
      }
      const xr = 0.5 * (lo + hi);
      const yr = f1(xr);
      if (Number.isFinite(yr) && !pts.some((p) => dist(p, { x: xr, y: yr }) < 1e-2)) {
        pts.push({ x: xr, y: yr });
      }
    }
    px = x;
    pd = dv;
  }
  return pts;
}

/** Sample function graph into continuous polyline runs, cleanly breaking across discontinuities / asymptotes */
export function sampleFunctionPolylines(
  expr: string,
  scope: Record<string, number>,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  steps = 640,
): Vec2[][] {
  const runs: Vec2[][] = [];
  let current: Vec2[] = [];
  const ySpan = Math.max(4, yMax - yMin);
  const yLimit = ySpan * 4;
  const dx = (xMax - xMin) / steps;

  let prevX = NaN;
  let prevY = NaN;

  for (let i = 0; i <= steps; i += 1) {
    const x = xMin + i * dx;
    const y = safeEvalMath(expr, { ...scope, x });

    const outOfRange = !Number.isFinite(y) || Math.abs(y) > Math.max(Math.abs(yMin), Math.abs(yMax)) + yLimit;
    if (outOfRange) {
      if (current.length >= 2) runs.push(current);
      current = [];
      prevX = NaN;
      prevY = NaN;
      continue;
    }

    if (current.length > 0 && Number.isFinite(prevY)) {
      // Check for vertical asymptote or jump discontinuity between prevX and x
      const dy = Math.abs(y - prevY);
      const midY = safeEvalMath(expr, { ...scope, x: 0.5 * (prevX + x) });
      const signFlipBigJump = prevY * y < 0 && dy > ySpan * 0.45;
      const midDiscontinuous =
        !Number.isFinite(midY) ||
        (dy > ySpan * 0.35 && Math.abs(midY - 0.5 * (prevY + y)) > dy * 0.65);

      if (signFlipBigJump || midDiscontinuous || dy > ySpan * 1.4) {
        if (current.length >= 2) runs.push(current);
        current = [{ x, y }];
        prevX = x;
        prevY = y;
        continue;
      }
    }

    current.push({ x, y });
    prevX = x;
    prevY = y;
  }
  if (current.length >= 2) runs.push(current);
  return runs;
}

/** Recognize freehand shape (move-03): segment, circle, triangle, rectangle, or raw stroke */
export type RecognizedFreehand =
  | { kind: 'segment'; p1: Vec2; p2: Vec2 }
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'polygon'; vertices: Vec2[] }
  | { kind: 'freehand'; points: Vec2[] };

export function recognizeFreehandStroke(pts: Vec2[]): RecognizedFreehand {
  if (pts.length < 3) return { kind: 'freehand', points: pts };
  const first = pts[0];
  const last = pts[pts.length - 1];
  let totalLen = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
    if (i > 0) totalLen += dist(pts[i - 1], p);
  }
  const bboxDiag = Math.hypot(maxX - minX, maxY - minY);
  if (bboxDiag < 0.25) return { kind: 'freehand', points: pts };

  // 1. Straight line segment test
  const chord = dist(first, last);
  if (chord > bboxDiag * 0.78 && totalLen / Math.max(chord, EPS) < 1.14) {
    return { kind: 'segment', p1: first, p2: last };
  }

  // Closed shape tests
  const closed = chord < bboxDiag * 0.32;
  if (closed) {
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const radii = pts.map((p) => Math.hypot(p.x - cx, p.y - cy));
    const meanR = radii.reduce((s, r) => s + r, 0) / radii.length;
    const variance = radii.reduce((s, r) => s + (r - meanR) * (r - meanR), 0) / radii.length;
    const cv = Math.sqrt(variance) / Math.max(meanR, EPS);
    if (cv < 0.16 && meanR > 0.2) {
      return { kind: 'circle', cx, cy, r: meanR };
    }

    // Simplify closed polygon via Ramer-Douglas-Peucker
    const simplified = rdpSimplify(pts, bboxDiag * 0.085);
    const cleaned = simplified.length > 1 && dist(simplified[0], simplified[simplified.length - 1]) < bboxDiag * 0.25
      ? simplified.slice(0, -1)
      : simplified;
    if (cleaned.length === 3 || cleaned.length === 4) {
      return { kind: 'polygon', vertices: cleaned };
    }
  }

  return { kind: 'freehand', points: pts };
}

function rdpSimplify(pts: Vec2[], tol: number): Vec2[] {
  if (pts.length <= 2) return pts;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const ln = lineFromTwoPoints(a, b);
  let maxD = -1;
  let idx = 0;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const d = ln ? distancePointToLine(pts[i], ln) : dist(a, pts[i]);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > tol) {
    const left = rdpSimplify(pts.slice(0, idx + 1), tol);
    const right = rdpSimplify(pts.slice(idx), tol);
    return [...left.slice(0, -1), ...right];
  }
  return [a, b];
}

/** Closest parameter t and point on a circle/line/conic/function for Point on Object */
export function pointOnLineFromParam(l: ResolvedLine, param: number): Vec2 {
  if (l.subKind === 'segment') {
    const t = Math.max(0, Math.min(1, param));
    return { x: l.p1.x + t * (l.p2.x - l.p1.x), y: l.p1.y + t * (l.p2.y - l.p1.y) };
  }
  if (l.subKind === 'ray') {
    const t = Math.max(0, param);
    return { x: l.p1.x + t * (l.p2.x - l.p1.x), y: l.p1.y + t * (l.p2.y - l.p1.y) };
  }
  return { x: l.p1.x + param * (l.p2.x - l.p1.x), y: l.p1.y + param * (l.p2.y - l.p1.y) };
}

export function paramOfPointOnLine(l: ResolvedLine, p: Vec2): number {
  const vx = l.p2.x - l.p1.x;
  const vy = l.p2.y - l.p1.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < EPS) return 0;
  let t = ((p.x - l.p1.x) * vx + (p.y - l.p1.y) * vy) / len2;
  if (l.subKind === 'segment') t = Math.max(0, Math.min(1, t));
  else if (l.subKind === 'ray') t = Math.max(0, t);
  return t;
}

export function pointOnCircleFromParam(c: ResolvedCircle, angleRad: number): Vec2 {
  return { x: c.cx + c.r * Math.cos(angleRad), y: c.cy + c.r * Math.sin(angleRad) };
}

/** Check geometric relations between two resolved objects (for `measure-07` Relation) */
export function describeGeometricRelation(
  name1: string,
  obj1: { kind: string; line?: ResolvedLine; circle?: ResolvedCircle; point?: Vec2; area?: number },
  name2: string,
  obj2: { kind: string; line?: ResolvedLine; circle?: ResolvedCircle; point?: Vec2; area?: number },
): string[] {
  const notes: string[] = [];

  if (obj1.line && obj2.line) {
    const l1 = obj1.line;
    const l2 = obj2.line;
    const cross = Math.abs(l1.a * l2.b - l2.a * l1.b);
    const dot = Math.abs(l1.a * l2.a + l1.b * l2.b);
    if (cross < 1e-4) {
      const d = distancePointToLine(l1.p1, l2);
      if (d < 1e-4) notes.push(`${name1} và ${name2} trùng nhau.`);
      else notes.push(`${name1} song song với ${name2} (khoảng cách = ${d.toFixed(2)}).`);
    } else if (dot < 1e-4) {
      notes.push(`${name1} vuông góc với ${name2} (góc 90°).`);
    } else {
      const ang = (Math.acos(Math.min(1, dot)) * 180) / Math.PI;
      notes.push(`${name1} cắt ${name2} dưới góc ${ang.toFixed(1)}°.`);
    }
    if (l1.length !== undefined && l2.length !== undefined) {
      if (Math.abs(l1.length - l2.length) < 1e-3) {
        notes.push(`${name1} và ${name2} có độ dài bằng nhau (${l1.length.toFixed(2)}).`);
      } else {
        notes.push(`Độ dài: ${name1} = ${l1.length.toFixed(2)}, ${name2} = ${l2.length.toFixed(2)}.`);
      }
    }
  } else if (obj1.point && obj2.line) {
    const d = distancePointToLine(obj1.point, obj2.line);
    if (d < 1e-3) notes.push(`Điểm ${name1} thuộc đường ${name2}.`);
    else notes.push(`Khoảng cách từ ${name1} đến ${name2} là ${d.toFixed(2)}.`);
  } else if (obj2.point && obj1.line) {
    const d = distancePointToLine(obj2.point, obj1.line);
    if (d < 1e-3) notes.push(`Điểm ${name2} thuộc đường ${name1}.`);
    else notes.push(`Khoảng cách từ ${name2} đến ${name1} là ${d.toFixed(2)}.`);
  } else if (obj1.circle && obj2.circle) {
    const d = dist({ x: obj1.circle.cx, y: obj1.circle.cy }, { x: obj2.circle.cx, y: obj2.circle.cy });
    const rSum = obj1.circle.r + obj2.circle.r;
    const rDiff = Math.abs(obj1.circle.r - obj2.circle.r);
    if (d < 1e-4 && Math.abs(obj1.circle.r - obj2.circle.r) < 1e-4) {
      notes.push(`${name1} và ${name2} trùng nhau.`);
    } else if (d < 1e-4) {
      notes.push(`${name1} và ${name2} đồng tâm.`);
    } else if (Math.abs(d - rSum) < 1e-2) {
      notes.push(`${name1} và ${name2} tiếp xúc ngoài.`);
    } else if (Math.abs(d - rDiff) < 1e-2) {
      notes.push(`${name1} và ${name2} tiếp xúc trong.`);
    } else if (d > rSum) {
      notes.push(`${name1} và ${name2} ở ngoài nhau (OO' = ${d.toFixed(2)}).`);
    } else if (d < rDiff) {
      notes.push(`Một đường tròn nằm trong đường tròn kia.`);
    } else {
      notes.push(`${name1} và ${name2} cắt nhau tại 2 điểm phân biệt.`);
    }
  } else if ((obj1.line && obj2.circle) || (obj2.line && obj1.circle)) {
    const ln = obj1.line || obj2.line!;
    const cc = obj1.circle || obj2.circle!;
    const d = distancePointToLine({ x: cc.cx, y: cc.cy }, ln);
    if (Math.abs(d - cc.r) < 1e-2) notes.push(`Đường thẳng tiếp xúc với đường tròn (d = R = ${cc.r.toFixed(2)}).`);
    else if (d < cc.r) notes.push(`Đường thẳng cắt đường tròn tại 2 điểm (d = ${d.toFixed(2)} < R = ${cc.r.toFixed(2)}).`);
    else notes.push(`Đường thẳng không cắt đường tròn (d = ${d.toFixed(2)} > R = ${cc.r.toFixed(2)}).`);
  } else if (obj1.point && obj2.point) {
    const d = dist(obj1.point, obj2.point);
    if (d < 1e-4) notes.push(`Hai điểm ${name1} và ${name2} trùng nhau.`);
    else notes.push(`Khoảng cách ${name1}${name2} = ${d.toFixed(2)}.`);
  } else if (obj1.area !== undefined && obj2.area !== undefined) {
    if (Math.abs(obj1.area - obj2.area) < 1e-3) {
      notes.push(`${name1} và ${name2} có diện tích bằng nhau (${obj1.area.toFixed(2)}).`);
    } else {
      notes.push(`Diện tích: ${name1} = ${obj1.area.toFixed(2)}, ${name2} = ${obj2.area.toFixed(2)}.`);
    }
  }

  if (notes.length === 0) {
    notes.push(`Đã kiểm tra quan hệ giữa ${name1} và ${name2}: hai đối tượng độc lập.`);
  }
  return notes;
}
