import { useState } from 'react';
import { Clock, ShieldAlert, Sparkles, UserRound, Zap } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/switch';
import { Tip } from '@/components/ui/tooltip';
import { useStore } from '@/store/useStore';
import { cn } from '@/lib/utils';

export function AuthModal() {
  const open = useStore((s) => s.openModal.auth);
  const setModal = useStore((s) => s.setModal);
  const loginGuest = useStore((s) => s.loginGuest);
  const loginAccount = useStore((s) => s.loginAccount);
  const registerAccount = useStore((s) => s.registerAccount);
  const user = useStore((s) => s.user);
  const mode = useStore((s) => s.mode);
  const apiOrigin = useStore((s) => s.apiOrigin);
  const openSettings = useStore((s) => s.openSettings);

  const [tab, setTab] = useState<'guest' | 'login' | 'register'>('guest');
  const [nickname, setNickname] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const guestLimits = [
    'Join public servers and open invite codes',
    'No private messages or permanent roles',
    'Cannot create servers or planets',
  ];

  const hostLabel = (() => {
    try { return new URL(apiOrigin).host || apiOrigin; } catch { return apiOrigin || 'server'; }
  })();

  return (
    <Dialog open={open} onOpenChange={(v) => setModal('auth', v)}>
      <DialogContent className="w-[min(480px,calc(var(--app-vw)-32px))]">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 text-accent"><Zap className="h-5 w-5" /></span>
            <DialogTitle>Join Nebula</DialogTitle>
          </div>
          <DialogDescription>Enter with a nickname, or sign in to keep your friends and memberships.</DialogDescription>
        </DialogHeader>

        <div className="mb-4 grid grid-cols-3 gap-1 rounded-control bg-raised p-1" role="tablist">
          {(['guest', 'login', 'register'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setError(''); }} className={cn('h-10 rounded-lg text-xs font-medium transition-colors', tab === t ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink')}>
              {t === 'guest' ? 'Guest' : t === 'login' ? 'Sign in' : 'Create account'}
            </button>
          ))}
        </div>

        {tab === 'guest' && (
          <form onSubmit={(e) => { e.preventDefault(); void run(() => loginGuest(nickname || user?.displayName || 'Wanderer')); }} className="space-y-4">
            <div>
              <label htmlFor="guest-nick" className="mb-1.5 block text-xs font-medium text-ink">Nickname</label>
              <Input id="guest-nick" value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder={user?.displayName || 'StarlightFox'} minLength={2} maxLength={32} required />
            </div>
            <div className="rounded-panel border border-amber-400/20 bg-amber-400/[0.06] p-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-amber-200"><ShieldAlert className="h-4 w-4" /> Guest limits</span>
                <Badge tone="guest"><Clock className="h-2.5 w-2.5" /> 2 hours</Badge>
              </div>
              <ul className="mt-2 space-y-1 text-[11px] text-muted">
                {guestLimits.map((l) => <li key={l} className="flex gap-1.5"><span className="text-amber-300">•</span><span>{l}</span></li>)}
              </ul>
            </div>
            {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              <UserRound className="h-4 w-4" /> {busy ? 'Joining...' : 'Continue as guest'}
            </Button>
          </form>
        )}

        {tab === 'login' && (
          <form onSubmit={(e) => { e.preventDefault(); void run(() => loginAccount(username, password)); }} className="space-y-3">
            <div><label className="mb-1 block text-xs text-muted">Username</label><Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required /></div>
            <div><label className="mb-1 block text-xs text-muted">Password</label><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></div>
            {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</Button>
          </form>
        )}

        {tab === 'register' && (
          <form onSubmit={(e) => { e.preventDefault(); void run(() => registerAccount(username, displayName || username, password)); }} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs text-muted">Username</label>
                <Input value={username} onChange={(e) => setUsername(e.target.value)} pattern="[A-Za-z0-9_]{3,32}" title="3 to 32 letters, numbers or underscores" placeholder="nova_99" required />
              </div>
              <div><label className="mb-1 block text-xs text-muted">Display name</label><Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Nova" maxLength={32} /></div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted">Password</label>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={10} autoComplete="new-password" required />
              <p className="mt-1 text-[10px] text-muted">At least 10 characters.</p>
            </div>
            {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}><Sparkles className="h-4 w-4" /> {busy ? 'Creating...' : 'Create account'}</Button>
          </form>
        )}

        <div className="mt-4 flex items-center justify-between border-t border-white/[0.07] pt-3 text-[11px] text-muted">
          <span>{mode === 'demo' ? 'Demo mode (local simulation)' : hostLabel}</span>
          <Tip content="View server status or reconnect">
            <button onClick={() => { setModal('auth', false); openSettings('connection'); }} className="text-accent hover:underline">Connection</button>
          </Tip>
        </div>
      </DialogContent>
    </Dialog>
  );
}
