import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CopyPlus,
  Download,
  FilePlus2,
  FileUp,
  FolderOpen,
  Maximize,
  Minimize,
  PanelLeft,
  Save,
} from 'lucide-react';
import {
  DEFAULT_STYLE,
  DEFAULT_VIEWPORT,
  type DrawingScene,
  type GeoObject,
  type ObjectStyle,
  type SavedDrawingRecord,
  type Vec2,
  type ViewportState,
} from './types';
import { findDependentObjects, generateNextName, makeGeoId, resolveScene } from './engine/dependencyResolver';
import { paramOfPointOnLine } from './engine/geometry2d';
import {
  applyFreehandStroke,
  deleteObjectAndDependents,
  executeInputBarText,
  finishPolylineOrBestFit,
  getStepPromptForTool,
  handleCanvasToolClick,
  type PendingToolStep,
} from './engine/toolController';
import { VeHinhNavIcon } from './icons/ToolIcons';
import { Toolbar } from './components/Toolbar';
import { InputBar } from './components/InputBar';
import { AlgebraPanel } from './components/AlgebraPanel';
import { GraphicsCanvas, type CanvasHitTarget } from './components/GraphicsCanvas';
import { StylePropertiesBar } from './components/StylePropertiesBar';
import { SaveLoadModal } from './components/SaveLoadModal';
import { ExportModal } from './components/ExportModal';
import { InsertIntoExamModal, type ActiveDraftBridge } from './components/InsertIntoExamModal';
import { ToolDialogs, type ActiveToolDialog } from './components/ToolDialogs';

export interface VeHinhPageProps {
  onBack: () => void;
  hasActiveExamEditor?: boolean;
  activeDraftBridge?: ActiveDraftBridge | null;
}

function createEmptyScene(): DrawingScene {
  return {
    schemaVersion: 1,
    objects: [],
    viewport: { ...DEFAULT_VIEWPORT },
  };
}

