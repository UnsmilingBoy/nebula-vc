import { useEffect, useState } from 'react';
import { Globe, Lock, Users, Copy, Check, ShieldAlert, Plus, KeyRound } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch, Badge } from '@/components/ui/switch';
import { Tip } from '@/components/ui/tooltip';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import type { Server } from '@/types/models';
import { cn } from '@/lib/utils';

export function ServerHubModal() {
  const open = useStore((s) => s.openModal.serverHub);
  const setModal = useStore((s) => s.setModal);
  const tab = useStore((s) => s.serverHubTab);
  const storeInvite = useStore((s) => s.serverHubInvite);
  const servers = useStore((s) => s.servers);
  const activeServerId = useStore((s) => s.activeServerId);
  const user = useStore((s) => s.user);
  const mode = useStore((s) => s.mode);
  const { openServerHub, joinDiscoveredServer, selectServer, createServer, enterServerByCode, switchToDemo } = useStore();

  const [discover, setDiscover] = useState<Server[]>([]);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [invite, setInvite] = useState(storeInvite);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => { setInvite(storeInvite); }, [storeInvite, open]);
  useEffect(() => {
    if (!open) return;
    getClient().discoverServers().then(setDiscover).catch(() => setDiscover(servers.filter((s) => s.isPublic)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const list = Array.from(new Map([...discover, ...servers].map((s) => [s.id, s])).values());

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Action failed.'); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => setModal('serverHub', v)}>
      <DialogContent className="w-[min(600px,calc(var(--app-vw)-32px))]">
        <DialogHeader>
          <DialogTitle>Servers</DialogTitle>
          <DialogDescription>Browse public servers or enter an invite code.</DialogDescription>
        </DialogHeader>

        <div className="mb-4 grid grid-cols-3 gap-1 rounded-control bg-raised p-1" role="tablist">
          {(['discover', 'create', 'join'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => { openServerHub(t, storeInvite); setError(''); }} className={cn('h-10 rounded-lg text-xs font-medium transition-colors', tab === t ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink')}>
              {t === 'discover' ? 'Discover' : t === 'create' ? 'Create' : 'Join by invite'}
            </button>
          ))}
        </div>

        {user?.isGuest && (
          <div className="mb-4 flex items-start gap-2.5 rounded-panel border border-amber-400/20 bg-amber-400/[0.07] p-3 text-xs text-amber-100/90">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div>
              <p className="font-semibold text-amber-200">Guest access{user.guestExpiresAt ? ` · expires ${new Date(user.guestExpiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ' (2 hours)'}</p>
              <p className="mt-0.5 text-[11px] text-muted">You can visit public servers and use invite codes. Sign in to keep memberships or create servers.</p>
            </div>
          </div>
        )}

        {tab === 'discover' && (
          <div className="space-y-2.5">
            {list.map((srv) => {
              const active = srv.id === activeServerId;
              const isGuest = Boolean(user?.isGuest);
              const copied = copiedId === srv.id;
              const canJoinDirectly = srv.isPublic || (srv.joined && !isGuest);
              return (
                <div key={srv.id} className={cn('rounded-panel border p-3 transition-colors', active ? 'border-accent/45 bg-accent/[0.07]' : 'border-white/[0.07] bg-raised/45')}>
                  <div className="flex items-start gap-3">
                    <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border text-sm font-bold', srv.isPublic ? 'border-accent/30 bg-accent/10 text-accent' : 'border-white/[0.07] bg-raised text-muted')}>
                      {srv.iconUrl ? <img src={srv.iconUrl} alt="" className="h-full w-full rounded-xl object-cover" /> : srv.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-ink">{srv.name}</h3>
                        <Badge tone={srv.isPublic ? 'accent' : 'neutral'}>{srv.isPublic ? <><Globe className="h-2.5 w-2.5" /> Public</> : <><Lock className="h-2.5 w-2.5" /> Private</>}</Badge>
                        {srv.joined && !isGuest && <Badge tone="live">Member</Badge>}
                        {active && <Badge tone="accent">Current</Badge>}
                      </div>
                      {srv.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted">{srv.description}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-muted">
                        <span className="flex items-center gap-1"><Users className="h-3 w-3" /> {srv.memberCount} members</span>
                        {!isGuest && (srv.joined || srv.isPublic) && srv.inviteCode && (
                          <Tip content={copied ? 'Copied to clipboard' : `Copy invite code ${srv.inviteCode}`}>
                            <button
                              onClick={() => {
                                void navigator.clipboard?.writeText(srv.inviteCode).catch(() => {});
                                setCopiedId(srv.id);
                                window.setTimeout(() => setCopiedId((id) => id === srv.id ? null : id), 1600);
                              }}
                              className="flex items-center gap-1 text-muted hover:text-accent"
                              aria-label={`Copy invite code for ${srv.name}`}
                            >
                              {copied ? <Check className="h-3 w-3 text-accent" /> : <Copy className="h-3 w-3" />} <code className="text-ink">{srv.inviteCode}</code>
                            </button>
                          </Tip>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0">
                      <Tip content={!canJoinDirectly ? 'Enter this server’s invite code' : active ? 'Return to this server' : canJoinDirectly && srv.isPublic && !srv.joined ? (isGuest ? 'Visit temporarily as a guest' : 'Join this server') : 'Open this server'}>
                        <Button
                          size="sm"
                          variant={active ? 'secondary' : 'default'}
                          disabled={busy}
                          onClick={() => {
                            if (active && canJoinDirectly) { setModal('serverHub', false); void selectServer(srv.id); return; }
                            if (canJoinDirectly) void run(() => joinDiscoveredServer(srv));
                            else openServerHub('join', '');
                          }}
                        >
                          {active && canJoinDirectly ? 'View' : !canJoinDirectly ? 'Enter invite' : isGuest && !srv.joined ? 'Visit' : srv.joined ? 'Open' : 'Join'}
                        </Button>
                      </Tip>
                    </div>
                  </div>
                </div>
              );
            })}
            {!list.length && <p className="py-6 text-center text-xs text-muted">No public servers found.</p>}
          </div>
        )}

        {tab === 'create' && (
          user?.isGuest ? (
            <div className="rounded-panel border border-white/[0.07] bg-raised/40 p-5 text-center">
              <Lock className="mx-auto mb-3 h-8 w-8 text-amber-300" />
              <h3 className="text-base font-semibold text-ink">Sign in to create a server</h3>
              <p className="mx-auto mt-1.5 max-w-sm text-xs text-muted">Servers need an account so you can keep ownership and manage members after your guest pass ends.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button onClick={() => { setModal('serverHub', false); setModal('auth', true); }}>Sign in or create account</Button>
                {mode === 'demo' && <Button variant="secondary" onClick={() => { void switchToDemo(false); setModal('serverHub', false); }}>Continue demo as member</Button>}
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); void run(() => createServer(name, desc, isPublic)); }} className="space-y-3.5">
              <div><label className="mb-1 block text-xs font-medium">Server name</label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Night Owls" minLength={2} maxLength={64} required /></div>
              <div><label className="mb-1 block text-xs font-medium">Description (optional)</label><Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What is this server for?" maxLength={300} /></div>
              <label className="flex items-center justify-between rounded-control border border-border bg-raised/50 p-3">
                <span className="flex items-center gap-2.5">
                  {isPublic ? <Globe className="h-4 w-4 text-accent" /> : <Lock className="h-4 w-4 text-muted" />}
                  <span>
                    <span className="block text-xs font-medium text-ink">{isPublic ? 'Public server' : 'Private server'}</span>
                    <span className="block text-[11px] text-muted">{isPublic ? 'Listed in Discover. Anyone can join.' : 'Unlisted. Requires an invite code.'}</span>
                  </span>
                </span>
                <Switch checked={isPublic} onCheckedChange={setIsPublic} aria-label="Public visibility" />
              </label>
              {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
              <Button type="submit" className="w-full" disabled={busy || name.trim().length < 2}><Plus className="h-4 w-4" /> {busy ? 'Creating...' : 'Create server'}</Button>
            </form>
          )
        )}

        {tab === 'join' && (
          <form onSubmit={(e) => { e.preventDefault(); void run(() => enterServerByCode(invite)); }} className="space-y-3">
            <label className="block text-xs font-medium text-ink">Invite code or link</label>
            <Input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder={mode === 'demo' ? 'Invite code (demo code: VELVET)' : 'Paste an invite code or link'} required />
            {mode === 'demo' && (
              <button type="button" onClick={() => setInvite('VELVET')} className="rounded-lg border border-accent/20 bg-accent/10 px-2.5 py-1 text-[11px] text-accent hover:bg-accent/20">
                Fill demo code VELVET
              </button>
            )}
            {user?.isGuest && <p className="text-[11px] text-muted">Guests get temporary access until their guest pass expires.</p>}
            {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}><KeyRound className="h-4 w-4" /> {busy ? 'Checking...' : user?.isGuest ? 'Visit with invite' : 'Join server'}</Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
