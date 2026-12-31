export interface User {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  bannerUrl: string;
  bio: string;
  pronouns: string;
  customStatus: string;
  accentColor: string;
  isGuest: boolean;
  isSuperuser?: boolean;
  guestExpiresAt?: string | null;
  lastSeenAt: string;
  createdAt: string;
  isOnline?: boolean;
}

export interface SessionInfo {
  isGuest: boolean;
  expiresAt?: string | null;
  limits: string[];
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
  session: SessionInfo;
}

export interface Server {
  id: string;
  name: string;
  slug: string;
  description: string;
  iconUrl: string;
  isPublic: boolean;
  inviteCode: string;
  ownerId: string;
  role?: string;
  joined: boolean;
  memberCount: number;
  createdAt: string;
}

export interface Participant {
  roomId?: string;
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  accentColor: string;
  isGuest: boolean;
  micMuted: boolean;
  deafened: boolean;
  cameraOn: boolean;
  screenSharing?: boolean;
  speaking: boolean;
  edgeOverhearing: boolean;
  x: number;
  y: number;
  joinedAt: string;
}

export interface Room {
  id: string;
  serverId: string;
  name: string;
  topic: string;
  kind: 'planet' | 'moon' | string;
  parentId?: string | null;
  position: number;
  maxParticipants: number;
  spatialX: number;
  spatialY: number;
  sizeTier: number;
  createdAt: string;
  participants: Participant[];
  serverIsPublic: boolean;
  liveKitRoom: string;
}

export type AttachmentKind = 'image' | 'gif' | 'sticker' | 'file';

export interface MessageAttachment {
  id?: string;
  url: string;
  kind: AttachmentKind;
  name?: string;
  size?: number;
  mime?: string;
}

export interface Message {
  id: string;
  roomId?: string;
  dmId?: string;
  author: User;
  body: string;
  attachmentUrl?: string;
  attachment?: MessageAttachment;
  createdAt: string;
  editedAt?: string;
}

export interface ServerEmote {
  id: string;
  serverId: string;
  name: string;
  url: string;
  createdBy?: string;
  createdAt: string;
}

export interface GifItem {
  id: string;
  title: string;
  url: string;
  preview: string;
  width?: number;
  height?: number;
}

export interface GifSearchResponse {
  state: 'ok' | 'not_configured' | 'unavailable';
  items: GifItem[];
  message?: string;
}

export interface BotItem {
  id: string;
  roomId: string;
  sourceType: 'youtube' | 'media';
  sourceId: string;
  title: string;
  thumbnailUrl: string;
  durationSeconds: number;
  kind: 'audio' | 'video';
  addedBy: string;
  addedByName: string;
  position: number;
}

export interface BotState {
  roomId: string;
  currentItem: BotItem | null;
  isPlaying: boolean;
  positionMs: number;
  queue: BotItem[];
  skipVotes: number;
  skipNeeded: number;
  updatedAt: number;
  repeatMode?: 'off' | 'all' | 'one';
  shuffle?: boolean;
}

export interface MP3Status {
  videoId?: string;
  state: 'idle' | 'queued' | 'converting' | 'ready' | 'error';
  message?: string;
  sizeBytes?: number;
  cached?: boolean;
}

export interface SearchResultItem {
  id: string;
  title: string;
  channel: string;
  thumbnailUrl: string;
  durationSeconds?: number;
}

export interface BotSearchResponse {
  state: 'ok' | 'not_configured' | 'quota_exceeded' | 'unavailable';
  items: SearchResultItem[];
  message?: string;
}

export interface DMThread {
  id: string;
  isGroup: boolean;
  title: string;
  participants: User[];
  updatedAt: string;
  lastMessage?: Message;
}

export interface ServerMember {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  accentColor: string;
  customStatus: string;
  role: string;
  isSuperuser?: boolean;
  isOwner?: boolean;
  isGuest?: boolean;
  joinedAt: string;
}

export interface VoiceTokenResponse {
  token: string;
  url: string;
  room: string;
  roomId?: string;
  zoneId?: string;
  parentPlanetId?: string;
  zoneKind?: 'planet' | 'moon';
  identity: string;
}

export interface PresencePatch {
  roomId: string;
  micMuted: boolean;
  deafened: boolean;
  cameraOn: boolean;
  screenSharing?: boolean;
  speaking: boolean;
  edgeOverhearing: boolean;
  x: number;
  y: number;
}
