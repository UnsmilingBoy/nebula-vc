import {
  Room, RoomEvent, Track, LocalParticipant, RemoteParticipant, RemoteAudioTrack,
  ConnectionState, type RemoteTrackPublication,
} from 'livekit-client';
import type { ZoneMeta } from './hearing';

export interface LiveKitCallbacks {
  onParticipantsChanged: () => void;
  onLocalSpeaking?: (speaking: boolean) => void;
  onDisconnected?: () => void;
  onError?: (message: string) => void;
}

/**
 * LiveKit WebRTC wrapper with zone-selective subscriptions.
 * Unwanted zones have their tracks UNSUBSCRIBED (no RTP bytes downloaded),
 * and video tracks are off by default for bandwidth-constrained users.
 */
export class LiveKitSession {
  readonly room: Room;
  private audioContainer: HTMLElement;
  private attachedAudio = new Map<string, { el: HTMLAudioElement; track: RemoteAudioTrack; identity: string }>();
  private listeners = new Set<() => void>();
  private activeSpeakers = new Set<string>();
  private audioMetaResolver: (identity: string) => { muted: boolean; deafened: boolean; volume: number } = () => ({ muted: false, deafened: false, volume: 1 });
  private shouldHearAudio: (p: RemoteParticipant) => boolean = () => true;
  private wantVideo = false;
  private version = 0;

