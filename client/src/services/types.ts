import type {
  AuthResponse,
  BotSearchResponse,
  BotState,
  DMThread,
  GifSearchResponse,
  Message,
  MessageAttachment,
  MP3Status,
  Participant,
  PresencePatch,
  Room,
  Server,
  ServerEmote,
  ServerMember,
  SessionInfo,
  User,
  VoiceTokenResponse,
} from '@/types/models';

export interface YouTubeProxyStatus {
  configured: boolean;
  source: 'saved' | 'env' | '';
  proxy?: string;
  updatedAt?: number;
}

export interface AdminSystemInfo {
  uptimeSeconds: number;
  now: string;
  goVersion: string;
  numCpu: number;
  goroutines: number;
  memoryAllocMb: number;
  memorySysMb: number;
}

export interface AdminCounts {
  usersTotal: number;
  usersRegistered: number;
  usersGuests: number;
  superusers: number;
  usersOnline: number;
  servers: number;
  rooms: number;
  activeRooms: number;
  messages: number;
  botItems: number;
}

export interface AdminHealth {
  databaseOk: boolean;
  databaseLatencyMs: number;
  redisOk: boolean;
  redisLatencyMs: number;
}

export interface AdminMusicInfo {
  cachedFiles: number;
  cacheBytes: number;
  maxBytes: number;
  jobsRunning: number;
  proxy: { configured: boolean; source: string; proxy?: string };
}

export interface AdminOverview {
  system: AdminSystemInfo;
  counts: AdminCounts;
  health: AdminHealth;
  music: AdminMusicInfo;
}

export interface AdminLogEntry {
  time: string;
  level: string;
  msg: string;
  attrs?: Record<string, string>;
}

export interface AdminLogsResult {
  items: AdminLogEntry[];
  bufferSize: number;
  capacity: number;
}

export interface AdminServerInfo {
  id: string;
  name: string;
  isPublic: boolean;
  inviteCode: string;
  ownerUsername: string;
  ownerDisplayName: string;
  memberCount: number;
  roomCount: number;
  createdAt: string;
}

export interface AdminCacheClearResult {
  filesRemoved: number;
  bytesFreed: number;
  music: AdminMusicInfo;
}

export type BotControlAction = 'play' | 'pause' | 'seek' | 'next' | 'ended' | 'remove' | 'clear' | 'play_item' | 'repeat' | 'shuffle';
export type BotControlOpts = { positionMs?: number; itemId?: string; repeatMode?: 'off' | 'all' | 'one'; shuffle?: boolean };

export interface RealtimeHandlers {
  onEvent: (event: string, payload: any) => void;
  onStatus?: (status: 'connecting' | 'connected' | 'disconnected') => void;
}

export interface RealtimeConnection {
  subscribeRoom(roomId: string): void;
  unsubscribeRoom(roomId: string): void;
  sendPresence(patch: PresencePatch): void;
  leaveRoom(roomId: string): void;
  subscribeDM(dmId: string): void;
  close(): void;
}

export interface NebulaClient {
  readonly kind: 'live' | 'demo';
  getOrigin(): string;

  guestLogin(nickname: string): Promise<AuthResponse>;
  register(req: { username: string; displayName: string; password: string }): Promise<AuthResponse>;
  login(req: { username: string; password: string }): Promise<AuthResponse>;
  refresh(refreshToken?: string): Promise<AuthResponse>;
  logout(refreshToken?: string): Promise<void>;

  getMe(): Promise<{ user: User; session: SessionInfo }>;
  updateProfile(patch: Partial<User>): Promise<User>;
  uploadAvatar(file: File): Promise<string>;
  searchUsers(query: string): Promise<User[]>;
  getUser(id: string): Promise<User>;

  listFriends(): Promise<User[]>;
  addFriend(userId: string): Promise<User[]>;
  removeFriend(userId: string): Promise<User[]>;

