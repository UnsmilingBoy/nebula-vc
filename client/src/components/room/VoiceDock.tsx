import { Mic, MicOff, Headphones, HeadphoneOff, MonitorUp, PhoneOff, Video, Radio, Orbit, Globe2, ChevronUp } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { formatHotkey } from '@/services/hotkeys';
import { Tip, TipLines } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export function VoiceDock() {
  const {
    activeRoomId, rooms, muted, deafened, cameraOn, screenSharing, pushToTalk, holdingTalk, hotkeys,
    setMuted, setDeafened, setHoldingTalk, toggleCamera, toggleScreenShare, leaveRoom, joinRoom,
    mode, liveKitConnected, mediaError, pingMs, setScreenShareModalOpen, viewMode,
  } = useStore();
  const inVoice = Boolean(activeRoomId || (viewMode === 'dm' && liveKitConnected));
  const active = rooms.find((r) => r.id === activeRoomId);
  const parentPlanet = active ? (active.parentId ? rooms.find((r) => r.id === active.parentId) : active) : undefined;
  const systemMoons = parentPlanet ? rooms.filter((r) => r.parentId === parentPlanet.id) : [];
  const isMoon = Boolean(active?.parentId);

  const micActive = !muted && !deafened && (!pushToTalk || holdingTalk);
  const muteKeyLabel = formatHotkey(hotkeys.mute);
  const deafenKeyLabel = formatHotkey(hotkeys.deafen);
  const pttKeyLabel = formatHotkey(hotkeys.pushToTalk);

  const statusText = !activeRoomId
    ? 'Join a planet or moon'
    : mode === 'demo'
      ? 'Demo voice (simulated)'
      : !liveKitConnected
        ? 'Connecting voice...'
        : deafened
          ? 'Deafened'
          : muted
            ? 'Microphone muted'
            : pushToTalk
              ? holdingTalk ? 'Speaking' : `Push to talk: ${pttKeyLabel}`
              : 'Mic open';

  const hearingDetail = !active
    ? 'Pick a planet or moon on the map to start talking.'
    : isMoon
      ? `Only people on ${active.name} hear you. The planet surface and other moons are separate.`
      : `You hear the surface and all ${systemMoons.length} moons of ${parentPlanet?.name || active.name}. People on moons only hear their own moon.`;

  const pingTone = pingMs === null ? 'text-muted' : pingMs < 80 ? 'text-accent' : pingMs < 160 ? 'text-amber-300' : 'text-danger';

  return (
    <div className="pointer-events-none absolute bottom-4 left-1/2 z-30 flex w-full max-w-[calc(100%-24px)] -translate-x-1/2 justify-center">
      <div className="glass pointer-events-auto flex max-w-full min-w-0 flex-wrap items-center justify-center gap-1.5 rounded-full px-3 py-2 shadow-float">
        <Tip content={<TipLines title={active ? (isMoon ? `${parentPlanet?.name} / ${active.name}` : `${active.name} surface`) : 'Not in a voice room'} detail={hearingDetail} />} side="top">
          <div className="flex min-w-[140px] max-w-[235px] shrink cursor-default items-center gap-2.5 border-r border-white/[0.07] pl-2 pr-3">
            <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', activeRoomId && liveKitConnected && mode === 'live' ? 'bg-accent/15 text-accent' : 'bg-white/[0.05] text-muted')}>
              {isMoon ? <Orbit className="h-4 w-4" /> : <Radio className="h-4 w-4" />}
            </span>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-xs font-semibold text-ink">
                {active ? (isMoon ? `${parentPlanet?.name} / ${active.name}` : `${active.name} · Surface`) : 'Not in a room'}
              </div>
              <div className={cn('truncate text-[10px]', muted || deafened ? 'text-amber-300/90' : 'text-muted')}>
                {statusText}
              </div>
            </div>
          </div>
        </Tip>

        {pushToTalk && (
          <Tip content={deafened ? 'Turn off deafen to talk' : `Hold to speak (${pttKeyLabel} key)`} wrapTrigger={!activeRoomId || deafened}>
            <button
              onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setHoldingTalk(true); }}
              onPointerUp={() => setHoldingTalk(false)}
              onPointerCancel={() => setHoldingTalk(false)}
              disabled={!activeRoomId || deafened}
              className={cn(
                'flex h-11 select-none items-center gap-2 rounded-full border px-3 text-xs font-medium transition-all disabled:opacity-45',
                holdingTalk ? 'scale-105 border-accent bg-accent text-on-accent' : 'border-white/[0.07] bg-raised/80 text-ink hover:border-accent/40',
              )}
            >
              <Mic className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Hold</span>
              <kbd className={cn('rounded px-1.5 py-0.5 text-[10px]', holdingTalk ? 'bg-on-accent/15 text-on-accent' : 'bg-white/[0.06] text-muted')}>{pttKeyLabel}</kbd>
            </button>
          </Tip>
        )}

        <DockIcon
          danger={!micActive}
          label={deafened ? 'Microphone muted while deafened' : micActive ? 'Mute microphone' : 'Unmute microphone'}
          tipDetail={deafened ? 'Turn off deafen first to use your microphone.' : pushToTalk ? `Push to talk is on (${pttKeyLabel} to speak).` : undefined}
          shortcut={muteKeyLabel}
          onClick={() => void setMuted(!muted)}
          disabled={!activeRoomId || deafened}
          disabledTip={!activeRoomId ? 'Join a planet or moon first' : 'Turn off deafen to use your microphone'}
        >
          {micActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
        </DockIcon>

        <DockIcon
          danger={deafened}
          label={deafened ? 'Undeafen' : 'Deafen'}
          tipDetail={deafened ? 'Hear people again and restore your microphone setting.' : 'Silence incoming voice and mute your microphone.'}
          shortcut={deafenKeyLabel}
          onClick={() => void setDeafened(!deafened)}
          disabled={!activeRoomId}
          disabledTip="Join a planet or moon first"
        >
          {deafened ? <HeadphoneOff className="h-4 w-4" /> : <Headphones className="h-4 w-4" />}
        </DockIcon>

        <DockIcon
          accent={cameraOn}
          label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
          tipDetail="Camera video is separate from the Video stage view."
          onClick={() => void toggleCamera()}
          disabled={!activeRoomId}
          disabledTip="Join a planet or moon before turning on your camera"
        >
          <Video className="h-4 w-4" />
        </DockIcon>

        <div className="relative flex items-center" data-testid="screen-share-control-group">
          <Tip
            content={!inVoice
              ? 'Join a planet or moon before sharing your screen'
              : <TipLines title={screenSharing ? 'Stop sharing screen' : 'Share screen'} detail={screenSharing ? 'Stop broadcasting — viewers disconnect from the video cleanly.' : 'Go live with screen, window or tab audio. Click the arrow to pick quality first.'} />}
            wrapTrigger={!inVoice}
          >
            <button
              onClick={() => void toggleScreenShare()}
              disabled={!inVoice}
              aria-label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
              data-testid="screen-share-button"
              className={cn(
                'flex h-11 items-center gap-1.5 rounded-l-full border border-r-0 pl-4 transition-all disabled:opacity-40',
                screenSharing
                  ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-300'
                  : 'border-white/[0.07] bg-raised/80 pr-3.5 text-ink hover:border-accent/35',
                inVoice && !screenSharing && 'pr-3',
              )}
            >
              <MonitorUp className="h-4 w-4" />
              {screenSharing && <span className="pr-1 text-[10px] font-extrabold uppercase tracking-wider">Live</span>}
            </button>
          </Tip>
          <Tip content={<TipLines title="Screen share settings" detail="Choose source, 1080p/60 FPS quality, stereo sound and motion vs text clarity." />}>
            <button
              onClick={() => setScreenShareModalOpen(true)}
              aria-label="Open screen share settings"
              data-testid="open-screen-share-settings"
              className={cn(
                'flex h-11 w-8 items-center justify-center rounded-r-full border border-l-white/[0.07] transition-colors hover:text-ink',
                screenSharing ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25' : 'border-white/[0.07] bg-raised/80 text-muted hover:border-accent/35 hover:bg-raised',
              )}
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
          </Tip>
        </div>

        {isMoon && parentPlanet && (
          <Tip content={<TipLines title={`Move to ${parentPlanet.name} surface`} detail="On the surface you hear all moons of this planet." />}>
            <button
              onClick={() => void joinRoom(parentPlanet.id)}
              className="flex h-11 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-3 text-xs text-accent hover:bg-accent/20"
            >
              <Globe2 className="h-4 w-4" />
              <span className="hidden xl:inline">Surface</span>
            </button>
          </Tip>
        )}

        {mode !== 'demo' && (
          <Tip content={pingMs !== null ? `Round-trip time to the server API. Checked every 10s. Higher values mean slower chat and queue updates.` : 'Server response time has not been measured yet.'}>
            <span
              className={cn('hidden select-none rounded-full bg-white/[0.04] px-2.5 py-1 font-mono text-[10px] sm:inline-block', pingTone)}
              data-testid="ping-indicator"
            >
              {pingMs !== null ? `${pingMs} ms` : '-- ms'}
            </span>
          </Tip>
        )}

        <Tip content="Leave voice" wrapTrigger={!activeRoomId}>
          <button
            onClick={() => void leaveRoom()}
            disabled={!activeRoomId}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-danger/25 bg-danger/15 text-danger transition-colors hover:bg-danger/25 disabled:opacity-40"
            aria-label="Leave voice room"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
        </Tip>
      </div>

      {mediaError && (
        <Tip content={mediaError} wrapTrigger>
          <div className="pointer-events-auto absolute -top-10 left-1/2 max-w-[min(520px,calc(var(--app-vw)*0.9))] -translate-x-1/2 truncate rounded-full border border-amber-400/25 bg-[#181B18] px-3 py-1 text-[11px] text-amber-200 shadow-lg">
            {mediaError}
          </div>
        </Tip>
      )}
    </div>
  );
}

function DockIcon({ children, label, tipDetail, shortcut, onClick, danger, accent, disabled, disabledTip }: {
  children: React.ReactNode;
  label: string;
  tipDetail?: string;
  shortcut?: string;
  onClick: () => void;
  danger?: boolean;
  accent?: boolean;
  disabled?: boolean;
  disabledTip?: string;
}) {
  const content = disabled && disabledTip
    ? disabledTip
    : tipDetail
      ? <TipLines title={label} detail={tipDetail} />
      : label;
  return (
    <Tip content={content} shortcut={disabled ? undefined : shortcut} wrapTrigger={disabled}>
      <button
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={cn(
          'flex h-11 w-11 items-center justify-center rounded-full border transition-colors disabled:opacity-40',
          danger ? 'border-danger/30 bg-danger/15 text-danger' : accent ? 'border-accent/40 bg-accent/15 text-accent' : 'border-white/[0.07] bg-raised/80 text-ink hover:border-accent/35 active:scale-[0.98]',
        )}
      >
        {children}
      </button>
    </Tip>
  );
}
