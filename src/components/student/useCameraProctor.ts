import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';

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

interface UseCameraProctorOptions {
  onBeforePermissionPrompt: () => void;
  onAfterPermissionPrompt: () => void;
  onCameraLostDuringExam?: () => Promise<void> | void;
  onCameraRestoredDuringExam?: () => void;
}

export function useCameraProctor({
  onBeforePermissionPrompt,
  onAfterPermissionPrompt,
  onCameraLostDuringExam,
  onCameraRestoredDuringExam,
}: UseCameraProctorOptions) {
  const [phase, setPhase] = useState<CameraPhase>('idle');
  const [liveState, setLiveState] = useState<CameraLiveState>('unknown');
  const [errorMsg, setErrorMsg] = useState('');
  const [countdown, setCountdown] = useState<number>(0);
  const [snapshotDataUrl, setSnapshotDataUrl] = useState<string>('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [isResumeFlow, setIsResumeFlow] = useState(false);
  const [hasExistingSnapshot, setHasExistingSnapshot] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [showSupport, setShowSupport] = useState(false);
  const [lastHeartbeatOkAt, setLastHeartbeatOkAt] = useState<number | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackCleanupRef = useRef<(() => void) | null>(null);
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
  const startRequestIdRef = useRef<string>('');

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

  const sendHeartbeat = useCallback(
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
        // Ignore transient network failure; keep honest UI state
      }
    },
    [],
  );

  const stopCamera = useCallback(() => {
    camVersionRef.current += 1;
    stoppedRef.current = true;
    activeSubIdRef.current = null;
    startRequestIdRef.current = '';
    clearTimers();
    stopTracksOnly();
    setSnapshotDataUrl('');
    setCountdown(0);
    setConsentChecked(false);
    setShowSupport(false);
    setErrorMsg('');
    setMinimized(false);
    setPhase('idle');
    setLiveState('unknown');
  }, [clearTimers, stopTracksOnly]);

  const generateRequestId = () => {
    const rand =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    return `req_${rand.slice(0, 28)}`;
  };

  const attachStreamToVideo = useCallback(
    async (stream: MediaStream, expectedVersion: number) => {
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
        // Autoplay might settle slightly later; still check frame readiness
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
    },
    [],
  );

  // Re-attach existing stream whenever video element mounts or re-renders (never stops stream!)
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

  const markInterrupted = useCallback(
    async (reason: string, kind: 'camera_lost' | 'network_offline' | 'tab_hidden' | 'unknown' = 'camera_lost') => {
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
        if (kind === 'camera_lost') {
          setPhase('interrupted');
          // Flush student's current answers FIRST before locking server-side!
          if (lostCbRef.current) {
            try {
              await lostCbRef.current();
            } catch {
              // ignore flush errors
            }
          }
          await sendHeartbeat('interrupted', reason, 'camera_lost');
        } else {
          await sendHeartbeat(kind === 'network_offline' ? 'network_offline' : 'tab_hidden', reason, kind);
        }
      }
    },
    [sendHeartbeat],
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

      if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg =
          'Thiết bị hoặc trình duyệt này không hỗ trợ camera (hoặc kết nối chưa dùng HTTPS). Em vui lòng đổi trình duyệt/thiết bị hoặc liên hệ giáo viên hỗ trợ.';
        setErrorMsg(msg);
        if (!isReconnect) setPhase('error');
        else setLiveState('interrupted');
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
          audio: false,
        });
      } catch (err: any) {
        onAfterPermissionPrompt();
        if (camVersionRef.current !== myVersion || stoppedRef.current) return false;
        const name = String(err?.name || '');
        let msg = 'Không thể mở camera. Em vui lòng thử lại hoặc liên hệ giáo viên hỗ trợ.';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          msg = 'Em chưa cấp quyền camera trên trình duyệt. Hãy bấm cho phép camera rồi thử lại.';
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          msg = 'Không tìm thấy camera trên thiết bị này. Em vui lòng kiểm tra thiết bị hoặc liên hệ giáo viên để được hỗ trợ / miễn trừ.';
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          msg = 'Camera đang được ứng dụng khác sử dụng hoặc tạm thời bận. Em hãy đóng ứng dụng khác rồi thử lại.';
        }
        setErrorMsg(msg);
        if (isReconnect) {
          setLiveState('interrupted');
          setPhase('interrupted');
        } else {
          setPhase('error');
        }
        return false;
      }

      onAfterPermissionPrompt();

      // CRITICAL race guard: if student submitted/canceled/unmounted while OS permission prompt was open, stop immediately!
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
        markInterrupted('Camera đã ngắt kết nối hoặc quyền camera bị thu hồi.', 'camera_lost');
      };
      const handleMute = () => {
        if (camVersionRef.current !== myVersion || stoppedRef.current) return;
        // Brief grace window for mobile OS camera handover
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
          sendHeartbeat('active', 'Camera đã khôi phục tín hiệu', 'camera_lost');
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

      // Wait briefly for first live dimensions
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
        await sendHeartbeat('active', 'Camera đã kết nối lại thành công', 'camera_lost');
        restoredCbRef.current?.();
      } else {
        setPhase('align');
      }
      return true;
    },
    [attachStreamToVideo, hasLiveFrameNow, markInterrupted, onAfterPermissionPrompt, onBeforePermissionPrompt, sendHeartbeat, stopTracksOnly],
  );

  // Start continuous frame-progress & heartbeat monitor whenever we are in exam or interrupted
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

      // Detect frozen/stalled camera image (no frame advance for > 7 seconds while tab is visible)
      if (phaseRef.current === 'exam' && Date.now() - lastFrameProgressAtRef.current > 7000) {
        markInterrupted('Khung hình camera bị đứng quá lâu. Vui lòng kết nối lại camera.', 'camera_lost');
      }
    }, 1500);

    heartbeatTimerRef.current = window.setInterval(() => {
      if (stoppedRef.current) return;
      if (!activeSubIdRef.current) return;
      if (!navigator.onLine) {
        setLiveState('network_offline');
        return;
      }
      if (phaseRef.current === 'exam' && hasLiveFrameNow()) {
        sendHeartbeat('active', 'Camera đang hoạt động bình thường', 'camera_lost');
      } else if (phaseRef.current === 'interrupted') {
        sendHeartbeat('interrupted', 'Camera vẫn đang bị gián đoạn', 'camera_lost');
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
  }, [hasLiveFrameNow, markInterrupted, phase, sendHeartbeat]);

  // Cancel countdown if student switches tab / hides page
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
      stopCamera();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [stopCamera]);

  // Ensure tracks are always stopped on unmount
  useEffect(() => {
    return () => {
      camVersionRef.current += 1;
      stoppedRef.current = true;
      clearTimers();
      stopTracksOnly();
    };
  }, [clearTimers, stopTracksOnly]);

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
    // Wipe canvas right away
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
        // IMPORTANT: Keep stream running in background during review!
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

  const beginFlow = useCallback((opts: { isResume: boolean; hasSnapshot: boolean }) => {
    stoppedRef.current = false;
    setIsResumeFlow(opts.isResume);
    setHasExistingSnapshot(opts.hasSnapshot);
    setConsentChecked(opts.isResume && opts.hasSnapshot);
    setSnapshotDataUrl('');
    setErrorMsg('');
    setCountdown(0);
    setShowSupport(false);
    setMinimized(false);
    if (!startRequestIdRef.current) {
      startRequestIdRef.current = generateRequestId();
    }
    setPhase('info');
  }, []);

  const enterExamMode = useCallback((submissionId: string) => {
    activeSubIdRef.current = submissionId;
    // Discard temporary local snapshot data URL immediately after upload succeeded!
    setSnapshotDataUrl('');
    setErrorMsg('');
    setLiveState('active');
    setPhase('exam');
  }, []);

  const getStartPayload = useCallback(() => {
    if (!startRequestIdRef.current) {
      startRequestIdRef.current = generateRequestId();
    }
    return {
      requestId: startRequestIdRef.current,
      cameraConsentAccepted: consentChecked || isResumeFlow,
      cameraSnapshotBase64: isResumeFlow && hasExistingSnapshot ? undefined : snapshotDataUrl,
      cameraLiveConfirmed: hasLiveFrameNow(),
    };
  }, [consentChecked, hasExistingSnapshot, hasLiveFrameNow, isResumeFlow, snapshotDataUrl]);

  return {
    phase,
    liveState,
    errorMsg,
    setErrorMsg,
    setPhase,
    countdown,
    snapshotDataUrl,
    consentChecked,
    setConsentChecked,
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
    stopCamera,
    sendHeartbeat,
  };
}
