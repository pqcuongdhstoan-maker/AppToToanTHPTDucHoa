import React, { useMemo, useState } from 'react';
import katex from 'katex';
import { AlertTriangle, X } from 'lucide-react';
import type { EndpointMarkKind, GeoObject, RealInterval } from '../types';
import {
  complementIntervals,
  formatIntervalList,
  formatVnNumber,
  intersectIntervals,
  parseSingleInterval,
  safeEvalMath,
  unionIntervals,
} from '../engine/mathParser';
import { findFunctionExtrema, findFunctionRoots } from '../engine/geometry2d';

export type ActiveToolDialog =
  | { kind: 'number_prompt'; title: string; label: string; defaultValue: string; allowNegative?: boolean; showCcwToggle?: boolean; onConfirm: (expr: string, ccw: boolean) => void }
  | { kind: 'slider_create'; position: { x: number; y: number }; defaultName: string; onConfirm: (cfg: { name: string; min: number; max: number; step: number; value: number }) => void }
  | { kind: 'text_create'; position: { x: number; y: number }; initialText?: string; initialLatex?: boolean; onConfirm: (content: string, isLatex: boolean) => void }
  | { kind: 'oxy_interval'; op: 'union' | 'intersect' | 'complement' | 'domain'; yPos: number; onConfirm: (intervals: RealInterval[], exprLabel: string) => void }
  | { kind: 'oxy_axes_config'; onConfirm: (cfg: { xMin: number; xMax: number; yMin: number; yMax: number; step: number }) => void }
  | { kind: 'oxy_endpoint'; xVal: number; yPos: number; onConfirm: (mark: EndpointMarkKind) => void }
  | { kind: 'oxy_region'; functions: Array<{ id: string; name: string; expression: string }>; onConfirm: (cfg: { funcId: string; func2Id?: string; from: number; to: number; hatch: 'none' | 'diagonal' }) => void }
  | { kind: 'control_widget'; widgetKind: 'button' | 'checkbox' | 'inputbox'; position: { x: number; y: number }; objects: GeoObject[]; onConfirm: (cfg: { label: string; targetIds: string[]; actionKind?: 'toggle_visible' | 'toggle_animate' | 'reset_sliders' | 'toggle_grid' | 'toggle_axes' }) => void }
  | { kind: 'relation_report'; title: string; lines: string[] }
  | { kind: 'function_inspector'; funcName: string; expression: string; sliders: Record<string, number> }
  | { kind: 'confirm_delete'; rootObj: GeoObject; dependents: GeoObject[]; onConfirm: () => void };

interface ToolDialogsProps {
  dialog: ActiveToolDialog | null;
  onClose: () => void;
}

const GREEK_CHIPS = ['α', 'β', 'γ', 'Δ', 'π', 'φ', 'θ', '°', '⊥', '∥', '∠', '√', '≤', '≥', '≠', '∈', '∞'];

