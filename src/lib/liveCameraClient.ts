/**
 * WebRTC SFU Client Adapter (LiveKit-compatible).
 * - Dynamically imports `livekit-client` only when a live-camera session actually begins,
 *   keeping non-camera exams lightweight.
 * - ZERO audio capture, ZERO screen share, ZERO data publishing, ZERO recording.
 * - Strictly enforces `stopLocalTrackOnUnpublish: false` so SFU reconnects never destroy
 *   the student's existing hardware MediaStreamTrack.
 */

export type LiveConnectionPhase = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';
export type NetworkQualityLevel = 'good' | 'weak' | 'lost' | 'unknown';

interface LiveKitModuleLike {
  Room: new (options?: Record<string, unknown>) => any;
  RoomEvent: Record<string, string>;
  Track: {
    Kind: { Video: string; Audio: string };
    Source: { Camera: string };
  };
  VideoQuality: { LOW: number; MEDIUM: number; HIGH: number };
  ConnectionQuality: { Excellent: string; Good: string; Poor: string; Lost: string; Unknown: string };
}

let cachedLiveKitModule: LiveKitModuleLike | null = null;

async function loadLiveKitModule(): Promise<LiveKitModuleLike> {
  if (cachedLiveKitModule) return cachedLiveKitModule;
  const mod = (await import('livekit-client')) as unknown as LiveKitModuleLike;
  cachedLiveKitModule = mod;
  return mod;
}

export interface StudentPublisherCallbacks {
  onConnectionState?: (phase: LiveConnectionPhase, reason?: string) => void;
  onNetworkQuality?: (level: NetworkQualityLevel) => void;
  onOutboundEvidence?: (active: boolean, framesEncoded: number, bytesSent: number) => void;
  onServerDisconnected?: (reason?: string) => void;
}

export class StudentLivePublisher {
  private room: any = null;
  private publishedTrack: any = null;
  private statsTimer: number | null = null;
  private lastBytesSent = -1;
  private lastFramesEncoded = -1;
  private disposed = false;
  private callbacks: StudentPublisherCallbacks;

  constructor(callbacks: StudentPublisherCallbacks = {}) {
    this.callbacks = callbacks;
  }

  async connectAndPublish(opts: {
    sfuUrl: string;
    token: string;
    videoTrack: MediaStreamTrack;
    signal?: AbortSignal;
  }): Promise<void> {
    if (this.disposed || opts.signal?.aborted) {
      throw new Error('Yêu cầu truyền camera đã bị hủy.');
    }

    const lk = await loadLiveKitModule();
    if (this.disposed || opts.signal?.aborted) {
      throw new Error('Yêu cầu truyền camera đã bị hủy.');
    }

    this.callbacks.onConnectionState?.('connecting');

    const room = new lk.Room({
      adaptiveStream: true,
      dynacast: true,
      stopLocalTrackOnUnpublish: false,
      disconnectOnPageLeave: true,
    });
    this.room = room;

    room.on(lk.RoomEvent.Reconnecting, () => {
      if (this.disposed) return;
      this.callbacks.onConnectionState?.('reconnecting', 'Đang kết nối lại máy chủ truyền hình...');
    });
    room.on(lk.RoomEvent.Reconnected, () => {
      if (this.disposed) return;
      this.callbacks.onConnectionState?.('connected');
    });
    room.on(lk.RoomEvent.Disconnected, (reason: unknown) => {
      if (this.disposed) return;
      this.stopStatsPolling();
      this.callbacks.onOutboundEvidence?.(false, 0, 0);
      this.callbacks.onConnectionState?.('disconnected', typeof reason === 'string' ? reason : undefined);
      this.callbacks.onServerDisconnected?.(typeof reason === 'string' ? reason : undefined);
    });
    room.on(lk.RoomEvent.ConnectionQualityChanged, (quality: string, participant: any) => {
      if (this.disposed || !participant?.isLocal) return;
      if (quality === lk.ConnectionQuality.Lost) {
        this.callbacks.onNetworkQuality?.('lost');
      } else if (quality === lk.ConnectionQuality.Poor) {
        this.callbacks.onNetworkQuality?.('weak');
      } else if (quality === lk.ConnectionQuality.Good || quality === lk.ConnectionQuality.Excellent) {
        this.callbacks.onNetworkQuality?.('good');
      } else {
        this.callbacks.onNetworkQuality?.('unknown');
      }
    });

    await room.connect(opts.sfuUrl, opts.token, {
      autoSubscribe: false, // Students MUST NEVER subscribe to any other stream!
    });

    if (this.disposed || opts.signal?.aborted) {
      try {
        await room.disconnect(false);
      } catch {
        // ignore
      }
      this.room = null;
      throw new Error('Yêu cầu truyền camera đã bị hủy.');
    }

    // Publish ONLY the existing camera MediaStreamTrack (NO audio, NO screen share, NO recreation!)
    const pub = await room.localParticipant.publishTrack(opts.videoTrack, {
      source: lk.Track.Source.Camera,
      name: 'camera',
      simulcast: true,
      videoEncoding: {
        maxBitrate: 320_000,
        maxFramerate: 15,
      },
    });
    this.publishedTrack = pub?.track || null;
    this.callbacks.onConnectionState?.('connected');
    this.startStatsPolling(opts.videoTrack);
  }

