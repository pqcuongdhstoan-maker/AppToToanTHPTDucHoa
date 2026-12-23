import type { DrawingScene, GeoObject, LineStyleKind, ResolvedScene, Vec2 } from '../types';
import { resolveScene } from './dependencyResolver';
import { sampleFunctionPolylines } from './geometry2d';
import { projectSolid3D } from './geometry3d';
import { formatIntervalList, formatVnNumber, safeEvalMath } from './mathParser';

export interface ExportOptions {
  format: 'png' | 'svg';
  scale: 1 | 2 | 4;
  background: 'white' | 'transparent';
  includeAxes: boolean;
  includeGrid: boolean;
  includeLabels: boolean;
  printBw: boolean;
  regionMode: 'auto_fit' | 'viewport' | 'custom';
  customBounds?: { xMin: number; xMax: number; yMin: number; yMax: number };
  paddingPx?: number;
  viewportWidthPx?: number;
  viewportHeightPx?: number;
}

function escXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function dashArrayFor(style: LineStyleKind): string {
  if (style === 'dashed') return '7 5';
  if (style === 'dotted') return '2 4';
  return '';
}

function computeContentWorldBounds(scene: DrawingScene, resolved: ResolvedScene): {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
} {
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;

  const includePt = (x: number, y: number, pad = 0.6) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    xMin = Math.min(xMin, x - pad);
    xMax = Math.max(xMax, x + pad);
    yMin = Math.min(yMin, y - pad);
    yMax = Math.max(yMax, y + pad);
  };

  for (const obj of scene.objects) {
    if (!obj.visible) continue;
    if (obj.type === 'point') {
      const rp = resolved.points[obj.id];
      if (rp?.defined) includePt(rp.x, rp.y, 0.8);
    } else if (obj.type === 'line') {
      const rl = resolved.lines[obj.id];
      if (rl?.defined) {
        includePt(rl.p1.x, rl.p1.y, 0.9);
        includePt(rl.p2.x, rl.p2.y, 0.9);
      }
    } else if (obj.type === 'circle') {
      const rc = resolved.circles[obj.id];
      if (rc?.defined) {
        includePt(rc.cx - rc.r, rc.cy - rc.r, 0.6);
        includePt(rc.cx + rc.r, rc.cy + rc.r, 0.6);
      }
    } else if (obj.type === 'conic') {
      const rq = resolved.conics[obj.id];
      if (rq?.defined && rq.cx !== undefined && rq.cy !== undefined && rq.rx && rq.ry) {
        const mr = Math.max(rq.rx, rq.ry);
        includePt(rq.cx - mr, rq.cy - mr, 0.6);
        includePt(rq.cx + mr, rq.cy + mr, 0.6);
      }
    } else if (obj.type === 'polygon') {
      const rp = resolved.polygonVertices[obj.id];
      if (rp?.defined) for (const v of rp.vertices) includePt(v.x, v.y, 0.8);
    } else if (obj.type === 'polyline') {
      const rp = resolved.polylineVertices[obj.id];
      if (rp?.defined) for (const v of rp.vertices) includePt(v.x, v.y, 0.8);
    } else if (obj.type === 'freehand') {
      for (const v of obj.points) includePt(v.x, v.y, 0.5);
    } else if (obj.type === 'text') {
      includePt(obj.position.x, obj.position.y, 1.4);
    } else if (obj.type === 'image') {
      includePt(obj.position.x, obj.position.y, 0.2);
      includePt(obj.position.x + obj.widthUnits, obj.position.y - obj.heightUnits, 0.2);
    } else if (obj.type === 'solid3d') {
      const pr = projectSolid3D(obj);
      includePt(pr.boundingBox.minX, pr.boundingBox.minY, 0.9);
      includePt(pr.boundingBox.maxX, pr.boundingBox.maxY, 0.9);
    } else if (obj.type === 'diagram_node') {
      includePt(obj.position.x - obj.width / 2, obj.position.y - obj.height / 2, 0.6);
      includePt(obj.position.x + obj.width / 2, obj.position.y + obj.height / 2, 0.6);
    } else if (obj.type === 'oxy_annotation') {
      if (obj.subKind === 'truc_oxy') {
        includePt(obj.xMin ?? -6, obj.yMin ?? -4, 0.6);
        includePt(obj.xMax ?? 6, obj.yMax ?? 5, 0.6);
      } else if (obj.subKind === 'truc_so' || obj.subKind === 'interval_set') {
        includePt(obj.xMin ?? -6, (obj.yPos ?? 0) - 1.2, 0.5);
        includePt(obj.xMax ?? 6, (obj.yPos ?? 0) + 1.2, 0.5);
      } else if (obj.subKind === 'endpoint_mark' || obj.subKind === 'axis_label' || obj.subKind === 'axis_tick') {
        const x = obj.axis === 'y' ? 0 : (obj.coordValue ?? 0);
        const y = obj.axis === 'y' ? (obj.coordValue ?? 0) : (obj.yPos ?? 0);
        includePt(x, y, 1.0);
      } else if (obj.subKind === 'region_fill') {
        includePt(obj.regionFrom ?? -3, -2, 0.6);
        includePt(obj.regionTo ?? 3, 4, 0.6);
      }
    } else if (obj.type === 'function') {
      includePt(-6, -4, 0.5);
      includePt(6, 5, 0.5);
    }
  }

  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMax - xMin < 1) {
    return { xMin: -6, xMax: 6, yMin: -4.5, yMax: 4.5 };
  }
  return { xMin, xMax, yMin, yMax };
}

/**
 * Generates a completely self-contained, sanitized SVG string for export or PNG rasterization.
 * Strictly EXCLUDES hidden objects (never embeds hidden nodes with display:none!),
 * selection handles, toolbars, and any scripts.
 */
