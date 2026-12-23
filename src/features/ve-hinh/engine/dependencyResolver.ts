import type {
  DrawingScene,
  GeoObject,
  ResolvedAngle,
  ResolvedCircle,
  ResolvedConic,
  ResolvedLine,
  ResolvedPoint,
  ResolvedScene,
  TransformSpec,
  Vec2,
} from '../types';
import {
  bestFitLine,
  circumcircleOfThreePoints,
  commonTangentsOfCircles,
  diameterLineOfConic,
  dilatePointFrom,
  dist,
  distancePointToLine,
  EPS,
  excircleOppositeA,
  findFunctionExtrema,
  findFunctionRoots,
  incircleOfTriangle,
  intersectLineCircle,
  intersectLineConic,
  intersectLineWithFunction,
  intersectTwoCircles,
  intersectTwoFunctions,
  intersectTwoLines,
  invertPointOverCircle,
  lineFromTwoPoints,
  midpoint,
  pointOnCircleFromParam,
  pointOnLineFromParam,
  polarLineOfPointConic,
  polygonAreaAndPerimeter,
  reflectPointOverLine,
  reflectPointOverPoint,
  rotatePointAround,
  solveConicThroughFivePoints,
  tangentsFromPointToCircle,
} from './geometry2d';
import { formatVnNumber, safeEvalMath } from './mathParser';

function undefPoint(warning: string): ResolvedPoint {
  return { x: NaN, y: NaN, defined: false, warning };
}

function undefLine(subKind: ResolvedLine['subKind'], warning: string): ResolvedLine {
  return { a: 0, b: 0, c: 0, p1: { x: NaN, y: NaN }, p2: { x: NaN, y: NaN }, subKind, defined: false, warning };
}

function undefCircle(warning: string): ResolvedCircle {
  return { cx: NaN, cy: NaN, r: NaN, defined: false, warning };
}

function undefConic(warning: string): ResolvedConic {
  return { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, kind: 'general', defined: false, warning };
}

function applyTransformPoint(
  p: Vec2,
  tr: TransformSpec,
  resolved: ResolvedScene,
  sliders: Record<string, number>,
): Vec2 | null {
  switch (tr.kind) {
    case 'reflect_line': {
      const ln = resolved.lines[tr.lineId];
      if (!ln?.defined) return null;
      return reflectPointOverLine(p, ln);
    }
    case 'reflect_point': {
      const c = resolved.points[tr.centerId];
      if (!c?.defined) return null;
      return reflectPointOverPoint(p, c);
    }
    case 'reflect_circle': {
      const ci = resolved.circles[tr.circleId];
      if (!ci?.defined) return null;
      return invertPointOverCircle(p, ci);
    }
    case 'rotate': {
      const c = resolved.points[tr.centerId];
      const deg = safeEvalMath(tr.angleDegExpr, sliders);
      if (!c?.defined || !Number.isFinite(deg)) return null;
      return rotatePointAround(p, c, (deg * Math.PI) / 180);
    }
    case 'translate': {
      const v = resolved.lines[tr.vectorId];
      if (!v?.defined) return null;
      return { x: p.x + (v.p2.x - v.p1.x), y: p.y + (v.p2.y - v.p1.y) };
    }
    case 'dilate': {
      const c = resolved.points[tr.centerId];
      const k = safeEvalMath(tr.factorExpr, sliders);
      if (!c?.defined || !Number.isFinite(k)) return null;
      return dilatePointFrom(p, c, k);
    }
  }
}

