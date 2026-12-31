import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, Pause, SkipForward, Music, ChevronDown, ChevronUp, GripHorizontal, Loader2, Repeat, Repeat1, Shuffle, Download, RotateCcw, X } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { isWails } from '@/services/http-client';
import { Tip } from '@/components/ui/tooltip';
import { formatHotkey } from '@/services/hotkeys';
import { formatDuration, cn, uiScale, appViewport } from '@/lib/utils';
import {
  useMusicPlayback, MusicSeekSlider, MusicVolumeControl, MusicErrorBox, MusicTapButton, downloadCurrentTrack,
} from './music-shared';

const CARD_W = 284;

/** Default position: top-left of the right tools panel, or top-right when it is closed. */
function defaultPos() {
  const { width: vw } = appViewport();
  const st = useStore.getState();
  const clearance = st.viewMode === 'map' && st.rightOpen ? st.rightWidth + 16 : 0;
  return { x: Math.max(12, vw - CARD_W - 16 - clearance), y: isWails() ? 44 : 14 };
}

/** Clamp in app layout pixels (window pixels divided by the interface scale). */
function clampPos(x: number, y: number, h: number) {
  const { width: vw, height: vh } = appViewport();
  const topMin = isWails() ? 40 : 8;
  return {
    x: Math.max(8, Math.min(x, Math.max(8, vw - CARD_W - 8))),
    y: Math.max(topMin, Math.min(y, Math.max(topMin, vh - Math.min(h, vh - 20) - 8))),
  };
}

