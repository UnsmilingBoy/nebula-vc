import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, ChevronDown, PanelLeftClose, PanelLeftOpen, Lock, Globe, MessageSquare, Settings, ChevronRight } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { Avatar } from '@/components/ui/avatar';
import { PlanetArt, MoonArt } from '@/components/space/PlanetArt';
import { cn } from '@/lib/utils';
import type { Room } from '@/types/models';

export function RoomList({ searchInputRef }: { searchInputRef: React.RefObject<HTMLInputElement> }) {
  const {
    rooms, activeRoomId, hoveredRoomId, leftCollapsed, toggleLeftCollapsed,
    joinRoom, setHoveredRoom, servers, activeServerId, openServerHub,
    user, setModal, viewMode, selectDM, dms,
  } = useStore();

  const activeServer = servers.find((s) => s.id === activeServerId);
  const [query, setQuery] = useState('');
  const [collapsedSystems, setCollapsedSystems] = useState<Record<string, boolean>>({});
  const pointerOver = useRef(false);
  const frozenOrder = useRef<string[]>([]);

  const planets = useMemo(() => rooms.filter((r) => r.kind !== 'moon' && !r.parentId).sort((a, b) => a.position - b.position), [rooms]);
  const moonsOf = (pid: string) => rooms.filter((r) => r.parentId === pid).sort((a, b) => a.position - b.position);

  const activePlanetId = useMemo(() => {
    const cur = rooms.find((r) => r.id === activeRoomId);
    return cur ? cur.parentId || cur.id : null;
  }, [rooms, activeRoomId]);

  const totalInPlanet = (p: Room, moons: Room[]) => p.participants.length + moons.reduce((n, m) => n + m.participants.length, 0);

  const sortedPlanets = useMemo(() => {
    const sorted = [...planets].sort((a, b) => {
      const aAct = a.id === activePlanetId || totalInPlanet(a, moonsOf(a.id)) > 0 ? 1 : 0;
      const bAct = b.id === activePlanetId || totalInPlanet(b, moonsOf(b.id)) > 0 ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      return a.position - b.position;
    });
    if (pointerOver.current && frozenOrder.current.length === sorted.length) {
      const pos = new Map(frozenOrder.current.map((id, i) => [id, i]));
      sorted.sort((a, b) => (pos.get(a.id) ?? 99) - (pos.get(b.id) ?? 99));
    } else {
      frozenOrder.current = sorted.map((p) => p.id);
    }
    return sorted;
  }, [planets, activePlanetId]);

  const q = query.trim().toLowerCase();
  const matchesPlanet = (p: Room, moons: Room[]) => !q || p.name.toLowerCase().includes(q) || p.topic.toLowerCase().includes(q) || moons.some((m) => m.name.toLowerCase().includes(q) || m.topic.toLowerCase().includes(q));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchInputRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchInputRef]);

  return (
    <aside className={cn('glass flex h-full flex-col border-y-0 border-l-0 transition-all duration-200 z-20', leftCollapsed ? 'w-[68px]' : 'w-[238px]')} aria-label="Planets and moons">
      <div className="p-2.5 pb-2">
        <div className="flex items-center gap-1">
          <button
            onClick={() => openServerHub('discover')}
            className={cn('lift flex h-11 min-w-0 flex-1 items-center gap-2 rounded-control border border-white/[0.07] bg-white/[0.04] px-2.5 text-left hover:bg-raised', leftCollapsed && 'justify-center px-0')}
            title="Switch server · discover public servers"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-xs font-bold text-accent border border-accent/25">
              {activeServer ? activeServer.name.slice(0, 1).toUpperCase() : 'N'}
            </span>
            {!leftCollapsed && (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-ink leading-tight">{activeServer?.name || 'Nebula'}</span>
                  <span className="flex items-center gap-1 text-[10px] text-muted leading-tight">
                    {activeServer?.isPublic !== false ? <Globe className="h-2.5 w-2.5" /> : <Lock className="h-2.5 w-2.5" />}
                    {activeServer?.isPublic !== false ? 'Public server' : 'Private server'}
                  </span>
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
              </>
            )}
          </button>
          {!leftCollapsed && (
            <button onClick={toggleLeftCollapsed} className="flex h-11 w-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-white/5 hover:text-ink" aria-label="Collapse planet list" title="Collapse">
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>
        {leftCollapsed && (
          <button onClick={toggleLeftCollapsed} className="mt-1 flex h-11 w-full items-center justify-center rounded-control text-muted hover:bg-white/5 hover:text-ink" aria-label="Expand planet list" title="Expand">
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}
      </div>

      {!leftCollapsed && (
        <div className="px-2.5 pb-2">
          <label className="relative block">
            <span className="sr-only">Search planets or moons</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a planet…"
              className="h-9 w-full rounded-control border border-border bg-bg/70 pl-8 pr-11 text-xs text-ink placeholder:text-muted/70 focus:border-accent/50 focus:outline-none"
            />
            <kbd className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 rounded border border-white/[0.07] bg-white/5 px-1 text-[9px] text-muted">Ctrl K</kbd>
          </label>
        </div>
      )}

      <div
        className="flex-1 overflow-y-auto px-2 py-1 space-y-1.5"
        onMouseEnter={() => { pointerOver.current = true; }}
        onMouseLeave={() => { pointerOver.current = false; frozenOrder.current = planets.map((p) => p.id); }}
      >
        {!leftCollapsed && <div className="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted/80">Planets & moons · {planets.length}</div>}

        {sortedPlanets.filter((p) => matchesPlanet(p, moonsOf(p.id))).map((p) => {
          const moons = moonsOf(p.id);
          const isSystemActive = activePlanetId === p.id && viewMode === 'map';
          const onSurface = activeRoomId === p.id && viewMode === 'map';
          const isHovered = hoveredRoomId === p.id;
          const total = totalInPlanet(p, moons);
          const speaking = p.participants.some((x) => x.speaking) || moons.some((m) => m.participants.some((x) => x.speaking));
          const collapsed = collapsedSystems[p.id] ?? false;

          return (
            <div key={p.id} className="space-y-0.5">
              <div
                onMouseEnter={() => setHoveredRoom(p.id)}
                onMouseLeave={() => setHoveredRoom(null)}
                className={cn(
                  'flex items-center rounded-control border transition-colors',
                  isSystemActive ? 'border-accent/40 bg-accent/[0.10]' : isHovered ? 'border-white/[0.07] bg-white/[0.05]' : 'border-transparent hover:bg-white/[0.04]',
                  leftCollapsed && 'justify-center'
                )}
              >
                <button
                  onClick={() => void joinRoom(p.id)}
                  title={`${p.name} surface. Hear all moons.`}
                  className={cn('flex min-h-[44px] min-w-0 flex-1 items-center gap-2 px-1.5 text-left', leftCollapsed && 'justify-center px-0')}
                >
                  <span className="relative flex h-8 w-8 shrink-0 items-center justify-center">
                    <PlanetArt name={p.name} size={leftCollapsed ? 32 : 30} />
                    {speaking && <span className="absolute -right-0.5 top-0 h-2 w-2 rounded-full bg-speaking ring-2 ring-surface" aria-label="Speaking in system" />}
                  </span>
                  {!leftCollapsed && (
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-xs font-semibold', onSurface ? 'text-accent' : 'text-ink')}>{p.name}</span>
                      <span className="block text-[10px] text-muted">{onSurface ? 'You are here' : total ? `${total} in system` : 'Empty'}</span>
                    </span>
                  )}
                </button>
                {!leftCollapsed && (
                  <button
                    onClick={() => setCollapsedSystems((s) => ({ ...s, [p.id]: !collapsed }))}
                    className="flex h-11 w-7 items-center justify-center text-muted hover:text-ink"
                    aria-label={collapsed ? `Expand ${p.name}'s moons` : `Collapse ${p.name}'s moons`}
                    aria-expanded={!collapsed}
                  >
                    {collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                )}
              </div>

              {!leftCollapsed && !collapsed && (
                <div className="ml-4 space-y-0.5 border-l border-white/[0.07] pl-2">
                  {moons.map((m) => {
                    const isMoonActive = activeRoomId === m.id && viewMode === 'map';
                    const speakingM = m.participants.some((x) => x.speaking);
                    return (
                      <button
                        key={m.id}
                        onClick={() => void joinRoom(m.id)}
                        title={m.topic || `${m.name} moon`}
                        className={cn(
                          'flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2 text-left transition-colors',
                          isMoonActive ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-white/[0.05] hover:text-ink'
                        )}
                      >
                        <MoonArt name={m.name} size={20} />
                        <span className="min-w-0 flex-1">
                          <span className={cn('block truncate text-xs font-medium leading-tight', isMoonActive ? 'text-accent' : 'text-ink/90')}>{m.name}</span>
                          <span className="block truncate text-[10px] text-muted leading-tight">
                            {m.participants.length ? m.participants.map((pt) => pt.userId === user?.id ? 'You' : pt.displayName).join(', ') : 'Empty'}
                          </span>
                        </span>
                        {speakingM && <span className="h-1.5 w-1.5 rounded-full bg-speaking shadow-[0_0_6px_#48B880]" aria-label="Speaking on moon" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {!leftCollapsed && (
          <button
            onClick={() => setModal('room', true)}
            className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-control border border-dashed border-white/[0.07] text-xs font-medium text-muted hover:border-accent/40 hover:text-accent"
          >
            <Plus className="h-3.5 w-3.5" /> + New planet
          </button>
        )}
      </div>

      <div className="border-t border-white/[0.07] p-2 space-y-1">
        <button
          onClick={() => {
            if (user?.isGuest) { setModal('auth', true); return; }
            if (dms.length) void selectDM(dms[0].id);
            else setModal('startDM', true);
          }}
          className={cn('flex h-11 w-full items-center gap-2 rounded-control px-2.5 text-xs text-muted hover:bg-white/5 hover:text-ink', viewMode === 'dm' && 'bg-white/[0.07] text-ink', leftCollapsed && 'justify-center px-0')}
          title={user?.isGuest ? 'Sign in for private messages' : 'Private messages'}
        >
          <MessageSquare className="h-4 w-4 shrink-0 text-accent" />
          {!leftCollapsed && <span className="flex-1 text-left font-medium">Direct messages</span>}
          {!leftCollapsed && dms.length > 0 && <span className="rounded-full bg-accent/15 px-1.5 text-[10px] text-accent">{dms.length}</span>}
        </button>

        <div className={cn('flex items-center gap-2 rounded-control bg-white/[0.03] p-1.5', leftCollapsed && 'justify-center p-1')}>
          <button onClick={() => useStore.getState().openProfile()} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left" title="Open profile">
            <Avatar name={user?.displayName || 'You'} accentColor={user?.accentColor} size="sm" isGuest={user?.isGuest} />
            {!leftCollapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-ink">{user?.displayName}</span>
                <span className="block text-[10px] text-muted">{user?.isGuest ? 'Guest pass' : user?.customStatus || 'Online'}</span>
              </span>
            )}
          </button>
          {!leftCollapsed && (
            <button onClick={() => setModal('settings', true)} className="flex h-11 w-9 items-center justify-center rounded-lg text-muted hover:bg-white/10 hover:text-ink" aria-label="Settings" title="Settings">
              <Settings className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
