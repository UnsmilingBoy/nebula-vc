import {
  Room, RoomEvent, Track, LocalParticipant, RemoteParticipant, RemoteAudioTrack,
  VideoQuality, ConnectionState,
  type LocalVideoTrack, type RemoteTrackPublication,
} from 'livekit-client';
import type { ZoneMeta } from './hearing';
import { setSinkIdSafe } from './audio-devices';
import {
  DEFAULT_SCREEN_SHARE_OPTIONS,
  buildScreenShareCaptureOptions,
  buildScreenSharePublishOptions,
  type ScreenShareOptions,
  type StreamViewQuality,
} from './screen-share';

export interface LiveAudioSettings {
  inputDeviceId?: string;
  outputDeviceId?: string;
  cameraDeviceId?: string;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
  voiceBitrate?: number;
}

export interface LiveKitCallbacks {
  onParticipantsChanged: () => void;
  onLocalSpeaking?: (speaking: boolean) => void;
  onScreenShareChanged?: (sharing: boolean, hasAudio: boolean) => void;
  onRemoteScreenSharePublished?: (identity: string, displayName: string) => void;
  onDisconnected?: () => void;
  onError?: (message: string) => void;
  onRemoteJoined?: (identity: string) => void;
  onRemoteLeft?: (identity: string) => void;
}

/**
 * LiveKit WebRTC wrapper with zone-selective subscriptions.
 * Unwanted voice zones have their microphone tracks unsubscribed, while shared
 * screens are subscribed on demand (stage open, pinned mini-player, or explicit Watch).
 */
export class LiveKitSession {
  readonly room: Room;
  private audioContainer: HTMLElement;
  private attachedAudio = new Map<string, { el: HTMLAudioElement; track: RemoteAudioTrack; identity: string; source: Track.Source }>();
  private listeners = new Set<() => void>();
  private activeSpeakers = new Set<string>();
  private audioMetaResolver: (identity: string) => { muted: boolean; deafened: boolean; volume: number } = () => ({ muted: false, deafened: false, volume: 1 });
  private shouldHearAudio: (p: RemoteParticipant) => boolean = () => true;
  private shouldShowScreen: (p: RemoteParticipant) => boolean = () => true;
  private wantVideo = false;
  private pinnedStreamIdentity: string | null = null;
  private focusedStreamIdentity: string | null = null;
  private explicitStreamIds = new Set<string>();
  private streamAudioVolume = 1;
  private streamAudioMuted = false;
  private streamQuality: StreamViewQuality = 'auto';
  private appliedQualities = new Map<string, VideoQuality>();
  private lastScreenOptions: ScreenShareOptions = { ...DEFAULT_SCREEN_SHARE_OPTIONS };
  private version = 0;
  private outputDeviceId = '';
  private inputDeviceId = '';
  private lastCaptureJson = '';

