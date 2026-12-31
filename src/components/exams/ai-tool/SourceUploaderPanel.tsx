import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Crop,
  FileImage,
  FileText,
  FileUp,
  Loader2,
  RotateCw,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { GradeLevel } from '../../../types';
import type {
  IngestedSourceFile,
  SourceCropRegion,
  SourceScopePrecheckResult,
  SourceStructureBlueprint,
  SourceUsageMode,
} from '../../../lib/aiExamTypes';
import { apiFetch } from '../../../lib/api';
import { getCachedMediaUrl, preloadMediaIds, subscribeMediaCache } from '../../../lib/mediaCache';
import { AI_PROVIDERS } from '../../../lib/aiProviders';
import { getActiveAiProvider, hasConfiguredAiKey } from '../../../lib/geminiSettings';
import { OPEN_GEMINI_SETTINGS_EVENT } from '../../ApiKeySettings';
import { RichMathContent } from '../../RichMathContent';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

const MAX_SIZE_MB_BY_EXT: Record<string, number> = {
  docx: 20,
  pdf: 20,
  jpg: 10,
  jpeg: 10,
  png: 10,
  webp: 10,
};

export const MAX_SOURCE_DESCRIPTION_CHARS = 3000;

export function formatFileSizeVi(bytes: number): string {
  if (bytes >= 1048576) {
    return `${(bytes / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} KB`;
  }
  return `${bytes} B`;
}

function getFileExtension(filename: string): string {
  return filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
}

function validateClientFile(file: File): string {
  const ext = getFileExtension(file.name);
  if (!Object.prototype.hasOwnProperty.call(MAX_SIZE_MB_BY_EXT, ext)) {
    return 'Định dạng chưa hỗ trợ. Chọn DOCX, PDF, JPG, JPEG, PNG hoặc WEBP.';
  }
  if (!(file.size > 0)) {
    return 'Tệp trống. Vui lòng chọn lại.';
  }
  const limitMb = MAX_SIZE_MB_BY_EXT[ext];
  if (file.size > limitMb * 1048576) {
    return `Vượt giới hạn ${limitMb} MB cho mỗi tệp.`;
  }
  return '';
}

async function computeFileHashHex(file: File): Promise<string> {
  try {
    const buf = await file.arrayBuffer();
    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    // Deterministic lightweight fallback if crypto.subtle unavailable in non-secure HTTP context
    const bytes = new Uint8Array(buf);
    let h1 = 2166136261;
    let h2 = 0;
    const step = Math.max(1, Math.floor(bytes.length / 4096));
    for (let i = 0; i < bytes.length; i += step) {
      h1 ^= bytes[i];
      h1 = Math.imul(h1, 16777619);
      h2 = (h2 + bytes[i] * ((i % 31) + 1)) >>> 0;
    }
    return `fnv_${bytes.length}_${(h1 >>> 0).toString(16)}_${h2.toString(16)}`;
  } catch {
    return `meta_${file.size}_${file.lastModified}`;
  }
}

export async function extractPdfPagesClient(file: File): Promise<{
  pageTexts: Array<{ page: number; text: string; isScanned: boolean }>;
  renderedPageImages: Array<{ page: number; base64: string; mimeType: string }>;
}> {
  const bytes = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
  const pageTexts: Array<{ page: number; text: string; isScanned: boolean }> = [];
  const renderedPageImages: Array<{ page: number; base64: string; mimeType: string }> = [];

  const maxRenderPages = Math.min(pdf.numPages, 12);
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    // Reconstruct reading order lines using y-coordinate grouping
    const lineBuckets = new Map<number, string[]>();
    for (const item of tc.items as any[]) {
      if (!('str' in item) || !item.str) continue;
      const yKey = Math.round((item.transform?.[5] ?? 0) / 4) * 4;
      const arr = lineBuckets.get(yKey) || [];
      arr.push(item.str);
      lineBuckets.set(yKey, arr);
    }
    const text = Array.from(lineBuckets.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([, parts]) => parts.join(' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');

    const isScanned = text.replace(/\s+/g, '').length < 40;
    pageTexts.push({ page: p, text, isScanned });

    if (p <= maxRenderPages) {
      const vp = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const base64 = dataUrl.split(',')[1] || '';
        if (base64) {
          renderedPageImages.push({ page: p, base64, mimeType: 'image/jpeg' });
        }
      }
    }
  }
  return { pageTexts, renderedPageImages };
}

export async function renderTransformedImageBase64(
  imgSrc: string,
  rotateDeg = 0,
  crop?: { x: number; y: number; w: number; h: number },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const rot = ((rotateDeg % 360) + 360) % 360;
      const swap = rot === 90 || rot === 270;
      const rotW = swap ? img.naturalHeight : img.naturalWidth;
      const rotH = swap ? img.naturalWidth : img.naturalHeight;

      const tmpCanvas = document.createElement('canvas');
      tmpCanvas.width = rotW;
      tmpCanvas.height = rotH;
      const tctx = tmpCanvas.getContext('2d');
      if (!tctx) return reject(new Error('Canvas không khả dụng.'));
      tctx.fillStyle = '#ffffff';
      tctx.fillRect(0, 0, rotW, rotH);
      tctx.translate(rotW / 2, rotH / 2);
      tctx.rotate((rot * Math.PI) / 180);
      tctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

      if (!crop || crop.w <= 0.02 || crop.h <= 0.02) {
        resolve(tmpCanvas.toDataURL('image/jpeg', 0.9).split(',')[1] || '');
        return;
      }

      const sx = Math.round(crop.x * rotW);
      const sy = Math.round(crop.y * rotH);
      const sw = Math.max(20, Math.round(crop.w * rotW));
      const sh = Math.max(20, Math.round(crop.h * rotH));
      const outCanvas = document.createElement('canvas');
      outCanvas.width = sw;
      outCanvas.height = sh;
      const octx = outCanvas.getContext('2d');
      if (!octx) return reject(new Error('Canvas crop không khả dụng.'));
      octx.drawImage(tmpCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve(outCanvas.toDataURL('image/jpeg', 0.92).split(',')[1] || '');
    };
    img.onerror = () => reject(new Error('Không thể tải ảnh nguồn để xoay/cắt.'));
    img.src = imgSrc;
  });
}

