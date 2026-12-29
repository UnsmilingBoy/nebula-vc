import { useState } from 'react';
import { Server, ArrowRight } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { PlanetArt } from '@/components/space/PlanetArt';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export function ConnectionGate() {
  const connectionError = useStore((s) => s.connectionError);
  const booting = useStore((s) => s.booting);
  const toast = useStore((s) => s.toast);
  const connectToOrigin = useStore((s) => s.connectToOrigin);
  const switchToDemo = useStore((s) => s.switchToDemo);
  const [url, setUrl] = useState(() => {
    const saved = localStorage.getItem('nebula.apiOrigin');
    if (saved && !saved.includes('wails.localhost')) return saved;
    if (connectionError && connectionError.startsWith('http') && !connectionError.includes('wails.localhost')) return connectionError;
    return '';
  });

  const lastError = toast?.tone === 'error' ? toast.message : null;

  return (
    <div className="flex min-h-[100dvh] w-full items-center justify-center bg-bg p-4 text-ink">
      <div className="w-full max-w-[440px] rounded-panel border border-white/10 bg-surface p-7 shadow-float">
        <div className="mb-5 flex items-center gap-3">
          <PlanetArt name="Neptune" size={44} />
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Nebula</h1>
            <p className="text-xs text-muted">Connect to your server</p>
          </div>
        </div>

        <h2 className="text-base font-semibold">Connect to a Nebula server</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          Enter your server&apos;s public domain address. With the Caddy Docker setup, use your HTTPS domain (port 443), not port 8080.
        </p>

        <form
          onSubmit={(e) => { e.preventDefault(); void connectToOrigin(url.trim()); }}
          className="mt-5 space-y-3"
        >
          <label className="block">
            <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink"><Server className="h-3.5 w-3.5 text-accent" /> Server address</span>
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://nebula.yourdomain.com"
              className="font-mono text-xs"
              autoFocus
            />
          </label>

          {lastError && (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger">{lastError}</p>
          )}

          <Button type="submit" className="w-full" disabled={booting || !url.trim()}>
            {booting ? 'Connecting...' : 'Connect'} <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </form>

        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          Use the domain that serves the website (e.g. <code className="text-ink">https://nebula.example.com</code>). Do not use the <code className="text-ink">rtc.</code> voice subdomain or <code className="text-ink">127.0.0.1</code> on a remote server.
        </p>

        <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-4 text-xs text-muted">
          <span>Just looking around?</span>
          <button onClick={() => void switchToDemo(false)} className="font-medium text-accent hover:underline">
            Open demo mode
          </button>
        </div>
      </div>
    </div>
  );
}
