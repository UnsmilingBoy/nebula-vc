import { setSinkIdSafe } from './audio-devices';
import { shouldHearZone, type ZoneMeta } from './hearing';
import type { Room } from '@/types/models';

/**
 * Discord-style micro sound cues, synthesized locally with distinct timbres so
 * each event has its own recognizable "voice" (no shared beep template).
 *
 * Every cue is rendered to a small in-memory WAV blob and played through an
 * HTMLAudioElement routed to the user's selected output device via setSinkId.
 */

export type SoundCueKind =
  | 'mute'
  | 'unmute'
  | 'deafen'
  | 'undeafen'
  | 'selfJoin'
  | 'selfLeave'
  | 'userJoin'
  | 'userLeave'
  | 'text';

export interface SoundCueMeta {
  kind: SoundCueKind;
  label: string;
  description: string;
  voiceHint: string;
}

export const SOUND_CUE_LIST: SoundCueMeta[] = [
  { kind: 'mute', label: 'Mute microphone', description: 'When you mute your mic.', voiceHint: 'Low falling thup' },
  { kind: 'unmute', label: 'Unmute microphone', description: 'When you unmute your mic.', voiceHint: 'Rising sine chirp' },
  { kind: 'deafen', label: 'Deafen', description: 'When you deafen yourself.', voiceHint: 'Double low clamp' },
  { kind: 'undeafen', label: 'Undeafen', description: 'When you undeafen yourself.', voiceHint: 'Glass bell sparkle' },
  { kind: 'selfJoin', label: 'You join voice', description: 'When you enter a voice room or call.', voiceHint: 'Warm rising arpeggio' },
  { kind: 'selfLeave', label: 'You leave voice', description: 'When you leave a voice room or call.', voiceHint: 'Soft falling notes' },
  { kind: 'userJoin', label: 'Someone joins', description: 'When another person enters a zone you can hear.', voiceHint: 'Two-note marimba' },
  { kind: 'userLeave', label: 'Someone leaves', description: 'When another person leaves your audible zone.', voiceHint: 'Gentle downward slide' },
  { kind: 'text', label: 'Text message', description: 'New message in your room chat or a DM.', voiceHint: 'Tiny bubble pop' },
];

export const SOUND_CUE_KINDS: SoundCueKind[] = SOUND_CUE_LIST.map((s) => s.kind);

export type SoundCueToggles = Record<SoundCueKind, boolean>;

export function defaultSoundCueToggles(): SoundCueToggles {
  return Object.fromEntries(SOUND_CUE_KINDS.map((k) => [k, true])) as SoundCueToggles;
}

// ---------------------------------------------------------------------------
// Tiny deterministic DSP toolkit (pure, runs in browser & vitest node)
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;

/** Deterministic PRNG so noise-based textures are stable in tests and playback. */
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Waveform = 'sine' | 'triangle' | 'bell' | 'marimba' | 'glass' | 'wood';

function sampleWave(wave: Waveform, p: number, t: number): number {
  switch (wave) {
    case 'sine':
      return Math.sin(p);
    case 'triangle': {
      // Soft triangle: odd harmonics rolled off steeply, warmer than a saw.
      return Math.sin(p) * 0.82 + Math.sin(3 * p) * 0.06 + Math.sin(5 * p) * 0.018;
    }
    case 'bell':
      // FM-like glass bell with non-harmonic partial decaying fast.
      return Math.sin(p) * 0.72 + Math.sin(p * 2.756) * 0.28 * Math.exp(-t * 38);
    case 'marimba':
      // Wooden mallet: fundamental plus quickly-dying 4th partial.
      return Math.sin(p) * 0.85 + Math.sin(p * 4) * 0.22 * Math.exp(-t * 90) + Math.sin(p * 2) * 0.08 * Math.exp(-t * 55);
    case 'glass':
      // Pure, crystalline bell with octave shimmer.
      return Math.sin(p) * 0.8 + Math.sin(p * 2) * 0.14 * Math.exp(-t * 30) + Math.sin(p * 3) * 0.05 * Math.exp(-t * 50);
    case 'wood':
      return Math.sin(p) * 0.75 + Math.sin(p * 1.52) * 0.2 * Math.exp(-t * 60);
  }
}

