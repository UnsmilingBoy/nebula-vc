import { Track, VideoPreset, type ScreenShareCaptureOptions, type TrackPublishOptions } from 'livekit-client';

export type ScreenSharePresetId = 'source' | '1080p60' | '1080p30' | '720p60' | '720p30';
export type ScreenShareContentMode = 'motion' | 'detail';
export type ScreenShareSurface = 'monitor' | 'window' | 'browser';
export type StreamViewQuality = 'auto' | 'high' | 'medium' | 'low';

export interface ScreenShareOptions {
  preset: ScreenSharePresetId;
  audio: boolean;
  contentMode: ScreenShareContentMode;
  surface: ScreenShareSurface;
}

export interface ScreenSharePreset {
  id: ScreenSharePresetId;
  label: string;
  badge: string;
  description: string;
  width?: number;
  height?: number;
  frameRate: number;
  maxBitrate: number;
  layers: Array<{ width: number; height: number; bitrate: number; fps: number }>;
}

export const SCREEN_SHARE_PRESETS: Record<ScreenSharePresetId, ScreenSharePreset> = {
  source: {
    id: 'source',
    label: 'Source',
    badge: 'Native',
    description: 'Your native resolution · up to 60 FPS',
    frameRate: 60,
    maxBitrate: 8_000_000,
    layers: [
      { width: 640, height: 360, bitrate: 650_000, fps: 30 },
      { width: 1280, height: 720, bitrate: 1_800_000, fps: 30 },
    ],
  },
  '1080p60': {
    id: '1080p60',
    label: '1080p · 60 FPS',
    badge: 'Ultra',
    description: 'Crisp and fluid — games, video, motion',
    width: 1920,
    height: 1080,
    frameRate: 60,
    maxBitrate: 6_500_000,
    layers: [
      { width: 640, height: 360, bitrate: 650_000, fps: 30 },
      { width: 1280, height: 720, bitrate: 1_800_000, fps: 30 },
    ],
  },
  '1080p30': {
    id: '1080p30',
    label: '1080p · 30 FPS',
    badge: 'HD',
    description: 'Full HD text clarity with moderate bandwidth',
    width: 1920,
    height: 1080,
    frameRate: 30,
    maxBitrate: 4_500_000,
    layers: [
      { width: 640, height: 360, bitrate: 600_000, fps: 30 },
      { width: 1280, height: 720, bitrate: 1_600_000, fps: 30 },
    ],
  },
  '720p60': {
    id: '720p60',
    label: '720p · 60 FPS',
    badge: 'Smooth',
    description: 'High frame rate at a lighter bitrate',
    width: 1280,
    height: 720,
    frameRate: 60,
    maxBitrate: 4_000_000,
    layers: [
      { width: 640, height: 360, bitrate: 550_000, fps: 30 },
      { width: 960, height: 540, bitrate: 1_200_000, fps: 30 },
    ],
  },
  '720p30': {
    id: '720p30',
    label: '720p · 30 FPS',
    badge: 'Saver',
    description: 'Data saver — slides, docs and slow apps',
    width: 1280,
    height: 720,
    frameRate: 30,
    maxBitrate: 2_500_000,
    layers: [
      { width: 640, height: 360, bitrate: 500_000, fps: 24 },
      { width: 960, height: 540, bitrate: 1_000_000, fps: 30 },
    ],
  },
};

export const DEFAULT_SCREEN_SHARE_OPTIONS: ScreenShareOptions = {
  preset: '1080p60',
  audio: true,
  contentMode: 'motion',
  surface: 'monitor',
};

export const SCREEN_SHARE_OPTIONS_STORAGE_KEY = 'nebula.screenShareOptions';

export function isScreenSharePresetId(v: unknown): v is ScreenSharePresetId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(SCREEN_SHARE_PRESETS, v);
}

