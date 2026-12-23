export type LineStyleKind = 'solid' | 'dashed' | 'dotted';
export type AngleUnit = 'deg' | 'rad';
export type PointStyleKind = 'dot' | 'hollow' | 'cross' | 'diamond';
export type ArrowStyleKind = 'none' | 'end' | 'both' | 'mid';
export type CongruenceTickKind = 0 | 1 | 2 | 3;
export type AngleMarkKind = 'arc1' | 'arc2' | 'arc3' | 'right' | 'arc_tick';
export type EndpointMarkKind = 'open_left' | 'open_right' | 'closed_left' | 'closed_right' | 'hollow' | 'solid' | 'slash';
export type HiddenEdgeMode = 'dashed' | 'hidden' | 'solid';

export interface ObjectStyle {
  stroke: string;
  strokeWidth: number;
  lineStyle: LineStyleKind;
  fill: string;
  fillOpacity: number;
  pointSize: number;
  pointStyle: PointStyleKind;
  arrowStyle: ArrowStyleKind;
  tickMarks: CongruenceTickKind;
  angleMark: AngleMarkKind;
  fontSize: number;
  showLabel: boolean;
  labelMode: 'name' | 'name_value' | 'value' | 'caption';
  caption?: string;
  hatchPattern?: 'none' | 'diagonal' | 'cross';
}

export const DEFAULT_STYLE: ObjectStyle = {
  stroke: '#1e293b',
  strokeWidth: 2,
  lineStyle: 'solid',
  fill: '#3b82f6',
  fillOpacity: 0.14,
  pointSize: 4.5,
  pointStyle: 'dot',
  arrowStyle: 'none',
  tickMarks: 0,
  angleMark: 'arc1',
  fontSize: 14,
  showLabel: true,
  labelMode: 'name',
  hatchPattern: 'none',
};

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface RealInterval {
  low: number; // -Infinity allowed
  high: number; // +Infinity allowed
  lowClosed: boolean;
  highClosed: boolean;
}

export type PointDefinition =
  | { kind: 'free'; x: number; y: number }
  | { kind: 'complex'; x: number; y: number }
  | { kind: 'on_object'; targetId: string; param: number }
  | { kind: 'midpoint_points'; p1: string; p2: string }
  | { kind: 'midpoint_object'; targetId: string }
  | { kind: 'intersect'; obj1: string; obj2: string; index: number }
  | { kind: 'segment_length_end'; startId: string; lengthExpr: string; angleRad: number }
  | { kind: 'vector_from_point_end'; startId: string; vectorId: string }
  | { kind: 'angle_given_end'; legId: string; vertexId: string; angleDegExpr: string; ccw: boolean }
  | { kind: 'extremum'; funcId: string; index: number }
  | { kind: 'root'; funcId: string; index: number }
  | { kind: 'reflect_line'; sourceId: string; lineId: string }
  | { kind: 'reflect_point'; sourceId: string; centerId: string }
  | { kind: 'reflect_circle'; sourceId: string; circleId: string }
  | { kind: 'rotate'; sourceId: string; centerId: string; angleDegExpr: string }
  | { kind: 'translate'; sourceId: string; vectorId: string }
  | { kind: 'dilate'; sourceId: string; centerId: string; factorExpr: string }
  | { kind: 'regular_poly_vertex'; p1: string; p2: string; sides: number; index: number }
  | { kind: 'parallelogram_vertex'; p1: string; p2: string; p3: string }
  | { kind: 'square_vertex'; p1: string; p2: string; index: 2 | 3 }
  | { kind: 'rect_vertex'; p1: string; p2: string; heightPointId: string; index: 2 | 3 }
  | { kind: 'rhombus_vertex'; p1: string; p2: string; angleDeg: number; index: 2 | 3 }
  | { kind: 'trapezoid_vertex'; p1: string; p2: string; topPointId: string; mode: 'general' | 'isosceles' | 'right'; ratio: number; index: 2 | 3 }
  | { kind: 'circumcenter'; p1: string; p2: string; p3: string }
  | { kind: 'incenter'; p1: string; p2: string; p3: string }
  | { kind: 'excenter'; p1: string; p2: string; p3: string }
  | { kind: 'rigid_poly_vertex'; p1: string; p2: string; localDx: number; localDy: number }
  | { kind: 'vector_poly_vertex'; anchorId: string; offsetDx: number; offsetDy: number };

