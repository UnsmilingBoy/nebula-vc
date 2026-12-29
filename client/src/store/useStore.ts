import { create } from 'zustand';
import type {
  BotState, DMThread, Message, Participant, PresencePatch, Room, Server, ServerMember, SessionInfo, User,
} from '@/types/models';
import { getClient, getLiveClient, useDemoMode, useLiveMode } from '@/services/runtime';
import { ApiError, DEFAULT_SERVER_ORIGIN, HttpNebulaClient, isWails } from '@/services/http-client';
import { DEFAULT_HOTKEYS, isHotkeyConflict, loadHotkeys, saveHotkeys, type HotkeyMap } from '@/services/hotkeys';
import type { LiveKitSession } from '@/services/livekit-session';
import { normalizeZoneMeta, shouldHearZone, type ZoneMeta } from '@/services/hearing';
import type { RemoteParticipant } from 'livekit-client';
import type { RealtimeConnection } from '@/services/types';

let rt: RealtimeConnection | null = null;
let lk: LiveKitSession | null = null;
let lkPlanetId: string | null = null;
let presenceTimer: number | null = null;
let toastTimer: number | null = null;

export function getLiveKit(): LiveKitSession | null {
  return lk;
}

export type ModalName = 'auth' | 'serverHub' | 'room' | 'profile' | 'settings' | 'startDM' | 'members';

interface StoreState {
  mode: 'live' | 'demo';
  booting: boolean;
  connectionStatus: 'online' | 'connecting' | 'offline' | 'demo';
  apiOrigin: string;
  user: User | null;
  session: SessionInfo | null;

  servers: Server[];
  activeServerId: string | null;
  rooms: Room[];
  activeRoomId: string | null;
  hoveredRoomId: string | null;
  mapFocusMode: 'fit' | 'room';

  viewMode: 'map' | 'dm';
  activeDMId: string | null;
  dms: DMThread[];
  messages: Record<string, Message[]>;
  botByRoom: Record<string, BotState>;
  members: ServerMember[];

  leftCollapsed: boolean;
  rightOpen: boolean;
  rightTab: 'chat' | 'watch';
  reduceEffects: boolean;
  volume: number;
  watchVolume: number;
  watchMuted: boolean;
  connectionError: string | null;
  messagesLoading: boolean;
  pingMs: number | null;

  muted: boolean;
  deafened: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  pushToTalk: boolean;
  hotkeys: HotkeyMap;
  holdingTalk: boolean;
  speakingSelf: boolean;
  edgeOverhearing: boolean;
  selfOffset: { x: number; y: number };
  liveKitConnected: boolean;
  mediaError: string | null;
  stageOpen: boolean;
  videoStageWanted: boolean;

  openModal: Record<ModalName, boolean>;
  profileUser: User | null;
  serverHubTab: 'discover' | 'create' | 'join';
  serverHubInvite: string;
  toast: { id: string; message: string; tone: 'info' | 'error' | 'success' } | null;

  boot: () => Promise<void>;
  connectToOrigin: (origin?: string) => Promise<void>;
  showToast: (message: string, tone?: 'info' | 'error' | 'success') => void;
  setModal: (name: ModalName, open: boolean) => void;
  openProfile: (user?: User) => void;
  openServerHub: (tab?: StoreState['serverHubTab'], invite?: string) => void;
  setReduceEffects: (v: boolean) => void;
  setVolume: (v: number) => void;
  setWatchVolume: (v: number) => void;
  setWatchMuted: (v: boolean) => void;
  toggleLeftCollapsed: () => void;
  setRightTab: (tab: 'chat' | 'watch') => void;
  setHoveredRoom: (id: string | null) => void;
  setStageOpen: (v: boolean) => void;

  selectServer: (serverId: string) => Promise<void>;
  enterServerByCode: (codeOrLink: string) => Promise<void>;
  createServer: (name: string, description: string, isPublic: boolean) => Promise<void>;
  joinDiscoveredServer: (server: Server, inviteCode?: string) => Promise<void>;
  createRoom: (name: string, topic: string, moonNames?: string[]) => Promise<void>;

  joinRoom: (roomId: string, opts?: { inviteCode?: string; keepPosition?: boolean; initial?: boolean }) => Promise<void>;
  leaveRoom: () => Promise<void>;
  setVideoStageWanted: (want: boolean) => void;

  setMuted: (m: boolean) => Promise<void>;
  setDeafened: (d: boolean) => Promise<void>;
  toggleCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  setPushToTalk: (v: boolean) => void;
  setHotkey: (action: keyof HotkeyMap, code: string) => boolean;
  resetHotkeys: () => void;
  setHoldingTalk: (v: boolean) => void;

  sendMessage: (body: string, attachmentUrl?: string) => Promise<void>;
  uploadAvatar: (file: File) => Promise<void>;
  saveProfile: (patch: Partial<User>) => Promise<void>;

  openDirectDM: (usernameOrId: string) => Promise<void>;
  openGroupDM: (title: string, userIds: string[]) => Promise<void>;
  selectDM: (dmId: string) => Promise<void>;
  openDMCall: (dmId: string, video: boolean) => Promise<void>;
  closeCallStage: () => Promise<void>;