  private startStatsPolling(videoTrack: MediaStreamTrack): void {
    this.stopStatsPolling();
    const poll = async () => {
      if (this.disposed || !this.room || !this.publishedTrack) {
        this.callbacks.onOutboundEvidence?.(false, 0, 0);
        return;
      }
      if (videoTrack.readyState !== 'live' || !videoTrack.enabled || videoTrack.muted) {
        this.callbacks.onOutboundEvidence?.(false, 0, 0);
        return;
      }
      try {
        const stats: RTCStatsReport | undefined = await this.publishedTrack.getRTCStatsReport?.();
        if (!stats) {
          // Fallback evidence: connected room + live non-muted published track
          const alive = this.room.state === 'connected' && !this.publishedTrack.isMuted;
          this.callbacks.onOutboundEvidence?.(alive, 0, 0);
          return;
        }
        let bytesSent = 0;
        let framesEncoded = 0;
        stats.forEach((report: any) => {
          if (report.type === 'outbound-rtp' && (report.kind === 'video' || report.mediaType === 'video')) {
            bytesSent += Number(report.bytesSent || 0);
            framesEncoded += Number(report.framesEncoded || 0);
          }
        });
        const isFirstPoll = this.lastBytesSent < 0;
        const progressing =
          !isFirstPoll &&
          (bytesSent > this.lastBytesSent || framesEncoded > this.lastFramesEncoded);
        const firstPositive = isFirstPoll && (bytesSent > 0 || framesEncoded > 0);
        this.lastBytesSent = bytesSent;
        this.lastFramesEncoded = framesEncoded;
        this.callbacks.onOutboundEvidence?.(progressing || firstPositive, framesEncoded, bytesSent);
      } catch {
        // Fallback softly without claiming false transmission
        this.callbacks.onOutboundEvidence?.(false, 0, 0);
      }
    };
    window.setTimeout(poll, 800);
    this.statsTimer = window.setInterval(poll, 3000);
  }

  private stopStatsPolling(): void {
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.lastBytesSent = -1;
    this.lastFramesEncoded = -1;
  }

  /**
   * Immediately disconnects from SFU without destroying the underlying hardware track
   * (caller explicitly stops all hardware tracks right away).
   */
  disconnect(): void {
    this.disposed = true;
    this.stopStatsPolling();
    const room = this.room;
    this.room = null;
    this.publishedTrack = null;
    if (room) {
      try {
        room.disconnect(false).catch(() => {});
      } catch {
        // ignore
      }
    }
  }
}