export const ToolDialogs: React.FC<ToolDialogsProps> = ({ dialog, onClose }) => {
  if (!dialog) return null;

  return (
    <div className="fixed inset-0 z-[105] bg-slate-950/45 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden text-xs">
        {dialog.kind === 'number_prompt' && <NumberPromptBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'slider_create' && <SliderCreateBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'text_create' && <TextCreateBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'oxy_interval' && <OxyIntervalBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'oxy_axes_config' && <OxyAxesConfigBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'oxy_endpoint' && <OxyEndpointBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'oxy_region' && <OxyRegionBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'control_widget' && <ControlWidgetBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'relation_report' && (
          <div>
            <Header title={dialog.title} onClose={onClose} />
            <div className="p-5 space-y-2">
              {dialog.lines.map((ln, idx) => (
                <div key={idx} className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-slate-800 font-medium">
                  {ln}
                </div>
              ))}
              <div className="flex justify-end pt-2">
                <button type="button" onClick={onClose} className="rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 font-bold text-white cursor-pointer">
                  Đóng
                </button>
              </div>
            </div>
          </div>
        )}
        {dialog.kind === 'function_inspector' && <FunctionInspectorBody dialog={dialog} onClose={onClose} />}
        {dialog.kind === 'confirm_delete' && (
          <div>
            <Header title="Xác nhận xóa đối tượng cha" onClose={onClose} />
            <div className="p-5 space-y-3">
              <div className="flex items-start gap-2.5 rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-900">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  Xóa đối tượng <strong>{dialog.rootObj.name}</strong> sẽ đồng thời xóa{' '}
                  <strong>{dialog.dependents.length}</strong> đối tượng phụ thuộc sau:
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {dialog.dependents.map((d) => (
                      <span key={d.id} className="inline-block rounded bg-white border border-amber-300 px-2 py-0.5 font-mono font-bold text-amber-900">
                        {d.name}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={onClose} className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 font-bold text-slate-700 cursor-pointer">
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dialog.onConfirm();
                    onClose();
                  }}
                  className="rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 font-bold text-white cursor-pointer"
                >
                  Xóa tất cả
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

function Header({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
      <h4 className="text-sm font-extrabold text-slate-900">{title}</h4>
      <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-200 text-slate-500 cursor-pointer">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

function NumberPromptBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'number_prompt' }>;
  onClose: () => void;
}) {
  const [val, setVal] = useState(dialog.defaultValue);
  const [ccw, setCcw] = useState(true);
  const [err, setErr] = useState('');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = val.trim();
    if (!clean) {
      setErr('Vui lòng nhập giá trị.');
      return;
    }
    const num = safeEvalMath(clean.replace(/(\d),(\d)/g, '$1.$2'));
    if (!dialog.allowNegative && Number.isFinite(num) && num <= 0) {
      setErr('Giá trị phải là số dương lớn hơn 0.');
      return;
    }
    dialog.onConfirm(clean.replace(/(\d),(\d)/g, '$1.$2'), ccw);
    onClose();
  };

  return (
    <form onSubmit={submit}>
      <Header title={dialog.title} onClose={onClose} />
      <div className="p-5 space-y-3">
        <label className="block font-bold text-slate-700">{dialog.label}</label>
        <input
          type="text"
          value={val}
          onChange={(e) => { setVal(e.target.value); setErr(''); }}
          className="w-full h-9 px-3 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:border-blue-600"
          autoFocus
        />
        {dialog.showCcwToggle && (
          <div className="flex items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="radio" checked={ccw} onChange={() => setCcw(true)} />
              <span>Ngược chiều kim đồng hồ</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="radio" checked={!ccw} onChange={() => setCcw(false)} />
              <span>Cùng chiều kim đồng hồ</span>
            </label>
          </div>
        )}
        {err && <div className="text-rose-600 font-semibold">{err}</div>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 font-bold text-slate-700 cursor-pointer">
            Hủy
          </button>
          <button type="submit" className="rounded-xl bg-blue-600 hover:bg-blue-700 px-5 py-2 font-bold text-white cursor-pointer">
            Áp dụng
          </button>
        </div>
      </div>
    </form>
  );
}

function SliderCreateBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'slider_create' }>;
  onClose: () => void;
}) {
  const [name, setName] = useState(dialog.defaultName);
  const [min, setMin] = useState(-5);
  const [max, setMax] = useState(5);
  const [step, setStep] = useState(0.1);
  const [value, setValue] = useState(1);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || min >= max || step <= 0) return;
        dialog.onConfirm({ name: name.trim(), min, max, step, value: Math.max(min, Math.min(max, value)) });
        onClose();
      }}
    >
      <Header title="Tạo thanh trượt (Slider)" onClose={onClose} />
      <div className="p-5 grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <label className="block font-bold text-slate-700 mb-1">Tên tham số</label>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full h-9 px-3 rounded-xl border border-slate-300 font-mono" />
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">Nhỏ nhất (Min)</label>
          <input type="number" step="any" value={min} onChange={(e) => setMin(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">Lớn nhất (Max)</label>
          <input type="number" step="any" value={max} onChange={(e) => setMax(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">Bước nhảy</label>
          <input type="number" step="any" value={step} onChange={(e) => setStep(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">Giá trị ban đầu</label>
          <input type="number" step="any" value={value} onChange={(e) => setValue(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        <div className="col-span-2 flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 font-bold text-slate-700 cursor-pointer">Hủy</button>
          <button type="submit" className="rounded-xl bg-blue-600 px-5 py-2 font-bold text-white cursor-pointer">Tạo thanh trượt</button>
        </div>
      </div>
    </form>
  );
}

function TextCreateBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'text_create' }>;
  onClose: () => void;
}) {
  const [content, setContent] = useState(dialog.initialText || '');
  const [isLatex, setIsLatex] = useState(Boolean(dialog.initialLatex));

  const renderedPreview = useMemo(() => {
    if (!isLatex || !content.trim()) return '';
    try {
      return katex.renderToString(content, { throwOnError: false, strict: false, trust: false });
    } catch {
      return '';
    }
  }, [content, isLatex]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!content.trim()) return;
        dialog.onConfirm(content.trim(), isLatex);
        onClose();
      }}
    >
      <Header title="Chèn văn bản & công thức Toán" onClose={onClose} />
      <div className="p-5 space-y-3">
        <div className="flex flex-wrap gap-1">
          {GREEK_CHIPS.map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setContent((c) => c + ch)}
              className="px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-200 font-bold text-slate-800 cursor-pointer"
            >
              {ch}
            </button>
          ))}
        </div>
        <textarea
          rows={3}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={isLatex ? 'VD: \\vec{AB}, \\frac{a\\sqrt{3}}{2}, S_{ABC} = 6' : 'Nhập chú thích tiếng Việt, ký hiệu toán học...'}
          className="w-full p-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
          autoFocus
        />
        <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
          <input type="checkbox" checked={isLatex} onChange={(e) => setIsLatex(e.target.checked)} />
          <span>Hiển thị bằng công thức LaTeX (phân số, căn, chỉ số, vectơ)</span>
        </label>
        {isLatex && renderedPreview && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-base" dangerouslySetInnerHTML={{ __html: renderedPreview }} />
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 font-bold text-slate-700 cursor-pointer">Hủy</button>
          <button type="submit" className="rounded-xl bg-blue-600 px-5 py-2 font-bold text-white cursor-pointer">Chèn</button>
        </div>
      </div>
    </form>
  );
}

function OxyIntervalBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'oxy_interval' }>;
  onClose: () => void;
}) {
  const [setA, setSetA] = useState(dialog.op === 'intersect' ? '(-∞, 2]' : dialog.op === 'complement' ? '[-1, 3)' : '(-∞, 1]');
  const [setB, setSetB] = useState(dialog.op === 'intersect' ? '(1, +∞)' : dialog.op === 'complement' ? '(-∞, +∞)' : '(3, +∞)');
  const [err, setErr] = useState('');

  const opTitle =
    dialog.op === 'union'
      ? 'Hop — Hợp các tập hợp trên trục số'
      : dialog.op === 'intersect'
        ? 'Giao — Giao các tập hợp trên trục số'
        : dialog.op === 'complement'
          ? 'PhanBu — Phần bù theo tập nền'
          : 'BXD — Biểu diễn tập xác định trên trục số';

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    const ivA = parseSingleInterval(setA);
    if (!ivA) {
      setErr('Tập thứ nhất không đúng cú pháp. Ví dụ: (-∞, 2], (1, +∞), [-2; 4)');
      return;
    }
    if (dialog.op === 'domain') {
      dialog.onConfirm([ivA], `D = ${setA}`);
      onClose();
      return;
    }
    const ivB = parseSingleInterval(setB);
    if (!ivB) {
      setErr('Tập thứ hai không đúng cú pháp.');
      return;
    }
    if (dialog.op === 'union') {
      dialog.onConfirm(unionIntervals([ivA], [ivB]), `${setA} ∪ ${setB}`);
    } else if (dialog.op === 'intersect') {
      dialog.onConfirm(intersectIntervals([ivA], [ivB]), `${setA} ∩ ${setB}`);
    } else {
      dialog.onConfirm(complementIntervals([ivA], [ivB]), `${setB} \\ ${setA}`);
    }
    onClose();
  };

  return (
    <form onSubmit={handleApply}>
      <Header title={opTitle} onClose={onClose} />
      <div className="p-5 space-y-3">
        <div>
          <label className="block font-bold text-slate-700 mb-1">
            {dialog.op === 'complement' ? 'Tập con A' : dialog.op === 'domain' ? 'Tập xác định' : 'Khoảng / đoạn thứ nhất A'}
          </label>
          <input value={setA} onChange={(e) => { setSetA(e.target.value); setErr(''); }} className="w-full h-9 px-3 rounded-xl border border-slate-300 font-mono" />
        </div>
        {dialog.op !== 'domain' && (
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              {dialog.op === 'complement' ? 'Tập nền U (mặc định ℝ = (-∞, +∞))' : 'Khoảng / đoạn thứ hai B'}
            </label>
            <input value={setB} onChange={(e) => { setSetB(e.target.value); setErr(''); }} className="w-full h-9 px-3 rounded-xl border border-slate-300 font-mono" />
          </div>
        )}
        <p className="text-[11px] text-slate-500">
          Dùng ngoặc tròn <code>( )</code> cho đầu mút mở (chấm rỗng ○) và ngoặc vuông <code>[ ]</code> cho đầu mút đóng (chấm đặc ●). Ví dụ giao <code>(-∞, 2]</code> và <code>(1, +∞)</code> cho ra <code>(1; 2]</code>.
        </p>
        {err && <div className="text-rose-600 font-semibold">{err}</div>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 font-bold text-slate-700 cursor-pointer">Hủy</button>
          <button type="submit" className="rounded-xl bg-blue-600 px-5 py-2 font-bold text-white cursor-pointer">Biểu diễn lên trục số</button>
        </div>
      </div>
    </form>
  );
}

function OxyAxesConfigBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'oxy_axes_config' }>;
  onClose: () => void;
}) {
  const [xMin, setXMin] = useState(-5);
  const [xMax, setXMax] = useState(5);
  const [yMin, setYMin] = useState(-4);
  const [yMax, setYMax] = useState(4);
  const [step, setStep] = useState(1);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        dialog.onConfirm({ xMin, xMax, yMin, yMax, step: Math.max(0.5, step) });
        onClose();
      }}
    >
      <Header title="TrucOxy — Dựng hệ trục Oxy chuẩn đề thi" onClose={onClose} />
      <div className="p-5 grid grid-cols-2 gap-3">
        <div>
          <label className="block font-bold text-slate-700 mb-1">x nhỏ nhất</label>
          <input type="number" value={xMin} onChange={(e) => setXMin(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">x lớn nhất</label>
          <input type="number" value={xMax} onChange={(e) => setXMax(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">y nhỏ nhất</label>
          <input type="number" value={yMin} onChange={(e) => setYMin(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">y lớn nhất</label>
          <input type="number" value={yMax} onChange={(e) => setYMax(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        <div className="col-span-2 flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 font-bold text-slate-700 cursor-pointer">Hủy</button>
          <button type="submit" className="rounded-xl bg-blue-600 px-5 py-2 font-bold text-white cursor-pointer">Dựng hệ trục Oxy</button>
        </div>
      </div>
    </form>
  );
}

function OxyEndpointBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'oxy_endpoint' }>;
  onClose: () => void;
}) {
  const options: Array<{ kind: EndpointMarkKind; label: string; sym: string }> = [
    { kind: 'hollow', label: 'Đầu mút mở (chấm rỗng)', sym: '○' },
    { kind: 'solid', label: 'Đầu mút đóng (chấm đặc)', sym: '●' },
    { kind: 'open_left', label: 'Ngoặc mở trái', sym: '(' },
    { kind: 'open_right', label: 'Ngoặc mở phải', sym: ')' },
    { kind: 'closed_left', label: 'Ngoặc đóng trái', sym: '[' },
    { kind: 'closed_right', label: 'Ngoặc đóng phải', sym: ']' },
    { kind: 'slash', label: 'Điểm không xác định', sym: '//' },
  ];
  return (
    <div>
      <Header title={`DauXD — Đánh dấu đầu mút tại x = ${formatVnNumber(dialog.xVal)}`} onClose={onClose} />
      <div className="p-4 grid grid-cols-2 gap-2">
        {options.map((op) => (
          <button
            key={op.kind}
            type="button"
            onClick={() => {
              dialog.onConfirm(op.kind);
              onClose();
            }}
            className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 hover:border-blue-500 hover:bg-blue-50 text-left cursor-pointer"
          >
            <span className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center text-base font-extrabold text-blue-700">
              {op.sym}
            </span>
            <span className="font-semibold text-slate-800">{op.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function OxyRegionBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'oxy_region' }>;
  onClose: () => void;
}) {
  const [funcId, setFuncId] = useState(dialog.functions[0]?.id || '');
  const [func2Id, setFunc2Id] = useState('');
  const [from, setFrom] = useState(-1);
  const [to, setTo] = useState(2);
  const [hatch, setHatch] = useState<'none' | 'diagonal'>('diagonal');

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!funcId) return;
        dialog.onConfirm({ funcId, func2Id: func2Id || undefined, from: Math.min(from, to), to: Math.max(from, to), hatch });
        onClose();
      }}
    >
      <Header title="mien — Tô miền hình phẳng giới hạn bởi đồ thị" onClose={onClose} />
      <div className="p-5 space-y-3">
        {dialog.functions.length === 0 ? (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-800">
            Chưa có đồ thị hàm số nào. Hãy nhập một hàm số (VD: <code>f(x)=x^2-4</code>) vào ô <strong>Nhập:</strong> trước, hoặc bấm trực tiếp vào một đa giác để tô miền.
          </div>
        ) : (
          <>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Đồ thị hàm số thứ nhất</label>
              <select value={funcId} onChange={(e) => setFuncId(e.target.value)} className="w-full h-9 px-2.5 rounded-xl border border-slate-300 bg-white">
                {dialog.functions.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}(x) = {f.expression}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Đồ thị giới hạn thứ hai (để trống = trục Ox)</label>
              <select value={func2Id} onChange={(e) => setFunc2Id(e.target.value)} className="w-full h-9 px-2.5 rounded-xl border border-slate-300 bg-white">
                <option value="">Trục hoành (y = 0)</option>
                {dialog.functions.filter((f) => f.id !== funcId).map((f) => (
                  <option key={f.id} value={f.id}>{f.name}(x) = {f.expression}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Từ cận x = a</label>
                <input type="number" step="any" value={from} onChange={(e) => setFrom(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Đến cận x = b</label>
                <input type="number" step="any" value={to} onChange={(e) => setTo(Number(e.target.value))} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
              </div>
            </div>
            <div className="flex items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="radio" checked={hatch === 'diagonal'} onChange={() => setHatch('diagonal')} />
                <span>Gạch sọc chéo (chuẩn SGK)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="radio" checked={hatch === 'none'} onChange={() => setHatch('none')} />
                <span>Tô màu trong suốt</span>
              </label>
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 font-bold text-slate-700 cursor-pointer">Đóng</button>
          {dialog.functions.length > 0 && (
            <button type="submit" className="rounded-xl bg-blue-600 px-5 py-2 font-bold text-white cursor-pointer">Tô miền</button>
          )}
        </div>
      </div>
    </form>
  );
}

function ControlWidgetBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'control_widget' }>;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(
    dialog.widgetKind === 'button' ? 'Đặt lại tham số' : dialog.widgetKind === 'checkbox' ? 'Hiện / Ẩn hình' : 'Tham số',
  );
  const [actionKind, setActionKind] = useState<'toggle_visible' | 'toggle_animate' | 'reset_sliders' | 'toggle_grid' | 'toggle_axes'>('toggle_visible');
  const [selectedTargets, setSelectedTargets] = useState<string[]>(() =>
    dialog.widgetKind === 'inputbox'
      ? dialog.objects.filter((o) => o.type === 'slider' || o.type === 'function').slice(0, 1).map((o) => o.id)
      : dialog.objects.slice(0, 1).map((o) => o.id),
  );

  const toggleId = (id: string) => {
    setSelectedTargets((prev) =>
      dialog.widgetKind === 'inputbox' ? [id] : prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        dialog.onConfirm({ label: label.trim() || 'Điều khiển', targetIds: selectedTargets, actionKind });
        onClose();
      }}
    >
      <Header
        title={
          dialog.widgetKind === 'button'
            ? 'Tạo Nút bấm điều khiển an toàn (Button)'
            : dialog.widgetKind === 'checkbox'
              ? 'Tạo Hộp kiểm ẩn/hiện (Check Box)'
              : 'Tạo Ô nhập liên kết (Input Box)'
        }
        onClose={onClose}
      />
      <div className="p-5 space-y-3">
        <div>
          <label className="block font-bold text-slate-700 mb-1">Nhãn hiển thị</label>
          <input value={label} onChange={(e) => setLabel(e.target.value)} className="w-full h-9 px-3 rounded-xl border border-slate-300" />
        </div>
        {dialog.widgetKind === 'button' && (
          <div>
            <label className="block font-bold text-slate-700 mb-1">Hành động nội bộ an toàn</label>
            <select value={actionKind} onChange={(e) => setActionKind(e.target.value as any)} className="w-full h-9 px-2.5 rounded-xl border border-slate-300 bg-white">
              <option value="toggle_visible">Bật / tắt hiển thị đối tượng đã chọn</option>
              <option value="toggle_animate">Chạy / dừng hoạt ảnh thanh trượt</option>
              <option value="reset_sliders">Đặt lại tất cả thanh trượt về 1</option>
              <option value="toggle_grid">Bật / tắt lưới tọa độ</option>
              <option value="toggle_axes">Bật / tắt hệ trục tọa độ</option>
            </select>
          </div>
        )}
        <div>
          <label className="block font-bold text-slate-700 mb-1">Chọn đối tượng liên kết</label>
          <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-xl p-2 space-y-1">
            {dialog.objects.length === 0 ? (
              <div className="text-slate-400 text-center py-2">Chưa có đối tượng nào để liên kết.</div>
            ) : (
              dialog.objects.map((o) => (
                <label key={o.id} className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-50 cursor-pointer">
                  <input
                    type={dialog.widgetKind === 'inputbox' ? 'radio' : 'checkbox'}
                    checked={selectedTargets.includes(o.id)}
                    onChange={() => toggleId(o.id)}
                  />
                  <span className="font-bold">{o.name}</span>
                  <span className="text-slate-400">({o.type})</span>
                </label>
              ))
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 font-bold text-slate-700 cursor-pointer">Hủy</button>
          <button type="submit" className="rounded-xl bg-blue-600 px-5 py-2 font-bold text-white cursor-pointer">Tạo điều khiển</button>
        </div>
      </div>
    </form>
  );
}

function FunctionInspectorBody({
  dialog,
  onClose,
}: {
  dialog: Extract<ActiveToolDialog, { kind: 'function_inspector' }>;
  onClose: () => void;
}) {
  const [xFrom, setXFrom] = useState(-3);
  const [xTo, setXTo] = useState(3);
  const [step, setStep] = useState(1);

  const stats = useMemo(() => {
    const a = Math.min(xFrom, xTo);
    const b = Math.max(xFrom, xTo);
    const roots = findFunctionRoots(dialog.expression, dialog.sliders, a, b);
    const extrema = findFunctionExtrema(dialog.expression, dialog.sliders, a, b);

    // Simpson's rule numerical integral on [a, b]
    const N = 200;
    const h = (b - a) / N;
    let integ = 0;
    let integValid = true;
    for (let i = 0; i <= N; i += 1) {
      const y = safeEvalMath(dialog.expression, { ...dialog.sliders, x: a + i * h });
      if (!Number.isFinite(y)) {
        integValid = false;
        break;
      }
      const w = i === 0 || i === N ? 1 : i % 2 === 0 ? 2 : 4;
      integ += w * y;
    }
    const integral = integValid ? (integ * h) / 3 : NaN;

    const rows: Array<{ x: number; y: number; dy: number }> = [];
    const safeStep = Math.max(0.1, step);
    for (let x = a; x <= b + 1e-9 && rows.length < 30; x += safeStep) {
      const y = safeEvalMath(dialog.expression, { ...dialog.sliders, x });
      const d1 = safeEvalMath(dialog.expression, { ...dialog.sliders, x: x + 1e-5 });
      const d2 = safeEvalMath(dialog.expression, { ...dialog.sliders, x: x - 1e-5 });
      rows.push({ x, y, dy: (d1 - d2) / 2e-5 });
    }
    return { roots, extrema, integral, rows };
  }, [dialog, xFrom, xTo, step]);

  return (
    <div>
      <Header title={`Khảo sát hàm số: ${dialog.funcName}(x) = ${dialog.expression}`} onClose={onClose} />
      <div className="p-4 space-y-3 max-h-[75vh] overflow-y-auto">
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block font-bold text-slate-600 mb-0.5">Từ x =</label>
            <input type="number" step="any" value={xFrom} onChange={(e) => setXFrom(Number(e.target.value))} className="w-full h-8 px-2 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="block font-bold text-slate-600 mb-0.5">Đến x =</label>
            <input type="number" step="any" value={xTo} onChange={(e) => setXTo(Number(e.target.value))} className="w-full h-8 px-2 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="block font-bold text-slate-600 mb-0.5">Bước x</label>
            <input type="number" step="0.1" min="0.1" value={step} onChange={(e) => setStep(Number(e.target.value))} className="w-full h-8 px-2 rounded-lg border border-slate-300" />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="rounded-xl bg-blue-50 border border-blue-200 p-2.5">
            <div className="font-bold text-blue-800">Nghiệm trong đoạn</div>
            <div className="mt-1 font-mono text-slate-800">
              {stats.roots.length === 0 ? 'Không có' : stats.roots.map((r) => formatVnNumber(r.x)).join('; ')}
            </div>
          </div>
          <div className="rounded-xl bg-purple-50 border border-purple-200 p-2.5">
            <div className="font-bold text-purple-800">Cực trị địa phương</div>
            <div className="mt-1 font-mono text-slate-800">
              {stats.extrema.length === 0
                ? 'Không có'
                : stats.extrema.map((e) => `(${formatVnNumber(e.x)}; ${formatVnNumber(e.y)})`).join(', ')}
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5">
            <div className="font-bold text-emerald-800">Tích phân xác định</div>
            <div className="mt-1 font-mono text-slate-800">
              {Number.isFinite(stats.integral) ? formatVnNumber(stats.integral, 3) : 'Gián đoạn'}
            </div>
          </div>
        </div>

        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-left font-mono text-[11.5px]">
            <thead className="bg-slate-100 text-slate-700 font-sans">
              <tr>
                <th className="px-3 py-1.5">x</th>
                <th className="px-3 py-1.5">f(x)</th>
                <th className="px-3 py-1.5">f&apos;(x)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats.rows.map((r, i) => (
                <tr key={i}>
                  <td className="px-3 py-1">{formatVnNumber(r.x)}</td>
                  <td className="px-3 py-1">{Number.isFinite(r.y) ? formatVnNumber(r.y, 3) : 'Không xác định'}</td>
                  <td className="px-3 py-1">{Number.isFinite(r.dy) ? formatVnNumber(r.dy, 3) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
