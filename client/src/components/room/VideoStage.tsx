import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Track, type LocalParticipant, type RemoteParticipant, type RemoteTrackPublication,
} from 'livekit-client';
import {
  X, MicOff, Mic, Video, MonitorUp, Maximize2, Minimize, Volume2, VolumeX,
  ChevronLeft, Users, Loader2, SlidersHorizontal, PictureInPicture2, PanelRightClose,
  PanelRightOpen, RectangleHorizontal, Square, Radio, Minimize2, Volume1, MessageSquare,
} from 'lucide-react';
import { getLiveKit, useStore } from '@/store/useStore';
import { Avatar } from '@/components/ui/avatar';
import { Tip, TipLines } from '@/components/ui/tooltip';
import {
  cameraStreamKey, screenStreamKey, type StreamViewQuality,
} from '@/services/screen-share';
import { cn } from '@/lib/utils';

type ParticipantLike = LocalParticipant | RemoteParticipant;
type RoomListItem = ReturnType<typeof useStore.getState>['rooms'][number];

interface StageItem {
  key: string;
  participant: ParticipantLike;
  source: Track.Source.ScreenShare | Track.Source.Camera;
  label: string;
  zoneLabel?: string;
}

function hasLivePublication(p: ParticipantLike, source: Track.Source.ScreenShare | Track.Source.Camera): boolean {
  const pub = p.getTrackPublication(source);
  if (!pub || pub.isMuted) return false;
  return p.isLocal ? Boolean(pub.track) : (pub.isSubscribed ? Boolean(pub.track) : true);
}

function micMuted(p: ParticipantLike): boolean {
  const pub = p.getTrackPublication(Track.Source.Microphone);
  return pub ? Boolean(pub.isMuted) : true;
}

function participantDisplayName(p: ParticipantLike, rooms: RoomListItem[]): string {
  for (const r of rooms) {
    const hit = r.participants.find((pt) => pt.userId === p.identity);
    if (hit?.displayName) return hit.displayName;
  }
  const raw = (p.name || '').trim();
  const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(raw);
  if (raw && !uuidLike) return raw;
  return raw.slice(0, 8) || p.identity;
}

function participantZoneLabel(p: ParticipantLike, rooms: RoomListItem[]): string | undefined {
  try {
    const m = JSON.parse(p.metadata || '{}');
    const zid = m.zoneId || m.roomId;
    return zid ? rooms.find((r) => r.id === zid)?.name : undefined;
  } catch { return undefined; }
}

interface TrackVideoProps {
  participant: ParticipantLike;
  source: Track.Source;
  fit?: 'contain' | 'cover';
  label?: string;
  showResolution?: boolean;
  className?: string;
  videoRef?: React.RefObject<HTMLVideoElement>;
}

function TrackVideo({ participant, source, fit = 'contain', label, showResolution, className, videoRef }: TrackVideoProps) {
  const innerRef = useRef<HTMLVideoElement>(null);
  const ref = videoRef || innerRef;
  const pub = participant.getTrackPublication(source);
  const track = pub?.track;
  const sid = pub?.trackSid || '';
  const subscribed = source === Track.Source.ScreenShare && participant.isLocal
    ? Boolean(track)
    : Boolean(track) && pub?.isSubscribed !== false;
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const el = ref.current;
    setPlaying(false);
    if (!el || !track || !subscribed) return;
    try {
      track.attach(el);
      el.muted = true;
      void el.play().catch(() => { /* retry on canplay below */ });
    } catch { /* track detached mid-swap */ }
    const updateSize = () => {
      if (el.videoWidth && el.videoHeight) {
        setSize({ w: el.videoWidth, h: el.videoHeight });
        setPlaying(true);
      }
    };
    const tryPlay = () => { el.muted = true; void el.play().catch(() => { /* ignore */ }); };
    const onPlaying = () => { updateSize(); setPlaying(true); };
    el.addEventListener('loadedmetadata', updateSize);
    el.addEventListener('loadeddata', tryPlay);
    el.addEventListener('canplay', tryPlay);
    el.addEventListener('playing', onPlaying);
    el.addEventListener('resize', updateSize);
    updateSize();
    return () => {
      el.removeEventListener('loadedmetadata', updateSize);
      el.removeEventListener('loadeddata', tryPlay);
      el.removeEventListener('canplay', tryPlay);
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('resize', updateSize);
      try { track.detach(el); } catch { /* ignore */ }
    };
  }, [ref, sid, subscribed, track]);

  return (
    <div className={cn('relative flex h-full w-full items-center justify-center overflow-hidden bg-black', className)}>
      {subscribed && track ? (
        <video
          ref={ref}
          autoPlay
          playsInline
          muted
          className={cn('h-full w-full transition-all duration-150', !playing && 'opacity-0', fit === 'cover' ? 'object-cover' : 'object-contain')}
          data-testid="stream-video-element"
        />
      ) : null}
      {(!subscribed || !track || !playing) && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black text-center">
          <div className="relative">
            <Avatar name={participantDisplayName(participant, useStore.getState().rooms)} accentColor="#3A9A6C" size="lg" speaking={participant.isSpeaking} />
            <Loader2 className="absolute -bottom-1 -right-1 h-5 w-5 animate-spin rounded-full bg-black p-0.5 text-accent" />
          </div>
          <p className="text-xs text-muted">{label || 'Connecting to stream…'}</p>
        </div>
      )}
      {showResolution && size && subscribed && playing && (
        <span className="pointer-events-none absolute left-3 top-12 rounded-md bg-black/70 px-2 py-1 font-mono text-[10px] font-medium text-white/85 backdrop-blur">
          {size.w}×{size.h}
        </span>
      )}
    </div>
  );
}

