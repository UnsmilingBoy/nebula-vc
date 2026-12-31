import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Music, X } from 'lucide-react';
import { useStore, RIGHT_PANEL_MIN_WIDTH, RIGHT_PANEL_MAX_WIDTH, RIGHT_PANEL_DEFAULT_WIDTH } from '@/store/useStore';
import { ChatPanel } from '@/components/room/ChatPanel';
import { WatchTab } from '@/components/watch/WatchTab';
import { Tip } from '@/components/ui/tooltip';
import { formatHotkey } from '@/services/hotkeys';
import { cn, appViewport, uiScale } from '@/lib/utils';

const LEFT_RAIL_WIDTH = 70;
const LEFT_PANEL_WIDTH = 284;
const MIN_CENTER_WIDTH = 300;

export function RightPanel() {
  const rightTab = useStore((s) => s.rightTab);
  const setRightTab = useStore((s) => s.setRightTab);
  const rooms = useStore((s) => s.rooms);
  const activeRoomId = useStore((s) => s.activeRoomId);
  const rightWidth = useStore((s) => s.rightWidth);
  const setRightWidth = useStore((s) => s.setRightWidth);
  const leftCollapsed = useStore((s) => s.leftCollapsed);
  const musicShortcut = useStore((s) => formatHotkey(s.hotkeys.toggleMusic));
  const activeZone = rooms.find((r) => r.id === activeRoomId);
  const zoneLabel = activeZone ? activeZone.name : 'current room';
  const close = () => useStore.setState({ rightOpen: false });

  const [resizing, setResizing] = useState(false);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  /** Never let the panel push the map / chat column below a usable width. */
  const maxAllowed = useCallback(() => {
    const { width: viewportWidth } = appViewport();
    const leftWidth = useStore.getState().leftCollapsed ? LEFT_RAIL_WIDTH : LEFT_PANEL_WIDTH;
    const fit = Math.floor(viewportWidth - leftWidth - MIN_CENTER_WIDTH);
    return Math.max(RIGHT_PANEL_MIN_WIDTH, Math.min(RIGHT_PANEL_MAX_WIDTH, fit));
  }, []);

  const clampWidth = useCallback((width: number) => {
    const max = maxAllowed();
    if (!Number.isFinite(width)) return Math.min(max, RIGHT_PANEL_DEFAULT_WIDTH);
    return Math.round(Math.max(RIGHT_PANEL_MIN_WIDTH, Math.min(max, width)));
  }, [maxAllowed]);

  // Keep the saved width valid when the window shrinks, the rail collapses or the scale changes.
  useEffect(() => {
    const enforce = () => {
      const next = clampWidth(useStore.getState().rightWidth);
      if (next !== useStore.getState().rightWidth) setRightWidth(next);
    };
    enforce();
    window.addEventListener('resize', enforce);
    return () => window.removeEventListener('resize', enforce);
  }, [clampWidth, setRightWidth, leftCollapsed]);

  useEffect(() => {
    if (!resizing) return;
    const prevSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    return () => {
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = prevCursor;
    };
  }, [resizing]);

  const onHandleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: rightWidth };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setPreviewWidth(rightWidth);
    setResizing(true);
  };

  const onHandleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    // Dragging left grows the panel. Pointer pixels are screen pixels; convert to app pixels.
    const delta = (d.startX - e.clientX) / uiScale();
    setPreviewWidth(clampWidth(d.startWidth + delta));
  };

  const endResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    setResizing(false);
    setPreviewWidth((w) => {
      if (w !== null) setRightWidth(clampWidth(w));
      return null;
    });
  };

  const onHandleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === 'ArrowLeft') { e.preventDefault(); setRightWidth(clampWidth(rightWidth + step)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setRightWidth(clampWidth(rightWidth - step)); }
    else if (e.key === 'Home') { e.preventDefault(); setRightWidth(clampWidth(RIGHT_PANEL_DEFAULT_WIDTH)); }
  };

  const shownWidth = previewWidth ?? rightWidth;

  return (
    <aside
      style={{ width: shownWidth }}
      className="glass relative z-20 flex h-full min-w-0 shrink-0 flex-col border-y-0 border-r-0"
      aria-label="Room tools panel"
      data-testid="right-panel"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side panel"
        aria-valuemin={RIGHT_PANEL_MIN_WIDTH}
        aria-valuemax={RIGHT_PANEL_MAX_WIDTH}
        aria-valuenow={Math.round(shownWidth)}
        tabIndex={0}
        onPointerDown={onHandleDown}
        onPointerMove={onHandleMove}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onDoubleClick={() => setRightWidth(clampWidth(RIGHT_PANEL_DEFAULT_WIDTH))}
        onKeyDown={onHandleKeyDown}
        title="Drag to resize · double-click to reset"
        className="group absolute inset-y-0 -left-1.5 z-30 w-3 cursor-col-resize touch-none select-none focus-visible:outline-none"
        data-testid="right-panel-resize-handle"
      >
        <span
          className={cn(
            'absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 rounded-full transition-colors',
            resizing ? 'bg-accent' : 'bg-transparent group-hover:bg-accent/50 group-focus-visible:bg-accent',
          )}
        />
      </div>

      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-white/[0.07] p-1.5" role="tablist" aria-label="Room tools">
        <Tip content={`Text chat for ${zoneLabel}`}>
          <button
            role="tab"
            aria-selected={rightTab === 'chat'}
            onClick={() => setRightTab('chat')}
            className={cn('flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors', rightTab === 'chat' ? 'bg-accent text-on-accent' : 'text-muted hover:bg-white/5 hover:text-ink')}
          >
            <MessageSquare className="h-3.5 w-3.5 shrink-0" /> Chat
          </button>
        </Tip>
        <Tip content={`Shared music queue for ${zoneLabel}`} shortcut={musicShortcut}>
          <button
            role="tab"
            aria-selected={rightTab === 'watch'}
            onClick={() => setRightTab('watch')}
            className={cn('flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors', rightTab === 'watch' ? 'bg-accent text-on-accent' : 'text-muted hover:bg-white/5 hover:text-ink')}
          >
            <Music className="h-3.5 w-3.5 shrink-0" /> Music
          </button>
        </Tip>
        <Tip content="Close panel">
          <button onClick={close} className="flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-white/5 hover:text-ink" aria-label="Close panel">
            <X className="h-4 w-4" />
          </button>
        </Tip>
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {rightTab === 'chat' ? <ChatPanel /> : <WatchTab />}
      </div>
    </aside>
  );
}
