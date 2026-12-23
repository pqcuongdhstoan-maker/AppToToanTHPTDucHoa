import React, { useMemo, useRef, useState } from 'react';
import katex from 'katex';
import {
  Axis3d,
  Grid3x3,
  Home,
  Magnet,
  Maximize2,
  Printer,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DrawingScene, GeoObject, ResolvedScene, Vec2, ViewportState } from '../types';
import {
  buildSvgArcPath,
  clipRayOrLineToBounds,
  sampleConicRuns,
} from '../engine/exportEngine';
import {
  dist,
  distancePointToLine,
  sampleFunctionPolylines,
} from '../engine/geometry2d';
import { projectSolid3D } from '../engine/geometry3d';
import { formatIntervalList, formatVnNumber, safeEvalMath } from '../engine/mathParser';

export interface CanvasHitTarget {
  objectId: string;
  objectType: GeoObject['type'];
  worldPos: Vec2;
  solidVertexKey?: string;
  solidEdgeKey?: string;
}

interface GraphicsCanvasProps {
  scene: DrawingScene;
  resolved: ResolvedScene;
  activeToolId: string;
  selectedId: string | null;
  pendingStepPoints: Vec2[];
  pendingStepIds: string[];
  stepPrompt: string;
  onViewportChange: (vp: ViewportState) => void;
  onViewportSizeChange: (size: { width: number; height: number }) => void;
  onCanvasClick: (worldPos: Vec2, hit: CanvasHitTarget | null) => void;
  onFinishMultiStep: () => void;
  onDragPoint: (pointId: string, worldPos: Vec2, isFinal: boolean) => void;
  onDragLabel: (objectId: string, offset: Vec2) => void;
  onDragDiagramNode: (nodeId: string, worldPos: Vec2, isFinal: boolean) => void;
  onDragSolidMove: (solidId: string, center: Vec2, isFinal: boolean) => void;
  onDragSolidRotate: (solidId: string, yawDeg: number, pitchDeg: number, isFinal: boolean) => void;
  onDragTextOrImage: (objId: string, pos: Vec2, isFinal: boolean) => void;
  onFreehandFinish: (points: Vec2[], mode: 'shape' | 'pen') => void;
  onSelectObject: (id: string | null) => void;
  onUpdateSlider: (id: string, value: number) => void;
  onTriggerButtonWidget: (id: string) => void;
  onToggleCheckboxWidget: (id: string) => void;
  onInputBoxCommit: (widgetId: string, rawVal: string) => void;
  onFitView: () => void;
}

function dashFor(style: 'solid' | 'dashed' | 'dotted'): string | undefined {
  if (style === 'dashed') return '7 5';
  if (style === 'dotted') return '2 4';
  return undefined;
}

