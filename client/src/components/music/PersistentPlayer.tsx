import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { setSinkIdSafe } from '@/services/audio-devices';
import type { MP3Status } from '@/types/models';

/**
 * Persistent MP3 playback engine, mounted ONCE at the application shell.
 * Every track selected from YouTube is converted to MP3 on the server and
 * streamed here via a signed URL (audio/mpeg). Zero YouTube iframes or video
 * bytes are ever mounted, so YouTube captcha/sign-in prompts never appear.
 *
 * Loading flow for YouTube tracks:
 *   1. Ask the server for the stream URL (this kicks/starts the shared conversion).
 *   2. Poll /bot/mp3-status until the MP3 is `ready` or `error` — the <audio>
 *      element is only pointed at the stream once the file exists, so requests
 *      never hang open behind a slow conversion and failures surface instantly
 *      with the real reason from the server.
 *   3. Play in sync with the room clock (seek correction every ~1.2s).
 */
let directAudioPlay: (() => Promise<void>) | null = null;
let retryAudioFn: ((force?: boolean) => void) | null = null;

/** Called directly from real user click handlers (autoplay policy requires a user gesture). */
export async function resumeMusicAudio(): Promise<void> {
  if (directAudioPlay) {
    try { await directAudioPlay(); } catch { /* ignore */ }
  }
}

