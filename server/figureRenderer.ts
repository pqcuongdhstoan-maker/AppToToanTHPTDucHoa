/**
 * Deterministic Mathematical Figure Renderer (Safe SVG + 300+ PPI Print-Quality PNG).
 * - Renders Variation Tables, Function Graphs, 2D Geometry, and 3D Spatial Geometry
 *   strictly from structured MathFigureSpec data.
 * - ZERO AI image generation, ZERO network calls, ZERO unsafe scripts.
 * - Light background, high contrast for B&W laser printing, anti-overlap labels.
 * - Uses @resvg/resvg-wasm + embedded KaTeX/serif TTF fonts for deterministic 300+ PPI PNG output.
 */

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import type {
  FunctionGraphSpec,
  Geometry2DSpec,
  Geometry3DSpec,
  MathFigureSpec,
  VariationMilestone,
  VariationTableSpec,
} from '../src/lib/aiExamTypes.ts';
import {
  analyzeFunction,
  evalAst,
  formatMathNumber,
  parseMathExpr,
} from './mathEngine.ts';

export interface RenderedFigureOutput {
  svg: string;
  pngBuffer: Buffer | null;
  widthPx: number;
  heightPx: number;
  widthPt: number;
  heightPt: number;
  ppi: number;
  warnings: string[];
}

export interface FigureRenderOptions {
  forSolution?: boolean;
  targetWidthPt?: number;
  customLabelOffsets?: Record<string, [number, number]>;
  viewOverride?: {
    xRange?: [number, number];
    yRange?: [number, number];
    yawDeg?: number;
    pitchDeg?: number;
  };
  renderPng?: boolean;
}

function escXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTickLabel(val: number): string {
  if (Math.abs(val) < 1e-9) return '0';
  return formatMathNumber(val);
}

// Explicit SVG polygon arrowhead (works identically in all browsers AND resvg-wasm!)
function arrowHeadPolygon(x1: number, y1: number, x2: number, y2: number, size = 8, color = '#111827'): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return '';
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const bx = x2 - ux * size;
  const by = y2 - uy * size;
  const halfW = size * 0.42;
  const p1x = bx + px * halfW;
  const p1y = by + py * halfW;
  const p2x = bx - px * halfW;
  const p2y = by - py * halfW;
  return `<polygon points="${x2.toFixed(1)},${y2.toFixed(1)} ${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}" fill="${color}" />`;
}

const SERIF_FONT = "'Times New Roman', 'KaTeX_Main', 'Liberation Serif', Georgia, serif";
const MATH_ITALIC_FONT = "'Times New Roman', 'KaTeX_Math', 'KaTeX_Main', Georgia, serif";

// =============================================================================
// 1. Variation Table (Bảng biến thiên & Bảng xét dấu)
// =============================================================================

