import { MessageSquare, Music, X } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { ChatPanel } from '@/components/room/ChatPanel';
import { WatchTab } from '@/components/watch/WatchTab';
import { Tip } from '@/components/ui/tooltip';
import { formatHotkey } from '@/services/hotkeys';
import { cn } from '@/lib/utils';

export function RightPanel() {
  const rightTab = useStore((s) => s.rightTab);
  const setRightTab = useStore((s) => s.setRightTab);
  const rooms = useStore((s) => s.rooms);
  const activeRoomId = useStore((s) => s.activeRoomId);
  const musicShortcut = useStore((s) => formatHotkey(s.hotkeys.toggleMusic));
  const activeZone = rooms.find((r) => r.id === activeRoomId);
  const zoneLabel = activeZone ? activeZone.name : 'current room';
  const close = () => useStore.setState({ rightOpen: false });

  return (
    <aside className={cn('glass flex h-full shrink-0 flex-col border-y-0 border-r-0 z-20 transition-all duration-200', rightTab === 'watch' ? 'w-[296px]' : 'w-[250px]')} aria-label="Room tools panel">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-white/[0.07] p-1.5" role="tablist" aria-label="Room tools">
        <Tip content={`Text chat for ${zoneLabel}`}>
          <button
            role="tab"
            aria-selected={rightTab === 'chat'}
            onClick={() => setRightTab('chat')}
            className={cn('flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors', rightTab === 'chat' ? 'bg-accent text-on-accent' : 'text-muted hover:bg-white/5 hover:text-ink')}
          >
            <MessageSquare className="h-3.5 w-3.5" /> Chat
          </button>
        </Tip>
        <Tip content={`Shared music queue for ${zoneLabel}`} shortcut={musicShortcut}>
          <button
            role="tab"
            aria-selected={rightTab === 'watch'}
            onClick={() => setRightTab('watch')}
            className={cn('flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors', rightTab === 'watch' ? 'bg-accent text-on-accent' : 'text-muted hover:bg-white/5 hover:text-ink')}
          >
            <Music className="h-3.5 w-3.5" /> Music
          </button>
        </Tip>
        <Tip content="Close panel">
          <button onClick={close} className="flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-white/5 hover:text-ink" aria-label="Close panel">
            <X className="h-4 w-4" />
          </button>
        </Tip>
      </div>
      <div className="min-h-0 flex-1">
        {rightTab === 'chat' ? <ChatPanel /> : <WatchTab />}
      </div>
    </aside>
  );
}