export function resolveScene(
  scene: DrawingScene,
  visibleXRange: [number, number] = [-12, 12],
): ResolvedScene {
  const sliders: Record<string, number> = {};
  for (const obj of scene.objects) {
    if (obj.type === 'slider') {
      sliders[obj.name] = obj.value;
    }
  }

  const resolved: ResolvedScene = {
    points: {},
    lines: {},
    circles: {},
    conics: {},
    angles: {},
    polygonVertices: {},
    polylineVertices: {},
    loci: {},
    measurements: {},
    sliders,
    warnings: {},
  };

  const objMap = new Map<string, GeoObject>();
  for (const o of scene.objects) objMap.set(o.id, o);

  // Two passes guarantee forward references (e.g. a point on a circle created earlier/later) resolve cleanly
  for (let pass = 0; pass < 2; pass += 1) {
    for (const obj of scene.objects) {
      if (obj.type === 'point') {
        resolvePointObject(obj, objMap, resolved, sliders, visibleXRange);
      } else if (obj.type === 'line') {
        resolveLineObject(obj, objMap, resolved, sliders);
      } else if (obj.type === 'circle') {
        resolveCircleObject(obj, resolved, sliders);
      } else if (obj.type === 'conic') {
        resolveConicObject(obj, resolved, sliders);
      } else if (obj.type === 'polygon') {
        const pts: Vec2[] = [];
        let ok = obj.pointIds.length >= 3;
        for (const pid of obj.pointIds) {
          const rp = resolved.points[pid];
          if (!rp?.defined) {
            ok = false;
            break;
          }
          pts.push({ x: rp.x, y: rp.y });
        }
        if (ok) {
          const { area, perimeter } = polygonAreaAndPerimeter(pts);
          resolved.polygonVertices[obj.id] = { vertices: pts, area, perimeter, defined: true };
        } else {
          resolved.polygonVertices[obj.id] = {
            vertices: [],
            area: 0,
            perimeter: 0,
            defined: false,
            warning: 'Đa giác thiếu đỉnh hợp lệ.',
          };
        }
      } else if (obj.type === 'polyline') {
        const pts: Vec2[] = [];
        let ok = obj.pointIds.length >= 2;
        for (const pid of obj.pointIds) {
          const rp = resolved.points[pid];
          if (!rp?.defined) {
            ok = false;
            break;
          }
          pts.push({ x: rp.x, y: rp.y });
        }
        let len = 0;
        for (let i = 1; i < pts.length; i += 1) len += dist(pts[i - 1], pts[i]);
        resolved.polylineVertices[obj.id] = { vertices: pts, length: len, defined: ok };
      } else if (obj.type === 'angle') {
        const a = resolved.points[obj.p1];
        const v = resolved.points[obj.vertexId];
        const c = resolved.points[obj.p3];
        if (!a?.defined || !v?.defined || !c?.defined) {
          resolved.angles[obj.id] = {
            vertex: { x: NaN, y: NaN },
            a1: { x: NaN, y: NaN },
            a2: { x: NaN, y: NaN },
            startRad: 0,
            sweepRad: 0,
            degrees: NaN,
            radians: NaN,
            isRight: false,
            defined: false,
            warning: 'Thiếu điểm xác định góc.',
          };
        } else {
          const ang1 = Math.atan2(a.y - v.y, a.x - v.x);
          const ang2 = Math.atan2(c.y - v.y, c.x - v.x);
          let sweep = ang2 - ang1;
          while (sweep < 0) sweep += Math.PI * 2;
          if (!obj.reflex && sweep > Math.PI) {
            // Take interior smaller angle
            const startRad = ang2;
            const innerSweep = Math.PI * 2 - sweep;
            const deg = (innerSweep * 180) / Math.PI;
            resolved.angles[obj.id] = {
              vertex: v,
              a1: c,
              a2: a,
              startRad,
              sweepRad: innerSweep,
              degrees: deg,
              radians: innerSweep,
              isRight: Math.abs(deg - 90) < 0.25,
              defined: true,
            };
          } else {
            const deg = (sweep * 180) / Math.PI;
            resolved.angles[obj.id] = {
              vertex: v,
              a1: a,
              a2: c,
              startRad: ang1,
              sweepRad: sweep,
              degrees: deg,
              radians: sweep,
              isRight: Math.abs(deg - 90) < 0.25,
              defined: true,
            };
          }
        }
      }
    }
  }

  // Measurements pass
  for (const obj of scene.objects) {
    if (obj.type !== 'measurement') continue;
    if (obj.measureKind === 'distance') {
      if (obj.targetIds.length === 2) {
        const p1 = resolved.points[obj.targetIds[0]];
        const p2 = resolved.points[obj.targetIds[1]];
        const l2 = resolved.lines[obj.targetIds[1]];
        const l1 = resolved.lines[obj.targetIds[0]];
        if (p1?.defined && p2?.defined) {
          const d = dist(p1, p2);
          const n1 = objMap.get(obj.targetIds[0])?.name || '';
          const n2 = objMap.get(obj.targetIds[1])?.name || '';
          resolved.measurements[obj.id] = {
            label: `${n1}${n2} = ${formatVnNumber(d)}`,
            value: d,
            position: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 + 0.35 },
            defined: true,
          };
        } else if (p1?.defined && l2?.defined) {
          const d = distancePointToLine(p1, l2);
          resolved.measurements[obj.id] = {
            label: `d = ${formatVnNumber(d)}`,
            value: d,
            position: obj.position,
            defined: true,
          };
        } else if (l1?.defined && p2?.defined) {
          const d = distancePointToLine(p2, l1);
          resolved.measurements[obj.id] = {
            label: `d = ${formatVnNumber(d)}`,
            value: d,
            position: obj.position,
            defined: true,
          };
        } else {
          resolved.measurements[obj.id] = { label: 'Không xác định', value: null, position: obj.position, defined: false };
        }
      } else if (obj.targetIds.length === 1) {
        const tid = obj.targetIds[0];
        const ln = resolved.lines[tid];
        const ci = resolved.circles[tid];
        const po = resolved.polygonVertices[tid];
        const tObj = objMap.get(tid);
        if (ln?.defined && ln.length !== undefined) {
          resolved.measurements[obj.id] = {
            label: `${tObj?.name || 'd'} = ${formatVnNumber(ln.length)}`,
            value: ln.length,
            position: { x: (ln.p1.x + ln.p2.x) / 2, y: (ln.p1.y + ln.p2.y) / 2 + 0.35 },
            defined: true,
          };
        } else if (ci?.defined) {
          const circ = 2 * Math.PI * ci.r;
          resolved.measurements[obj.id] = {
            label: `Chu vi ${tObj?.name || ''} = ${formatVnNumber(circ)}`,
            value: circ,
            position: { x: ci.cx, y: ci.cy + ci.r + 0.45 },
            defined: true,
          };
        } else if (po?.defined) {
          const cx = po.vertices.reduce((s, p) => s + p.x, 0) / po.vertices.length;
          const cy = po.vertices.reduce((s, p) => s + p.y, 0) / po.vertices.length;
          resolved.measurements[obj.id] = {
            label: `Chu vi ${tObj?.name || ''} = ${formatVnNumber(po.perimeter)}`,
            value: po.perimeter,
            position: { x: cx, y: cy + 0.4 },
            defined: true,
          };
        } else {
          resolved.measurements[obj.id] = { label: 'Không xác định', value: null, position: obj.position, defined: false };
        }
      }
    } else if (obj.measureKind === 'area') {
      const tid = obj.targetIds[0];
      const po = resolved.polygonVertices[tid];
      const ci = resolved.circles[tid];
      const co = resolved.conics[tid];
      const tObj = objMap.get(tid);
      if (po?.defined) {
        const cx = po.vertices.reduce((s, p) => s + p.x, 0) / po.vertices.length;
        const cy = po.vertices.reduce((s, p) => s + p.y, 0) / po.vertices.length;
        resolved.measurements[obj.id] = {
          label: `Diện tích ${tObj?.name || ''} = ${formatVnNumber(po.area)}`,
          value: po.area,
          position: { x: cx, y: cy },
          defined: true,
        };
      } else if (ci?.defined) {
        const area = Math.PI * ci.r * ci.r;
        resolved.measurements[obj.id] = {
          label: `Diện tích ${tObj?.name || ''} = ${formatVnNumber(area)}`,
          value: area,
          position: { x: ci.cx, y: ci.cy },
          defined: true,
        };
      } else if (co?.defined && co.kind === 'ellipse' && co.rx && co.ry) {
        const area = Math.PI * co.rx * co.ry;
        resolved.measurements[obj.id] = {
          label: `Diện tích ${tObj?.name || ''} = ${formatVnNumber(area)}`,
          value: area,
          position: { x: co.cx ?? 0, y: co.cy ?? 0 },
          defined: true,
        };
      } else {
        resolved.measurements[obj.id] = { label: 'Không xác định', value: null, position: obj.position, defined: false };
      }
    } else if (obj.measureKind === 'slope') {
      const ln = resolved.lines[obj.targetIds[0]];
      if (ln?.defined) {
        const isVert = Math.abs(ln.b) < 1e-8;
        const slope = isVert ? Infinity : -ln.a / ln.b;
        const anchor = { x: (ln.p1.x + ln.p2.x) / 2, y: (ln.p1.y + ln.p2.y) / 2 };
        resolved.measurements[obj.id] = {
          label: isVert ? 'm = ∞' : `m = ${formatVnNumber(slope)}`,
          value: isVert ? null : slope,
          position: { x: anchor.x + 1.15, y: anchor.y + (Number.isFinite(slope) ? slope * 0.5 : 0.4) },
          slopeAnchor: anchor,
          defined: true,
        };
      } else {
        resolved.measurements[obj.id] = { label: 'Không xác định', value: null, position: obj.position, defined: false };
      }
    }
  }

  // Locus sampling pass (construct-08)
  for (const obj of scene.objects) {
    if (obj.type !== 'locus') continue;
    const driver = objMap.get(obj.driverId);
    const dep = objMap.get(obj.dependentPointId);
    if (!driver || !dep || dep.type !== 'point') {
      resolved.loci[obj.id] = { points: [], defined: false };
      continue;
    }
    const pts: Vec2[] = [];
    const N = Math.max(24, Math.min(180, obj.samples || 90));
    const driverIsSlider = driver.type === 'slider';
    const driverIsOnObj = driver.type === 'point' && driver.def.kind === 'on_object';
    if (!driverIsSlider && !driverIsOnObj) {
      resolved.loci[obj.id] = { points: [], defined: false };
      continue;
    }

    for (let i = 0; i <= N; i += 1) {
      const t = i / N;
      const clonedObjects = scene.objects.map((o) => {
        if (o.id !== driver.id) return o;
        if (o.type === 'slider') {
          return { ...o, value: o.min + t * (o.max - o.min) };
        }
        if (o.type === 'point' && o.def.kind === 'on_object') {
          const targetObj = objMap.get(o.def.targetId);
          let param = t;
          if (targetObj?.type === 'circle' || targetObj?.type === 'conic') {
            param = t * Math.PI * 2;
          } else if (targetObj?.type === 'function') {
            param = visibleXRange[0] + t * (visibleXRange[1] - visibleXRange[0]);
          } else if (targetObj?.type === 'line') {
            const rl = resolved.lines[targetObj.id];
            if (rl?.subKind === 'line') param = -4 + t * 8;
            else if (rl?.subKind === 'ray') param = t * 6;
            else param = t;
          }
          return { ...o, def: { ...o.def, param } };
        }
        return o;
      });
      // Resolve lightweight without nested locus recursion
      const subScene: DrawingScene = {
        ...scene,
        objects: clonedObjects.filter((o) => o.type !== 'locus'),
      };
      const subRes = resolveScene(subScene, visibleXRange);
      const rp = subRes.points[dep.id];
      if (rp?.defined) pts.push({ x: rp.x, y: rp.y });
    }
    resolved.loci[obj.id] = { points: pts, defined: pts.length >= 2 };
  }

  return resolved;
}

