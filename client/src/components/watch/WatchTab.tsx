import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipForward, Search, Link2, Loader2, ThumbsDown, Volume2, VolumeX, Trash2, AlertTriangle, Music, ListPlus, ExternalLink, Video, Image as ImageIcon, Rewind, FastForward } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { Button } from '@/components/ui/button';
import { Switch, Badge } from '@/components/ui/switch';
import { cn, formatDuration } from '@/lib/utils';
import type { BotSearchResponse, BotState, SearchResultItem } from '@/types/models';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytScriptPromise: Promise<any> | null = null;
export function loadYouTubeIframeAPI(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytScriptPromise) return ytScriptPromise;
  ytScriptPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    const timer = window.setTimeout(() => reject(new Error('YouTube IFrame API timed out. Check network/firewall.')), 12_000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timer); prev?.(); resolve(window.YT); };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => { clearTimeout(timer); ytScriptPromise = null; reject(new Error('Could not load YouTube IFrame API.')); };
      document.head.appendChild(script);
    }
  });
  return ytScriptPromise;
}

const GENRE_CHIPS = [
  { label: 'Chill', q: 'chill acoustic' },
  { label: 'Electronic', q: 'electronic' },
  { label: 'Pop', q: 'pop' },
  { label: 'Rock', q: 'rock' },
  { label: 'Soul / Jazz', q: 'soul jazz' },
  { label: 'Synthwave', q: 'synthwave' },
];

