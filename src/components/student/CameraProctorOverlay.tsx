import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  HelpCircle,
  Loader2,
  Maximize2,
  Minimize2,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import type { CameraLiveState, CameraMode, CameraPhase, LiveStreamUiState } from './useCameraProctor';
import type { NetworkQualityLevel } from '../../lib/liveCameraClient';

interface CameraProctorOverlayProps {
  cameraMode: CameraMode;
  needsSnapshotCapture: boolean;
  phase: CameraPhase;
  liveState: CameraLiveState;
  liveStreamState: LiveStreamUiState;
  liveStreamNote: string;
  networkQuality: NetworkQualityLevel;
  preflightStatus: { checked: boolean; ready: boolean; message: string };
  liveTeacherName: string;
  liveLogRetentionDays: number;
  errorMsg: string;
  countdown: number;
  snapshotDataUrl: string;
  consentChecked: boolean;
  onConsentChange: (checked: boolean) => void;
  liveConsentChecked: boolean;
  onLiveConsentChange: (checked: boolean) => void;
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
  onRetryLiveConnection: () => void;
  onSubmitDuringInterruption: () => void;
  startingBusy: boolean;
}

/**
 * Keeps a SINGLE <video> element mounted continuously across prep -> review -> exam -> interrupted
 * so the underlying MediaStream is NEVER dropped or recreated between steps.
 */
