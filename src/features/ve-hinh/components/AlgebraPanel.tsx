import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Lock,
  Pause,
  Play,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { GeoObject, ResolvedScene } from '../types';
import { formatIntervalList, formatVnNumber } from '../engine/mathParser';

interface AlgebraPanelProps {
  objects: GeoObject[];
  resolved: ResolvedScene;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onToggleVisible: (id: string) => void;
  onToggleLock: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRequestDelete: (id: string) => void;
  onUpdatePointCoords: (id: string, x: number, y: number) => void;
  onUpdateSlider: (id: string, patch: { value?: number; animating?: boolean }) => void;
  onUpdateFunctionExpr: (id: string, expr: string) => void;
  onRename: (id: string, name: string) => void;
  onCollapse: () => void;
  widthPx: number;
}

function getCategoryLabel(obj: GeoObject): string {
  switch (obj.type) {
    case 'point': return 'Điểm';
    case 'line':
    case 'polyline': return 'Đường & Vectơ';
    case 'polygon': return 'Đa giác';
    case 'circle':
    case 'conic': return 'Đường tròn & Conic';
    case 'function':
    case 'locus': return 'Hàm số & Quỹ tích';
    case 'angle':
    case 'measurement': return 'Đo đạc & Góc';
    case 'oxy_annotation': return 'OXY & Tập hợp';
    case 'solid3d': return 'Hình không gian 3D';
    case 'diagram_node':
    case 'diagram_edge': return 'Sơ đồ & Cây';
    case 'slider':
    case 'text':
    case 'image':
    case 'control_widget':
    case 'list':
    case 'freehand': return 'Điều khiển & Khác';
  }
}

function describeObjectValue(obj: GeoObject, resolved: ResolvedScene): { text: string; warning?: string } {
  const warn = resolved.warnings[obj.id];
  if (obj.type === 'point') {
    const rp = resolved.points[obj.id];
    if (!rp?.defined) return { text: 'Không xác định', warning: rp?.warning || warn };
    if (obj.def.kind === 'complex') {
      const sign = rp.y >= 0 ? '+' : '−';
      return { text: `${formatVnNumber(rp.x)} ${sign} ${formatVnNumber(Math.abs(rp.y))}i` };
    }
    return { text: `(${formatVnNumber(rp.x)}; ${formatVnNumber(rp.y)})` };
  }
  if (obj.type === 'line') {
    const rl = resolved.lines[obj.id];
    if (!rl?.defined) return { text: 'Không xác định', warning: rl?.warning || warn };
    if (rl.subKind === 'segment') return { text: `Độ dài = ${formatVnNumber(rl.length ?? 0)}` };
    if (rl.subKind === 'vector') {
      return { text: `(${formatVnNumber(rl.p2.x - rl.p1.x)}; ${formatVnNumber(rl.p2.y - rl.p1.y)})` };
    }
    return {
      text: `${formatVnNumber(rl.a)}x + ${formatVnNumber(rl.b)}y + ${formatVnNumber(rl.c)} = 0`,
    };
  }
  if (obj.type === 'polygon') {
    const rp = resolved.polygonVertices[obj.id];
    if (!rp?.defined) return { text: 'Không xác định', warning: rp?.warning };
    return { text: `S = ${formatVnNumber(rp.area)} · P = ${formatVnNumber(rp.perimeter)}` };
  }
  if (obj.type === 'circle') {
    const rc = resolved.circles[obj.id];
    if (!rc?.defined) return { text: 'Không xác định', warning: rc?.warning || warn };
    return { text: `I(${formatVnNumber(rc.cx)}; ${formatVnNumber(rc.cy)}), R = ${formatVnNumber(rc.r)}` };
  }
  if (obj.type === 'conic') {
    const rq = resolved.conics[obj.id];
    if (!rq?.defined) return { text: 'Không xác định', warning: rq?.warning || warn };
    if (rq.kind === 'ellipse' && rq.rx && rq.ry) {
      return { text: `Elip (a=${formatVnNumber(rq.rx)}, b=${formatVnNumber(rq.ry)})` };
    }
    return { text: rq.kind === 'hyperbola' ? 'Hypebol' : rq.kind === 'parabola' ? 'Parabol' : 'Conic' };
  }
  if (obj.type === 'function') {
    return { text: `y = ${obj.expression}` };
  }
  if (obj.type === 'angle') {
    const ra = resolved.angles[obj.id];
    if (!ra?.defined) return { text: 'Không xác định', warning: ra?.warning };
    return { text: `${formatVnNumber(ra.degrees, 1)}°` };
  }
  if (obj.type === 'measurement') {
    const rm = resolved.measurements[obj.id];
    return { text: rm?.defined ? rm.label : 'Không xác định' };
  }
  if (obj.type === 'slider') {
    return { text: `${formatVnNumber(obj.value)} [${obj.min}; ${obj.max}]` };
  }
  if (obj.type === 'solid3d') {
    return { text: `3D · góc (${Math.round(obj.yawDeg)}°, ${Math.round(obj.pitchDeg)}°)` };
  }
  if (obj.type === 'diagram_node') {
    return { text: obj.text || 'Khung sơ đồ' };
  }
  if (obj.type === 'diagram_edge') {
    return { text: obj.branchLabel ? `Nhánh: ${obj.branchLabel}` : 'Đường nối nhánh' };
  }
  if (obj.type === 'oxy_annotation') {
    if (obj.subKind === 'interval_set' && obj.intervals) {
      return { text: formatIntervalList(obj.intervals) };
    }
    return { text: obj.textValue || obj.subKind };
  }
  if (obj.type === 'text') return { text: obj.content.slice(0, 28) };
  if (obj.type === 'list') return { text: `${obj.itemIds.length} đối tượng` };
  return { text: obj.type };
}

