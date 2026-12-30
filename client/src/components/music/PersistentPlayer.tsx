import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { setSinkIdSafe } from '@/services/audio-devices';

/**
 * Persistent MP3 playback engine, mounted ONCE at the application shell.
 * Every track selected from YouTube is converted to MP3 on the server and
 * streamed here via a signed URL (audio/mpeg). Zero YouTube iframes or video
 * bytes are ever mounted, so YouTube captcha/sign-in prompts never appear.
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

  const resolveAudio = useCallback(async (refresh: boolean) => {
    const st = useStore.getState();
    const roomId = st.activeRoomId;
    const item = st.activeRoomId ? st.botByRoom[st.activeRoomId]?.currentItem : null;
    if (!roomId || !item) {
      setAudioUrl(null);
      return;
    }
    const seq = ++audioReqSeq.current;
    useStore.setState({ musicAudioLoading: true, musicAudioError: null });
    try {
      const res = await getClient().getBotAudioUrl(roomId, item.id, refresh);
      if (seq !== audioReqSeq.current) return;
      if (!res.url) throw new Error('No MP3 stream URL returned.');
      setAudioUrl(res.url);
      setStreamEpoch((e) => e + 1);
      useStore.setState({ musicAudioLoading: false, musicAudioError: null });
    } catch (e) {
      if (seq !== audioReqSeq.current) return;
      setAudioUrl(null);
      useStore.setState({
        musicAudioLoading: false,
        musicAudioError: e instanceof Error ? e.message : 'Could not load MP3 audio for this track right now.',
      });
    }
  }, []);

  useEffect(() => {
    retryAudioFn = (force = false) => { void resolveAudio(force); };
    directAudioPlay = async () => {
      const el = audioRef.current;
      if (!el) return;
      await setSinkIdSafe(el, useStore.getState().outputDeviceId);
      await el.play();
      useStore.setState({ musicNeedsTap: false });
    };
    return () => { directAudioPlay = null; retryAudioFn = null; };
  }, [resolveAudio]);

  // Resolve stream URL whenever track changes. Always audio-only MP3.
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
    setAudioUrl(null);
    useStore.setState({ mp3Status: current.sourceType === 'youtube' ? { videoId: current.sourceId, state: 'converting' } : { state: 'ready' } });
    void resolveAudio(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.sourceId, activeRoomId, resolveAudio]);

  // Poll MP3 conversion status on the server (shows real 'Converting to MP3...' progress).
  useEffect(() => {
    if (!activeRoomId || !current || current.sourceType !== 'youtube') return;
    let alive = true;
    const itemId = current.id;
    const poll = async () => {
      try {
        const st = await getClient().getMP3Status(activeRoomId, itemId);
        if (!alive) return;
        const prev = useStore.getState().mp3Status;
        useStore.setState({ mp3Status: st });
        // If conversion just finished after an earlier stream error, auto-recover playback.
        if (st.state === 'ready' && prev && (prev.state === 'error' || prev.state === 'converting') && useStore.getState().musicAudioError) {
          void resolveAudio(false);
        }
      } catch { /* transient */ }
    };
    void poll();
    const id = window.setInterval(() => void poll(), 3000);
    return () => { alive = false; clearInterval(id); };
  }, [activeRoomId, current?.id, current?.sourceType, current?.sourceId, resolveAudio]);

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
      const exp = ((bs.positionMs || 0) + (bs.isPlaying ? Date.now() - receivedAt.current : 0)) / 1000;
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

    const expInit = ((botState?.positionMs || 0) + (botState?.isPlaying ? Date.now() - receivedAt.current : 0)) / 1000;
    try {
      if (Number.isFinite(expInit) && (Math.abs(el.currentTime - expInit) > 2.2 || !botState?.isPlaying)) {
        el.currentTime = Math.max(0, expInit);
      }
    } catch { /* ignore */ }
    if (botState?.isPlaying) {
      void el.play().then(() => useStore.setState({ musicNeedsTap: false })).catch(() => useStore.setState({ musicNeedsTap: true }));
    }

    const id = window.setInterval(tick, 1200);
    return () => clearInterval(id);
  }, [audioUrl, streamEpoch, botState?.positionMs, botState?.isPlaying, botState?.updatedAt, watchVolume, watchMuted, anySpeaking, musicDucking, musicDuckLevel, outputDeviceId, applyAudioVolume]);

  // Autoplay unlock on first user gesture.
  const musicNeedsTap = useStore((s) => s.musicNeedsTap);
  useEffect(() => {
    if (!musicNeedsTap) return;
    const unlock = () => {
      const el = audioRef.current;
      if (!el || !audioUrl) return;
      void setSinkIdSafe(el, useStore.getState().outputDeviceId);
      void el.play().then(() => useStore.setState({ musicNeedsTap: false })).catch(() => {});
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, [musicNeedsTap, audioUrl]);

  const src = audioUrl ? `${audioUrl}${audioUrl.includes('?') ? '&' : '?'}r=${streamEpoch}` : undefined;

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
          window.setTimeout(() => { void resolveAudio(false); }, 1500);
        } else {
          useStore.setState({ musicAudioError: 'The MP3 stream could not be played right now. Retry conversion or skip to the next track.' });
        }
      }}
      className="hidden"
      data-testid="audio-only-element"
    />
  );
}
