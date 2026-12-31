import { useEffect, useState } from 'react';
import { PlusCircle, Lock, Users, UserPlus, Search, MessageSquare, Check, Shield } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/switch';
import { Tip } from '@/components/ui/tooltip';
import { openUserMenuAt } from '@/components/user/UserContextMenu';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import type { ServerMember, User } from '@/types/models';
import { cn } from '@/lib/utils';
import { canChangeTargetRole, canManageServer } from '@/services/server-permissions';

export function RoomModal() {
  const open = useStore((s) => s.openModal.room);
  const setModal = useStore((s) => s.setModal);
  const user = useStore((s) => s.user);
  const createRoom = useStore((s) => s.createRoom);
  const servers = useStore((s) => s.servers);
  const activeServerId = useStore((s) => s.activeServerId);
  const activeServer = servers.find((s) => s.id === activeServerId);
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [moons, setMoons] = useState<[string, string, string]>(['Io', 'Europa', 'Ganymede']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName('');
    setTopic('');
    setError('');
    const pool = ['Luna', 'Phobos', 'Titan', 'Io', 'Europa', 'Ganymede', 'Triton', 'Enceladus', 'Rhea', 'Charon', 'Titania', 'Miranda'];
    const offset = Math.floor(Math.random() * pool.length);
    setMoons([pool[offset % pool.length], pool[(offset + 4) % pool.length], pool[(offset + 8) % pool.length]]);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(v) => setModal('room', v)}>
      <DialogContent className="w-[min(460px,calc(var(--app-vw)-32px))]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><PlusCircle className="h-5 w-5 text-accent" /> New planet</DialogTitle>
          <DialogDescription>A main voice room plus three moons for smaller groups. The surface hears all moons; each moon hears only itself.</DialogDescription>
        </DialogHeader>
        {user?.isGuest ? (
          <div className="rounded-panel border border-amber-400/25 bg-amber-400/[0.07] p-4 text-center">
            <Lock className="mx-auto mb-2 h-7 w-7 text-amber-300" />
            <p className="text-sm font-semibold text-ink">Guests cannot create planets</p>
            <p className="mt-1 text-xs text-muted">Create an account to add planets to a server.</p>
            <Button className="mt-3" onClick={() => { setModal('room', false); setModal('auth', true); }}>Create an account</Button>
          </div>
        ) : activeServer && !canManageServer(activeServer, user) ? (
          <div className="rounded-panel border border-white/[0.07] bg-raised/40 p-4 text-center">
            <Lock className="mx-auto mb-2 h-6 w-6 text-muted" />
            <p className="text-sm font-semibold text-ink">Admins only</p>
            <p className="mt-1 text-xs text-muted">Only server admins can create planets on {activeServer.name}.</p>
          </div>
        ) : (
          <form onSubmit={async (e) => {
            e.preventDefault();
            const cleaned = moons.map((m) => m.trim());
            if (new Set(cleaned.map((m) => m.toLowerCase())).size !== 3) {
              setError('Give each moon a different name.');
              return;
            }
            setBusy(true); setError('');
            try { await createRoom(name.trim(), topic.trim(), [cleaned[0], cleaned[1], cleaned[2]]); } catch (err) { setError(err instanceof Error ? err.message : 'Could not create planet.'); } finally { setBusy(false); }
          }} className="space-y-3">
            <div><label className="mb-1 block text-xs text-muted">Planet name</label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Mars" minLength={2} maxLength={48} required /></div>
            <div><label className="mb-1 block text-xs text-muted">Topic (optional)</label><Input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="What is this space for?" maxLength={160} /></div>
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <Tip content="Moons are separate voice rooms around this planet. People on the surface hear all three.">
                  <label className="cursor-help text-xs font-medium text-ink">Moon names (3)</label>
                </Tip>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {moons.map((m, i) => (
                  <Input key={i} value={m} onChange={(e) => { const next = [...moons] as [string, string, string]; next[i] = e.target.value; setMoons(next); }} maxLength={32} minLength={2} required aria-label={`Moon ${i + 1} name`} />
                ))}
              </div>
            </div>
            {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy || name.trim().length < 2}>{busy ? 'Creating...' : 'Create planet'}</Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function MembersModal() {
  const open = useStore((s) => s.openModal.members);
  const setModal = useStore((s) => s.setModal);
  const activeServerId = useStore((s) => s.activeServerId);
  const servers = useStore((s) => s.servers);
  const me = useStore((s) => s.user);
  const members = useStore((s) => s.members);
  const openServerSettings = useStore((s) => s.openServerSettings);
  const setMemberRole = useStore((s) => s.setMemberRole);
  const [items, setItems] = useState<ServerMember[]>([]);
  const [error, setError] = useState('');

  const server = servers.find((s) => s.id === activeServerId);

  useEffect(() => {
    if (!open || !activeServerId) return;
    setItems(members);
    setError('');
    getClient().listMembers(activeServerId).then(setItems).catch((e) => setError(e instanceof Error ? e.message : 'Could not load members'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeServerId]);

  useEffect(() => { if (open) setItems(members); }, [members, open]);

  const changeRole = async (m: ServerMember, role: 'admin' | 'member') => {
    if (!server) return;
    const ok = await setMemberRole(server.id, m.userId, role);
    if (ok) setItems(await getClient().listMembers(server.id).catch(() => items));
  };

  return (
    <Dialog open={open} onOpenChange={(v) => setModal('members', v)}>
      <DialogContent className="w-[min(500px,calc(var(--app-vw)-32px))]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-accent" /> Server members {items.length ? <span className="text-xs font-normal text-muted">({items.length})</span> : null}</DialogTitle>
          <DialogDescription>People with a permanent membership here, plus guests visiting right now. Admins manage settings, roles and planets.</DialogDescription>
        </DialogHeader>
        {error && <p className="rounded-lg bg-amber-400/10 p-2.5 text-xs text-amber-200">{error}</p>}
        <div className="max-h-80 space-y-1.5 overflow-y-auto">
          {items.map((m) => {
            const locked = !server || !canChangeTargetRole(server, me, m);
            return (
              <div key={m.userId} className="flex items-center gap-3 rounded-control border border-white/[0.04] bg-white/[0.02] p-2" data-testid={`member-modal-row-${m.username}`}>
                <button
                  onContextMenu={(e) => { e.preventDefault(); openUserMenuAt(e.clientX, e.clientY, { ...m, isGuest: Boolean(m.isGuest) }); }}
                  onClick={() => {
                    setModal('members', false);
                    getClient().getUser(m.userId).then((u) => useStore.getState().openProfile(u)).catch(() => {
                      useStore.getState().openProfile({ id: m.userId, username: m.username, displayName: m.displayName, avatarUrl: m.avatarUrl, accentColor: m.accentColor, customStatus: m.customStatus, bannerUrl: '', bio: '', pronouns: '', isGuest: Boolean(m.isGuest), lastSeenAt: new Date().toISOString(), createdAt: new Date().toISOString() });
                    });
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  title="View profile (right-click for options)"
                >
                  <Avatar name={m.displayName} avatarUrl={m.avatarUrl} accentColor={m.accentColor} size="sm" isGuest={Boolean(m.isGuest)} />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-ink">{m.displayName} <span className="font-normal text-muted">@{m.username}</span></p>
                    <p className="truncate text-[11px] text-muted">{m.isOwner ? 'Server creator' : m.role === 'guest' ? 'Guest · visiting now' : m.customStatus || 'Member'}</p>
                  </div>
                </button>
                {locked ? (
                  <Badge tone={m.role === 'admin' ? 'accent' : 'neutral'}>{m.role === 'admin' ? 'Admin' : m.role === 'guest' ? 'Guest' : 'Member'}</Badge>
                ) : (
                  <select
                    value={m.role === 'admin' ? 'admin' : 'member'}
                    onChange={(e) => void changeRole(m, e.target.value as 'admin' | 'member')}
                    className={cn('h-8 rounded-lg border px-2 text-xs font-medium', m.role === 'admin' ? 'border-accent/35 bg-accent/10 text-accent' : 'border-white/[0.09] bg-bg text-ink')}
                    aria-label={`Role for ${m.displayName}`}
                    title="Change server role"
                  >
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                  </select>
                )}
              </div>
            );
          })}
          {!items.length && !error && <p className="py-4 text-center text-xs text-muted">Loading member list...</p>}
        </div>
        <div className="mt-3 flex justify-end">
          <Button size="sm" variant="outline" onClick={() => { setModal('members', false); openServerSettings('roles'); }} data-testid="members-open-roles-page">
            <Shield className="h-3.5 w-3.5" /> Manage roles
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function StartDMModal() {
  const open = useStore((s) => s.openModal.startDM);
  const setModal = useStore((s) => s.setModal);
  const openDirectDM = useStore((s) => s.openDirectDM);
  const openGroupDM = useStore((s) => s.openGroupDM);
  const mode = useStore((s) => s.mode);
  const meId = useStore((s) => s.user?.id);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<User[]>([]);
  const [selected, setSelected] = useState<User[]>([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setQ(''); setSelected([]); setTitle(''); getClient().searchUsers('').then(setResults).catch(() => {}); }
  }, [open]);

  useEffect(() => {
    const t = setTimeout(() => { getClient().searchUsers(q).then(setResults).catch(() => {}); }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const visibleResults = results.filter((u) => u.id !== meId);

  const start = async () => {
    if (!selected.length) return;
    setBusy(true);
    try {
      if (selected.length === 1) await openDirectDM(selected[0].id);
      else await openGroupDM(title.trim() || 'Group chat', selected.map((u) => u.id));
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => setModal('startDM', v)}>
      <DialogContent className="w-[min(480px,calc(var(--app-vw)-32px))]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserPlus className="h-5 w-5 text-accent" /> New direct message</DialogTitle>
          <DialogDescription>Select one person for a private chat, or several to start a group.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="relative block">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search username or name" className="pl-9" />
          </label>

          {selected.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selected.map((u) => (
                <Tip key={u.id} content={`Remove ${u.displayName}`}>
                  <button onClick={() => setSelected(selected.filter((x) => x.id !== u.id))} aria-label={`Remove ${u.displayName}`} className="flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-xs text-accent">
                    {u.displayName} <span aria-hidden>×</span>
                  </button>
                </Tip>
              ))}
            </div>
          )}
          {selected.length > 1 && <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Group name (optional)" maxLength={64} />}

          <div className="max-h-56 space-y-1 overflow-y-auto rounded-control border border-white/[0.07] p-1.5">
            {visibleResults.map((u) => {
              const isSel = selected.some((x) => x.id === u.id);
              return (
                <button
                  key={u.id}
                  onClick={() => setSelected(isSel ? selected.filter((x) => x.id !== u.id) : [...selected, u])}
                  aria-pressed={isSel}
                  className={cn('flex w-full items-center gap-3 rounded-lg p-2 text-left', isSel ? 'bg-accent/15' : 'hover:bg-white/5')}
                >
                  <Avatar name={u.displayName} avatarUrl={u.avatarUrl} accentColor={u.accentColor} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-ink">{u.displayName}</span>
                    <span className="block text-[11px] text-muted">@{u.username}{u.customStatus ? ` · ${u.customStatus}` : ''}</span>
                  </span>
                  {isSel && <Check className="h-3.5 w-3.5 text-accent" />}
                </button>
              );
            })}
            {!visibleResults.length && (
              <p className="p-3 text-center text-xs text-muted">{mode === 'demo' ? 'No matching users. Try kairos, mira, theo or jun.' : 'No matching users found.'}</p>
            )}
          </div>

          <Button className="w-full" disabled={!selected.length || busy} onClick={() => void start()}>
            <MessageSquare className="h-4 w-4" /> {selected.length > 1 ? `Start group chat (${selected.length})` : selected.length === 1 ? `Message ${selected[0].displayName}` : 'Start conversation'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
