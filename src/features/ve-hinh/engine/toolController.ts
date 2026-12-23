import type {
  DiagramBoxStyle,
  DrawingScene,
  GeoObject,
  ObjectStyle,
  ResolvedScene,
  SolidKind,
  TransformSpec,
  Vec2,
} from '../types';
import { DEFAULT_STYLE } from '../types';
import {
  findDependentObjects,
  generateNextName,
  makeGeoId,
} from './dependencyResolver';
import {
  describeGeometricRelation,
  dist,
  findFunctionExtrema,
  findFunctionRoots,
  intersectLineCircle,
  intersectLineConic,
  intersectLineWithFunction,
  intersectTwoCircles,
  intersectTwoFunctions,
  intersectTwoLines,
  paramOfPointOnLine,
  recognizeFreehandStroke,
} from './geometry2d';
import { getDefaultSolidConfig } from './geometry3d';
import { parseInputBarCommand, safeEvalMath } from './mathParser';
import type { CanvasHitTarget } from '../components/GraphicsCanvas';
import type { ActiveToolDialog } from '../components/ToolDialogs';

export interface PendingToolStep {
  points: Vec2[];
  ids: string[];
  solidVertexRefs?: Array<{ solidId: string; vertexKey: string; worldPos: Vec2 }>;
}

export interface ToolActionContext {
  scene: DrawingScene;
  resolved: ResolvedScene;
  activeToolId: string;
  pending: PendingToolStep;
  commitObjects: (updater: (prev: GeoObject[]) => GeoObject[], toast?: string) => void;
  setPending: (next: PendingToolStep) => void;
  setSelectedId: (id: string | null) => void;
  setToast: (msg: string) => void;
  openDialog: (dialog: ActiveToolDialog) => void;
  requestImageFileUpload: (worldPos: Vec2) => void;
  requestDeleteObject: (id: string) => void;
}

function makeStyle(patch: Partial<ObjectStyle> = {}): ObjectStyle {
  return { ...DEFAULT_STYLE, ...patch };
}

function nextZ(objs: GeoObject[]): number {
  return objs.reduce((m, o) => Math.max(m, o.zIndex), 0) + 1;
}

/** Ensure we have a point ID at click position (reusing existing hit point or creating a new free point) */
function ensurePoint(
  objs: GeoObject[],
  worldPos: Vec2,
  hit: CanvasHitTarget | null,
): { pointId: string; added: GeoObject[]; pos: Vec2 } {
  if (hit && hit.objectType === 'point') {
    return { pointId: hit.objectId, added: [], pos: hit.worldPos };
  }
  const id = makeGeoId('pt');
  const name = generateNextName(objs, 'point');
  const pt: GeoObject = {
    id,
    type: 'point',
    name,
    visible: true,
    zIndex: nextZ(objs) + 50,
    labelOffset: { x: 0, y: 0 },
    style: makeStyle({ fill: '#1d4ed8', stroke: '#111827' }),
    def: { kind: 'free', x: worldPos.x, y: worldPos.y },
  };
  return { pointId: id, added: [pt], pos: worldPos };
}

export function getStepPromptForTool(toolId: string, stepCount: number): string {
  switch (toolId) {
    case 'move-01': return 'Chọn hoặc kéo điểm/nhãn/khung; kéo khối 3D để xoay (Shift+kéo để dời vị trí)';
    case 'move-02': return stepCount === 0 ? 'Bước 1: Chọn điểm tâm quay' : 'Bước 2: Kéo một điểm tự do để quay quanh tâm đã chọn';
    case 'move-03': return 'Vẽ nét tự do để tự nhận dạng đoạn thẳng, đa giác hoặc đường tròn';
    case 'move-04': return 'Kéo chuột hoặc ngón tay để viết nét bút tự do';
    case 'point-01': return 'Bấm lên vùng vẽ để đặt điểm tự do';
    case 'point-02': return 'Bấm vào đường thẳng, đoạn, đường tròn, conic, đa giác hoặc đồ thị hàm số';
    case 'point-03': return stepCount === 0 ? 'Chọn điểm tự do (để gắn) hoặc điểm đang ràng buộc (để tách)' : 'Chọn đối tượng đích để gắn điểm';
    case 'point-04': return stepCount === 0 ? 'Bước 1: Chọn đối tượng thứ nhất' : 'Bước 2: Chọn đối tượng thứ hai để lấy giao điểm';
    case 'point-05': return stepCount === 0 ? 'Chọn điểm thứ nhất (hoặc bấm trực tiếp vào đoạn thẳng / đường tròn / đa giác)' : 'Chọn điểm thứ hai để lấy trung điểm';
    case 'point-06': return 'Bấm để đặt số phức z = a + bi';
    case 'point-07': return 'Bấm vào đồ thị hàm số để tìm cực trị';
    case 'point-08': return 'Bấm vào đồ thị hàm số để tìm nghiệm (giao với Ox)';
    case 'line-01': return stepCount === 0 ? 'Chọn điểm thứ nhất của đường thẳng' : 'Chọn điểm thứ hai';
    case 'line-02': return stepCount === 0 ? 'Chọn điểm đầu đoạn thẳng' : 'Chọn điểm cuối đoạn thẳng';
    case 'line-03': return 'Chọn điểm gốc rồi nhập độ dài cho trước';
    case 'line-04': return stepCount === 0 ? 'Chọn gốc tia' : 'Chọn điểm thứ hai xác định hướng tia';
    case 'line-05': return `Đường gấp khúc: đã chọn ${stepCount} đỉnh (nhấp đúp hoặc Enter để kết thúc)`;
    case 'line-06': return stepCount === 0 ? 'Chọn điểm đầu vectơ' : 'Chọn điểm cuối vectơ';
    case 'line-07': return stepCount === 0 ? 'Chọn điểm đặt vectơ' : 'Chọn vectơ mẫu';
    case 'construct-01': return stepCount === 0 ? 'Chọn điểm đi qua (hoặc đường chuẩn)' : 'Chọn đường chuẩn (hoặc điểm) để dựng đường vuông góc';
    case 'construct-02': return stepCount === 0 ? 'Chọn điểm đi qua (hoặc đường mẫu)' : 'Chọn đường mẫu (hoặc điểm) để dựng đường song song';
    case 'construct-03': return stepCount === 0 ? 'Chọn đoạn thẳng hoặc điểm thứ nhất' : 'Chọn điểm thứ hai để dựng đường trung trực';
    case 'construct-04': return stepCount === 0 ? 'Chọn điểm 1 (hoặc đường 1)' : stepCount === 1 ? 'Chọn đỉnh góc (hoặc đường 2)' : 'Chọn điểm thứ 3';
    case 'construct-05': return stepCount === 0 ? 'Chọn điểm đi qua tiếp tuyến' : 'Chọn đường tròn hoặc đồ thị hàm số';
    case 'construct-06': return stepCount === 0 ? 'Chọn điểm (đường đối cực) hoặc đường thẳng (đường kính)' : 'Chọn đường tròn hoặc conic';
    case 'construct-07': return `Đường hồi quy: đã chọn ${stepCount} điểm (nhấn Enter hoặc Hoàn tất)`;
    case 'construct-08': return stepCount === 0 ? 'Bước 1: Chọn điểm phụ thuộc tạo quỹ tích' : 'Bước 2: Chọn điểm chạy trên đối tượng hoặc thanh trượt';
    case 'polygon-01':
    case 'polygon-03':
    case 'polygon-04':
      return stepCount === 0 ? 'Chọn đỉnh thứ nhất của đa giác' : `Đã chọn ${stepCount} đỉnh — bấm lại đỉnh đầu tiên để khép kín`;
    case 'polygon-02': return stepCount === 0 ? 'Chọn đỉnh thứ nhất của cạnh đa giác đều' : 'Chọn đỉnh thứ hai rồi nhập số cạnh n';
    case 'circle-01': return stepCount === 0 ? 'Chọn tâm đường tròn' : 'Chọn một điểm trên đường tròn';
    case 'circle-02': return 'Chọn tâm đường tròn rồi nhập bán kính';
    case 'circle-03': return stepCount === 0 ? 'Chọn đoạn thẳng (hoặc điểm 1) làm bán kính' : stepCount === 1 ? 'Chọn điểm thứ 2 (hoặc tâm nếu đã chọn đoạn)' : 'Chọn tâm đường tròn compa';
    case 'circle-04':
    case 'circle-07':
    case 'circle-09':
      return stepCount === 0 ? 'Chọn điểm thứ nhất' : stepCount === 1 ? 'Chọn điểm thứ hai' : 'Chọn điểm thứ ba';
    case 'circle-05': return stepCount === 0 ? 'Chọn đầu đường kính thứ nhất' : 'Chọn đầu đường kính thứ hai';
    case 'circle-06':
    case 'circle-08':
    case 'plane-03':
      return stepCount === 0 ? 'Chọn tâm cung tròn' : stepCount === 1 ? 'Chọn điểm bắt đầu cung' : 'Chọn điểm kết thúc cung';
    case 'conic-01':
    case 'conic-02':
    case 'plane-04':
      return stepCount === 0 ? 'Chọn tiêu điểm thứ nhất F1' : stepCount === 1 ? 'Chọn tiêu điểm thứ hai F2' : 'Chọn một điểm trên đường cong';
    case 'conic-03': return stepCount === 0 ? 'Chọn tiêu điểm (hoặc đường chuẩn)' : 'Chọn đường chuẩn (hoặc tiêu điểm)';
    case 'conic-04': return `Chọn điểm thứ ${stepCount + 1}/5 để dựng đường conic`;
    case 'measure-01':
    case 'plane-01':
      return stepCount === 0 ? 'Chọn điểm cạnh 1 (hoặc bấm vào đa giác)' : stepCount === 1 ? 'Chọn đỉnh góc' : 'Chọn điểm cạnh 2';
    case 'measure-02': return stepCount === 0 ? 'Chọn điểm trên cạnh ban đầu' : 'Chọn đỉnh góc rồi nhập số đo';
    case 'measure-03': return stepCount === 0 ? 'Chọn điểm thứ nhất hoặc bấm đoạn/đường tròn/đa giác' : 'Chọn điểm thứ hai (hoặc đường thẳng)';
    case 'measure-04': return 'Bấm vào đa giác, đường tròn hoặc elip để tính diện tích';
    case 'measure-05': return 'Bấm vào đường thẳng, đoạn thẳng hoặc tia để đo hệ số góc';
    case 'measure-06': return `Tạo danh sách: đã chọn ${stepCount} đối tượng (nhấn Enter để tạo)`;
    case 'measure-07': return stepCount === 0 ? 'Chọn đối tượng thứ nhất' : 'Chọn đối tượng thứ hai để kiểm tra quan hệ';
    case 'measure-08': return 'Bấm vào đồ thị hàm số để mở cửa sổ Khảo sát hàm số';
    case 'transform-01': return stepCount === 0 ? 'Chọn đối tượng cần đối xứng' : 'Chọn đường thẳng làm trục đối xứng';
    case 'transform-02': return stepCount === 0 ? 'Chọn đối tượng cần đối xứng' : 'Chọn điểm làm tâm đối xứng';
    case 'transform-03': return stepCount === 0 ? 'Chọn đối tượng cần nghịch đảo' : 'Chọn đường tròn nghịch đảo';
    case 'transform-04':
    case 'oxy-08':
      return stepCount === 0 ? 'Chọn đối tượng cần quay' : 'Chọn tâm quay rồi nhập góc quay';
    case 'transform-05': return stepCount === 0 ? 'Chọn đối tượng cần tịnh tiến' : 'Chọn vectơ tịnh tiến';
    case 'transform-06': return stepCount === 0 ? 'Chọn đối tượng cần vị tự' : 'Chọn tâm vị tự rồi nhập tỉ số k';
    case 'plane-10':
    case 'plane-09':
      return stepCount === 0 ? 'Chọn đỉnh thứ nhất của cạnh cơ sở' : 'Chọn đỉnh thứ hai';
    case 'plane-06':
    case 'plane-07':
    case 'plane-08':
    case 'plane-14':
    case 'plane-19':
      return stepCount === 0 ? 'Chọn đỉnh đáy thứ nhất A' : stepCount === 1 ? 'Chọn đỉnh đáy thứ hai B' : 'Chọn điểm thứ ba xác định chiều cao / đỉnh đối';
    case 'plane-11':
    case 'plane-12':
      return stepCount === 0 ? 'Chọn đỉnh thứ nhất của tam giác (hoặc bấm vào đa giác tam giác)' : stepCount === 1 ? 'Chọn đỉnh thứ hai' : 'Chọn đỉnh thứ ba';
    case 'plane-13':
      return stepCount === 0 ? 'Chọn đỉnh A (đường tròn bàng tiếp góc A)' : stepCount === 1 ? 'Chọn đỉnh B' : 'Chọn đỉnh C';
    case 'plane-18':
      return stepCount === 0 ? 'Chọn đường tròn thứ nhất' : 'Chọn đường tròn thứ hai để dựng tiếp tuyến chung';
    case 'plane-02':
    case 'plane-05':
    case 'plane-15':
    case 'plane-16':
    case 'plane-17':
      return stepCount === 0 ? 'Chọn tâm elip' : stepCount === 1 ? 'Chọn điểm bán trục thứ nhất' : 'Chọn điểm bán trục thứ hai';
    case 'solid-02':
      return stepCount === 0 ? 'Chọn điểm/đỉnh 1 (2D hoặc 3D)' : stepCount === 1 ? 'Chọn đỉnh góc vuông (ở giữa)' : 'Chọn điểm/đỉnh 3';
    case 'solid-13':
      return 'Bấm vào bất kỳ cạnh 3D / đoạn thẳng / cung nào để bật hoặc tắt nét đứt';
    case 'oxy-01': return 'Chọn một điểm để dóng nét đứt xuống Ox và Oy';
    case 'oxy-02': return 'Bấm vào đoạn thẳng để gắn vạch bằng nhau (|, ||, |||)';
    case 'oxy-06':
    case 'oxy-17':
      return stepCount === 0 ? 'Chọn điểm đầu mũi tên' : 'Chọn điểm cuối mũi tên';
    case 'oxy-09': return 'Bấm lên vùng vẽ để đặt trục số thực';
    case 'oxy-10': return 'Bấm vào đa giác để tô miền, hoặc bấm vùng trống để tô miền đồ thị hàm số';
    case 'oxy-12': return 'Bấm vào vị trí cần đánh dấu đầu mút (, ), [, ], ○, ●, //';
    case 'oxy-13': return 'Bấm gần trục Ox để ghi số trên trục hoành';
    case 'oxy-14': return 'Bấm gần trục Oy để ghi số trên trục tung';
    case 'oxy-15': return 'Bấm trên trục Ox để đặt vạch chia';
    case 'oxy-16': return 'Bấm trên trục Oy để đặt vạch chia';
    default:
      if (toolId.startsWith('solid-')) return 'Bấm lên vùng vẽ để đặt khối 3D (dùng Move kéo trực tiếp để xoay góc nhìn)';
      if (toolId.startsWith('diagram-')) return 'Bấm lên vùng vẽ (hoặc bấm vào khung sẵn có) để thêm khung / nhánh sơ đồ';
      return 'Chọn vị trí trên vùng vẽ để thực hiện lệnh';
  }
}