function addTone(
  out: Float32Array,
  sr: number,
  opts: {
    start: number;
    duration: number;
    f0: number;
    f1?: number; // exponential glide target
    wave?: Waveform;
    gain?: number;
    attack?: number;
    decay?: number; // exponential tau in seconds
    release?: number; // smooth fade-out at end of segment to guarantee click-free end
  },
) {
  const {
    start, duration, f0, f1 = f0,
    wave = 'sine', gain = 0.4, attack = 0.004,
    decay = duration * 0.45, release = 0.025,
  } = opts;
  const i0 = Math.max(0, Math.round(start * sr));
  const i1 = Math.min(out.length, Math.round((start + duration) * sr));
  let phaseRad = 0;
  const ratio = f1 / f0;
  for (let i = i0; i < i1; i++) {
    const localT = (i - i0) / sr;
    const u = Math.min(1, Math.max(0, localT / duration));
    const freq = f0 * Math.pow(ratio, u);
    phaseRad += (TAU * freq) / sr;

    const attackEnv = attack > 0 ? Math.min(1, localT / attack) : 1;
    const decayEnv = Math.exp(-localT / Math.max(0.005, decay));
    const rem = duration - localT;
    const releaseEnv = rem < release ? 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, rem / release)) : 1;
    const env = attackEnv * decayEnv * releaseEnv;

    out[i] += sampleWave(wave, phaseRad, localT) * gain * env;
  }
}

function addGlide(
  out: Float32Array,
  sr: number,
  opts: {
    start: number; duration: number; f0: number; f1: number;
    wave?: Waveform; gain?: number; attack?: number; tau?: number; release?: number; seed?: number; noise?: number;
  },
) {
  const { start, duration, f0, f1, wave = 'sine', gain = 0.4, attack = 0.004, tau = 0.05, release = 0.02, seed = 7, noise = 0 } = opts;
  const i0 = Math.max(0, Math.round(start * sr));
  const i1 = Math.min(out.length, Math.round((start + duration) * sr));
  const rng = makeRng(seed);
  const ratio = f1 / f0;
  let phaseRad = 0;
  for (let i = i0; i < i1; i++) {
    const localT = (i - i0) / sr;
    const u = Math.min(1, Math.max(0, localT / duration));
    const freq = f0 * Math.pow(ratio, u);
    phaseRad += (TAU * freq) / sr;
    const attackEnv = attack > 0 ? Math.min(1, localT / attack) : 1;
    const decayEnv = Math.exp(-localT / tau);
    const rem = duration - localT;
    const releaseEnv = rem < release ? 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, rem / release)) : 1;
    const color = sampleWave(wave === 'wood' || wave === 'bell' || wave === 'marimba' ? 'sine' : wave, phaseRad, localT);
    const n = noise > 0 ? (rng() * 2 - 1) * noise * Math.exp(-localT * 140) : 0;
    out[i] += (color * gain * decayEnv + n) * attackEnv * releaseEnv;
  }
}