function resolvePointObject(
  obj: Extract<GeoObject, { type: 'point' }>,
  objMap: Map<string, GeoObject>,
  resolved: ResolvedScene,
  sliders: Record<string, number>,
  visibleXRange: [number, number],
) {
  const d = obj.def;
  let res: ResolvedPoint;

  switch (d.kind) {
    case 'free':
    case 'complex':
      res = { x: d.x, y: d.y, defined: Number.isFinite(d.x) && Number.isFinite(d.y) };
      break;

    case 'on_object': {
      const target = objMap.get(d.targetId);
      if (!target) {
        res = undefPoint('Đối tượng gắn điểm không còn tồn tại.');
      } else if (target.type === 'line') {
        const rl = resolved.lines[target.id];
        if (!rl?.defined) res = undefPoint('Đường mang điểm chưa xác định.');
        else {
          const p = pointOnLineFromParam(rl, d.param);
          res = { x: p.x, y: p.y, defined: true };
        }
      } else if (target.type === 'circle') {
        const rc = resolved.circles[target.id];
        if (!rc?.defined) res = undefPoint('Đường tròn mang điểm chưa xác định.');
        else {
          const p = pointOnCircleFromParam(rc, d.param);
          res = { x: p.x, y: p.y, defined: true };
        }
      } else if (target.type === 'conic') {
        const rq = resolved.conics[target.id];
        if (!rq?.defined || rq.cx === undefined || rq.cy === undefined || !rq.rx || !rq.ry) {
          res = undefPoint('Đường conic mang điểm chưa xác định.');
        } else {
          const rot = rq.rotationRad || 0;
          const lx = rq.rx * Math.cos(d.param);
          const ly = rq.ry * Math.sin(d.param);
          res = {
            x: rq.cx + lx * Math.cos(rot) - ly * Math.sin(rot),
            y: rq.cy + lx * Math.sin(rot) + ly * Math.cos(rot),
            defined: true,
          };
        }
      } else if (target.type === 'function') {
        const y = safeEvalMath(target.expression, { ...sliders, x: d.param });
        if (Number.isFinite(y)) res = { x: d.param, y, defined: true };
        else res = undefPoint('Hàm số không xác định tại điểm này.');
      } else if (target.type === 'polygon') {
        const poly = resolved.polygonVertices[target.id];
        if (!poly?.defined || poly.vertices.length < 2) res = undefPoint('Đa giác chưa xác định.');
        else {
          const n = poly.vertices.length;
          const raw = ((d.param % n) + n) % n;
          const idx = Math.floor(raw);
          const frac = raw - idx;
          const a = poly.vertices[idx];
          const b = poly.vertices[(idx + 1) % n];
          res = { x: a.x + frac * (b.x - a.x), y: a.y + frac * (b.y - a.y), defined: true };
        }
      } else {
        res = undefPoint('Không hỗ trợ gắn điểm lên đối tượng này.');
      }
      break;
    }

    case 'midpoint_points': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      if (!a?.defined || !b?.defined) res = undefPoint('Thiếu điểm đầu mút.');
      else {
        const m = midpoint(a, b);
        res = { x: m.x, y: m.y, defined: true };
      }
      break;
    }

    case 'midpoint_object': {
      const ln = resolved.lines[d.targetId];
      const ci = resolved.circles[d.targetId];
      const co = resolved.conics[d.targetId];
      const po = resolved.polygonVertices[d.targetId];
      if (ln?.defined && ln.subKind === 'segment') {
        const m = midpoint(ln.p1, ln.p2);
        res = { x: m.x, y: m.y, defined: true };
      } else if (ci?.defined) {
        res = { x: ci.cx, y: ci.cy, defined: true };
      } else if (co?.defined && co.cx !== undefined && co.cy !== undefined) {
        res = { x: co.cx, y: co.cy, defined: true };
      } else if (po?.defined && po.vertices.length > 0) {
        const cx = po.vertices.reduce((s, p) => s + p.x, 0) / po.vertices.length;
        const cy = po.vertices.reduce((s, p) => s + p.y, 0) / po.vertices.length;
        res = { x: cx, y: cy, defined: true };
      } else {
        res = undefPoint('Không xác định được trung điểm hoặc tâm.');
      }
      break;
    }

    case 'intersect': {
      const o1 = objMap.get(d.obj1);
      const o2 = objMap.get(d.obj2);
      if (!o1 || !o2) {
        res = undefPoint('Đối tượng giao nhau không còn tồn tại.');
        break;
      }
      let pts: Vec2[] = [];
      if (o1.type === 'line' && o2.type === 'line') {
        const l1 = resolved.lines[o1.id];
        const l2 = resolved.lines[o2.id];
        if (l1?.defined && l2?.defined) pts = intersectTwoLines(l1, l2);
      } else if (o1.type === 'line' && o2.type === 'circle') {
        const l1 = resolved.lines[o1.id];
        const c2 = resolved.circles[o2.id];
        if (l1?.defined && c2?.defined) pts = intersectLineCircle(l1, c2);
      } else if (o1.type === 'circle' && o2.type === 'line') {
        const l2 = resolved.lines[o2.id];
        const c1 = resolved.circles[o1.id];
        if (l2?.defined && c1?.defined) pts = intersectLineCircle(l2, c1);
      } else if (o1.type === 'circle' && o2.type === 'circle') {
        const c1 = resolved.circles[o1.id];
        const c2 = resolved.circles[o2.id];
        if (c1?.defined && c2?.defined) pts = intersectTwoCircles(c1, c2);
      } else if (o1.type === 'line' && o2.type === 'conic') {
        const l1 = resolved.lines[o1.id];
        const q2 = resolved.conics[o2.id];
        if (l1?.defined && q2?.defined) pts = intersectLineConic(l1, q2);
      } else if (o1.type === 'conic' && o2.type === 'line') {
        const l2 = resolved.lines[o2.id];
        const q1 = resolved.conics[o1.id];
        if (l2?.defined && q1?.defined) pts = intersectLineConic(l2, q1);
      } else if (o1.type === 'line' && o2.type === 'function') {
        const l1 = resolved.lines[o1.id];
        if (l1?.defined) pts = intersectLineWithFunction(l1, o2.expression, sliders, visibleXRange[0], visibleXRange[1]);
      } else if (o1.type === 'function' && o2.type === 'line') {
        const l2 = resolved.lines[o2.id];
        if (l2?.defined) pts = intersectLineWithFunction(l2, o1.expression, sliders, visibleXRange[0], visibleXRange[1]);
      } else if (o1.type === 'function' && o2.type === 'function') {
        pts = intersectTwoFunctions(o1.expression, o2.expression, sliders, visibleXRange[0], visibleXRange[1]);
      }
      if (pts[d.index]) {
        res = { x: pts[d.index].x, y: pts[d.index].y, defined: true };
      } else {
        res = undefPoint('Hai đối tượng hiện không có giao điểm này.');
      }
      break;
    }

    case 'segment_length_end': {
      const s = resolved.points[d.startId];
      const len = safeEvalMath(d.lengthExpr, sliders);
      if (!s?.defined || !Number.isFinite(len) || len <= 0) {
        res = undefPoint('Độ dài đoạn thẳng phải lớn hơn 0.');
      } else {
        res = {
          x: s.x + len * Math.cos(d.angleRad),
          y: s.y + len * Math.sin(d.angleRad),
          defined: true,
        };
      }
      break;
    }

    case 'vector_from_point_end': {
      const s = resolved.points[d.startId];
      const v = resolved.lines[d.vectorId];
      if (!s?.defined || !v?.defined) res = undefPoint('Thiếu điểm gốc hoặc vectơ mẫu.');
      else res = { x: s.x + (v.p2.x - v.p1.x), y: s.y + (v.p2.y - v.p1.y), defined: true };
      break;
    }

    case 'angle_given_end': {
      const a = resolved.points[d.legId];
      const v = resolved.points[d.vertexId];
      const deg = safeEvalMath(d.angleDegExpr, sliders);
      if (!a?.defined || !v?.defined || !Number.isFinite(deg)) res = undefPoint('Không xác định góc.');
      else {
        const rad = ((d.ccw ? 1 : -1) * deg * Math.PI) / 180;
        const p = rotatePointAround(a, v, rad);
        res = { x: p.x, y: p.y, defined: true };
      }
      break;
    }

    case 'root': {
      const fn = objMap.get(d.funcId);
      if (!fn || fn.type !== 'function') {
        res = undefPoint('Hàm số không còn tồn tại.');
      } else {
        const roots = findFunctionRoots(fn.expression, sliders, visibleXRange[0], visibleXRange[1]);
        if (roots[d.index]) res = { x: roots[d.index].x, y: 0, defined: true };
        else res = undefPoint('Không tìm thấy nghiệm tương ứng trong vùng hiển thị.');
      }
      break;
    }

    case 'extremum': {
      const fn = objMap.get(d.funcId);
      if (!fn || fn.type !== 'function') {
        res = undefPoint('Hàm số không còn tồn tại.');
      } else {
        const exs = findFunctionExtrema(fn.expression, sliders, visibleXRange[0], visibleXRange[1]);
        if (exs[d.index]) res = { x: exs[d.index].x, y: exs[d.index].y, defined: true };
        else res = undefPoint('Không tìm thấy cực trị tương ứng trong vùng hiển thị.');
      }
      break;
    }

    case 'reflect_line':
    case 'reflect_point':
    case 'reflect_circle':
    case 'rotate':
    case 'translate':
    case 'dilate': {
      const src = resolved.points[d.sourceId];
      if (!src?.defined) {
        res = undefPoint('Điểm gốc chưa xác định.');
      } else {
        const tr: TransformSpec =
          d.kind === 'reflect_line'
            ? { kind: 'reflect_line', lineId: d.lineId }
            : d.kind === 'reflect_point'
              ? { kind: 'reflect_point', centerId: d.centerId }
              : d.kind === 'reflect_circle'
                ? { kind: 'reflect_circle', circleId: d.circleId }
                : d.kind === 'rotate'
                  ? { kind: 'rotate', centerId: d.centerId, angleDegExpr: d.angleDegExpr }
                  : d.kind === 'translate'
                    ? { kind: 'translate', vectorId: d.vectorId }
                    : { kind: 'dilate', centerId: d.centerId, factorExpr: d.factorExpr };
        const p = applyTransformPoint(src, tr, resolved, sliders);
        res = p ? { x: p.x, y: p.y, defined: true } : undefPoint('Phép biến hình không xác định.');
      }
      break;
    }

    case 'regular_poly_vertex': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      if (!a?.defined || !b?.defined || d.sides < 3) {
        res = undefPoint('Thiếu hai đỉnh cơ sở của đa giác đều.');
      } else {
        const stepAngle = (2 * Math.PI) / d.sides;
        let cur = { x: b.x, y: b.y };
        let prev = { x: a.x, y: a.y };
        for (let k = 2; k <= d.index; k += 1) {
          const vx = cur.x - prev.x;
          const vy = cur.y - prev.y;
          const nx = cur.x + vx * Math.cos(stepAngle) - vy * Math.sin(stepAngle);
          const ny = cur.y + vx * Math.sin(stepAngle) + vy * Math.cos(stepAngle);
          prev = cur;
          cur = { x: nx, y: ny };
        }
        res = { x: cur.x, y: cur.y, defined: true };
      }
      break;
    }

    case 'parallelogram_vertex': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const c = resolved.points[d.p3];
      if (!a?.defined || !b?.defined || !c?.defined) res = undefPoint('Thiếu 3 đỉnh hình bình hành.');
      else res = { x: a.x + c.x - b.x, y: a.y + c.y - b.y, defined: true };
      break;
    }

    case 'square_vertex': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      if (!a?.defined || !b?.defined) res = undefPoint('Thiếu cạnh cơ sở hình vuông.');
      else {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        // 90° CCW perpendicular (-dy, dx)
        if (d.index === 2) res = { x: b.x - dy, y: b.y + dx, defined: true };
        else res = { x: a.x - dy, y: a.y + dx, defined: true };
      }
      break;
    }

    case 'rect_vertex': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const hp = resolved.points[d.heightPointId];
      if (!a?.defined || !b?.defined || !hp?.defined) res = undefPoint('Thiếu đỉnh xác định hình chữ nhật.');
      else {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < EPS) {
          res = undefPoint('Hai đỉnh đáy trùng nhau.');
        } else {
          const nx = -dy / len;
          const ny = dx / len;
          const hSigned = (hp.x - a.x) * nx + (hp.y - a.y) * ny;
          if (d.index === 2) res = { x: b.x + nx * hSigned, y: b.y + ny * hSigned, defined: true };
          else res = { x: a.x + nx * hSigned, y: a.y + ny * hSigned, defined: true };
        }
      }
      break;
    }

    case 'rhombus_vertex': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      if (!a?.defined || !b?.defined) res = undefPoint('Thiếu cạnh cơ sở hình thoi.');
      else {
        const rad = (d.angleDeg * Math.PI) / 180;
        const ad = rotatePointAround(b, a, rad);
        if (d.index === 3) res = { x: ad.x, y: ad.y, defined: true };
        else res = { x: b.x + (ad.x - a.x), y: b.y + (ad.y - a.y), defined: true };
      }
      break;
    }

    case 'trapezoid_vertex': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const tp = resolved.points[d.topPointId];
      if (!a?.defined || !b?.defined || !tp?.defined) res = undefPoint('Thiếu điểm xác định hình thang.');
      else {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < EPS) {
          res = undefPoint('Hai điểm đáy trùng nhau.');
        } else {
          const ux = dx / len;
          const uy = dy / len;
          const nx = -uy;
          const ny = ux;
          const hSigned = (tp.x - a.x) * nx + (tp.y - a.y) * ny;
          const topLen = len * Math.max(0.2, Math.min(1.6, d.ratio));
          if (d.mode === 'isosceles') {
            const inset = (len - topLen) / 2;
            const D = { x: a.x + ux * inset + nx * hSigned, y: a.y + uy * inset + ny * hSigned };
            const C = { x: D.x + ux * topLen, y: D.y + uy * topLen };
            res = d.index === 2 ? { ...C, defined: true } : { ...D, defined: true };
          } else if (d.mode === 'right') {
            const D = { x: a.x + nx * hSigned, y: a.y + ny * hSigned };
            const C = { x: D.x + ux * topLen, y: D.y + uy * topLen };
            res = d.index === 2 ? { ...C, defined: true } : { ...D, defined: true };
          } else {
            const D = { x: tp.x, y: tp.y };
            const C = { x: D.x + ux * topLen, y: D.y + uy * topLen };
            res = d.index === 2 ? { ...C, defined: true } : { ...D, defined: true };
          }
        }
      }
      break;
    }

    case 'circumcenter': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const c = resolved.points[d.p3];
      if (!a?.defined || !b?.defined || !c?.defined) res = undefPoint('Thiếu 3 đỉnh tam giác.');
      else {
        const cc = circumcircleOfThreePoints(a, b, c);
        res = cc
          ? { x: cc.cx, y: cc.cy, defined: true }
          : undefPoint('Ba điểm thẳng hàng — không có tâm ngoại tiếp.');
      }
      break;
    }

    case 'incenter': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const c = resolved.points[d.p3];
      if (!a?.defined || !b?.defined || !c?.defined) res = undefPoint('Thiếu 3 đỉnh tam giác.');
      else {
        const ic = incircleOfTriangle(a, b, c);
        res = ic
          ? { x: ic.cx, y: ic.cy, defined: true }
          : undefPoint('Ba điểm thẳng hàng — không có tâm nội tiếp.');
      }
      break;
    }

    case 'excenter': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const c = resolved.points[d.p3];
      if (!a?.defined || !b?.defined || !c?.defined) res = undefPoint('Thiếu 3 đỉnh tam giác.');
      else {
        const ec = excircleOppositeA(a, b, c);
        res = ec
          ? { x: ec.cx, y: ec.cy, defined: true }
          : undefPoint('Ba điểm thẳng hàng — không có tâm bàng tiếp.');
      }
      break;
    }

    case 'rigid_poly_vertex': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      if (!a?.defined || !b?.defined) res = undefPoint('Thiếu 2 đỉnh điều khiển đa giác cứng.');
      else {
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        res = {
          x: a.x + d.localDx * Math.cos(ang) - d.localDy * Math.sin(ang),
          y: a.y + d.localDx * Math.sin(ang) + d.localDy * Math.cos(ang),
          defined: true,
        };
      }
      break;
    }

    case 'vector_poly_vertex': {
      const anchor = resolved.points[d.anchorId];
      if (!anchor?.defined) res = undefPoint('Thiếu đỉnh gốc đa giác vectơ.');
      else res = { x: anchor.x + d.offsetDx, y: anchor.y + d.offsetDy, defined: true };
      break;
    }
  }

  resolved.points[obj.id] = res;
  if (!res.defined && res.warning) resolved.warnings[obj.id] = res.warning;
}