export function renderVariationTableSvg(
  spec: VariationTableSpec,
  opts: FigureRenderOptions = {},
): { svg: string; widthPx: number; heightPx: number; widthPt: number; heightPt: number; warnings: string[] } {
  const warnings: string[] = [];
  const showRows = spec.showRows && spec.showRows.length > 0 ? spec.showRows : (['x', 'deriv', 'func'] as const);
  const varName = spec.varName || 'x';
  const funcLabel = spec.funcLabel || 'f(x)';
  const derivLabel = spec.derivLabel || "f'(x)";

  let milestones: VariationMilestone[] = spec.milestones || [];
  let intervalSigns: Array<'+' | '-' | '0'> = spec.intervalSigns || [];

  if (spec.funcExpr) {
    const analysis = analyzeFunction(
      spec.funcExpr,
      varName,
      spec.domainExcluded || [],
      spec.nonDiffPoints || [],
    );
    if (analysis.valid && analysis.milestones.length >= 2) {
      milestones = analysis.milestones;
      intervalSigns = analysis.intervalSigns;
    } else if (analysis.error) {
      warnings.push(`Không phân tích được biểu thức "${spec.funcExpr}": ${analysis.error}`);
    }
  }

  if (milestones.length < 2) {
    milestones = [
      { xValue: null, xLabel: '−∞', kind: 'neg_inf', yLabel: '−∞', yLevel: 'low' },
      { xValue: null, xLabel: '+∞', kind: 'pos_inf', yLabel: '+∞', yLevel: 'high' },
    ];
    intervalSigns = ['+'];
    warnings.push('Dữ liệu mốc bảng biến thiên chưa đủ; đã dùng khung mặc định.');
  }

  const n = milestones.length;
  const pad = 12;
  const headerColW = 74;
  const colSpacing = Math.max(108, Math.min(165, Math.round(520 / Math.max(1, n - 1))));
  const innerPadX = 36;
  const tableW = headerColW + innerPadX * 2 + (n - 1) * colSpacing;

  const rowH_x = 38;
  const rowH_d = 40;
  const rowH_f = 104;

  const hasX = showRows.includes('x');
  const hasD = showRows.includes('deriv');
  const hasF = showRows.includes('func');

  const yTop = pad;
  const yAfterX = yTop + (hasX ? rowH_x : 0);
  const yAfterD = yAfterX + (hasD ? rowH_d : 0);
  const yBottom = yAfterD + (hasF ? rowH_f : 0);

  const widthPx = Math.round(tableW + pad * 2);
  const heightPx = Math.round(yBottom + pad);
  const targetWidthPt = opts.targetWidthPt ?? Math.min(410, Math.max(300, widthPx * 0.62));
  const heightPt = Math.round((targetWidthPt * heightPx) / widthPx);

  const colX = (i: number) => pad + headerColW + innerPadX + i * colSpacing;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}" font-family="${SERIF_FONT}">`,
  );
  parts.push(`<rect x="0" y="0" width="${widthPx}" height="${heightPx}" fill="#ffffff" />`);

  // Outer table border & column divider
  parts.push(
    `<rect x="${pad}" y="${yTop}" width="${tableW}" height="${yBottom - yTop}" fill="#ffffff" stroke="#111827" stroke-width="1.5" />`,
  );
  parts.push(
    `<line x1="${pad + headerColW}" y1="${yTop}" x2="${pad + headerColW}" y2="${yBottom}" stroke="#111827" stroke-width="1.2" />`,
  );
  if (hasX && (hasD || hasF)) {
    parts.push(`<line x1="${pad}" y1="${yAfterX}" x2="${pad + tableW}" y2="${yAfterX}" stroke="#111827" stroke-width="1.2" />`);
  }
  if (hasD && hasF) {
    parts.push(`<line x1="${pad}" y1="${yAfterD}" x2="${pad + tableW}" y2="${yAfterD}" stroke="#111827" stroke-width="1.2" />`);
  }

  // Row headers
  const hdrCx = pad + headerColW / 2;
  if (hasX) {
    parts.push(
      `<text x="${hdrCx}" y="${yTop + rowH_x / 2 + 6}" text-anchor="middle" font-size="18" font-style="italic" fill="#111827">${escXml(varName)}</text>`,
    );
  }
  if (hasD) {
    parts.push(
      `<text x="${hdrCx}" y="${yAfterX + rowH_d / 2 + 6}" text-anchor="middle" font-size="18" font-style="italic" fill="#111827">${escXml(derivLabel)}</text>`,
    );
  }
  if (hasF) {
    parts.push(
      `<text x="${hdrCx}" y="${yAfterD + rowH_f / 2 + 6}" text-anchor="middle" font-size="18" font-style="italic" fill="#111827">${escXml(funcLabel)}</text>`,
    );
  }

  // Draw milestones in x and f'(x) rows
  for (let i = 0; i < n; i++) {
    const m = milestones[i];
    const cx = colX(i);

    if (hasX) {
      parts.push(
        `<text x="${cx.toFixed(1)}" y="${yTop + rowH_x / 2 + 6}" text-anchor="middle" font-size="17" fill="#111827">${escXml(m.xLabel)}</text>`,
      );
    }

    if (hasD && m.kind !== 'neg_inf' && m.kind !== 'pos_inf') {
      if (m.kind === 'excluded' || m.derivMark === '||') {
        // Double vertical bar spanning f'(x) AND f(x) rows!
        const endY = hasF ? yBottom : yAfterD;
        parts.push(`<line x1="${(cx - 2.5).toFixed(1)}" y1="${yAfterX}" x2="${(cx - 2.5).toFixed(1)}" y2="${endY}" stroke="#111827" stroke-width="1.2" />`);
        parts.push(`<line x1="${(cx + 2.5).toFixed(1)}" y1="${yAfterX}" x2="${(cx + 2.5).toFixed(1)}" y2="${endY}" stroke="#111827" stroke-width="1.2" />`);
      } else if (m.kind === 'non_diff' || m.derivMark === '|') {
        // Single vertical bar ONLY in f'(x) row (function still defined!)
        parts.push(`<line x1="${cx.toFixed(1)}" y1="${yAfterX}" x2="${cx.toFixed(1)}" y2="${yAfterD}" stroke="#111827" stroke-width="1.2" />`);
      } else if (m.derivMark === '0' || m.kind === 'root') {
        parts.push(
          `<text x="${cx.toFixed(1)}" y="${yAfterX + rowH_d / 2 + 6}" text-anchor="middle" font-size="17" fill="#111827">0</text>`,
        );
      }
    }
  }

  // Draw interval signs in f'(x) row
  if (hasD) {
    for (let i = 0; i < n - 1; i++) {
      const sign = intervalSigns[i] || '+';
      const midX = (colX(i) + colX(i + 1)) / 2;
      const glyph = sign === '-' ? '−' : sign;
      parts.push(
        `<text x="${midX.toFixed(1)}" y="${yAfterX + rowH_d / 2 + 6}" text-anchor="middle" font-size="19" font-weight="bold" fill="#111827">${escXml(glyph)}</text>`,
      );
    }
  }

  // Draw f(x) row values and arrows (NEVER connecting across vertical asymptote ||!)
  if (hasF) {
    const yHigh = yAfterD + 26;
    const yMid = yAfterD + rowH_f / 2 + 5;
    const yLow = yBottom - 16;
    const levelY = (lv?: 'high' | 'mid' | 'low') => (lv === 'high' ? yHigh : lv === 'low' ? yLow : yMid);

    // First render all text values
    for (let i = 0; i < n; i++) {
      const m = milestones[i];
      const cx = colX(i);
      if (m.kind === 'excluded') {
        const yL = levelY(m.yLeftLevel);
        const yR = levelY(m.yRightLevel);
        if (m.yLeftLabel) {
          parts.push(
            `<text x="${(cx - 10).toFixed(1)}" y="${yL.toFixed(1)}" text-anchor="end" font-size="16" fill="#111827">${escXml(m.yLeftLabel)}</text>`,
          );
        }
        if (m.yRightLabel) {
          parts.push(
            `<text x="${(cx + 10).toFixed(1)}" y="${yR.toFixed(1)}" text-anchor="start" font-size="16" fill="#111827">${escXml(m.yRightLabel)}</text>`,
          );
        }
      } else if (m.yLabel) {
        const yy = levelY(m.yLevel);
        parts.push(
          `<text x="${cx.toFixed(1)}" y="${yy.toFixed(1)}" text-anchor="middle" font-size="16" fill="#111827">${escXml(m.yLabel)}</text>`,
        );
      }
    }

    // Draw clean monotonicity arrows between consecutive columns (strictly inside each open interval!)
    for (let i = 0; i < n - 1; i++) {
      const mL = milestones[i];
      const mR = milestones[i + 1];
      const sign = intervalSigns[i];
      if (!sign || sign === '0') continue;

      const xLBase = colX(i);
      const xRBase = colX(i + 1);
      const leftLabelLen = (mL.kind === 'excluded' ? mL.yRightLabel : mL.yLabel)?.length || 1;
      const rightLabelLen = (mR.kind === 'excluded' ? mR.yLeftLabel : mR.yLabel)?.length || 1;

      const startPadX = mL.kind === 'excluded' ? Math.max(28, leftLabelLen * 9 + 16) : Math.max(20, leftLabelLen * 5.5 + 12);
      const endPadX = mR.kind === 'excluded' ? Math.max(28, rightLabelLen * 9 + 16) : Math.max(20, rightLabelLen * 5.5 + 12);

      const x1 = xLBase + startPadX;
      const x2 = xRBase - endPadX;
      if (x2 - x1 < 18) continue;

      const lvL = mL.kind === 'excluded' ? mL.yRightLevel : mL.yLevel;
      const lvR = mR.kind === 'excluded' ? mR.yLeftLevel : mR.yLevel;
      const y1Text = levelY(lvL) - 5;
      const y2Text = levelY(lvR) - 5;

      // Slight inset along arrow direction so line never collides with numbers
      const y1 = sign === '+' ? Math.min(yLow - 6, y1Text) : Math.max(yHigh - 4, y1Text);
      const y2 = sign === '+' ? Math.max(yHigh - 4, y2Text) : Math.min(yLow - 6, y2Text);

      parts.push(
        `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#111827" stroke-width="1.45" />`,
      );
      parts.push(arrowHeadPolygon(x1, y1, x2, y2, 8, '#111827'));
    }
  }

  parts.push('</svg>');
  return { svg: parts.join(''), widthPx, heightPx, widthPt: targetWidthPt, heightPt, warnings };
}

// =============================================================================
// 2. Function Graph (Đồ thị hàm số — Continuous Interval Sampling)
// =============================================================================