export interface RemoteTileStreamInfo {
  identity: string;
  mediaStream: MediaStream | null;
  muted: boolean;
  hasTrack: boolean;
}

export interface TeacherSubscriberCallbacks {
  onConnectionState?: (phase: LiveConnectionPhase, reason?: string) => void;
  onRemoteStreamsChanged?: (streams: Record<string, RemoteTileStreamInfo>) => void;
}

export class TeacherLiveSubscriber {
  private lk: LiveKitModuleLike | null = null;
  private room: any = null;
  private disposed = false;
  private visibleIds = new Set<string>();
  private zoomedId: string | null = null;
  private pageTileLimit = 9;
  private activeStreams = new Map<string, RemoteTileStreamInfo>();
  private callbacks: TeacherSubscriberCallbacks;

  constructor(callbacks: TeacherSubscriberCallbacks = {}) {
    this.callbacks = callbacks;
  }

  async connect(opts: { sfuUrl: string; token: string; signal?: AbortSignal }): Promise<void> {
    if (this.disposed || opts.signal?.aborted) return;
    const lk = await loadLiveKitModule();
    if (this.disposed || opts.signal?.aborted) return;
    this.lk = lk;

    this.callbacks.onConnectionState?.('connecting');

    const room = new lk.Room({
      adaptiveStream: true,
      dynacast: true,
      stopLocalTrackOnUnpublish: true,
      disconnectOnPageLeave: true,
    });
    this.room = room;

    const emit = () => {
      if (this.disposed) return;
      const obj: Record<string, RemoteTileStreamInfo> = {};
      this.activeStreams.forEach((v, k) => {
        obj[k] = v;
      });
      this.callbacks.onRemoteStreamsChanged?.(obj);
    };

    const syncParticipant = (participant: any) => {
      if (this.disposed || !participant?.identity) return;
      const id = String(participant.identity);
      // Only handle student video tracks — never audio, never teacher self!
      if (!id.startsWith('stu_')) return;

      let camPub: any = null;
      if (participant.videoTrackPublications) {
        participant.videoTrackPublications.forEach((pub: any) => {
          if (pub?.source === lk.Track.Source.Camera || (!camPub && pub?.kind === lk.Track.Kind.Video)) {
            camPub = pub;
          }
        });
      }

      if (!camPub || !this.visibleIds.has(id) || !camPub.isSubscribed || !camPub.track?.mediaStreamTrack || camPub.isMuted) {
        this.activeStreams.delete(id);
        emit();
        return;
      }

      const rawTrack: MediaStreamTrack = camPub.track.mediaStreamTrack;
      if (rawTrack.readyState !== 'live' || !rawTrack.enabled) {
        this.activeStreams.delete(id);
        emit();
        return;
      }

      this.activeStreams.set(id, {
        identity: id,
        mediaStream: new MediaStream([rawTrack]),
        muted: Boolean(camPub.isMuted),
        hasTrack: true,
      });
      emit();
    };

    room.on(lk.RoomEvent.Reconnecting, () => {
      if (!this.disposed) this.callbacks.onConnectionState?.('reconnecting');
    });
    room.on(lk.RoomEvent.Reconnected, () => {
      if (this.disposed) return;
      this.callbacks.onConnectionState?.('connected');
      this.applySubscriptions();
    });
    room.on(lk.RoomEvent.Disconnected, (reason: unknown) => {
      if (this.disposed) return;
      this.activeStreams.clear();
      emit();
      this.callbacks.onConnectionState?.('disconnected', typeof reason === 'string' ? reason : undefined);
    });
    room.on(lk.RoomEvent.TrackPublished, (_pub: any, participant: any) => {
      this.applySubscriptions();
      syncParticipant(participant);
    });
    room.on(lk.RoomEvent.TrackSubscribed, (_track: any, _pub: any, participant: any) => {
      syncParticipant(participant);
    });
    room.on(lk.RoomEvent.TrackUnsubscribed, (_track: any, _pub: any, participant: any) => {
      if (participant?.identity) {
        this.activeStreams.delete(String(participant.identity));
        emit();
      }
    });
    room.on(lk.RoomEvent.TrackMuted, (_pub: any, participant: any) => {
      syncParticipant(participant);
    });
    room.on(lk.RoomEvent.TrackUnmuted, (_pub: any, participant: any) => {
      syncParticipant(participant);
    });
    room.on(lk.RoomEvent.TrackUnpublished, (_pub: any, participant: any) => {
      if (participant?.identity) {
        this.activeStreams.delete(String(participant.identity));
        emit();
      }
    });
    room.on(lk.RoomEvent.ParticipantDisconnected, (participant: any) => {
      if (participant?.identity) {
        this.activeStreams.delete(String(participant.identity));
        emit();
      }
    });

    await room.connect(opts.sfuUrl, opts.token, {
      autoSubscribe: false, // STRICT bandwidth & page-scoping control!
    });

    if (this.disposed || opts.signal?.aborted) {
      try {
        await room.disconnect(true);
      } catch {
        // ignore
      }
      this.room = null;
      return;
    }

    this.callbacks.onConnectionState?.('connected');
    this.applySubscriptions();
  }

