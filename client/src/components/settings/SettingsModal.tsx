import { useEffect, useRef, useState } from 'react';
import {
  UserRound, Mic, Speaker, Keyboard, Palette, Music, Shield, Lock, Crown, Globe, X, RotateCcw,
  Check, Copy, LogOut, Headphones, ShieldCheck, Loader2, RefreshCw, ArrowRight, BellRing, Play, Volume2,
} from 'lucide-react';
import { useStore, type SettingsSection } from '@/store/useStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/switch';
import { Tip, InfoLabel } from '@/components/ui/tooltip';
import { ProfileFields } from '@/components/modals/ProfileModal';
import { HotkeyRow, HotkeyCaptureButton } from './HotkeyCapture';
import { isWails, DEFAULT_SERVER_ORIGIN } from '@/services/http-client';
import { getClient } from '@/services/runtime';
import {
  deviceLabel, ensureMicPermission, listMediaDevices, playSpeakerTest, startMicTest, supportsSetSinkId,
} from '@/services/audio-devices';
import { canManageRolesOnServer, effectiveServerRole } from '@/services/server-permissions';
import { SOUND_CUE_LIST, playSoundCue, type SoundCueKind } from '@/services/sound-cues';
import { cn } from '@/lib/utils';
import type { Server, ServerMember, User } from '@/types/models';

const THEME_COLORS = [
  { label: 'Nebula green', hex: '#3A9A6C' },
  { label: 'Teal', hex: '#3F8E8C' },
  { label: 'Sky blue', hex: '#4B88D1' },
  { label: 'Violet', hex: '#8A7BC8' },
  { label: 'Rose', hex: '#C77D96' },
  { label: 'Amber', hex: '#C49A52' },
  { label: 'Coral', hex: '#D97757' },
  { label: 'Lime', hex: '#84A947' },
];