export function NowPlayingWidget() {
  const {
    activeRoomId, current, zone, isPlaying,
    musicNeedsTap, isConverting, mp3Error, liveExpectedMs, durationMs,
    repeatMode, shuffleOn, musicThumbnails, showToast,
    togglePlay, next, cycleRepeat, toggleShuffle, seekTo,
  } = useMusicPlayback();
  const playerPos = useStore((s) => s.playerPos);
  const setPlayerPos = useStore((s) => s.setPlayerPos);
  const playerOpen = useStore((s) => s.playerOpen);
  const setPlayerOpen = useStore((s) => s.setPlayerOpen);
  const reduceEffects = useStore((s) => s.reduceEffects);
  const musicShortcut = useStore((s) => formatHotkey(s.hotkeys.toggleMusic));
  const playPauseShortcut = useStore((s) => formatHotkey(s.hotkeys.musicPlayPause));
  const openMusicPanel = useStore((s) => s.openMusicPanel);
  const uiZoom = useStore((s) => s.uiZoom);

  const [expanded, setExpanded] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    const start = playerPos || defaultPos();
    return clampPos(start.x, start.y, 120);
  });
  const posRef = useRef(pos);
  const outerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);

  const moveTo = useCallback((x: number, y: number, persist: boolean) => {
    const c = clampPos(x, y, outerRef.current?.offsetHeight || 120);
    if (c.x === posRef.current.x && c.y === posRef.current.y) return;
    posRef.current = c;
    setPos(c);
    if (persist) setPlayerPos(c);
  }, [setPlayerPos]);

  /** Keep the card inside the viewport and clear of the right panel unless the user moved it. */
  const reflow = useCallback(() => {
    if (useStore.getState().playerPos) moveTo(posRef.current.x, posRef.current.y, true);
    else moveTo(defaultPos().x, defaultPos().y, false);
  }, [moveTo]);

  useEffect(() => {
    if (playerPos) {
      const c = clampPos(playerPos.x, playerPos.y, outerRef.current?.offsetHeight || 120);
      posRef.current = c;
      setPos(c);
    }
  }, [playerPos]);

  // Follow viewport, interface scale, expansion and panel changes.
  useEffect(() => { reflow(); }, [reflow, uiZoom, expanded, playerOpen]);
  useEffect(() => {
    const st = useStore.getState();
    const unsub = useStore.subscribe((s, prev) => {
      if (s.rightWidth !== prev.rightWidth || s.rightOpen !== prev.rightOpen || s.viewMode !== prev.viewMode) reflow();
    });
    window.addEventListener('resize', reflow);
    return () => { unsub(); window.removeEventListener('resize', reflow); };
  }, [reflow]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, textarea, a, label')) return;
    const orig = posRef.current;
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origX: orig.x, origY: orig.y, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setIsDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const scale = uiScale();
    const dx = (e.clientX - d.startX) / scale;
    const dy = (e.clientY - d.startY) / scale;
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

  // Only show the player when something is playing and the overlay is open.
  if (!current || !activeRoomId || !playerOpen) return null;

  const displayPos = Math.max(0, liveExpectedMs);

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
          data-testid="player-drag-handle"
        >
          <Tip content={`Music playing in ${zone?.name || 'this room'} · drag to move`}>
            <span className="flex min-w-0 items-center gap-1.5 text-[10px] font-semibold text-muted">
              <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-accent/80" />
              <span className="truncate">Music {zone ? `· ${zone.name}` : ''}</span>
            </span>
          </Tip>
          <div className="flex shrink-0 items-center gap-0.5">
            <Tip content="Move back to the default corner" wrapTrigger>
              <button
                onClick={() => setPlayerPos(defaultPos())}
                className="flex h-6 w-6 items-center justify-center rounded text-muted/70 hover:bg-white/5 hover:text-ink"
                aria-label="Reset player position"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </Tip>
            <Tip content={expanded ? 'Show less' : 'Show seek, repeat and volume'}>
              <button
                onClick={() => setExpanded((v) => !v)}
                className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-white/5 hover:text-ink"
                aria-expanded={expanded}
                aria-label={expanded ? 'Collapse player' : 'Expand player'}
                data-testid="player-expand-toggle"
              >
                {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </Tip>
            <Tip content="Close player · playback continues. Reopen it from the Music tab.">
              <button
                onClick={() => { setExpanded(false); setPlayerOpen(false); }}
                className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-white/5 hover:text-ink"
                aria-label="Close music player"
                data-testid="close-player-overlay"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </Tip>
          </div>
        </div>

        {expanded && (
          <div className="space-y-2.5 px-3 pb-3 pt-2.5">
            <div className="relative h-20 overflow-hidden rounded-xl bg-accent/[0.06]">
              {current.thumbnailUrl && musicThumbnails && (
                <img src={current.thumbnailUrl} alt="" className="h-full w-full scale-105 object-cover opacity-35 blur-[2px]" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#101311] via-[#101311]/60 to-transparent" />
              <div className="absolute inset-0 flex items-end justify-between p-2.5">
                <div className="flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-black/55 px-2 py-0.5 text-[10px] font-medium text-ink">
                  {isConverting ? 'Preparing audio' : isPlaying ? 'Playing' : 'Paused'}
                </div>
                <div className="flex h-5 items-end gap-0.5" aria-hidden="true">
                  <span className="eq-bar w-1 rounded-full bg-accent" style={{ height: 14, animationPlayState: isPlaying ? 'running' : 'paused' }} />
                  <span className="eq-bar w-1 rounded-full bg-accent" style={{ height: 20, animationPlayState: isPlaying ? 'running' : 'paused' }} />
                  <span className="eq-bar w-1 rounded-full bg-accent" style={{ height: 11, animationPlayState: isPlaying ? 'running' : 'paused' }} />
                </div>
              </div>
            </div>

            {durationMs > 0 && (
              <div>
                <MusicSeekSlider positionMs={displayPos} durationMs={durationMs} onSeek={seekTo} ariaLabel="Now playing position" />
                <div className="mt-0.5 flex justify-between text-[10px] text-muted">
                  <span>{formatDuration(displayPos)}</span>
                  <span>{formatDuration(durationMs)}</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-1.5 py-1">
              <Tip content={repeatMode === 'off' ? 'Repeat: off. Click to repeat all tracks.' : repeatMode === 'all' ? 'Repeat: all tracks. Click to repeat this track.' : 'Repeat: this track. Click to turn repeat off.'}>
                <button
                  onClick={cycleRepeat}
                  className={cn('flex h-8 items-center gap-1 rounded-md px-2 text-[11px] transition-colors', repeatMode !== 'off' ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink')}
                  aria-label="Cycle repeat mode"
                >
                  {repeatMode === 'one' ? <Repeat1 className="h-3.5 w-3.5" /> : <Repeat className="h-3.5 w-3.5" />}
                  <span>{repeatMode === 'off' ? 'Off' : repeatMode === 'all' ? 'All' : 'One'}</span>
                </button>
              </Tip>
              <Tip content={shuffleOn ? 'Shuffle is on. Click to turn off.' : 'Shuffle the upcoming queue'}>
                <button
                  onClick={toggleShuffle}
                  aria-pressed={shuffleOn}
                  className={cn('flex h-8 items-center gap-1 rounded-md px-2 text-[11px] transition-colors', shuffleOn ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink')}
                  aria-label="Toggle shuffle"
                >
                  <Shuffle className="h-3.5 w-3.5" /> {shuffleOn ? 'On' : 'Shuffle'}
                </button>
              </Tip>
              <Tip content="Download audio file (MP3)">
                <button
                  onClick={() => void downloadCurrentTrack(activeRoomId, current, showToast)}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-white/5 hover:text-accent"
                  aria-label="Download MP3"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
              </Tip>
            </div>

            <MusicVolumeControl ariaLabel="Now playing volume" />

            {musicNeedsTap && <MusicTapButton dense />}
            {mp3Error && <MusicErrorBox message={mp3Error} testId="player-error-box" dense />}

            <div className="flex justify-end pt-0.5 text-[10px] text-muted">
              <Tip content="Open music search and full queue" shortcut={musicShortcut}>
                <button onClick={() => { setExpanded(false); openMusicPanel(); }} className="font-medium text-accent hover:underline">Open music panel</button>
              </Tip>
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
              {isConverting ? <Loader2 className="h-3 w-3 animate-spin text-accent" /> : <span className={cn('h-1.5 w-1.5 rounded-full', isPlaying ? 'bg-accent shadow-[0_0_6px_#3A9A6C]' : 'bg-muted/50')} />}
              {musicNeedsTap && isPlaying ? (
                <MusicTapButton inline testId="player-tap-unlock" />
              ) : (
                <span className="truncate">{isConverting ? 'Preparing audio...' : mp3Error ? 'Playback error' : isPlaying ? 'Playing' : 'Paused'}{zone ? ` · ${zone.name}` : ''}</span>
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <Tip content={isPlaying ? 'Pause music for the room' : 'Play music for the room'} shortcut={playPauseShortcut}>
              <button
                onClick={togglePlay}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-on-accent transition-transform hover:brightness-110 active:scale-95"
                aria-label={isPlaying ? 'Pause music' : 'Play music'}
                data-testid="now-playing-play-pause"
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
            </Tip>
            <Tip content="Next track">
              <button onClick={next} className="flex h-9 w-8 items-center justify-center rounded-lg text-muted hover:bg-white/[0.06] hover:text-ink" aria-label="Next track">
                <SkipForward className="h-4 w-4" />
              </button>
            </Tip>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
