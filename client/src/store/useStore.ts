import { create } from 'zustand';
import type {
  BotState, DMThread, MP3Status, Message, MessageAttachment, Participant, PresencePatch, Room, Server, ServerEmote, ServerMember, SessionInfo, User,
} from '@/types/models';
import { getClient, getLiveClient, useDemoMode, useLiveMode } from '@/services/runtime';
import { ApiError, DEFAULT_SERVER_ORIGIN, HttpNebulaClient, isWails } from '@/services/http-client';
import { DEFAULT_HOTKEYS, isHotkeyConflict, loadHotkeys, saveHotkeys, type HotkeyMap } from '@/services/hotkeys';
import type { LiveKitSession } from '@/services/livekit-session';
import { normalizeZoneMeta, shouldHearZone, type ZoneMeta } from '@/services/hearing';
import { Track, type RemoteParticipant } from 'livekit-client';
import type { BotControlAction, BotControlOpts, RealtimeConnection } from '@/services/types';
import {
  DEFAULT_SCREEN_SHARE_OPTIONS, loadScreenShareOptions, saveScreenShareOptions,
  normalizeScreenShareOptions, screenStreamKey, parseStreamKey,
  type ScreenShareOptions, type StreamViewQuality,
} from '@/services/screen-share';
import {
  audibleRoomIds, defaultSoundCueToggles, isUserInRooms, playSoundCue, SOUND_CUE_KINDS,
  type SoundCueKind, type SoundCueToggles,
} from '@/services/sound-cues';

let rt: RealtimeConnection | null = null;
let lk: LiveKitSession | null = null;
let lkPlanetId: string | null = null;
let presenceTimer: number | null = null;
let toastTimer: number | null = null;
let roomJoinedAt = 0;
const recentStreamNotifications = new Map<string, number>();

export function getLiveKit(): LiveKitSession | null {
  return lk;
}

export type ModalName = 'auth' | 'serverHub' | 'room' | 'profile' | 'settings' | 'startDM' | 'members' | 'serverSettings';

export type SettingsSection = 'account' | 'voice' | 'sounds' | 'keybinds' | 'appearance' | 'music' | 'roles' | 'privacy' | 'superuser' | 'connection';

export const ACCENT_THEME_KEY = 'nebula.accentTheme';

export function applyAccentTheme(color: string) {
  try {
    document.documentElement.style.setProperty('--accent', color);
    document.documentElement.style.setProperty('--speaking', color);
  } catch { /* ignore */ }
}

export const RIGHT_PANEL_MIN_WIDTH = 240;
export const RIGHT_PANEL_MAX_WIDTH = 560;
export const RIGHT_PANEL_DEFAULT_WIDTH = 300;

export function clampRightWidth(width: number): number {
  if (!Number.isFinite(width)) return RIGHT_PANEL_DEFAULT_WIDTH;
  return Math.round(Math.max(RIGHT_PANEL_MIN_WIDTH, Math.min(RIGHT_PANEL_MAX_WIDTH, width)));
}

/**
 * Applies the interface scale to the whole document. Zooming <html> (not #root)
 * scales portaled UI too (dialogs, tooltips, player overlay) and keeps fixed
 * elements anchored to the viewport. --app-vw / --app-vh compensate viewport
 * units for the zoom.
 */
export function applyUiZoom(zoomPct: number) {
  try {
    const z = Math.max(50, Math.min(200, zoomPct)) / 100;
    document.documentElement.style.setProperty('--ui-zoom', String(z));
  } catch { /* ignore */ }
}

function loadPlayerPos(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem('nebula.playerPos');
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (typeof p?.x === 'number' && typeof p?.y === 'number') return { x: p.x, y: p.y };
  } catch { /* ignore */ }
  return null;
}

export interface UserAudioPref {
  volume: number;
  muted: boolean;
}

export interface MenuUser {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  accentColor: string;
  isGuest?: boolean;
  roomId?: string;
}

export type BotAction = BotControlAction;

function loadUserAudioPrefs(): Record<string, UserAudioPref> {
  try {
    const raw = localStorage.getItem('nebula.userAudioPrefs');
    return raw ? (JSON.parse(raw) as Record<string, UserAudioPref>) : {};
  } catch {
    return {};
  }
}