export function renderFunctionGraphSvg(
  spec: FunctionGraphSpec,
  opts: FigureRenderOptions = {},
): { svg: string; widthPx: number; heightPx: number; widthPt: number; heightPt: number; warnings: string[] } {
  const warnings: string[] = [];
  const forSolution = Boolean(opts.forSolution);

  // Analyze primary function to determine smart defaults for asymptotes & viewport
  const primary = spec.functions?.[0];
  const primaryAnalysis = primary?.expr ? analyzeFunction(primary.expr, 'x', primary.excludedX || []) : null;

  const autoVertAsym = new Set<number>(spec.asymptotes?.vertical || []);
  const autoHorizAsym = new Set<number>(spec.asymptotes?.horizontal || []);
  if (primaryAnalysis?.valid) {
    primaryAnalysis.verticalAsymptotes.forEach((v) => autoVertAsym.add(v));
    primaryAnalysis.horizontalAsymptotes.forEach((v) => autoHorizAsym.add(v));
  }

  // Compute smart viewport bounds if not explicitly provided
  let xMin = opts.viewOverride?.xRange?.[0] ?? spec.xRange?.[0];
  let xMax = opts.viewOverride?.xRange?.[1] ?? spec.xRange?.[1];
  let yMin = opts.viewOverride?.yRange?.[0] ?? spec.yRange?.[0];
  let yMax = opts.viewOverride?.yRange?.[1] ?? spec.yRange?.[1];

  if (xMin === undefined || xMax === undefined || yMin === undefined || yMax === undefined) {
    let bx0 = -4, bx1 = 4, by0 = -4, by1 = 4;
    const include = (x: number, y: number) => {
      if (Number.isFinite(x)) {
        bx0 = Math.min(bx0, Math.floor(x - 1.5));
        bx1 = Math.max(bx1, Math.ceil(x + 1.5));
      }
      if (Number.isFinite(y) && Math.abs(y) < 40) {
        by0 = Math.min(by0, Math.floor(y - 1.5));
        by1 = Math.max(by1, Math.ceil(y + 1.5));
      }
    };
    if (primaryAnalysis?.valid) {
      primaryAnalysis.extrema.forEach((e) => include(e.x, e.y));
      primaryAnalysis.xIntercepts.slice(0, 4).forEach((x) => include(x, 0));
      if (primaryAnalysis.yIntercept !== null) include(0, primaryAnalysis.yIntercept);
      primaryAnalysis.verticalAsymptotes.forEach((vx) => include(vx, 0));
      primaryAnalysis.horizontalAsymptotes.forEach((hy) => include(0, hy));
    }
    for (const p of spec.points || []) include(p.x, p.y);
    xMin = xMin ?? Math.max(-12, bx0);
    xMax = xMax ?? Math.min(12, bx1);
    yMin = yMin ?? Math.max(-25, by0);
    yMax = yMax ?? Math.min(25, by1);
  }

  if (xMax <= xMin) { xMin = -4; xMax = 4; }
  if (yMax <= yMin) { yMin = -4; yMax = 4; }

  const widthPx = 460;
  const heightPx = spec.equalAspect ? Math.round(460 * ((yMax - yMin) / (xMax - xMin))) : 340;
  const clampedH = Math.max(240, Math.min(460, heightPx));
  const padL = 36, padR = 32, padT = 28, padB = 30;
  const plotW = widthPx - padL - padR;
  const plotH = clampedH - padT - padB;

  const toSx = (x: number) => padL + ((x - xMin!) / (xMax! - xMin!)) * plotW;
  const toSy = (y: number) => padT + ((yMax! - y) / (yMax! - yMin!)) * plotH;

  const chooseStep = (span: number, explicit?: number): number => {
    if (explicit && explicit > 0) return explicit;
    if (span <= 8) return 1;
    if (span <= 16) return 2;
    if (span <= 36) return 4;
    return 5;
  };
  const stepX = chooseStep(xMax - xMin, spec.tickStepX);
  const stepY = chooseStep(yMax - yMin, spec.tickStepY);

  const targetWidthPt = opts.targetWidthPt ?? 300;
  const heightPt = Math.round((targetWidthPt * clampedH) / widthPx);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${clampedH}" viewBox="0 0 ${widthPx} ${clampedH}" font-family="${SERIF_FONT}">`,
  );
  parts.push(`<defs><clipPath id="plot-clip"><rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" /></clipPath></defs>`);
  parts.push(`<rect x="0" y="0" width="${widthPx}" height="${clampedH}" fill="#ffffff" />`);

  // Subtle print-friendly grid
  if (spec.showGrid !== false) {
    parts.push(`<g stroke="#e2e8f0" stroke-width="0.85">`);
    const gxStart = Math.ceil(xMin / stepX) * stepX;
    for (let x = gxStart; x <= xMax + 1e-6; x += stepX) {
      const sx = toSx(x);
      parts.push(`<line x1="${sx.toFixed(1)}" y1="${padT}" x2="${sx.toFixed(1)}" y2="${padT + plotH}" />`);
    }
    const gyStart = Math.ceil(yMin / stepY) * stepY;
    for (let y = gyStart; y <= yMax + 1e-6; y += stepY) {
      const sy = toSy(y);
      parts.push(`<line x1="${padL}" y1="${sy.toFixed(1)}" x2="${padL + plotW}" y2="${sy.toFixed(1)}" />`);
    }
    parts.push(`</g>`);
  }

  // Coordinate Axes Ox & Oy
  const oxY = toSy(0);
  const oyX = toSx(0);
  const oxVisible = oxY >= padT - 4 && oxY <= padT + plotH + 4;
  const oyVisible = oyX >= padL - 4 && oyX <= padL + plotW + 4;

  if (oxVisible) {
    const xEnd = padL + plotW + 14;
    parts.push(`<line x1="${padL - 8}" y1="${oxY.toFixed(1)}" x2="${xEnd}" y2="${oxY.toFixed(1)}" stroke="#111827" stroke-width="1.35" />`);
    parts.push(arrowHeadPolygon(padL, oxY, xEnd + 2, oxY, 8, '#111827'));
    parts.push(`<text x="${xEnd + 4}" y="${(oxY - 7).toFixed(1)}" font-size="16" font-style="italic" font-family="${MATH_ITALIC_FONT}" fill="#111827">x</text>`);
  }
  if (oyVisible) {
    const yEnd = padT - 14;
    parts.push(`<line x1="${oyX.toFixed(1)}" y1="${padT + plotH + 8}" x2="${oyX.toFixed(1)}" y2="${yEnd}" stroke="#111827" stroke-width="1.35" />`);
    parts.push(arrowHeadPolygon(oyX, padT + plotH, oyX, yEnd - 2, 8, '#111827'));
    parts.push(`<text x="${(oyX + 9).toFixed(1)}" y="${yEnd + 6}" font-size="16" font-style="italic" font-family="${MATH_ITALIC_FONT}" fill="#111827">y</text>`);
  }
  if (oxVisible && oyVisible) {
    parts.push(`<text x="${(oyX - 11).toFixed(1)}" y="${(oxY + 15).toFixed(1)}" font-size="14" font-style="italic" text-anchor="middle" fill="#111827">O</text>`);
  }

  // Axis Ticks & Numbers
  if (spec.showTicks !== false) {
    if (oxVisible) {
      const gxStart = Math.ceil(xMin / stepX) * stepX;
      for (let x = gxStart; x <= xMax + 1e-6; x += stepX) {
        if (Math.abs(x) < 1e-6) continue;
        const sx = toSx(x);
        if (sx < padL + 4 || sx > padL + plotW - 4) continue;
        parts.push(`<line x1="${sx.toFixed(1)}" y1="${(oxY - 3.5).toFixed(1)}" x2="${sx.toFixed(1)}" y2="${(oxY + 3.5).toFixed(1)}" stroke="#111827" stroke-width="1.1" />`);
        parts.push(`<text x="${sx.toFixed(1)}" y="${(oxY + 17).toFixed(1)}" text-anchor="middle" font-size="13" fill="#111827">${escXml(formatTickLabel(x))}</text>`);
      }
    }
    if (oyVisible) {
      const gyStart = Math.ceil(yMin / stepY) * stepY;
      for (let y = gyStart; y <= yMax + 1e-6; y += stepY) {
        if (Math.abs(y) < 1e-6) continue;
        const sy = toSy(y);
        if (sy < padT + 4 || sy > padT + plotH - 4) continue;
        parts.push(`<line x1="${(oyX - 3.5).toFixed(1)}" y1="${sy.toFixed(1)}" x2="${(oyX + 3.5).toFixed(1)}" y2="${sy.toFixed(1)}" stroke="#111827" stroke-width="1.1" />`);
        parts.push(`<text x="${(oyX - 8).toFixed(1)}" y="${(sy + 4.5).toFixed(1)}" text-anchor="end" font-size="13" fill="#111827">${escXml(formatTickLabel(y))}</text>`);
      }
    }
  }

  // Clipped plot group: asymptotes + curves + projections
  parts.push(`<g clip-path="url(#plot-clip)">`);

  // Asymptotes (dashed slate lines)
  for (const va of autoVertAsym) {
    if (va > xMin && va < xMax) {
      const sx = toSx(va);
      parts.push(`<line x1="${sx.toFixed(1)}" y1="${padT}" x2="${sx.toFixed(1)}" y2="${padT + plotH}" stroke="#475569" stroke-width="1.2" stroke-dasharray="6,4" />`);
    }
  }
  for (const ha of autoHorizAsym) {
    if (ha > yMin && ha < yMax) {
      const sy = toSy(ha);
      parts.push(`<line x1="${padL}" y1="${sy.toFixed(1)}" x2="${padL + plotW}" y2="${sy.toFixed(1)}" stroke="#475569" stroke-width="1.2" stroke-dasharray="6,4" />`);
    }
  }
  for (const ob of spec.asymptotes?.oblique || []) {
    const sx1 = toSx(xMin), sy1 = toSy(ob.a * xMin + ob.b);
    const sx2 = toSx(xMax), sy2 = toSy(ob.a * xMax + ob.b);
    parts.push(`<line x1="${sx1.toFixed(1)}" y1="${sy1.toFixed(1)}" x2="${sx2.toFixed(1)}" y2="${sy2.toFixed(1)}" stroke="#475569" stroke-width="1.2" stroke-dasharray="6,4" />`);
  }

  // Plot every function strictly split by continuous sub-intervals (NEVER bridge across discontinuities!)
  const palette = ['#0f2942', '#1d4ed8', '#b91c1c', '#047857'];
  (spec.functions || []).forEach((fn, fIdx) => {
    try {
      const ast = parseMathExpr(fn.expr);
      const fnAnalysis = analyzeFunction(fn.expr, 'x', fn.excludedX || []);
      const breaks = Array.from(
        new Set([
          ...(fn.excludedX || []),
          ...(fnAnalysis.valid ? fnAnalysis.domainExcluded : []),
          ...Array.from(autoVertAsym),
        ]),
      )
        .filter((b) => b > xMin! && b < xMax!)
        .sort((a, b) => a - b);

      const domMin = fn.domain ? Math.max(xMin!, fn.domain[0]) : xMin!;
      const domMax = fn.domain ? Math.min(xMax!, fn.domain[1]) : xMax!;
      const eps = Math.max(1e-4, (xMax! - xMin!) * 0.0008);

      const intervals: Array<[number, number]> = [];
      let cursor = domMin;
      for (const b of breaks) {
        if (b - eps > cursor) intervals.push([cursor, b - eps]);
        cursor = Math.max(cursor, b + eps);
      }
      if (domMax > cursor) intervals.push([cursor, domMax]);

      const strokeCol = fn.color || palette[fIdx % palette.length];
      const dashAttr = fn.style === 'dashed' ? ' stroke-dasharray="6,4"' : '';
      const yMargin = (yMax! - yMin!) * 0.35;

      for (const [a, b] of intervals) {
        const samples = Math.max(120, Math.round(((b - a) / (xMax! - xMin!)) * 600));
        let currentSegment: string[] = [];
        let prevY: number | null = null;

        const flush = () => {
          if (currentSegment.length >= 2) {
            parts.push(
              `<polyline fill="none" stroke="${strokeCol}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"${dashAttr} points="${currentSegment.join(' ')}" />`,
            );
          }
          currentSegment = [];
        };

        for (let i = 0; i <= samples; i++) {
          const x = a + ((b - a) * i) / samples;
          const y = evalAst(ast, { x });
          if (y === null || !Number.isFinite(y) || y < yMin! - yMargin || y > yMax! + yMargin) {
            flush();
            prevY = null;
            continue;
          }
          // Break on abrupt vertical jump (e.g. tan(x) asymptote or step discontinuity)
          if (prevY !== null && Math.abs(y - prevY) > (yMax! - yMin!) * 0.75) {
            flush();
          }
          currentSegment.push(`${toSx(x).toFixed(1)},${toSy(y).toFixed(1)}`);
          prevY = y;
        }
        flush();
      }
    } catch (err) {
      warnings.push(`Không thể vẽ biểu thức "${fn.expr}": ${err instanceof Error ? err.message : 'lỗi cú pháp'}`);
    }
  });

  // Projection lines & points
  for (const pt of spec.points || []) {
    if (pt.role === 'solution_only' && !forSolution) continue;
    const sx = toSx(pt.x);
    const sy = toSy(pt.y);
    if (sx < padL - 2 || sx > padL + plotW + 2 || sy < padT - 2 || sy > padT + plotH + 2) continue;

    if (pt.showProjection) {
      if (oxVisible && Math.abs(pt.y) > 1e-4) {
        parts.push(`<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${sx.toFixed(1)}" y2="${oxY.toFixed(1)}" stroke="#334155" stroke-width="1" stroke-dasharray="4,3" />`);
      }
      if (oyVisible && Math.abs(pt.x) > 1e-4) {
        parts.push(`<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${oyX.toFixed(1)}" y2="${sy.toFixed(1)}" stroke="#334155" stroke-width="1" stroke-dasharray="4,3" />`);
      }
    }

    if (pt.hollow) {
      parts.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.2" fill="#ffffff" stroke="#111827" stroke-width="1.6" />`);
    } else {
      parts.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.6" fill="#111827" />`);
    }
  }

  parts.push(`</g>`);

  // Point labels outside clip so they never get cut off!
  for (const pt of spec.points || []) {
    if (pt.role === 'solution_only' && !forSolution) continue;
    if (spec.hideAnswerLabels && !forSolution && (pt.role === 'extremum' || pt.role === 'vertex')) continue;
    const labelText =
      pt.showCoords && !spec.hideAnswerLabels
        ? `${pt.label || ''}(${formatMathNumber(pt.x)}; ${formatMathNumber(pt.y)})`
        : pt.label || '';
    if (!labelText) continue;
    const sx = toSx(pt.x);
    const sy = toSy(pt.y);
    const customOff = pt.label ? opts.customLabelOffsets?.[pt.label] : undefined;
    const dx = customOff?.[0] ?? pt.labelOffset?.[0] ?? 10;
    const dy = customOff?.[1] ?? pt.labelOffset?.[1] ?? -10;
    parts.push(
      `<text x="${(sx + dx).toFixed(1)}" y="${(sy + dy).toFixed(1)}" font-size="14" font-style="italic" fill="#111827">${escXml(labelText)}</text>`,
    );
  }

  parts.push('</svg>');
  return { svg: parts.join(''), widthPx, heightPx: clampedH, widthPt: targetWidthPt, heightPt, warnings };
}