export function WatchTab() {
  const activeRoomId = useStore((s) => s.activeRoomId);
  const rooms = useStore((s) => s.rooms);
  const speakingSelf = useStore((s) => s.speakingSelf);
  const liveKitConnected = useStore((s) => s.liveKitConnected);
  const botState = useStore((s) => s.botByRoom[activeRoomId || '']);
  const showToast = useStore((s) => s.showToast);
  const watchVolume = useStore((s) => s.watchVolume);
  const setWatchVolume = useStore((s) => s.setWatchVolume);
  const watchMuted = useStore((s) => s.watchMuted);
  const setWatchMuted = useStore((s) => s.setWatchMuted);

  const activeRoom = rooms.find((r) => r.id === activeRoomId);
  const parentRoom = activeRoom?.parentId ? rooms.find((r) => r.id === activeRoom.parentId) : activeRoom;
  const current = botState?.currentItem || null;
  const anySpeaking = speakingSelf || Boolean(activeRoom?.participants.some((p) => p.speaking) || rooms.filter((r) => r.parentId === activeRoom?.id).some((m) => m.participants.some((p) => p.speaking)));

  // Video player is OFF BY DEFAULT for extreme low-bandwidth users.
  const [videoPlayerOn, setVideoPlayerOn] = useState(() => localStorage.getItem('nebula.videoPlayerOn') === '1');
  const [showArt, setShowArt] = useState(true);

  const ytHostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const [ytReady, setYtReady] = useState(false);
  const [ytLoadError, setYtLoadError] = useState<string | null>(null);
  const [embedError, setEmbedError] = useState<string | null>(null);
  const programmaticUntil = useRef(0);
  const lastSeekAt = useRef(0);
  const receivedAt = useRef(Date.now());
  useEffect(() => { receivedAt.current = Date.now(); }, [botState]);

  const [localAudioMonitor, setLocalAudioMonitor] = useState(() => !useStore.getState().liveKitConnected);
  const localAudioRef = useRef<HTMLAudioElement>(null);

  const toggleVideoPlayer = (on: boolean) => {
    setVideoPlayerOn(on);
    localStorage.setItem('nebula.videoPlayerOn', on ? '1' : '0');
  };

  useEffect(() => {
    if (liveKitConnected) setLocalAudioMonitor(false);
  }, [liveKitConnected]);

  const [query, setQuery] = useState('');
  const [pasteUrl, setPasteUrl] = useState('');
  const [pasteKind, setPasteKind] = useState<'audio' | 'video'>('audio');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<BotSearchResponse | null>(null);
  const [searchRan, setSearchRan] = useState(false);
  const [adding, setAdding] = useState(false);
  const searchCache = useRef(new Map<string, BotSearchResponse>());

  const applyBotState = (st: BotState) => {
    useStore.setState((s) => ({ botByRoom: { ...s.botByRoom, [st.roomId]: st } }));
  };

  const callBot = useCallback(async (action: 'play' | 'pause' | 'seek' | 'next' | 'remove' | 'clear' | 'play_item', opts?: { positionMs?: number; itemId?: string }) => {
    if (!activeRoomId) return;
    try {
      const st = await getClient().botControl(activeRoomId, action, opts);
      applyBotState(st);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Bot command failed', 'error');
    }
  }, [activeRoomId, showToast]);

  // Mount official YouTube IFrame ONLY when user explicitly enables the video player.
  useEffect(() => {
    if (!videoPlayerOn || current?.sourceType !== 'youtube' || !activeRoomId) {
      if (playerRef.current) {
        try { playerRef.current.destroy(); } catch { /* ignore */ }
        playerRef.current = null;
      }
      setYtReady(false);
      return;
    }

    let cancelled = false;
    let player: any = null;
    setEmbedError(null);
    setYtLoadError(null);
    setYtReady(false);

    loadYouTubeIframeAPI().then((YT) => {
      if (cancelled || !ytHostRef.current) return;
      ytHostRef.current.innerHTML = '';
      const mount = document.createElement('div');
      ytHostRef.current.appendChild(mount);
      const originParam = window.location.origin.startsWith('http') ? window.location.origin : undefined;
      player = new YT.Player(mount, {
        width: '100%',
        height: '200',
        videoId: current.sourceId,
        playerVars: { autoplay: botState?.isPlaying ? 1 : 0, playsinline: 1, rel: 0, modestbranding: 1, controls: 1, ...(originParam ? { origin: originParam } : {}) },
        events: {
          onReady: (ev: any) => {
            if (cancelled) return;
            setYtReady(true);
            const targetSec = (botState?.positionMs || 0) / 1000;
            if (targetSec > 2) { programmaticUntil.current = Date.now() + 1500; ev.target.seekTo(targetSec, true); }
            if (botState?.isPlaying) { programmaticUntil.current = Date.now() + 1500; ev.target.playVideo(); } else ev.target.pauseVideo();
          },
          onStateChange: (ev: any) => {
            if (cancelled || Date.now() < programmaticUntil.current || !activeRoomId) return;
            if (ev.data === 2) void callBot('pause');
            else if (ev.data === 1) void callBot('play');
          },
          onError: (ev: any) => {
            if (cancelled) return;
            const code = ev?.data;
            if ([100, 101, 150, 153].includes(code)) {
              setEmbedError(code === 150 || code === 101 ? "This video cannot be embedded by its owner." : 'This video is unavailable or has been removed.');
            } else setEmbedError('YouTube player reported an error loading this video.');
          },
        },
      });
      playerRef.current = player;
    }).catch((err) => {
      if (!cancelled) setYtLoadError(err instanceof Error ? err.message : 'Failed to initialize YouTube player');
    });

    return () => {
      cancelled = true;
      if (playerRef.current) { try { playerRef.current.destroy(); } catch { /* ignore */ } playerRef.current = null; }
      setYtReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoPlayerOn, current?.sourceType, current?.sourceId, activeRoomId]);

  useEffect(() => {
    if (!videoPlayerOn || !playerRef.current || !ytReady || current?.sourceType !== 'youtube') return;
    const sync = () => {
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== 'function') return;
      try {
        const state = p.getPlayerState?.();
        const expectedMs = (botState?.positionMs || 0) + (botState?.isPlaying ? Date.now() - receivedAt.current : 0);
        if (botState?.isPlaying && state !== 1 && state !== 3) { programmaticUntil.current = Date.now() + 1200; p.playVideo(); }
        else if (!botState?.isPlaying && state === 1) { programmaticUntil.current = Date.now() + 1200; p.pauseVideo(); }
        if (Math.abs(p.getCurrentTime() * 1000 - expectedMs) > 2000 && Date.now() - lastSeekAt.current > 2200) {
          lastSeekAt.current = Date.now();
          programmaticUntil.current = Date.now() + 1000;
          p.seekTo(Math.max(0, expectedMs / 1000), true);
        }
      } catch { /* transitioning */ }
    };
    const id = window.setInterval(sync, 2000);
    return () => clearInterval(id);
  }, [botState, ytReady, current?.sourceType, videoPlayerOn]);

  // Apply per-user volume & speech ducking to the optional YouTube video preview.
  useEffect(() => {
    if (videoPlayerOn && playerRef.current && ytReady && typeof playerRef.current.setVolume === 'function') {
      const target = watchMuted ? 0 : Math.round(watchVolume * 100 * (anySpeaking ? 0.28 : 1));
      try { playerRef.current.setVolume(target); } catch { /* ignore */ }
    }
  }, [videoPlayerOn, watchVolume, watchMuted, anySpeaking, ytReady]);

  // Local audio-only playback for direct media streams (zero video bytes).
  useEffect(() => {
    const el = localAudioRef.current;
    if (!el) return;
    const active = !videoPlayerOn && current?.sourceType === 'media' && (!liveKitConnected || localAudioMonitor);
    if (!active) { el.pause(); return; }
    const expectedSec = ((botState?.positionMs || 0) + (botState?.isPlaying ? Date.now() - receivedAt.current : 0)) / 1000;
    try { if (Number.isFinite(expectedSec) && Math.abs(el.currentTime - expectedSec) > 2.5) el.currentTime = expectedSec; } catch { /* ignore */ }
    el.volume = Math.max(0, Math.min(1, watchMuted ? 0 : watchVolume * (anySpeaking ? 0.28 : 1)));
    if (botState?.isPlaying) void el.play().catch(() => {}); else el.pause();
  }, [botState, videoPlayerOn, current?.sourceType, current?.sourceId, localAudioMonitor, liveKitConnected, watchVolume, watchMuted, anySpeaking]);

  useEffect(() => {
    if (!activeRoomId) return;
    const id = window.setInterval(async () => {
      try { applyBotState(await getClient().getBotState(activeRoomId)); } catch { /* ignore */ }
    }, 20_000);
    return () => clearInterval(id);
  }, [activeRoomId]);

  useEffect(() => () => {
    try { playerRef.current?.destroy(); } catch { /* ignore */ }
    playerRef.current = null;
  }, []);

  const performSearch = async (qRaw: string) => {
    const q = qRaw.trim();
    if (q.length < 2) { showToast('Enter at least 2 characters to search music.', 'info'); return; }
    const key = q.toLowerCase();
    const cached = searchCache.current.get(key);
    if (cached) { setSearchResult(cached); setSearchRan(true); return; }
    setSearching(true);
    setSearchRan(true);
    try {
      const res = await getClient().searchYouTube(q, { music: true });
      searchCache.current.set(key, res);
      setSearchResult(res);
    } catch (err) {
      setSearchResult({ state: 'unavailable', items: [], message: err instanceof Error ? err.message : 'Search failed.' });
    } finally {
      setSearching(false);
    }
  };

  const onAddUrl = async (url: string, kind: 'audio' | 'video' = 'audio'): Promise<BotState | null> => {
    if (!activeRoomId) return null;
    setAdding(true);
    try {
      const st = await getClient().addBotItem(activeRoomId, url, kind);
      applyBotState(st);
      return st;
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not add to queue.', 'error');
      return null;
    } finally {
      setAdding(false);
    }
  };

  const onPlayNow = async (item: SearchResultItem) => {
    if (!activeRoomId) return;
    try {
      const latest = await getClient().getBotState(activeRoomId);
      if (latest.currentItem?.sourceId === item.id) {
        if (!latest.isPlaying) await callBot('play');
        showToast('Already playing', 'info');
        return;
      }
      const alreadyQueued = latest.queue.find((q) => q.sourceId === item.id);
      if (alreadyQueued) {
        await callBot('play_item', { itemId: alreadyQueued.id });
      } else {
        const st = await onAddUrl(`https://www.youtube.com/watch?v=${item.id}`, 'video');
        if (!st) return;
        const found = st.queue.find((q) => q.sourceId === item.id);
        if (found) await callBot('play_item', { itemId: found.id });
        else if (!st.isPlaying) await callBot('play');
      }
      showToast('Playing now', 'success');
    } catch {
      showToast('Could not play that track.', 'error');
    }
  };

  const onVoteSkip = async () => {
    if (!activeRoomId) return;
    applyBotState(await getClient().voteSkip(activeRoomId));
  };

  const [seekValue, setSeekValue] = useState<number | null>(null);
  const liveExpectedMs = (botState?.positionMs || 0) + (botState?.isPlaying ? Date.now() - receivedAt.current : 0);
  const displayPos = seekValue ?? liveExpectedMs;
  

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Music className="h-4 w-4 text-accent" />
          <h3 className="text-sm font-semibold text-ink">Music</h3>
        </div>
        <Badge tone={videoPlayerOn ? 'guest' : 'neutral'}>{videoPlayerOn ? 'Video on' : 'Audio only'}</Badge>
      </div>

      <div className="shrink-0 space-y-2 border-b border-white/10 px-3 py-2.5">
        <label className="flex items-center justify-between gap-2 rounded-control border border-border bg-raised/50 px-3 py-2">
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-xs font-medium text-ink"><Video className="h-3.5 w-3.5 text-accent" /> Video player</span>
            <span className="block text-[10px] text-muted">Off by default. Uses much less data.</span>
          </span>
          <Switch checked={videoPlayerOn} onCheckedChange={toggleVideoPlayer} aria-label="Enable video player" data-testid="video-player-switch" />
        </label>
        <div className="flex items-center justify-between px-1 text-[10px] text-muted">
          <button onClick={() => setShowArt(!showArt)} className={cn('flex items-center gap-1 hover:text-accent', showArt && 'text-ink')} title="Toggle cover art thumbnails">
            <ImageIcon className="h-3 w-3" /> Cover art
          </button>
          <span>{activeRoom ? `${parentRoom && parentRoom.id !== activeRoom.id ? `${parentRoom.name} / ` : ''}${activeRoom.name}` : ''}</span>
        </div>
      </div>

      <div className="shrink-0 px-3 pt-2.5">
        {videoPlayerOn ? (
          current?.sourceType === 'youtube' ? (
            <div className="overflow-hidden rounded-control border border-white/10 bg-black/50">
              <div ref={ytHostRef} className="h-[200px] min-h-[200px] w-full [&_iframe]:h-[200px] [&_iframe]:w-full" data-testid="youtube-player-host" />
              {(embedError || ytLoadError) && (
                <div className="flex items-start gap-2 border-t border-danger/25 bg-danger/10 p-2.5 text-xs text-danger">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div className="min-w-0 flex-1"><p>{embedError || ytLoadError}</p><button onClick={() => void callBot('next')} className="mt-1 font-semibold underline">Skip to next</button></div>
                </div>
              )}
            </div>
          ) : current?.sourceType === 'media' ? (
            <div className="flex min-h-[120px] flex-col items-center justify-center rounded-control border border-white/10 bg-raised/40 p-4 text-center">
              <Music className="mb-2 h-6 w-6 text-accent" />
              <p className="line-clamp-2 text-xs font-semibold text-ink">{current.title}</p>
              <p className="mt-1 text-[11px] text-muted">Direct audio stream.</p>
            </div>
          ) : (
            <div className="flex h-[200px] flex-col items-center justify-center rounded-control border border-white/10 bg-raised/30 px-4 text-center text-muted">
              <Video className="mb-2 h-6 w-6 text-accent/40" />
              <p className="text-xs text-ink">Video preview on. The queue is empty.</p>
            </div>
          )
        ) : (
          <div className="rounded-control border border-white/10 bg-raised/45 p-3" data-testid="music-mode-card">
            <audio ref={localAudioRef} preload="metadata" className="hidden" />

            {current ? (
              <div className="flex items-center gap-2.5">
                <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-accent/10 text-accent">
                  {showArt && current.thumbnailUrl ? <img src={current.thumbnailUrl} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Music className="h-6 w-6" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-xs font-semibold leading-snug text-ink" title={current.title}>{current.title}</p>
                  <p className="mt-0.5 text-[10px] text-muted">{current.sourceType === 'youtube' ? 'YouTube' : 'Audio stream'} · added by {current.addedByName}</p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 text-muted">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/5 text-accent/50"><Music className="h-5 w-5" /></span>
                <div><p className="text-xs font-medium text-ink">Queue is empty</p><p className="text-[11px]">Search music below to queue tracks.</p></div>
              </div>
            )}

            {current && (
              <>
                {current.durationSeconds ? (
                  <div className="mt-2.5">
                    <input
                      type="range" min={0} max={current.durationSeconds * 1000} step={1000} value={Math.min(displayPos, current.durationSeconds * 1000)}
                      onChange={(e) => setSeekValue(Number(e.target.value))}
                      onPointerUp={() => { if (seekValue !== null) void callBot('seek', { positionMs: seekValue }); setSeekValue(null); }}
                      onKeyUp={() => { if (seekValue !== null) void callBot('seek', { positionMs: seekValue }); setSeekValue(null); }}
                      className="h-1.5 w-full cursor-pointer" aria-label="Playback position"
                    />
                    <div className="flex justify-between text-[10px] text-muted">
                      <span>{formatDuration(displayPos)} / {formatDuration(current.durationSeconds * 1000)}</span>
                      <span>{botState?.isPlaying ? 'Playing' : 'Paused'}</span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2.5 flex items-center justify-between text-[10px] text-muted">
                    <span>{formatDuration(displayPos)}</span>
                    <span className="flex items-center gap-1">
                      <button onClick={() => void callBot('seek', { positionMs: Math.max(0, liveExpectedMs - 15_000) })} className="flex h-8 w-8 items-center justify-center rounded hover:bg-white/10 hover:text-ink" title="Back 15 seconds" aria-label="Back 15 seconds"><Rewind className="h-3 w-3" /></button>
                      <button onClick={() => void callBot('seek', { positionMs: liveExpectedMs + 15_000 })} className="flex h-8 w-8 items-center justify-center rounded hover:bg-white/10 hover:text-ink" title="Forward 15 seconds" aria-label="Forward 15 seconds"><FastForward className="h-3 w-3" /></button>
                    </span>
                  </div>
                )}

                <div className="mt-1.5 flex items-center gap-1.5">
                  <Button size="sm" variant="secondary" className="flex-1 px-2" onClick={() => void callBot(botState?.isPlaying ? 'pause' : 'play')}>
                    {botState?.isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {botState?.isPlaying ? 'Pause' : 'Play'}
                  </Button>
                  <Button size="sm" variant="outline" className="px-2" onClick={() => void callBot('next')} title="Next track"><SkipForward className="h-3.5 w-3.5" /></Button>
                  <Button size="sm" variant="outline" className="px-2" onClick={onVoteSkip} title={`Majority vote skip (${botState?.skipVotes || 0}/${botState?.skipNeeded || 1})`}>
                    <ThumbsDown className="h-3 w-3" /> {botState?.skipVotes || 0}/{botState?.skipNeeded || 1}
                  </Button>
                </div>
              </>
            )}

            {current?.sourceType === 'youtube' && (
              <div className="mt-2.5 rounded-lg border border-white/[0.07] bg-bg/50 p-2 text-[10px] leading-relaxed text-muted">
                <p>No video is downloaded here. Music plays through the bot in voice chat. Or open it on YouTube directly.</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <a href={`https://www.youtube.com/watch?v=${current.sourceId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                    <ExternalLink className="h-3 w-3" /> Open on YouTube
                  </a>
                  <button onClick={() => toggleVideoPlayer(true)} className="ml-auto text-muted underline hover:text-ink">Show video</button>
                </div>
              </div>
            )}

            {current?.sourceType === 'media' && (
              <label className="mt-2 flex items-center gap-2 text-[10px] text-muted cursor-pointer">
                <input type="checkbox" checked={localAudioMonitor} onChange={(e) => setLocalAudioMonitor(e.target.checked)} className="accent-[#B6F23A]" />
                Play audio on my device
              </label>
            )}
          </div>
        )}

        <div className="mt-2 flex items-center gap-2 rounded-lg bg-white/[0.03] px-2.5 py-1.5">
          <button onClick={() => setWatchMuted(!watchMuted)} className="text-muted hover:text-accent" aria-label="Mute bot locally">{watchMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}</button>
          <input type="range" min={0} max={1} step={0.05} value={watchVolume} onChange={(e) => setWatchVolume(Number(e.target.value))} className="h-1 flex-1 cursor-pointer" aria-label="Bot volume (only for you)" />
          <span className="w-20 text-right text-[10px] text-muted">{anySpeaking && !watchMuted ? 'Ducking · speech' : `${Math.round(watchVolume * 100)}% · yours`}</span>
        </div>
      </div>

      <div className="mt-2.5 border-t border-white/10 px-3 pt-2.5">
        <form onSubmit={(e) => { e.preventDefault(); void performSearch(query); }}>
          <label className="relative block">
            <span className="sr-only">Search YouTube for music</span>
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search songs or artists" className="h-10 w-full rounded-control border border-border bg-bg/80 pl-8 pr-8 text-xs text-ink placeholder:text-muted/60 focus:border-accent/50 focus:outline-none" />
            {searching && <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-accent" />}
          </label>
        </form>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {GENRE_CHIPS.map((chip) => (
            <button key={chip.label} type="button" onClick={() => { setQuery(chip.q); void performSearch(chip.q); }} className="min-h-[28px] rounded-full border border-white/10 bg-white/[0.03] px-2.5 text-[10px] text-muted hover:border-accent/40 hover:text-accent">
              {chip.label}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[10px] text-muted/80">Results are filtered to music and cached.</p>

        {searchRan && searchResult && (
          <div className="mt-2">
            {searchResult.state === 'quota_exceeded' && (
              <div className="rounded-lg border border-amber-400/25 bg-amber-400/10 p-2.5 text-xs text-amber-200">
                <p className="font-semibold">Daily search limit reached</p>
                <p className="mt-0.5 text-[11px] text-amber-100/80">Paste a YouTube link below instead.</p>
              </div>
            )}
            {searchResult.state === 'not_configured' && (
              <div className="rounded-lg border border-sky-400/20 bg-sky-400/10 p-2.5 text-xs text-sky-200">Search is off on this server. Add YOUTUBE_API_KEY to server settings, or paste a link below.</div>
            )}
            {searchResult.state === 'unavailable' && <div className="rounded-lg border border-white/10 bg-raised p-2.5 text-xs text-muted">{searchResult.message || 'Search unavailable.'}</div>}
            {searchResult.state === 'ok' && searchResult.items.length === 0 && !searching && <p className="rounded-lg bg-white/[0.03] p-3 text-center text-xs text-muted">No music found for "{query}".</p>}
            {searchResult.items.length > 0 && (
              <ul className="max-h-60 divide-y divide-white/[0.06] overflow-y-auto rounded-lg border border-white/[0.08]" data-testid="music-results">
                {searchResult.items.map((item) => (
                  <li key={item.id} className="p-2.5">
                    <div className="flex items-start gap-2">
                      {showArt ? <img src={item.thumbnailUrl} alt="" className="h-11 w-11 shrink-0 rounded-md bg-black object-cover" loading="lazy" /> : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-accent/10 text-accent"><Music className="h-4 w-4" /></span>}
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-[11px] font-medium leading-tight text-ink" title={item.title}>{item.title}</p>
                        <p className="mt-0.5 truncate text-[10px] text-muted">{item.channel}{item.durationSeconds ? ` · ${formatDuration(item.durationSeconds * 1000)}` : ''}</p>
                      </div>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <button onClick={() => void onPlayNow(item)} disabled={adding} className="flex h-8 flex-1 items-center justify-center gap-1 rounded-md bg-accent/15 text-[11px] font-medium text-accent hover:bg-accent/25 disabled:opacity-40">
                        <Play className="h-3 w-3" /> Play now
                      </button>
                      <button onClick={() => void onAddUrl(`https://www.youtube.com/watch?v=${item.id}`)} disabled={adding} className="flex h-8 items-center gap-1 rounded-md border border-white/10 px-2.5 text-[11px] text-muted hover:text-ink disabled:opacity-40" title="Add to shared queue">
                        <ListPlus className="h-3 w-3" /> Queue
                      </button>
                      <a href={`https://www.youtube.com/watch?v=${item.id}`} target="_blank" rel="noopener noreferrer" className="flex h-8 w-8 items-center justify-center rounded-md text-muted hover:text-accent" title="Open on YouTube (external)" aria-label="Open on YouTube">
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <form onSubmit={(e) => { e.preventDefault(); if (pasteUrl.trim()) { void onAddUrl(pasteUrl.trim(), pasteKind); setPasteUrl(''); } }} className="mt-2.5">
          <div className="flex items-center gap-1.5">
            <input value={pasteUrl} onChange={(e) => setPasteUrl(e.target.value)} placeholder="Paste a YouTube or stream link" className="h-10 min-w-0 flex-1 rounded-control border border-border bg-bg/80 px-2.5 text-xs text-ink placeholder:text-muted/60 focus:border-accent/50 focus:outline-none" />
            <Button type="submit" size="sm" className="h-10 px-3" disabled={adding || !pasteUrl.trim() || !activeRoomId}><Link2 className="h-3.5 w-3.5" /></Button>
          </div>
          {pasteUrl && !pasteUrl.includes('youtu') && (
            <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted">
              <span>Direct stream:</span>
              <select value={pasteKind} onChange={(e) => setPasteKind(e.target.value as 'audio' | 'video')} className="rounded bg-raised px-2 py-1 text-xs text-ink border border-border">
                <option value="audio">Audio stream (lowest data)</option>
                <option value="video">Video stream</option>
              </select>
            </div>
          )}
        </form>
      </div>

      <div className="mt-3 flex-1 border-t border-white/10 px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-ink">Shared queue {botState?.queue.length ? `(${botState.queue.length})` : ''}</span>
          {botState?.queue.length ? <button onClick={() => void callBot('clear')} className="text-[10px] text-muted hover:text-danger">Clear</button> : null}
        </div>
        {!botState?.queue.length ? (
          <p className="py-4 text-center text-[11px] text-muted">{current ? 'Nothing queued next.' : 'No tracks in queue.'}</p>
        ) : (
          <ol className="mt-2 space-y-1.5">
            {botState.queue.map((item, idx) => (
              <li key={item.id} className="group flex items-center gap-1.5 rounded-lg border border-white/8 bg-raised/40 p-1.5">
                <span className="w-4 text-center text-[10px] text-muted">{idx + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-ink" title={item.title}>{item.title}</p>
                  <p className="text-[10px] text-muted">Added by {item.addedByName}</p>
                </div>
                <button onClick={() => void callBot('play_item', { itemId: item.id })} className="flex h-9 w-9 shrink-0 items-center justify-center rounded text-accent hover:bg-accent/15" aria-label={`Play ${item.title} now`} title="Play now">
                  <Play className="h-3.5 w-3.5" />
                </button>
                <button onClick={() => void callBot('remove', { itemId: item.id })} className="flex h-9 w-9 shrink-0 items-center justify-center rounded text-muted hover:bg-danger/10 hover:text-danger" aria-label={`Remove ${item.title}`} title="Remove from queue">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
