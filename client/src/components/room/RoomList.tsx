import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, Plus, ChevronDown, ChevronRight, PanelLeftClose, PanelLeftOpen, Lock, Globe,
  MessageSquare, Settings, Compass, Users, MicOff, VolumeX, UserPlus, Orbit, Shield,
} from 'lucide-react';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { Avatar } from '@/components/ui/avatar';
import { PlanetArt, MoonArt } from '@/components/space/PlanetArt';
import { cn } from '@/lib/utils';
import { canManageServer } from '@/services/server-permissions';
import type { Participant, Room, Server, ServerMember } from '@/types/models';

interface ServerTreeCache {
  rooms: Room[];
  members: ServerMember[];
  loading?: boolean;
}

export function RoomList({ searchInputRef }: { searchInputRef: React.RefObject<HTMLInputElement> }) {
  const {
    rooms, activeRoomId, leftCollapsed, toggleLeftCollapsed,
    servers, activeServerId, openServerHub,
    user, setModal, viewMode, activeDMId, selectDM, dms,
    friends, userAudioPrefs, selectServer, joinRoom, openServerSettings,
  } = useStore();

  const activeServer = servers.find((s) => s.id === activeServerId);
  const [query, setQuery] = useState('');
  const [dmSectionOpen, setDmSectionOpen] = useState(true);
  const [serversSectionOpen, setServersSectionOpen] = useState(true);
  const [collapsedServers, setCollapsedServers] = useState<Record<string, boolean>>({});
  const [collapsedPlanets, setCollapsedPlanets] = useState<Record<string, boolean>>({});
  const [extraTrees, setExtraTrees] = useState<Record<string, ServerTreeCache>>({});
  const loadedTreesRef = useRef(new Set<string>());

  // Lazy-load rooms & members for expanded non-active servers so the tree shows
  // servers -> planets -> moons -> members across multiple servers at once.
  useEffect(() => {
    const expandedOthers = servers.filter((s) => s.id !== activeServerId && !(collapsedServers[s.id] ?? false));
    for (const s of expandedOthers) {
      if (loadedTreesRef.current.has(s.id)) continue;
      loadedTreesRef.current.add(s.id);
      setExtraTrees((prev) => ({ ...prev, [s.id]: { rooms: prev[s.id]?.rooms || [], members: prev[s.id]?.members || [], loading: true } }));
      Promise.all([
        getClient().listRooms(s.id).catch(() => [] as Room[]),
        getClient().listMembers(s.id).catch(() => [] as ServerMember[]),
      ]).then(([r, m]) => {
        setExtraTrees((prev) => ({ ...prev, [s.id]: { rooms: r, members: m, loading: false } }));
      });
    }
  }, [servers, activeServerId, collapsedServers]);

  // Periodically refresh expanded background server trees so member locations stay live.
  useEffect(() => {
    const id = window.setInterval(() => {
      for (const s of servers) {
        if (s.id === useStore.getState().activeServerId) continue;
        if (loadedTreesRef.current.has(s.id)) {
          Promise.all([
            getClient().listRooms(s.id).catch(() => null),
            getClient().listMembers(s.id).catch(() => null),
          ]).then(([r, m]) => {
            setExtraTrees((prev) => ({
              ...prev,
              [s.id]: { rooms: r || prev[s.id]?.rooms || [], members: m || prev[s.id]?.members || [], loading: false },
            }));
          });
        }
      }
    }, 25_000);
    return () => clearInterval(id);
  }, [servers]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchInputRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchInputRef]);

  const q = query.trim().toLowerCase();

  const openMemberMenu = (e: React.MouseEvent, p: { userId: string; username?: string; displayName: string; avatarUrl?: string; accentColor?: string; isGuest?: boolean; roomId?: string }) => {
    e.preventDefault();
    e.stopPropagation();
    useStore.getState().openUserMenu(e.clientX, e.clientY, {
      userId: p.userId,
      username: p.username || p.displayName.toLowerCase().replace(/\s+/g, '.'),
      displayName: p.displayName,
      avatarUrl: p.avatarUrl || '',
      accentColor: p.accentColor || '#3A9A6C',
      isGuest: Boolean(p.isGuest),
      roomId: p.roomId,
    });
  };

  const enterZone = async (serverId: string, roomId: string) => {
    try {
      if (serverId !== useStore.getState().activeServerId) {
        await selectServer(serverId);
      }
      await useStore.getState().joinRoom(roomId);
    } catch { /* handled by store */ }
  };

  const memberMatches = (name: string) => !q || name.toLowerCase().includes(q);

  const serverMatchesQuery = (srv: Server, srvRooms: Room[]) => {
    if (!q) return true;
    if (srv.name.toLowerCase().includes(q)) return true;
    return srvRooms.some((r) => r.name.toLowerCase().includes(q) || r.participants.some((p) => p.displayName.toLowerCase().includes(q)));
  };

  const filteredServers = useMemo(() => servers.filter((s) => serverMatchesQuery(s, s.id === activeServerId ? rooms : (extraTrees[s.id]?.rooms || []))), [servers, activeServerId, rooms, extraTrees, q]);

  // ------------------------------------------------------------------
  // Collapsed Discord-like rail
  // ------------------------------------------------------------------
  if (leftCollapsed) {
    return (
      <aside className="glass z-20 flex h-full w-[70px] flex-col items-center border-y-0 border-l-0 py-2.5" aria-label="Quick navigation rail">
        <button onClick={toggleLeftCollapsed} className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl text-muted hover:bg-white/5 hover:text-ink" title="Expand navigation" aria-label="Expand navigation">
          <PanelLeftOpen className="h-4 w-4" />
        </button>
        <div className="flex w-full flex-1 flex-col items-center gap-2 overflow-y-auto px-2">
          <button
            onClick={() => { if (user?.isGuest) { setModal('auth', true); return; } if (dms.length) void selectDM(dms[0].id); else setModal('startDM', true); }}
            className={cn('flex h-11 w-11 items-center justify-center rounded-2xl border transition-all', viewMode === 'dm' ? 'border-accent/50 bg-accent/20 text-accent' : 'border-white/[0.07] bg-white/[0.04] text-accent hover:rounded-xl')}
            title="Direct messages" aria-label="Direct messages"
          >
            <MessageSquare className="h-5 w-5" />
          </button>
          <div className="my-1 h-px w-8 bg-white/[0.08]" />
          {servers.map((s) => {
            const active = s.id === activeServerId;
            return (
              <button
                key={s.id}
                onClick={() => void selectServer(s.id)}
                className={cn(
                  'group relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl text-xs font-bold transition-all',
                  active ? 'bg-accent text-on-accent ring-2 ring-accent/40' : 'bg-white/[0.05] text-ink/80 hover:bg-accent/20 hover:text-accent',
                )}
                title={`${s.name} — expand to see planets & moons`}
              >
                {s.iconUrl ? <img src={s.iconUrl} alt="" className="h-full w-full object-cover" /> : s.name.slice(0, 2).toUpperCase()}
                {active && <span className="absolute -left-0.5 top-1/2 h-6 w-1 -translate-y-1/2 rounded-full bg-white" />}
              </button>
            );
          })}
        </div>
        <div className="flex flex-col items-center gap-2 pt-2">
          <button onClick={() => openServerHub('discover')} className="flex h-10 w-10 items-center justify-center rounded-xl text-muted hover:bg-white/5 hover:text-accent" title="Discover servers" aria-label="Discover servers">
            <Compass className="h-4 w-4" />
          </button>
          <button onClick={() => useStore.getState().openProfile()} className="rounded-full focus-visible:outline-accent" title={user?.displayName || 'Profile'}>
            <Avatar name={user?.displayName || 'You'} avatarUrl={user?.avatarUrl} accentColor={user?.accentColor} size="sm" isGuest={user?.isGuest} />
          </button>
        </div>
      </aside>
    );
  }

  const renderMemberRow = (p: Participant | { userId: string; username: string; displayName: string; avatarUrl: string; accentColor: string; isGuest?: boolean; roomId?: string; micMuted?: boolean; speaking?: boolean }, serverId: string) => {
    const pref = userAudioPrefs[p.userId];
    const isSelf = p.userId === user?.id;
    const roomId = (p as Participant).roomId || serverId;
    return (
      <button
        key={`${serverId}:${p.userId}`}
        data-user-menu-trigger="true"
        onClick={(e) => openMemberMenu(e, { ...p, roomId })}
        onContextMenu={(e) => openMemberMenu(e, { ...p, roomId })}
        title={`${p.displayName}${isSelf ? ' (you)' : ''} — click or right-click for volume, mute, friend, DM`}
        className="group flex min-h-[30px] w-full items-center gap-2 rounded-lg px-1.5 py-0.5 text-left transition-colors hover:bg-white/[0.05]"
      >
        <span className="relative shrink-0">
          <Avatar name={p.displayName} avatarUrl={p.avatarUrl} accentColor={p.accentColor} size="xs" speaking={Boolean(p.speaking)} micMuted={Boolean(p.micMuted)} isGuest={p.isGuest} className="!h-5 !w-5" />
          {isSelf && <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-accent ring-2 ring-[#111311]" title="You" />}
        </span>
        <span className={cn('min-w-0 flex-1 truncate text-[11px]', isSelf ? 'font-medium text-accent' : pref?.muted ? 'text-muted/60 line-through decoration-danger/60' : 'text-ink/80')}>
          {isSelf ? 'You' : p.displayName}
        </span>
        {pref?.muted && <VolumeX className="h-3 w-3 shrink-0 text-danger/80" aria-label="Muted locally" />}
        {p.micMuted && !pref?.muted && <MicOff className="h-3 w-3 shrink-0 text-muted/60" aria-label="Microphone muted" />}
      </button>
    );
  };

  return (
    <aside className="glass z-20 flex h-full w-[284px] flex-col border-y-0 border-l-0 transition-all duration-200" aria-label="Direct messages and servers navigation">
      {/* Brand + active server switcher */}
      <div className="shrink-0 px-3 pb-2 pt-2.5">
        <div className="flex items-center gap-1">
          <button
            onClick={() => openServerHub('discover')}
            className="lift flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-white/[0.07] bg-gradient-to-r from-accent/[0.10] to-transparent px-2.5 text-left hover:border-accent/30"
            title="Switch or discover servers"
            data-testid="server-switcher-button"
          >
            {activeServer?.iconUrl ? (
              <img src={activeServer.iconUrl} alt="" className="h-8 w-8 shrink-0 rounded-xl object-cover ring-1 ring-white/10" />
            ) : (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/15 text-xs font-bold text-accent">
                {activeServer ? activeServer.name.slice(0, 2).toUpperCase() : 'NB'}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold text-ink">{activeServer?.name || 'Nebula'}</span>
              <span className="flex items-center gap-1 text-[10px] text-muted">
                {activeServer?.isPublic !== false ? <Globe className="h-2.5 w-2.5" /> : <Lock className="h-2.5 w-2.5" />}
                {activeServer?.isPublic !== false ? 'Public space' : 'Private space'}
              </span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
          </button>
          <button
            onClick={() => openServerSettings('roles')}
            className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-white/5 hover:text-accent"
            title="Server roles and settings"
            aria-label="Server roles and settings"
            data-testid="header-server-roles-button"
          >
            <Shield className="h-4 w-4" />
          </button>
          <button onClick={toggleLeftCollapsed} className="flex h-11 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-white/5 hover:text-ink" aria-label="Collapse navigation" title="Collapse to rail">
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="shrink-0 px-3 pb-2">
        <label className="relative block">
          <span className="sr-only">Search servers, planets, moons or people</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            ref={searchInputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search space or people…"
            className="h-9 w-full rounded-xl border border-border bg-bg/70 pl-8 pr-11 text-xs text-ink placeholder:text-muted/70 focus:border-accent/50 focus:outline-none"
          />
          <kbd className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 rounded border border-white/[0.07] bg-white/5 px-1 text-[9px] text-muted">Ctrl K</kbd>
        </label>
      </div>

      {/* Unified tree */}
      <div className="flex-1 space-y-3 overflow-y-auto px-2.5 pb-3">
        {/* ================= DIRECT MESSAGES ================= */}
        <section aria-label="Direct messages">
          <div className="group flex items-center justify-between rounded-lg px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
            <button onClick={() => setDmSectionOpen(!dmSectionOpen)} className="flex flex-1 items-center gap-1.5 text-left hover:text-ink" aria-expanded={dmSectionOpen}>
              {dmSectionOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              <MessageSquare className="h-3 w-3 text-accent" /> Direct messages
            </button>
            <button
              onClick={() => { if (user?.isGuest) setModal('auth', true); else setModal('startDM', true); }}
              className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-accent/15 hover:text-accent"
              title="New direct message" aria-label="New direct message"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {dmSectionOpen && (
            <div className="mt-1 space-y-0.5">
              {/* Friends (online first) */}
              {friends.length > 0 && (
                <div className="mb-1.5">
                  <p className="px-2 pb-1 text-[10px] font-medium text-muted/75">Friends · {friends.filter((f) => f.isOnline).length} online</p>
                  {friends
                    .filter((f) => !q || f.displayName.toLowerCase().includes(q) || f.username.toLowerCase().includes(q))
                    .slice(0, q ? 10 : 6)
                    .map((f) => (
                      <button
                        key={`friend-${f.id}`}
                        data-user-menu-trigger="true"
                        onClick={() => void useStore.getState().openDMWithUser(f.id, f.username)}
                        onContextMenu={(e) => openMemberMenu(e, { userId: f.id, username: f.username, displayName: f.displayName, avatarUrl: f.avatarUrl, accentColor: f.accentColor })}
                        title={`Message ${f.displayName} (right-click for more options)`}
                        className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left hover:bg-white/[0.05]"
                      >
                        <span className="relative shrink-0">
                          <Avatar name={f.displayName} avatarUrl={f.avatarUrl} accentColor={f.accentColor} size="xs" className="!h-7 !w-7" />
                          <span className={cn('absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#111311]', f.isOnline ? 'bg-accent' : 'bg-muted/50')} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-ink/90">{f.displayName}</span>
                          <span className="block truncate text-[10px] text-muted">{f.isOnline ? 'Online' : 'Offline'}</span>
                        </span>
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted/50 hover:text-accent" />
                      </button>
                    ))}
                </div>
              )}

              {/* DM threads */}
              {dms
                .filter((t) => {
                  if (!q) return true;
                  return t.title.toLowerCase().includes(q) || t.participants.some((p) => p.displayName.toLowerCase().includes(q) || p.username.toLowerCase().includes(q));
                })
                .map((t) => {
                  const others = t.participants.filter((p) => p.id !== user?.id);
                  const label = t.isGroup ? t.title || 'Group chat' : others[0]?.displayName || 'Direct chat';
                  const active = viewMode === 'dm' && activeDMId === t.id;
                  return (
                    <button
                      key={t.id}
                      onClick={() => void selectDM(t.id)}
                      onContextMenu={(e) => {
                        if (!t.isGroup && others[0]) {
                          openMemberMenu(e, { userId: others[0].id, username: others[0].username, displayName: others[0].displayName, avatarUrl: others[0].avatarUrl, accentColor: others[0].accentColor });
                        }
                      }}
                      className={cn(
                        'flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border px-2 py-1.5 text-left transition-colors',
                        active ? 'border-accent/35 bg-accent/[0.12]' : 'border-transparent hover:bg-white/[0.04]',
                      )}
                    >
                      <Avatar name={label} avatarUrl={!t.isGroup ? others[0]?.avatarUrl : undefined} accentColor={others[0]?.accentColor || '#3A9A6C'} size="xs" className="!h-7 !w-7" />
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-xs font-medium', active ? 'text-accent' : 'text-ink')}>{label}</span>
                        <span className="block truncate text-[10px] text-muted">{t.lastMessage?.body || 'Start a private conversation'}</span>
                      </span>
                    </button>
                  );
                })}

              {!friends.length && !dms.length && (
                <button
                  onClick={() => { if (user?.isGuest) setModal('auth', true); else setModal('startDM', true); }}
                  className="mx-1 my-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/[0.08] py-2 text-[11px] text-muted hover:border-accent/30 hover:text-accent"
                >
                  {user?.isGuest ? 'Sign in for friends & DMs' : 'Start a conversation'}
                </button>
              )}
            </div>
          )}
        </section>

        {/* ================= SERVERS ================= */}
        <section aria-label="Servers">
          <div className="flex items-center justify-between rounded-lg px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
            <button onClick={() => setServersSectionOpen(!serversSectionOpen)} className="flex flex-1 items-center gap-1.5 text-left hover:text-ink" aria-expanded={serversSectionOpen}>
              {serversSectionOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              <Orbit className="h-3 w-3 text-accent" /> Servers <span className="rounded-full bg-white/[0.06] px-1.5 text-[9px] text-muted">{servers.length}</span>
            </button>
            <div className="flex items-center gap-0.5">
              <button onClick={() => openServerHub('discover')} className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-accent/15 hover:text-accent" title="Discover public servers" aria-label="Discover servers">
                <Compass className="h-3.5 w-3.5" />
              </button>
              {user && !user.isGuest && (
                <button onClick={() => openServerHub('create')} className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-accent/15 hover:text-accent" title="Create server" aria-label="Create server">
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {serversSectionOpen && (
            <div className="mt-1.5 space-y-2">
              {filteredServers.map((srv) => {
                const isActiveSrv = srv.id === activeServerId;
                const srvExpanded = !(collapsedServers[srv.id] ?? false);
                const srvRooms = isActiveSrv ? rooms : (extraTrees[srv.id]?.rooms || []);
                const srvLoading = !isActiveSrv && extraTrees[srv.id]?.loading;
                const planets = srvRooms.filter((r) => r.kind !== 'moon' && !r.parentId).sort((a, b) => a.position - b.position);
                const moonsOf = (pid: string) => srvRooms.filter((r) => r.parentId === pid).sort((a, b) => a.position - b.position);
                const serverActive = srv.name.toLowerCase().includes(q);

                return (
                  <div key={srv.id} className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-white/[0.02]">
                    {/* Server header */}
                    <div className={cn('flex items-center border-l-2 transition-colors', isActiveSrv ? 'border-accent bg-accent/[0.07]' : 'border-transparent hover:bg-white/[0.03]')}>
                      <button
                        onClick={() => {
                          if (!isActiveSrv) {
                            void selectServer(srv.id);
                            setCollapsedServers((c) => ({ ...c, [srv.id]: false }));
                          } else {
                            setCollapsedServers((c) => ({ ...c, [srv.id]: true }));
                          }
                        }}
                        className="flex min-h-[46px] min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left"
                        title={isActiveSrv ? `Current server: ${srv.name}` : `Switch to ${srv.name}`}
                      >
                        {srv.iconUrl ? (
                          <img src={srv.iconUrl} alt="" className="h-7 w-7 shrink-0 rounded-lg object-cover" />
                        ) : (
                          <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold', isActiveSrv ? 'bg-accent text-on-accent' : 'bg-white/[0.07] text-ink/90')}>
                            {srv.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className={cn('block truncate text-xs font-semibold', isActiveSrv ? 'text-ink' : 'text-ink/85')}>{srv.name}</span>
                          <span className="block text-[10px] text-muted">{isActiveSrv ? 'Connected space' : `${srv.memberCount || ''} ${srv.isPublic ? 'public' : 'private'}`}</span>
                        </span>
                      </button>
                      <button
                        onClick={() => setCollapsedServers((c) => ({ ...c, [srv.id]: srvExpanded }))}
                        className="flex h-10 w-8 shrink-0 items-center justify-center text-muted hover:text-ink"
                        aria-label={srvExpanded ? `Collapse ${srv.name}` : `Expand ${srv.name}`}
                        aria-expanded={srvExpanded}
                      >
                        {srvExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    {srvExpanded && (
                      <div className="space-y-1 px-2 pb-2.5 pt-1">
                        {srvLoading && !planets.length && <p className="px-2 py-2 text-[11px] text-muted">Loading planets…</p>}
                        {!srvLoading && !planets.length && <p className="px-2 py-1.5 text-[11px] text-muted">No planets here yet.</p>}
                        {planets
                          .filter((p) => {
                            if (!q || serverActive) return true;
                            const moons = moonsOf(p.id);
                            return p.name.toLowerCase().includes(q)
                              || moons.some((m) => m.name.toLowerCase().includes(q))
                              || p.participants.some((pt) => pt.displayName.toLowerCase().includes(q))
                              || moons.some((m) => m.participants.some((pt) => pt.displayName.toLowerCase().includes(q)));
                          })
                          .map((p) => {
                            const moons = moonsOf(p.id);
                            const planetExpanded = !(collapsedPlanets[p.id] ?? false);
                            const onSurface = isActiveSrv && activeRoomId === p.id && viewMode === 'map';
                            const totalInSystem = p.participants.length + moons.reduce((n, m) => n + m.participants.length, 0);
                            const surfacePeople = p.participants.filter((pt) => memberMatches(pt.displayName) || memberMatches(p.name) || serverActive);
                            const moonsFiltered = moons.filter((m) => !q || serverActive || m.name.toLowerCase().includes(q) || m.participants.some((pt) => memberMatches(pt.displayName)) || memberMatches(p.name));

                            return (
                              <div key={p.id} className="relative">
                                <div className={cn('flex items-center rounded-xl transition-colors', onSurface ? 'bg-accent/[0.13] text-accent' : 'hover:bg-white/[0.04]')}>
                                  <button
                                    onClick={() => void enterZone(srv.id, p.id)}
                                    title={`${p.name} surface (hears all moons)`}
                                    className="flex min-h-[38px] min-w-0 flex-1 items-center gap-2 px-1.5 py-1 text-left"
                                  >
                                    <PlanetArt name={p.name} size={24} />
                                    <span className="min-w-0 flex-1">
                                      <span className={cn('block truncate text-xs font-semibold', onSurface ? 'text-accent' : 'text-ink')}>{p.name}</span>
                                    </span>
                                    {totalInSystem > 0 && (
                                      <span className="flex items-center gap-1 rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-medium text-muted">
                                        <Users className="h-2.5 w-2.5" />{totalInSystem}
                                      </span>
                                    )}
                                  </button>
                                  <button
                                    onClick={() => setCollapsedPlanets((c) => ({ ...c, [p.id]: planetExpanded }))}
                                    className="flex h-9 w-7 shrink-0 items-center justify-center text-muted hover:text-ink"
                                    aria-label={planetExpanded ? `Collapse ${p.name} moons` : `Expand ${p.name} moons`}
                                    aria-expanded={planetExpanded}
                                  >
                                    {planetExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                                  </button>
                                </div>

                                {planetExpanded && (
                                  <div className="ml-3 mt-0.5 space-y-0.5 border-l border-white/[0.07] pl-2">
                                    {/* Members on planet surface */}
                                    {surfacePeople.map((pt) => renderMemberRow(pt, srv.id))}

                                    {/* Moons and their members */}
                                    {moonsFiltered.map((m) => {
                                      const onMoon = isActiveSrv && activeRoomId === m.id && viewMode === 'map';
                                      const moonPeople = m.participants.filter((pt) => memberMatches(pt.displayName) || serverActive || memberMatches(m.name) || memberMatches(p.name));
                                      return (
                                        <div key={m.id} className="pt-0.5">
                                          <button
                                            onClick={() => void enterZone(srv.id, m.id)}
                                            title={m.topic || `${m.name} moon (isolated voice)`}
                                            className={cn(
                                              'flex min-h-[34px] w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors',
                                              onMoon ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-white/[0.04] hover:text-ink',
                                            )}
                                          >
                                            <MoonArt name={m.name} size={18} />
                                            <span className={cn('min-w-0 flex-1 truncate text-[11px] font-medium', onMoon ? 'text-accent' : 'text-ink/90')}>{m.name}</span>
                                            {m.participants.some((x) => x.speaking) && <span className="h-1.5 w-1.5 rounded-full bg-speaking shadow-[0_0_6px_#48B880]" />}
                                            {m.participants.length > 0 && <span className="text-[9px] text-muted/80">{m.participants.length}</span>}
                                          </button>
                                          {moonPeople.length > 0 && (
                                            <div className="ml-2.5 border-l border-white/[0.06] pl-2">
                                              {moonPeople.map((pt) => renderMemberRow(pt, srv.id))}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}

                                    {!surfacePeople.length && !moonsFiltered.length && q && (
                                      <p className="px-2 py-1 text-[10px] text-muted/70">No matching people or moons</p>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}

                        {isActiveSrv && user && !user.isGuest && canManageServer(srv, user) && (
                          <button
                            onClick={() => setModal('room', true)}
                            className="mt-1 flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/[0.08] text-[11px] text-muted hover:border-accent/40 hover:text-accent"
                          >
                            <Plus className="h-3 w-3" /> New planet
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Bottom profile bar */}
      <div className="shrink-0 border-t border-white/[0.07] p-2.5">
        <div className="flex items-center gap-2 rounded-xl bg-white/[0.03] p-1.5">
          <button onClick={() => useStore.getState().openProfile()} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left" title="Open profile">
            <Avatar name={user?.displayName || 'You'} avatarUrl={user?.avatarUrl} accentColor={user?.accentColor} size="sm" isGuest={user?.isGuest} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium text-ink">{user?.displayName}</span>
              <span className="block truncate text-[10px] text-muted">{user?.isGuest ? 'Guest pass' : user?.customStatus || 'Online'}</span>
            </span>
          </button>
          <button onClick={() => setModal('settings', true)} className="flex h-10 w-9 items-center justify-center rounded-lg text-muted hover:bg-white/10 hover:text-ink" aria-label="Settings" title="Settings">
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
}
