import { useCallback, useEffect, useState } from 'react';
import { X, Shield, Users, Settings, Copy, Crown, Loader2, UserMinus, UserPlus, Lock, Globe } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Switch, Badge } from '@/components/ui/switch';
import { Avatar } from '@/components/ui/avatar';
import { isWails } from '@/services/http-client';
import { getClient } from '@/services/runtime';
import { canChangeTargetRole, canKickTarget, canManageRolesOnServer, canManageServer, effectiveServerRole } from '@/services/server-permissions';
import { cn } from '@/lib/utils';
import type { ServerMember } from '@/types/models';

export function ServerSettingsModal() {
  const open = useStore((s) => s.openModal.serverSettings);
  const setModal = useStore((s) => s.setModal);
  const tab = useStore((s) => s.serverSettingsTab);
  const openServerSettings = useStore((s) => s.openServerSettings);
  const serverId = useStore((s) => s.activeServerId);
  const servers = useStore((s) => s.servers);
  const me = useStore((s) => s.user);
  const storeMembers = useStore((s) => s.members);
  const setMemberRole = useStore((s) => s.setMemberRole);
  const assignRole = useStore((s) => s.assignRole);
  const updateServerSettings = useStore((s) => s.updateServerSettings);
  const kickMember = useStore((s) => s.kickMember);
  const showToast = useStore((s) => s.showToast);

  const server = servers.find((s) => s.id === serverId);
  const [items, setItems] = useState<ServerMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');
  const [grantName, setGrantName] = useState('');
  const [grantRole, setGrantRole] = useState<'admin' | 'member'>('admin');
  const [busyRow, setBusyRow] = useState<string | null>(null);

  const [name, setName] = useState(server?.name || '');
  const [desc, setDesc] = useState(server?.description || '');
  const [iconUrl, setIconUrl] = useState(server?.iconUrl || '');
  const [isPublic, setIsPublic] = useState(server?.isPublic ?? true);
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    if (!serverId) return;
    setLoading(true);
    try { setItems(await getClient().listMembers(serverId)); } catch { /* ignore */ }
    finally { setLoading(false); }
  }, [serverId]);

  useEffect(() => {
    if (!open || !server) return;
    setName(server.name);
    setDesc(server.description);
    setIconUrl(server.iconUrl);
    setIsPublic(server.isPublic);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, serverId]);

  // Live-sync role changes pushed via WebSocket when viewing the active server.
  useEffect(() => {
    if (open && serverId && serverId === useStore.getState().activeServerId && storeMembers.length) {
      setItems(storeMembers);
    }
  }, [open, serverId, storeMembers]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setModal('serverSettings', false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setModal]);

  if (!open || !server) return null;

  const canEdit = canManageServer(server, me);
  const canRoles = canManageRolesOnServer(server, me);
  const myRole = effectiveServerRole(server, me);
  const close = () => setModal('serverSettings', false);

  const admins = items.filter((m) => m.role === 'admin');
  const members = items.filter((m) => m.role !== 'admin');
  const match = (m: ServerMember) => `${m.displayName} ${m.username}`.toLowerCase().includes(filter.toLowerCase());

  const changeRole = async (m: ServerMember, role: 'admin' | 'member') => {
    setBusyRow(m.userId);
    await setMemberRole(server.id, m.userId, role);
    await reload();
    setBusyRow(null);
  };

  const onGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantName.trim()) return;
    setBusyRow('grant');
    const ok = await assignRole(server.id, grantName.trim(), grantRole);
    setBusyRow(null);
    if (ok) { setGrantName(''); await reload(); }
  };

  const onKick = async (m: ServerMember) => {
    if (!window.confirm(`Remove ${m.displayName} from ${server.name}?`)) return;
    setBusyRow(m.userId);
    await kickMember(server.id, m.userId);
    await reload();
    setBusyRow(null);
  };

  const saveOverview = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await updateServerSettings(server.id, { name: name.trim(), description: desc.trim(), iconUrl: iconUrl.trim(), isPublic });
    setSaving(false);
  };

  const copyInvite = (code: string) => {
    void navigator.clipboard?.writeText(code);
    showToast('Invite code copied', 'success');
  };

  const renderRow = (m: ServerMember) => {
    const editable = canChangeTargetRole(server, me, m);
    const kickable = canKickTarget(server, me, m);
    return (
      <div key={m.userId} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.05] bg-white/[0.02] px-3.5 py-2.5 hover:bg-white/[0.04]" data-testid={`member-role-row-${m.username}`}>
        <Avatar name={m.displayName} avatarUrl={m.avatarUrl} accentColor={m.accentColor} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-ink">{m.displayName}</span>
            {m.isSuperuser && <span className="inline-flex items-center gap-0.5 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent"><Crown className="h-2.5 w-2.5" /> Superuser</span>}
            {(m.isOwner || m.userId === server.ownerId) && <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-muted">Creator</span>}
          </div>
          <p className="truncate text-[11px] text-muted">@{m.username}{m.customStatus ? ` · ${m.customStatus}` : ''}</p>
        </div>
        <div className="flex items-center gap-2">
          {editable ? (
            <select
              value={m.role === 'admin' ? 'admin' : 'member'}
              disabled={busyRow === m.userId}
              onChange={(e) => void changeRole(m, e.target.value as 'admin' | 'member')}
              className={cn('h-9 rounded-lg border px-2.5 text-xs font-medium focus:outline-none', m.role === 'admin' ? 'border-accent/40 bg-accent/10 text-accent' : 'border-white/[0.09] bg-bg text-ink')}
              aria-label={`Role for ${m.displayName}`}
              data-testid={`role-select-${m.username}`}
            >
              <option value="admin">Admin</option>
              <option value="member">Member</option>
            </select>
          ) : (
            <Badge tone={m.role === 'admin' ? 'accent' : 'neutral'}>{m.role === 'admin' ? 'Admin' : 'Member'}</Badge>
          )}
          {kickable && (
            <button
              onClick={() => void onKick(m)}
              disabled={busyRow === m.userId}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger"
              title={`Remove ${m.displayName} from server`}
              aria-label={`Remove ${m.displayName}`}
            >
              {busyRow === m.userId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserMinus className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed right-0 bottom-0 left-0 z-[75] flex bg-[#0D0F0D] text-ink"
      style={{ top: isWails() ? 36 : 0 }}
      role="dialog"
      aria-modal="true"
      aria-label={`${server.name} server settings`}
      data-testid="server-settings-page"
    >
      <aside className="flex w-[240px] shrink-0 flex-col justify-between border-r border-white/[0.06] bg-[#0A0C0A] px-4 py-7">
        <div>
          <div className="mb-4 flex items-center gap-2.5 px-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-xs font-bold text-accent ring-1 ring-accent/25">
              {server.iconUrl ? <img src={server.iconUrl} alt="" className="h-full w-full rounded-xl object-cover" /> : server.name.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-ink">{server.name}</p>
              <p className="text-[10px] text-muted">{server.isPublic ? 'Public server' : 'Private server'}</p>
            </div>
          </div>
          <nav className="space-y-1">
            <button onClick={() => openServerSettings('overview')} className={cn('flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-xs font-medium', tab === 'overview' ? 'bg-raised text-ink ring-1 ring-accent/25' : 'text-muted hover:bg-white/[0.04] hover:text-ink')}>
              <Settings className="h-4 w-4" /> Overview
            </button>
            <button onClick={() => openServerSettings('roles')} className={cn('flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-xs font-medium', tab === 'roles' ? 'bg-raised text-ink ring-1 ring-accent/25' : 'text-muted hover:bg-white/[0.04] hover:text-ink')} data-testid="server-settings-nav-roles">
              <Shield className="h-4 w-4" /> Roles & Members
            </button>
          </nav>

          <div className="mt-6 space-y-2 rounded-xl bg-white/[0.025] p-3 text-[11px] text-muted">
            <p><span className="text-ink">Your role:</span> {myRole === 'admin' ? 'Admin' : myRole === 'member' ? 'Member' : 'Visitor'}</p>
            <div className="flex items-center justify-between pt-1">
              <span>Invite</span>
              {server.inviteCode ? (
                <button onClick={() => copyInvite(server.inviteCode)} className="flex items-center gap-1 font-mono text-[11px] text-accent hover:underline"><Copy className="h-3 w-3" /> {server.inviteCode}</button>
              ) : <Lock className="h-3 w-3" />}
            </div>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[780px] px-8 py-10">
          <div className="mb-7 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-ink">{tab === 'overview' ? 'Server Overview' : 'Roles & Members'}</h2>
              <p className="mt-1 text-xs text-muted">{tab === 'overview' ? 'Manage server identity, visibility and invite code.' : 'Admin and Member roles for this server.'}</p>
            </div>
            <button onClick={close} className="group flex flex-col items-center gap-1 text-muted hover:text-ink" aria-label="Close server settings" data-testid="close-server-settings-button">
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.03] group-hover:border-accent/50"><X className="h-5 w-5" /></span>
              <span className="text-[9px] font-bold tracking-wider">ESC</span>
            </button>
          </div>

          {tab === 'overview' && (
            <div className="space-y-5">
              <section className="rounded-2xl border border-white/[0.07] bg-[#121412] p-5">
                <h3 className="text-sm font-semibold text-ink">Server profile</h3>
                {!canEdit && (
                  <p className="mt-2 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-200">Only server admins (or the superuser) can edit these settings. Your role: {myRole === 'member' ? 'Member' : 'Visitor'}.</p>
                )}
                <form onSubmit={(e) => void saveOverview(e)} className="mt-4 space-y-3.5">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-ink">Server name</label>
                    <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} minLength={2} maxLength={64} required />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-ink">Description</label>
                    <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} disabled={!canEdit} rows={3} maxLength={300} />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-ink">Icon image URL</label>
                    <Input value={iconUrl} onChange={(e) => setIconUrl(e.target.value)} disabled={!canEdit} placeholder="https://..." />
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white/[0.03] px-4 py-3">
                    <span className="flex items-center gap-2 text-xs text-ink">{isPublic ? <Globe className="h-4 w-4 text-accent" /> : <Lock className="h-4 w-4 text-accent" />} Public server (discoverable without invite)</span>
                    <Switch checked={isPublic} onCheckedChange={setIsPublic} disabled={!canEdit} aria-label="Public server" />
                  </div>
                  {canEdit && <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save changes'}</Button>}
                </form>
              </section>

              {server.inviteCode && (
                <section className="rounded-2xl border border-white/[0.07] bg-[#121412] p-5">
                  <h3 className="text-sm font-semibold text-ink">Invite code</h3>
                  <p className="mt-1 text-xs text-muted">Share this code so friends can join {server.name}.</p>
                  <button onClick={() => copyInvite(server.inviteCode)} className="mt-3 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/10 px-4 py-2.5 font-mono text-sm text-accent hover:bg-accent/15">
                    {server.inviteCode} <Copy className="h-4 w-4" />
                  </button>
                </section>
              )}
            </div>
          )}

          {tab === 'roles' && (
            <div className="space-y-5" data-testid="server-roles-tab">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-accent/25 bg-accent/[0.06] p-4">
                  <p className="flex items-center gap-2 text-xs font-semibold text-accent"><Shield className="h-4 w-4" /> Admin <span className="ml-auto text-muted">({admins.length})</span></p>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">Manage roles, server settings and planets, and remove members. Server creator is always Admin.</p>
                </div>
                <div className="rounded-2xl border border-white/[0.07] bg-[#121412] p-4">
                  <p className="flex items-center gap-2 text-xs font-semibold text-ink"><Users className="h-4 w-4 text-muted" /> Member <span className="ml-auto text-muted">({members.length})</span></p>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">Default role for everyone who joins. Can join rooms, chat, and play music together.</p>
                </div>
              </div>

              {canRoles && (
                <section className="rounded-2xl border border-white/[0.07] bg-[#121412] p-5">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><UserPlus className="h-4 w-4 text-accent" /> Give a role</h3>
                  <p className="mt-1 text-xs text-muted">
                    {me?.isSuperuser ? 'Superuser mode: you can assign Admin or Member to any registered user, even non-members.' : 'Promote a member to Admin or move someone back to Member.'}
                  </p>
                  <form onSubmit={(e) => void onGrant(e)} className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <Input value={grantName} onChange={(e) => setGrantName(e.target.value)} placeholder="Username or user ID" className="flex-1" required data-testid="server-grant-username" />
                    <select value={grantRole} onChange={(e) => setGrantRole(e.target.value as 'admin' | 'member')} className="h-10 rounded-xl border border-white/[0.09] bg-bg px-3 text-xs text-ink">
                      <option value="admin">Admin</option>
                      <option value="member">Member</option>
                    </select>
                    <Button type="submit" disabled={busyRow === 'grant' || !grantName.trim()} data-testid="server-grant-submit">Assign</Button>
                  </form>
                </section>
              )}

              <section className="rounded-2xl border border-white/[0.07] bg-[#121412] p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search people by name..." className="h-9 min-w-[200px] flex-1 rounded-lg border border-white/[0.08] bg-bg px-3 text-xs text-ink focus:border-accent/50 focus:outline-none" />
                  {loading && <Loader2 className="h-4 w-4 animate-spin text-accent" />}
                </div>

                <div className="space-y-5">
                  <div>
                    <p className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Admin — {admins.filter(match).length}</p>
                    <div className="space-y-1.5">{admins.filter(match).map(renderRow)}</div>
                  </div>
                  <div>
                    <p className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Member — {members.filter(match).length}</p>
                    <div className="space-y-1.5">{members.filter(match).map(renderRow)}</div>
                  </div>
                  {!items.length && !loading && <p className="py-4 text-center text-xs text-muted">No permanent members listed yet. Invite people with the server code.</p>}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
