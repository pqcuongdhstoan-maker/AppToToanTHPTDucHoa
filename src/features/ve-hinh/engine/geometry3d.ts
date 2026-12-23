import type { GeoObject, LineStyleKind, SolidKind, Vec2, Vec3 } from '../types';

export type Solid3DObject = Extract<GeoObject, { type: 'solid3d' }>;

export interface ProjectedVertex {
  key: string;
  label: string;
  pos3d: Vec3;
  pos2d: Vec2;
  depth: number;
}

export interface ProjectedEdge {
  id: string;
  fromKey: string;
  toKey: string;
  p1: Vec2;
  p2: Vec2;
  hidden: boolean;
  lineStyle: LineStyleKind;
  isAuxiliary?: boolean;
}

export interface ProjectedCurve {
  points: Vec2[];
  hidden: boolean;
  lineStyle: LineStyleKind;
  closed?: boolean;
}

export interface ProjectedRightAngle {
  pts: [Vec2, Vec2, Vec2]; // corner polyline from arm1 -> corner -> arm2
}

export interface ProjectedSolid3D {
  vertices: ProjectedVertex[];
  vertexMap: Record<string, ProjectedVertex>;
  edges: ProjectedEdge[];
  curves: ProjectedCurve[];
  rightAngles: ProjectedRightAngle[];
  boundingBox: { minX: number; maxX: number; minY: number; maxY: number };
}