export function handleCanvasToolClick(ctx: ToolActionContext, worldPos: Vec2, hit: CanvasHitTarget | null): void {
  const { scene, resolved, activeToolId, pending, commitObjects, setPending, setToast, openDialog, requestImageFileUpload, requestDeleteObject } = ctx;

  // --- VIEW SUB-TOOLS ---
  if (activeToolId === 'view-show-hide') {
    if (hit) {
      commitObjects((prev) => prev.map((o) => (o.id === hit.objectId ? { ...o, visible: !o.visible } : o)), 'Đã đổi ẩn/hiện đối tượng.');
    }
    return;
  }
  if (activeToolId === 'view-label') {
    if (hit) {
      commitObjects((prev) => prev.map((o) => (o.id === hit.objectId ? { ...o, style: { ...o.style, showLabel: !o.style.showLabel } } : o)), 'Đã bật/tắt nhãn.');
    }
    return;
  }
  if (activeToolId === 'view-delete') {
    if (hit) requestDeleteObject(hit.objectId);
    return;
  }

  // --- MOVE AROUND POINT (pick pivot) ---
  if (activeToolId === 'move-02') {
    if (hit?.objectType === 'point') {
      setPending({ points: [hit.worldPos], ids: [hit.objectId] });
      setToast('Đã chọn tâm quay — hãy kéo một điểm tự do khác để quay quanh tâm.');
    }
    return;
  }

  // --- GROUP 4.2: POINT ---
  if (activeToolId === 'point-01' || activeToolId === 'point-06') {
    commitObjects((prev) => {
      const id = makeGeoId('pt');
      const name = activeToolId === 'point-06' ? generateNextName(prev, 'lower') : generateNextName(prev, 'point');
      return [
        ...prev,
        {
          id,
          type: 'point',
          name,
          visible: true,
          zIndex: nextZ(prev) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: activeToolId === 'point-06' ? '#7c3aed' : '#1d4ed8', stroke: '#111827' }),
          def: activeToolId === 'point-06' ? { kind: 'complex', x: worldPos.x, y: worldPos.y } : { kind: 'free', x: worldPos.x, y: worldPos.y },
        },
      ];
    });
    return;
  }

  if (activeToolId === 'point-02') {
    if (!hit || !['line', 'circle', 'conic', 'function', 'polygon'].includes(hit.objectType)) {
      setToast('Hãy bấm trực tiếp lên một đường, đoạn thẳng, đường tròn, conic, đa giác hoặc đồ thị hàm số.');
      return;
    }
    let param = 0.5;
    if (hit.objectType === 'line') {
      const rl = resolved.lines[hit.objectId];
      if (rl?.defined) param = paramOfPointOnLine(rl, worldPos);
    } else if (hit.objectType === 'circle') {
      const rc = resolved.circles[hit.objectId];
      if (rc?.defined) param = Math.atan2(worldPos.y - rc.cy, worldPos.x - rc.cx);
    } else if (hit.objectType === 'conic') {
      const rq = resolved.conics[hit.objectId];
      if (rq?.defined && rq.cx !== undefined && rq.cy !== undefined) param = Math.atan2(worldPos.y - rq.cy, worldPos.x - rq.cx);
    } else if (hit.objectType === 'function') {
      param = worldPos.x;
    } else if (hit.objectType === 'polygon') {
      param = 0.5;
    }
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('pt'),
        type: 'point',
        name: generateNextName(prev, 'point'),
        visible: true,
        zIndex: nextZ(prev) + 50,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ fill: '#0284c7', stroke: '#111827' }),
        def: { kind: 'on_object', targetId: hit.objectId, param },
      },
    ], 'Đã tạo điểm ràng buộc trên đối tượng (kéo để trượt dọc theo đối tượng).');
    return;
  }

  if (activeToolId === 'point-03') {
    if (pending.ids.length === 0) {
      if (hit?.objectType !== 'point') {
        setToast('Hãy chọn một điểm trước.');
        return;
      }
      const ptObj = scene.objects.find((o) => o.id === hit.objectId);
      if (ptObj?.type === 'point' && ptObj.def.kind === 'on_object') {
        const rp = resolved.points[ptObj.id];
        commitObjects((prev) =>
          prev.map((o) =>
            o.id === ptObj.id && o.type === 'point'
              ? { ...o, def: { kind: 'free', x: rp?.x ?? worldPos.x, y: rp?.y ?? worldPos.y } }
              : o,
          ),
          `Đã tách điểm ${ptObj.name} thành điểm tự do.`,
        );
      } else {
        setPending({ points: [hit.worldPos], ids: [hit.objectId] });
      }
    } else {
      const ptId = pending.ids[0];
      if (hit && ['line', 'circle', 'conic', 'function', 'polygon'].includes(hit.objectType)) {
        const ptPos = resolved.points[ptId] || worldPos;
        let param = 0.5;
        if (hit.objectType === 'line' && resolved.lines[hit.objectId]?.defined) {
          param = paramOfPointOnLine(resolved.lines[hit.objectId], ptPos);
        } else if (hit.objectType === 'circle' && resolved.circles[hit.objectId]?.defined) {
          const rc = resolved.circles[hit.objectId];
          param = Math.atan2(ptPos.y - rc.cy, ptPos.x - rc.cx);
        } else if (hit.objectType === 'function') {
          param = ptPos.x;
        }
        commitObjects((prev) =>
          prev.map((o) => (o.id === ptId && o.type === 'point' ? { ...o, def: { kind: 'on_object', targetId: hit.objectId, param } } : o)),
          'Đã gắn điểm vào đối tượng.',
        );
      }
      setPending({ points: [], ids: [] });
    }
    return;
  }

  if (activeToolId === 'point-04') {
    if (!hit || !['line', 'circle', 'conic', 'function'].includes(hit.objectType)) {
      setToast('Chọn đường thẳng, đoạn, đường tròn, conic hoặc đồ thị hàm số.');
      return;
    }
    if (pending.ids.length === 0) {
      setPending({ points: [worldPos], ids: [hit.objectId] });
    } else {
      const id1 = pending.ids[0];
      const id2 = hit.objectId;
      setPending({ points: [], ids: [] });
      if (id1 === id2) return;
      const o1 = scene.objects.find((o) => o.id === id1);
      const o2 = scene.objects.find((o) => o.id === id2);
      if (!o1 || !o2) return;
      let count = 0;
      if (o1.type === 'line' && o2.type === 'line' && resolved.lines[id1]?.defined && resolved.lines[id2]?.defined) {
        count = intersectTwoLines(resolved.lines[id1], resolved.lines[id2]).length;
      } else if (o1.type === 'line' && o2.type === 'circle' && resolved.lines[id1]?.defined && resolved.circles[id2]?.defined) {
        count = intersectLineCircle(resolved.lines[id1], resolved.circles[id2]).length;
      } else if (o1.type === 'circle' && o2.type === 'line' && resolved.lines[id2]?.defined && resolved.circles[id1]?.defined) {
        count = intersectLineCircle(resolved.lines[id2], resolved.circles[id1]).length;
      } else if (o1.type === 'circle' && o2.type === 'circle' && resolved.circles[id1]?.defined && resolved.circles[id2]?.defined) {
        count = intersectTwoCircles(resolved.circles[id1], resolved.circles[id2]).length;
      } else if (o1.type === 'line' && o2.type === 'conic' && resolved.lines[id1]?.defined && resolved.conics[id2]?.defined) {
        count = intersectLineConic(resolved.lines[id1], resolved.conics[id2]).length;
      } else if (o1.type === 'conic' && o2.type === 'line' && resolved.lines[id2]?.defined && resolved.conics[id1]?.defined) {
        count = intersectLineConic(resolved.lines[id2], resolved.conics[id1]).length;
      } else if (o1.type === 'line' && o2.type === 'function' && resolved.lines[id1]?.defined) {
        count = intersectLineWithFunction(resolved.lines[id1], o2.expression, resolved.sliders, -12, 12).length;
      } else if (o1.type === 'function' && o2.type === 'line' && resolved.lines[id2]?.defined) {
        count = intersectLineWithFunction(resolved.lines[id2], o1.expression, resolved.sliders, -12, 12).length;
      } else if (o1.type === 'function' && o2.type === 'function') {
        count = intersectTwoFunctions(o1.expression, o2.expression, resolved.sliders, -12, 12).length;
      }
      if (count === 0) {
        setToast('Hai đối tượng hiện không cắt nhau (song song hoặc không có giao điểm). Hãy chọn lại hoặc di chuyển đối tượng.');
        return;
      }
      commitObjects((prev) => {
        const next = [...prev];
        for (let idx = 0; idx < count; idx += 1) {
          next.push({
            id: makeGeoId('pt'),
            type: 'point',
            name: generateNextName(next, 'point'),
            visible: true,
            zIndex: nextZ(next) + 50,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ fill: '#dc2626', stroke: '#111827' }),
            def: { kind: 'intersect', obj1: id1, obj2: id2, index: idx },
          });
        }
        return next;
      }, `Đã tạo ${count} giao điểm động.`);
    }
    return;
  }

  if (activeToolId === 'point-05') {
    if (pending.ids.length === 0 && hit && ['line', 'circle', 'conic', 'polygon'].includes(hit.objectType)) {
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('pt'),
          type: 'point',
          name: generateNextName(prev, 'point'),
          visible: true,
          zIndex: nextZ(prev) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: '#dc2626', stroke: '#111827' }),
          def: { kind: 'midpoint_object', targetId: hit.objectId },
        },
      ], 'Đã dựng trung điểm / tâm.');
      return;
    }
    if (pending.ids.length === 0) {
      const p1 = ensurePoint(scene.objects, worldPos, hit);
      if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
      setPending({ points: [p1.pos], ids: [p1.pointId] });
    } else {
      const p1Id = pending.ids[0];
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const p2 = ensurePoint(prev, worldPos, hit);
        const list = [...prev, ...p2.added];
        list.push({
          id: makeGeoId('pt'),
          type: 'point',
          name: generateNextName(list, 'point'),
          visible: true,
          zIndex: nextZ(list) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: '#dc2626', stroke: '#111827' }),
          def: { kind: 'midpoint_points', p1: p1Id, p2: p2.pointId },
        });
        return list;
      }, 'Đã dựng trung điểm động.');
    }
    return;
  }

  if (activeToolId === 'point-07' || activeToolId === 'point-08') {
    if (!hit || hit.objectType !== 'function') {
      setToast('Hãy bấm trực tiếp lên một đồ thị hàm số.');
      return;
    }
    const fnObj = scene.objects.find((o) => o.id === hit.objectId);
    if (!fnObj || fnObj.type !== 'function') return;
    const pts =
      activeToolId === 'point-08'
        ? findFunctionRoots(fnObj.expression, resolved.sliders, -12, 12)
        : findFunctionExtrema(fnObj.expression, resolved.sliders, -12, 12);
    if (pts.length === 0) {
      setToast(activeToolId === 'point-08' ? 'Không tìm thấy nghiệm thực trong vùng hiển thị.' : 'Không tìm thấy điểm cực trị trong vùng hiển thị.');
      return;
    }
    commitObjects((prev) => {
      const next = [...prev];
      pts.forEach((_p, idx) => {
        next.push({
          id: makeGeoId('pt'),
          type: 'point',
          name: generateNextName(next, 'point'),
          visible: true,
          zIndex: nextZ(next) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: '#dc2626', stroke: '#111827', labelMode: 'name_value' }),
          def: { kind: activeToolId === 'point-08' ? 'root' : 'extremum', funcId: fnObj.id, index: idx },
        });
      });
      return next;
    }, `Đã tìm thấy ${pts.length} ${activeToolId === 'point-08' ? 'nghiệm' : 'cực trị'}.`);
    return;
  }

  // --- GROUP 4.3: LINE / SEGMENT / RAY / POLYLINE / VECTOR ---
  if (['line-01', 'line-02', 'line-04', 'line-06', 'oxy-06', 'oxy-17'].includes(activeToolId)) {
    const subKind =
      activeToolId === 'line-01'
        ? 'line'
        : activeToolId === 'line-04'
          ? 'ray'
          : activeToolId === 'line-06'
            ? 'vector'
            : 'segment';
    const arrowStyle = activeToolId === 'oxy-06' || activeToolId === 'oxy-17' || activeToolId === 'line-06' ? 'end' : 'none';
    if (pending.ids.length === 0) {
      const p1 = ensurePoint(scene.objects, worldPos, hit);
      if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
      setPending({ points: [p1.pos], ids: [p1.pointId] });
    } else {
      const p1Id = pending.ids[0];
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const p2 = ensurePoint(prev, worldPos, hit);
        if (p2.pointId === p1Id) return prev;
        const list = [...prev, ...p2.added];
        list.push({
          id: makeGeoId('ln'),
          type: 'line',
          name: generateNextName(list, 'lower'),
          visible: true,
          zIndex: nextZ(list),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: activeToolId === 'oxy-06' ? '#dc2626' : '#1e293b', arrowStyle, showLabel: false }),
          def: { kind: 'two_points', p1: p1Id, p2: p2.pointId, subKind },
          toolTag: activeToolId,
        });
        return list;
      });
    }
    return;
  }

  if (activeToolId === 'line-03') {
    const p1 = ensurePoint(scene.objects, worldPos, hit);
    if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
    openDialog({
      kind: 'number_prompt',
      title: 'Đoạn thẳng có độ dài cho trước',
      label: 'Nhập độ dài dương (số hoặc tên thanh trượt, VD: 4 hoặc a):',
      defaultValue: '4',
      onConfirm: (expr) => {
        commitObjects((prev) => {
          const endId = makeGeoId('pt');
          const endName = generateNextName(prev, 'point');
          const list: GeoObject[] = [
            ...prev,
            {
              id: endId,
              type: 'point',
              name: endName,
              visible: true,
              zIndex: nextZ(prev) + 50,
              labelOffset: { x: 0, y: 0 },
              style: makeStyle({ fill: '#dc2626', stroke: '#111827' }),
              def: { kind: 'segment_length_end', startId: p1.pointId, lengthExpr: expr, angleRad: 0 },
            },
          ];
          list.push({
            id: makeGeoId('ln'),
            type: 'line',
            name: generateNextName(list, 'lower'),
            visible: true,
            zIndex: nextZ(list),
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ showLabel: false }),
            def: { kind: 'two_points', p1: p1.pointId, p2: endId, subKind: 'segment' },
          });
          return list;
        }, `Đã dựng đoạn thẳng có độ dài ${expr}.`);
      },
    });
    return;
  }

  if (activeToolId === 'line-05') {
    // Polyline: click points until clicking last point again or pressing Enter
    if (hit?.objectType === 'point' && pending.ids.length >= 2 && hit.objectId === pending.ids[pending.ids.length - 1]) {
      finishPolylineOrBestFit(ctx);
      return;
    }
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    return;
  }

  if (activeToolId === 'line-07') {
    if (pending.ids.length === 0) {
      const p1 = ensurePoint(scene.objects, worldPos, hit);
      if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
      setPending({ points: [p1.pos], ids: [p1.pointId] });
    } else {
      if (!hit || hit.objectType !== 'line') {
        setToast('Hãy chọn một vectơ hoặc đoạn thẳng mẫu.');
        return;
      }
      const startId = pending.ids[0];
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const endId = makeGeoId('pt');
        const list: GeoObject[] = [
          ...prev,
          {
            id: endId,
            type: 'point',
            name: generateNextName(prev, 'point'),
            visible: true,
            zIndex: nextZ(prev) + 50,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ fill: '#dc2626' }),
            def: { kind: 'vector_from_point_end', startId, vectorId: hit.objectId },
          },
        ];
        list.push({
          id: makeGeoId('ln'),
          type: 'line',
          name: generateNextName(list, 'lower'),
          visible: true,
          zIndex: nextZ(list),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', arrowStyle: 'end' }),
          def: { kind: 'two_points', p1: startId, p2: endId, subKind: 'vector' },
        });
        return list;
      });
    }
    return;
  }

  // --- GROUP 4.4: SPECIAL LINES & LOCUS ---
  if (activeToolId === 'construct-01' || activeToolId === 'construct-02') {
    const kind = activeToolId === 'construct-01' ? 'perpendicular' : 'parallel';
    if (pending.ids.length === 0) {
      if (hit && (hit.objectType === 'point' || hit.objectType === 'line')) {
        setPending({ points: [hit.worldPos], ids: [hit.objectId] });
      } else {
        const p = ensurePoint(scene.objects, worldPos, null);
        commitObjects((prev) => [...prev, ...p.added]);
        setPending({ points: [p.pos], ids: [p.pointId] });
      }
    } else {
      const firstObj = scene.objects.find((o) => o.id === pending.ids[0]);
      setPending({ points: [], ids: [] });
      let ptId = '';
      let refId = '';
      if (firstObj?.type === 'point' && hit?.objectType === 'line') {
        ptId = firstObj.id;
        refId = hit.objectId;
      } else if (firstObj?.type === 'line') {
        refId = firstObj.id;
        const p = ensurePoint(scene.objects, worldPos, hit);
        if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
        ptId = p.pointId;
      } else {
        setToast('Cần chọn 1 điểm và 1 đường thẳng/đoạn thẳng.');
        return;
      }
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('ln'),
          type: 'line',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1e293b', showLabel: false }),
          def: { kind, pointId: ptId, refId },
        },
      ]);
    }
    return;
  }

  if (activeToolId === 'construct-03') {
    if (pending.ids.length === 0 && hit?.objectType === 'line') {
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('ln'),
          type: 'line',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', showLabel: false }),
          def: { kind: 'perp_bisector', p1: '', p2: '', segId: hit.objectId },
        },
      ]);
      return;
    }
    if (pending.ids.length === 0) {
      const p1 = ensurePoint(scene.objects, worldPos, hit);
      if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
      setPending({ points: [p1.pos], ids: [p1.pointId] });
    } else {
      const p1Id = pending.ids[0];
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const p2 = ensurePoint(prev, worldPos, hit);
        const list = [...prev, ...p2.added];
        list.push({
          id: makeGeoId('ln'),
          type: 'line',
          name: generateNextName(list, 'lower'),
          visible: true,
          zIndex: nextZ(list),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', showLabel: false }),
          def: { kind: 'perp_bisector', p1: p1Id, p2: p2.pointId },
        });
        return list;
      });
    }
    return;
  }

  if (activeToolId === 'construct-04') {
    if (pending.ids.length === 1 && hit?.objectType === 'line' && scene.objects.find((o) => o.id === pending.ids[0])?.type === 'line') {
      const l1 = pending.ids[0];
      const l2 = hit.objectId;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const list = [...prev];
        for (const idx of [0, 1] as const) {
          list.push({
            id: makeGeoId('ln'),
            type: 'line',
            name: generateNextName(list, 'lower'),
            visible: true,
            zIndex: nextZ(list),
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#dc2626', showLabel: false }),
            def: { kind: 'angle_bisector_2ln', l1, l2, index: idx },
          });
        }
        return list;
      });
      return;
    }
    if (pending.ids.length === 0 && hit?.objectType === 'line') {
      setPending({ points: [worldPos], ids: [hit.objectId] });
      return;
    }
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [p1, v] = pending.ids;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('ln'),
          type: 'line',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', showLabel: false }),
          def: { kind: 'angle_bisector_3pt', p1, vertexId: v, p3: p.pointId },
        },
      ]);
    }
    return;
  }

  if (activeToolId === 'construct-05') {
    if (pending.ids.length === 0) {
      const p = ensurePoint(scene.objects, worldPos, hit);
      if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
      setPending({ points: [p.pos], ids: [p.pointId] });
    } else {
      const ptId = pending.ids[0];
      setPending({ points: [], ids: [] });
      if (!hit || (hit.objectType !== 'circle' && hit.objectType !== 'function')) {
        setToast('Hãy chọn một đường tròn hoặc đồ thị hàm số.');
        return;
      }
      commitObjects((prev) => {
        const list = [...prev];
        const count = hit.objectType === 'function' ? 1 : 2;
        for (let idx = 0; idx < count; idx += 1) {
          list.push({
            id: makeGeoId('ln'),
            type: 'line',
            name: generateNextName(list, 'lower'),
            visible: true,
            zIndex: nextZ(list),
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#dc2626', showLabel: false }),
            def: { kind: 'tangent_point_curve', pointId: ptId, targetId: hit.objectId, index: idx as 0 | 1 },
          });
        }
        return list;
      });
    }
    return;
  }

  if (activeToolId === 'construct-06') {
    if (pending.ids.length === 0) {
      if (!hit || (hit.objectType !== 'point' && hit.objectType !== 'line')) {
        setToast('Hãy chọn một điểm hoặc một đường thẳng trước.');
        return;
      }
      setPending({ points: [hit.worldPos], ids: [hit.objectId] });
    } else {
      const refId = pending.ids[0];
      setPending({ points: [], ids: [] });
      if (!hit || (hit.objectType !== 'circle' && hit.objectType !== 'conic')) {
        setToast('Hãy chọn một đường tròn hoặc đường conic.');
        return;
      }
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('ln'),
          type: 'line',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', showLabel: false }),
          def: { kind: 'polar_or_diameter', refId, conicId: hit.objectId },
        },
      ]);
    }
    return;
  }

  if (activeToolId === 'construct-07') {
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    return;
  }

  if (activeToolId === 'construct-08') {
    if (pending.ids.length === 0) {
      if (hit?.objectType !== 'point') {
        setToast('Bước 1: Chọn một điểm phụ thuộc tạo quỹ tích.');
        return;
      }
      setPending({ points: [hit.worldPos], ids: [hit.objectId] });
    } else {
      const depId = pending.ids[0];
      setPending({ points: [], ids: [] });
      if (!hit || (hit.objectType !== 'point' && hit.objectType !== 'slider')) {
        setToast('Bước 2: Chọn một điểm đang chạy trên đối tượng.');
        return;
      }
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('loc'),
          type: 'locus',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', strokeWidth: 2 }),
          dependentPointId: depId,
          driverId: hit.objectId,
          samples: 96,
        },
      ], 'Đã dựng quỹ tích động.');
    }
    return;
  }

  // --- GROUP 4.5: POLYGONS ---
  if (activeToolId === 'polygon-01' || activeToolId === 'polygon-03' || activeToolId === 'polygon-04') {
    if (hit?.objectType === 'point' && pending.ids.length >= 3 && hit.objectId === pending.ids[0]) {
      const vertIds = [...pending.ids];
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const list = [...prev];
        let finalIds = vertIds;
        if (activeToolId === 'polygon-03' && vertIds.length >= 3) {
          // Convert vertices 3..n into rigid_poly_vertex relative to v0, v1!
          const p0 = resolved.points[vertIds[0]];
          const p1 = resolved.points[vertIds[1]];
          if (p0?.defined && p1?.defined) {
            const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
            finalIds = vertIds.map((vid, idx) => {
              if (idx < 2) return vid;
              const pv = resolved.points[vid];
              if (!pv?.defined) return vid;
              const dx = pv.x - p0.x;
              const dy = pv.y - p0.y;
              const localDx = dx * Math.cos(-ang) - dy * Math.sin(-ang);
              const localDy = dx * Math.sin(-ang) + dy * Math.cos(-ang);
              const targetIdx = list.findIndex((o) => o.id === vid);
              if (targetIdx >= 0 && list[targetIdx].type === 'point') {
                list[targetIdx] = {
                  ...list[targetIdx],
                  def: { kind: 'rigid_poly_vertex', p1: vertIds[0], p2: vertIds[1], localDx, localDy },
                };
              }
              return vid;
            });
          }
        } else if (activeToolId === 'polygon-04' && vertIds.length >= 3) {
          const p0 = resolved.points[vertIds[0]];
          if (p0?.defined) {
            finalIds = vertIds.map((vid, idx) => {
              if (idx === 0) return vid;
              const pv = resolved.points[vid];
              if (!pv?.defined) return vid;
              const targetIdx = list.findIndex((o) => o.id === vid);
              if (targetIdx >= 0 && list[targetIdx].type === 'point') {
                list[targetIdx] = {
                  ...list[targetIdx],
                  def: { kind: 'vector_poly_vertex', anchorId: vertIds[0], offsetDx: pv.x - p0.x, offsetDy: pv.y - p0.y },
                };
              }
              return vid;
            });
          }
        }
        list.push({
          id: makeGeoId('poly'),
          type: 'polygon',
          name: generateNextName(list, 'lower'),
          visible: true,
          zIndex: nextZ(list) - 10,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#9a3412', fill: '#ea580c', fillOpacity: 0.14 }),
          pointIds: finalIds,
          polyKind: activeToolId === 'polygon-03' ? 'rigid' : activeToolId === 'polygon-04' ? 'vector' : 'free',
        });
        return list;
      });
      return;
    }
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    return;
  }

  if (activeToolId === 'polygon-02') {
    if (pending.ids.length === 0) {
      const p1 = ensurePoint(scene.objects, worldPos, hit);
      if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
      setPending({ points: [p1.pos], ids: [p1.pointId] });
    } else {
      const p1Id = pending.ids[0];
      const p2 = ensurePoint(scene.objects, worldPos, hit);
      if (p2.added.length) commitObjects((prev) => [...prev, ...p2.added]);
      setPending({ points: [], ids: [] });
      openDialog({
        kind: 'number_prompt',
        title: 'Đa giác đều (Regular Polygon)',
        label: 'Nhập số đỉnh n (n ≥ 3, VD: 3, 4, 5, 6):',
        defaultValue: '5',
        onConfirm: (expr) => {
          const n = Math.max(3, Math.min(24, Math.round(safeEvalMath(expr) || 5)));
          commitObjects((prev) => {
            const list = [...prev];
            const vertIds = [p1Id, p2.pointId];
            for (let k = 2; k < n; k += 1) {
              const id = makeGeoId('pt');
              list.push({
                id,
                type: 'point',
                name: generateNextName(list, 'point'),
                visible: true,
                zIndex: nextZ(list) + 50,
                labelOffset: { x: 0, y: 0 },
                style: makeStyle({ fill: '#dc2626' }),
                def: { kind: 'regular_poly_vertex', p1: p1Id, p2: p2.pointId, sides: n, index: k },
              });
              vertIds.push(id);
            }
            list.push({
              id: makeGeoId('poly'),
              type: 'polygon',
              name: generateNextName(list, 'lower'),
              visible: true,
              zIndex: nextZ(list) - 10,
              labelOffset: { x: 0, y: 0 },
              style: makeStyle({ stroke: '#9a3412', fill: '#ea580c', fillOpacity: 0.14 }),
              pointIds: vertIds,
              polyKind: 'regular',
            });
            return list;
          });
        },
      });
    }
    return;
  }

  // --- GROUP 4.6: CIRCLES, ARCS, SECTORS ---
  if (activeToolId === 'circle-01' || activeToolId === 'circle-05') {
    if (pending.ids.length === 0) {
      const p1 = ensurePoint(scene.objects, worldPos, hit);
      if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
      setPending({ points: [p1.pos], ids: [p1.pointId] });
    } else {
      const p1Id = pending.ids[0];
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const p2 = ensurePoint(prev, worldPos, hit);
        const list = [...prev, ...p2.added];
        list.push({
          id: makeGeoId('cir'),
          type: 'circle',
          name: generateNextName(list, 'lower'),
          visible: true,
          zIndex: nextZ(list),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1e293b', fillOpacity: 0 }),
          def:
            activeToolId === 'circle-01'
              ? { kind: 'center_point', centerId: p1Id, throughId: p2.pointId }
              : { kind: 'semicircle', p1: p1Id, p2: p2.pointId },
        });
        return list;
      });
    }
    return;
  }

  if (activeToolId === 'circle-02') {
    const p1 = ensurePoint(scene.objects, worldPos, hit);
    if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
    openDialog({
      kind: 'number_prompt',
      title: 'Đường tròn biết tâm và bán kính',
      label: 'Nhập bán kính dương R (hoặc tên thanh trượt):',
      defaultValue: '2.5',
      onConfirm: (expr) => {
        commitObjects((prev) => [
          ...prev,
          {
            id: makeGeoId('cir'),
            type: 'circle',
            name: generateNextName(prev, 'lower'),
            visible: true,
            zIndex: nextZ(prev),
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#1e293b', fillOpacity: 0 }),
            def: { kind: 'center_radius', centerId: p1.pointId, radiusExpr: expr },
          },
        ]);
      },
    });
    return;
  }

  if (activeToolId === 'circle-03') {
    if (pending.ids.length === 0 && hit?.objectType === 'line') {
      setPending({ points: [worldPos], ids: [`seg:${hit.objectId}`] });
      return;
    }
    if (pending.ids.length === 1 && pending.ids[0].startsWith('seg:')) {
      const segId = pending.ids[0].slice(4);
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const c = ensurePoint(prev, worldPos, hit);
        const list = [...prev, ...c.added];
        list.push({
          id: makeGeoId('cir'),
          type: 'circle',
          name: generateNextName(list, 'lower'),
          visible: true,
          zIndex: nextZ(list),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', fillOpacity: 0 }),
          def: { kind: 'compass', p1: '', p2: '', centerId: c.pointId, refSegId: segId },
        });
        return list;
      });
      return;
    }
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [a, b] = pending.ids;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('cir'),
          type: 'circle',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', fillOpacity: 0 }),
          def: { kind: 'compass', p1: a, p2: b, centerId: p.pointId },
        },
      ]);
    }
    return;
  }

  if (['circle-04', 'circle-06', 'circle-07', 'circle-08', 'circle-09', 'plane-03'].includes(activeToolId)) {
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [p1, p2] = pending.ids;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('cir'),
          type: 'circle',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({
            stroke: '#1e293b',
            fill: '#3b82f6',
            fillOpacity: activeToolId === 'circle-08' || activeToolId === 'circle-09' ? 0.2 : 0,
          }),
          def:
            activeToolId === 'circle-04'
              ? { kind: 'three_points', p1, p2, p3: p.pointId }
              : activeToolId === 'circle-06' || activeToolId === 'circle-08' || activeToolId === 'plane-03'
                ? { kind: 'arc_center', centerId: p1, startId: p2, endId: p.pointId, sector: activeToolId === 'circle-08' }
                : { kind: 'arc_three_points', p1, p2, p3: p.pointId, sector: activeToolId === 'circle-09' },
        },
      ]);
    }
    return;
  }

  // --- GROUP 4.7: CONICS ---
  if (activeToolId === 'conic-01' || activeToolId === 'conic-02' || activeToolId === 'plane-04') {
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [f1, f2] = pending.ids;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('con'),
          type: 'conic',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1e293b' }),
          def:
            activeToolId === 'conic-02'
              ? { kind: 'hyperbola_foci', f1, f2, throughId: p.pointId }
              : { kind: 'ellipse_foci', f1, f2, throughId: p.pointId },
          toolTag: activeToolId,
        },
      ]);
    }
    return;
  }

  if (activeToolId === 'conic-03') {
    if (pending.ids.length === 0) {
      if (hit && (hit.objectType === 'point' || hit.objectType === 'line')) {
        setPending({ points: [hit.worldPos], ids: [hit.objectId] });
      } else {
        const p = ensurePoint(scene.objects, worldPos, null);
        commitObjects((prev) => [...prev, ...p.added]);
        setPending({ points: [p.pos], ids: [p.pointId] });
      }
    } else {
      const first = scene.objects.find((o) => o.id === pending.ids[0]);
      setPending({ points: [], ids: [] });
      let focusId = '';
      let directrixId = '';
      if (first?.type === 'point' && hit?.objectType === 'line') {
        focusId = first.id;
        directrixId = hit.objectId;
      } else if (first?.type === 'line') {
        directrixId = first.id;
        const p = ensurePoint(scene.objects, worldPos, hit);
        if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
        focusId = p.pointId;
      } else {
        setToast('Cần chọn 1 tiêu điểm và 1 đường thẳng làm đường chuẩn.');
        return;
      }
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('con'),
          type: 'conic',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626' }),
          def: { kind: 'parabola', focusId, directrixId },
        },
      ]);
    }
    return;
  }

  if (activeToolId === 'conic-04') {
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    const nextIds = [...pending.ids, p.pointId];
    if (nextIds.length < 5) {
      setPending({ points: [...pending.points, p.pos], ids: nextIds });
    } else {
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('con'),
          type: 'conic',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1e293b' }),
          def: { kind: 'five_points', pIds: nextIds as [string, string, string, string, string] },
        },
      ]);
    }
    return;
  }

  // --- GROUP 4.8: MEASURE & INSPECT ---
  if (activeToolId === 'measure-01' || activeToolId === 'plane-01') {
    if (pending.ids.length === 0 && hit?.objectType === 'polygon') {
      const polyObj = scene.objects.find((o) => o.id === hit.objectId);
      if (polyObj?.type === 'polygon' && polyObj.pointIds.length >= 3) {
        commitObjects((prev) => {
          const list = [...prev];
          const ids = polyObj.pointIds;
          for (let i = 0; i < ids.length; i += 1) {
            list.push({
              id: makeGeoId('ang'),
              type: 'angle',
              name: generateNextName(list, 'angle'),
              visible: true,
              zIndex: nextZ(list),
              labelOffset: { x: 0, y: 0 },
              style: makeStyle({ stroke: '#15803d', fill: '#16a34a', fillOpacity: 0.2 }),
              p1: ids[(i - 1 + ids.length) % ids.length],
              vertexId: ids[i],
              p3: ids[(i + 1) % ids.length],
              markOnly: activeToolId === 'plane-01',
            });
          }
          return list;
        });
        return;
      }
    }
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [p1, v] = pending.ids;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('ang'),
          type: 'angle',
          name: generateNextName(prev, 'angle'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', fill: '#ef4444', fillOpacity: 0.2 }),
          p1,
          vertexId: v,
          p3: p.pointId,
          markOnly: activeToolId === 'plane-01',
        },
      ]);
    }
    return;
  }

  if (activeToolId === 'measure-02') {
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length === 0) {
      setPending({ points: [p.pos], ids: [p.pointId] });
    } else {
      const legId = pending.ids[0];
      const vertexId = p.pointId;
      setPending({ points: [], ids: [] });
      openDialog({
        kind: 'number_prompt',
        title: 'Dựng góc có số đo cho trước',
        label: 'Nhập số đo góc (độ, VD: 45, 60, 90):',
        defaultValue: '45',
        showCcwToggle: true,
        onConfirm: (expr, ccw) => {
          commitObjects((prev) => {
            const endId = makeGeoId('pt');
            const list: GeoObject[] = [
              ...prev,
              {
                id: endId,
                type: 'point',
                name: generateNextName(prev, 'point'),
                visible: true,
                zIndex: nextZ(prev) + 50,
                labelOffset: { x: 0, y: 0 },
                style: makeStyle({ fill: '#dc2626' }),
                def: { kind: 'angle_given_end', legId, vertexId, angleDegExpr: expr, ccw },
              },
            ];
            list.push({
              id: makeGeoId('ang'),
              type: 'angle',
              name: generateNextName(list, 'angle'),
              visible: true,
              zIndex: nextZ(list),
              labelOffset: { x: 0, y: 0 },
              style: makeStyle({ stroke: '#dc2626', fill: '#ef4444', fillOpacity: 0.2 }),
              p1: legId,
              vertexId,
              p3: endId,
            });
            return list;
          });
        },
      });
    }
    return;
  }

  if (activeToolId === 'measure-03') {
    if (pending.ids.length === 0 && hit && ['line', 'circle', 'polygon'].includes(hit.objectType)) {
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('msr'),
          type: 'measurement',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev) + 20,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1e3a8a' }),
          measureKind: 'distance',
          targetIds: [hit.objectId],
          position: worldPos,
        },
      ]);
      return;
    }
    if (!hit || (hit.objectType !== 'point' && hit.objectType !== 'line')) {
      setToast('Chọn hai điểm, một đoạn thẳng, đường tròn hoặc đa giác.');
      return;
    }
    if (pending.ids.length === 0) {
      setPending({ points: [hit.worldPos], ids: [hit.objectId] });
    } else {
      const id1 = pending.ids[0];
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('msr'),
          type: 'measurement',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev) + 20,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1e3a8a' }),
          measureKind: 'distance',
          targetIds: [id1, hit.objectId],
          position: worldPos,
        },
      ]);
    }
    return;
  }

  if (activeToolId === 'measure-04') {
    if (!hit || !['polygon', 'circle', 'conic'].includes(hit.objectType)) {
      setToast('Bấm vào một đa giác, đường tròn hoặc elip để tính diện tích.');
      return;
    }
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('msr'),
        type: 'measurement',
        name: generateNextName(prev, 'lower'),
        visible: true,
        zIndex: nextZ(prev) + 20,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#15803d' }),
        measureKind: 'area',
        targetIds: [hit.objectId],
        position: worldPos,
      },
    ]);
    return;
  }

  if (activeToolId === 'measure-05') {
    if (!hit || hit.objectType !== 'line') {
      setToast('Bấm vào một đường thẳng, đoạn thẳng hoặc tia để đo hệ số góc.');
      return;
    }
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('msr'),
        type: 'measurement',
        name: generateNextName(prev, 'lower'),
        visible: true,
        zIndex: nextZ(prev) + 20,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#dc2626' }),
        measureKind: 'slope',
        targetIds: [hit.objectId],
        position: worldPos,
      },
    ]);
    return;
  }

  if (activeToolId === 'measure-06') {
    if (hit) {
      setPending({ points: [...pending.points, hit.worldPos], ids: [...pending.ids, hit.objectId] });
      setToast(`Đã thêm ${scene.objects.find((o) => o.id === hit.objectId)?.name || 'đối tượng'} vào danh sách. Nhấn Enter hoặc Hoàn tất để lưu.`);
    }
    return;
  }

  if (activeToolId === 'measure-07') {
    if (!hit) {
      setToast('Chọn hai đối tượng cần kiểm tra quan hệ.');
      return;
    }
    if (pending.ids.length === 0) {
      setPending({ points: [hit.worldPos], ids: [hit.objectId] });
    } else {
      const o1 = scene.objects.find((o) => o.id === pending.ids[0]);
      const o2 = scene.objects.find((o) => o.id === hit.objectId);
      setPending({ points: [], ids: [] });
      if (!o1 || !o2) return;
      const lines = describeGeometricRelation(
        o1.name,
        {
          kind: o1.type,
          line: resolved.lines[o1.id],
          circle: resolved.circles[o1.id],
          point: resolved.points[o1.id],
          area: resolved.polygonVertices[o1.id]?.area,
        },
        o2.name,
        {
          kind: o2.type,
          line: resolved.lines[o2.id],
          circle: resolved.circles[o2.id],
          point: resolved.points[o2.id],
          area: resolved.polygonVertices[o2.id]?.area,
        },
      );
      openDialog({ kind: 'relation_report', title: `Quan hệ giữa ${o1.name} và ${o2.name}`, lines });
    }
    return;
  }

  if (activeToolId === 'measure-08') {
    if (!hit || hit.objectType !== 'function') {
      setToast('Hãy bấm trực tiếp lên một đồ thị hàm số để khảo sát.');
      return;
    }
    const fnObj = scene.objects.find((o) => o.id === hit.objectId);
    if (fnObj?.type === 'function') {
      openDialog({ kind: 'function_inspector', funcName: fnObj.name, expression: fnObj.expression, sliders: resolved.sliders });
    }
    return;
  }

  // --- GROUP 4.9: TRANSFORMATIONS (plus oxy-08 Quay) ---
  if (['transform-01', 'transform-02', 'transform-03', 'transform-04', 'transform-05', 'transform-06', 'oxy-08'].includes(activeToolId)) {
    if (pending.ids.length === 0) {
      if (!hit || !['point', 'line', 'circle', 'conic', 'polygon'].includes(hit.objectType)) {
        setToast('Bước 1: Chọn đối tượng cần biến hình (điểm, đoạn/đường, đường tròn, conic hoặc đa giác).');
        return;
      }
      setPending({ points: [hit.worldPos], ids: [hit.objectId] });
      return;
    }
    const srcId = pending.ids[0];
    setPending({ points: [], ids: [] });

    const applyTransformObj = (tr: TransformSpec) => {
      commitObjects((prev) => {
        const src = prev.find((o) => o.id === srcId);
        if (!src) return prev;
        const list = [...prev];
        if (src.type === 'point') {
          const def =
            tr.kind === 'reflect_line'
              ? { kind: 'reflect_line' as const, sourceId: src.id, lineId: tr.lineId }
              : tr.kind === 'reflect_point'
                ? { kind: 'reflect_point' as const, sourceId: src.id, centerId: tr.centerId }
                : tr.kind === 'reflect_circle'
                  ? { kind: 'reflect_circle' as const, sourceId: src.id, circleId: tr.circleId }
                  : tr.kind === 'rotate'
                    ? { kind: 'rotate' as const, sourceId: src.id, centerId: tr.centerId, angleDegExpr: tr.angleDegExpr }
                    : tr.kind === 'translate'
                      ? { kind: 'translate' as const, sourceId: src.id, vectorId: tr.vectorId }
                      : { kind: 'dilate' as const, sourceId: src.id, centerId: tr.centerId, factorExpr: tr.factorExpr };
          list.push({
            id: makeGeoId('pt'),
            type: 'point',
            name: `${src.name}'`,
            visible: true,
            zIndex: nextZ(list) + 50,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ fill: '#dc2626' }),
            def,
          });
        } else if (src.type === 'line') {
          list.push({
            id: makeGeoId('ln'),
            type: 'line',
            name: `${src.name}'`,
            visible: true,
            zIndex: nextZ(list),
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#dc2626' }),
            def: { kind: 'transformed', sourceId: src.id, transform: tr },
          });
        } else if (src.type === 'circle') {
          list.push({
            id: makeGeoId('cir'),
            type: 'circle',
            name: `${src.name}'`,
            visible: true,
            zIndex: nextZ(list),
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#dc2626', fillOpacity: 0 }),
            def: { kind: 'transformed', sourceId: src.id, transform: tr },
          });
        } else if (src.type === 'conic') {
          list.push({
            id: makeGeoId('con'),
            type: 'conic',
            name: `${src.name}'`,
            visible: true,
            zIndex: nextZ(list),
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#dc2626' }),
            def: { kind: 'transformed', sourceId: src.id, transform: tr },
          });
        } else if (src.type === 'polygon') {
          const newVids: string[] = [];
          for (const vid of src.pointIds) {
            const origV = prev.find((o) => o.id === vid);
            const nid = makeGeoId('pt');
            const def =
              tr.kind === 'reflect_line'
                ? { kind: 'reflect_line' as const, sourceId: vid, lineId: tr.lineId }
                : tr.kind === 'reflect_point'
                  ? { kind: 'reflect_point' as const, sourceId: vid, centerId: tr.centerId }
                  : tr.kind === 'reflect_circle'
                    ? { kind: 'reflect_circle' as const, sourceId: vid, circleId: tr.circleId }
                    : tr.kind === 'rotate'
                      ? { kind: 'rotate' as const, sourceId: vid, centerId: tr.centerId, angleDegExpr: tr.angleDegExpr }
                      : tr.kind === 'translate'
                        ? { kind: 'translate' as const, sourceId: vid, vectorId: tr.vectorId }
                        : { kind: 'dilate' as const, sourceId: vid, centerId: tr.centerId, factorExpr: tr.factorExpr };
            list.push({
              id: nid,
              type: 'point',
              name: `${origV?.name || 'P'}'`,
              visible: true,
              zIndex: nextZ(list) + 50,
              labelOffset: { x: 0, y: 0 },
              style: makeStyle({ fill: '#dc2626' }),
              def,
            });
            newVids.push(nid);
          }
          list.push({
            id: makeGeoId('poly'),
            type: 'polygon',
            name: `${src.name}'`,
            visible: true,
            zIndex: nextZ(list) - 10,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#dc2626', fill: '#ef4444', fillOpacity: 0.14 }),
            pointIds: newVids,
            polyKind: 'free',
          });
        }
        return list;
      });
    };

    if (activeToolId === 'transform-01') {
      if (hit?.objectType !== 'line') { setToast('Hãy chọn một đường thẳng làm trục đối xứng.'); return; }
      applyTransformObj({ kind: 'reflect_line', lineId: hit.objectId });
    } else if (activeToolId === 'transform-02') {
      const c = ensurePoint(scene.objects, worldPos, hit);
      if (c.added.length) commitObjects((prev) => [...prev, ...c.added]);
      applyTransformObj({ kind: 'reflect_point', centerId: c.pointId });
    } else if (activeToolId === 'transform-03') {
      if (hit?.objectType !== 'circle') { setToast('Hãy chọn một đường tròn làm đường tròn nghịch đảo.'); return; }
      applyTransformObj({ kind: 'reflect_circle', circleId: hit.objectId });
    } else if (activeToolId === 'transform-04' || activeToolId === 'oxy-08') {
      const c = ensurePoint(scene.objects, worldPos, hit);
      if (c.added.length) commitObjects((prev) => [...prev, ...c.added]);
      openDialog({
        kind: 'number_prompt',
        title: 'Quay quanh điểm',
        label: 'Nhập góc quay (độ, VD: 90, -45 hoặc tên thanh trượt):',
        defaultValue: '90',
        allowNegative: true,
        showCcwToggle: true,
        onConfirm: (expr, ccw) => {
          applyTransformObj({ kind: 'rotate', centerId: c.pointId, angleDegExpr: ccw ? expr : `-(${expr})` });
        },
      });
    } else if (activeToolId === 'transform-05') {
      if (hit?.objectType !== 'line') { setToast('Hãy chọn một vectơ hoặc đoạn thẳng tịnh tiến.'); return; }
      applyTransformObj({ kind: 'translate', vectorId: hit.objectId });
    } else if (activeToolId === 'transform-06') {
      const c = ensurePoint(scene.objects, worldPos, hit);
      if (c.added.length) commitObjects((prev) => [...prev, ...c.added]);
      openDialog({
        kind: 'number_prompt',
        title: 'Phép vị tự (Dilate from Point)',
        label: 'Nhập tỉ số vị tự k (VD: 2, 0.5, -1 hoặc tên thanh trượt):',
        defaultValue: '2',
        allowNegative: true,
        onConfirm: (expr) => {
          applyTransformObj({ kind: 'dilate', centerId: c.pointId, factorExpr: expr });
        },
      });
    }
    return;
  }

  // --- GROUP 4.10: CONTROLS & ANNOTATIONS ---
  if (activeToolId === 'control-01') {
    openDialog({
      kind: 'slider_create',
      position: worldPos,
      defaultName: generateNextName(scene.objects, 'slider'),
      onConfirm: (cfg) => {
        commitObjects((prev) => [
          ...prev,
          {
            id: makeGeoId('sl'),
            type: 'slider',
            name: cfg.name,
            visible: true,
            zIndex: nextZ(prev) + 60,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle(),
            value: cfg.value,
            min: cfg.min,
            max: cfg.max,
            step: cfg.step,
            position: worldPos,
          },
        ]);
      },
    });
    return;
  }

  if (activeToolId === 'control-02') {
    openDialog({
      kind: 'text_create',
      position: worldPos,
      onConfirm: (content, isLatex) => {
        commitObjects((prev) => [
          ...prev,
          {
            id: makeGeoId('txt'),
            type: 'text',
            name: generateNextName(prev, 'other'),
            visible: true,
            zIndex: nextZ(prev) + 40,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ fontSize: 15 }),
            content,
            isLatex,
            position: worldPos,
          },
        ]);
      },
    });
    return;
  }

  if (activeToolId === 'control-03') {
    requestImageFileUpload(worldPos);
    return;
  }

  if (activeToolId === 'control-04' || activeToolId === 'control-05' || activeToolId === 'control-06') {
    const widgetKind = activeToolId === 'control-04' ? 'button' : activeToolId === 'control-05' ? 'checkbox' : 'inputbox';
    openDialog({
      kind: 'control_widget',
      widgetKind,
      position: worldPos,
      objects: scene.objects.filter((o) => o.type !== 'control_widget'),
      onConfirm: (cfg) => {
        commitObjects((prev) => [
          ...prev,
          {
            id: makeGeoId('ctl'),
            type: 'control_widget',
            name: cfg.label,
            visible: true,
            zIndex: nextZ(prev) + 70,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle(),
            widgetKind,
            label: cfg.label,
            position: worldPos,
            targetIds: cfg.targetIds,
            actionKind: cfg.actionKind,
            checked: true,
          },
        ]);
      },
    });
    return;
  }

  // --- GROUP 4.11: OXY ---
  if (activeToolId === 'oxy-01') {
    const p = ensurePoint(scene.objects, worldPos, hit);
    commitObjects((prev) => [
      ...prev,
      ...p.added,
      {
        id: makeGeoId('oxy'),
        type: 'oxy_annotation',
        name: `Dóng(${prev.find((o) => o.id === p.pointId)?.name || p.added[0]?.name || 'P'})`,
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#475569', lineStyle: 'dashed' }),
        subKind: 'dong_truc',
        pointId: p.pointId,
      },
    ]);
    return;
  }

  if (activeToolId === 'oxy-02') {
    if (hit?.objectType === 'line') {
      commitObjects((prev) =>
        prev.map((o) =>
          o.id === hit.objectId
            ? { ...o, style: { ...o.style, tickMarks: (((o.style.tickMarks || 0) + 1) % 4) as ObjectStyle['tickMarks'] } }
            : o,
        ),
        'Đã đổi ký hiệu đoạn bằng nhau (| / || / |||).',
      );
    } else {
      setToast('Bấm lên đoạn thẳng để xoay vòng ký hiệu |, ||, |||.');
    }
    return;
  }

  if (activeToolId === 'oxy-03') {
    openDialog({
      kind: 'oxy_axes_config',
      onConfirm: (cfg) => {
        commitObjects((prev) => [
          ...prev,
          {
            id: makeGeoId('oxy'),
            type: 'oxy_annotation',
            name: 'TrucOxy',
            visible: true,
            zIndex: 1,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#111827' }),
            subKind: 'truc_oxy',
            origin: { x: 0, y: 0 },
            ...cfg,
          },
        ]);
      },
    });
    return;
  }

  if (activeToolId === 'oxy-04' || activeToolId === 'oxy-05' || activeToolId === 'oxy-07' || activeToolId === 'oxy-11') {
    const op =
      activeToolId === 'oxy-04'
        ? 'union'
        : activeToolId === 'oxy-05'
          ? 'complement'
          : activeToolId === 'oxy-07'
            ? 'intersect'
            : 'domain';
    openDialog({
      kind: 'oxy_interval',
      op,
      yPos: Math.round(worldPos.y * 2) / 2,
      onConfirm: (intervals, exprLabel) => {
        commitObjects((prev) => [
          ...prev,
          {
            id: makeGeoId('oxy'),
            type: 'oxy_annotation',
            name: exprLabel,
            visible: true,
            zIndex: nextZ(prev),
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#1d4ed8' }),
            subKind: 'interval_set',
            xMin: -6,
            xMax: 6,
            yPos: Math.round(worldPos.y * 2) / 2,
            intervals,
            setOp: op,
            setExpression: exprLabel,
          },
        ]);
      },
    });
    return;
  }

  if (activeToolId === 'oxy-09') {
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('oxy'),
        type: 'oxy_annotation',
        name: 'TrucSo',
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#111827' }),
        subKind: 'truc_so',
        xMin: Math.round(worldPos.x) - 5,
        xMax: Math.round(worldPos.x) + 5,
        yPos: Math.round(worldPos.y * 2) / 2,
        step: 1,
      },
    ]);
    return;
  }

  if (activeToolId === 'oxy-10') {
    if (hit?.objectType === 'polygon') {
      commitObjects((prev) =>
        prev.map((o) =>
          o.id === hit.objectId
            ? {
                ...o,
                style: {
                  ...o.style,
                  hatchPattern: o.style.hatchPattern === 'diagonal' ? 'none' : 'diagonal',
                  fillOpacity: 0.35,
                },
              }
            : o,
        ),
        'Đã tô/gạch chéo miền đa giác.',
      );
      return;
    }
    const fns = scene.objects
      .filter((o): o is Extract<GeoObject, { type: 'function' }> => o.type === 'function')
      .map((f) => ({ id: f.id, name: f.name, expression: f.expression }));
    openDialog({
      kind: 'oxy_region',
      functions: fns,
      onConfirm: (cfg) => {
        commitObjects((prev) => [
          ...prev,
          {
            id: makeGeoId('oxy'),
            type: 'oxy_annotation',
            name: `Mien[${cfg.from};${cfg.to}]`,
            visible: true,
            zIndex: 2,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ fill: '#3b82f6', fillOpacity: 0.28, hatchPattern: cfg.hatch }),
            subKind: 'region_fill',
            funcId: cfg.funcId,
            func2Id: cfg.func2Id,
            regionFrom: cfg.from,
            regionTo: cfg.to,
          },
        ]);
      },
    });
    return;
  }

  if (activeToolId === 'oxy-12') {
    const xv = Math.round(worldPos.x * 2) / 2;
    const yv = Math.round(worldPos.y * 2) / 2;
    openDialog({
      kind: 'oxy_endpoint',
      xVal: xv,
      yPos: yv,
      onConfirm: (markKind) => {
        commitObjects((prev) => [
          ...prev,
          {
            id: makeGeoId('oxy'),
            type: 'oxy_annotation',
            name: `DauXD(${xv})`,
            visible: true,
            zIndex: nextZ(prev) + 30,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#1d4ed8' }),
            subKind: 'endpoint_mark',
            coordValue: xv,
            yPos: yv,
            markKind,
          },
        ]);
      },
    });
    return;
  }

  if (activeToolId === 'oxy-13' || activeToolId === 'oxy-14' || activeToolId === 'oxy-15' || activeToolId === 'oxy-16') {
    const axis = activeToolId === 'oxy-14' || activeToolId === 'oxy-16' ? 'y' : 'x';
    const subKind = activeToolId === 'oxy-15' || activeToolId === 'oxy-16' ? 'axis_tick' : 'axis_label';
    const rawVal = axis === 'x' ? Math.round(worldPos.x * 2) / 2 : Math.round(worldPos.y * 2) / 2;
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('oxy'),
        type: 'oxy_annotation',
        name: `${subKind === 'axis_tick' ? 'Tick' : 'So'}${axis.toUpperCase()}(${rawVal})`,
        visible: true,
        zIndex: nextZ(prev) + 15,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#111827' }),
        subKind,
        axis,
        coordValue: rawVal,
      },
    ]);
    return;
  }

  // --- GROUP 4.12: 2D SPECIAL SHAPES ---
  if (activeToolId === 'plane-10' || activeToolId === 'plane-09') {
    // H.Vuong & H.Thoi (2 base points)
    if (pending.ids.length === 0) {
      const p1 = ensurePoint(scene.objects, worldPos, hit);
      if (p1.added.length) commitObjects((prev) => [...prev, ...p1.added]);
      setPending({ points: [p1.pos], ids: [p1.pointId] });
    } else {
      const p1Id = pending.ids[0];
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const p2 = ensurePoint(prev, worldPos, hit);
        const list = [...prev, ...p2.added];
        const p3Id = makeGeoId('pt');
        const p4Id = makeGeoId('pt');
        const isSquare = activeToolId === 'plane-10';
        list.push({
          id: p3Id,
          type: 'point',
          name: generateNextName(list, 'point'),
          visible: true,
          zIndex: nextZ(list) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: '#dc2626' }),
          def: isSquare
            ? { kind: 'square_vertex', p1: p1Id, p2: p2.pointId, index: 2 }
            : { kind: 'rhombus_vertex', p1: p1Id, p2: p2.pointId, angleDeg: 60, index: 2 },
        });
        list.push({
          id: p4Id,
          type: 'point',
          name: generateNextName(list, 'point'),
          visible: true,
          zIndex: nextZ(list) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: '#dc2626' }),
          def: isSquare
            ? { kind: 'square_vertex', p1: p1Id, p2: p2.pointId, index: 3 }
            : { kind: 'rhombus_vertex', p1: p1Id, p2: p2.pointId, angleDeg: 60, index: 3 },
        });
        list.push({
          id: makeGeoId('poly'),
          type: 'polygon',
          name: generateNextName(list, 'lower'),
          visible: true,
          zIndex: nextZ(list) - 10,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1e293b', fill: '#3b82f6', fillOpacity: 0.1 }),
          pointIds: [p1Id, p2.pointId, p3Id, p4Id],
          polyKind: 'special2d',
          toolTag: activeToolId,
        });
        return list;
      });
    }
    return;
  }

  if (['plane-06', 'plane-07', 'plane-08', 'plane-14', 'plane-19'].includes(activeToolId)) {
    // H.Thang, H.ThangCan, H.ThangVuong, BinhHanh, H.ChuNhat (3 control points)
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [p1, p2] = pending.ids;
      const p3 = p.pointId;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => {
        const list = [...prev];
        if (activeToolId === 'plane-14') {
          // Parallelogram ABCD with D = A + C - B
          const dId = makeGeoId('pt');
          list.push({
            id: dId,
            type: 'point',
            name: generateNextName(list, 'point'),
            visible: true,
            zIndex: nextZ(list) + 50,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ fill: '#dc2626' }),
            def: { kind: 'parallelogram_vertex', p1, p2, p3 },
          });
          list.push({
            id: makeGeoId('poly'),
            type: 'polygon',
            name: generateNextName(list, 'lower'),
            visible: true,
            zIndex: nextZ(list) - 10,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#1e293b', fill: '#3b82f6', fillOpacity: 0.1 }),
            pointIds: [p1, p2, p3, dId],
            polyKind: 'special2d',
            toolTag: activeToolId,
          });
        } else {
          const cId = makeGeoId('pt');
          const dId = makeGeoId('pt');
          const mode = activeToolId === 'plane-07' ? 'isosceles' : activeToolId === 'plane-08' ? 'right' : 'general';
          list.push({
            id: cId,
            type: 'point',
            name: generateNextName(list, 'point'),
            visible: true,
            zIndex: nextZ(list) + 50,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ fill: '#dc2626' }),
            def:
              activeToolId === 'plane-19'
                ? { kind: 'rect_vertex', p1, p2, heightPointId: p3, index: 2 }
                : { kind: 'trapezoid_vertex', p1, p2, topPointId: p3, mode, ratio: 0.58, index: 2 },
          });
          list.push({
            id: dId,
            type: 'point',
            name: generateNextName(list, 'point'),
            visible: true,
            zIndex: nextZ(list) + 50,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ fill: '#dc2626' }),
            def:
              activeToolId === 'plane-19'
                ? { kind: 'rect_vertex', p1, p2, heightPointId: p3, index: 3 }
                : { kind: 'trapezoid_vertex', p1, p2, topPointId: p3, mode, ratio: 0.58, index: 3 },
          });
          list.push({
            id: makeGeoId('poly'),
            type: 'polygon',
            name: generateNextName(list, 'lower'),
            visible: true,
            zIndex: nextZ(list) - 10,
            labelOffset: { x: 0, y: 0 },
            style: makeStyle({ stroke: '#1e293b', fill: '#3b82f6', fillOpacity: 0.1 }),
            pointIds: [p1, p2, cId, dId],
            polyKind: 'special2d',
            toolTag: activeToolId,
          });
        }
        return list;
      });
    }
    return;
  }

  if (activeToolId === 'plane-11' || activeToolId === 'plane-12' || activeToolId === 'plane-13') {
    const buildTriangleCircle = (a: string, b: string, c: string) => {
      commitObjects((prev) => {
        const list = [...prev];
        const centerId = makeGeoId('pt');
        const centerKind =
          activeToolId === 'plane-11' ? 'circumcenter' : activeToolId === 'plane-12' ? 'incenter' : 'excenter';
        const circleKind =
          activeToolId === 'plane-11' ? 'three_points' : activeToolId === 'plane-12' ? 'incircle' : 'excircle';
        list.push({
          id: centerId,
          type: 'point',
          name: activeToolId === 'plane-11' ? 'O' : activeToolId === 'plane-12' ? 'I' : 'J',
          visible: true,
          zIndex: nextZ(list) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: '#dc2626' }),
          def: { kind: centerKind, p1: a, p2: b, p3: c },
        });
        list.push({
          id: makeGeoId('cir'),
          type: 'circle',
          name: generateNextName(list, 'lower'),
          visible: true,
          zIndex: nextZ(list),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1d4ed8', fillOpacity: 0 }),
          def: { kind: circleKind, p1: a, p2: b, p3: c },
          toolTag: activeToolId,
        });
        return list;
      });
    };

    if (pending.ids.length === 0 && hit?.objectType === 'polygon') {
      const polyObj = scene.objects.find((o) => o.id === hit.objectId);
      if (polyObj?.type === 'polygon' && polyObj.pointIds.length >= 3) {
        buildTriangleCircle(polyObj.pointIds[0], polyObj.pointIds[1], polyObj.pointIds[2]);
        return;
      }
    }
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [a, b] = pending.ids;
      setPending({ points: [], ids: [] });
      buildTriangleCircle(a, b, p.pointId);
    }
    return;
  }

  if (['plane-02', 'plane-05', 'plane-15', 'plane-16', 'plane-17'].includes(activeToolId)) {
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [centerId, rxHandleId] = pending.ids;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('con'),
          type: 'conic',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1e293b' }),
          def: {
            kind: 'ellipse_axes',
            centerId,
            rxHandleId,
            ryHandleId: p.pointId,
            vertical: activeToolId === 'plane-16' || activeToolId === 'plane-17',
            halfOnly: activeToolId === 'plane-05' || activeToolId === 'plane-17',
            arcOnly: activeToolId === 'plane-02',
            startDeg: activeToolId === 'plane-02' ? 20 : activeToolId === 'plane-17' ? -90 : 0,
            endDeg: activeToolId === 'plane-02' ? 160 : activeToolId === 'plane-17' ? 90 : 180,
          },
          toolTag: activeToolId,
        },
      ]);
    }
    return;
  }

  if (activeToolId === 'plane-18') {
    if (hit?.objectType !== 'circle') {
      setToast('Chọn lần lượt hai đường tròn để dựng tiếp tuyến chung.');
      return;
    }
    if (pending.ids.length === 0) {
      setPending({ points: [hit.worldPos], ids: [hit.objectId] });
    } else {
      const c1 = pending.ids[0];
      const c2 = hit.objectId;
      setPending({ points: [], ids: [] });
      if (c1 === c2) return;
      commitObjects((prev) => {
        const list = [...prev];
        for (const tangentType of ['external', 'internal'] as const) {
          for (const index of [0, 1] as const) {
            list.push({
              id: makeGeoId('ln'),
              type: 'line',
              name: generateNextName(list, 'lower'),
              visible: true,
              zIndex: nextZ(list),
              labelOffset: { x: 0, y: 0 },
              style: makeStyle({ stroke: tangentType === 'external' ? '#1d4ed8' : '#dc2626', showLabel: false }),
              def: { kind: 'common_tangent', c1, c2, tangentType, index },
            });
          }
        }
        return list;
      }, 'Đã dựng tất cả các tiếp tuyến chung thực của hai đường tròn.');
    }
    return;
  }

  // --- GROUP 4.13: 3D SOLIDS + GocV + NetDut ---
  if (activeToolId === 'solid-13') {
    if (hit?.objectType === 'solid3d' && hit.solidEdgeKey) {
      commitObjects((prev) =>
        prev.map((o) => {
          if (o.id !== hit.objectId || o.type !== 'solid3d') return o;
          const cur = o.edgeDashOverrides[hit.solidEdgeKey!];
          const nextStyle = cur === 'dashed' ? 'solid' : 'dashed';
          return { ...o, edgeDashOverrides: { ...o.edgeDashOverrides, [hit.solidEdgeKey!]: nextStyle } };
        }),
        'Đã chuyển nét liền / nét đứt cho cạnh 3D.',
      );
      return;
    }
    if (hit?.objectType === 'solid3d' && hit.solidVertexKey) {
      const refs = pending.solidVertexRefs || [];
      if (refs.length === 0) {
        setPending({ points: [hit.worldPos], ids: [], solidVertexRefs: [{ solidId: hit.objectId, vertexKey: hit.solidVertexKey, worldPos: hit.worldPos }] });
        setToast('Chọn đỉnh thứ 2 trên cùng khối 3D để nối đoạn nét đứt phụ.');
      } else if (refs[0].solidId === hit.objectId && refs[0].vertexKey !== hit.solidVertexKey) {
        const from = refs[0].vertexKey;
        const to = hit.solidVertexKey;
        setPending({ points: [], ids: [] });
        commitObjects((prev) =>
          prev.map((o) =>
            o.id === hit.objectId && o.type === 'solid3d'
              ? { ...o, extraEdges: [...(o.extraEdges || []), { from, to, lineStyle: 'dashed' }] }
              : o,
          ),
          `Đã nối đoạn nét đứt ${from}${to}.`,
        );
      }
      return;
    }
    if (hit && ['line', 'circle', 'conic', 'polygon', 'polyline'].includes(hit.objectType)) {
      commitObjects((prev) =>
        prev.map((o) =>
          o.id === hit.objectId
            ? { ...o, style: { ...o.style, lineStyle: o.style.lineStyle === 'dashed' ? 'solid' : 'dashed' } }
            : o,
        ),
        'Đã chuyển nét liền ↔ nét đứt.',
      );
      return;
    }
    setToast('Bấm vào một cạnh/đoạn/cung để chuyển nét liền ↔ nét đứt, hoặc bấm 2 đỉnh khối 3D để nối nét đứt.');
    return;
  }

  if (activeToolId === 'solid-02') {
    // GocV: works on BOTH 3D solid vertices AND 2D points!
    if (hit?.objectType === 'solid3d' && hit.solidVertexKey) {
      const refs = [...(pending.solidVertexRefs || []), { solidId: hit.objectId, vertexKey: hit.solidVertexKey, worldPos: hit.worldPos }];
      if (refs.length < 3) {
        setPending({ points: refs.map((r) => r.worldPos), ids: [], solidVertexRefs: refs });
      } else {
        setPending({ points: [], ids: [] });
        if (refs[0].solidId === refs[1].solidId && refs[1].solidId === refs[2].solidId) {
          commitObjects((prev) =>
            prev.map((o) =>
              o.id === refs[0].solidId && o.type === 'solid3d'
                ? {
                    ...o,
                    rightAngles: [...(o.rightAngles || []), { a: refs[0].vertexKey, vertex: refs[1].vertexKey, b: refs[2].vertexKey }],
                  }
                : o,
            ),
            'Đã đánh dấu góc vuông phối cảnh 3D.',
          );
        }
      }
      return;
    }
    const p = ensurePoint(scene.objects, worldPos, hit);
    if (p.added.length) commitObjects((prev) => [...prev, ...p.added]);
    if (pending.ids.length < 2) {
      setPending({ points: [...pending.points, p.pos], ids: [...pending.ids, p.pointId] });
    } else {
      const [p1, v] = pending.ids;
      setPending({ points: [], ids: [] });
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('ang'),
          type: 'angle',
          name: generateNextName(prev, 'angle'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', angleMark: 'right' }),
          p1,
          vertexId: v,
          p3: p.pointId,
          markOnly: true,
        },
      ], 'Đã đặt dấu góc vuông.');
    }
    return;
  }

  const solidKindMap: Record<string, SolidKind> = {
    'solid-01': 'chop_tu_giac',
    'solid-03': 'hinh_cau',
    'solid-04': 'chop_bh',
    'solid-05': 'chop_tam_giac',
    'solid-06': 'hinh_hop',
    'solid-07': 'lang_tru_tam_giac',
    'solid-08': 'lang_tru_tu_giac',
    'solid-09': 'hinh_non',
    'solid-10': 'hinh_tru',
    'solid-11': 'hinh_tru_nghieng',
    'solid-12': 'hinh_tru_xien',
  };
  if (solidKindMap[activeToolId]) {
    const kind = solidKindMap[activeToolId];
    const cfg = getDefaultSolidConfig(kind, worldPos);
    const id = makeGeoId('s3d');
    commitObjects((prev) => [
      ...prev,
      {
        id,
        name: generateNextName(prev, 'solid'),
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#111827', strokeWidth: 1.9 }),
        ...cfg,
      },
    ], 'Đã tạo khối 3D! Chọn công cụ Move rồi kéo trực tiếp trên khối để xoay góc nhìn 3D.');
    ctx.setSelectedId(id);
    return;
  }

  // --- GROUP 4.14: S.ĐỒ (DIAGRAMS & TREE DIAGRAMS) ---
  const boxMap: Record<string, { boxStyle: DiagramBoxStyle; variantSet: 1 | 2 }> = {
    'diagram-01': { boxStyle: 'double', variantSet: 1 },
    'diagram-02': { boxStyle: 'shadow', variantSet: 1 },
    'diagram-03': { boxStyle: 'oval', variantSet: 1 },
    'diagram-04': { boxStyle: 'square', variantSet: 1 },
    'diagram-05': { boxStyle: 'double', variantSet: 2 },
    'diagram-06': { boxStyle: 'shadow', variantSet: 2 },
    'diagram-07': { boxStyle: 'oval', variantSet: 2 },
    'diagram-08': { boxStyle: 'square', variantSet: 2 },
  };
  if (boxMap[activeToolId]) {
    const { boxStyle, variantSet } = boxMap[activeToolId];
    const id = makeGeoId('node');
    commitObjects((prev) => [
      ...prev,
      {
        id,
        type: 'diagram_node',
        name: generateNextName(prev, 'node'),
        visible: true,
        zIndex: nextZ(prev) + 20,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: variantSet === 2 ? '#b91c1c' : '#dc2626', strokeWidth: variantSet === 2 ? 2.4 : 1.8 }),
        boxStyle,
        variantSet,
        position: worldPos,
        width: 2.3,
        height: 0.95,
        text: 'Biến cố A',
        toolId: activeToolId,
      },
    ]);
    ctx.setSelectedId(id);
    return;
  }

  const branchMap: Record<string, { count: number; edgeKind: 'straight' | 'elbow_horizontal' }> = {
    'diagram-09': { count: 2, edgeKind: 'straight' },
    'diagram-10': { count: 3, edgeKind: 'straight' },
    'diagram-11': { count: 2, edgeKind: 'elbow_horizontal' },
    'diagram-12': { count: 3, edgeKind: 'elbow_horizontal' },
    'diagram-13': { count: 4, edgeKind: 'elbow_horizontal' },
    'diagram-14': { count: 5, edgeKind: 'elbow_horizontal' },
  };
  if (branchMap[activeToolId]) {
    const { count, edgeKind } = branchMap[activeToolId];
    commitObjects((prev) => {
      const list = [...prev];
      let parentNode = hit?.objectType === 'diagram_node' ? list.find((o) => o.id === hit.objectId) : undefined;
      if (!parentNode || parentNode.type !== 'diagram_node') {
        const pid = makeGeoId('node');
        parentNode = {
          id: pid,
          type: 'diagram_node',
          name: generateNextName(list, 'node'),
          visible: true,
          zIndex: nextZ(list) + 20,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', strokeWidth: 1.8 }),
          boxStyle: 'oval',
          variantSet: 1,
          position: worldPos,
          width: 2.0,
          height: 0.9,
          text: 'Bắt đầu',
          toolId: activeToolId,
        };
        list.push(parentNode);
      }

      const spacingY = count >= 4 ? 1.3 : 1.7;
      const startY = parentNode.position.y + ((count - 1) * spacingY) / 2;
      const childX = parentNode.position.x + 4.0;
      const defaultProb = `1/${count}`;

      for (let i = 0; i < count; i += 1) {
        const cid = makeGeoId('node');
        const cName = generateNextName(list, 'node');
        list.push({
          id: cid,
          type: 'diagram_node',
          name: cName,
          visible: true,
          zIndex: nextZ(list) + 20,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', strokeWidth: 1.8 }),
          boxStyle: 'square',
          variantSet: 1,
          position: { x: childX, y: startY - i * spacingY },
          width: 2.1,
          height: 0.88,
          text: `Nhánh ${i + 1}`,
          toolId: activeToolId,
        });
        list.push({
          id: makeGeoId('edge'),
          type: 'diagram_edge',
          name: `Nối ${parentNode.name}-${cName}`,
          visible: true,
          zIndex: nextZ(list) + 5,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#dc2626', strokeWidth: 1.8 }),
          fromNodeId: parentNode.id,
          toNodeId: cid,
          branchLabel: defaultProb,
          edgeKind,
        });
      }
      return list;
    }, `Đã tạo ${count} nhánh sơ đồ cây (chọn nhánh để sửa xác suất, kéo khung để sắp xếp lại).`);
  }
}