export function normalizeScreenShareOptions(raw: unknown): ScreenShareOptions {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    preset: isScreenSharePresetId(r.preset) ? r.preset : DEFAULT_SCREEN_SHARE_OPTIONS.preset,
    audio: typeof r.audio === 'boolean' ? r.audio : DEFAULT_SCREEN_SHARE_OPTIONS.audio,
    contentMode: r.contentMode === 'detail' || r.contentMode === 'motion' ? r.contentMode : DEFAULT_SCREEN_SHARE_OPTIONS.contentMode,
    surface: r.surface === 'window' || r.surface === 'browser' || r.surface === 'monitor' ? r.surface : DEFAULT_SCREEN_SHARE_OPTIONS.surface,
  };
}

export function loadScreenShareOptions(storage?: Pick<Storage, 'getItem'>): ScreenShareOptions {
  try {
    const store = storage ?? localStorage;
    const raw = store.getItem(SCREEN_SHARE_OPTIONS_STORAGE_KEY);
    return raw ? normalizeScreenShareOptions(JSON.parse(raw)) : { ...DEFAULT_SCREEN_SHARE_OPTIONS };
  } catch {
    return { ...DEFAULT_SCREEN_SHARE_OPTIONS };
  }
}

export function saveScreenShareOptions(opts: ScreenShareOptions, storage?: Pick<Storage, 'setItem'>) {
  try {
    (storage ?? localStorage).setItem(SCREEN_SHARE_OPTIONS_STORAGE_KEY, JSON.stringify(opts));
  } catch { /* storage unavailable */ }
}

export function buildScreenShareCaptureOptions(opts: ScreenShareOptions): ScreenShareCaptureOptions {
  const preset = SCREEN_SHARE_PRESETS[opts.preset] || SCREEN_SHARE_PRESETS['1080p60'];
  return {
    audio: opts.audio
      ? {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
        }
      : false,
    // displaySurface is a Chromium preference hint; the browser picker still makes the final choice.
    video: { displaySurface: opts.surface },
    ...(preset.width && preset.height
      ? { resolution: { width: preset.width, height: preset.height, frameRate: preset.frameRate } }
      : {}),
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
    systemAudio: opts.audio ? 'include' : 'exclude',
    contentHint: opts.contentMode === 'detail' ? 'detail' : 'motion',
    suppressLocalAudioPlayback: false,
  };
}

export function buildScreenSharePublishOptions(opts: ScreenShareOptions): TrackPublishOptions {
  const preset = SCREEN_SHARE_PRESETS[opts.preset] || SCREEN_SHARE_PRESETS['1080p60'];
  return {
    // VP8 screen simulcast is universally supported and lets viewers switch High/Medium/Low layers.
    videoCodec: 'vp8',
    simulcast: true,
    screenShareEncoding: {
      maxBitrate: preset.maxBitrate,
      maxFramerate: preset.frameRate,
      priority: 'high',
    },
    screenShareSimulcastLayers: preset.layers.map(
      (l) => new VideoPreset(l.width, l.height, l.bitrate, l.fps, 'medium'),
    ),
    degradationPreference: opts.contentMode === 'motion' ? 'maintain-framerate' : 'maintain-resolution',
    // Shared app/game audio is mastered stereo music/media audio, not voice: no DTX/AGC/NS.
    audioPreset: { maxBitrate: 192_000, priority: 'high' },
    forceStereo: true,
    dtx: false,
    red: true,
  };
}

export function screenStreamKey(identity: string): string {
  return `screen:${identity}`;
}

export function cameraStreamKey(identity: string): string {
  return `camera:${identity}`;
}

export function parseStreamKey(key: string | null | undefined): { source: 'screen' | 'camera'; identity: string } | null {
  if (!key) return null;
  const idx = key.indexOf(':');
  if (idx < 0) return null;
  const kind = key.slice(0, idx);
  const identity = key.slice(idx + 1);
  if (!identity || (kind !== 'screen' && kind !== 'camera')) return null;
  return { source: kind, identity };
}

export function canCaptureDisplay(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);
}

export function isDisplaySurfaceSupported(): boolean {
  // LiveKit displaySurface constraint is safely ignored by engines that do not implement it.
  return true;
}

export { Track };
