import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Monitor, AppWindow, Globe, MonitorUp, Volume2, VolumeX, X, Zap, Type,
  RotateCcw, Check, Radio, Sparkles,
} from 'lucide-react';
import { useStore } from '@/store/useStore';
import { SCREEN_SHARE_PRESETS, type ScreenSharePresetId, type ScreenShareSurface } from '@/services/screen-share';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

const SURFACES: Array<{ id: ScreenShareSurface; label: string; hint: string; icon: typeof Monitor }> = [
  { id: 'monitor', label: 'Entire screen', hint: 'Best for games & system audio', icon: Monitor },
  { id: 'window', label: 'App window', hint: 'Share one application', icon: AppWindow },
  { id: 'browser', label: 'Browser tab', hint: 'Most reliable for tab audio', icon: Globe },
];

const PRESET_ORDER: ScreenSharePresetId[] = ['1080p60', '1080p30', '720p60', '720p30'];

export function ScreenShareModal() {
  const open = useStore((s) => s.screenShareModalOpen);
  const screenSharing = useStore((s) => s.screenSharing);
  const hasAudio = useStore((s) => s.screenShareHasAudio);
  const options = useStore((s) => s.screenShareOptions);
  const activeRoomId = useStore((s) => s.activeRoomId);
  const rooms = useStore((s) => s.rooms);
  const viewMode = useStore((s) => s.viewMode);
  const liveKitConnected = useStore((s) => s.liveKitConnected);
  const setOpen = useStore((s) => s.setScreenShareModalOpen);
  const updateOptions = useStore((s) => s.updateScreenShareOptions);
  const startScreenShare = useStore((s) => s.startScreenShare);
  const stopScreenShare = useStore((s) => s.stopScreenShare);
  const [starting, setStarting] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const zone = rooms.find((r) => r.id === activeRoomId);
  const locationLabel = viewMode === 'dm' && liveKitConnected
    ? 'Private call'
    : zone
      ? `${zone.name}${zone.parentId ? ' moon' : ' surface'}`
      : 'Voice room';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) { setStarting(false); setRestarting(false); }
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const launch = async () => {
    setStarting(true);
    try { await startScreenShare(); } finally { setStarting(false); }
  };

  const restart = async () => {
    setRestarting(true);
    try { await startScreenShare(undefined, true); } finally { setRestarting(false); }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="screen-share-title"
        data-state="open"
        data-testid="screen-share-modal"
        className="flex max-h-[min(760px,calc(var(--app-vh)*0.92))] w-full max-w-2xl flex-col overflow-hidden rounded-panel border border-white/[0.09] bg-[#141714] shadow-float"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <div className="flex items-center gap-3">
            <span className={cn('flex h-10 w-10 items-center justify-center rounded-xl border', screenSharing ? 'border-emerald-400/30 bg-emerald-400/15 text-emerald-300' : 'border-accent/25 bg-accent/10 text-accent')}>
              <MonitorUp className="h-5 w-5" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="screen-share-title" className="text-base font-semibold text-ink">Share your screen</h2>
                {screenSharing && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Live
                  </span>
                )}
              </div>
              <p className="text-xs text-muted">Broadcasting to <span className="font-medium text-ink/90">{locationLabel}</span></p>
            </div>
          </div>
          <button onClick={() => setOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-white/5 hover:text-ink" aria-label="Close screen share settings">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Source preference */}
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">What do you want to share?</h3>
              <span className="text-[11px] text-muted/70">You make the final choice in the browser picker</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {SURFACES.map((s) => {
                const Icon = s.icon;
                const active = options.surface === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => updateOptions({ surface: s.id })}
                    className={cn(
                      'group flex items-start gap-3 rounded-xl border p-3 text-left transition-all',
                      active ? 'border-accent/60 bg-accent/[0.11] ring-1 ring-accent/25' : 'border-white/[0.07] bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.05]',
                    )}
                    aria-pressed={active}
                  >
                    <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', active ? 'bg-accent text-on-accent' : 'bg-white/[0.06] text-muted group-hover:text-ink')}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-ink">{s.label}</span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-muted">{s.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Quality */}
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Stream quality</h3>
              <Tip content="Simulcast sends multiple quality layers so viewers on slower connections still get a smooth stream.">
                <span className="cursor-help text-[11px] text-accent/90 underline decoration-accent/30 underline-offset-2">Adaptive simulcast on</span>
              </Tip>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PRESET_ORDER.map((id) => {
                const p = SCREEN_SHARE_PRESETS[id];
                const active = options.preset === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => updateOptions({ preset: id })}
                    className={cn(
                      'rounded-xl border px-3 py-2.5 text-left transition-all',
                      active ? 'border-accent/60 bg-accent/[0.12] ring-1 ring-accent/25' : 'border-white/[0.07] bg-white/[0.025] hover:border-white/20',
                    )}
                    aria-pressed={active}
                    data-testid={`screen-preset-${id}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-ink sm:text-sm">{p.label}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
                    </div>
                    <div className="mt-1 text-[11px] font-medium text-accent">{p.badge}</div>
                    <div className="mt-0.5 text-[10px] text-muted">{(p.maxBitrate / 1_000_000).toFixed(1)} Mbps max</div>
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
              <span className="text-[11px] text-muted">
                {options.preset === 'source'
                  ? 'Native resolution selected — sharpest for high-DPI displays.'
                  : 'Changing clarity and FPS caps updates live. Full resolution applies on the next share.'}
              </span>
              <button
                type="button"
                onClick={() => updateOptions({ preset: options.preset === 'source' ? '1080p60' : 'source' })}
                className={cn('rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors', options.preset === 'source' ? 'bg-accent text-on-accent' : 'bg-white/[0.06] text-ink hover:bg-white/[0.1]')}
              >
                {options.preset === 'source' ? 'Using native Source' : 'Use native Source'}
              </button>
            </div>
          </section>

          {/* Content tuning */}
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Prioritize</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => updateOptions({ contentMode: 'motion' })}
                className={cn('flex items-start gap-3 rounded-xl border p-3 text-left', options.contentMode === 'motion' ? 'border-accent/60 bg-accent/[0.1]' : 'border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.04]')}
              >
                <Zap className={cn('mt-0.5 h-4 w-4 shrink-0', options.contentMode === 'motion' ? 'text-accent' : 'text-muted')} />
                <span>
                  <span className="block text-xs font-semibold text-ink">Motion & games</span>
                  <span className="mt-0.5 block text-[11px] text-muted">Keeps frame rate fluid when bandwidth drops</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => updateOptions({ contentMode: 'detail' })}
                className={cn('flex items-start gap-3 rounded-xl border p-3 text-left', options.contentMode === 'detail' ? 'border-accent/60 bg-accent/[0.1]' : 'border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.04]')}
              >
                <Type className={cn('mt-0.5 h-4 w-4 shrink-0', options.contentMode === 'detail' ? 'text-accent' : 'text-muted')} />
                <span>
                  <span className="block text-xs font-semibold text-ink">Code, text & design</span>
                  <span className="mt-0.5 block text-[11px] text-muted">Keeps resolution sharp so small text stays readable</span>
                </span>
              </button>
            </div>
          </section>

          {/* Audio */}
          <section>
            <div className={cn('flex items-center justify-between gap-4 rounded-xl border p-3.5', options.audio ? 'border-accent/25 bg-accent/[0.06]' : 'border-white/[0.07] bg-white/[0.02]')}>
              <div className="flex items-start gap-3">
                <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', options.audio ? 'bg-accent/15 text-accent' : 'bg-white/[0.06] text-muted')}>
                  {options.audio ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                </span>
                <div>
                  <label htmlFor="share-audio-switch" className="text-xs font-semibold text-ink">Share sound</label>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                    Stereo 192 kbps media audio. For sound, pick a <strong className="font-medium text-ink/80">browser tab</strong> (check “Share tab audio”) or your <strong className="font-medium text-ink/80">entire screen</strong> on Windows.
                  </p>
                  {screenSharing && (
                    <p className="mt-1.5 text-[11px] font-medium text-amber-200/90">
                      {hasAudio ? 'Audio is being broadcast.' : 'Your current share has no audio track.'} Audio capture changes need a new capture session.
                    </p>
                  )}
                </div>
              </div>
              <Switch
                id="share-audio-switch"
                checked={options.audio}
                disabled={screenSharing}
                onCheckedChange={(v) => updateOptions({ audio: v })}
                aria-label="Share screen sound"
              />
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted/80">
              <Sparkles className="h-3 w-3 text-accent" /> Tip: use headphones and avoid playing your own stream out loud to prevent echo.
            </p>
          </section>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-white/[0.015] px-5 py-3.5">
          {screenSharing ? (
            <>
              <Button variant="destructive" size="sm" onClick={() => void stopScreenShare()} data-testid="stop-sharing-button">
                <Radio className="h-3.5 w-3.5" /> Stop sharing
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => void restart()} disabled={restarting} title="Reopen browser picker with the selected resolution and audio">
                  <RotateCcw className="h-3.5 w-3.5" /> {restarting ? 'Restarting…' : 'New screen / audio'}
                </Button>
                <Button variant="default" size="sm" onClick={() => setOpen(false)}>Done</Button>
              </div>
            </>
          ) : (
            <>
              <span className="flex items-center gap-1.5 text-[11px] text-muted">
                <Radio className="h-3 w-3 text-accent" /> {locationLabel}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
                <Button variant="default" onClick={() => void launch()} disabled={starting} data-testid="go-live-button">
                  <MonitorUp className="h-4 w-4" /> {starting ? 'Waiting for picker…' : 'Choose screen & Go Live'}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
