import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Plus, Minus, Maximize, Globe, Lock, Users, PlusCircle, Orbit, Sparkles, PanelRightClose, PanelRightOpen, Compass, Server, Volume2, Video, Info, Shield, MonitorUp } from 'lucide-react';
import { canManageServer } from '@/services/server-permissions';
import { useStore } from '@/store/useStore';
import { Avatar } from '@/components/ui/avatar';
import { Tip, TipLines } from '@/components/ui/tooltip';
import { PlanetArt, MoonArt } from '@/components/space/PlanetArt';
import { describeHearing } from '@/services/hearing';
import { zoneMetaForZone } from '@/store/useStore';
import { userMenuTriggerProps } from '@/components/user/UserContextMenu';
import { cn, uiScale } from '@/lib/utils';
import type { Participant, Room } from '@/types/models';

function orbitRadius(p: Room) {
  return 110 + Math.max(1, Math.min(3, p.sizeTier)) * 9; // 110–137px
}
function sphereRadius(p: Room) {
  return 44 + p.sizeTier * 9; // 53–71px
}

const MOON_ANGLES = [-90, 30, 150]; // degrees

export function SolarMap() {
  const {
    servers, activeServerId, rooms, activeRoomId, hoveredRoomId, joinRoom, setHoveredRoom,
    user, setModal, openServerHub, rightOpen, reduceEffects, setReduceEffects,
    mode, connectionStatus, mapFocusMode, setVideoStageWanted, videoStageWanted,
  } = useStore();
  const activeServer = servers.find((s) => s.id === activeServerId);
  const liveSharers = rooms.flatMap((r) =>
    r.participants
      .filter((p) => p.screenSharing)
      .map((p) => ({ ...p, roomName: r.parentId ? `${rooms.find((x) => x.id === r.parentId)?.name || ''} / ${r.name}` : r.name })),
  );

  const planets = useMemo(() => rooms.filter((r) => r.kind !== 'moon' && !r.parentId).sort((a, b) => a.position - b.position), [rooms]);
  const moonsOf = useMemo(() => {
    const map = new Map<string, Room[]>();
    for (const r of rooms) {
      if (r.parentId) {
        const arr = map.get(r.parentId) || [];
        arr.push(r);
        map.set(r.parentId, arr);
      }
    }
    for (const arr of map.values()) arr.sort((a, b) => a.position - b.position);
    return map;
  }, [rooms]);

  const activeZone = rooms.find((r) => r.id === activeRoomId);
  const activePlanetId = activeZone ? (activeZone.parentId || activeZone.id) : planets[0]?.id;
  const activePlanet = planets.find((p) => p.id === activePlanetId);
  const activeMoons = activePlanet ? (moonsOf.get(activePlanet.id) || []) : [];
  const myZoneMeta = activeRoomId ? zoneMetaForZone(rooms, activeRoomId) : null;
  const hearingSummary = myZoneMeta ? describeHearing(myZoneMeta, activeMoons) : activeServer?.description || '';
  const hearingDetail = myZoneMeta?.zoneKind === 'moon'
    ? `You only hear people on ${activeZone?.name}. Surface and other moons are separate. Click a planet to hear its whole system.`
    : 'On the surface you hear surface voice and every moon. People on moons only hear their own moon.';

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(0.85);
  const [panning, setPanning] = useState(false);
  const [isSmallMap, setIsSmallMap] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panStart = useRef({ x: 0, y: 0, px: 0, py: 0 });
  const [dragSelf, setDragSelf] = useState<{ dx: number; dy: number; dropTargetId?: string } | null>(null);
  const selfDragOrigin = useRef<{ x: number; y: number } | null>(null);

  const fitAll = () => {
    const el = containerRef.current;
    if (!planets.length || !el) { setPan({ x: 0, y: 0 }); setZoom(0.85); return; }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of planets) {
      const ext = orbitRadius(p) + 66;
      minX = Math.min(minX, p.spatialX - ext);
      maxX = Math.max(maxX, p.spatialX + ext);
      minY = Math.min(minY, p.spatialY - ext - 16);
      maxY = Math.max(maxY, p.spatialY + ext + 44);
    }
    const w = el.clientWidth - 90;
    const h = el.clientHeight - 175; // account for header, zone switcher bar and dock
    const z = Math.max(0.4, Math.min(1.15, w / (maxX - minX), h / (maxY - minY)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setZoom(z);
    setPan({ x: -cx * z, y: -cy * z + 10 });
  };

  // Focus behavior: fit whole solar system on server load, center parent planet on zone switch.
  useEffect(() => {
    const id = window.setTimeout(() => {
      const el = containerRef.current;
      if (mapFocusMode === 'fit' || !activePlanet || !el) { fitAll(); return; }
      const targetZoom = Math.max(zoom, 1.0);
      setZoom(targetZoom);
      setPan({ x: -activePlanet.spatialX * targetZoom, y: -activePlanet.spatialY * targetZoom + 12 });
    }, 50);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapFocusMode, activePlanetId, activeServerId]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setIsSmallMap((entries[0]?.contentRect.width || 800) < 520));
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((z) => Math.max(0.35, Math.min(2.2, z * Math.exp(-e.deltaY * 0.0011))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', onWheel); };
  }, []);

  const onMapPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-interactive="true"]')) return;
    if (e.button !== 0 && e.button !== 1) return;
    setPanning(true);
    panStart.current = { x: pan.x, y: pan.y, px: e.clientX, py: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  // Convert screen coordinates to solar map world coordinates.
  // Pointer values are screen pixels; app layout pixels are screen pixels / UI scale.
  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = containerRef.current!.getBoundingClientRect();
    const scale = uiScale();
    return {
      x: ((clientX - rect.left - rect.width / 2) / scale - pan.x) / zoom,
      y: ((clientY - rect.top - rect.height / 2) / scale - pan.y) / zoom,
    };
  };

  // Slow orbital motion state (refs so 60fps transform updates never re-render React tree).
  const moonElsRef = useRef(new Map<string, HTMLDivElement>());
  const orbitOffsetRef = useRef(new Map<string, number>()); // degrees
  const pausedPlanetsRef = useRef(new Set<string>());
  const dragActiveRef = useRef(false);
  const resumeTimersRef = useRef(new Map<string, number>());

  useEffect(() => { dragActiveRef.current = Boolean(dragSelf); }, [dragSelf]);

  const pausePlanet = useCallback((planetId: string) => {
    const t = resumeTimersRef.current.get(planetId);
    if (t) { clearTimeout(t); resumeTimersRef.current.delete(planetId); }
    pausedPlanetsRef.current.add(planetId);
  }, []);

  const resumePlanet = useCallback((planetId: string) => {
    if (resumeTimersRef.current.has(planetId)) return;
    const t = window.setTimeout(() => {
      pausedPlanetsRef.current.delete(planetId);
      resumeTimersRef.current.delete(planetId);
    }, 90);
    resumeTimersRef.current.set(planetId, t);
  }, []);

  useEffect(() => {
    return () => { resumeTimersRef.current.forEach((t) => clearTimeout(t)); };
  }, []);

  // Angular speed: ~2.2-3.2 degrees/sec -> full orbit takes ~2 minutes ("very slowly").
  const moonSpeeds = useMemo(() => {
    const map = new Map<string, number>();
    planets.forEach((p, i) => {
      const dir = i % 2 === 0 ? 1 : -1;
      map.set(p.id, dir * (2.1 + (i % 3) * 0.45));
    });
    return map;
  }, [planets]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      for (const p of planets) {
        let offset = orbitOffsetRef.current.get(p.id) || 0;
        if (!reduceEffects && !dragActiveRef.current && !pausedPlanetsRef.current.has(p.id)) {
          offset += (moonSpeeds.get(p.id) || 2.4) * dt;
          orbitOffsetRef.current.set(p.id, offset);
        }
        const orbit = orbitRadius(p);
        const ms = (moonsOf.get(p.id) || []).slice(0, 3);
        ms.forEach((m, idx) => {
          const rad = ((MOON_ANGLES[idx] + offset) * Math.PI) / 180;
          const mx = Math.cos(rad) * orbit;
          const my = Math.sin(rad) * orbit;
          const el = moonElsRef.current.get(m.id);
          if (el) el.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0) translate(-50%, -50%)`;
        });
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [planets, moonsOf, moonSpeeds, reduceEffects]);

  const moonWorldPos = (p: Room, idx: number) => {
    const deg = MOON_ANGLES[idx % 3] + (orbitOffsetRef.current.get(p.id) || 0);
    const rad = (deg * Math.PI) / 180;
    const orbit = orbitRadius(p);
    return { x: p.spatialX + Math.cos(rad) * orbit, y: p.spatialY + Math.sin(rad) * orbit };
  };

  /** Finds the planet or moon under a world position (shared by drag move and drop). */
  const dropTargetAt = (w: { x: number; y: number }) => {
    let targetId: string | undefined;
    let best = Infinity;
    for (const p of planets) {
      const dp = Math.hypot(w.x - p.spatialX, w.y - p.spatialY);
      if (dp < sphereRadius(p) + 34 && dp < best) { targetId = p.id; best = dp; }
      const ms = moonsOf.get(p.id) || [];
      ms.slice(0, 3).forEach((m, i) => {
        const mp = moonWorldPos(p, i);
        const dm = Math.hypot(w.x - mp.x, w.y - mp.y);
        if (dm < 44 && dm < best) { targetId = m.id; best = dm; }
      });
    }
    return targetId;
  };

  const showParticipantMenu = (e: React.MouseEvent | React.PointerEvent, pt: Participant) => {
    e.preventDefault();
    e.stopPropagation();
    useStore.getState().openUserMenu(e.clientX, e.clientY, {
      userId: pt.userId,
      username: pt.username || pt.displayName.toLowerCase().replace(/\s+/g, '.'),
      displayName: pt.displayName,
      avatarUrl: pt.avatarUrl,
      accentColor: pt.accentColor,
      isGuest: pt.isGuest,
      roomId: pt.roomId,
    });
  };

  const startSelfDrag = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    selfDragOrigin.current = { x: e.clientX, y: e.clientY };
    setDragSelf({ dx: 0, dy: 0 });
  };

  useEffect(() => {
    if (!dragSelf) return;
    const move = (e: PointerEvent) => {
      if (!selfDragOrigin.current) return;
      const dx = e.clientX - selfDragOrigin.current.x;
      const dy = e.clientY - selfDragOrigin.current.y;
      setDragSelf({ dx, dy, dropTargetId: dropTargetAt(screenToWorld(e.clientX, e.clientY)) });
    };
    const up = (e: PointerEvent) => {
      const origin = selfDragOrigin.current;
      const moved = origin ? Math.hypot(e.clientX - origin.x, e.clientY - origin.y) : 0;
      if (moved >= 8) {
        // Recompute drop target synchronously.
        const targetId = dropTargetAt(screenToWorld(e.clientX, e.clientY));
        if (targetId && targetId !== activeRoomId) {
          void joinRoom(targetId);
          const dest = rooms.find((r) => r.id === targetId);
          useStore.getState().showToast(dest?.parentId ? `Moved to ${dest.name}` : `Moved to ${dest?.name || ''} surface`, 'success');
        }
      }
      setDragSelf(null);
      selfDragOrigin.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragSelf !== null, planets, moonsOf, pan, zoom, rooms, joinRoom]);

  const handleKeyPan = (e: React.KeyboardEvent) => {
    const step = 60;
    if (e.key === 'ArrowLeft') { e.preventDefault(); setPan((p) => ({ ...p, x: p.x + step })); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setPan((p) => ({ ...p, x: p.x - step })); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setPan((p) => ({ ...p, y: p.y + step })); }
    if (e.key === 'ArrowDown') { e.preventDefault(); setPan((p) => ({ ...p, y: p.y - step })); }
    if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(2.2, z + 0.1));
    if (e.key === '-') setZoom((z) => Math.max(0.35, z - 0.1));
  };

  return (
    <main className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden" aria-label="Solar system voice map">
      {/* Top header */}
      <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] bg-bg/80 px-2 backdrop-blur-xl sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent', isSmallMap && 'hidden')}>
            <Orbit className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-ink">{activeServer?.name || 'Nebula'}</h1>
              {activeServer && (
                <Tip content={activeServer.isPublic ? 'Anyone can find and visit this server' : 'Access requires membership or an invite code'}>
                  <span className={cn('inline-flex items-center gap-1 rounded-full border border-white/[0.09] bg-white/[0.03] px-2 py-0.5 text-[10px] font-medium text-muted', isSmallMap ? 'hidden' : 'hidden sm:inline-flex')}>
                    {activeServer.isPublic ? <Globe className="h-2.5 w-2.5" /> : <Lock className="h-2.5 w-2.5" />}
                    {activeServer.isPublic ? 'Public' : 'Private'}
                  </span>
                </Tip>
              )}
              {mode === 'demo' && (
                <Tip content="Demo mode uses simulated rooms and people. Voice and messages stay on this device.">
                  <span className={cn('rounded-full border border-amber-400/25 bg-amber-400/10 px-2 py-0.5 text-[10px] text-amber-200', isSmallMap && 'hidden')}>Demo</span>
                </Tip>
              )}
            </div>
            {myZoneMeta ? (
              <Tip content={hearingDetail}>
                <p className="cursor-help truncate text-[11px] text-muted">{hearingSummary}</p>
              </Tip>
            ) : hearingSummary ? (
              <p className="truncate text-[11px] text-muted">{hearingSummary}</p>
            ) : null}
          </div>
        </div>

        <div className="flex min-w-0 shrink items-center gap-0.5 overflow-x-auto">
          <Tip content="Server members and their roles">
            <button onClick={() => setModal('members', true)} className="flex h-11 items-center gap-1 rounded-control px-2 text-xs text-muted hover:bg-white/5 hover:text-ink" aria-label="View server members">
              <Users className="h-4 w-4" /><span className="hidden 2xl:inline">Members</span>
            </button>
          </Tip>
          <Tip content="Server roles and permissions">
            <button onClick={() => useStore.getState().openServerSettings('roles')} className="flex h-11 items-center gap-1 rounded-control px-2 text-xs text-muted hover:bg-white/5 hover:text-accent" data-testid="topbar-roles-button">
              <Shield className="h-4 w-4" /><span className="hidden 2xl:inline">Roles</span>
            </button>
          </Tip>
          {user && !user.isGuest && activeServer && canManageServer(activeServer, user) && (
            <Tip content="Create a planet with three voice moons">
              <button onClick={() => setModal('room', true)} className="flex h-11 items-center gap-1 rounded-control px-2 text-xs text-muted hover:bg-white/5 hover:text-ink" aria-label="Create a planet">
                <PlusCircle className="h-4 w-4" /><span className="hidden 2xl:inline">Planet</span>
              </button>
            </Tip>
          )}
          <Tip content={videoStageWanted ? 'Close stream stage (cameras and screens keep running)' : liveSharers.length ? `${liveSharers.length} screen share(s) live — open the stage to watch` : 'Open the voice stage for screens, cameras and audio'}>
            <button
              onClick={() => setVideoStageWanted(!videoStageWanted)}
              aria-pressed={videoStageWanted}
              className={`relative flex h-11 items-center gap-1.5 rounded-control px-2.5 text-xs font-medium ${videoStageWanted ? 'bg-accent/15 text-accent' : liveSharers.length ? 'bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15' : 'text-muted hover:bg-white/5 hover:text-ink'}`}
              aria-label={videoStageWanted ? 'Close stream stage' : 'Open stream stage'}
              data-testid="topbar-stream-stage-button"
            >
              <MonitorUp className="h-4 w-4" />
              <span className="hidden 2xl:inline">{liveSharers.length ? `Live (${liveSharers.length})` : videoStageWanted ? 'Stage open' : 'Stage'}</span>
              {liveSharers.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />}
            </button>
          </Tip>
          <Tip content="Discover, join or create servers">
            <button onClick={() => openServerHub('discover')} className="flex h-11 shrink-0 items-center gap-1 rounded-control px-2 text-xs text-muted hover:bg-white/5 hover:text-ink" aria-label="Servers and invites">
              <Server className="h-4 w-4" /><span className="hidden 2xl:inline">Servers</span>
            </button>
          </Tip>
          <Tip content={reduceEffects ? 'Effects reduced: blur and glow are off. Click to restore.' : 'Reduce effects (disable blur, glow and animations)'}>
            <button
              onClick={() => setReduceEffects(!reduceEffects)}
              aria-pressed={reduceEffects}
              className={`flex h-11 w-11 items-center justify-center rounded-control ${reduceEffects ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-white/5'}`}
              aria-label="Reduce effects"
            >
              <Sparkles className="h-4 w-4" />
            </button>
          </Tip>
          <Tip content={rightOpen ? 'Close side panel' : 'Open chat and music panel'}>
            <button onClick={() => useStore.setState({ rightOpen: !rightOpen })} className="flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-white/5 hover:text-ink" aria-label={rightOpen ? 'Close side panel' : 'Open side panel'}>
              {rightOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
            </button>
          </Tip>
        </div>
      </header>

      {connectionStatus !== 'online' && mode === 'live' && (
        <div className="z-20 border-b border-amber-400/20 bg-amber-400/10 px-3 py-1.5 text-center text-[11px] text-amber-200">
          Reconnecting to Nebula server…
        </div>
      )}

      {/* Solar map viewport */}
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyPan}
        onPointerDown={onMapPointerDown}
        onPointerMove={(e) => { if (panning) { const s = uiScale(); setPan({ x: panStart.current.x + (e.clientX - panStart.current.px) / s, y: panStart.current.y + (e.clientY - panStart.current.py) / s }); } }}
        onPointerUp={() => setPanning(false)}
        className={cn('relative min-h-0 flex-1 overflow-hidden outline-none select-none', panning ? 'cursor-grabbing' : 'cursor-grab')}
        aria-label="Solar system voice map. Arrow keys pan, plus and minus zoom."
      >
        {/* Discord-style live share discovery banner over the voice map */}
        {liveSharers.length > 0 && (
          <div
            data-interactive="true"
            className="glass absolute left-1/2 top-3 z-20 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 rounded-full border-emerald-400/20 py-1.5 pl-3 pr-1.5 shadow-float"
            data-testid="map-live-stream-banner"
          >
            <span className="flex h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            <MonitorUp className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
            <div className="min-w-0 truncate text-xs text-ink">
              <span className="font-semibold text-emerald-300">{liveSharers[0].displayName}</span>
              {liveSharers.length > 1 ? ` and ${liveSharers.length - 1} more` : ''} sharing in <span className="text-muted">{liveSharers[0].roomName}</span>
            </div>
            <button
              onClick={() => void useStore.getState().watchStream(liveSharers[0].userId, liveSharers[0].roomId)}
              className="ml-1 shrink-0 rounded-full bg-accent px-3 py-1 text-[11px] font-semibold text-on-accent hover:bg-accent/90"
              data-testid="map-watch-live-button"
            >
              Watch
            </button>
          </div>
        )}

        <motion.div
          className="pointer-events-none absolute left-1/2 top-1/2 h-0 w-0"
          animate={{ x: pan.x, y: pan.y, scale: zoom }}
          transition={panning || reduceEffects ? { duration: 0 } : { type: 'spring', stiffness: 210, damping: 28 }}
        >
          {/* Subtle dashed constellation links between neighboring planets */}
          <svg className="pointer-events-none absolute overflow-visible" width="1" height="1">
            {planets.map((p) => {
              const next = planets.filter((q) => q.id !== p.id).sort((a, b) => Math.hypot(p.spatialX - a.spatialX, p.spatialY - a.spatialY) - Math.hypot(p.spatialX - b.spatialX, p.spatialY - b.spatialY))[0];
              if (!next || p.id > next.id) return null;
              return <line key={`${p.id}-${next.id}`} x1={p.spatialX} y1={p.spatialY} x2={next.spatialX} y2={next.spatialY} stroke="rgba(255,255,255,0.045)" strokeWidth="1.5" strokeDasharray="3 8" />;
            })}
          </svg>

          {planets.map((p) => {
            const orbit = orbitRadius(p);
            const sr = sphereRadius(p);
            const moons = (moonsOf.get(p.id) || []).slice(0, 3);
            const isHovered = hoveredRoomId === p.id;
            const isCurrentSystem = activePlanetId === p.id;
            const onSurface = activeRoomId === p.id;
            const surfacePeople = p.participants;
            const moonPeopleCount = moons.reduce((n, m) => n + m.participants.length, 0);

            return (
              <div key={p.id} className="pointer-events-none absolute" style={{ left: p.spatialX, top: p.spatialY }}>
                {/* Orbit path (invisible wider band pauses moons on hover so they are easy to click) */}
                <svg className="pointer-events-none absolute overflow-visible" width="1" height="1">
                  <circle cx="0" cy="0" r={orbit} fill="none" stroke={isCurrentSystem ? 'rgba(58,154,108,0.26)' : isHovered ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.11)'} strokeWidth={isCurrentSystem ? 1.4 : 1} strokeDasharray="4 6" />
                  <circle cx="0" cy="0" r={sr + 12} fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth="1" />
                  <circle
                    cx="0" cy="0" r={orbit} fill="none" stroke="transparent" strokeWidth="40"
                    className="pointer-events-auto"
                    onMouseEnter={() => { pausePlanet(p.id); setHoveredRoom(p.id); }}
                    onMouseLeave={() => { resumePlanet(p.id); setHoveredRoom(null); }}
                  />
                </svg>

                {/* Planet body */}
                <div
                  data-interactive="true"
                  onClick={() => void joinRoom(p.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void joinRoom(p.id); } }}
                  role="button"
                  tabIndex={0}
                  onMouseEnter={() => setHoveredRoom(p.id)}
                  onMouseLeave={() => setHoveredRoom(null)}
                  onFocus={() => setHoveredRoom(p.id)}
                  onBlur={() => setHoveredRoom(null)}
                  aria-label={`${p.name} planet surface${onSurface ? ', you are here' : ''}`}
                  className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full transition-transform duration-150 focus-visible:outline-accent"
                  style={{ width: sr * 2 + 20, height: sr * 2 + 20, transform: isHovered && !reduceEffects ? 'translate(-50%, -50%) scale(1.03)' : 'translate(-50%, -50%)' }}
                >
                  <Tip
                    content={
                      <TipLines
                        title={`${onSurface ? 'On' : 'Join'} ${p.name} surface`}
                        detail={`${surfacePeople.length} on surface · ${moonPeopleCount} on moons. Surface hears all moons.`}
                      />
                    }
                  >
                    <span className="pointer-events-none block h-full w-full">
                      {onSurface && <span className="absolute inset-1 rounded-full border-2 border-accent shadow-[0_0_24px_rgba(58,154,108,0.22)]" />}
                      <PlanetArt name={p.name} size={sr * 2} className="block h-full w-full" />
                    </span>
                  </Tip>

                  {/* Surface occupant avatars along lower rim */}
                  <div className="pointer-events-none absolute inset-0">
                    {surfacePeople.slice(0, 5).map((pt, i) => {
                      const isSelf = pt.userId === user?.id;
                      const angles = [140, 220, 100, 260, 180];
                      const ang = (angles[i % angles.length] * Math.PI) / 180;
                      const dist = sr + 5;
                      const ox = Math.cos(ang) * dist;
                      const oy = Math.sin(ang) * dist;
                      return (
                        <Tip
                          key={pt.userId}
                          content={isSelf ? 'You · Drag to move, or right-click for options' : `${pt.displayName} · Click for volume, mute and profile options`}
                          side="bottom"
                        >
                          <span
                            data-user-menu-trigger="true"
                            onPointerDown={isSelf ? startSelfDrag : (e) => e.stopPropagation()}
                            onClick={isSelf ? (e) => e.stopPropagation() : (e) => showParticipantMenu(e, pt)}
                            onContextMenu={(e) => showParticipantMenu(e, pt)}
                            className={cn('absolute pointer-events-auto cursor-pointer', isSelf && 'cursor-grab active:cursor-grabbing')}
                            style={{ left: '50%', top: '50%', transform: `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))` }}
                          >
                            <Avatar name={pt.displayName} avatarUrl={pt.avatarUrl} accentColor={pt.accentColor} size="xs" speaking={pt.speaking} micMuted={pt.micMuted} isGuest={pt.isGuest} />
                          </span>
                        </Tip>
                      );
                    })}
                  </div>
                </div>

                {/* Planet label */}
                <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-center" style={{ top: orbit + 34 }}>
                  <div className={cn('text-xs font-semibold tracking-wide', onSurface ? 'text-accent' : 'text-ink')}>{p.name}</div>
                  <div className="max-w-[170px] text-[10px] leading-snug text-muted" style={{ whiteSpace: 'normal' }}>
                    {surfacePeople.length
                      ? surfacePeople.slice(0, 3).map((pt) => pt.userId === user?.id ? 'You' : pt.displayName).join(', ') + (surfacePeople.length > 3 ? ` +${surfacePeople.length - 3}` : '')
                      : 'Empty'}
                  </div>
                </div>

                {/* Three moons on the orbit (slow drift, pause on hover) */}
                {moons.map((m, idx) => {
                  const initialDeg = MOON_ANGLES[idx] + (orbitOffsetRef.current.get(p.id) || 0);
                  const ang = (initialDeg * Math.PI) / 180;
                  const mx = Math.cos(ang) * orbit;
                  const my = Math.sin(ang) * orbit;
                  const isMoonHere = activeRoomId === m.id;
                  const mSpeaking = m.participants.some((x) => x.speaking);
                  const isDropTarget = dragSelf?.dropTargetId === m.id;
                  const shownPeople = m.participants.slice(0, 3);
                  const extraCount = m.participants.length - shownPeople.length;

                  return (
                    <div
                      key={m.id}
                      ref={(el) => { if (el) moonElsRef.current.set(m.id, el); else moonElsRef.current.delete(m.id); }}
                      role="button"
                      tabIndex={0}
                      data-interactive="true"
                      onClick={() => void joinRoom(m.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void joinRoom(m.id); } }}
                      onMouseEnter={() => { pausePlanet(p.id); setHoveredRoom(p.id); }}
                      onMouseLeave={() => { resumePlanet(p.id); setHoveredRoom(null); }}
                      onFocus={() => pausePlanet(p.id)}
                      onBlur={() => resumePlanet(p.id)}
                      aria-label={`${m.name} moon, ${m.participants.length} people${isMoonHere ? ', you are here' : ''}`}
                      className={cn(
                        'pointer-events-auto absolute left-0 top-0 flex w-[108px] cursor-pointer flex-col items-center rounded-2xl py-1.5 transition-colors duration-150',
                        isDropTarget ? 'bg-accent/25 ring-2 ring-accent' : isMoonHere ? 'bg-accent/[0.12] ring-1 ring-accent/70' : 'hover:bg-white/[0.07]',
                      )}
                      style={{ transform: `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0) translate(-50%, -50%)` }}
                    >
                      <Tip
                        content={
                          <TipLines
                            title={`${isMoonHere ? 'On' : 'Join'} ${m.name}`}
                            detail={[m.topic, `${m.participants.length} in voice · hears this moon only`].filter(Boolean).join(' · ')}
                          />
                        }
                      >
                        <span className="flex flex-col items-center">
                          <span className={cn('relative flex items-center justify-center rounded-full p-1', mSpeaking && 'speaking-ring bg-speaking/10')}>
                            <MoonArt name={m.name} size={34} />
                            {mSpeaking && <Volume2 className="absolute -right-2 -top-1 h-3.5 w-3.5 rounded-full bg-surface p-0.5 text-speaking" />}
                          </span>
                          <span className={cn('mt-2 text-[11px] font-semibold leading-tight', isMoonHere ? 'text-accent' : 'text-ink')}>{m.name}</span>
                        </span>
                      </Tip>
                      <div
                        className="mt-0.5 flex max-w-full flex-wrap items-center justify-center gap-x-1 px-1 text-center text-[10px] leading-tight text-muted"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {shownPeople.length ? (
                          <>
                            {shownPeople.map((pt, i) => (
                              <span key={pt.userId} className="inline-flex items-center">
                                {i > 0 && <span className="mr-1 text-muted/60">,</span>}
                                <Tip content={pt.userId === user?.id ? 'You (right-click for options)' : `${pt.displayName} · Click for options`}>
                                  <button
                                    type="button"
                                    onClick={(e) => showParticipantMenu(e, pt)}
                                    onContextMenu={(e) => showParticipantMenu(e, pt)}
                                    className="rounded px-0.5 text-muted hover:bg-accent/15 hover:text-accent"
                                  >
                                    {pt.userId === user?.id ? 'You' : pt.displayName.split(' ')[0]}
                                  </button>
                                </Tip>
                              </span>
                            ))}
                            {extraCount > 0 && <span className="ml-1 text-muted">+{extraCount}</span>}
                          </>
                        ) : 'Empty'}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}

          {/* Drag ghost */}
          {dragSelf && Math.hypot(dragSelf.dx, dragSelf.dy) > 6 && activeZone && (
            <div className="pointer-events-none absolute z-40" style={{ left: dragSelf.dx / uiScale() / zoom, top: dragSelf.dy / uiScale() / zoom }}>
              <Avatar name={user?.displayName || 'You'} accentColor={user?.accentColor} size="md" ring />
            </div>
          )}

          {!planets.length && (
            <div className="pointer-events-auto absolute left-1/2 top-1/2 w-[min(288px,calc(100%-24px))] -translate-x-1/2 -translate-y-1/2 rounded-panel border border-white/[0.07] bg-surface/95 p-5 text-center">
              <Compass className="mx-auto mb-2 h-7 w-7 text-accent" />
              <p className="text-sm font-semibold">No planets here yet</p>
              <p className="mt-1 text-xs text-muted">
                {user && !user.isGuest && activeServer && canManageServer(activeServer, user) ? 'Create a planet or browse other servers.' : 'Browse public servers to find people to talk to.'}
              </p>
              <button onClick={() => openServerHub('discover')} className="mt-3 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-on-accent">Browse servers</button>
            </div>
          )}
        </motion.div>

        {/* Minimap */}
        {planets.length > 2 && !isSmallMap && (
          <Tip content="Click to fit all planets in view" side="left">
            <button onClick={fitAll} data-interactive="true" aria-label="Fit all planets" className="glass absolute bottom-64 right-3 hidden h-20 w-28 rounded-panel p-2 opacity-85 hover:opacity-100 lg:block">
              <div className="relative h-full w-full">
                {(() => {
                  const xs = planets.map((r) => r.spatialX), ys = planets.map((r) => r.spatialY);
                  const minX = Math.min(...xs, -420), maxX = Math.max(...xs, 420);
                  const minY = Math.min(...ys, -260), maxY = Math.max(...ys, 280);
                  return planets.map((r) => (
                    <span key={r.id} className={cn('absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full', r.id === activePlanetId ? 'bg-accent ring-2 ring-accent/30' : 'bg-sky-200/50')} style={{ left: `${((r.spatialX - minX) / (maxX - minX)) * 88 + 6}%`, top: `${((r.spatialY - minY) / (maxY - minY)) * 80 + 10}%` }} />
                  ));
                })()}
              </div>
            </button>
          </Tip>
        )}

        <div className="glass absolute right-3 bottom-24 flex flex-col overflow-hidden rounded-panel" data-interactive="true">
          <Tip content="Zoom in" side="left" shortcut="+"><button onClick={() => setZoom((z) => Math.min(2.2, z + 0.15))} className="flex h-11 w-11 items-center justify-center text-muted hover:bg-white/10 hover:text-ink" aria-label="Zoom in"><Plus className="h-4 w-4" /></button></Tip>
          <Tip content="Zoom out" side="left" shortcut="-"><button onClick={() => setZoom((z) => Math.max(0.35, z - 0.15))} className="flex h-11 w-11 items-center justify-center text-muted hover:bg-white/10 hover:text-ink" aria-label="Zoom out"><Minus className="h-4 w-4" /></button></Tip>
          <Tip content="Fit all planets" side="left"><button onClick={fitAll} className="flex h-11 w-11 items-center justify-center text-muted hover:bg-white/10 hover:text-ink" aria-label="Fit all planets"><Maximize className="h-4 w-4" /></button></Tip>
          <Tip
            side="left"
            content={
              <div className="space-y-1 text-[11px]">
                <p className="font-medium text-ink">Map controls</p>
                <p className="text-muted">Click a planet or moon to join</p>
                <p className="text-muted">Drag empty space or use arrow keys to pan</p>
                <p className="text-muted">Scroll or press + / - to zoom</p>
                <p className="text-muted">Drag your avatar onto a room to move</p>
                <p className="text-muted">Click or right-click someone for options</p>
              </div>
            }
          >
            <button type="button" className="flex h-10 w-11 items-center justify-center border-t border-white/[0.07] text-muted hover:bg-white/10 hover:text-ink" aria-label="Map controls help">
              <Info className="h-4 w-4" />
            </button>
          </Tip>
        </div>

      </div>
    </main>
  );
}