// =============================================================================
// 3. 2D Plane Geometry (Hình học phẳng — 1:1 Aspect + Anti-Overlap Labels)
// =============================================================================

export function renderGeometry2DSvg(
  spec: Geometry2DSpec,
  opts: FigureRenderOptions = {},
): { svg: string; widthPx: number; heightPx: number; widthPt: number; heightPt: number; warnings: string[] } {
  const warnings: string[] = [];
  const forSolution = Boolean(opts.forSolution);

  const visiblePoints = (spec.points || []).filter((p) => forSolution || p.role !== 'solution_only');
  const ptMap = new Map(visiblePoints.map((p) => [p.id, p]));

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of visiblePoints) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  for (const c of spec.circles || []) {
    if (!forSolution && c.role === 'solution_only') continue;
    const cp = ptMap.get(c.center);
    if (cp) {
      minX = Math.min(minX, cp.x - c.radius);
      maxX = Math.max(maxX, cp.x + c.radius);
      minY = Math.min(minY, cp.y - c.radius);
      maxY = Math.max(maxY, cp.y + c.radius);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -2; maxX = 4; minY = -2; maxY = 4;
  }
  const marginW = Math.max(0.8, (maxX - minX) * 0.22);
  const marginH = Math.max(0.8, (maxY - minY) * 0.22);
  const xMin = opts.viewOverride?.xRange?.[0] ?? spec.xRange?.[0] ?? minX - marginW;
  const xMax = opts.viewOverride?.xRange?.[1] ?? spec.xRange?.[1] ?? maxX + marginW;
  const yMin = opts.viewOverride?.yRange?.[0] ?? spec.yRange?.[0] ?? minY - marginH;
  const yMax = opts.viewOverride?.yRange?.[1] ?? spec.yRange?.[1] ?? maxY + marginH;

  const pad = 34;
  const spanX = Math.max(1, xMax - xMin);
  const spanY = Math.max(1, yMax - yMin);
  const maxDim = 360;
  const scale = Math.min(maxDim / spanX, maxDim / spanY); // STRICT 1:1 equal scale!
  const plotW = spanX * scale;
  const plotH = spanY * scale;
  const widthPx = Math.round(plotW + pad * 2);
  const heightPx = Math.round(plotH + pad * 2);
  const targetWidthPt = opts.targetWidthPt ?? Math.min(280, Math.max(190, widthPx * 0.65));
  const heightPt = Math.round((targetWidthPt * heightPx) / widthPx);

  const toSx = (x: number) => pad + (x - xMin) * scale;
  const toSy = (y: number) => pad + (yMax - y) * scale;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}" font-family="${SERIF_FONT}">`,
  );
  parts.push(`<rect x="0" y="0" width="${widthPx}" height="${heightPx}" fill="#ffffff" />`);

  if (spec.showGrid) {
    parts.push(`<g stroke="#e5e7eb" stroke-width="0.8">`);
    for (let x = Math.ceil(xMin); x <= Math.floor(xMax); x++) {
      const sx = toSx(x);
      parts.push(`<line x1="${sx.toFixed(1)}" y1="${pad}" x2="${sx.toFixed(1)}" y2="${pad + plotH}" />`);
    }
    for (let y = Math.ceil(yMin); y <= Math.floor(yMax); y++) {
      const sy = toSy(y);
      parts.push(`<line x1="${pad}" y1="${sy.toFixed(1)}" x2="${pad + plotW}" y2="${sy.toFixed(1)}" />`);
    }
    parts.push(`</g>`);
  }

  if (spec.showAxes) {
    const oxY = toSy(0);
    const oyX = toSx(0);
    if (oxY >= pad && oxY <= pad + plotH) {
      parts.push(`<line x1="${pad - 6}" y1="${oxY.toFixed(1)}" x2="${pad + plotW + 10}" y2="${oxY.toFixed(1)}" stroke="#64748b" stroke-width="1.1" />`);
      parts.push(arrowHeadPolygon(pad, oxY, pad + plotW + 12, oxY, 7, '#64748b'));
      parts.push(`<text x="${pad + plotW + 15}" y="${(oxY - 5).toFixed(1)}" font-size="14" font-style="italic" fill="#475569">x</text>`);
    }
    if (oyX >= pad && oyX <= pad + plotW) {
      parts.push(`<line x1="${oyX.toFixed(1)}" y1="${pad + plotH + 6}" x2="${oyX.toFixed(1)}" y2="${pad - 10}" stroke="#64748b" stroke-width="1.1" />`);
      parts.push(arrowHeadPolygon(oyX, pad + plotH, oyX, pad - 12, 7, '#64748b'));
      parts.push(`<text x="${(oyX + 7).toFixed(1)}" y="${pad - 8}" font-size="14" font-style="italic" fill="#475569">y</text>`);
    }
  }

  // Track incident edge directions per point for anti-overlap label placement
  const incidentDirs = new Map<string, Array<{ dx: number; dy: number }>>();
  const addInc = (id: string, dx: number, dy: number) => {
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return;
    const arr = incidentDirs.get(id) || [];
    arr.push({ dx: dx / len, dy: dy / len });
    incidentDirs.set(id, arr);
  };

  // Polygons
  for (const poly of spec.polygons || []) {
    if (!forSolution && poly.role === 'solution_only') continue;
    const pts = poly.vertices.map((id) => ptMap.get(id)).filter(Boolean) as typeof visiblePoints;
    if (pts.length < 3) continue;
    const ptsStr = pts.map((p) => `${toSx(p.x).toFixed(1)},${toSy(p.y).toFixed(1)}`).join(' ');
    const dash = poly.style === 'dashed' ? ' stroke-dasharray="6,4"' : '';
    parts.push(
      `<polygon points="${ptsStr}" fill="${poly.fill || 'none'}" stroke="#111827" stroke-width="1.7"${dash} stroke-linejoin="round" />`,
    );
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      addInc(a.id, toSx(b.x) - toSx(a.x), toSy(b.y) - toSy(a.y));
      addInc(b.id, toSx(a.x) - toSx(b.x), toSy(a.y) - toSy(b.y));
    }
  }

  // Segments
  for (const seg of spec.segments || []) {
    if (!forSolution && seg.role === 'solution_only') continue;
    const a = ptMap.get(seg.from);
    const b = ptMap.get(seg.to);
    if (!a || !b) continue;
    const x1 = toSx(a.x), y1 = toSy(a.y), x2 = toSx(b.x), y2 = toSy(b.y);
    const isAux = seg.role === 'solution_only';
    const dash = seg.style === 'dashed' || isAux ? ' stroke-dasharray="6,4"' : '';
    const col = isAux ? '#1d4ed8' : '#111827';
    parts.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${col}" stroke-width="${isAux ? '1.4' : '1.7'}"${dash} />`);
    addInc(a.id, x2 - x1, y2 - y1);
    addInc(b.id, x1 - x2, y1 - y2);
    if (seg.label) {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const nx = -(y2 - y1) / len;
      const ny = (x2 - x1) / len;
      parts.push(`<text x="${(mx + nx * 13).toFixed(1)}" y="${(my + ny * 13 + 4).toFixed(1)}" text-anchor="middle" font-size="13" fill="${col}">${escXml(seg.label)}</text>`);
    }
  }

  // Circles
  for (const cir of spec.circles || []) {
    if (!forSolution && cir.role === 'solution_only') continue;
    const c = ptMap.get(cir.center);
    if (!c) continue;
    const dash = cir.style === 'dashed' ? ' stroke-dasharray="6,4"' : '';
    parts.push(`<circle cx="${toSx(c.x).toFixed(1)}" cy="${toSy(c.y).toFixed(1)}" r="${(cir.radius * scale).toFixed(1)}" fill="none" stroke="#111827" stroke-width="1.5"${dash} />`);
  }

  // Right angle markers
  for (const ra of spec.rightAngles || []) {
    if (!forSolution && ra.role === 'solution_only') continue;
    const pa = ptMap.get(ra.a), pv = ptMap.get(ra.vertex), pb = ptMap.get(ra.b);
    if (!pa || !pv || !pb) continue;
    const vx = toSx(pv.x), vy = toSy(pv.y);
    const udx = toSx(pa.x) - vx, udy = toSy(pa.y) - vy;
    const vdx = toSx(pb.x) - vx, vdy = toSy(pb.y) - vy;
    const ul = Math.hypot(udx, udy), vl = Math.hypot(vdx, vdy);
    if (ul < 1 || vl < 1) continue;
    const sz = Math.min(14, ul * 0.22, vl * 0.22);
    const p1x = vx + (udx / ul) * sz, p1y = vy + (udy / ul) * sz;
    const p2x = vx + (vdx / vl) * sz, p2y = vy + (vdy / vl) * sz;
    const pcx = p1x + (vdx / vl) * sz, pcy = p1y + (vdy / vl) * sz;
    parts.push(
      `<polyline fill="none" stroke="#111827" stroke-width="1.2" points="${p1x.toFixed(1)},${p1y.toFixed(1)} ${pcx.toFixed(1)},${pcy.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}" />`,
    );
  }

  // Vertices & smart anti-overlap labels
  const cxAll = visiblePoints.reduce((s, p) => s + toSx(p.x), 0) / Math.max(1, visiblePoints.length);
  const cyAll = visiblePoints.reduce((s, p) => s + toSy(p.y), 0) / Math.max(1, visiblePoints.length);

  for (const p of visiblePoints) {
    const sx = toSx(p.x);
    const sy = toSy(p.y);
    parts.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.2" fill="#111827" />`);

    const labelStr = p.showCoords
      ? `${p.label || p.id}(${formatMathNumber(p.x)}; ${formatMathNumber(p.y)})`
      : p.label || p.id;
    const customOff = opts.customLabelOffsets?.[p.id] || (p.label ? opts.customLabelOffsets?.[p.label] : undefined);
    let ox: number, oy: number;
    if (customOff) {
      ox = customOff[0];
      oy = customOff[1];
    } else if (p.labelOffset) {
      ox = p.labelOffset[0];
      oy = p.labelOffset[1];
    } else {
      // Push outward opposite to average incident edge vector (or away from centroid)
      const dirs = incidentDirs.get(p.id) || [];
      let ax = dirs.reduce((s, d) => s + d.dx, 0);
      let ay = dirs.reduce((s, d) => s + d.dy, 0);
      let al = Math.hypot(ax, ay);
      if (al < 0.15) {
        ax = cxAll - sx;
        ay = cyAll - sy;
        al = Math.hypot(ax, ay) || 1;
      }
      ox = -(ax / al) * 18;
      oy = -(ay / al) * 18;
    }
    parts.push(
      `<text x="${(sx + ox).toFixed(1)}" y="${(sy + oy + 5).toFixed(1)}" text-anchor="middle" font-size="16" font-style="italic" font-family="${MATH_ITALIC_FONT}" fill="#111827">${escXml(labelStr)}</text>`,
    );
  }

  parts.push('</svg>');
  return { svg: parts.join(''), widthPx, heightPx, widthPt: targetWidthPt, heightPt, warnings };
}

