import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  HelpCircle,
  Loader2,
  Minimize2,
  Maximize2,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { CameraLiveState, CameraPhase } from './useCameraProctor';

interface CameraProctorOverlayProps {
  phase: CameraPhase;
  liveState: CameraLiveState;
  errorMsg: string;
  countdown: number;
  snapshotDataUrl: string;
  consentChecked: boolean;
  onConsentChange: (checked: boolean) => void;
  isResumeFlow: boolean;
  hasExistingSnapshot: boolean;
  minimized: boolean;
  onToggleMinimized: () => void;
  showSupport: boolean;
  onToggleSupport: () => void;
  retentionDays: number;
  supportContact: string;
  assignmentTitle: string;
  bindVideoRef: (el: HTMLVideoElement | null) => void;
  onOpenCamera: () => void;
  onStartCountdown: () => void;
  onRetake: () => void;
  onConfirmStart: () => void;
  onCancel: () => void;
  onReconnect: () => void;
  onSubmitDuringInterruption: () => void;
  startingBusy: boolean;
}

/**
 * Keeps a SINGLE <video> element mounted continuously across prep -> review -> exam -> interrupted
 * so the underlying MediaStream is NEVER dropped or restarted between steps.
 */
export const CameraProctorOverlay: React.FC<CameraProctorOverlayProps> = ({
  phase,
  liveState,
  errorMsg,
  countdown,
  snapshotDataUrl,
  consentChecked,
  onConsentChange,
  isResumeFlow,
  hasExistingSnapshot,
  minimized,
  onToggleMinimized,
  showSupport,
  onToggleSupport,
  retentionDays,
  supportContact,
  assignmentTitle,
  bindVideoRef,
  onOpenCamera,
  onStartCountdown,
  onRetake,
  onConfirmStart,
  onCancel,
  onReconnect,
  onSubmitDuringInterruption,
  startingBusy,
}) => {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [slotRect, setSlotRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);

  useEffect(() => {
    if (phase !== 'opening' && phase !== 'align' && phase !== 'countdown') {
      setSlotRect(null);
      return;
    }
    const update = () => {
      const el = slotRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) {
        setSlotRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      }
    };
    update();
    const t = window.setInterval(update, 180);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [phase, showSupport, errorMsg]);

  if (phase === 'idle') return null;

  const isInExam = phase === 'exam' || phase === 'interrupted';
  const showPrepModal = !isInExam;
  const statusLabel =
    liveState === 'active'
      ? 'Camera đang bật'
      : liveState === 'reconnecting'
        ? 'Đang kết nối lại'
        : liveState === 'network_offline'
          ? 'Mất mạng'
          : 'Camera bị gián đoạn';

  const statusTone =
    liveState === 'active'
      ? 'bg-emerald-600 text-white'
      : liveState === 'reconnecting'
        ? 'bg-amber-500 text-white'
        : 'bg-rose-600 text-white';

  return (
    <>
      {/* Backdrop for Prep Modal OR Interrupted Exam Lock */}
      {(showPrepModal || phase === 'interrupted') && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
            phase === 'interrupted' ? 'bg-slate-950/80 backdrop-blur-md' : 'bg-slate-950/65 backdrop-blur-sm'
          }`}
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl rounded-[26px] bg-white shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
              {/* Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      phase === 'interrupted' || phase === 'error'
                        ? 'bg-rose-100 text-rose-600'
                        : 'bg-indigo-50 text-indigo-600'
                    }`}
                  >
                    {phase === 'interrupted' ? (
                      <AlertTriangle className="w-5 h-5" />
                    ) : (
                      <Camera className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                      {phase === 'interrupted'
                        ? 'Camera bị gián đoạn giữa bài'
                        : isResumeFlow && hasExistingSnapshot
                          ? 'Bật lại camera để tiếp tục bài làm'
                          : 'Xác nhận camera suốt bài kiểm tra'}
                    </h3>
                    <p className="text-xs text-slate-500 truncate max-w-[340px]">{assignmentTitle}</p>
                  </div>
                </div>
                {showPrepModal && (
                  <button
                    type="button"
                    onClick={onCancel}
                    disabled={startingBusy}
                    aria-label="Quay lại"
                    className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                )}
              </div>

              {/* Privacy & Notice Banner on Info */}
              {phase === 'info' && (
                <div className="space-y-3">
                  <div className="rounded-2xl bg-indigo-50 border border-indigo-200 p-4 text-xs sm:text-sm text-indigo-950 space-y-2">
                    <div className="flex items-center gap-1.5 font-extrabold text-indigo-900">
                      <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                      Thông báo giám sát camera &amp; quyền riêng tư
                    </div>
                    <p>
                      Em cần giữ <strong>camera bật từ lúc bắt đầu đến khi kết thúc bài</strong>.{' '}
                      {isResumeFlow && hasExistingSnapshot
                        ? 'Lượt này đã lưu ảnh xác nhận đầu bài nên em KHÔNG cần chụp lại.'
                        : 'Hệ thống lưu một ảnh xác nhận đầu bài và các mốc camera bị ngắt.'}{' '}
                      <strong>Không thu âm hoặc lưu video.</strong> Không dùng AI nhận dạng khuôn mặt hay chấm điểm từ ảnh.
                    </p>
                    <ul className="list-disc pl-5 space-y-1 text-xs text-indigo-900/90">
                      <li>Người được xem: Chỉ giáo viên phụ trách lớp và quản trị viên được phân quyền.</li>
                      <li>Thời hạn tự xóa ảnh: Sau <strong>{retentionDays} ngày</strong> (giáo viên có thể xóa sớm hơn; bài làm và điểm vẫn giữ nguyên).</li>
                      <li>Trước khi bấm bắt đầu, hệ thống chưa tính giờ và chưa trừ lượt làm bài.</li>
                    </ul>
                  </div>

                  {!(isResumeFlow && hasExistingSnapshot) && (
                    <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={consentChecked}
                        onChange={(e) => onConsentChange(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>
                        Em đã đọc thông báo và đồng ý mở camera suốt lượt thi, cho phép hệ thống lưu 01 ảnh xác nhận đầu bài và mốc gián đoạn (không thu âm, không quay video).
                      </span>
                    </label>
                  )}
                </div>
              )}

              {/* Error banner */}
              {errorMsg && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
                  {errorMsg}
                </div>
              )}

              {/* Interrupted info */}
              {phase === 'interrupted' && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs sm:text-sm text-amber-950 space-y-1.5">
                  <p className="font-bold">
                    Hệ thống đã lưu tạm câu trả lời hiện tại và tạm khóa đề bài cho đến khi camera có hình trở lại.
                  </p>
                  <p className="text-xs text-amber-900">
                    • Đồng hồ làm bài vẫn tiếp tục chạy theo giờ máy chủ.<br />
                    • Không trừ điểm, không tạo lượt mới, không tự động nộp vì riêng lỗi camera.<br />
                    • Nếu thiết bị gặp sự cố, em có thể bấm <strong>Cần hỗ trợ</strong> hoặc <strong>Nộp bài</strong>.
                  </p>
                </div>
              )}

              {/* Support Info Toggle */}
              {showSupport && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-700 space-y-1">
                  <div className="font-extrabold text-slate-900">Hướng dẫn hỗ trợ kỹ thuật</div>
                  <p>
                    1. Kiểm tra camera không bị ứng dụng khác (Zoom/Zalo/Teams) chiếm dùng.<br />
                    2. Cho phép quyền <strong>Camera</strong> trên thanh địa chỉ trình duyệt (biểu tượng ổ khóa).<br />
                    3. Nếu thiết bị không có camera hoặc bị hỏng, em hãy liên hệ giáo viên để được xem xét phương án kiểm tra thay thế hoặc duyệt miễn trừ camera.
                  </p>
                  {supportContact && (
                    <p className="font-bold text-indigo-700 pt-1">
                      Đầu mối hỗ trợ: {supportContact}
                    </p>
                  )}
                </div>
              )}

              {/* Placeholder slot inside Prep Modal so user sees live video large */}
              {(phase === 'opening' || phase === 'align' || phase === 'countdown' || phase === 'review') && (
                <div className="space-y-2">
                  {phase === 'review' && snapshotDataUrl ? (
                    <div className="relative rounded-2xl overflow-hidden bg-slate-900 aspect-video max-h-[280px] mx-auto flex items-center justify-center">
                      <img
                        src={snapshotDataUrl}
                        alt="Ảnh xác nhận đầu bài"
                        className="w-full h-full object-contain"
                      />
                      <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-emerald-600/95 px-2.5 py-1 text-[11px] font-bold text-white">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Ảnh xem lại (camera vẫn đang bật)
                      </span>
                    </div>
                  ) : (
                    /* Dedicated height spacer where the persistent <video> aligns via measured coordinates */
                    <div
                      ref={slotRef}
                      className="relative rounded-2xl overflow-hidden bg-slate-900 aspect-video max-h-[280px] w-full max-w-[440px] mx-auto flex items-center justify-center"
                    >
                      {phase === 'opening' && (
                        <div className="text-white text-xs font-semibold flex items-center gap-2 z-10">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Đang chờ quyền camera từ trình duyệt...
                        </div>
                      )}
                      {phase === 'countdown' && countdown > 0 && (
                        <div className="z-20 w-20 h-20 rounded-full bg-indigo-600/90 text-white text-4xl font-extrabold flex items-center justify-center shadow-xl">
                          {countdown}
                        </div>
                      )}
                    </div>
                  )}
                  <p className="text-[11px] text-center text-slate-500">
                    {phase === 'align' && 'Em hãy căn khuôn mặt rõ trong khung hình rồi bấm nút bên dưới.'}
                    {phase === 'countdown' && 'Giữ yên vị trí — hệ thống đang tự chụp một ảnh xác nhận...'}
                    {phase === 'review' && 'Nếu ảnh bị mờ, bấm "Chụp lại". Chỉ 01 ảnh cuối cùng được lưu khi bắt đầu.'}
                    {phase === 'opening' && 'Chỉ dùng video (audio: false), không xin quyền micro.'}
                  </p>
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onToggleSupport}
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  Cần hỗ trợ
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {phase === 'info' && (
                    <>
                      <button
                        type="button"
                        onClick={onCancel}
                        className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        Quay lại
                      </button>
                      <button
                        type="button"
                        disabled={!(isResumeFlow && hasExistingSnapshot) && !consentChecked}
                        onClick={onOpenCamera}
                        className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Camera className="w-4 h-4" />
                        Mở camera
                      </button>
                    </>
                  )}

                  {phase === 'error' && (
                    <>
                      <button
                        type="button"
                        onClick={onCancel}
                        className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        Quay lại
                      </button>
                      <button
                        type="button"
                        onClick={onOpenCamera}
                        className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Thử lại
                      </button>
                    </>
                  )}

                  {phase === 'align' && (
                    <>
                      <button
                        type="button"
                        onClick={onCancel}
                        className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        Hủy
                      </button>
                      {isResumeFlow && hasExistingSnapshot ? (
                        <button
                          type="button"
                          disabled={startingBusy}
                          onClick={onConfirmStart}
                          className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                        >
                          {startingBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Sẵn sàng · Tiếp tục làm bài
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onStartCountdown}
                          className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          Sẵn sàng (đếm 3–2–1)
                        </button>
                      )}
                    </>
                  )}

                  {phase === 'countdown' && (
                    <button
                      type="button"
                      onClick={onCancel}
                      className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      Hủy
                    </button>
                  )}

                  {phase === 'review' && (
                    <>
                      <button
                        type="button"
                        disabled={startingBusy}
                        onClick={onRetake}
                        className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        Chụp lại
                      </button>
                      <button
                        type="button"
                        disabled={startingBusy}
                        onClick={onConfirmStart}
                        className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                      >
                        {startingBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Xác nhận và bắt đầu
                      </button>
                    </>
                  )}

                  {phase === 'starting' && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Đang lưu ảnh xác nhận &amp; mở đề...
                    </span>
                  )}

                  {phase === 'interrupted' && (
                    <>
                      <button
                        type="button"
                        onClick={onSubmitDuringInterruption}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Nộp bài
                      </button>
                      <button
                        type="button"
                        onClick={onReconnect}
                        className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Kết nối lại camera
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SINGLE PERSISTENT <video> CONTAINER — NEVER unmounts between align -> review -> exam! */}
      <div
        style={
          (phase === 'opening' || phase === 'align' || phase === 'countdown') && slotRect
            ? {
                top: `${slotRect.top}px`,
                left: `${slotRect.left}px`,
                width: `${slotRect.width}px`,
                height: `${slotRect.height}px`,
              }
            : undefined
        }
        className={`fixed z-[60] ${
          phase === 'exam'
            ? minimized
              ? 'bottom-3 right-3 rounded-2xl shadow-lg border border-slate-200 bg-white p-1.5 flex items-center gap-2 transition-all duration-200'
              : 'bottom-3 right-3 rounded-2xl shadow-xl border border-slate-200 bg-white p-1.5 w-[156px] sm:w-[192px] transition-all duration-200'
            : (phase === 'opening' || phase === 'align' || phase === 'countdown') && slotRect
              ? 'pointer-events-none rounded-2xl overflow-hidden'
              : 'bottom-0 right-0 w-px h-px opacity-0 pointer-events-none overflow-hidden'
        }`}
      >
        <div
          className={`relative overflow-hidden rounded-xl bg-slate-900 ${
            phase === 'exam' && minimized ? 'w-0 h-0 opacity-0 absolute' : 'w-full aspect-video'
          }`}
        >
          <video
            ref={bindVideoRef}
            autoPlay
            muted
            playsInline
            className="w-full h-full object-cover scale-x-[-1]"
          />
          {phase === 'countdown' && countdown > 0 && (
            <div className="absolute inset-0 bg-slate-950/35 flex items-center justify-center">
              <div className="w-16 h-16 rounded-full bg-indigo-600/95 text-white text-3xl font-extrabold flex items-center justify-center shadow-lg">
                {countdown}
              </div>
            </div>
          )}
        </div>

        {phase === 'exam' && (
          <div className={`flex items-center justify-between gap-1.5 ${minimized ? '' : 'pt-1.5 px-0.5'}`}>
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone}`}>
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              {statusLabel}
            </span>
            <button
              type="button"
              onClick={onToggleMinimized}
              title={minimized ? 'Hiện khung camera' : 'Thu gọn khung camera (vẫn bật)'}
              aria-label={minimized ? 'Hiện khung camera' : 'Thu gọn khung camera'}
              className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            >
              {minimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        )}
      </div>
    </>
  );
};
