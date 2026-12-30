import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Phone, Video, Send, Plus, Lock, Sparkles, Users } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { openUserMenuAt } from '@/components/user/UserContextMenu';
import { formatTime } from '@/lib/utils';

const EMPTY_DM_MESSAGES: import('@/types/models').Message[] = [];

export function DMView() {
  const dms = useStore((s) => s.dms);
  const activeDMId = useStore((s) => s.activeDMId);
  const selectDM = useStore((s) => s.selectDM);
  const messages = useStore((s) => s.messages[`dm:${activeDMId}`] || EMPTY_DM_MESSAGES);
  const sendMessage = useStore((s) => s.sendMessage);
  const openDMCall = useStore((s) => s.openDMCall);
  const setModal = useStore((s) => s.setModal);
  const user = useStore((s) => s.user);
  const viewMode = useStore((s) => s.viewMode);
  const [text, setText] = useState('');
  const showToast = useStore((s) => s.showToast);
  const bottomRef = useRef<HTMLDivElement>(null);

  const thread = dms.find((t) => t.id === activeDMId);
  const others = thread?.participants.filter((p) => p.id !== user?.id) || [];
  const title = thread?.isGroup ? thread.title || 'Group conversation' : others[0]?.displayName || 'Direct message';

  useEffect(() => { bottomRef.current?.scrollIntoView(); }, [messages.length, activeDMId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      await sendMessage(text);
      setText('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Message not sent.', 'error');
    }
  };

  return (
    <main className="flex h-full min-w-0 flex-1 bg-bg/30">
      {/* Thread list */}
      <section className="flex w-56 shrink-0 flex-col border-r border-white/[0.07] bg-surface/50">
        <div className="flex h-14 items-center justify-between border-b border-white/[0.07] px-3">
          <button onClick={() => useStore.setState({ viewMode: 'map' })} className="flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink">
            <ArrowLeft className="h-3.5 w-3.5" /> Orbit map
          </button>
          <button onClick={() => setModal('startDM', true)} className="flex h-9 w-9 items-center justify-center rounded-lg text-accent hover:bg-accent/10" aria-label="New direct message" title="New message">
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          <p className="flex items-center gap-1 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted"><Lock className="h-2.5 w-2.5" /> Private messages</p>
          {dms.map((t) => {
            const othersT = t.participants.filter((p) => p.id !== user?.id);
            const label = t.isGroup ? t.title || 'Group' : othersT[0]?.displayName || 'Direct chat';
            return (
              <button
                key={t.id}
                onClick={() => void selectDM(t.id)}
                className={`flex w-full items-center gap-2.5 rounded-control p-2 text-left ${t.id === activeDMId && viewMode === 'dm' ? 'bg-accent/12 border border-accent/30' : 'border border-transparent hover:bg-white/[0.04]'}`}
              >
                <Avatar name={label} accentColor={othersT[0]?.accentColor || '#7DD3FC'} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-ink">{label}</p>
                  <p className="truncate text-[10px] text-muted">{t.lastMessage?.body || 'Start a private conversation'}</p>
                </div>
              </button>
            );
          })}
          {!dms.length && <p className="px-2 py-3 text-xs text-muted">No private threads yet.</p>}
        </div>
      </section>

      {/* Active conversation */}
      <section className="flex min-w-0 flex-1 flex-col">
        {thread && viewMode === 'dm' ? (
          <>
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.07] px-4">
              <div className="flex items-center gap-3 min-w-0">
                <div onContextMenu={(e) => { e.preventDefault(); if (others[0]) openUserMenuAt(e.clientX, e.clientY, { userId: others[0].id, username: others[0].username, displayName: others[0].displayName, avatarUrl: others[0].avatarUrl, accentColor: others[0].accentColor }); }} className="cursor-pointer" title="Right-click for user options">
                  <Avatar name={title} avatarUrl={others[0]?.avatarUrl} accentColor={others[0]?.accentColor} size="md" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-ink">{title}</h2>
                  <p className="truncate text-xs text-muted">{others.map((o) => `@${o.username}`).join(' · ') || 'Private call thread'}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => void openDMCall(thread.id, false)}>
                  <Phone className="h-3.5 w-3.5" /> Voice call
                </Button>
                <Button variant="default" size="sm" onClick={() => void openDMCall(thread.id, true)}>
                  <Video className="h-3.5 w-3.5" /> Video call
                </Button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="rounded-panel border border-white/[0.07] bg-white/[0.03] p-4">
                <div className="flex items-center gap-3">
                  {others.slice(0, 3).map((o) => <Avatar key={o.id} name={o.displayName} avatarUrl={o.avatarUrl} accentColor={o.accentColor} size="md" />)}
                  <div>
                    <p className="text-sm font-semibold text-ink">You and {title}</p>
                    <p className="text-xs text-muted">Only people in this thread can read messages and join calls.</p>
                  </div>
                </div>
              </div>
              {messages.map((m) => (
                <div key={m.id} className={`flex gap-2.5 ${m.author.id === user?.id ? 'flex-row-reverse' : ''}`}>
                  <div onContextMenu={(e) => { e.preventDefault(); openUserMenuAt(e.clientX, e.clientY, { userId: m.author.id, username: m.author.username, displayName: m.author.displayName, avatarUrl: m.author.avatarUrl, accentColor: m.author.accentColor, isGuest: m.author.isGuest }); }} className="cursor-context-menu">
                    <Avatar name={m.author.displayName} avatarUrl={m.author.avatarUrl} accentColor={m.author.accentColor} size="sm" isGuest={m.author.isGuest} />
                  </div>
                  <div className={`max-w-[70%] rounded-2xl px-3.5 py-2 ${m.author.id === user?.id ? 'bg-accent/15 border border-accent/25' : 'bg-raised border border-white/[0.07]'}`}>
                    <div className="flex items-center justify-between gap-3 text-[10px] text-muted">
                      <span>{m.author.displayName}</span><span>{formatTime(m.createdAt)}</span>
                    </div>
                    <p className="mt-1 break-words text-xs leading-relaxed text-ink">{m.body}</p>
                  </div>
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
            <form onSubmit={submit} className="border-t border-white/[0.07] p-3">
              <div className="flex items-center gap-2 rounded-control border border-border bg-bg px-3 focus-within:border-accent/50">
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Message ${title}…`} className="h-11 flex-1 bg-transparent text-sm text-ink placeholder:text-muted/60 focus:outline-none" />
                <button type="submit" disabled={!text.trim()} className="flex h-11 w-10 items-center justify-center text-accent disabled:opacity-30" aria-label="Send"><Send className="h-4 w-4" /></button>
              </div>
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-accent/10 text-accent"><Sparkles className="h-7 w-7" /></div>
            <h2 className="text-lg font-semibold text-ink">Private messages</h2>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-muted">Chat or call one person or a small group outside public servers.</p>
            <Button className="mt-4" onClick={() => setModal('startDM', true)}><Users className="h-4 w-4" /> New message</Button>
          </div>
        )}
      </section>
    </main>
  );
}