export const AlgebraPanel: React.FC<AlgebraPanelProps> = ({
  objects,
  resolved,
  selectedId,
  onSelect,
  onToggleVisible,
  onToggleLock,
  onDuplicate,
  onRequestDelete,
  onUpdatePointCoords,
  onUpdateSlider,
  onUpdateFunctionExpr,
  onRename,
  onCollapse,
  widthPx,
}) => {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const grouped = new Map<string, GeoObject[]>();
  for (const obj of objects) {
    const cat = getCategoryLabel(obj);
    const arr = grouped.get(cat) || [];
    arr.push(obj);
    grouped.set(cat, arr);
  }

  const startInlineEdit = (obj: GeoObject) => {
    setEditingId(obj.id);
    if (obj.type === 'point' && (obj.def.kind === 'free' || obj.def.kind === 'complex')) {
      setEditDraft(`${formatVnNumber(obj.def.x)}; ${formatVnNumber(obj.def.y)}`);
    } else if (obj.type === 'function') {
      setEditDraft(obj.expression);
    } else {
      setEditDraft(obj.name);
    }
  };

  const commitInlineEdit = (obj: GeoObject) => {
    const val = editDraft.trim();
    if (!val) {
      setEditingId(null);
      return;
    }
    if (obj.type === 'point' && (obj.def.kind === 'free' || obj.def.kind === 'complex')) {
      const parts = val.includes(';') ? val.split(';') : val.split(',');
      if (parts.length === 2) {
        const x = Number(parts[0].trim().replace(',', '.'));
        const y = Number(parts[1].trim().replace(',', '.'));
        if (Number.isFinite(x) && Number.isFinite(y)) {
          onUpdatePointCoords(obj.id, x, y);
        }
      }
    } else if (obj.type === 'function') {
      onUpdateFunctionExpr(obj.id, val.replace(/(\d),(\d)/g, '$1.$2'));
    } else {
      onRename(obj.id, val);
    }
    setEditingId(null);
  };

  return (
    <aside
      style={{ width: `${widthPx}px` }}
      className="bg-white border-r border-[#cbd5e1] flex flex-col shrink-0 min-h-0 select-none"
      aria-label="Bảng Đại số"
    >
      {/* Header matching GeoGebra Algebra bar */}
      <div className="h-7 bg-[#eceff3] border-b border-[#cbd5e1] px-2 flex items-center justify-between text-xs font-bold text-slate-700">
        <span>Đại số ({objects.length})</span>
        <button
          type="button"
          onClick={onCollapse}
          title="Thu gọn bảng Đại số"
          aria-label="Thu gọn bảng Đại số"
          className="p-0.5 rounded hover:bg-slate-300/70 text-slate-600 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Object list */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 text-xs">
        {objects.length === 0 ? (
          <div className="p-4 text-[11.5px] text-slate-400 leading-relaxed text-center">
            Chưa có đối tượng nào.
            <br />
            Chọn công cụ phía trên hoặc nhập tọa độ / phương trình vào ô <strong>Nhập:</strong> để bắt đầu.
          </div>
        ) : (
          Array.from(grouped.entries()).map(([cat, list]) => {
            const isCollapsed = Boolean(collapsedGroups[cat]);
            return (
              <div key={cat}>
                <button
                  type="button"
                  onClick={() => setCollapsedGroups((prev) => ({ ...prev, [cat]: !prev[cat] }))}
                  className="w-full px-2 py-1 bg-slate-50 hover:bg-slate-100 flex items-center gap-1 text-[11px] font-bold text-slate-600 cursor-pointer"
                >
                  {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span>{cat}</span>
                  <span className="ml-auto text-[10px] text-slate-400">{list.length}</span>
                </button>

                {!isCollapsed && (
                  <div className="divide-y divide-slate-100">
                    {list.map((obj) => {
                      const desc = describeObjectValue(obj, resolved);
                      const isSel = selectedId === obj.id;
                      const dotColor = obj.type === 'point' ? obj.style.fill || '#1d4ed8' : obj.style.stroke || '#1e293b';

                      return (
                        <div
                          key={obj.id}
                          onClick={() => onSelect(obj.id)}
                          onDoubleClick={() => startInlineEdit(obj)}
                          className={`px-2 py-1.5 transition cursor-pointer ${
                            isSel ? 'bg-blue-50 border-l-2 border-blue-600' : 'hover:bg-slate-50 border-l-2 border-transparent'
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            {/* Visibility circle toggle matching Screenshot 01 & 02 */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleVisible(obj.id);
                              }}
                              title={obj.visible ? 'Ẩn đối tượng' : 'Hiện đối tượng'}
                              aria-label={obj.visible ? `Ẩn ${obj.name}` : `Hiện ${obj.name}`}
                              className="w-3.5 h-3.5 rounded-full border shrink-0 cursor-pointer"
                              style={{
                                borderColor: dotColor,
                                backgroundColor: obj.visible ? dotColor : '#ffffff',
                              }}
                            />

                            <span className="font-bold text-slate-900 shrink-0">{obj.name}</span>
                            <span className="text-slate-400">=</span>

                            {editingId === obj.id ? (
                              <input
                                type="text"
                                value={editDraft}
                                autoFocus
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => setEditDraft(e.target.value)}
                                onBlur={() => commitInlineEdit(obj)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitInlineEdit(obj);
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                                className="flex-1 min-w-0 px-1 py-0.5 rounded border border-blue-500 bg-white font-mono text-[11px]"
                              />
                            ) : (
                              <span
                                className={`flex-1 min-w-0 truncate font-mono text-[11px] ${
                                  desc.warning ? 'text-amber-700' : 'text-slate-700'
                                }`}
                                title={desc.warning || desc.text}
                              >
                                {desc.text}
                              </span>
                            )}

                            {desc.warning && (
                              <span title={desc.warning} className="text-amber-600 shrink-0">
                                <AlertTriangle className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>

                          {/* Slider inline control */}
                          {obj.type === 'slider' && (
                            <div className="mt-1.5 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => onUpdateSlider(obj.id, { animating: !obj.animating })}
                                title={obj.animating ? 'Tạm dừng' : 'Chạy hoạt ảnh'}
                                className="w-5 h-5 rounded border border-slate-300 bg-white flex items-center justify-center text-slate-700 cursor-pointer"
                              >
                                {obj.animating ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                              </button>
                              <input
                                type="range"
                                min={obj.min}
                                max={obj.max}
                                step={obj.step}
                                value={obj.value}
                                onChange={(e) => onUpdateSlider(obj.id, { value: Number(e.target.value) })}
                                className="flex-1 accent-blue-600 h-1.5"
                              />
                            </div>
                          )}

                          {/* Action strip when selected */}
                          {isSel && (
                            <div
                              className="mt-1.5 pt-1 border-t border-blue-100 flex items-center gap-1 justify-end"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => onToggleLock(obj.id)}
                                title={obj.locked ? 'Mở khóa đối tượng' : 'Khóa đối tượng'}
                                className="p-1 rounded hover:bg-blue-100 text-slate-600 cursor-pointer"
                              >
                                {obj.locked ? <Lock className="w-3 h-3 text-amber-600" /> : <Unlock className="w-3 h-3" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => onDuplicate(obj.id)}
                                title="Nhân bản đối tượng"
                                className="p-1 rounded hover:bg-blue-100 text-slate-600 cursor-pointer"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onRequestDelete(obj.id)}
                                title="Xóa đối tượng"
                                className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
