import { useState } from 'react';
import { Server, ArrowRight } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { PlanetArt } from '@/components/space/PlanetArt';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export function ConnectionGate() {
  const connectionError = useStore((s) => s.connectionError);
  const booting = useStore((s) => s.booting);
  const connectToOrigin = useStore((s) => s.connectToOrigin);
  const switchToDemo = useStore((s) => s.switchToDemo);
  const [url, setUrl] = useState(() => {
    if (connectionError && connectionError.startsWith('http')) return connectionError;
    return localStorage.getItem('nebula.apiOrigin') || 'http://localhost:8080';
  });

  return (
    <div className="flex min-h-[100dvh] w-full items-center justify-center bg-bg p-4 text-ink">
      <div className="w-full max-w-[420px] rounded-panel border border-white/10 bg-surface p-7 shadow-float">
        <div className="mb-5 flex items-center gap-3">
          <PlanetArt name="Neptune" size={44} />
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Nebula</h1>
            <p className="text-xs text-muted">Server unreachable</p>
          </div>
        </div>

        <h2 className="text-base font-semibold">Could not connect to your server</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          Check that your server is running and reachable. Enter the API address of your self-hosted Nebula server below.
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
              placeholder="http://192.168.1.50:8080"
              className="font-mono text-xs"
            />
          </label>
          <Button type="submit" className="w-full" disabled={booting || !url.trim()}>
            {booting ? 'Connecting...' : 'Connect'} <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </form>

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
