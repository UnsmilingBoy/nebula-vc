import { useEffect, useRef, useState } from 'react';
import { Lock, UserRound, SlidersHorizontal, ShieldAlert, Upload, RotateCcw, Keyboard } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Avatar } from '@/components/ui/avatar';
import { useStore } from '@/store/useStore';
import { formatHotkey, type HotkeyMap } from '@/services/hotkeys';
import { cn } from '@/lib/utils';

const COLORS = ['#3A9A6C', '#3F8E8C', '#5589C7', '#8A7BC8', '#C77D96', '#C49A52', '#6AA67A', '#9AA3A8'];

function ProfileFields({ own }: { own: boolean }) {
  const user = useStore((s) => s.user);
  const profileUser = useStore((s) => s.profileUser);
  const target = own ? user : profileUser;
  const [displayName, setDisplayName] = useState(target?.displayName || '');
  const [avatarUrl, setAvatarUrl] = useState(target?.avatarUrl || '');
  const [bio, setBio] = useState(target?.bio || '');
  const [pronouns, setPronouns] = useState(target?.pronouns || '');
  const [customStatus, setCustomStatus] = useState(target?.customStatus || '');
  const [accentColor, setAccentColor] = useState(target?.accentColor || COLORS[0]);
  const [bannerUrl, setBannerUrl] = useState(target?.bannerUrl || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDisplayName(target?.displayName || '');
    setAvatarUrl(target?.avatarUrl || '');
    setBio(target?.bio || '');
    setPronouns(target?.pronouns || '');
    setCustomStatus(target?.customStatus || '');
    setAccentColor(target?.accentColor || COLORS[0]);
    setBannerUrl(target?.bannerUrl || '');
    setError('');
  }, [target?.id]);

  if (!target) return null;
  const isGuestTarget = Boolean(target.isGuest);
  const locked = own && isGuestTarget;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (locked) await useStore.getState().saveProfile({ displayName, accentColor });
      else await useStore.getState().saveProfile({ displayName, avatarUrl, bio, pronouns, customStatus, accentColor, bannerUrl });
      useStore.getState().showToast('Profile saved', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="pb-1">
        <div className="h-20 overflow-hidden rounded-xl border border-white/[0.07]" style={{ background: bannerUrl ? undefined : `linear-gradient(120deg, ${accentColor}30, #191d1a 70%)` }}>
          {bannerUrl && <img src={bannerUrl} alt="" className="h-full w-full object-cover" />}
        </div>
        <div className="flex items-end justify-between px-3 -mt-6">
          <Avatar name={displayName || target.displayName} avatarUrl={avatarUrl} accentColor={accentColor} size="lg" isGuest={isGuestTarget} />
          <span className="text-xs text-muted">@{target.username}</span>
        </div>
      </div>

      {!own ? (
        <div className="space-y-2 rounded-xl border border-white/[0.07] bg-raised/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-ink">{target.displayName}</h3>
            {target.isGuest && <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-[10px] text-amber-200">Guest</span>}
          </div>
          {target.pronouns && <p className="text-xs text-muted">{target.pronouns}</p>}
          {target.customStatus && <p className="text-xs text-accent">{target.customStatus}</p>}
          {target.bio && <p className="pt-1 text-xs leading-relaxed text-ink/85">{target.bio}</p>}
          {target.id !== user?.id && (
            <div className="pt-2">
              {!target.isGuest && !user?.isGuest ? (
                <Button size="sm" onClick={() => { useStore.getState().setModal('profile', false); void useStore.getState().openDirectDM(target.username); }}>Message</Button>
              ) : (
                <p className="text-xs text-muted">Sign in to message privately.</p>
              )}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={save} className="space-y-3.5">
          {locked && (
            <div className="rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs">
              <p className="flex items-center gap-1.5 font-medium text-amber-200"><ShieldAlert className="h-4 w-4" /> Guest account</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">You can change your name and color. Guest access lasts 2 hours.</p>
              <Button type="button" size="sm" className="mt-2.5" onClick={() => { useStore.getState().setModal('profile', false); useStore.getState().setModal('auth', true); }}>Create an account</Button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-ink">Display name</span>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={32} required />
            </label>
            <label className="block">
              <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">Pronouns {locked && <Lock className="h-3 w-3 text-muted" />}</span>
              <Input value={pronouns} onChange={(e) => setPronouns(e.target.value)} disabled={locked} placeholder="they/them" maxLength={40} />
            </label>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-ink">Accent color</span>
            <div className="flex flex-wrap gap-2.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAccentColor(c)}
                  className={cn('h-7 w-7 rounded-full transition-transform', accentColor === c && 'scale-110 ring-2 ring-accent ring-offset-2 ring-offset-surface')}
                  style={{ background: c }}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
          </div>

          <label className="block">
            <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">Avatar URL {locked && <Lock className="h-3 w-3 text-muted" />}</span>
            <div className="flex items-center gap-2">
              <Input value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} disabled={locked} placeholder="https://..." className="min-w-0 flex-1" />
              <Button type="button" variant="secondary" size="sm" className="h-10 shrink-0" disabled={locked} onClick={() => fileRef.current?.click()}><Upload className="h-3.5 w-3.5" /> Upload</Button>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                useStore.getState().uploadAvatar(f).then(() => setAvatarUrl(useStore.getState().user?.avatarUrl || '')).catch((err) => setError(err instanceof Error ? err.message : 'Upload failed'));
              }} />
            </div>
          </label>

          <label className="block">
            <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">Status {locked && <Lock className="h-3 w-3 text-muted" />}</span>
            <Input value={customStatus} onChange={(e) => setCustomStatus(e.target.value)} disabled={locked} placeholder="At my desk" maxLength={128} />
          </label>

          <label className="block">
            <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">About {locked && <Lock className="h-3 w-3 text-muted" />}</span>
            <Textarea value={bio} onChange={(e) => setBio(e.target.value)} disabled={locked} maxLength={320} rows={2} placeholder="A little about you" />
          </label>

          <label className="block">
            <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">Banner image URL {locked && <Lock className="h-3 w-3 text-muted" />}</span>
            <Input value={bannerUrl} onChange={(e) => setBannerUrl(e.target.value)} disabled={locked} placeholder="Optional image link" />
          </label>

          {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
          <Button type="submit" disabled={busy} className="w-full">{busy ? 'Saving...' : 'Save changes'}</Button>
        </form>
      )}
    </div>
  );
}

function HotkeyRow({ action, label, listening, onListen }: { action: keyof HotkeyMap; label: string; listening: string | null; onListen: (a: keyof HotkeyMap | null) => void }) {
  const hotkeys = useStore((s) => s.hotkeys);
  const setHotkey = useStore((s) => s.setHotkey);
  const showToast = useStore((s) => s.showToast);
  const active = listening === action;

  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="text-xs text-ink">{label}</span>
      <button
        type="button"
        data-testid={`hotkey-${action}`}
        onClick={() => onListen(active ? null : action)}
        onKeyDown={(e) => {
          if (!active) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') { onListen(null); return; }
          const ok = setHotkey(action, e.code);
          if (!ok) showToast('That key is already used or cannot be bound.', 'error');
          onListen(null);
        }}
        onBlur={() => { if (active) onListen(null); }}
        className={cn(
          'min-w-[96px] rounded-md border px-2.5 py-1.5 text-center font-mono text-xs transition-colors',
          active ? 'border-accent bg-accent/15 text-accent' : 'border-white/[0.07] bg-bg/60 text-ink hover:border-accent/40',
        )}
      >
        {active ? 'Press a key...' : formatHotkey(hotkeys[action])}
      </button>
    </div>
  );
}

function PreferencesPanel() {
  const reduceEffects = useStore((s) => s.reduceEffects);
  const setReduceEffects = useStore((s) => s.setReduceEffects);
  const pushToTalk = useStore((s) => s.pushToTalk);
  const setPushToTalk = useStore((s) => s.setPushToTalk);
  const volume = useStore((s) => s.volume);
  const setVolume = useStore((s) => s.setVolume);
  const watchVolume = useStore((s) => s.watchVolume);
  const setWatchVolume = useStore((s) => s.setWatchVolume);
  const resetHotkeys = useStore((s) => s.resetHotkeys);
  const mode = useStore((s) => s.mode);
  const connectionStatus = useStore((s) => s.connectionStatus);
  const connectToOrigin = useStore((s) => s.connectToOrigin);
  const [listening, setListening] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-white/[0.07] bg-raised/40 p-3.5">
        <label className="flex items-center justify-between gap-3">
          <span>
            <span className="block text-xs font-medium text-ink">Push to talk</span>
            <span className="mt-0.5 block text-[11px] text-muted">Off by default (open mic). Turn on to talk only while holding the key.</span>
          </span>
          <Switch checked={pushToTalk} onCheckedChange={setPushToTalk} aria-label="Push to talk mode" />
        </label>
      </div>

      <div className="space-y-3 rounded-xl border border-white/[0.07] bg-raised/40 p-3.5">
        <div>
          <div className="flex justify-between text-xs"><span className="font-medium text-ink">Voice volume</span><span className="text-muted">{Math.round(volume * 100)}%</span></div>
          <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="mt-2 w-full" aria-label="Voice volume" />
        </div>
        <div>
          <div className="flex justify-between text-xs"><span className="font-medium text-ink">Music volume</span><span className="text-muted">{Math.round(watchVolume * 100)}%</span></div>
          <input type="range" min={0} max={1} step={0.05} value={watchVolume} onChange={(e) => setWatchVolume(Number(e.target.value))} className="mt-2 w-full" aria-label="Music volume" />
        </div>
      </div>

      <div className="rounded-xl border border-white/[0.07] bg-raised/40 p-3.5">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-ink"><Keyboard className="h-3.5 w-3.5 text-accent" /> Hotkeys</p>
          <button type="button" onClick={() => { resetHotkeys(); setListening(null); }} className="text-[11px] text-muted hover:text-accent">Reset to default</button>
        </div>
        <div className="mt-1 divide-y divide-white/[0.05]">
          <HotkeyRow action="mute" label="Mute / unmute microphone" listening={listening} onListen={setListening} />
          <HotkeyRow action="deafen" label="Deafen / undeafen" listening={listening} onListen={setListening} />
          <HotkeyRow action="pushToTalk" label="Push to talk (when enabled)" listening={listening} onListen={setListening} />
        </div>
        <p className="mt-2 text-[10px] text-muted">Click a key button, then press the key you want. Esc cancels.</p>
      </div>

      <div className="rounded-xl border border-white/[0.07] bg-raised/40 p-3.5">
        <label className="flex items-center justify-between gap-3">
          <span>
            <span className="block text-xs font-medium text-ink">Reduce effects</span>
            <span className="mt-0.5 block text-[11px] text-muted">Solid panels without blur or glow.</span>
          </span>
          <Switch checked={reduceEffects} onCheckedChange={setReduceEffects} aria-label="Reduce effects" />
        </label>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-raised/40 px-3.5 py-3 text-xs">
        <span className="text-muted">Server</span>
        <span className="flex items-center gap-2 font-mono text-[11px] text-ink">
          <span className={cn('h-1.5 w-1.5 rounded-full', connectionStatus === 'online' ? 'bg-accent' : 'bg-amber-400')} />
          nebula.sepanta.space
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={reconnecting || mode === 'demo'} onClick={() => {
          setReconnecting(true);
          void connectToOrigin().finally(() => setReconnecting(false));
        }}><RotateCcw className="h-3.5 w-3.5" /> Reconnect</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => { useStore.getState().setModal('settings', false); useStore.getState().setModal('profile', false); void useStore.getState().switchToDemo(false); }}>Demo mode</Button>
      </div>
    </div>
  );
}

