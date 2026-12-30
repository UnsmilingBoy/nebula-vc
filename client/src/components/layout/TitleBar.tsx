import { useEffect, useState } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';
import { isWails } from '@/services/http-client';
import { useStore } from '@/store/useStore';

function callApp(method: string) {
  const fn = (window as any).go?.main?.App?.[method];
  if (typeof fn === 'function') return fn();
  const rtMap: Record<string, string> = {
    MinimizeWindow: 'WindowMinimise',
    ToggleMaximizeWindow: 'WindowToggleMaximise',
    CloseWindow: 'WindowHide',
  };
  const rtName = rtMap[method];
  if (rtName && (window as any).runtime?.[rtName]) return (window as any).runtime[rtName]();
}

export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  const viewMode = useStore((s) => s.viewMode);
  const activeServer = useStore((s) => s.servers.find((sv) => sv.id === s.activeServerId));

  useEffect(() => {
    if (!isWails()) return;
    let alive = true;
    const check = async () => {
      try {
        const fn = (window as any).go?.main?.App?.IsWindowMaximized;
        if (typeof fn === 'function') {
          const m = await fn();
          if (alive) setMaximized(Boolean(m));
        } else if ((window as any).runtime?.WindowIsMaximised) {
          const m = await (window as any).runtime.WindowIsMaximised();
          if (alive) setMaximized(Boolean(m));
        }
      } catch { /* ignore */ }
    };
    void check();
    const id = window.setInterval(check, 1000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  if (!isWails()) return null;

  const onClose = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      void callApp('QuitWindow');
    } else {
      void callApp('CloseWindow');
    }
  };

  return (
    <div
      className="wails-drag relative z-50 flex h-9 shrink-0 select-none items-center justify-between border-b border-white/[0.05] bg-[#0C0D0C] pl-3 pr-0 text-ink"
      style={{ height: 36 }}
      data-testid="app-titlebar"
    >
      <div className="pointer-events-none flex min-w-0 items-center gap-2.5">
        <img src="/appicon.png" alt="" className="h-5 w-5 rounded-md object-cover" />
        <span className="text-xs font-semibold tracking-wide text-ink/90">Nebula</span>
        <span className="text-[11px] text-muted/60">/</span>
        <span className="truncate text-[11px] text-muted/80">
          {viewMode === 'dm' ? 'Direct messages' : activeServer ? activeServer.name : 'Space'}
        </span>
      </div>

      <div className="wails-no-drag flex h-full items-center">
        <button
          onClick={() => void callApp('MinimizeWindow')}
          className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-white/[0.06] hover:text-ink"
          title="Minimize" aria-label="Minimize window" data-testid="titlebar-minimize"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => { void callApp('ToggleMaximizeWindow'); window.setTimeout(() => { const f = (window as any).go?.main?.App?.IsWindowMaximized; if (f) void f().then((v: boolean) => setMaximized(Boolean(v))); }, 180); }}
          className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-white/[0.06] hover:text-ink"
          title={maximized ? 'Restore down' : 'Maximize'} aria-label={maximized ? 'Restore window' : 'Maximize window'} data-testid="titlebar-maximize"
        >
          {maximized ? <Copy className="h-3 w-3 -scale-x-100" /> : <Square className="h-3 w-3" />}
        </button>
        <button
          onClick={onClose}
          className="group flex h-full w-12 items-center justify-center text-muted transition-colors hover:bg-[#E5484D] hover:text-white"
          title="Hide to tray (Shift+click to quit completely)" aria-label="Close window to tray" data-testid="titlebar-close"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
