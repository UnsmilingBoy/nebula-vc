import type {
  AuthResponse, BotSearchResponse, BotState, DMThread, GifSearchResponse, MP3Status, Message, MessageAttachment, PresencePatch,
  Room, Server, ServerEmote, ServerMember, SessionInfo, User, VoiceTokenResponse,
} from '@/types/models';
import type {
  AdminCacheClearResult, AdminLogsResult, AdminOverview, AdminServerInfo, BotControlAction, BotControlOpts,
  NebulaClient, RealtimeConnection, RealtimeHandlers, YouTubeProxyStatus,
} from './types';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, detail: string) {
    super(detail || `Request failed (${status})`);
    this.status = status;
    this.code = code;
  }
}

declare global {
  interface Window {
    go?: { main?: { App?: Record<string, (...args: any[]) => Promise<any>> } };
    runtime?: Record<string, (...args: any[]) => any>;
  }
}

export function isWails(): boolean {
  return typeof window !== 'undefined' && Boolean(window.go?.main?.App);
}

const API_ORIGIN_STORAGE = 'nebula.apiOrigin';
export const DEFAULT_SERVER_ORIGIN = 'https://nebula.sepanta.space';

export function resolveApiOrigin(): string {
  const saved = localStorage.getItem(API_ORIGIN_STORAGE);
  if (saved !== null) return saved.replace(/\/$/, '');
  if (isWails()) {
    return (import.meta.env.VITE_API_URL || 'http://localhost:8080').replace(/\/$/, '');
  }
  return (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
}

export function setStoredApiOrigin(origin: string) {
  localStorage.setItem(API_ORIGIN_STORAGE, origin.replace(/\/$/, ''));
}

/**
 * Accepts domain-only ("nebula.example.com"), full HTTPS URL, LAN http://host:8080, or URLs with /api/v1 pasted in.
 * Returns normalized origin (no trailing slash, no /api/v1 suffix).
 */
export function normalizeServerOrigin(raw: string): string {
  let s = raw.trim();
  if (!s) return '';
  s = s.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error('Enter a valid address like https://nebula.yourdomain.com');
  }
  if (!u.hostname) throw new Error('Server address is missing a domain name.');
  let path = u.pathname.replace(/\/+$/, '');
  path = path.replace(/\/api\/v1$/i, '').replace(/\/api$/i, '').replace(/\/health$/i, '');
  const port = u.port ? `:${u.port}` : '';
  return `${u.protocol}//${u.hostname}${port}${path}`;
}

export class HttpNebulaClient implements NebulaClient {
  readonly kind = 'live' as const;
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private origin: string;
  private refreshPromise: Promise<AuthResponse> | null = null;

  constructor(origin = resolveApiOrigin()) {
    this.origin = origin;
  }

  setOrigin(origin: string) {
    this.origin = origin.replace(/\/$/, '');
    setStoredApiOrigin(this.origin);
  }

  getOrigin(): string {
    return this.origin;
  }

  private base(): string {
    return `${this.origin}/api/v1`;
  }

  private setTokens(access: string | null, refresh: string | null) {
    this.accessToken = access;
    if (refresh !== null) {
      this.refreshToken = refresh;
      if (isWails() && window.go?.main?.App?.SaveSession) {
        void window.go.main.App.SaveSession(refresh);
      } else {
        sessionStorage.setItem('nebula.refresh', refresh);
      }
    }
  }

  clearTokens() {
    this.accessToken = null;
    this.refreshToken = null;
    if (isWails() && window.go?.main?.App?.ClearSession) {
      void window.go.main.App.ClearSession();
    } else {
      sessionStorage.removeItem('nebula.refresh');
    }
  }