export const GraphicsCanvas: React.FC<GraphicsCanvasProps> = ({
  scene,
  resolved,
  activeToolId,
  selectedId,
  pendingStepPoints,
  pendingStepIds,
  stepPrompt,
  onViewportChange,
  onViewportSizeChange,
  onCanvasClick,
  onFinishMultiStep,
  onDragPoint,
  onDragLabel,
  onDragDiagramNode,
  onDragSolidMove,
  onDragSolidRotate,
  onDragTextOrImage,
  onFreehandFinish,
  onSelectObject,
  onUpdateSlider,
  onTriggerButtonWidget,
  onToggleCheckboxWidget,
  onInputBoxCommit,
  onFitView,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 960, height: 600 });
  const [hoverWorld, setHoverWorld] = useState<Vec2 | null>(null);
  const [freehandStroke, setFreehandStroke] = useState<Vec2[] | null>(null);

  // Measure canvas container accurately before first paint
  React.useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const next = { width: Math.max(320, Math.round(rect.width)), height: Math.max(240, Math.round(rect.height)) };
      setSize(next);
      onViewportSizeChange(next);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onViewportSizeChange]);

  const vp = scene.viewport;
  const cx0 = size.width / 2 + vp.originX;
  const cy0 = size.height / 2 + vp.originY;
  const toSx = (wx: number) => cx0 + wx * vp.pixelsPerUnitX;
  const toSy = (wy: number) => cy0 - wy * vp.pixelsPerUnitY;
  const toWorld = (sx: number, sy: number): Vec2 => ({
    x: (sx - cx0) / vp.pixelsPerUnitX,
    y: (cy0 - sy) / vp.pixelsPerUnitY,
  });

  const bounds = useMemo(
    () => ({
      xMin: (-cx0) / vp.pixelsPerUnitX,
      xMax: (size.width - cx0) / vp.pixelsPerUnitX,
      yMin: (cy0 - size.height) / vp.pixelsPerUnitY,
      yMax: cy0 / vp.pixelsPerUnitY,
    }),
    [cx0, cy0, size.width, size.height, vp.pixelsPerUnitX, vp.pixelsPerUnitY],
  );

  // Precompute 3D projections once per render
  const solidProjections = useMemo(() => {
    const map: Record<string, ReturnType<typeof projectSolid3D>> = {};
    for (const obj of scene.objects) {
      if (obj.type === 'solid3d') {
        map[obj.id] = projectSolid3D(obj);
      }
    }
    return map;
  }, [scene.objects]);

  const hitTest = (sx: number, sy: number): CanvasHitTarget | null => {
    const w = toWorld(sx, sy);
    const tolPx = 12;

    // 1. Points first (highest priority)
    for (let i = scene.objects.length - 1; i >= 0; i -= 1) {
      const obj = scene.objects[i];
      if (!obj.visible || obj.type !== 'point') continue;
      const rp = resolved.points[obj.id];
      if (!rp?.defined) continue;
      if (Math.hypot(toSx(rp.x) - sx, toSy(rp.y) - sy) <= tolPx) {
        return { objectId: obj.id, objectType: 'point', worldPos: { x: rp.x, y: rp.y } };
      }
    }

    // 2. 3D solid vertices & edges
    for (let i = scene.objects.length - 1; i >= 0; i -= 1) {
      const obj = scene.objects[i];
      if (!obj.visible || obj.type !== 'solid3d') continue;
      const pr = solidProjections[obj.id];
      if (!pr) continue;
      for (const v of pr.vertices) {
        if (!v.label) continue;
        if (Math.hypot(toSx(v.pos2d.x) - sx, toSy(v.pos2d.y) - sy) <= 13) {
          return { objectId: obj.id, objectType: 'solid3d', worldPos: v.pos2d, solidVertexKey: v.key };
        }
      }
      for (const e of pr.edges) {
        const dPx = distPointToSegPx(sx, sy, toSx(e.p1.x), toSy(e.p1.y), toSx(e.p2.x), toSy(e.p2.y));
        if (dPx <= 9) {
          return { objectId: obj.id, objectType: 'solid3d', worldPos: w, solidEdgeKey: e.id };
        }
      }
      if (
        w.x >= pr.boundingBox.minX - 0.25 &&
        w.x <= pr.boundingBox.maxX + 0.25 &&
        w.y >= pr.boundingBox.minY - 0.25 &&
        w.y <= pr.boundingBox.maxY + 0.25
      ) {
        return { objectId: obj.id, objectType: 'solid3d', worldPos: w };
      }
    }

    // 3. Diagram nodes & edges
    for (let i = scene.objects.length - 1; i >= 0; i -= 1) {
      const obj = scene.objects[i];
      if (!obj.visible) continue;
      if (obj.type === 'diagram_node') {
        const nx = toSx(obj.position.x);
        const ny = toSy(obj.position.y);
        const hw = (obj.width * vp.pixelsPerUnitX) / 2;
        const hh = (obj.height * vp.pixelsPerUnitY) / 2;
        if (Math.abs(sx - nx) <= hw + 4 && Math.abs(sy - ny) <= hh + 4) {
          return { objectId: obj.id, objectType: 'diagram_node', worldPos: obj.position };
        }
      }
      if (obj.type === 'diagram_edge') {
        const fromN = scene.objects.find((o) => o.id === obj.fromNodeId);
        const toN = scene.objects.find((o) => o.id === obj.toNodeId);
        if (fromN?.type === 'diagram_node' && toN?.type === 'diagram_node') {
          const dPx = distPointToSegPx(
            sx,
            sy,
            toSx(fromN.position.x + fromN.width / 2),
            toSy(fromN.position.y),
            toSx(toN.position.x - toN.width / 2),
            toSy(toN.position.y),
          );
          if (dPx <= 10) return { objectId: obj.id, objectType: 'diagram_edge', worldPos: w };
        }
      }
    }

    // 4. Text / Measurements / Images
    for (let i = scene.objects.length - 1; i >= 0; i -= 1) {
      const obj = scene.objects[i];
      if (!obj.visible) continue;
      if (obj.type === 'text') {
        const tx = toSx(obj.position.x);
        const ty = toSy(obj.position.y);
        if (sx >= tx - 10 && sx <= tx + Math.max(80, obj.content.length * 8) && sy >= ty - 22 && sy <= ty + 10) {
          return { objectId: obj.id, objectType: 'text', worldPos: obj.position };
        }
      } else if (obj.type === 'image') {
        const ix = toSx(obj.position.x);
        const iy = toSy(obj.position.y);
        if (sx >= ix && sx <= ix + obj.widthUnits * vp.pixelsPerUnitX && sy >= iy && sy <= iy + obj.heightUnits * vp.pixelsPerUnitY) {
          return { objectId: obj.id, objectType: 'image', worldPos: w };
        }
      }
    }

    // 5. Lines, Segments, Rays, Vectors
    for (let i = scene.objects.length - 1; i >= 0; i -= 1) {
      const obj = scene.objects[i];
      if (!obj.visible || obj.type !== 'line') continue;
      const rl = resolved.lines[obj.id];
      if (!rl?.defined) continue;
      if (rl.subKind === 'segment' || rl.subKind === 'vector') {
        const dPx = distPointToSegPx(sx, sy, toSx(rl.p1.x), toSy(rl.p1.y), toSx(rl.p2.x), toSy(rl.p2.y));
        if (dPx <= 10) return { objectId: obj.id, objectType: 'line', worldPos: w };
      } else {
        const dWorld = distancePointToLine(w, rl);
        if (dWorld * vp.pixelsPerUnitX <= 10) return { objectId: obj.id, objectType: 'line', worldPos: w };
      }
    }

    // 6. Circles & Conics
    for (let i = scene.objects.length - 1; i >= 0; i -= 1) {
      const obj = scene.objects[i];
      if (!obj.visible) continue;
      if (obj.type === 'circle') {
        const rc = resolved.circles[obj.id];
        if (!rc?.defined) continue;
        const dPx = Math.abs(Math.hypot(sx - toSx(rc.cx), sy - toSy(rc.cy)) - rc.r * vp.pixelsPerUnitX);
        if (dPx <= 10) return { objectId: obj.id, objectType: 'circle', worldPos: w };
      } else if (obj.type === 'conic') {
        const rq = resolved.conics[obj.id];
        if (!rq?.defined) continue;
        const val = rq.A * w.x * w.x + rq.B * w.x * w.y + rq.C * w.y * w.y + rq.D * w.x + rq.E * w.y + rq.F;
        const gx = 2 * rq.A * w.x + rq.B * w.y + rq.D;
        const gy = rq.B * w.x + 2 * rq.C * w.y + rq.E;
        const grad = Math.hypot(gx, gy);
        if (grad > 1e-5 && (Math.abs(val) / grad) * vp.pixelsPerUnitX <= 11) {
          return { objectId: obj.id, objectType: 'conic', worldPos: w };
        }
      }
    }

    // 7. Functions
    for (let i = scene.objects.length - 1; i >= 0; i -= 1) {
      const obj = scene.objects[i];
      if (!obj.visible || obj.type !== 'function') continue;
      const fy = safeEvalMath(obj.expression, { ...resolved.sliders, x: w.x });
      if (Number.isFinite(fy) && Math.abs(toSy(fy) - sy) <= 11) {
        return { objectId: obj.id, objectType: 'function', worldPos: { x: w.x, y: fy } };
      }
    }

    // 8. Polygons (inside hit)
    for (let i = scene.objects.length - 1; i >= 0; i -= 1) {
      const obj = scene.objects[i];
      if (!obj.visible || obj.type !== 'polygon') continue;
      const poly = resolved.polygonVertices[obj.id];
      if (!poly?.defined) continue;
      if (pointInPolygon(w, poly.vertices)) {
        return { objectId: obj.id, objectType: 'polygon', worldPos: w };
      }
    }

    return null;
  };

  const snapWorld = (raw: Vec2): Vec2 => {
    if (!vp.snapToGrid) return raw;
    const rx = Math.round(raw.x * 2) / 2;
    const ry = Math.round(raw.y * 2) / 2;
    if (Math.hypot((rx - raw.x) * vp.pixelsPerUnitX, (ry - raw.y) * vp.pixelsPerUnitY) <= 9) {
      return { x: rx, y: ry };
    }
    return raw;
  };

  // Dragging & Pinch-Zoom state
  const dragRef = useRef<
    | null
    | { kind: 'pan'; startSx: number; startSy: number; origX: number; origY: number }
    | { kind: 'point'; id: string; moved: boolean }
    | { kind: 'rotate_around'; id: string; pivot: Vec2; origPos: Vec2; startAng: number; moved: boolean }
    | { kind: 'label'; id: string; startSx: number; startSy: number; origOff: Vec2 }
    | { kind: 'diagram_node'; id: string; dx: number; dy: number; moved: boolean }
    | { kind: 'solid_move'; id: string; dx: number; dy: number; moved: boolean }
    | { kind: 'solid_rotate'; id: string; startSx: number; startSy: number; origYaw: number; origPitch: number; moved: boolean }
    | { kind: 'text_or_img'; id: string; dx: number; dy: number; moved: boolean }
    | { kind: 'freehand'; mode: 'shape' | 'pen'; pts: Vec2[] }
  >(null);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; ppuX: number; ppuY: number } | null>(null);

  const getLocalCoords = (e: React.PointerEvent | React.WheelEvent) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { sx: 0, sy: 0 };
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-canvas-ui="true"]')) return;
    const { sx, sy } = getLocalCoords(e);
    pointersRef.current.set(e.pointerId, { x: sx, y: sy });

    // Pinch-to-zoom on touch devices
    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      pinchStartRef.current = {
        dist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
        ppuX: vp.pixelsPerUnitX,
        ppuY: vp.pixelsPerUnitY,
      };
      dragRef.current = null;
      return;
    }

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    // Middle mouse or view-pan tool -> Pan
    if (e.button === 1 || activeToolId === 'view-pan') {
      dragRef.current = { kind: 'pan', startSx: sx, startSy: sy, origX: vp.originX, origY: vp.originY };
      return;
    }

    if (activeToolId === 'view-zoom-in' || activeToolId === 'view-zoom-out') {
      const factor = activeToolId === 'view-zoom-in' ? 1.25 : 0.8;
      zoomAt(sx, sy, factor);
      return;
    }

    // Freehand / Pen
    if (activeToolId === 'move-03' || activeToolId === 'move-04') {
      const w = toWorld(sx, sy);
      const pts = [w];
      dragRef.current = { kind: 'freehand', mode: activeToolId === 'move-03' ? 'shape' : 'pen', pts };
      setFreehandStroke(pts);
      return;
    }

    const hit = hitTest(sx, sy);

    // Move or Move-around-Point tool
    if (activeToolId === 'move-01' || activeToolId === 'move-02') {
      if (!hit) {
        onSelectObject(null);
        // Dragging empty background smoothly pans the canvas!
        dragRef.current = { kind: 'pan', startSx: sx, startSy: sy, origX: vp.originX, origY: vp.originY };
        return;
      }

      onSelectObject(hit.objectId);
      const obj = scene.objects.find((o) => o.id === hit.objectId);
      if (!obj || obj.locked) return;

      if (activeToolId === 'move-02' && obj.type === 'point') {
        if (pendingStepIds.length === 0) {
          onCanvasClick(hit.worldPos, hit);
          return;
        }
        const pivot = resolved.points[pendingStepIds[0]];
        const curPt = resolved.points[obj.id];
        if (pivot?.defined && curPt?.defined && obj.id !== pendingStepIds[0]) {
          dragRef.current = {
            kind: 'rotate_around',
            id: obj.id,
            pivot,
            origPos: curPt,
            startAng: Math.atan2(curPt.y - pivot.y, curPt.x - pivot.x),
            moved: false,
          };
          return;
        }
      }

      if (obj.type === 'point') {
        dragRef.current = { kind: 'point', id: obj.id, moved: false };
      } else if (obj.type === 'diagram_node') {
        const w = toWorld(sx, sy);
        dragRef.current = {
          kind: 'diagram_node',
          id: obj.id,
          dx: obj.position.x - w.x,
          dy: obj.position.y - w.y,
          moved: false,
        };
      } else if (obj.type === 'solid3d') {
        const w = toWorld(sx, sy);
        if (e.shiftKey) {
          dragRef.current = {
            kind: 'solid_move',
            id: obj.id,
            dx: obj.center.x - w.x,
            dy: obj.center.y - w.y,
            moved: false,
          };
        } else {
          // Default drag on a 3D solid rotates it smoothly in 3D space (Shift+drag moves its position)!
          dragRef.current = {
            kind: 'solid_rotate',
            id: obj.id,
            startSx: sx,
            startSy: sy,
            origYaw: obj.yawDeg,
            origPitch: obj.pitchDeg,
            moved: false,
          };
        }
      } else if (obj.type === 'text' || obj.type === 'image') {
        const w = toWorld(sx, sy);
        dragRef.current = {
          kind: 'text_or_img',
          id: obj.id,
          dx: obj.position.x - w.x,
          dy: obj.position.y - w.y,
          moved: false,
        };
      }
      return;
    }

    // All construction / measurement / OXY / 2D / 3D / S.Đồ tools:
    const rawW = toWorld(sx, sy);
    const finalW = hit ? hit.worldPos : snapWorld(rawW);
    onCanvasClick(finalW, hit);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const { sx, sy } = getLocalCoords(e);
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: sx, y: sy });
    }
    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const curD = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const ratio = curD / Math.max(10, pinchStartRef.current.dist);
      const nextX = Math.max(12, Math.min(260, pinchStartRef.current.ppuX * ratio));
      const nextY = Math.max(12, Math.min(260, pinchStartRef.current.ppuY * ratio));
      onViewportChange({ ...vp, pixelsPerUnitX: nextX, pixelsPerUnitY: nextY });
      return;
    }

    const rawW = toWorld(sx, sy);
    const snapped = snapWorld(rawW);
    setHoverWorld(snapped);

    const dr = dragRef.current;
    if (!dr) return;

    if (dr.kind === 'pan') {
      onViewportChange({
        ...vp,
        originX: dr.origX + (sx - dr.startSx),
        originY: dr.origY + (sy - dr.startSy),
      });
    } else if (dr.kind === 'point') {
      dr.moved = true;
      onDragPoint(dr.id, snapped, false);
    } else if (dr.kind === 'rotate_around') {
      dr.moved = true;
      const curAng = Math.atan2(rawW.y - dr.pivot.y, rawW.x - dr.pivot.x);
      const r = dist(dr.pivot, dr.origPos);
      const nx = dr.pivot.x + r * Math.cos(curAng);
      const ny = dr.pivot.y + r * Math.sin(curAng);
      onDragPoint(dr.id, { x: nx, y: ny }, false);
    } else if (dr.kind === 'label') {
      onDragLabel(dr.id, {
        x: dr.origOff.x + (sx - dr.startSx),
        y: dr.origOff.y + (sy - dr.startSy),
      });
    } else if (dr.kind === 'diagram_node') {
      dr.moved = true;
      onDragDiagramNode(dr.id, { x: rawW.x + dr.dx, y: rawW.y + dr.dy }, false);
    } else if (dr.kind === 'solid_move') {
      dr.moved = true;
      onDragSolidMove(dr.id, { x: rawW.x + dr.dx, y: rawW.y + dr.dy }, false);
    } else if (dr.kind === 'solid_rotate') {
      dr.moved = true;
      const yaw = ((dr.origYaw + (sx - dr.startSx) * 0.65 + 180) % 360) - 180;
      const pitch = Math.max(-75, Math.min(75, dr.origPitch + (sy - dr.startSy) * 0.45));
      onDragSolidRotate(dr.id, yaw, pitch, false);
    } else if (dr.kind === 'text_or_img') {
      dr.moved = true;
      onDragTextOrImage(dr.id, { x: rawW.x + dr.dx, y: rawW.y + dr.dy }, false);
    } else if (dr.kind === 'freehand') {
      const last = dr.pts[dr.pts.length - 1];
      if (!last || dist(last, rawW) > 0.08) {
        dr.pts.push(rawW);
        setFreehandStroke([...dr.pts]);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchStartRef.current = null;

    const dr = dragRef.current;
    dragRef.current = null;
    if (!dr) return;

    const { sx, sy } = getLocalCoords(e);
    const rawW = toWorld(sx, sy);
    const snapped = snapWorld(rawW);

    if (dr.kind === 'point' && dr.moved) onDragPoint(dr.id, snapped, true);
    else if (dr.kind === 'rotate_around' && dr.moved) {
      const curAng = Math.atan2(rawW.y - dr.pivot.y, rawW.x - dr.pivot.x);
      const r = dist(dr.pivot, dr.origPos);
      onDragPoint(dr.id, { x: dr.pivot.x + r * Math.cos(curAng), y: dr.pivot.y + r * Math.sin(curAng) }, true);
    } else if (dr.kind === 'diagram_node' && dr.moved) {
      onDragDiagramNode(dr.id, { x: rawW.x + dr.dx, y: rawW.y + dr.dy }, true);
    } else if (dr.kind === 'solid_move' && dr.moved) {
      onDragSolidMove(dr.id, { x: rawW.x + dr.dx, y: rawW.y + dr.dy }, true);
    } else if (dr.kind === 'solid_rotate' && dr.moved) {
      const yaw = ((dr.origYaw + (sx - dr.startSx) * 0.65 + 180) % 360) - 180;
      const pitch = Math.max(-75, Math.min(75, dr.origPitch + (sy - dr.startSy) * 0.45));
      onDragSolidRotate(dr.id, yaw, pitch, true);
    } else if (dr.kind === 'text_or_img' && dr.moved) {
      onDragTextOrImage(dr.id, { x: rawW.x + dr.dx, y: rawW.y + dr.dy }, true);
    } else if (dr.kind === 'freehand') {
      setFreehandStroke(null);
      if (dr.pts.length >= 2) onFreehandFinish(dr.pts, dr.mode);
    }
  };

  const zoomAt = (sx: number, sy: number, factor: number) => {
    const nextX = Math.max(12, Math.min(260, vp.pixelsPerUnitX * factor));
    const nextY = Math.max(12, Math.min(260, vp.pixelsPerUnitY * factor));
    const actualFactor = nextX / vp.pixelsPerUnitX;
    // Keep world point under cursor fixed!
    const nextOriginX = sx - size.width / 2 - (sx - cx0) * actualFactor;
    const nextOriginY = sy - size.height / 2 - (sy - cy0) * actualFactor;
    onViewportChange({
      ...vp,
      originX: nextOriginX,
      originY: nextOriginY,
      pixelsPerUnitX: nextX,
      pixelsPerUnitY: nextY,
    });
  };

  // Native non-passive wheel & gesture listeners so ONLY the drawing canvas zooms
  // (never zooming the browser page, toolbar, input bar, or Algebra panel).
  const zoomAtRef = useRef(zoomAt);
  zoomAtRef.current = zoomAt;

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.ctrlKey
        ? Math.max(0.75, Math.min(1.35, Math.exp(-e.deltaY * 0.01)))
        : e.deltaY < 0
          ? 1.12
          : 0.89;
      zoomAtRef.current(sx, sy, factor);
    };

    const blockGesture = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    el.addEventListener('wheel', onNativeWheel, { passive: false });
    el.addEventListener('gesturestart', blockGesture, { passive: false });
    el.addEventListener('gesturechange', blockGesture, { passive: false });
    el.addEventListener('gestureend', blockGesture, { passive: false });
    return () => {
      el.removeEventListener('wheel', onNativeWheel);
      el.removeEventListener('gesturestart', blockGesture);
      el.removeEventListener('gesturechange', blockGesture);
      el.removeEventListener('gestureend', blockGesture);
    };
  }, []);

  const bw = vp.printBwMode;
  const col = (c: string) => (bw ? '#111827' : c);
  const fillCol = (c: string) => (bw ? '#64748b' : c);

  // Compute grid steps cleanly
  const gridStep = vp.pixelsPerUnitX < 14 ? 5 : vp.pixelsPerUnitX < 24 ? 2 : 1;
  const xTicks: number[] = [];
  for (let x = Math.floor(bounds.xMin / gridStep) * gridStep; x <= Math.ceil(bounds.xMax); x += gridStep) {
    xTicks.push(x);
  }
  const yTicks: number[] = [];
  for (let y = Math.floor(bounds.yMin / gridStep) * gridStep; y <= Math.ceil(bounds.yMax); y += gridStep) {
    yTicks.push(y);
  }

  const sortedObjs = useMemo(
    () => [...scene.objects].filter((o) => o.visible).sort((a, b) => a.zIndex - b.zIndex),
    [scene.objects],
  );

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-white relative overflow-hidden">
      {/* Graphics header + mini style bar matching Screenshot 01 */}
      <div className="h-7 bg-[#eceff3] border-b border-[#cbd5e1] px-2 flex items-center justify-between gap-2 text-xs select-none">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-bold text-slate-700 shrink-0">Đồ họa</span>
          <div className="flex items-center gap-0.5 pl-1 border-l border-slate-300">
            <button
              type="button"
              onClick={() => onViewportChange({ ...vp, showAxes: !vp.showAxes })}
              title="Bật / tắt hệ trục tọa độ Ox, Oy"
              className={`h-5 px-1.5 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                vp.showAxes ? 'bg-blue-100 border-blue-400 text-blue-800 font-bold' : 'bg-white border-slate-300 text-slate-600'
              }`}
            >
              <Axis3d className="w-3 h-3" />
              <span className="hidden sm:inline">Trục</span>
            </button>
            <button
              type="button"
              onClick={() => onViewportChange({ ...vp, showGrid: !vp.showGrid })}
              title="Bật / tắt lưới tọa độ"
              className={`h-5 px-1.5 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                vp.showGrid ? 'bg-blue-100 border-blue-400 text-blue-800 font-bold' : 'bg-white border-slate-300 text-slate-600'
              }`}
            >
              <Grid3x3 className="w-3 h-3" />
              <span className="hidden sm:inline">Lưới</span>
            </button>
            <button
              type="button"
              onClick={() => onViewportChange({ ...vp, originX: 0, originY: 0, pixelsPerUnitX: 48, pixelsPerUnitY: 48 })}
              title="Về khung nhìn ban đầu"
              className="h-5 px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
            >
              <Home className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => zoomAt(size.width / 2, size.height / 2, 1.2)}
              title="Phóng to"
              className="h-5 px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => zoomAt(size.width / 2, size.height / 2, 0.82)}
              title="Thu nhỏ"
              className="h-5 px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={onFitView}
              title="Căn vừa toàn bộ hình"
              className="h-5 px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer inline-flex items-center gap-0.5 text-[11px]"
            >
              <Maximize2 className="w-3 h-3" />
              <span className="hidden md:inline">Vừa hình</span>
            </button>
            <button
              type="button"
              onClick={() => onViewportChange({ ...vp, snapToGrid: !vp.snapToGrid })}
              title="Bật / tắt bắt dính lưới"
              className={`h-5 px-1.5 rounded border text-[11px] inline-flex items-center gap-0.5 cursor-pointer ${
                vp.snapToGrid ? 'bg-indigo-100 border-indigo-400 text-indigo-800 font-bold' : 'bg-white border-slate-300 text-slate-600'
              }`}
            >
              <Magnet className="w-3 h-3" />
              <span className="hidden md:inline">Bắt dính</span>
            </button>
            <button
              type="button"
              onClick={() => onViewportChange({ ...vp, printBwMode: !vp.printBwMode })}
              title="Chế độ nét đen rõ để in đề thi"
              className={`h-5 px-1.5 rounded border text-[11px] inline-flex items-center gap-0.5 cursor-pointer ${
                vp.printBwMode ? 'bg-slate-800 border-slate-900 text-white font-bold' : 'bg-white border-slate-300 text-slate-600'
              }`}
            >
              <Printer className="w-3 h-3" />
              <span className="hidden lg:inline">Nét in đen</span>
            </button>
          </div>
        </div>

        {/* Live step guidance & hover coordinates */}
        <div className="flex items-center gap-2 min-w-0">
          {pendingStepPoints.length >= 2 && (activeToolId === 'line-05' || activeToolId === 'construct-07' || activeToolId === 'measure-06') && (
            <button
              type="button"
              onClick={onFinishMultiStep}
              className="h-5 px-2 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              Hoàn tất (Enter)
            </button>
          )}
          <span className="text-[11px] text-blue-800 font-semibold truncate hidden sm:inline" title={stepPrompt}>
            {stepPrompt}
          </span>
          {hoverWorld && (
            <span className="font-mono text-[10.5px] text-slate-500 tabular-nums shrink-0 hidden md:inline">
              ({formatVnNumber(hoverWorld.x)}; {formatVnNumber(hoverWorld.y)})
            </span>
          )}
        </div>
      </div>

      {/* Main Interactive SVG Canvas — ONLY region permitted to zoom */}
      <div
        ref={containerRef}
        data-ve-hinh-canvas="true"
        className={`flex-1 relative touch-none overflow-hidden bg-white ${
          activeToolId === 'view-pan'
            ? 'cursor-grab active:cursor-grabbing'
            : activeToolId === 'move-01'
              ? 'cursor-default'
              : 'cursor-crosshair'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={() => {
          if (pendingStepPoints.length >= 2) onFinishMultiStep();
        }}
      >
        <svg width={size.width} height={size.height} className="block w-full h-full select-none">
          <defs>
            <marker id="live-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="context-stroke" />
            </marker>
            <pattern id="live-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="8" stroke="#64748b" strokeWidth="1.2" />
            </pattern>
            <pattern id="live-cross" width="8" height="8" patternUnits="userSpaceOnUse">
              <path d="M0,0 L8,8 M8,0 L0,8" stroke="#64748b" strokeWidth="1" />
            </pattern>
          </defs>

          {/* Grid */}
          {vp.showGrid && (
            <g stroke="#e5e7eb" strokeWidth="0.9">
              {xTicks.map((x) => {
                const sx = toSx(x);
                return <line key={`gx-${x}`} x1={sx} y1={0} x2={sx} y2={size.height} />;
              })}
              {yTicks.map((y) => {
                const sy = toSy(y);
                return <line key={`gy-${y}`} x1={0} y1={sy} x2={size.width} y2={sy} />;
              })}
            </g>
          )}

          {/* Axes Ox, Oy matching Screenshot 01 */}
          {vp.showAxes && (
            <g>
              {cy0 >= -4 && cy0 <= size.height + 4 && (
                <>
                  <line x1={0} y1={cy0} x2={size.width - 6} y2={cy0} stroke="#111827" strokeWidth="1.25" />
                  <polygon points={`${size.width - 2},${cy0} ${size.width - 10},${cy0 - 3.5} ${size.width - 10},${cy0 + 3.5}`} fill="#111827" />
                </>
              )}
              {cx0 >= -4 && cx0 <= size.width + 4 && (
                <>
                  <line x1={cx0} y1={size.height} x2={cx0} y2={6} stroke="#111827" strokeWidth="1.25" />
                  <polygon points={`${cx0},2 ${cx0 - 3.5},10 ${cx0 + 3.5},10`} fill="#111827" />
                </>
              )}
              {vp.showAxisNumbers && (
                <g fill="#111827" fontSize="11">
                  {xTicks.map((x) => {
                    if (x === 0) return null;
                    const sx = toSx(x);
                    return (
                      <g key={`tx-${x}`}>
                        <line x1={sx} y1={cy0 - 3} x2={sx} y2={cy0 + 3} stroke="#111827" strokeWidth="1" />
                        <text x={sx} y={Math.min(size.height - 6, Math.max(14, cy0 + 15))} textAnchor="middle">{x}</text>
                      </g>
                    );
                  })}
                  {yTicks.map((y) => {
                    if (y === 0) return null;
                    const sy = toSy(y);
                    return (
                      <g key={`ty-${y}`}>
                        <line x1={cx0 - 3} y1={sy} x2={cx0 + 3} y2={sy} stroke="#111827" strokeWidth="1" />
                        <text x={Math.max(22, Math.min(size.width - 10, cx0 - 7))} y={sy + 4} textAnchor="end">{y}</text>
                      </g>
                    );
                  })}
                  <text x={cx0 - 6} y={cy0 + 14} textAnchor="end" fontStyle="italic">0</text>
                  <text x={size.width - 14} y={Math.max(16, cy0 - 8)} fontStyle="italic" fontWeight="700" fontSize="13">{vp.xLabel || 'x'}</text>
                  <text x={Math.min(size.width - 16, cx0 + 9)} y={15} fontStyle="italic" fontWeight="700" fontSize="13">{vp.yLabel || 'y'}</text>
                </g>
              )}
            </g>
          )}

          {/* Render All Visible Objects */}
          {sortedObjs.map((obj) => {
            const isSel = selectedId === obj.id || pendingStepIds.includes(obj.id);
            const st = obj.style;
            const stroke = isSel ? '#2563eb' : col(st.stroke);
            const sw = isSel ? st.strokeWidth + 0.8 : st.strokeWidth;
            const dash = dashFor(st.lineStyle);

            if (obj.type === 'image') {
              return (
                <image
                  key={obj.id}
                  href={obj.dataUrl}
                  x={toSx(obj.position.x)}
                  y={toSy(obj.position.y)}
                  width={obj.widthUnits * vp.pixelsPerUnitX}
                  height={obj.heightUnits * vp.pixelsPerUnitY}
                  opacity={obj.opacity}
                  preserveAspectRatio="xMidYMid meet"
                />
              );
            }

            if (obj.type === 'polygon') {
              const poly = resolved.polygonVertices[obj.id];
              if (!poly?.defined) return null;
              const pts = poly.vertices.map((v) => `${toSx(v.x)},${toSy(v.y)}`).join(' ');
              const fill =
                st.hatchPattern === 'diagonal'
                  ? 'url(#live-hatch)'
                  : st.hatchPattern === 'cross'
                    ? 'url(#live-cross)'
                    : fillCol(st.fill);
              return (
                <polygon
                  key={obj.id}
                  points={pts}
                  fill={fill}
                  fillOpacity={st.hatchPattern && st.hatchPattern !== 'none' ? 0.65 : st.fillOpacity}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                  strokeLinejoin="round"
                />
              );
            }

            if (obj.type === 'polyline') {
              const pl = resolved.polylineVertices[obj.id];
              if (!pl?.defined) return null;
              return (
                <polyline
                  key={obj.id}
                  points={pl.vertices.map((v) => `${toSx(v.x)},${toSy(v.y)}`).join(' ')}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              );
            }

            if (obj.type === 'line') {
              const rl = resolved.lines[obj.id];
              if (!rl?.defined) return null;
              let p1 = rl.p1;
              let p2 = rl.p2;
              if (rl.subKind === 'line' || rl.subKind === 'ray') {
                const cl = clipRayOrLineToBounds(rl.p1, rl.p2, rl.subKind, bounds);
                if (!cl) return null;
                p1 = cl[0];
                p2 = cl[1];
              }
              const x1 = toSx(p1.x);
              const y1 = toSy(p1.y);
              const x2 = toSx(p2.x);
              const y2 = toSy(p2.y);
              const mEnd = rl.subKind === 'vector' || st.arrowStyle === 'end' || st.arrowStyle === 'both' ? 'url(#live-arrow)' : undefined;
              const mStart = st.arrowStyle === 'both' ? 'url(#live-arrow)' : undefined;
              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2;
              const dx = x2 - x1;
              const dy = y2 - y1;
              const len = Math.hypot(dx, dy) || 1;
              const ux = dx / len;
              const uy = dy / len;
              const nx = -uy;
              const ny = ux;
              return (
                <g key={obj.id}>
                  <line
                    x1={x1} y1={y1} x2={x2} y2={y2}
                    stroke={stroke} strokeWidth={sw} strokeDasharray={dash}
                    markerEnd={mEnd} markerStart={mStart} strokeLinecap="round"
                  />
                  {st.tickMarks > 0 && rl.subKind === 'segment' &&
                    Array.from({ length: st.tickMarks }).map((_, ti) => {
                      const off = (ti - (st.tickMarks - 1) / 2) * 5;
                      const cx = mx + ux * off;
                      const cy = my + uy * off;
                      return (
                        <line key={ti} x1={cx - nx * 5.5} y1={cy - ny * 5.5} x2={cx + nx * 5.5} y2={cy + ny * 5.5} stroke={stroke} strokeWidth="1.6" />
                      );
                    })}
                  {st.showLabel && obj.name && (
                    <text
                      x={mx + obj.labelOffset.x}
                      y={my + obj.labelOffset.y - 6}
                      fill={stroke}
                      fontSize={st.fontSize}
                      fontStyle="italic"
                      onPointerDown={(ev) => {
                        if (activeToolId !== 'move-01') return;
                        ev.stopPropagation();
                        const { sx, sy } = getLocalCoords(ev);
                        dragRef.current = { kind: 'label', id: obj.id, startSx: sx, startSy: sy, origOff: { ...obj.labelOffset } };
                      }}
                      className="cursor-move"
                    >
                      {st.caption || obj.name}
                    </text>
                  )}
                </g>
              );
            }

            if (obj.type === 'circle') {
              const rc = resolved.circles[obj.id];
              if (!rc?.defined) return null;
              const cx = toSx(rc.cx);
              const cy = toSy(rc.cy);
              const rx = rc.r * vp.pixelsPerUnitX;
              const ry = rc.r * vp.pixelsPerUnitY;
              if ((rc.isArc || rc.isSector) && rc.startAngle !== undefined && rc.endAngle !== undefined) {
                const d = buildSvgArcPath(cx, cy, rx, ry, rc.startAngle, rc.endAngle, Boolean(rc.ccw), Boolean(rc.isSector));
                return (
                  <path
                    key={obj.id}
                    d={d}
                    fill={rc.isSector ? fillCol(st.fill) : 'none'}
                    fillOpacity={rc.isSector ? st.fillOpacity : 0}
                    stroke={stroke}
                    strokeWidth={sw}
                    strokeDasharray={dash}
                  />
                );
              }
              return (
                <ellipse
                  key={obj.id}
                  cx={cx} cy={cy} rx={rx} ry={ry}
                  fill={fillCol(st.fill)}
                  fillOpacity={st.fillOpacity > 0.01 ? st.fillOpacity * 0.4 : 0}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                />
              );
            }

            if (obj.type === 'conic') {
              const rq = resolved.conics[obj.id];
              if (!rq?.defined) return null;
              const runs = sampleConicRuns(rq, bounds);
              return (
                <g key={obj.id}>
                  {runs.map((run, ri) => (
                    <polyline
                      key={ri}
                      points={run.map((p) => `${toSx(p.x)},${toSy(p.y)}`).join(' ')}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={sw}
                      strokeDasharray={dash}
                    />
                  ))}
                </g>
              );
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
              return (
                <g key={obj.id}>
                  {runs.map((run, ri) => (
                    <polyline
                      key={ri}
                      points={run.map((p) => `${toSx(p.x)},${toSy(p.y)}`).join(' ')}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={sw}
                      strokeDasharray={dash}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  ))}
                  {st.showLabel && (() => {
                    const lastRun = runs[runs.length - 1];
                    if (!lastRun || lastRun.length < 4) return null;
                    const pick =
                      lastRun.find((pt) => pt.x > 0.6 && Math.abs(pt.y) > 0.5 && pt.y > bounds.yMin + 1 && pt.y < bounds.yMax - 1) ||
                      lastRun[Math.floor(lastRun.length * 0.65)];
                    return (
                      <text
                        x={Math.min(size.width - 96, Math.max(12, toSx(pick.x) + 8))}
                        y={Math.min(size.height - 14, Math.max(18, toSy(pick.y) - 10))}
                        fill={stroke}
                        fontSize={st.fontSize}
                        fontWeight="600"
                      >
                        {obj.name}(x) = {obj.expression}
                      </text>
                    );
                  })()}
                </g>
              );
            }

            if (obj.type === 'locus') {
              const lc = resolved.loci[obj.id];
              if (!lc?.defined) return null;
              return (
                <polyline
                  key={obj.id}
                  points={lc.points.map((p) => `${toSx(p.x)},${toSy(p.y)}`).join(' ')}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                />
              );
            }

            if (obj.type === 'freehand') {
              return (
                <polyline
                  key={obj.id}
                  points={obj.points.map((p) => `${toSx(p.x)},${toSy(p.y)}`).join(' ')}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            }

            if (obj.type === 'angle') {
              const ra = resolved.angles[obj.id];
              if (!ra?.defined) return null;
              const vx = toSx(ra.vertex.x);
              const vy = toSy(ra.vertex.y);
              const midA = ra.startRad + ra.sweepRad / 2;
              const degLabel =
                vp.angleUnit === 'rad'
                  ? `${formatVnNumber(ra.radians)} rad`
                  : `${formatVnNumber(ra.degrees, 1)}°`;
              if (ra.isRight || st.angleMark === 'right') {
                const sz = 14;
                const u1 = { x: Math.cos(ra.startRad) * sz, y: -Math.sin(ra.startRad) * sz };
                const u2 = { x: Math.cos(ra.startRad + ra.sweepRad) * sz, y: -Math.sin(ra.startRad + ra.sweepRad) * sz };
                return (
                  <g key={obj.id}>
                    <polyline
                      points={`${vx + u1.x},${vy + u1.y} ${vx + u1.x + u2.x},${vy + u1.y + u2.y} ${vx + u2.x},${vy + u2.y}`}
                      fill={fillCol(st.fill)} fillOpacity={st.fillOpacity} stroke={stroke} strokeWidth="1.6"
                    />
                    {st.showLabel && !obj.markOnly && (
                      <text x={vx + Math.cos(midA) * 28} y={vy - Math.sin(midA) * 28} textAnchor="middle" fill={stroke} fontSize="11.5" fontWeight="700">
                        {degLabel}
                      </text>
                    )}
                  </g>
                );
              }
              const arcCount = st.angleMark === 'arc3' ? 3 : st.angleMark === 'arc2' ? 2 : 1;
              return (
                <g key={obj.id}>
                  {Array.from({ length: arcCount }).map((_, k) => (
                    <path
                      key={k}
                      d={buildSvgArcPath(vx, vy, 20 + k * 4.5, 20 + k * 4.5, ra.startRad, ra.startRad + ra.sweepRad, true, k === 0 && !obj.markOnly)}
                      fill={k === 0 && !obj.markOnly ? fillCol(st.fill) : 'none'}
                      fillOpacity={st.fillOpacity}
                      stroke={stroke}
                      strokeWidth="1.5"
                    />
                  ))}
                  {st.showLabel && !obj.markOnly && (
                    <text x={vx + Math.cos(midA) * 32} y={vy - Math.sin(midA) * 32} textAnchor="middle" fill={stroke} fontSize="12" fontWeight="700">
                      {degLabel}
                    </text>
                  )}
                </g>
              );
            }

            if (obj.type === 'measurement') {
              const rm = resolved.measurements[obj.id];
              if (!rm?.defined) return null;
              return (
                <g key={obj.id}>
                  {obj.measureKind === 'slope' && rm.slopeAnchor && rm.value !== null && (
                    <polygon
                      points={`${toSx(rm.slopeAnchor.x)},${toSy(rm.slopeAnchor.y)} ${toSx(rm.slopeAnchor.x + 1)},${toSy(rm.slopeAnchor.y)} ${toSx(rm.slopeAnchor.x + 1)},${toSy(rm.slopeAnchor.y + rm.value)}`}
                      fill={fillCol('#ef4444')} fillOpacity="0.22" stroke={col('#dc2626')} strokeWidth="1.4"
                    />
                  )}
                  <text x={toSx(rm.position.x)} y={toSy(rm.position.y)} fill={stroke} fontSize="13" fontWeight="700">
                    {rm.label}
                  </text>
                </g>
              );
            }

            if (obj.type === 'oxy_annotation') {
              return (
                <OxyAnnotationSvg
                  key={obj.id}
                  obj={obj}
                  scene={scene}
                  resolved={resolved}
                  toSx={toSx}
                  toSy={toSy}
                  col={col}
                  fillCol={fillCol}
                />
              );
            }

            if (obj.type === 'solid3d') {
              const pr = solidProjections[obj.id];
              if (!pr) return null;
              return (
                <g key={obj.id}>
                  {pr.curves.map((c, ci) =>
                    c.hidden && obj.hiddenEdgeMode === 'hidden' ? null : (
                      <polyline
                        key={`cv-${ci}`}
                        points={c.points.map((p) => `${toSx(p.x)},${toSy(p.y)}`).join(' ')}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={sw}
                        strokeDasharray={dashFor(c.lineStyle)}
                      />
                    ),
                  )}
                  {pr.edges.map((e) => (
                    <line
                      key={e.id}
                      x1={toSx(e.p1.x)} y1={toSy(e.p1.y)} x2={toSx(e.p2.x)} y2={toSy(e.p2.y)}
                      stroke={stroke} strokeWidth={sw} strokeDasharray={dashFor(e.lineStyle)} strokeLinecap="round"
                    />
                  ))}
                  {pr.rightAngles.map((ra, ri) => (
                    <polyline
                      key={`ra-${ri}`}
                      points={ra.pts.map((p) => `${toSx(p.x)},${toSy(p.y)}`).join(' ')}
                      fill="none" stroke={col('#dc2626')} strokeWidth="1.5"
                    />
                  ))}
                  {pr.vertices.map((v) =>
                    !v.label ? null : (
                      <g key={v.key}>
                        <circle cx={toSx(v.pos2d.x)} cy={toSy(v.pos2d.y)} r={3} fill={isSel ? '#2563eb' : stroke} />
                        {st.showLabel && (
                          <text
                            x={toSx(v.pos2d.x) + 6}
                            y={toSy(v.pos2d.y) + (v.pos3d.z > 0.5 ? -9 : 16)}
                            fill={stroke}
                            fontSize={st.fontSize}
                            fontWeight="700"
                            fontStyle="italic"
                          >
                            {v.label}
                          </text>
                        )}
                      </g>
                    ),
                  )}
                </g>
              );
            }

            if (obj.type === 'diagram_edge') {
              const fromN = scene.objects.find((o) => o.id === obj.fromNodeId);
              const toN = scene.objects.find((o) => o.id === obj.toNodeId);
              if (fromN?.type !== 'diagram_node' || toN?.type !== 'diagram_node') return null;
              const x1 = toSx(fromN.position.x + fromN.width / 2);
              const y1 = toSy(fromN.position.y);
              const x2 = toSx(toN.position.x - toN.width / 2);
              const y2 = toSy(toN.position.y);
              const mx = x1 + (x2 - x1) * 0.42;
              return (
                <g key={obj.id}>
                  {obj.edgeKind === 'elbow_horizontal' ? (
                    <polyline
                      points={`${x1},${y1} ${mx},${y2} ${x2},${y2}`}
                      fill="none" stroke={stroke} strokeWidth={sw} markerEnd="url(#live-arrow)" strokeLinejoin="round"
                    />
                  ) : (
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={sw} markerEnd="url(#live-arrow)" />
                  )}
                  {obj.branchLabel && (
                    <g>
                      <rect
                        x={(obj.edgeKind === 'elbow_horizontal' ? (mx + x2) / 2 : (x1 + x2) / 2) - 22}
                        y={(obj.edgeKind === 'elbow_horizontal' ? y2 : (y1 + y2) / 2) - 19}
                        width={44} height={16} rx={4} fill="#ffffff" fillOpacity={0.9}
                      />
                      <text
                        x={obj.edgeKind === 'elbow_horizontal' ? (mx + x2) / 2 : (x1 + x2) / 2}
                        y={(obj.edgeKind === 'elbow_horizontal' ? y2 : (y1 + y2) / 2) - 7}
                        textAnchor="middle" fill={stroke} fontSize="12.5" fontWeight="700"
                      >
                        {obj.branchLabel}
                      </text>
                    </g>
                  )}
                </g>
              );
            }

            if (obj.type === 'diagram_node') {
              const cx = toSx(obj.position.x);
              const cy = toSy(obj.position.y);
              const w = obj.width * vp.pixelsPerUnitX;
              const h = obj.height * vp.pixelsPerUnitY;
              const x = cx - w / 2;
              const y = cy - h / 2;
              const rx = obj.boxStyle === 'oval' ? h / 2 : 5;
              return (
                <g key={obj.id}>
                  {obj.boxStyle === 'shadow' && (
                    <rect x={x + 4} y={y + 4} width={w} height={h} rx={rx} fill={stroke} fillOpacity="0.28" />
                  )}
                  <rect x={x} y={y} width={w} height={h} rx={rx} fill="#ffffff" stroke={stroke} strokeWidth={sw} />
                  {obj.boxStyle === 'double' && (
                    <rect x={x + 3.5} y={y + 3.5} width={w - 7} height={h - 7} rx={Math.max(2, rx - 2)} fill="none" stroke={stroke} strokeWidth="1.1" />
                  )}
                  <text x={cx} y={cy + 4.5} textAnchor="middle" fill="#111827" fontSize={st.fontSize} fontWeight="700">
                    {obj.text}
                  </text>
                </g>
              );
            }

            if (obj.type === 'text' && !obj.isLatex) {
              return (
                <text key={obj.id} x={toSx(obj.position.x)} y={toSy(obj.position.y)} fill={stroke} fontSize={st.fontSize} fontWeight="600">
                  {obj.content}
                </text>
              );
            }

            if (obj.type === 'point') {
              const rp = resolved.points[obj.id];
              if (!rp?.defined) return null;
              const sx = toSx(rp.x);
              const sy = toSy(rp.y);
              const r = isSel ? st.pointSize + 1.4 : st.pointSize;
              const lbl =
                st.labelMode === 'name_value'
                  ? `${obj.name}(${formatVnNumber(rp.x)}; ${formatVnNumber(rp.y)})`
                  : st.labelMode === 'value'
                    ? `(${formatVnNumber(rp.x)}; ${formatVnNumber(rp.y)})`
                    : st.caption || obj.name;
              return (
                <g key={obj.id}>
                  {isSel && <circle cx={sx} cy={sy} r={r + 4} fill="#3b82f6" fillOpacity="0.2" />}
                  {st.pointStyle === 'hollow' ? (
                    <circle cx={sx} cy={sy} r={r} fill="#ffffff" stroke={stroke} strokeWidth="2" />
                  ) : (
                    <circle cx={sx} cy={sy} r={r} fill={col(st.fill || '#1d4ed8')} stroke="#111827" strokeWidth="1" />
                  )}
                  {st.showLabel && (
                    <text
                      x={sx + obj.labelOffset.x + 7}
                      y={sy + obj.labelOffset.y - 7}
                      fill={stroke}
                      fontSize={st.fontSize}
                      fontWeight="700"
                      onPointerDown={(ev) => {
                        if (activeToolId !== 'move-01') return;
                        ev.stopPropagation();
                        const { sx: lsx, sy: lsy } = getLocalCoords(ev);
                        dragRef.current = { kind: 'label', id: obj.id, startSx: lsx, startSy: lsy, origOff: { ...obj.labelOffset } };
                      }}
                      className="cursor-move"
                    >
                      {lbl}
                    </text>
                  )}
                </g>
              );
            }

            return null;
          })}

          {/* Live Construction Preview Ghost */}
          {pendingStepPoints.length > 0 && hoverWorld && (
            <g pointerEvents="none" stroke="#2563eb" strokeWidth="1.5" strokeDasharray="5 4" fill="none">
              {(activeToolId === 'line-01' || activeToolId === 'line-02' || activeToolId === 'line-04' || activeToolId === 'line-06' || activeToolId === 'oxy-06' || activeToolId === 'oxy-17') && (
                <line
                  x1={toSx(pendingStepPoints[0].x)}
                  y1={toSy(pendingStepPoints[0].y)}
                  x2={toSx(hoverWorld.x)}
                  y2={toSy(hoverWorld.y)}
                />
              )}
              {activeToolId === 'circle-01' && (
                <circle
                  cx={toSx(pendingStepPoints[0].x)}
                  cy={toSy(pendingStepPoints[0].y)}
                  r={dist(pendingStepPoints[0], hoverWorld) * vp.pixelsPerUnitX}
                />
              )}
              {(activeToolId === 'polygon-01' || activeToolId === 'polygon-03' || activeToolId === 'polygon-04' || activeToolId === 'line-05') && (
                <polyline
                  points={[...pendingStepPoints, hoverWorld].map((p) => `${toSx(p.x)},${toSy(p.y)}`).join(' ')}
                />
              )}
              {pendingStepPoints.map((p, idx) => (
                <circle key={idx} cx={toSx(p.x)} cy={toSy(p.y)} r={4.5} fill="#2563eb" stroke="#ffffff" strokeWidth="1.5" />
              ))}
            </g>
          )}

          {/* Active Freehand / Pen stroke preview */}
          {freehandStroke && freehandStroke.length >= 2 && (
            <polyline
              points={freehandStroke.map((p) => `${toSx(p.x)},${toSy(p.y)}`).join(' ')}
              fill="none"
              stroke="#dc2626"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>

        {/* HTML Overlay Layer for LaTeX texts and On-Canvas Interactive Controls (Sliders / Buttons / CheckBoxes / InputBoxes) */}
        {sortedObjs.map((obj) => {
          if (obj.type === 'text' && obj.isLatex) {
            const html = (() => {
              try {
                return katex.renderToString(obj.content, { throwOnError: false, strict: false, trust: false });
              } catch {
                return obj.content;
              }
            })();
            return (
              <div
                key={obj.id}
                data-canvas-ui="true"
                style={{ left: `${toSx(obj.position.x)}px`, top: `${toSy(obj.position.y) - 18}px`, color: col(obj.style.stroke) }}
                className="absolute px-1.5 py-0.5 rounded bg-white/80 cursor-pointer"
                onClick={() => onSelectObject(obj.id)}
                dangerouslySetInnerHTML={{ __html: html }}
              />
            );
          }

          if (obj.type === 'slider') {
            return (
              <div
                key={obj.id}
                data-canvas-ui="true"
                style={{ left: `${Math.max(12, Math.min(size.width - 190, toSx(obj.position.x)))}px`, top: `${Math.max(12, Math.min(size.height - 64, toSy(obj.position.y)))}px` }}
                className="absolute w-44 rounded-lg bg-white/95 border border-slate-300 shadow-sm px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between font-bold text-slate-800 mb-0.5">
                  <span>{obj.name} = {formatVnNumber(obj.value)}</span>
                  <span className="text-[10px] text-slate-400">[{obj.min}; {obj.max}]</span>
                </div>
                <input
                  type="range"
                  min={obj.min}
                  max={obj.max}
                  step={obj.step}
                  value={obj.value}
                  onChange={(e) => onUpdateSlider(obj.id, Number(e.target.value))}
                  className="w-full accent-blue-600 h-1.5 cursor-pointer"
                />
              </div>
            );
          }

          if (obj.type === 'control_widget') {
            const left = Math.max(12, Math.min(size.width - 170, toSx(obj.position.x)));
            const top = Math.max(12, Math.min(size.height - 48, toSy(obj.position.y)));
            if (obj.widgetKind === 'button') {
              return (
                <button
                  key={obj.id}
                  type="button"
                  data-canvas-ui="true"
                  style={{ left: `${left}px`, top: `${top}px` }}
                  onClick={() => onTriggerButtonWidget(obj.id)}
                  className="absolute px-3 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 border border-slate-400 text-xs font-bold text-slate-800 shadow-xs cursor-pointer"
                >
                  {obj.label}
                </button>
              );
            }
            if (obj.widgetKind === 'checkbox') {
              return (
                <label
                  key={obj.id}
                  data-canvas-ui="true"
                  style={{ left: `${left}px`, top: `${top}px` }}
                  className="absolute inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/95 border border-slate-300 shadow-xs text-xs font-bold text-slate-800 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={obj.checked !== false}
                    onChange={() => onToggleCheckboxWidget(obj.id)}
                  />
                  <span>{obj.label}</span>
                </label>
              );
            }
            // Input Box
            return (
              <InlineCanvasInputBox
                key={obj.id}
                left={left}
                top={top}
                label={obj.label}
                onCommit={(val) => onInputBoxCommit(obj.id, val)}
              />
            );
          }

          return null;
        })}
      </div>
    </div>
  );
};

function InlineCanvasInputBox({
  left,
  top,
  label,
  onCommit,
}: {
  left: number;
  top: number;
  label: string;
  onCommit: (val: string) => void;
}) {
  const [val, setVal] = useState('');
  return (
    <form
      data-canvas-ui="true"
      style={{ left: `${left}px`, top: `${top}px` }}
      onSubmit={(e) => {
        e.preventDefault();
        if (val.trim()) onCommit(val.trim());
      }}
      className="absolute inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/95 border border-slate-300 shadow-xs text-xs"
    >
      <span className="font-bold text-slate-700">{label} =</span>
      <input
        value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder="Nhập..."
        className="w-20 h-6 px-1.5 rounded border border-slate-300 font-mono text-xs"
      />
    </form>
  );
}

function OxyAnnotationSvg({
  obj,
  scene,
  resolved,
  toSx,
  toSy,
  col,
  fillCol,
}: {
  obj: Extract<GeoObject, { type: 'oxy_annotation' }>;
  scene: DrawingScene;
  resolved: ResolvedScene;
  toSx: (x: number) => number;
  toSy: (y: number) => number;
  col: (c: string) => string;
  fillCol: (c: string) => string;
}) {
  const stroke = col(obj.style.stroke);
  if (obj.subKind === 'dong_truc' && obj.pointId) {
    const rp = resolved.points[obj.pointId];
    if (!rp?.defined) return null;
    const px = toSx(rp.x);
    const py = toSy(rp.y);
    const ox = toSx(0);
    const oy = toSy(0);
    return (
      <g>
        <line x1={px} y1={py} x2={px} y2={oy} stroke={stroke} strokeWidth="1.4" strokeDasharray="5 4" />
        <line x1={px} y1={py} x2={ox} y2={py} stroke={stroke} strokeWidth="1.4" strokeDasharray="5 4" />
        <text x={px} y={oy + (rp.y >= 0 ? 15 : -6)} textAnchor="middle" fill={stroke} fontSize="11.5" fontWeight="700">
          {formatVnNumber(rp.x)}
        </text>
        <text x={ox + (rp.x >= 0 ? -8 : 8)} y={py + 4} textAnchor={rp.x >= 0 ? 'end' : 'start'} fill={stroke} fontSize="11.5" fontWeight="700">
          {formatVnNumber(rp.y)}
        </text>
      </g>
    );
  }
  if (obj.subKind === 'truc_so' || obj.subKind === 'interval_set') {
    const xMin = obj.xMin ?? -6;
    const xMax = obj.xMax ?? 6;
    const yPos = obj.yPos ?? 0;
    const sy = toSy(yPos);
    const sx1 = toSx(xMin);
    const sx2 = toSx(xMax);
    const ticks: number[] = [];
    if (obj.subKind === 'truc_so') {
      for (let x = Math.ceil(xMin); x <= Math.floor(xMax) - 1; x += obj.step || 1) ticks.push(x);
    }
    return (
      <g>
        <line x1={sx1} y1={sy} x2={sx2} y2={sy} stroke="#111827" strokeWidth="1.6" markerEnd="url(#live-arrow)" />
        {ticks.map((x) => (
          <g key={x}>
            <line x1={toSx(x)} y1={sy - 4} x2={toSx(x)} y2={sy + 4} stroke="#111827" strokeWidth="1.2" />
            <text x={toSx(x)} y={sy + 18} textAnchor="middle" fill="#111827" fontSize="11.5">{x}</text>
          </g>
        ))}
        {obj.subKind === 'interval_set' && obj.intervals && (
          <>
            {obj.intervals.map((iv, idx) => {
              const a = Number.isFinite(iv.low) ? Math.max(xMin, iv.low) : xMin;
              const b = Number.isFinite(iv.high) ? Math.min(xMax, iv.high) : xMax;
              return (
                <g key={idx}>
                  <line x1={toSx(a)} y1={sy} x2={toSx(b)} y2={sy} stroke={col('#1d4ed8')} strokeWidth="4.5" />
                  {Number.isFinite(iv.low) && (
                    <>
                      <circle cx={toSx(a)} cy={sy} r="5" fill={iv.lowClosed ? col('#1d4ed8') : '#ffffff'} stroke={col('#1d4ed8')} strokeWidth="2" />
                      <text x={toSx(a)} y={sy - 11} textAnchor="middle" fill={col('#1d4ed8')} fontSize="15" fontWeight="800">
                        {iv.lowClosed ? '[' : '('}
                      </text>
                      <text x={toSx(a)} y={sy + 20} textAnchor="middle" fill="#111827" fontSize="12" fontWeight="700">
                        {formatVnNumber(iv.low)}
                      </text>
                    </>
                  )}
                  {Number.isFinite(iv.high) && (
                    <>
                      <circle cx={toSx(b)} cy={sy} r="5" fill={iv.highClosed ? col('#1d4ed8') : '#ffffff'} stroke={col('#1d4ed8')} strokeWidth="2" />
                      <text x={toSx(b)} y={sy - 11} textAnchor="middle" fill={col('#1d4ed8')} fontSize="15" fontWeight="800">
                        {iv.highClosed ? ']' : ')'}
                      </text>
                      <text x={toSx(b)} y={sy + 20} textAnchor="middle" fill="#111827" fontSize="12" fontWeight="700">
                        {formatVnNumber(iv.high)}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
            <text x={(sx1 + sx2) / 2} y={sy - 28} textAnchor="middle" fill="#111827" fontSize="12.5" fontWeight="700">
              {obj.setExpression ? `${obj.setExpression} = ${formatIntervalList(obj.intervals)}` : formatIntervalList(obj.intervals)}
            </text>
          </>
        )}
      </g>
    );
  }
  if (obj.subKind === 'truc_oxy') {
    const o = obj.origin ?? { x: 0, y: 0 };
    const ox = toSx(o.x);
    const oy = toSy(o.y);
    return (
      <g>
        <line x1={toSx(obj.xMin ?? -5)} y1={oy} x2={toSx(obj.xMax ?? 5)} y2={oy} stroke="#111827" strokeWidth="1.6" markerEnd="url(#live-arrow)" />
        <line x1={ox} y1={toSy(obj.yMin ?? -4)} x2={ox} y2={toSy(obj.yMax ?? 4)} stroke="#111827" strokeWidth="1.6" markerEnd="url(#live-arrow)" />
        <text x={toSx(obj.xMax ?? 5) - 6} y={oy + 18} fontStyle="italic" fontWeight="700" fontSize="13">x</text>
        <text x={ox + 10} y={toSy(obj.yMax ?? 4) + 12} fontStyle="italic" fontWeight="700" fontSize="13">y</text>
        <text x={ox - 10} y={oy + 16} fontStyle="italic" fontSize="12.5">O</text>
      </g>
    );
  }
  if (obj.subKind === 'endpoint_mark') {
    const sx = toSx(obj.coordValue ?? 0);
    const sy = toSy(obj.yPos ?? 0);
    const mk = obj.markKind || 'hollow';
    if (mk === 'hollow' || mk === 'solid') {
      return <circle cx={sx} cy={sy} r="5" fill={mk === 'solid' ? stroke : '#ffffff'} stroke={stroke} strokeWidth="2" />;
    }
    if (mk === 'slash') {
      return (
        <g stroke={stroke} strokeWidth="2">
          <line x1={sx - 4} y1={sy + 8} x2={sx + 4} y2={sy - 8} />
          <line x1={sx + 1} y1={sy + 8} x2={sx + 9} y2={sy - 8} />
        </g>
      );
    }
    const ch = mk === 'open_left' ? '(' : mk === 'open_right' ? ')' : mk === 'closed_left' ? '[' : ']';
    return <text x={sx} y={sy + 5} textAnchor="middle" fill={stroke} fontSize="18" fontWeight="800">{ch}</text>;
  }
  if (obj.subKind === 'axis_label') {
    const sx = obj.axis === 'y' ? toSx(0) - 10 : toSx(obj.coordValue ?? 0);
    const sy = obj.axis === 'y' ? toSy(obj.coordValue ?? 0) + 4 : toSy(0) + 16;
    return (
      <text x={sx} y={sy} textAnchor={obj.axis === 'y' ? 'end' : 'middle'} fill={stroke} fontSize="12" fontWeight="700">
        {obj.textValue || formatVnNumber(obj.coordValue ?? 0)}
      </text>
    );
  }
  if (obj.subKind === 'axis_tick') {
    if (obj.axis === 'y') {
      const sx = toSx(0);
      const sy = toSy(obj.coordValue ?? 0);
      return <line x1={sx - 5} y1={sy} x2={sx + 5} y2={sy} stroke={stroke} strokeWidth="1.6" />;
    }
    const sx = toSx(obj.coordValue ?? 0);
    const sy = toSy(0);
    return <line x1={sx} y1={sy - 5} x2={sx} y2={sy + 5} stroke={stroke} strokeWidth="1.6" />;
  }
  if (obj.subKind === 'region_fill') {
    const fn = scene.objects.find((o) => o.id === obj.funcId);
    if (!fn || fn.type !== 'function') return null;
    const fn2 = obj.func2Id ? scene.objects.find((o) => o.id === obj.func2Id) : undefined;
    const a = obj.regionFrom ?? 0;
    const b = obj.regionTo ?? 3;
    const N = 80;
    const topPts: string[] = [];
    const botPts: string[] = [];
    for (let i = 0; i <= N; i += 1) {
      const x = a + ((b - a) * i) / N;
      const y1 = safeEvalMath(fn.expression, { ...resolved.sliders, x });
      const y2 = fn2?.type === 'function' ? safeEvalMath(fn2.expression, { ...resolved.sliders, x }) : 0;
      if (Number.isFinite(y1) && Number.isFinite(y2)) {
        topPts.push(`${toSx(x)},${toSy(y1)}`);
        botPts.unshift(`${toSx(x)},${toSy(y2)}`);
      }
    }
    if (topPts.length < 2) return null;
    return (
      <polygon
        points={[...topPts, ...botPts].join(' ')}
        fill={obj.style.hatchPattern === 'diagonal' ? 'url(#live-hatch)' : fillCol(obj.style.fill)}
        fillOpacity={obj.style.fillOpacity || 0.3}
      />
    );
  }
  return null;
}

function distPointToSegPx(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInPolygon(p: Vec2, verts: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const xi = verts[i].x;
    const yi = verts[i].y;
    const xj = verts[j].x;
    const yj = verts[j].y;
    const intersect = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