export type LineDefinition =
  | { kind: 'two_points'; p1: string; p2: string; subKind: 'line' | 'segment' | 'ray' | 'vector' }
  | { kind: 'perpendicular'; pointId: string; refId: string }
  | { kind: 'parallel'; pointId: string; refId: string }
  | { kind: 'perp_bisector'; p1: string; p2: string; segId?: string }
  | { kind: 'angle_bisector_3pt'; p1: string; vertexId: string; p3: string }
  | { kind: 'angle_bisector_2ln'; l1: string; l2: string; index: 0 | 1 }
  | { kind: 'tangent_point_curve'; pointId: string; targetId: string; index: 0 | 1 }
  | { kind: 'common_tangent'; c1: string; c2: string; tangentType: 'external' | 'internal'; index: 0 | 1 }
  | { kind: 'polar_or_diameter'; refId: string; conicId: string }
  | { kind: 'best_fit'; pointIds: string[] }
  | { kind: 'implicit'; a: number; b: number; c: number }
  | { kind: 'transformed'; sourceId: string; transform: TransformSpec };

export type TransformSpec =
  | { kind: 'reflect_line'; lineId: string }
  | { kind: 'reflect_point'; centerId: string }
  | { kind: 'reflect_circle'; circleId: string }
  | { kind: 'rotate'; centerId: string; angleDegExpr: string }
  | { kind: 'translate'; vectorId: string }
  | { kind: 'dilate'; centerId: string; factorExpr: string };

export type CircleDefinition =
  | { kind: 'center_point'; centerId: string; throughId: string }
  | { kind: 'center_radius'; centerId: string; radiusExpr: string }
  | { kind: 'compass'; p1: string; p2: string; centerId: string; refSegId?: string }
  | { kind: 'three_points'; p1: string; p2: string; p3: string }
  | { kind: 'semicircle'; p1: string; p2: string }
  | { kind: 'arc_center'; centerId: string; startId: string; endId: string; sector?: boolean }
  | { kind: 'arc_three_points'; p1: string; p2: string; p3: string; sector?: boolean }
  | { kind: 'incircle'; p1: string; p2: string; p3: string }
  | { kind: 'excircle'; p1: string; p2: string; p3: string }
  | { kind: 'transformed'; sourceId: string; transform: TransformSpec };

export type ConicDefinition =
  | { kind: 'ellipse_foci'; f1: string; f2: string; throughId: string; halfOnly?: boolean; arcOnly?: boolean }
  | { kind: 'ellipse_axes'; centerId: string; rxHandleId: string; ryHandleId: string; vertical?: boolean; halfOnly?: boolean; arcOnly?: boolean; startDeg?: number; endDeg?: number }
  | { kind: 'hyperbola_foci'; f1: string; f2: string; throughId: string }
  | { kind: 'parabola'; focusId: string; directrixId: string }
  | { kind: 'five_points'; pIds: [string, string, string, string, string] }
  | { kind: 'transformed'; sourceId: string; transform: TransformSpec };

export type SolidKind =
  | 'chop_tu_giac'
  | 'chop_bh'
  | 'chop_tam_giac'
  | 'hinh_hop'
  | 'lang_tru_tam_giac'
  | 'lang_tru_tu_giac'
  | 'hinh_non'
  | 'hinh_tru'
  | 'hinh_tru_nghieng'
  | 'hinh_tru_xien'
  | 'hinh_cau';

export type DiagramBoxStyle = 'double' | 'shadow' | 'oval' | 'square';