interface SourceUploaderPanelProps {
  sources: IngestedSourceFile[];
  onSourcesChange: (next: IngestedSourceFile[]) => void;
  usageMode: SourceUsageMode;
  onUsageModeChange: (mode: SourceUsageMode) => void;
  blueprint: SourceStructureBlueprint | null;
  onBlueprintChange: (bp: SourceStructureBlueprint | null) => void;
  onBusyChange?: (busy: boolean, stage?: 'reading_files' | 'recognizing') => void;
  // Dedicated multi-line teacher description box for Mode B
  sourceDescription: string;
  onSourceDescriptionChange: (val: string) => void;
  // Pre-generation conflict/shortage warnings
  precheck?: SourceScopePrecheckResult | null;
  restoredMissingFiles?: string[];
  onDismissMissingFiles?: () => void;
}

export const SourceUploaderPanel: React.FC<SourceUploaderPanelProps> = ({
  sources,
  onSourcesChange,
  usageMode,
  onUsageModeChange,
  blueprint,
  onBlueprintChange,
  onBusyChange,
  sourceDescription,
  onSourceDescriptionChange,
  precheck,
  restoredMissingFiles = [],
  onDismissMissingFiles,
}) => {
  const [, setTick] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [ocrLoadingId, setOcrLoadingId] = useState<string | null>(null);
  const [analyzingBp, setAnalyzingBp] = useState(false);
  const [validationMessages, setValidationMessages] = useState<string[]>([]);
  const [error, setError] = useState('');

  // Keep latest sources ref so sequential batches never overwrite concurrent state
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;

  // Preview + Crop modal for Image / PDF page
  const [previewTarget, setPreviewTarget] = useState<{
    sourceId: string;
    pageNumber: number;
    mediaId: string;
  } | null>(null);
  const [cropStart, setCropStart] = useState<{ x: number; y: number } | null>(null);
  const [cropDraft, setCropDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const unsub = subscribeMediaCache(() => setTick((t) => t + 1));
    return unsub;
  }, []);

  useEffect(() => {
    const ids = sources.flatMap((s) => [
      ...s.previewMediaIds,
      ...Object.values(s.mediaMap || {})
        .map((m: any) => m?.mediaId)
        .filter(Boolean),
    ]);
    if (ids.length > 0) preloadMediaIds(ids);
  }, [sources]);

  // Auto-analyze structure blueprint whenever switching to structure_new or valid sources change
  const validSourceKey = sources
    .filter((s) => s.status !== 'error')
    .map((s) => `${s.id}:${s.extractedQuestions.length}:${s.selectedQuestionIds.length}`)
    .join('|');

  useEffect(() => {
    const valid = sources.filter((s) => s.status !== 'error');
    if (usageMode !== 'structure_new' || valid.length === 0) return;
    setAnalyzingBp(true);
    apiFetch<{ blueprint: SourceStructureBlueprint }>('/api/teacher-ai-tool/source/analyze', {
      method: 'POST',
      body: JSON.stringify({ sources: valid }),
    })
      .then((res) => onBlueprintChange(res.blueprint))
      .catch(() => {})
      .finally(() => setAnalyzingBp(false));
  }, [usageMode, validSourceKey]);

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setError('');
    setValidationMessages([]);
    setUploading(true);
    onBusyChange?.(true, 'reading_files');

    const batchErrors: string[] = [];
    const currentSources = [...sourcesRef.current];
    const added: IngestedSourceFile[] = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      setUploadProgress(`Đang kiểm tra & đọc tệp ${i + 1}/${files.length}: ${f.name}...`);

      // 1. Client-side format, empty-file & size check
      const clientProblem = validateClientFile(f);
      if (clientProblem) {
        batchErrors.push(`${f.name} — ${clientProblem}`);
        continue;
      }

      // 2. Duplicate check against existing sources and earlier files in this batch (by name + size + content hash)
      const contentHash = await computeFileHashHex(f);
      const isDuplicate = [...currentSources, ...added].some(
        (existing) =>
          existing.status !== 'error' &&
          existing.filename === f.name &&
          existing.sizeBytes === f.size &&
          (!existing.contentHash || existing.contentHash === contentHash),
      );
      if (isDuplicate) {
        batchErrors.push(`${f.name} — Tệp đã có trong danh sách.`);
        continue;
      }

      // 3. Upload & parse via real server endpoint (validates real magic bytes, size, and extracts content)
      try {
        const fd = new FormData();
        fd.append('file', f);

        if (f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf') {
          try {
            const pdfExtracted = await extractPdfPagesClient(f);
            fd.append('pageTexts', JSON.stringify(pdfExtracted.pageTexts));
            fd.append('renderedPageImages', JSON.stringify(pdfExtracted.renderedPageImages));
          } catch (pdfErr) {
            // Still send to server so server reports encrypted/corrupted PDF clearly!
            console.warn('Client PDF pre-read skipped:', pdfErr);
          }
        }

        const res = await apiFetch<{ sourceFile: IngestedSourceFile }>('/api/teacher-ai-tool/source/ingest', {
          method: 'POST',
          body: fd,
        });
        const sf: IngestedSourceFile = {
          ...res.sourceFile,
          contentHash: res.sourceFile.contentHash || contentHash,
        };
        if (sf.status === 'error') {
          batchErrors.push(`${f.name} — ${sf.errorMessage || 'Không thể đọc tệp.'}`);
        }
        added.push(sf);
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Không thể đọc tệp "${f.name}".`;
        batchErrors.push(`${f.name} — ${msg}`);
        added.push({
          id: `src_err_${Date.now()}_${i}`,
          filename: f.name,
          kind: f.name.toLowerCase().endsWith('.pdf')
            ? 'pdf'
            : f.name.toLowerCase().endsWith('.docx')
              ? 'docx'
              : 'image',
          mimeType: f.type || 'application/octet-stream',
          sizeBytes: f.size,
          status: 'error',
          errorMessage: msg,
          warnings: [],
          pageCount: 0,
          selectedPages: [],
          previewMediaIds: [],
          extractedQuestions: [],
          selectedQuestionIds: [],
          mediaMap: {},
          contentHash,
        });
      }
    }

    if (added.length > 0) {
      onSourcesChange([...currentSources, ...added]);
    }
    if (batchErrors.length > 0) {
      setValidationMessages(batchErrors);
    }
    setUploading(false);
    setUploadProgress('');
    onBusyChange?.(false);
  };

  const moveSource = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= sources.length) return;
    const copy = [...sources];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    onSourcesChange(copy);
  };

  const removeSource = (id: string) => {
    setValidationMessages([]);
    onSourcesChange(sources.filter((s) => s.id !== id));
  };

  const updateSource = (id: string, patch: Partial<IngestedSourceFile>) => {
    onSourcesChange(sources.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const handleRunOcrOnSource = async (src: IngestedSourceFile) => {
    setError('');
    if (!hasConfiguredAiKey()) {
      const pLabel = AI_PROVIDERS[getActiveAiProvider()].shortLabel;
      setError(
        `Cần cấu hình API Key (${pLabel}) tại Settings → API Key để nhận diện chữ tiếng Việt và công thức từ ảnh/PDF quét.`,
      );
      window.dispatchEvent(new Event(OPEN_GEMINI_SETTINGS_EVENT));
      return;
    }

    setOcrLoadingId(src.id);
    onBusyChange?.(true, 'recognizing');
    try {
      const imagesToSend: Array<{ base64: string; mimeType: string; pageNumber: number; previewMediaId?: string }> = [];
      const pagesToProcess = src.kind === 'pdf' ? src.selectedPages : [1];

      for (const pageNum of pagesToProcess) {
        const mediaId = src.previewMediaIds[pageNum - 1];
        if (!mediaId) continue;
        const url = getCachedMediaUrl(mediaId);
        if (!url) continue;

        const pageCrops = (src.cropRegions || []).filter((c) => c.pageNumber === pageNum);
        if (pageCrops.length > 0) {
          for (const crop of pageCrops) {
            const b64 = await renderTransformedImageBase64(url, src.rotateDeg || 0, crop);
            imagesToSend.push({ base64: b64, mimeType: 'image/jpeg', pageNumber: pageNum });
          }
        } else {
          const b64 = await renderTransformedImageBase64(url, src.rotateDeg || 0);
          imagesToSend.push({ base64: b64, mimeType: 'image/jpeg', pageNumber: pageNum, previewMediaId: mediaId });
        }
      }

      if (imagesToSend.length === 0) {
        throw new Error('Không tìm thấy trang ảnh đã chọn để nhận diện.');
      }

      const res = await apiFetch<{ questions: IngestedSourceFile['extractedQuestions']; warnings: string[] }>(
        '/api/teacher-ai-tool/source/recognize',
        {
          method: 'POST',
          body: JSON.stringify({
            sourceFileId: src.id,
            sourceFileName: src.filename,
            sourceKind: src.kind === 'pdf' ? 'pdf' : 'image',
            images: imagesToSend,
          }),
        },
      );

      // Avoid duplicating existing questions from text layer
      const merged = [...src.extractedQuestions];
      for (const q of res.questions || []) {
        const dup = merged.some(
          (ex) => ex.sectionKey === q.sectionKey && (ex.originalNumber ?? ex.number) === (q.originalNumber ?? q.number),
        );
        if (!dup) merged.push(q);
      }

      updateSource(src.id, {
        extractedQuestions: merged,
        selectedQuestionIds: merged.map((q) => q.id),
        warnings: res.warnings || [],
        status: (res.warnings || []).length > 0 ? 'warning' : 'ok',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi nhận diện tài liệu bằng AI.');
    } finally {
      setOcrLoadingId(null);
      onBusyChange?.(false);
    }
  };

  const activePreviewSource = previewTarget ? sources.find((s) => s.id === previewTarget.sourceId) : null;
  const activePreviewUrl = previewTarget ? getCachedMediaUrl(previewTarget.mediaId) : undefined;

  const validSources = useMemo(() => sources.filter((s) => s.status !== 'error'), [sources]);
  const errorSourcesCount = sources.length - validSources.length;
  const totalValidBytes = useMemo(
    () => validSources.reduce((acc, s) => acc + (s.sizeBytes || 0), 0),
    [validSources],
  );
  const totalExtracted = sources.reduce((acc, s) => acc + s.extractedQuestions.length, 0);
  const totalSelected = sources.reduce((acc, s) => acc + s.selectedQuestionIds.length, 0);

  const getFileStatusBadge = (src: IngestedSourceFile) => {
    if (src.status === 'error') {
      return { text: 'Lỗi tệp', cls: 'bg-rose-100 text-rose-800 border-rose-200' };
    }
    if (ocrLoadingId === src.id) {
      return { text: 'Đang nhận diện AI...', cls: 'bg-cyan-100 text-cyan-800 border-cyan-200' };
    }
    if (src.extractedQuestions.length > 0) {
      return {
        text: `Sẵn sàng · ${src.extractedQuestions.length} câu`,
        cls: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      };
    }
    if (src.rawTextSummary && src.rawTextSummary.trim().length > 20) {
      return { text: 'Đã đọc nội dung', cls: 'bg-sky-100 text-sky-800 border-sky-200' };
    }
    if (src.kind === 'image' || src.hasScannedPages) {
      return { text: 'Sẵn sàng (nhận diện khi tạo)', cls: 'bg-amber-100 text-amber-800 border-amber-200' };
    }
    return { text: 'Đã tải lên', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
  };

  return (
    <div className="space-y-5">
      {/* 1. Privacy scope notice */}
      <div className="rounded-2xl bg-indigo-50/70 border border-indigo-200 px-4 py-3 text-xs text-indigo-950 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
        <div>
          <strong>Bảo mật tệp nguồn:</strong> Mọi tệp .docx, .pdf, ảnh chụp và ảnh cắt chỉ thuộc tài khoản giáo viên đang đăng nhập. Hệ thống tự động lọc tên/SĐT học sinh trước khi gửi AI, coi tệp nguồn là tài liệu thụ động (không chạy macro/OLE) và không đưa đề riêng vào kho chung.
        </div>
      </div>

      {/* 2. File Attachment Zone ("Đính kèm tệp nguồn *") + Multi-line Description Box */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5" aria-labelledby="sourceHeading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sourceHeading" className="text-sm sm:text-base font-extrabold text-slate-900">
            Đính kèm tệp nguồn <span className="text-rose-600" aria-hidden="true">*</span>
          </h2>
          <span
            role="status"
            aria-live="polite"
            className={`text-xs font-bold px-2.5 py-1 rounded-full ${
              validSources.length > 0
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {validSources.length > 0
              ? `${validSources.length} tệp hợp lệ · ${formatFileSizeVi(totalValidBytes)}${errorSourcesCount > 0 ? ` (${errorSourcesCount} lỗi)` : ''}`
              : 'Chưa chọn tệp'}
          </span>
        </div>

        {/* Restored Draft Missing Files Notice */}
        {restoredMissingFiles.length > 0 && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="font-extrabold">Một số tệp nguồn của bản nháp trước cần được đính kèm lại:</div>
              <div>{restoredMissingFiles.join(', ')}</div>
              <div className="text-[11px] text-amber-800">
                Nội dung mô tả và phạm vi kiến thức của bản nháp vẫn được giữ nguyên. Thầy vui lòng chọn lại tệp để tạo đề mới.
              </div>
            </div>
            {onDismissMissingFiles && (
              <button
                type="button"
                onClick={onDismissMissingFiles}
                className="p-1 rounded-lg hover:bg-amber-100 text-amber-700 cursor-pointer shrink-0"
                title="Đóng thông báo"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* Hidden multi-file input */}
        <input
          ref={fileInputRef}
          id="sourcePicker"
          type="file"
          multiple
          accept=".docx,.pdf,.jpg,.jpeg,.png,.webp"
          disabled={uploading}
          className="hidden"
          aria-label="Chọn tệp nguồn"
          onChange={(e) => {
            if (e.target.files?.length) handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Dropzone + Primary Button */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            if (!uploading) fileInputRef.current?.click();
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragEnter={(e) => {
            e.preventDefault();
            dragDepthRef.current += 1;
            setDragOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            dragDepthRef.current = 0;
            setDragOver(false);
            if (!uploading && e.dataTransfer.files?.length) {
              handleFilesSelected(e.dataTransfer.files);
            }
          }}
          className={`rounded-2xl border-2 border-dashed p-5 sm:p-6 text-center transition cursor-pointer ${
            dragOver
              ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-200'
              : 'border-indigo-200 bg-[#f8faff] hover:border-indigo-400 hover:bg-indigo-50/40'
          }`}
        >
          <FileUp className="w-8 h-8 text-indigo-500 mx-auto mb-2 pointer-events-none" />
          <div className="text-sm sm:text-[15px] font-extrabold text-slate-800 pointer-events-none">
            Kéo thả một hoặc nhiều tệp vào đây
          </div>
          <p className="text-xs text-slate-500 mt-1 pointer-events-none">
            Hỗ trợ <strong>Word (.docx)</strong>, <strong>PDF</strong> kể cả PDF quét (tối đa 20 MB/tệp) · <strong>Ảnh JPG, JPEG, PNG, WEBP</strong> (tối đa 10 MB/ảnh).
          </p>
          <div className="mt-3.5 flex items-center justify-center">
            <span className="btn-primary-gradient inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm pointer-events-none">
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
              {uploading
                ? uploadProgress || 'Đang đọc tệp...'
                : sources.length > 0
                  ? 'Chọn thêm tệp'
                  : 'Chọn tệp từ máy tính'}
            </span>
          </div>
        </div>

        {/* Client & Server File Validation Errors */}
        {validationMessages.length > 0 && (
          <div
            role="alert"
            className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-800 space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Thông báo kiểm tra tệp:
              </span>
              <button
                type="button"
                onClick={() => setValidationMessages([])}
                className="text-rose-600 hover:underline text-[11px] font-bold cursor-pointer"
              >
                Ẩn
              </button>
            </div>
            {validationMessages.map((msg, idx) => (
              <div key={idx}>• {msg}</div>
            ))}
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs font-bold text-rose-700">
            {error}
          </div>
        )}

        {/* Uploaded Source Files List */}
        {sources.length > 0 && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-slate-700">
              <span>
                Danh sách tệp đã đính kèm ({sources.length} tệp · Đã chọn {totalSelected}/{totalExtracted} câu trích xuất)
              </span>
            </div>

            {sources.map((src, idx) => {
              const badge = getFileStatusBadge(src);
              const fileExt = getFileExtension(src.filename).toUpperCase() || src.kind.toUpperCase();
              return (
                <div
                  key={src.id}
                  className={`rounded-2xl border p-3.5 sm:p-4 space-y-3 ${
                    src.status === 'error'
                      ? 'border-rose-300 bg-rose-50/40'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="rounded-xl bg-cyan-50 border border-cyan-100 px-2 py-2 text-cyan-800 font-extrabold text-[10px] min-w-[46px] text-center shrink-0 flex flex-col items-center gap-0.5">
                        {src.kind === 'image' ? <FileImage className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                        <span>{fileExt}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-slate-900 break-all">{src.filename}</span>
                          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${badge.cls}`}>
                            {badge.text}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1">
                          <span className="font-semibold text-slate-700">{formatFileSizeVi(src.sizeBytes)}</span>
                          {src.pageCount > 0 && <span>· {src.pageCount} trang</span>}
                          {src.wordStats && (
                            <span>
                              · OMML: <strong>{src.wordStats.ommlCount}</strong>, MathType:{' '}
                              <strong>{src.wordStats.mathTypeTotal}</strong>, Eq 3.0:{' '}
                              <strong>{src.wordStats.equation3Count}</strong>, Hình:{' '}
                              <strong>{src.wordStats.imageCount}</strong>
                            </span>
                          )}
                          {src.piiScrubbedCount ? (
                            <span className="text-emerald-700 font-semibold">
                              · Đã lọc {src.piiScrubbedCount} dòng PII
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {src.kind === 'image' && src.status !== 'error' && (
                        <button
                          type="button"
                          onClick={() => updateSource(src.id, { rotateDeg: ((src.rotateDeg || 0) + 90) % 360 })}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 cursor-pointer"
                          title="Xoay ảnh 90°"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                          Xoay ({src.rotateDeg || 0}°)
                        </button>
                      )}
                      {src.previewMediaIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCropDraft(null);
                            setPreviewTarget({
                              sourceId: src.id,
                              pageNumber: src.selectedPages[0] || 1,
                              mediaId: src.previewMediaIds[(src.selectedPages[0] || 1) - 1] || src.previewMediaIds[0],
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 cursor-pointer"
                        >
                          <Crop className="w-3.5 h-3.5" />
                          Xem &amp; Chọn vùng ({src.cropRegions?.length || 0})
                        </button>
                      )}
                      {(src.kind === 'image' || src.hasScannedPages) && src.status !== 'error' && (
                        <button
                          type="button"
                          disabled={ocrLoadingId === src.id}
                          onClick={() => handleRunOcrOnSource(src)}
                          className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-bold text-white cursor-pointer"
                        >
                          {ocrLoadingId === src.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ScanSearch className="w-3.5 h-3.5" />
                          )}
                          {ocrLoadingId === src.id ? 'Đang nhận diện...' : 'Nhận diện AI'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveSource(idx, -1)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                        title="Đưa lên"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === sources.length - 1}
                        onClick={() => moveSource(idx, 1)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                        title="Đưa xuống"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeSource(src.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer"
                        aria-label={`Gỡ tệp ${src.filename}`}
                        title="Gỡ tệp khỏi đề"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Gỡ
                      </button>
                    </div>
                  </div>

                  {src.errorMessage && (
                    <div className="rounded-xl bg-rose-100/80 px-3 py-2 text-xs font-bold text-rose-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{src.errorMessage}</span>
                    </div>
                  )}

                  {src.warnings.length > 0 && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900 space-y-0.5">
                      {src.warnings.slice(0, 4).map((w, wi) => (
                        <div key={wi}>• {w}</div>
                      ))}
                    </div>
                  )}

                  {/* PDF Page Selection checkboxes */}
                  {src.kind === 'pdf' && src.pageCount > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-bold text-slate-600">Chọn trang sử dụng:</span>
                      {Array.from({ length: src.pageCount }, (_, pIdx) => pIdx + 1).map((p) => {
                        const checked = src.selectedPages.includes(p);
                        return (
                          <button
                            key={p}
                            type="button"
                            onClick={() => {
                              const next = checked
                                ? src.selectedPages.filter((x) => x !== p)
                                : [...src.selectedPages, p].sort((a, b) => a - b);
                              updateSource(src.id, { selectedPages: next.length > 0 ? next : [p] });
                            }}
                            className={`rounded-lg px-2 py-0.5 font-bold cursor-pointer border ${
                              checked
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white text-slate-600 border-slate-200'
                            }`}
                          >
                            Trang {p}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Extracted Questions selector checklist */}
                  {src.extractedQuestions.length > 0 && (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-extrabold text-slate-700">
                          Câu hỏi trích được ({src.selectedQuestionIds.length}/{src.extractedQuestions.length} câu được chọn):
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              updateSource(src.id, { selectedQuestionIds: src.extractedQuestions.map((q) => q.id) })
                            }
                            className="font-bold text-indigo-600 hover:underline cursor-pointer"
                          >
                            Chọn tất cả
                          </button>
                          <button
                            type="button"
                            onClick={() => updateSource(src.id, { selectedQuestionIds: [] })}
                            className="font-bold text-slate-500 hover:underline cursor-pointer"
                          >
                            Bỏ chọn
                          </button>
                        </div>
                      </div>
                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                        {src.extractedQuestions.map((q) => {
                          const checked = src.selectedQuestionIds.includes(q.id);
                          return (
                            <label
                              key={q.id}
                              className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                                checked ? 'bg-white border-indigo-200' : 'bg-slate-100/60 border-slate-200 opacity-65'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...src.selectedQuestionIds, q.id]
                                    : src.selectedQuestionIds.filter((id) => id !== q.id);
                                  updateSource(src.id, { selectedQuestionIds: next });
                                }}
                                className="mt-0.5"
                              />
                              <div className="min-w-0 flex-1">
                                <span className="font-extrabold text-indigo-700 mr-1.5">
                                  [Phần {q.sectionKey || '?'} · {q.labelPrefix || 'Câu'} {q.originalNumber ?? q.number}]
                                </span>
                                <span className="text-slate-700 line-clamp-2">
                                  <RichMathContent
                                    text={q.prompt.replace(/\[\[media:[^\]]+\]\]/g, ' [Hình] ').slice(0, 180)}
                                    enableLightbox={false}
                                  />
                                </span>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <p className="text-xs text-slate-500">
          Cần ít nhất một tệp nguồn hợp lệ để tạo đề ở mục B. Mọi tệp đính kèm được xử lý riêng tư theo tài khoản giáo viên hiện tại.
        </p>

        {/* 4. Multi-line Description Box IMMEDIATELY BELOW File Attachment Section */}
        <div className="pt-3 border-t border-slate-100 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="teacherDescription"
              className="text-sm font-extrabold text-slate-900"
            >
              Mô tả yêu cầu tạo đề{' '}
              <span className="text-xs font-normal text-slate-500">(không bắt buộc)</span>
            </label>
            <span
              className={`text-xs font-semibold tabular-nums ${
                sourceDescription.length >= MAX_SOURCE_DESCRIPTION_CHARS
                  ? 'text-rose-600'
                  : 'text-slate-500'
              }`}
              aria-live="polite"
            >
              {sourceDescription.length.toLocaleString('vi-VN')} / {MAX_SOURCE_DESCRIPTION_CHARS.toLocaleString('vi-VN')} ký tự
            </span>
          </div>
          <textarea
            id="teacherDescription"
            name="sourceDescription"
            rows={4}
            maxLength={MAX_SOURCE_DESCRIPTION_CHARS}
            value={sourceDescription}
            onChange={(e) => onSourceDescriptionChange(e.target.value)}
            aria-describedby="sourceDescriptionHelp"
            placeholder="Ví dụ: Dựa vào tài liệu đã tải lên, hãy tạo đề kiểm tra 45 phút, gồm 12 câu trắc nghiệm, 2 câu đúng sai, 4 câu trả lời ngắn. Chỉ sử dụng kiến thức thuộc Bài 1 và Bài 3. Giữ nguyên hình vẽ, bảng biến thiên và công thức toán học trong tài liệu."
            className="w-full min-h-[116px] resize-y rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm sm:text-[15px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-3 focus:ring-indigo-100"
          />
          <p id="sourceDescriptionHelp" className="text-xs text-slate-500">
            Thầy cô có thể nhập tự do bằng tiếng Việt về cấu trúc, số câu từng phần, mức độ nhận thức, thời lượng, yêu cầu hình vẽ, bảng biến thiên, đáp án hoặc lời giải chi tiết. Có thể bỏ trống nếu không cần bổ sung.
          </p>
        </div>
      </section>

      {/* 5. 3 Source Usage Modes Selector (All 3 existing modes strictly preserved!) */}
      <div className="space-y-2 pt-1">
        <div className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
          Cách sử dụng tài liệu nguồn trước khi tạo đề
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(
            [
              {
                id: 'keep_original',
                title: '1. Giữ nguyên câu hỏi gốc',
                desc: 'Trích đúng nội dung, ký hiệu, số liệu, phương án, công thức, bảng biểu, hình gốc và thứ tự. Không tự vẽ lại hay thay dữ kiện; đối chiếu đáp án song song nếu mâu thuẫn.',
              },
              {
                id: 'similar',
                title: '2. Tạo câu hỏi tương tự',
                desc: 'Giữ kỹ năng, dạng bài và mức độ theo tệp nguồn + mô tả. Sinh số liệu mới hợp lệ, tính lại đáp án, lời giải và tự dựng hình mới khớp dữ kiện. Gắn nhãn câu mới.',
              },
              {
                id: 'structure_new',
                title: '3. Tạo đề mới theo cấu trúc tài liệu nguồn',
                desc: 'Phân tích chủ đề, số câu từng phần, mức độ, điểm và tỉ lệ hình từ các tệp nguồn. Kết hợp mô tả yêu cầu để tạo đề mới hoàn toàn.',
              },
            ] as const
          ).map((m) => {
            const active = usageMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onUsageModeChange(m.id)}
                className={`rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                  active
                    ? 'border-[#00a8cc] bg-cyan-50/60 ring-2 ring-cyan-200'
                    : 'border-slate-200 bg-white hover:border-cyan-300'
                }`}
              >
                <div className="text-sm font-extrabold text-slate-900 flex items-center justify-between gap-2">
                  {m.title}
                  {active && <CheckCircle2 className="w-4 h-4 text-[#00a8cc] shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{m.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* 6. Editable Structure Blueprint Panel (for 'structure_new') */}
      {usageMode === 'structure_new' && (
        <div className="rounded-2xl border border-cyan-200 bg-cyan-50/30 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-extrabold text-cyan-950 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#00a8cc]" />
              Bản phân tích cấu trúc tài liệu nguồn (Có thể chỉnh trước khi tạo đề)
            </div>
            {analyzingBp && <Loader2 className="w-4 h-4 animate-spin text-cyan-600" />}
          </div>

          {blueprint ? (
            <div className="space-y-3">
              {blueprint.shortageWarnings.length > 0 && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900">
                  {blueprint.shortageWarnings.map((w, i) => (
                    <div key={i}>⚠ {w}</div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="block">
                  <span className="font-bold text-slate-700">Khối lớp</span>
                  <select
                    value={blueprint.grade}
                    onChange={(e) => onBlueprintChange({ ...blueprint, grade: Number(e.target.value) as GradeLevel })}
                    className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-white font-semibold"
                  >
                    <option value={10}>Toán 10</option>
                    <option value={11}>Toán 11</option>
                    <option value={12}>Toán 12</option>
                  </select>
                </label>
                <label className="block">
                  <span className="font-bold text-slate-700">Thời lượng (phút)</span>
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={blueprint.durationMinutes}
                    onChange={(e) => onBlueprintChange({ ...blueprint, durationMinutes: Number(e.target.value) })}
                    className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-white tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="font-bold text-slate-700">Tỉ lệ câu có hình (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={blueprint.figureRatioPercent}
                    onChange={(e) => onBlueprintChange({ ...blueprint, figureRatioPercent: Number(e.target.value) })}
                    className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-white tabular-nums"
                  />
                </label>
              </div>

              <div className="text-xs">
                <span className="font-bold text-slate-700">Chủ đề nhận diện:</span>{' '}
                <span className="text-indigo-700 font-semibold">{blueprint.topics.join(' · ')}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {blueprint.sections.map((sec, sIdx) => (
                  <div key={sec.key} className="rounded-xl bg-white border border-slate-200 p-2.5 text-xs space-y-1.5">
                    <label className="flex items-center gap-2 font-extrabold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sec.enabled}
                        onChange={(e) => {
                          const nextSecs = blueprint.sections.map((s, i) =>
                            i === sIdx ? { ...s, enabled: e.target.checked, count: e.target.checked ? Math.max(1, s.count) : 0 } : s,
                          );
                          onBlueprintChange({ ...blueprint, sections: nextSecs });
                        }}
                      />
                      {sec.title}
                    </label>
                    {sec.enabled && (
                      <div className="grid grid-cols-3 gap-1.5">
                        <label>
                          <span className="text-[10px] text-slate-500 font-bold">Số câu</span>
                          <input
                            type="number"
                            min={0}
                            max={30}
                            value={sec.count}
                            onChange={(e) => {
                              const nextSecs = blueprint.sections.map((s, i) =>
                                i === sIdx ? { ...s, count: Math.max(0, Number(e.target.value)) } : s,
                              );
                              onBlueprintChange({ ...blueprint, sections: nextSecs });
                            }}
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 tabular-nums"
                          />
                        </label>
                        <label>
                          <span className="text-[10px] text-slate-500 font-bold">Điểm/câu</span>
                          <input
                            type="number"
                            step={0.05}
                            min={0.1}
                            value={sec.pointsPerQuestion}
                            onChange={(e) => {
                              const nextSecs = blueprint.sections.map((s, i) =>
                                i === sIdx ? { ...s, pointsPerQuestion: Math.max(0.1, Number(e.target.value)) } : s,
                              );
                              onBlueprintChange({ ...blueprint, sections: nextSecs });
                            }}
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 tabular-nums"
                          />
                        </label>
                        <label>
                          <span className="text-[10px] text-slate-500 font-bold">Số hình</span>
                          <input
                            type="number"
                            min={0}
                            max={sec.count}
                            value={sec.figureCount}
                            onChange={(e) => {
                              const nextSecs = blueprint.sections.map((s, i) =>
                                i === sIdx ? { ...s, figureCount: Math.max(0, Number(e.target.value)) } : s,
                              );
                              onBlueprintChange({ ...blueprint, sections: nextSecs });
                            }}
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 tabular-nums"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={blueprint.restrictToSourceKnowledge}
                  onChange={(e) => onBlueprintChange({ ...blueprint, restrictToSourceKnowledge: e.target.checked })}
                />
                Chỉ dùng phạm vi kiến thức có trong tài liệu nguồn
              </label>

              {blueprint.aiInferredNotes.length > 0 && (
                <div className="rounded-xl bg-white/80 border border-slate-200 p-2.5 text-[11px] text-slate-600 space-y-0.5">
                  <div className="font-bold text-slate-700">Các điểm hệ thống suy đoán để thầy kiểm tra lại:</div>
                  {blueprint.aiInferredNotes.map((n, i) => (
                    <div key={i}>• {n}</div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-500">Hãy tải lên ít nhất 1 tệp nguồn hợp lệ để phân tích cấu trúc.</div>
          )}
        </div>
      )}

      {/* Pre-generation conflict & shortage warnings (shown only when relevant) */}
      {validSources.length > 0 && precheck && (precheck.conflictWarnings.length > 0 || precheck.shortageWarnings.length > 0) && (
        <div className="space-y-2 text-xs">
          {precheck.conflictWarnings.length > 0 && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-800 space-y-1">
              {precheck.conflictWarnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {precheck.shortageWarnings.length > 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-amber-900 space-y-1">
              {precheck.shortageWarnings.map((w, i) => (
                <div key={i}>⚠ {w}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Interactive Image / PDF Page Crop & Preview Modal */}
      {previewTarget && activePreviewSource && (
        <div className="fixed inset-0 z-[75] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl rounded-[24px] bg-white shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">
                  Xem &amp; Kéo chọn vùng ảnh — {activePreviewSource.filename} (Trang {previewTarget.pageNumber})
                </h4>
                <p className="text-[11px] text-slate-500">
                  Kéo chuột trên ảnh để khoanh vùng câu hỏi cụ thể cần nhận diện. Có thể chọn nhiều vùng hoặc xóa vùng cũ.
                </p>
              </div>
              <button type="button" onClick={() => setPreviewTarget(null)} className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-auto flex-1 space-y-3">
              {activePreviewSource.previewMediaIds.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {activePreviewSource.previewMediaIds.map((mid, pIdx) => (
                    <button
                      key={mid}
                      type="button"
                      onClick={() => setPreviewTarget({ sourceId: activePreviewSource.id, pageNumber: pIdx + 1, mediaId: mid })}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer ${
                        previewTarget.pageNumber === pIdx + 1 ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      Trang {pIdx + 1}
                    </button>
                  ))}
                </div>
              )}

              {activePreviewUrl ? (
                <div
                  className="relative inline-block select-none border border-slate-200 rounded-xl overflow-hidden cursor-crosshair"
                  onMouseDown={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                    setCropStart({ x, y });
                    setCropDraft({ x, y, w: 0, h: 0 });
                  }}
                  onMouseMove={(e) => {
                    if (!cropStart) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const cx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const cy = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                    setCropDraft({
                      x: Math.min(cropStart.x, cx),
                      y: Math.min(cropStart.y, cy),
                      w: Math.abs(cx - cropStart.x),
                      h: Math.abs(cy - cropStart.y),
                    });
                  }}
                  onMouseUp={() => {
                    if (cropDraft && cropDraft.w > 0.03 && cropDraft.h > 0.03) {
                      const newRegion: SourceCropRegion = {
                        id: `cr_${Date.now()}`,
                        pageNumber: previewTarget.pageNumber,
                        ...cropDraft,
                      };
                      updateSource(activePreviewSource.id, {
                        cropRegions: [...(activePreviewSource.cropRegions || []), newRegion],
                      });
                    }
                    setCropStart(null);
                    setCropDraft(null);
                  }}
                >
                  <img
                    ref={previewImgRef}
                    src={activePreviewUrl}
                    alt="Xem trước nguồn"
                    draggable={false}
                    style={{
                      transform: activePreviewSource.rotateDeg ? `rotate(${activePreviewSource.rotateDeg}deg)` : undefined,
                    }}
                    className="max-h-[55vh] w-auto block"
                  />
                  {(activePreviewSource.cropRegions || [])
                    .filter((c) => c.pageNumber === previewTarget.pageNumber)
                    .map((c, ci) => (
                      <div
                        key={c.id}
                        style={{
                          left: `${c.x * 100}%`,
                          top: `${c.y * 100}%`,
                          width: `${c.w * 100}%`,
                          height: `${c.h * 100}%`,
                        }}
                        className="absolute border-2 border-cyan-500 bg-cyan-400/15 pointer-events-none"
                      >
                        <span className="bg-cyan-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-br">
                          Vùng {ci + 1}
                        </span>
                      </div>
                    ))}
                  {cropDraft && (
                    <div
                      style={{
                        left: `${cropDraft.x * 100}%`,
                        top: `${cropDraft.y * 100}%`,
                        width: `${cropDraft.w * 100}%`,
                        height: `${cropDraft.h * 100}%`,
                      }}
                      className="absolute border-2 border-dashed border-indigo-600 bg-indigo-400/20 pointer-events-none"
                    />
                  )}
                </div>
              ) : (
                <div className="text-xs text-slate-400 py-10 text-center">Đang tải ảnh xem trước...</div>
              )}

              {(activePreviewSource.cropRegions || []).length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-600">Vùng đã chọn:</span>
                  {(activePreviewSource.cropRegions || []).map((c, idx) => (
                    <span
                      key={c.id}
                      className="inline-flex items-center gap-1 rounded-lg bg-cyan-50 border border-cyan-200 px-2 py-1 font-bold text-cyan-800"
                    >
                      Trang {c.pageNumber} · Vùng {idx + 1}
                      <button
                        type="button"
                        onClick={() =>
                          updateSource(activePreviewSource.id, {
                            cropRegions: (activePreviewSource.cropRegions || []).filter((x) => x.id !== c.id),
                          })
                        }
                        className="text-rose-600 hover:text-rose-800 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setPreviewTarget(null)}
                className="btn-primary-gradient rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Xong
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