function projectPoint3D(
  p: Vec3,
  center: Vec2,
  scale: number,
  yawDeg: number,
  pitchDeg: number,
): { pos2d: Vec2; depth: number; viewVec: Vec3 } {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  // Rotate around Z (vertical axis = z), then tilt by pitch around X
  const x1 = p.x * cy - p.y * sy;
  const y1 = p.x * sy + p.y * cy;
  const z1 = p.z;

  const x2 = x1;
  const y2 = y1 * sp + z1 * cp; // screen vertical
  const depth = y1 * cp - z1 * sp; // larger depth = closer to viewer (wait: let's define +depth = toward viewer)
  // Camera direction in world coords: viewer sits at (sin(yaw)*cos(pitch), -cos(yaw)*cos(pitch), sin(pitch))
  // Wait: let's compute clean orthographic camera basis:
  // Right vector R = (cos(yaw), sin(yaw), 0)
  // Forward (toward viewer) F = (sin(yaw)*cos(pitch), -cos(yaw)*cos(pitch), sin(pitch))
  // Up vector U = (-sin(yaw)*sin(pitch), cos(yaw)*sin(pitch), cos(pitch))
  const rx = cy;
  const ry = sy;
  const rz = 0;

  const fx = sy * cp;
  const fy = -cy * cp;
  const fz = sp;

  const ux = -sy * sp;
  const uy = cy * sp;
  const uz = cp;

  const px = p.x * rx + p.y * ry + p.z * rz;
  const py = p.x * ux + p.y * uy + p.z * uz;
  const pz = p.x * fx + p.y * fy + p.z * fz;

  void x2;
  void y2;
  void depth;

  return {
    pos2d: {
      x: center.x + px * scale,
      y: center.y + py * scale,
    },
    depth: pz,
    viewVec: { x: fx, y: fy, z: fz },
  };
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function norm3(a: Vec3): Vec3 {
  const l = Math.hypot(a.x, a.y, a.z);
  return l < 1e-9 ? { x: 0, y: 0, z: 0 } : { x: a.x / l, y: a.y / l, z: a.z / l };
}

function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale3(a: Vec3, k: number): Vec3 {
  return { x: a.x * k, y: a.y * k, z: a.z * k };
}

export function getDefaultSolidConfig(kind: SolidKind, center: Vec2): Omit<Solid3DObject, 'id' | 'name' | 'visible' | 'zIndex' | 'labelOffset' | 'style'> {
  const base = {
    type: 'solid3d' as const,
    solidKind: kind,
    center,
    scale: 1,
    yawDeg: 28,
    pitchDeg: 22,
    height: 3.4,
    radius: 1.6,
    baseWidth: 3.4,
    baseDepth: 2.4,
    slantX: 0,
    slantY: 0,
    altitudeAtVertex0: false,
    hiddenEdgeMode: 'dashed' as const,
    vertexNames: {} as Record<string, string>,
    edgeDashOverrides: {} as Record<string, LineStyleKind>,
    extraEdges: [] as Array<{ from: string; to: string; lineStyle: LineStyleKind }>,
    rightAngles: [] as Array<{ a: string; vertex: string; b: string }>,
  };

  if (kind === 'chop_bh') {
    return {
      ...base,
      slantX: 0.9,
      altitudeAtVertex0: true, // SA ⊥ (ABCD) by default as requested in test case 04!
      vertexNames: { S: 'S', A: 'A', B: 'B', C: 'C', D: 'D' },
      rightAngles: [
        { a: 'S', vertex: 'A', b: 'B' },
        { a: 'S', vertex: 'A', b: 'D' },
      ],
    };
  }
  if (kind === 'chop_tu_giac') {
    return {
      ...base,
      vertexNames: { S: 'S', A: 'A', B: 'B', C: 'C', D: 'D' },
    };
  }
  if (kind === 'chop_tam_giac') {
    return {
      ...base,
      vertexNames: { S: 'S', A: 'A', B: 'B', C: 'C' },
    };
  }
  if (kind === 'hinh_hop' || kind === 'lang_tru_tu_giac') {
    return {
      ...base,
      height: 2.8,
      vertexNames: {
        A: 'A', B: 'B', C: 'C', D: 'D',
        A1: "A'", B1: "B'", C1: "C'", D1: "D'",
      },
    };
  }
  if (kind === 'lang_tru_tam_giac') {
    return {
      ...base,
      height: 3.0,
      vertexNames: { A: 'A', B: 'B', C: 'C', A1: "A'", B1: "B'", C1: "C'" },
    };
  }
  if (kind === 'hinh_non') {
    return {
      ...base,
      height: 3.4,
      radius: 1.7,
      vertexNames: { S: 'S', O: 'O', A: 'A' },
      rightAngles: [{ a: 'S', vertex: 'O', b: 'A' }],
    };
  }
  if (kind === 'hinh_tru') {
    return {
      ...base,
      height: 3.2,
      radius: 1.5,
      vertexNames: { O: 'O', O1: "O'", A: 'A' },
      rightAngles: [{ a: 'O1', vertex: 'O', b: 'A' }],
    };
  }
  if (kind === 'hinh_tru_nghieng') {
    return {
      ...base,
      height: 3.2,
      radius: 1.4,
      slantX: 0.85,
      vertexNames: { O: 'O', O1: "O'" },
    };
  }
  if (kind === 'hinh_tru_xien') {
    return {
      ...base,
      height: 3.2,
      radius: 1.4,
      slantX: 1.15,
      slantY: 0.3,
      vertexNames: { O: 'O', O1: "O'" },
    };
  }
  // hinh_cau
  return {
    ...base,
    radius: 2.0,
    vertexNames: { O: 'O' },
  };
}

/**
 * Generates exact 3D mesh or parametric curved surface and projects it into 2D
 * with automatic back-face visibility -> dashed hidden edges vs solid visible edges.
 */
export function projectSolid3D(solid: Solid3DObject): ProjectedSolid3D {
  const vertsRaw: Array<{ key: string; pos: Vec3 }> = [];
  const faces: string[][] = []; // outward-facing vertex cycles
  const curves: ProjectedCurve[] = [];
  const auxEdges: Array<{ from: string; to: string; lineStyle?: LineStyleKind }> = [];

  const w = solid.baseWidth;
  const d = solid.baseDepth;
  const h = solid.height;
  const r = solid.radius;
  const sx = solid.slantX;
  const sy = solid.slantY;

  const hw = w / 2;
  const hd = d / 2;

  const kind = solid.solidKind;

  if (kind === 'chop_tu_giac' || kind === 'chop_bh') {
    const shear = kind === 'chop_bh' ? (sx || 0.85) : 0;
    const A: Vec3 = { x: -hw - shear * 0.5, y: -hd, z: 0 };
    const B: Vec3 = { x: hw - shear * 0.5, y: -hd, z: 0 };
    const C: Vec3 = { x: hw + shear * 0.5, y: hd, z: 0 };
    const D: Vec3 = { x: -hw + shear * 0.5, y: hd, z: 0 };
    const S: Vec3 = solid.altitudeAtVertex0
      ? { x: A.x, y: A.y, z: h }
      : { x: 0.15 * hw, y: 0.1 * hd, z: h };

    vertsRaw.push(
      { key: 'S', pos: S },
      { key: 'A', pos: A },
      { key: 'B', pos: B },
      { key: 'C', pos: C },
      { key: 'D', pos: D },
    );
    // Outward CCW faces (base normal points -Z, side normals point outward)
    faces.push(
      ['A', 'D', 'C', 'B'],
      ['S', 'A', 'B'],
      ['S', 'B', 'C'],
      ['S', 'C', 'D'],
      ['S', 'D', 'A'],
    );
  } else if (kind === 'chop_tam_giac') {
    const A: Vec3 = { x: -hw, y: -hd * 0.65, z: 0 };
    const B: Vec3 = { x: hw, y: -hd * 0.65, z: 0 };
    const C: Vec3 = { x: -0.15 * hw, y: hd, z: 0 };
    const S: Vec3 = solid.altitudeAtVertex0
      ? { x: A.x, y: A.y, z: h }
      : { x: 0, y: 0.05 * hd, z: h };
    vertsRaw.push(
      { key: 'S', pos: S },
      { key: 'A', pos: A },
      { key: 'B', pos: B },
      { key: 'C', pos: C },
    );
    faces.push(
      ['A', 'C', 'B'],
      ['S', 'A', 'B'],
      ['S', 'B', 'C'],
      ['S', 'C', 'A'],
    );
  } else if (kind === 'hinh_hop' || kind === 'lang_tru_tu_giac') {
    const shX = sx;
    const shY = sy;
    const A: Vec3 = { x: -hw, y: -hd, z: 0 };
    const B: Vec3 = { x: hw, y: -hd, z: 0 };
    const C: Vec3 = { x: hw, y: hd, z: 0 };
    const D: Vec3 = { x: -hw, y: hd, z: 0 };
    const A1: Vec3 = { x: A.x + shX, y: A.y + shY, z: h };
    const B1: Vec3 = { x: B.x + shX, y: B.y + shY, z: h };
    const C1: Vec3 = { x: C.x + shX, y: C.y + shY, z: h };
    const D1: Vec3 = { x: D.x + shX, y: D.y + shY, z: h };

    vertsRaw.push(
      { key: 'A', pos: A }, { key: 'B', pos: B }, { key: 'C', pos: C }, { key: 'D', pos: D },
      { key: 'A1', pos: A1 }, { key: 'B1', pos: B1 }, { key: 'C1', pos: C1 }, { key: 'D1', pos: D1 },
    );
    faces.push(
      ['A', 'D', 'C', 'B'],
      ['A1', 'B1', 'C1', 'D1'],
      ['A', 'B', 'B1', 'A1'],
      ['B', 'C', 'C1', 'B1'],
      ['C', 'D', 'D1', 'C1'],
      ['D', 'A', 'A1', 'D1'],
    );
  } else if (kind === 'lang_tru_tam_giac') {
    const A: Vec3 = { x: -hw, y: -hd * 0.65, z: 0 };
    const B: Vec3 = { x: hw, y: -hd * 0.65, z: 0 };
    const C: Vec3 = { x: -0.1 * hw, y: hd, z: 0 };
    const A1: Vec3 = { x: A.x + sx, y: A.y + sy, z: h };
    const B1: Vec3 = { x: B.x + sx, y: B.y + sy, z: h };
    const C1: Vec3 = { x: C.x + sx, y: C.y + sy, z: h };
    vertsRaw.push(
      { key: 'A', pos: A }, { key: 'B', pos: B }, { key: 'C', pos: C },
      { key: 'A1', pos: A1 }, { key: 'B1', pos: B1 }, { key: 'C1', pos: C1 },
    );
    faces.push(
      ['A', 'C', 'B'],
      ['A1', 'B1', 'C1'],
      ['A', 'B', 'B1', 'A1'],
      ['B', 'C', 'C1', 'B1'],
      ['C', 'A', 'A1', 'C1'],
    );
  }

  // Project polyhedral vertices & compute camera view vector
  const probe = projectPoint3D({ x: 0, y: 0, z: 0 }, solid.center, solid.scale, solid.yawDeg, solid.pitchDeg);
  const viewVec = probe.viewVec;

  // Curved solids: Cone, Cylinder, Tilted Cylinder, Oblique Cylinder, Sphere
  const addProjectedCircle = (
    center3: Vec3,
    axisU: Vec3,
    axisV: Vec3,
    rad: number,
    splitFrontBack: boolean,
    alwaysVisible = false,
  ) => {
    const N = 72;
    const pts: Array<{ p2: Vec2; depth: number; p3: Vec3 }> = [];
    for (let i = 0; i <= N; i += 1) {
      const th = (i / N) * Math.PI * 2;
      const p3 = add3(center3, add3(scale3(axisU, rad * Math.cos(th)), scale3(axisV, rad * Math.sin(th))));
      const pr = projectPoint3D(p3, solid.center, solid.scale, solid.yawDeg, solid.pitchDeg);
      pts.push({ p2: pr.pos2d, depth: pr.depth, p3 });
    }
    if (!splitFrontBack || alwaysVisible) {
      curves.push({
        points: pts.map((x) => x.p2),
        hidden: false,
        lineStyle: solid.style.lineStyle,
        closed: true,
      });
      return pts;
    }

    const centerDepth = projectPoint3D(center3, solid.center, solid.scale, solid.yawDeg, solid.pitchDeg).depth;
    // Split into contiguous front (depth >= centerDepth) and back (depth < centerDepth) runs
    let run: Vec2[] = [];
    let runHidden = pts[0].depth < centerDepth;
    for (let i = 0; i < pts.length; i += 1) {
      const isBack = pts[i].depth < centerDepth;
      if (i > 0 && isBack !== runHidden) {
        run.push(pts[i].p2);
        curves.push({
          points: run,
          hidden: runHidden,
          lineStyle: runHidden ? (solid.hiddenEdgeMode === 'solid' ? 'solid' : 'dashed') : solid.style.lineStyle,
        });
        run = [pts[i].p2];
        runHidden = isBack;
      } else {
        run.push(pts[i].p2);
      }
    }
    if (run.length >= 2) {
      curves.push({
        points: run,
        hidden: runHidden,
        lineStyle: runHidden ? (solid.hiddenEdgeMode === 'solid' ? 'solid' : 'dashed') : solid.style.lineStyle,
      });
    }
    return pts;
  };

  if (kind === 'hinh_non') {
    const O: Vec3 = { x: 0, y: 0, z: 0 };
    const S: Vec3 = { x: 0, y: 0, z: h };
    const ring = addProjectedCircle(O, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, r, true, viewVec.z < 0);
    // Find leftmost and rightmost projected points on base circle for exact silhouette generators
    let minI = 0;
    let maxI = 0;
    for (let i = 1; i < ring.length; i += 1) {
      if (ring[i].p2.x < ring[minI].p2.x) minI = i;
      if (ring[i].p2.x > ring[maxI].p2.x) maxI = i;
    }
    vertsRaw.push(
      { key: 'S', pos: S },
      { key: 'O', pos: O },
      { key: 'A', pos: ring[maxI].p3 },
      { key: '_L', pos: ring[minI].p3 },
    );
    auxEdges.push(
      { from: 'S', to: 'A', lineStyle: 'solid' },
      { from: 'S', to: '_L', lineStyle: 'solid' },
      { from: 'S', to: 'O', lineStyle: 'dashed' },
      { from: 'O', to: 'A', lineStyle: 'dashed' },
    );
  } else if (kind === 'hinh_tru' || kind === 'hinh_tru_nghieng' || kind === 'hinh_tru_xien') {
    const O: Vec3 = { x: 0, y: 0, z: 0 };
    const O1: Vec3 = kind === 'hinh_tru' ? { x: 0, y: 0, z: h } : { x: sx || 0.95, y: sy, z: h };

    let uVec: Vec3 = { x: 1, y: 0, z: 0 };
    let vVec: Vec3 = { x: 0, y: 1, z: 0 };
    if (kind === 'hinh_tru_nghieng') {
      // Bases perpendicular to tilted axis OO1
      const ax = norm3(sub3(O1, O));
      uVec = norm3(cross3({ x: 0, y: 1, z: 0 }, ax));
      if (Math.hypot(uVec.x, uVec.y, uVec.z) < 0.1) uVec = { x: 1, y: 0, z: 0 };
      vVec = norm3(cross3(ax, uVec));
    }

    const botVisibleAll = dot3(viewVec, { x: 0, y: 0, z: -1 }) > 0.05;
    const topVisibleAll = dot3(viewVec, { x: 0, y: 0, z: 1 }) >= -0.05;
    const botRing = addProjectedCircle(O, uVec, vVec, r, !botVisibleAll, botVisibleAll);
    const topRing = addProjectedCircle(O1, uVec, vVec, r, !topVisibleAll, topVisibleAll);

    // Find extreme silhouette tangency indices along axis perpendicular in screen 2D
    const pO = projectPoint3D(O, solid.center, solid.scale, solid.yawDeg, solid.pitchDeg).pos2d;
    const pO1 = projectPoint3D(O1, solid.center, solid.scale, solid.yawDeg, solid.pitchDeg).pos2d;
    const ax2 = { x: pO1.x - pO.x, y: pO1.y - pO.y };
    const al = Math.hypot(ax2.x, ax2.y) || 1;
    const perp2 = { x: -ax2.y / al, y: ax2.x / al };

    let minI = 0;
    let maxI = 0;
    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = 0; i < botRing.length; i += 1) {
      const proj = (botRing[i].p2.x - pO.x) * perp2.x + (botRing[i].p2.y - pO.y) * perp2.y;
      if (proj < minP) { minP = proj; minI = i; }
      if (proj > maxP) { maxP = proj; maxI = i; }
    }

    vertsRaw.push(
      { key: 'O', pos: O },
      { key: 'O1', pos: O1 },
      { key: 'A', pos: botRing[maxI].p3 },
      { key: '_B1', pos: topRing[maxI].p3 },
      { key: '_L0', pos: botRing[minI].p3 },
      { key: '_L1', pos: topRing[minI].p3 },
    );
    auxEdges.push(
      { from: 'A', to: '_B1', lineStyle: 'solid' },
      { from: '_L0', to: '_L1', lineStyle: 'solid' },
      { from: 'O', to: 'O1', lineStyle: 'dashed' },
      { from: 'O', to: 'A', lineStyle: 'dashed' },
    );
  } else if (kind === 'hinh_cau') {
    const O: Vec3 = { x: 0, y: 0, z: 0 };
    vertsRaw.push({ key: 'O', pos: O });
    // Outer silhouette circle in screen plane
    const N = 72;
    const outerPts: Vec2[] = [];
    for (let i = 0; i <= N; i += 1) {
      const th = (i / N) * Math.PI * 2;
      outerPts.push({
        x: solid.center.x + r * solid.scale * Math.cos(th),
        y: solid.center.y + r * solid.scale * Math.sin(th),
      });
    }
    curves.push({ points: outerPts, hidden: false, lineStyle: solid.style.lineStyle, closed: true });
    // Equator ellipse split front/back
    addProjectedCircle(O, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, r, true, false);
  }

  // Project all vertices
  const vertices: ProjectedVertex[] = [];
  const vertexMap: Record<string, ProjectedVertex> = {};
  for (const v of vertsRaw) {
    const pr = projectPoint3D(v.pos, solid.center, solid.scale, solid.yawDeg, solid.pitchDeg);
    const label = v.key.startsWith('_') ? '' : (solid.vertexNames[v.key] ?? v.key);
    const pv: ProjectedVertex = {
      key: v.key,
      label,
      pos3d: v.pos,
      pos2d: pr.pos2d,
      depth: pr.depth,
    };
    vertices.push(pv);
    vertexMap[v.key] = pv;
  }

  // Classify polyhedral edges by adjacent face front-facing status
  const edgeFaceVis = new Map<string, { from: string; to: string; anyFront: boolean }>();
  for (const face of faces) {
    if (face.length < 3) continue;
    const p0 = vertexMap[face[0]]?.pos3d;
    const p1 = vertexMap[face[1]]?.pos3d;
    const p2 = vertexMap[face[2]]?.pos3d;
    if (!p0 || !p1 || !p2) continue;
    const normal = cross3(sub3(p1, p0), sub3(p2, p0));
    const frontFacing = dot3(normal, viewVec) > 1e-6;
    for (let i = 0; i < face.length; i += 1) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      const eKey = a < b ? `${a}-${b}` : `${b}-${a}`;
      const existing = edgeFaceVis.get(eKey);
      if (existing) {
        existing.anyFront = existing.anyFront || frontFacing;
      } else {
        edgeFaceVis.set(eKey, { from: a, to: b, anyFront: frontFacing });
      }
    }
  }

  const edges: ProjectedEdge[] = [];
  for (const [eKey, info] of edgeFaceVis.entries()) {
    const va = vertexMap[info.from];
    const vb = vertexMap[info.to];
    if (!va || !vb) continue;
    const hidden = !info.anyFront;
    const override = solid.edgeDashOverrides[eKey];
    let lineStyle: LineStyleKind = override ?? (hidden ? (solid.hiddenEdgeMode === 'solid' ? 'solid' : 'dashed') : solid.style.lineStyle);
    if (!override && hidden && solid.hiddenEdgeMode === 'hidden') {
      continue;
    }
    edges.push({
      id: eKey,
      fromKey: info.from,
      toKey: info.to,
      p1: va.pos2d,
      p2: vb.pos2d,
      hidden,
      lineStyle,
    });
  }

  // Auxiliary edges (axes / generators / custom diagonals added via NetDut)
  for (const ae of auxEdges) {
    const va = vertexMap[ae.from];
    const vb = vertexMap[ae.to];
    if (!va || !vb) continue;
    const eKey = ae.from < ae.to ? `${ae.from}-${ae.to}` : `${ae.to}-${ae.from}`;
    const override = solid.edgeDashOverrides[eKey];
    const isDashed = (override ?? ae.lineStyle ?? 'dashed') === 'dashed';
    edges.push({
      id: eKey,
      fromKey: ae.from,
      toKey: ae.to,
      p1: va.pos2d,
      p2: vb.pos2d,
      hidden: isDashed,
      lineStyle: override ?? ae.lineStyle ?? 'dashed',
      isAuxiliary: true,
    });
  }

  for (const ex of solid.extraEdges || []) {
    const va = vertexMap[ex.from];
    const vb = vertexMap[ex.to];
    if (!va || !vb) continue;
    const eKey = ex.from < ex.to ? `${ex.from}-${ex.to}` : `${ex.to}-${ex.from}`;
    edges.push({
      id: `extra_${eKey}`,
      fromKey: ex.from,
      toKey: ex.to,
      p1: va.pos2d,
      p2: vb.pos2d,
      hidden: ex.lineStyle === 'dashed',
      lineStyle: solid.edgeDashOverrides[`extra_${eKey}`] ?? ex.lineStyle,
      isAuxiliary: true,
    });
  }

  // 3D perspective right-angle symbols (GocV)
  const rightAngles: ProjectedRightAngle[] = [];
  for (const ra of solid.rightAngles || []) {
    const va = vertexMap[ra.a];
    const vv = vertexMap[ra.vertex];
    const vb = vertexMap[ra.b];
    if (!va || !vv || !vb) continue;
    const u1 = scale3(norm3(sub3(va.pos3d, vv.pos3d)), 0.42);
    const u2 = scale3(norm3(sub3(vb.pos3d, vv.pos3d)), 0.42);
    const q1 = projectPoint3D(add3(vv.pos3d, u1), solid.center, solid.scale, solid.yawDeg, solid.pitchDeg).pos2d;
    const q2 = projectPoint3D(add3(vv.pos3d, add3(u1, u2)), solid.center, solid.scale, solid.yawDeg, solid.pitchDeg).pos2d;
    const q3 = projectPoint3D(add3(vv.pos3d, u2), solid.center, solid.scale, solid.yawDeg, solid.pitchDeg).pos2d;
    rightAngles.push({ pts: [q1, q2, q3] });
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const v of vertices) {
    minX = Math.min(minX, v.pos2d.x);
    maxX = Math.max(maxX, v.pos2d.x);
    minY = Math.min(minY, v.pos2d.y);
    maxY = Math.max(maxY, v.pos2d.y);
  }
  for (const c of curves) {
    for (const p of c.points) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = solid.center.x - 1;
    maxX = solid.center.x + 1;
    minY = solid.center.y - 1;
    maxY = solid.center.y + 1;
  }

  return {
    vertices,
    vertexMap,
    edges,
    curves,
    rightAngles,
    boundingBox: { minX, maxX, minY, maxY },
  };
}
