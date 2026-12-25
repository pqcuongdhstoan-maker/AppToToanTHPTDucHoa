import React, { useEffect, useState } from 'react';
import {
  Loader2,
  RefreshCw,
  RotateCcw,
  Sliders,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ExamMediaItem } from '../../../types';
import type { MathFigureSpec } from '../../../lib/aiExamTypes';
import { apiFetch } from '../../../lib/api';
import { getCachedMediaUrl, preloadMediaIds, subscribeMediaCache } from '../../../lib/mediaCache';

interface FigureInspectorModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  spec?: MathFigureSpec;
  solutionSpec?: MathFigureSpec;
  currentOccId?: string;
  mediaMap: Record<string, ExamMediaItem>;
  originalMediaId?: string;
  onApplied: (result: {
    spec: MathFigureSpec;
    svgMediaId: string;
    pngMediaId?: string;
    widthPt: number;
    heightPt: number;
    forSolution: boolean;
    customLabelOffsets?: Record<string, [number, number]>;
    viewOverride?: { xRange?: [number, number]; yRange?: [number, number]; yawDeg?: number; pitchDeg?: number };
  }) => void;
}

export const FigureInspectorModal: React.FC<FigureInspectorModalProps> = ({
  open,
  onClose,
  title,
  spec,
  solutionSpec,
  currentOccId,
  mediaMap,
  originalMediaId,
  onApplied,
}) => {
  const [, setTick] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [viewMode, setViewMode] = useState<'student' | 'solution' | 'original'>('student');
  const [customSpec, setCustomSpec] = useState<MathFigureSpec | undefined>(undefined);
  const [quickExpr, setQuickExpr] = useState('x^3 - 3*x');
  const [specJson, setSpecJson] = useState('');
  const [showRawJson, setShowRawJson] = useState(false);

  // Interactive viewport / rotation / label offset controls
  const [xMin, setXMin] = useState(-4);
  const [xMax, setXMax] = useState(4);
  const [yMin, setYMin] = useState(-4);
  const [yMax, setYMax] = useState(4);
  const [yawDeg, setYawDeg] = useState(25);
  const [pitchDeg, setPitchDeg] = useState(20);
  const [labelOffsets, setLabelOffsets] = useState<Record<string, [number, number]>>({});
  const [selectedLabel, setSelectedLabel] = useState('');

  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState('');
  const [previewMediaId, setPreviewMediaId] = useState<string>('');
  const [lastResult, setLastResult] = useState<{
    spec: MathFigureSpec;
    svgMediaId: string;
    pngMediaId?: string;
    widthPt: number;
    heightPt: number;
    ppi: number;
  } | null>(null);

  const activeSpec = viewMode === 'solution' && solutionSpec ? solutionSpec : customSpec || spec;

  useEffect(() => {
    const unsub = subscribeMediaCache(() => setTick((t) => t + 1));
    return unsub;
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    setZoom(1);
    setViewMode('student');
    setCustomSpec(undefined);
    setLastResult(null);
    const baseSpec = spec;
    setSpecJson(baseSpec ? JSON.stringify(baseSpec, null, 2) : '');
    if (baseSpec?.kind === 'function_graph') {
      setXMin(baseSpec.xRange?.[0] ?? -4);
      setXMax(baseSpec.xRange?.[1] ?? 4);
      setYMin(baseSpec.yRange?.[0] ?? -4);
      setYMax(baseSpec.yRange?.[1] ?? 4);
    }
    if (baseSpec?.kind === 'geometry_3d') {
      setYawDeg(baseSpec.yawDeg ?? 25);
      setPitchDeg(baseSpec.pitchDeg ?? 20);
      setSelectedLabel(baseSpec.vertices[0]?.id || '');
    } else if (baseSpec?.kind === 'geometry_2d') {
      setSelectedLabel(baseSpec.points[0]?.id || '');
    } else {
      setSelectedLabel('');
    }
    setLabelOffsets({});
    const curMediaId = currentOccId ? mediaMap[currentOccId]?.mediaId || '' : '';
    setPreviewMediaId(curMediaId);
    const toLoad = [curMediaId, originalMediaId].filter(Boolean) as string[];
    if (toLoad.length > 0) preloadMediaIds(toLoad);
  }, [open, spec, currentOccId, originalMediaId]);

  if (!open) return null;

  const displayedMediaId =
    viewMode === 'original' && originalMediaId
      ? originalMediaId
      : lastResult?.svgMediaId || previewMediaId;
  const imgUrl = getCachedMediaUrl(displayedMediaId);

  const labelChoices: string[] =
    activeSpec?.kind === 'geometry_3d'
      ? activeSpec.vertices.map((v) => v.id)
      : activeSpec?.kind === 'geometry_2d'
        ? activeSpec.points.map((p) => p.id)
        : activeSpec?.kind === 'function_graph'
          ? (activeSpec.points || []).map((p) => p.label || '').filter(Boolean)
          : [];

  const handleRebuild = async () => {
    setError('');
    let parsedSpec: MathFigureSpec | undefined = activeSpec;
    if (showRawJson && specJson.trim()) {
      try {
        parsedSpec = JSON.parse(specJson);
      } catch (e) {
        setError('JSON dữ kiện toán học không hợp lệ: ' + (e instanceof Error ? e.message : ''));
        return;
      }
    }
    if (!parsedSpec) {
      setError('Câu hỏi gốc này chưa có bộ dữ kiện dựng hình toán học (MathFigureSpec). Hãy giữ nguyên hình gốc hoặc nhập dữ kiện.');
      return;
    }

    const viewOverride =
      parsedSpec.kind === 'function_graph'
        ? { xRange: [xMin, xMax] as [number, number], yRange: [yMin, yMax] as [number, number] }
        : parsedSpec.kind === 'geometry_3d'
          ? { yawDeg, pitchDeg }
          : undefined;

    setRendering(true);
    try {
      const res = await apiFetch<{
        svgMediaId: string;
        pngMediaId?: string;
        widthPt: number;
        heightPt: number;
        ppi: number;
        warnings?: string[];
      }>('/api/teacher-ai-tool/render-figure', {
        method: 'POST',
        body: JSON.stringify({
          spec: parsedSpec,
          forSolution: viewMode === 'solution',
          customLabelOffsets: Object.keys(labelOffsets).length > 0 ? labelOffsets : undefined,
          viewOverride,
        }),
      });
      await preloadMediaIds([res.svgMediaId]);
      setPreviewMediaId(res.svgMediaId);
      setLastResult({
        spec: parsedSpec,
        svgMediaId: res.svgMediaId,
        pngMediaId: res.pngMediaId,
        widthPt: res.widthPt,
        heightPt: res.heightPt,
        ppi: res.ppi,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không dựng lại được hình.');
    } finally {
      setRendering(false);
    }
  };

  const handleResetView = () => {
    setZoom(1);
    setLabelOffsets({});
    if (activeSpec?.kind === 'function_graph') {
      setXMin(activeSpec.xRange?.[0] ?? -4);
      setXMax(activeSpec.xRange?.[1] ?? 4);
      setYMin(activeSpec.yRange?.[0] ?? -4);
      setYMax(activeSpec.yRange?.[1] ?? 4);
    }
    if (activeSpec?.kind === 'geometry_3d') {
      setYawDeg(activeSpec.yawDeg ?? 25);
      setPitchDeg(activeSpec.pitchDeg ?? 20);
    }
  };

  const handleApplyAndClose = () => {
    if (!lastResult) {
      onClose();
      return;
    }
    onApplied({
      spec: lastResult.spec,
      svgMediaId: lastResult.svgMediaId,
      pngMediaId: lastResult.pngMediaId,
      widthPt: lastResult.widthPt,
      heightPt: lastResult.heightPt,
      forSolution: viewMode === 'solution',
      customLabelOffsets: Object.keys(labelOffsets).length > 0 ? labelOffsets : undefined,
      viewOverride:
        lastResult.spec.kind === 'function_graph'
          ? { xRange: [xMin, xMax], yRange: [yMin, yMax] }
          : lastResult.spec.kind === 'geometry_3d'
            ? { yawDeg, pitchDeg }
            : undefined,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print">
      <div className="w-full max-w-3xl rounded-[24px] bg-white shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">Xem trước &amp; Tinh chỉnh hình toán học — {title}</h3>
            <p className="text-xs text-slate-500">
              Dựng xác định từ dữ kiện toán học (SVG + PNG ≥300 ppi in Word). Chỉnh khung nhìn, góc chiếu hoặc vị trí nhãn đỉnh.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setViewMode('student')}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
                  viewMode === 'student' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                Hình đề học sinh
              </button>
              {solutionSpec && (
                <button
                  type="button"
                  onClick={() => setViewMode('solution')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
                    viewMode === 'solution' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Hình lời giải (có đường phụ)
                </button>
              )}
              {originalMediaId && (
                <button
                  type="button"
                  onClick={() => setViewMode('original')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
                    viewMode === 'original' ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  So sánh hình gốc
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                title="Thu nhỏ"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-bold text-slate-600 w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                title="Phóng to"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleResetView}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Đặt lại khung nhìn
              </button>
            </div>
          </div>

          {/* Preview Canvas */}
          <div className="rounded-2xl border border-slate-200 bg-white min-h-[260px] max-h-[380px] overflow-auto flex items-center justify-center p-4">
            {imgUrl ? (
              <img
                src={imgUrl}
                alt="Xem trước hình toán học"
                style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                className="max-w-full transition-transform"
              />
            ) : (
              <div className="text-xs text-slate-400">Chưa có hình xem trước. Bấm “Dựng lại hình” để tạo hình từ dữ kiện toán học.</div>
            )}
          </div>

          {lastResult && (
            <div className="text-[11px] font-bold text-emerald-700">
              Đã dựng lại thành công · Bản in Word PNG đạt {lastResult.ppi} ppi ({lastResult.widthPt}×{lastResult.heightPt} pt).
            </div>
          )}

          {/* Quick Parametric Builder when source question had raster image / no spec yet */}
          {!activeSpec && viewMode !== 'original' && (
            <div className="rounded-2xl bg-indigo-50/60 border border-indigo-200 p-4 space-y-3">
              <div className="text-xs font-extrabold text-indigo-900 flex items-center gap-1.5">
                <Sliders className="w-4 h-4 text-indigo-600" />
                Khởi tạo hình vẽ toán học mới (dựng xác định từ công thức / tọa độ)
              </div>
              <p className="text-[11px] text-slate-600">
                Câu hỏi gốc đang dùng ảnh tĩnh. Giáo viên có thể giữ nguyên ảnh gốc hoặc chọn nhanh mẫu bên dưới để dựng hình toán học sắc nét (SVG + PNG ≥300 ppi):
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={quickExpr}
                  onChange={(e) => setQuickExpr(e.target.value)}
                  placeholder="Biểu thức hàm số, VD: (x+1)/(x-1) hoặc x^3 - 12*x"
                  className="flex-1 min-w-[200px] h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    const next: MathFigureSpec = { kind: 'variation_table', funcExpr: quickExpr.trim() || 'x^3 - 3*x', funcLabel: 'y', derivLabel: "y'" };
                    setCustomSpec(next);
                    setSpecJson(JSON.stringify(next, null, 2));
                  }}
                  className="rounded-xl bg-white border border-indigo-200 hover:bg-indigo-100 px-3 py-1.5 text-xs font-bold text-indigo-800 cursor-pointer"
                >
                  + Bảng biến thiên
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: MathFigureSpec = { kind: 'function_graph', functions: [{ expr: quickExpr.trim() || 'x^3 - 3*x' }], xRange: [-4, 4], yRange: [-4, 4] };
                    setCustomSpec(next);
                    setXMin(-4); setXMax(4); setYMin(-4); setYMax(4);
                    setSpecJson(JSON.stringify(next, null, 2));
                  }}
                  className="rounded-xl bg-white border border-indigo-200 hover:bg-indigo-100 px-3 py-1.5 text-xs font-bold text-indigo-800 cursor-pointer"
                >
                  + Đồ thị hàm số
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: MathFigureSpec = {
                      kind: 'geometry_2d',
                      points: [{ id: 'A', x: 0, y: 0, label: 'A' }, { id: 'B', x: 4, y: 0, label: 'B' }, { id: 'C', x: 0, y: 3, label: 'C' }],
                      polygons: [{ vertices: ['A', 'B', 'C'] }],
                      rightAngles: [{ a: 'B', vertex: 'A', b: 'C' }],
                    };
                    setCustomSpec(next);
                    setSelectedLabel('A');
                    setSpecJson(JSON.stringify(next, null, 2));
                  }}
                  className="rounded-xl bg-white border border-indigo-200 hover:bg-indigo-100 px-3 py-1.5 text-xs font-bold text-indigo-800 cursor-pointer"
                >
                  + Hình phẳng 2D
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: MathFigureSpec = {
                      kind: 'geometry_3d',
                      vertices: [
                        { id: 'A', x: 0, y: 4, z: 0, label: 'A' },
                        { id: 'B', x: 4, y: 4, z: 0, label: 'B' },
                        { id: 'C', x: 4, y: 0, z: 0, label: 'C' },
                        { id: 'D', x: 0, y: 0, z: 0, label: 'D' },
                        { id: 'S', x: 0, y: 4, z: 6, label: 'S' },
                      ],
                      faces: [['A', 'B', 'C', 'D'], ['S', 'A', 'B'], ['S', 'B', 'C'], ['S', 'C', 'D'], ['S', 'D', 'A']],
                      rightAngles: [{ a: 'S', vertex: 'A', b: 'B' }, { a: 'S', vertex: 'A', b: 'D' }],
                      solidMeta: { kind: 'pyramid_perp', baseShape: 'square', baseSide: 4, height: 6, altitudeFoot: 'A' },
                    };
                    setCustomSpec(next);
                    setYawDeg(25); setPitchDeg(20); setSelectedLabel('S');
                    setSpecJson(JSON.stringify(next, null, 2));
                  }}
                  className="rounded-xl bg-white border border-indigo-200 hover:bg-indigo-100 px-3 py-1.5 text-xs font-bold text-indigo-800 cursor-pointer"
                >
                  + Hình chóp 3D
                </button>
              </div>
            </div>
          )}

          {/* Parametric Controls */}
          {activeSpec && viewMode !== 'original' && (
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                  <Sliders className="w-4 h-4 text-indigo-600" />
                  Tùy chỉnh khung nhìn &amp; vị trí nhãn
                </div>
                <button
                  type="button"
                  onClick={() => setShowRawJson((v) => !v)}
                  className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  {showRawJson ? 'Ẩn dữ kiện JSON' : 'Sửa dữ kiện toán học (JSON)'}
                </button>
              </div>

              {activeSpec.kind === 'function_graph' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <label className="block">
                    <span className="font-bold text-slate-600">xMin</span>
                    <input type="number" value={xMin} onChange={(e) => setXMin(Number(e.target.value))} className="mt-0.5 w-full h-8 px-2 rounded-lg border border-slate-200 bg-white" />
                  </label>
                  <label className="block">
                    <span className="font-bold text-slate-600">xMax</span>
                    <input type="number" value={xMax} onChange={(e) => setXMax(Number(e.target.value))} className="mt-0.5 w-full h-8 px-2 rounded-lg border border-slate-200 bg-white" />
                  </label>
                  <label className="block">
                    <span className="font-bold text-slate-600">yMin</span>
                    <input type="number" value={yMin} onChange={(e) => setYMin(Number(e.target.value))} className="mt-0.5 w-full h-8 px-2 rounded-lg border border-slate-200 bg-white" />
                  </label>
                  <label className="block">
                    <span className="font-bold text-slate-600">yMax</span>
                    <input type="number" value={yMax} onChange={(e) => setYMax(Number(e.target.value))} className="mt-0.5 w-full h-8 px-2 rounded-lg border border-slate-200 bg-white" />
                  </label>
                </div>
              )}

              {activeSpec.kind === 'geometry_3d' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="block">
                    <span className="font-bold text-slate-600">Góc xoay ngang (Yaw): {yawDeg}°</span>
                    <input type="range" min={-75} max={75} value={yawDeg} onChange={(e) => setYawDeg(Number(e.target.value))} className="w-full" />
                  </label>
                  <label className="block">
                    <span className="font-bold text-slate-600">Góc nghiêng đứng (Pitch): {pitchDeg}°</span>
                    <input type="range" min={8} max={55} value={pitchDeg} onChange={(e) => setPitchDeg(Number(e.target.value))} className="w-full" />
                  </label>
                </div>
              )}

              {labelChoices.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs items-end">
                  <label className="block">
                    <span className="font-bold text-slate-600">Chỉnh nhãn điểm</span>
                    <select
                      value={selectedLabel}
                      onChange={(e) => setSelectedLabel(e.target.value)}
                      className="mt-0.5 w-full h-8 px-2 rounded-lg border border-slate-200 bg-white"
                    >
                      {labelChoices.map((lc) => (
                        <option key={lc} value={lc}>{lc}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-bold text-slate-600">Dịch ngang dx (px)</span>
                    <input
                      type="number"
                      value={labelOffsets[selectedLabel]?.[0] ?? 0}
                      onChange={(e) => {
                        const dx = Number(e.target.value);
                        setLabelOffsets((prev) => ({ ...prev, [selectedLabel]: [dx, prev[selectedLabel]?.[1] ?? 0] }));
                      }}
                      className="mt-0.5 w-full h-8 px-2 rounded-lg border border-slate-200 bg-white"
                    />
                  </label>
                  <label className="block">
                    <span className="font-bold text-slate-600">Dịch dọc dy (px)</span>
                    <input
                      type="number"
                      value={labelOffsets[selectedLabel]?.[1] ?? 0}
                      onChange={(e) => {
                        const dy = Number(e.target.value);
                        setLabelOffsets((prev) => ({ ...prev, [selectedLabel]: [prev[selectedLabel]?.[0] ?? 0, dy] }));
                      }}
                      className="mt-0.5 w-full h-8 px-2 rounded-lg border border-slate-200 bg-white"
                    />
                  </label>
                </div>
              )}

              {showRawJson && (
                <textarea
                  rows={6}
                  value={specJson}
                  onChange={(e) => setSpecJson(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-[11px] font-mono"
                />
              )}

              <button
                type="button"
                disabled={rendering}
                onClick={handleRebuild}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white cursor-pointer"
              >
                {rendering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {rendering ? 'Đang dựng hình...' : 'Dựng lại hình từ dữ kiện'}
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2 text-xs font-bold text-rose-700">
              {error}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-100 flex items-center justify-end gap-2 bg-slate-50/50">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white border border-slate-200 hover:bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={handleApplyAndClose}
            className="btn-primary-gradient rounded-xl px-5 py-2 text-xs font-bold text-white cursor-pointer"
          >
            {lastResult ? 'Áp dụng hình mới vào câu hỏi' : 'Xong'}
          </button>
        </div>
      </div>
    </div>
  );
};
