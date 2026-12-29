import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Headphones, HeadphoneOff, MonitorUp, PhoneOff, Video, Radio, Orbit, Globe2 } from 'lucide-react';
import { useStore, getLiveKit } from '@/store/useStore';
import { cn } from '@/lib/utils';

export function VoiceDock() {
  const {
    activeRoomId, rooms, muted, deafened, cameraOn, screenSharing,
    setMuted, setDeafened, toggleCamera, toggleScreenShare, leaveRoom, joinRoom,
    mode, liveKitConnected, mediaError,
  } = useStore();
  const active = rooms.find((r) => r.id === activeRoomId);
  const parentPlanet = active ? (active.parentId ? rooms.find((r) => r.id === active.parentId) : active) : undefined;
  const moons = parentPlanet ? rooms.filter((r) => r.parentId === parentPlanet.id) : [];
  const isMoon = Boolean(active?.parentId);
  
  const [holdingV, setHoldingV] = useState(false);
  const wasMutedBeforeV = useRef(false);

  const startMomentary = useCallback(() => {
    if (holdingV || deafened) return;
    setHoldingV(true);
    if (muted) {
      wasMutedBeforeV.current = true;
      void setMuted(false);
    } else {
      wasMutedBeforeV.current = false;
      const lk = getLiveKit();
      if (lk) void lk.setMic(true);
      useStore.setState({ speakingSelf: true });
    }
  }, [deafened, holdingV, muted, setMuted]);

  const stopMomentary = useCallback(() => {
    if (!holdingV) return;
    setHoldingV(false);
    if (wasMutedBeforeV.current) {
      wasMutedBeforeV.current = false;
      void setMuted(true);
    } else {
      useStore.setState({ speakingSelf: false });
      const lk = getLiveKit();
      if (lk) void lk.setMic(false);
    }
  }, [holdingV, setMuted]);

  useEffect(() => {
    const isTyping = () => {
      const el = document.activeElement;
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (isTyping() || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (e.key.toLowerCase() === 'v' && !e.repeat) { e.preventDefault(); startMomentary(); }
      else if (e.key.toLowerCase() === 'm' && !e.repeat) { e.preventDefault(); void setMuted(!muted); }
      else if (e.key.toLowerCase() === 'd' && !e.repeat) { e.preventDefault(); void setDeafened(!deafened); }
    };
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'v') stopMomentary(); };
    const blur = () => stopMomentary();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [startMomentary, stopMomentary, muted, deafened, setMuted, setDeafened]);

  const micActive = !muted && !deafened && !holdingV;

  return (
    <div className="pointer-events-none absolute bottom-4 left-1/2 z-30 w-full max-w-[calc(100%-24px)] -translate-x-1/2 flex justify-center">
      <div className="glass pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-full px-3 py-2 shadow-float">
        <div className="hidden lg:flex items-center gap-2.5 pl-2 pr-3 border-r border-white/10 min-w-[180px] max-w-[250px]">
          <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', activeRoomId ? 'bg-accent/15 text-accent' : 'bg-white/5 text-muted')}>
            {isMoon ? <Orbit className="h-4 w-4" /> : <Radio className="h-4 w-4" />}
          </span>
          <div className="leading-tight min-w-0">
            <div className="truncate text-xs font-semibold text-ink">
              {active ? (isMoon ? `${parentPlanet?.name} / ${active.name}` : `${active.name} · Surface`) : 'Solar system idle'}
            </div>
            <div className="truncate text-[10px] text-muted" title={isMoon && active ? `Only ${active.name}` : 'All moons'}>
              {activeRoomId ? (mode === 'demo' ? 'Demo voice' : liveKitConnected ? 'Voice connected' : 'Connecting voice...') : 'Not in voice'}
            </div>
          </div>
        </div>

        <button
          onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); startMomentary(); }}
          onPointerUp={stopMomentary}
          onPointerCancel={stopMomentary}
          disabled={!activeRoomId || deafened}
          className={cn(
            'flex h-11 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-all select-none',
            holdingV ? 'border-accent bg-accent text-on-accent scale-105 shadow-glow' : 'border-white/12 bg-raised/80 text-ink hover:border-accent/40',
          )}
          title="Hold V to talk (works even while muted; releases back to mute)"
        >
          <Mic className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Hold V</span>
          <kbd className={cn('rounded px-1 text-[10px]', holdingV ? 'bg-on-accent/15 text-on-accent' : 'bg-white/10 text-muted')}>V</kbd>
        </button>

        <DockIcon danger={!micActive} label={micActive ? 'Mute microphone (M)' : 'Unmute microphone (M)'} onClick={() => void setMuted(!muted)} disabled={!activeRoomId || deafened}>
          {micActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
        </DockIcon>

        <DockIcon danger={deafened} label={deafened ? 'Un-deafen (D)' : 'Deafen (D)'} onClick={() => void setDeafened(!deafened)}>
          {deafened ? <HeadphoneOff className="h-4 w-4" /> : <Headphones className="h-4 w-4" />}
        </DockIcon>

        <DockIcon accent={cameraOn} label={cameraOn ? 'Turn camera off' : 'Turn camera on (uses video data)'} onClick={() => void toggleCamera()}>
          <Video className="h-4 w-4" />
        </DockIcon>

        <DockIcon accent={screenSharing} label={screenSharing ? 'Stop sharing screen' : 'Share screen (high bandwidth)'} onClick={() => void toggleScreenShare()}>
          <MonitorUp className="h-4 w-4" />
        </DockIcon>

        {isMoon && parentPlanet && (
          <button
            onClick={() => void joinRoom(parentPlanet.id)}
            className="flex h-11 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 text-xs text-accent hover:bg-accent/20"
            title={`Step up to ${parentPlanet.name} surface to hear all three moons combined`}
          >
            <Globe2 className="h-4 w-4" />
            <span className="hidden xl:inline">Planet</span>
          </button>
        )}

        <button
          onClick={() => void leaveRoom()}
          disabled={!activeRoomId}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-danger/15 text-danger border border-danger/25 hover:bg-danger/25 transition-colors"
          title="Leave voice" aria-label="Leave voice room"
        >
          <PhoneOff className="h-4 w-4" />
        </button>
      </div>

      {mediaError && (
        <div className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 max-w-[90vw] truncate rounded-full border border-white/10 bg-bg/95 px-3 py-1 text-[11px] text-amber-300 shadow-lg">
          {mediaError}
        </div>
      )}
    </div>
  );
}

function DockIcon({ children, label, onClick, danger, accent, disabled }: { children: React.ReactNode; label: string; onClick: () => void; danger?: boolean; accent?: boolean; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={cn(
        'flex h-11 w-11 items-center justify-center rounded-full border transition-colors',
        danger ? 'border-danger/30 bg-danger/15 text-danger' : accent ? 'border-accent/50 bg-accent/15 text-accent' : 'border-white/12 bg-raised/80 text-ink hover:border-accent/35 active:scale-[0.98]'
      )}
    >
      {children}
    </button>
  );
}