function loadSoundCueToggles(): SoundCueToggles {
  const base = defaultSoundCueToggles();
  try {
    const raw = localStorage.getItem('nebula.soundCueToggles');
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Record<SoundCueKind, unknown>>;
    for (const k of SOUND_CUE_KINDS) {
      if (typeof parsed[k] === 'boolean') base[k] = Boolean(parsed[k]);
    }
  } catch { /* defaults */ }
  return base;
}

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
  emotesByServer: Record<string, ServerEmote[]>;
  lightbox: { url: string; kind: 'image' | 'gif'; name?: string } | null;

  leftCollapsed: boolean;
  rightOpen: boolean;
  rightTab: 'chat' | 'watch';
  rightWidth: number;
  playerOpen: boolean;
  reduceEffects: boolean;
  volume: number;
  watchVolume: number;
  watchMuted: boolean;
  musicAudioLoading: boolean;
  musicAudioError: string | null;
  musicNeedsTap: boolean;
  mp3Status: MP3Status | null;
  inputDeviceId: string;
  outputDeviceId: string;
  cameraDeviceId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  voiceBitrate: number;
  musicDucking: boolean;
  musicDuckLevel: number;
  musicThumbnails: boolean;
  soundCuesEnabled: boolean;
  soundCuesVolume: number;
  soundCueToggles: SoundCueToggles;
  accentTheme: string;
  uiZoom: number;
  playerPos: { x: number; y: number } | null;
  settingsTab: SettingsSection;
  serverSettingsTab: 'overview' | 'roles' | 'members';
  userAudioPrefs: Record<string, UserAudioPref>;
  friends: User[];
  userMenu: { x: number; y: number; user: MenuUser } | null;
  connectionError: string | null;
  messagesLoading: boolean;
  pingMs: number | null;

  muted: boolean;
  deafened: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  screenShareHasAudio: boolean;
  screenShareOptions: ScreenShareOptions;
  screenShareModalOpen: boolean;
  streamVolume: number;
  streamMuted: boolean;
  streamQuality: StreamViewQuality;
  focusedStreamKey: string | null;
  miniStreamOpen: boolean;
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
  toast: { id: string; message: string; tone: 'info' | 'error' | 'success'; actionLabel?: string; actionUserId?: string; actionRoomId?: string } | null;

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
  openSettings: (tab?: SettingsSection) => void;
  openServerSettings: (tab?: 'overview' | 'roles' | 'members') => void;
  setInputDevice: (deviceId: string) => void;
  setOutputDevice: (deviceId: string) => void;
  setCameraDevice: (deviceId: string) => void;
  setAudioProcessing: (patch: Partial<{ echoCancellation: boolean; noiseSuppression: boolean; autoGainControl: boolean; voiceBitrate: number }>) => void;
  setMusicDucking: (v: boolean) => void;
  setMusicDuckLevel: (v: number) => void;
  setMusicThumbnails: (v: boolean) => void;
  setSoundCuesEnabled: (v: boolean) => void;
  setSoundCuesVolume: (v: number) => void;
  setSoundCueToggle: (kind: SoundCueKind, v: boolean) => void;
  previewSoundCue: (kind: SoundCueKind) => void;
  setAccentTheme: (color: string) => void;
  setUiZoom: (zoom: number) => void;
  setRightWidth: (width: number) => void;
  setPlayerOpen: (open: boolean) => void;
  setPlayerPos: (pos: { x: number; y: number } | null) => void;
  loadMembers: (serverId?: string) => Promise<void>;
  setMemberRole: (serverId: string, userId: string, role: 'admin' | 'member') => Promise<boolean>;
  assignRole: (serverId: string, usernameOrId: string, role: 'admin' | 'member') => Promise<boolean>;
  updateServerSettings: (serverId: string, patch: { name?: string; description?: string; iconUrl?: string; isPublic?: boolean }) => Promise<boolean>;
  kickMember: (serverId: string, userId: string) => Promise<boolean>;
  logoutAccount: () => Promise<void>;
  setUserVolume: (userId: string, volume: number) => void;
  toggleUserMute: (userId: string) => void;
  loadFriends: () => Promise<void>;
  addFriend: (userId: string) => Promise<void>;
  removeFriend: (userId: string) => Promise<void>;
  openUserMenu: (x: number, y: number, user: MenuUser) => void;
  closeUserMenu: () => void;
  controlMusic: (action: BotAction, opts?: BotControlOpts) => Promise<void>;
  openMusicPanel: () => void;
  openDMWithUser: (userId: string, username?: string) => Promise<void>;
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
  startScreenShare: (options?: Partial<ScreenShareOptions>, restart?: boolean) => Promise<boolean>;
  stopScreenShare: () => Promise<void>;
  setScreenShareModalOpen: (open: boolean) => void;
  updateScreenShareOptions: (patch: Partial<ScreenShareOptions>) => void;
  setStreamVolume: (v: number) => void;
  setStreamMuted: (muted: boolean) => void;
  setStreamQuality: (q: StreamViewQuality) => void;
  focusStream: (key: string) => void;
  watchStream: (userId: string, roomId?: string, serverId?: string) => Promise<void>;
  closeStage: () => void;
  minimizeStage: () => void;
  expandStage: () => void;
  setPushToTalk: (v: boolean) => void;
  setHotkey: (action: keyof HotkeyMap, code: string) => boolean;
  resetHotkeys: () => void;
  setHoldingTalk: (v: boolean) => void;

  sendMessage: (body: string, attachment?: MessageAttachment) => Promise<void>;
  uploadChatAttachment: (file: File) => Promise<MessageAttachment>;
  loadServerEmotes: (serverId: string, force?: boolean) => Promise<void>;
  createServerEmote: (serverId: string, name: string, file: File) => Promise<ServerEmote>;
  deleteServerEmote: (serverId: string, emoteId: string) => Promise<void>;
  openLightbox: (item: { url: string; kind: 'image' | 'gif'; name?: string }) => void;
  closeLightbox: () => void;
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
    screenSharing: st.screenSharing,
    speaking,
    edgeOverhearing: false,
    x: 0,
    y: 0,
    joinedAt: new Date().toISOString(),
  };
}

function upsertParticipantInRooms(rooms: Room[], p: Participant): Room[] {
  if (!p.roomId) return rooms;
  // A user occupies exactly one zone at a time: remove from other zones first so
  // hopping between moons or surface never shows duplicate positions.
  return rooms.map((r) => {
    const cleaned = r.participants.filter((x) => x.userId !== p.userId);
    if (r.id !== p.roomId) {
      return cleaned.length === r.participants.length ? r : { ...r, participants: cleaned };
    }
    const prev = r.participants.find((x) => x.userId === p.userId);
    return { ...r, participants: [...cleaned, prev ? { ...prev, ...p } : p] };
  });
}

function removeParticipantFromRooms(rooms: Room[], roomId: string, userId: string): Room[] {
  return rooms.map((r) => (r.id === roomId ? { ...r, participants: r.participants.filter((p) => p.userId !== userId) } : r));
}

// Adds a server to the sidebar list, or merges updated fields into the existing entry.
// Needed for guests visiting a private server: /servers never lists it.
function upsertServerInList(list: Server[], srv: Server): Server[] {
  const idx = list.findIndex((s) => s.id === srv.id);
  if (idx === -1) return [...list, srv];
  const next = list.slice();
  next[idx] = { ...list[idx], ...srv };
  return next;
}

