import raw from './emoji-data.json';

export interface EmojiEntry {
  char: string;
  name: string;
  keywords: string;
}

export interface EmojiCategory {
  id: string;
  label: string;
  icon: string;
  emojis: EmojiEntry[];
}

const CATEGORY_ICONS: Record<string, string> = {
  smileys: '😀',
  people: '👋',
  nature: '🐻',
  food: '🍔',
  travel: '✈️',
  activities: '⚽',
  objects: '💡',
  symbols: '❤️',
  flags: '🏳️',
};

const rawData = raw as { version: number; categories: { id: string; label: string; emojis: [string, string, string][] }[] };

export const EMOJI_CATEGORIES: EmojiCategory[] = rawData.categories.map((c) => ({
  id: c.id,
  label: c.label,
  icon: CATEGORY_ICONS[c.id] || '🙂',
  emojis: c.emojis.map(([char, name, keywords]) => ({ char, name, keywords })),
}));

/** Searches emoji names and keywords. Returns up to `limit` matches. */
export function searchEmojis(query: string, limit = 60): EmojiEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: EmojiEntry[] = [];
  for (const cat of EMOJI_CATEGORIES) {
    for (const e of cat.emojis) {
      if (e.name.includes(q) || e.keywords.includes(q)) {
        out.push(e);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

const RECENT_KEY = 'nebula.recentEmojis';
const RECENT_LIMIT = 24;

export function loadRecentEmojis(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function pushRecentEmoji(char: string): string[] {
  const next = [char, ...loadRecentEmojis().filter((x) => x !== char)].slice(0, RECENT_LIMIT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}
