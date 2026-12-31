import { useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { DEFAULT_SERVER_ORIGIN } from '@/services/http-client';
import { PlanetArt } from '@/components/space/PlanetArt';
import { Button } from '@/components/ui/button';

export function ConnectionGate() {
  const booting = useStore((s) => s.booting);
  const connectToOrigin = useStore((s) => s.connectToOrigin);
  const switchToDemo = useStore((s) => s.switchToDemo);
  const [retrying, setRetrying] = useState(false);

  const host = DEFAULT_SERVER_ORIGIN.replace(/^https?:\/\//, '');

  return (
    <div className="flex h-full min-h-0 flex-1 w-full items-center justify-center bg-bg p-4 text-ink">
      <div className="w-full max-w-[400px] rounded-panel border border-white/[0.07] bg-surface p-7 shadow-float text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center">
          <img src="/appicon.png" alt="Nebula" className="h-16 w-16 rounded-2xl shadow-glow" />
        </div>
        <h1 className="text-lg font-semibold tracking-tight">Nebula</h1>
        <p className="mt-1 text-xs text-muted">Server: <span className="font-mono text-ink">{host}</span></p>

        <div className="mt-5 rounded-control border border-white/[0.07] bg-bg/50 p-3 text-xs text-muted">
          {booting || retrying ? (
            <span className="inline-flex items-center gap-2 text-ink"><Loader2 className="h-3.5 w-3.5 animate-spin text-accent" /> Connecting to {host}...</span>
          ) : (
            <p>Could not reach {host}. Check your internet connection, then try again.</p>
          )}
        </div>

        <Button
          type="button"
          className="mt-4 w-full"
          disabled={booting || retrying}
          onClick={() => {
            setRetrying(true);
            void connectToOrigin().finally(() => setRetrying(false));
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" /> Try again
        </Button>

        <button
          type="button"
          onClick={() => void switchToDemo(false)}
          title="Explore with simulated rooms and people stored only on this device"
          className="mt-3 text-xs text-muted hover:text-accent"
        >
          Try demo mode
        </button>
      </div>
    </div>
  );
}