function resolveLineObject(
  obj: Extract<GeoObject, { type: 'line' }>,
  objMap: Map<string, GeoObject>,
  resolved: ResolvedScene,
  sliders: Record<string, number>,
) {
  const d = obj.def;
  let res: ResolvedLine;

  switch (d.kind) {
    case 'two_points': {
      const p1 = resolved.points[d.p1];
      const p2 = resolved.points[d.p2];
      if (!p1?.defined || !p2?.defined) {
        res = undefLine(d.subKind, 'Thiếu điểm xác định đường.');
      } else {
        const ln = lineFromTwoPoints(p1, p2);
        if (!ln) {
          res = undefLine(d.subKind, 'Hai điểm trùng nhau — không xác định được đường.');
        } else {
          const length = dist(p1, p2);
          const slope = Math.abs(ln.b) < 1e-8 ? Infinity : -ln.a / ln.b;
          res = { ...ln, p1, p2, subKind: d.subKind, length, slope, defined: true };
        }
      }
      break;
    }

    case 'perpendicular': {
      const p = resolved.points[d.pointId];
      const ref = resolved.lines[d.refId];
      if (!p?.defined || !ref?.defined) {
        res = undefLine('line', 'Thiếu điểm hoặc đường chuẩn vuông góc.');
      } else {
        // Perpendicular to (a, b) has normal (-b, a)
        const a = -ref.b;
        const b = ref.a;
        const c = -(a * p.x + b * p.y);
        res = {
          a,
          b,
          c,
          p1: p,
          p2: { x: p.x + ref.a, y: p.y + ref.b },
          subKind: 'line',
          slope: Math.abs(b) < 1e-8 ? Infinity : -a / b,
          defined: true,
        };
      }
      break;
    }

    case 'parallel': {
      const p = resolved.points[d.pointId];
      const ref = resolved.lines[d.refId];
      if (!p?.defined || !ref?.defined) {
        res = undefLine('line', 'Thiếu điểm hoặc đường song song mẫu.');
      } else {
        const a = ref.a;
        const b = ref.b;
        const c = -(a * p.x + b * p.y);
        res = {
          a,
          b,
          c,
          p1: p,
          p2: { x: p.x - ref.b, y: p.y + ref.a },
          subKind: 'line',
          slope: Math.abs(b) < 1e-8 ? Infinity : -a / b,
          defined: true,
        };
      }
      break;
    }

    case 'perp_bisector': {
      let a: Vec2 | undefined;
      let b: Vec2 | undefined;
      if (d.segId && resolved.lines[d.segId]?.defined) {
        a = resolved.lines[d.segId].p1;
        b = resolved.lines[d.segId].p2;
      } else {
        const pa = resolved.points[d.p1];
        const pb = resolved.points[d.p2];
        if (pa?.defined && pb?.defined) {
          a = pa;
          b = pb;
        }
      }
      if (!a || !b || dist(a, b) < EPS) {
        res = undefLine('line', 'Hai điểm trùng nhau — không có đường trung trực.');
      } else {
        const m = midpoint(a, b);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        const la = dx / len;
        const lb = dy / len;
        const lc = -(la * m.x + lb * m.y);
        res = {
          a: la,
          b: lb,
          c: lc,
          p1: m,
          p2: { x: m.x - lb, y: m.y + la },
          subKind: 'line',
          slope: Math.abs(lb) < 1e-8 ? Infinity : -la / lb,
          defined: true,
        };
      }
      break;
    }

    case 'angle_bisector_3pt': {
      const a = resolved.points[d.p1];
      const v = resolved.points[d.vertexId];
      const c = resolved.points[d.p3];
      if (!a?.defined || !v?.defined || !c?.defined) {
        res = undefLine('line', 'Thiếu 3 điểm xác định đường phân giác.');
      } else {
        const da = dist(v, a);
        const dc = dist(v, c);
        if (da < EPS || dc < EPS) {
          res = undefLine('line', 'Các điểm trùng đỉnh góc.');
        } else {
          const ux = (a.x - v.x) / da + (c.x - v.x) / dc;
          const uy = (a.y - v.y) / da + (c.y - v.y) / dc;
          const ul = Math.hypot(ux, uy);
          const dir = ul < 1e-6 ? { x: -(a.y - v.y) / da, y: (a.x - v.x) / da } : { x: ux / ul, y: uy / ul };
          const p2 = { x: v.x + dir.x, y: v.y + dir.y };
          const ln = lineFromTwoPoints(v, p2)!;
          res = { ...ln, p1: v, p2, subKind: 'line', slope: Math.abs(ln.b) < 1e-8 ? Infinity : -ln.a / ln.b, defined: true };
        }
      }
      break;
    }

    case 'angle_bisector_2ln': {
      const l1 = resolved.lines[d.l1];
      const l2 = resolved.lines[d.l2];
      if (!l1?.defined || !l2?.defined) {
        res = undefLine('line', 'Thiếu 2 đường thẳng.');
      } else {
        const sgn = d.index === 0 ? 1 : -1;
        const a = l1.a + sgn * l2.a;
        const b = l1.b + sgn * l2.b;
        const c = l1.c + sgn * l2.c;
        const norm = Math.hypot(a, b);
        if (norm < 1e-7) {
          res = undefLine('line', 'Hai đường song song hoặc trùng nhau.');
        } else {
          const na = a / norm;
          const nb = b / norm;
          const nc = c / norm;
          const p1 = { x: -na * nc, y: -nb * nc };
          const p2 = { x: p1.x - nb, y: p1.y + na };
          res = { a: na, b: nb, c: nc, p1, p2, subKind: 'line', slope: Math.abs(nb) < 1e-8 ? Infinity : -na / nb, defined: true };
        }
      }
      break;
    }

    case 'tangent_point_curve': {
      const p = resolved.points[d.pointId];
      const target = objMap.get(d.targetId);
      if (!p?.defined || !target) {
        res = undefLine('line', 'Thiếu điểm hoặc đường cong để dựng tiếp tuyến.');
      } else if (target.type === 'circle') {
        const ci = resolved.circles[target.id];
        if (!ci?.defined) {
          res = undefLine('line', 'Đường tròn chưa xác định.');
        } else {
          const tgs = tangentsFromPointToCircle(p, ci);
          const tg = tgs[d.index];
          if (!tg) {
            res = undefLine('line', 'Điểm nằm trong đường tròn — không có tiếp tuyến.');
          } else {
            const p2 = dist(p, tg.touch) > 1e-4 ? tg.touch : { x: p.x - tg.b, y: p.y + tg.a };
            res = { a: tg.a, b: tg.b, c: tg.c, p1: p, p2, subKind: 'line', defined: true };
          }
        }
      } else if (target.type === 'function') {
        const x0 = p.x;
        const y0 = safeEvalMath(target.expression, { ...sliders, x: x0 });
        const h = 1e-5;
        const f1 = safeEvalMath(target.expression, { ...sliders, x: x0 + h });
        const f2 = safeEvalMath(target.expression, { ...sliders, x: x0 - h });
        const m = (f1 - f2) / (2 * h);
        if (!Number.isFinite(y0) || !Number.isFinite(m) || d.index > 0) {
          res = undefLine('line', 'Không xác định tiếp tuyến của đồ thị tại điểm này.');
        } else {
          const p1 = { x: x0, y: y0 };
          const p2 = { x: x0 + 1, y: y0 + m };
          const ln = lineFromTwoPoints(p1, p2)!;
          res = { ...ln, p1, p2, subKind: 'line', slope: m, defined: true };
        }
      } else {
        res = undefLine('line', 'Chưa xác định được tiếp tuyến.');
      }
      break;
    }

    case 'common_tangent': {
      const c1 = resolved.circles[d.c1];
      const c2 = resolved.circles[d.c2];
      if (!c1?.defined || !c2?.defined) {
        res = undefLine('line', 'Thiếu hai đường tròn.');
      } else {
        const tgs = commonTangentsOfCircles(c1, c2, d.tangentType);
        const tg = tgs[d.index];
        if (!tg) res = undefLine('line', 'Không tồn tại tiếp tuyến chung này với vị trí hiện tại.');
        else res = { a: tg.a, b: tg.b, c: tg.c, p1: tg.p1, p2: tg.p2, subKind: 'line', defined: true };
      }
      break;
    }

    case 'polar_or_diameter': {
      const refObj = objMap.get(d.refId);
      const conicObj = objMap.get(d.conicId);
      let conicEq: ResolvedConic | null = null;
      if (conicObj?.type === 'circle') {
        const ci = resolved.circles[conicObj.id];
        if (ci?.defined) {
          conicEq = {
            A: 1, B: 0, C: 1,
            D: -2 * ci.cx, E: -2 * ci.cy, F: ci.cx * ci.cx + ci.cy * ci.cy - ci.r * ci.r,
            kind: 'ellipse', defined: true,
          };
        }
      } else if (conicObj?.type === 'conic') {
        const co = resolved.conics[conicObj.id];
        if (co?.defined) conicEq = co;
      }

      if (!refObj || !conicEq) {
        res = undefLine('line', 'Thiếu đối tượng để dựng đường đối cực / đường kính.');
      } else if (refObj.type === 'point') {
        const p = resolved.points[refObj.id];
        const ln = p?.defined ? polarLineOfPointConic(p, conicEq) : null;
        if (!ln) res = undefLine('line', 'Không xác định đường đối cực (điểm trùng tâm).');
        else {
          const p1 = { x: -ln.a * ln.c, y: -ln.b * ln.c };
          res = { ...ln, p1, p2: { x: p1.x - ln.b, y: p1.y + ln.a }, subKind: 'line', defined: true };
        }
      } else if (refObj.type === 'line') {
        const rl = resolved.lines[refObj.id];
        const ln = rl?.defined ? diameterLineOfConic({ x: -rl.b, y: rl.a }, conicEq) : null;
        if (!ln) res = undefLine('line', 'Không xác định đường kính liên hợp.');
        else {
          const p1 = { x: -ln.a * ln.c, y: -ln.b * ln.c };
          res = { ...ln, p1, p2: { x: p1.x - ln.b, y: p1.y + ln.a }, subKind: 'line', defined: true };
        }
      } else {
        res = undefLine('line', 'Cần chọn điểm hoặc đường thẳng với đường tròn/conic.');
      }
      break;
    }

    case 'best_fit': {
      const pts = d.pointIds.map((pid) => resolved.points[pid]).filter((p): p is ResolvedPoint => Boolean(p?.defined));
      const bf = bestFitLine(pts);
      if (!bf) res = undefLine('line', 'Cần ít nhất 2 điểm hợp lệ cho đường hồi quy.');
      else res = { ...bf, subKind: 'line', slope: Math.abs(bf.b) < 1e-8 ? Infinity : -bf.a / bf.b, defined: true };
      break;
    }

    case 'implicit': {
      const norm = Math.hypot(d.a, d.b);
      if (norm < EPS) res = undefLine('line', 'Phương trình đường thẳng không hợp lệ.');
      else {
        const a = d.a / norm;
        const b = d.b / norm;
        const c = d.c / norm;
        const p1 = { x: -a * c, y: -b * c };
        res = { a, b, c, p1, p2: { x: p1.x - b, y: p1.y + a }, subKind: 'line', slope: Math.abs(b) < 1e-8 ? Infinity : -a / b, defined: true };
      }
      break;
    }

    case 'transformed': {
      const src = resolved.lines[d.sourceId];
      if (!src?.defined) {
        res = undefLine('line', 'Đường gốc chưa xác định.');
      } else {
        const q1 = applyTransformPoint(src.p1, d.transform, resolved, sliders);
        const q2 = applyTransformPoint(src.p2, d.transform, resolved, sliders);
        if (!q1 || !q2) res = undefLine(src.subKind, 'Phép biến hình đường không xác định.');
        else {
          const ln = lineFromTwoPoints(q1, q2);
          if (!ln) res = undefLine(src.subKind, 'Ảnh đường bị suy biến.');
          else res = { ...ln, p1: q1, p2: q2, subKind: src.subKind, length: dist(q1, q2), defined: true };
        }
      }
      break;
    }
  }

  resolved.lines[obj.id] = res;
  if (!res.defined && res.warning) resolved.warnings[obj.id] = res.warning;
}

