export interface HotkeyMap {
  mute: string;
  deafen: string;
  pushToTalk: string;
  musicPlayPause: string;
  toggleMusic: string;
}

export const DEFAULT_HOTKEYS: HotkeyMap = {
  mute: 'KeyM',
  deafen: 'KeyD',
  pushToTalk: 'KeyV',
  musicPlayPause: 'KeyP',
  toggleMusic: 'KeyN',
};

const STORAGE_KEY = 'nebula.hotkeys';
const RESERVED_CODES = new Set(['Escape', 'Tab', 'MetaLeft', 'MetaRight']);

function validCode(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9]+$/.test(v) && v.length <= 24;
}

export function loadHotkeys(storage?: Pick<Storage, 'getItem'>): HotkeyMap {
  const store = storage ?? localStorage;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HOTKEYS };
    const parsed = JSON.parse(raw);
    return {
      mute: validCode(parsed?.mute) ? parsed.mute : DEFAULT_HOTKEYS.mute,
      deafen: validCode(parsed?.deafen) ? parsed.deafen : DEFAULT_HOTKEYS.deafen,
      pushToTalk: validCode(parsed?.pushToTalk) ? parsed.pushToTalk : DEFAULT_HOTKEYS.pushToTalk,
      musicPlayPause: validCode(parsed?.musicPlayPause) ? parsed.musicPlayPause : DEFAULT_HOTKEYS.musicPlayPause,
      toggleMusic: validCode(parsed?.toggleMusic) ? parsed.toggleMusic : DEFAULT_HOTKEYS.toggleMusic,
    };
  } catch {
    return { ...DEFAULT_HOTKEYS };
  }
}

export function saveHotkeys(map: HotkeyMap) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(map)); } catch { /* ignore */ }
}

export function isHotkeyConflict(map: HotkeyMap, action: keyof HotkeyMap, code: string): boolean {
  if (!validCode(code) || RESERVED_CODES.has(code)) return true;
  return (Object.keys(map) as Array<keyof HotkeyMap>).some((k) => k !== action && map[k] === code);
}

export function formatHotkey(code: string): string {
  const names: Record<string, string> = {
    Space: 'Space', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl',
    AltLeft: 'Left Alt', AltRight: 'Right Alt', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
    CapsLock: 'Caps Lock', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', BracketLeft: '[', BracketRight: ']',
    Semicolon: ';', Quote: "'", Backquote: '`',
  };
  if (names[code]) return names[code];
  if (code.startsWith('Key') && code.length === 4) return code.slice(3).toUpperCase();
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}
