import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check, Clapperboard, Clock, File as FileIcon, ImagePlus, Loader2, Paperclip, Plus, Search, Send, Smile, SmilePlus, Sticker as StickerIcon, UploadCloud, X,
} from 'lucide-react';
import type { GifItem, GifSearchResponse, MessageAttachment, ServerEmote } from '@/types/models';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { cn, fileUrl } from '@/lib/utils';
import { Tip } from '@/components/ui/tooltip';
import { EMOJI_CATEGORIES, loadRecentEmojis, pushRecentEmoji, searchEmojis } from '@/lib/emoji';
import {
  buildEmoteLookup, emoteQueryBeforeCaret, formatBytes, MAX_CHAT_UPLOAD_BYTES, MAX_EMOTE_BYTES,
} from '@/lib/chat-text';
import { STICKERS, stickerUrl, StickerView, type StickerDef } from '@/lib/stickers';

type PickerTab = 'emoji' | 'emote' | 'sticker' | 'gif';

const TABS: { id: PickerTab; label: string; icon: typeof Smile }[] = [
  { id: 'emoji', label: 'Emoji', icon: Smile },
  { id: 'emote', label: 'Emotes', icon: SmilePlus },
  { id: 'sticker', label: 'Stickers', icon: StickerIcon },
  { id: 'gif', label: 'GIFs', icon: Clapperboard },
];

const EMPTY_EMOTES: ServerEmote[] = [];
const EMOTE_NAME_RE = /^[a-z0-9_]{2,32}$/;

export interface ChatComposerProps {
  contextKind: 'room' | 'dm';
  serverId?: string | null;
  placeholder: string;
  disabled?: boolean;
  variant?: 'compact' | 'comfortable';
  popoverAlign?: 'left' | 'right';
  onSend: (body: string, attachment?: MessageAttachment) => Promise<void>;
}

