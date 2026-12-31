import { describe, expect, it } from 'vitest';
import {
  attachmentOf,
  buildEmoteLookup,
  emoteQueryBeforeCaret,
  formatBytes,
  giphyDirectUrl,
  guessFileCategory,
  parseRichText,
  previewText,
} from './chat-text';

describe('chat-text helpers', () => {
  it('prefers rich attachments and falls back to legacy attachmentUrl', () => {
    const rich = attachmentOf({ attachment: { url: '/uploads/chat/abc', kind: 'file', name: 'a.pdf', size: 10 } });
    expect(rich?.kind).toBe('file');
    const legacyImg = attachmentOf({ attachmentUrl: 'https://example.com/pics/cat.png' });
    expect(legacyImg).toMatchObject({ kind: 'image', name: 'cat.png' });
    const legacyGif = attachmentOf({ attachmentUrl: 'https://media.giphy.com/media/x/giphy.gif' });
    expect(legacyGif?.kind).toBe('gif');
    const legacyFile = attachmentOf({ attachmentUrl: 'https://example.com/report.pdf' });
    expect(legacyFile).toMatchObject({ kind: 'file', name: 'report.pdf' });
    expect(attachmentOf({})).toBeNull();
  });

  it('builds DM previews for attachment-only messages', () => {
    expect(previewText({ body: '', attachment: { url: 'x', kind: 'gif' } })).toBe('GIF');
    expect(previewText({ body: 'hello', attachment: { url: 'x', kind: 'sticker', name: 'rocket' } })).toBe('Sticker · hello');
    expect(previewText({ body: 'plain' })).toBe('plain');
    expect(previewText({ body: '', attachment: { url: 'x', kind: 'file', name: 'notes.txt' } })).toBe('File: notes.txt');
  });

  it('parses links, punctuation and known emotes while keeping unknown shortcodes as text', () => {
    const resolve = buildEmoteLookup([{ name: 'party', url: '/uploads/emotes/p.png' }]);
    const segs = parseRichText('hi :party: see https://example.com/a_(b). and :unknown: ok', resolve);
    expect(segs).toEqual([
      { type: 'text', text: 'hi ' },
      { type: 'emote', text: ':party:', name: 'party', url: '/uploads/emotes/p.png' },
      { type: 'text', text: ' see ' },
      { type: 'link', text: 'https://example.com/a_(b)', href: 'https://example.com/a_(b)' },
      { type: 'text', text: '. and :unknown: ok' },
    ]);
  });

  it('does not treat clock times or plain colons as emotes', () => {
    const segs = parseRichText('meet at 12:30 :party:', buildEmoteLookup([{ name: 'party', url: 'u' }]));
    expect(segs[0]).toEqual({ type: 'text', text: 'meet at 12:30 ' });
    expect(segs[1]).toMatchObject({ type: 'emote', name: 'party' });
  });

  it('finds partial emote tokens before the caret for autocomplete', () => {
    expect(emoteQueryBeforeCaret('hello :par', 10)).toEqual({ start: 6, query: 'par' });
    expect(emoteQueryBeforeCaret('hello :party: ', 14)).toBeNull();
    expect(emoteQueryBeforeCaret(':gg', 3)).toEqual({ start: 0, query: 'gg' });
    expect(emoteQueryBeforeCaret('12:30', 5)).toBeNull();
  });

  it('formats byte sizes and guesses file categories', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(20 * 1024 * 1024)).toBe('20 MB');
    expect(guessFileCategory('photo.PNG', 'image/png')).toBe('image');
    expect(guessFileCategory('report.pdf')).toBe('pdf');
    expect(guessFileCategory('archive.zip')).toBe('archive');
    expect(guessFileCategory('song.mp3')).toBe('audio');
    expect(guessFileCategory('clip.mp4')).toBe('video');
    expect(guessFileCategory('main.ts')).toBe('code');
    expect(guessFileCategory('notes.txt')).toBe('doc');
    expect(guessFileCategory('mystery.bin')).toBe('file');
  });

  it('extracts direct Giphy media URLs from page links', () => {
    expect(giphyDirectUrl('https://giphy.com/gifs/funny-cat-3o7aD2saalBwwftBIY')).toBe('https://media.giphy.com/media/3o7aD2saalBwwftBIY/giphy.gif');
    expect(giphyDirectUrl('https://media.giphy.com/media/abc/giphy.gif')).toBe('https://media.giphy.com/media/abc/giphy.gif');
    expect(giphyDirectUrl('https://example.com/gifs/abc')).toBeNull();
  });
});