  constructor(private cb: LiveKitCallbacks) {
    this.room = new Room({
      // Explicit quality selection per focused/preview stream instead of element-width
      // heuristics that downscaled the main player to 360p in narrow layouts.
      adaptiveStream: false,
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

    const emitScreenState = () => {
      const state = this.getLocalScreenShareState();
      this.cb.onScreenShareChanged?.(state.sharing, state.hasAudio);
    };

    this.room.on(RoomEvent.ParticipantConnected, (p) => {
      bump();
      setTimeout(() => { this.applySubscriptions(); }, 50);
      this.cb.onRemoteJoined?.(p.identity);
    });
    this.room.on(RoomEvent.ParticipantDisconnected, (p) => {
      this.activeSpeakers.delete(p.identity);
      if (this.pinnedStreamIdentity === p.identity) this.pinnedStreamIdentity = null;
      this.explicitStreamIds.delete(p.identity);
      bump();
      this.cb.onRemoteLeft?.(p.identity);
    });
    this.room.on(RoomEvent.ParticipantMetadataChanged, () => {
      this.applySubscriptions();
      bump();
    });
    this.room.on(RoomEvent.TrackPublished, (pub, participant) => {
      if (pub.source === Track.Source.ScreenShare && !participant.isLocal) {
        this.cb.onRemoteScreenSharePublished?.(participant.identity, participant.name || participant.identity);
      }
      window.setTimeout(() => this.applySubscriptions(), 30);
      bump();
    });
    this.room.on(RoomEvent.TrackUnpublished, () => {
      bump();
    });
    this.room.on(RoomEvent.TrackSubscribed, (track, pub, participant) => {
      if (track.kind === Track.Kind.Audio) {
        this.attachRemoteAudio(participant as RemoteParticipant, track as RemoteAudioTrack, pub);
      } else if (pub.source === Track.Source.ScreenShare) {
        this.applyQualityToPublication(pub as RemoteTrackPublication, participant.identity, true);
      }
      bump();
    });
    this.room.on(RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
      this.appliedQualities.delete(pub.trackSid);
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
    this.room.on(RoomEvent.LocalTrackPublished, (pub) => {
      if (pub.source === Track.Source.ScreenShare) {
        void this.updateScreenShareSettings(this.lastScreenOptions);
      }
      bump();
      emitScreenState();
    });
    this.room.on(RoomEvent.LocalTrackUnpublished, (pub) => {
      bump();
      if (pub.source === Track.Source.ScreenShare) {
        // Give LiveKit's publication map a tick to settle before notifying the store.
        window.setTimeout(() => { emitScreenState(); bump(); }, 0);
      }
    });
    this.room.on(RoomEvent.TrackMuted, (pub, participant) => {
      bump();
      if (pub.source === Track.Source.ScreenShare && participant.isLocal) emitScreenState();
    });
    this.room.on(RoomEvent.TrackUnmuted, (pub, participant) => {
      bump();
      if (pub.source === Track.Source.ScreenShare && participant.isLocal) emitScreenState();
    });
    this.room.on(RoomEvent.Reconnected, () => {
      this.applySubscriptions();
      bump();
    });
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

  setStreamFilter(fn: (p: RemoteParticipant) => boolean) {
    this.shouldShowScreen = fn;
    this.applySubscriptions();
  }

  setVideoSubscriptions(want: boolean, pinnedStreamIdentity: string | null = null) {
    this.wantVideo = want;
    this.pinnedStreamIdentity = want ? null : pinnedStreamIdentity;
    this.applySubscriptions();
  }

  setExplicitStreams(identities: string[]) {
    this.explicitStreamIds = new Set(identities);
    this.applySubscriptions();
  }

  setFocusedStream(identity: string | null) {
    if (this.focusedStreamIdentity === identity) return;
    this.focusedStreamIdentity = identity;
    this.applyAllScreenQualities();
    this.syncVolumes();
  }

  setStreamAudioSettings(opts: { volume?: number; muted?: boolean }) {
    if (opts.volume !== undefined) {
      this.streamAudioVolume = Math.max(0, Math.min(2, Number.isFinite(opts.volume) ? opts.volume : 1));
    }
    if (opts.muted !== undefined) this.streamAudioMuted = Boolean(opts.muted);
    this.syncVolumes();
  }

  setStreamQuality(quality: StreamViewQuality) {
    this.streamQuality = quality;
    this.applyAllScreenQualities();
  }

  private applyAllScreenQualities() {
    for (const p of this.room.remoteParticipants.values()) {
      p.trackPublications.forEach((pub) => {
        if (pub.source === Track.Source.ScreenShare && pub.isSubscribed) {
          this.applyQualityToPublication(pub as RemoteTrackPublication, p.identity);
        }
      });
    }
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  getVersion() {
    return this.version;
  }

  /** Applies chosen input/output devices and processing toggles to options and live tracks. */
  async applyAudioSettings(s: LiveAudioSettings) {
    if (s.inputDeviceId !== undefined) this.inputDeviceId = s.inputDeviceId;
    if (s.outputDeviceId !== undefined) this.outputDeviceId = s.outputDeviceId;

    const cap = {
      ...this.room.options.audioCaptureDefaults,
      ...(this.inputDeviceId ? { deviceId: this.inputDeviceId } : {}),
      ...(s.echoCancellation !== undefined ? { echoCancellation: s.echoCancellation } : {}),
      ...(s.noiseSuppression !== undefined ? { noiseSuppression: s.noiseSuppression } : {}),
      ...(s.autoGainControl !== undefined ? { autoGainControl: s.autoGainControl } : {}),
    };
    this.room.options.audioCaptureDefaults = cap;

    if (s.voiceBitrate && s.voiceBitrate > 0) {
      this.room.options.publishDefaults = {
        ...this.room.options.publishDefaults,
        audioPreset: { maxBitrate: s.voiceBitrate * 1000, priority: 'high' },
      };
    }

    if (s.outputDeviceId !== undefined) {
      try {
        await this.room.switchActiveDevice('audiooutput', this.outputDeviceId || 'default', false);
      } catch { /* browser may restrict sink switching */ }
      for (const entry of this.attachedAudio.values()) {
        await setSinkIdSafe(entry.el, this.outputDeviceId || 'default');
      }
    }

    if (s.inputDeviceId !== undefined) {
      try {
        await this.room.switchActiveDevice('audioinput', this.inputDeviceId || 'default', false);
      } catch { /* keep previous device */ }
    }

    if (s.cameraDeviceId) {
      try { await this.room.switchActiveDevice('videoinput', s.cameraDeviceId, false); } catch { /* non-fatal */ }
    }

    // Restart microphone track only when processing flags actually changed while connected.
    if (this.room.state === ConnectionState.Connected) {
      const capJson = JSON.stringify({ ec: cap.echoCancellation, ns: cap.noiseSuppression, agc: cap.autoGainControl });
      const changed = this.lastCaptureJson !== '' && this.lastCaptureJson !== capJson;
      this.lastCaptureJson = capJson;
      if (changed && this.inputDeviceId) {
        try {
          const pub = this.room.localParticipant.getTrackPublication(Track.Source.Microphone);
          if (pub?.audioTrack && !pub.audioTrack.isMuted) {
            await pub.audioTrack.restartTrack({
              deviceId: this.inputDeviceId,
              echoCancellation: cap.echoCancellation,
              noiseSuppression: cap.noiseSuppression,
              autoGainControl: cap.autoGainControl,
              channelCount: 1,
            });
          }
        } catch { /* non-fatal */ }
      }
    } else {
      this.lastCaptureJson = JSON.stringify({ ec: cap.echoCancellation, ns: cap.noiseSuppression, agc: cap.autoGainControl });
    }
  }

  async connect(url: string, token: string, micEnabled: boolean, initialMeta?: ZoneMeta) {
    // Never block app UI or room entry on microphone device/permission dialogs.
    await Promise.race([
      this.room.connect(url, token, { autoSubscribe: false }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Voice server timed out.')), 15_000)),
    ]);
    if (this.outputDeviceId) {
      try { await this.room.switchActiveDevice('audiooutput', this.outputDeviceId, false); } catch { /* ignore */ }
    }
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

  private isStreamRequested(identity: string): boolean {
    return this.wantVideo
      || this.pinnedStreamIdentity === identity
      || this.explicitStreamIds.has(identity);
  }

  private applyQualityToPublication(pub: RemoteTrackPublication, identity: string, force = false) {
    if (!pub.isSubscribed) return;
    // Only the focused screen downloads its full layer; background preview tiles pull LOW.
    const isFocused = this.focusedStreamIdentity === identity || (!this.focusedStreamIdentity && this.pinnedStreamIdentity === identity);
    const quality = !isFocused
      ? VideoQuality.LOW
      : this.streamQuality === 'low'
        ? VideoQuality.LOW
        : this.streamQuality === 'medium'
          ? VideoQuality.MEDIUM
          : VideoQuality.HIGH;
    if (!force && this.appliedQualities.get(pub.trackSid) === quality) return;
    this.appliedQualities.set(pub.trackSid, quality);
    try { pub.setVideoQuality(quality); } catch { /* subscription may be initializing */ }
  }

  applySubscriptions() {
    for (const p of this.room.remoteParticipants.values()) {
      const allowedAudio = this.shouldHearAudio(p);
      const streamRequested = this.isStreamRequested(p.identity);
      const streamAllowed = this.shouldShowScreen(p) || this.pinnedStreamIdentity === p.identity || this.explicitStreamIds.has(p.identity);
      const wantScreen = streamRequested && streamAllowed;

      p.trackPublications.forEach((pub) => {
        if (pub.kind !== Track.Kind.Audio && pub.kind !== Track.Kind.Video) return;
        let want: boolean;
        if (pub.source === Track.Source.ScreenShare || pub.source === Track.Source.ScreenShareAudio) {
          want = wantScreen;
        } else if (pub.kind === Track.Kind.Audio) {
          want = allowedAudio;
        } else {
          // Camera tracks only download while the full stage is open.
          want = this.wantVideo;
        }
        try {
          if (pub.isSubscribed !== want) pub.setSubscribed(want);
          if (pub.source === Track.Source.ScreenShare && pub.isSubscribed) {
            this.applyQualityToPublication(pub as RemoteTrackPublication, p.identity);
          }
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
    if (this.outputDeviceId) void setSinkIdSafe(el, this.outputDeviceId);
    this.attachedAudio.set(key, { el, track, identity: participant.identity, source: pub.source });
    this.syncVolumes();
  }

  syncVolumes() {
    for (const entry of this.attachedAudio.values()) {
      if (entry.source === Track.Source.ScreenShareAudio) {
        // Only the focused stream plays shared audio (Discord behavior). Microphone volume
        // sliders never affect stream volume, and mic-muting never silences a stream.
        const meta = this.audioMetaResolver(entry.identity);
        const audible = this.focusedStreamIdentity === entry.identity
          && !this.streamAudioMuted
          && !meta.deafened
          && this.streamAudioVolume > 0.001;
        const targetVol = audible ? this.streamAudioVolume : 0;
        entry.el.muted = targetVol <= 0;
        try {
          entry.track.setVolume(targetVol);
        } catch {
          try { entry.el.volume = Math.min(1, targetVol); } catch { /* ignore */ }
        }
        continue;
      }

      const p = this.room.remoteParticipants.get(entry.identity);
      const allowed = p ? this.shouldHearAudio(p) : false;
      const meta = this.audioMetaResolver(entry.identity);
      const rawVol = Number.isFinite(meta.volume) ? meta.volume : 1;
      const muted = !allowed || meta.muted || meta.deafened || rawVol <= 0.001;
      const targetVol = muted ? 0 : Math.max(0, Math.min(2, rawVol));
      entry.el.muted = muted;
      try {
        entry.track.setVolume(targetVol);
      } catch {
        try { entry.el.volume = Math.min(1, targetVol); } catch { /* ignore */ }
      }
      if (targetVol <= 1) {
        try { entry.el.volume = targetVol; } catch { /* ignore */ }
      }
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

  hasRemoteScreenShare(identity: string): boolean {
    const p = this.room.remoteParticipants.get(identity);
    const pub = p?.getTrackPublication(Track.Source.ScreenShare);
    return Boolean(pub?.track && !pub.isMuted);
  }

  getLocalScreenShareState(): { sharing: boolean; hasAudio: boolean } {
    const lp = this.room.localParticipant;
    const videoPub = lp.getTrackPublication(Track.Source.ScreenShare);
    const audioPub = lp.getTrackPublication(Track.Source.ScreenShareAudio);
    return {
      sharing: Boolean(videoPub?.track),
      hasAudio: Boolean(audioPub?.track && !audioPub.isMuted),
    };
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

  async setScreenShare(on: boolean, options?: ScreenShareOptions, restart = false): Promise<boolean> {
    if (!on) {
      try {
        await this.room.localParticipant.setScreenShareEnabled(false);
        this.cb.onScreenShareChanged?.(false, false);
        return true;
      } catch {
        this.cb.onError?.('Could not stop screen sharing cleanly.');
        return false;
      }
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      this.cb.onError?.('Screen sharing needs a secure (HTTPS) context and a browser that supports screen capture.');
      return false;
    }

    if (options) this.lastScreenOptions = { ...options };
    const opts = this.lastScreenOptions;

    try {
      if (restart && this.getLocalScreenShareState().sharing) {
        await this.room.localParticipant.setScreenShareEnabled(false);
      }
      await this.room.localParticipant.setScreenShareEnabled(
        true,
        buildScreenShareCaptureOptions(opts),
        buildScreenSharePublishOptions(opts),
      );
      await this.updateScreenShareSettings(opts);
      this.cb.onScreenShareChanged?.(true, this.getLocalScreenShareState().hasAudio);
      return true;
    } catch (err) {
      const name = (err as { name?: string } | undefined)?.name || '';
      // Closing the browser's picker is an intentional user choice, not an app failure.
      if (name === 'NotAllowedError' || name === 'AbortError') return false;
      const msg = (err as Error | undefined)?.message || '';
      this.cb.onError?.(
        /permission|denied/i.test(msg)
          ? 'Screen capture permission was denied. Allow screen recording for Nebula in your browser or OS settings.'
          : 'Could not start screen sharing. Choose a screen, window, or browser tab to try again.',
      );
      return false;
    }
  }

  /** Applies clarity mode and sender bitrate/FPS limits live without re-opening the picker. */
  async updateScreenShareSettings(opts: ScreenShareOptions): Promise<void> {
    this.lastScreenOptions = { ...opts };
    const pub = this.room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
    const videoTrack = (pub?.videoTrack || pub?.track) as LocalVideoTrack | undefined;
    if (!videoTrack) return;

    try {
      videoTrack.mediaStreamTrack.contentHint = opts.contentMode === 'detail' ? 'detail' : 'motion';
    } catch { /* contentHint is best-effort */ }

    try {
      const sender = videoTrack.sender;
      if (sender) {
        const params = sender.getParameters();
        (params as RTCRtpSendParameters & { degradationPreference?: RTCDegradationPreference }).degradationPreference =
          opts.contentMode === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
        const maxBitrate = opts.preset === 'source' ? 8_000_000
          : opts.preset === '1080p60' ? 6_500_000
            : opts.preset === '1080p30' ? 4_500_000
              : opts.preset === '720p60' ? 4_000_000 : 2_500_000;
        const maxFramerate = opts.preset === '1080p30' || opts.preset === '720p30' ? 30 : 60;
        params.encodings.forEach((enc) => {
          enc.maxBitrate = maxBitrate;
          if (maxFramerate) enc.maxFramerate = maxFramerate;
        });
        await sender.setParameters(params);
      }
    } catch { /* sender parameters may be mid-renegotiation */ }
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