export const useStore = create<StoreState>((set, get) => {
  function persistPref(key: string, val: string) {
    try { localStorage.setItem(key, val); } catch { /* ignore */ }
  }

  function notify(message: string, tone: 'info' | 'error' | 'success' = 'info', action?: { label: string; userId: string; roomId?: string }) {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: { id: `${Date.now()}`, message, tone, ...(action ? { actionLabel: action.label, actionUserId: action.userId, actionRoomId: action.roomId } : {}) } });
    toastTimer = window.setTimeout(() => set({ toast: null }), action ? 8000 : 5200);
  }

  function syncLiveStreamSettings() {
    if (!lk) return;
    const s = get();
    const focus = parseStreamKey(s.focusedStreamKey);
    const identity = focus?.identity || null;
    lk.setFocusedStream(focus?.source === 'screen' ? identity : null);
    lk.setStreamAudioSettings({ volume: s.streamVolume, muted: s.streamMuted });
    lk.setStreamQuality(s.streamQuality);
    const explicit = s.stageOpen
      ? (identity ? [identity] : [])
      : (s.miniStreamOpen && identity ? [identity] : []);
    lk.setExplicitStreams(explicit);
    lk.setVideoSubscriptions(s.stageOpen || s.videoStageWanted, s.miniStreamOpen ? identity : null);
    lk.syncVolumes();
  }

  function zoneIdForParticipant(p: RemoteParticipant | undefined, fallback?: string): string | undefined {
    if (p?.metadata) {
      try {
        const m = JSON.parse(p.metadata);
        if (m?.zoneId || m?.roomId) return String(m.zoneId || m.roomId);
      } catch { /* ignore */ }
    }
    return fallback;
  }

  function applyLiveAudioSettings() {
    const s = get();
    void lk?.applyAudioSettings({
      inputDeviceId: s.inputDeviceId,
      outputDeviceId: s.outputDeviceId,
      cameraDeviceId: s.cameraDeviceId,
      echoCancellation: s.echoCancellation,
      noiseSuppression: s.noiseSuppression,
      autoGainControl: s.autoGainControl,
      voiceBitrate: s.voiceBitrate,
    });
  }

  function connectRealtimeBridge(http: HttpNebulaClient) {
    rt?.close();
    rt = http.connectRealtime(http.getAccessToken() || '', {
      onStatus: (status) => set({ connectionStatus: status === 'connected' ? 'online' : status === 'connecting' ? 'connecting' : 'offline' }),
      onEvent: (event, payload) => handleRealtime(event, payload),
    });
  }

  function cue(kind: SoundCueKind, opts?: { minIntervalMs?: number }) {
    const s = get();
    if (!s.soundCuesEnabled || !s.soundCueToggles[kind]) return;
    void playSoundCue(kind, {
      volume: s.soundCuesVolume,
      outputDeviceId: s.outputDeviceId || undefined,
      minIntervalMs: opts?.minIntervalMs,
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
      const authorId = payload.author?.id || payload.userId;
      if (authorId !== state.user?.id && state.viewMode === 'map' && payload.roomId === state.activeRoomId) {
        cue('text', { minIntervalMs: 900 });
      }
    } else if (event === 'dm.message' && payload.dmId) {
      const key = `dm:${payload.dmId}`;
      const existing = state.messages[key] || [];
      if (!existing.some((m) => m.id === payload.id)) {
        set({ messages: { ...state.messages, [key]: [...existing, payload].slice(-250) } });
        const authorId = payload.author?.id || payload.userId;
        if (authorId !== state.user?.id) cue('text', { minIntervalMs: 900 });
      }
    } else if (event === 'presence.updated') {
      const merged: Participant = { avatarUrl: '', accentColor: '#3A9A6C', micMuted: false, deafened: false, cameraOn: false, screenSharing: false, speaking: false, edgeOverhearing: false, x: 0, y: 0, username: '', displayName: payload.displayName || 'Member', userId: payload.userId, isGuest: Boolean(payload.isGuest), joinedAt: new Date().toISOString(), ...payload };
      // Preserve avatar/accent from existing participant if server payload omitted them.
      const room = state.rooms.find((r) => r.id === payload.roomId);
      const prev = room?.participants.find((p) => p.userId === payload.userId);
      if (prev && !merged.avatarUrl) merged.avatarUrl = prev.avatarUrl;
      if (prev && payload.accentColor === undefined) merged.accentColor = prev.accentColor;
      const nextRooms = upsertParticipantInRooms(state.rooms, merged);
      set({ rooms: nextRooms });
      lk?.syncVolumes();
      // Sound cue when someone enters or leaves a voice zone we can actually hear.
      if (payload.userId !== state.user?.id && state.activeRoomId && Date.now() - roomJoinedAt > 2000) {
        const wasAudible = isUserInRooms(state.rooms, audibleRoomIds(state.rooms, state.activeRoomId), payload.userId);
        const isAudible = isUserInRooms(nextRooms, audibleRoomIds(nextRooms, state.activeRoomId), payload.userId);
        if (!wasAudible && isAudible) cue('userJoin', { minIntervalMs: 200 });
        else if (wasAudible && !isAudible) cue('userLeave', { minIntervalMs: 200 });
      }
    } else if (event === 'presence.left') {
      if (payload.userId !== state.user?.id && state.activeRoomId && Date.now() - roomJoinedAt > 2000) {
        const wasAudible = isUserInRooms(state.rooms, audibleRoomIds(state.rooms, state.activeRoomId), payload.userId);
        if (wasAudible) cue('userLeave', { minIntervalMs: 200 });
      }
      set({ rooms: removeParticipantFromRooms(state.rooms, payload.roomId, payload.userId) });
      lk?.syncVolumes();
    } else if (event === 'bot.updated' && payload.roomId) {
      set({ botByRoom: { ...state.botByRoom, [payload.roomId]: payload as BotState } });
    } else if (event === 'server.roles') {
      const sid = payload.serverId as string;
      if (sid && sid === state.activeServerId) {
        void getClient().listMembers(sid).then((members) => set({ members })).catch(() => {});
      }
      const tid = payload.targetUserId || payload.userId;
      if (!tid || tid === state.user?.id || (sid && sid === state.activeServerId)) {
        void getClient().listServers().then((fresh) => {
          const ids = new Set(fresh.map((s) => s.id));
          const activeId = get().activeServerId;
          // Keep an ephemeral visited private server (guests) that /servers does not list.
          const kept = get().servers.filter((s) => !ids.has(s.id) && s.id === activeId);
          set({ servers: kept.length ? [...fresh, ...kept] : fresh });
        }).catch(() => {});
      }
      if (payload.removed && tid === state.user?.id && sid === state.activeServerId) {
        notify('You were removed from a server you were viewing.', 'info');
      }
    } else if (event === 'server.updated') {
      void getClient().listServers().then((servers) => set({ servers })).catch(() => {});
    } else if (event === 'dm.thread') {
      void getClient().listDMs().then((dms) => set({ dms })).catch(() => {});
    } else if (event === 'dm.call') {
      notify(`${payload.from} is calling you. Open Direct messages to join.`, 'info');
    } else if (event === 'friend.updated') {
      const prevIds = new Set(state.friends.map((f) => f.id));
      void getClient().listFriends().then((friends) => {
        set({ friends });
        if (payload.added && payload.actorId && payload.actorId !== get().user?.id) {
          const added = friends.find((f) => f.id === payload.friendId || f.id === payload.actorId);
          const name = payload.actorName || added?.displayName || 'Someone';
          notify(`${name} added you as a friend`, 'success');
        }
      }).catch(() => {});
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
      screenSharing: s.screenSharing,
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
    presenceTimer = window.setInterval(() => pushPresence(), 8_000);
  }

  function loadSocialForUser(u: User | null) {
    if (!u || u.isGuest) {
      set({ friends: [] });
      return;
    }
    void getClient().listFriends().then((friends) => set({ friends })).catch(() => {});
    void getClient().listDMs().then((dms) => set({ dms })).catch(() => {});
  }

  async function loadServerData(serverId: string) {
    if (!serverId) return;
    const c = getClient();
    const rooms = await c.listRooms(serverId);
    set({ rooms, activeServerId: serverId });
    // Subscribe to all zones of the server so presence updates across planets & moons arrive live.
    for (const r of rooms) rt?.subscribeRoom(r.id);
    if (getClient().kind === 'live') {
      getClient().listMembers(serverId).then((members) => set({ members })).catch(() => set({ members: [] }));
    }
    void get().loadServerEmotes(serverId).catch(() => {});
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
    emotesByServer: {},
    lightbox: null,
    members: [],
    leftCollapsed: localStorage.getItem('nebula.leftCollapsed') === '1',
    rightOpen: true,
    rightTab: (localStorage.getItem('nebula.rightTab') as 'chat' | 'watch') || 'chat',
    rightWidth: clampRightWidth(Number(localStorage.getItem('nebula.rightWidth')) || RIGHT_PANEL_DEFAULT_WIDTH),
    playerOpen: localStorage.getItem('nebula.playerOpen') !== '0',
    reduceEffects: localStorage.getItem('nebula.reduceEffects') === '1',
    volume: Number(localStorage.getItem('nebula.volume') || '0.8'),
    watchVolume: Number(localStorage.getItem('nebula.watchVolume') || '0.7'),
    watchMuted: false,
    musicAudioLoading: false,
    musicAudioError: null,
    musicNeedsTap: false,
    mp3Status: null,
    inputDeviceId: localStorage.getItem('nebula.inputDeviceId') || '',
    outputDeviceId: localStorage.getItem('nebula.outputDeviceId') || '',
    cameraDeviceId: localStorage.getItem('nebula.cameraDeviceId') || '',
    echoCancellation: localStorage.getItem('nebula.echoCancellation') !== '0',
    noiseSuppression: localStorage.getItem('nebula.noiseSuppression') !== '0',
    autoGainControl: localStorage.getItem('nebula.autoGainControl') !== '0',
    voiceBitrate: Number(localStorage.getItem('nebula.voiceBitrate') || '32'),
    musicDucking: localStorage.getItem('nebula.musicDucking') !== '0',
    musicDuckLevel: Number(localStorage.getItem('nebula.musicDuckLevel') || '0.28'),
    musicThumbnails: localStorage.getItem('nebula.musicThumbnails') !== '0',
    soundCuesEnabled: localStorage.getItem('nebula.soundCuesEnabled') !== '0',
    soundCuesVolume: Number(localStorage.getItem('nebula.soundCuesVolume') || '0.5'),
    soundCueToggles: loadSoundCueToggles(),
    accentTheme: localStorage.getItem(ACCENT_THEME_KEY) || '#3A9A6C',
    uiZoom: Number(localStorage.getItem('nebula.uiZoom') || '100'),
    playerPos: loadPlayerPos(),
    settingsTab: 'voice',
    serverSettingsTab: 'overview',
    userAudioPrefs: loadUserAudioPrefs(),
    friends: [],
    userMenu: null,
    connectionError: null,
    messagesLoading: false,
    pingMs: null,
    muted: false,
    deafened: false,
    cameraOn: false,
    screenSharing: false,
    screenShareHasAudio: false,
    screenShareOptions: loadScreenShareOptions(),
    screenShareModalOpen: false,
    streamVolume: Number(localStorage.getItem('nebula.streamVolume') || '1'),
    streamMuted: localStorage.getItem('nebula.streamMuted') === '1',
    streamQuality: (['auto', 'high', 'medium', 'low'].includes(localStorage.getItem('nebula.streamQuality') || '') ? localStorage.getItem('nebula.streamQuality') : 'auto') as StreamViewQuality,
    focusedStreamKey: null,
    miniStreamOpen: false,
    pushToTalk: localStorage.getItem('nebula.pushToTalk') === '1',
    hotkeys: loadHotkeys(),
    holdingTalk: false,
    speakingSelf: false,
    edgeOverhearing: false,
    selfOffset: { x: 0, y: 0 },
    liveKitConnected: false,
    mediaError: null,
    stageOpen: false,
    videoStageWanted: false,
    openModal: { auth: false, serverHub: false, room: false, profile: false, settings: false, startDM: false, members: false, serverSettings: false },
    profileUser: null,
    serverHubTab: 'discover',
    serverHubInvite: '',
    toast: null,

    boot: async () => {
      applyAccentTheme(get().accentTheme);
      applyUiZoom(get().uiZoom);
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
          loadSocialForUser(restored.user);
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
          activeRoomId: null, messages: {}, botByRoom: {}, emotesByServer: {}, lightbox: null, viewMode: 'map', activeDMId: null,
          servers: [],
        });
        loadSocialForUser(auth.user);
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
    openSettings: (tab) => set({ settingsTab: tab || get().settingsTab, openModal: { ...get().openModal, settings: true } }),
    openServerSettings: (tab) => set({ serverSettingsTab: tab || get().serverSettingsTab, openModal: { ...get().openModal, serverSettings: true } }),
    setInputDevice: (deviceId) => { persistPref('nebula.inputDeviceId', deviceId); set({ inputDeviceId: deviceId }); applyLiveAudioSettings(); },
    setOutputDevice: (deviceId) => { persistPref('nebula.outputDeviceId', deviceId); set({ outputDeviceId: deviceId }); applyLiveAudioSettings(); },
    setCameraDevice: (deviceId) => { persistPref('nebula.cameraDeviceId', deviceId); set({ cameraDeviceId: deviceId }); applyLiveAudioSettings(); },
    setAudioProcessing: (patch) => {
      const cur = get();
      const next = { echoCancellation: cur.echoCancellation, noiseSuppression: cur.noiseSuppression, autoGainControl: cur.autoGainControl, voiceBitrate: cur.voiceBitrate, ...patch };
      persistPref('nebula.echoCancellation', next.echoCancellation ? '1' : '0');
      persistPref('nebula.noiseSuppression', next.noiseSuppression ? '1' : '0');
      persistPref('nebula.autoGainControl', next.autoGainControl ? '1' : '0');
      persistPref('nebula.voiceBitrate', String(next.voiceBitrate));
      set(next);
      applyLiveAudioSettings();
    },
    setMusicDucking: (v) => { persistPref('nebula.musicDucking', v ? '1' : '0'); set({ musicDucking: v }); },
    setMusicDuckLevel: (v) => { persistPref('nebula.musicDuckLevel', String(v)); set({ musicDuckLevel: v }); },
    setMusicThumbnails: (v) => { persistPref('nebula.musicThumbnails', v ? '1' : '0'); set({ musicThumbnails: v }); },
    setSoundCuesEnabled: (v) => { persistPref('nebula.soundCuesEnabled', v ? '1' : '0'); set({ soundCuesEnabled: v }); },
    setSoundCuesVolume: (v) => {
      const clamped = Math.max(0, Math.min(1, v));
      persistPref('nebula.soundCuesVolume', String(clamped));
      set({ soundCuesVolume: clamped });
    },
    setSoundCueToggle: (kind, v) => {
      const next = { ...get().soundCueToggles, [kind]: v };
      persistPref('nebula.soundCueToggles', JSON.stringify(next));
      set({ soundCueToggles: next });
    },
    previewSoundCue: (kind) => {
      const s = get();
      void playSoundCue(kind, { volume: s.soundCuesVolume, outputDeviceId: s.outputDeviceId || undefined, force: true });
    },
    setAccentTheme: (color) => { persistPref(ACCENT_THEME_KEY, color); applyAccentTheme(color); set({ accentTheme: color }); },
    setUiZoom: (zoom) => { persistPref('nebula.uiZoom', String(zoom)); applyUiZoom(zoom); set({ uiZoom: zoom }); },
    setRightWidth: (width) => {
      const clamped = clampRightWidth(width);
      persistPref('nebula.rightWidth', String(clamped));
      set({ rightWidth: clamped });
    },
    setPlayerOpen: (open) => {
      persistPref('nebula.playerOpen', open ? '1' : '0');
      set({ playerOpen: open });
    },
    setPlayerPos: (pos) => {
      if (pos) persistPref('nebula.playerPos', JSON.stringify(pos));
      else { try { localStorage.removeItem('nebula.playerPos'); } catch { /* ignore */ } }
      set({ playerPos: pos });
    },
    loadMembers: async (serverId) => {
      const sid = serverId || get().activeServerId;
      if (!sid || getClient().kind !== 'live') return;
      try { const members = await getClient().listMembers(sid); set({ members }); } catch { /* ignore */ }
    },
    setMemberRole: async (serverId, userId, role) => {
      try {
        const items = await getClient().setMemberRole(serverId, userId, role);
        if (get().activeServerId === serverId) set({ members: items });
        if (userId === get().user?.id) {
          const servers = await getClient().listServers().catch(() => get().servers);
          set({ servers });
        }
        notify(role === 'admin' ? 'Member promoted to Admin' : 'Member set to Member', 'success');
        return true;
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not update role.', 'error');
        return false;
      }
    },
    assignRole: async (serverId, usernameOrId, role) => {
      try {
        const items = await getClient().assignRole(serverId, { usernameOrId: usernameOrId.trim().replace(/^@/, ''), role });
        if (get().activeServerId === serverId) set({ members: items });
        notify(`${usernameOrId.replace(/^@/, '')} is now ${role === 'admin' ? 'an Admin' : 'a Member'}`, 'success');
        return true;
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not assign role.', 'error');
        return false;
      }
    },
    updateServerSettings: async (serverId, patch) => {
      try {
        const updated = await getClient().updateServer(serverId, patch);
        set({ servers: get().servers.map((sv) => (sv.id === serverId ? { ...sv, ...updated } : sv)) });
        notify('Server settings saved', 'success');
        return true;
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not update server.', 'error');
        return false;
      }
    },
    kickMember: async (serverId, userId) => {
      try {
        await getClient().kickMember(serverId, userId);
        await get().loadMembers(serverId);
        notify('Member removed from server', 'info');
        return true;
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not remove member.', 'error');
        return false;
      }
    },
    logoutAccount: async () => {
      if (lk) { await lk.disconnect().catch(() => {}); lk = null; lkPlanetId = null; }
      await getClient().logout().catch(() => {});
      if (getClient().kind === 'live') getLiveClient().clearTokens();
      rt?.close(); rt = null;
      set({
        user: null, session: null, friends: [], dms: [], messages: {}, botByRoom: {}, emotesByServer: {}, lightbox: null,
        activeRoomId: null, activeServerId: null, rooms: [], servers: [], liveKitConnected: false,
        openModal: { ...get().openModal, settings: false, profile: false },
      });
      await get().boot();
    },
    setUserVolume: (userId, volume) => {
      const clean = Math.max(0, Math.min(2, Number.isFinite(volume) ? volume : 1));
      const prev = get().userAudioPrefs[userId] || { volume: 1, muted: false };
      const nextPrefs = { ...get().userAudioPrefs, [userId]: { ...prev, volume: clean } };
      persistPref('nebula.userAudioPrefs', JSON.stringify(nextPrefs));
      set({ userAudioPrefs: nextPrefs });
      lk?.syncVolumes();
    },
    toggleUserMute: (userId) => {
      const prev = get().userAudioPrefs[userId] || { volume: 1, muted: false };
      const nextPrefs = { ...get().userAudioPrefs, [userId]: { ...prev, muted: !prev.muted } };
      persistPref('nebula.userAudioPrefs', JSON.stringify(nextPrefs));
      set({ userAudioPrefs: nextPrefs });
      lk?.syncVolumes();
    },
    loadFriends: async () => {
      if (get().user?.isGuest) { set({ friends: [] }); return; }
      try {
        const friends = await getClient().listFriends();
        set({ friends });
      } catch { /* ignore */ }
    },
    addFriend: async (userId) => {
      if (get().user?.isGuest) {
        notify('Sign in with an account to add friends.', 'info');
        set({ openModal: { ...get().openModal, auth: true } });
        return;
      }
      try {
        const friends = await getClient().addFriend(userId);
        set({ friends });
        notify('Added to friends', 'success');
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not add friend.', 'error');
      }
    },
    removeFriend: async (userId) => {
      try {
        const friends = await getClient().removeFriend(userId);
        set({ friends });
        notify('Removed from friends', 'info');
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not remove friend.', 'error');
      }
    },
    openUserMenu: (x, y, user) => set({ userMenu: { x, y, user } }),
    closeUserMenu: () => { if (get().userMenu) set({ userMenu: null }); },
    openMusicPanel: () => {
      persistPref('nebula.rightTab', 'watch');
      set({ viewMode: 'map', rightTab: 'watch', rightOpen: true });
    },
    controlMusic: async (action, opts) => {
      const activeRoomId = get().activeRoomId;
      if (!activeRoomId) return;
      try {
        const st = await getClient().botControl(activeRoomId, action, opts);
        set({ botByRoom: { ...get().botByRoom, [activeRoomId]: st } });
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Playback control failed', 'error');
      }
    },
    openDMWithUser: async (userId, username) => {
      if (get().user?.isGuest) {
        notify('Private messages require an account.', 'info');
        set({ openModal: { ...get().openModal, auth: true }, userMenu: null });
        return;
      }
      try {
        const t = await getClient().openDM({ userId, username });
        const dms = await getClient().listDMs().catch(() => [t]);
        set({ dms, viewMode: 'dm', activeDMId: t.id, rightOpen: false, userMenu: null, openModal: { ...get().openModal, startDM: false } });
        rt?.subscribeDM(t.id);
        const messages = await getClient().listDMMessages(t.id);
        set({ messages: { ...get().messages, [`dm:${t.id}`]: messages } });
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not open conversation.', 'error');
      }
    },
    toggleLeftCollapsed: () => {
      const v = !get().leftCollapsed;
      persistPref('nebula.leftCollapsed', v ? '1' : '0');
      set({ leftCollapsed: v });
    },
    setRightTab: (tab) => { persistPref('nebula.rightTab', tab); set({ rightTab: tab, rightOpen: true }); },
    setHoveredRoom: (id) => set({ hoveredRoomId: id }),
    setStageOpen: (v) => {
      set({ stageOpen: v, videoStageWanted: v, ...(v ? { miniStreamOpen: false } : {}) });
      syncLiveStreamSettings();
    },

    refreshRooms: async () => {
      const sid = get().activeServerId;
      if (!sid) return;
      try {
        const rooms = await getClient().listRooms(sid);
        // Preserve live WebSocket presence arrays so a slower REST snapshot never
        // overwrites fresher room movement. Only static room metadata is refreshed.
        const prev = get().rooms;
        const merged = rooms.map((r) => {
          const existing = prev.find((x) => x.id === r.id);
          return existing ? { ...r, participants: existing.participants } : r;
        });
        set({ rooms: merged });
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
          set({ servers: upsertServerInList(get().servers, res.server) });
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
      roomJoinedAt = Date.now();
      if (!opts?.initial && prevZoneId !== roomId) cue('selfJoin');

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
        ...(!canReuseLiveKit ? { screenSharing: false, screenShareHasAudio: false, miniStreamOpen: false } : {}),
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
            lk.setStreamFilter(makeFilter(parentPlanetId));
            await lk.updateZone(myZoneMeta);
            syncLiveStreamSettings();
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
            onScreenShareChanged: (sharing, hasAudio) => {
              if (get().screenSharing !== sharing || get().screenShareHasAudio !== hasAudio) {
                set({ screenSharing: sharing, screenShareHasAudio: hasAudio, ...(!sharing ? { screenShareModalOpen: false } : {}) });
                pushPresence();
              }
            },
            onRemoteScreenSharePublished: (identity, displayName) => {
              if (identity === get().user?.id) return;
              // Avoid a burst of notifications for streams that were already live when joining.
              if (Date.now() - roomJoinedAt < 3000) return;
              const last = recentStreamNotifications.get(identity) || 0;
              if (Date.now() - last < 30_000) return;
              recentStreamNotifications.set(identity, Date.now());
              const rp = lk?.room.remoteParticipants.get(identity);
              const rid = zoneIdForParticipant(rp, get().activeRoomId || undefined);
              const knownName = get().rooms.reduce<string | undefined>((found, r) => found || r.participants.find((pt) => pt.userId === identity)?.displayName, undefined);
              const cleanName = knownName || (displayName && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(displayName) ? displayName : 'Someone');
              notify(`${cleanName} started sharing their screen`, 'info', { label: 'Watch stream', userId: identity, roomId: rid });
            },
            onDisconnected: () => { set({ liveKitConnected: false, screenSharing: false, screenShareHasAudio: false }); lkPlanetId = null; },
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
              return { muted: st2.watchMuted || st2.deafened, deafened: st2.deafened, volume: st2.watchVolume * (speechActive && st2.musicDucking ? st2.musicDuckLevel : 1) };
            }
            const up = st2.userAudioPrefs[identity];
            return { muted: st2.deafened || Boolean(up?.muted), deafened: st2.deafened, volume: st2.volume * (up ? up.volume : 1) };
          });
          session.setAudioFilter(makeFilter(parentPlanetId));
          session.setStreamFilter(makeFilter(parentPlanetId));
          lk = session;
          lkPlanetId = parentPlanetId;
          await session.applyAudioSettings({
            inputDeviceId: get().inputDeviceId, outputDeviceId: get().outputDeviceId,
            echoCancellation: get().echoCancellation, noiseSuppression: get().noiseSuppression,
            autoGainControl: get().autoGainControl, voiceBitrate: get().voiceBitrate,
          });
          await session.connect(tok.url, tok.token, !get().muted && !get().pushToTalk, myZoneMeta);
          if (get().activeRoomId) {
            set({ liveKitConnected: true, screenSharing: false, screenShareHasAudio: false });
            if (get().cameraOn) void session.setCamera(true);
            syncLiveStreamSettings();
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
      set({
        activeRoomId: null, liveKitConnected: false, cameraOn: false, screenSharing: false,
        screenShareHasAudio: false, screenShareModalOpen: false, speakingSelf: false,
        stageOpen: false, miniStreamOpen: false, videoStageWanted: false, focusedStreamKey: null,
      });
      if (rid) cue('selfLeave');
    },

    setVideoStageWanted: (want) => {
      set({ videoStageWanted: want, stageOpen: want, ...(want ? { miniStreamOpen: false } : {}) });
      syncLiveStreamSettings();
    },

    setMuted: async (m) => {
      const prevMuted = get().muted;
      const nextMuted = Boolean(m || get().deafened);
      set({ muted: nextMuted });
      if (prevMuted !== nextMuted) cue(nextMuted ? 'mute' : 'unmute');
      if (lk && getClient().kind === 'live') {
        const st = get();
        await lk.setMic(!st.muted && !st.deafened && (!st.pushToTalk || st.holdingTalk));
      }
      pushPresence();
    },

    setDeafened: async (d) => {
      const prevDeaf = get().deafened;
      set({ deafened: d, muted: d ? true : get().muted });
      if (prevDeaf !== d) cue(d ? 'deafen' : 'undeafen');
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
      set({ cameraOn: next, stageOpen: true, miniStreamOpen: false, videoStageWanted: true });
      syncLiveStreamSettings();
      pushPresence();
    },

    toggleScreenShare: async () => {
      if (get().screenSharing) {
        await get().stopScreenShare();
      } else {
        await get().startScreenShare();
      }
    },

    startScreenShare: async (patch, restart = false) => {
      const options = normalizeScreenShareOptions({ ...get().screenShareOptions, ...patch });
      saveScreenShareOptions(options);
      set({ screenShareOptions: options });

      if (getClient().kind !== 'live') {
        set({ screenSharing: true, screenShareHasAudio: options.audio, screenShareModalOpen: false, stageOpen: true, videoStageWanted: true });
        notify('Demo mode: your stream status is visible in this preview.', 'info');
        return true;
      }

      if (!get().activeRoomId && !(get().viewMode === 'dm' && get().liveKitConnected)) {
        notify('Join a voice planet or moon before sharing your screen.', 'info');
        return false;
      }

      if (!lk || !get().liveKitConnected) {
        if (get().activeRoomId) await get().joinRoom(get().activeRoomId!);
      }
      if (!lk || !get().liveKitConnected) {
        notify('Voice is still connecting. Try sharing again in a moment.', 'info');
        return false;
      }

      const ok = await lk.setScreenShare(true, options, restart);
      const state = lk.getLocalScreenShareState();
      if (!ok) {
        set({ screenSharing: state.sharing, screenShareHasAudio: state.hasAudio });
        pushPresence();
        return false;
      }

      const localId = lk.localParticipant?.identity || get().user?.id || 'local';
      set({
        screenSharing: true,
        screenShareHasAudio: state.hasAudio,
        screenShareModalOpen: false,
        stageOpen: true,
        miniStreamOpen: false,
        videoStageWanted: true,
        focusedStreamKey: screenStreamKey(localId),
      });
      syncLiveStreamSettings();
      pushPresence();
      if (options.audio && !state.hasAudio) {
        notify('Your screen is live, but without audio. Share a browser tab or your entire screen for sound.', 'info');
      } else {
        notify('You are live. Others can click Watch in the sidebar or Live banner.', 'success');
      }
      return true;
    },

    stopScreenShare: async () => {
      if (lk) await lk.setScreenShare(false);
      set({ screenSharing: false, screenShareHasAudio: false });
      pushPresence();
    },

    setScreenShareModalOpen: (open) => set({ screenShareModalOpen: open }),

    updateScreenShareOptions: (patch) => {
      const next = normalizeScreenShareOptions({ ...get().screenShareOptions, ...patch });
      saveScreenShareOptions(next);
      set({ screenShareOptions: next });
      if (get().screenSharing && lk) void lk.updateScreenShareSettings(next);
    },

    setStreamVolume: (v) => {
      const volume = Math.max(0, Math.min(2, Number.isFinite(v) ? v : 1));
      persistPref('nebula.streamVolume', String(volume));
      set({ streamVolume: volume, ... (volume > 0 && get().streamMuted ? { streamMuted: false } : {}) });
      lk?.setStreamAudioSettings({ volume, muted: get().streamMuted });
    },

    setStreamMuted: (muted) => {
      set({ streamMuted: Boolean(muted) });
      lk?.setStreamAudioSettings({ muted: Boolean(muted) });
    },

    setStreamQuality: (q) => {
      persistPref('nebula.streamQuality', q);
      set({ streamQuality: q });
      lk?.setStreamQuality(q);
    },

    focusStream: (key) => {
      set({ focusedStreamKey: key });
      syncLiveStreamSettings();
    },

    watchStream: async (userId, roomId, serverId) => {
      const inferredServerId = roomId ? get().rooms.find((r) => r.id === roomId)?.serverId : undefined;
      const targetServerId = serverId || inferredServerId;
      if (targetServerId && targetServerId !== get().activeServerId) {
        await get().selectServer(targetServerId);
      }

      const targetRoom = roomId ? get().rooms.find((r) => r.id === roomId) : undefined;
      const targetZoneId = targetRoom?.id || (roomId && get().rooms.some((r) => r.id === roomId) ? roomId : undefined);
      set({
        focusedStreamKey: screenStreamKey(userId),
        stageOpen: true,
        miniStreamOpen: false,
        videoStageWanted: true,
        ...(targetZoneId ? { viewMode: 'map' as const } : {}),
      });

      if (targetZoneId && targetZoneId !== get().activeRoomId) {
        await get().joinRoom(targetZoneId);
      } else if (!get().liveKitConnected && get().activeRoomId) {
        await get().joinRoom(get().activeRoomId!);
      }
      syncLiveStreamSettings();
    },

    closeStage: () => {
      set({ stageOpen: false, miniStreamOpen: false, videoStageWanted: false });
      syncLiveStreamSettings();
    },

    minimizeStage: () => {
      const s = get();
      let key = s.focusedStreamKey;
      if (!parseStreamKey(key)) {
        const firstSharer = lk?.participants.find((p) => {
          const pub = p.getTrackPublication(Track.Source.ScreenShare);
          return Boolean(pub?.track && !pub.isMuted);
        });
        if (firstSharer) key = screenStreamKey(firstSharer.identity);
      }
      if (!key) {
        get().closeStage();
        return;
      }
      set({ focusedStreamKey: key, stageOpen: false, miniStreamOpen: true, videoStageWanted: false });
      syncLiveStreamSettings();
    },

    expandStage: () => {
      set({ stageOpen: true, miniStreamOpen: false, videoStageWanted: true });
      syncLiveStreamSettings();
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

    sendMessage: async (body, attachment) => {
      const trimmed = body.trim();
      if (!trimmed && !attachment) return;
      const s = get();
      if (s.viewMode === 'dm' && s.activeDMId) {
        const m = await getClient().sendDMMessage(s.activeDMId, trimmed, attachment);
        const key = `dm:${s.activeDMId}`;
        set({ messages: { ...s.messages, [key]: [...(s.messages[key] || []).filter((x) => x.id !== m.id), m] } });
      } else if (s.activeRoomId) {
        const m = await getClient().sendMessage(s.activeRoomId, trimmed, attachment);
        const key = `room:${s.activeRoomId}`;
        set({ messages: { ...get().messages, [key]: [...(get().messages[key] || []).filter((x) => x.id !== m.id), m] } });
      }
    },

    uploadChatAttachment: (file) => getClient().uploadChatAttachment(file),

    loadServerEmotes: async (serverId, force = false) => {
      if (!serverId) return;
      if (!force && get().emotesByServer[serverId]) return;
      try {
        const items = await getClient().listEmotes(serverId);
        set({ emotesByServer: { ...get().emotesByServer, [serverId]: items } });
      } catch { /* picker simply shows no emotes for inaccessible servers */ }
    },

    createServerEmote: async (serverId, name, file) => {
      const emote = await getClient().createEmote(serverId, name, file);
      const cur = get().emotesByServer[serverId] || [];
      const next = [...cur.filter((e) => e.id !== emote.id), emote].sort((a, b) => a.name.localeCompare(b.name));
      set({ emotesByServer: { ...get().emotesByServer, [serverId]: next } });
      return emote;
    },

    deleteServerEmote: async (serverId, emoteId) => {
      await getClient().deleteEmote(serverId, emoteId);
      const cur = get().emotesByServer[serverId] || [];
      set({ emotesByServer: { ...get().emotesByServer, [serverId]: cur.filter((e) => e.id !== emoteId) } });
    },

    openLightbox: (item) => set({ lightbox: item }),
    closeLightbox: () => set({ lightbox: null }),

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
        const looksUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(usernameOrId.trim());
        if (looksUUID) {
          const t = await getClient().openDM({ userId: usernameOrId.trim() });
          const dms = await getClient().listDMs().catch(() => [t]);
          set({ dms, viewMode: 'dm', activeDMId: t.id, openModal: { ...get().openModal, startDM: false } });
          rt?.subscribeDM(t.id);
          const messages = await getClient().listDMMessages(t.id);
          set({ messages: { ...get().messages, [`dm:${t.id}`]: messages } });
          return;
        }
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
        roomJoinedAt = Date.now();
        const { LiveKitSession: LiveKitSessionCtor } = await import('@/services/livekit-session');
        const session = new LiveKitSessionCtor({
          onParticipantsChanged: () => set((s) => ({ rooms: [...s.rooms] })),
          onRemoteJoined: (identity) => {
            if (identity.startsWith('nebula-bot') || Date.now() - roomJoinedAt < 2500) return;
            cue('userJoin', { minIntervalMs: 200 });
          },
          onRemoteLeft: (identity) => {
            if (identity.startsWith('nebula-bot') || Date.now() - roomJoinedAt < 2500) return;
            cue('userLeave', { minIntervalMs: 200 });
          },
          onScreenShareChanged: (sharing, hasAudio) => {
            if (get().screenSharing !== sharing || get().screenShareHasAudio !== hasAudio) {
              set({ screenSharing: sharing, screenShareHasAudio: hasAudio });
            }
          },
          onRemoteScreenSharePublished: (identity, displayName) => {
            if (identity === get().user?.id || Date.now() - roomJoinedAt < 3000) return;
            const last = recentStreamNotifications.get(identity) || 0;
            if (Date.now() - last < 30_000) return;
            recentStreamNotifications.set(identity, Date.now());
            const cleanName = displayName && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(displayName) ? displayName : 'Someone';
            notify(`${cleanName} started sharing their screen`, 'info', { label: 'Watch stream', userId: identity });
          },
          onDisconnected: () => set({ liveKitConnected: false, cameraOn: false, screenSharing: false, screenShareHasAudio: false, stageOpen: false, miniStreamOpen: false }),
          onError: (msg) => notify(msg, 'error'),
        });
        lk = session;
        session.setAudioMetaResolver((identity) => {
          const up = get().userAudioPrefs[identity];
          return { muted: get().deafened || Boolean(up?.muted), deafened: get().deafened, volume: get().volume * (up ? up.volume : 1) };
        });
        await session.applyAudioSettings({
          inputDeviceId: get().inputDeviceId, outputDeviceId: get().outputDeviceId,
          echoCancellation: get().echoCancellation, noiseSuppression: get().noiseSuppression,
          autoGainControl: get().autoGainControl, voiceBitrate: get().voiceBitrate,
        });
        await session.connect(tok.url, tok.token, !get().muted);
        if (video) await session.setCamera(true);
        set({ liveKitConnected: true, cameraOn: video, stageOpen: true, miniStreamOpen: false, videoStageWanted: true, viewMode: 'dm', activeDMId: dmId });
        syncLiveStreamSettings();
        cue('selfJoin');
        notify(video ? 'Video call connected' : 'Private voice call connected', 'success');
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Call failed to connect.', 'error');
      }
    },

    closeCallStage: async () => {
      if (get().viewMode === 'dm') {
        const hadCall = Boolean(lk) || get().liveKitConnected;
        if (lk) { await lk.disconnect().catch(() => {}); lk = null; }
        set({ liveKitConnected: false, cameraOn: false, screenSharing: false, screenShareHasAudio: false, stageOpen: false, miniStreamOpen: false, videoStageWanted: false });
        if (hadCall) cue('selfLeave');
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
        if (!user.isGuest) {
          set({ dms: await http.listDMs() });
          loadSocialForUser(user);
        }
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
        loadSocialForUser(resp.user);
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
      set({ mode: 'demo', connectionStatus: 'demo', connectionError: null, pingMs: null, user: me.user, session: me.session, servers, screenSharing: false, screenShareHasAudio: false, liveKitConnected: false, openModal: { ...get().openModal, auth: false } });
      await loadServerData(servers[0].id);
      await enterInitialRoom();
    },
  };
});

export { upsertParticipantInRooms };