/** Renders a 16-bit-mono normalized waveform for the given cue kind. */
export function renderSoundCueSamples(kind: SoundCueKind, sampleRate = 24000): Float32Array {
  let seconds = 0.3;
  switch (kind) {
    case 'mute': seconds = 0.13; break;
    case 'unmute': seconds = 0.14; break;
    case 'deafen': seconds = 0.27; break;
    case 'undeafen': seconds = 0.25; break;
    case 'selfJoin': seconds = 0.46; break;
    case 'selfLeave': seconds = 0.44; break;
    case 'userJoin': seconds = 0.25; break;
    case 'userLeave': seconds = 0.27; break;
    case 'text': seconds = 0.09; break;
  }
  const sr = sampleRate;
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);

  switch (kind) {
    case 'mute':
      // Short, muffled downward "thup" — voice turns off.
      addGlide(out, sr, { start: 0, duration: 0.115, f0: 520, f1: 225, wave: 'triangle', gain: 0.55, attack: 0.004, tau: 0.042, release: 0.025 });
      addGlide(out, sr, { start: 0, duration: 0.08, f0: 1040, f1: 450, wave: 'sine', gain: 0.12, attack: 0.002, tau: 0.018 });
      break;
    case 'unmute':
      // Bright, clean upward "chirp" — voice turns on (pure sine family, distinct from mute).
      addGlide(out, sr, { start: 0, duration: 0.12, f0: 340, f1: 680, wave: 'sine', gain: 0.5, attack: 0.005, tau: 0.055, release: 0.03 });
      break;
    case 'deafen':
      // Two low mechanical thuds with a tiny latch click — headphones off.
      addGlide(out, sr, { start: 0, duration: 0.1, f0: 310, f1: 135, wave: 'triangle', gain: 0.58, attack: 0.003, tau: 0.034, noise: 0.35, seed: 11 });
      addGlide(out, sr, { start: 0.105, duration: 0.15, f0: 230, f1: 98, wave: 'triangle', gain: 0.62, attack: 0.003, tau: 0.048, noise: 0.3, seed: 23 });
      break;
    case 'undeafen':
      // Crystalline glass bell sparkle E5 -> B5 with harmonic shimmer.
      addTone(out, sr, { start: 0, duration: 0.13, f0: 659.25, wave: 'glass', gain: 0.42, attack: 0.003, decay: 0.06, release: 0.04 });
      addTone(out, sr, { start: 0.08, duration: 0.17, f0: 987.77, wave: 'glass', gain: 0.44, attack: 0.003, decay: 0.075, release: 0.05 });
      break;
    case 'selfJoin':
      // Warm rising major arpeggio C5 -> E5 -> G5 with overlapping soft pad.
      addTone(out, sr, { start: 0, duration: 0.28, f0: 523.25, wave: 'triangle', gain: 0.34, attack: 0.01, decay: 0.16, release: 0.09 });
      addTone(out, sr, { start: 0.085, duration: 0.27, f0: 659.25, wave: 'triangle', gain: 0.32, attack: 0.01, decay: 0.16, release: 0.09 });
      addTone(out, sr, { start: 0.17, duration: 0.28, f0: 783.99, wave: 'sine', gain: 0.38, attack: 0.012, decay: 0.17, release: 0.11 });
      break;
    case 'selfLeave':
      // Gentle descending G5 -> E5 -> C4-ish settle, softer/darker than join.
      addTone(out, sr, { start: 0, duration: 0.16, f0: 783.99, wave: 'sine', gain: 0.34, attack: 0.008, decay: 0.09, release: 0.06 });
      addTone(out, sr, { start: 0.085, duration: 0.16, f0: 659.25, wave: 'sine', gain: 0.32, attack: 0.008, decay: 0.09, release: 0.06 });
      addTone(out, sr, { start: 0.17, duration: 0.25, f0: 392.0, wave: 'triangle', gain: 0.34, attack: 0.01, decay: 0.13, release: 0.1 });
      break;
    case 'userJoin':
      // Cheerful two-note wooden marimba pluck A5 -> E6 (someone pops in).
      addTone(out, sr, { start: 0, duration: 0.11, f0: 880, wave: 'marimba', gain: 0.5, attack: 0.002, decay: 0.036, release: 0.025 });
      addTone(out, sr, { start: 0.072, duration: 0.17, f0: 1318.51, wave: 'marimba', gain: 0.52, attack: 0.002, decay: 0.055, release: 0.04 });
      break;
    case 'userLeave':
      // Smooth airy downward glide D6 -> G5 (departure "slide"), pure sine-based.
      addGlide(out, sr, { start: 0, duration: 0.22, f0: 1174.66, f1: 698.46, wave: 'sine', gain: 0.46, attack: 0.008, tau: 0.1, release: 0.06 });
      addGlide(out, sr, { start: 0, duration: 0.09, f0: 587.33, f1: 349.23, wave: 'triangle', gain: 0.1, attack: 0.006, tau: 0.05, release: 0.03 });
      break;
    case 'text':
      // Tiny wet bubble "pop": fast upward pitch bump, very short & soft.
      addGlide(out, sr, { start: 0, duration: 0.075, f0: 540, f1: 1180, wave: 'sine', gain: 0.5, attack: 0.002, tau: 0.022, release: 0.02, noise: 0.12, seed: 5 });
      break;
  }

  // Gentle peak normalization per cue to a consistent loudness ceiling (0.62).
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) {
    const scale = 0.62 / peak;
    for (let i = 0; i < out.length; i++) out[i] *= scale;
  }
  return out;
}

