import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Loader2,
  Maximize2,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import type {
  LiveCameraAuditLogItem,
  LiveCameraLogEventType,
  LiveCameraReadiness,
  LiveCameraStudentStateItem,
} from '../../types';
import { apiFetch, formatVnDateTime, removeDiacritics } from '../../lib/api';
import {
  TeacherLiveSubscriber,
  type LiveConnectionPhase,
  type RemoteTileStreamInfo,
} from '../../lib/liveCameraClient';

interface LiveCameraRoomModalProps {
  assignmentId: string;
  onClose: () => void;
}

type FilterKey = 'all' | 'live' | 'connecting' | 'interrupted' | 'waiting' | 'done' | 'unknown' | 'exempt';

interface StatePayload {
  assignment: {
    id: string;
    title: string;
    classNames: string[];
    teacherName: string;
    totalRecipients: number;
    liveCameraIncludeSnapshot: boolean;
    liveCameraLogRetentionDays: number;
    liveCameraRoomScope: 'assignment' | 'per_class';
    roomKeys: string[];
    closedManually: boolean;
  };
  classes: { id: string; name: string }[];
  students: LiveCameraStudentStateItem[];
  counts: {
    all: number;
    live: number;
    connecting: number;
    interrupted: number;
    waiting: number;
    unknown: number;
    done: number;
    exempt: number;
  };
  readiness: LiveCameraReadiness;
  staleSignalSeconds: number;
  serverTime: string;
}

function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);
}

function mapStudentBucket(s: LiveCameraStudentStateItem): FilterKey {
  if (s.attemptStatus === 'submitted' || s.liveStatus === 'ended') return 'done';
  if (s.liveStatus === 'exempt' || s.cameraExempt) return 'exempt';
  if (s.liveStatus === 'live') return 'live';
  if (s.liveStatus === 'connecting' || s.liveStatus === 'reconnecting') return 'connecting';
  if (s.liveStatus === 'interrupted' || s.liveStatus === 'service_error') return 'interrupted';
  if (s.liveStatus === 'waiting') return 'waiting';
  return 'unknown';
}

const EVENT_LABELS: Record<LiveCameraLogEventType, string> = {
  attempt_entered: 'Học sinh vào lượt làm',
  stream_started: 'Bắt đầu truyền camera',
  stream_interrupted: 'Tín hiệu bị gián đoạn',
  stream_restored: 'Khôi phục truyền camera',
  stream_ended: 'Kết thúc và dừng truyền',
  teacher_view_opened: 'Giáo viên mở xem trực tiếp',
  teacher_view_closed: 'Giáo viên dừng xem trực tiếp',
  token_revoked: 'Thu hồi vé / ngắt kết nối',
  service_error: 'Lỗi dịch vụ truyền hình',
  exemption_changed: 'Cập nhật miễn trừ camera',
  retention_purge: 'Tự xóa nhật ký hết hạn',
};

const LiveVideoCanvas: React.FC<{
  stream: MediaStream | null;
  active: boolean;
  label: string;
  className?: string;
}> = ({ stream, active, label, className }) => {
  const ref = useRef<HTMLVideoElement | null>(null);
  const [hasFrames, setHasFrames] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (!active || !stream) {
      // Strictly wipe last frame immediately whenever student is interrupted/submitted/off-page!
      if (el.srcObject) {
        el.srcObject = null;
      }
      el.load?.();
      setHasFrames(false);
      return;
    }

    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState !== 'live' || !track.enabled) {
      el.srcObject = null;
      setHasFrames(false);
      return;
    }

    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    el.muted = true;
    el.playsInline = true;
    el.play().catch(() => {});

    let cancelled = false;
    const checkFrames = () => {
      if (cancelled) return;
      setHasFrames(el.videoWidth > 0 && el.videoHeight > 0 && el.readyState >= 2);
    };
    const timer = window.setInterval(checkFrames, 600);
    el.addEventListener('loadeddata', checkFrames);
    checkFrames();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      el.removeEventListener('loadeddata', checkFrames);
      if (el.srcObject) {
        el.srcObject = null;
      }
    };
  }, [active, stream]);

  return (
    <video
      ref={ref}
      autoPlay
      muted
      playsInline
      aria-label={label}
      className={`${className || 'w-full h-full object-cover'} ${hasFrames && active ? 'opacity-100' : 'opacity-0'}`}
    />
  );
};