export function generateCleanSvgString(scene: DrawingScene, opts: ExportOptions): {
  svg: string;
  widthPx: number;
  heightPx: number;
} {
  const vp = scene.viewport;
  const ppuX = vp.pixelsPerUnitX || 48;
  const ppuY = vp.pixelsPerUnitY || 48;
  const padding = opts.paddingPx ?? 28;

  const vw = opts.viewportWidthPx ?? 900;
  const vh = opts.viewportHeightPx ?? 560;
  const vpXMin = (-vw / 2 - vp.originX) / ppuX;
  const vpXMax = (vw / 2 - vp.originX) / ppuX;
  const vpYMin = (-vh / 2 + vp.originY) / ppuY;
  const vpYMax = (vh / 2 + vp.originY) / ppuY;

  const resolved = resolveScene(scene, [Math.min(vpXMin, -12), Math.max(vpXMax, 12)]);

  let bounds = { xMin: vpXMin, xMax: vpXMax, yMin: vpYMin, yMax: vpYMax };
  if (opts.regionMode === 'auto_fit') {
    bounds = computeContentWorldBounds(scene, resolved);
  } else if (opts.regionMode === 'custom' && opts.customBounds) {
    bounds = opts.customBounds;
  }

  const worldW = Math.max(2, bounds.xMax - bounds.xMin);
  const worldH = Math.max(2, bounds.yMax - bounds.yMin);
  const widthPx = Math.max(260, Math.min(2200, Math.round(worldW * ppuX + padding * 2)));
  const heightPx = Math.max(180, Math.min(1800, Math.round(worldH * ppuY + padding * 2)));

  const toSx = (wx: number) => padding + (wx - bounds.xMin) * ppuX;
  const toSy = (wy: number) => heightPx - padding - (wy - bounds.yMin) * ppuY;

  const bw = opts.printBw || vp.printBwMode;
  const col = (c: string) => (bw ? '#111827' : c);
  const fillCol = (c: string) => (bw ? '#64748b' : c);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}" font-family="'Be Vietnam Pro', 'Segoe UI', Arial, sans-serif">`,
  );
  parts.push(
    `<defs>` +
      `<marker id="vh-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="context-stroke" /></marker>` +
      `<pattern id="vh-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#64748b" stroke-width="1.2" /></pattern>` +
      `<pattern id="vh-cross" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0,0 L8,8 M8,0 L0,8" stroke="#64748b" stroke-width="1" /></pattern>` +
      `<clipPath id="vh-clip"><rect x="0" y="0" width="${widthPx}" height="${heightPx}" /></clipPath>` +
      `</defs>`,
  );

  if (opts.background === 'white') {
    parts.push(`<rect x="0" y="0" width="${widthPx}" height="${heightPx}" fill="#ffffff" />`);
  }

  parts.push(`<g clip-path="url(#vh-clip)">`);

  // Grid
  if (opts.includeGrid) {
    const gx0 = Math.floor(bounds.xMin);
    const gx1 = Math.ceil(bounds.xMax);
    const gy0 = Math.floor(bounds.yMin);
    const gy1 = Math.ceil(bounds.yMax);
    parts.push(`<g stroke="#e2e8f0" stroke-width="0.9">`);
    for (let x = gx0; x <= gx1; x += 1) {
      const sx = toSx(x);
      parts.push(`<line x1="${sx.toFixed(1)}" y1="0" x2="${sx.toFixed(1)}" y2="${heightPx}" />`);
    }
    for (let y = gy0; y <= gy1; y += 1) {
      const sy = toSy(y);
      parts.push(`<line x1="0" y1="${sy.toFixed(1)}" x2="${widthPx}" y2="${sy.toFixed(1)}" />`);
    }
    parts.push(`</g>`);
  }

  // Coordinate Axes Ox, Oy
  if (opts.includeAxes) {
    const oxY = toSy(0);
    const oyX = toSx(0);
    parts.push(`<g stroke="#111827" stroke-width="1.25">`);
    if (oxY >= 0 && oxY <= heightPx) {
      parts.push(`<line x1="6" y1="${oxY.toFixed(1)}" x2="${widthPx - 8}" y2="${oxY.toFixed(1)}" />`);
      parts.push(`<polygon points="${widthPx - 4},${oxY.toFixed(1)} ${widthPx - 12},${(oxY - 3.5).toFixed(1)} ${widthPx - 12},${(oxY + 3.5).toFixed(1)}" fill="#111827" stroke="none" />`);
    }
    if (oyX >= 0 && oyX <= widthPx) {
      parts.push(`<line x1="${oyX.toFixed(1)}" y1="${heightPx - 6}" x2="${oyX.toFixed(1)}" y2="8" />`);
      parts.push(`<polygon points="${oyX.toFixed(1)},4 ${(oyX - 3.5).toFixed(1)},12 ${(oyX + 3.5).toFixed(1)},12" fill="#111827" stroke="none" />`);
    }
    parts.push(`</g>`);

    if (vp.showAxisNumbers) {
      parts.push(`<g fill="#111827" font-size="11.5">`);
      const step = ppuX < 28 ? 2 : 1;
      for (let x = Math.ceil(bounds.xMin); x <= Math.floor(bounds.xMax); x += step) {
        if (x === 0) continue;
        const sx = toSx(x);
        if (oxY >= 0 && oxY <= heightPx) {
          parts.push(`<line x1="${sx.toFixed(1)}" y1="${(oxY - 3).toFixed(1)}" x2="${sx.toFixed(1)}" y2="${(oxY + 3).toFixed(1)}" stroke="#111827" stroke-width="1" />`);
          parts.push(`<text x="${sx.toFixed(1)}" y="${(oxY + 15).toFixed(1)}" text-anchor="middle">${x}</text>`);
        }
      }
      for (let y = Math.ceil(bounds.yMin); y <= Math.floor(bounds.yMax); y += step) {
        if (y === 0) continue;
        const sy = toSy(y);
        if (oyX >= 0 && oyX <= widthPx) {
          parts.push(`<line x1="${(oyX - 3).toFixed(1)}" y1="${sy.toFixed(1)}" x2="${(oyX + 3).toFixed(1)}" y2="${sy.toFixed(1)}" stroke="#111827" stroke-width="1" />`);
          parts.push(`<text x="${(oyX - 7).toFixed(1)}" y="${(sy + 4).toFixed(1)}" text-anchor="end">${y}</text>`);
        }
      }
      if (oxY >= 0 && oxY <= heightPx && oyX >= 0 && oyX <= widthPx) {
        parts.push(`<text x="${(oyX - 6).toFixed(1)}" y="${(oxY + 15).toFixed(1)}" text-anchor="end" font-style="italic">O</text>`);
      }
      if (oxY >= 0 && oxY <= heightPx) {
        parts.push(`<text x="${widthPx - 14}" y="${(oxY - 8).toFixed(1)}" font-style="italic" font-weight="700" font-size="13">${escXml(vp.xLabel || 'x')}</text>`);
      }
      if (oyX >= 0 && oyX <= widthPx) {
        parts.push(`<text x="${(oyX + 10).toFixed(1)}" y="16" font-style="italic" font-weight="700" font-size="13">${escXml(vp.yLabel || 'y')}</text>`);
      }
      parts.push(`</g>`);
    }
  }

  // Strictly visible objects only, sorted by zIndex
  const visibleObjs = scene.objects
    .filter((o) => o.visible && o.type !== 'slider' && o.type !== 'control_widget' && o.type !== 'list')
    .sort((a, b) => a.zIndex - b.zIndex);

  for (const obj of visibleObjs) {
    renderObjectToSvg(obj, scene, resolved, bounds, toSx, toSy, ppuX, ppuY, col, fillCol, opts.includeLabels, parts);
  }

  parts.push(`</g></svg>`);
  return { svg: parts.join('\n'), widthPx, heightPx };
}

