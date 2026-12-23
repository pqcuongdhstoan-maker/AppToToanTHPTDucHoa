import React from 'react';
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react';
import type { GeoObject, HiddenEdgeMode, LineStyleKind, ObjectStyle } from '../types';

interface StylePropertiesBarProps {
  selected: GeoObject;
  onUpdateStyle: (patch: Partial<ObjectStyle>) => void;
  onUpdateObject: (patch: Record<string, any>) => void;
  onMoveLayer: (dir: 'up' | 'down') => void;
}

const SWATCHES = ['#111827', '#1d4ed8', '#dc2626', '#15803d', '#9333ea', '#ea580c', '#0284c7', '#64748b'];

export const StylePropertiesBar: React.FC<StylePropertiesBarProps> = ({
  selected,
  onUpdateStyle,
  onUpdateObject,
  onMoveLayer,
}) => {
  const st = selected.style;

  return (
    <div className="bg-[#f8fafc] border-b border-slate-200 px-2.5 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px] select-none">
      {/* Name editor */}
      <div className="flex items-center gap-1">
        <span className="font-bold text-slate-500">Tên:</span>
        <input
          type="text"
          value={selected.name}
          onChange={(e) => onUpdateObject({ name: e.target.value })}
          className="w-16 h-6 px-1.5 rounded border border-slate-300 bg-white font-bold text-slate-800 text-xs"
        />
      </div>

      {/* Color swatches */}
      <div className="flex items-center gap-1">
        <span className="font-bold text-slate-500">Màu:</span>
        {SWATCHES.map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() =>
              onUpdateStyle(
                selected.type === 'point'
                  ? { fill: hex, stroke: '#111827' }
                  : { stroke: hex, fill: hex },
              )
            }
            className={`w-4 h-4 rounded-full border cursor-pointer ${
              (selected.type === 'point' ? st.fill : st.stroke) === hex
                ? 'ring-2 ring-blue-500 border-white'
                : 'border-slate-300'
            }`}
            style={{ backgroundColor: hex }}
            title={`Đổi màu ${hex}`}
          />
        ))}
      </div>

      {/* Stroke width & Line style */}
      {selected.type !== 'point' && selected.type !== 'text' && (
        <>
          <div className="flex items-center gap-1">
            <span className="font-bold text-slate-500">Nét:</span>
            <select
              value={st.lineStyle}
              onChange={(e) => onUpdateStyle({ lineStyle: e.target.value as LineStyleKind })}
              className="h-6 px-1 rounded border border-slate-300 bg-white text-xs"
            >
              <option value="solid">Nét liền</option>
              <option value="dashed">Nét đứt</option>
              <option value="dotted">Nét chấm</option>
            </select>
            <input
              type="range"
              min={1}
              max={6}
              step={0.5}
              value={st.strokeWidth}
              onChange={(e) => onUpdateStyle({ strokeWidth: Number(e.target.value) })}
              title={`Độ dày nét: ${st.strokeWidth}px`}
              className="w-14 accent-blue-600"
            />
          </div>
        </>
      )}

      {/* Polygon / Circle fill opacity & hatch */}
      {(selected.type === 'polygon' || selected.type === 'circle' || selected.type === 'oxy_annotation') && (
        <div className="flex items-center gap-1">
          <span className="font-bold text-slate-500">Tô:</span>
          <input
            type="range"
            min={0}
            max={0.65}
            step={0.05}
            value={st.fillOpacity}
            onChange={(e) => onUpdateStyle({ fillOpacity: Number(e.target.value) })}
            title="Độ đậm tô miền"
            className="w-12 accent-blue-600"
          />
          <select
            value={st.hatchPattern || 'none'}
            onChange={(e) => onUpdateStyle({ hatchPattern: e.target.value as ObjectStyle['hatchPattern'] })}
            className="h-6 px-1 rounded border border-slate-300 bg-white text-xs"
          >
            <option value="none">Màu đều</option>
            <option value="diagonal">Gạch chéo</option>
            <option value="cross">Gạch lưới</option>
          </select>
        </div>
      )}

      {/* Segment tick marks & arrow */}
      {selected.type === 'line' && (
        <div className="flex items-center gap-1">
          <span className="font-bold text-slate-500">Ký hiệu:</span>
          <select
            value={st.tickMarks}
            onChange={(e) => onUpdateStyle({ tickMarks: Number(e.target.value) as ObjectStyle['tickMarks'] })}
            className="h-6 px-1 rounded border border-slate-300 bg-white text-xs"
          >
            <option value={0}>Không vạch</option>
            <option value={1}>| (1 vạch)</option>
            <option value={2}>|| (2 vạch)</option>
            <option value={3}>||| (3 vạch)</option>
          </select>
          <select
            value={st.arrowStyle}
            onChange={(e) => onUpdateStyle({ arrowStyle: e.target.value as ObjectStyle['arrowStyle'] })}
            className="h-6 px-1 rounded border border-slate-300 bg-white text-xs"
          >
            <option value="none">Không mũi tên</option>
            <option value="end">Mũi tên cuối →</option>
            <option value="both">Hai đầu ↔</option>
          </select>
        </div>
      )}

      {/* Angle mark style */}
      {selected.type === 'angle' && (
        <div className="flex items-center gap-1">
          <span className="font-bold text-slate-500">Dấu góc:</span>
          <select
            value={st.angleMark}
            onChange={(e) => onUpdateStyle({ angleMark: e.target.value as ObjectStyle['angleMark'] })}
            className="h-6 px-1 rounded border border-slate-300 bg-white text-xs"
          >
            <option value="arc1">1 cung</option>
            <option value="arc2">2 cung</option>
            <option value="arc3">3 cung</option>
            <option value="right">Góc vuông ┐</option>
          </select>
        </div>
      )}

      {/* Label mode */}
      <label className="inline-flex items-center gap-1 cursor-pointer text-slate-700">
        <input
          type="checkbox"
          checked={st.showLabel}
          onChange={(e) => onUpdateStyle({ showLabel: e.target.checked })}
        />
        <span>Nhãn</span>
      </label>

      {selected.type === 'point' && (
        <select
          value={st.labelMode}
          onChange={(e) => onUpdateStyle({ labelMode: e.target.value as ObjectStyle['labelMode'] })}
          className="h-6 px-1 rounded border border-slate-300 bg-white text-xs"
        >
          <option value="name">Tên</option>
          <option value="name_value">Tên + Tọa độ</option>
          <option value="value">Tọa độ</option>
        </select>
      )}

      {/* 3D Solid Controls */}
      {selected.type === 'solid3d' && (
        <div className="flex flex-wrap items-center gap-2 pl-2 border-l border-slate-300">
          <label className="flex items-center gap-1">
            <span className="text-slate-600 font-bold">Xoay ngang:</span>
            <input
              type="range"
              min={-180}
              max={180}
              value={Math.round(selected.yawDeg)}
              onChange={(e) => onUpdateObject({ yawDeg: Number(e.target.value) })}
              className="w-16 accent-indigo-600"
            />
            <span className="tabular-nums w-8">{Math.round(selected.yawDeg)}°</span>
          </label>
          <label className="flex items-center gap-1">
            <span className="text-slate-600 font-bold">Nghiêng:</span>
            <input
              type="range"
              min={-70}
              max={70}
              value={Math.round(selected.pitchDeg)}
              onChange={(e) => onUpdateObject({ pitchDeg: Number(e.target.value) })}
              className="w-14 accent-indigo-600"
            />
            <span className="tabular-nums w-7">{Math.round(selected.pitchDeg)}°</span>
          </label>
          <label className="flex items-center gap-1">
            <span className="text-slate-600 font-bold">Cao:</span>
            <input
              type="range"
              min={1.2}
              max={6.5}
              step={0.1}
              value={selected.height}
              onChange={(e) => onUpdateObject({ height: Number(e.target.value) })}
              className="w-14 accent-indigo-600"
            />
          </label>
          <select
            value={selected.hiddenEdgeMode}
            onChange={(e) => onUpdateObject({ hiddenEdgeMode: e.target.value as HiddenEdgeMode })}
            className="h-6 px-1.5 rounded border border-slate-300 bg-white text-xs font-semibold"
            title="Chế độ hiển thị cạnh khuất 3D"
          >
            <option value="dashed">Cạnh khuất: Nét đứt</option>
            <option value="hidden">Cạnh khuất: Ẩn</option>
            <option value="solid">Cạnh khuất: Nét liền</option>
          </select>
          {(selected.solidKind === 'chop_bh' || selected.solidKind === 'chop_tu_giac' || selected.solidKind === 'chop_tam_giac') && (
            <label className="inline-flex items-center gap-1 cursor-pointer font-semibold text-indigo-700">
              <input
                type="checkbox"
                checked={Boolean(selected.altitudeAtVertex0)}
                onChange={(e) =>
                  onUpdateObject({
                    altitudeAtVertex0: e.target.checked,
                    rightAngles: e.target.checked
                      ? [
                          { a: 'S', vertex: 'A', b: 'B' },
                          ...(selected.solidKind !== 'chop_tam_giac' ? [{ a: 'S', vertex: 'A', b: 'D' }] : [{ a: 'S', vertex: 'A', b: 'C' }]),
                        ]
                      : [],
                  })
                }
              />
              <span>SA ⊥ đáy</span>
            </label>
          )}
          <button
            type="button"
            onClick={() => onUpdateObject({ yawDeg: 28, pitchDeg: 22 })}
            title="Đặt lại góc nhìn 3D chuẩn"
            className="h-6 px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Góc chuẩn
          </button>
        </div>
      )}

      {/* Diagram node / edge quick text editor */}
      {selected.type === 'diagram_node' && (
        <div className="flex items-center gap-1 pl-2 border-l border-slate-300">
          <span className="font-bold text-slate-500">Nội dung khung:</span>
          <input
            type="text"
            value={selected.text}
            onChange={(e) => onUpdateObject({ text: e.target.value })}
            className="w-36 h-6 px-2 rounded border border-slate-300 bg-white text-xs"
          />
        </div>
      )}
      {selected.type === 'diagram_edge' && (
        <div className="flex items-center gap-1 pl-2 border-l border-slate-300">
          <span className="font-bold text-slate-500">Nhãn nhánh / xác suất:</span>
          <input
            type="text"
            value={selected.branchLabel}
            onChange={(e) => onUpdateObject({ branchLabel: e.target.value })}
            placeholder="VD: 1/2, 2/3, 0,4..."
            className="w-28 h-6 px-2 rounded border border-slate-300 bg-white text-xs"
          />
        </div>
      )}

      {/* Text content quick editor */}
      {selected.type === 'text' && (
        <div className="flex items-center gap-1 pl-2 border-l border-slate-300">
          <span className="font-bold text-slate-500">Văn bản:</span>
          <input
            type="text"
            value={selected.content}
            onChange={(e) => onUpdateObject({ content: e.target.value })}
            className="w-48 h-6 px-2 rounded border border-slate-300 bg-white text-xs"
          />
        </div>
      )}

      {/* Layer ordering */}
      <div className="ml-auto flex items-center gap-1">
        <button
          type="button"
          onClick={() => onMoveLayer('up')}
          title="Đưa lên lớp trên"
          className="h-6 px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
        >
          <ArrowUp className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => onMoveLayer('down')}
          title="Đưa xuống lớp dưới"
          className="h-6 px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
        >
          <ArrowDown className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
