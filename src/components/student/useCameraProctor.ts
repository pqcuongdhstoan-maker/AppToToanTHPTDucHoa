import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getAuthToken } from '../../lib/api';
import { StudentLivePublisher, type NetworkQualityLevel } from '../../lib/liveCameraClient';

export type CameraMode = 'legacy' | 'live' | 'live_with_snapshot';

export type CameraPhase =
  | 'idle'
  | 'info'
  | 'opening'
  | 'align'
  | 'countdown'
  | 'review'
  | 'starting'
  | 'exam'
  | 'interrupted'
  | 'error';

export type CameraLiveState =
  | 'active'
  | 'reconnecting'
  | 'interrupted'
  | 'network_offline'
  | 'tab_hidden'
  | 'unknown';

export type LiveStreamUiState =
  | 'idle'
  | 'local_preview'
  | 'connecting'
  | 'streaming'
  | 'reconnecting'
  | 'interrupted'
  | 'service_error'
  | 'stopped';

interface UseCameraProctorOptions {
  onBeforePermissionPrompt: () => void;
  onAfterPermissionPrompt: () => void;
  onCameraLostDuringExam?: () => Promise<void> | void;
  onCameraRestoredDuringExam?: () => void;
}

const MAX_SFU_RECONNECT_ATTEMPTS = 5;