export function finishPolylineOrBestFit(ctx: ToolActionContext): void {
  const { activeToolId, pending, commitObjects, setPending, setToast } = ctx;
  if (pending.ids.length < 2) {
    setPending({ points: [], ids: [] });
    return;
  }
  const ids = [...pending.ids];
  setPending({ points: [], ids: [] });

  if (activeToolId === 'line-05') {
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('pl'),
        type: 'polyline',
        name: generateNextName(prev, 'lower'),
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#dc2626' }),
        pointIds: ids,
      },
    ]);
  } else if (activeToolId === 'construct-07') {
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('ln'),
        type: 'line',
        name: generateNextName(prev, 'lower'),
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#dc2626' }),
        def: { kind: 'best_fit', pointIds: ids },
      },
    ], 'Đã dựng đường hồi quy tuyến tính.');
  } else if (activeToolId === 'measure-06') {
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('lst'),
        type: 'list',
        name: `L${prev.filter((o) => o.type === 'list').length + 1}`,
        visible: true,
        zIndex: 0,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle(),
        itemIds: ids,
      },
    ], `Đã tạo danh sách gồm ${ids.length} đối tượng.`);
  } else {
    setToast('');
  }
}

export function applyFreehandStroke(
  ctx: Pick<ToolActionContext, 'commitObjects'>,
  pts: Vec2[],
  mode: 'shape' | 'pen',
): void {
  if (mode === 'pen') {
    ctx.commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('ink'),
        type: 'freehand',
        name: generateNextName(prev, 'other'),
        visible: true,
        zIndex: nextZ(prev) + 30,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#dc2626', strokeWidth: 2.2 }),
        points: pts,
      },
    ]);
    return;
  }

  const recognized = recognizeFreehandStroke(pts);
  ctx.commitObjects((prev) => {
    const list = [...prev];
    if (recognized.kind === 'segment') {
      const id1 = makeGeoId('pt');
      const id2 = makeGeoId('pt');
      list.push(
        { id: id1, type: 'point', name: generateNextName(list, 'point'), visible: true, zIndex: nextZ(list) + 50, labelOffset: { x: 0, y: 0 }, style: makeStyle({ fill: '#1d4ed8' }), def: { kind: 'free', x: recognized.p1.x, y: recognized.p1.y } },
      );
      list.push(
        { id: id2, type: 'point', name: generateNextName(list, 'point'), visible: true, zIndex: nextZ(list) + 50, labelOffset: { x: 0, y: 0 }, style: makeStyle({ fill: '#1d4ed8' }), def: { kind: 'free', x: recognized.p2.x, y: recognized.p2.y } },
      );
      list.push({ id: makeGeoId('ln'), type: 'line', name: generateNextName(list, 'lower'), visible: true, zIndex: nextZ(list), labelOffset: { x: 0, y: 0 }, style: makeStyle({ showLabel: false }), def: { kind: 'two_points', p1: id1, p2: id2, subKind: 'segment' } });
    } else if (recognized.kind === 'circle') {
      const cid = makeGeoId('pt');
      list.push({ id: cid, type: 'point', name: generateNextName(list, 'point'), visible: true, zIndex: nextZ(list) + 50, labelOffset: { x: 0, y: 0 }, style: makeStyle({ fill: '#1d4ed8' }), def: { kind: 'free', x: recognized.cx, y: recognized.cy } });
      list.push({ id: makeGeoId('cir'), type: 'circle', name: generateNextName(list, 'lower'), visible: true, zIndex: nextZ(list), labelOffset: { x: 0, y: 0 }, style: makeStyle({ fillOpacity: 0 }), def: { kind: 'center_radius', centerId: cid, radiusExpr: String(Math.round(recognized.r * 100) / 100) } });
    } else if (recognized.kind === 'polygon') {
      const vids: string[] = [];
      for (const v of recognized.vertices) {
        const vid = makeGeoId('pt');
        list.push({ id: vid, type: 'point', name: generateNextName(list, 'point'), visible: true, zIndex: nextZ(list) + 50, labelOffset: { x: 0, y: 0 }, style: makeStyle({ fill: '#1d4ed8' }), def: { kind: 'free', x: v.x, y: v.y } });
        vids.push(vid);
      }
      list.push({ id: makeGeoId('poly'), type: 'polygon', name: generateNextName(list, 'lower'), visible: true, zIndex: nextZ(list) - 10, labelOffset: { x: 0, y: 0 }, style: makeStyle({ stroke: '#9a3412', fill: '#ea580c', fillOpacity: 0.14 }), pointIds: vids, polyKind: 'free' });
    } else {
      list.push({ id: makeGeoId('ink'), type: 'freehand', name: generateNextName(list, 'other'), visible: true, zIndex: nextZ(list) + 30, labelOffset: { x: 0, y: 0 }, style: makeStyle({ stroke: '#dc2626' }), points: pts });
    }
    return list;
  }, recognized.kind === 'freehand' ? 'Đã lưu nét vẽ tự do.' : `Đã nhận dạng thành ${recognized.kind === 'circle' ? 'đường tròn' : recognized.kind === 'segment' ? 'đoạn thẳng' : 'đa giác'}.`);
}