  loginGuest: (nickname: string) => Promise<void>;
  loginAccount: (username: string, password: string) => Promise<void>;
  registerAccount: (username: string, displayName: string, password: string) => Promise<void>;
  switchToDemo: (asGuest?: boolean) => Promise<void>;
  refreshRooms: () => Promise<void>;
}

export function planetIdForZone(rooms: Room[], zoneRoomId: string): string {
  const r = rooms.find((x) => x.id === zoneRoomId);
  return r?.parentId || zoneRoomId;
}

export function zoneMetaForZone(rooms: Room[], zoneRoomId: string): ZoneMeta {
  const r = rooms.find((x) => x.id === zoneRoomId);
  const parent = r?.parentId || zoneRoomId;
  const isMoon = Boolean(r?.parentId) || r?.kind === 'moon';
  return { zoneId: zoneRoomId, parentPlanetId: parent, zoneKind: isMoon ? 'moon' : 'planet' };
}

function parseParticipantZone(p: RemoteParticipant, fallbackPlanetId: string): ZoneMeta {
  try {
    const parsed = JSON.parse(p.metadata || '{}');
    const meta = normalizeZoneMeta(parsed, fallbackPlanetId);
    // If empty metadata object, default to planet surface.
    if (!parsed || (!parsed.zoneId && !parsed.roomId)) return { zoneId: fallbackPlanetId, parentPlanetId: fallbackPlanetId, zoneKind: 'planet' };
    return meta;
  } catch {
    return { zoneId: fallbackPlanetId, parentPlanetId: fallbackPlanetId, zoneKind: 'planet' };
  }
}

async function detectOrigin(): Promise<string> {
  localStorage.setItem('nebula.apiOrigin', DEFAULT_SERVER_ORIGIN);
  return DEFAULT_SERVER_ORIGIN;
}

function makeSelfParticipant(user: User, roomId: string, st: StoreState, speaking: boolean): Participant {
  return {
    roomId,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    accentColor: user.accentColor,
    isGuest: user.isGuest,
    micMuted: st.muted || st.deafened,
    deafened: st.deafened,
    cameraOn: st.cameraOn,
    speaking,
    edgeOverhearing: false,
    x: 0,
    y: 0,
    joinedAt: new Date().toISOString(),
  };
}

function upsertParticipantInRooms(rooms: Room[], p: Participant): Room[] {
  return rooms.map((r) => {
    if (r.id !== p.roomId) return r;
    const exists = r.participants.some((x) => x.userId === p.userId);
    return {
      ...r,
      participants: exists
        ? r.participants.map((x) => (x.userId === p.userId ? { ...x, ...p } : x))
        : [...r.participants, p],
    };
  });
}

function removeParticipantFromRooms(rooms: Room[], roomId: string, userId: string): Room[] {
  return rooms.map((r) => (r.id === roomId ? { ...r, participants: r.participants.filter((p) => p.userId !== userId) } : r));
}