export const CameraProctorOverlay: React.FC<CameraProctorOverlayProps> = ({
  cameraMode,
  needsSnapshotCapture,
  phase,
  liveState,
  liveStreamState,
  liveStreamNote,
  networkQuality,
  preflightStatus,
  liveTeacherName,
  liveLogRetentionDays,
  errorMsg,
  countdown,
  snapshotDataUrl,
  consentChecked,
  onConsentChange,
  liveConsentChecked,
  onLiveConsentChange,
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
  onRetryLiveConnection,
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

  const isLiveMode = cameraMode !== 'legacy';
  const isInExam = phase === 'exam' || phase === 'interrupted';
  const showPrepModal = !isInExam;
  const needSnapConsent = needsSnapshotCapture && !(isResumeFlow && hasExistingSnapshot);
  const needLiveConsent = isLiveMode && !isResumeFlow;
  const canOpenCamera =
    (!needSnapConsent || consentChecked) && (!needLiveConsent || liveConsentChecked);

  // Honest status pill text & tone (strictly separates local preview vs active streaming!)
  let statusLabel = 'Camera đang bật';
  let statusTone = 'bg-emerald-600 text-white';

  if (isLiveMode) {
    if (phase === 'exam') {
      switch (liveStreamState) {
        case 'streaming':
          statusLabel = 'Đang truyền camera cho giáo viên';
          statusTone = 'bg-emerald-600 text-white';
          break;
        case 'connecting':
        case 'reconnecting':
          statusLabel = 'Đang kết nối lại';
          statusTone = 'bg-amber-500 text-white';
          break;
        case 'service_error':
          statusLabel = 'Lỗi dịch vụ truyền hình';
          statusTone = 'bg-amber-600 text-white';
          break;
        case 'interrupted':
          statusLabel = 'Tín hiệu bị gián đoạn';
          statusTone = 'bg-rose-600 text-white';
          break;
        case 'stopped':
          statusLabel = 'Đã dừng truyền';
          statusTone = 'bg-slate-600 text-white';
          break;
        default:
          statusLabel = 'Chỉ xem trước trên máy';
          statusTone = 'bg-sky-600 text-white';
      }
    } else {
      statusLabel = 'Chỉ xem trước trên máy';
      statusTone = 'bg-sky-600 text-white';
    }
  } else {
    statusLabel =
      liveState === 'active'
        ? 'Camera đang bật'
        : liveState === 'reconnecting'
          ? 'Đang kết nối lại'
          : liveState === 'network_offline'
            ? 'Mất mạng'
            : 'Tín hiệu bị gián đoạn';
    statusTone =
      liveState === 'active'
        ? 'bg-emerald-600 text-white'
        : liveState === 'reconnecting'
          ? 'bg-amber-500 text-white'
          : 'bg-rose-600 text-white';
  }

  return (
    <>
      {/* Backdrop for Prep Modal OR Genuine Hardware Interruption Modal */}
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
                        : isLiveMode
                          ? 'bg-cyan-50 text-cyan-700'
                          : 'bg-indigo-50 text-indigo-600'
                    }`}
                  >
                    {phase === 'interrupted' ? (
                      <AlertTriangle className="w-5 h-5" />
                    ) : isLiveMode ? (
                      <Radio className="w-5 h-5" />
                    ) : (
                      <Camera className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                      {phase === 'interrupted'
                        ? 'Tín hiệu camera bị gián đoạn giữa bài'
                        : isLiveMode
                          ? isResumeFlow
                            ? 'Bật lại camera trực tiếp để tiếp tục bài làm'
                            : 'Kiểm tra camera truyền trực tiếp'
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

              {/* Privacy & Notice Banner on Info (Separated cleanly from browser permission!) */}
              {phase === 'info' && (
                <div className="space-y-3">
                  {isLiveMode && (
                    <div className="rounded-2xl bg-cyan-50 border border-cyan-200 p-4 text-xs sm:text-sm text-cyan-950 space-y-2">
                      <div className="flex items-center gap-1.5 font-extrabold text-cyan-900">
                        <Radio className="w-4 h-4 text-cyan-700 shrink-0" />
                        Thông báo truyền camera trực tiếp cho giáo viên
                      </div>
                      <p>
                        Khi em bắt đầu, hình ảnh camera của em sẽ được truyền trực tiếp cho giáo viên phụ trách{' '}
                        <strong>({liveTeacherName || 'Giáo viên phụ trách'})</strong> đến khi em nộp bài hoặc hết giờ.{' '}
                        <strong>Các bạn khác không xem được. Ứng dụng không thu âm, không lưu video.</strong>
                      </p>
                      <ul className="list-disc pl-5 space-y-1 text-xs text-cyan-900/90">
                        <li>Không nhận dạng khuôn mặt, không dùng AI phán đoán gian lận, không có đường dẫn công khai.</li>
                        <li>Chỉ ghi nhật ký thời điểm kỹ thuật (vào bài, bắt đầu, gián đoạn, kết thúc) và tự xóa sau <strong>{liveLogRetentionDays} ngày</strong>.</li>
                        <li>Bước kiểm tra camera tiếp theo <strong>chỉ xem trước trên máy</strong> — chưa truyền cho giáo viên và chưa trừ lượt / tính giờ.</li>
                        <li>Cấp quyền camera trên trình duyệt và xác nhận thông báo này là hai bước tách biệt.</li>
                      </ul>
                    </div>
                  )}

                  {needsSnapshotCapture && (
                    <div className="rounded-2xl bg-indigo-50 border border-indigo-200 p-4 text-xs sm:text-sm text-indigo-950 space-y-2">
                      <div className="flex items-center gap-1.5 font-extrabold text-indigo-900">
                        <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                        {isLiveMode
                          ? 'Chính sách riêng: 01 ảnh xác nhận đầu bài'
                          : 'Thông báo giám sát camera & quyền riêng tư'}
                      </div>
                      <p>
                        {isResumeFlow && hasExistingSnapshot
                          ? 'Lượt này đã lưu ảnh xác nhận đầu bài nên em KHÔNG cần chụp lại.'
                          : 'Hệ thống lưu riêng 01 ảnh xác nhận đầu bài để giáo viên đối chiếu khi cần.'}{' '}
                        <strong>Không thu âm, không lưu video, không tự chụp định kỳ.</strong>
                      </p>
                      <ul className="list-disc pl-5 space-y-1 text-xs text-indigo-900/90">
                        <li>Người được xem ảnh: Chỉ giáo viên phụ trách đợt kiểm tra.</li>
                        <li>Thời hạn tự xóa ảnh: Sau <strong>{retentionDays} ngày</strong> (giáo viên có thể xóa sớm hơn; bài làm và điểm giữ nguyên).</li>
                        {supportContact && <li>Đầu mối hỗ trợ: <strong>{supportContact}</strong></li>}
                      </ul>
                    </div>
                  )}

                  {isLiveMode && preflightStatus.checked && !preflightStatus.ready && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
                      <strong>Lưu ý dịch vụ truyền hình:</strong> {preflightStatus.message} Em vẫn có thể kiểm tra camera trên máy; nếu dịch vụ chưa ổn định khi vào bài, hệ thống sẽ không khóa bài hay làm mất bài.
                    </div>
                  )}

                  {needLiveConsent && (
                    <label className="flex items-start gap-2.5 rounded-xl border border-cyan-200 bg-white p-3 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={liveConsentChecked}
                        onChange={(e) => onLiveConsentChange(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                      />
                      <span>
                        Em đã đọc thông báo truyền hình trực tiếp cho giáo viên phụ trách <strong>{liveTeacherName || ''}</strong> (không thu âm, không lưu video, bạn khác không xem được) và đồng ý trước khi kiểm tra thiết bị.
                      </span>
                    </label>
                  )}

                  {needSnapConsent && (
                    <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={consentChecked}
                        onChange={(e) => onConsentChange(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>
                        Em đồng ý lưu riêng 01 ảnh xác nhận đầu bài trong <strong>{retentionDays} ngày</strong> (không thu âm, không quay video).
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

              {/* Genuine Hardware Camera Interrupted Info */}
              {phase === 'interrupted' && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs sm:text-sm text-amber-950 space-y-1.5">
                  <p className="font-bold">
                    Hệ thống đã lưu tạm câu trả lời hiện tại và tạm khóa đề bài cho đến khi camera trên máy có hình trở lại.
                  </p>
                  <p className="text-xs text-amber-900">
                    • Đồng hồ làm bài vẫn tiếp tục theo giờ máy chủ.<br />
                    • Không tự nộp, không trừ điểm, không kết luận vi phạm chỉ vì mất tín hiệu camera.<br />
                    • Khôi phục không chụp lại ảnh, không tạo lượt mới, không cộng thời gian.<br />
                    • Nếu gặp sự cố thiết bị, em bấm <strong>Cần hỗ trợ</strong> hoặc <strong>Nộp bài</strong>.
                  </p>
                </div>
              )}

              {/* Support Info Toggle */}
              {showSupport && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-700 space-y-1">
                  <div className="font-extrabold text-slate-900">Hướng dẫn hỗ trợ &amp; phương án thay thế</div>
                  <p>
                    1. Đảm bảo địa chỉ dùng <strong>HTTPS</strong> và đóng ứng dụng khác đang dùng camera (Zoom/Zalo/Teams).<br />
                    2. Cho phép quyền <strong>Camera</strong> tại biểu tượng ổ khóa trên thanh địa chỉ trình duyệt (ứng dụng không xin micro, vị trí hay chia sẻ màn hình).<br />
                    3. Nếu thiết bị không có camera hoặc không thể cấp quyền, nhà trường có phương án kiểm tra thay thế / miễn trừ. <strong>Em không bị tự động kết luận vi phạm.</strong>
                  </p>
                  {supportContact && (
                    <p className="font-bold text-indigo-700 pt-1">
                      Đầu mối hỗ trợ: {supportContact}
                    </p>
                  )}
                </div>
              )}

              {/* Live preview slot inside Prep Modal */}
              {(phase === 'opening' || phase === 'align' || phase === 'countdown' || phase === 'review') && (
                <div className="space-y-2">
                  {isLiveMode && (
                    <div className="flex justify-center">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 border border-sky-200 px-3 py-1 text-xs font-extrabold text-sky-900">
                        <span className="w-2 h-2 rounded-full bg-sky-500" />
                        Chỉ xem trước trên máy — chưa truyền cho giáo viên
                      </span>
                    </div>
                  )}

                  {phase === 'review' && snapshotDataUrl ? (
                    <div className="relative rounded-2xl overflow-hidden bg-slate-900 aspect-video max-h-[280px] mx-auto flex items-center justify-center">
                      <img
                        src={snapshotDataUrl}
                        alt="Ảnh xác nhận đầu bài"
                        className="w-full h-full object-contain"
                      />
                      <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-emerald-600/95 px-2.5 py-1 text-[11px] font-bold text-white">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Ảnh xem lại tại máy (chưa truyền video)
                      </span>
                    </div>
                  ) : (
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
                    {phase === 'align' && (needsSnapshotCapture && !(isResumeFlow && hasExistingSnapshot)
                      ? 'Em hãy căn khuôn mặt rõ trong khung hình rồi bấm chụp ảnh xác nhận.'
                      : 'Em hãy căn khuôn mặt rõ trong khung hình. Khi bấm bắt đầu, luồng này sẽ truyền trực tiếp cho giáo viên phụ trách.')}
                    {phase === 'countdown' && 'Giữ yên vị trí — hệ thống đang chụp 01 ảnh xác nhận tại máy...'}
                    {phase === 'review' && 'Nếu ảnh bị mờ, bấm "Chụp lại". Chỉ 01 ảnh cuối cùng được lưu khi bắt đầu.'}
                    {phase === 'opening' && 'Chỉ dùng camera trước (audio: false), không xin micro.'}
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
                        disabled={!canOpenCamera}
                        onClick={onOpenCamera}
                        className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Camera className="w-4 h-4" />
                        {isLiveMode ? 'Mở camera kiểm tra' : 'Mở camera'}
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
                        Quay lại
                      </button>
                      {!needsSnapshotCapture || (isResumeFlow && hasExistingSnapshot) ? (
                        <button
                          type="button"
                          disabled={startingBusy}
                          onClick={onConfirmStart}
                          className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                        >
                          {startingBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          {isResumeFlow
                            ? 'Sẵn sàng · Tiếp tục làm bài'
                            : isLiveMode
                              ? 'Xác nhận & bắt đầu truyền'
                              : 'Xác nhận và bắt đầu'}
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
                        {isLiveMode ? 'Xác nhận & bắt đầu truyền' : 'Xác nhận và bắt đầu'}
                      </button>
                    </>
                  )}

                  {phase === 'starting' && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Đang xác thực lượt làm &amp; mở đề...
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
              ? 'bottom-3 right-3 rounded-2xl shadow-lg border border-slate-200 bg-white p-1.5 flex items-center gap-2 transition-all duration-200 max-w-[92vw]'
              : 'bottom-3 right-3 rounded-2xl shadow-xl border border-slate-200 bg-white p-1.5 w-[176px] sm:w-[216px] transition-all duration-200'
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
          <div className={`space-y-1 ${minimized ? 'flex items-center gap-1.5 space-y-0' : 'pt-1.5 px-0.5'}`}>
            <div className="flex items-center justify-between gap-1">
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold leading-tight ${statusTone}`}>
                <span className={`w-1.5 h-1.5 rounded-full bg-white shrink-0 ${liveStreamState === 'streaming' || liveState === 'active' ? 'animate-pulse' : ''}`} />
                <span className="truncate max-w-[140px]">{statusLabel}</span>
              </span>
              <button
                type="button"
                onClick={onToggleMinimized}
                title={minimized ? 'Hiện khung camera' : 'Thu gọn khung camera (vẫn bật)'}
                aria-label={minimized ? 'Hiện khung camera' : 'Thu gọn khung camera'}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                {minimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
              </button>
            </div>

            {!minimized && isLiveMode && liveStreamState === 'streaming' && (
              <div className="text-[9.5px] leading-tight text-slate-500">
                Đang phát luồng video · Không xác nhận GV đang mở xem
              </div>
            )}

            {!minimized && isLiveMode && (networkQuality === 'weak' || networkQuality === 'lost') && (
              <div className="flex items-center gap-1 text-[9.5px] font-semibold text-amber-700 leading-tight">
                <WifiOff className="w-3 h-3 shrink-0" />
                <span>Mạng yếu — ưu tiên lưu bài</span>
              </div>
            )}

            {!minimized && isLiveMode && liveStreamState === 'service_error' && (
              <div className="space-y-1 pt-0.5">
                <div className="text-[9.5px] font-semibold text-amber-800 leading-tight">
                  {liveStreamNote || 'Lỗi dịch vụ truyền hình — bài làm vẫn mở.'}
                </div>
                <button
                  type="button"
                  onClick={onRetryLiveConnection}
                  className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-amber-100 hover:bg-amber-200 px-2 py-1 text-[10px] font-bold text-amber-900 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Thử kết nối lại truyền hình
                </button>
              </div>
            )}

            {!minimized && isLiveMode && liveStreamState === 'reconnecting' && liveStreamNote && (
              <div className="text-[9.5px] font-semibold text-amber-800 leading-tight">
                {liveStreamNote}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
};