// =============================================================================
// 4. 3D Spatial Geometry (Hình học không gian — True 3D Projection & Hidden Edges)
// =============================================================================

export function renderGeometry3DSvg(
  spec: Geometry3DSpec,
  opts: FigureRenderOptions = {},
): { svg: string; widthPx: number; heightPx: number; widthPt: number; heightPt: number; warnings: string[] } {
  const warnings: string[] = [];
  const forSolution = Boolean(opts.forSolution);

  const visibleVerts = (spec.vertices || []).filter((v) => forSolution || v.role !== 'solution_only');
  const vMap = new Map(visibleVerts.map((v) => [v.id, v]));

  // Default textbook Vietnamese perspective (e.g., S.ABCD with SA ⊥ (ABCD): A back-left, D front-left, C front-right, B back-right)
  const yawDeg = opts.viewOverride?.yawDeg ?? spec.yawDeg ?? 25;
  const pitchDeg = opts.viewOverride?.pitchDeg ?? spec.pitchDeg ?? 20;
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;

  // Orthonormal camera basis (world Z is UP, X is right-ish, Y is depth into screen!)
  // Right vector R = (cos(yaw), sin(yaw), 0)
  // Camera view vector (from origin toward viewer) F = (sin(yaw)*cos(pitch), -cos(yaw)*cos(pitch), sin(pitch))
  // Up vector U = (-sin(yaw)*sin(pitch), cos(yaw)*sin(pitch), cos(pitch))
  const rx = Math.cos(yaw), ry = Math.sin(yaw), rz = 0;
  const fx = Math.sin(yaw) * Math.cos(pitch), fy = -Math.cos(yaw) * Math.cos(pitch), fz = Math.sin(pitch);
  const ux = -Math.sin(yaw) * Math.sin(pitch), uy = Math.cos(yaw) * Math.sin(pitch), uz = Math.cos(pitch);

  const projectRaw = (v: { x: number; y: number; z: number }) => ({
    px: v.x * rx + v.y * ry + v.z * rz,
    py: v.x * ux + v.y * uy + v.z * uz,
    pz: v.x * fx + v.y * fy + v.z * fz, // larger = closer to viewer
  });

  const projMap = new Map<string, { px: number; py: number; pz: number }>();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const v of visibleVerts) {
    const pr = projectRaw(v);
    projMap.set(v.id, pr);
    minX = Math.min(minX, pr.px);
    maxX = Math.max(maxX, pr.px);
    minY = Math.min(minY, pr.py);
    maxY = Math.max(maxY, pr.py);
  }

  if (!Number.isFinite(minX)) {
    minX = -2; maxX = 2; minY = -2; maxY = 2;
  }

  const pad = 38;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const scale = Math.min(280 / spanX, 240 / spanY);
  const widthPx = Math.round(spanX * scale + pad * 2);
  const heightPx = Math.round(spanY * scale + pad * 2);
  const targetWidthPt = opts.targetWidthPt ?? Math.min(240, Math.max(175, widthPx * 0.65));
  const heightPt = Math.round((targetWidthPt * heightPx) / widthPx);

  const toSx = (px: number) => pad + (px - minX) * scale;
  const toSy = (py: number) => pad + (maxY - py) * scale;

  // Compute solid 3D centroid for outward face normal orientation
  const mainVerts = visibleVerts.filter((v) => v.role !== 'solution_only');
  const centroid = {
    x: mainVerts.reduce((s, v) => s + v.x, 0) / Math.max(1, mainVerts.length),
    y: mainVerts.reduce((s, v) => s + v.y, 0) / Math.max(1, mainVerts.length),
    z: mainVerts.reduce((s, v) => s + v.z, 0) / Math.max(1, mainVerts.length),
  };

  // Determine front-facing vs back-facing for every face
  const faceVisible: boolean[] = [];
  const edgeFaceVisibility = new Map<string, boolean[]>();
  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  const faces = spec.faces || [];
  for (let fi = 0; fi < faces.length; fi++) {
    const face = faces[fi];
    const pts = face.map((id) => vMap.get(id)).filter(Boolean) as typeof visibleVerts;
    if (pts.length < 3) {
      faceVisible.push(true);
      continue;
    }
    // Newell normal
    const e1 = { x: pts[1].x - pts[0].x, y: pts[1].y - pts[0].y, z: pts[1].z - pts[0].z };
    const e2 = { x: pts[2].x - pts[0].x, y: pts[2].y - pts[0].y, z: pts[2].z - pts[0].z };
    let nx = e1.y * e2.z - e1.z * e2.y;
    let ny = e1.z * e2.x - e1.x * e2.z;
    let nz = e1.x * e2.y - e1.y * e2.x;
    // Orient outward from solid centroid!
    const fCenter = {
      x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
      y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
      z: pts.reduce((s, p) => s + p.z, 0) / pts.length,
    };
    const outDot =
      nx * (fCenter.x - centroid.x) + ny * (fCenter.y - centroid.y) + nz * (fCenter.z - centroid.z);
    if (outDot < 0) {
      nx = -nx; ny = -ny; nz = -nz;
    }
    const viewDot = nx * fx + ny * fy + nz * fz;
    const isFront = viewDot > 1e-4;
    faceVisible.push(isFront);

    for (let i = 0; i < face.length; i++) {
      const k = edgeKey(face[i], face[(i + 1) % face.length]);
      const arr = edgeFaceVisibility.get(k) || [];
      arr.push(isFront);
      edgeFaceVisibility.set(k, arr);
    }
  }

  // Build final edge list from explicit edges + face boundaries
  const edgeMap = new Map<string, { from: string; to: string; dashed: boolean; label?: string; isAux: boolean }>();
  for (const face of faces) {
    for (let i = 0; i < face.length; i++) {
      const a = face[i], b = face[(i + 1) % face.length];
      if (!vMap.has(a) || !vMap.has(b)) continue;
      const k = edgeKey(a, b);
      if (!edgeMap.has(k)) {
        const visList = edgeFaceVisibility.get(k) || [];
        // Hidden (dashed) if ALL adjacent faces are back-facing!
        const isDashed = visList.length > 0 && visList.every((v) => !v);
        edgeMap.set(k, { from: a, to: b, dashed: isDashed, isAux: false });
      }
    }
  }
  for (const e of spec.edges || []) {
    if (!forSolution && e.role === 'solution_only') continue;
    if (!vMap.has(e.from) || !vMap.has(e.to)) continue;
    const k = edgeKey(e.from, e.to);
    const visList = edgeFaceVisibility.get(k);
    const autoDashed = visList ? visList.every((v) => !v) : e.role === 'solution_only';
    const dashed = e.visibility === 'solid' ? false : e.visibility === 'dashed' ? true : autoDashed;
    edgeMap.set(k, {
      from: e.from,
      to: e.to,
      dashed,
      label: e.label,
      isAux: e.role === 'solution_only',
    });
  }

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}" font-family="${SERIF_FONT}">`,
  );
  parts.push(`<rect x="0" y="0" width="${widthPx}" height="${heightPx}" fill="#ffffff" />`);

  // Draw dashed (hidden) edges first, then solid (visible) edges on top!
  const allEdges = Array.from(edgeMap.values()).sort((a, b) => Number(b.dashed) - Number(a.dashed));
  for (const edge of allEdges) {
    const p1 = projMap.get(edge.from);
    const p2 = projMap.get(edge.to);
    if (!p1 || !p2) continue;
    const x1 = toSx(p1.px), y1 = toSy(p1.py);
    const x2 = toSx(p2.px), y2 = toSy(p2.py);
    const strokeCol = edge.isAux ? '#1d4ed8' : '#111827';
    const dashAttr = edge.dashed ? ' stroke-dasharray="6,4"' : '';
    const sw = edge.dashed ? '1.25' : edge.isAux ? '1.5' : '1.75';
    parts.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${strokeCol}" stroke-width="${sw}"${dashAttr} stroke-linecap="round" />`,
    );
    if (edge.label) {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      parts.push(`<text x="${(mx + 8).toFixed(1)}" y="${(my - 4).toFixed(1)}" font-size="13" fill="${strokeCol}">${escXml(edge.label)}</text>`);
    }
  }

  // Draw true 3D-projected right-angle markers!
  for (const ra of spec.rightAngles || []) {
    if (!forSolution && ra.role === 'solution_only') continue;
    const va = vMap.get(ra.a), vv = vMap.get(ra.vertex), vb = vMap.get(ra.b);
    if (!va || !vv || !vb) continue;
    const u = { x: va.x - vv.x, y: va.y - vv.y, z: va.z - vv.z };
    const w = { x: vb.x - vv.x, y: vb.y - vv.y, z: vb.z - vv.z };
    const ul = Math.hypot(u.x, u.y, u.z);
    const wl = Math.hypot(w.x, w.y, w.z);
    if (ul < 1e-4 || wl < 1e-4) continue;
    const arm = Math.min(ul, wl) * 0.14;
    const q1 = projectRaw({ x: vv.x + (u.x / ul) * arm, y: vv.y + (u.y / ul) * arm, z: vv.z + (u.z / ul) * arm });
    const q2 = projectRaw({ x: vv.x + (w.x / wl) * arm, y: vv.y + (w.y / wl) * arm, z: vv.z + (w.z / wl) * arm });
    const qc = projectRaw({
      x: vv.x + (u.x / ul) * arm + (w.x / wl) * arm,
      y: vv.y + (u.y / ul) * arm + (w.y / wl) * arm,
      z: vv.z + (u.z / ul) * arm + (w.z / wl) * arm,
    });
    parts.push(
      `<polyline fill="none" stroke="#111827" stroke-width="1.15" points="${toSx(q1.px).toFixed(1)},${toSy(q1.py).toFixed(1)} ${toSx(qc.px).toFixed(1)},${toSy(qc.py).toFixed(1)} ${toSx(q2.px).toFixed(1)},${toSy(q2.py).toFixed(1)}" />`,
    );
  }

  // Vertex labels placed inside the widest angular gap between incident projected edges (ZERO edge collision!)
  const prCentroid = projectRaw(centroid);
  const cSx = toSx(prCentroid.px);
  const cSy = toSy(prCentroid.py);

  const incidentAngles = new Map<string, number[]>();
  const pushIncAngle = (vId: string, otherId: string) => {
    const p1 = projMap.get(vId);
    const p2 = projMap.get(otherId);
    if (!p1 || !p2) return;
    const dx = toSx(p2.px) - toSx(p1.px);
    const dy = toSy(p2.py) - toSy(p1.py);
    if (Math.hypot(dx, dy) < 1e-3) return;
    const arr = incidentAngles.get(vId) || [];
    arr.push(Math.atan2(dy, dx));
    incidentAngles.set(vId, arr);
  };
  for (const edge of allEdges) {
    pushIncAngle(edge.from, edge.to);
    pushIncAngle(edge.to, edge.from);
  }

  for (const v of visibleVerts) {
    const pr = projMap.get(v.id);
    if (!pr) continue;
    const sx = toSx(pr.px);
    const sy = toSy(pr.py);
    const labelStr = v.label || v.id;
    const customOff = opts.customLabelOffsets?.[v.id] || opts.customLabelOffsets?.[labelStr];
    let ox: number, oy: number;
    if (customOff) {
      ox = customOff[0];
      oy = customOff[1];
    } else if (v.labelOffset) {
      ox = v.labelOffset[0];
      oy = v.labelOffset[1];
    } else {
      const angs = (incidentAngles.get(v.id) || []).slice().sort((a, b) => a - b);
      if (angs.length >= 2) {
        let bestGap = -1;
        let bestMid = Math.atan2(sy - cSy, sx - cSx);
        for (let i = 0; i < angs.length; i++) {
          const a1 = angs[i];
          const a2 = i + 1 < angs.length ? angs[i + 1] : angs[0] + Math.PI * 2;
          const gap = a2 - a1;
          if (gap > bestGap) {
            bestGap = gap;
            bestMid = a1 + gap / 2;
          }
        }
        const radius = bestGap < 1.3 ? 20 : 16;
        ox = Math.cos(bestMid) * radius;
        oy = Math.sin(bestMid) * radius;
      } else {
        const dx = sx - cSx;
        const dy = sy - cSy;
        const len = Math.hypot(dx, dy) || 1;
        ox = (dx / len) * 16;
        oy = (dy / len) * 16;
      }
    }
    parts.push(
      `<text x="${(sx + ox).toFixed(1)}" y="${(sy + oy + 5).toFixed(1)}" text-anchor="middle" font-size="16" font-style="italic" font-family="${MATH_ITALIC_FONT}" fill="#111827">${escXml(labelStr)}</text>`,
    );
  }

  parts.push('</svg>');
  return { svg: parts.join(''), widthPx, heightPx, widthPt: targetWidthPt, heightPt, warnings };
}