  listServers(): Promise<Server[]>;
  discoverServers(): Promise<Server[]>;
  resolveInvite(code: string): Promise<Server>;
  createServer(req: { name: string; description: string; isPublic: boolean }): Promise<Server>;
  joinServer(id: string, inviteCode?: string): Promise<Server>;
  visitServer(id: string, inviteCode?: string): Promise<{ server: Server; ephemeral: boolean }>;
  leaveServer(id: string): Promise<void>;
  listMembers(serverId: string): Promise<ServerMember[]>;
  updateServer(serverId: string, patch: { name?: string; description?: string; iconUrl?: string; isPublic?: boolean }): Promise<Server>;
  setMemberRole(serverId: string, userId: string, role: 'admin' | 'member'): Promise<ServerMember[]>;
  assignRole(serverId: string, req: { userId?: string; username?: string; usernameOrId?: string; role: 'admin' | 'member' }): Promise<ServerMember[]>;
  kickMember(serverId: string, userId: string): Promise<void>;
  setSuperuser(req: { userId?: string; usernameOrId?: string; isSuperuser: boolean }): Promise<User>;
  listSuperusers(): Promise<User[]>;
  listAllServers(): Promise<Server[]>;
  getYouTubeProxy(): Promise<YouTubeProxyStatus>;
  saveYouTubeProxy(proxy: string): Promise<YouTubeProxyStatus>;
  deleteYouTubeProxy(): Promise<YouTubeProxyStatus>;
  getAdminOverview(): Promise<AdminOverview>;
  getAdminLogs(opts?: { limit?: number; level?: string; q?: string }): Promise<AdminLogsResult>;
  getAdminServersOverview(): Promise<AdminServerInfo[]>;
  clearMP3Cache(): Promise<AdminCacheClearResult>;

  listRooms(serverId: string): Promise<Room[]>;
  createRoom(serverId: string, name: string, topic: string, moonNames?: string[]): Promise<Room>;
  deleteRoom(roomId: string): Promise<void>;
  getVoiceToken(roomId: string, opts?: { canPublish?: boolean; inviteCode?: string }): Promise<VoiceTokenResponse>;

  listMessages(roomId: string): Promise<Message[]>;
  sendMessage(roomId: string, body: string, attachment?: MessageAttachment): Promise<Message>;
  uploadChatAttachment(file: File): Promise<MessageAttachment>;

  listEmotes(serverId: string): Promise<ServerEmote[]>;
  createEmote(serverId: string, name: string, file: File): Promise<ServerEmote>;
  deleteEmote(serverId: string, emoteId: string): Promise<void>;
  trendingGifs(): Promise<GifSearchResponse>;
  searchGifs(query: string): Promise<GifSearchResponse>;

  getBotState(roomId: string): Promise<BotState>;
  addBotItem(roomId: string, url: string, kind?: 'audio' | 'video', opts?: { playNext?: boolean; title?: string; durationSeconds?: number; thumbnailUrl?: string }): Promise<BotState>;
  botControl(roomId: string, action: BotControlAction, opts?: BotControlOpts): Promise<BotState>;
  voteSkip(roomId: string): Promise<BotState>;
  getBotAudioUrl(roomId: string, itemId?: string, refresh?: boolean): Promise<{ url: string; sourceType: string; durationSeconds?: number }>;
  getMP3Status(roomId: string, itemId?: string): Promise<MP3Status>;
  searchYouTube(query: string, opts?: { music?: boolean }): Promise<BotSearchResponse>;

  listDMs(): Promise<DMThread[]>;
  openDM(req: { userId?: string; username?: string; participantIds?: string[]; title?: string }): Promise<DMThread>;
  listDMMessages(dmId: string): Promise<Message[]>;
  sendDMMessage(dmId: string, body: string, attachment?: MessageAttachment): Promise<Message>;
  getDMCallToken(dmId: string): Promise<VoiceTokenResponse>;

  connectRealtime(token: string, handlers: RealtimeHandlers): RealtimeConnection;
}