export type GeoObject =
  | {
      id: string;
      type: 'point';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      def: PointDefinition;
    }
  | {
      id: string;
      type: 'line';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      def: LineDefinition;
      toolTag?: string;
    }
  | {
      id: string;
      type: 'polyline';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      pointIds: string[];
      closed?: boolean;
    }
  | {
      id: string;
      type: 'polygon';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      pointIds: string[];
      polyKind: 'free' | 'regular' | 'rigid' | 'vector' | 'special2d';
      toolTag?: string;
    }
  | {
      id: string;
      type: 'circle';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      def: CircleDefinition;
      toolTag?: string;
    }
  | {
      id: string;
      type: 'conic';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      def: ConicDefinition;
      toolTag?: string;
    }
  | {
      id: string;
      type: 'function';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      expression: string;
      domainMin?: number;
      domainMax?: number;
    }
  | {
      id: string;
      type: 'angle';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      p1: string;
      vertexId: string;
      p3: string;
      reflex?: boolean;
      markOnly?: boolean;
    }
  | {
      id: string;
      type: 'measurement';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      measureKind: 'distance' | 'area' | 'slope';
      targetIds: string[];
      position: Vec2;
    }
  | {
      id: string;
      type: 'locus';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      dependentPointId: string;
      driverId: string;
      samples: number;
    }
  | {
      id: string;
      type: 'freehand';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      points: Vec2[];
    }
  | {
      id: string;
      type: 'slider';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      value: number;
      min: number;
      max: number;
      step: number;
      animating?: boolean;
      position: Vec2; // screen-anchored or math-coords
    }
  | {
      id: string;
      type: 'text';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      content: string;
      position: Vec2;
      isLatex?: boolean;
      anchorPointId?: string;
    }
  | {
      id: string;
      type: 'image';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      dataUrl: string;
      position: Vec2;
      widthUnits: number;
      heightUnits: number;
      opacity: number;
      isBackgroundLayer?: boolean;
    }
  | {
      id: string;
      type: 'control_widget';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      widgetKind: 'button' | 'checkbox' | 'inputbox';
      label: string;
      position: Vec2;
      targetIds: string[];
      actionKind?: 'toggle_visible' | 'toggle_animate' | 'reset_sliders' | 'toggle_grid' | 'toggle_axes';
      checked?: boolean;
    }
  | {
      id: string;
      type: 'list';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      itemIds: string[];
    }
  | {
      id: string;
      type: 'oxy_annotation';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      subKind:
        | 'dong_truc'
        | 'truc_oxy'
        | 'truc_so'
        | 'interval_set'
        | 'endpoint_mark'
        | 'axis_label'
        | 'axis_tick'
        | 'region_fill';
      pointId?: string;
      origin?: Vec2;
      xMin?: number;
      xMax?: number;
      yMin?: number;
      yMax?: number;
      step?: number;
      yPos?: number;
      intervals?: RealInterval[];
      setOp?: 'raw' | 'union' | 'intersect' | 'complement' | 'domain';
      setExpression?: string;
      axis?: 'x' | 'y';
      coordValue?: number;
      textValue?: string;
      markKind?: EndpointMarkKind;
      funcId?: string;
      func2Id?: string;
      regionFrom?: number;
      regionTo?: number;
      polygonId?: string;
    }
  | {
      id: string;
      type: 'solid3d';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      solidKind: SolidKind;
      center: Vec2; // 2D placement anchor in world coordinates
      scale: number;
      yawDeg: number;
      pitchDeg: number;
      height: number;
      radius: number;
      baseWidth: number;
      baseDepth: number;
      slantX: number;
      slantY: number;
      altitudeAtVertex0?: boolean; // e.g. SA ⊥ (ABCD)
      hiddenEdgeMode: HiddenEdgeMode;
      vertexNames: Record<string, string>;
      edgeDashOverrides: Record<string, LineStyleKind>;
      extraEdges: Array<{ from: string; to: string; lineStyle: LineStyleKind }>;
      rightAngles: Array<{ a: string; vertex: string; b: string }>;
    }
  | {
      id: string;
      type: 'diagram_node';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      boxStyle: DiagramBoxStyle;
      variantSet: 1 | 2;
      position: Vec2;
      width: number;
      height: number;
      text: string;
      toolId: string;
    }
  | {
      id: string;
      type: 'diagram_edge';
      name: string;
      visible: boolean;
      locked?: boolean;
      zIndex: number;
      labelOffset: Vec2;
      style: ObjectStyle;
      fromNodeId: string;
      toNodeId: string;
      branchLabel: string;
      edgeKind: 'straight' | 'elbow_horizontal';
    };

