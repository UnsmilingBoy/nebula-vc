/**
 * Solar-system hearing matrix — pure and unit-tested.
 *
 * - Listener on a PLANET (surface): hears planet surface + all three moons combined.
 * - Listener on a MOON: hears ONLY that moon's voice chats (not other moons, not surface).
 * - Audio is enforced via LiveKit `setSubscribed(false)` so disallowed zones
 *   never transmit their audio packets to the client (saves bandwidth, not just volume).
 */

export interface ZoneMeta {
  zoneId: string;
  parentPlanetId: string;
  zoneKind: 'planet' | 'moon';
  isBot?: boolean;
}

export function normalizeZoneMeta(raw: any, fallbackZoneId?: string): ZoneMeta {
  const zoneId = String(raw?.zoneId || raw?.roomId || fallbackZoneId || '');
  const parentPlanetId = String(raw?.parentPlanetId || (raw?.zoneKind === 'moon' ? raw?.roomId : zoneId) || zoneId);
  const zoneKind: 'planet' | 'moon' = raw?.zoneKind === 'moon' ? 'moon' : (raw?.parentPlanetId && raw.parentPlanetId !== zoneId ? 'moon' : 'planet');
  return { zoneId, parentPlanetId, zoneKind, isBot: Boolean(raw?.isBot) };
}

export function shouldHearZone(listener: ZoneMeta, remote: ZoneMeta): boolean {
  if (listener.parentPlanetId && remote.parentPlanetId && listener.parentPlanetId !== remote.parentPlanetId) {
    return false; // Different planet system entirely.
  }
  const onSurface = listener.zoneKind === 'planet' || listener.zoneId === listener.parentPlanetId;

  if (remote.isBot) {
    // Planet-level bot music is background audio for the whole planet; moon bots follow moon isolation.
    if (remote.zoneKind === 'planet') return true;
    return onSurface || listener.zoneId === remote.zoneId;
  }

  if (onSurface) return true; // Hears surface + all moons combined.

  // Moon listener hears only its own moon.
  return remote.zoneId === listener.zoneId && remote.parentPlanetId === listener.parentPlanetId;
}

export function describeHearing(listener: ZoneMeta, moons: Array<{ id: string; name: string }>): string {
  if (listener.zoneKind === 'moon') {
    const moon = moons.find((m) => m.id === listener.zoneId);
    return `Hearing ${moon?.name || 'this moon'} only`;
  }
  const names = moons.map((m) => m.name).filter(Boolean).join(', ');
  return names ? `Hearing surface + ${names}` : 'Hearing this surface';
}