export const useStore = create<StoreState>((set, get) => {
  function persistPref(key: string, val: string) {
    try { localStorage.setItem(key, val); } catch { /* ignore */ }
  }

  function notify(message: string, tone: 'info' | 'error' | 'success' = 'info') {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: { id: `${Date.now()}`, message, tone } });
    toastTimer = window.setTimeout(() => set({ toast: null }), 5200);
  }

  function connectRealtimeBridge(http: HttpNebulaClient) {
    rt?.close();
    rt = http.connectRealtime(http.getAccessToken() || '', {
      onStatus: (status) => set({ connectionStatus: status === 'connected' ? 'online' : status === 'connecting' ? 'connecting' : 'offline' }),
      onEvent: (event, payload) => handleRealtime(event, payload),
    });
  }

  function handleRealtime(event: string, payload: any) {
    if (!payload) return;
    const state = get();
    if (event === 'message.created' && payload.roomId) {
      const key = `room:${payload.roomId}`;
      const existing = state.messages[key] || [];
      if (existing.some((m) => m.id === payload.id)) return;
      set({ messages: { ...state.messages, [key]: [...existing, payload].slice(-250) } });
    } else if (event === 'dm.message' && payload.dmId) {
      const key = `dm:${payload.dmId}`;
      const existing = state.messages[key] || [];
      if (!existing.some((m) => m.id === payload.id)) {
        set({ messages: { ...state.messages, [key]: [...existing, payload].slice(-250) } });
      }
    } else if (event === 'presence.updated') {
      const merged: Participant = { avatarUrl: '', accentColor: '#3A9A6C', micMuted: false, deafened: false, cameraOn: false, speaking: false, edgeOverhearing: false, x: 0, y: 0, username: '', displayName: payload.displayName || 'Member', userId: payload.userId, isGuest: Boolean(payload.isGuest), joinedAt: new Date().toISOString(), ...payload };
      // Preserve avatar/accent from existing participant if server payload omitted them.
      const room = state.rooms.find((r) => r.id === payload.roomId);
      const prev = room?.participants.find((p) => p.userId === payload.userId);
      if (prev && !merged.avatarUrl) merged.avatarUrl = prev.avatarUrl;
      if (prev && payload.accentColor === undefined) merged.accentColor = prev.accentColor;
      set({ rooms: upsertParticipantInRooms(state.rooms, merged) });
      lk?.syncVolumes();
    } else if (event === 'presence.left') {
      set({ rooms: removeParticipantFromRooms(state.rooms, payload.roomId, payload.userId) });
      lk?.syncVolumes();
    } else if (event === 'bot.updated' && payload.roomId) {
      set({ botByRoom: { ...state.botByRoom, [payload.roomId]: payload as BotState } });
    } else if (event === 'dm.thread') {
      void getClient().listDMs().then((dms) => set({ dms })).catch(() => {});
    } else if (event === 'dm.call') {
      notify(`${payload.from} is calling you. Open Direct messages to join.`, 'info');
    }
  }

  function pushPresence(override?: Partial<PresencePatch>) {
    const s = get();
    if (!s.activeRoomId || !s.user) return;
    const speaking = !s.muted && !s.deafened && (s.pushToTalk ? s.holdingTalk : s.speakingSelf || s.mode === 'demo');
    const patch: PresencePatch = {
      roomId: s.activeRoomId,
      micMuted: s.muted || s.deafened || (s.pushToTalk && !s.holdingTalk),
      deafened: s.deafened,
      cameraOn: s.cameraOn,
      speaking: override?.speaking ?? speaking,
      edgeOverhearing: false,
      x: 0,
      y: 0,
      ...override,
    };
    rt?.sendPresence(patch);
    set({ rooms: upsertParticipantInRooms(s.rooms, { ...makeSelfParticipant(s.user, patch.roomId, s, patch.speaking), ...patch }) });
    lk?.syncVolumes();
  }

  let pingTimer: number | undefined;
  function startPingLoop() {
    if (pingTimer) clearInterval(pingTimer);
    const tick = async () => {
      const st = get();
      if (st.mode !== 'live' || !st.apiOrigin) return;
      try {
        const t0 = performance.now();
        await fetch(`${st.apiOrigin}/health`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
        set({ pingMs: Math.max(1, Math.round(performance.now() - t0)) });
      } catch { set({ pingMs: null }); }
    };
    void tick();
    pingTimer = window.setInterval(() => { void tick(); }, 10_000);
  }

  function startPresenceLoop() {
    if (presenceTimer) clearInterval(presenceTimer);
    presenceTimer = window.setInterval(() => pushPresence(), 15_000);
  }

  async function loadServerData(serverId: string) {
    if (!serverId) return;
    const c = getClient();
    const rooms = await c.listRooms(serverId);
    set({ rooms, activeServerId: serverId });
    if (getClient().kind === 'live') {
      getClient().listMembers(serverId).then((members) => set({ members })).catch(() => set({ members: [] }));
    }
  }

  async function enterInitialRoom() {
    const s = get();
    set({ mapFocusMode: 'fit' });
    const target = s.rooms.find((r) => r.id === s.activeRoomId) || s.rooms[0];
    if (target) {
      await get().joinRoom(target.id, { initial: true });
    }
  }

  return {
    mode: 'demo',
    booting: true,
    connectionStatus: 'connecting',
    apiOrigin: '',
    user: null,
    session: null,
    servers: [],
    activeServerId: null,
    rooms: [],
    activeRoomId: null,
    hoveredRoomId: null,
    mapFocusMode: 'fit',
    viewMode: 'map',
    activeDMId: null,
    dms: [],
    messages: {},
    botByRoom: {},
    members: [],
    leftCollapsed: localStorage.getItem('nebula.leftCollapsed') === '1',
    rightOpen: true,
    rightTab: (localStorage.getItem('nebula.rightTab') as 'chat' | 'watch') || 'chat',
    reduceEffects: localStorage.getItem('nebula.reduceEffects') === '1',
    volume: Number(localStorage.getItem('nebula.volume') || '0.8'),
    watchVolume: Number(localStorage.getItem('nebula.watchVolume') || '0.7'),
    watchMuted: false,
    connectionError: null,
    messagesLoading: false,
    pingMs: null,
    muted: false,
    deafened: false,
    cameraOn: false,
    screenSharing: false,
    pushToTalk: false,
    hotkeys: loadHotkeys(),
    holdingTalk: false,
    speakingSelf: false,
    edgeOverhearing: false,
    selfOffset: { x: 0, y: 0 },
    liveKitConnected: false,
    mediaError: null,
    stageOpen: false,
    videoStageWanted: false,
    openModal: { auth: false, serverHub: false, room: false, profile: false, settings: false, startDM: false, members: false },
    profileUser: null,
    serverHubTab: 'discover',
    serverHubInvite: '',
    toast: null,

    boot: async () => {
      const origin = await detectOrigin();
      set({ apiOrigin: origin, booting: true });
      try {
        const healthUrl = `${origin}/health`;
        const res = await fetch(healthUrl, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error('unhealthy');

        const http = useLiveMode(origin || undefined);
        if (origin === '') http.setOrigin('');
        // Preserve token in memory when origin came from Wails bridge.
        const restored = await http.restoreSession();
        if (restored) {
          set({ mode: 'live', user: restored.user, session: restored.session, apiOrigin: http.getOrigin() });
          connectRealtimeBridge(http);
          const servers = await http.listServers();
          set({ servers, connectionStatus: 'online', booting: false });
          startPingLoop();
          startPresenceLoop();
        startPingLoop();
          void (async () => {
            if (servers.length) {
              try { await loadServerData(servers[0].id); await enterInitialRoom(); } catch { /* room load non-fatal */ }
            }
          })();
          return;
        }
        // Frictionless nickname-only guest entry (no login wall).
        const nick = localStorage.getItem('nebula.guestNickname') || `Traveler-${Math.floor(100 + Math.random() * 899)}`;
        const guest = await http.guestLogin(nick);
        localStorage.setItem('nebula.guestNickname', nick);
        set({ mode: 'live', user: guest.user, session: guest.session, apiOrigin: http.getOrigin() });
        connectRealtimeBridge(http);
        const servers = await http.listServers();
        set({ servers, connectionStatus: 'online', booting: false });
        startPresenceLoop();
        startPingLoop();
        void (async () => {
          if (servers.length) {
            try { await loadServerData(servers[0].id); await enterInitialRoom(); } catch { /* room load non-fatal */ }
          }
        })();
        notify(`Entered as ${guest.user.displayName}. Guest pass lasts 2 hours.`, 'info');
        return;
      } catch {
        // Never silently fall back to demo in production. Show a clear connection screen.
        const target = origin || window.location.origin;
        set({ mode: 'live', booting: false, connectionStatus: 'offline', connectionError: target, user: null, rooms: [], activeRoomId: null });
      }
    },

    connectToOrigin: async () => {
      const clean = DEFAULT_SERVER_ORIGIN;

      const wasOnGate = Boolean(get().connectionError);
      const prevOrigin = get().apiOrigin;
      set({ booting: true, ...(wasOnGate ? { connectionError: null } : {}) });

      try {
        const res = await fetch(`${clean}/health`, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error('The server did not respond to its health check.');

        if (lk) { await lk.disconnect().catch(() => {}); lk = null; lkPlanetId = null; }
        localStorage.setItem('nebula.apiOrigin', clean);
        if (isWails() && window.go?.main?.App?.SetServerURL) {
          const bridgeErr = await window.go.main.App.SetServerURL(clean);
          if (bridgeErr) throw new Error(String(bridgeErr));
        }

        if (clean !== prevOrigin) {
          await getClient().logout().catch(() => {});
          getLiveClient().clearTokens();
        }

        const http = useLiveMode(clean);
        http.setOrigin(clean);
        let auth = await http.restoreSession();
        if (!auth) {
          const nick = localStorage.getItem('nebula.guestNickname') || `Traveler-${Math.floor(100 + Math.random() * 899)}`;
          auth = await http.guestLogin(nick);
          localStorage.setItem('nebula.guestNickname', nick);
        }

        set({
          mode: 'live', booting: false, connectionStatus: 'online', connectionError: null,
          apiOrigin: http.getOrigin(), user: auth.user, session: auth.session,
          activeRoomId: null, messages: {}, botByRoom: {}, viewMode: 'map', activeDMId: null,
          servers: [],
        });
        connectRealtimeBridge(http);
        startPresenceLoop();
        startPingLoop();

        try {
          const servers = await http.listServers();
          set({ servers, connectionError: null, booting: false });
          void (async () => {
            if (servers.length) {
              try { await loadServerData(servers[0].id); await enterInitialRoom(); } catch { /* room load non-fatal */ }
            }
          })();
        } catch {
          set({ connectionError: null, booting: false });
        }
        notify(`Connected as ${auth.user.displayName}`, 'success');
      } catch (e) {
        const detail = e instanceof Error ? e.message : 'Could not reach the server.';
        if (wasOnGate || !get().user) {
          set({ connectionError: clean, connectionStatus: 'offline' });
        }
        notify(`Could not connect: ${detail}`, 'error');
      } finally {
        set({ booting: false });
      }
    },

    showToast: notify,
    setModal: (name, open) => set({ openModal: { ...get().openModal, [name]: open } }),
    openProfile: (user) => set({ profileUser: user || null, openModal: { ...get().openModal, profile: true } }),
    openServerHub: (tab = 'discover', invite = '') => set({ serverHubTab: tab, serverHubInvite: invite, openModal: { ...get().openModal, serverHub: true } }),
    setReduceEffects: (v) => {
      persistPref('nebula.reduceEffects', v ? '1' : '0');
      document.documentElement.classList.toggle('reduce-effects', v);
      set({ reduceEffects: v });
    },
    setVolume: (v) => {
      persistPref('nebula.volume', String(v));
      set({ volume: v });
      lk?.syncVolumes();
    },
    setWatchVolume: (v) => { persistPref('nebula.watchVolume', String(v)); set({ watchVolume: v }); lk?.syncVolumes(); },
    setWatchMuted: (v) => { set({ watchMuted: v }); lk?.syncVolumes(); },
    toggleLeftCollapsed: () => {
      const v = !get().leftCollapsed;
      persistPref('nebula.leftCollapsed', v ? '1' : '0');
      set({ leftCollapsed: v });
    },
    setRightTab: (tab) => { persistPref('nebula.rightTab', tab); set({ rightTab: tab, rightOpen: true }); },
    setHoveredRoom: (id) => set({ hoveredRoomId: id }),
    setStageOpen: (v) => set({ stageOpen: v }),

    refreshRooms: async () => {
      const sid = get().activeServerId;
      if (!sid) return;
      try {
        const rooms = await getClient().listRooms(sid);
        set({ rooms });
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) return;
      }
    },

    selectServer: async (serverId) => {
      const s = get();
      const server = s.servers.find((x) => x.id === serverId);
      if (!server) return;
      try {
        if (s.user?.isGuest) {
          await getClient().visitServer(server.id).catch(() => null);
        }
        await loadServerData(serverId);
        set({ viewMode: 'map', activeDMId: null, activeRoomId: null });
        await enterInitialRoom();
      } catch (e) {
        if (!server.isPublic) {
          get().openServerHub('join', server.inviteCode || '');
          notify('This server is private. Enter its invite code to visit.', 'info');
        } else {
          notify(e instanceof Error ? e.message : 'Could not open server.', 'error');
        }
      }
    },

    enterServerByCode: async (codeOrLink) => {
      const code = codeOrLink.trim().split('/').filter(Boolean).pop() || '';
      if (!code) { notify('Enter an invite code or link.', 'error'); return; }
      let found: Server;
      try {
        found = await getClient().resolveInvite(code);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Server invite code not found.', 'error');
        return;
      }
      if (get().user?.isGuest) {
        try {
          const res = await getClient().visitServer(found.id, code);
          await getClient().listRooms(found.id);
          set({ servers: get().servers.map((sv) => (sv.id === found.id ? { ...res.server } : sv)) });
          await loadServerData(found.id);
          set({ viewMode: 'map', serverHubInvite: '', openModal: { ...get().openModal, serverHub: false } });
          await enterInitialRoom();
          notify(`Visiting ${found.name} as a guest (temporary)`, 'info');
        } catch (e) {
          throw e;
        }
      } else {
        await getClient().joinServer(found.id, code);
        const servers = await getClient().listServers();
        set({ servers });
        await loadServerData(found.id);
        set({ viewMode: 'map', serverHubInvite: '', openModal: { ...get().openModal, serverHub: false } });
        await enterInitialRoom();
        notify(`Joined ${found.name}`, 'success');
      }
    },

    createServer: async (name, description, isPublic) => {
      const created = await getClient().createServer({ name, description, isPublic });
      const servers = await getClient().listServers();
      set({ servers, openModal: { ...get().openModal, serverHub: false } });
      await loadServerData(created.id);
      await enterInitialRoom();
      notify(`Created ${created.name}`, 'success');
    },

    joinDiscoveredServer: async (server, inviteCode) => {
      const isGuest = Boolean(get().user?.isGuest);
      if (isGuest) {
        if (!server.isPublic) {
          await getClient().visitServer(server.id, inviteCode);
        } else {
          await getClient().visitServer(server.id);
        }
        await loadServerData(server.id);
        set({ viewMode: 'map', openModal: { ...get().openModal, serverHub: false } });
        await enterInitialRoom();
        notify(`Visiting ${server.name} as a guest (temporary)`, 'info');
      } else {
        if (!server.joined) await getClient().joinServer(server.id, inviteCode);
        const servers = await getClient().listServers();
        set({ servers });
        await loadServerData(server.id);
        set({ viewMode: 'map', openModal: { ...get().openModal, serverHub: false } });
        await enterInitialRoom();
        notify(`Joined ${server.name}`, 'success');
      }
    },

    createRoom: async (name, topic, moonNames) => {
      const sid = get().activeServerId;
      if (!sid) return;
      const planet = await getClient().createRoom(sid, name, topic, moonNames);
      const rooms = await getClient().listRooms(sid);
      set({ rooms, openModal: { ...get().openModal, room: false } });
      await get().joinRoom(planet.id);
      notify(`Created ${name} and its three moons`, 'success');
    },

    joinRoom: async (roomId, opts) => {
      const s = get();
      const room = s.rooms.find((r) => r.id === roomId);
      if (!room) return;

      const parentPlanetId = room.parentId || room.id;
      const prevZoneId = s.activeRoomId;
      const prevPlanetId = prevZoneId ? planetIdForZone(s.rooms, prevZoneId) : null;

      // Reuse the SAME LiveKit session when moving between a planet's surface and its moons.
      const canReuseLiveKit = lk && lkPlanetId === parentPlanetId && lk.state !== 'disconnected';
      if (lk && !canReuseLiveKit) {
        await lk.disconnect().catch(() => {});
        lk = null;
        lkPlanetId = null;
      }

      if (prevZoneId && prevZoneId !== roomId) {
        rt?.leaveRoom(prevZoneId);
      }

      set({
        activeRoomId: roomId,
        mapFocusMode: opts?.initial ? 'fit' : 'room',
        viewMode: 'map',
        activeDMId: null,
        liveKitConnected: Boolean(lk),
        mediaError: null,
        openModal: { ...s.openModal, room: false },
      });

      rt?.subscribeRoom(roomId);
      set({ messagesLoading: true });
      try {
        const [messages, bot] = await Promise.all([getClient().listMessages(roomId), getClient().getBotState(roomId)]);
        set({ messages: { ...get().messages, [`room:${roomId}`]: messages }, botByRoom: { ...get().botByRoom, [roomId]: bot } });
      } catch (e) {
        notify('Could not load messages for this zone.', 'error');
      } finally {
        set({ messagesLoading: false });
      }

      const myZoneMeta = zoneMetaForZone(get().rooms, roomId);
      const makeFilter = (parentId: string) => (p: RemoteParticipant) => {
        const st = get();
        const listener = zoneMetaForZone(st.rooms, st.activeRoomId || roomId);
        const remote = parseParticipantZone(p, parentId);
        if (!remote.isBot && (p.identity.startsWith('nebula-bot') || p.name === 'Nebula Bot')) remote.isBot = true;
        return shouldHearZone(listener, remote);
      };

      if (getClient().kind === 'live' && get().user) {
        try {
          if (canReuseLiveKit && lk) {
            lk.setAudioFilter(makeFilter(parentPlanetId));
            await lk.updateZone(myZoneMeta);
            lk.syncVolumes();
            set({ liveKitConnected: true });
            pushPresence({ speaking: false });
            return;
          }

          const tok = await getClient().getVoiceToken(roomId, { canPublish: true, inviteCode: opts?.inviteCode });
          const { LiveKitSession: LiveKitSessionCtor } = await import('@/services/livekit-session');
          const session = new LiveKitSessionCtor({
            onParticipantsChanged: () => {
              set({ speakingSelf: Boolean(lk?.localParticipant && lk.isSpeaking(lk.localParticipant.identity)) });
              lk?.syncVolumes();
              set((state) => ({ rooms: [...state.rooms] }));
            },
            onLocalSpeaking: (speaking) => { set({ speakingSelf: speaking }); pushPresence({ speaking }); },
            onDisconnected: () => { set({ liveKitConnected: false }); lkPlanetId = null; },
            onError: (msg) => { set({ mediaError: msg }); notify(msg, 'error'); },
          });
          session.setAudioMetaResolver((identity) => {
            const st2 = get();
            const rp = session.room.remoteParticipants.get(identity);
            let isBot = identity.startsWith('nebula-bot') || rp?.name === 'Nebula Bot';
            try { const m = JSON.parse(rp?.metadata || '{}'); if (m.isBot) isBot = true; } catch { /* ignore */ }
            if (isBot) {
              const activePid = st2.activeRoomId ? planetIdForZone(st2.rooms, st2.activeRoomId) : null;
              const speechActive = st2.speakingSelf || st2.rooms.some((r) => (r.id === st2.activeRoomId || r.parentId === activePid) && r.participants.some((p) => p.speaking));
              return { muted: st2.watchMuted, deafened: st2.deafened, volume: st2.watchVolume * (speechActive ? 0.28 : 1) };
            }
            return { muted: st2.deafened, deafened: st2.deafened, volume: st2.volume };
          });
          session.setAudioFilter(makeFilter(parentPlanetId));
          lk = session;
          lkPlanetId = parentPlanetId;
          await session.connect(tok.url, tok.token, !get().muted && !get().pushToTalk, myZoneMeta);
          if (get().activeRoomId) {
            set({ liveKitConnected: true });
            if (get().cameraOn) void session.setCamera(true);
            pushPresence({ speaking: false });
          }
        } catch (e) {
          set({ mediaError: 'Voice connection failed. Try joining the room again.', liveKitConnected: false });
        }
      } else {
        pushPresence({ speaking: false });
      }
    },

    leaveRoom: async () => {
      const rid = get().activeRoomId;
      if (lk) {
        await lk.disconnect().catch(() => {});
        lk = null;
        lkPlanetId = null;
      }
      if (rid) {
        rt?.leaveRoom(rid);
        set({ rooms: removeParticipantFromRooms(get().rooms, rid, get().user?.id || '') });
      }
      set({ activeRoomId: null, liveKitConnected: false, cameraOn: false, screenSharing: false, speakingSelf: false });
    },

    setVideoStageWanted: (want) => {
      set({ videoStageWanted: want, stageOpen: want || get().stageOpen });
      lk?.setVideoSubscriptions(want);
    },

    setMuted: async (m) => {
      set({ muted: Boolean(m || get().deafened) });
      if (lk && getClient().kind === 'live') {
        const st = get();
        await lk.setMic(!st.muted && !st.deafened && (!st.pushToTalk || st.holdingTalk));
      }
      pushPresence();
    },

    setDeafened: async (d) => {
      set({ deafened: d, muted: d ? true : get().muted });
      if (lk && getClient().kind === 'live') {
        const st = get();
        await lk.setMic(!st.deafened && !st.muted && (!st.pushToTalk || st.holdingTalk));
        lk.syncVolumes();
      }
      pushPresence();
    },

    toggleCamera: async () => {
      const next = !get().cameraOn;
      if (lk && getClient().kind === 'live') {
        if (!get().liveKitConnected && get().activeRoomId) {
          await get().joinRoom(get().activeRoomId!);
        }
        const ok = await lk?.setCamera(next);
        if (!ok) return;
      }
      set({ cameraOn: next, stageOpen: true });
      pushPresence();
    },

    toggleScreenShare: async () => {
      const next = !get().screenSharing;
      if (lk && getClient().kind === 'live') {
        const ok = await lk.setScreenShare(next);
        if (!ok) return;
      } else {
        notify(next ? 'Screen share preview enabled in demo space.' : 'Screen share stopped.', 'info');
      }
      set({ screenSharing: next, stageOpen: true });
    },

    setPushToTalk: (v) => {
      persistPref('nebula.pushToTalk', v ? '1' : '0');
      set({ pushToTalk: v, holdingTalk: false });
      if (lk && getClient().kind === 'live') {
        void lk.setMic(!get().muted && !get().deafened && !v);
      }
      pushPresence();
    },

    setHotkey: (action, code) => {
      const current = get().hotkeys;
      if (isHotkeyConflict(current, action, code)) return false;
      const next = { ...current, [action]: code };
      saveHotkeys(next);
      set({ hotkeys: next });
      return true;
    },

    resetHotkeys: () => {
      saveHotkeys(DEFAULT_HOTKEYS);
      set({ hotkeys: { ...DEFAULT_HOTKEYS } });
    },

    setHoldingTalk: (v) => {
      if (!get().pushToTalk) return;
      const next = Boolean(v && !get().muted && !get().deafened);
      if (next === get().holdingTalk) return;
      set({ holdingTalk: next });
      if (lk && getClient().kind === 'live') void lk.setMic(next);
      pushPresence({ speaking: v, micMuted: !v });
    },

    sendMessage: async (body, attachmentUrl) => {
      const trimmed = body.trim();
      if (!trimmed && !attachmentUrl) return;
      const s = get();
      if (s.viewMode === 'dm' && s.activeDMId) {
        const m = await getClient().sendDMMessage(s.activeDMId, trimmed);
        const key = `dm:${s.activeDMId}`;
        set({ messages: { ...s.messages, [key]: [...(s.messages[key] || []).filter((x) => x.id !== m.id), m] } });
      } else if (s.activeRoomId) {
        const m = await getClient().sendMessage(s.activeRoomId, trimmed, attachmentUrl);
        const key = `room:${s.activeRoomId}`;
        set({ messages: { ...get().messages, [key]: [...(get().messages[key] || []).filter((x) => x.id !== m.id), m] } });
      }
    },

    uploadAvatar: async (file) => {
      const url = await getClient().uploadAvatar(file);
      await get().saveProfile({ avatarUrl: url });
    },

    saveProfile: async (patch) => {
      try {
        const updated = await getClient().updateProfile(patch);
        set({ user: updated });
        notify('Profile updated', 'success');
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not update profile.', 'error');
        throw e;
      }
    },

    openDirectDM: async (usernameOrId) => {
      if (get().user?.isGuest) {
        notify('Private messages require an account.', 'info');
        set({ openModal: { ...get().openModal, auth: true } });
        return;
      }
      try {
        const users = await getClient().searchUsers(usernameOrId);
        const targetId = users.find((u) => u.id === usernameOrId || u.username.toLowerCase() === usernameOrId.toLowerCase())?.id || users[0]?.id;
        const t = await getClient().openDM(targetId ? { userId: targetId } : { username: usernameOrId });
        const dms = await getClient().listDMs().catch(() => [t]);
        set({ dms, viewMode: 'dm', activeDMId: t.id, openModal: { ...get().openModal, startDM: false } });
        rt?.subscribeDM(t.id);
        const messages = await getClient().listDMMessages(t.id);
        set({ messages: { ...get().messages, [`dm:${t.id}`]: messages } });
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not open conversation.', 'error');
      }
    },

    openGroupDM: async (title, userIds) => {
      if (get().user?.isGuest) {
        notify('Group messages require an account.', 'info');
        return;
      }
      const t = await getClient().openDM({ title, participantIds: userIds });
      const dms = await getClient().listDMs().catch(() => [t]);
      set({ dms, viewMode: 'dm', activeDMId: t.id, openModal: { ...get().openModal, startDM: false } });
      rt?.subscribeDM(t.id);
    },

    selectDM: async (dmId) => {
      if (get().user?.isGuest) {
        set({ openModal: { ...get().openModal, auth: true } });
        notify('Sign in with an account to use private messages.', 'info');
        return;
      }
      set({ viewMode: 'dm', activeDMId: dmId, rightOpen: false });
      rt?.subscribeDM(dmId);
      const messages = await getClient().listDMMessages(dmId);
      set({ messages: { ...get().messages, [`dm:${dmId}`]: messages } });
    },

    openDMCall: async (dmId, video) => {
      if (getClient().kind === 'demo') {
        set({ cameraOn: video, stageOpen: true, viewMode: 'map' });
        notify('Call preview in demo mode. Connect to a server for live calls.', 'info');
        return;
      }
      try {
        const tok = await getClient().getDMCallToken(dmId);
        await get().leaveRoom();
        const { LiveKitSession: LiveKitSessionCtor } = await import('@/services/livekit-session');
        const session = new LiveKitSessionCtor({
          onParticipantsChanged: () => set((s) => ({ rooms: [...s.rooms] })),
          onDisconnected: () => set({ liveKitConnected: false, cameraOn: false }),
          onError: (msg) => notify(msg, 'error'),
        });
        lk = session;
        session.setAudioMetaResolver(() => ({ muted: get().deafened, deafened: get().deafened, edge: false, volume: get().volume }));
        await session.connect(tok.url, tok.token, !get().muted);
        if (video) await session.setCamera(true);
        set({ liveKitConnected: true, cameraOn: video, stageOpen: true, viewMode: 'dm', activeDMId: dmId });
        notify(video ? 'Video call connected' : 'Private voice call connected', 'success');
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Call failed to connect.', 'error');
      }
    },

    closeCallStage: async () => {
      if (get().viewMode === 'dm') {
        if (lk) { await lk.disconnect().catch(() => {}); lk = null; }
        set({ liveKitConnected: false, cameraOn: false });
      }
    },

    loginGuest: async (nickname) => {
      const prev = get();
      if (prev.mode === 'demo' || getClient().kind === 'demo') {
        const mock = useDemoMode(true, nickname);
        rt = mock.connectRealtime('', { onEvent: (e, p) => handleRealtime(e, p) });
        const me = await mock.getMe();
        const servers = await mock.listServers();
        set({ mode: 'demo', user: me.user, session: me.session, servers, openModal: { ...get().openModal, auth: false }, activeRoomId: null });
      } else {
        const http = getLiveClient();
        const resp = await http.guestLogin(nickname);
        rt?.close();
        connectRealtimeBridge(http);
        set({ user: resp.user, session: resp.session, openModal: { ...get().openModal, auth: false }, activeRoomId: null });
        const servers = await http.listServers();
        set({ servers });
      }
      await loadServerData(get().servers[0].id);
      await enterInitialRoom();
      notify(`Entered as ${get().user?.displayName}. Guest pass lasts 2 hours.`, 'success');
    },

    loginAccount: async (username, password) => {
      let user: User;
      let session: SessionInfo;
      if (get().mode === 'demo' || getClient().kind === 'demo') {
        const m = useDemoMode(false);
        await m.login({ username, password });
        rt = m.connectRealtime('', { onEvent: (e, p) => handleRealtime(e, p) });
        const me = await m.getMe();
        user = me.user; session = me.session;
        const servers = await m.listServers();
        set({ mode: 'demo', user, session, servers });
      } else {
        const http = getLiveClient();
        const resp = await http.login({ username, password });
        user = resp.user; session = resp.session;
        rt?.close();
        connectRealtimeBridge(http);
        set({ user, session, dms: [] });
        if (!user.isGuest) set({ dms: await http.listDMs() });
        const servers = await http.listServers();
        set({ servers });
      }
      await loadServerData(get().servers[0]?.id || get().activeServerId || '');
      await enterInitialRoom();
      set({ openModal: { ...get().openModal, auth: false } });
      notify(`Signed in as ${user.displayName}`, 'success');
    },

    registerAccount: async (username, displayName, password) => {
      if (get().mode === 'demo' || getClient().kind === 'demo') {
        const mock = useDemoMode(false);
        const resp = await mock.register({ username, displayName, password });
        rt = mock.connectRealtime('', { onEvent: (e, p) => handleRealtime(e, p) });
        const servers = await mock.listServers();
        set({ mode: 'demo', user: resp.user, session: resp.session, servers, openModal: { ...get().openModal, auth: false } });
      } else {
        const http = getLiveClient();
        const resp = await http.register({ username, displayName, password });
        rt?.close();
        connectRealtimeBridge(http);
        const servers = await http.listServers();
        set({ user: resp.user, session: resp.session, servers, openModal: { ...get().openModal, auth: false }, mode: 'live' });
      }
      await loadServerData(get().servers[0].id);
      await enterInitialRoom();
      notify('Account created', 'success');
    },

    switchToDemo: async (asGuest = false) => {
      await lk?.disconnect().catch(() => {});
      lk = null;
      rt?.close();
      const mock = useDemoMode(asGuest, 'Wanderer');
      rt = mock.connectRealtime('', { onEvent: (e, p) => handleRealtime(e, p) });
      const me = await mock.getMe();
      const servers = await mock.listServers();
      set({ mode: 'demo', connectionStatus: 'demo', connectionError: null, pingMs: null, user: me.user, session: me.session, servers, openModal: { ...get().openModal, auth: false } });
      await loadServerData(servers[0].id);
      await enterInitialRoom();
    },
  };
});

export { upsertParticipantInRooms };
