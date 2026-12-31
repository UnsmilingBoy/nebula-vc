import { describe, expect, it } from 'vitest';
import { EMOJI_CATEGORIES, searchEmojis } from './emoji';

describe('emoji data', () => {
  it('ships every category with a meaningful number of emojis', () => {
    expect(EMOJI_CATEGORIES.length).toBeGreaterThanOrEqual(8);
    for (const cat of EMOJI_CATEGORIES) {
      expect(cat.emojis.length).toBeGreaterThan(20);
      expect(cat.icon.length).toBeGreaterThan(0);
    }
    const total = EMOJI_CATEGORIES.reduce((n, c) => n + c.emojis.length, 0);
    expect(total).toBeGreaterThan(1500);
  });

  it('searches by name and keyword', () => {
    const fire = searchEmojis('fire');
    expect(fire.some((e) => e.char === '🔥')).toBe(true);
    const party = searchEmojis('party');
    expect(party.some((e) => e.char === '🥳' || e.char === '🎉')).toBe(true);
    expect(searchEmojis('zzzznotanemoji')).toEqual([]);
    expect(searchEmojis('   ')).toEqual([]);
  });

  it('returns no duplicate characters inside a category', () => {
    for (const cat of EMOJI_CATEGORIES) {
      const set = new Set(cat.emojis.map((e) => e.char));
      expect(set.size).toBe(cat.emojis.length);
    }
  });
});