export function ProfileModal() {
  const open = useStore((s) => s.openModal.profile);
  const setModal = useStore((s) => s.setModal);
  const profileUser = useStore((s) => s.profileUser);
  const user = useStore((s) => s.user);
  const own = !profileUser || profileUser.id === user?.id;
  const [tab, setTab] = useState<'profile' | 'prefs'>('profile');

  useEffect(() => { if (open) setTab('profile'); }, [open, profileUser?.id]);

  return (
    <Dialog open={open} onOpenChange={(v) => { setModal('profile', v); if (!v) useStore.setState({ profileUser: null }); }}>
      <DialogContent className="w-[min(520px,calc(100vw-32px))] p-5">
        <DialogHeader className="pr-8">
          <DialogTitle className="flex items-center gap-2"><UserRound className="h-4 w-4 text-accent" /> {own ? 'Profile' : profileUser?.displayName || 'Profile'}</DialogTitle>
          <DialogDescription className="text-xs">{own ? 'Your name, avatar and status.' : 'Member profile'}</DialogDescription>
        </DialogHeader>
        {own && (
          <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-bg/50 p-1">
            <button onClick={() => setTab('profile')} className={cn('flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors', tab === 'profile' ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink')}>
              <UserRound className="h-3.5 w-3.5" /> Profile
            </button>
            <button onClick={() => setTab('prefs')} className={cn('flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors', tab === 'prefs' ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink')}>
              <SlidersHorizontal className="h-3.5 w-3.5" /> Preferences
            </button>
          </div>
        )}
        {tab === 'profile' || !own ? <ProfileFields own={own} /> : <PreferencesPanel />}
      </DialogContent>
    </Dialog>
  );
}

export function SettingsModal() {
  const open = useStore((s) => s.openModal.settings);
  const setModal = useStore((s) => s.setModal);
  return (
    <Dialog open={open} onOpenChange={(v) => setModal('settings', v)}>
      <DialogContent className="w-[min(520px,calc(100vw-32px))] p-5">
        <DialogHeader className="pr-8">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="text-xs">Audio, hotkeys and display.</DialogDescription>
        </DialogHeader>
        <PreferencesPanel />
      </DialogContent>
    </Dialog>
  );
}