function isSecureEnoughForCamera(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const h = window.location.hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

export function useCameraProctor({
  onBeforePermissionPrompt,
  onAfterPermissionPrompt,
  onCameraLostDuringExam,
  onCameraRestoredDuringExam,
}: UseCameraProctorOptions) {
  const [cameraMode, setCameraMode] = useState<CameraMode>('legacy');
  const [phase, setPhase] = useState<CameraPhase>('idle');
  const [liveState, setLiveState] = useState<CameraLiveState>('unknown');
  const [liveStreamState, setLiveStreamState] = useState<LiveStreamUiState>('idle');
  const [liveStreamNote, setLiveStreamNote] = useState('');
  const [networkQuality, setNetworkQuality] = useState<NetworkQualityLevel>('unknown');
  const [livePolicyVersion, setLivePolicyVersion] = useState('');
  const [preflightStatus, setPreflightStatus] = useState<{
    checked: boolean;
    ready: boolean;
    message: string;
  }>({ checked: false, ready: true, message: '' });

  const [errorMsg, setErrorMsg] = useState('');
  const [countdown, setCountdown] = useState<number>(0);
  const [snapshotDataUrl, setSnapshotDataUrl] = useState<string>('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [liveConsentChecked, setLiveConsentChecked] = useState(false);
  const [isResumeFlow, setIsResumeFlow] = useState(false);
  const [hasExistingSnapshot, setHasExistingSnapshot] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [showSupport, setShowSupport] = useState(false);
  const [lastHeartbeatOkAt, setLastHeartbeatOkAt] = useState<number | null>(null);
  const [reconnectAttemptCount, setReconnectAttemptCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackCleanupRef = useRef<(() => void) | null>(null);
  const publisherRef = useRef<StudentLivePublisher | null>(null);
  const tokenAbortRef = useRef<AbortController | null>(null);
  const tokenRenewTimerRef = useRef<number | null>(null);
  const sfuRetryTimerRef = useRef<number | null>(null);
  const sfuRetryCountRef = useRef<number>(0);

  const cameraModeRef = useRef<CameraMode>('legacy');
  const camVersionRef = useRef<number>(0);
  const stoppedRef = useRef<boolean>(false);
  const phaseRef = useRef<CameraPhase>('idle');
  const activeSubIdRef = useRef<string | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const monitorTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const lastVideoTimeRef = useRef<number>(-1);
  const lastFrameProgressAtRef = useRef<number>(0);
  const frameCallbackIdRef = useRef<number | null>(null);
  const liveStateRef = useRef<CameraLiveState>('unknown');
  const liveStreamStateRef = useRef<LiveStreamUiState>('idle');
  const startRequestIdRef = useRef<string>('');
  const lastSentSignalAtRef = useRef<number>(0);
  const liveConnectingRef = useRef<boolean>(false);

  const lostCbRef = useRef(onCameraLostDuringExam);
  const restoredCbRef = useRef(onCameraRestoredDuringExam);
  lostCbRef.current = onCameraLostDuringExam;
  restoredCbRef.current = onCameraRestoredDuringExam;

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    liveStateRef.current = liveState;
  }, [liveState]);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);

  useEffect(() => {
    liveStreamStateRef.current = liveStreamState;
  }, [liveStreamState]);

  const clearTimers = useCallback(() => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (monitorTimerRef.current) {
      window.clearInterval(monitorTimerRef.current);
      monitorTimerRef.current = null;
    }
    if (heartbeatTimerRef.current) {
      window.clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    if (tokenRenewTimerRef.current) {
      window.clearTimeout(tokenRenewTimerRef.current);
      tokenRenewTimerRef.current = null;
    }
    if (sfuRetryTimerRef.current) {
      window.clearTimeout(sfuRetryTimerRef.current);
      sfuRetryTimerRef.current = null;
    }
    const v = videoRef.current as (HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void }) | null;
    if (frameCallbackIdRef.current !== null && v?.cancelVideoFrameCallback) {
      try {
        v.cancelVideoFrameCallback(frameCallbackIdRef.current);
      } catch {
        // ignore
      }
      frameCallbackIdRef.current = null;
    }
  }, []);

  const disposePublisherOnly = useCallback(() => {
    if (tokenAbortRef.current) {
      try {
        tokenAbortRef.current.abort();
      } catch {
        // ignore
      }
      tokenAbortRef.current = null;
    }
    if (tokenRenewTimerRef.current) {
      window.clearTimeout(tokenRenewTimerRef.current);
      tokenRenewTimerRef.current = null;
    }
    if (sfuRetryTimerRef.current) {
      window.clearTimeout(sfuRetryTimerRef.current);
      sfuRetryTimerRef.current = null;
    }
    if (publisherRef.current) {
      publisherRef.current.disconnect();
      publisherRef.current = null;
    }
    liveConnectingRef.current = false;
  }, []);

  const stopTracksOnly = useCallback(() => {
    if (trackCleanupRef.current) {
      trackCleanupRef.current();
      trackCleanupRef.current = null;
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // ignore
          }
        });
      } catch {
        // ignore
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
  }, []);

  const sendLegacyHeartbeat = useCallback(
    async (
      status: CameraLiveState,
      reason: string,
      kind: 'camera_lost' | 'network_offline' | 'tab_hidden' | 'unknown' = 'camera_lost',
      subIdOverride?: string,
    ) => {
      const subId = subIdOverride || activeSubIdRef.current;
      if (!subId) return;
      if (!navigator.onLine) return;
      try {
        await apiFetch(`/api/student/submissions/${encodeURIComponent(subId)}/camera-heartbeat`, {
          method: 'POST',
          body: JSON.stringify({ status, reason, kind, at: new Date().toISOString() }),
        });
        setLastHeartbeatOkAt(Date.now());
      } catch {
        // ignore transient network failure
      }
    },
    [],
  );

  const sendLiveSignal = useCallback(
    async (
      status: 'connecting' | 'live' | 'reconnecting' | 'interrupted' | 'service_error' | 'unknown',
      errorKind: 'camera_lost' | 'permission_revoked' | 'network_weak' | 'network_offline' | 'service_error' | 'tab_hidden' | 'unknown',
      reason: string,
      subIdOverride?: string,
    ) => {
      const subId = subIdOverride || activeSubIdRef.current;
      if (!subId || cameraModeRef.current === 'legacy') return;
      if (!navigator.onLine) return;
      lastSentSignalAtRef.current = Date.now();
      try {
        await apiFetch(`/api/student/submissions/${encodeURIComponent(subId)}/live-camera/signal`, {
          method: 'POST',
          body: JSON.stringify({ status, errorKind, reason }),
        });
        setLastHeartbeatOkAt(Date.now());
      } catch {
        // Keep exam unblocked on transient signal API failure
      }
    },
    [],
  );

  const sendBeaconStop = useCallback((subId: string, reason: string) => {
    try {
      const token = getAuthToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      fetch(`/api/student/submissions/${encodeURIComponent(subId)}/live-camera/stop`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // ignore
    }
  }, []);

  /**
   * Immediately stops SFU publishing, aborts pending requests, stops ALL hardware tracks,
   * detaches <video>, and notifies backend via keepalive (NEVER waits for exam sync!).
   */
  const stopCamera = useCallback(
    (stopReason: 'submitted' | 'timeout' | 'teacher_closed' | 'logout' | 'page_exit' | 'cancel' = 'cancel') => {
      const prevSubId = activeSubIdRef.current;
      const wasLiveMode = cameraModeRef.current !== 'legacy';

      camVersionRef.current += 1;
      stoppedRef.current = true;
      activeSubIdRef.current = null;
      startRequestIdRef.current = '';
      sfuRetryCountRef.current = 0;

      // Stop media & SFU IMMEDIATELY before any network call
      clearTimers();
      disposePublisherOnly();
      stopTracksOnly();

      if (prevSubId && wasLiveMode) {
        sendBeaconStop(prevSubId, stopReason);
      }

      setSnapshotDataUrl('');
      setCountdown(0);
      setConsentChecked(false);
      setLiveConsentChecked(false);
      setShowSupport(false);
      setErrorMsg('');
      setMinimized(false);
      setNetworkQuality('unknown');
      setReconnectAttemptCount(0);
      setLiveStreamNote('');
      setLiveStreamState(wasLiveMode ? 'stopped' : 'idle');
      setPhase('idle');
      setLiveState('unknown');
    },
    [clearTimers, disposePublisherOnly, sendBeaconStop, stopTracksOnly],
  );

  const generateRequestId = () => {
    const rand =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    return `req_${rand.slice(0, 28)}`;
  };

  const attachStreamToVideo = useCallback(async (stream: MediaStream, expectedVersion: number) => {
    const v = videoRef.current;
    if (!v) return;
    if (v.srcObject !== stream) {
      v.srcObject = stream;
    }
    v.muted = true;
    v.playsInline = true;
    try {
      await v.play();
    } catch {
      // autoplay settles slightly later
    }
    if (camVersionRef.current !== expectedVersion || stoppedRef.current) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      return;
    }
    lastVideoTimeRef.current = v.currentTime || 0;
    lastFrameProgressAtRef.current = Date.now();

    const rVfcVideo = v as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof rVfcVideo.requestVideoFrameCallback === 'function') {
      const tickFrame = () => {
        if (camVersionRef.current !== expectedVersion || stoppedRef.current) return;
        lastFrameProgressAtRef.current = Date.now();
        frameCallbackIdRef.current = rVfcVideo.requestVideoFrameCallback!(tickFrame);
      };
      frameCallbackIdRef.current = rVfcVideo.requestVideoFrameCallback(tickFrame);
    }
  }, []);

  const bindVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && streamRef.current) {
      if (el.srcObject !== streamRef.current) {
        el.srcObject = streamRef.current;
      }
      el.muted = true;
      el.playsInline = true;
      el.play().catch(() => {});
    }
  }, []);

  const hasLiveFrameNow = useCallback((): boolean => {
    const stream = streamRef.current;
    const v = videoRef.current;
    if (!stream || !v) return false;
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState !== 'live' || !track.enabled || track.muted) return false;
    if (v.videoWidth === 0 || v.videoHeight === 0 || v.readyState < 2) return false;
    return true;
  }, []);

  const connectLivePublisherRef = useRef<(subId: string, isRetry?: boolean) => Promise<void>>(async () => {});

  const scheduleBoundedSfuReconnect = useCallback((subId: string, reason: string) => {
    if (stoppedRef.current || activeSubIdRef.current !== subId || cameraModeRef.current === 'legacy') return;
    if (sfuRetryTimerRef.current) return;
    if (sfuRetryCountRef.current >= MAX_SFU_RECONNECT_ATTEMPTS) {
      setLiveStreamState('service_error');
      setLiveStreamNote('Không kết nối được máy chủ truyền hình sau nhiều lần thử. Bài làm vẫn mở và tự lưu bình thường.');
      sendLiveSignal('service_error', 'service_error', reason, subId);
      return;
    }
    sfuRetryCountRef.current += 1;
    const attempt = sfuRetryCountRef.current;
    setReconnectAttemptCount(attempt);
    setLiveStreamState('reconnecting');
    setLiveStreamNote(`Lỗi kết nối truyền hình — đang tự thử lại (${attempt}/${MAX_SFU_RECONNECT_ATTEMPTS}). Bài làm vẫn mở bình thường.`);
    const delayMs = Math.min(15000, 1500 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 600);
    sfuRetryTimerRef.current = window.setTimeout(() => {
      sfuRetryTimerRef.current = null;
      if (stoppedRef.current || activeSubIdRef.current !== subId) return;
      if (!navigator.onLine) {
        setLiveStreamNote('Đang chờ mạng trở lại để tiếp tục truyền hình. Bài làm vẫn được giữ nguyên.');
        scheduleBoundedSfuReconnect(subId, 'Mất kết nối mạng phía học sinh.');
        return;
      }
      connectLivePublisherRef.current(subId, true);
    }, delayMs);
  }, [sendLiveSignal]);

  const connectLivePublisher = useCallback(
    async (subId: string, isRetry = false) => {
      if (stoppedRef.current || cameraModeRef.current === 'legacy') return;
      const track = streamRef.current?.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') {
        // Hardware camera is genuinely missing — do not report service_error
        setLiveStreamState('interrupted');
        setLiveStreamNote('Camera chưa sẵn sàng trên thiết bị.');
        return;
      }
      if (liveConnectingRef.current) return;
      liveConnectingRef.current = true;

      disposePublisherOnly();
      liveConnectingRef.current = true;
      setLiveStreamState(isRetry ? 'reconnecting' : 'connecting');
      setLiveStreamNote(isRetry ? 'Đang kết nối lại máy chủ truyền hình...' : 'Đang thiết lập truyền hình trực tiếp...');

      const abortCtrl = new AbortController();
      tokenAbortRef.current = abortCtrl;
      const myVersion = camVersionRef.current;

      try {
        const res = await apiFetch<{
          sfuUrl: string;
          token: string;
          expiresAt: string;
          staleSignalSeconds?: number;
        }>(`/api/student/submissions/${encodeURIComponent(subId)}/live-camera/token`, {
          method: 'POST',
          signal: abortCtrl.signal,
        });

        if (stoppedRef.current || camVersionRef.current !== myVersion || activeSubIdRef.current !== subId) {
          return;
        }

        const publisher = new StudentLivePublisher({
          onConnectionState: (cPhase, reason) => {
            if (stoppedRef.current || activeSubIdRef.current !== subId) return;
            if (cPhase === 'reconnecting') {
              setLiveStreamState('reconnecting');
              setLiveStreamNote(reason || 'Đang kết nối lại máy chủ truyền hình...');
              sendLiveSignal('reconnecting', 'service_error', reason || 'Đang kết nối lại SFU.', subId);
            } else if (cPhase === 'disconnected') {
              setLiveStreamState('service_error');
              setLiveStreamNote('Tín hiệu dịch vụ truyền hình tạm ngắt — bài làm vẫn mở bình thường.');
            }
          },
          onNetworkQuality: (level) => {
            if (stoppedRef.current) return;
            setNetworkQuality(level);
            if (level === 'weak') {
              setLiveStreamNote('Mạng yếu — hệ thống tự giảm chất lượng video để ưu tiên lưu bài.');
              sendLiveSignal('live', 'network_weak', 'Mạng phía học sinh yếu (đang giảm chất lượng video).', subId);
            } else if (level === 'lost') {
              setLiveStreamNote('Mạng rất yếu hoặc chập chờn — bài làm vẫn được giữ tại máy.');
            } else if (level === 'good' && liveStreamStateRef.current === 'streaming') {
              setLiveStreamNote('');
            }
          },
          onOutboundEvidence: (active) => {
            if (stoppedRef.current || activeSubIdRef.current !== subId) return;
            if (active && hasLiveFrameNow()) {
              sfuRetryCountRef.current = 0;
              setReconnectAttemptCount(0);
              if (liveStreamStateRef.current !== 'streaming') {
                setLiveStreamState('streaming');
                setLiveStreamNote('');
                sendLiveSignal('live', 'unknown', 'Luồng camera đang phát tới máy chủ truyền hình.', subId);
              }
            }
          },
          onServerDisconnected: (reason) => {
            if (stoppedRef.current || activeSubIdRef.current !== subId) return;
            scheduleBoundedSfuReconnect(subId, reason || 'Kết nối tới máy chủ SFU bị ngắt.');
          },
        });

        publisherRef.current = publisher;
        await publisher.connectAndPublish({
          sfuUrl: res.sfuUrl,
          token: res.token,
          videoTrack: track,
          signal: abortCtrl.signal,
        });

        if (stoppedRef.current || camVersionRef.current !== myVersion || activeSubIdRef.current !== subId) {
          publisher.disconnect();
          if (publisherRef.current === publisher) publisherRef.current = null;
          return;
        }

        // Schedule proactive token refresh ~30s before expiry (re-authorizes against server!)
        const expMs = new Date(res.expiresAt).getTime();
        const waitMs = Number.isFinite(expMs) ? Math.max(30_000, expMs - Date.now() - 30_000) : 240_000;
        tokenRenewTimerRef.current = window.setTimeout(() => {
          if (stoppedRef.current || activeSubIdRef.current !== subId) return;
          if (navigator.onLine && hasLiveFrameNow()) {
            connectLivePublisherRef.current(subId, true);
          }
        }, waitMs);
      } catch (err: any) {
        if (stoppedRef.current || abortCtrl.signal.aborted || activeSubIdRef.current !== subId) return;
        const status = err?.status;
        if (status === 409 || status === 403) {
          // Ended / revoked / exempted — do NOT hammer retry!
          setLiveStreamState('stopped');
          setLiveStreamNote(err?.message || 'Phiên truyền camera đã kết thúc.');
          return;
        }
        // Service unavailable / network error — DO NOT lock student's exam!
        setLiveStreamState('service_error');
        const msg = err instanceof Error ? err.message : 'Lỗi dịch vụ truyền hình.';
        setLiveStreamNote(`${msg} Bài làm vẫn mở và tự lưu bình thường.`);
        sendLiveSignal('service_error', 'service_error', msg, subId);
        scheduleBoundedSfuReconnect(subId, msg);
      } finally {
        liveConnectingRef.current = false;
      }
    },
    [disposePublisherOnly, hasLiveFrameNow, scheduleBoundedSfuReconnect, sendLiveSignal],
  );

  connectLivePublisherRef.current = connectLivePublisher;

  const markInterrupted = useCallback(
    async (
      reason: string,
      kind: 'camera_lost' | 'permission_revoked' | 'network_offline' | 'tab_hidden' | 'unknown' = 'camera_lost',
    ) => {
      if (stoppedRef.current) return;
      const curPhase = phaseRef.current;
      if (curPhase === 'countdown') {
        if (countdownTimerRef.current) {
          window.clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setCountdown(0);
        setPhase('align');
        setErrorMsg(reason);
        return;
      }
      if (curPhase === 'exam') {
        setLiveState(kind === 'network_offline' ? 'network_offline' : kind === 'tab_hidden' ? 'tab_hidden' : 'interrupted');
        setErrorMsg(reason);
        if (kind === 'camera_lost' || kind === 'permission_revoked') {
          disposePublisherOnly();
          setLiveStreamState('interrupted');
          setLiveStreamNote(reason);
          setPhase('interrupted');
          if (lostCbRef.current) {
            try {
              await lostCbRef.current();
            } catch {
              // ignore flush error
            }
          }
          if (cameraModeRef.current !== 'legacy') {
            await sendLiveSignal('interrupted', kind, reason);
          } else {
            await sendLegacyHeartbeat('interrupted', reason, 'camera_lost');
          }
        } else {
          if (cameraModeRef.current !== 'legacy') {
            await sendLiveSignal('reconnecting', kind, reason);
          } else {
            await sendLegacyHeartbeat(kind === 'network_offline' ? 'network_offline' : 'tab_hidden', reason, kind);
          }
        }
      }
    },
    [disposePublisherOnly, sendLegacyHeartbeat, sendLiveSignal],
  );

  const openCamera = useCallback(
    async (opts?: { isReconnect?: boolean }): Promise<boolean> => {
      setErrorMsg('');
      const isReconnect = Boolean(opts?.isReconnect);
      if (isReconnect) {
        setLiveState('reconnecting');
      } else {
        setPhase('opening');
      }

      if (!isSecureEnoughForCamera()) {
        const msg =
          'Camera chỉ mở được qua kết nối bảo mật HTTPS (hoặc localhost khi thử nghiệm cục bộ). Em vui lòng kiểm tra địa chỉ trang web hoặc liên hệ giáo viên hỗ trợ.';
        setErrorMsg(msg);
        setPhase(isReconnect ? 'interrupted' : 'error');
        if (isReconnect) setLiveState('interrupted');
        return false;
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg =
          'Thiết bị hoặc trình duyệt này không hỗ trợ camera. Em vui lòng đổi trình duyệt/thiết bị hoặc bấm "Cần hỗ trợ" để giáo viên sắp xếp phương án thay thế.';
        setErrorMsg(msg);
        setPhase(isReconnect ? 'interrupted' : 'error');
        if (isReconnect) setLiveState('interrupted');
        return false;
      }

      const myVersion = ++camVersionRef.current;
      stoppedRef.current = false;
      stopTracksOnly();

      onBeforePermissionPrompt();
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false, // STRICTLY forbidden to request microphone!
        });
      } catch (err: any) {
        onAfterPermissionPrompt();
        if (camVersionRef.current !== myVersion || stoppedRef.current) return false;
        const name = String(err?.name || '');
        const isRevoked = name === 'NotAllowedError' || name === 'PermissionDeniedError';
        let msg = 'Không thể mở camera. Em vui lòng thử lại hoặc liên hệ giáo viên hỗ trợ.';
        if (isRevoked) {
          msg = 'Em chưa cấp quyền camera trên trình duyệt (hoặc quyền đã bị thu hồi). Đây không tự động bị xem là vi phạm — em hãy cấp lại quyền hoặc bấm "Cần hỗ trợ".';
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          msg = 'Không tìm thấy camera trên thiết bị này. Em vui lòng kiểm tra thiết bị hoặc liên hệ giáo viên để được hỗ trợ / phương án thay thế.';
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          msg = 'Camera đang được ứng dụng khác sử dụng hoặc tạm thời bận. Em hãy đóng ứng dụng khác rồi thử lại.';
        }
        setErrorMsg(msg);
        if (isReconnect) {
          setLiveState('interrupted');
          setLiveStreamState('interrupted');
          setPhase('interrupted');
          if (cameraModeRef.current !== 'legacy' && activeSubIdRef.current) {
            sendLiveSignal('interrupted', isRevoked ? 'permission_revoked' : 'camera_lost', msg);
          }
        } else {
          setPhase('error');
        }
        return false;
      }

      onAfterPermissionPrompt();

      // Guard race: stop immediately if student exited/submitted during OS prompt
      if (camVersionRef.current !== myVersion || stoppedRef.current) {
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // ignore
          }
        });
        return false;
      }

      // Defensive guarantee: ensure ZERO audio tracks exist
      stream.getAudioTracks().forEach((at) => {
        try {
          at.stop();
          stream.removeTrack(at);
        } catch {
          // ignore
        }
      });

      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (!track) {
        stream.getTracks().forEach((t) => t.stop());
        setErrorMsg('Không nhận được luồng hình ảnh từ camera.');
        if (!isReconnect) setPhase('error');
        return false;
      }

      const handleEnded = () => {
        if (camVersionRef.current !== myVersion || stoppedRef.current) return;
        markInterrupted('Camera đã ngắt kết nối hoặc quyền camera bị thu hồi.', 'permission_revoked');
      };
      const handleMute = () => {
        if (camVersionRef.current !== myVersion || stoppedRef.current) return;
        window.setTimeout(() => {
          if (camVersionRef.current !== myVersion || stoppedRef.current) return;
          if (track.muted && phaseRef.current === 'exam') {
            markInterrupted('Camera tạm ngừng cấp hình ảnh.', 'camera_lost');
          }
        }, 1200);
      };
      const handleUnmute = () => {
        if (camVersionRef.current !== myVersion || stoppedRef.current) return;
        lastFrameProgressAtRef.current = Date.now();
        if (phaseRef.current === 'interrupted' && hasLiveFrameNow()) {
          setLiveState('active');
          setPhase('exam');
          setErrorMsg('');
          if (cameraModeRef.current !== 'legacy' && activeSubIdRef.current) {
            connectLivePublisherRef.current(activeSubIdRef.current, true);
          } else {
            sendLegacyHeartbeat('active', 'Camera đã khôi phục tín hiệu', 'camera_lost');
          }
          restoredCbRef.current?.();
        }
      };

      track.addEventListener('ended', handleEnded);
      track.addEventListener('mute', handleMute);
      track.addEventListener('unmute', handleUnmute);
      trackCleanupRef.current = () => {
        track.removeEventListener('ended', handleEnded);
        track.removeEventListener('mute', handleMute);
        track.removeEventListener('unmute', handleUnmute);
      };

      await attachStreamToVideo(stream, myVersion);
      if (camVersionRef.current !== myVersion || stoppedRef.current) return false;

      let ready = hasLiveFrameNow();
      for (let i = 0; i < 15 && !ready; i++) {
        await new Promise((r) => window.setTimeout(r, 150));
        if (camVersionRef.current !== myVersion || stoppedRef.current) return false;
        ready = hasLiveFrameNow();
      }
      if (!ready) {
        setErrorMsg('Camera đã mở nhưng chưa nhận được khung hình thật. Em vui lòng kiểm tra nắp che hoặc thử lại.');
        if (isReconnect) {
          setLiveState('interrupted');
          setPhase('interrupted');
        } else {
          setPhase('error');
        }
        return false;
      }

      setLiveState('active');
      if (isReconnect && activeSubIdRef.current) {
        setPhase('exam');
        setErrorMsg('');
        if (cameraModeRef.current !== 'legacy') {
          sfuRetryCountRef.current = 0;
          await connectLivePublisherRef.current(activeSubIdRef.current, true);
        } else {
          await sendLegacyHeartbeat('active', 'Camera đã kết nối lại thành công', 'camera_lost');
        }
        restoredCbRef.current?.();
      } else {
        if (cameraModeRef.current !== 'legacy') {
          setLiveStreamState('local_preview');
        }
        setPhase('align');
      }
      return true;
    },
    [
      attachStreamToVideo,
      hasLiveFrameNow,
      markInterrupted,
      onAfterPermissionPrompt,
      onBeforePermissionPrompt,
      sendLegacyHeartbeat,
      sendLiveSignal,
      stopTracksOnly,
    ],
  );

  // Continuous frame-progress & heartbeat monitor while in exam or interrupted
  useEffect(() => {
    if (phase !== 'exam' && phase !== 'interrupted') {
      if (monitorTimerRef.current) {
        window.clearInterval(monitorTimerRef.current);
        monitorTimerRef.current = null;
      }
      if (heartbeatTimerRef.current) {
        window.clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
      return;
    }

    monitorTimerRef.current = window.setInterval(() => {
      if (stoppedRef.current) return;
      if (document.visibilityState === 'hidden') return;

      const v = videoRef.current;
      if (!hasLiveFrameNow()) {
        if (phaseRef.current === 'exam') {
          markInterrupted('Camera bị gián đoạn hoặc không còn cấp hình ảnh.', 'camera_lost');
        }
        return;
      }

      if (v && v.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = v.currentTime;
        lastFrameProgressAtRef.current = Date.now();
      }

      if (phaseRef.current === 'exam' && Date.now() - lastFrameProgressAtRef.current > 7000) {
        markInterrupted('Khung hình camera bị đứng quá lâu. Vui lòng kết nối lại camera.', 'camera_lost');
      }
    }, 1500);

    heartbeatTimerRef.current = window.setInterval(() => {
      if (stoppedRef.current || !activeSubIdRef.current) return;
      if (!navigator.onLine) {
        setLiveState('network_offline');
        if (cameraModeRef.current !== 'legacy') {
          setLiveStreamNote('Mất mạng — bài làm vẫn lưu tạm trên máy và sẽ đồng bộ khi có mạng.');
        }
        return;
      }

      if (cameraModeRef.current !== 'legacy') {
        const curLs = liveStreamStateRef.current;
        if (phaseRef.current === 'interrupted') {
          sendLiveSignal('interrupted', 'camera_lost', 'Camera vẫn đang bị gián đoạn.');
        } else if (curLs === 'streaming' && hasLiveFrameNow()) {
          sendLiveSignal('live', 'unknown', 'Luồng camera đang phát.');
        } else if (curLs === 'service_error') {
          sendLiveSignal('service_error', 'service_error', 'Lỗi dịch vụ truyền hình — bài làm vẫn mở.');
        }
      } else {
        if (phaseRef.current === 'exam' && hasLiveFrameNow()) {
          sendLegacyHeartbeat('active', 'Camera đang hoạt động bình thường', 'camera_lost');
        } else if (phaseRef.current === 'interrupted') {
          sendLegacyHeartbeat('interrupted', 'Camera vẫn đang bị gián đoạn', 'camera_lost');
        }
      }
    }, 15000);

    return () => {
      if (monitorTimerRef.current) {
        window.clearInterval(monitorTimerRef.current);
        monitorTimerRef.current = null;
      }
      if (heartbeatTimerRef.current) {
        window.clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
    };
  }, [hasLiveFrameNow, markInterrupted, phase, sendLegacyHeartbeat, sendLiveSignal]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden' && phaseRef.current === 'countdown') {
        if (countdownTimerRef.current) {
          window.clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setCountdown(0);
        setPhase('align');
        setErrorMsg('Em đã rời khỏi màn hình khi đang đếm ngược. Hãy giữ màn hình hiển thị và bấm Sẵn sàng lại.');
      }
    };
    const onPageHide = () => {
      stopCamera('page_exit');
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [stopCamera]);

  useEffect(() => {
    return () => {
      camVersionRef.current += 1;
      stoppedRef.current = true;
      const prevSub = activeSubIdRef.current;
      const wasLive = cameraModeRef.current !== 'legacy';
      clearTimers();
      disposePublisherOnly();
      stopTracksOnly();
      if (prevSub && wasLive) {
        sendBeaconStop(prevSub, 'page_exit');
      }
    };
  }, [clearTimers, disposePublisherOnly, sendBeaconStop, stopTracksOnly]);

  const captureFrameToDataUrl = useCallback((): string | null => {
    if (document.visibilityState !== 'visible') return null;
    if (!hasLiveFrameNow()) return null;
    const v = videoRef.current;
    if (!v) return null;
    const targetW = Math.min(640, v.videoWidth);
    const scale = targetW / v.videoWidth;
    const targetH = Math.max(1, Math.round(v.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  }, [hasLiveFrameNow]);

  const startCountdownAndCapture = useCallback(() => {
    setErrorMsg('');
    if (!hasLiveFrameNow()) {
      setErrorMsg('Chưa nhận được hình ảnh trực tiếp từ camera. Em hãy chờ hình rõ rồi thử lại.');
      return;
    }
    if (document.visibilityState !== 'visible') {
      setErrorMsg('Em hãy giữ màn hình hiện tại để chụp ảnh xác nhận.');
      return;
    }
    setPhase('countdown');
    setCountdown(3);
    if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);

    let remain = 3;
    countdownTimerRef.current = window.setInterval(() => {
      if (stoppedRef.current || document.visibilityState !== 'visible') {
        if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
        setCountdown(0);
        setPhase('align');
        return;
      }
      remain -= 1;
      if (remain > 0) {
        setCountdown(remain);
      } else {
        if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
        setCountdown(0);
        const captured = captureFrameToDataUrl();
        if (!captured) {
          setErrorMsg('Không thể chụp ảnh vì camera mất tín hiệu. Em vui lòng kiểm tra lại.');
          setPhase('align');
          return;
        }
        setSnapshotDataUrl(captured);
        setPhase('review');
      }
    }, 1000);
  }, [captureFrameToDataUrl, hasLiveFrameNow]);

  const retakeSnapshot = useCallback(() => {
    setSnapshotDataUrl('');
    setErrorMsg('');
    setPhase(hasLiveFrameNow() ? 'align' : 'error');
  }, [hasLiveFrameNow]);

  const beginFlow = useCallback(
    (opts: {
      mode?: CameraMode;
      isResume: boolean;
      hasSnapshot: boolean;
      policyVersion?: string;
    }) => {
      const nextMode: CameraMode = opts.mode || 'legacy';
      stoppedRef.current = false;
      setCameraMode(nextMode);
      cameraModeRef.current = nextMode;
      setLivePolicyVersion(opts.policyVersion || '');
      setIsResumeFlow(opts.isResume);
      setHasExistingSnapshot(opts.hasSnapshot);
      setConsentChecked(opts.isResume && opts.hasSnapshot);
      setLiveConsentChecked(opts.isResume);
      setSnapshotDataUrl('');
      setErrorMsg('');
      setCountdown(0);
      setShowSupport(false);
      setMinimized(false);
      setNetworkQuality('unknown');
      setReconnectAttemptCount(0);
      setLiveStreamNote('');
      setLiveStreamState(nextMode === 'legacy' ? 'idle' : 'local_preview');
      setPreflightStatus({ checked: false, ready: true, message: '' });
      if (!startRequestIdRef.current) {
        startRequestIdRef.current = generateRequestId();
      }
      setPhase('info');

      if (nextMode !== 'legacy') {
        apiFetch<{ ready: boolean; reasons?: string[] }>('/api/student/live-camera/preflight')
          .then((res) => {
            setPreflightStatus({
              checked: true,
              ready: Boolean(res.ready),
              message: res.ready ? '' : (res.reasons?.[0] || 'Dịch vụ truyền hình trực tiếp đang tạm gián đoạn.'),
            });
          })
          .catch(() => {
            setPreflightStatus({
              checked: true,
              ready: false,
              message: 'Chưa kiểm tra được máy chủ truyền hình trực tiếp. Em vẫn có thể kiểm tra camera tại máy.',
            });
          });
      }
    },
    [],
  );

  const enterExamMode = useCallback(
    (submissionId: string) => {
      activeSubIdRef.current = submissionId;
      setSnapshotDataUrl('');
      setErrorMsg('');
      setLiveState('active');
      setPhase('exam');
      if (cameraModeRef.current !== 'legacy') {
        sfuRetryCountRef.current = 0;
        connectLivePublisherRef.current(submissionId, false);
      }
    },
    [],
  );

  const retryLiveConnection = useCallback(() => {
    const subId = activeSubIdRef.current;
    if (!subId || cameraModeRef.current === 'legacy') return;
    sfuRetryCountRef.current = 0;
    setReconnectAttemptCount(0);
    connectLivePublisherRef.current(subId, true);
  }, []);

  const needsSnapshotCapture =
    cameraMode === 'legacy' || cameraMode === 'live_with_snapshot';

  const getStartPayload = useCallback(() => {
    if (!startRequestIdRef.current) {
      startRequestIdRef.current = generateRequestId();
    }
    const base: Record<string, unknown> = {
      requestId: startRequestIdRef.current,
      cameraLiveConfirmed: hasLiveFrameNow(),
    };
    if (needsSnapshotCapture) {
      base.cameraConsentAccepted = consentChecked || isResumeFlow;
      base.cameraSnapshotBase64 = isResumeFlow && hasExistingSnapshot ? undefined : snapshotDataUrl;
    }
    if (cameraMode !== 'legacy') {
      base.liveCameraConsentAccepted = liveConsentChecked || isResumeFlow;
      base.liveCameraLiveConfirmed = hasLiveFrameNow();
      base.liveCameraPolicyVersion = livePolicyVersion || undefined;
    }
    return base;
  }, [
    cameraMode,
    consentChecked,
    hasExistingSnapshot,
    hasLiveFrameNow,
    isResumeFlow,
    liveConsentChecked,
    livePolicyVersion,
    needsSnapshotCapture,
    snapshotDataUrl,
  ]);

  return {
    cameraMode,
    needsSnapshotCapture,
    phase,
    liveState,
    liveStreamState,
    liveStreamNote,
    networkQuality,
    preflightStatus,
    reconnectAttemptCount,
    errorMsg,
    setErrorMsg,
    setPhase,
    countdown,
    snapshotDataUrl,
    consentChecked,
    setConsentChecked,
    liveConsentChecked,
    setLiveConsentChecked,
    isResumeFlow,
    hasExistingSnapshot,
    minimized,
    setMinimized,
    showSupport,
    setShowSupport,
    lastHeartbeatOkAt,
    bindVideoRef,
    beginFlow,
    openCamera,
    startCountdownAndCapture,
    retakeSnapshot,
    hasLiveFrameNow,
    getStartPayload,
    enterExamMode,
    retryLiveConnection,
    stopCamera,
    sendHeartbeat: sendLegacyHeartbeat,
  };
}
