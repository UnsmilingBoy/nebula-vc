import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { cn } from '@/lib/utils';
import { Tip } from '@/components/ui/tooltip';
import { resumeMusicAudio, retryMusicAudio } from './PersistentPlayer';
import type { BotItem } from '@/types/models';

export const MUSIC_CONVERT_ERROR = 'Could not convert this YouTube track to MP3.';
export const TAP_FOR_SOUND_LABEL = 'Tap to enable sound';

/**
 * Shared playback state and actions for the floating music player and the
 * Music tab: current track, synced clock, conversion/error state and controls.
 */
export function useMusicPlayback() {
  const activeRoomId = useStore((s) => s.activeRoomId);
  const botState = useStore((s) => (s.activeRoomId ? s.botByRoom[s.activeRoomId] : undefined));
  const rooms = useStore((s) => s.rooms);
  const controlMusic = useStore((s) => s.controlMusic);
  const musicAudioError = useStore((s) => s.musicAudioError);
  const musicAudioLoading = useStore((s) => s.musicAudioLoading);
  const musicNeedsTap = useStore((s) => s.musicNeedsTap);
  const mp3Status = useStore((s) => s.mp3Status);
  const musicThumbnails = useStore((s) => s.musicThumbnails);
  const showToast = useStore((s) => s.showToast);

  const current = botState?.currentItem || null;
  const zone = rooms.find((r) => r.id === activeRoomId);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const receivedAt = useRef(Date.now());

  useEffect(() => { receivedAt.current = Date.now(); }, [botState]);
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const isPlaying = Boolean(botState?.isPlaying);
  const liveExpectedMs = (botState?.positionMs || 0) + (isPlaying ? Math.max(0, nowTick - receivedAt.current) : 0);
  const durationMs = (current?.durationSeconds || 0) * 1000;
  const repeatMode = botState?.repeatMode || 'off';
  const shuffleOn = Boolean(botState?.shuffle);
  const mp3Failed = mp3Status?.state === 'error';
  const isConverting = Boolean(
    current?.sourceType === 'youtube'
    && !musicAudioError && !mp3Failed
    && (!mp3Status || mp3Status.state === 'idle' || mp3Status.state === 'queued' || mp3Status.state === 'converting' || musicAudioLoading),
  );
  const mp3Error = musicAudioError || (mp3Failed ? mp3Status?.message || MUSIC_CONVERT_ERROR : null);

  const togglePlay = () => {
    if (!isPlaying) void resumeMusicAudio();
    void controlMusic(isPlaying ? 'pause' : 'play');
  };

  return {
    activeRoomId, botState, current, zone, isPlaying,
    musicNeedsTap, isConverting, mp3Error, liveExpectedMs, durationMs,
    repeatMode, shuffleOn, musicThumbnails, showToast,
    togglePlay,
    next: () => void controlMusic('next'),
    cycleRepeat: () => void controlMusic('repeat'),
    toggleShuffle: () => void controlMusic('shuffle', { shuffle: !shuffleOn }),
    seekTo: (positionMs: number) => void controlMusic('seek', { positionMs: Math.max(0, positionMs) }),
  };
}

/** Seeks the shared room playback clock with an optimistic local slider value. */
export function MusicSeekSlider({ positionMs, durationMs, onSeek, className, ariaLabel = 'Playback position' }: {
  positionMs: number;
  durationMs: number;
  onSeek: (positionMs: number) => void;
  className?: string;
  ariaLabel?: string;
}) {
  const [seekValue, setSeekValue] = useState<number | null>(null);
  const commit = () => {
    if (seekValue !== null) {
      onSeek(seekValue);
      setSeekValue(null);
    }
  };
  return (
    <input
      type="range"
      min={0}
      max={durationMs}
      step={1000}
      value={Math.min(seekValue ?? Math.max(0, positionMs), durationMs)}
      onChange={(e) => setSeekValue(Number(e.target.value))}
      onPointerUp={commit}
      onKeyUp={commit}
      className={cn('w-full cursor-pointer', className ?? 'h-1')}
      aria-label={ariaLabel}
    />
  );
}

