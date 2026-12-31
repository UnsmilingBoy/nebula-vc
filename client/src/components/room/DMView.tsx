import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, Phone, Video, Plus, Lock, MessageCircle, Users } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { openUserMenuAt } from '@/components/user/UserContextMenu';
import { fileUrl, formatFullTime, formatTime } from '@/lib/utils';
import { attachmentOf, buildEmoteLookup } from '@/lib/chat-text';
import { ChatComposer } from '@/components/chat/ChatComposer';
import { MessageAttachment } from '@/components/chat/MessageAttachment';
import { RichBody } from '@/components/chat/RichBody';

const EMPTY_DM_MESSAGES: import('@/types/models').Message[] = [];

export function DMView() {
  const dms = useStore((s) => s.dms);
  const activeDMId = useStore((s) => s.activeDMId);
  const messages = useStore((s) => s.messages[`dm:${activeDMId}`] || EMPTY_DM_MESSAGES);
  const sendMessage = useStore((s) => s.sendMessage);
  const openDMCall = useStore((s) => s.openDMCall);
  const setModal = useStore((s) => s.setModal);
  const user = useStore((s) => s.user);
  const servers = useStore((s) => s.servers);
  const emotesByServer = useStore((s) => s.emotesByServer);
  const loadServerEmotes = useStore((s) => s.loadServerEmotes);
  const apiOrigin = useStore((s) => s.apiOrigin);
  const bottomRef = useRef<HTMLDivElement>(null);

  const thread = dms.find((t) => t.id === activeDMId);
  const others = thread?.participants.filter((p) => p.id !== user?.id) || [];
  const title = thread?.isGroup ? thread.title || 'Group conversation' : others[0]?.displayName || 'Direct message';

  const resolveEmote = useMemo(() => {
    const seen = new Set<string>();
    const list: { name: string; url: string }[] = [];
    for (const srv of servers) {
      for (const e of emotesByServer[srv.id] || []) {
        const key = e.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ name: e.name, url: fileUrl(e.url, apiOrigin) });
      }
    }
    return buildEmoteLookup(list);
  }, [servers, emotesByServer, apiOrigin]);

  useEffect(() => { bottomRef.current?.scrollIntoView(); }, [messages.length, activeDMId]);
  useEffect(() => {
    for (const srv of servers) void loadServerEmotes(srv.id);
  }, [servers, loadServerEmotes]);

  return (
    <main className="flex h-full min-w-0 flex-1 flex-col bg-bg/30">
      {thread ? (
        <>
          <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.07] px-4">
            <div className="flex min-w-0 items-center gap-3">
              <Tip content="Back to map">
                <button
                  onClick={() => useStore.setState({ viewMode: 'map' })}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-white/5 hover:text-ink"
                  aria-label="Back to map"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
              </Tip>
              <Tip content="Right-click for user options">
                <div onContextMenu={(e) => { e.preventDefault(); if (others[0]) openUserMenuAt(e.clientX, e.clientY, { userId: others[0].id, username: others[0].username, displayName: others[0].displayName, avatarUrl: others[0].avatarUrl, accentColor: others[0].accentColor }); }} className="hidden shrink-0 cursor-pointer sm:block">
                  <Avatar name={title} avatarUrl={others[0]?.avatarUrl} accentColor={others[0]?.accentColor} size="md" />
                </div>
              </Tip>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="truncate text-base font-semibold text-ink">{title}</h2>
                  <Tip content="Only people in this thread can read messages and join calls.">
                    <Lock className="h-3 w-3 shrink-0 text-muted" aria-label="Private thread" />
                  </Tip>
                </div>
                <p className="truncate text-xs text-muted">
                  {thread.isGroup ? `${others.length + 1} people` : others[0] ? `@${others[0].username}` : 'Direct message'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Tip content="Start a voice call in this thread">
                <Button variant="secondary" size="sm" onClick={() => void openDMCall(thread.id, false)}>
                  <Phone className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Voice</span>
                </Button>
              </Tip>
              <Tip content="Start a video call in this thread">
                <Button variant="default" size="sm" onClick={() => void openDMCall(thread.id, true)}>
                  <Video className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Video</span>
                </Button>
              </Tip>
            </div>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {!messages.length && (
              <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center text-muted">
                <MessageCircle className="mb-2 h-7 w-7 text-accent/50" />
                <p className="text-xs font-medium text-ink">No messages yet</p>
                <p className="mt-1 text-[11px]">Say hello, send a sticker or start a voice call.</p>
              </div>
            )}
            {messages.map((m) => {
              const mine = m.author.id === user?.id;
              const attachment = attachmentOf(m);
              const hasText = Boolean(m.body && m.body.trim());
              return (
                <div key={m.id} className={`flex gap-2.5 ${mine ? 'flex-row-reverse' : ''}`} data-testid="dm-message">
                  <div onContextMenu={(e) => { e.preventDefault(); openUserMenuAt(e.clientX, e.clientY, { userId: m.author.id, username: m.author.username, displayName: m.author.displayName, avatarUrl: m.author.avatarUrl, accentColor: m.author.accentColor, isGuest: m.author.isGuest }); }} className="cursor-context-menu self-start">
                    <Avatar name={m.author.displayName} avatarUrl={m.author.avatarUrl} accentColor={m.author.accentColor} size="sm" isGuest={m.author.isGuest} />
                  </div>
                  <div className={`flex min-w-0 max-w-[75%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <div className="flex items-center gap-2 text-[10px] text-muted">
                      <span>{m.author.displayName}</span>
                      <Tip content={formatFullTime(m.createdAt)}><span>{formatTime(m.createdAt)}</span></Tip>
                    </div>
                    {hasText && (
                      <div className={`mt-1 max-w-full rounded-2xl px-3.5 py-2 ${mine ? 'border border-accent/25 bg-accent/15' : 'border border-white/[0.07] bg-raised'}`}>
                        <RichBody body={m.body} resolveEmote={resolveEmote} className="text-ink" />
                      </div>
                    )}
                    {attachment && <MessageAttachment attachment={attachment} className={hasText ? '' : 'mt-0.5'} />}
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
          <div className="border-t border-white/[0.07] p-3">
            <ChatComposer
              contextKind="dm"
              placeholder={`Message ${title}…`}
              variant="comfortable"
              onSend={async (body, attachment) => {
                await sendMessage(body, attachment);
              }}
            />
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-accent/10 text-accent"><MessageCircle className="h-7 w-7" /></div>
          <h2 className="text-lg font-semibold text-ink">Direct messages</h2>
          <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-muted">Pick a conversation on the left or start a new one.</p>
          <Button className="mt-4" onClick={() => setModal('startDM', true)}><Users className="h-4 w-4" /> New message</Button>
          <button onClick={() => useStore.setState({ viewMode: 'map' })} className="mt-3 text-xs text-muted hover:text-accent">Back to map</button>
        </div>
      )}
    </main>
  );
}