function renderObjectToSvg(
  obj: GeoObject,
  scene: DrawingScene,
  resolved: ResolvedScene,
  bounds: { xMin: number; xMax: number; yMin: number; yMax: number },
  toSx: (x: number) => number,
  toSy: (y: number) => number,
  ppuX: number,
  ppuY: number,
  col: (c: string) => string,
  fillCol: (c: string) => string,
  includeLabels: boolean,
  parts: string[],
) {
  const st = obj.style;
  const stroke = col(st.stroke);
  const dash = dashArrayFor(st.lineStyle);
  const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';

  if (obj.type === 'image') {
    const x = toSx(obj.position.x);
    const y = toSy(obj.position.y);
    const w = obj.widthUnits * ppuX;
    const h = obj.heightUnits * ppuY;
    // Allow only safe data:image/(png|jpeg|webp) URIs
    if (/^data:image\/(png|jpeg|webp);base64,/i.test(obj.dataUrl)) {
      parts.push(
        `<image href="${escXml(obj.dataUrl)}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" opacity="${obj.opacity}" preserveAspectRatio="xMidYMid meet" />`,
      );
    }
    return;
  }

  if (obj.type === 'polygon') {
    const poly = resolved.polygonVertices[obj.id];
    if (!poly?.defined) return;
    const pts = poly.vertices.map((v) => `${toSx(v.x).toFixed(1)},${toSy(v.y).toFixed(1)}`).join(' ');
    const fillAttr =
      st.hatchPattern === 'diagonal'
        ? 'url(#vh-hatch)'
        : st.hatchPattern === 'cross'
          ? 'url(#vh-cross)'
          : fillCol(st.fill);
    parts.push(
      `<polygon points="${pts}" fill="${fillAttr}" fill-opacity="${st.hatchPattern && st.hatchPattern !== 'none' ? 0.65 : st.fillOpacity}" stroke="${stroke}" stroke-width="${st.strokeWidth}"${dashAttr} stroke-linejoin="round" />`,
    );
    return;
  }

  if (obj.type === 'polyline') {
    const pl = resolved.polylineVertices[obj.id];
    if (!pl?.defined) return;
    const pts = pl.vertices.map((v) => `${toSx(v.x).toFixed(1)},${toSy(v.y).toFixed(1)}`).join(' ');
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${st.strokeWidth}"${dashAttr} stroke-linejoin="round" stroke-linecap="round" />`,
    );
    return;
  }

  if (obj.type === 'line') {
    const rl = resolved.lines[obj.id];
    if (!rl?.defined) return;
    let p1 = rl.p1;
    let p2 = rl.p2;
    if (rl.subKind === 'line' || rl.subKind === 'ray') {
      const clipped = clipRayOrLineToBounds(rl.p1, rl.p2, rl.subKind, bounds);
      if (!clipped) return;
      p1 = clipped[0];
      p2 = clipped[1];
    }
    const x1 = toSx(p1.x);
    const y1 = toSy(p1.y);
    const x2 = toSx(p2.x);
    const y2 = toSy(p2.y);
    const markerEnd = rl.subKind === 'vector' || st.arrowStyle === 'end' || st.arrowStyle === 'both' ? ' marker-end="url(#vh-arrow)"' : '';
    const markerStart = st.arrowStyle === 'both' ? ' marker-start="url(#vh-arrow)"' : '';
    parts.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="${st.strokeWidth}"${dashAttr}${markerStart}${markerEnd} stroke-linecap="round" />`,
    );
    // Congruence tick marks
    if (st.tickMarks > 0 && rl.subKind === 'segment') {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const l = Math.hypot(dx, dy) || 1;
      const ux = dx / l;
      const uy = dy / l;
      const nx = -uy;
      const ny = ux;
      for (let t = 0; t < st.tickMarks; t += 1) {
        const off = (t - (st.tickMarks - 1) / 2) * 5;
        const cx = mx + ux * off;
        const cy = my + uy * off;
        parts.push(
          `<line x1="${(cx - nx * 5.5).toFixed(1)}" y1="${(cy - ny * 5.5).toFixed(1)}" x2="${(cx + nx * 5.5).toFixed(1)}" y2="${(cy + ny * 5.5).toFixed(1)}" stroke="${stroke}" stroke-width="1.5" />`,
        );
      }
    }
    if (includeLabels && st.showLabel && obj.name) {
      const mx = (x1 + x2) / 2 + obj.labelOffset.x;
      const my = (y1 + y2) / 2 + obj.labelOffset.y - 6;
      parts.push(`<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}" fill="${stroke}" font-size="${st.fontSize}" font-style="italic">${escXml(st.caption || obj.name)}</text>`);
    }
    return;
  }

  if (obj.type === 'circle') {
    const rc = resolved.circles[obj.id];
    if (!rc?.defined) return;
    const cx = toSx(rc.cx);
    const cy = toSy(rc.cy);
    const rx = rc.r * ppuX;
    const ry = rc.r * ppuY;
    if ((rc.isArc || rc.isSector) && rc.startAngle !== undefined && rc.endAngle !== undefined) {
      const d = buildSvgArcPath(cx, cy, rx, ry, rc.startAngle, rc.endAngle, Boolean(rc.ccw), Boolean(rc.isSector));
      parts.push(
        `<path d="${d}" fill="${rc.isSector ? fillCol(st.fill) : 'none'}" fill-opacity="${rc.isSector ? st.fillOpacity : 0}" stroke="${stroke}" stroke-width="${st.strokeWidth}"${dashAttr} />`,
      );
    } else {
      parts.push(
        `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${fillCol(st.fill)}" fill-opacity="${st.fillOpacity > 0.01 ? st.fillOpacity * 0.45 : 0}" stroke="${stroke}" stroke-width="${st.strokeWidth}"${dashAttr} />`,
      );
    }
    return;
  }

  if (obj.type === 'conic') {
    const rq = resolved.conics[obj.id];
    if (!rq?.defined) return;
    const runs = sampleConicRuns(rq, bounds);
    for (const run of runs) {
      const pts = run.map((p) => `${toSx(p.x).toFixed(1)},${toSy(p.y).toFixed(1)}`).join(' ');
      parts.push(`<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${st.strokeWidth}"${dashAttr} />`);
    }
    return;
  }

  if (obj.type === 'function') {
    const runs = sampleFunctionPolylines(
      obj.expression,
      resolved.sliders,
      obj.domainMin ?? bounds.xMin,
      obj.domainMax ?? bounds.xMax,
      bounds.yMin,
      bounds.yMax,
      640,
    );
    for (const run of runs) {
      const pts = run.map((p) => `${toSx(p.x).toFixed(1)},${toSy(p.y).toFixed(1)}`).join(' ');
      parts.push(`<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${st.strokeWidth}"${dashAttr} stroke-linejoin="round" stroke-linecap="round" />`);
    }
    if (includeLabels && st.showLabel && runs[0] && runs[0].length > 5) {
      const sample = runs[0][Math.floor(runs[0].length * 0.72)];
      parts.push(
        `<text x="${(toSx(sample.x) + 6).toFixed(1)}" y="${(toSy(sample.y) - 8).toFixed(1)}" fill="${stroke}" font-size="${st.fontSize}" font-weight="600">${escXml(obj.name)}(x) = ${escXml(obj.expression)}</text>`,
      );
    }
    return;
  }

  if (obj.type === 'locus') {
    const lc = resolved.loci[obj.id];
    if (!lc?.defined) return;
    const pts = lc.points.map((p) => `${toSx(p.x).toFixed(1)},${toSy(p.y).toFixed(1)}`).join(' ');
    parts.push(`<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${st.strokeWidth}"${dashAttr} />`);
    return;
  }

  if (obj.type === 'freehand') {
    if (obj.points.length < 2) return;
    const pts = obj.points.map((p) => `${toSx(p.x).toFixed(1)},${toSy(p.y).toFixed(1)}`).join(' ');
    parts.push(`<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${st.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />`);
    return;
  }

  if (obj.type === 'angle') {
    const ra = resolved.angles[obj.id];
    if (!ra?.defined) return;
    const vx = toSx(ra.vertex.x);
    const vy = toSy(ra.vertex.y);
    if (ra.isRight || st.angleMark === 'right') {
      const sz = 14;
      const u1 = { x: Math.cos(ra.startRad) * sz, y: -Math.sin(ra.startRad) * sz };
      const u2 = { x: Math.cos(ra.startRad + ra.sweepRad) * sz, y: -Math.sin(ra.startRad + ra.sweepRad) * sz };
      parts.push(
        `<polyline points="${(vx + u1.x).toFixed(1)},${(vy + u1.y).toFixed(1)} ${(vx + u1.x + u2.x).toFixed(1)},${(vy + u1.y + u2.y).toFixed(1)} ${(vx + u2.x).toFixed(1)},${(vy + u2.y).toFixed(1)}" fill="${fillCol(st.fill)}" fill-opacity="${st.fillOpacity}" stroke="${stroke}" stroke-width="1.5" />`,
      );
    } else {
      const arcCount = st.angleMark === 'arc3' ? 3 : st.angleMark === 'arc2' ? 2 : 1;
      for (let k = 0; k < arcCount; k += 1) {
        const rad = 20 + k * 4.5;
        const d = buildSvgArcPath(vx, vy, rad, rad, ra.startRad, ra.startRad + ra.sweepRad, true, k === 0 && !obj.markOnly);
        parts.push(
          `<path d="${d}" fill="${k === 0 && !obj.markOnly ? fillCol(st.fill) : 'none'}" fill-opacity="${st.fillOpacity}" stroke="${stroke}" stroke-width="1.5" />`,
        );
      }
    }
    if (includeLabels && st.showLabel && !obj.markOnly) {
      const midA = ra.startRad + ra.sweepRad / 2;
      const lx = vx + Math.cos(midA) * 32;
      const ly = vy - Math.sin(midA) * 32;
      const txt =
        scene.viewport.angleUnit === 'rad'
          ? `${formatVnNumber(ra.radians)} rad`
          : `${formatVnNumber(ra.degrees, 1)}°`;
      parts.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="${stroke}" font-size="12" font-weight="600">${escXml(txt)}</text>`);
    }
    return;
  }

  if (obj.type === 'measurement') {
    const rm = resolved.measurements[obj.id];
    if (!rm?.defined) return;
    if (obj.measureKind === 'slope' && rm.slopeAnchor && rm.value !== null) {
      const sx1 = toSx(rm.slopeAnchor.x);
      const sy1 = toSy(rm.slopeAnchor.y);
      const sx2 = toSx(rm.slopeAnchor.x + 1);
      const sy2 = toSy(rm.slopeAnchor.y + rm.value);
      parts.push(`<polygon points="${sx1.toFixed(1)},${sy1.toFixed(1)} ${sx2.toFixed(1)},${sy1.toFixed(1)} ${sx2.toFixed(1)},${sy2.toFixed(1)}" fill="${fillCol('#ef4444')}" fill-opacity="0.2" stroke="${col('#dc2626')}" stroke-width="1.4" />`);
    }
    const lx = toSx(rm.position.x);
    const ly = toSy(rm.position.y);
    parts.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" fill="${stroke}" font-size="13" font-weight="700">${escXml(rm.label)}</text>`);
    return;
  }

  if (obj.type === 'oxy_annotation') {
    renderOxyAnnotationSvg(obj, scene, resolved, toSx, toSy, ppuX, ppuY, col, fillCol, parts);
    return;
  }

  if (obj.type === 'solid3d') {
    const pr = projectSolid3D(obj);
    for (const c of pr.curves) {
      if (c.hidden && obj.hiddenEdgeMode === 'hidden') continue;
      const pts = c.points.map((p) => `${toSx(p.x).toFixed(1)},${toSy(p.y).toFixed(1)}`).join(' ');
      const cd = dashArrayFor(c.lineStyle);
      parts.push(
        `<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${st.strokeWidth}"${cd ? ` stroke-dasharray="${cd}"` : ''} />`,
      );
    }
    for (const e of pr.edges) {
      const ed = dashArrayFor(e.lineStyle);
      parts.push(
        `<line x1="${toSx(e.p1.x).toFixed(1)}" y1="${toSy(e.p1.y).toFixed(1)}" x2="${toSx(e.p2.x).toFixed(1)}" y2="${toSy(e.p2.y).toFixed(1)}" stroke="${stroke}" stroke-width="${st.strokeWidth}"${ed ? ` stroke-dasharray="${ed}"` : ''} stroke-linecap="round" />`,
      );
    }
    for (const ra of pr.rightAngles) {
      const pts = ra.pts.map((p) => `${toSx(p.x).toFixed(1)},${toSy(p.y).toFixed(1)}`).join(' ');
      parts.push(`<polyline points="${pts}" fill="none" stroke="${col('#dc2626')}" stroke-width="1.4" />`);
    }
    for (const v of pr.vertices) {
      if (!v.label) continue;
      const sx = toSx(v.pos2d.x);
      const sy = toSy(v.pos2d.y);
      parts.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.8" fill="${stroke}" />`);
      if (includeLabels && st.showLabel) {
        const dy = v.pos3d.z > 0.5 ? -10 : 16;
        parts.push(`<text x="${(sx + 6).toFixed(1)}" y="${(sy + dy).toFixed(1)}" fill="${stroke}" font-size="${st.fontSize}" font-weight="700" font-style="italic">${escXml(v.label)}</text>`);
      }
    }
    return;
  }

  if (obj.type === 'diagram_edge') {
    const fromNode = scene.objects.find((o) => o.id === obj.fromNodeId);
    const toNode = scene.objects.find((o) => o.id === obj.toNodeId);
    if (!fromNode || fromNode.type !== 'diagram_node' || !toNode || toNode.type !== 'diagram_node') return;
    const x1 = toSx(fromNode.position.x + fromNode.width / 2);
    const y1 = toSy(fromNode.position.y);
    const x2 = toSx(toNode.position.x - toNode.width / 2);
    const y2 = toSy(toNode.position.y);
    const edgeColor = col(st.stroke);
    if (obj.edgeKind === 'elbow_horizontal') {
      const mx = x1 + (x2 - x1) * 0.42;
      parts.push(
        `<polyline points="${x1.toFixed(1)},${y1.toFixed(1)} ${mx.toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}" fill="none" stroke="${edgeColor}" stroke-width="${st.strokeWidth}" marker-end="url(#vh-arrow)" stroke-linejoin="round" />`,
      );
      if (obj.branchLabel) {
        parts.push(`<text x="${((mx + x2) / 2).toFixed(1)}" y="${(y2 - 7).toFixed(1)}" text-anchor="middle" fill="${edgeColor}" font-size="12.5" font-weight="700">${escXml(obj.branchLabel)}</text>`);
      }
    } else {
      parts.push(
        `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${edgeColor}" stroke-width="${st.strokeWidth}" marker-end="url(#vh-arrow)" />`,
      );
      if (obj.branchLabel) {
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2 - 7;
        parts.push(`<rect x="${(mx - 22).toFixed(1)}" y="${(my - 12).toFixed(1)}" width="44" height="16" rx="4" fill="#ffffff" fill-opacity="0.92" />`);
        parts.push(`<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}" text-anchor="middle" fill="${edgeColor}" font-size="12.5" font-weight="700">${escXml(obj.branchLabel)}</text>`);
      }
    }
    return;
  }

  if (obj.type === 'diagram_node') {
    const cx = toSx(obj.position.x);
    const cy = toSy(obj.position.y);
    const w = obj.width * ppuX;
    const h = obj.height * ppuY;
    const x = cx - w / 2;
    const y = cy - h / 2;
    const rx = obj.boxStyle === 'oval' ? h / 2 : 5;
    if (obj.boxStyle === 'shadow') {
      parts.push(`<rect x="${(x + 4).toFixed(1)}" y="${(y + 4).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx}" fill="${col(st.stroke)}" fill-opacity="0.28" />`);
    }
    parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx}" fill="#ffffff" stroke="${col(st.stroke)}" stroke-width="${st.strokeWidth}" />`);
    if (obj.boxStyle === 'double') {
      parts.push(`<rect x="${(x + 3.5).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" width="${(w - 7).toFixed(1)}" height="${(h - 7).toFixed(1)}" rx="${Math.max(2, rx - 2)}" fill="none" stroke="${col(st.stroke)}" stroke-width="1.1" />`);
    }
    parts.push(`<text x="${cx.toFixed(1)}" y="${(cy + 4.5).toFixed(1)}" text-anchor="middle" fill="#111827" font-size="${st.fontSize}" font-weight="700">${escXml(obj.text)}</text>`);
    return;
  }

  if (obj.type === 'text') {
    const x = toSx(obj.position.x);
    const y = toSy(obj.position.y);
    parts.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${stroke}" font-size="${st.fontSize}" font-weight="600">${escXml(obj.content)}</text>`);
    return;
  }

  if (obj.type === 'point') {
    const rp = resolved.points[obj.id];
    if (!rp?.defined) return;
    const sx = toSx(rp.x);
    const sy = toSy(rp.y);
    const r = st.pointSize || 4.5;
    if (st.pointStyle === 'hollow') {
      parts.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${r}" fill="#ffffff" stroke="${stroke}" stroke-width="2" />`);
    } else if (st.pointStyle === 'cross') {
      parts.push(`<path d="M${sx - r},${sy - r} L${sx + r},${sy + r} M${sx + r},${sy - r} L${sx - r},${sy + r}" stroke="${stroke}" stroke-width="2" />`);
    } else {
      parts.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${r}" fill="${col(st.fill || '#1d4ed8')}" stroke="#111827" stroke-width="1" />`);
    }
    if (includeLabels && st.showLabel) {
      let lbl = st.caption || obj.name;
      if (st.labelMode === 'name_value') {
        lbl = `${obj.name}(${formatVnNumber(rp.x)}; ${formatVnNumber(rp.y)})`;
      } else if (st.labelMode === 'value') {
        lbl = `(${formatVnNumber(rp.x)}; ${formatVnNumber(rp.y)})`;
      }
      parts.push(`<text x="${(sx + obj.labelOffset.x + 7).toFixed(1)}" y="${(sy + obj.labelOffset.y - 7).toFixed(1)}" fill="${stroke}" font-size="${st.fontSize}" font-weight="700">${escXml(lbl)}</text>`);
    }
  }
}