export const VeHinhPage: React.FC<VeHinhPageProps> = ({
  onBack,
  hasActiveExamEditor = false,
  activeDraftBridge = null,
}) => {
  const [scene, setScene] = useState<DrawingScene>(createEmptyScene);
  const [historyPast, setHistoryPast] = useState<DrawingScene[]>([]);
  const [historyFuture, setHistoryFuture] = useState<DrawingScene[]>([]);

  const [drawingId, setDrawingId] = useState<string | null>(null);
  const [drawingTitle, setDrawingTitle] = useState<string>('Bản vẽ mới');
  const [isDirty, setIsDirty] = useState(false);

  const [activeToolId, setActiveToolId] = useState<string>('move-01');
  const [openGroupKey, setOpenGroupKey] = useState<string | null>(null);
  const [labelLang, setLabelLang] = useState<'orig' | 'vi'>('orig');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingToolStep>({ points: [], ids: [] });
  const [toast, setToast] = useState<string>('');

  const [showAlgebra, setShowAlgebra] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
  );
  const [algebraWidth, setAlgebraWidth] = useState<number>(240);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({ width: 960, height: 600 });

  // Modals
  const [saveLoadModal, setSaveLoadModal] = useState<'save' | 'save_as' | 'open' | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showInsertModal, setShowInsertModal] = useState(false);
  const [toolDialog, setToolDialog] = useState<ActiveToolDialog | null>(null);
  const [leaveConfirm, setLeaveConfirm] = useState<'back' | 'new' | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const imageUploadRef = useRef<HTMLInputElement>(null);
  const imageTargetWorldRef = useRef<Vec2>({ x: -2, y: 2 });
  const dragSnapshotRef = useRef<DrawingScene | null>(null);

  const resolved = useMemo(() => {
    const halfW = viewportSize.width / 2;
    const ppuX = scene.viewport.pixelsPerUnitX || 48;
    const xMin = Math.min(-12, (-halfW - scene.viewport.originX) / ppuX - 2);
    const xMax = Math.max(12, (halfW - scene.viewport.originX) / ppuX + 2);
    return resolveScene(scene, [xMin, xMax]);
  }, [scene, viewportSize.width]);

  const selectedObj = useMemo(
    () => (selectedId ? scene.objects.find((o) => o.id === selectedId) || null : null),
    [scene.objects, selectedId],
  );

  // Push undo snapshot before committing a scene change
  const pushCommit = useCallback((updater: (prev: DrawingScene) => DrawingScene, toastMsg?: string) => {
    setScene((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;
      setHistoryPast((p) => [...p.slice(-59), prev]);
      setHistoryFuture([]);
      setIsDirty(true);
      return next;
    });
    if (toastMsg !== undefined) setToast(toastMsg);
  }, []);

  const commitObjects = useCallback(
    (updater: (prev: GeoObject[]) => GeoObject[], toastMsg?: string) => {
      pushCommit((s) => ({ ...s, objects: updater(s.objects) }), toastMsg);
    },
    [pushCommit],
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setScene((cur) => {
        setHistoryFuture((f) => [cur, ...f.slice(0, 59)]);
        return previous;
      });
      setIsDirty(true);
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setScene((cur) => {
        setHistoryPast((p) => [...p.slice(-59), cur]);
        return next;
      });
      setIsDirty(true);
      return future.slice(1);
    });
  }, []);

  const handleRequestDelete = useCallback(
    (id: string) => {
      const target = scene.objects.find((o) => o.id === id);
      if (!target) return;
      const deps = findDependentObjects(scene.objects, id);
      if (deps.length > 0) {
        setToolDialog({
          kind: 'confirm_delete',
          rootObj: target,
          dependents: deps,
          onConfirm: () => {
            commitObjects((prev) => deleteObjectAndDependents(prev, id), `Đã xóa ${target.name} và ${deps.length} đối tượng phụ thuộc.`);
            if (selectedId === id) setSelectedId(null);
          },
        });
      } else {
        commitObjects((prev) => prev.filter((o) => o.id !== id), `Đã xóa ${target.name}.`);
        if (selectedId === id) setSelectedId(null);
      }
    },
    [scene.objects, commitObjects, selectedId],
  );

  // Slider animation timer (strictly cleaned up when leaving page!)
  const hasAnimatingSlider = useMemo(
    () => scene.objects.some((o) => o.type === 'slider' && o.animating),
    [scene.objects],
  );
  useEffect(() => {
    if (!hasAnimatingSlider) return;
    const timer = window.setInterval(() => {
      setScene((prev) => ({
        ...prev,
        objects: prev.objects.map((o) => {
          if (o.type !== 'slider' || !o.animating) return o;
          let nextVal = o.value + o.step;
          if (nextVal > o.max) nextVal = o.min;
          return { ...o, value: Math.round(nextVal * 1000) / 1000 };
        }),
      }));
    }, 60);
    return () => window.clearInterval(timer);
  }, [hasAnimatingSlider]);

  // Lock browser zoom outside the graphics canvas: ONLY the drawing canvas may zoom!
  // Toolbar, header, InputBar, AlgebraPanel, and page chrome remain fixed at 100%.
  useEffect(() => {
    const isInsideCanvas = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest('[data-ve-hinh-canvas="true"]'));

    const onWindowWheel = (e: WheelEvent) => {
      if ((e.ctrlKey || e.metaKey) && !isInsideCanvas(e.target)) {
        e.preventDefault();
      }
    };

    const onWindowTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 1 && !isInsideCanvas(e.target)) {
        e.preventDefault();
      }
    };

    const onWindowGesture = (e: Event) => {
      if (!isInsideCanvas(e.target)) {
        e.preventDefault();
      }
    };

    const onZoomShortcutKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key;
      if (k === '+' || k === '=' || k === '-' || k === '_' || k === '0') {
        e.preventDefault();
        setScene((prev) => {
          const vp = prev.viewport;
          if (k === '0') {
            return { ...prev, viewport: { ...vp, originX: 0, originY: 0, pixelsPerUnitX: 48, pixelsPerUnitY: 48 } };
          }
          const factor = k === '+' || k === '=' ? 1.18 : 0.85;
          const nextX = Math.max(12, Math.min(260, vp.pixelsPerUnitX * factor));
          const nextY = Math.max(12, Math.min(260, vp.pixelsPerUnitY * factor));
          const actualFactor = nextX / vp.pixelsPerUnitX;
          return {
            ...prev,
            viewport: {
              ...vp,
              originX: vp.originX * actualFactor,
              originY: vp.originY * actualFactor,
              pixelsPerUnitX: nextX,
              pixelsPerUnitY: nextY,
            },
          };
        });
      }
    };

    window.addEventListener('wheel', onWindowWheel, { passive: false, capture: true });
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('gesturestart', onWindowGesture, { passive: false });
    window.addEventListener('gesturechange', onWindowGesture, { passive: false });
    window.addEventListener('keydown', onZoomShortcutKey, { capture: true });
    return () => {
      window.removeEventListener('wheel', onWindowWheel, { capture: true } as EventListenerOptions);
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('gesturestart', onWindowGesture);
      window.removeEventListener('gesturechange', onWindowGesture);
      window.removeEventListener('keydown', onZoomShortcutKey, { capture: true } as EventListenerOptions);
    };
  }, []);

  // Scoped keyboard shortcuts (ONLY when focus is NOT in input/textarea/select)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const inEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement)?.isContentEditable;

      if (e.key === 'Escape') {
        if (openGroupKey) {
          e.preventDefault();
          setOpenGroupKey(null);
          return;
        }
        if (pending.ids.length > 0 || pending.points.length > 0) {
          e.preventDefault();
          setPending({ points: [], ids: [] });
          setToast('Đã hủy bước dựng đang thực hiện.');
          return;
        }
        return;
      }

      if (inEditable) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Enter' && pending.ids.length >= 2) {
        e.preventDefault();
        finishPolylineOrBestFit({
          scene,
          resolved,
          activeToolId,
          pending,
          commitObjects,
          setPending,
          setSelectedId,
          setToast,
          openDialog: setToolDialog,
          requestImageFileUpload: () => {},
          requestDeleteObject: handleRequestDelete,
        });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        handleRequestDelete(selectedId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openGroupKey, pending, handleUndo, handleRedo, scene, resolved, activeToolId, commitObjects, selectedId, handleRequestDelete]);

  // Fullscreen sync
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && rootRef.current) {
        await rootRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback: already full viewport
    }
  };

  // Drag handlers with smooth live preview + single undo commit on release
  const handleDragPoint = useCallback(
    (pointId: string, worldPos: Vec2, isFinal: boolean) => {
      if (!dragSnapshotRef.current) dragSnapshotRef.current = scene;
      setScene((prev) => ({
        ...prev,
        objects: prev.objects.map((o) => {
          if (o.id !== pointId || o.type !== 'point') return o;
          if (o.def.kind === 'free' || o.def.kind === 'complex') {
            return { ...o, def: { ...o.def, x: worldPos.x, y: worldPos.y } };
          }
          if (o.def.kind === 'on_object') {
            const targetId = o.def.targetId;
            const target = prev.objects.find((t) => t.id === targetId);
            let param = o.def.param;
            if (target?.type === 'line' && resolved.lines[target.id]?.defined) {
              param = paramOfPointOnLine(resolved.lines[target.id], worldPos);
            } else if (target?.type === 'circle' && resolved.circles[target.id]?.defined) {
              const rc = resolved.circles[target.id];
              param = Math.atan2(worldPos.y - rc.cy, worldPos.x - rc.cx);
            } else if (target?.type === 'function') {
              param = worldPos.x;
            }
            return { ...o, def: { ...o.def, param } };
          }
          if (o.def.kind === 'segment_length_end') {
            const st = resolved.points[o.def.startId];
            if (st?.defined) {
              return { ...o, def: { ...o.def, angleRad: Math.atan2(worldPos.y - st.y, worldPos.x - st.x) } };
            }
          }
          return o;
        }),
      }));
      if (isFinal && dragSnapshotRef.current) {
        const snap = dragSnapshotRef.current;
        dragSnapshotRef.current = null;
        setHistoryPast((p) => [...p.slice(-59), snap]);
        setHistoryFuture([]);
        setIsDirty(true);
      }
    },
    [scene, resolved],
  );

  const handleDragDiagramNode = useCallback(
    (nodeId: string, worldPos: Vec2, isFinal: boolean) => {
      if (!dragSnapshotRef.current) dragSnapshotRef.current = scene;
      setScene((prev) => ({
        ...prev,
        objects: prev.objects.map((o) => (o.id === nodeId && o.type === 'diagram_node' ? { ...o, position: worldPos } : o)),
      }));
      if (isFinal && dragSnapshotRef.current) {
        const snap = dragSnapshotRef.current;
        dragSnapshotRef.current = null;
        setHistoryPast((p) => [...p.slice(-59), snap]);
        setHistoryFuture([]);
        setIsDirty(true);
      }
    },
    [scene],
  );

  const handleDragSolidMove = useCallback(
    (solidId: string, center: Vec2, isFinal: boolean) => {
      if (!dragSnapshotRef.current) dragSnapshotRef.current = scene;
      setScene((prev) => ({
        ...prev,
        objects: prev.objects.map((o) => (o.id === solidId && o.type === 'solid3d' ? { ...o, center } : o)),
      }));
      if (isFinal && dragSnapshotRef.current) {
        const snap = dragSnapshotRef.current;
        dragSnapshotRef.current = null;
        setHistoryPast((p) => [...p.slice(-59), snap]);
        setHistoryFuture([]);
        setIsDirty(true);
      }
    },
    [scene],
  );

  const handleDragSolidRotate = useCallback(
    (solidId: string, yawDeg: number, pitchDeg: number, isFinal: boolean) => {
      if (!dragSnapshotRef.current) dragSnapshotRef.current = scene;
      setScene((prev) => ({
        ...prev,
        objects: prev.objects.map((o) => (o.id === solidId && o.type === 'solid3d' ? { ...o, yawDeg, pitchDeg } : o)),
      }));
      if (isFinal && dragSnapshotRef.current) {
        const snap = dragSnapshotRef.current;
        dragSnapshotRef.current = null;
        setHistoryPast((p) => [...p.slice(-59), snap]);
        setHistoryFuture([]);
        setIsDirty(true);
      }
    },
    [scene],
  );

  const handleDragTextOrImage = useCallback(
    (objId: string, pos: Vec2, isFinal: boolean) => {
      if (!dragSnapshotRef.current) dragSnapshotRef.current = scene;
      setScene((prev) => ({
        ...prev,
        objects: prev.objects.map((o) => (o.id === objId && (o.type === 'text' || o.type === 'image') ? { ...o, position: pos } : o)),
      }));
      if (isFinal && dragSnapshotRef.current) {
        const snap = dragSnapshotRef.current;
        dragSnapshotRef.current = null;
        setHistoryPast((p) => [...p.slice(-59), snap]);
        setHistoryFuture([]);
        setIsDirty(true);
      }
    },
    [scene],
  );

  const handleImageFilePicked = (file: File | undefined) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setToast('Chỉ hỗ trợ nạp bản sao ảnh PNG, JPG hoặc WebP làm lớp nền.');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setToast('Ảnh quá lớn (tối đa 3MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:image/')) return;
      commitObjects((prev) => [
        ...prev,
        {
          id: makeGeoId('img'),
          type: 'image',
          name: file.name.slice(0, 24),
          visible: true,
          zIndex: 0,
          labelOffset: { x: 0, y: 0 },
          style: { ...DEFAULT_STYLE },
          dataUrl,
          position: imageTargetWorldRef.current,
          widthUnits: 5,
          heightUnits: 3.5,
          opacity: 0.75,
          isBackgroundLayer: true,
        },
      ], 'Đã chèn bản sao ảnh làm lớp nền tham chiếu (không sửa tệp gốc).');
    };
    reader.readAsDataURL(file);
  };

  const handleFitView = () => {
    const pts: Vec2[] = [];
    for (const o of scene.objects) {
      if (!o.visible) continue;
      if (o.type === 'point' && resolved.points[o.id]?.defined) pts.push(resolved.points[o.id]);
      else if (o.type === 'diagram_node') pts.push(o.position);
      else if (o.type === 'solid3d') {
        pts.push({ x: o.center.x - 3, y: o.center.y - 2 }, { x: o.center.x + 3, y: o.center.y + 4 });
      }
    }
    if (pts.length === 0) {
      setScene((prev) => ({ ...prev, viewport: { ...prev.viewport, originX: 0, originY: 0, pixelsPerUnitX: 48, pixelsPerUnitY: 48 } }));
      return;
    }
    const minX = Math.min(...pts.map((p) => p.x)) - 2;
    const maxX = Math.max(...pts.map((p) => p.x)) + 2;
    const minY = Math.min(...pts.map((p) => p.y)) - 2;
    const maxY = Math.max(...pts.map((p) => p.y)) + 2;
    const spanX = Math.max(4, maxX - minX);
    const spanY = Math.max(4, maxY - minY);
    const ppu = Math.max(18, Math.min(100, Math.min((viewportSize.width * 0.78) / spanX, (viewportSize.height * 0.78) / spanY)));
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    setScene((prev) => ({
      ...prev,
      viewport: {
        ...prev.viewport,
        pixelsPerUnitX: ppu,
        pixelsPerUnitY: ppu,
        originX: -midX * ppu,
        originY: midY * ppu,
      },
    }));
  };

  const requestNewDrawing = () => {
    if (isDirty && scene.objects.length > 0) {
      setLeaveConfirm('new');
      return;
    }
    setScene(createEmptyScene());
    setHistoryPast([]);
    setHistoryFuture([]);
    setDrawingId(null);
    setDrawingTitle('Bản vẽ mới');
    setSelectedId(null);
    setPending({ points: [], ids: [] });
    setIsDirty(false);
    setToast('Đã mở trang vẽ trắng mới.');
  };

  const requestGoBack = () => {
    if (isDirty && scene.objects.length > 0) {
      setLeaveConfirm('back');
      return;
    }
    onBack();
  };

  // Resize left Algebra panel divider
  const startResizeAlgebra = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = algebraWidth;
    const onMove = (ev: PointerEvent) => {
      setAlgebraWidth(Math.max(170, Math.min(420, startW + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const toolCtx = {
    scene,
    resolved,
    activeToolId,
    pending,
    commitObjects,
    setPending,
    setSelectedId,
    setToast,
    openDialog: setToolDialog,
    requestImageFileUpload: (pos: Vec2) => {
      imageTargetWorldRef.current = pos;
      imageUploadRef.current?.click();
    },
    requestDeleteObject: handleRequestDelete,
  };

  return (
    <div
      ref={rootRef}
      style={{ touchAction: 'pan-x pan-y' }}
      className="h-screen w-screen flex flex-col bg-[#f4f5f7] text-slate-900 overflow-hidden"
    >
      {/* Hidden input for Image tool */}
      <input
        ref={imageUploadRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          handleImageFilePicked(e.target.files?.[0]);
          e.currentTarget.value = '';
        }}
      />

      {/* Top Action Header Bar (cleanly responsive on desktop & mobile — zero overlap) */}
      <header className="bg-[#16204b] text-white px-2.5 sm:px-3.5 py-1.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 sm:gap-2 shrink-0 select-none">
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <button
            type="button"
            onClick={requestGoBack}
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-1.5 text-xs font-bold text-white cursor-pointer shrink-0"
            title={hasActiveExamEditor ? 'Quay lại đề đang soạn (giữ nguyên bản nháp)' : 'Quay lại màn hình chính'}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Quay lại</span>
          </button>

          <div className="flex items-center gap-1.5 min-w-0">
            <VeHinhNavIcon className="w-5 h-5 text-[#22d3ee] shrink-0" />
            <span className="font-extrabold text-xs sm:text-sm tracking-tight truncate">
              Vẽ hình Toán học
            </span>
            <span className="hidden md:inline text-[11px] text-slate-300 truncate max-w-[200px]">
              · {drawingTitle}
              {isDirty ? ' *' : ''}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar max-w-full sm:max-w-none w-full sm:w-auto justify-end pt-0.5 sm:pt-0 border-t border-white/10 sm:border-t-0">
          <button
            type="button"
            onClick={() => setShowAlgebra((v) => !v)}
            title="Hiện / Ẩn bảng Đại số"
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] font-bold cursor-pointer ${
              showAlgebra ? 'bg-white/20 text-white' : 'bg-white/10 hover:bg-white/15 text-slate-200'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Đại số</span>
          </button>

          <button
            type="button"
            onClick={requestNewDrawing}
            title="Tạo hình mới"
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2 py-1.5 text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Hình mới</span>
          </button>

          <button
            type="button"
            onClick={() => setSaveLoadModal('open')}
            title="Mở bản vẽ đã lưu hoặc nhập .vhjson"
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2 py-1.5 text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Mở bản vẽ</span>
          </button>

          <button
            type="button"
            onClick={() => setSaveLoadModal('save')}
            title="Lưu bản vẽ"
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-500 px-2.5 py-1.5 text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Lưu</span>
          </button>

          <button
            type="button"
            onClick={() => setSaveLoadModal('save_as')}
            title="Lưu thành bản sao mới"
            className="hidden md:inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2 py-1.5 text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <CopyPlus className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Lưu bản sao</span>
          </button>

          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            title="Xem trước, xuất PNG/SVG chất lượng cao và in hình"
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1.5 text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Xuất hình</span>
          </button>

          <button
            type="button"
            onClick={() => setShowInsertModal(true)}
            title="Chủ động chọn đề và vị trí câu hỏi để chèn ảnh PNG"
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 px-2.5 py-1.5 text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Chèn hình vào đề</span>
            <span className="sm:hidden">Chèn đề</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Thoát toàn màn hình' : 'Phóng toàn màn hình'}
            className="hidden sm:inline-flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 p-1.5 text-white cursor-pointer"
          >
            {isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* GeoGebra-faithful Toolbar (14 Groups · 127 Commands + Pan + Undo/Redo) */}
      <Toolbar
        activeToolId={activeToolId}
        onSelectTool={(id) => {
          setActiveToolId(id);
          setPending({ points: [], ids: [] });
        }}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        labelLang={labelLang}
        onToggleLabelLang={() => setLabelLang((l) => (l === 'orig' ? 'vi' : 'orig'))}
        openGroupKey={openGroupKey}
        setOpenGroupKey={setOpenGroupKey}
      />

      {/* Horizontal Input Bar ("Nhập:") */}
      <InputBar
        onSubmitCommand={(raw) => {
          const res = executeInputBarText(raw, scene, resolved, commitObjects);
          if (res.ok && res.message) setToast(res.message);
          return res;
        }}
      />

      {/* Contextual Style & 3D/Diagram Properties Bar */}
      {selectedObj && (
        <StylePropertiesBar
          selected={selectedObj}
          onUpdateStyle={(patch: Partial<ObjectStyle>) =>
            commitObjects((prev) =>
              prev.map((o) => (o.id === selectedObj.id ? { ...o, style: { ...o.style, ...patch } } : o)),
            )
          }
          onUpdateObject={(patch: Record<string, any>) =>
            commitObjects((prev) =>
              prev.map((o) => (o.id === selectedObj.id ? ({ ...o, ...patch } as GeoObject) : o)),
            )
          }
          onMoveLayer={(dir) =>
            commitObjects((prev) =>
              prev.map((o) =>
                o.id === selectedObj.id ? { ...o, zIndex: o.zIndex + (dir === 'up' ? 5 : -5) } : o,
              ),
            )
          }
        />
      )}

      {/* Main Split Workspace: Left Algebra Panel + Right Graphics Canvas */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {showAlgebra && (
          <>
            <AlgebraPanel
              objects={scene.objects}
              resolved={resolved}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onToggleVisible={(id) =>
                commitObjects((prev) => prev.map((o) => (o.id === id ? { ...o, visible: !o.visible } : o)))
              }
              onToggleLock={(id) =>
                commitObjects((prev) => prev.map((o) => (o.id === id ? { ...o, locked: !o.locked } : o)))
              }
              onDuplicate={(id) => {
                const orig = scene.objects.find((o) => o.id === id);
                if (!orig) return;
                const copy: GeoObject = JSON.parse(JSON.stringify(orig));
                copy.id = makeGeoId('dup');
                copy.name = generateNextName(scene.objects, orig.type === 'point' ? 'point' : 'lower');
                if (copy.type === 'point' && (copy.def.kind === 'free' || copy.def.kind === 'complex')) {
                  copy.def.x += 0.8;
                  copy.def.y += 0.8;
                } else if (copy.type === 'solid3d') {
                  copy.center = { x: copy.center.x + 1.5, y: copy.center.y };
                } else if (copy.type === 'diagram_node' || copy.type === 'text') {
                  copy.position = { x: copy.position.x + 1, y: copy.position.y - 1 };
                }
                commitObjects((prev) => [...prev, copy], `Đã nhân bản ${orig.name}.`);
              }}
              onRequestDelete={handleRequestDelete}
              onUpdatePointCoords={(id, x, y) =>
                commitObjects((prev) =>
                  prev.map((o) =>
                    o.id === id && o.type === 'point' && (o.def.kind === 'free' || o.def.kind === 'complex')
                      ? { ...o, def: { ...o.def, x, y } }
                      : o,
                  ),
                )
              }
              onUpdateSlider={(id, patch) =>
                setScene((prev) => ({
                  ...prev,
                  objects: prev.objects.map((o) => (o.id === id && o.type === 'slider' ? { ...o, ...patch } : o)),
                }))
              }
              onUpdateFunctionExpr={(id, expr) =>
                commitObjects((prev) =>
                  prev.map((o) => (o.id === id && o.type === 'function' ? { ...o, expression: expr } : o)),
                )
              }
              onRename={(id, name) =>
                commitObjects((prev) => prev.map((o) => (o.id === id ? { ...o, name } : o)))
              }
              onCollapse={() => setShowAlgebra(false)}
              widthPx={algebraWidth}
            />
            <div
              onPointerDown={startResizeAlgebra}
              title="Kéo để thay đổi độ rộng bảng Đại số"
              className="w-1 bg-slate-200 hover:bg-blue-400 cursor-col-resize shrink-0 transition"
            />
          </>
        )}

        <GraphicsCanvas
          scene={scene}
          resolved={resolved}
          activeToolId={activeToolId}
          selectedId={selectedId}
          pendingStepPoints={pending.points}
          pendingStepIds={pending.ids}
          stepPrompt={getStepPromptForTool(activeToolId, pending.ids.length || pending.points.length)}
          onViewportChange={(vp: ViewportState) => setScene((prev) => ({ ...prev, viewport: vp }))}
          onViewportSizeChange={setViewportSize}
          onCanvasClick={(w: Vec2, hit: CanvasHitTarget | null) => handleCanvasToolClick(toolCtx, w, hit)}
          onFinishMultiStep={() => finishPolylineOrBestFit(toolCtx)}
          onDragPoint={handleDragPoint}
          onDragLabel={(id, offset) =>
            setScene((prev) => ({
              ...prev,
              objects: prev.objects.map((o) => (o.id === id ? { ...o, labelOffset: offset } : o)),
            }))
          }
          onDragDiagramNode={handleDragDiagramNode}
          onDragSolidMove={handleDragSolidMove}
          onDragSolidRotate={handleDragSolidRotate}
          onDragTextOrImage={handleDragTextOrImage}
          onFreehandFinish={(pts, mode) => applyFreehandStroke({ commitObjects }, pts, mode)}
          onSelectObject={setSelectedId}
          onUpdateSlider={(id, val) =>
            setScene((prev) => ({
              ...prev,
              objects: prev.objects.map((o) => (o.id === id && o.type === 'slider' ? { ...o, value: val } : o)),
            }))
          }
          onTriggerButtonWidget={(id) => {
            const btn = scene.objects.find((o) => o.id === id);
            if (!btn || btn.type !== 'control_widget') return;
            if (btn.actionKind === 'toggle_visible') {
              commitObjects((prev) => prev.map((o) => (btn.targetIds.includes(o.id) ? { ...o, visible: !o.visible } : o)));
            } else if (btn.actionKind === 'toggle_animate') {
              setScene((prev) => ({
                ...prev,
                objects: prev.objects.map((o) => (o.type === 'slider' ? { ...o, animating: !o.animating } : o)),
              }));
            } else if (btn.actionKind === 'reset_sliders') {
              commitObjects((prev) => prev.map((o) => (o.type === 'slider' ? { ...o, value: 1, animating: false } : o)));
            } else if (btn.actionKind === 'toggle_grid') {
              setScene((prev) => ({ ...prev, viewport: { ...prev.viewport, showGrid: !prev.viewport.showGrid } }));
            } else if (btn.actionKind === 'toggle_axes') {
              setScene((prev) => ({ ...prev, viewport: { ...prev.viewport, showAxes: !prev.viewport.showAxes } }));
            }
          }}
          onToggleCheckboxWidget={(id) => {
            const cb = scene.objects.find((o) => o.id === id);
            if (!cb || cb.type !== 'control_widget') return;
            const nextChecked = cb.checked === false;
            commitObjects((prev) =>
              prev.map((o) => {
                if (o.id === id && o.type === 'control_widget') return { ...o, checked: nextChecked };
                if (cb.targetIds.includes(o.id)) return { ...o, visible: nextChecked };
                return o;
              }),
            );
          }}
          onInputBoxCommit={(widgetId, rawVal) => {
            const w = scene.objects.find((o) => o.id === widgetId);
            if (!w || w.type !== 'control_widget' || !w.targetIds[0]) return;
            const tid = w.targetIds[0];
            commitObjects((prev) =>
              prev.map((o) => {
                if (o.id !== tid) return o;
                if (o.type === 'slider') {
                  const num = Number(rawVal.replace(',', '.'));
                  return Number.isFinite(num) ? { ...o, value: Math.max(o.min, Math.min(o.max, num)) } : o;
                }
                if (o.type === 'function') {
                  return { ...o, expression: rawVal.replace(/(\d),(\d)/g, '$1.$2') };
                }
                return o;
              }),
            );
          }}
          onFitView={handleFitView}
        />

        {/* Floating non-intrusive toast */}
        {toast && (
          <div className="absolute bottom-3 right-3 z-40 max-w-md rounded-xl bg-slate-900/90 text-white px-3.5 py-2 text-xs font-medium shadow-lg flex items-center gap-2">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast('')}
              className="text-slate-300 hover:text-white font-bold cursor-pointer"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Modals */}
      {saveLoadModal && (
        <SaveLoadModal
          mode={saveLoadModal}
          currentDrawingId={drawingId}
          currentTitle={drawingTitle}
          scene={scene}
          onClose={() => setSaveLoadModal(null)}
          onSaved={(rec: SavedDrawingRecord) => {
            setDrawingId(rec.id);
            setDrawingTitle(rec.title);
            setIsDirty(false);
            setToast(`Đã lưu bản vẽ "${rec.title}" (phiên bản ${rec.version}).`);
          }}
          onLoaded={(rec: SavedDrawingRecord) => {
            setScene(rec.scene);
            setHistoryPast([]);
            setHistoryFuture([]);
            setDrawingId(rec.id);
            setDrawingTitle(rec.title);
            setSelectedId(null);
            setPending({ points: [], ids: [] });
            setIsDirty(false);
            setToast(`Đã mở bản vẽ "${rec.title}".`);
          }}
        />
      )}

      {showExportModal && (
        <ExportModal
          title={drawingTitle}
          scene={scene}
          viewportSize={viewportSize}
          onClose={() => setShowExportModal(false)}
        />
      )}

      {showInsertModal && (
        <InsertIntoExamModal
          drawingTitle={drawingTitle}
          scene={scene}
          viewportSize={viewportSize}
          activeDraftBridge={activeDraftBridge}
          onClose={() => setShowInsertModal(false)}
          onInserted={(summary) => setToast(`Đã chèn hình vào: ${summary}`)}
        />
      )}

      <ToolDialogs dialog={toolDialog} onClose={() => setToolDialog(null)} />

      {/* Unsaved changes leave confirmation */}
      {leaveConfirm && (
        <div className="fixed inset-0 z-[110] bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold text-slate-900">Bản vẽ có thay đổi chưa lưu</h3>
            <p className="text-slate-600">
              Thầy/cô muốn lưu bản vẽ hiện tại trước khi {leaveConfirm === 'back' ? 'rời trang Vẽ hình' : 'tạo hình mới'} không?
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLeaveConfirm(null)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-3.5 py-2 font-bold text-slate-700 cursor-pointer"
              >
                Ở lại trang vẽ
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = leaveConfirm;
                  setLeaveConfirm(null);
                  setIsDirty(false);
                  if (action === 'back') onBack();
                  else {
                    setScene(createEmptyScene());
                    setHistoryPast([]);
                    setHistoryFuture([]);
                    setDrawingId(null);
                    setDrawingTitle('Bản vẽ mới');
                    setSelectedId(null);
                  }
                }}
                className="rounded-xl bg-rose-50 hover:bg-rose-100 px-3.5 py-2 font-bold text-rose-700 cursor-pointer"
              >
                Bỏ thay đổi
              </button>
              <button
                type="button"
                onClick={() => {
                  setLeaveConfirm(null);
                  setSaveLoadModal('save');
                }}
                className="rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 font-bold text-white cursor-pointer"
              >
                Lưu bản vẽ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VeHinhPage;