/** Re-requests the MP3 stream (force=true asks the server to convert fresh). */
export function retryMusicAudio(force = false): void {
  retryAudioFn?.(force);
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const CONVERT_POLL_MS = 900;
const CONVERT_WAIT_MS = 15 * 60_000;

export function PersistentPlayer() {
  const activeRoomId = useStore((s) => s.activeRoomId);
  const botState = useStore((s) => (s.activeRoomId ? s.botByRoom[s.activeRoomId] : undefined));
  const current = botState?.currentItem || null;
  const watchVolume = useStore((s) => s.watchVolume);
  const watchMuted = useStore((s) => s.watchMuted);
  const musicDucking = useStore((s) => s.musicDucking);
  const musicDuckLevel = useStore((s) => s.musicDuckLevel);
  const outputDeviceId = useStore((s) => s.outputDeviceId);
  const speakingSelf = useStore((s) => s.speakingSelf);
  const rooms = useStore((s) => s.rooms);

  const activeRoom = rooms.find((r) => r.id === activeRoomId);
  const anySpeaking = speakingSelf || Boolean(
    activeRoom?.participants.some((p) => p.speaking)
      || (activeRoom && !activeRoom.parentId && rooms.filter((r) => r.parentId === activeRoom.id).some((m) => m.participants.some((p) => p.speaking))),
  );

  const audioRef = useRef<HTMLAudioElement>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [streamEpoch, setStreamEpoch] = useState(0);
  const audioReqSeq = useRef(0);
  const receivedAt = useRef(Date.now());
  const retryCount = useRef<{ key: string; count: number }>({ key: '', count: 0 });
  const prewarmed = useRef<Set<string>>(new Set());

  useEffect(() => { receivedAt.current = Date.now(); }, [botState]);

  // Background bot-state polling for the active zone (independent of which tab is open).
  useEffect(() => {
    if (!activeRoomId) return;
    const id = window.setInterval(async () => {
      try {
        const st = await getClient().getBotState(activeRoomId);
        useStore.setState((s) => ({ botByRoom: { ...s.botByRoom, [activeRoomId]: st } }));
      } catch { /* transient */ }
    }, 15_000);
    return () => clearInterval(id);
  }, [activeRoomId]);

  /**
   * Resolves playable audio for the current track. Returns true when an audio URL
   * was loaded. For YouTube tracks this waits for the server-side MP3 conversion
   * to finish and surfaces the server's error message when it fails.
   */
  const resolveAudio = useCallback(async (refresh: boolean): Promise<boolean> => {
    const st = useStore.getState();
    const roomId = st.activeRoomId;
    const item = roomId ? st.botByRoom[roomId]?.currentItem : null;
    const seq = ++audioReqSeq.current;
    if (!roomId || !item) {
      setAudioUrl(null);
      useStore.setState({ musicAudioLoading: false, musicAudioError: null, mp3Status: null });
      return false;
    }
    const isCurrent = () => {
      const s = useStore.getState();
      const now = s.activeRoomId ? s.botByRoom[s.activeRoomId]?.currentItem : null;
      return Boolean(now && now.id === item.id && s.activeRoomId === roomId);
    };
    useStore.setState({ musicAudioLoading: true, musicAudioError: null });

    if (item.sourceType === 'youtube') {
      useStore.setState({ mp3Status: { videoId: item.sourceId, state: 'queued' } });
      try {
        // Kick off (or force-restart) the shared conversion; the returned URL is not
        // used until the MP3 file is actually ready.
        await getClient().getBotAudioUrl(roomId, item.id, refresh);
      } catch (e) {
        if (seq !== audioReqSeq.current) return false;
        useStore.setState({
          musicAudioLoading: false,
          musicAudioError: e instanceof Error ? e.message : 'Could not start MP3 conversion.',
        });
        return false;
      }
      const deadline = Date.now() + CONVERT_WAIT_MS;
      let ready = false;
      while (seq === audioReqSeq.current && Date.now() < deadline) {
        if (!isCurrent()) return false;
        let s: MP3Status | null = null;
        try {
          s = await getClient().getMP3Status(roomId, item.id);
        } catch { /* transient — keep polling */ }
        if (seq !== audioReqSeq.current) return false;
        if (s) {
          useStore.setState({ mp3Status: s });
          if (s.state === 'ready') { ready = true; break; }
          if (s.state === 'error') {
            useStore.setState({
              musicAudioLoading: false,
              musicAudioError: s.message || 'Could not convert this YouTube track to MP3.',
            });
            return false;
          }
        }
        await sleep(CONVERT_POLL_MS);
      }
      if (seq !== audioReqSeq.current) return false;
      if (!isCurrent()) return false;
      if (!ready) {
        useStore.setState({
          musicAudioLoading: false,
          musicAudioError: 'MP3 conversion is taking too long. Try retrying the conversion or skip this track.',
        });
        return false;
      }
    }

    try {
      const res = await getClient().getBotAudioUrl(roomId, item.id, false);
      if (seq !== audioReqSeq.current) return false;
      if (!res.url) throw new Error('No audio stream URL returned.');
      retryCount.current = { key: `${roomId}:${item.id}`, count: 0 };
      setAudioUrl(res.url);
      setStreamEpoch((e) => e + 1);
      useStore.setState({ musicAudioLoading: false, musicAudioError: null });
      return true;
    } catch (e) {
      if (seq !== audioReqSeq.current) return false;
      setAudioUrl(null);
      useStore.setState({
        musicAudioLoading: false,
        musicAudioError: e instanceof Error ? e.message : 'Could not load audio for this track right now.',
      });
      return false;
    }
  }, []);

  useEffect(() => {
    retryAudioFn = (force = false) => {
      void (async () => {
        const ok = await resolveAudio(force);
        if (ok && force) {
          const st = useStore.getState();
          const bs = st.activeRoomId ? st.botByRoom[st.activeRoomId] : undefined;
          // A manual retry means "play this track": resume the room if it was paused
          // (e.g. automatically paused after the previous conversion failure).
          if (bs?.currentItem && !bs.isPlaying) {
            await st.controlMusic('play');
          }
        }
      })();
    };
    directAudioPlay = async () => {
      const el = audioRef.current;
      if (!el) return;
      await setSinkIdSafe(el, useStore.getState().outputDeviceId);
      await el.play();
      useStore.setState({ musicNeedsTap: false });
    };
    return () => { directAudioPlay = null; retryAudioFn = null; };
  }, [resolveAudio]);

  // Resolve audio whenever the track changes. Always audio-only MP3.
  useEffect(() => {
    const key = `${activeRoomId}:${current?.id || ''}`;
    retryCount.current = { key, count: 0 };
    if (!current || !activeRoomId) {
      audioReqSeq.current++;
      setAudioUrl(null);
      const el = audioRef.current;
      if (el && !el.paused) el.pause();
      useStore.setState({ musicAudioLoading: false, musicAudioError: null, musicNeedsTap: false, mp3Status: null });
      return;
    }
    audioReqSeq.current++;
    setAudioUrl(null);
    const el = audioRef.current;
    if (el && !el.paused) el.pause();
    useStore.setState({
      mp3Status: current.sourceType === 'youtube' ? { videoId: current.sourceId, state: 'queued' } : { state: 'ready' },
    });
    void resolveAudio(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.sourceId, activeRoomId, resolveAudio]);

  // If playback is resumed on the same track while we have no audio loaded (e.g. the
  // room was paused after a failed conversion and someone pressed Play), re-resolve it.
  const prevPlayingRef = useRef(false);
  useEffect(() => {
    const playing = Boolean(botState?.isPlaying);
    const wasPlaying = prevPlayingRef.current;
    prevPlayingRef.current = playing;
    if (!playing || wasPlaying || !activeRoomId || !current) return;
    const st = useStore.getState();
    if (st.musicAudioLoading || audioUrl) return;
    void resolveAudio(false);
  }, [botState?.isPlaying, activeRoomId, current, audioUrl, resolveAudio]);

  // Pre-warm the next queued track's MP3 on the server so 'Next' is instant.
  useEffect(() => {
    if (!activeRoomId || !botState?.currentItem || !botState?.isPlaying) return;
    const nextItem = botState.queue?.[0];
    if (!nextItem || prewarmed.current.has(nextItem.id)) return;
    prewarmed.current.add(nextItem.id);
    void getClient().getBotAudioUrl(activeRoomId, nextItem.id, false).catch(() => {});
  }, [activeRoomId, botState?.currentItem?.id, botState?.isPlaying, botState?.queue?.[0]?.id]);

  const applyAudioVolume = useCallback((el: HTMLAudioElement) => {
    const st = useStore.getState();
    const vol = st.watchMuted ? 0 : st.watchVolume * (anySpeaking && st.musicDucking ? st.musicDuckLevel : 1);
    try { el.volume = Math.max(0, Math.min(1, vol)); } catch { /* ignore */ }
  }, [anySpeaking]);

  const expectedSeconds = useCallback(() => {
    const st = useStore.getState();
    const bs = st.activeRoomId ? st.botByRoom[st.activeRoomId] : undefined;
    if (!bs) return 0;
    return ((bs.positionMs || 0) + (bs.isPlaying ? Date.now() - receivedAt.current : 0)) / 1000;
  }, []);

  // Keep <audio> synced to shared room playback clock, volume and ducking.
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !audioUrl) {
      if (el && !el.paused) el.pause();
      return;
    }
    applyAudioVolume(el);
    void setSinkIdSafe(el, outputDeviceId);

    const tick = () => {
      const st = useStore.getState();
      const bs = st.activeRoomId ? st.botByRoom[st.activeRoomId] : undefined;
      applyAudioVolume(el);
      if (!bs?.currentItem) { if (!el.paused) el.pause(); return; }
      const exp = expectedSeconds();
      try {
        if (Number.isFinite(exp) && el.readyState >= 1 && Math.abs(el.currentTime - exp) > 2.2) {
          el.currentTime = Math.max(0, exp);
        }
      } catch { /* not seekable yet */ }
      if (bs.isPlaying) {
        if (el.paused) void el.play().then(() => useStore.setState({ musicNeedsTap: false })).catch(() => useStore.setState({ musicNeedsTap: true }));
      } else if (!el.paused) {
        el.pause();
      }
    };

    const expInit = expectedSeconds();
    try {
      if (Number.isFinite(expInit) && (Math.abs(el.currentTime - expInit) > 1 || !botState?.isPlaying)) {
        el.currentTime = Math.max(0, expInit);
      }
    } catch { /* ignore */ }
    if (botState?.isPlaying) {
      void el.play().then(() => useStore.setState({ musicNeedsTap: false })).catch(() => useStore.setState({ musicNeedsTap: true }));
    }

    const id = window.setInterval(tick, 1200);
    return () => clearInterval(id);
  }, [audioUrl, streamEpoch, botState?.positionMs, botState?.isPlaying, botState?.updatedAt, watchVolume, watchMuted, anySpeaking, musicDucking, musicDuckLevel, outputDeviceId, applyAudioVolume, expectedSeconds]);

  // Autoplay unlock: any user gesture anywhere in the app unlocks playback so a
  // room member who clicked earlier hears music started by someone else right away.
  const musicNeedsTap = useStore((s) => s.musicNeedsTap);
  useEffect(() => {
    const unlock = () => {
      const el = audioRef.current;
      if (!el || !audioUrl) return;
      const st = useStore.getState();
      const bs = st.activeRoomId ? st.botByRoom[st.activeRoomId] : undefined;
      if (!bs?.isPlaying) return;
      void setSinkIdSafe(el, st.outputDeviceId);
      void el.play().then(() => useStore.setState({ musicNeedsTap: false })).catch(() => {});
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    return () => {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
  }, [audioUrl]);

  // Cache-buster only for our own signed stream endpoint; blob: and third-party media
  // URLs must stay untouched (adding a query string breaks them).
  const src = audioUrl
    ? (audioUrl.includes('/bot/audio-stream')
      ? `${audioUrl}${audioUrl.includes('?') ? '&' : '?'}r=${streamEpoch}`
      : audioUrl)
    : undefined;

  return (
    <audio
      ref={(el) => {
        (audioRef as React.MutableRefObject<HTMLAudioElement | null>).current = el;
        if (el) el.setAttribute('referrerpolicy', 'no-referrer');
      }}
      src={src}
      preload="auto"
      onLoadedMetadata={(e) => {
        const el = e.currentTarget;
        void setSinkIdSafe(el, useStore.getState().outputDeviceId);
        // Jump straight to the live room position when the stream becomes seekable.
        const exp = expectedSeconds();
        try {
          if (Number.isFinite(exp) && exp > 0 && Math.abs(el.currentTime - exp) > 1) {
            el.currentTime = Math.min(Math.max(0, exp), Number.isFinite(el.duration) && el.duration > 0 ? Math.max(0, el.duration - 0.25) : exp);
          }
        } catch { /* ignore */ }
        // Fill in exact MP3 duration from decoded metadata when search API didn't provide it.
        const st = useStore.getState();
        const rid = st.activeRoomId;
        if (rid && Number.isFinite(el.duration) && el.duration > 0) {
          const bs = st.botByRoom[rid];
          if (bs?.currentItem && !bs.currentItem.durationSeconds) {
            const updated = { ...bs, currentItem: { ...bs.currentItem, durationSeconds: Math.round(el.duration) } };
            useStore.setState({ botByRoom: { ...st.botByRoom, [rid]: updated } });
          }
        }
      }}
      onPlaying={() => useStore.setState({ musicNeedsTap: false, musicAudioError: null })}
      onEnded={() => {
        const cur = useStore.getState().activeRoomId
          ? useStore.getState().botByRoom[useStore.getState().activeRoomId!]?.currentItem
          : null;
        // 'ended' tells the server only to advance if this exact item is still current (prevents multi-listener double skips).
        void useStore.getState().controlMusic('ended', { itemId: cur?.id });
      }}
      onError={() => {
        const st = useStore.getState();
        if (!st.activeRoomId || !st.botByRoom[st.activeRoomId]?.currentItem || !audioUrl) return;
        // Don't treat an intentional track switch pause/src clear as an error.
        if (st.musicAudioLoading) return;
        const itemKey = `${st.activeRoomId}:${st.botByRoom[st.activeRoomId]?.currentItem?.id}`;
        if (retryCount.current.key !== itemKey) {
          retryCount.current = { key: itemKey, count: 0 };
        }
        if (retryCount.current.count < 1) {
          retryCount.current.count += 1;
          window.setTimeout(() => { void resolveAudio(false); }, 1200);
        } else {
          useStore.setState({ musicAudioError: 'The MP3 stream could not be played right now. Retry conversion or skip to the next track.' });
        }
      }}
      className="hidden"
      data-testid="audio-only-element"
    />
  );
}