  constructor(private cb: LiveKitCallbacks) {
    this.room = new Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      publishDefaults: {
        // ~32 kbps mono Opus + Discontinuous Transmission (silence sends almost nothing).
        audioPreset: { maxBitrate: 32_000, priority: 'high' },
        dtx: true,
        red: false,
        videoCodec: 'vp9',
        simulcast: true,
      },
      videoCaptureDefaults: { resolution: { width: 640, height: 360, frameRate: 20 } },
    });
    this.audioContainer = document.createElement('div');
    this.audioContainer.style.display = 'none';
    this.audioContainer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(this.audioContainer);

    const bump = () => {
      this.version++;
      this.cb.onParticipantsChanged();
      this.listeners.forEach((fn) => fn());
    };

    this.room.on(RoomEvent.ParticipantConnected, (p) => {
      bump();
      setTimeout(() => { this.applySubscriptions(); }, 50);
      void p;
    });
    this.room.on(RoomEvent.ParticipantDisconnected, (p) => {
      this.activeSpeakers.delete(p.identity);
      bump();
    });
    this.room.on(RoomEvent.ParticipantMetadataChanged, () => {
      this.applySubscriptions();
      bump();
    });
    this.room.on(RoomEvent.TrackPublished, () => {
      window.setTimeout(() => this.applySubscriptions(), 30);
      bump();
    });
    this.room.on(RoomEvent.TrackSubscribed, (track, pub, participant) => {
      if (track.kind === Track.Kind.Audio) {
        this.attachRemoteAudio(participant as RemoteParticipant, track as RemoteAudioTrack, pub);
      }
      bump();
    });
    this.room.on(RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
      const key = `${participant.identity}:${pub.trackSid}`;
      const entry = this.attachedAudio.get(key);
      if (entry) {
        entry.track.detach(entry.el);
        entry.el.remove();
        this.attachedAudio.delete(key);
      } else {
        try { track.detach(); } catch { /* ignore */ }
      }
      bump();
    });
    this.room.on(RoomEvent.LocalTrackPublished, bump);
    this.room.on(RoomEvent.LocalTrackUnpublished, bump);
    this.room.on(RoomEvent.TrackMuted, bump);
    this.room.on(RoomEvent.TrackUnmuted, bump);
    this.room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
      this.activeSpeakers = new Set(speakers.map((s) => s.identity));
      this.cb.onLocalSpeaking?.(speakers.some((s) => s.isLocal));
      bump();
    });
    this.room.on(RoomEvent.Disconnected, () => {
      this.cleanupAudio();
      this.cb.onDisconnected?.();
    });
  }

  setAudioMetaResolver(fn: typeof this.audioMetaResolver) {
    this.audioMetaResolver = fn;
  }

  setAudioFilter(fn: (p: RemoteParticipant) => boolean) {
    this.shouldHearAudio = fn;
    this.applySubscriptions();
  }

  setVideoSubscriptions(want: boolean) {
    this.wantVideo = want;
    this.applySubscriptions();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  getVersion() {
    return this.version;
  }

  async connect(url: string, token: string, micEnabled: boolean, initialMeta?: ZoneMeta) {
    // Never block app UI or room entry on microphone device/permission dialogs.
    await Promise.race([
      this.room.connect(url, token, { autoSubscribe: false }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Voice server timed out.')), 15_000)),
    ]);
    if (initialMeta) {
      try { await Promise.race([this.room.localParticipant.setMetadata(JSON.stringify(initialMeta)), new Promise((r) => setTimeout(r, 2000))]); } catch { /* non-fatal */ }
    }
    this.applySubscriptions();
    if (micEnabled) {
      // Enable microphone in the background with a timeout so getUserMedia prompts cannot stall connection.
      void Promise.race([
        this.room.localParticipant.setMicrophoneEnabled(true),
        new Promise((_, reject) => setTimeout(() => reject(new Error('mic timeout')), 8000)),
      ]).catch(() => {
        this.cb.onLocalSpeaking?.(false);
      });
    }
  }

  /** Switch zone (planet surface <-> moon) without reconnecting to the SFU. */
  async updateZone(meta: ZoneMeta) {
    try {
      await this.room.localParticipant.setMetadata(JSON.stringify(meta));
    } catch { /* non-fatal */ }
    this.applySubscriptions();
  }

  applySubscriptions() {
    for (const p of this.room.remoteParticipants.values()) {
      const allowedAudio = this.shouldHearAudio(p);
      p.trackPublications.forEach((pub) => {
        if (pub.kind !== Track.Kind.Audio && pub.kind !== Track.Kind.Video) return;
        const isAudio = pub.kind === Track.Kind.Audio && pub.source !== Track.Source.ScreenShareAudio;
        const want = isAudio ? allowedAudio : (this.wantVideo && pub.source !== Track.Source.Microphone);
        try {
          if (pub.isSubscribed !== want) pub.setSubscribed(want);
        } catch { /* publication may be mid-update */ }
      });
    }
    this.syncVolumes();
  }

  isAudioSubscribed(identity: string): boolean {
    const p = this.room.remoteParticipants.get(identity);
    if (!p) return false;
    let any = false;
    p.trackPublications.forEach((pub) => {
      if (pub.kind === Track.Kind.Audio && pub.isSubscribed) any = true;
    });
    return any;
  }

  private attachRemoteAudio(participant: RemoteParticipant, track: RemoteAudioTrack, pub: RemoteTrackPublication) {
    const key = `${participant.identity}:${pub.trackSid}`;
    if (this.attachedAudio.has(key)) return;
    const el = track.attach();
    el.autoplay = true;
    this.audioContainer.appendChild(el);
    this.attachedAudio.set(key, { el, track, identity: participant.identity });
    this.syncVolumes();
  }

  syncVolumes() {
    for (const entry of this.attachedAudio.values()) {
      const p = this.room.remoteParticipants.get(entry.identity);
      const allowed = p ? this.shouldHearAudio(p) : false;
      const meta = this.audioMetaResolver(entry.identity);
      entry.el.muted = !allowed || meta.muted || meta.deafened;
      entry.el.volume = Math.max(0, Math.min(1, meta.volume));
    }
  }

  get state(): ConnectionState { return this.room.state; }

  get localParticipant(): LocalParticipant | null {
    return this.room.state === ConnectionState.Disconnected ? null : this.room.localParticipant;
  }

  get participants(): Array<LocalParticipant | RemoteParticipant> {
    return [this.room.localParticipant, ...Array.from(this.room.remoteParticipants.values())];
  }

  isSpeaking(identity: string) {
    return this.activeSpeakers.has(identity);
  }

  async setMic(on: boolean) {
    try {
      await this.room.localParticipant.setMicrophoneEnabled(on);
      return true;
    } catch {
      this.cb.onError?.('Microphone could not be enabled. Check browser/system permission.');
      return false;
    }
  }

  async setCamera(on: boolean) {
    try {
      await this.room.localParticipant.setCameraEnabled(on);
      if (on) this.setVideoSubscriptions(true);
      return true;
    } catch {
      this.cb.onError?.('Camera could not be enabled.');
      return false;
    }
  }

  async setScreenShare(on: boolean) {
    try {
      await this.room.localParticipant.setScreenShareEnabled(on, { audio: true });
      if (on) this.setVideoSubscriptions(true);
      return true;
    } catch {
      if (on) this.cb.onError?.('Screen sharing was cancelled or is unavailable.');
      return false;
    }
  }

  private cleanupAudio() {
    for (const entry of this.attachedAudio.values()) {
      entry.track.detach(entry.el);
      entry.el.remove();
    }
    this.attachedAudio.clear();
  }

  async disconnect() {
    this.cleanupAudio();
    await this.room.disconnect();
    this.listeners.clear();
    this.audioContainer.remove();
  }
}