function resolveCircleObject(
  obj: Extract<GeoObject, { type: 'circle' }>,
  resolved: ResolvedScene,
  sliders: Record<string, number>,
) {
  const d = obj.def;
  let res: ResolvedCircle;

  switch (d.kind) {
    case 'center_point': {
      const c = resolved.points[d.centerId];
      const p = resolved.points[d.throughId];
      if (!c?.defined || !p?.defined) res = undefCircle('Thiếu tâm hoặc điểm trên đường tròn.');
      else {
        const r = dist(c, p);
        res = r > EPS ? { cx: c.x, cy: c.y, r, defined: true } : undefCircle('Tâm và điểm trùng nhau (R = 0).');
      }
      break;
    }

    case 'center_radius': {
      const c = resolved.points[d.centerId];
      const r = safeEvalMath(d.radiusExpr, sliders);
      if (!c?.defined) res = undefCircle('Thiếu tâm đường tròn.');
      else if (!Number.isFinite(r) || r <= 0) res = undefCircle('Bán kính phải là số dương (R > 0).');
      else res = { cx: c.x, cy: c.y, r, defined: true };
      break;
    }

    case 'compass': {
      const c = resolved.points[d.centerId];
      let r = NaN;
      if (d.refSegId && resolved.lines[d.refSegId]?.defined) {
        r = resolved.lines[d.refSegId].length ?? NaN;
      } else {
        const a = resolved.points[d.p1];
        const b = resolved.points[d.p2];
        if (a?.defined && b?.defined) r = dist(a, b);
      }
      if (!c?.defined || !Number.isFinite(r) || r <= EPS) res = undefCircle('Bán kính compa không hợp lệ.');
      else res = { cx: c.x, cy: c.y, r, defined: true };
      break;
    }

    case 'three_points': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const c = resolved.points[d.p3];
      if (!a?.defined || !b?.defined || !c?.defined) res = undefCircle('Thiếu 3 điểm.');
      else {
        const cc = circumcircleOfThreePoints(a, b, c);
        res = cc
          ? { cx: cc.cx, cy: cc.cy, r: cc.r, defined: true }
          : undefCircle('Ba điểm thẳng hàng hoặc trùng nhau — không xác định được đường tròn.');
      }
      break;
    }

    case 'semicircle': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      if (!a?.defined || !b?.defined || dist(a, b) < EPS) {
        res = undefCircle('Hai đầu đường kính trùng nhau.');
      } else {
        const m = midpoint(a, b);
        const r = dist(a, b) / 2;
        const startAngle = Math.atan2(a.y - m.y, a.x - m.x);
        const endAngle = startAngle + Math.PI;
        res = { cx: m.x, cy: m.y, r, startAngle, endAngle, ccw: true, isArc: true, defined: true };
      }
      break;
    }

    case 'arc_center': {
      const o = resolved.points[d.centerId];
      const a = resolved.points[d.startId];
      const b = resolved.points[d.endId];
      if (!o?.defined || !a?.defined || !b?.defined) {
        res = undefCircle('Thiếu tâm hoặc hai điểm xác định cung.');
      } else {
        const r = dist(o, a);
        if (r < EPS || dist(o, b) < EPS) {
          res = undefCircle('Điểm trùng tâm đường tròn.');
        } else {
          res = {
            cx: o.x,
            cy: o.y,
            r,
            startAngle: Math.atan2(a.y - o.y, a.x - o.x),
            endAngle: Math.atan2(b.y - o.y, b.x - o.x),
            ccw: true,
            isArc: !d.sector,
            isSector: Boolean(d.sector),
            defined: true,
          };
        }
      }
      break;
    }

    case 'arc_three_points': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const c = resolved.points[d.p3];
      if (!a?.defined || !b?.defined || !c?.defined) {
        res = undefCircle('Thiếu 3 điểm xác định cung.');
      } else {
        const cc = circumcircleOfThreePoints(a, b, c);
        if (!cc) {
          res = undefCircle('Ba điểm thẳng hàng — không tạo được cung tròn.');
        } else {
          const angA = Math.atan2(a.y - cc.cy, a.x - cc.cx);
          const angB = Math.atan2(b.y - cc.cy, b.x - cc.cx);
          const angC = Math.atan2(c.y - cc.cy, c.x - cc.cx);
          const normAngle = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
          const dAB = normAngle(angB - angA);
          const dAC = normAngle(angC - angA);
          const ccw = dAB < dAC;
          res = {
            cx: cc.cx,
            cy: cc.cy,
            r: cc.r,
            startAngle: angA,
            endAngle: angC,
            ccw,
            isArc: !d.sector,
            isSector: Boolean(d.sector),
            defined: true,
          };
        }
      }
      break;
    }

    case 'incircle': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const c = resolved.points[d.p3];
      const ic = a?.defined && b?.defined && c?.defined ? incircleOfTriangle(a, b, c) : null;
      res = ic ? { ...ic, defined: true } : undefCircle('Ba điểm thẳng hàng — không có đường tròn nội tiếp.');
      break;
    }

    case 'excircle': {
      const a = resolved.points[d.p1];
      const b = resolved.points[d.p2];
      const c = resolved.points[d.p3];
      const ec = a?.defined && b?.defined && c?.defined ? excircleOppositeA(a, b, c) : null;
      res = ec ? { ...ec, defined: true } : undefCircle('Ba điểm thẳng hàng — không có đường tròn bàng tiếp.');
      break;
    }

    case 'transformed': {
      const src = resolved.circles[d.sourceId];
      if (!src?.defined) {
        res = undefCircle('Đường tròn gốc chưa xác định.');
      } else if (d.transform.kind === 'reflect_circle') {
        // Circle inversion of a circle (sample 3 points on circle)
        const p1 = applyTransformPoint({ x: src.cx + src.r, y: src.cy }, d.transform, resolved, sliders);
        const p2 = applyTransformPoint({ x: src.cx, y: src.cy + src.r }, d.transform, resolved, sliders);
        const p3 = applyTransformPoint({ x: src.cx - src.r, y: src.cy }, d.transform, resolved, sliders);
        const cc = p1 && p2 && p3 ? circumcircleOfThreePoints(p1, p2, p3) : null;
        res = cc ? { ...cc, defined: true } : undefCircle('Ảnh nghịch đảo là đường thẳng hoặc không xác định.');
      } else {
        const nc = applyTransformPoint({ x: src.cx, y: src.cy }, d.transform, resolved, sliders);
        const np = applyTransformPoint({ x: src.cx + src.r, y: src.cy }, d.transform, resolved, sliders);
        if (!nc || !np) res = undefCircle('Phép biến hình đường tròn không xác định.');
        else res = { cx: nc.x, cy: nc.y, r: dist(nc, np), defined: true };
      }
      break;
    }
  }

  resolved.circles[obj.id] = res;
  if (!res.defined && res.warning) resolved.warnings[obj.id] = res.warning;
}

