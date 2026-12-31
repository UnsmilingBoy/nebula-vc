import { describe, expect, it } from 'vitest';
import {
  SOUND_CUE_KINDS, SOUND_CUE_LIST, audibleRoomIds, defaultSoundCueToggles,
  encodeWav, isUserInRooms, renderSoundCueSamples,
} from './sound-cues';
import type { Participant, Room } from '@/types/models';

function maxCrossCorrelation(a: Float32Array, b: Float32Array, windowSamples: number, maxLag: number): number {
  let best = 0;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let dot = 0;
    let ea = 0;
    let eb = 0;
    for (let i = 0; i < windowSamples; i++) {
      const va = a[i] || 0;
      const vb = b[i + lag] || 0;
      dot += va * vb;
      ea += va * va;
      eb += vb * vb;
    }
    const denom = Math.sqrt(ea * eb);
    const corr = denom > 0 ? Math.abs(dot / denom) : 0;
    if (corr > best) best = corr;
  }
  return best;
}

describe('sound cues', () => {
  it('covers all requested sound events with metadata and default-on toggles', () => {
    expect(SOUND_CUE_KINDS).toHaveLength(9);
    expect(SOUND_CUE_LIST.map((s) => s.label)).toEqual(expect.arrayContaining([
      'Mute microphone', 'Deafen', 'You join voice', 'Someone joins', 'Someone leaves', 'Text message',
    ]));
    const t = defaultSoundCueToggles();
    for (const k of SOUND_CUE_KINDS) expect(t[k]).toBe(true);
  });

  it('renders short, bounded, click-free clips for every cue', () => {
    for (const kind of SOUND_CUE_KINDS) {
      const samples = renderSoundCueSamples(kind);
      expect(samples.length).toBeGreaterThan(1500);
      expect(samples.length / 24000).toBeLessThan(0.5);
      let peak = 0;
      for (const s of samples) peak = Math.max(peak, Math.abs(s));
      expect(peak).toBeCloseTo(0.62, 2);

      // Tail is faded out (no abrupt end clicks).
      const tail = Array.from(samples.slice(-24));
      for (const v of tail) expect(Math.abs(v)).toBeLessThan(0.02);

      const wav = encodeWav(samples);
      expect(wav.type).toBe('audio/wav');
      expect(wav.size).toBe(44 + samples.length * 2);
    }
  });

  it('gives each sound its own distinct voice (low pairwise correlation)', () => {
    const sr = 24000;
    const win = Math.round(0.075 * sr);
    const buffers = SOUND_CUE_KINDS.map((k) => renderSoundCueSamples(k, sr));
    const scores: Record<string, number> = {};
    for (let i = 0; i < buffers.length; i++) {
      for (let j = i + 1; j < buffers.length; j++) {
        const c = maxCrossCorrelation(buffers[i], buffers[j], win, Math.round(0.008 * sr));
        scores[`${SOUND_CUE_KINDS[i]}/${SOUND_CUE_KINDS[j]}`] = c;
        expect(c, `too similar: ${SOUND_CUE_KINDS[i]} vs ${SOUND_CUE_KINDS[j]} = ${c.toFixed(3)}`).toBeLessThan(0.72);
      }
    }
    // Ensure mute vs unmute and join vs leave are oppositely contoured, not identical.
    expect(scores['mute/unmute']).toBeLessThan(0.5);
  });

  it('computes audible zones for planet surface listeners vs moon listeners', () => {
    const p = (userId: string): Participant => ({
      userId, username: userId, displayName: userId, avatarUrl: '', accentColor: '', isGuest: false,
      micMuted: false, deafened: false, cameraOn: false, speaking: false, edgeOverhearing: false,
      x: 0, y: 0, joinedAt: '2026-01-01T00:00:00Z',
    });
    const rooms: Room[] = [
      { id: 'jup', serverId: 's', name: 'Jupiter', topic: '', kind: 'planet', parentId: null, position: 0, maxParticipants: 50, spatialX: 0, spatialY: 0, sizeTier: 3, createdAt: '', serverIsPublic: true, liveKitRoom: '', participants: [p('vera')] },
      { id: 'io', serverId: 's', name: 'Io', topic: '', kind: 'moon', parentId: 'jup', position: 1, maxParticipants: 20, spatialX: 0, spatialY: 0, sizeTier: 1, createdAt: '', serverIsPublic: true, liveKitRoom: '', participants: [p('kai')] },
      { id: 'europa', serverId: 's', name: 'Europa', topic: '', kind: 'moon', parentId: 'jup', position: 2, maxParticipants: 20, spatialX: 0, spatialY: 0, sizeTier: 1, createdAt: '', serverIsPublic: true, liveKitRoom: '', participants: [p('mira')] },
    ];

    const surfaceAudible = audibleRoomIds(rooms, 'jup');
    expect(surfaceAudible).toEqual(new Set(['jup', 'io', 'europa']));
    expect(isUserInRooms(rooms, surfaceAudible, 'kai')).toBe(true);

    const moonAudible = audibleRoomIds(rooms, 'io');
    expect(moonAudible).toEqual(new Set(['io']));
    expect(isUserInRooms(rooms, moonAudible, 'vera')).toBe(false);
    expect(isUserInRooms(rooms, moonAudible, 'kai')).toBe(true);
    expect(audibleRoomIds(rooms, null).size).toBe(0);
  });
});