function isTypingElement(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
    || Boolean(el instanceof HTMLElement && el.isContentEditable);
}

export function VideoStage() {
  const liveKitConnected = useStore((s) => s.liveKitConnected);
  const stageOpen = useStore((s) => s.stageOpen);
  const miniStreamOpen = useStore((s) => s.miniStreamOpen);
  const viewMode = useStore((s) => s.viewMode);
  const rooms = useStore((s) => s.rooms);
  const activeRoomId = useStore((s) => s.activeRoomId);
  const focusedStreamKey = useStore((s) => s.focusedStreamKey);
  const screenSharing = useStore((s) => s.screenSharing);
  const screenShareHasAudio = useStore((s) => s.screenShareHasAudio);
  const streamVolume = useStore((s) => s.streamVolume);
  const streamMuted = useStore((s) => s.streamMuted);
  const streamQuality = useStore((s) => s.streamQuality);
  const muted = useStore((s) => s.muted);
  const deafened = useStore((s) => s.deafened);

  const focusStream = useStore((s) => s.focusStream);
  const closeStage = useStore((s) => s.closeStage);
  const minimizeStage = useStore((s) => s.minimizeStage);
  const expandStage = useStore((s) => s.expandStage);
  const setStreamMuted = useStore((s) => s.setStreamMuted);
  const setStreamVolume = useStore((s) => s.setStreamVolume);
  const setStreamQuality = useStore((s) => s.setStreamQuality);
  const setScreenShareModalOpen = useStore((s) => s.setScreenShareModalOpen);
  const rightOpen = useStore((s) => s.rightOpen);
  const setMuted = useStore((s) => s.setMuted);
  const stopScreenShare = useStore((s) => s.stopScreenShare);
  const setModal = useStore((s) => s.setModal);
  const showToast = useStore((s) => s.showToast);

  const [, setTick] = useState(0);
  const [focusMode, setFocusMode] = useState(false);
  const [showPeople, setShowPeople] = useState(true);
  const [fit, setFit] = useState<'contain' | 'cover'>('contain');
  const [fullscreen, setFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const shellRef = useRef<HTMLDivElement>(null);
  const heroVideoRef = useRef<HTMLVideoElement>(null);
  const hideControlsTimer = useRef<number | null>(null);
  const wailsFullscreenRef = useRef(false);

  const ls = getLiveKit();
  const version = ls ? ls.getVersion() : 0;

  useEffect(() => {
    const session = getLiveKit();
    if (!session) return;
    const unsub = session.subscribe(() => setTick((n) => n + 1));
    return () => { unsub(); };
  }, [liveKitConnected]);

  useEffect(() => {
    const onFsChange = () => {
      setFullscreen(Boolean(document.fullscreenElement));
      if (!document.fullscreenElement) setPseudoFullscreen(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const exitFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch { /* ignore */ }
    setPseudoFullscreen(false);
    if (wailsFullscreenRef.current) {
      try { (window as any).runtime?.WindowUnfullscreen?.(); } catch { /* ignore */ }
      wailsFullscreenRef.current = false;
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (document.fullscreenElement || pseudoFullscreen || wailsFullscreenRef.current) {
      await exitFullscreen();
      return;
    }
    try {
      if (!shellRef.current?.requestFullscreen) throw new Error('Fullscreen API unavailable');
      await shellRef.current.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      const wailsRt = (window as any).runtime;
      if (wailsRt?.WindowFullscreen) {
        try {
          await wailsRt.WindowFullscreen();
          wailsFullscreenRef.current = true;
          setPseudoFullscreen(true);
          return;
        } catch { /* fall back to CSS fullscreen */ }
      }
      setPseudoFullscreen(true);
    }
  }, [exitFullscreen, pseudoFullscreen]);

  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimer.current) window.clearTimeout(hideControlsTimer.current);
    hideControlsTimer.current = window.setTimeout(() => {
      if (document.fullscreenElement) setControlsVisible(false);
    }, 2600);
  }, []);

  useEffect(() => {
    if (!fullscreen && !pseudoFullscreen) setControlsVisible(true);
  }, [fullscreen, pseudoFullscreen]);

  const items = useMemo<StageItem[]>(() => {
    const session = getLiveKit();
    if (!session) return [];
    const screens: StageItem[] = [];
    const cameras: StageItem[] = [];
    for (const p of session.participants) {
      const resolvedName = participantDisplayName(p, rooms);
      const displayName = p.isLocal ? 'You' : resolvedName;
      const zoneLabel = viewMode === 'dm' ? undefined : participantZoneLabel(p, rooms);
      if (hasLivePublication(p, Track.Source.ScreenShare)) {
        screens.push({
          key: screenStreamKey(p.identity),
          participant: p,
          source: Track.Source.ScreenShare,
          label: p.isLocal ? 'Your screen' : `${displayName}'s screen`,
          zoneLabel,
        });
      }
      if (hasLivePublication(p, Track.Source.Camera)) {
        cameras.push({
          key: cameraStreamKey(p.identity),
          participant: p,
          source: Track.Source.Camera,
          label: p.isLocal ? 'Your camera' : `${displayName}'s camera`,
          zoneLabel,
        });
      }
    }
    return [...screens, ...cameras];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ls, rooms, viewMode, version]);

  const activeItem = useMemo(() => {
    if (!items.length) return null;
    return items.find((i) => i.key === focusedStreamKey)
      || items.find((i) => i.source === Track.Source.ScreenShare && !i.participant.isLocal)
      || items[0];
  }, [items, focusedStreamKey]);

  useEffect(() => {
    if (stageOpen && activeItem && activeItem.key !== focusedStreamKey) {
      focusStream(activeItem.key);
    }
  }, [stageOpen, activeItem, focusedStreamKey, focusStream]);

  useEffect(() => {
    if (miniStreamOpen && !stageOpen && !activeItem && getLiveKit()) {
      const t = window.setTimeout(() => {
        if (useStore.getState().miniStreamOpen) closeStage();
      }, 1800);
      return () => window.clearTimeout(t);
    }
  }, [miniStreamOpen, stageOpen, activeItem, closeStage]);

  useEffect(() => {
    if (!stageOpen && pseudoFullscreen) void exitFullscreen();
  }, [stageOpen, pseudoFullscreen, exitFullscreen]);

  useEffect(() => {
    if (!stageOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTypingElement() || document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (e.code === 'KeyF' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key === 'Escape' && focusMode) {
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stageOpen, focusMode, toggleFullscreen]);

  useEffect(() => () => {
    if (hideControlsTimer.current) window.clearTimeout(hideControlsTimer.current);
  }, []);

  const streamHasAudio = useMemo(() => {
    if (!activeItem || activeItem.source !== Track.Source.ScreenShare) return false;
    if (activeItem.participant.isLocal) return screenShareHasAudio;
    const audioPub = (activeItem.participant as RemoteParticipant).getTrackPublication(Track.Source.ScreenShareAudio) as RemoteTrackPublication | undefined;
    return Boolean(audioPub && !audioPub.isMuted);
  }, [activeItem, screenShareHasAudio]);

  const pipSupported = typeof document !== 'undefined' && Boolean((document as any).pictureInPictureEnabled);

  const togglePip = async () => {
    const video = heroVideoRef.current;
    if (!video) return;
    try {
      if ((document as any).pictureInPictureElement) await (document as any).exitPictureInPicture();
      else await (video as any).requestPictureInPicture();
    } catch {
      showToast('Browser Picture-in-Picture is unavailable for this stream. Use the mini-player instead.', 'info');
    }
  };

  const roomLabel = viewMode === 'dm'
    ? 'Private call'
    : (() => {
        const r = rooms.find((x) => x.id === activeRoomId);
        if (!r) return 'Voice room';
        const parent = r.parentId ? rooms.find((p) => p.id === r.parentId) : null;
        return parent ? `${parent.name} / ${r.name}` : `${r.name} surface`;
      })();

  // ---------------------------------------------------------------------------
  // Discord-style floating mini-player (keeps video + focused audio alive)
  // ---------------------------------------------------------------------------
  if (!stageOpen) {
    if (!miniStreamOpen || typeof document === 'undefined') return null;
    return createPortal(
      <div className="fixed bottom-24 right-4 z-[60] w-[min(380px,calc(100vw-32px))] overflow-hidden rounded-2xl border border-accent/30 bg-[#111411] shadow-float" data-testid="mini-stream-player">
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] bg-[#161a16] px-2.5 py-2">
          <button onClick={expandStage} className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <MonitorUp className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="truncate text-xs font-semibold text-ink">{activeItem ? activeItem.label : 'Live stream'}</span>
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">LIVE</span>
          </button>
          <Tip content="Expand stream stage">
            <button onClick={expandStage} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-white/10 hover:text-ink" aria-label="Expand stream">
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </Tip>
          <Tip content="Stop watching stream (stay in voice)">
            <button onClick={closeStage} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-danger/15 hover:text-danger" aria-label="Close mini stream">
              <X className="h-3.5 w-3.5" />
            </button>
          </Tip>
        </div>
        <div className="relative aspect-video w-full cursor-pointer bg-black" onDoubleClick={() => expandStage()}>
          {activeItem ? (
            <TrackVideo participant={activeItem.participant} source={activeItem.source} fit="contain" label="Stream ended or is loading…" />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted">
              <MonitorUp className="h-6 w-6 text-muted/50" />
              Stream ended
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-white/[0.06] px-3 py-2">
          <Tip content={streamMuted ? 'Unmute stream sound' : 'Mute stream sound'}>
            <button onClick={() => setStreamMuted(!streamMuted)} className={cn('flex h-8 w-8 items-center justify-center rounded-lg', streamMuted ? 'bg-danger/15 text-danger' : 'text-ink hover:bg-white/[0.07]')} aria-label={streamMuted ? 'Unmute stream sound' : 'Mute stream sound'}>
              {streamMuted || streamVolume === 0 ? <VolumeX className="h-4 w-4" /> : streamVolume < 0.5 ? <Volume1 className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </Tip>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.05}
            value={streamMuted ? 0 : streamVolume}
            onChange={(e) => setStreamVolume(Number(e.target.value))}
            className="h-1 flex-1 cursor-pointer accent-accent"
            aria-label="Mini stream volume"
          />
          <button onClick={expandStage} className="rounded-lg bg-accent/15 px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent/25">Watch full</button>
        </div>
      </div>,
      document.body,
    );
  }

  // ---------------------------------------------------------------------------
  // Full stage
  // ---------------------------------------------------------------------------
  const inFullscreen = fullscreen || pseudoFullscreen;
  const hideChrome = inFullscreen && !controlsVisible;
  const screenItems = items.filter((i) => i.source === Track.Source.ScreenShare);
  const otherItems = items.filter((i) => i.key !== activeItem?.key);
  const isViewingOwnShare = Boolean(activeItem?.participant.isLocal && activeItem.source === Track.Source.ScreenShare);

  const participantList = ls ? [...ls.participants].sort((a, b) => Number(b.isSpeaking) - Number(a.isSpeaking)) : [];

  const stageNode = (
    <div
      ref={shellRef}
      onPointerMove={bumpControls}
      className={cn(
        'flex flex-col overflow-hidden bg-[#0a0c0a] text-ink',
        pseudoFullscreen ? 'fixed inset-0 z-[140]' : inFullscreen ? 'h-full w-full bg-black' : 'absolute inset-0 z-40 rounded-none pb-[76px] bg-[#0b0e0b]',
      )}
      data-testid="stream-stage"
    >
      {/* Top navigation & stream switcher */}
      <div className={cn('z-20 flex min-h-[56px] shrink-0 items-center gap-3 border-b border-white/[0.07] bg-[#121512]/95 px-3 transition-opacity duration-200', hideChrome && 'pointer-events-none opacity-0')}>
        <div className="flex shrink-0 items-center gap-1">
          <Tip content={<TipLines title="Back to space" detail="Keeps the stream playing in a small corner mini-player." />}>
            <button onClick={minimizeStage} className="flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted hover:bg-white/[0.06] hover:text-ink" aria-label="Minimize stream to mini player" data-testid="minimize-stream-button">
              <ChevronLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Space</span>
            </button>
          </Tip>
          <Tip content="Stop watching stream (stay connected to voice)">
            <button onClick={() => { void exitFullscreen(); closeStage(); }} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger" aria-label="Stop watching stream" data-testid="close-stream-stage-button">
              <X className="h-4 w-4" />
            </button>
          </Tip>
        </div>

        <div className="hidden min-w-0 shrink-0 items-center gap-2 border-r border-white/[0.07] pr-3 xl:flex">
          <Radio className="h-3.5 w-3.5 text-accent" />
          <div className="leading-tight">
            <div className="max-w-[180px] truncate text-xs font-semibold text-ink">{roomLabel}</div>
            <div className="text-[10px] text-muted">{ls?.participants.length || 0} in voice</div>
          </div>
        </div>

        {/* Stream tabs (multiple people can share at once) */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-2">
          {screenItems.map((item) => {
            const selected = activeItem?.key === item.key;
            return (
              <Tip key={item.key} content={`Watch ${item.label}`}>
                <button
                  onClick={() => focusStream(item.key)}
                  className={cn(
                    'flex h-9 shrink-0 items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors',
                    selected ? 'border-accent/40 bg-accent/15 text-accent' : 'border-white/[0.06] bg-white/[0.03] text-ink/80 hover:bg-white/[0.07]',
                  )}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
                  <MonitorUp className="h-3.5 w-3.5" />
                  <span className="max-w-[150px] truncate">{item.label}</span>
                </button>
              </Tip>
            );
          })}
          {!screenItems.length && (
            <div className="flex items-center gap-2 text-xs text-muted">
              <Video className="h-3.5 w-3.5 text-accent" /> {items.length ? 'Camera view' : 'Voice room'}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {screenSharing && (
            <Tip content="You are sharing your screen — open share settings">
              <button
                onClick={() => setScreenShareModalOpen(true)}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                aria-label="Open screen share settings"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Live
              </button>
            </Tip>
          )}
          {viewMode === 'map' && (
            <Tip content={rightOpen ? 'Hide text chat panel' : 'Show text chat beside the stream'}>
              <button
                onClick={() => useStore.setState({ rightOpen: !rightOpen })}
                className={cn('hidden h-9 w-9 items-center justify-center rounded-lg md:flex', rightOpen ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-white/[0.06] hover:text-ink')}
                aria-label={rightOpen ? 'Hide chat panel' : 'Show chat panel'}
              >
                <MessageSquare className="h-4 w-4" />
              </button>
            </Tip>
          )}
          <Tip content={showPeople ? 'Hide people panel' : 'Show people in voice'}>
            <button
              onClick={() => { setFocusMode(false); setShowPeople((v) => !v); }}
              className={cn('flex h-9 w-9 items-center justify-center rounded-lg', showPeople && !focusMode ? 'bg-white/[0.08] text-ink' : 'text-muted hover:bg-white/[0.06] hover:text-ink')}
              aria-label={showPeople ? 'Hide people panel' : 'Show people panel'}
            >
              <Users className="h-4 w-4" />
            </button>
          </Tip>
          <Tip content={focusMode ? 'Exit theater view' : 'Theater view — hide side panels'}>
            <button
              onClick={() => setFocusMode((v) => !v)}
              className={cn('hidden h-9 w-9 items-center justify-center rounded-lg sm:flex', focusMode ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-white/[0.06] hover:text-ink')}
              aria-label={focusMode ? 'Exit theater view' : 'Enter theater view'}
            >
              {focusMode ? <PanelRightOpen className="h-4 w-4" /> : <PanelRightClose className="h-4 w-4" />}
            </button>
          </Tip>
          <Tip content="Fullscreen" shortcut="F">
            <button
              onClick={() => void toggleFullscreen()}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-white/[0.06] hover:text-ink"
              aria-label={inFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              data-testid="stream-fullscreen-button"
            >
              {inFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          </Tip>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Main stream column */}
        <div className="relative flex min-w-0 flex-1 flex-col bg-black">
          {activeItem ? (
            <>
              <div
                className={cn('relative min-h-0 flex-1 overflow-hidden bg-black', hideChrome && 'cursor-none')}
                onDoubleClick={(e) => {
                  if ((e.target as HTMLElement).closest('button, input, select')) return;
                  void toggleFullscreen();
                }}
              >
                <TrackVideo
                  key={activeItem.key}
                  participant={activeItem.participant}
                  source={activeItem.source}
                  fit={fit}
                  label={`Loading ${activeItem.label}…`}
                  showResolution={activeItem.source === Track.Source.ScreenShare}
                  videoRef={heroVideoRef}
                />

                {/* Live / presenter status badge */}
                <div className={cn('pointer-events-none absolute left-4 top-4 z-10 flex max-w-[70%] flex-wrap items-center gap-2 transition-opacity', hideChrome && 'opacity-0')}>
                  {activeItem.source === Track.Source.ScreenShare && (
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/90 px-2 py-1 text-[10px] font-extrabold uppercase tracking-wider text-black shadow">
                      <span className="h-1.5 w-1.5 rounded-full bg-black/80" /> Live
                    </span>
                  )}
                  <span className="truncate rounded-md bg-black/65 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur">
                    {activeItem.label}
                    {activeItem.zoneLabel && activeItem.zoneLabel !== rooms.find((r) => r.id === activeRoomId)?.name ? ` · ${activeItem.zoneLabel}` : ''}
                  </span>
                  {activeItem.source === Track.Source.ScreenShare && !streamHasAudio && (
                    <Tip content="The streamer did not include audio in this share.">
                      <span className="pointer-events-auto inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-1 text-[10px] font-medium text-amber-200 backdrop-blur">
                        <VolumeX className="h-3 w-3" /> No stream audio
                      </span>
                    </Tip>
                  )}
                </div>

                {/* Hover control dock */}
                <div
                  onMouseEnter={() => { if (hideControlsTimer.current) window.clearTimeout(hideControlsTimer.current); setControlsVisible(true); }}
                  onMouseLeave={bumpControls}
                  className={cn(
                    'absolute bottom-4 left-1/2 z-20 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 flex-nowrap items-center justify-center gap-1.5 overflow-x-auto rounded-2xl border border-white/10 bg-[#171b17]/90 px-2.5 py-2 shadow-float backdrop-blur-xl transition-all duration-200',
                    hideChrome && 'pointer-events-none translate-y-4 opacity-0',
                  )}
                  data-testid="stream-player-controls"
                >
                  {isViewingOwnShare ? (
                    <>
                      <Tip content={muted ? 'Unmute your microphone' : 'Mute your microphone (viewers still hear stream audio)'}>
                        <button onClick={() => void setMuted(!muted)} className={cn('flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium', muted ? 'bg-danger/20 text-danger' : 'bg-white/[0.07] text-ink hover:bg-white/[0.12]')} aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}>
                          {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                        </button>
                      </Tip>
                      <span className="hidden items-center gap-1.5 px-1 text-xs text-muted sm:flex">
                        {screenShareHasAudio ? <Volume2 className="h-3.5 w-3.5 text-accent" /> : <VolumeX className="h-3.5 w-3.5 text-amber-300" />}
                        {screenShareHasAudio ? 'Sound on' : 'No sound'}
                      </span>
                      <button onClick={() => setScreenShareModalOpen(true)} className="flex h-9 items-center gap-1.5 rounded-xl bg-white/[0.07] px-2.5 text-xs font-medium text-ink hover:bg-white/[0.12]" data-testid="stage-share-settings-button">
                        <SlidersHorizontal className="h-3.5 w-3.5" /> Share settings
                      </button>
                      <button onClick={() => void stopScreenShare()} className="flex h-9 items-center gap-1.5 rounded-xl bg-danger px-3 text-xs font-semibold text-white hover:bg-danger/85" data-testid="stage-stop-sharing-button">
                        <Square className="h-3 w-3 fill-current" /> Stop sharing
                      </button>
                    </>
                  ) : (
                    <>
                      <Tip content={streamMuted ? 'Unmute stream sound' : 'Mute stream sound (voice chat stays on)'}>
                        <button
                          onClick={() => setStreamMuted(!streamMuted)}
                          className={cn('flex h-9 w-9 items-center justify-center rounded-xl', streamMuted ? 'bg-danger/20 text-danger' : 'bg-white/[0.07] text-ink hover:bg-white/[0.12]')}
                          aria-label={streamMuted ? 'Unmute stream audio' : 'Mute stream audio'}
                          data-testid="stream-audio-mute-button"
                        >
                          {streamMuted || streamVolume === 0 ? <VolumeX className="h-4 w-4" /> : streamVolume < 0.5 ? <Volume1 className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                        </button>
                      </Tip>
                      <input
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={streamMuted ? 0 : streamVolume}
                        onChange={(e) => setStreamVolume(Number(e.target.value))}
                        className="h-1 w-16 cursor-pointer accent-accent sm:w-24"
                        aria-label="Stream volume"
                        title={`Stream volume: ${Math.round((streamMuted ? 0 : streamVolume) * 100)}%`}
                      />
                    </>
                  )}

                  <div className="mx-1 hidden h-5 w-px bg-white/10 sm:block" />

                  <Tip content="Playback quality — Auto adapts to your connection and window size">
                    <select
                      value={streamQuality}
                      onChange={(e) => setStreamQuality(e.target.value as StreamViewQuality)}
                      className="h-9 cursor-pointer rounded-xl border border-white/[0.08] bg-raised px-2 text-xs font-medium text-ink outline-none focus:border-accent"
                      aria-label="Playback quality"
                      data-testid="stream-quality-select"
                    >
                      <option value="auto">Auto quality</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low data</option>
                    </select>
                  </Tip>

                  <Tip content={fit === 'contain' ? 'Fit whole stream (showing full frame)' : 'Fill screen (crops edges)'}>
                    <button
                      onClick={() => setFit((f) => (f === 'contain' ? 'cover' : 'contain'))}
                      className={cn('hidden h-9 w-9 items-center justify-center rounded-xl sm:flex', fit === 'cover' ? 'bg-accent/20 text-accent' : 'bg-white/[0.07] text-ink hover:bg-white/[0.12]')}
                      aria-label={fit === 'contain' ? 'Fit stream to screen' : 'Fill screen with stream'}
                    >
                      <RectangleHorizontal className="h-4 w-4" />
                    </button>
                  </Tip>

                  {pipSupported && !isViewingOwnShare && (
                    <Tip content="Pop out into a browser Picture-in-Picture window">
                      <button onClick={() => void togglePip()} className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.07] text-ink hover:bg-white/[0.12]" aria-label="Picture in picture">
                        <PictureInPicture2 className="h-4 w-4" />
                      </button>
                    </Tip>
                  )}

                  <Tip content={inFullscreen ? 'Exit fullscreen' : 'Fullscreen (double-click video or press F)'}>
                    <button
                      onClick={() => void toggleFullscreen()}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-on-accent hover:bg-accent/90"
                      aria-label={inFullscreen ? 'Exit fullscreen' : 'Fullscreen stream'}
                    >
                      {inFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                    </button>
                  </Tip>
                </div>
              </div>

              {/* Filmstrip for other active screens/cameras */}
              {otherItems.length > 0 && !focusMode && !inFullscreen && (
                <div className="flex h-24 shrink-0 items-center gap-2 overflow-x-auto border-t border-white/[0.07] bg-[#111411] px-3">
                  <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-muted">More live</span>
                  {otherItems.map((item) => (
                    <Tip key={item.key} content={`Switch to ${item.label}`}>
                      <button
                        onClick={() => focusStream(item.key)}
                        className="group relative h-20 w-32 shrink-0 overflow-hidden rounded-xl border border-white/[0.08] bg-black text-left hover:border-accent/50"
                      >
                        <TrackVideo participant={item.participant} source={item.source} fit="cover" />
                        <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 truncate bg-black/75 px-2 py-1 text-[10px] font-medium text-ink">
                          {item.source === Track.Source.ScreenShare && <MonitorUp className="h-2.5 w-2.5 shrink-0 text-accent" />}
                          <span className="truncate">{item.label}</span>
                        </span>
                      </button>
                    </Tip>
                  ))}
                </div>
              )}
            </>
          ) : (
            /* Empty voice stage — Discord-style participant grid */
            <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto bg-[#0d100d] p-6">
              <div className="mb-6 flex flex-wrap items-center justify-center gap-4">
                {participantList.slice(0, 16).map((p) => (
                  <div key={p.identity} className={cn('flex w-36 flex-col items-center rounded-2xl border bg-[#161916] p-4', p.isSpeaking || ls?.isSpeaking(p.identity) ? 'border-accent/50 shadow-glow' : 'border-white/[0.07]')}>
                    <Avatar name={participantDisplayName(p, rooms)} accentColor={p.isLocal ? '#3A9A6C' : '#7DD3FC'} size="lg" speaking={p.isSpeaking || ls?.isSpeaking(p.identity)} micMuted={micMuted(p)} />
                    <span className="mt-3 max-w-full truncate text-xs font-semibold text-ink">{p.isLocal ? 'You' : participantDisplayName(p, rooms)}</span>
                    <span className="mt-1 flex items-center gap-1 text-[10px] text-muted">{micMuted(p) ? <><MicOff className="h-3 w-3 text-danger" /> Muted</> : <><Mic className="h-3 w-3 text-accent" /> Mic on</>}</span>
                  </div>
                ))}
              </div>
              <div className="max-w-md text-center">
                <MonitorUp className="mx-auto mb-3 h-10 w-10 text-accent" />
                <h3 className="text-base font-semibold text-ink">No active screen shares</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  Share a screen, window or browser tab with people in {roomLabel}.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button onClick={() => setScreenShareModalOpen(true)} className="flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-on-accent hover:bg-accent/90" data-testid="empty-stage-go-live">
                    <MonitorUp className="h-4 w-4" /> Share your screen
                  </button>
                  <button onClick={() => setModal('settings', true)} className="flex h-10 items-center gap-2 rounded-xl bg-white/[0.06] px-4 text-xs font-medium text-ink hover:bg-white/[0.1]">
                    Audio & video settings
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right people panel */}
        {!focusMode && showPeople && !inFullscreen && (
          <aside className="hidden w-60 shrink-0 flex-col border-l border-white/[0.07] bg-[#111411] lg:flex" aria-label="People in voice">
            <div className="flex h-11 items-center justify-between border-b border-white/[0.06] px-3 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <span>Voice · {participantList.length}</span>
              <button onClick={() => setShowPeople(false)} className="rounded p-1 hover:bg-white/[0.06] hover:text-ink" aria-label="Collapse people panel"><X className="h-3 w-3" /></button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {participantList.map((p) => {
                const pScreenLive = hasLivePublication(p, Track.Source.ScreenShare);
                const pCamLive = hasLivePublication(p, Track.Source.Camera);
                const name = p.isLocal ? 'You' : participantDisplayName(p, rooms);
                const focusedHere = activeItem?.participant.identity === p.identity;
                return (
                  <div key={p.identity} className={cn('rounded-xl px-2 py-2 transition-colors', focusedHere ? 'bg-accent/[0.1]' : 'hover:bg-white/[0.04]')}>
                    <div className="flex items-center gap-2.5">
                      <Avatar name={participantDisplayName(p, rooms)} accentColor={p.isLocal ? '#3A9A6C' : '#7DD3FC'} size="xs" speaking={p.isSpeaking || ls?.isSpeaking(p.identity)} micMuted={micMuted(p)} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-ink">{name}</div>
                        <div className="flex items-center gap-1 text-[10px] text-muted">
                          {pScreenLive ? <span className="font-medium text-emerald-300">Sharing screen</span> : micMuted(p) ? 'Muted' : 'In voice'}
                        </div>
                      </div>
                      {pCamLive && (
                        <Tip content={`View ${p.name || 'participant'}'s camera`}><button onClick={() => focusStream(cameraStreamKey(p.identity))} className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-md', activeItem?.key === cameraStreamKey(p.identity) ? 'bg-accent/20 text-accent' : 'text-muted hover:bg-white/10 hover:text-ink')} aria-label={`View ${p.name || 'participant'}'s camera`}>
                          <Video className="h-3.5 w-3.5" />
                        </button></Tip>
                      )}
                    </div>
                    {pScreenLive && (
                      <button
                        onClick={() => focusStream(screenStreamKey(p.identity))}
                        className={cn(
                          'mt-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[11px] font-semibold transition-colors',
                          activeItem?.key === screenStreamKey(p.identity) ? 'bg-accent text-on-accent' : 'bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20',
                        )}
                        data-testid={`watch-participant-stream-${p.identity}`}
                      >
                        <MonitorUp className="h-3.5 w-3.5" /> {activeItem?.key === screenStreamKey(p.identity) ? 'Watching' : 'Watch stream'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {isViewingOwnShare && (
              <div className="border-t border-white/[0.06] p-3">
                <p className="text-[11px] leading-relaxed text-muted">
                  Your preview is local; viewers use adaptive quality based on their connection. Pick <strong className="text-ink">High</strong> in Quality for maximum detail.
                </p>
              </div>
            )}
            {!isViewingOwnShare && deafened && (
              <div className="border-t border-white/[0.06] p-3 text-[11px] text-amber-200">
                You are deafened — stream sound is muted until you turn deafen off.
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );

  return pseudoFullscreen && typeof document !== 'undefined' ? createPortal(stageNode, document.body) : stageNode;
}