  private async raw<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.accessToken) headers.set('Authorization', `Bearer ${this.accessToken}`);

    const res = await fetch(`${this.base()}${path}`, { ...init, headers, credentials: 'include' });
    if (res.status === 401 && retry && !path.startsWith('/auth/')) {
      try {
        await this.refresh();
        return this.raw<T>(path, init, false);
      } catch {
        this.clearTokens();
      }
    }
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(res.status, data.title || 'ERROR', data.detail || 'Request failed.');
    }
    return data as T;
  }

  private async saveAuth(res: AuthResponse): Promise<AuthResponse> {
    this.setTokens(res.accessToken, res.refreshToken);
    return res;
  }

  guestLogin(nickname: string) {
    return this.raw<AuthResponse>('/auth/guest', { method: 'POST', body: JSON.stringify({ nickname }) }, false).then((r) => this.saveAuth(r));
  }

  register(req: { username: string; displayName: string; password: string }) {
    return this.raw<AuthResponse>('/auth/register', { method: 'POST', body: JSON.stringify(req) }, false).then((r) => this.saveAuth(r));
  }

  login(req: { username: string; password: string }) {
    return this.raw<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify(req) }, false).then((r) => this.saveAuth(r));
  }

  refresh(refreshToken?: string): Promise<AuthResponse> {
    if (this.refreshPromise) return this.refreshPromise;
    const token = refreshToken ?? this.refreshToken;
    this.refreshPromise = this.raw<AuthResponse>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify(token ? { refreshToken: token } : {}),
    }, false).then((r) => this.saveAuth(r)).finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  async restoreSession(): Promise<AuthResponse | null> {
    try {
      let stored = this.refreshToken || sessionStorage.getItem('nebula.refresh') || undefined;
      if (!stored && isWails() && window.go?.main?.App?.LoadSession) {
        stored = (await window.go.main.App.LoadSession()) || undefined;
      }
      return await this.refresh(stored);
    } catch {
      return null;
    }
  }

  async logout(refreshToken?: string) {
    const token = refreshToken ?? this.refreshToken;
    try {
      await this.raw('/auth/logout', { method: 'POST', body: JSON.stringify(token ? { refreshToken: token } : {}) }, false);
    } finally {
      this.clearTokens();
    }
  }

  getMe() {
    return this.raw<{ user: User; session: SessionInfo }>('/me');
  }
  updateProfile(patch: Partial<User>) {
    return this.raw<User>('/me', { method: 'PATCH', body: JSON.stringify(patch) });
  }
  async uploadAvatar(file: File): Promise<string> {
    const form = new FormData();
    form.append('file', file);
    const res = await this.raw<{ url: string }>('/uploads/avatar', { method: 'POST', body: form });
    return res.url.startsWith('http') ? res.url : `${this.origin}${res.url}`;
  }
  searchUsers(query: string) {
    return this.raw<{ items: User[] }>(`/users/search?q=${encodeURIComponent(query)}`).then((r) => r.items);
  }
  getUser(id: string) {
    return this.raw<User>(`/users/${encodeURIComponent(id)}`);
  }
  listFriends() {
    return this.raw<{ items: User[] }>('/friends').then((r) => r.items || []);
  }
  addFriend(userId: string) {
    return this.raw<{ items: User[] }>('/friends', { method: 'POST', body: JSON.stringify({ userId }) }).then((r) => r.items || []);
  }
  removeFriend(userId: string) {
    return this.raw<{ items: User[] }>(`/friends/${encodeURIComponent(userId)}`, { method: 'DELETE' }).then((r) => r.items || []);
  }

  listServers() {
    return this.raw<{ items: Server[] }>('/servers').then((r) => r.items);
  }
  discoverServers() {
    return this.raw<{ items: Server[] }>('/servers/discover').then((r) => r.items);
  }
  resolveInvite(code: string) {
    return this.raw<Server>(`/servers/resolve?code=${encodeURIComponent(code)}`);
  }
  createServer(req: { name: string; description: string; isPublic: boolean }) {
    return this.raw<Server>('/servers', { method: 'POST', body: JSON.stringify(req) });
  }
  joinServer(id: string, inviteCode?: string) {
    return this.raw<Server>(`/servers/${id}/join`, { method: 'POST', body: JSON.stringify({ inviteCode: inviteCode || '' }) });
  }
  visitServer(id: string, inviteCode?: string) {
    return this.raw<{ server: Server; ephemeral: boolean }>(`/servers/${id}/visit`, { method: 'POST', body: JSON.stringify({ inviteCode: inviteCode || '' }) });
  }
  leaveServer(id: string) {
    return this.raw<void>(`/servers/${id}/leave`, { method: 'POST' });
  }
  listMembers(serverId: string) {
    return this.raw<{ items: ServerMember[] }>(`/servers/${serverId}/members`).then((r) => r.items || []);
  }
  updateServer(serverId: string, patch: { name?: string; description?: string; iconUrl?: string; isPublic?: boolean }) {
    return this.raw<Server>(`/servers/${serverId}`, { method: 'PATCH', body: JSON.stringify(patch) });
  }
  setMemberRole(serverId: string, userId: string, role: 'admin' | 'member') {
    return this.raw<{ items: ServerMember[] }>(`/servers/${serverId}/members/${userId}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }).then((r) => r.items || []);
  }
  assignRole(serverId: string, req: { userId?: string; username?: string; usernameOrId?: string; role: 'admin' | 'member' }) {
    return this.raw<{ items: ServerMember[] }>(`/servers/${serverId}/roles`, { method: 'POST', body: JSON.stringify(req) }).then((r) => r.items || []);
  }
  kickMember(serverId: string, userId: string) {
    return this.raw<void>(`/servers/${serverId}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  }
  setSuperuser(req: { userId?: string; usernameOrId?: string; isSuperuser: boolean }) {
    return this.raw<User>('/admin/superuser', { method: 'POST', body: JSON.stringify(req) });
  }
  listSuperusers() {
    return this.raw<{ items: User[] }>('/admin/superusers').then((r) => r.items || []);
  }
  listAllServers() {
    return this.raw<{ items: Server[] }>('/admin/servers').then((r) => r.items || []);
  }
  getYouTubeProxy() {
    return this.raw<YouTubeProxyStatus>('/admin/youtube-proxy');
  }
  saveYouTubeProxy(proxy: string) {
    return this.raw<YouTubeProxyStatus>('/admin/youtube-proxy', { method: 'PUT', body: JSON.stringify({ proxy }) });
  }
  deleteYouTubeProxy() {
    return this.raw<YouTubeProxyStatus>('/admin/youtube-proxy', { method: 'DELETE' });
  }
  getAdminOverview() {
    return this.raw<AdminOverview>('/admin/overview');
  }
  getAdminLogs(opts?: { limit?: number; level?: string; q?: string }) {
    const params = new URLSearchParams();
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.level) params.set('level', opts.level);
    if (opts?.q) params.set('q', opts.q);
    const qs = params.toString();
    return this.raw<AdminLogsResult>(`/admin/logs${qs ? `?${qs}` : ''}`);
  }
  getAdminServersOverview() {
    return this.raw<{ items: AdminServerInfo[] }>('/admin/server-overview').then((r) => r.items || []);
  }
  clearMP3Cache() {
    return this.raw<AdminCacheClearResult>('/admin/cache/mp3', { method: 'DELETE' });
  }

  listRooms(serverId: string) {
    return this.raw<{ items: Room[] }>(`/servers/${serverId}/rooms`).then((r) => r.items);
  }
  createRoom(serverId: string, name: string, topic: string, moonNames?: string[]) {
    return this.raw<Room>(`/servers/${serverId}/rooms`, { method: 'POST', body: JSON.stringify({ name, topic, moonNames }) });
  }
  deleteRoom(roomId: string) {
    return this.raw<void>(`/rooms/${roomId}`, { method: 'DELETE' });
  }
  getVoiceToken(roomId: string, opts?: { canPublish?: boolean; inviteCode?: string }) {
    return this.raw<VoiceTokenResponse>(`/rooms/${roomId}/token`, { method: 'POST', body: JSON.stringify(opts || {}) });
  }

  listMessages(roomId: string) {
    return this.raw<{ items: Message[] }>(`/rooms/${roomId}/messages`).then((r) => r.items);
  }
  sendMessage(roomId: string, body: string, attachment?: MessageAttachment) {
    return this.raw<Message>(`/rooms/${roomId}/messages`, { method: 'POST', body: JSON.stringify({ body, attachment: attachment || undefined }) });
  }
  async uploadChatAttachment(file: File): Promise<MessageAttachment> {
    const form = new FormData();
    form.append('file', file);
    const res = await this.raw<MessageAttachment>('/uploads/chat', { method: 'POST', body: form });
    // Keep upload URLs origin-relative; the UI resolves them against the active server origin.
    return res;
  }

  listEmotes(serverId: string) {
    return this.raw<{ items: ServerEmote[] }>(`/servers/${serverId}/emotes`).then((r) => r.items || []);
  }
  async createEmote(serverId: string, name: string, file: File): Promise<ServerEmote> {
    const form = new FormData();
    form.append('name', name);
    form.append('file', file);
    return this.raw<ServerEmote>(`/servers/${serverId}/emotes`, { method: 'POST', body: form });
  }
  deleteEmote(serverId: string, emoteId: string) {
    return this.raw<void>(`/servers/${serverId}/emotes/${encodeURIComponent(emoteId)}`, { method: 'DELETE' });
  }
  trendingGifs() {
    return this.raw<GifSearchResponse>('/gifs/trending');
  }
  searchGifs(query: string) {
    return this.raw<GifSearchResponse>(`/gifs/search?q=${encodeURIComponent(query)}`);
  }

  getBotState(roomId: string) {
    return this.raw<BotState>(`/rooms/${roomId}/bot`);
  }
  addBotItem(roomId: string, url: string, kind?: 'audio' | 'video', opts?: { playNext?: boolean; title?: string; durationSeconds?: number; thumbnailUrl?: string }) {
    const body: Record<string, unknown> = { url, kind: kind || 'audio' };
    if (opts?.playNext) body.playNext = true;
    if (opts?.title) body.title = opts.title;
    if (opts?.durationSeconds && opts.durationSeconds > 0) body.durationSeconds = Math.round(opts.durationSeconds);
    if (opts?.thumbnailUrl) body.thumbnailUrl = opts.thumbnailUrl;
    return this.raw<BotState>(`/rooms/${roomId}/bot/items`, { method: 'POST', body: JSON.stringify(body) });
  }
  botControl(roomId: string, action: BotControlAction, opts?: BotControlOpts) {
    return this.raw<BotState>(`/rooms/${roomId}/bot/control`, { method: 'POST', body: JSON.stringify({ action, ...opts }) });
  }
  async getBotAudioUrl(roomId: string, itemId?: string, refresh?: boolean) {
    const qs = new URLSearchParams();
    if (itemId) qs.set('itemId', itemId);
    if (refresh) qs.set('refresh', '1');
    const q = qs.toString();
    const res = await this.raw<{ url: string; sourceType: string; durationSeconds?: number }>(`/rooms/${roomId}/bot/audio-url${q ? `?${q}` : ''}`);
    if (res.url && res.url.startsWith('/') && this.origin) {
      return { ...res, url: `${this.origin}${res.url}` };
    }
    return res;
  }
  getMP3Status(roomId: string, itemId?: string) {
    return this.raw<MP3Status>(`/rooms/${roomId}/bot/mp3-status${itemId ? `?itemId=${encodeURIComponent(itemId)}` : ''}`);
  }
  voteSkip(roomId: string) {
    return this.raw<BotState>(`/rooms/${roomId}/bot/vote-skip`, { method: 'POST', body: '{}' });
  }
  searchYouTube(query: string, opts?: { music?: boolean }) {
    return this.raw<BotSearchResponse>(`/youtube/search?q=${encodeURIComponent(query)}${opts?.music ? '&music=1' : ''}`);
  }

  listDMs() {
    return this.raw<{ items: DMThread[] }>('/dm').then((r) => r.items);
  }
  openDM(req: { userId?: string; username?: string; participantIds?: string[]; title?: string }) {
    return this.raw<DMThread>('/dm', { method: 'POST', body: JSON.stringify(req) });
  }
  listDMMessages(dmId: string) {
    return this.raw<{ items: Message[] }>(`/dm/${dmId}/messages`).then((r) => r.items);
  }
  sendDMMessage(dmId: string, body: string, attachment?: MessageAttachment) {
    return this.raw<Message>(`/dm/${dmId}/messages`, { method: 'POST', body: JSON.stringify({ body, attachment: attachment || undefined }) });
  }
  getDMCallToken(dmId: string) {
    return this.raw<VoiceTokenResponse>(`/dm/${dmId}/call-token`, { method: 'POST', body: '{}' });
  }

  connectRealtime(token: string, handlers: RealtimeHandlers): RealtimeConnection {
    return new LiveRealtimeSocket(this, token, handlers);
  }

  getAccessToken() {
    return this.accessToken;
  }
}