export function executeInputBarText(
  raw: string,
  scene: DrawingScene,
  resolved: ResolvedScene,
  commitObjects: (updater: (prev: GeoObject[]) => GeoObject[]) => void,
): { ok: boolean; message?: string } {
  const parsed = parseInputBarCommand(raw, resolved.sliders);
  if ('error' in parsed) {
    return { ok: false, message: parsed.error };
  }

  if (parsed.kind === 'point' || parsed.kind === 'complex') {
    commitObjects((prev) => {
      const existingIdx = parsed.name ? prev.findIndex((o) => o.name === parsed.name && o.type === 'point') : -1;
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = {
          ...(copy[existingIdx] as Extract<GeoObject, { type: 'point' }>),
          def: parsed.kind === 'complex' ? { kind: 'complex', x: parsed.x, y: parsed.y } : { kind: 'free', x: parsed.x, y: parsed.y },
        };
        return copy;
      }
      return [
        ...prev,
        {
          id: makeGeoId('pt'),
          type: 'point',
          name: parsed.name || generateNextName(prev, 'point'),
          visible: true,
          zIndex: nextZ(prev) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: parsed.kind === 'complex' ? '#7c3aed' : '#1d4ed8' }),
          def: parsed.kind === 'complex' ? { kind: 'complex', x: parsed.x, y: parsed.y } : { kind: 'free', x: parsed.x, y: parsed.y },
        },
      ];
    });
    return { ok: true };
  }

  if (parsed.kind === 'slider') {
    commitObjects((prev) => {
      const existingIdx = prev.findIndex((o) => o.name === parsed.name && o.type === 'slider');
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = { ...(copy[existingIdx] as Extract<GeoObject, { type: 'slider' }>), value: parsed.value };
        return copy;
      }
      return [
        ...prev,
        {
          id: makeGeoId('sl'),
          type: 'slider',
          name: parsed.name,
          visible: true,
          zIndex: nextZ(prev) + 60,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle(),
          value: parsed.value,
          min: Math.min(-5, Math.floor(parsed.value - 5)),
          max: Math.max(5, Math.ceil(parsed.value + 5)),
          step: 0.1,
          position: { x: -5, y: 3.5 - prev.filter((o) => o.type === 'slider').length * 1.1 },
        },
      ];
    });
    return { ok: true, message: `Đã đặt thanh trượt ${parsed.name} = ${parsed.value}` };
  }

  if (parsed.kind === 'function') {
    const palette = ['#1d4ed8', '#dc2626', '#15803d', '#9333ea', '#ea580c'];
    commitObjects((prev) => {
      const fnCount = prev.filter((o) => o.type === 'function').length;
      return [
        ...prev,
        {
          id: makeGeoId('fn'),
          type: 'function',
          name: parsed.name || generateNextName(prev, 'func'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: palette[fnCount % palette.length], strokeWidth: 2.2 }),
          expression: parsed.expression,
        },
      ];
    });
    return { ok: true };
  }

  if (parsed.kind === 'implicit_line') {
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('ln'),
        type: 'line',
        name: parsed.name || generateNextName(prev, 'lower'),
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#1e293b' }),
        def: { kind: 'implicit', a: parsed.a, b: parsed.b, c: parsed.c },
      },
    ]);
    return { ok: true };
  }

  if (parsed.kind === 'implicit_circle') {
    commitObjects((prev) => {
      const cid = makeGeoId('pt');
      const list: GeoObject[] = [
        ...prev,
        {
          id: cid,
          type: 'point',
          name: generateNextName(prev, 'point'),
          visible: true,
          zIndex: nextZ(prev) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: '#1d4ed8' }),
          def: { kind: 'free', x: parsed.cx, y: parsed.cy },
        },
      ];
      list.push({
        id: makeGeoId('cir'),
        type: 'circle',
        name: generateNextName(list, 'lower'),
        visible: true,
        zIndex: nextZ(list),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#1d4ed8', fillOpacity: 0 }),
        def: { kind: 'center_radius', centerId: cid, radiusExpr: String(parsed.r) },
      });
      return list;
    });
    return { ok: true };
  }

  if (parsed.kind === 'interval_set') {
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('oxy'),
        type: 'oxy_annotation',
        name: parsed.rawLabel,
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#1d4ed8' }),
        subKind: 'interval_set',
        xMin: -6,
        xMax: 6,
        yPos: 0,
        intervals: parsed.intervals,
        setOp: parsed.op,
        setExpression: parsed.rawLabel,
      },
    ]);
    return { ok: true };
  }

  // Named commands like Midpoint(A,B), Polygon(A,B,C), Circle(A,B,C), Roots(f), Area(poly)
  const fnLower = parsed.fn.toLowerCase();
  const findByName = (nm: string) => scene.objects.find((o) => o.name.toLowerCase() === nm.toLowerCase());

  if ((fnLower === 'midpoint' || fnLower === 'trungdiem') && parsed.args.length === 2) {
    const a = findByName(parsed.args[0]);
    const b = findByName(parsed.args[1]);
    if (!a || !b) return { ok: false, message: 'Không tìm thấy hai điểm đã nhập.' };
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('pt'),
        type: 'point',
        name: generateNextName(prev, 'point'),
        visible: true,
        zIndex: nextZ(prev) + 50,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ fill: '#dc2626', labelMode: 'name_value' }),
        def: { kind: 'midpoint_points', p1: a.id, p2: b.id },
      },
    ]);
    return { ok: true };
  }

  if ((fnLower === 'polygon' || fnLower === 'dagiac') && parsed.args.length >= 3) {
    const pts = parsed.args.map(findByName).filter((o): o is GeoObject => Boolean(o && o.type === 'point'));
    if (pts.length < 3) return { ok: false, message: 'Cần nhập tên ít nhất 3 điểm đã có (VD: Polygon(A,B,C)).' };
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('poly'),
        type: 'polygon',
        name: generateNextName(prev, 'lower'),
        visible: true,
        zIndex: nextZ(prev) - 10,
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#9a3412', fill: '#ea580c', fillOpacity: 0.14 }),
        pointIds: pts.map((p) => p.id),
        polyKind: 'free',
      },
    ]);
    return { ok: true };
  }

  if ((fnLower === 'circle' || fnLower === 'duongtron') && parsed.args.length >= 2) {
    const a = findByName(parsed.args[0]);
    if (!a || a.type !== 'point') return { ok: false, message: 'Không tìm thấy điểm đầu tiên.' };
    if (parsed.args.length === 3) {
      const b = findByName(parsed.args[1]);
      const c = findByName(parsed.args[2]);
      if (!b || !c) return { ok: false, message: 'Cần 3 điểm hợp lệ.' };
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('cir'),
          type: 'circle',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1d4ed8', fillOpacity: 0 }),
          def: { kind: 'three_points', p1: a.id, p2: b.id, p3: c.id },
        },
      ]);
      return { ok: true };
    }
    const bObj = findByName(parsed.args[1]);
    if (bObj?.type === 'point') {
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('cir'),
          type: 'circle',
          name: generateNextName(prev, 'lower'),
          visible: true,
          zIndex: nextZ(prev),
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ stroke: '#1d4ed8', fillOpacity: 0 }),
          def: { kind: 'center_point', centerId: a.id, throughId: bObj.id },
        },
      ]);
      return { ok: true };
    }
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('cir'),
        type: 'circle',
        name: generateNextName(prev, 'lower'),
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ stroke: '#1d4ed8', fillOpacity: 0 }),
        def: { kind: 'center_radius', centerId: a.id, radiusExpr: parsed.args[1] },
      },
    ]);
    return { ok: true };
  }

  if ((fnLower === 'roots' || fnLower === 'nghiem') && parsed.args.length === 1) {
    const fnObj = findByName(parsed.args[0]);
    if (!fnObj || fnObj.type !== 'function') return { ok: false, message: 'Không tìm thấy hàm số đã nhập.' };
    const rts = findFunctionRoots(fnObj.expression, resolved.sliders, -12, 12);
    if (rts.length === 0) return { ok: false, message: 'Không tìm thấy nghiệm thực trong vùng hiển thị.' };
    commitObjects((prev) => {
      const next = [...prev];
      rts.forEach((_r, idx) => {
        next.push({
          id: makeGeoId('pt'),
          type: 'point',
          name: generateNextName(next, 'point'),
          visible: true,
          zIndex: nextZ(next) + 50,
          labelOffset: { x: 0, y: 0 },
          style: makeStyle({ fill: '#dc2626', labelMode: 'name_value' }),
          def: { kind: 'root', funcId: fnObj.id, index: idx },
        });
      });
      return next;
    });
    return { ok: true, message: `Tìm thấy ${rts.length} nghiệm.` };
  }

  if ((fnLower === 'segment' || fnLower === 'doanthang' || fnLower === 'line' || fnLower === 'duongthang') && parsed.args.length === 2) {
    const a = findByName(parsed.args[0]);
    const b = findByName(parsed.args[1]);
    if (!a || !b) return { ok: false, message: 'Không tìm thấy hai điểm.' };
    const subKind = fnLower === 'line' || fnLower === 'duongthang' ? 'line' : 'segment';
    commitObjects((prev) => [
      ...prev,
      {
        id: makeGeoId('ln'),
        type: 'line',
        name: generateNextName(prev, 'lower'),
        visible: true,
        zIndex: nextZ(prev),
        labelOffset: { x: 0, y: 0 },
        style: makeStyle({ showLabel: false }),
        def: { kind: 'two_points', p1: a.id, p2: b.id, subKind },
      },
    ]);
    return { ok: true };
  }

  return { ok: false, message: `Lệnh "${parsed.fn}" chưa được hỗ trợ trong ô Nhập. Thử: Midpoint(A,B), Polygon(A,B,C), Circle(A,B,C), Roots(f).` };
}

export function deleteObjectAndDependents(objects: GeoObject[], rootId: string): GeoObject[] {
  const deps = findDependentObjects(objects, rootId);
  const removeSet = new Set([rootId, ...deps.map((d) => d.id)]);
  return objects.filter((o) => !removeSet.has(o.id));
}