function SectionCard({ title, description, children, action }: { title: string; description?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/[0.07] bg-[#121412] p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {description && <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function ToggleRow({ label, description, tip, checked, onChange, disabled }: { label: string; description?: string; tip?: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        {tip ? <InfoLabel label={label} tip={tip} className={disabled ? '!text-muted' : ''} /> : <span className={cn('block text-xs font-medium', disabled ? 'text-muted' : 'text-ink')}>{label}</span>}
        {description && <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">{description}</span>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} />
    </div>
  );
}

const selectClass = 'h-11 w-full rounded-xl border border-white/[0.09] bg-bg px-3 text-xs text-ink focus:border-accent/50 focus:outline-none';

function VoiceVideoSettings() {
  const inputDeviceId = useStore((s) => s.inputDeviceId);
  const outputDeviceId = useStore((s) => s.outputDeviceId);
  const cameraDeviceId = useStore((s) => s.cameraDeviceId);
  const setInputDevice = useStore((s) => s.setInputDevice);
  const setOutputDevice = useStore((s) => s.setOutputDevice);
  const setCameraDevice = useStore((s) => s.setCameraDevice);
  const echoCancellation = useStore((s) => s.echoCancellation);
  const noiseSuppression = useStore((s) => s.noiseSuppression);
  const autoGainControl = useStore((s) => s.autoGainControl);
  const voiceBitrate = useStore((s) => s.voiceBitrate);
  const setAudioProcessing = useStore((s) => s.setAudioProcessing);
  const pushToTalk = useStore((s) => s.pushToTalk);
  const setPushToTalk = useStore((s) => s.setPushToTalk);
  const volume = useStore((s) => s.volume);
  const setVolume = useStore((s) => s.setVolume);
  const watchVolume = useStore((s) => s.watchVolume);
  const setWatchVolume = useStore((s) => s.setWatchVolume);
  const showToast = useStore((s) => s.showToast);

  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [permError, setPermError] = useState('');
  const [permBusy, setPermBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [level, setLevel] = useState(0);
  const [testError, setTestError] = useState('');
  const [speakerBusy, setSpeakerBusy] = useState(false);
  const [listening, setListening] = useState<string | null>(null);
  const stopTestRef = useRef<(() => void) | null>(null);

  const refreshDevices = async () => {
    try {
      const lists = await listMediaDevices();
      setInputs(lists.inputs);
      setOutputs(lists.outputs);
      setCameras(lists.cameras);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    void refreshDevices();
    const handler = () => { void refreshDevices(); };
    navigator.mediaDevices?.addEventListener?.('devicechange', handler);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', handler);
      stopTestRef.current?.();
      stopTestRef.current = null;
    };
  }, []);

  // Restart mic test cleanly when selected devices change while test is running.
  useEffect(() => {
    if (!testing) return;
    let cancelled = false;
    stopTestRef.current?.();
    stopTestRef.current = null;
    setTestError('');
    startMicTest({
      inputDeviceId: inputDeviceId || undefined,
      outputDeviceId: outputDeviceId || undefined,
      echoCancellation,
      noiseSuppression,
      onLevel: (v) => { if (!cancelled) setLevel(v); },
    }).then((stop) => {
      if (cancelled) { stop(); return; }
      stopTestRef.current = stop;
    }).catch((err) => {
      if (!cancelled) {
        setTestError(err instanceof Error ? err.message : 'Microphone could not be opened for testing.');
        setTesting(false);
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputDeviceId, outputDeviceId, testing]);

  const toggleMicTest = async () => {
    if (testing) {
      stopTestRef.current?.();
      stopTestRef.current = null;
      setTesting(false);
      setLevel(0);
      return;
    }
    setTestError('');
    setPermError('');
    setTesting(true);
  };

  const allowMic = async () => {
    setPermBusy(true);
    setPermError('');
    try {
      await ensureMicPermission(inputDeviceId || undefined);
      await refreshDevices();
      showToast('Microphone permission granted. Device names are now visible.', 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Permission was denied.';
      setPermError(`Could not access microphone: ${msg}. Check Windows/browser microphone privacy settings.`);
    } finally {
      setPermBusy(false);
    }
  };

  const testSpeaker = async () => {
    setSpeakerBusy(true);
    setTestError('');
    try {
      await playSpeakerTest(outputDeviceId || undefined);
    } catch (e) {
      setTestError(`Could not play test sound on this output device: ${e instanceof Error ? e.message : 'audio error'}`);
    } finally {
      window.setTimeout(() => setSpeakerBusy(false), 1100);
    }
  };

  const pttKey = useStore((s) => s.hotkeys.pushToTalk);
  const onListenPTT = (v: string | null) => setListening(v);
  const labelsMissing = inputs.length > 0 && inputs.every((d) => !d.label);
  const litBars = Math.round(level * 20);

  return (
    <div className="space-y-5" data-testid="voice-settings-section">
      <SectionCard
        title="Audio devices"
        description="Microphone and playback devices for this computer."
        action={
          <Button size="sm" variant="outline" onClick={() => void refreshDevices()}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        }
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="audio-input-select" className="mb-1.5 block text-xs font-semibold text-ink">Input device (microphone)</label>
            <div className="flex gap-2">
              <select
                id="audio-input-select"
                value={inputDeviceId}
                onChange={(e) => setInputDevice(e.target.value)}
                className={selectClass}
                data-testid="input-device-select"
              >
                <option value="">Default microphone</option>
                {inputs.filter((d) => d.deviceId !== 'default').map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>{deviceLabel(d, i, 'Microphone')}</option>
                ))}
                {inputDeviceId && !inputs.some((d) => d.deviceId === inputDeviceId) && (
                  <option value={inputDeviceId}>Selected microphone (unplugged?)</option>
                )}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="audio-output-select" className="mb-1.5 block text-xs font-semibold text-ink">Output device (headphones / speakers)</label>
            <select
              id="audio-output-select"
              value={outputDeviceId}
              onChange={(e) => setOutputDevice(e.target.value)}
              className={selectClass}
              data-testid="output-device-select"
            >
              <option value="">Default system output</option>
              {outputs.filter((d) => d.deviceId !== 'default').map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>{deviceLabel(d, i, 'Speaker')}</option>
              ))}
              {outputDeviceId && !outputs.some((d) => d.deviceId === outputDeviceId) && (
                <option value={outputDeviceId}>Selected output device (unplugged?)</option>
              )}
            </select>
            {!supportsSetSinkId() && (
              <p className="mt-1.5 text-[11px] text-amber-300/90">This browser can only use the default speaker. Use the Nebula desktop app, Chrome or Edge to choose an output.</p>
            )}
          </div>

          {(labelsMissing || permError) && (
            <div className="rounded-xl border border-white/[0.07] bg-bg/60 p-3.5">
              <p className="text-xs text-muted">Device names are hidden by your browser until microphone access is allowed once.</p>
              <Button size="sm" className="mt-2.5" onClick={() => void allowMic()} disabled={permBusy}>
                <Mic className="h-3.5 w-3.5" /> {permBusy ? 'Requesting...' : 'Allow microphone access'}
              </Button>
              {permError && <p className="mt-2 text-xs leading-relaxed text-danger">{permError}</p>}
            </div>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Mic test" description="Your voice loops back through the selected output so you can hear how you sound.">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant={testing ? 'secondary' : 'default'} onClick={() => void toggleMicTest()} data-testid="mic-test-button">
            <Mic className="h-4 w-4" /> {testing ? 'Stop mic test' : 'Start mic test'}
          </Button>
          <Button variant="outline" onClick={() => void testSpeaker()} disabled={speakerBusy} data-testid="speaker-test-button" title="Play a short chime through the selected output">
            <Speaker className="h-4 w-4" /> {speakerBusy ? 'Playing...' : 'Test speakers'}
          </Button>
        </div>
        <Tip content="Yellow bars mean loud input that may distort. Use headphones during mic test to avoid feedback.">
          <div className="mt-4 rounded-xl border border-white/[0.06] bg-bg/70 p-4" data-testid="mic-test-meter">
            <div className="flex h-5 items-center gap-1">
              {Array.from({ length: 20 }).map((_, i) => (
                <span
                  key={i}
                  className={cn('h-3 flex-1 rounded-sm transition-colors duration-75', i < litBars ? (i > 15 ? 'bg-amber-400' : 'bg-accent') : 'bg-white/[0.08]')}
                  data-testid="mic-meter-bar"
                />
              ))}
            </div>
            <p className="mt-2.5 text-xs text-muted">
              {testing ? (level > 0.04 ? 'Mic signal detected' : 'Listening... speak now') : 'Mic test is off'}
            </p>
          </div>
        </Tip>
        {testError && <p className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger">{testError}</p>}
      </SectionCard>

      <SectionCard title="Input mode">
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setPushToTalk(false)}
            aria-pressed={!pushToTalk}
            className={cn('rounded-xl border p-3.5 text-left transition-colors', !pushToTalk ? 'border-accent bg-accent/12' : 'border-white/[0.07] bg-bg/40 hover:border-white/15')}
          >
            <span className="block text-xs font-semibold text-ink">Voice activity</span>
            <span className="mt-1 block text-[11px] text-muted">Open mic when you speak.</span>
          </button>
          <button
            onClick={() => setPushToTalk(true)}
            aria-pressed={pushToTalk}
            className={cn('rounded-xl border p-3.5 text-left transition-colors', pushToTalk ? 'border-accent bg-accent/12' : 'border-white/[0.07] bg-bg/40 hover:border-white/15')}
          >
            <span className="block text-xs font-semibold text-ink">Push to talk</span>
            <span className="mt-1 block text-[11px] text-muted">Transmit while holding a key.</span>
          </button>
        </div>
        {pushToTalk && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-4 py-3">
            <span className="text-xs text-ink">Push to talk key</span>
            <HotkeyCaptureButton action="pushToTalk" listening={listening} onListen={onListenPTT} />
          </div>
        )}
      </SectionCard>

      <SectionCard title="Voice processing" description="Changes apply to your microphone in connected voice rooms.">
        <div className="divide-y divide-white/[0.05]">
          <ToggleRow label="Echo cancellation" tip="Stops your speakers or music from leaking back into your microphone. Keep on unless using headphones with a dedicated audio interface." checked={echoCancellation} onChange={(v) => setAudioProcessing({ echoCancellation: v })} />
          <ToggleRow label="Noise suppression" tip="Filters steady background sounds like fans, hum and keyboard clicks. Turning it off can make music through a mic sound more natural." checked={noiseSuppression} onChange={(v) => setAudioProcessing({ noiseSuppression: v })} />
          <ToggleRow label="Automatic gain control" tip="Automatically raises quiet speech and lowers sudden loud sounds." checked={autoGainControl} onChange={(v) => setAudioProcessing({ autoGainControl: v })} />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.05] pt-4">
          <InfoLabel label="Voice bitrate" tip="32 kbps saves bandwidth. 64 kbps sounds fuller on music and high-quality mics, at twice the audio upload rate." />
          <div className="flex gap-1 rounded-xl bg-bg p-1">
            {[32, 64].map((b) => (
              <button
                key={b}
                onClick={() => setAudioProcessing({ voiceBitrate: b })}
                title={b === 32 ? 'Lower bandwidth' : 'Higher clarity'}
                className={cn('rounded-lg px-3 py-1.5 text-xs font-medium', voiceBitrate === b ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink')}
              >
                {b} kbps
              </button>
            ))}
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Volumes">
        <div className="space-y-4">
          <div>
            <div className="flex justify-between text-xs"><span className="font-medium text-ink">Voice volume</span><span className="text-muted">{Math.round(volume * 100)}%</span></div>
            <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="mt-2 w-full" aria-label="Voice volume" />
          </div>
          <div>
            <div className="flex justify-between text-xs"><span className="font-medium text-ink">Music volume</span><span className="text-muted">{Math.round(watchVolume * 100)}%</span></div>
            <input type="range" min={0} max={1} step={0.05} value={watchVolume} onChange={(e) => setWatchVolume(Number(e.target.value))} className="mt-2 w-full" aria-label="Music volume in settings" />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Camera">
        <label htmlFor="camera-device-select" className="mb-1.5 block text-xs font-semibold text-ink">Camera device</label>
        <select id="camera-device-select" value={cameraDeviceId} onChange={(e) => setCameraDevice(e.target.value)} className={selectClass}>
          <option value="">Default camera</option>
          {cameras.filter((d) => d.deviceId !== 'default').map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>{deviceLabel(d, i, 'Camera')}</option>
          ))}
        </select>
      </SectionCard>
    </div>
  );
}


function SoundCuesSettings() {
  const soundCuesEnabled = useStore((s) => s.soundCuesEnabled);
  const setSoundCuesEnabled = useStore((s) => s.setSoundCuesEnabled);
  const soundCuesVolume = useStore((s) => s.soundCuesVolume);
  const setSoundCuesVolume = useStore((s) => s.setSoundCuesVolume);
  const soundCueToggles = useStore((s) => s.soundCueToggles);
  const setSoundCueToggle = useStore((s) => s.setSoundCueToggle);
  const previewSoundCue = useStore((s) => s.previewSoundCue);
  const outputDeviceId = useStore((s) => s.outputDeviceId);
  const [playingAll, setPlayingAll] = useState(false);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((t) => window.clearTimeout(t));
      timersRef.current = [];
    };
  }, []);

  const previewAll = () => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
    if (playingAll) { setPlayingAll(false); return; }
    setPlayingAll(true);
    SOUND_CUE_LIST.forEach((cue, i) => {
      const t = window.setTimeout(() => {
        void playSoundCue(cue.kind as SoundCueKind, { volume: soundCuesVolume, outputDeviceId: outputDeviceId || undefined, force: true });
        if (i === SOUND_CUE_LIST.length - 1) {
          const end = window.setTimeout(() => setPlayingAll(false), 500);
          timersRef.current.push(end);
        }
      }, i * 520);
      timersRef.current.push(t);
    });
  };

  return (
    <div className="space-y-5" data-testid="sound-cues-settings-section">
      <SectionCard
        title="Sound cues"
        description="Short sounds played on your selected output device when voice or chat events happen."
        action={<Switch checked={soundCuesEnabled} onCheckedChange={setSoundCuesEnabled} aria-label="Enable sound cues" />}
      >
        <div className="space-y-4">
          <div>
            <div className="flex justify-between text-xs">
              <span className="font-medium text-ink">Volume</span>
              <span className="text-muted">{Math.round(soundCuesVolume * 100)}%</span>
            </div>
            <input
              type="range" min={0} max={1} step={0.05} value={soundCuesVolume}
              onChange={(e) => setSoundCuesVolume(Number(e.target.value))}
              className="mt-2 w-full" aria-label="Sound cue volume"
            />
          </div>
          <div className="flex justify-end border-t border-white/[0.05] pt-4">
            <Button variant="outline" size="sm" onClick={previewAll} data-testid="sound-cues-preview-all" title="Play every sound cue in sequence">
              {playingAll ? <Volume2 className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {playingAll ? 'Stop preview' : 'Preview all'}
            </Button>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Events">
        <div className="divide-y divide-white/[0.05]">
          {SOUND_CUE_LIST.map((cue) => {
            const checked = Boolean(soundCueToggles[cue.kind]);
            return (
              <div key={cue.kind} className={cn('flex items-center justify-between gap-4 py-3', !checked && 'opacity-60')}>
                <Tip content={cue.description}>
                  <span className="cursor-help text-xs font-medium text-ink">{cue.label}</span>
                </Tip>
                <div className="flex shrink-0 items-center gap-2.5">
                  <Tip content={!soundCuesEnabled ? 'Sound cues are turned off; preview still plays' : `Preview ${cue.label}`}>
                    <Button
                      size="sm" variant="outline"
                      onClick={() => previewSoundCue(cue.kind)}
                      aria-label={`Preview ${cue.label} sound`}
                      data-testid={`sound-cue-preview-${cue.kind}`}
                    >
                      <Play className="h-3 w-3" />
                    </Button>
                  </Tip>
                  <Switch
                    checked={checked}
                    onCheckedChange={(v) => setSoundCueToggle(cue.kind, v)}
                    disabled={!soundCuesEnabled}
                    aria-label={`${cue.label} sound enabled`}
                    data-testid={`sound-cue-toggle-${cue.kind}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>
    </div>
  );
}

function AccountSettings() {
  const user = useStore((s) => s.user);
  const logoutAccount = useStore((s) => s.logoutAccount);
  const setModal = useStore((s) => s.setModal);
  const [logoutBusy, setLogoutBusy] = useState(false);

  return (
    <div className="space-y-5">
      <SectionCard title="Account overview">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.03] p-4">
          <div className="flex items-center gap-3">
            <Avatar name={user?.displayName || 'You'} avatarUrl={user?.avatarUrl} accentColor={user?.accentColor} size="md" isGuest={user?.isGuest} />
            <div>
              <p className="text-sm font-semibold text-ink">{user?.displayName} <span className="font-normal text-muted">@{user?.username}</span></p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <Badge tone={user?.isGuest ? 'guest' : 'accent'}>{user?.isGuest ? 'Guest pass' : 'Registered account'}</Badge>
                {user?.isSuperuser && <Badge tone="accent"><Crown className="h-3 w-3" /> Superuser</Badge>}
              </div>
            </div>
          </div>
          {user?.isGuest && (
            <Button size="sm" onClick={() => { setModal('settings', false); setModal('auth', true); }}>Sign in / create account</Button>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Edit profile" description="Changes save to your Nebula account and update your avatar across rooms.">
        <ProfileFields own={true} />
      </SectionCard>

      <SectionCard title="Session" description={user?.isGuest ? 'Your guest pass expires after 2 hours. Create an account to keep roles, friends, and DMs.' : 'Signing out ends this device session and returns you to a guest pass.'}>
        <Button
          variant="outline"
          disabled={logoutBusy}
          onClick={() => {
            setLogoutBusy(true);
            void logoutAccount().finally(() => setLogoutBusy(false));
          }}
          data-testid="settings-logout"
        >
          <LogOut className="h-4 w-4" /> {user?.isGuest ? 'Get a fresh guest session' : 'Log out of account'}
        </Button>
      </SectionCard>
    </div>
  );
}

function KeybindsSettings() {
  const resetHotkeys = useStore((s) => s.resetHotkeys);
  const [listening, setListening] = useState<string | null>(null);
  return (
    <SectionCard
      title="Shortcuts"
      description="Active outside text fields and open dialogs. Click a binding to change it; Esc cancels."
      action={<Tip content="Restore all default shortcuts"><Button size="sm" variant="outline" onClick={() => { resetHotkeys(); setListening(null); }}><RotateCcw className="h-3.5 w-3.5" /> Reset all</Button></Tip>}
    >
      <div className="divide-y divide-white/[0.06]">
        <HotkeyRow action="mute" label="Mute / unmute microphone" listening={listening} onListen={setListening} />
        <HotkeyRow action="deafen" label="Deafen / undeafen" listening={listening} onListen={setListening} />
        <HotkeyRow action="pushToTalk" label="Push to talk" description="Used only in Push to talk mode." listening={listening} onListen={setListening} />
        <HotkeyRow action="musicPlayPause" label="Play / pause music" listening={listening} onListen={setListening} />
        <HotkeyRow action="toggleMusic" label="Open Music panel" listening={listening} onListen={setListening} />
      </div>
    </SectionCard>
  );
}

function AppearanceSettings() {
  const reduceEffects = useStore((s) => s.reduceEffects);
  const setReduceEffects = useStore((s) => s.setReduceEffects);
  const accentTheme = useStore((s) => s.accentTheme);
  const setAccentTheme = useStore((s) => s.setAccentTheme);
  const uiZoom = useStore((s) => s.uiZoom);
  const setUiZoom = useStore((s) => s.setUiZoom);
  const musicThumbnails = useStore((s) => s.musicThumbnails);
  const setMusicThumbnails = useStore((s) => s.setMusicThumbnails);

  return (
    <div className="space-y-5">
      <SectionCard title="Theme accent">
        <div className="flex flex-wrap gap-3">
          {THEME_COLORS.map((c) => (
            <Tip key={c.hex} content={c.label}>
              <button
                onClick={() => setAccentTheme(c.hex)}
                aria-label={`Theme ${c.label}`}
                aria-pressed={accentTheme.toLowerCase() === c.hex.toLowerCase()}
                className={cn('flex h-11 w-11 items-center justify-center rounded-full transition-transform hover:scale-105', accentTheme.toLowerCase() === c.hex.toLowerCase() && 'ring-2 ring-white ring-offset-4 ring-offset-surface')}
                style={{ background: c.hex }}
              >
                {accentTheme.toLowerCase() === c.hex.toLowerCase() && <Check className="h-4 w-4 text-black/80" />}
              </button>
            </Tip>
          ))}
        </div>
      </SectionCard>
      <SectionCard title="Display">
        <div className="divide-y divide-white/[0.05]">
          <ToggleRow label="Reduce effects" tip="Turns off glass blur, glows and motion effects for better performance." checked={reduceEffects} onChange={setReduceEffects} />
          <ToggleRow label="Show music cover art" tip="Turn off to skip loading thumbnails on slow connections." checked={musicThumbnails} onChange={setMusicThumbnails} />
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-white/[0.05] pt-4">
          <InfoLabel label="Interface scale" tip="Scales the whole app interface. Saved on this device." />
          <div className="flex gap-1 rounded-xl bg-bg p-1">
            {[90, 100, 110, 120].map((z) => (
              <button key={z} onClick={() => setUiZoom(z)} className={cn('rounded-lg px-3 py-1.5 text-xs font-medium', uiZoom === z ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink')}>{z}%</button>
            ))}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

function MusicSettings() {
  const watchVolume = useStore((s) => s.watchVolume);
  const setWatchVolume = useStore((s) => s.setWatchVolume);
  const watchMuted = useStore((s) => s.watchMuted);
  const setWatchMuted = useStore((s) => s.setWatchMuted);
  const musicDucking = useStore((s) => s.musicDucking);
  const setMusicDucking = useStore((s) => s.setMusicDucking);
  const musicDuckLevel = useStore((s) => s.musicDuckLevel);
  const setMusicDuckLevel = useStore((s) => s.setMusicDuckLevel);
  const openMusicPanel = useStore((s) => s.openMusicPanel);
  const setModal = useStore((s) => s.setModal);

  return (
    <div className="space-y-5">
      <SectionCard
        title="Playback"
        description="These volume settings only affect what you hear on this device."
        action={<Tip content="Open the room music search and queue"><Button size="sm" onClick={() => { setModal('settings', false); openMusicPanel(); }}>Open Music</Button></Tip>}
      >
        <ToggleRow label="Mute music" checked={watchMuted} onChange={setWatchMuted} />
        <div className="py-3">
          <div className="flex justify-between text-xs"><span className="font-medium text-ink">Music volume</span><span className="text-muted">{Math.round(watchVolume * 100)}%</span></div>
          <input type="range" min={0} max={1} step={0.05} value={watchVolume} onChange={(e) => setWatchVolume(Number(e.target.value))} className="mt-2 w-full" aria-label="Music volume preference" />
        </div>
        <div className="border-t border-white/[0.05]">
          <ToggleRow label="Duck music when someone speaks" tip="Temporarily lowers music while people you can hear are speaking." checked={musicDucking} onChange={setMusicDucking} />
          {musicDucking && (
            <div className="pb-2">
              <div className="flex justify-between text-xs"><span className="text-muted">Volume while speaking</span><span className="text-muted">{Math.round(musicDuckLevel * 100)}%</span></div>
              <input type="range" min={0.05} max={0.8} step={0.05} value={musicDuckLevel} onChange={(e) => setMusicDuckLevel(Number(e.target.value))} className="mt-2 w-full" aria-label="Music ducking level" title="Music volume level while someone is speaking" />
            </div>
          )}
        </div>
      </SectionCard>
    </div>
  );
}

function RolesOverviewSettings() {
  const servers = useStore((s) => s.servers);
  const activeServerId = useStore((s) => s.activeServerId);
  const user = useStore((s) => s.user);
  const assignRole = useStore((s) => s.assignRole);
  const openServerSettings = useStore((s) => s.openServerSettings);
  const setModal = useStore((s) => s.setModal);
  const showToast = useStore((s) => s.showToast);

  const [selectedId, setSelectedId] = useState(activeServerId || servers[0]?.id || '');
  const [members, setMembers] = useState<ServerMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<'admin' | 'member'>('admin');
  const [busy, setBusy] = useState(false);
  const [memberFilter, setMemberFilter] = useState('');

  useEffect(() => {
    if (!selectedId && servers[0]) setSelectedId(servers[0].id);
  }, [servers, selectedId]);

  const loadList = async (sid: string) => {
    if (!sid) return;
    setLoading(true);
    try { setMembers(await getClient().listMembers(sid)); } catch { setMembers([]); }
    finally { setLoading(false); }
  };

  useEffect(() => { void loadList(selectedId); }, [selectedId]);

  const server: Server | undefined = servers.find((s) => s.id === selectedId);
  const canManage = canManageRolesOnServer(server, user);
  const myEffective = effectiveServerRole(server, user);
  const filtered = members.filter((m) => `${m.displayName} ${m.username}`.toLowerCase().includes(memberFilter.toLowerCase()));

  const copyInvite = (code: string) => {
    void navigator.clipboard?.writeText(code);
    showToast('Invite code copied', 'success');
  };

  const submitRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !selectedId) return;
    setBusy(true);
    const ok = await assignRole(selectedId, username.trim(), role);
    setBusy(false);
    if (ok) { setUsername(''); await loadList(selectedId); }
  };

  return (
    <div className="space-y-5" data-testid="roles-overview-settings">
      <SectionCard title="Server roles" description="Admins manage settings, planets and roles. The server creator is always an Admin.">
        <label className="mb-1.5 block text-xs font-semibold text-ink">Server</label>
        <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} className={selectClass} data-testid="roles-server-select">
          {servers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.isPublic ? '' : ' (Private)'}</option>)}
        </select>

        {server && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted">Your role:</span>
              <Badge tone={myEffective === 'admin' ? 'accent' : 'neutral'}>{myEffective === 'admin' ? 'Admin' : myEffective === 'member' ? 'Member' : 'Visitor'}</Badge>
              {user?.isSuperuser && <Badge tone="accent"><Crown className="h-3 w-3" /> Superuser</Badge>}
            </div>
            <div className="flex items-center gap-2">
              {server.inviteCode && (
                <Tip content={`Copy invite code ${server.inviteCode}`}>
                  <button onClick={() => copyInvite(server.inviteCode)} className="flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 font-mono text-[11px] text-ink hover:border-accent/40">
                    <Copy className="h-3 w-3 text-muted" /> {server.inviteCode}
                  </button>
                </Tip>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  if (server.id !== useStore.getState().activeServerId) await useStore.getState().selectServer(server.id);
                  setModal('settings', false);
                  openServerSettings('roles');
                }}
                data-testid="open-server-roles-page"
              >
                Open server roles <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </SectionCard>

      {server && canManage && (
        <SectionCard title="Set a role by username" description={user?.isSuperuser ? 'Superusers can assign roles to registered non-members too.' : 'For people who have already joined this server.'}>
          <form onSubmit={(e) => void submitRole(e)} className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username (without @) or user ID" className="flex-1" required data-testid="role-username-input" />
              <select value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'member')} className={cn(selectClass, 'sm:w-32')}>
                <option value="admin">Admin</option>
                <option value="member">Member</option>
              </select>
              <Button type="submit" disabled={busy || !username.trim()} data-testid="assign-role-submit">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Shield className="h-4 w-4" />} Set role
              </Button>
            </div>
            <p className="text-[11px] text-muted">Guests cannot receive permanent server roles until they create an account.</p>
          </form>
        </SectionCard>
      )}

      {server && (
        <SectionCard title={`Members on ${server.name}`} action={loading ? <Loader2 className="h-4 w-4 animate-spin text-accent" /> : <span className="text-xs text-muted">{members.length} people</span>}>
          <input value={memberFilter} onChange={(e) => setMemberFilter(e.target.value)} placeholder="Filter members..." className="mb-3 h-9 w-full rounded-lg border border-white/[0.08] bg-bg px-3 text-xs text-ink focus:border-accent/50 focus:outline-none" />
          <div className="max-h-72 space-y-1.5 overflow-y-auto">
            {filtered.map((m) => {
              const lockedCreator = m.isOwner || m.userId === server.ownerId;
              return (
                <div key={m.userId} className="flex items-center gap-3 rounded-xl bg-white/[0.025] px-3 py-2">
                  <Avatar name={m.displayName} avatarUrl={m.avatarUrl} accentColor={m.accentColor} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink">
                      {m.displayName} {m.isSuperuser && <Crown className="inline h-3 w-3 text-accent" />}
                    </p>
                    <p className="truncate text-[10px] text-muted">@{m.username}{lockedCreator ? ' · Server creator' : ''}</p>
                  </div>
                  {canManage && !lockedCreator ? (
                    <select
                      value={m.role === 'admin' ? 'admin' : 'member'}
                      onChange={(e) => {
                        void useStore.getState().setMemberRole(selectedId, m.userId, e.target.value as 'admin' | 'member').then((ok) => { if (ok) void loadList(selectedId); });
                      }}
                      className="h-8 rounded-lg border border-white/[0.09] bg-bg px-2 text-xs text-ink"
                      aria-label={`Role for ${m.displayName}`}
                    >
                      <option value="admin">Admin</option>
                      <option value="member">Member</option>
                    </select>
                  ) : (
                    <Badge tone={m.role === 'admin' ? 'accent' : 'neutral'}>{m.role === 'admin' ? 'Admin' : 'Member'}</Badge>
                  )}
                </div>
              );
            })}
            {!filtered.length && <p className="py-4 text-center text-xs text-muted">{loading ? 'Loading...' : 'No members match.'}</p>}
          </div>
        </SectionCard>
      )}
    </div>
  );
}

function SuperuserSettings() {
  const user = useStore((s) => s.user);
  const servers = useStore((s) => s.servers);
  const assignRole = useStore((s) => s.assignRole);
  const showToast = useStore((s) => s.showToast);

  const [allServers, setAllServers] = useState<Server[]>(servers);
  const [serverId, setServerId] = useState('');
  const [members, setMembers] = useState<ServerMember[]>([]);
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<'admin' | 'member'>('admin');
  const [busy, setBusy] = useState(false);
  const [superusers, setSuperusers] = useState<User[]>([]);
  const [suTarget, setSuTarget] = useState('');
  const [suBusy, setSuBusy] = useState(false);

  useEffect(() => {
    void getClient().listAllServers().then((list) => {
      setAllServers(list);
      if (!serverId && list.length) setServerId(list[0].id);
    }).catch(() => {
      if (!serverId && servers[0]) setServerId(servers[0].id);
    });
    void getClient().listSuperusers().then(setSuperusers).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!serverId) return;
    void getClient().listMembers(serverId).then(setMembers).catch(() => setMembers([]));
  }, [serverId, busy]);

  const refreshSuperusers = async () => {
    try { setSuperusers(await getClient().listSuperusers()); } catch { /* ignore */ }
  };

  const onGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !serverId) return;
    setBusy(true);
    const ok = await assignRole(serverId, username.trim(), role);
    setBusy(false);
    if (ok) {
      setUsername('');
      void getClient().listMembers(serverId).then(setMembers).catch(() => {});
    }
  };

  const onToggleSuperuser = async (target: string, value: boolean) => {
    setSuBusy(true);
    try {
      await getClient().setSuperuser({ usernameOrId: target, isSuperuser: value });
      showToast(value ? `${target} is now a Superuser` : `${target} is no longer a Superuser`, 'success');
      await refreshSuperusers();
      if (value) setSuTarget('');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not update superuser access.', 'error');
    } finally {
      setSuBusy(false);
    }
  };

  if (!user?.isSuperuser) return <p className="text-sm text-muted">Superuser access required.</p>;

  return (
    <div className="space-y-5" data-testid="superuser-settings">
      <SectionCard title="Assign roles in any server" description="Superusers can assign roles on any server, including servers they have not joined.">
        <label className="mb-1.5 block text-xs font-semibold text-ink">Target server</label>
        <select value={serverId} onChange={(e) => setServerId(e.target.value)} className={selectClass} data-testid="superuser-server-select">
          {allServers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.isPublic ? '' : ' (Private)'}</option>)}
        </select>

        <form onSubmit={(e) => void onGrant(e)} className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username (without @)" required className="flex-1" data-testid="superuser-role-username" />
          <select value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'member')} className={cn(selectClass, 'sm:w-32')}>
            <option value="admin">Admin</option>
            <option value="member">Member</option>
          </select>
          <Button type="submit" disabled={busy || !username.trim() || !serverId} data-testid="superuser-role-submit">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Give role'}
          </Button>
        </form>

        <div className="mt-4 max-h-60 space-y-1.5 overflow-y-auto">
          {members.map((m) => (
            <div key={m.userId} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.025] px-3 py-2 text-xs">
              <span className="truncate text-ink">{m.displayName} <span className="text-muted">@{m.username}</span>{m.isOwner ? ' (creator)' : ''}</span>
              {m.isOwner ? (
                <Badge tone="accent">Admin</Badge>
              ) : (
                <Tip content={m.role === 'admin' ? `Demote ${m.displayName} to Member` : `Promote ${m.displayName} to Admin`}>
                  <button
                    onClick={() => {
                      setBusy(true);
                      void getClient().setMemberRole(serverId, m.userId, m.role === 'admin' ? 'member' : 'admin')
                        .then(() => getClient().listMembers(serverId))
                        .then((list) => { setMembers(list); showToast('Role updated', 'success'); })
                        .catch((e) => showToast(e instanceof Error ? e.message : 'Role update failed', 'error'))
                        .finally(() => setBusy(false));
                    }}
                    className={cn('rounded-md px-2.5 py-1 text-[11px] font-medium', m.role === 'admin' ? 'bg-accent/15 text-accent' : 'bg-white/[0.06] text-muted hover:text-ink')}
                  >
                    {m.role === 'admin' ? 'Admin' : 'Member'}
                  </button>
                </Tip>
              )}
            </div>
          ))}
          {!members.length && <p className="py-3 text-center text-xs text-muted">No members listed.</p>}
        </div>
      </SectionCard>

      <SectionCard
        title="Superuser accounts"
        action={<InfoLabel label="" tip="Only Superusers can see or change this list. Names configured on the server are re-granted when the server restarts." />}
      >
        <div className="space-y-1.5">
          {superusers.map((su) => (
            <div key={su.id} className="flex items-center justify-between rounded-lg bg-white/[0.025] px-3 py-2">
              <span className="text-xs text-ink">{su.displayName} <span className="text-muted">@{su.username}</span></span>
              {su.id !== user.id ? (
                <Tip content={`Revoke Superuser access from @${su.username}`} wrapTrigger={suBusy}>
                  <Button size="sm" variant="ghost" disabled={suBusy} onClick={() => void onToggleSuperuser(su.username, false)}>Revoke</Button>
                </Tip>
              ) : <Badge tone="accent">You</Badge>}
            </div>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (suTarget.trim()) void onToggleSuperuser(suTarget.trim(), true); }} className="mt-3 flex gap-2">
          <Input value={suTarget} onChange={(e) => setSuTarget(e.target.value)} placeholder="Username to grant Superuser" className="flex-1" />
          <Button type="submit" variant="outline" disabled={suBusy || !suTarget.trim()}><Crown className="h-3.5 w-3.5" /> Grant</Button>
        </form>
      </SectionCard>
    </div>
  );
}

function PrivacySettings() {
  const user = useStore((s) => s.user);
  const session = useStore((s) => s.session);
  const userAudioPrefs = useStore((s) => s.userAudioPrefs);
  const rooms = useStore((s) => s.rooms);
  const members = useStore((s) => s.members);
  const setUserVolume = useStore((s) => s.setUserVolume);
  const toggleUserMute = useStore((s) => s.toggleUserMute);

  const adjusted = Object.entries(userAudioPrefs).filter(([, p]) => p.muted || Math.abs(p.volume - 1) > 0.01);
  const nameFor = (uid: string) => {
    for (const r of rooms) {
      const p = r.participants.find((x) => x.userId === uid);
      if (p) return p.displayName;
    }
    const m = members.find((x) => x.userId === uid);
    return m?.displayName || `User ${uid.slice(0, 8)}`;
  };

  return (
    <div className="space-y-5">
      <SectionCard title="Session">
        <div className="space-y-2 text-xs text-ink">
          <p><span className="text-muted">Account:</span> {user?.isGuest ? 'Guest' : 'Registered'}</p>
          {user?.isGuest && user.guestExpiresAt && <p><span className="text-muted">Guest pass expires:</span> {new Date(user.guestExpiresAt).toLocaleString()}</p>}
          {user?.isGuest && (
            <ul className="mt-3 space-y-1 rounded-xl bg-white/[0.03] p-3 text-muted">
              {session?.limits.map((l) => <li key={l}>- {l}</li>)}
            </ul>
          )}
        </div>
      </SectionCard>

      <SectionCard
        title="Local audio overrides"
        description="Saved only on this device and only affect what you hear. Devices, hotkeys and volumes are also local."
        action={adjusted.length ? <Button size="sm" variant="ghost" onClick={() => adjusted.forEach(([id, p]) => { if (p.muted) toggleUserMute(id); setUserVolume(id, 1); })}>Reset all</Button> : undefined}
      >
        {!adjusted.length ? (
          <p className="text-xs text-muted">No mutes or volume changes. Right-click a person to adjust their volume.</p>
        ) : (
          <div className="space-y-1.5">
            {adjusted.map(([id, p]) => (
              <div key={id} className="flex items-center justify-between rounded-lg bg-white/[0.025] px-3 py-2 text-xs">
                <span className="text-ink">{nameFor(id)}</span>
                <div className="flex items-center gap-2">
                  <span className="text-muted">{p.muted ? 'Muted' : `${Math.round(p.volume * 100)}%`}</span>
                  {p.muted && <Button size="sm" variant="outline" onClick={() => toggleUserMute(id)}>Unmute</Button>}
                  <Button size="sm" variant="ghost" onClick={() => { if (p.muted) toggleUserMute(id); setUserVolume(id, 1); }}>Reset</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

function ConnectionSettings() {
  const apiOrigin = useStore((s) => s.apiOrigin);
  const connectionStatus = useStore((s) => s.connectionStatus);
  const liveKitConnected = useStore((s) => s.liveKitConnected);
  const pingMs = useStore((s) => s.pingMs);
  const mode = useStore((s) => s.mode);
  const connectToOrigin = useStore((s) => s.connectToOrigin);
  const switchToDemo = useStore((s) => s.switchToDemo);
  const [busy, setBusy] = useState(false);

  const fullOrigin = apiOrigin || DEFAULT_SERVER_ORIGIN;
  const host = (() => { try { return new URL(fullOrigin).host || fullOrigin; } catch { return fullOrigin; } })();
  const statusLabel = connectionStatus === 'online' ? 'Online' : connectionStatus === 'connecting' ? 'Connecting' : connectionStatus === 'demo' ? 'Demo' : 'Offline';

  return (
    <div className="space-y-5">
      <SectionCard title="Server connection">
        <div className="space-y-3 rounded-xl bg-white/[0.03] p-4 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted">Server</span>
            <Tip content={fullOrigin}>
              <span className="cursor-help truncate font-mono text-ink">{host}</span>
            </Tip>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted">Server link</span>
            <Badge tone={connectionStatus === 'online' ? 'live' : 'guest'}>{statusLabel}</Badge>
          </div>
          <div className="flex items-center justify-between">
            <InfoLabel label="Voice link" tip="Whether your microphone and voice audio are connected to the room's media server." />
            <span className="text-ink">{mode === 'demo' ? 'Simulated' : liveKitConnected ? 'Connected' : 'Not connected'}</span>
          </div>
          <div className="flex items-center justify-between">
            <InfoLabel label="Server ping" tip="Round-trip time to the server API, measured every 10 seconds. Voice packets use a separate connection." />
            <span className="font-mono text-ink">{pingMs !== null ? `${pingMs} ms` : '-- ms'}</span>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Tip content={mode === 'demo' ? 'Exit demo mode and connect to the live server' : 'Disconnect and reconnect to the server'} wrapTrigger={busy}>
            <Button variant="outline" disabled={busy} onClick={() => { setBusy(true); void connectToOrigin().finally(() => setBusy(false)); }}>
              <RotateCcw className="h-3.5 w-3.5" /> {mode === 'demo' ? 'Connect to live server' : 'Reconnect'}
            </Button>
          </Tip>
          {mode !== 'demo' && (
            <Button variant="ghost" onClick={() => { useStore.getState().setModal('settings', false); void switchToDemo(false); }} title="Explore simulated rooms and people without connecting">
              Try demo mode
            </Button>
          )}
        </div>
      </SectionCard>
    </div>
  );
}

export function SettingsModal() {
  const open = useStore((s) => s.openModal.settings);
  const setModal = useStore((s) => s.setModal);
  const tab = useStore((s) => s.settingsTab);
  const openSettings = useStore((s) => s.openSettings);
  const user = useStore((s) => s.user);
  const close = () => setModal('settings', false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Ignore Escape while capturing a hotkey binding (button handles it).
      if (e.key !== 'Escape') return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const nav: Array<{ id: SettingsSection; label: string; icon: typeof Mic }> = [
    { id: 'account', label: 'My Account', icon: UserRound },
    { id: 'voice', label: 'Voice & Video', icon: Mic },
    { id: 'sounds', label: 'Sound Cues', icon: BellRing },
    { id: 'keybinds', label: 'Keybinds', icon: Keyboard },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'music', label: 'Music', icon: Music },
    { id: 'roles', label: 'Server Roles', icon: Shield },
    { id: 'privacy', label: 'Privacy & Sessions', icon: Lock },
  ];
  if (user?.isSuperuser) nav.push({ id: 'superuser', label: 'Superuser', icon: Crown });
  nav.push({ id: 'connection', label: 'Connection', icon: Globe });

  const titles: Record<SettingsSection, string> = {
    account: 'My Account',
    voice: 'Voice & Video',
    sounds: 'Sound Cues',
    keybinds: 'Keybinds',
    appearance: 'Appearance',
    music: 'Music',
    roles: 'Server Roles',
    privacy: 'Privacy & Sessions',
    superuser: 'Superuser',
    connection: 'Connection',
  };

  return (
    <div
      className="fixed right-0 bottom-0 left-0 z-[70] flex bg-[#0D0F0D] text-ink"
      style={{ top: isWails() ? 36 : 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Nebula settings"
      data-testid="full-settings-page"
    >
      {/* Left settings navigation */}
      <aside className="flex w-[232px] shrink-0 flex-col justify-between overflow-y-auto border-r border-white/[0.06] bg-[#0A0C0A] px-4 py-7">
        <div>
          <p className="px-3 pb-3 text-[10px] font-semibold uppercase tracking-wider text-muted/70">User settings</p>
          <nav className="space-y-1" aria-label="Settings sections">
            {nav.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => openSettings(item.id)}
                  className={cn(
                    'flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-xs font-medium transition-colors',
                    active ? 'bg-raised text-ink ring-1 ring-accent/25' : 'text-muted hover:bg-white/[0.04] hover:text-ink',
                    item.id === 'superuser' && 'mt-2 border border-accent/15',
                  )}
                  aria-current={active ? 'page' : undefined}
                  data-testid={`settings-nav-${item.id}`}
                >
                  <Icon className={cn('h-4 w-4 shrink-0', active && 'text-accent')} />
                  <span className="truncate">{item.label}</span>
                  {item.id === 'superuser' && <Crown className="ml-auto h-3 w-3 text-accent" />}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-8 space-y-2 border-t border-white/[0.06] pt-4">
          <button
            onClick={() => {
              close();
              if (user?.isGuest) useStore.getState().setModal('auth', true);
              else void useStore.getState().logoutAccount();
            }}
            className="flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-xs font-medium text-danger/90 transition-colors hover:bg-danger/10"
          >
            <LogOut className="h-3.5 w-3.5" /> {user?.isGuest ? 'Switch account' : 'Log out'}
          </button>
          <p className="truncate px-3 text-[10px] text-muted/60">{user?.isGuest ? 'Guest session' : `@${user?.username || ''}`}</p>
        </div>
      </aside>

      {/* Main content column */}
      <div className="min-w-0 flex-1 overflow-y-auto" data-testid="settings-content-scroll">
        <div className="mx-auto w-full max-w-[780px] px-8 py-10">
          <div className="mb-6 flex items-start justify-between gap-4">
            <h2 className="text-xl font-bold tracking-tight text-ink">{titles[tab]}</h2>
            <button onClick={close} className="group flex flex-col items-center gap-1 text-muted hover:text-ink" aria-label="Close settings" data-testid="close-settings-button">
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.03] transition-colors group-hover:border-accent/50">
                <X className="h-5 w-5" />
              </span>
              <span className="text-[9px] font-bold tracking-wider">ESC</span>
            </button>
          </div>

          {tab === 'voice' && <VoiceVideoSettings />}
          {tab === 'sounds' && <SoundCuesSettings />}
          {tab === 'account' && <AccountSettings />}
          {tab === 'keybinds' && <KeybindsSettings />}
          {tab === 'appearance' && <AppearanceSettings />}
          {tab === 'music' && <MusicSettings />}
          {tab === 'roles' && <RolesOverviewSettings />}
          {tab === 'privacy' && <PrivacySettings />}
          {tab === 'superuser' && user?.isSuperuser && <SuperuserSettings />}
          {tab === 'connection' && <ConnectionSettings />}
        </div>
      </div>
    </div>
  );
}
