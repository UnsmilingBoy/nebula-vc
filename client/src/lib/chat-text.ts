import type { Message, MessageAttachment } from '@/types/models';

export const MAX_CHAT_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_EMOTE_BYTES = 2 * 1024 * 1024;

export function formatBytes(bytes: number | undefined | null): string {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function basenameFromUrl(raw: string): string {
  try {
    const clean = raw.split('#')[0].split('?')[0];
    const seg = clean.split('/').filter(Boolean).pop() || '';
    return decodeURIComponent(seg) || 'Attachment';
  } catch {
    return 'Attachment';
  }
}

/**
 * Returns rich attachment metadata for a message, deriving it from the legacy `attachmentUrl`
 * field for messages created before rich attachments existed.
 */
export function attachmentOf(message: Pick<Message, 'attachment' | 'attachmentUrl'>): MessageAttachment | null {
  if (message.attachment && message.attachment.url) return message.attachment;
  const legacy = message.attachmentUrl;
  if (!legacy) return null;
  if (/^sticker:/i.test(legacy)) return { url: legacy, kind: 'sticker', name: legacy.slice(8) };
  const path = legacy.split('#')[0].split('?')[0].toLowerCase();
  const name = basenameFromUrl(legacy);
  if (/\.gif$/.test(path)) {
    const host = safeHost(legacy);
    return { url: legacy, kind: host === 'giphy.com' || host.endsWith('.giphy.com') ? 'gif' : 'image', name, mime: 'image/gif' };
  }
  if (/\.(png|jpe?g|webp)$/.test(path)) return { url: legacy, kind: 'image', name };
  return { url: legacy, kind: 'file', name };
}

function safeHost(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function previewText(message: Pick<Message, 'body' | 'attachment' | 'attachmentUrl'> | undefined | null): string {
  if (!message) return '';
  const body = (message.body || '').trim();
  const att = attachmentOf(message);
  const tag = att
    ? att.kind === 'image'
      ? 'Photo'
      : att.kind === 'gif'
        ? 'GIF'
        : att.kind === 'sticker'
          ? 'Sticker'
          : `File: ${att.name || 'attachment'}`
    : '';
  if (body && tag) return `${tag} · ${body}`;
  return body || tag;
}

export type EmoteResolver = (name: string) => string | undefined;

export type RichSegment =
  | { type: 'text'; text: string }
  | { type: 'link'; text: string; href: string }
  | { type: 'emote'; text: string; name: string; url: string };

const TOKEN_RE = /(https?:\/\/[^\s<]+)|:([a-z0-9_]{2,32}):/gi;

/**
 * Splits a message body into text, links and custom `:emote:` tokens.
 * Unknown shortcodes stay as plain text so ordinary colons (e.g. 12:30) are untouched.
 */
export function parseRichText(body: string, resolveEmote?: EmoteResolver): RichSegment[] {
  const out: RichSegment[] = [];
  if (!body) return out;
  const push = (seg: RichSegment) => {
    const prev = out[out.length - 1];
    if (seg.type === 'text' && prev && prev.type === 'text') prev.text += seg.text;
    else out.push(seg);
  };
  let last = 0;
  let match: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((match = TOKEN_RE.exec(body)) !== null) {
    if (match.index > last) push({ type: 'text', text: body.slice(last, match.index) });
    if (match[1]) {
      // Trim trailing punctuation that is almost never part of the URL.
      let url = match[1];
      let trailing = '';
      const punct = url.match(/[.,!?;:'"]+$/);
      if (punct) {
        trailing = punct[0];
        url = url.slice(0, -trailing.length);
      }
      while (url.endsWith(')') && (url.match(/\(/g)?.length || 0) < (url.match(/\)/g)?.length || 0)) {
        url = url.slice(0, -1);
        trailing = ')' + trailing;
      }
      if (url) push({ type: 'link', text: url, href: url });
      if (trailing) push({ type: 'text', text: trailing });
    } else if (match[2]) {
      const name = match[2].toLowerCase();
      const url = resolveEmote?.(name);
      if (url) push({ type: 'emote', text: match[0], name, url });
      else push({ type: 'text', text: match[0] });
    }
    last = match.index + match[0].length;
  }
  if (last < body.length) push({ type: 'text', text: body.slice(last) });
  return out;
}

export function buildEmoteLookup(emotes: { name: string; url: string }[] | undefined): EmoteResolver {
  const map = new Map<string, string>();
  for (const e of emotes || []) map.set(e.name.toLowerCase(), e.url);
  return (name) => map.get(name.toLowerCase());
}

/** Finds an in-progress `:partial` token before the caret for emote autocomplete. */
export function emoteQueryBeforeCaret(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = before.match(/(?:^|\s):([a-z0-9_]{1,32})$/i);
  if (!m) return null;
  return { start: caret - m[1].length - 1, query: m[1].toLowerCase() };
}

export function guessFileCategory(name: string | undefined, mime?: string): 'image' | 'pdf' | 'archive' | 'audio' | 'video' | 'doc' | 'sheet' | 'code' | 'file' {
  const n = (name || '').toLowerCase();
  const ext = n.includes('.') ? n.slice(n.lastIndexOf('.') + 1) : '';
  if (mime?.startsWith('image/')) return 'image';
  if (mime?.startsWith('audio/')) return 'audio';
  if (mime?.startsWith('video/')) return 'video';
  if (ext === 'pdf') return 'pdf';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) return 'archive';
  if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus'].includes(ext)) return 'audio';
  if (['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v'].includes(ext)) return 'video';
  if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages'].includes(ext)) return 'doc';
  if (['xls', 'xlsx', 'ods', 'csv', 'tsv', 'numbers'].includes(ext)) return 'sheet';
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'go', 'py', 'java', 'c', 'cpp', 'cs', 'rs', 'rb', 'php', 'html', 'css', 'sh', 'yml', 'yaml', 'xml', 'sql'].includes(ext)) return 'code';
  return 'file';
}

/** Accepts a Giphy page or media link and returns a direct HTTPS media URL when possible. */
export function giphyDirectUrl(raw: string): string | null {
  const s = raw.trim();
  if (!/^https:\/\/([a-z0-9-]+\.)*giphy\.com\//i.test(s)) return null;
  if (/\.gif(\?|$)/i.test(s)) return s;
  const embed = s.match(/giphy\.com\/embed\/([A-Za-z0-9]+)/i);
  if (embed) return `https://media.giphy.com/media/${embed[1]}/giphy.gif`;
  const page = s.match(/giphy\.com\/(?:gifs|stickers)\/([^/?#]+)/i);
  if (page) {
    const parts = page[1].split('-');
    const id = parts.length > 1 ? parts[parts.length - 1] : page[1];
    if (/^[A-Za-z0-9]{6,}$/.test(id)) return `https://media.giphy.com/media/${id}/giphy.gif`;
  }
  return null;
}
