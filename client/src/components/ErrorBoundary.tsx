import React from 'react';

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(err: Error) { console.error('Nebula UI caught error:', err); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-bg p-8 text-center text-ink">
        <h2 className="text-lg font-semibold text-accent">Something glitched in the solar system</h2>
        <p className="mt-2 max-w-md text-xs text-muted">Your session and voice connection state are safe on the server. Reload the view to recover.</p>
        <button onClick={() => window.location.reload()} className="mt-4 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-on-accent">Reload Nebula</button>
      </div>
    );
  }
}