export interface ViewportState {
  originX: number; // pixel x of world (0,0) relative to canvas center
  originY: number; // pixel y of world (0,0) relative to canvas center
  pixelsPerUnitX: number;
  pixelsPerUnitY: number;
  showAxes: boolean;
  showGrid: boolean;
  showAxisNumbers: boolean;
  snapToGrid: boolean;
  snapToObjects: boolean;
  angleUnit: AngleUnit;
  printBwMode: boolean;
  xLabel: string;
  yLabel: string;
}

export const DEFAULT_VIEWPORT: ViewportState = {
  originX: 0,
  originY: 0,
  pixelsPerUnitX: 48,
  pixelsPerUnitY: 48,
  showAxes: true,
  showGrid: true,
  showAxisNumbers: true,
  snapToGrid: true,
  snapToObjects: true,
  angleUnit: 'deg',
  printBwMode: false,
  xLabel: 'x',
  yLabel: 'y',
};

export interface DrawingScene {
  schemaVersion: 1;
  objects: GeoObject[];
  viewport: ViewportState;
}

export interface SavedDrawingRecord {
  id: string;
  title: string;
  version: number;
  ownerKey: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
  scene: DrawingScene;
  linkedExamOccurrences?: Array<{
    examId: string;
    examTitle: string;
    questionId: string;
    occId: string;
    fieldLabel: string;
  }>;
}

export interface ResolvedPoint {
  x: number;
  y: number;
  defined: boolean;
  warning?: string;
}

export interface ResolvedLine {
  // General form ax + by + c = 0, plus anchor points if segment/ray/vector
  a: number;
  b: number;
  c: number;
  p1: Vec2;
  p2: Vec2;
  subKind: 'line' | 'segment' | 'ray' | 'vector';
  length?: number;
  slope?: number;
  defined: boolean;
  warning?: string;
}

export interface ResolvedCircle {
  cx: number;
  cy: number;
  r: number;
  startAngle?: number; // radians, math coords (CCW)
  endAngle?: number;
  ccw?: boolean;
  isArc?: boolean;
  isSector?: boolean;
  defined: boolean;
  warning?: string;
}

export interface ResolvedConic {
  // General conic Ax^2 + Bxy + Cy^2 + Dx + Ey + F = 0
  A: number;
  B: number;
  C: number;
  D: number;
  E: number;
  F: number;
  kind: 'ellipse' | 'hyperbola' | 'parabola' | 'general';
  // Parametric fields when known (ellipse/hyperbola/parabola)
  cx?: number;
  cy?: number;
  rx?: number;
  ry?: number;
  rotationRad?: number;
  halfOnly?: boolean;
  arcOnly?: boolean;
  startDeg?: number;
  endDeg?: number;
  focus?: Vec2;
  directrix?: { a: number; b: number; c: number };
  defined: boolean;
  warning?: string;
}

export interface ResolvedAngle {
  vertex: Vec2;
  a1: Vec2;
  a2: Vec2;
  startRad: number;
  sweepRad: number;
  degrees: number;
  radians: number;
  isRight: boolean;
  defined: boolean;
  warning?: string;
}

export interface ResolvedScene {
  points: Record<string, ResolvedPoint>;
  lines: Record<string, ResolvedLine>;
  circles: Record<string, ResolvedCircle>;
  conics: Record<string, ResolvedConic>;
  angles: Record<string, ResolvedAngle>;
  polygonVertices: Record<string, { vertices: Vec2[]; area: number; perimeter: number; defined: boolean; warning?: string }>;
  polylineVertices: Record<string, { vertices: Vec2[]; length: number; defined: boolean }>;
  loci: Record<string, { points: Vec2[]; defined: boolean }>;
  measurements: Record<string, { label: string; value: number | null; position: Vec2; slopeAnchor?: Vec2; defined: boolean }>;
  sliders: Record<string, number>;
  warnings: Record<string, string>;
}