// =============================================================================
// 5. High-Res 300+ PPI PNG Rasterizer (@resvg/resvg-wasm + Bundled Fonts)
// =============================================================================

let resvgInitialized = false;
let resvgInitPromise: Promise<void> | null = null;
let cachedFontBuffers: Uint8Array[] | null = null;

function loadFontBuffers(): Uint8Array[] {
  if (cachedFontBuffers) return cachedFontBuffers;
  const buffers: Uint8Array[] = [];
  const cwd = process.cwd();
  const candidates = [
    // Windows serif/sans fonts (full Vietnamese + math Unicode)
    'C:/Windows/Fonts/times.ttf',
    'C:/Windows/Fonts/timesi.ttf',
    'C:/Windows/Fonts/timesbd.ttf',
    'C:/Windows/Fonts/arial.ttf',
    // Linux system serif fonts (Vercel/Docker)
    '/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
    // Bundled KaTeX Computer Modern math fonts (always present in node_modules!)
    path.join(cwd, 'node_modules/katex/dist/fonts/KaTeX_Main-Regular.ttf'),
    path.join(cwd, 'node_modules/katex/dist/fonts/KaTeX_Main-Italic.ttf'),
    path.join(cwd, 'node_modules/katex/dist/fonts/KaTeX_Main-Bold.ttf'),
    path.join(cwd, 'node_modules/katex/dist/fonts/KaTeX_Math-Italic.ttf'),
    path.join(cwd, 'node_modules/katex/dist/fonts/KaTeX_AMS-Regular.ttf'),
    path.join(cwd, 'node_modules/katex/dist/fonts/KaTeX_SansSerif-Regular.ttf'),
  ];

  for (const fp of candidates) {
    try {
      if (fs.existsSync(fp)) {
        buffers.push(new Uint8Array(fs.readFileSync(fp)));
      }
    } catch {
      // ignore missing font path
    }
  }
  cachedFontBuffers = buffers;
  return buffers;
}

