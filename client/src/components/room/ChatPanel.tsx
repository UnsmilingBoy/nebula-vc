import { useEffect, useMemo, useRef } from 'react';
import { Hash, MessageSquare } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { Avatar } from '@/components/ui/avatar';
import { openUserMenuAt } from '@/components/user/UserContextMenu';
import { Tip } from '@/components/ui/tooltip';
import { fileUrl, formatFullTime, formatTime } from '@/lib/utils';
import { attachmentOf, buildEmoteLookup } from '@/lib/chat-text';
import { ChatComposer } from '@/components/chat/ChatComposer';
import { MessageAttachment } from '@/components/chat/MessageAttachment';
import { RichBody } from '@/components/chat/RichBody';

const EMPTY_MESSAGES: import('@/types/models').Message[] = [];

export function ChatPanel({ compact = false }: { compact?: boolean }) {
  const activeRoomId = useStore((s) => s.activeRoomId);
  const activeServerId = useStore((s) => s.activeServerId);
  const rooms = useStore((s) => s.rooms);
  const messages = useStore((s) => s.messages[`room:${activeRoomId}`] || EMPTY_MESSAGES);
  const sendMessage = useStore((s) => s.sendMessage);
  const messagesLoading = useStore((s) => s.messagesLoading);
  const openProfile = useStore((s) => s.openProfile);
  const emotesByServer = useStore((s) => s.emotesByServer);
  const apiOrigin = useStore((s) => s.apiOrigin);
  const room = rooms.find((r) => r.id === activeRoomId);
  const parent = room?.parentId ? rooms.find((r) => r.id === room.parentId) : null;
  const serverId = room?.serverId || activeServerId;
  const bottomRef = useRef<HTMLDivElement>(null);

  const resolveEmote = useMemo(() => {
    const list = serverId ? emotesByServer[serverId] || [] : [];
    return buildEmoteLookup(list.map((e) => ({ name: e.name, url: fileUrl(e.url, apiOrigin) })));
  }, [serverId, emotesByServer, apiOrigin]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages.length, activeRoomId]);

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="border-b border-white/[0.07] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Hash className="h-4 w-4 text-accent" />
          <h3 className="truncate text-sm font-semibold text-ink">{room ? (parent ? `${parent.name} / ${room.name}` : `${room.name} · Surface`) : 'Chat'}</h3>
        </div>
        <p className="mt-0.5 line-clamp-1 text-[11px] text-muted" title={room?.topic || undefined}>
          {room?.topic || (room ? (room.parentId ? `Shared with people in ${room.name}` : `Shared with people on ${room.name} surface`) : 'Join a room to chat.')}
        </p>
      </div>

      <div className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-2 space-y-3">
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
        {messages.map((m) => {
          const attachment = attachmentOf(m);
          const hasText = Boolean(m.body && m.body.trim());
          return (
            <div key={m.id} className="group flex gap-2" data-testid="chat-message">
              <button onClick={() => openProfile({ ...m.author, customStatus: m.author.customStatus || '' })} onContextMenu={(e) => { e.preventDefault(); openUserMenuAt(e.clientX, e.clientY, { userId: m.author.id, username: m.author.username, displayName: m.author.displayName, avatarUrl: m.author.avatarUrl, accentColor: m.author.accentColor, isGuest: m.author.isGuest }); }} className="mt-0.5 self-start rounded-full focus-visible:outline-accent" aria-label={`View ${m.author.displayName}'s profile`}>
                <Avatar name={m.author.displayName} avatarUrl={m.author.avatarUrl} accentColor={m.author.accentColor} size="sm" isGuest={m.author.isGuest} />
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-1.5">
                  <button onClick={() => openProfile(m.author)} onContextMenu={(e) => { e.preventDefault(); openUserMenuAt(e.clientX, e.clientY, { userId: m.author.id, username: m.author.username, displayName: m.author.displayName, avatarUrl: m.author.avatarUrl, accentColor: m.author.accentColor, isGuest: m.author.isGuest }); }} className="text-xs font-semibold hover:underline" style={{ color: m.author.accentColor || '#E8ECE6' }}>
                    {m.author.displayName}
                  </button>
                  {m.author.isGuest && <span className="rounded bg-amber-400/15 px-1 text-[9px] font-semibold text-amber-300">Guest</span>}
                  <Tip content={formatFullTime(m.createdAt)}><span className="text-[10px] text-muted/80">{formatTime(m.createdAt)}</span></Tip>
                </div>
                {hasText && <RichBody body={m.body} resolveEmote={resolveEmote} className="mt-0.5" />}
                {attachment && <MessageAttachment attachment={attachment} compact />}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div className="p-2.5 pt-1">
        <ChatComposer
          contextKind="room"
          serverId={serverId}
          placeholder={room ? `Message ${room.name}` : 'Pick a room first'}
          disabled={!room}
          variant="compact"
          popoverAlign="right"
          onSend={async (body, attachment) => {
            await sendMessage(body, attachment);
          }}
        />
      </div>
    </div>
  );
}