/** Shared mute button + volume slider + percentage readout. */
export function MusicVolumeControl({ className, sliderClassName, ariaLabel = 'Music volume', testId }: {
  className?: string;
  sliderClassName?: string;
  ariaLabel?: string;
  testId?: string;
}) {
  const watchVolume = useStore((s) => s.watchVolume);
  const setWatchVolume = useStore((s) => s.setWatchVolume);
  const watchMuted = useStore((s) => s.watchMuted);
  const setWatchMuted = useStore((s) => s.setWatchMuted);
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <Tip content={watchMuted ? 'Unmute music' : 'Mute music'}>
        <button onClick={() => setWatchMuted(!watchMuted)} className="text-muted hover:text-accent" aria-label={watchMuted ? 'Unmute music' : 'Mute music'}>
          {watchMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>
      </Tip>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={watchVolume}
        onChange={(e) => setWatchVolume(Number(e.target.value))}
        className={cn('h-1 min-w-0 flex-1 cursor-pointer', sliderClassName)}
        aria-label={ariaLabel}
        title={`${ariaLabel}: ${Math.round(watchVolume * 100)}%`}
        data-testid={testId}
      />
      <span className="w-9 shrink-0 text-right text-[10px] text-muted">{Math.round(watchVolume * 100)}%</span>
    </div>
  );
}

/** Shared "Retry / Skip" error box for conversion and playback failures. */
export function MusicErrorBox({ message, testId, dense, className }: {
  message: string;
  testId?: string;
  dense?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn('rounded-lg bg-danger/10 px-2.5 py-2 text-danger', dense ? 'text-[10px] leading-snug' : 'text-[11px] leading-relaxed', className)}
      data-testid={testId}
    >
      <p className={dense ? 'line-clamp-3' : undefined}>{message}</p>
      <div className={cn('flex items-center', dense ? 'mt-1 gap-2.5' : 'mt-1.5 gap-3')}>
        <button onClick={() => retryMusicAudio(true)} className={cn('font-semibold text-accent underline', !dense && 'hover:no-underline')}>Retry</button>
        <button
          onClick={() => void useStore.getState().controlMusic('next')}
          className={cn('underline', dense ? '' : 'font-medium text-ink/80 hover:text-ink')}
        >
          {dense ? 'Skip' : 'Skip track'}
        </button>
      </div>
    </div>
  );
}

/** Shared "Tap to enable sound" action for autoplay-blocked playback. */
export function MusicTapButton({ inline, dense, testId, className }: {
  inline?: boolean;
  dense?: boolean;
  testId?: string;
  className?: string;
}) {
  const enable = (e: React.MouseEvent) => {
    e.stopPropagation();
    void resumeMusicAudio();
  };
  if (inline) {
    return (
      <button onClick={enable} className={cn('truncate font-semibold text-accent underline decoration-accent/50 underline-offset-2 hover:text-accent/80', className)} data-testid={testId}>
        {TAP_FOR_SOUND_LABEL}
      </button>
    );
  }
  return (
    <button
      onClick={enable}
      className={cn(
        'w-full rounded-lg bg-accent/15 px-3 text-xs text-accent hover:bg-accent/25',
        dense ? 'py-1.5 font-semibold' : 'py-2 font-medium',
        className,
      )}
      data-testid={testId}
    >
      {TAP_FOR_SOUND_LABEL}
    </button>
  );
}

/** Downloads the current track as MP3 (waits for server-side conversion first). */
export async function downloadCurrentTrack(
  roomId: string,
  item: BotItem,
  notify: (message: string, tone?: 'info' | 'error' | 'success') => void,
): Promise<void> {
  try {
    if (item.sourceType === 'youtube') {
      const status = await getClient().getMP3Status(roomId, item.id);
      if (status.state === 'error') {
        notify(status.message || 'Audio conversion failed for this track.', 'error');
        return;
      }
      if (status.state !== 'ready') {
        notify('Audio is still being prepared. Try again in a moment.', 'info');
        return;
      }
    }
    const res = await getClient().getBotAudioUrl(roomId, item.id, false);
    const url = `${res.url}${res.url.includes('?') ? '&' : '?'}download=1`;
    window.open(url, '_blank', 'noopener');
  } catch {
    notify('Audio download is not ready yet.', 'info');
  }
}