async function ensureResvgReady(): Promise<any | null> {
  try {
    const mod = await import('@resvg/resvg-wasm');
    if (!resvgInitialized) {
      if (!resvgInitPromise) {
        resvgInitPromise = (async () => {
          const req = createRequire(import.meta.url);
          const wasmCandidates = [
            path.join(process.cwd(), 'node_modules/@resvg/resvg-wasm/index_bg.wasm'),
            path.resolve('node_modules/@resvg/resvg-wasm/index_bg.wasm'),
          ];
          try {
            wasmCandidates.unshift(req.resolve('@resvg/resvg-wasm/index_bg.wasm'));
          } catch {
            // ignore resolve miss
          }
          const wasmPath = wasmCandidates.find((p) => fs.existsSync(p));
          if (!wasmPath) throw new Error('resvg index_bg.wasm not found');
          const wasmBuf = fs.readFileSync(wasmPath);
          try {
            await mod.initWasm(wasmBuf);
          } catch (initErr) {
            if (!/already initialized/i.test(String(initErr))) throw initErr;
          }
          resvgInitialized = true;
        })().catch((e) => {
          resvgInitPromise = null;
          throw e;
        });
      }
      await resvgInitPromise;
    }
    return mod;
  } catch (err) {
    console.warn('[figureRenderer] @resvg/resvg-wasm unavailable:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function svgToHighResPng(
  svg: string,
  widthPt: number,
  targetPpi = 320,
): Promise<{ png: Buffer; ppi: number } | null> {
  const mod = await ensureResvgReady();
  if (!mod) return null;
  try {
    // Print width in inches = widthPt / 72 -> target pixels for >=300 ppi!
    const targetPx = Math.max(960, Math.min(2400, Math.round((widthPt / 72) * targetPpi)));
    const fontBuffers = loadFontBuffers();
    const resvg = new mod.Resvg(svg, {
      fitTo: { mode: 'width', value: targetPx },
      font: {
        fontBuffers,
        defaultFontFamily: 'Times New Roman',
        serifFamily: 'Times New Roman',
        sansSerifFamily: 'Arial',
      },
      background: '#ffffff',
    });
    const rendered = resvg.render();
    const pngBytes = rendered.asPng();
    const actualPpi = Math.round((rendered.width / Math.max(1, widthPt)) * 72);
    return { png: Buffer.from(pngBytes), ppi: actualPpi };
  } catch (err) {
    console.warn('[figureRenderer] PNG rasterization failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Rasterizes inline/display math SVG previews to crisp ~360 PPI PNG sized accurately
 * for Word inline equations (avoids inflating tiny formulas like `x > 0` to 960px!).
 */
export async function svgToFormulaPng(
  svg: string,
  widthPt: number,
  targetPpi = 360,
): Promise<{ png: Buffer; widthPx: number; heightPx: number; ppi: number } | null> {
  const mod = await ensureResvgReady();
  if (!mod) return null;
  try {
    const targetPx = Math.max(36, Math.min(2400, Math.round((Math.max(6, widthPt) / 72) * targetPpi)));
    const fontBuffers = loadFontBuffers();
    const resvg = new mod.Resvg(svg, {
      fitTo: { mode: 'width', value: targetPx },
      font: {
        fontBuffers,
        defaultFontFamily: 'Times New Roman',
        serifFamily: 'Times New Roman',
        sansSerifFamily: 'Arial',
      },
      background: '#ffffff',
    });
    const rendered = resvg.render();
    const pngBytes = rendered.asPng();
    const actualPpi = Math.round((rendered.width / Math.max(1, widthPt)) * 72);
    return {
      png: Buffer.from(pngBytes),
      widthPx: rendered.width,
      heightPx: rendered.height,
      ppi: actualPpi,
    };
  } catch (err) {
    console.warn('[figureRenderer] Formula PNG rasterization failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

// =============================================================================
// 6. Unified Entry Point
// =============================================================================

export async function renderMathFigure(
  spec: MathFigureSpec,
  opts: FigureRenderOptions = {},
): Promise<RenderedFigureOutput> {
  let base: { svg: string; widthPx: number; heightPx: number; widthPt: number; heightPt: number; warnings: string[] };

  switch (spec.kind) {
    case 'variation_table':
      base = renderVariationTableSvg(spec, opts);
      break;
    case 'function_graph':
      base = renderFunctionGraphSvg(spec, opts);
      break;
    case 'geometry_2d':
      base = renderGeometry2DSvg(spec, opts);
      break;
    case 'geometry_3d':
      base = renderGeometry3DSvg(spec, opts);
      break;
    default:
      throw new Error(`Loại hình toán học không được hỗ trợ: ${(spec as any)?.kind}`);
  }

  let pngBuffer: Buffer | null = null;
  let ppi = 300;
  if (opts.renderPng !== false) {
    const rast = await svgToHighResPng(base.svg, base.widthPt, 320);
    if (rast) {
      pngBuffer = rast.png;
      ppi = rast.ppi;
    } else {
      base.warnings.push('Chưa tạo được bản PNG 300 ppi (chỉ có bản SVG).');
    }
  }

  return {
    ...base,
    pngBuffer,
    ppi,
  };
}
