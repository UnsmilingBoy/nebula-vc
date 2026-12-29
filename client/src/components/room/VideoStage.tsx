import { useEffect, useRef, useState } from 'react';
import { Track, type LocalParticipant, type RemoteParticipant } from 'livekit-client';
import { X, MicOff, Maximize2 } from 'lucide-react';
import { getLiveKit } from '@/store/useStore';
import { useStore } from '@/store/useStore';
import { Avatar } from '@/components/ui/avatar';

function TrackVideo({ participant, source, muted, label }: { participant: LocalParticipant | RemoteParticipant; source: Track.Source; muted?: boolean; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const pub = participant.getTrackPublication(source);
  const track = pub?.track as any;
  const sid = pub?.trackSid || '';
  const subscribed = pub?.isSubscribed !== false;

  useEffect(() => {
    const el = ref.current;
    if (!el || !track || !subscribed) return;
    const attached = track.attach(el);
    return () => {
      try { track.detach(el); } catch { /* ignore */ }
    };
  }, [sid, subscribed, track]);

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/[0.07] bg-black/70">
      {track && subscribed ? (
        <video ref={ref} autoPlay playsInline muted={muted} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full items-center justify-center">
          <Avatar name={participant.name || participant.identity} accentColor="#3A9A6C" size="lg" speaking={participant.isSpeaking} />
        </div>
      )}
      <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between rounded-md bg-black/65 px-2 py-1 text-[10px] text-ink backdrop-blur">
        <span className="truncate font-medium">{label}</span>
        {micMuted(participant) && <MicOff className="h-3 w-3 text-danger" />}
      </div>
    </div>
  );
}

function micMuted(p: LocalParticipant | RemoteParticipant): boolean {
  const pub = p.getTrackPublication(Track.Source.Microphone);
  return pub ? Boolean(pub.isMuted) : true;
}

export function VideoStage() {
  const liveKitConnected = useStore((s) => s.liveKitConnected);
  const stageOpen = useStore((s) => s.stageOpen);
  const videoStageWanted = useStore((s) => s.videoStageWanted);
  const setVideoStageWanted = useStore((s) => s.setVideoStageWanted);
  const viewMode = useStore((s) => s.viewMode);
  const rooms = useStore((s) => s.rooms);
  const activeRoomId = useStore((s) => s.activeRoomId);
  const [, setTick] = useState(0);

  const [forceStage, setForceStage] = useState(false);

  useEffect(() => {
    const ls = getLiveKit();
    if (!ls) return;
    const want = liveKitConnected && (videoStageWanted || forceStage);
    ls.setVideoSubscriptions(want);
    return () => { ls.setVideoSubscriptions(false); };
  }, [liveKitConnected, videoStageWanted, forceStage]);

  useEffect(() => {
    const ls = getLiveKit();
    if (!ls) return;
    const unsub = ls.subscribe(() => setTick((n) => n + 1));
    return () => { unsub(); };
  }, [liveKitConnected]);

  if (!liveKitConnected) return null;
  const ls = getLiveKit();
  if (!ls) return null;

  const participants = ls.participants;
  const hasVideo = participants.some((p) => p.isCameraEnabled || p.isScreenShareEnabled);
  const roomLabel = viewMode === 'dm' ? 'Private call' : rooms.find((r) => r.id === activeRoomId)?.name || 'Room voice';

  if (!hasVideo && !forceStage && !videoStageWanted) {
    return (
      <button
        onClick={() => { setForceStage(true); setVideoStageWanted(true); }}
        className="glass absolute left-3 top-3 z-20 flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] text-ink shadow-lg hover:border-accent/40"
        title="Expand live audio/video stage"
      >
        <span className="h-2 w-2 rounded-full bg-speaking shadow-[0_0_8px_#4ADE80]" />
        <span className="font-medium text-accent">Voice connected</span>
        <span className="text-muted">· {participants.length} connected</span>
      </button>
    );
  }
  if (!stageOpen && hasVideo && !videoStageWanted) return null;

  const visible = participants.slice(0, 9);

  return (
    <div className="pointer-events-auto absolute left-3 right-3 top-14 z-20 mx-auto max-w-2xl rounded-panel border border-white/[0.07] bg-surface/90 p-3 shadow-float backdrop-blur-xl">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold text-ink">
          <span className="h-2 w-2 rounded-full bg-speaking" /> Live stage · {roomLabel}
          <span className="font-normal text-muted">({participants.length} in call)</span>
        </div>
        <button onClick={() => { setVideoStageWanted(false); setForceStage(false); }} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-white/10 hover:text-ink" aria-label="Close video stage (stops downloading video tracks)">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid max-h-[240px] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
        {visible.map((p) => {
          const sharePub = p.getTrackPublication(Track.Source.ScreenShare);
          const camPub = p.getTrackPublication(Track.Source.Camera);
          const showShare = Boolean(sharePub?.track) && !sharePub?.isMuted;
          const showCam = !showShare && Boolean(camPub?.track) && !camPub?.isMuted && p.isCameraEnabled;
          if (showShare) return <TrackVideo key={`${p.identity}-s`} participant={p} source={Track.Source.ScreenShare} muted={p.isLocal} label={`${p.name || p.identity} · screen`} />;
          if (showCam) return <TrackVideo key={`${p.identity}-c`} participant={p} source={Track.Source.Camera} muted={p.isLocal} label={p.name || p.identity} />;
          return (
            <div key={p.identity} className="relative flex aspect-video flex-col items-center justify-center overflow-hidden rounded-xl border border-white/[0.07] bg-black/60">
              <Avatar name={p.name || p.identity} accentColor={p.isLocal ? '#3A9A6C' : '#7DD3FC'} size="lg" speaking={p.isSpeaking || ls.isSpeaking(p.identity)} micMuted={micMuted(p)} />
              <div className="mt-2 max-w-[90%] truncate text-[10px] font-medium text-ink">{p.isLocal ? `${p.name} (you)` : p.name || p.identity}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