function resolveConicObject(
  obj: Extract<GeoObject, { type: 'conic' }>,
  resolved: ResolvedScene,
  sliders: Record<string, number>,
) {
  const d = obj.def;
  let res: ResolvedConic;

  switch (d.kind) {
    case 'ellipse_foci': {
      const f1 = resolved.points[d.f1];
      const f2 = resolved.points[d.f2];
      const p = resolved.points[d.throughId];
      if (!f1?.defined || !f2?.defined || !p?.defined) {
        res = undefConic('Thiếu hai tiêu điểm hoặc điểm trên elip.');
      } else {
        const c = dist(f1, f2) / 2;
        const a = (dist(p, f1) + dist(p, f2)) / 2;
        if (a <= c + 1e-5) {
          res = undefConic('Tổng khoảng cách tới hai tiêu điểm phải lớn hơn tiêu cự F1F2.');
        } else {
          const b = Math.sqrt(a * a - c * c);
          const cx = (f1.x + f2.x) / 2;
          const cy = (f1.y + f2.y) / 2;
          const rot = Math.atan2(f2.y - f1.y, f2.x - f1.x);
          const eq = rotatedEllipseGeneralEq(cx, cy, a, b, rot);
          res = { ...eq, kind: 'ellipse', cx, cy, rx: a, ry: b, rotationRad: rot, halfOnly: d.halfOnly, arcOnly: d.arcOnly, defined: true };
        }
      }
      break;
    }

    case 'ellipse_axes': {
      const c = resolved.points[d.centerId];
      const px = resolved.points[d.rxHandleId];
      const py = resolved.points[d.ryHandleId];
      if (!c?.defined || !px?.defined || !py?.defined) {
        res = undefConic('Thiếu tâm hoặc điểm xác định bán trục elip.');
      } else {
        let rx = Math.max(Math.abs(px.x - c.x), dist(c, px));
        let ry = Math.max(Math.abs(py.y - c.y), dist(c, py));
        if (d.vertical && ry < rx) {
          const tmp = rx;
          rx = ry;
          ry = tmp;
        }
        if (rx < EPS || ry < EPS) {
          res = undefConic('Bán trục elip phải lớn hơn 0.');
        } else {
          const eq = rotatedEllipseGeneralEq(c.x, c.y, rx, ry, 0);
          res = {
            ...eq,
            kind: 'ellipse',
            cx: c.x,
            cy: c.y,
            rx,
            ry,
            rotationRad: 0,
            halfOnly: d.halfOnly,
            arcOnly: d.arcOnly,
            startDeg: d.startDeg ?? (d.vertical ? -90 : 0),
            endDeg: d.endDeg ?? (d.vertical ? 90 : 180),
            defined: true,
          };
        }
      }
      break;
    }

    case 'hyperbola_foci': {
      const f1 = resolved.points[d.f1];
      const f2 = resolved.points[d.f2];
      const p = resolved.points[d.throughId];
      if (!f1?.defined || !f2?.defined || !p?.defined) {
        res = undefConic('Thiếu hai tiêu điểm hoặc điểm trên hypebol.');
      } else {
        const c = dist(f1, f2) / 2;
        const a = Math.abs(dist(p, f1) - dist(p, f2)) / 2;
        if (a <= 1e-5 || a >= c - 1e-5) {
          res = undefConic('Hiệu khoảng cách |PF1 − PF2| phải lớn hơn 0 và nhỏ hơn F1F2.');
        } else {
          const b = Math.sqrt(c * c - a * a);
          const cx = (f1.x + f2.x) / 2;
          const cy = (f1.y + f2.y) / 2;
          const rot = Math.atan2(f2.y - f1.y, f2.x - f1.x);
          const cs = Math.cos(rot);
          const sn = Math.sin(rot);
          const A = (cs * cs) / (a * a) - (sn * sn) / (b * b);
          const B = 2 * cs * sn * (1 / (a * a) + 1 / (b * b));
          const C = (sn * sn) / (a * a) - (cs * cs) / (b * b);
          const D = -2 * A * cx - B * cy;
          const E = -B * cx - 2 * C * cy;
          const F = A * cx * cx + B * cx * cy + C * cy * cy - 1;
          res = { A, B, C, D, E, F, kind: 'hyperbola', cx, cy, rx: a, ry: b, rotationRad: rot, defined: true };
        }
      }
      break;
    }

    case 'parabola': {
      const f = resolved.points[d.focusId];
      const dir = resolved.lines[d.directrixId];
      if (!f?.defined || !dir?.defined) {
        res = undefConic('Thiếu tiêu điểm hoặc đường chuẩn của parabol.');
      } else {
        const dd = distancePointToLine(f, dir);
        if (dd < 1e-5) {
          res = undefConic('Tiêu điểm nằm trên đường chuẩn — parabol suy biến.');
        } else {
          // (x - fx)^2 + (y - fy)^2 = (ax + by + c)^2  (with a^2+b^2=1)
          const A = 1 - dir.a * dir.a;
          const B = -2 * dir.a * dir.b;
          const C = 1 - dir.b * dir.b;
          const D = -2 * f.x - 2 * dir.a * dir.c;
          const E = -2 * f.y - 2 * dir.b * dir.c;
          const F = f.x * f.x + f.y * f.y - dir.c * dir.c;
          res = {
            A, B, C, D, E, F,
            kind: 'parabola',
            focus: { x: f.x, y: f.y },
            directrix: { a: dir.a, b: dir.b, c: dir.c },
            defined: true,
          };
        }
      }
      break;
    }

    case 'five_points': {
      const pts = d.pIds.map((pid) => resolved.points[pid]);
      if (pts.some((p) => !p?.defined)) {
        res = undefConic('Thiếu đủ 5 điểm phân biệt.');
      } else {
        const solved = solveConicThroughFivePoints(pts.map((p) => ({ x: p.x, y: p.y })));
        res = solved || undefConic('5 điểm không xác định duy nhất một đường conic.');
      }
      break;
    }

    case 'transformed': {
      const src = resolved.conics[d.sourceId];
      if (!src?.defined || src.cx === undefined || src.cy === undefined || !src.rx || !src.ry) {
        res = undefConic('Conic gốc chưa xác định.');
      } else {
        const nc = applyTransformPoint({ x: src.cx, y: src.cy }, d.transform, resolved, sliders);
        const rot = src.rotationRad || 0;
        const pA = applyTransformPoint(
          { x: src.cx + src.rx * Math.cos(rot), y: src.cy + src.rx * Math.sin(rot) },
          d.transform,
          resolved,
          sliders,
        );
        const pB = applyTransformPoint(
          { x: src.cx - src.ry * Math.sin(rot), y: src.cy + src.ry * Math.cos(rot) },
          d.transform,
          resolved,
          sliders,
        );
        if (!nc || !pA || !pB) res = undefConic('Không biến hình được conic.');
        else {
          const nrx = dist(nc, pA);
          const nry = dist(nc, pB);
          const nrot = Math.atan2(pA.y - nc.y, pA.x - nc.x);
          const eq = rotatedEllipseGeneralEq(nc.x, nc.y, nrx, nry, nrot);
          res = { ...eq, kind: src.kind, cx: nc.x, cy: nc.y, rx: nrx, ry: nry, rotationRad: nrot, defined: true };
        }
      }
      break;
    }
  }

  resolved.conics[obj.id] = res;
  if (!res.defined && res.warning) resolved.warnings[obj.id] = res.warning;
}

