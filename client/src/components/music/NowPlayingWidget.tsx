import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, Pause, SkipForward, Volume2, VolumeX, Music, ChevronDown, ChevronUp, GripHorizontal, Headphones, Loader2, Repeat, Repeat1, Shuffle, Download, RotateCcw } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { isWails } from '@/services/http-client';
import { formatDuration, cn } from '@/lib/utils';
import { resumeMusicAudio, retryMusicAudio } from './PersistentPlayer';

const CARD_W = 284;

function defaultPos() {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  return { x: Math.max(12, w - CARD_W - 16), y: isWails() ? 44 : 14 };
}

function clampPos(x: number, y: number, h: number) {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const topMin = isWails() ? 40 : 8;
  return {
    x: Math.max(8, Math.min(x, w - CARD_W - 8)),
    y: Math.max(topMin, Math.min(y, Math.max(topMin, vh - Math.min(h, vh - 20) - 8))),
  };
}

export function NowPlayingWidget() {
  const activeRoomId = useStore((s) => s.activeRoomId);
  const botState = useStore((s) => (s.activeRoomId ? s.botByRoom[s.activeRoomId] : undefined));
  const rooms = useStore((s) => s.rooms);
  const watchVolume = useStore((s) => s.watchVolume);
  const setWatchVolume = useStore((s) => s.setWatchVolume);
  const watchMuted = useStore((s) => s.watchMuted);
  const setWatchMuted = useStore((s) => s.setWatchMuted);
  const controlMusic = useStore((s) => s.controlMusic);
  const openMusicPanel = useStore((s) => s.openMusicPanel);
  const musicAudioError = useStore((s) => s.musicAudioError);
  const musicAudioLoading = useStore((s) => s.musicAudioLoading);
  const musicNeedsTap = useStore((s) => s.musicNeedsTap);
  const mp3Status = useStore((s) => s.mp3Status);
  const musicThumbnails = useStore((s) => s.musicThumbnails);
  const playerPos = useStore((s) => s.playerPos);
  const setPlayerPos = useStore((s) => s.setPlayerPos);
  const reduceEffects = useStore((s) => s.reduceEffects);

  const current = botState?.currentItem || null;

  const [expanded, setExpanded] = useState(false);
  const [seekValue, setSeekValue] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [isDragging, setIsDragging] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => playerPos || defaultPos());
  const posRef = useRef(pos);
  const receivedAt = useRef(Date.now());
  const outerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);

  useEffect(() => { receivedAt.current = Date.now(); }, [botState]);
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (playerPos) {
      const c = clampPos(playerPos.x, playerPos.y, outerRef.current?.offsetHeight || 120);
      posRef.current = c;
      setPos(c);
    }
  }, [playerPos]);

  useEffect(() => {
    const onResize = () => {
      const cur = posRef.current;
      const c = clampPos(cur.x, cur.y, outerRef.current?.offsetHeight || 120);
      if (c.x !== cur.x || c.y !== cur.y) {
        posRef.current = c;
        setPos(c);
        setPlayerPos(c);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setPlayerPos]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, textarea, a, label')) return;
    const h = outerRef.current?.offsetHeight || 120;
    const orig = posRef.current;
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origX: orig.x, origY: orig.y, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setIsDragging(true);
    void h;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.hypot(dx, dy) > 3) d.moved = true;
    const c = clampPos(d.origX + dx, d.origY + dy, outerRef.current?.offsetHeight || 120);
    posRef.current = c;
    if (outerRef.current) {
      outerRef.current.style.left = `${c.x}px`;
      outerRef.current.style.top = `${c.y}px`;
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    setPos(posRef.current);
    if (d.moved) setPlayerPos(posRef.current);
  };

  // Only show the player when something is currently playing.
  if (!current || !activeRoomId) return null;

  const zone = rooms.find((r) => r.id === activeRoomId);
  const durationMs = (current.durationSeconds || 0) * 1000;
  const liveExpectedMs = (botState?.positionMs || 0) + (botState?.isPlaying ? Math.max(0, nowTick - receivedAt.current) : 0);
  const displayPos = Math.max(0, seekValue ?? liveExpectedMs);
  const isConverting = current.sourceType === 'youtube' && (mp3Status?.state === 'converting' || mp3Status?.state === 'queued' || musicAudioLoading) && !musicAudioError;
  const repeatMode = botState?.repeatMode || 'off';
  const shuffleOn = Boolean(botState?.shuffle);

  const downloadMp3 = async () => {
    try {
      const { getClient } = await import('@/services/runtime');
      const res = await getClient().getBotAudioUrl(activeRoomId, current.id, false);
      const url = `${res.url}${res.url.includes('?') ? '&' : '?'}download=1`;
      window.open(url, '_blank', 'noopener');
    } catch {
      useStore.getState().showToast('MP3 download is not ready yet. Try again in a moment.', 'info');
    }
  };

  return createPortal(
    <div
      ref={outerRef}
      style={{ left: pos.x, top: pos.y, width: CARD_W, touchAction: 'none' }}
      className={cn('fixed z-40 select-none', isDragging && 'z-[80]')}
      data-testid="now-playing-widget"
      data-draggable="true"
    >
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={cn(
          'glass overflow-hidden rounded-2xl border border-accent/25 bg-[#121512]/95 shadow-[0_16px_48px_rgba(0,0,0,0.6),0_0_24px_rgba(58,154,108,0.12)] backdrop-blur-2xl transition-shadow',
          isDragging ? 'cursor-grabbing ring-2 ring-accent/50 shadow-[0_28px_70px_rgba(0,0,0,0.75)]' : 'hover:border-accent/40',
          reduceEffects && 'transition-none',
        )}
      >
        {/* Drag handle strip */}
        <div
          className={cn(
            'flex h-8 items-center justify-between gap-2 border-b border-white/[0.06] bg-white/[0.03] px-3',
            isDragging ? 'cursor-grabbing' : 'cursor-grab',
          )}
          title="Drag to move the player"
          data-testid="player-drag-handle"
        >
          <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-muted">
            <GripHorizontal className="h-3.5 w-3.5 text-accent/80" /> MP3 player
            <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-medium text-accent">MP3</span>
          </span>
          <div className="flex items-center gap-0.5">
            <button
              onClick={() => { setPlayerPos(defaultPos()); }}
              className="flex h-6 w-6 items-center justify-center rounded text-muted/70 hover:bg-white/5 hover:text-ink"
              title="Move player back to top-right corner" aria-label="Reset player position"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
            <button
              onClick={() => setExpanded((v) => !v)}
              className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-white/5 hover:text-ink"
              aria-expanded={expanded}
              aria-label={expanded ? 'Collapse player' : 'Expand player'}
              title={expanded ? 'Collapse player' : 'Expand player controls'}
              data-testid="player-expand-toggle"
            >
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {expanded && (
          <div className="space-y-2.5 px-3 pb-3 pt-2.5">
            <div className="relative h-20 overflow-hidden rounded-xl bg-accent/[0.06]">
              {current.thumbnailUrl && musicThumbnails && (
                <img src={current.thumbnailUrl} alt="" className="h-full w-full object-cover opacity-35 blur-[2px] scale-105" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#101311] via-[#101311]/60 to-transparent" />
              <div className="absolute inset-0 flex items-end justify-between p-2.5">
                <div className="flex items-center gap-1.5 rounded-full border border-accent/25 bg-black/50 px-2 py-0.5 text-[10px] font-medium text-accent">
                  <Headphones className="h-3 w-3" />
                  {isConverting ? 'Converting to MP3' : 'MP3 audio · zero video'}
                </div>
                <div className="flex h-5 items-end gap-0.5" aria-hidden="true">
                  <span className="eq-bar w-1 rounded-full bg-accent" style={{ height: 14, animationPlayState: botState?.isPlaying ? 'running' : 'paused' }} />
                  <span className="eq-bar w-1 rounded-full bg-accent" style={{ height: 20, animationPlayState: botState?.isPlaying ? 'running' : 'paused' }} />
                  <span className="eq-bar w-1 rounded-full bg-accent" style={{ height: 11, animationPlayState: botState?.isPlaying ? 'running' : 'paused' }} />
                </div>
              </div>
            </div>

            {isConverting && (
              <div className="flex items-center gap-2 rounded-lg bg-accent/10 px-2.5 py-2 text-[11px] text-accent">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Converting YouTube to MP3 on server...</span>
              </div>
            )}

            {durationMs > 0 && (
              <div>
                <input
                  type="range" min={0} max={durationMs} step={1000}
                  value={Math.min(displayPos, durationMs)}
                  onChange={(e) => setSeekValue(Number(e.target.value))}
                  onPointerUp={() => { if (seekValue !== null) void controlMusic('seek', { positionMs: seekValue }); setSeekValue(null); }}
                  onKeyUp={() => { if (seekValue !== null) void controlMusic('seek', { positionMs: seekValue }); setSeekValue(null); }}
                  className="h-1 w-full cursor-pointer" aria-label="Now playing position"
                />
                <div className="mt-0.5 flex justify-between text-[10px] text-muted">
                  <span>{formatDuration(displayPos)}</span>
                  <span>{formatDuration(durationMs)}</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-1.5 py-1">
              <button
                onClick={() => void controlMusic('repeat')}
                className={cn('flex h-8 items-center gap-1 rounded-md px-2 text-[11px] transition-colors', repeatMode !== 'off' ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink')}
                title={`Repeat: ${repeatMode === 'off' ? 'Off' : repeatMode === 'all' ? 'All tracks' : 'This track'}`}
                aria-label="Cycle repeat mode"
              >
                {repeatMode === 'one' ? <Repeat1 className="h-3.5 w-3.5" /> : <Repeat className="h-3.5 w-3.5" />}
                <span>{repeatMode === 'off' ? 'Off' : repeatMode === 'all' ? 'All' : 'One'}</span>
              </button>
              <button
                onClick={() => void controlMusic('shuffle', { shuffle: !shuffleOn })}
                className={cn('flex h-8 items-center gap-1 rounded-md px-2 text-[11px] transition-colors', shuffleOn ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink')}
                title={shuffleOn ? 'Shuffle on' : 'Shuffle off'}
                aria-label="Toggle shuffle"
              >
                <Shuffle className="h-3.5 w-3.5" /> {shuffleOn ? 'On' : 'Shuffle'}
              </button>
              <button
                onClick={() => void downloadMp3()}
                className="flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-white/5 hover:text-accent"
                title="Download this MP3" aria-label="Download MP3"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button onClick={() => setWatchMuted(!watchMuted)} className="text-muted hover:text-accent" title={watchMuted ? 'Unmute music' : 'Mute music'} aria-label="Toggle music mute">
                {watchMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
              <input type="range" min={0} max={1} step={0.05} value={watchVolume} onChange={(e) => setWatchVolume(Number(e.target.value))} className="h-1 flex-1 cursor-pointer" aria-label="Now playing volume" />
              <span className="w-8 text-right text-[10px] text-muted">{Math.round(watchVolume * 100)}%</span>
            </div>

            {musicNeedsTap && (
              <button onClick={() => void resumeMusicAudio()} className="w-full rounded-lg bg-accent/20 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/30">
                Tap to enable sound
              </button>
            )}
            {musicAudioError && (
              <div className="rounded-lg bg-danger/12 px-2.5 py-2 text-[10px] leading-snug text-danger">
                <p className="line-clamp-3">{musicAudioError}</p>
                <div className="mt-1 flex items-center gap-2.5">
                  <button onClick={() => retryMusicAudio(true)} className="font-semibold text-accent underline">Retry MP3</button>
                  <button onClick={() => void controlMusic('next')} className="underline">Skip</button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-0.5 text-[10px] text-muted">
              <span className="truncate">Drag anywhere to move</span>
              <div className="flex items-center gap-2">
                <button onClick={() => { setExpanded(false); openMusicPanel(); }} className="font-medium text-accent hover:underline">Music panel</button>
              </div>
            </div>
          </div>
        )}

        {/* Always-visible compact bar */}
        <div className="flex cursor-grab items-center gap-2.5 px-2.5 py-2 active:cursor-grabbing">
          <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-accent/12 text-accent ring-1 ring-white/[0.08]">
            {current.thumbnailUrl && musicThumbnails ? <img src={current.thumbnailUrl} alt="" draggable={false} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center"><Music className="h-5 w-5" /></div>}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-ink" title={current.title}>{current.title}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted">
              {isConverting ? <Loader2 className="h-3 w-3 animate-spin text-accent" /> : <span className={cn('h-1.5 w-1.5 rounded-full', botState?.isPlaying ? 'bg-accent shadow-[0_0_6px_#3A9A6C]' : 'bg-muted/50')} />}
              <span className="truncate">{isConverting ? 'Converting MP3...' : botState?.isPlaying ? 'Playing MP3' : 'Paused'}{zone ? ` · ${zone.name}` : ''}</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              onClick={() => void controlMusic(botState?.isPlaying ? 'pause' : 'play')}
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-on-accent transition-transform hover:brightness-110 active:scale-95"
              title={botState?.isPlaying ? 'Pause' : 'Play'} aria-label={botState?.isPlaying ? 'Pause music' : 'Play music'}
              data-testid="now-playing-play-pause"
            >
              {botState?.isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>
            <button onClick={() => void controlMusic('next')} className="flex h-9 w-8 items-center justify-center rounded-lg text-muted hover:bg-white/[0.06] hover:text-ink" title="Next track" aria-label="Next track">
              <SkipForward className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
