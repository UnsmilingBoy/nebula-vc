import { useEffect, useRef, useState } from 'react';
import { Send, Hash, Paperclip, MessageSquare } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { Avatar } from '@/components/ui/avatar';
import { openUserMenuAt } from '@/components/user/UserContextMenu';
import { formatTime } from '@/lib/utils';

function renderBody(body: string) {
  const parts = body.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent break-all">
        {part}
      </a>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

const EMPTY_MESSAGES: import('@/types/models').Message[] = [];

export function ChatPanel({ compact = false }: { compact?: boolean }) {
  const activeRoomId = useStore((s) => s.activeRoomId);
  const rooms = useStore((s) => s.rooms);
  const messages = useStore((s) => s.messages[`room:${activeRoomId}`] || EMPTY_MESSAGES);
  const sendMessage = useStore((s) => s.sendMessage);
  const messagesLoading = useStore((s) => s.messagesLoading);
  const showToast = useStore((s) => s.showToast);
  const openProfile = useStore((s) => s.openProfile);
  const room = rooms.find((r) => r.id === activeRoomId);
  const parent = room?.parentId ? rooms.find((r) => r.id === room.parentId) : null;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [attach, setAttach] = useState('');
  const [showAttach, setShowAttach] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages.length, activeRoomId]);

  const onSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!text.trim() && !attach.trim()) return;
    setBusy(true);
    try {
      await sendMessage(text, attach.trim() || undefined);
      setText('');
      setAttach('');
      setShowAttach(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Message not sent. Try again.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-white/[0.07] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Hash className="h-4 w-4 text-accent" />
          <h3 className="truncate text-sm font-semibold text-ink">{room ? (parent ? `${parent.name} / ${room.name}` : `${room.name} · Surface`) : 'Chat'}</h3>
        </div>
        <p className="mt-0.5 line-clamp-1 text-[11px] text-muted">{room?.topic || 'Text chat for this room.'}</p>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-3">
        {messagesLoading && !messages.length && (
          <div className="space-y-3 py-2" aria-busy="true" aria-label="Loading messages">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-2 animate-pulse"><div className="h-8 w-8 rounded-full bg-white/[0.06]" /><div className="flex-1 space-y-2 py-1"><div className="h-2.5 w-24 rounded bg-white/[0.07]" /><div className="h-2.5 w-full max-w-[180px] rounded bg-white/[0.05]" /></div></div>
            ))}
          </div>
        )}
        {!messages.length && !messagesLoading && (
          <div className="flex h-full min-h-[120px] flex-col items-center justify-center text-center text-muted px-2">
            <MessageSquare className="mb-2 h-6 w-6 text-accent/50" />
            <p className="text-xs font-medium text-ink">No messages yet</p>
            <p className="mt-1 text-[11px]">Say hello. Everyone in {room?.name || 'this room'} will see it.</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className="group flex gap-2">
            <button onClick={() => openProfile({ ...m.author, customStatus: m.author.customStatus || '' })} onContextMenu={(e) => { e.preventDefault(); openUserMenuAt(e.clientX, e.clientY, { userId: m.author.id, username: m.author.username, displayName: m.author.displayName, avatarUrl: m.author.avatarUrl, accentColor: m.author.accentColor, isGuest: m.author.isGuest }); }} className="mt-0.5 rounded-full focus-visible:outline-accent" aria-label={`View ${m.author.displayName}'s profile`}>
              <Avatar name={m.author.displayName} avatarUrl={m.author.avatarUrl} accentColor={m.author.accentColor} size="sm" isGuest={m.author.isGuest} />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-1.5">
                <button onClick={() => openProfile(m.author)} onContextMenu={(e) => { e.preventDefault(); openUserMenuAt(e.clientX, e.clientY, { userId: m.author.id, username: m.author.username, displayName: m.author.displayName, avatarUrl: m.author.avatarUrl, accentColor: m.author.accentColor, isGuest: m.author.isGuest }); }} className="text-xs font-semibold hover:underline" style={{ color: m.author.accentColor || '#E8ECE6' }}>
                  {m.author.displayName}
                </button>
                {m.author.isGuest && <span className="rounded bg-amber-400/15 px-1 text-[9px] font-semibold text-amber-300">GUEST</span>}
                <span className="text-[10px] text-muted/80">{formatTime(m.createdAt)}</span>
              </div>
              <p className="mt-0.5 break-words text-xs leading-relaxed text-ink/90">{renderBody(m.body)}</p>
              {m.attachmentUrl && (
                /\.(png|jpe?g|gif|webp)(\?|$)/i.test(m.attachmentUrl) ? (
                  <img src={m.attachmentUrl} alt="Attachment" className="mt-1.5 max-h-36 w-full rounded-lg border border-white/[0.07] object-cover" loading="lazy" />
                ) : (
                  <a href={m.attachmentUrl} target="_blank" rel="noopener noreferrer" className="mt-1 block text-[11px] text-accent underline break-all">{m.attachmentUrl}</a>
                )
              )}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {showAttach && (
        <div className="px-3 pb-1.5">
          <input value={attach} onChange={(e) => setAttach(e.target.value)} placeholder="Image or file link" className="h-9 w-full rounded-lg border border-border bg-bg px-2.5 text-xs text-ink focus:border-accent/50 focus:outline-none" />
        </div>
      )}

      <form onSubmit={onSend} className="p-2.5 pt-1">
        <div className="flex items-center gap-1 rounded-control border border-border bg-bg/80 px-2 focus-within:border-accent/50">
          <button type="button" onClick={() => setShowAttach(!showAttach)} className="flex h-11 w-8 items-center justify-center text-muted hover:text-accent" aria-label="Attach link" title="Attach image or file URL">
            <Paperclip className="h-4 w-4" />
          </button>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={room ? `Message ${room.name}` : 'Pick a room first'}
            maxLength={4000}
            disabled={!room}
            className="h-11 min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-muted/60 focus:outline-none"
          />
          <button type="submit" disabled={busy || (!text.trim() && !attach.trim()) || !room} className="flex h-11 w-9 items-center justify-center rounded-lg text-accent hover:bg-accent/10 disabled:opacity-30" aria-label="Send message">
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
