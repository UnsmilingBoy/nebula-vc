import { useRef, useState, useEffect } from 'react';
import { Play, Pause, SkipForward, Search, Link2, Loader2, ThumbsDown, Volume2, VolumeX, Trash2, Music, ListPlus, ExternalLink, Radio, Rewind, FastForward, Repeat, Repeat1, Shuffle, Download, ArrowUpToLine, GripHorizontal } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/switch';
import { formatDuration, cn } from '@/lib/utils';
import { resumeMusicAudio, retryMusicAudio } from '@/components/music/PersistentPlayer';
import type { BotSearchResponse, BotState, SearchResultItem } from '@/types/models';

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
  const botState = useStore((s) => (s.activeRoomId ? s.botByRoom[s.activeRoomId] : undefined));
  const showToast = useStore((s) => s.showToast);
  const watchVolume = useStore((s) => s.watchVolume);
  const setWatchVolume = useStore((s) => s.setWatchVolume);
  const watchMuted = useStore((s) => s.watchMuted);
  const setWatchMuted = useStore((s) => s.setWatchMuted);
  const audioLoading = useStore((s) => s.musicAudioLoading);
  const audioError = useStore((s) => s.musicAudioError);
  const needsTap = useStore((s) => s.musicNeedsTap);
  const mp3Status = useStore((s) => s.mp3Status);
  const musicThumbnails = useStore((s) => s.musicThumbnails);
  const controlMusic = useStore((s) => s.controlMusic);

  const current = botState?.currentItem || null;

  const [query, setQuery] = useState('');
  const [pasteUrl, setPasteUrl] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<BotSearchResponse | null>(null);
  const [searchRan, setSearchRan] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [seekValue, setSeekValue] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const receivedAt = useRef(Date.now());
  const searchCache = useRef(new Map<string, BotSearchResponse>());

  useEffect(() => { receivedAt.current = Date.now(); }, [botState]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const applyBotState = (st: BotState) => {
    useStore.setState((s) => ({ botByRoom: { ...s.botByRoom, [st.roomId]: st } }));
  };

  const performSearch = async (qRaw: string) => {
    const q = qRaw.trim();
    if (q.length < 2) { showToast('Type at least 2 characters.', 'info'); return; }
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

  const onAddUrl = async (url: string, playNext = false, playNow = false): Promise<BotState | null> => {
    if (!activeRoomId) { showToast('Join a planet or moon to play music there.', 'info'); return null; }
    setAdding(url);
    try {
      const st = await getClient().addBotItem(activeRoomId, url, 'audio', playNext ? { playNext: true } : undefined);
      applyBotState(st);
      if (playNow && st.currentItem?.sourceId !== ExtractIdFromUrl(url)) {
        // If another track was already playing, switch straight to the newly added item.
        const found = st.queue.find((q) => q.sourceId === ExtractIdFromUrl(url));
        if (found) {
          const next = await getClient().botControl(activeRoomId, 'play_item', { itemId: found.id });
          applyBotState(next);
          return next;
        }
      }
      return st;
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not add track to queue.', 'error');
      return null;
    } finally {
      setAdding(null);
    }
  };

  const onPlayNow = async (item: SearchResultItem) => {
    if (!activeRoomId) { showToast('Join a planet or moon to play music there.', 'info'); return; }
    setAdding(item.id);
    try {
      const latest = await getClient().getBotState(activeRoomId);
      if (latest.currentItem?.sourceId === item.id) {
        if (!latest.isPlaying) await controlMusic('play');
        showToast('Already playing', 'info');
        return;
      }
      const alreadyQueued = latest.queue.find((q) => q.sourceId === item.id);
      if (alreadyQueued) {
        await controlMusic('play_item', { itemId: alreadyQueued.id });
      } else {
        const st = await getClient().addBotItem(activeRoomId, `https://www.youtube.com/watch?v=${item.id}`, 'audio', { playNext: !latest.currentItem });
        applyBotState(st);
        if (st.currentItem?.sourceId !== item.id) {
          const found = st.queue.find((q) => q.sourceId === item.id);
          if (found) {
            const next = await getClient().botControl(activeRoomId, 'play_item', { itemId: found.id });
            applyBotState(next);
          }
        }
      }
      showToast('Converting and playing now', 'success');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not play that track.', 'error');
    } finally {
      setAdding(null);
    }
  };

  const onQueueItem = async (item: SearchResultItem, playNext: boolean) => {
    await onAddUrl(`https://www.youtube.com/watch?v=${item.id}`, playNext, false);
    showToast(playNext ? 'Added to play next' : 'Added to queue', 'success');
  };

  const onVoteSkip = async () => {
    if (!activeRoomId) return;
    applyBotState(await getClient().voteSkip(activeRoomId));
  };

  const onDownload = async () => {
    if (!activeRoomId || !current) return;
    try {
      const res = await getClient().getBotAudioUrl(activeRoomId, current.id, false);
      const url = `${res.url}${res.url.includes('?') ? '&' : '?'}download=1`;
      window.open(url, '_blank', 'noopener');
    } catch {
      showToast('MP3 download link is not ready yet.', 'info');
    }
  };

  const liveExpectedMs = (botState?.positionMs || 0) + (botState?.isPlaying ? Math.max(0, nowTick - receivedAt.current) : 0);
  const displayPos = Math.max(0, seekValue ?? liveExpectedMs);
  const durationMs = (current?.durationSeconds || 0) * 1000;
  const repeatMode = botState?.repeatMode || 'off';
  const shuffleOn = Boolean(botState?.shuffle);
  const isConverting = Boolean(current?.sourceType === 'youtube' && !audioError && (mp3Status?.state === 'converting' || mp3Status?.state === 'queued' || audioLoading));
  const mp3Error = audioError || (mp3Status?.state === 'error' ? mp3Status.message || 'Could not convert this video to MP3.' : null);

  return (
    <div className="flex h-full flex-col overflow-y-auto" data-testid="mp3-music-panel">
      <div className="flex shrink-0 items-center justify-between border-b border-white/[0.07] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Music className="h-4 w-4 text-accent" />
          <h3 className="text-sm font-semibold text-ink">Music</h3>
        </div>
        <Badge tone="accent">MP3 only</Badge>
      </div>

      <div className="shrink-0 px-3 pt-2.5">
        <div className="rounded-control border border-white/[0.07] bg-raised/40 p-3" data-testid="music-mode-card">
          {current ? (
            <div className="flex items-center gap-2.5">
              <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-accent/10 text-accent">
                {current.thumbnailUrl && musicThumbnails ? <img src={current.thumbnailUrl} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Music className="h-5 w-5" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-xs font-semibold leading-snug text-ink" title={current.title}>{current.title}</p>
                <p className="mt-0.5 truncate text-[10px] text-muted">Added by {current.addedByName} · MP3</p>
              </div>
              {isConverting && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" />}
            </div>
          ) : (
            <div className="flex items-center gap-2.5 text-muted">
              <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-white/[0.04] text-accent/50"><Music className="h-5 w-5" /></span>
              <div><p className="text-xs font-medium text-ink">Nothing playing</p><p className="text-[11px]">Search YouTube music below or paste a link.</p></div>
            </div>
          )}

          {current && (
            <>
              {durationMs ? (
                <div className="mt-3">
                  <input
                    type="range" min={0} max={durationMs} step={1000}
                    value={Math.min(displayPos, durationMs)}
                    onChange={(e) => setSeekValue(Number(e.target.value))}
                    onPointerUp={() => { if (seekValue !== null) void controlMusic('seek', { positionMs: seekValue }); setSeekValue(null); }}
                    onKeyUp={() => { if (seekValue !== null) void controlMusic('seek', { positionMs: seekValue }); setSeekValue(null); }}
                    className="h-1.5 w-full cursor-pointer" aria-label="Playback position"
                  />
                  <div className="flex justify-between text-[10px] text-muted">
                    <span>{formatDuration(displayPos)} / {formatDuration(durationMs)}</span>
                    <span>{isConverting ? 'Converting...' : botState?.isPlaying ? 'Playing MP3' : 'Paused'}</span>
                  </div>
                </div>
              ) : (
                <div className="mt-2.5 flex items-center justify-between text-[10px] text-muted">
                  <span>{formatDuration(displayPos)}</span>
                  <span className="flex items-center gap-1">
                    <button onClick={() => void controlMusic('seek', { positionMs: Math.max(0, displayPos - 15_000) })} className="flex h-8 w-8 items-center justify-center rounded hover:bg-white/[0.06] hover:text-ink" title="Back 15 seconds" aria-label="Back 15 seconds"><Rewind className="h-3 w-3" /></button>
                    <button onClick={() => void controlMusic('seek', { positionMs: displayPos + 15_000 })} className="flex h-8 w-8 items-center justify-center rounded hover:bg-white/[0.06] hover:text-ink" title="Forward 15 seconds" aria-label="Forward 15 seconds"><FastForward className="h-3 w-3" /></button>
                  </span>
                </div>
              )}

              {isConverting && (
                <div className="mt-2 flex items-center gap-2 rounded-lg bg-accent/10 px-2.5 py-1.5 text-[11px] text-accent" data-testid="mp3-converting-banner">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Converting YouTube video to MP3 on server...</span>
                </div>
              )}

              <div className="mt-2.5 flex items-center gap-1.5">
                <Button size="sm" variant="secondary" className="flex-1 px-2" onClick={() => void controlMusic(botState?.isPlaying ? 'pause' : 'play')}>
                  {botState?.isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {botState?.isPlaying ? 'Pause' : 'Play'}
                </Button>
                <Button size="sm" variant="outline" className="px-2.5" onClick={() => void controlMusic('next')} title="Next track" aria-label="Next track"><SkipForward className="h-3.5 w-3.5" /></Button>
                <Button size="sm" variant="outline" className="px-2" onClick={onVoteSkip} title={`Vote to skip (${botState?.skipVotes || 0}/${botState?.skipNeeded || 1})`} aria-label="Vote to skip">
                  <ThumbsDown className="h-3 w-3" /> {botState?.skipVotes || 0}/{botState?.skipNeeded || 1}
                </Button>
              </div>

              <div className="mt-2 grid grid-cols-4 gap-1.5">
                <button
                  onClick={() => void controlMusic('repeat')}
                  className={cn('flex h-8 items-center justify-center gap-1 rounded-md border text-[10px] font-medium transition-colors', repeatMode !== 'off' ? 'border-accent/40 bg-accent/15 text-accent' : 'border-white/[0.06] bg-white/[0.02] text-muted hover:text-ink')}
                  title={`Repeat: ${repeatMode}`} aria-label={`Repeat mode ${repeatMode}`} data-testid="music-repeat-btn"
                >
                  {repeatMode === 'one' ? <Repeat1 className="h-3.5 w-3.5" /> : <Repeat className="h-3.5 w-3.5" />}
                  {repeatMode === 'off' ? 'Off' : repeatMode === 'all' ? 'All' : 'One'}
                </button>
                <button
                  onClick={() => void controlMusic('shuffle', { shuffle: !shuffleOn })}
                  className={cn('flex h-8 items-center justify-center gap-1 rounded-md border text-[10px] font-medium transition-colors', shuffleOn ? 'border-accent/40 bg-accent/15 text-accent' : 'border-white/[0.06] bg-white/[0.02] text-muted hover:text-ink')}
                  title="Shuffle queue" aria-label="Toggle shuffle" data-testid="music-shuffle-btn"
                >
                  <Shuffle className="h-3.5 w-3.5" /> {shuffleOn ? 'On' : 'Off'}
                </button>
                <button
                  onClick={() => void onDownload()}
                  className="flex h-8 items-center justify-center gap-1 rounded-md border border-white/[0.06] bg-white/[0.02] text-[10px] font-medium text-muted hover:border-accent/30 hover:text-accent"
                  title="Download MP3 file" aria-label="Download MP3" data-testid="music-download-btn"
                >
                  <Download className="h-3.5 w-3.5" /> MP3
                </button>
                <button
                  onClick={() => void controlMusic('seek', { positionMs: 0 })}
                  className="flex h-8 items-center justify-center rounded-md border border-white/[0.06] bg-white/[0.02] text-[10px] font-medium text-muted hover:text-ink"
                  title="Restart track from 0:00" aria-label="Restart track"
                >
                  0:00
                </button>
              </div>
            </>
          )}

          {needsTap && current && (
            <button onClick={() => void resumeMusicAudio()} className="mt-2.5 w-full rounded-lg bg-accent/15 px-3 py-2 text-xs font-medium text-accent hover:bg-accent/25">
              Tap to enable sound
            </button>
          )}
          {mp3Error && (
            <div className="mt-2.5 rounded-lg bg-danger/10 px-2.5 py-2 text-[11px] leading-relaxed text-danger" data-testid="music-error-box">
              <p>{mp3Error}</p>
              <div className="mt-1.5 flex items-center gap-3">
                <button onClick={() => retryMusicAudio(true)} className="font-semibold text-accent underline hover:no-underline">Retry MP3 conversion</button>
                <button onClick={() => void controlMusic('next')} className="font-medium text-ink/80 underline hover:text-ink">Skip track</button>
              </div>
            </div>
          )}
          {isConvertHint(current) && !mp3Error && (
            <p className="mt-2 text-[10px] leading-relaxed text-muted/80">Converted to MP3 on the server. No YouTube video player, captcha, or sign-in prompt.</p>
          )}
          {isConvertHint(current) && (
            <a href={`https://www.youtube.com/watch?v=${current!.sourceId}`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-[11px] text-accent hover:underline">
              <ExternalLink className="h-3 w-3" /> View on YouTube
            </a>
          )}
        </div>

        <div className="mt-2 flex items-center gap-2 rounded-lg bg-white/[0.03] px-2.5 py-1.5">
          <button onClick={() => setWatchMuted(!watchMuted)} className="text-muted hover:text-accent" title="Mute music" aria-label="Mute music">{watchMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}</button>
          <input type="range" min={0} max={1} step={0.05} value={watchVolume} onChange={(e) => setWatchVolume(Number(e.target.value))} className="h-1 flex-1 cursor-pointer" aria-label="Music volume" />
          <span className="w-10 text-right text-[10px] text-muted">{Math.round(watchVolume * 100)}%</span>
        </div>
      </div>

      <div className="mt-2.5 border-t border-white/[0.07] px-3 pt-2.5">
        <form onSubmit={(e) => { e.preventDefault(); void performSearch(query); }}>
          <label className="relative block">
            <span className="sr-only">Search YouTube music</span>
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search YouTube songs or artists" className="h-10 w-full rounded-control border border-border bg-bg/80 pl-8 pr-8 text-xs text-ink placeholder:text-muted/60 focus:border-accent/50 focus:outline-none" data-testid="music-search-input" />
            {searching && <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-accent" />}
          </label>
        </form>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {GENRE_CHIPS.map((chip) => (
            <button key={chip.label} type="button" onClick={() => { setQuery(chip.q); void performSearch(chip.q); }} className="min-h-[28px] rounded-full border border-white/[0.07] bg-white/[0.03] px-2.5 text-[10px] text-muted hover:border-accent/40 hover:text-accent">
              {chip.label}
            </button>
          ))}
        </div>

        {searchRan && searchResult && (
          <div className="mt-2">
            {searchResult.state === 'quota_exceeded' && (
              <div className="rounded-lg border border-amber-400/25 bg-amber-400/10 p-2.5 text-xs text-amber-200">
                <p className="font-semibold">Daily search limit reached</p>
                <p className="mt-0.5 text-[11px] text-amber-100/80">Paste a YouTube link below instead.</p>
              </div>
            )}
            {searchResult.state === 'not_configured' && (
              <div className="rounded-lg border border-white/[0.07] bg-raised/50 p-2.5 text-xs text-muted">Search isn&apos;t available right now. Paste a YouTube link below.</div>
            )}
            {searchResult.state === 'unavailable' && <div className="rounded-lg border border-white/[0.07] bg-raised p-2.5 text-xs text-muted">{searchResult.message || 'Search unavailable.'}</div>}
            {searchResult.state === 'ok' && searchResult.items.length === 0 && !searching && <p className="rounded-lg bg-white/[0.03] p-3 text-center text-xs text-muted">No music found for &quot;{query}&quot;.</p>}
            {searchResult.items.length > 0 && (
              <ul className="max-h-64 divide-y divide-white/[0.05] overflow-y-auto rounded-lg border border-white/[0.07]" data-testid="music-results">
                {searchResult.items.map((item) => (
                  <li key={item.id} className="p-2.5">
                    <div className="flex items-start gap-2">
                      {musicThumbnails && item.thumbnailUrl ? (
                        <img src={item.thumbnailUrl} alt="" className="h-11 w-11 shrink-0 rounded-md bg-black object-cover" loading="lazy" />
                      ) : (
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-accent/10 text-accent"><Music className="h-4 w-4" /></span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-[11px] font-medium leading-tight text-ink" title={item.title}>{item.title}</p>
                        <p className="mt-0.5 truncate text-[10px] text-muted">{item.channel}{item.durationSeconds ? ` · ${formatDuration(item.durationSeconds * 1000)}` : ''}</p>
                      </div>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <button onClick={() => void onPlayNow(item)} disabled={adding !== null} data-testid={`play-now-${item.id}`} className="flex h-8 flex-1 items-center justify-center gap-1 rounded-md bg-accent/15 text-[11px] font-medium text-accent hover:bg-accent/25 disabled:opacity-40">
                        {adding === item.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} Play now
                      </button>
                      <button onClick={() => void onQueueItem(item, true)} disabled={adding !== null} className="flex h-8 items-center gap-1 rounded-md border border-white/[0.07] px-2 text-[11px] text-muted hover:text-ink disabled:opacity-40" title="Play next after current track" aria-label="Play next">
                        <ArrowUpToLine className="h-3.5 w-3.5" /> Next
                      </button>
                      <button onClick={() => void onQueueItem(item, false)} disabled={adding !== null} className="flex h-8 items-center gap-1 rounded-md border border-white/[0.07] px-2 text-[11px] text-muted hover:text-ink disabled:opacity-40" title="Add to queue" aria-label="Add to queue">
                        <ListPlus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <form onSubmit={(e) => { e.preventDefault(); if (pasteUrl.trim()) { void onAddUrl(pasteUrl.trim(), false, true); setPasteUrl(''); } }} className="mt-2.5">
          <div className="flex items-center gap-1.5">
            <input value={pasteUrl} onChange={(e) => setPasteUrl(e.target.value)} placeholder="Paste a YouTube link or direct MP3 URL" className="h-10 min-w-0 flex-1 rounded-control border border-border bg-bg/80 px-2.5 text-xs text-ink placeholder:text-muted/60 focus:border-accent/50 focus:outline-none" aria-label="Paste music link" />
            <Button type="submit" size="sm" className="h-10 px-3" aria-label="Play or queue link" disabled={adding !== null || !pasteUrl.trim() || !activeRoomId}><Link2 className="h-3.5 w-3.5" /></Button>
          </div>
        </form>
      </div>

      <div className="mt-3 flex-1 border-t border-white/[0.07] px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-ink">Queue {botState?.queue.length ? `(${botState.queue.length})` : ''}</span>
          {botState?.queue.length ? <button onClick={() => void controlMusic('clear')} className="text-[10px] text-muted hover:text-danger">Clear</button> : null}
        </div>
        {!botState?.queue.length ? (
          <p className="py-4 text-center text-[11px] text-muted">{current ? 'Nothing queued next.' : 'No tracks in queue.'}</p>
        ) : (
          <ol className="mt-2 space-y-1.5">
            {botState.queue.map((item, idx) => (
              <li key={item.id} className="flex items-center gap-1 rounded-lg border border-white/[0.06] bg-raised/40 p-1.5">
                <span className="w-4 text-center text-[10px] text-muted">{idx + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-ink" title={item.title}>{item.title}</p>
                  <p className="text-[10px] text-muted">{item.sourceType === 'youtube' ? 'MP3' : 'Direct audio'} · {item.addedByName}{item.durationSeconds ? ` · ${formatDuration(item.durationSeconds * 1000)}` : ''}</p>
                </div>
                <button onClick={() => void controlMusic('play_item', { itemId: item.id })} className="flex h-9 w-8 shrink-0 items-center justify-center rounded text-accent hover:bg-accent/15" aria-label={`Play ${item.title} now`} title="Play now">
                  <Play className="h-3.5 w-3.5" />
                </button>
                <button onClick={() => void controlMusic('remove', { itemId: item.id })} className="flex h-9 w-8 shrink-0 items-center justify-center rounded text-muted hover:bg-danger/10 hover:text-danger" aria-label={`Remove ${item.title}`} title="Remove from queue">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="flex flex-col gap-1 px-3 pb-3 text-[10px] text-muted/70">
        <span className="flex items-center gap-1.5"><Radio className="h-3 w-3" /> Shared MP3 plays in sync for everyone in this room.</span>
        <span className="flex items-center gap-1.5"><GripHorizontal className="h-3 w-3" /> Drag the floating player anywhere on screen.</span>
      </div>
    </div>
  );
}

function ExtractIdFromUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtu.be')) return u.pathname.slice(1, 12);
    return u.searchParams.get('v') || '';
  } catch {
    return '';
  }
}

function isConvertHint(current: { sourceType: string } | null): boolean {
  return current?.sourceType === 'youtube';
}
