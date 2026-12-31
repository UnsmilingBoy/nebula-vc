import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCREEN_SHARE_OPTIONS,
  buildScreenShareCaptureOptions,
  buildScreenSharePublishOptions,
  loadScreenShareOptions,
  normalizeScreenShareOptions,
  parseStreamKey,
  screenStreamKey,
} from './screen-share';

describe('screen-share options', () => {
  it('builds high-quality stereo media audio without voice processing or DTX', () => {
    const cap = buildScreenShareCaptureOptions({ ...DEFAULT_SCREEN_SHARE_OPTIONS, audio: true });
    expect(cap.audio).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 });
    expect(cap.systemAudio).toBe('include');
    expect(cap.selfBrowserSurface).toBe('exclude');
    expect(cap.surfaceSwitching).toBe('include');

    const pub = buildScreenSharePublishOptions(DEFAULT_SCREEN_SHARE_OPTIONS);
    expect(pub.audioPreset).toEqual({ maxBitrate: 192_000, priority: 'high' });
    expect(pub.forceStereo).toBe(true);
    expect(pub.dtx).toBe(false);
    expect(pub.videoCodec).toBe('vp8');
    expect(pub.simulcast).toBe(true);
  });

  it('can exclude audio capture and prefers motion or detail hints', () => {
    const cap = buildScreenShareCaptureOptions({ preset: '720p60', audio: false, contentMode: 'detail', surface: 'browser' });
    expect(cap.audio).toBe(false);
    expect(cap.systemAudio).toBe('exclude');
    expect(cap.contentHint).toBe('detail');
    expect(cap.video).toEqual({ displaySurface: 'browser' });
    expect(cap.resolution).toEqual({ width: 1280, height: 720, frameRate: 60 });

    const pub = buildScreenSharePublishOptions({ preset: '720p60', audio: false, contentMode: 'detail', surface: 'browser' });
    expect(pub.degradationPreference).toBe('maintain-resolution');
    expect(pub.screenShareEncoding?.maxBitrate).toBe(4_000_000);
  });

  it('normalizes persisted settings and restores defaults from broken storage', () => {
    expect(normalizeScreenShareOptions({ preset: 'bad', audio: 'yes', contentMode: 'other', surface: 'x' })).toEqual(DEFAULT_SCREEN_SHARE_OPTIONS);
    const store = { getItem: () => JSON.stringify({ preset: '1080p30', audio: false, contentMode: 'detail', surface: 'window' }) };
    expect(loadScreenShareOptions(store)).toEqual({ preset: '1080p30', audio: false, contentMode: 'detail', surface: 'window' });
    expect(loadScreenShareOptions({ getItem: () => '{broken' })).toEqual(DEFAULT_SCREEN_SHARE_OPTIONS);
  });

  it('round-trips stream focus keys safely', () => {
    const key = screenStreamKey('user:123');
    expect(parseStreamKey(key)).toEqual({ source: 'screen', identity: 'user:123' });
    expect(parseStreamKey('camera:abc')).toEqual({ source: 'camera', identity: 'abc' });
    expect(parseStreamKey('nope')).toBeNull();
  });
});
