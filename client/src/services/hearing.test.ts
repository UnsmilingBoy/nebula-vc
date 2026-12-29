import { describe, it, expect } from 'vitest';
import { shouldHearZone, normalizeZoneMeta, type ZoneMeta } from './hearing';

const JUP = 'planet-jupiter';
const SAT = 'planet-saturn';
const io = JUP + '-io';
const europa = JUP + '-europa';
const ganymede = JUP + '-ganymede';
const titan = SAT + '-titan';

const surface: ZoneMeta = { zoneId: JUP, parentPlanetId: JUP, zoneKind: 'planet' };
const ioSpeaker: ZoneMeta = { zoneId: io, parentPlanetId: JUP, zoneKind: 'moon' };
const europaSpeaker: ZoneMeta = { zoneId: europa, parentPlanetId: JUP, zoneKind: 'moon' };
const ganymedeSpeaker: ZoneMeta = { zoneId: ganymede, parentPlanetId: JUP, zoneKind: 'moon' };
const titanSpeaker: ZoneMeta = { zoneId: titan, parentPlanetId: SAT, zoneKind: 'moon' };

describe('solar system hearing matrix', () => {
  it('planet surface hears its own surface and ALL of its moons combined', () => {
    expect(shouldHearZone(surface, surface)).toBe(true);
    expect(shouldHearZone(surface, ioSpeaker)).toBe(true);
    expect(shouldHearZone(surface, europaSpeaker)).toBe(true);
    expect(shouldHearZone(surface, ganymedeSpeaker)).toBe(true);
    expect(shouldHearZone(surface, titanSpeaker)).toBe(false); // Saturn is a different planet
  });

  it('a moon hears ONLY its own moon (not other moons and not planet surface)', () => {
    const ioListener: ZoneMeta = { zoneId: io, parentPlanetId: JUP, zoneKind: 'moon' };
    expect(shouldHearZone(ioListener, ioSpeaker)).toBe(true);
    expect(shouldHearZone(ioListener, europaSpeaker)).toBe(false);
    expect(shouldHearZone(ioListener, ganymedeSpeaker)).toBe(false);
    expect(shouldHearZone(ioListener, surface)).toBe(false);
    expect(shouldHearZone(ioListener, titanSpeaker)).toBe(false);
  });

  it('matches the Dota + book club + planet listener scenario', () => {
    const dota1 = ioSpeaker;
    const book1 = europaSpeaker;
    const chiller = surface;
    // The guy chilling on Jupiter hears both groups.
    expect(shouldHearZone(chiller, dota1) && shouldHearZone(chiller, book1)).toBe(true);
    // The Dota group on Io does not hear the book club on Europa, and vice versa.
    expect(shouldHearZone(dota1, book1)).toBe(false);
    expect(shouldHearZone(book1, dota1)).toBe(false);
  });

  it('planet bot music is shared across the planet while moon bot follows moon isolation', () => {
    const jupiterBot: ZoneMeta = { zoneId: JUP, parentPlanetId: JUP, zoneKind: 'planet', isBot: true };
    const europaBot: ZoneMeta = { zoneId: europa, parentPlanetId: JUP, zoneKind: 'moon', isBot: true };
    const ioListener: ZoneMeta = { zoneId: io, parentPlanetId: JUP, zoneKind: 'moon' };
    expect(shouldHearZone(ioListener, jupiterBot)).toBe(true);
    expect(shouldHearZone(ioListener, europaBot)).toBe(false);
    expect(shouldHearZone(surface, europaBot)).toBe(true);
    expect(shouldHearZone(europaSpeaker, europaBot)).toBe(true);
  });

  it('normalizes participant metadata safely', () => {
    expect(normalizeZoneMeta({ zoneId: io, parentPlanetId: JUP, zoneKind: 'moon' })).toMatchObject({ zoneId: io, zoneKind: 'moon' });
    expect(normalizeZoneMeta({}, JUP)).toMatchObject({ zoneId: JUP, zoneKind: 'planet' });
  });
});