  /**
   * Subscribes ONLY to visible student identities on the active page.
   * Requests HIGH quality ONLY for the zoomed-in student; LOW/MEDIUM for grid tiles.
   */
  syncSubscriptions(visibleIdentities: string[], zoomedIdentity: string | null, pageTileLimit = 9): void {
    this.visibleIds = new Set(visibleIdentities.filter(Boolean));
    this.zoomedId = zoomedIdentity;
    this.pageTileLimit = pageTileLimit;
    this.applySubscriptions();
  }

  private applySubscriptions(): void {
    const room = this.room;
    const lk = this.lk;
    if (!room || !lk || this.disposed || !room.remoteParticipants) return;

    let changed = false;
    room.remoteParticipants.forEach((participant: any) => {
      const id = String(participant?.identity || '');
      if (!id.startsWith('stu_')) return;
      const shouldSub = this.visibleIds.has(id);

      participant.videoTrackPublications?.forEach((pub: any) => {
        if (pub?.kind !== lk.Track.Kind.Video) return;
        const isCam = pub?.source === lk.Track.Source.Camera || !pub?.source;
        if (!isCam) {
          // Never subscribe to non-camera tracks
          try {
            pub.setSubscribed(false);
          } catch {
            // ignore
          }
          return;
        }
        try {
          if (Boolean(pub.isSubscribed) !== shouldSub) {
            pub.setSubscribed(shouldSub);
          }
          if (shouldSub) {
            const targetQuality =
              this.zoomedId === id
                ? lk.VideoQuality.HIGH
                : this.pageTileLimit <= 4
                  ? lk.VideoQuality.MEDIUM
                  : lk.VideoQuality.LOW;
            pub.setVideoQuality?.(targetQuality);
          }
        } catch {
          // ignore transient SDK error
        }
      });

      if (!shouldSub && this.activeStreams.has(id)) {
        this.activeStreams.delete(id);
        changed = true;
      }
    });

    // Drop stale entries for participants no longer visible
    for (const k of Array.from(this.activeStreams.keys())) {
      if (!this.visibleIds.has(k)) {
        this.activeStreams.delete(k);
        changed = true;
      }
    }

    if (changed) {
      const obj: Record<string, RemoteTileStreamInfo> = {};
      this.activeStreams.forEach((v, k) => {
        obj[k] = v;
      });
      this.callbacks.onRemoteStreamsChanged?.(obj);
    }
  }

  disconnect(): void {
    this.disposed = true;
    this.activeStreams.clear();
    const room = this.room;
    this.room = null;
    if (room) {
      try {
        room.disconnect(true).catch(() => {});
      } catch {
        // ignore
      }
    }
    this.callbacks.onRemoteStreamsChanged?.({});
  }
}
