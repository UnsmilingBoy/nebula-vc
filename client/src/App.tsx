import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useStore } from '@/store/useStore';
import { RoomList } from '@/components/room/RoomList';
import { SolarMap } from '@/components/room/SolarMap';
import { DMView } from '@/components/room/DMView';
import { RightPanel } from '@/components/layout/RightPanel';
import { TitleBar } from '@/components/layout/TitleBar';
import { VoiceDock } from '@/components/room/VoiceDock';
import { VideoStage } from '@/components/room/VideoStage';
import { ScreenShareModal } from '@/components/room/ScreenShareModal';
import { AuthModal } from '@/components/modals/AuthModal';
import { ServerHubModal } from '@/components/modals/ServerHubModal';
import { ProfileModal } from '@/components/modals/ProfileModal';
import { SettingsModal } from '@/components/settings/SettingsModal';
import { ServerSettingsModal } from '@/components/settings/ServerSettingsModal';
import { RoomModal, MembersModal, StartDMModal } from '@/components/modals/RoomModals';
import { PersistentPlayer, resumeMusicAudio } from '@/components/music/PersistentPlayer';
import { NowPlayingWidget } from '@/components/music/NowPlayingWidget';
import { UserContextMenuHost } from '@/components/user/UserContextMenu';
import { ChatLightbox } from '@/components/chat/ChatLightbox';
import { getClient } from '@/services/runtime';
import { ConnectionGate } from '@/components/ConnectionGate';

function isTypingTarget() {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
    || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);
}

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

  // Global voice & music hotkeys (guarded against typing and open dialogs/settings pages).
  useEffect(() => {
    if (booting) return;
    const blocked = () =>
      isTypingTarget()
      || Boolean(document.querySelector('[role="dialog"][data-state="open"]'))
      || useStore.getState().openModal.settings
      || useStore.getState().openModal.serverSettings;

    const down = (e: KeyboardEvent) => {
      if (blocked() || e.ctrlKey || e.metaKey || e.altKey) return;
      const st = useStore.getState();
      const hk = st.hotkeys;
      if (e.code === hk.mute && !e.repeat) {
        e.preventDefault();
        void st.setMuted(!st.muted);
      } else if (e.code === hk.deafen && !e.repeat) {
        e.preventDefault();
        void st.setDeafened(!st.deafened);
      } else if (e.code === hk.pushToTalk && !e.repeat && st.pushToTalk) {
        e.preventDefault();
        st.setHoldingTalk(true);
      } else if (e.code === hk.musicPlayPause && !e.repeat && st.activeRoomId) {
        const playing = st.botByRoom[st.activeRoomId]?.isPlaying;
        if (st.botByRoom[st.activeRoomId]?.currentItem) {
          e.preventDefault();
          // keydown is a user gesture — unlock the <audio> element before toggling.
          if (!playing) void resumeMusicAudio();
          void st.controlMusic(playing ? 'pause' : 'play');
        }
      } else if (e.code === hk.toggleMusic && !e.repeat) {
        e.preventDefault();
        if (st.viewMode === 'map' && st.rightOpen && st.rightTab === 'watch') {
          useStore.setState({ rightOpen: false });
        } else {
          st.openMusicPanel();
        }
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === useStore.getState().hotkeys.pushToTalk && useStore.getState().holdingTalk) {
        useStore.getState().setHoldingTalk(false);
      }
    };
    const blur = () => {
      if (useStore.getState().holdingTalk) useStore.getState().setHoldingTalk(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [booting]);

  useEffect(() => {
    if (booting) return;
    const timer = window.setInterval(() => {
      if (!useStore.getState().user?.isGuest) {
        getClient().listDMs().then((dms) => useStore.setState({ dms })).catch(() => {});
        getClient().listFriends().then((friends) => useStore.setState({ friends })).catch(() => {});
      }
    }, 30_000);
    const roomsTimer = window.setInterval(() => {
      if (useStore.getState().activeServerId) void useStore.getState().refreshRooms();
    }, 8_000);
    return () => { clearInterval(timer); clearInterval(roomsTimer); };
  }, [booting]);

  if (booting) {
    return (
      <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-bg text-ink">
        <TitleBar />
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
          <div className="relative mb-5 flex h-24 w-24 items-center justify-center">
            <img src="/appicon.png" alt="Nebula" className="h-20 w-20 rounded-2xl shadow-[0_0_40px_rgba(58,154,108,0.28)]" />
            <div className="absolute -inset-1 rounded-full border border-accent/25 border-t-accent animate-spin" style={{ animationDuration: '3.5s' }} />
          </div>
          <h1 className="text-lg font-bold tracking-tight">Nebula</h1>
          <p className="mt-1.5 text-xs text-muted">Connecting to your space...</p>
        </div>
        <ToastHost />
      </div>
    );
  }

  if (connectionError) {
    return (
      <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-bg text-ink">
        <TitleBar />
        <ConnectionGate />
        <ToastHost />
      </div>
    );
  }

  return (
    <div className="relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-bg/10 text-ink">
      <TitleBar />
      <PersistentPlayer />
      <NowPlayingWidget />

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <RoomList searchInputRef={searchInputRef} />

        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="relative min-h-0 flex-1">
            {viewMode === 'dm' ? <DMView /> : <SolarMap />}
            <VideoStage />
          </div>
          <VoiceDock />
        </div>

        {viewMode === 'map' && rightOpen && <RightPanel />}
      </div>

      <AuthModal />
      <ServerHubModal />
      <ProfileModal />
      <SettingsModal />
      <ServerSettingsModal />
      <RoomModal />
      <MembersModal />
      <StartDMModal />

      <UserContextMenuHost />
      <ChatLightbox />
      <ScreenShareModal />
      <ToastHost />
    </div>
  );
}

function ToastHost() {
  const toast = useStore((s) => s.toast);
  const reduceEffects = useStore((s) => s.reduceEffects);
  const stageOpen = useStore((s) => s.stageOpen);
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
          className={`fixed z-[120] flex max-w-[min(520px,90vw)] items-center gap-2 rounded-panel border px-4 py-2.5 text-xs shadow-float backdrop-blur-xl ${stageOpen ? 'right-4 top-16' : 'bottom-24 left-1/2 -translate-x-1/2'} ${
            toast.tone === 'error' ? 'border-danger/35 bg-danger/20 text-ink' : toast.tone === 'success' ? 'border-accent/40 bg-accent/15 text-ink' : 'border-white/[0.07] bg-surface/95 text-ink'
          }`}
        >
          <span className="leading-relaxed">{toast.message}</span>
          {toast.actionLabel && toast.actionUserId && (
            <button
              onClick={() => {
                void useStore.getState().watchStream(toast.actionUserId!, toast.actionRoomId);
                useStore.setState({ toast: null });
              }}
              className="ml-1 shrink-0 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-on-accent hover:bg-accent/90"
              data-testid="toast-watch-stream-button"
            >
              {toast.actionLabel}
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