export function encodeWav(samples: Float32Array, sampleRate = 24000): Blob {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buf);
  const str = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  str(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

const cueUrls = new Map<SoundCueKind, string>();

function cueUrl(kind: SoundCueKind): string {
  let url = cueUrls.get(kind);
  if (!url) {
    url = URL.createObjectURL(encodeWav(renderSoundCueSamples(kind)));
    cueUrls.set(kind, url);
  }
  return url;
}

const lastPlayedAt = new Map<SoundCueKind, number>();

/**
 * Plays a short sound cue routed to the chosen output device.
 * Never throws; silently ignores autoplay rejections and rapid retriggers.
 */
export async function playSoundCue(
  kind: SoundCueKind,
  opts?: { volume?: number; outputDeviceId?: string; force?: boolean; minIntervalMs?: number },
): Promise<void> {
  try {
    const now = Date.now();
    const minGap = opts?.minIntervalMs ?? 70;
    const prev = lastPlayedAt.get(kind) || 0;
    if (!opts?.force && now - prev < minGap) return;
    lastPlayedAt.set(kind, now);

    const vol = Math.max(0, Math.min(1, opts?.volume ?? 0.5));
    if (vol <= 0.001) return;

    const audio = new Audio(cueUrl(kind));
    audio.volume = vol;
    audio.setAttribute('referrerpolicy', 'no-referrer');
    await setSinkIdSafe(audio, opts?.outputDeviceId || undefined);
    await audio.play().catch(() => {});
    // Detach reference after playback so the element can be GC'd.
    const cleanup = () => { audio.src = ''; };
    audio.addEventListener('ended', cleanup, { once: true });
    window.setTimeout(cleanup, 1500);
  } catch {
    /* audio is best-effort feedback */
  }
}

// ---------------------------------------------------------------------------
// Audible-zone membership helpers (used to detect join/leave in your voice space)
// ---------------------------------------------------------------------------

function roomZoneMeta(r: Room): ZoneMeta {
  const isMoon = Boolean(r.parentId) || r.kind === 'moon';
  const parentPlanetId = r.parentId || r.id;
  return { zoneId: r.id, parentPlanetId, zoneKind: isMoon ? 'moon' : 'planet' };
}

/** Room IDs whose occupants the local user can currently hear (surface + moons, or just one moon). */
export function audibleRoomIds(rooms: Room[], activeRoomId: string | null): Set<string> {
  const ids = new Set<string>();
  if (!activeRoomId) return ids;
  const listenerRoom = rooms.find((r) => r.id === activeRoomId);
  if (!listenerRoom) return ids;
  const listener = roomZoneMeta(listenerRoom);
  for (const r of rooms) {
    if (shouldHearZone(listener, roomZoneMeta(r))) ids.add(r.id);
  }
  return ids;
}

export function isUserInRooms(rooms: Room[], roomIds: Set<string>, userId: string): boolean {
  for (const r of rooms) {
    if (!roomIds.has(r.id)) continue;
    if (r.participants.some((p) => p.userId === userId)) return true;
  }
  return false;
}
