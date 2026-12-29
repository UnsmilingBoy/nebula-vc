import { describe, expect, it } from 'vitest';
import { DEFAULT_HOTKEYS, formatHotkey, isHotkeyConflict, loadHotkeys } from './hotkeys';

describe('hotkeys', () => {
  it('loads defaults when storage is empty or invalid', () => {
    const fake = { getItem: () => null };
    expect(loadHotkeys(fake)).toEqual(DEFAULT_HOTKEYS);
    expect(loadHotkeys({ getItem: () => '{broken' })).toEqual(DEFAULT_HOTKEYS);
  });
  it('detects conflicts with other actions and reserved keys', () => {
    expect(isHotkeyConflict(DEFAULT_HOTKEYS, 'mute', 'KeyD')).toBe(true);
    expect(isHotkeyConflict(DEFAULT_HOTKEYS, 'mute', 'Escape')).toBe(true);
    expect(isHotkeyConflict(DEFAULT_HOTKEYS, 'mute', 'KeyB')).toBe(false);
  });
  it('formats key codes cleanly', () => {
    expect(formatHotkey('KeyM')).toBe('M');
    expect(formatHotkey('Digit4')).toBe('4');
    expect(formatHotkey('ControlLeft')).toBe('Left Ctrl');
  });
});
