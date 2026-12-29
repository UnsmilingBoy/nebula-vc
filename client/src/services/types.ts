import type {
  AuthResponse,
  BotSearchResponse,
  BotState,
  DMThread,
  Message,
  Participant,
  PresencePatch,
  Room,
  Server,
  ServerMember,
  SessionInfo,
  User,
  VoiceTokenResponse,
} from '@/types/models';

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

  listServers(): Promise<Server[]>;
  discoverServers(): Promise<Server[]>;
  resolveInvite(code: string): Promise<Server>;
  createServer(req: { name: string; description: string; isPublic: boolean }): Promise<Server>;
  joinServer(id: string, inviteCode?: string): Promise<Server>;
  visitServer(id: string, inviteCode?: string): Promise<{ server: Server; ephemeral: boolean }>;
  leaveServer(id: string): Promise<void>;
  listMembers(serverId: string): Promise<ServerMember[]>;

  listRooms(serverId: string): Promise<Room[]>;
  createRoom(serverId: string, name: string, topic: string, moonNames?: string[]): Promise<Room>;
  getVoiceToken(roomId: string, opts?: { canPublish?: boolean; inviteCode?: string }): Promise<VoiceTokenResponse>;

  listMessages(roomId: string): Promise<Message[]>;
  sendMessage(roomId: string, body: string, attachmentUrl?: string): Promise<Message>;

  getBotState(roomId: string): Promise<BotState>;
  addBotItem(roomId: string, url: string, kind?: 'audio' | 'video'): Promise<BotState>;
  botControl(roomId: string, action: 'play' | 'pause' | 'seek' | 'next' | 'remove' | 'clear' | 'play_item', opts?: { positionMs?: number; itemId?: string }): Promise<BotState>;
  voteSkip(roomId: string): Promise<BotState>;
  getBotAudioUrl(roomId: string, itemId?: string, refresh?: boolean): Promise<{ url: string; sourceType: string; durationSeconds?: number }>;
  searchYouTube(query: string, opts?: { music?: boolean }): Promise<BotSearchResponse>;

  listDMs(): Promise<DMThread[]>;
  openDM(req: { userId?: string; username?: string; participantIds?: string[]; title?: string }): Promise<DMThread>;
  listDMMessages(dmId: string): Promise<Message[]>;
  sendDMMessage(dmId: string, body: string): Promise<Message>;
  getDMCallToken(dmId: string): Promise<VoiceTokenResponse>;

  connectRealtime(token: string, handlers: RealtimeHandlers): RealtimeConnection;
}
