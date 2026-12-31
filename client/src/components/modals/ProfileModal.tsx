import { useEffect, useRef, useState } from 'react';
import { Lock, UserRound, ShieldAlert, Upload, Settings } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { Tip } from '@/components/ui/tooltip';
import { useStore } from '@/store/useStore';
import { cn } from '@/lib/utils';

const COLORS: Array<{ hex: string; name: string }> = [
  { hex: '#3A9A6C', name: 'Green' },
  { hex: '#3F8E8C', name: 'Teal' },
  { hex: '#5589C7', name: 'Blue' },
  { hex: '#8A7BC8', name: 'Violet' },
  { hex: '#C77D96', name: 'Rose' },
  { hex: '#C49A52', name: 'Amber' },
  { hex: '#6AA67A', name: 'Sage' },
  { hex: '#9AA3A8', name: 'Silver' },
];

export function ProfileFields({ own }: { own: boolean }) {
  const user = useStore((s) => s.user);
  const profileUser = useStore((s) => s.profileUser);
  const target = own ? user : profileUser;
  const [displayName, setDisplayName] = useState(target?.displayName || '');
  const [avatarUrl, setAvatarUrl] = useState(target?.avatarUrl || '');
  const [bio, setBio] = useState(target?.bio || '');
  const [pronouns, setPronouns] = useState(target?.pronouns || '');
  const [customStatus, setCustomStatus] = useState(target?.customStatus || '');
  const [accentColor, setAccentColor] = useState(target?.accentColor || COLORS[0].hex);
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
    setAccentColor(target?.accentColor || COLORS[0].hex);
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
            {target.isSuperuser && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] text-accent">Superuser</span>}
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
              <p className="flex items-center gap-1.5 font-medium text-amber-200"><ShieldAlert className="h-4 w-4" /> Guest profile</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">You can change your display name and color. Create an account for an avatar, status and bio.</p>
              <Button type="button" size="sm" className="mt-2.5" onClick={() => { useStore.getState().setModal('profile', false); useStore.getState().setModal('settings', false); useStore.getState().setModal('auth', true); }}>Create an account</Button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
            <span className="mb-1.5 block text-xs font-medium text-ink">Profile color</span>
            <div className="flex flex-wrap gap-2.5">
              {COLORS.map((c) => (
                <Tip key={c.hex} content={c.name}>
                  <button
                    type="button"
                    onClick={() => setAccentColor(c.hex)}
                    className={cn('h-8 w-8 rounded-full transition-transform hover:scale-105', accentColor.toLowerCase() === c.hex.toLowerCase() && 'ring-2 ring-white ring-offset-2 ring-offset-surface')}
                    style={{ background: c.hex }}
                    aria-label={`Color ${c.name}`}
                    aria-pressed={accentColor.toLowerCase() === c.hex.toLowerCase()}
                  />
                </Tip>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">Avatar {locked && <Lock className="h-3 w-3 text-muted" />}</span>
            <div className="flex items-center gap-2">
              <Input value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} disabled={locked} placeholder="Image URL (https://...)" className="min-w-0 flex-1" aria-label="Avatar URL" />
              <Tip content={locked ? 'Guests cannot upload avatars' : 'PNG, JPG, WebP or GIF · up to 4 MB'} wrapTrigger={locked}>
                <Button type="button" variant="secondary" size="sm" className="h-10 shrink-0" disabled={locked} onClick={() => fileRef.current?.click()}><Upload className="h-3.5 w-3.5" /> Upload</Button>
              </Tip>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                useStore.getState().uploadAvatar(f).then(() => setAvatarUrl(useStore.getState().user?.avatarUrl || '')).catch((err) => setError(err instanceof Error ? err.message : 'Upload failed'));
              }} />
            </div>
          </div>

          <label className="block">
            <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">Status {locked && <Lock className="h-3 w-3 text-muted" />}</span>
            <Input value={customStatus} onChange={(e) => setCustomStatus(e.target.value)} disabled={locked} placeholder="At my desk" maxLength={128} />
          </label>

          <label className="block">
            <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">About {locked && <Lock className="h-3 w-3 text-muted" />}</span>
            <Textarea value={bio} onChange={(e) => setBio(e.target.value)} disabled={locked} maxLength={320} rows={3} placeholder="A little about you" />
          </label>

          <label className="block">
            <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-ink">Banner image URL {locked && <Lock className="h-3 w-3 text-muted" />}</span>
            <Input value={bannerUrl} onChange={(e) => setBannerUrl(e.target.value)} disabled={locked} placeholder="Optional image link" />
          </label>

          {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
          <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save changes'}</Button>
        </form>
      )}
    </div>
  );
}

export function ProfileModal() {
  const open = useStore((s) => s.openModal.profile);
  const setModal = useStore((s) => s.setModal);
  const profileUser = useStore((s) => s.profileUser);
  const user = useStore((s) => s.user);
  const own = !profileUser || profileUser.id === user?.id;

  return (
    <Dialog open={open} onOpenChange={(v) => { setModal('profile', v); if (!v) useStore.setState({ profileUser: null }); }}>
      <DialogContent className="w-[min(540px,calc(var(--app-vw)-32px))] p-5">
        <DialogHeader className="pr-8">
          <DialogTitle className="flex items-center gap-2"><UserRound className="h-4 w-4 text-accent" /> {own ? 'Profile' : profileUser?.displayName || 'Profile'}</DialogTitle>
          <DialogDescription className="text-xs">@{own ? user?.username : profileUser?.username}</DialogDescription>
        </DialogHeader>
        {own && (
          <div className="mb-4 flex justify-end">
            <Button size="sm" variant="outline" onClick={() => { setModal('profile', false); useStore.getState().openSettings('voice'); }}>
              <Settings className="h-3.5 w-3.5" /> Voice & device settings
            </Button>
          </div>
        )}
        <ProfileFields own={own} />
      </DialogContent>
    </Dialog>
  );
}