function rotatedEllipseGeneralEq(cx: number, cy: number, a: number, b: number, rot: number) {
  const cs = Math.cos(rot);
  const sn = Math.sin(rot);
  const A = (cs * cs) / (a * a) + (sn * sn) / (b * b);
  const B = 2 * cs * sn * (1 / (a * a) - 1 / (b * b));
  const C = (sn * sn) / (a * a) + (cs * cs) / (b * b);
  const D = -2 * A * cx - B * cy;
  const E = -B * cx - 2 * C * cy;
  const F = A * cx * cx + B * cx * cy + C * cy * cy - 1;
  return { A, B, C, D, E, F };
}

/** Collect direct parent IDs referenced by any GeoObject (used for deletion dependency warnings!) */
export function getDirectParentIds(obj: GeoObject): string[] {
  const ids: string[] = [];
  if (obj.type === 'point') {
    const d = obj.def;
    if ('targetId' in d && d.targetId) ids.push(d.targetId);
    if ('p1' in d && d.p1) ids.push(d.p1);
    if ('p2' in d && d.p2) ids.push(d.p2);
    if ('p3' in d && d.p3) ids.push(d.p3);
    if ('obj1' in d) ids.push(d.obj1, d.obj2);
    if ('startId' in d) ids.push(d.startId);
    if ('vectorId' in d) ids.push(d.vectorId);
    if ('legId' in d) ids.push(d.legId, d.vertexId);
    if ('funcId' in d) ids.push(d.funcId);
    if ('sourceId' in d) ids.push(d.sourceId);
    if ('lineId' in d) ids.push(d.lineId);
    if ('centerId' in d) ids.push(d.centerId);
    if ('circleId' in d) ids.push(d.circleId);
    if ('heightPointId' in d) ids.push(d.heightPointId);
    if ('topPointId' in d) ids.push(d.topPointId);
    if ('anchorId' in d) ids.push(d.anchorId);
  } else if (obj.type === 'line') {
    const d = obj.def;
    if ('p1' in d && d.p1) ids.push(d.p1);
    if ('p2' in d && d.p2) ids.push(d.p2);
    if ('p3' in d && d.p3) ids.push(d.p3);
    if ('pointId' in d) ids.push(d.pointId);
    if ('refId' in d) ids.push(d.refId);
    if ('segId' in d && d.segId) ids.push(d.segId);
    if ('vertexId' in d) ids.push(d.vertexId);
    if ('l1' in d) ids.push(d.l1, d.l2);
    if ('targetId' in d) ids.push(d.targetId);
    if ('c1' in d) ids.push(d.c1, d.c2);
    if ('conicId' in d) ids.push(d.conicId);
    if ('pointIds' in d) ids.push(...d.pointIds);
    if ('sourceId' in d) ids.push(d.sourceId);
  } else if (obj.type === 'polygon' || obj.type === 'polyline') {
    ids.push(...obj.pointIds);
  } else if (obj.type === 'circle') {
    const d = obj.def;
    if ('centerId' in d) ids.push(d.centerId);
    if ('throughId' in d) ids.push(d.throughId);
    if ('p1' in d) ids.push(d.p1, d.p2);
    if ('p3' in d) ids.push(d.p3);
    if ('refSegId' in d && d.refSegId) ids.push(d.refSegId);
    if ('startId' in d) ids.push(d.startId, d.endId);
    if ('sourceId' in d) ids.push(d.sourceId);
  } else if (obj.type === 'conic') {
    const d = obj.def;
    if ('f1' in d) ids.push(d.f1, d.f2, d.throughId);
    if ('centerId' in d) ids.push(d.centerId, d.rxHandleId, d.ryHandleId);
    if ('focusId' in d) ids.push(d.focusId, d.directrixId);
    if ('pIds' in d) ids.push(...d.pIds);
    if ('sourceId' in d) ids.push(d.sourceId);
  } else if (obj.type === 'angle') {
    ids.push(obj.p1, obj.vertexId, obj.p3);
  } else if (obj.type === 'measurement') {
    ids.push(...obj.targetIds);
  } else if (obj.type === 'locus') {
    ids.push(obj.dependentPointId, obj.driverId);
  } else if (obj.type === 'oxy_annotation') {
    if (obj.pointId) ids.push(obj.pointId);
    if (obj.funcId) ids.push(obj.funcId);
    if (obj.func2Id) ids.push(obj.func2Id);
    if (obj.polygonId) ids.push(obj.polygonId);
  } else if (obj.type === 'diagram_edge') {
    ids.push(obj.fromNodeId, obj.toNodeId);
  }
  return ids;
}

