import { useRef, useState } from 'react';
import { Play, Pause, SkipForward, Search, Link2, Loader2, ThumbsDown, Trash2, Music, ListPlus, ExternalLink, Radio, Rewind, FastForward, Repeat, Repeat1, Shuffle, Download, ArrowUpToLine, PictureInPicture2, X } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { Button } from '@/components/ui/button';
import { Tip, TipLines } from '@/components/ui/tooltip';
import { formatDuration, cn } from '@/lib/utils';
import { resumeMusicAudio } from '@/components/music/PersistentPlayer';
import {
  useMusicPlayback, MusicSeekSlider, MusicVolumeControl, MusicErrorBox, MusicTapButton, downloadCurrentTrack,
} from '@/components/music/music-shared';
import { formatHotkey } from '@/services/hotkeys';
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
  const {
    activeRoomId, botState, current, zone, isPlaying,
    musicNeedsTap, isConverting, mp3Error, liveExpectedMs, durationMs,
    repeatMode, shuffleOn, musicThumbnails, showToast,
    togglePlay, next, cycleRepeat, toggleShuffle, seekTo,
  } = useMusicPlayback();
  const hotkeys = useStore((s) => s.hotkeys);
  const controlMusic = useStore((s) => s.controlMusic);
  const playerOpen = useStore((s) => s.playerOpen);
  const setPlayerOpen = useStore((s) => s.setPlayerOpen);
  const playPauseKey = formatHotkey(hotkeys.musicPlayPause);

  const [query, setQuery] = useState('');
  const [pasteUrl, setPasteUrl] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<BotSearchResponse | null>(null);
  const [searchRan, setSearchRan] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const searchCache = useRef(new Map<string, BotSearchResponse>());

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

  type TrackHints = { title?: string; durationSeconds?: number; thumbnailUrl?: string };

  const onAddUrl = async (url: string, playNext = false, playNow = false, hints?: TrackHints): Promise<BotState | null> => {
    if (!activeRoomId) { showToast('Join a planet or moon to play music there.', 'info'); return null; }
    setAdding(url);
    try {
      const st = await getClient().addBotItem(activeRoomId, url, 'audio', {
        ...(playNext ? { playNext: true } : {}),
        ...(hints?.title ? { title: hints.title } : {}),
        ...(hints?.durationSeconds ? { durationSeconds: hints.durationSeconds } : {}),
        ...(hints?.thumbnailUrl ? { thumbnailUrl: hints.thumbnailUrl } : {}),
      });
      applyBotState(st);
      if (playNow && st.currentItem?.sourceId !== ExtractIdFromUrl(url)) {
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
    void resumeMusicAudio();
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
        const st = await getClient().addBotItem(activeRoomId, `https://www.youtube.com/watch?v=${item.id}`, 'audio', {
          playNext: !latest.currentItem,
          title: item.title,
          durationSeconds: item.durationSeconds,
          thumbnailUrl: item.thumbnailUrl,
        });
        applyBotState(st);
        if (st.currentItem?.sourceId !== item.id) {
          const found = st.queue.find((q) => q.sourceId === item.id);
          if (found) {
            const next = await getClient().botControl(activeRoomId, 'play_item', { itemId: found.id });
            applyBotState(next);
          }
        }
      }
      showToast('Playing now', 'success');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not play that track.', 'error');
    } finally {
      setAdding(null);
    }
  };

  const onQueueItem = async (item: SearchResultItem, playNext: boolean) => {
    const st = await onAddUrl(`https://www.youtube.com/watch?v=${item.id}`, playNext, false, {
      title: item.title,
      durationSeconds: item.durationSeconds,
      thumbnailUrl: item.thumbnailUrl,
    });
    if (st) showToast(playNext ? 'Added to play next' : 'Added to queue', 'success');
  };

  const onVoteSkip = async () => {
    if (!activeRoomId) return;
    applyBotState(await getClient().voteSkip(activeRoomId));
  };

  const onDownload = () => {
    if (!activeRoomId || !current) return;
    void downloadCurrentTrack(activeRoomId, current, showToast);
  };

  const displayPos = Math.max(0, liveExpectedMs);
  const repeatLabel = repeatMode === 'off' ? 'Off' : repeatMode === 'all' ? 'All' : 'One';
  const nextRepeat = repeatMode === 'off' ? 'repeat all tracks' : repeatMode === 'all' ? 'repeat this track' : 'turn repeat off';

  return (
    <div className="flex h-full min-w-0 flex-col overflow-y-auto" data-testid="mp3-music-panel">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] px-3.5 py-2">
        <span className="min-w-0 truncate text-[11px] text-muted">
          {zone ? <>Shared in <span className="font-medium text-ink">{zone.name}</span></> : 'Join a room to share music'}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {botState?.queue.length ? <span className="text-[10px] text-muted">{botState.queue.length} queued</span> : null}
          <Tip content={playerOpen ? 'Hide the floating player overlay' : current ? 'Show the floating player overlay' : 'Play a track to show the floating player'} wrapTrigger={!current && !playerOpen}>
            <button
              type="button"
              onClick={() => setPlayerOpen(!playerOpen)}
              disabled={!current && !playerOpen}
              aria-pressed={playerOpen}
              className={cn('flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[10px] font-medium transition-colors disabled:opacity-40', playerOpen ? 'border-accent/40 bg-accent/10 text-accent hover:bg-accent/20' : 'border-white/[0.08] bg-white/[0.03] text-muted hover:border-accent/40 hover:text-ink')}
              data-testid="music-player-overlay-toggle"
            >
              {playerOpen ? <X className="h-3 w-3" /> : <PictureInPicture2 className="h-3 w-3" />}
              {playerOpen ? 'Hide player' : 'Show player'}
            </button>
          </Tip>
        </div>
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
                <p className="mt-0.5 truncate text-[10px] text-muted">
                  {current.addedByName ? `Added by ${current.addedByName}` : current.sourceType === 'media' ? 'Direct audio' : 'YouTube'}
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 text-muted">
              <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-white/[0.04] text-accent/50"><Music className="h-5 w-5" /></span>
              <div><p className="text-xs font-medium text-ink">Nothing playing</p><p className="text-[11px]">Search below or paste a link.</p></div>
            </div>
          )}

          {current && (
            <>
              {durationMs ? (
                <div className="mt-3">
                  <MusicSeekSlider positionMs={displayPos} durationMs={durationMs} onSeek={seekTo} className="h-1.5" />
                  <div className="flex justify-between text-[10px] text-muted">
                    <span>{formatDuration(displayPos)} / {formatDuration(durationMs)}</span>
                    <span>{isPlaying ? 'Playing' : 'Paused'}</span>
                  </div>
                </div>
              ) : (
                <div className="mt-2.5 flex items-center justify-between text-[10px] text-muted">
                  <span>{formatDuration(displayPos)}</span>
                  <span className="flex items-center gap-1">
                    <Tip content="Back 15 seconds"><button onClick={() => void controlMusic('seek', { positionMs: Math.max(0, displayPos - 15_000) })} className="flex h-8 w-8 items-center justify-center rounded hover:bg-white/[0.06] hover:text-ink" aria-label="Back 15 seconds"><Rewind className="h-3 w-3" /></button></Tip>
                    <Tip content="Forward 15 seconds"><button onClick={() => void controlMusic('seek', { positionMs: displayPos + 15_000 })} className="flex h-8 w-8 items-center justify-center rounded hover:bg-white/[0.06] hover:text-ink" aria-label="Forward 15 seconds"><FastForward className="h-3 w-3" /></button></Tip>
                  </span>
                </div>
              )}

              {isConverting && (
                <Tip content="First-time tracks take a moment to prepare on the server. Replays start faster from cache.">
                  <div className="mt-2 flex items-center gap-2 rounded-lg bg-accent/10 px-2.5 py-1.5 text-[11px] text-accent" data-testid="mp3-converting-banner">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span>Preparing audio... first play can take a moment</span>
                  </div>
                </Tip>
              )}

              <div className="mt-2.5 flex items-center gap-1.5">
                <div className="flex-1">
                  <Tip content={isPlaying ? 'Pause music for the room' : 'Play music for the room'} shortcut={playPauseKey}>
                    <Button size="sm" variant="secondary" className="w-full px-2" onClick={togglePlay}>
                      {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      {isPlaying ? 'Pause' : 'Play'}
                    </Button>
                  </Tip>
                </div>
                <Tip content="Next track">
                  <Button size="sm" variant="outline" className="shrink-0 px-2.5" onClick={next} aria-label="Next track"><SkipForward className="h-3.5 w-3.5" /></Button>
                </Tip>
                <Tip content={<TipLines title="Vote to skip" detail={`${botState?.skipVotes || 0} of ${botState?.skipNeeded || 1} votes. A majority skips the track for everyone.`} />}>
                  <Button size="sm" variant="outline" className="px-2" onClick={onVoteSkip} aria-label="Vote to skip">
                    <ThumbsDown className="h-3 w-3" /> {botState?.skipVotes || 0}/{botState?.skipNeeded || 1}
                  </Button>
                </Tip>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <Tip content={`Repeat: ${repeatLabel}. Click to ${nextRepeat}.`}>
                  <button
                    onClick={cycleRepeat}
                    aria-pressed={repeatMode !== 'off'}
                    className={cn('flex h-8 w-full items-center justify-center gap-1 rounded-md border text-[10px] font-medium transition-colors', repeatMode !== 'off' ? 'border-accent/40 bg-accent/15 text-accent' : 'border-white/[0.06] bg-white/[0.02] text-muted hover:text-ink')}
                    aria-label={`Repeat mode ${repeatMode}`} data-testid="music-repeat-btn"
                  >
                    {repeatMode === 'one' ? <Repeat1 className="h-3.5 w-3.5" /> : <Repeat className="h-3.5 w-3.5" />}
                    {repeatLabel}
                  </button>
                </Tip>
                <Tip content={shuffleOn ? 'Shuffle is on. Click to restore queue order.' : 'Shuffle the upcoming queue'}>
                  <button
                    onClick={toggleShuffle}
                    aria-pressed={shuffleOn}
                    className={cn('flex h-8 w-full items-center justify-center gap-1 rounded-md border text-[10px] font-medium transition-colors', shuffleOn ? 'border-accent/40 bg-accent/15 text-accent' : 'border-white/[0.06] bg-white/[0.02] text-muted hover:text-ink')}
                    aria-label={shuffleOn ? 'Turn shuffle off' : 'Turn shuffle on'} data-testid="music-shuffle-btn"
                  >
                    <Shuffle className="h-3.5 w-3.5" /> {shuffleOn ? 'On' : 'Off'}
                  </button>
                </Tip>
                <Tip content="Download audio file (MP3)">
                  <button
                    onClick={() => void onDownload()}
                    className="flex h-8 w-full items-center justify-center gap-1 rounded-md border border-white/[0.06] bg-white/[0.02] text-[10px] font-medium text-muted hover:border-accent/30 hover:text-accent"
                    aria-label="Download MP3" data-testid="music-download-btn"
                  >
                    <Download className="h-3.5 w-3.5" /> MP3
                  </button>
                </Tip>
                <Tip content="Restart from the beginning">
                  <button
                    onClick={() => void controlMusic('seek', { positionMs: 0 })}
                    className="flex h-8 w-full items-center justify-center rounded-md border border-white/[0.06] bg-white/[0.02] text-[10px] font-medium text-muted hover:text-ink"
                    aria-label="Restart track"
                  >
                    0:00
                  </button>
                </Tip>
              </div>
            </>
          )}

          {musicNeedsTap && current && <MusicTapButton className="mt-2.5" />}
          {mp3Error && <MusicErrorBox message={mp3Error} testId="music-error-box" className="mt-2.5" />}
          {current?.sourceType === 'youtube' && (
            <a href={`https://www.youtube.com/watch?v=${current.sourceId}`} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11px] text-muted hover:text-accent">
              <ExternalLink className="h-3 w-3" /> Open on YouTube
            </a>
          )}
        </div>

        <MusicVolumeControl ariaLabel="Music volume" className="mt-2 rounded-lg bg-white/[0.03] px-2.5 py-1.5" />
      </div>

      <div className="mt-2.5 border-t border-white/[0.07] px-3 pt-2.5">
        <form onSubmit={(e) => { e.preventDefault(); void performSearch(query); }}>
          <label className="relative block">
            <span className="sr-only">Search YouTube music</span>
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search songs or artists" className="h-10 w-full rounded-control border border-border bg-bg/80 pl-8 pr-8 text-xs text-ink placeholder:text-muted/60 focus:border-accent/50 focus:outline-none" data-testid="music-search-input" />
            {searching && <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-accent" />}
          </label>
        </form>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {GENRE_CHIPS.map((chip) => (
            <Tip key={chip.label} content={`Search "${chip.q}"`}>
              <button type="button" onClick={() => { setQuery(chip.q); void performSearch(chip.q); }} className="min-h-[28px] rounded-full border border-white/[0.07] bg-white/[0.03] px-2.5 text-[10px] text-muted hover:border-accent/40 hover:text-accent">
                {chip.label}
              </button>
            </Tip>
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
              <div className="rounded-lg border border-white/[0.07] bg-raised/50 p-2.5 text-xs text-muted">Search isn&apos;t available right now. Paste a link below instead.</div>
            )}
            {searchResult.state === 'unavailable' && <div className="rounded-lg border border-white/[0.07] bg-raised p-2.5 text-xs text-muted">{searchResult.message || 'Search unavailable.'}</div>}
            {searchResult.state === 'ok' && searchResult.items.length === 0 && !searching && <p className="rounded-lg bg-white/[0.03] p-3 text-center text-xs text-muted">No results for &quot;{query}&quot;.</p>}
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
                      <button onClick={() => void onPlayNow(item)} disabled={adding !== null} data-testid={`play-now-${item.id}`} className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md bg-accent/15 px-1.5 text-[11px] font-medium text-accent hover:bg-accent/25 disabled:opacity-40">
                        {adding === item.id ? <Loader2 className="h-3 w-3 shrink-0 animate-spin" /> : <Play className="h-3 w-3 shrink-0" />} Play now
                      </button>
                      <Tip content="Play next, right after the current track" wrapTrigger={adding !== null}>
                        <button onClick={() => void onQueueItem(item, true)} disabled={adding !== null} className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-white/[0.07] px-2 text-[11px] text-muted hover:text-ink disabled:opacity-40" aria-label="Play next">
                          <ArrowUpToLine className="h-3.5 w-3.5 shrink-0" /> Next
                        </button>
                      </Tip>
                      <Tip content="Add to the end of the queue" wrapTrigger={adding !== null}>
                        <button onClick={() => void onQueueItem(item, false)} disabled={adding !== null} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/[0.07] text-muted hover:text-ink disabled:opacity-40" aria-label="Add to queue">
                          <ListPlus className="h-3.5 w-3.5" />
                        </button>
                      </Tip>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <form onSubmit={(e) => { e.preventDefault(); if (pasteUrl.trim()) { void resumeMusicAudio(); void onAddUrl(pasteUrl.trim(), false, true); setPasteUrl(''); } }} className="mt-2.5">
          <div className="flex items-center gap-1.5">
            <input value={pasteUrl} onChange={(e) => setPasteUrl(e.target.value)} placeholder="Paste a YouTube or MP3 link" className="h-10 min-w-0 flex-1 rounded-control border border-border bg-bg/80 px-2.5 text-xs text-ink placeholder:text-muted/60 focus:border-accent/50 focus:outline-none" aria-label="Paste music link" />
            <Tip content="Play this link now" wrapTrigger={adding !== null || !pasteUrl.trim() || !activeRoomId}>
              <Button type="submit" size="sm" className="h-10 px-3" aria-label="Play link now" disabled={adding !== null || !pasteUrl.trim() || !activeRoomId}><Link2 className="h-3.5 w-3.5" /></Button>
            </Tip>
          </div>
        </form>
      </div>

      <div className="mt-3 flex-1 border-t border-white/[0.07] px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-ink">Queue {botState?.queue.length ? `(${botState.queue.length})` : ''}</span>
          {botState?.queue.length ? (
            <Tip content="Remove all tracks from the queue">
              <button onClick={() => void controlMusic('clear')} className="text-[10px] text-muted hover:text-danger">Clear</button>
            </Tip>
          ) : null}
        </div>
        <Tip content="Everyone in this room hears the same playback clock. If sound is silent, click anywhere to allow browser audio.">
          <div className="mt-2 flex items-center gap-2 rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-[10px] text-muted" data-testid="music-room-sync-hint">
            <Radio className="h-3 w-3 shrink-0 text-accent" />
            <span className="truncate">Synced for {zone ? zone.name : 'this room'}</span>
          </div>
        </Tip>
        {!botState?.queue.length ? (
          <p className="py-4 text-center text-[11px] text-muted">{current ? 'Nothing queued next.' : 'No tracks in queue.'}</p>
        ) : (
          <ol className="mt-2 space-y-1.5">
            {botState.queue.map((item, idx) => (
              <li key={item.id} className="flex items-center gap-1 rounded-lg border border-white/[0.06] bg-raised/40 p-1.5">
                <span className="w-4 text-center text-[10px] text-muted">{idx + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-ink" title={item.title}>{item.title}</p>
                  <p className="truncate text-[10px] text-muted">
                    {item.sourceType === 'media' ? 'Direct audio · ' : ''}{item.durationSeconds ? `${formatDuration(item.durationSeconds * 1000)} · ` : ''}{item.addedByName}
                  </p>
                </div>
                <Tip content={`Play ${item.title} now`}>
                  <button onClick={() => void controlMusic('play_item', { itemId: item.id })} className="flex h-9 w-8 shrink-0 items-center justify-center rounded text-accent hover:bg-accent/15" aria-label={`Play ${item.title} now`}>
                    <Play className="h-3.5 w-3.5" />
                  </button>
                </Tip>
                <Tip content="Remove from queue">
                  <button onClick={() => void controlMusic('remove', { itemId: item.id })} className="flex h-9 w-8 shrink-0 items-center justify-center rounded text-muted hover:bg-danger/10 hover:text-danger" aria-label={`Remove ${item.title}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </Tip>
              </li>
            ))}
          </ol>
        )}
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
