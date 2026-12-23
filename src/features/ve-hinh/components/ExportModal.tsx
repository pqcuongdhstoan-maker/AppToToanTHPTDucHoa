import React, { useMemo, useState } from 'react';
import { Download, Loader2, Printer, X } from 'lucide-react';
import type { DrawingScene } from '../types';
import {
  generateCleanSvgString,
  renderSceneToPngBlob,
  triggerFileDownload,
  type ExportOptions,
} from '../engine/exportEngine';

interface ExportModalProps {
  title: string;
  scene: DrawingScene;
  viewportSize: { width: number; height: number };
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  title,
  scene,
  viewportSize,
  onClose,
}) => {
  const [format, setFormat] = useState<'png' | 'svg'>('png');
  const [scale, setScale] = useState<1 | 2 | 4>(2);
  const [background, setBackground] = useState<'white' | 'transparent'>('white');
  const [regionMode, setRegionMode] = useState<'auto_fit' | 'viewport'>('auto_fit');
  const [includeAxes, setIncludeAxes] = useState(scene.viewport.showAxes);
  const [includeGrid, setIncludeGrid] = useState(scene.viewport.showGrid);
  const [includeLabels, setIncludeLabels] = useState(true);
  const [printBw, setPrintBw] = useState(scene.viewport.printBwMode);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const options: ExportOptions = useMemo(
    () => ({
      format,
      scale,
      background,
      includeAxes,
      includeGrid,
      includeLabels,
      printBw,
      regionMode,
      paddingPx: 28,
      viewportWidthPx: viewportSize.width,
      viewportHeightPx: viewportSize.height,
    }),
    [format, scale, background, includeAxes, includeGrid, includeLabels, printBw, regionMode, viewportSize],
  );

  const preview = useMemo(() => generateCleanSvgString(scene, options), [scene, options]);

  const safeBase = (title || 'hinh-ve-toan')
    .trim()
    .replace(/[^a-zA-Z0-9À-ỹ _-]/g, '')
    .replace(/\s+/g, '_') || 'hinh-ve-toan';

  const handleDownload = async () => {
    setError('');
    setExporting(true);
    try {
      if (format === 'svg') {
        const blob = new Blob([preview.svg], { type: 'image/svg+xml;charset=utf-8' });
        triggerFileDownload(blob, `${safeBase}.svg`);
      } else {
        const { blob } = await renderSceneToPngBlob(scene, options);
        triggerFileDownload(blob, `${safeBase}_${scale}x.png`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xuất ảnh thất bại.');
    } finally {
      setExporting(false);
    }
  };

  const handlePrint = () => {
    const win = window.open('', '_blank', 'width=960,height=720');
    if (!win) {
      setError('Trình duyệt đang chặn cửa sổ in. Hãy cho phép popup hoặc tải PNG rồi in.');
      return;
    }
    const printSvg = generateCleanSvgString(scene, { ...options, background: 'white' }).svg;
    win.document.write(
      `<!doctype html><html lang="vi"><head><meta charset="utf-8" /><title>${safeBase}</title>` +
        `<style>body{margin:0;padding:24px;display:flex;justify-content:center;align-items:flex-start;background:#fff}svg{max-width:100%;height:auto}</style>` +
        `</head><body>${printSvg}</body></html>`,
    );
    win.document.close();
    setTimeout(() => {
      win.focus();
      win.print();
    }, 250);
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <h3 className="text-base font-extrabold text-slate-900">
            Xem trước, Xuất hình (PNG / SVG) &amp; In giảng dạy
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-[250px_1fr] gap-5">
          {/* Options */}
          <div className="space-y-3.5 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Định dạng tệp</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setFormat('png')}
                  className={`py-2 rounded-lg border font-bold cursor-pointer ${
                    format === 'png'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  PNG (Khuyên dùng)
                </button>
                <button
                  type="button"
                  onClick={() => setFormat('svg')}
                  className={`py-2 rounded-lg border font-bold cursor-pointer ${
                    format === 'svg'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  SVG (Vector)
                </button>
              </div>
            </div>

            {format === 'png' && (
              <div>
                <label className="block font-bold text-slate-700 mb-1">Độ phân giải</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {([1, 2, 4] as const).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => setScale(sc)}
                      className={`py-1.5 rounded-lg border font-bold cursor-pointer ${
                        scale === sc
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {sc}×
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block font-bold text-slate-700 mb-1">Nền ảnh</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setBackground('white')}
                  className={`py-1.5 rounded-lg border font-bold cursor-pointer ${
                    background === 'white'
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Nền trắng
                </button>
                <button
                  type="button"
                  onClick={() => setBackground('transparent')}
                  className={`py-1.5 rounded-lg border font-bold cursor-pointer ${
                    background === 'transparent'
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Trong suốt
                </button>
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Vùng xuất</label>
              <select
                value={regionMode}
                onChange={(e) => setRegionMode(e.target.value as 'auto_fit' | 'viewport')}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-semibold"
              >
                <option value="auto_fit">Tự căn vừa hình (kèm lề đẹp)</option>
                <option value="viewport">Đúng khung đang nhìn</option>
              </select>
            </div>

            <div className="space-y-1.5 pt-1 border-t border-slate-200">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={includeAxes} onChange={(e) => setIncludeAxes(e.target.checked)} />
                <span className="font-semibold text-slate-700">Hiển thị trục tọa độ Ox, Oy</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={includeGrid} onChange={(e) => setIncludeGrid(e.target.checked)} />
                <span className="font-semibold text-slate-700">Hiển thị lưới tọa độ</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={includeLabels} onChange={(e) => setIncludeLabels(e.target.checked)} />
                <span className="font-semibold text-slate-700">Hiển thị tên điểm &amp; nhãn</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={printBw} onChange={(e) => setPrintBw(e.target.checked)} />
                <span className="font-semibold text-slate-700">Nét đen rõ chuẩn in đề thi</span>
              </label>
            </div>

            <div className="text-[11px] text-slate-500 bg-slate-50 rounded-lg p-2.5 border border-slate-200">
              Kích thước xuất:{' '}
              <strong>
                {format === 'png'
                  ? `${preview.widthPx * scale} × ${preview.heightPx * scale} px`
                  : `${preview.widthPx} × ${preview.heightPx} (Vector)`}
              </strong>
              <br />
              Đã loại bỏ hoàn toàn đối tượng bị ẩn, thanh công cụ và tay nắm chọn.
            </div>
          </div>

          {/* Live Preview */}
          <div className="flex flex-col gap-3 min-w-0">
            <div
              className="flex-1 min-h-[280px] rounded-xl border border-slate-300 overflow-auto flex items-center justify-center p-3"
              style={{
                backgroundImage:
                  background === 'transparent'
                    ? 'repeating-conic-gradient(#e2e8f0 0% 25%, #ffffff 0% 50%)'
                    : undefined,
                backgroundSize: '16px 16px',
                backgroundColor: background === 'white' ? '#ffffff' : undefined,
              }}
            >
              <div
                className="max-w-full max-h-[380px] [&>svg]:max-w-full [&>svg]:max-h-[360px] [&>svg]:h-auto [&>svg]:w-auto"
                dangerouslySetInnerHTML={{ __html: preview.svg }}
              />
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                In hình
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Tải xuống {format.toUpperCase()}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