/** Recursively find all dependent objects that would be affected if `rootId` is deleted */
export function findDependentObjects(objects: GeoObject[], rootId: string): GeoObject[] {
  const affected = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const obj of objects) {
      if (affected.has(obj.id)) continue;
      const parents = getDirectParentIds(obj);
      if (parents.some((p) => affected.has(p))) {
        affected.add(obj.id);
        changed = true;
      }
    }
  }
  affected.delete(rootId);
  return objects.filter((o) => affected.has(o.id));
}

export function generateNextName(objects: GeoObject[], prefixType: 'point' | 'lower' | 'func' | 'slider' | 'angle' | 'solid' | 'node' | 'other'): string {
  const used = new Set(objects.map((o) => o.name));
  const pickFrom = (alphabet: string[]) => {
    for (const ch of alphabet) if (!used.has(ch)) return ch;
    for (let idx = 1; idx < 200; idx += 1) {
      for (const ch of alphabet) {
        const cand = `${ch}_${idx}`;
        if (!used.has(cand)) return cand;
      }
    }
    return `O_${Date.now().toString(36).slice(-3)}`;
  };

  if (prefixType === 'point') return pickFrom('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
  if (prefixType === 'func') return pickFrom(['f', 'g', 'h', 'p', 'q', 'r', 's', 't']);
  if (prefixType === 'slider') return pickFrom(['a', 'b', 'c', 'm', 'k', 'n', 't']);
  if (prefixType === 'angle') return pickFrom(['α', 'β', 'γ', 'δ', 'φ', 'θ']);
  if (prefixType === 'solid') return pickFrom(['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8']);
  if (prefixType === 'node') return pickFrom(['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8', 'N9', 'N10']);
  return pickFrom(['d', 'a', 'b', 'c', 'e', 'f', 'g', 'h', 'k', 'l', 'm', 'n', 'p', 'q', 'u', 'v', 'w']);
}

export function makeGeoId(prefix = 'geo'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}
