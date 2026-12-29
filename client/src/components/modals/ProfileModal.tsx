import { useEffect, useRef, useState } from 'react';
import { Camera, Lock, Sparkles, UserRound, SlidersHorizontal, Server, ShieldAlert, Upload, RotateCcw, LogOut } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Switch, Badge } from '@/components/ui/switch';
import { Avatar } from '@/components/ui/avatar';
import { useStore } from '@/store/useStore';
import { cn } from '@/lib/utils';

const COLORS = ['#B6F23A', '#4ADE80', '#7DD3FC', '#C4B5FD', '#FDA4AF', '#FCD34D', '#6EE7B7', '#F9A8D4'];

function ProfileFields({ own }: { own: boolean }) {
  const user = useStore((s) => s.user);
  const profileUser = useStore((s) => s.profileUser);
  const target = own ? user : profileUser;
  const [displayName, setDisplayName] = useState(target?.displayName || '');
  const [avatarUrl, setAvatarUrl] = useState(target?.avatarUrl || '');
  const [bio, setBio] = useState(target?.bio || '');
  const [pronouns, setPronouns] = useState(target?.pronouns || '');
  const [customStatus, setCustomStatus] = useState(target?.customStatus || '');
  const [accentColor, setAccentColor] = useState(target?.accentColor || '#B6F23A');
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
    setAccentColor(target?.accentColor || '#B6F23A');
    setBannerUrl(target?.bannerUrl || '');
  }, [target?.id]);

  if (!target) return null;
  const isGuestTarget = Boolean(target.isGuest);
  const locked = own && isGuestTarget;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      if (locked) await useStore.getState().saveProfile({ displayName, accentColor });
      else await useStore.getState().saveProfile({ displayName, avatarUrl, bio, pronouns, customStatus, accentColor, bannerUrl });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally { setBusy(false); }
  };

  return (
    <div>
      {/* Banner & avatar preview */}
      <div className="relative mb-10 h-24 overflow-hidden rounded-panel border border-white/10" style={{ background: bannerUrl ? undefined : `radial-gradient(circle at 20% 30%, ${accentColor}38, transparent 60%), linear-gradient(120deg, #141614, #252A22)` }}>
        {bannerUrl && <img src={bannerUrl} alt="" className="h-full w-full object-cover opacity-60" />}
        <div className="absolute -bottom-8 left-5">
          <Avatar name={displayName || target.displayName} avatarUrl={avatarUrl} accentColor={accentColor} size="xl" isGuest={isGuestTarget} />
        </div>
      </div>

      {!own ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold text-ink">{target.displayName}</h3>
            {target.isGuest && <Badge tone="guest">Guest</Badge>}
            <span className="text-xs text-muted">@{target.username}</span>
          </div>
          {target.pronouns && <p className="text-xs text-muted">{target.pronouns}</p>}
          {target.customStatus && <p className="inline-block rounded-lg bg-raised px-2.5 py-1 text-xs text-accent">{target.customStatus}</p>}
          {target.bio && <p className="text-sm leading-relaxed text-ink/85">{target.bio}</p>}
          {target.id !== user?.id && (
            <div className="flex gap-2 pt-2">
              {!target.isGuest && !user?.isGuest ? (
                <Button onClick={() => { useStore.getState().setModal('profile', false); void useStore.getState().openDirectDM(target.username); }}>Message {target.displayName}</Button>
              ) : (
                <p className="text-xs text-muted">Private DMs need a registered account on both ends.</p>
              )}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={save} className="space-y-3">
          {locked && (
            <div className="rounded-panel border border-amber-400/25 bg-amber-400/[0.07] p-3 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-amber-200"><ShieldAlert className="h-4 w-4" /> Guest profile. nickname & accent only</p>
              <p className="mt-1 text-[11px] text-muted">Guests can change name and color. Sign in with an account for avatar, bio and status. Guest sessions end after 2 hours.</p>
              <Button type="button" size="sm" className="mt-2.5" onClick={() => { useStore.getState().setModal('profile', false); useStore.getState().setModal('auth', true); }}>Create an account</Button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Display name</label>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={32} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Pronouns {locked && <Lock className="inline h-3 w-3" />}</label>
              <Input value={pronouns} onChange={(e) => setPronouns(e.target.value)} disabled={locked} placeholder="they/them" maxLength={40} />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Avatar</label>
            <div className="flex items-center gap-2">
              <Input value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} disabled={locked} placeholder="https://... or upload a file" />
              <Button type="button" variant="secondary" size="sm" disabled={locked} onClick={() => fileRef.current?.click()}><Upload className="h-3.5 w-3.5" /> Upload</Button>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                useStore.getState().uploadAvatar(f).then(() => setAvatarUrl(useStore.getState().user?.avatarUrl || '')).catch((err) => setError(err instanceof Error ? err.message : 'Upload failed'));
              }} />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Custom status {locked && <Lock className="inline h-3 w-3" />}</label>
            <Input value={customStatus} onChange={(e) => setCustomStatus(e.target.value)} disabled={locked} placeholder="Listening to music" maxLength={128} />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">About me {locked && <Lock className="inline h-3 w-3" />}</label>
            <Textarea value={bio} onChange={(e) => setBio(e.target.value)} disabled={locked} maxLength={320} rows={3} placeholder="A short bio" />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium">Accent color</label>
            <div className="flex flex-wrap gap-2">
              {COLORS.map((c) => (
                <button key={c} type="button" onClick={() => setAccentColor(c)} className={cn('h-8 w-8 rounded-full border-2 transition-transform', accentColor === c ? 'scale-110 border-white' : 'border-transparent')} style={{ background: c }} aria-label={`Accent ${c}`} />
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Banner image URL {locked && <Lock className="inline h-3 w-3" />}</label>
            <Input value={bannerUrl} onChange={(e) => setBannerUrl(e.target.value)} disabled={locked} placeholder="Optional image URL" />
          </div>

          {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
          <Button type="submit" disabled={busy} className="w-full"><Sparkles className="h-4 w-4" /> {busy ? 'Saving...' : 'Save profile'}</Button>
        </form>
      )}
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
  const mode = useStore((s) => s.mode);
  const user = useStore((s) => s.user);
  const [origin, setOrigin] = useState(() => localStorage.getItem('nebula.apiOrigin') || (mode === 'live' ? useStore.getState().apiOrigin : ''));
  const [connecting, setConnecting] = useState(false);

  return (
    <div className="space-y-3">
      <label className="flex items-center justify-between rounded-control border border-border bg-raised/50 p-3">
        <span><span className="block text-xs font-medium text-ink">Reduce effects</span><span className="block text-[11px] text-muted">Solid panels, no blur or glow</span></span>
        <Switch checked={reduceEffects} onCheckedChange={setReduceEffects} aria-label="Reduce effects" />
      </label>

      <label className="flex items-center justify-between rounded-control border border-border bg-raised/50 p-3">
        <span><span className="block text-xs font-medium text-ink">Push to talk</span><span className="block text-[11px] text-muted">Hold V talks even while muted</span></span>
        <Switch checked={pushToTalk} onCheckedChange={setPushToTalk} aria-label="Push to talk mode" />
      </label>

      <div className="rounded-control border border-border bg-raised/50 p-3">
        <div className="flex justify-between text-xs"><span className="font-medium text-ink">Room voice volume</span><span className="text-muted">{Math.round(volume * 100)}%</span></div>
        <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="mt-2 w-full" aria-label="Room voice volume" />
      </div>

      <div className="rounded-panel border border-white/10 bg-bg/50 p-3 text-xs">
        <p className="mb-2 font-semibold text-ink">Keyboard shortcuts</p>
        <div className="grid grid-cols-2 gap-y-1.5 text-[11px] text-muted">
          <span><kbd className="text-accent">Ctrl K</kbd> Search rooms</span>
          <span><kbd className="text-accent">Hold V</kbd> Talk temporarily</span>
          <span><kbd className="text-accent">M</kbd> Mute / unmute</span>
          <span><kbd className="text-accent">D</kbd> Deafen</span>
          <span><kbd className="text-accent">Arrows</kbd> Pan map</span>
          <span><kbd className="text-accent">+ / −</kbd> Zoom map</span>
        </div>
      </div>

      <div className="rounded-panel border border-white/10 bg-raised/40 p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-ink"><Server className="h-3.5 w-3.5 text-accent" /> Server address</p>
        <p className="mt-0.5 text-[11px] text-muted">Connect this app to your own Nebula server.</p>
        <div className="mt-2 flex gap-2">
          <Input value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="https://nebula.example.com" className="h-10 text-xs" />
          <Button type="button" size="sm" disabled={connecting} onClick={async () => {
            setConnecting(true);
            await useStore.getState().connectToOrigin(origin || 'http://localhost:8080');
            setConnecting(false);
          }}>{connecting ? '...' : 'Connect'}</Button>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => void useStore.getState().switchToDemo(false)}><RotateCcw className="h-3.5 w-3.5" /> Demo mode</Button>
          {mode === 'demo' && !user?.isGuest && <Button type="button" size="sm" variant="ghost" onClick={() => useStore.getState().setModal('auth', true)}>Sign in</Button>}
        </div>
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
      <DialogContent className="w-[min(560px,calc(100vw-32px))]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserRound className="h-5 w-5 text-accent" /> {own ? 'Your profile' : `${profileUser?.displayName}'s profile`}</DialogTitle>
          <DialogDescription>{own ? 'Your display name, avatar and status.' : 'Member profile'}</DialogDescription>
        </DialogHeader>
        {own && (
          <div className="mb-4 grid grid-cols-2 gap-1 rounded-control bg-raised p-1">
            <button onClick={() => setTab('profile')} className={cn('flex h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-medium', tab === 'profile' ? 'bg-accent text-on-accent' : 'text-muted')}>
              <UserRound className="h-3.5 w-3.5" /> Profile
            </button>
            <button onClick={() => setTab('prefs')} className={cn('flex h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-medium', tab === 'prefs' ? 'bg-accent text-on-accent' : 'text-muted')}>
              <SlidersHorizontal className="h-3.5 w-3.5" /> Preferences & server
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
  const user = useStore((s) => s.user);
  return (
    <Dialog open={open} onOpenChange={(v) => setModal('settings', v)}>
      <DialogContent className="w-[min(560px,calc(100vw-32px))]">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Audio, display and server settings.</DialogDescription>
        </DialogHeader>
        {user?.isGuest && (
          <div className="mb-4 rounded-panel border border-amber-400/20 bg-amber-400/10 p-3 text-xs">
            <p className="font-semibold text-amber-200">Guest session active · expires in {user.guestExpiresAt ? `${Math.max(1, Math.round((new Date(user.guestExpiresAt).getTime() - Date.now()) / 60000))} min` : '≤2h'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => { setModal('settings', false); setModal('auth', true); }}>Sign in</Button>
            </div>
          </div>
        )}
        <PreferencesPanel />
      </DialogContent>
    </Dialog>
  );
}