export function ChatComposer({
  contextKind,
  serverId,
  placeholder,
  disabled = false,
  variant = 'compact',
  popoverAlign = 'left',
  onSend,
}: ChatComposerProps) {
  const apiOrigin = useStore((s) => s.apiOrigin);
  const user = useStore((s) => s.user);
  const servers = useStore((s) => s.servers);
  const emotesByServer = useStore((s) => s.emotesByServer);
  const loadServerEmotes = useStore((s) => s.loadServerEmotes);
  const createServerEmote = useStore((s) => s.createServerEmote);
  const deleteServerEmote = useStore((s) => s.deleteServerEmote);
  const uploadChatAttachment = useStore((s) => s.uploadChatAttachment);
  const showToast = useStore((s) => s.showToast);

  const [text, setText] = useState('');
  const [caretPos, setCaretPos] = useState(0);
  const [picker, setPicker] = useState<PickerTab | null>(null);
  const [pending, setPending] = useState<MessageAttachment | null>(null);
  const [uploading, setUploading] = useState<{ name: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [emojiQuery, setEmojiQuery] = useState('');
  const [emojiCat, setEmojiCat] = useState('smileys');
  const [recent, setRecent] = useState<string[]>(() => loadRecentEmojis());

  const [showAddEmote, setShowAddEmote] = useState(false);
  const [emoteName, setEmoteName] = useState('');
  const [emoteFile, setEmoteFile] = useState<File | null>(null);
  const [emoteBusy, setEmoteBusy] = useState(false);
  const [emoteError, setEmoteError] = useState<string | null>(null);

  const [gifQuery, setGifQuery] = useState('');
  const [gifState, setGifState] = useState<{ loading: boolean; state: GifSearchResponse['state']; items: GifItem[]; message?: string }>({
    loading: false,
    state: 'ok',
    items: [],
  });
  const gifReqRef = useRef(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const emoteFileRef = useRef<HTMLInputElement>(null);

  const roomEmotes = serverId ? emotesByServer[serverId] || EMPTY_EMOTES : EMPTY_EMOTES;
  const dmEmotes = useMemo(() => {
    if (contextKind !== 'dm') return EMPTY_EMOTES;
    const seen = new Set<string>();
    const out: ServerEmote[] = [];
    for (const srv of servers) {
      for (const e of emotesByServer[srv.id] || []) {
        const key = e.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(e);
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [contextKind, servers, emotesByServer]);
  const emotes = contextKind === 'dm' ? dmEmotes : roomEmotes;

  const activeServer = serverId ? servers.find((s) => s.id === serverId) : null;
  const canManageEmotes = contextKind === 'room' && Boolean(
    serverId && user && !user.isGuest && (user.isSuperuser || activeServer?.role === 'admin' || activeServer?.ownerId === user.id),
  );

  const resolveEmote = useMemo(
    () => buildEmoteLookup(emotes.map((e) => ({ name: e.name, url: fileUrl(e.url, apiOrigin) }))),
    [emotes, apiOrigin],
  );

  const partial = emoteQueryBeforeCaret(text, caretPos);
  const emoteSuggestions = partial ? emotes.filter((e) => e.name.toLowerCase().startsWith(partial.query)).slice(0, 6) : [];

  // Auto-grow the textarea up to ~4 lines.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [text]);

  // Close pickers on outside pointer down.
  useEffect(() => {
    if (!picker) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setPicker(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [picker]);

  useEffect(() => {
    if (picker !== 'emote') {
      setShowAddEmote(false);
      setEmoteError(null);
    }
  }, [picker]);

  // Load GIFs (trending or debounced search) whenever the GIF tab is open.
  useEffect(() => {
    if (picker !== 'gif') return;
    const reqId = ++gifReqRef.current;
    const q = gifQuery.trim();
    setGifState((s) => ({ ...s, loading: true }));
    const timer = window.setTimeout(async () => {
      try {
        const res = q ? await getClient().searchGifs(q) : await getClient().trendingGifs();
        if (gifReqRef.current !== reqId) return;
        setGifState({ loading: false, state: res.state, items: res.items || [], message: res.message });
      } catch (err) {
        if (gifReqRef.current !== reqId) return;
        setGifState({
          loading: false,
          state: 'unavailable',
          items: [],
          message: err instanceof Error ? err.message : 'GIF search is unavailable right now.',
        });
      }
    }, q ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [picker, gifQuery]);

  const openPicker = (tab: PickerTab) => {
    const next = picker === tab ? null : tab;
    setPicker(next);
    if (next === 'emote') {
      if (contextKind === 'room' && serverId) void loadServerEmotes(serverId, true);
      else if (contextKind === 'dm') {
        for (const srv of servers) void loadServerEmotes(srv.id);
      }
    }
  };

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = (text.slice(0, start) + snippet + text.slice(end)).slice(0, 4000);
    setText(next);
    const pos = Math.min(start + snippet.length, next.length);
    setCaretPos(pos);
    requestAnimationFrame(() => {
      const t = textareaRef.current;
      if (t) {
        t.focus();
        t.setSelectionRange(pos, pos);
      }
    });
  };

  const applySuggestion = (emote: ServerEmote) => {
    if (!partial) return;
    const before = text.slice(0, partial.start);
    const after = text.slice(caretPos);
    const inserted = `:${emote.name}: `;
    const next = (before + inserted + after).slice(0, 4000);
    setText(next);
    const pos = Math.min(before.length + inserted.length, next.length);
    setCaretPos(pos);
    requestAnimationFrame(() => {
      const t = textareaRef.current;
      if (t) {
        t.focus();
        t.setSelectionRange(pos, pos);
      }
    });
  };

  const handleSend = async () => {
    if (disabled || sending || uploading) return;
    const body = text.trim();
    if (!body && !pending) return;
    setSending(true);
    try {
      await onSend(body, pending || undefined);
      setText('');
      setPending(null);
      setPicker(null);
      setCaretPos(0);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Message not sent. Try again.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length || uploading) return;
    const file = list[0];
    if (list.length > 1) showToast('One attachment per message — uploading the first file.', 'info');
    if (file.size === 0) {
      showToast('That file is empty.', 'error');
      return;
    }
    if (file.size > MAX_CHAT_UPLOAD_BYTES) {
      showToast(`"${file.name}" is ${formatBytes(file.size)}. Files can be up to 20 MB.`, 'error');
      return;
    }
    setUploading({ name: file.name || 'file' });
    try {
      const att = await uploadChatAttachment(file);
      setPending(att);
      setPicker(null);
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed. Try again.', 'error');
    } finally {
      setUploading(null);
    }
  };

  const pickGif = (item: GifItem) => {
    setPending({ url: item.url, kind: 'gif', name: item.title, mime: 'image/gif' });
    setPicker(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const sendSticker = async (def: StickerDef) => {
    if (disabled || sending || uploading) return;
    setSending(true);
    try {
      await onSend(text.trim(), { url: stickerUrl(def.id), kind: 'sticker', name: def.id });
      setText('');
      setPending(null);
      setPicker(null);
      setCaretPos(0);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sticker not sent. Try again.', 'error');
    } finally {
      setSending(false);
    }
  };

  const submitEmote = async () => {
    if (!serverId) return;
    const clean = emoteName.trim().toLowerCase().replace(/^:+|:+$/g, '');
    if (!EMOTE_NAME_RE.test(clean)) {
      setEmoteError('Names need 2–32 lowercase letters, numbers, or underscores.');
      return;
    }
    if (!emoteFile) {
      setEmoteError('Choose an image for the emote.');
      return;
    }
    if (emoteFile.size > MAX_EMOTE_BYTES) {
      setEmoteError('Emote images can be up to 2 MB.');
      return;
    }
    const looksImage = /^image\/(png|jpeg|webp|gif)$/.test(emoteFile.type) || /\.(png|jpe?g|webp|gif)$/i.test(emoteFile.name);
    if (!looksImage) {
      setEmoteError('Emotes must be PNG, JPEG, WebP, or GIF images.');
      return;
    }
    setEmoteBusy(true);
    setEmoteError(null);
    try {
      const created = await createServerEmote(serverId, clean, emoteFile);
      setEmoteName('');
      setEmoteFile(null);
      setShowAddEmote(false);
      showToast(`Emote :${created.name}: added`, 'success');
    } catch (err) {
      setEmoteError(err instanceof Error ? err.message : 'Could not add emote.');
    } finally {
      setEmoteBusy(false);
    }
  };

  const removeEmote = async (emote: ServerEmote) => {
    if (!serverId) return;
    try {
      await deleteServerEmote(serverId, emote.id);
      showToast(`Removed :${emote.name}:`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove emote.', 'error');
    }
  };

  const onTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      if (picker) {
        setPicker(null);
        e.preventDefault();
      }
      return;
    }
    if (emoteSuggestions.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
      e.preventDefault();
      applySuggestion(emoteSuggestions[0]);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const syncCaret = (el: HTMLTextAreaElement) => setCaretPos(el.selectionStart ?? 0);

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = e.clipboardData?.files;
    if (files && files.length) {
      const file = Array.from(files).find((f) => f.size > 0);
      if (file) {
        e.preventDefault();
        void handleFiles([file]);
      }
    }
  };

  const canSend = !disabled && !sending && !uploading && (Boolean(text.trim()) || Boolean(pending));
  const emojiGrid = (items: { char: string; name: string }[]) => (
    <div className="grid grid-cols-8 gap-0.5">
      {items.map((e) => (
        <button
          key={e.char}
          type="button"
          onClick={() => {
            insertSnippet(e.char);
            setRecent(pushRecentEmoji(e.char));
          }}
          title={e.name}
          aria-label={e.name}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[19px] leading-none transition-transform hover:scale-110 hover:bg-white/[0.08]"
        >
          {e.char}
        </button>
      ))}
    </div>
  );

  const activeEmojiCategory = EMOJI_CATEGORIES.find((c) => c.id === emojiCat) || EMOJI_CATEGORIES[0];

  return (
    <div
      ref={rootRef}
      className="relative"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          setDragOver(false);
          void handleFiles(e.dataTransfer.files);
        }
      }}
    >
      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-1 rounded-control border-2 border-dashed border-accent bg-bg/95 text-accent">
          <UploadCloud className="h-5 w-5" />
          <span className="text-[11px] font-semibold">Drop to upload · up to 20 MB</span>
        </div>
      )}

      {/* Emote autocomplete */}
      {emoteSuggestions.length > 0 && (
        <div className="absolute bottom-full left-0 z-40 mb-2 w-60 overflow-hidden rounded-xl border border-white/[0.09] bg-surface/98 p-1 shadow-float backdrop-blur-xl" role="listbox" aria-label="Emote suggestions">
          {emoteSuggestions.map((e, i) => (
            <button
              key={e.id}
              type="button"
              role="option"
              aria-selected={i === 0}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={() => applySuggestion(e)}
              className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-ink hover:bg-white/[0.07]', i === 0 && 'bg-white/[0.05]')}
            >
              <img src={fileUrl(e.url, apiOrigin)} alt="" className="h-6 w-6 shrink-0 object-contain" />
              <span className="truncate font-medium">:{e.name}:</span>
              {i === 0 && <span className="ml-auto shrink-0 text-[9px] uppercase tracking-wide text-muted">Enter</span>}
            </button>
          ))}
        </div>
      )}

      {/* Picker popover */}
      {picker && (
        <div
          className={cn(
            'absolute bottom-full z-50 mb-2 w-[332px] max-w-[calc(var(--app-vw)-24px)] overflow-hidden rounded-panel border border-white/[0.09] bg-surface/98 shadow-float backdrop-blur-xl',
            popoverAlign === 'right' ? 'right-0' : 'left-0',
          )}
          role="dialog"
          aria-label="Chat picker"
        >
          <div className="flex items-center gap-1 border-b border-white/[0.07] p-1.5">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => openPicker(tab.id)}
                  aria-pressed={picker === tab.id}
                  className={cn(
                    'flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[11px] font-medium transition-colors',
                    picker === tab.id ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-white/[0.05] hover:text-ink',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" /> {tab.label}
                </button>
              );
            })}
          </div>

          {picker === 'emoji' && (
            <div className="flex flex-col">
              <div className="p-2 pb-1">
                <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-bg/70 px-2">
                  <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <input
                    value={emojiQuery}
                    onChange={(e) => setEmojiQuery(e.target.value)}
                    placeholder="Search emoji"
                    aria-label="Search emoji"
                    autoFocus
                    className="h-8 min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-muted/60 focus:outline-none"
                  />
                  {emojiQuery && (
                    <button type="button" onClick={() => setEmojiQuery('')} className="text-muted hover:text-ink" aria-label="Clear emoji search">
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              {!emojiQuery && (
                <div className="flex items-center gap-0.5 overflow-x-auto px-2 pb-1">
                  <button
                    type="button"
                    onClick={() => setEmojiCat('recent')}
                    title="Recent"
                    aria-label="Recent emojis"
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-white/[0.07] hover:text-ink',
                      emojiCat === 'recent' && 'bg-accent/15 text-accent',
                    )}
                  >
                    <Clock className="h-3.5 w-3.5" />
                  </button>
                  {EMOJI_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setEmojiCat(cat.id)}
                      title={cat.label}
                      aria-label={cat.label}
                      className={cn(
                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[15px] leading-none hover:bg-white/[0.07]',
                        emojiCat === cat.id && 'bg-accent/15 ring-1 ring-accent/40',
                      )}
                    >
                      {cat.icon}
                    </button>
                  ))}
                </div>
              )}
              <div className="h-[236px] overflow-y-auto px-2 pb-2">
                {emojiQuery ? (
                  searchEmojis(emojiQuery, 120).length ? (
                    emojiGrid(searchEmojis(emojiQuery, 120))
                  ) : (
                    <p className="py-10 text-center text-xs text-muted">No emoji matches “{emojiQuery}”.</p>
                  )
                ) : emojiCat === 'recent' ? (
                  recent.length ? (
                    emojiGrid(recent.map((char) => ({ char, name: 'Recent' })))
                  ) : (
                    <p className="py-10 text-center text-xs text-muted">Emoji you use will show up here.</p>
                  )
                ) : (
                  emojiGrid(activeEmojiCategory.emojis)
                )}
              </div>
            </div>
          )}

          {picker === 'emote' && (
            <div className="flex flex-col">
              {contextKind === 'room' && canManageEmotes && (
                <div className="flex items-center justify-between gap-2 px-2.5 pt-2">
                  <p className="text-[11px] text-muted">{emotes.length}/50 custom emotes</p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddEmote((v) => !v);
                      setEmoteError(null);
                    }}
                    className="flex items-center gap-1 rounded-lg bg-accent/12 px-2 py-1 text-[11px] font-medium text-accent hover:bg-accent/20"
                  >
                    {showAddEmote ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />} {showAddEmote ? 'Cancel' : 'Add emote'}
                  </button>
                </div>
              )}
              {showAddEmote && contextKind === 'room' && canManageEmotes && (
                <div className="mx-2.5 mt-2 space-y-1.5 rounded-xl border border-white/[0.08] bg-bg/60 p-2">
                  <input
                    value={emoteName}
                    onChange={(e) => {
                      setEmoteName(e.target.value);
                      setEmoteError(null);
                    }}
                    placeholder="emote_name"
                    maxLength={32}
                    aria-label="Emote name"
                    className="h-8 w-full rounded-lg border border-border bg-bg px-2 text-xs text-ink focus:border-accent/50 focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={emoteFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        setEmoteFile(e.target.files?.[0] || null);
                        setEmoteError(null);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => emoteFileRef.current?.click()}
                      className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-border bg-bg px-2 text-[11px] text-muted hover:border-accent/40 hover:text-ink"
                    >
                      <ImagePlus className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{emoteFile ? emoteFile.name : 'Choose image (≤ 2 MB)'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={emoteBusy}
                      onClick={() => void submitEmote()}
                      className="flex h-8 shrink-0 items-center gap-1 rounded-lg bg-accent px-3 text-[11px] font-semibold text-on-accent hover:bg-accent/90 disabled:opacity-50"
                    >
                      {emoteBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />} Save
                    </button>
                  </div>
                  {emoteError && <p className="text-[10px] leading-snug text-danger">{emoteError}</p>}
                  <p className="text-[10px] leading-snug text-muted">PNG, JPEG, WebP or GIF up to 2 MB. Use it by typing :name:</p>
                </div>
              )}
              <div className="h-[236px] overflow-y-auto p-2">
                {emotes.length ? (
                  <div className="grid grid-cols-4 gap-1.5">
                    {emotes.map((e) => (
                      <div key={e.id} className="group/emote relative">
                        <button
                          type="button"
                          onClick={() => insertSnippet(`:${e.name}: `)}
                          title={`:${e.name}:`}
                          aria-label={`Insert :${e.name}:`}
                          className="flex w-full flex-col items-center gap-1 rounded-xl p-2 transition-colors hover:bg-white/[0.07]"
                        >
                          <img src={fileUrl(e.url, apiOrigin)} alt={`:${e.name}:`} className="h-11 w-11 object-contain" loading="lazy" draggable={false} />
                          <span className="w-full truncate text-center text-[10px] text-muted">{e.name}</span>
                        </button>
                        {contextKind === 'room' && canManageEmotes && (
                          <button
                            type="button"
                            onClick={() => void removeEmote(e)}
                            title={`Remove :${e.name}:`}
                            aria-label={`Remove :${e.name}:`}
                            className="absolute -right-0.5 -top-0.5 hidden h-5 w-5 items-center justify-center rounded-full bg-bg text-muted shadow ring-1 ring-white/10 hover:text-danger group-hover/emote:flex"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                    <SmilePlus className="mb-2 h-6 w-6 text-accent/60" />
                    <p className="text-xs font-medium text-ink">No custom emotes yet</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">
                      {contextKind === 'dm'
                        ? 'Emotes added to your servers show up here too.'
                        : canManageEmotes
                          ? 'Add a name and a small image, then type :name: anywhere in chat.'
                          : 'Server admins can add custom emotes. They appear here for everyone.'}
                    </p>
                  </div>
                )}
              </div>
              {contextKind === 'dm' && (
                <p className="border-t border-white/[0.06] px-3 py-1.5 text-[10px] text-muted">Custom emotes from all your servers. Type :name: to use one.</p>
              )}
            </div>
          )}

          {picker === 'sticker' && (
            <div className="flex flex-col">
              <div className="grid h-[268px] grid-cols-3 content-start gap-2 overflow-y-auto p-3">
                {STICKERS.map((s) => {
                  const Comp = s.Component;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => void sendSticker(s)}
                      title={`${s.name} — ${s.tags}`}
                      aria-label={`Send ${s.name} sticker`}
                      className="aspect-square rounded-2xl p-1 transition-transform hover:scale-[1.05] hover:bg-white/[0.05] active:scale-95"
                    >
                      <Comp className="h-full w-full drop-shadow-[0_4px_10px_rgba(0,0,0,0.3)]" />
                    </button>
                  );
                })}
              </div>
              <p className="border-t border-white/[0.06] px-3 py-1.5 text-[10px] text-muted">Stickers send right away.</p>
            </div>
          )}

          {picker === 'gif' && (
            <div className="flex flex-col">
              <div className="p-2 pb-1.5">
                <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-bg/70 px-2">
                  <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <input
                    value={gifQuery}
                    onChange={(e) => setGifQuery(e.target.value)}
                    placeholder="Search GIPHY"
                    aria-label="Search GIPHY"
                    autoFocus
                    className="h-8 min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-muted/60 focus:outline-none"
                  />
                  {gifQuery && (
                    <button type="button" onClick={() => setGifQuery('')} className="text-muted hover:text-ink" aria-label="Clear GIF search">
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="h-[236px] overflow-y-auto px-2 pb-1">
                {gifState.loading && !gifState.items.length ? (
                  <div className="grid grid-cols-2 gap-1.5" aria-busy="true" aria-label="Loading GIFs">
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                      <div key={i} className="h-[96px] animate-pulse rounded-lg bg-white/[0.05]" />
                    ))}
                  </div>
                ) : gifState.state !== 'ok' && !gifState.items.length ? (
                  <div className="flex h-full flex-col items-center justify-center px-5 text-center">
                    <Clapperboard className="mb-2 h-6 w-6 text-accent/60" />
                    <p className="text-xs font-medium text-ink">{gifState.state === 'not_configured' ? 'GIFs need a Giphy key' : 'GIFs are unavailable'}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">{gifState.message || 'Try again in a moment.'}</p>
                  </div>
                ) : gifState.items.length ? (
                  <div className={cn('grid grid-cols-2 gap-1.5 transition-opacity', gifState.loading && 'opacity-50')}>
                    {gifState.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => pickGif(item)}
                        title={item.title}
                        aria-label={`Attach GIF: ${item.title}`}
                        className="group relative h-[96px] overflow-hidden rounded-lg border border-white/[0.06] bg-raised focus-visible:outline-accent"
                      >
                        <img src={item.preview} alt={item.title} loading="lazy" draggable={false} className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105" />
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex h-full items-center justify-center px-5 text-center text-xs text-muted">No GIFs found for “{gifQuery.trim()}”.</div>
                )}
              </div>
              <div className="flex items-center justify-between border-t border-white/[0.06] px-3 py-1.5">
                <span className="text-[10px] text-muted">Click a GIF, then send it.</span>
                <a href="https://giphy.com" target="_blank" rel="noopener noreferrer" className="text-[10px] font-bold tracking-wide text-muted hover:text-ink">Powered by GIPHY</a>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Pending attachment / upload progress */}
      {(pending || uploading) && (
        <div className="mb-1.5 flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] p-1.5 pr-2">
          {uploading ? (
            <>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                <Loader2 className="h-4 w-4 animate-spin" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] font-medium text-ink">{uploading.name}</span>
                <span className="block text-[10px] text-muted">Uploading…</span>
              </span>
            </>
          ) : pending ? (
            <>
              {pending.kind === 'image' || pending.kind === 'gif' ? (
                <img src={fileUrl(pending.url, apiOrigin)} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
              ) : pending.kind === 'sticker' ? (
                <StickerView id={pending.url.replace(/^sticker:/, '')} className="h-9 w-9 shrink-0" />
              ) : (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                  <FileIcon className="h-4 w-4" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] font-medium text-ink">{pending.kind === 'gif' ? 'GIF' : pending.name || 'Attachment'}</span>
                <span className="block truncate text-[10px] text-muted">
                  {pending.kind === 'gif' ? pending.name || 'Giphy' : pending.size ? formatBytes(pending.size) : pending.kind}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setPending(null)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-white/10 hover:text-ink"
                aria-label="Remove attachment"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          ) : null}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
      >
        <div className={cn('rounded-control border border-border bg-bg/80 transition-colors focus-within:border-accent/50', variant === 'comfortable' && 'bg-bg')}>
          <div className="flex items-end gap-1 px-2 pt-1.5">
            <textarea
              ref={textareaRef}
              value={text}
              rows={1}
              onChange={(e) => {
                setText(e.target.value);
                syncCaret(e.target);
              }}
              onKeyDown={onTextareaKeyDown}
              onKeyUp={(e) => syncCaret(e.currentTarget)}
              onClick={(e) => syncCaret(e.currentTarget)}
              onSelect={(e) => syncCaret(e.currentTarget)}
              onPaste={onPaste}
              placeholder={placeholder}
              maxLength={4000}
              disabled={disabled}
              aria-label={placeholder}
              className={cn(
                'max-h-28 min-w-0 flex-1 resize-none bg-transparent py-2 text-ink placeholder:text-muted/60 focus:outline-none disabled:opacity-50',
                variant === 'comfortable' ? 'min-h-[40px] text-sm' : 'min-h-[36px] text-xs',
              )}
            />
            <Tip content="Send message · Shift+Enter for a new line" shortcut="Enter" wrapTrigger={!canSend}>
              <button
                type="submit"
                disabled={!canSend}
                className={cn(
                  'mb-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-accent transition-colors hover:bg-accent/10 disabled:opacity-30',
                )}
                aria-label="Send message"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </Tip>
          </div>
          <div className="flex items-center justify-between gap-1 px-1.5 pb-1">
            <div className="flex items-center gap-0.5">
              {TABS.map((tab) => {
                const Icon = tab.icon;
                const tabTip: Record<PickerTab, string> = {
                  emoji: 'Emoji — insert into your message',
                  emote: 'Server emotes — type :name: or click to insert',
                  sticker: 'Stickers — sent immediately on click',
                  gif: 'GIF search (GIPHY) — pick one to attach',
                };
                return (
                  <Tip key={tab.id} content={tabTip[tab.id]} wrapTrigger={disabled}>
                    <button
                      type="button"
                      onClick={() => openPicker(tab.id)}
                      disabled={disabled}
                      aria-label={`Open ${tab.label}`}
                      aria-pressed={picker === tab.id}
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-white/[0.07] hover:text-ink disabled:opacity-30',
                        picker === tab.id && 'bg-accent/15 text-accent hover:bg-accent/20 hover:text-accent',
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </button>
                  </Tip>
                );
              })}
              <span className="mx-0.5 h-4 w-px bg-white/[0.08]" aria-hidden="true" />
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  if (files?.length) void handleFiles(files);
                  e.target.value = '';
                }}
              />
              <Tip content="Attach a picture or file (up to 20 MB) · you can also paste or drop files" wrapTrigger={disabled || Boolean(uploading)}>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={disabled || Boolean(uploading)}
                  aria-label="Upload picture or file"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-white/[0.07] hover:text-ink disabled:opacity-30"
                >
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                </button>
              </Tip>
            </div>
            {text.length > 3600 && <span className="pr-1 text-[10px] text-muted">{text.length}/4000</span>}
          </div>
        </div>
      </form>
    </div>
  );
}