class LiveRealtimeSocket implements RealtimeConnection {
  private ws: WebSocket | null = null;
  private closed = false;
  private attempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private rooms = new Set<string>();
  private dms = new Set<string>();

  constructor(private client: HttpNebulaClient, private token: string, private handlers: RealtimeHandlers) {
    this.open();
  }

  private wsUrl(): string {
    const origin = this.client.getOrigin();
    if (origin) return `${origin.replace(/^http/, 'ws')}/ws`;
    return `${window.location.origin.replace(/^http/, 'ws')}/ws`;
  }

  private open() {
    if (this.closed) return;
    this.handlers.onStatus?.('connecting');
    const tok = this.client.getAccessToken() || this.token;
    try {
      this.ws = new WebSocket(this.wsUrl(), ['nebula', `nebula.auth.${tok}`]);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws.onopen = () => {
      this.attempts = 0;
      this.handlers.onStatus?.('connected');
      for (const rid of this.rooms) this.sendRaw('room.subscribe', { roomId: rid });
      for (const did of this.dms) this.sendRaw('dm.subscribe', { dmId: did });
      this.pingTimer = window.setInterval(() => this.sendRaw('ping', {}), 25_000);
    };
    this.ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.event) this.handlers.onEvent(msg.event, msg.payload);
      } catch {
        // ignore malformed frame
      }
    };
    this.ws.onclose = () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.handlers.onStatus?.('disconnected');
      this.scheduleReconnect();
    };
    this.ws.onerror = () => {
      this.ws?.close();
    };
  }

  private scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;
    const delay = Math.min(10_000, 800 * 2 ** Math.min(this.attempts++, 4)) + Math.random() * 300;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  private sendRaw(type: string, payload: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, payload }));
    }
  }

  subscribeRoom(roomId: string) {
    this.rooms.add(roomId);
    this.sendRaw('room.subscribe', { roomId });
  }
  unsubscribeRoom(roomId: string) {
    this.rooms.delete(roomId);
    this.sendRaw('room.unsubscribe', { roomId });
  }
  sendPresence(patch: PresencePatch) {
    this.sendRaw('room.presence', patch);
  }
  leaveRoom(roomId: string) {
    this.rooms.delete(roomId);
    this.sendRaw('room.leave', { roomId });
  }
  subscribeDM(dmId: string) {
    this.dms.add(dmId);
    this.sendRaw('dm.subscribe', { dmId });
  }
  close() {
    this.closed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.ws?.close();
  }
}