function renderOxyAnnotationSvg(
  obj: Extract<GeoObject, { type: 'oxy_annotation' }>,
  scene: DrawingScene,
  resolved: ResolvedScene,
  toSx: (x: number) => number,
  toSy: (y: number) => number,
  _ppuX: number,
  _ppuY: number,
  col: (c: string) => string,
  fillCol: (c: string) => string,
  parts: string[],
) {
  const stroke = col(obj.style.stroke);
  if (obj.subKind === 'dong_truc' && obj.pointId) {
    const rp = resolved.points[obj.pointId];
    if (!rp?.defined) return;
    const px = toSx(rp.x);
    const py = toSy(rp.y);
    const ox = toSx(0);
    const oy = toSy(0);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${px.toFixed(1)}" y2="${oy.toFixed(1)}" stroke="${stroke}" stroke-width="1.35" stroke-dasharray="5 4" />`);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${ox.toFixed(1)}" y2="${py.toFixed(1)}" stroke="${stroke}" stroke-width="1.35" stroke-dasharray="5 4" />`);
    parts.push(`<text x="${px.toFixed(1)}" y="${(oy + (rp.y >= 0 ? 15 : -6)).toFixed(1)}" text-anchor="middle" fill="${stroke}" font-size="11.5" font-weight="700">${escXml(formatVnNumber(rp.x))}</text>`);
    parts.push(`<text x="${(ox + (rp.x >= 0 ? -8 : 8)).toFixed(1)}" y="${(py + 4).toFixed(1)}" text-anchor="${rp.x >= 0 ? 'end' : 'start'}" fill="${stroke}" font-size="11.5" font-weight="700">${escXml(formatVnNumber(rp.y))}</text>`);
  } else if (obj.subKind === 'truc_so' || obj.subKind === 'interval_set') {
    const xMin = obj.xMin ?? -6;
    const xMax = obj.xMax ?? 6;
    const yPos = obj.yPos ?? 0;
    const sy = toSy(yPos);
    const sx1 = toSx(xMin);
    const sx2 = toSx(xMax);
    parts.push(`<line x1="${sx1.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${sx2.toFixed(1)}" y2="${sy.toFixed(1)}" stroke="#111827" stroke-width="1.6" marker-end="url(#vh-arrow)" />`);
    if (obj.subKind === 'truc_so') {
      const step = obj.step || 1;
      for (let x = Math.ceil(xMin); x <= Math.floor(xMax) - 1; x += step) {
        const sx = toSx(x);
        parts.push(`<line x1="${sx.toFixed(1)}" y1="${(sy - 4).toFixed(1)}" x2="${sx.toFixed(1)}" y2="${(sy + 4).toFixed(1)}" stroke="#111827" stroke-width="1.2" />`);
        parts.push(`<text x="${sx.toFixed(1)}" y="${(sy + 18).toFixed(1)}" text-anchor="middle" fill="#111827" font-size="11.5">${x}</text>`);
      }
    }
    if (obj.subKind === 'interval_set' && obj.intervals) {
      // Draw highlighted intervals & distinguish open '(' / hollow dot vs closed '[' / solid dot!
      for (const iv of obj.intervals) {
        const a = Number.isFinite(iv.low) ? Math.max(xMin, iv.low) : xMin;
        const b = Number.isFinite(iv.high) ? Math.min(xMax, iv.high) : xMax;
        const ax = toSx(a);
        const bx = toSx(b);
        parts.push(`<line x1="${ax.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${sy.toFixed(1)}" stroke="${col('#1d4ed8')}" stroke-width="4.5" />`);
        if (Number.isFinite(iv.low)) {
          parts.push(`<circle cx="${ax.toFixed(1)}" cy="${sy.toFixed(1)}" r="5" fill="${iv.lowClosed ? col('#1d4ed8') : '#ffffff'}" stroke="${col('#1d4ed8')}" stroke-width="2" />`);
          parts.push(`<text x="${ax.toFixed(1)}" y="${(sy - 11).toFixed(1)}" text-anchor="middle" fill="${col('#1d4ed8')}" font-size="15" font-weight="800">${iv.lowClosed ? '[' : '('}</text>`);
          parts.push(`<text x="${ax.toFixed(1)}" y="${(sy + 20).toFixed(1)}" text-anchor="middle" fill="#111827" font-size="12" font-weight="700">${escXml(formatVnNumber(iv.low))}</text>`);
        }
        if (Number.isFinite(iv.high)) {
          parts.push(`<circle cx="${bx.toFixed(1)}" cy="${sy.toFixed(1)}" r="5" fill="${iv.highClosed ? col('#1d4ed8') : '#ffffff'}" stroke="${col('#1d4ed8')}" stroke-width="2" />`);
          parts.push(`<text x="${bx.toFixed(1)}" y="${(sy - 11).toFixed(1)}" text-anchor="middle" fill="${col('#1d4ed8')}" font-size="15" font-weight="800">${iv.highClosed ? ']' : ')'}</text>`);
          parts.push(`<text x="${bx.toFixed(1)}" y="${(sy + 20).toFixed(1)}" text-anchor="middle" fill="#111827" font-size="12" font-weight="700">${escXml(formatVnNumber(iv.high))}</text>`);
        }
      }
      const summary = obj.setExpression ? `${obj.setExpression} = ${formatIntervalList(obj.intervals)}` : formatIntervalList(obj.intervals);
      parts.push(`<text x="${((sx1 + sx2) / 2).toFixed(1)}" y="${(sy - 28).toFixed(1)}" text-anchor="middle" fill="#111827" font-size="12.5" font-weight="700">${escXml(summary)}</text>`);
    }
  } else if (obj.subKind === 'truc_oxy') {
    const xMin = obj.xMin ?? -5;
    const xMax = obj.xMax ?? 5;
    const yMin = obj.yMin ?? -4;
    const yMax = obj.yMax ?? 4;
    const o = obj.origin ?? { x: 0, y: 0 };
    const ox = toSx(o.x);
    const oy = toSy(o.y);
    parts.push(`<line x1="${toSx(xMin).toFixed(1)}" y1="${oy.toFixed(1)}" x2="${toSx(xMax).toFixed(1)}" y2="${oy.toFixed(1)}" stroke="#111827" stroke-width="1.6" marker-end="url(#vh-arrow)" />`);
    parts.push(`<line x1="${ox.toFixed(1)}" y1="${toSy(yMin).toFixed(1)}" x2="${ox.toFixed(1)}" y2="${toSy(yMax).toFixed(1)}" stroke="#111827" stroke-width="1.6" marker-end="url(#vh-arrow)" />`);
    parts.push(`<text x="${(toSx(xMax) - 6).toFixed(1)}" y="${(oy + 18).toFixed(1)}" font-style="italic" font-weight="700" font-size="13">x</text>`);
    parts.push(`<text x="${(ox + 10).toFixed(1)}" y="${(toSy(yMax) + 12).toFixed(1)}" font-style="italic" font-weight="700" font-size="13">y</text>`);
    parts.push(`<text x="${(ox - 10).toFixed(1)}" y="${(oy + 16).toFixed(1)}" font-style="italic" font-size="12.5">O</text>`);
  } else if (obj.subKind === 'endpoint_mark') {
    const sx = toSx(obj.coordValue ?? 0);
    const sy = toSy(obj.yPos ?? 0);
    const mk = obj.markKind || 'hollow';
    if (mk === 'hollow' || mk === 'solid') {
      parts.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="5" fill="${mk === 'solid' ? stroke : '#ffffff'}" stroke="${stroke}" stroke-width="2" />`);
    } else if (mk === 'slash') {
      parts.push(`<line x1="${(sx - 4).toFixed(1)}" y1="${(sy + 8).toFixed(1)}" x2="${(sx + 4).toFixed(1)}" y2="${(sy - 8).toFixed(1)}" stroke="${stroke}" stroke-width="2" />`);
      parts.push(`<line x1="${(sx + 1).toFixed(1)}" y1="${(sy + 8).toFixed(1)}" x2="${(sx + 9).toFixed(1)}" y2="${(sy - 8).toFixed(1)}" stroke="${stroke}" stroke-width="2" />`);
    } else {
      const ch = mk === 'open_left' ? '(' : mk === 'open_right' ? ')' : mk === 'closed_left' ? '[' : ']';
      parts.push(`<text x="${sx.toFixed(1)}" y="${(sy + 5).toFixed(1)}" text-anchor="middle" fill="${stroke}" font-size="18" font-weight="800">${ch}</text>`);
    }
  } else if (obj.subKind === 'axis_label') {
    const sx = obj.axis === 'y' ? toSx(0) - 10 : toSx(obj.coordValue ?? 0);
    const sy = obj.axis === 'y' ? toSy(obj.coordValue ?? 0) + 4 : toSy(0) + 16;
    parts.push(`<text x="${sx.toFixed(1)}" y="${sy.toFixed(1)}" text-anchor="${obj.axis === 'y' ? 'end' : 'middle'}" fill="${stroke}" font-size="12" font-weight="700">${escXml(obj.textValue || formatVnNumber(obj.coordValue ?? 0))}</text>`);
  } else if (obj.subKind === 'axis_tick') {
    if (obj.axis === 'y') {
      const sx = toSx(0);
      const sy = toSy(obj.coordValue ?? 0);
      parts.push(`<line x1="${(sx - 5).toFixed(1)}" y1="${sy.toFixed(1)}" x2="${(sx + 5).toFixed(1)}" y2="${sy.toFixed(1)}" stroke="${stroke}" stroke-width="1.6" />`);
    } else {
      const sx = toSx(obj.coordValue ?? 0);
      const sy = toSy(0);
      parts.push(`<line x1="${sx.toFixed(1)}" y1="${(sy - 5).toFixed(1)}" x2="${sx.toFixed(1)}" y2="${(sy + 5).toFixed(1)}" stroke="${stroke}" stroke-width="1.6" />`);
    }
  } else if (obj.subKind === 'region_fill') {
    const fn = scene.objects.find((o) => o.id === obj.funcId);
    if (fn && fn.type === 'function') {
      const a = obj.regionFrom ?? 0;
      const b = obj.regionTo ?? 3;
      const fn2 = obj.func2Id ? scene.objects.find((o) => o.id === obj.func2Id) : undefined;
      const N = 80;
      const topPts: string[] = [];
      const botPts: string[] = [];
      for (let i = 0; i <= N; i += 1) {
        const x = a + ((b - a) * i) / N;
        const y1 = safeEvalMath(fn.expression, { ...resolved.sliders, x });
        const y2 = fn2 && fn2.type === 'function' ? safeEvalMath(fn2.expression, { ...resolved.sliders, x }) : 0;
        if (Number.isFinite(y1) && Number.isFinite(y2)) {
          topPts.push(`${toSx(x).toFixed(1)},${toSy(y1).toFixed(1)}`);
          botPts.unshift(`${toSx(x).toFixed(1)},${toSy(y2).toFixed(1)}`);
        }
      }
      if (topPts.length >= 2) {
        parts.push(`<polygon points="${[...topPts, ...botPts].join(' ')}" fill="${obj.style.hatchPattern === 'diagonal' ? 'url(#vh-hatch)' : fillCol(obj.style.fill)}" fill-opacity="${obj.style.fillOpacity || 0.25}" stroke="none" />`);
      }
    }
  }
}

