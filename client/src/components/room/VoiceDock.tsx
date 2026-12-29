import { useEffect } from 'react';
import { Mic, MicOff, Headphones, HeadphoneOff, MonitorUp, PhoneOff, Video, Radio, Orbit, Globe2 } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { formatHotkey } from '@/services/hotkeys';
import { cn } from '@/lib/utils';

function isTypingTarget() {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
}

export function VoiceDock() {
  const {
    activeRoomId, rooms, muted, deafened, cameraOn, screenSharing, pushToTalk, holdingTalk, hotkeys,
    setMuted, setDeafened, setHoldingTalk, toggleCamera, toggleScreenShare, leaveRoom, joinRoom,
    mode, liveKitConnected, mediaError, pingMs,
  } = useStore();
  const active = rooms.find((r) => r.id === activeRoomId);
  const parentPlanet = active ? (active.parentId ? rooms.find((r) => r.id === active.parentId) : active) : undefined;
  const isMoon = Boolean(active?.parentId);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTypingTarget() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      const hk = useStore.getState().hotkeys;
      if (e.code === hk.mute && !e.repeat) {
        e.preventDefault();
        void setMuted(!useStore.getState().muted);
      } else if (e.code === hk.deafen && !e.repeat) {
        e.preventDefault();
        void setDeafened(!useStore.getState().deafened);
      } else if (e.code === hk.pushToTalk && !e.repeat && useStore.getState().pushToTalk) {
        e.preventDefault();
        setHoldingTalk(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === useStore.getState().hotkeys.pushToTalk && useStore.getState().holdingTalk) {
        setHoldingTalk(false);
      }
    };
    const blur = () => {
      if (useStore.getState().holdingTalk) setHoldingTalk(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [setMuted, setDeafened, setHoldingTalk]);

  const micActive = !muted && !deafened && (!pushToTalk || holdingTalk);
  const muteKeyLabel = formatHotkey(hotkeys.mute);
  const deafenKeyLabel = formatHotkey(hotkeys.deafen);
  const pttKeyLabel = formatHotkey(hotkeys.pushToTalk);

  return (
    <div className="pointer-events-none absolute bottom-4 left-1/2 z-30 flex w-full max-w-[calc(100%-24px)] -translate-x-1/2 justify-center">
      <div className="glass pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-full px-3 py-2 shadow-float">
        <div className="flex min-w-[160px] max-w-[230px] items-center gap-2.5 border-r border-white/[0.07] pl-2 pr-3 lg:flex">
          <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', activeRoomId ? 'bg-accent/15 text-accent' : 'bg-white/[0.05] text-muted')}>
            {isMoon ? <Orbit className="h-4 w-4" /> : <Radio className="h-4 w-4" />}
          </span>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-xs font-semibold text-ink">
              {active ? (isMoon ? `${parentPlanet?.name} / ${active.name}` : `${active.name} · Surface`) : 'Not in a room'}
            </div>
            <div className="truncate text-[10px] text-muted">
              {activeRoomId ? (mode === 'demo' ? 'Demo voice' : liveKitConnected ? (micActive ? 'Mic open' : 'Voice connected') : 'Connecting voice...') : 'Join a planet or moon'}
            </div>
          </div>
        </div>

        {pushToTalk && (
          <button
            onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setHoldingTalk(true); }}
            onPointerUp={() => setHoldingTalk(false)}
            onPointerCancel={() => setHoldingTalk(false)}
            disabled={!activeRoomId || deafened}
            className={cn(
              'flex h-11 select-none items-center gap-2 rounded-full border px-3 text-xs font-medium transition-all',
              holdingTalk ? 'scale-105 border-accent bg-accent text-on-accent' : 'border-white/[0.07] bg-raised/80 text-ink hover:border-accent/40',
            )}
            title={`Hold ${pttKeyLabel} to talk`}
          >
            <Mic className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Hold</span>
            <kbd className={cn('rounded px-1.5 py-0.5 text-[10px]', holdingTalk ? 'bg-on-accent/15 text-on-accent' : 'bg-white/[0.06] text-muted')}>{pttKeyLabel}</kbd>
          </button>
        )}

        <DockIcon danger={!micActive} label={`${micActive ? 'Mute' : 'Unmute'} microphone (${muteKeyLabel})`} onClick={() => void setMuted(!muted)} disabled={!activeRoomId || deafened}>
          {micActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
        </DockIcon>

        <DockIcon danger={deafened} label={deafened ? `Undeafen (${deafenKeyLabel})` : `Deafen (${deafenKeyLabel})`} onClick={() => void setDeafened(!deafened)}>
          {deafened ? <HeadphoneOff className="h-4 w-4" /> : <Headphones className="h-4 w-4" />}
        </DockIcon>

        <DockIcon accent={cameraOn} label={cameraOn ? 'Turn camera off' : 'Turn camera on'} onClick={() => void toggleCamera()}>
          <Video className="h-4 w-4" />
        </DockIcon>

        <DockIcon accent={screenSharing} label={screenSharing ? 'Stop sharing screen' : 'Share screen'} onClick={() => void toggleScreenShare()}>
          <MonitorUp className="h-4 w-4" />
        </DockIcon>

        {isMoon && parentPlanet && (
          <button
            onClick={() => void joinRoom(parentPlanet.id)}
            className="flex h-11 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 text-xs text-accent hover:bg-accent/20"
            title={`Move to ${parentPlanet.name} surface`}
          >
            <Globe2 className="h-4 w-4" />
            <span className="hidden xl:inline">Planet</span>
          </button>
        )}

        <span
          className="hidden select-none rounded-full bg-white/[0.04] px-2.5 py-1 font-mono text-[10px] text-muted sm:inline-block"
          title="Server ping (round-trip latency)"
          data-testid="ping-indicator"
        >
          {mode === 'demo' ? 'Demo' : pingMs !== null ? `${pingMs} ms` : '-- ms'}
        </span>

        <button
          onClick={() => void leaveRoom()}
          disabled={!activeRoomId}
          className="flex h-11 w-11 items-center justify-center rounded-full border border-danger/25 bg-danger/15 text-danger transition-colors hover:bg-danger/25"
          title="Leave voice" aria-label="Leave voice room"
        >
          <PhoneOff className="h-4 w-4" />
        </button>
      </div>

      {mediaError && (
        <div className="pointer-events-none absolute -top-9 left-1/2 max-w-[90vw] -translate-x-1/2 truncate rounded-full border border-white/[0.07] bg-bg/95 px-3 py-1 text-[11px] text-amber-300 shadow-lg">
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
        danger ? 'border-danger/30 bg-danger/15 text-danger' : accent ? 'border-accent/40 bg-accent/15 text-accent' : 'border-white/[0.07] bg-raised/80 text-ink hover:border-accent/35 active:scale-[0.98]',
      )}
    >
      {children}
    </button>
  );
}