export const LiveCameraRoomModal: React.FC<LiveCameraRoomModalProps> = ({
  assignmentId,
  onClose,
}) => {
  const [data, setData] = useState<StatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sfuPhase, setSfuPhase] = useState<LiveConnectionPhase>('disconnected');
  const [sfuError, setSfuError] = useState('');
  const [remoteStreams, setRemoteStreams] = useState<Record<string, RemoteTileStreamInfo>>({});

  const [filter, setFilter] = useState<FilterKey>('all');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pageSize, setPageSize] = useState<4 | 9 | 16>(9);
  const [page, setPage] = useState(1);
  const [activeRoomKey, setActiveRoomKey] = useState<string>('default');

  const [zoomedStudentId, setZoomedStudentId] = useState<string | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logs, setLogs] = useState<LiveCameraAuditLogItem[]>([]);
  const [logsRetentionDays, setLogsRetentionDays] = useState(30);
  const [logsError, setLogsError] = useState('');

  const subscriberRef = useRef<TeacherLiveSubscriber | null>(null);
  const connectAbortRef = useRef<AbortController | null>(null);
  const tokenRenewRef = useRef<number | null>(null);
  const currentRoomKeyRef = useRef<string>('default');

  const disconnectViewer = useCallback(async (notifyServer = true) => {
    if (connectAbortRef.current) {
      try {
        connectAbortRef.current.abort();
      } catch {
        // ignore
      }
      connectAbortRef.current = null;
    }
    if (tokenRenewRef.current) {
      window.clearTimeout(tokenRenewRef.current);
      tokenRenewRef.current = null;
    }
    if (subscriberRef.current) {
      subscriberRef.current.disconnect();
      subscriberRef.current = null;
    }
    setRemoteStreams({});
    setSfuPhase('disconnected');
    if (notifyServer) {
      apiFetch(`/api/teacher/assignments/${encodeURIComponent(assignmentId)}/live-camera/close-view`, {
        method: 'POST',
        body: JSON.stringify({ roomKey: currentRoomKeyRef.current }),
      }).catch(() => {});
    }
  }, [assignmentId]);

  const fetchState = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<StatePayload>(
        `/api/teacher/assignments/${encodeURIComponent(assignmentId)}/live-camera/state`,
      );
      setData(res);
      setError('');
      // If room uses per_class isolation, default to first valid room key
      if (res.assignment.roomKeys.length > 0 && !res.assignment.roomKeys.includes(currentRoomKeyRef.current)) {
        const firstKey = res.assignment.roomKeys[0];
        currentRoomKeyRef.current = firstKey;
        setActiveRoomKey(firstKey);
      }
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        // Immediately cut remote video playback if access is revoked mid-session
        disconnectViewer(false);
      }
      setError(err instanceof Error ? err.message : 'Không thể tải trạng thái phòng camera trực tiếp.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [assignmentId, disconnectViewer]);

  const connectToRoom = useCallback(
    async (roomKey: string) => {
      if (connectAbortRef.current) {
        connectAbortRef.current.abort();
        connectAbortRef.current = null;
      }
      if (tokenRenewRef.current) {
        window.clearTimeout(tokenRenewRef.current);
        tokenRenewRef.current = null;
      }
      if (subscriberRef.current) {
        subscriberRef.current.disconnect();
        subscriberRef.current = null;
      }

      currentRoomKeyRef.current = roomKey;
      setActiveRoomKey(roomKey);
      setSfuError('');
      setSfuPhase('connecting');

      const abort = new AbortController();
      connectAbortRef.current = abort;

      try {
        const tokenRes = await apiFetch<{
          sfuUrl: string;
          token: string;
          expiresAt: string;
          roomKey: string;
        }>(`/api/teacher/assignments/${encodeURIComponent(assignmentId)}/live-camera/token`, {
          method: 'POST',
          body: JSON.stringify({ roomKey }),
          signal: abort.signal,
        });

        if (abort.signal.aborted) return;

        const sub = new TeacherLiveSubscriber({
          onConnectionState: (phase, reason) => {
            setSfuPhase(phase);
            if (phase === 'disconnected' && reason) {
              setSfuError(`Kết nối phòng xem đã ngắt: ${reason}`);
            } else if (phase === 'connected') {
              setSfuError('');
            }
          },
          onRemoteStreamsChanged: (streams) => {
            setRemoteStreams(streams);
          },
        });
        subscriberRef.current = sub;

        await sub.connect({
          sfuUrl: tokenRes.sfuUrl,
          token: tokenRes.token,
          signal: abort.signal,
        });

        if (abort.signal.aborted) {
          sub.disconnect();
          return;
        }

        const expMs = new Date(tokenRes.expiresAt).getTime();
        const waitMs = Number.isFinite(expMs) ? Math.max(30_000, expMs - Date.now() - 30_000) : 240_000;
        tokenRenewRef.current = window.setTimeout(() => {
          connectToRoom(roomKey);
        }, waitMs);
      } catch (err: any) {
        if (abort.signal.aborted) return;
        setSfuPhase('disconnected');
        setSfuError(err instanceof Error ? err.message : 'Chưa kết nối được dịch vụ truyền hình trực tiếp (SFU).');
      }
    },
    [assignmentId],
  );

  // Initial load + periodic server-state polling (independent of subscribed video pages!)
  useEffect(() => {
    fetchState(false);
    const pollId = window.setInterval(() => {
      fetchState(true);
    }, 5000);
    return () => {
      window.clearInterval(pollId);
      disconnectViewer(true);
    };
  }, [disconnectViewer, fetchState]);

  // Connect to SFU once readiness confirms OK
  useEffect(() => {
    if (!data) return;
    if (!data.readiness.ready) {
      setSfuPhase('disconnected');
      setSfuError(data.readiness.reasons[0] || 'Máy chủ truyền hình trực tiếp chưa sẵn sàng.');
      return;
    }
    const targetRoomKey =
      data.assignment.liveCameraRoomScope === 'per_class' && classFilter !== 'all' && data.assignment.roomKeys.includes(classFilter)
        ? classFilter
        : data.assignment.roomKeys.includes(activeRoomKey)
          ? activeRoomKey
          : (data.assignment.roomKeys[0] || 'default');
    if (!subscriberRef.current || currentRoomKeyRef.current !== targetRoomKey) {
      connectToRoom(targetRoomKey);
    }
  }, [data?.assignment.id, data?.readiness.ready, data?.assignment.liveCameraRoomScope, classFilter]);

  const filteredStudents = useMemo(() => {
    if (!data) return [];
    const q = removeDiacritics(searchQuery.trim());
    return data.students.filter((s) => {
      if (classFilter !== 'all' && s.classId !== classFilter) return false;
      if (filter !== 'all' && mapStudentBucket(s) !== filter) return false;
      if (q && !removeDiacritics(`${s.studentName} ${s.studentCode} ${s.className}`).includes(q)) return false;
      return true;
    });
  }, [classFilter, data, filter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pageStudents = filteredStudents.slice(startIdx, startIdx + pageSize);

  const zoomedStudent = useMemo(() => {
    if (!zoomedStudentId || !data) return null;
    return data.students.find((s) => s.studentId === zoomedStudentId) || null;
  }, [data, zoomedStudentId]);

  // STRICT BANDWIDTH & PAGE-SCOPING: subscribe ONLY to live/connecting identities visible on the active page!
  useEffect(() => {
    const sub = subscriberRef.current;
    if (!sub) return;
    const visibleLiveIdentities = pageStudents
      .filter(
        (s) =>
          s.attemptStatus === 'in_progress' &&
          !s.cameraExempt &&
          (s.liveStatus === 'live' || s.liveStatus === 'connecting' || s.liveStatus === 'reconnecting') &&
          Boolean(s.participantIdentity),
      )
      .map((s) => s.participantIdentity!);

    const zoomedIdentity =
      zoomedStudent &&
      zoomedStudent.attemptStatus === 'in_progress' &&
      !zoomedStudent.cameraExempt &&
      zoomedStudent.liveStatus === 'live'
        ? zoomedStudent.participantIdentity
        : null;

    if (zoomedIdentity && !visibleLiveIdentities.includes(zoomedIdentity)) {
      visibleLiveIdentities.push(zoomedIdentity);
    }

    sub.syncSubscriptions(visibleLiveIdentities, zoomedIdentity, pageSize);
  }, [pageSize, pageStudents, zoomedStudent, sfuPhase]);

  const handleStopAndClose = async () => {
    await disconnectViewer(true);
    onClose();
  };

  const openAuditLogs = async () => {
    setLogsOpen(true);
    setLogsLoading(true);
    setLogsError('');
    try {
      const res = await apiFetch<{ logs: LiveCameraAuditLogItem[]; retentionDays: number }>(
        `/api/teacher/assignments/${encodeURIComponent(assignmentId)}/live-camera/logs`,
      );
      setLogs(res.logs);
      setLogsRetentionDays(res.retentionDays);
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : 'Không thể tải nhật ký sự kiện.');
    } finally {
      setLogsLoading(false);
    }
  };

  const jumpZoom = (delta: number) => {
    if (!zoomedStudent || filteredStudents.length <= 1) return;
    const curIdx = filteredStudents.findIndex((s) => s.studentId === zoomedStudent.studentId);
    if (curIdx < 0) return;
    const nextIdx = (curIdx + delta + filteredStudents.length) % filteredStudents.length;
    setZoomedStudentId(filteredStudents[nextIdx].studentId);
    setPage(Math.floor(nextIdx / pageSize) + 1);
  };

  const renderStatusPill = (s: LiveCameraStudentStateItem) => {
    const bucket = mapStudentBucket(s);
    if (bucket === 'live') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#142944]/85 text-white px-2.5 py-1 text-[11px] font-bold">
          <span className="w-2 h-2 rounded-full bg-[#38e3af] animate-pulse" />
          Đang truyền
        </span>
      );
    }
    if (bucket === 'connecting') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-100 text-amber-900 px-2.5 py-1 text-[11px] font-bold">
          <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
          Đang kết nối
        </span>
      );
    }
    if (bucket === 'interrupted') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-100 text-amber-950 px-2.5 py-1 text-[11px] font-bold">
          <span className="w-2 h-2 rounded-full bg-orange-500" />
          {s.liveStatus === 'service_error' ? 'Lỗi dịch vụ' : 'Gián đoạn'}
        </span>
      );
    }
    if (bucket === 'done') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 text-indigo-800 px-2.5 py-1 text-[11px] font-bold">
          <span className="w-2 h-2 rounded-full bg-indigo-500" />
          Đã nộp
        </span>
      );
    }
    if (bucket === 'exempt') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 text-emerald-800 px-2.5 py-1 text-[11px] font-bold">
          <ShieldCheck className="w-3.5 h-3.5" />
          Miễn trừ
        </span>
      );
    }
    if (bucket === 'waiting') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-200/90 text-slate-700 px-2.5 py-1 text-[11px] font-bold">
          <span className="w-2 h-2 rounded-full bg-slate-500" />
          Chưa vào
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-200 text-slate-700 px-2.5 py-1 text-[11px] font-bold">
        <span className="w-2 h-2 rounded-full bg-slate-500" />
        Chưa xác định
      </span>
    );
  };

  const renderTileStage = (s: LiveCameraStudentStateItem, big = false) => {
    const bucket = mapStudentBucket(s);
    const remote = s.participantIdentity ? remoteStreams[s.participantIdentity] : undefined;
    const canShowLiveVideo =
      bucket === 'live' &&
      s.attemptStatus === 'in_progress' &&
      !s.cameraExempt &&
      Boolean(remote?.mediaStream) &&
      !remote?.muted;

    const bgClass =
      bucket === 'live'
        ? 'bg-slate-900 text-white'
        : bucket === 'interrupted'
          ? 'bg-[#222f49] text-amber-200'
          : bucket === 'done'
            ? 'bg-indigo-50 text-indigo-800'
            : bucket === 'exempt'
              ? 'bg-emerald-50 text-emerald-800'
              : 'bg-slate-100 text-slate-600';

    return (
      <div className={`relative overflow-hidden ${big ? 'aspect-video rounded-2xl' : 'aspect-[16/9]'} ${bgClass} flex items-center justify-center text-center`}>
        {canShowLiveVideo ? (
          <LiveVideoCanvas
            stream={remote!.mediaStream}
            active={canShowLiveVideo}
            label={`Luồng camera trực tiếp của ${s.studentName}`}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="px-4 py-3 flex flex-col items-center justify-center gap-1.5">
            {bucket === 'live' ? (
              <>
                <Loader2 className={`${big ? 'w-8 h-8' : 'w-6 h-6'} animate-spin text-emerald-300`} />
                <span className="text-xs font-semibold text-slate-200">
                  {sfuPhase === 'connected' ? 'Đang nhận khung hình trực tiếp...' : 'Chưa kết nối được dịch vụ SFU'}
                </span>
              </>
            ) : bucket === 'connecting' ? (
              <>
                <Loader2 className={`${big ? 'w-8 h-8' : 'w-6 h-6'} animate-spin text-amber-600`} />
                <span className="text-xs font-semibold">Đang thiết lập kết nối camera...</span>
              </>
            ) : bucket === 'interrupted' ? (
              <>
                <CameraOff className={`${big ? 'w-9 h-9' : 'w-6 h-6'} text-amber-300`} />
                <span className="text-xs font-bold">
                  {s.lastErrorReason || 'Không hiển thị khung hình cuối khi gián đoạn.'}
                </span>
                {s.lastSignalAt && (
                  <span className="text-[11px] text-amber-100/80 tabular-nums">
                    Tín hiệu cuối: {formatTimeOnly(s.lastSignalAt)}
                  </span>
                )}
              </>
            ) : bucket === 'done' ? (
              <>
                <CheckCircle2 className={`${big ? 'w-9 h-9' : 'w-6 h-6'} text-indigo-600`} />
                <span className="text-xs font-bold">Đã nộp bài · Đã dừng truyền hình</span>
                {s.submittedAt && (
                  <span className="text-[11px] text-indigo-700/80 tabular-nums">
                    Nộp lúc {formatTimeOnly(s.submittedAt)}
                  </span>
                )}
              </>
            ) : bucket === 'exempt' ? (
              <>
                <ShieldCheck className={`${big ? 'w-9 h-9' : 'w-6 h-6'} text-emerald-600`} />
                <span className="text-xs font-bold">Đã duyệt miễn trừ camera</span>
              </>
            ) : bucket === 'waiting' ? (
              <>
                <Clock className={`${big ? 'w-9 h-9' : 'w-6 h-6'} text-slate-400`} />
                <span className="text-xs font-semibold">Chưa bắt đầu lượt làm</span>
              </>
            ) : (
              <>
                <Camera className={`${big ? 'w-8 h-8' : 'w-6 h-6'} text-slate-400`} />
                <span className="text-xs font-semibold">{s.lastErrorReason || 'Chưa xác định tín hiệu'}</span>
              </>
            )}
          </div>
        )}

        <div className="absolute top-2.5 left-2.5">{renderStatusPill(s)}</div>
        {!big && (
          <span className="absolute top-2.5 right-2.5 rounded-lg bg-[#142944]/75 text-white p-1.5" aria-hidden="true">
            <Maximize2 className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
    );
  };

  const gridColsClass =
    pageSize === 4
      ? 'grid-cols-1 sm:grid-cols-2'
      : pageSize === 16
        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';

  const filterChips: { key: FilterKey; label: string; count: number; dotClass: string }[] = data
    ? [
        { key: 'all', label: 'Tất cả', count: data.counts.all, dotClass: '' },
        { key: 'live', label: 'Đang truyền', count: data.counts.live, dotClass: 'bg-emerald-500' },
        { key: 'connecting', label: 'Đang kết nối', count: data.counts.connecting, dotClass: 'bg-amber-400' },
        { key: 'interrupted', label: 'Gián đoạn', count: data.counts.interrupted, dotClass: 'bg-orange-500' },
        { key: 'waiting', label: 'Chưa vào', count: data.counts.waiting, dotClass: 'bg-slate-400' },
        { key: 'done', label: 'Đã nộp', count: data.counts.done, dotClass: 'bg-indigo-500' },
        ...(data.counts.unknown > 0
          ? [{ key: 'unknown' as FilterKey, label: 'Chưa xác định', count: data.counts.unknown, dotClass: 'bg-slate-500' }]
          : []),
        ...(data.counts.exempt > 0
          ? [{ key: 'exempt' as FilterKey, label: 'Miễn trừ', count: data.counts.exempt, dotClass: 'bg-emerald-600' }]
          : []),
      ]
    : [];

  return (
    <div className="fixed inset-0 z-[70] bg-[#f4f6fd] flex flex-col overflow-hidden" role="dialog" aria-modal="true" aria-label="Xem camera trực tiếp">
      <div className="rainbow-top-bar h-1 w-full shrink-0" />

      {/* Header */}
      <header className="bg-white border-b border-slate-200/80 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <span>Giao bài</span>
            <ChevronRight className="w-3.5 h-3.5" />
            <span>Tiến độ</span>
            <ChevronRight className="w-3.5 h-3.5" />
            <strong className="text-indigo-700">Xem camera trực tiếp</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 truncate">
              {data?.assignment.title || 'Đang tải phòng giám sát...'}
            </h2>
            {data?.assignment.classNames.map((cn) => (
              <span key={cn} className="rounded-lg bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-xs font-bold text-indigo-700">
                {cn}
              </span>
            ))}
          </div>
          {data && (
            <div className="text-xs text-slate-500 mt-0.5">
              Giáo viên phụ trách: <strong className="text-slate-700">{data.assignment.teacherName}</strong> · Tổng{' '}
              <strong>{data.assignment.totalRecipients}</strong> học sinh · Không thu âm, không lưu video
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openAuditLogs}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <Clock className="w-4 h-4" />
            Nhật ký
          </button>
          <button
            type="button"
            onClick={() => {
              fetchState(false);
              if (data?.readiness.ready) connectToRoom(currentRoomKeyRef.current);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Làm mới
          </button>
          <button
            type="button"
            onClick={handleStopAndClose}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs font-bold text-white cursor-pointer"
          >
            <Square className="w-3.5 h-3.5" />
            Dừng xem
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-[1440px] mx-auto space-y-4">
          {/* Status / Info banner */}
          <div className={`rounded-2xl border px-4 py-3 text-xs flex flex-wrap items-center gap-2 ${
            sfuPhase === 'connected'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : sfuError
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-indigo-50 border-indigo-200 text-indigo-900'
          }`}>
            {sfuPhase === 'connected' ? (
              <Radio className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : sfuError ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-indigo-600 shrink-0" />
            )}
            <div className="flex-1 min-w-[200px]">
              {sfuPhase === 'connected' ? (
                <span>
                  <strong>Đã kết nối máy chủ truyền hình (chỉ nhận video, không xin camera/micro giáo viên).</strong> Chỉ tải video cho các ô đang hiển thị trên trang hiện tại; đóng phòng xem không làm đóng đợt hay nộp bài của học sinh.
                </span>
              ) : sfuPhase === 'connecting' || sfuPhase === 'reconnecting' ? (
                <span>Đang kết nối máy chủ truyền hình trực tiếp... Trạng thái danh sách bên dưới vẫn cập nhật trực tiếp từ máy chủ ứng dụng.</span>
              ) : (
                <span>
                  <strong>Chưa nhận được luồng video trực tiếp:</strong> {sfuError || 'Chưa kết nối SFU.'} Trạng thái danh sách vẫn lấy từ dữ liệu thật; học sinh không bị khóa bài vì lỗi phía giáo viên hoặc dịch vụ.
                </span>
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-semibold text-rose-800">
              {error}
            </div>
          )}

          {/* Filters & controls */}
          {data && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc theo trạng thái">
                {filterChips.map((chip) => {
                  const active = chip.key === filter;
                  return (
                    <button
                      key={chip.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setFilter(chip.key);
                        setPage(1);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                        active
                          ? 'bg-[#243fbc] text-white border-[#243fbc]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {chip.dotClass && <span className={`w-2 h-2 rounded-full ${chip.dotClass}`} />}
                      <span>{chip.label}</span>
                      <span className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${active ? 'bg-white/20' : 'bg-slate-100 text-slate-600'}`}>
                        {chip.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {data.classes.length > 1 && (
                  <select
                    aria-label="Lọc theo lớp"
                    value={classFilter}
                    onChange={(e) => {
                      const nextCls = e.target.value;
                      setClassFilter(nextCls);
                      setPage(1);
                      if (data.assignment.liveCameraRoomScope === 'per_class' && nextCls !== 'all' && data.assignment.roomKeys.includes(nextCls)) {
                        connectToRoom(nextCls);
                      }
                    }}
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                  >
                    <option value="all">Tất cả lớp ({data.classes.length})</option>
                    {data.classes.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                )}

                <label className="relative flex items-center">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Tìm tên hoặc mã HS..."
                    className="h-10 pl-9 pr-3 w-48 sm:w-56 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:border-indigo-500"
                  />
                </label>

                <select
                  aria-label="Số ô mỗi trang"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value) as 4 | 9 | 16);
                    setPage(1);
                  }}
                  className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                >
                  <option value={4}>4 ô / trang</option>
                  <option value={9}>9 ô / trang</option>
                  <option value={16}>16 ô / trang</option>
                </select>
              </div>
            </div>
          )}

          {/* Grid */}
          {loading ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-12 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
              Đang tải dữ liệu phòng camera trực tiếp...
            </div>
          ) : pageStudents.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-2">
              <p className="text-sm text-slate-600">Không có học sinh nào khớp bộ lọc hiện tại.</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setClassFilter('all');
                  setFilter('all');
                  setPage(1);
                }}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Xóa bộ lọc
              </button>
            </div>
          ) : (
            <div className={`grid ${gridColsClass} gap-3 sm:gap-4`}>
              {pageStudents.map((s) => (
                <button
                  key={s.studentId}
                  type="button"
                  onClick={() => setZoomedStudentId(s.studentId)}
                  className={`text-left rounded-2xl bg-white border overflow-hidden shadow-xs hover:shadow-md transition cursor-pointer ${
                    mapStudentBucket(s) === 'interrupted'
                      ? 'border-amber-300'
                      : 'border-slate-200 hover:border-indigo-400'
                  }`}
                >
                  {renderTileStage(s, false)}
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900 truncate">{s.studentName}</span>
                    <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                      {s.studentCode} · {s.className}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Pagination */}
          {data && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-slate-600">
              <span>
                {filteredStudents.length > 0
                  ? `Hiển thị ${startIdx + 1}–${startIdx + pageStudents.length} / ${filteredStudents.length} học sinh`
                  : '0 học sinh'}
                {' · '}Các ô ngoài trang hiện tại tự tạm ngưng nhận video để tiết kiệm băng thông.
              </span>
              {totalPages > 1 && (
                <nav className="flex items-center gap-1" aria-label="Phân trang phòng camera">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="p-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    aria-label="Trang trước"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => (
                    <button
                      key={i + 1}
                      type="button"
                      onClick={() => setPage(i + 1)}
                      className={`min-w-[34px] h-8 rounded-lg text-xs font-bold border cursor-pointer ${
                        i + 1 === safePage
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {i + 1}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="p-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    aria-label="Trang sau"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </nav>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Zoomed Student Modal (Prioritizes HIGH quality only for zoomed student; removes immediately on submit!) */}
      {zoomedStudent && (
        <div className="fixed inset-0 z-[80] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setZoomedStudentId(null)}>
          <div className="w-full max-w-3xl rounded-[24px] bg-white shadow-2xl overflow-hidden max-h-[94vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-lg font-extrabold text-slate-900 truncate">
                  {zoomedStudent.studentName} · <span className="font-mono text-sm text-slate-500">{zoomedStudent.studentCode}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Lớp {zoomedStudent.className} · Ưu tiên chất lượng cao chỉ khi phóng to
                </p>
              </div>
              <button
                type="button"
                onClick={() => setZoomedStudentId(null)}
                aria-label="Đóng xem lớn"
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3">
              {renderTileStage(zoomedStudent, true)}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  {zoomedStudent.attemptStatus === 'submitted'
                    ? 'Học sinh đã nộp bài. Không lưu hình cuối và không cho phát lại.'
                    : zoomedStudent.liveStatus === 'interrupted'
                      ? 'Không hiển thị khung hình cuối khi gián đoạn. Bài làm của học sinh vẫn được giữ nguyên.'
                      : zoomedStudent.liveStatus === 'live'
                        ? 'Hình ảnh đang truyền trực tiếp theo thời gian thực (không âm thanh, không ghi hình).'
                        : 'Chưa có luồng video đang phát.'}
                </span>
                {filteredStudents.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => jumpZoom(-1)}
                      className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-1.5 font-bold text-slate-700 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" /> Trước
                    </button>
                    <button
                      type="button"
                      onClick={() => jumpZoom(1)}
                      className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-1.5 font-bold text-slate-700 cursor-pointer"
                    >
                      Sau <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setZoomedStudentId(null)}
                className="btn-primary-gradient rounded-xl px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                Về lưới
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Minimal Audit Log Modal */}
      {logsOpen && (
        <div className="fixed inset-0 z-[80] bg-slate-950/65 flex items-center justify-center p-4" onClick={() => setLogsOpen(false)}>
          <div className="w-full max-w-2xl rounded-[24px] bg-white shadow-2xl overflow-hidden max-h-[88vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="p-5 border-b border-slate-100 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Nhật ký sự kiện camera trực tiếp</h3>
                <p className="text-xs text-slate-500">
                  Chỉ lưu thông tin tối thiểu &amp; thời điểm (không kèm ảnh, token hay video). Tự xóa sau <strong>{logsRetentionDays} ngày</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLogsOpen(false)}
                aria-label="Đóng nhật ký"
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              {logsLoading ? (
                <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Đang tải nhật ký...
                </div>
              ) : logsError ? (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">{logsError}</div>
              ) : logs.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">Chưa có sự kiện nào được ghi nhận.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {logs.map((ev) => (
                    <div key={ev.id} className="py-2.5 flex items-start gap-3 text-xs">
                      <time className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums mt-0.5">
                        {formatVnDateTime(ev.createdAt)}
                      </time>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-900">
                          {EVENT_LABELS[ev.eventType] || ev.eventType}
                        </div>
                        <div className="text-slate-600">
                          {ev.studentName ? `${ev.studentName}${ev.studentCode ? ` (${ev.studentCode})` : ''} · ` : ''}
                          {ev.detail}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