export function clipRayOrLineToBounds(
  p1: Vec2,
  p2: Vec2,
  subKind: 'line' | 'ray',
  bounds: { xMin: number; xMax: number; yMin: number; yMax: number },
): [Vec2, Vec2] | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return null;
  const ux = dx / len;
  const uy = dy / len;
  const span = Math.hypot(bounds.xMax - bounds.xMin, bounds.yMax - bounds.yMin) + 4;
  if (subKind === 'ray') {
    return [p1, { x: p1.x + ux * span, y: p1.y + uy * span }];
  }
  return [
    { x: p1.x - ux * span, y: p1.y - uy * span },
    { x: p1.x + ux * span, y: p1.y + uy * span },
  ];
}

export function buildSvgArcPath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  startMathRad: number,
  endMathRad: number,
  ccwMath: boolean,
  isSector: boolean,
): string {
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const delta = ccwMath ? norm(endMathRad - startMathRad) : norm(startMathRad - endMathRad);
  const largeArc = delta > Math.PI ? 1 : 0;
  // Screen y is inverted -> math CCW corresponds to SVG sweepFlag = 0
  const sweepFlag = ccwMath ? 0 : 1;
  const sx = cx + rx * Math.cos(startMathRad);
  const sy = cy - ry * Math.sin(startMathRad);
  const ex = cx + rx * Math.cos(endMathRad);
  const ey = cy - ry * Math.sin(endMathRad);
  if (isSector) {
    return `M ${cx.toFixed(1)} ${cy.toFixed(1)} L ${sx.toFixed(1)} ${sy.toFixed(1)} A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 ${largeArc} ${sweepFlag} ${ex.toFixed(1)} ${ey.toFixed(1)} Z`;
  }
  return `M ${sx.toFixed(1)} ${sy.toFixed(1)} A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 ${largeArc} ${sweepFlag} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
}

export function sampleConicRuns(
  rq: {
    A: number; B: number; C: number; D: number; E: number; F: number;
    kind: string; cx?: number; cy?: number; rx?: number; ry?: number; rotationRad?: number;
    halfOnly?: boolean; arcOnly?: boolean; startDeg?: number; endDeg?: number;
    focus?: Vec2; directrix?: { a: number; b: number; c: number };
  },
  bounds: { xMin: number; xMax: number; yMin: number; yMax: number },
): Vec2[][] {
  if (rq.kind === 'ellipse' && rq.cx !== undefined && rq.cy !== undefined && rq.rx && rq.ry) {
    const rot = rq.rotationRad || 0;
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const startRad = rq.halfOnly || rq.arcOnly ? ((rq.startDeg ?? 0) * Math.PI) / 180 : 0;
    const endRad = rq.halfOnly ? startRad + Math.PI : rq.arcOnly ? ((rq.endDeg ?? 180) * Math.PI) / 180 : Math.PI * 2;
    const N = 120;
    const run: Vec2[] = [];
    for (let i = 0; i <= N; i += 1) {
      const th = startRad + ((endRad - startRad) * i) / N;
      const lx = rq.rx * Math.cos(th);
      const ly = rq.ry * Math.sin(th);
      run.push({ x: rq.cx + lx * cs - ly * sn, y: rq.cy + lx * sn + ly * cs });
    }
    return [run];
  }

  if (rq.kind === 'hyperbola' && rq.cx !== undefined && rq.cy !== undefined && rq.rx && rq.ry) {
    const rot = rq.rotationRad || 0;
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const b1: Vec2[] = [];
    const b2: Vec2[] = [];
    const N = 120;
    for (let i = 0; i <= N; i += 1) {
      const t = -2.4 + (4.8 * i) / N;
      const lx = rq.rx * Math.cosh(t);
      const ly = rq.ry * Math.sinh(t);
      b1.push({ x: rq.cx + lx * cs - ly * sn, y: rq.cy + lx * sn + ly * cs });
      b2.push({ x: rq.cx - lx * cs - ly * sn, y: rq.cy - lx * sn + ly * cs });
    }
    return [b1, b2];
  }

  if (rq.kind === 'parabola' && rq.focus && rq.directrix) {
    const d = rq.directrix;
    const distFD = d.a * rq.focus.x + d.b * rq.focus.y + d.c;
    const sign = distFD >= 0 ? 1 : -1;
    const nx = d.a * sign;
    const ny = d.b * sign;
    const pHalf = Math.abs(distFD) / 2;
    const vx = rq.focus.x - nx * pHalf;
    const vy = rq.focus.y - ny * pHalf;
    const tx = -ny;
    const ty = nx;
    const span = Math.max(8, Math.hypot(bounds.xMax - bounds.xMin, bounds.yMax - bounds.yMin));
    const run: Vec2[] = [];
    const N = 140;
    for (let i = 0; i <= N; i += 1) {
      const u = -span + (2 * span * i) / N;
      const v = (u * u) / (4 * pHalf);
      run.push({ x: vx + u * tx + v * nx, y: vy + u * ty + v * ny });
    }
    return [run];
  }

  // General 5-point conic: marching-squares zero-contour extraction over visible bounding box!
  const nx = 64;
  const ny = 64;
  const dx = (bounds.xMax - bounds.xMin) / nx;
  const dy = (bounds.yMax - bounds.yMin) / ny;
  const f = (x: number, y: number) => rq.A * x * x + rq.B * x * y + rq.C * y * y + rq.D * x + rq.E * y + rq.F;
  const segs: Vec2[][] = [];
  for (let i = 0; i < nx; i += 1) {
    const x0 = bounds.xMin + i * dx;
    const x1 = x0 + dx;
    for (let j = 0; j < ny; j += 1) {
      const y0 = bounds.yMin + j * dy;
      const y1 = y0 + dy;
      const v00 = f(x0, y0);
      const v10 = f(x1, y0);
      const v11 = f(x1, y1);
      const v01 = f(x0, y1);
      const crossings: Vec2[] = [];
      const interp = (a: Vec2, b: Vec2, va: number, vb: number) => {
        if ((va <= 0 && vb > 0) || (va > 0 && vb <= 0)) {
          const t = va / (va - vb);
          crossings.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
        }
      };
      interp({ x: x0, y: y0 }, { x: x1, y: y0 }, v00, v10);
      interp({ x: x1, y: y0 }, { x: x1, y: y1 }, v10, v11);
      interp({ x: x1, y: y1 }, { x: x0, y: y1 }, v11, v01);
      interp({ x: x0, y: y1 }, { x: x0, y: y0 }, v01, v00);
      if (crossings.length >= 2) {
        segs.push([crossings[0], crossings[1]]);
        if (crossings.length === 4) segs.push([crossings[2], crossings[3]]);
      }
    }
  }
  return segs;
}

/** Rasterizes our clean standalone SVG into a crisp PNG Blob at 1×, 2×, or 4× resolution */
export async function renderSceneToPngBlob(scene: DrawingScene, opts: ExportOptions): Promise<{
  blob: Blob;
  widthPx: number;
  heightPx: number;
}> {
  const { svg, widthPx, heightPx } = generateCleanSvgString(scene, opts);
  const scale = opts.scale || 2;
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Không thể dựng ảnh PNG từ hình vẽ.'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(widthPx * scale);
    canvas.height = Math.round(heightPx * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');
    if (opts.background === 'white') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, widthPx, heightPx);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Không thể xuất tệp PNG.'))),
        'image/png',
      );
    });
    return { blob, widthPx, heightPx };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
