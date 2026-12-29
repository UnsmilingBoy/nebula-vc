import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useStore } from '@/store/useStore';
import { RoomList } from '@/components/room/RoomList';
import { SolarMap } from '@/components/room/SolarMap';
import { DMView } from '@/components/room/DMView';
import { RightPanel } from '@/components/layout/RightPanel';
import { VoiceDock } from '@/components/room/VoiceDock';
import { AuthModal } from '@/components/modals/AuthModal';
import { ServerHubModal } from '@/components/modals/ServerHubModal';
import { ProfileModal, SettingsModal } from '@/components/modals/ProfileModal';
import { RoomModal, MembersModal, StartDMModal } from '@/components/modals/RoomModals';
import { getClient } from '@/services/runtime';
import { ConnectionGate } from '@/components/ConnectionGate';

export default function App() {
  const booting = useStore((s) => s.booting);
  const connectionError = useStore((s) => s.connectionError);
  const viewMode = useStore((s) => s.viewMode);
  const rightOpen = useStore((s) => s.rightOpen);
  const reduceEffects = useStore((s) => s.reduceEffects);
  const boot = useStore((s) => s.boot);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-effects', useStore.getState().reduceEffects);
    void boot();
  }, [boot]);

  useEffect(() => {
    if (booting) return;
    const timer = window.setInterval(() => {
      if (!useStore.getState().user?.isGuest) {
        getClient().listDMs().then((dms) => useStore.setState({ dms })).catch(() => {});
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [booting]);

  if (booting) {
    return (
      <>
      <div className="flex min-h-[100dvh] w-screen flex-col items-center justify-center bg-bg text-ink">
        <div className="relative mb-5 flex h-20 w-20 items-center justify-center rounded-full border-2 border-accent/60 shadow-glow">
          <span className="text-xl font-black tracking-tighter text-accent">N</span>
          <div className="absolute -inset-3 rounded-full border border-accent/20 animate-spin" style={{ animationDuration: '5s' }} />
        </div>
        <h1 className="text-lg font-bold tracking-tight">Nebula</h1>
        <p className="mt-1.5 text-xs text-muted">Connecting to your server...</p>
      </div>
      <ToastHost />
      </>
    );
  }

  if (connectionError) return (<><ConnectionGate /><ToastHost /></>);

  return (
    <div className="relative flex h-[100dvh] w-screen overflow-hidden bg-bg/10 text-ink">
      <RoomList searchInputRef={searchInputRef} />

      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {viewMode === 'dm' ? <DMView /> : <SolarMap />}
        <VoiceDock />
      </div>

      {viewMode === 'map' && rightOpen && <RightPanel />}


      <AuthModal />
      <ServerHubModal />
      <ProfileModal />
      <SettingsModal />
      <RoomModal />
      <MembersModal />
      <StartDMModal />

      <ToastHost />
    </div>
  );
}

function ToastHost() {
  const toast = useStore((s) => s.toast);
  const reduceEffects = useStore((s) => s.reduceEffects);
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          initial={{ opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.96 }}
          transition={{ duration: reduceEffects ? 0 : 0.2 }}
          role="status"
          aria-live="polite"
          className={`fixed bottom-24 left-1/2 z-[80] flex max-w-[min(520px,90vw)] -translate-x-1/2 items-center gap-2 rounded-panel border px-4 py-2.5 text-xs shadow-float backdrop-blur-xl ${
            toast.tone === 'error' ? 'border-danger/35 bg-danger/20 text-ink' : toast.tone === 'success' ? 'border-accent/40 bg-accent/15 text-ink' : 'border-white/[0.07] bg-surface/95 text-ink'
          }`}
        >
          <span className="leading-relaxed">{toast.message}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
