import type {
  AuthResponse, BotItem, BotSearchResponse, BotState, DMThread, GifItem, GifSearchResponse, Message, MessageAttachment, Participant,
  Room, Server, ServerEmote, ServerMember, User, VoiceTokenResponse,
} from '@/types/models';
import type {
  AdminCacheClearResult, AdminLogEntry, AdminLogsResult, AdminOverview, AdminServerInfo, BotControlAction, BotControlOpts,
  NebulaClient, RealtimeConnection, RealtimeHandlers, YouTubeProxyStatus,
} from './types';
import type { MP3Status } from '@/types/models';
import { ApiError } from './http-client';

const now = Date.now();
const iso = (offsetMs = 0) => new Date(now + offsetMs).toISOString();
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function makeUser(partial: Partial<User> & Pick<User, 'id' | 'username' | 'displayName'>): User {
  return {
    avatarUrl: '',
    bannerUrl: '',
    bio: '',
    pronouns: '',
    customStatus: '',
    accentColor: '#3A9A6C',
    isGuest: false,
    lastSeenAt: iso(-60_000),
    createdAt: iso(-1000 * 60 * 60 * 24 * 90),
    ...partial,
  };
}

function toParticipant(u: User, roomId: string, opts: Partial<Participant> = {}): Participant {
  return {
    roomId,
    userId: u.id,
    username: u.username,
    displayName: u.displayName,
    avatarUrl: u.avatarUrl,
    accentColor: u.accentColor,
    isGuest: u.isGuest,
    micMuted: false,
    deafened: false,
    cameraOn: false,
    speaking: false,
    edgeOverhearing: false,
    x: 0,
    y: 0,
    joinedAt: iso(-5 * 60_000),
    ...opts,
  };
}

const DEMO_YT: Array<{ id: string; title: string; channel: string; durationSeconds: number; tags: string[] }> = [
  { id: '60ItHLz5WEA', title: 'Alan Walker - Faded', channel: 'Alan Walker', durationSeconds: 213, tags: ['electronic', 'edm', 'synthwave', 'lofi', 'gaming'] },
  { id: 'kXYiU_JCYtU', title: 'Linkin Park. Numb (Official Music Video)', channel: 'Linkin Park', durationSeconds: 188, tags: ['rock', 'metal', 'alternative'] },
  { id: 'dQw4w9WgXcQ', title: 'Rick Astley. Never Gonna Give You Up', channel: 'Rick Astley', durationSeconds: 214, tags: ['pop', '80s', 'retro'] },
  { id: 'Zi_XLOBDo_Y', title: 'Michael Jackson. Billie Jean', channel: 'Michael Jackson', durationSeconds: 296, tags: ['pop', 'funk', 'dance', 'jazz'] },
  { id: '9bZkp7q19f0', title: 'PSY. GANGNAM STYLE (Official Music Video)', channel: 'officialpsy', durationSeconds: 253, tags: ['kpop', 'dance', 'pop', 'party'] },
  { id: 'hLQl3WQQoQ0', title: 'Adele. Someone Like You', channel: 'Adele', durationSeconds: 285, tags: ['pop', 'soul', 'piano', 'acoustic', 'chill'] },
  { id: 'JGwWNGJdvx8', title: 'Ed Sheeran. Shape of You', channel: 'Ed Sheeran', durationSeconds: 264, tags: ['pop', 'dance', 'workout', 'acoustic'] },
  { id: 'lp-EO5I60KA', title: 'Ed Sheeran. Thinking Out Loud', channel: 'Ed Sheeran', durationSeconds: 290, tags: ['soul', 'acoustic', 'romantic', 'chill', 'jazz'] },
];

const delay = (ms = 90) => new Promise((r) => setTimeout(r, ms));
const svgDataUrl = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

function demoEmoteSvg(kind: 'party' | 'gg' | 'planet' | 'spark'): string {
  const base = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">';
  if (kind === 'party') {
    return svgDataUrl(`${base}<path d="M10 54 L26 22 L44 40 Z" fill="#FBBF24"/><path d="M26 22 L34 30 L18 46 Z" fill="#F97316"/><circle cx="44" cy="16" r="4" fill="#F472B6"/><circle cx="54" cy="28" r="3" fill="#38BDF8"/><rect x="38" y="42" width="6" height="6" rx="1" fill="#A3E635" transform="rotate(20 41 45)"/><circle cx="52" cy="46" r="3" fill="#C084FC"/></svg>`);
  }
  if (kind === 'gg') {
    return svgDataUrl(`${base}<rect x="4" y="14" width="56" height="36" rx="12" fill="#3A9A6C"/><text x="32" y="39" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" font-weight="800" fill="#0C0D0C">GG</text></svg>`);
  }
  if (kind === 'planet') {
    return svgDataUrl(`${base}<circle cx="32" cy="32" r="16" fill="#60A5FA"/><ellipse cx="32" cy="34" rx="27" ry="8" fill="none" stroke="#FDE68A" stroke-width="4" transform="rotate(-18 32 34)"/><circle cx="26" cy="28" r="3" fill="#1D4ED8" opacity=".55"/><circle cx="38" cy="36" r="4" fill="#1D4ED8" opacity=".4"/></svg>`);
  }
  return svgDataUrl(`${base}<path d="M32 6 L38 26 L58 32 L38 38 L32 58 L26 38 L6 32 L26 26 Z" fill="#B6F23A"/></svg>`);
}

function demoGifSvg(kind: 'heart' | 'orbit' | 'ball' | 'star' | 'alien' | 'rocket'): { svg: string; w: number; h: number } {
  const base = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90">';
  const bg = '<rect width="120" height="90" fill="#141614"/>';
  if (kind === 'heart') return { w: 120, h: 90, svg: `${base}${bg}<path d="M60 72 C24 48 30 22 48 24 C56 25 60 32 60 36 C60 32 64 25 72 24 C90 22 96 48 60 72 Z" fill="#FB7185"><animateTransform attributeName="transform" type="scale" values="1;1.12;1;0.96;1" additive="sum" dur="0.9s" repeatCount="indefinite"/></path></svg>` };
  if (kind === 'orbit') return { w: 120, h: 90, svg: `${base}${bg}<circle cx="60" cy="45" r="14" fill="#60A5FA"/><g><circle cx="60" cy="14" r="6" fill="#FDE68A"/><animateTransform attributeName="transform" type="rotate" from="0 60 45" to="360 60 45" dur="2.4s" repeatCount="indefinite"/></g></svg>` };
  if (kind === 'ball') return { w: 120, h: 90, svg: `${base}${bg}<circle cx="60" r="11" cy="60" fill="#B6F23A"><animate attributeName="cy" values="62;20;62" dur="0.8s" repeatCount="indefinite"/><animate attributeName="cx" values="30;60;90;60;30" dur="0.8s" repeatCount="indefinite"/></circle></svg>` };
  if (kind === 'star') return { w: 120, h: 90, svg: `${base}${bg}<g transform="translate(60 45)"><path d="M0 -30 L8 -8 L30 0 L8 8 L0 30 L-8 8 L-30 0 L-8 -8 Z" fill="#FBBF24"><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="3s" repeatCount="indefinite"/></path></g></svg>` };
  if (kind === 'alien') return { w: 120, h: 90, svg: `${base}${bg}<ellipse cx="60" cy="44" rx="30" ry="32" fill="#86EFAC"/><ellipse cx="48" cy="40" rx="7" ry="10" fill="#0C0D0C"><animate attributeName="ry" values="10;2;10" dur="1.6s" repeatCount="indefinite"/></ellipse><ellipse cx="72" cy="40" rx="7" ry="10" fill="#0C0D0C"><animate attributeName="ry" values="10;2;10" dur="1.6s" repeatCount="indefinite"/></ellipse></svg>` };
  return { w: 120, h: 90, svg: `${base}${bg}<g><path d="M60 14 C74 30 74 46 60 60 C46 46 46 30 60 14 Z" fill="#E8ECE6"/><circle cx="60" cy="36" r="6" fill="#38BDF8"/><path d="M52 58 L60 76 L68 58 Z" fill="#F97316"/><animateTransform attributeName="transform" type="translate" values="0 0;0 -5;0 0" dur="1.2s" repeatCount="indefinite"/></g></svg>` };
}

export class MockNebulaClient implements NebulaClient {
  readonly kind = 'demo' as const;
  private user: User;
  private sessionIsGuest = false;
  private guestExpiresAt: string | null = null;
  private handlers: RealtimeHandlers | null = null;
  private speakerTimer: number | null = null;

  private users: User[] = [
    makeUser({ id: 'u-nova', username: 'nova', displayName: 'Nova', accentColor: '#3A9A6C', bio: 'Synths, space maps, and side projects.', customStatus: 'around', pronouns: 'they/them', isSuperuser: true }),
    makeUser({ id: 'u-kai', username: 'kairos', displayName: 'Kairos', accentColor: '#7DD3FC', bio: 'Rust, WebRTC and espresso. Mostly in The Foundry.', customStatus: 'at my desk', pronouns: 'he/him' }),
    makeUser({ id: 'u-mira', username: 'mira', displayName: 'Mira Sol', accentColor: '#FDA4AF', bio: 'Books, film, and good playlists.', customStatus: "picking tonight's movie", pronouns: 'she/her' }),
    makeUser({ id: 'u-theo', username: 'theo', displayName: 'Theo Vance', accentColor: '#C4B5FD', bio: 'DevOps & self-hosting nerd.', customStatus: 'working', pronouns: 'he/him' }),
    makeUser({ id: 'u-jun', username: 'jun', displayName: 'Jun Park', accentColor: '#6EE7B7', bio: 'Synthwave on repeat.', customStatus: 'listening', pronouns: 'he/they' }),
    makeUser({ id: 'u-sable', username: 'sable', displayName: 'Sable', accentColor: '#FCD34D', bio: 'Just passing through.', isGuest: true, customStatus: 'passing through' }),
    makeUser({ id: 'u-elio', username: 'elio', displayName: 'Elio', accentColor: '#F9A8D4', bio: 'Games and graphics.' }),
    makeUser({ id: 'u-vera', username: 'vera', displayName: 'Vera', accentColor: '#A5F3FC', bio: 'Game audio.' }),
  ];

  private servers: Server[] = [
    { id: 'srv-commons', name: 'Nebula Commons', slug: 'nebula-commons', description: 'Public lounge for music, code, cinema nights, and late-night talk.', iconUrl: '', isPublic: true, inviteCode: 'NEBULA', ownerId: 'u-nova', role: 'admin', joined: true, memberCount: 248, createdAt: iso(-9e8) },
    { id: 'srv-signal', name: 'Signal Workshop', slug: 'signal-workshop', description: 'Hardware tinkering, open-source audio gear, and synth builds.', iconUrl: '', isPublic: true, inviteCode: 'SIGNAL7', ownerId: 'u-theo', joined: true, memberCount: 89, createdAt: iso(-8e8) },
    { id: 'srv-velvet', name: 'Velvet Underground', slug: 'velvet-underground', description: 'Private listening club. Ask for an invite to get the code.', iconUrl: '', isPublic: false, inviteCode: 'VELVET', ownerId: 'u-mira', joined: false, memberCount: 34, createdAt: iso(-7e8) },
    { id: 'srv-orbit', name: 'Orbit Dev Collective', slug: 'orbit-dev', description: 'Public indie hackers space. ship, demo, get feedback.', iconUrl: '', isPublic: true, inviteCode: 'ORBIT88', ownerId: 'u-kai', joined: false, memberCount: 612, createdAt: iso(-5e8) },
  ];

  private roomMap = new Map<string, Room>();
  private roomsByServer: Record<string, Room[]> = {};
  private botMap = new Map<string, { st: BotState; basePosMs: number; startedAt: number }>();
  private messagesByRoom: Record<string, Message[]> = {};
  private dmMessages: Record<string, Message[]> = {};
  private visitedServers = new Set<string>();
  private emotesByServer: Record<string, ServerEmote[]> = {};
  private emotesSeeded = false;
  private demoGifs: GifItem[] = (['heart', 'orbit', 'ball', 'star', 'alien', 'rocket'] as const).map((kind, i) => {
    const g = demoGifSvg(kind);
    return {
      id: `demo-${kind}`,
      title: ['Pulsing heart', 'Orbiting moon', 'Bouncing ball', 'Spinning star', 'Blinking alien', 'Flying rocket'][i],
      url: svgDataUrl(g.svg),
      preview: svgDataUrl(g.svg),
      width: g.w,
      height: g.h,
    };
  });

  private ensureEmotes() {
    if (this.emotesSeeded) return;
    this.emotesSeeded = true;
    const mk = (serverId: string, name: string, kind: 'party' | 'gg' | 'planet' | 'spark'): ServerEmote => ({
      id: uuid(), serverId, name, url: demoEmoteSvg(kind), createdBy: this.user.id, createdAt: iso(-3600_000),
    });
    this.emotesByServer['srv-commons'] = [mk('srv-commons', 'party', 'party'), mk('srv-commons', 'gg', 'gg'), mk('srv-commons', 'nebula', 'planet'), mk('srv-commons', 'spark', 'spark')];
    this.emotesByServer['srv-signal'] = [mk('srv-signal', 'gg', 'gg'), mk('srv-signal', 'spark', 'spark')];
  }

  constructor(asGuest = false, guestNickname = 'Wanderer') {
    this.user = asGuest
      ? makeUser({ id: 'guest-me', username: 'guest_nova', displayName: guestNickname, isGuest: true, accentColor: '#3A9A6C' })
      : this.users[0];
    if (asGuest) {
      this.sessionIsGuest = true;
      this.guestExpiresAt = new Date(Date.now() + 2 * 3600_000).toISOString();
    }
    this.seedRooms();
  }

  private addRoomTree(serverId: string, serverIsPublic: boolean, planets: Array<{
    key: string; name: string; topic: string; x: number; y: number; tier: number;
    surface: Participant[]; moons: Array<[string, string, Participant[]]>;
  }>) {
    const list: Room[] = [];
    planets.forEach((p, i) => {
      const pid = `${serverId}-${p.key}`;
      const planet: Room = {
        id: pid, serverId, name: p.name, topic: p.topic, kind: 'planet', parentId: null,
        position: i, maxParticipants: 128, spatialX: p.x, spatialY: p.y, sizeTier: p.tier,
        createdAt: iso(-5e8), participants: p.surface.map((pt) => ({ ...pt, roomId: pid })),
        serverIsPublic, liveKitRoom: `demo_${pid}`,
      };
      list.push(planet);
      p.moons.slice(0, 3).forEach(([mName, mTopic, occ], mIdx) => {
        const mid = `${pid}-${mName.toLowerCase()}`;
        list.push({
          id: mid, serverId, name: mName, topic: mTopic, kind: 'moon', parentId: pid,
          position: mIdx, maxParticipants: 32, spatialX: 0, spatialY: 0, sizeTier: 1,
          createdAt: iso(-5e8), participants: occ.map((pt) => ({ ...pt, roomId: mid })),
          serverIsPublic, liveKitRoom: `demo_${pid}`,
        });
      });
    });
    this.roomsByServer[serverId] = list;
    for (const r of list) {
      this.roomMap.set(r.id, r);
      this.seedBot(r);
      this.seedMessages(r);
    }
  }

  private seedRooms() {
    const u = (id: string) => this.users.find((x) => x.id === id)!;

    // Your exact scenario on Jupiter: 1 person on surface hearing everything, Dota duo on Io, book club on Europa.
    this.addRoomTree('srv-commons', true, [
      {
        key: 'jupiter', name: 'Jupiter', topic: 'Main hangout · sit on the planet to hear all moons, or drop onto a moon for just that group',
        x: 0, y: 0, tier: 3,
        surface: [toParticipant(u('u-vera'), '', { micMuted: true, speaking: true })],
        moons: [
          ['Io', 'Dota 2 stack · ranked comms', [toParticipant(u('u-kai'), '', { speaking: true }), toParticipant(u('u-theo'), '', { micMuted: false })]],
          ['Europa', 'Book club · discussing Project Hail Mary', [toParticipant(u('u-mira'), '', { speaking: true }), toParticipant(u('u-elio'), '', {})]],
          ['Ganymede', 'Music requests and late-night chill', [toParticipant(u('u-jun'), '', { micMuted: true })]],
        ],
      },
      {
        key: 'saturn', name: 'Saturn', topic: 'Ringed planet · cinema nights and long-form talks', x: -370, y: -175, tier: 2,
        surface: [],
        moons: [
          ['Titan', 'Movie premieres & watch parties', [toParticipant(u('u-jun'), '', {}), toParticipant(u('u-mira'), '', { micMuted: true })]],
          ['Enceladus', 'Quiet podcasts & audiobooks', []],
          ['Rhea', 'Philosophy and late-night debates', [toParticipant(u('u-vera'), '', {})]],
        ],
      },
      {
        key: 'neptune', name: 'Neptune', topic: 'Deep blue outer system · gaming and dev squads', x: 370, y: -175, tier: 2,
        surface: [toParticipant(u('u-theo'), '', {})],
        moons: [
          ['Triton', 'MMO & co-op raids', [toParticipant(u('u-kai'), '', {})]],
          ['Proteus', 'Code review & pair programming', [toParticipant(u('u-elio'), '', { speaking: true })]],
          ['Nereid', 'Chill creative projects', []],
        ],
      },
      {
        key: 'uranus', name: 'Uranus', topic: 'Ice giant · side projects and music labs', x: -280, y: 250, tier: 2,
        surface: [],
        moons: [
          ['Miranda', 'Indie dev & modding', []],
          ['Titania', 'Synth & sound design', [toParticipant(u('u-vera'), '', {})]],
          ['Oberon', 'Art and worldbuilding', []],
        ],
      },
      {
        key: 'pluto', name: 'Pluto', topic: 'Small, cozy Kuiper-belt corner for close friends', x: 280, y: 250, tier: 1,
        surface: [],
        moons: [
          ['Charon', 'Close friends voice chat', [toParticipant(u('u-jun'), '', {})]],
          ['Nix', 'Study together in silence', []],
          ['Hydra', 'Late-night insomnia club', []],
        ],
      },
    ]);

    this.addRoomTree('srv-signal', true, [
      { key: 'mars', name: 'Mars', topic: 'Hardware bench talk & electronics', x: 0, y: 0, tier: 2, surface: [], moons: [['Phobos', 'Oscilloscopes & solder', [toParticipant(u('u-vera'), '', {})]], ['Deimos', 'FPGA deep work', []], ['Luna', 'Moonshot prototypes', []]] },
      { key: 'saturn-lab', name: 'Saturn', topic: 'Synth builds and modular rigs', x: 360, y: -120, tier: 2, surface: [], moons: [['Enceladus', 'Modular patches', [toParticipant(u('u-vera'), '', {})]], ['Mimas', 'Effects pedals', []], ['Iapetus', 'Field recordings', []]] },
    ]);
    this.addRoomTree('srv-velvet', false, [
      { key: 'venus', name: 'Venus', topic: 'Private listening salon', x: 0, y: 0, tier: 2, surface: [], moons: [['Luna', 'Suite One', []], ['Titan', 'Suite Two', []], ['Rhea', 'Suite Three', []]] },
    ]);
    this.addRoomTree('srv-orbit', true, [
      { key: 'earth-mars', name: 'Mars', topic: 'Indie hackers launchpad', x: -180, y: 0, tier: 2, surface: [], moons: [['Phobos', 'Demo pitches', [toParticipant(u('u-kai'), '', { speaking: true })]], ['Deimos', 'Feedback', []], ['Luna', 'Showcase', []]] },
      { key: 'jupiter-dev', name: 'Jupiter', topic: 'Deep work co-presence', x: 200, y: 20, tier: 3, surface: [], moons: [['Io', 'Frontend', []], ['Europa', 'Backend', []], ['Ganymede', 'DevOps', []]] },
    ]);
  }

  private seedBot(r: Room) {
    this.botMap.set(r.id, { st: { roomId: r.id, currentItem: null, isPlaying: false, positionMs: 0, queue: [], skipVotes: 0, skipNeeded: 1, updatedAt: Date.now(), repeatMode: 'off', shuffle: false }, basePosMs: 0, startedAt: 0 });
  }

  private mkItem(roomId: string, sourceType: 'youtube' | 'media', sourceId: string, title: string, addedByName: string, pos: number): BotItem {
    return {
      id: uuid(), roomId, sourceType, sourceId, title,
      thumbnailUrl: sourceType === 'youtube' ? `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg` : '',
      durationSeconds: 180, kind: sourceType === 'youtube' ? 'video' : 'audio',
      addedBy: 'u-mira', addedByName, position: pos,
    };
  }

  private seedMessages(r: Room) {
    const u = (id: string) => this.users.find((x) => x.id === id)!;
    const isFoundry = r.id === 'srv-commons-jupiter' || r.id === 'srv-commons-jupiter-io' || r.id === 'srv-commons-jupiter-europa';
    const seed = isFoundry
      ? [
          { who: u('u-kai'), body: 'anyone down for another ranked?', ago: -12 * 60_000 },
          { who: u('u-theo'), body: 'give me 5 min', ago: -8 * 60_000 },
          { who: u('u-mira'), body: 'put a song in the music tab if you want', ago: -3 * 60_000 },
        ]
      : [
          { who: u('u-mira'), body: 'hey all, welcome in', ago: -15 * 60_000 },
          { who: u('u-kai'), body: 'we are on one of the moons if you want to join us', ago: -6 * 60_000 },
        ];
    this.messagesByRoom[r.id] = seed.map((m, i) => ({
      id: `${r.id}-m${i}`, roomId: r.id, author: m.who, body: m.body, createdAt: iso(m.ago),
    }));
  }

  getOrigin(): string { return ''; }

  private guestError(msg: string): never {
    throw new ApiError(403, 'GUEST_RESTRICTED', msg);
  }

  private session(): AuthResponse['session'] {
    return this.sessionIsGuest
      ? { isGuest: true, expiresAt: this.guestExpiresAt, limits: ['Session expires after 2 hours', 'Cannot permanently join servers or create servers', 'Cannot start direct-message threads', 'Profile customization is limited to nickname and accent color'] }
      : { isGuest: false, limits: [] };
  }

  private authResp(): AuthResponse {
    return { accessToken: 'demo-access', refreshToken: 'demo-refresh', expiresIn: 900, user: this.user, session: this.session() };
  }

  async guestLogin(nickname: string): Promise<AuthResponse> {
    await delay();
    if (nickname.trim().length < 2 || nickname.trim().length > 32) throw new ApiError(422, 'VALIDATION_ERROR', 'Nickname must be 2–32 characters.');
    this.sessionIsGuest = true;
    this.guestExpiresAt = new Date(Date.now() + 2 * 3600_000).toISOString();
    this.user = makeUser({ id: 'guest-me', username: 'guest_' + Math.random().toString(36).slice(2, 7), displayName: nickname.trim(), isGuest: true, accentColor: '#3A9A6C' });
    return this.authResp();
  }

  async register(req: { username: string; displayName: string; password: string }): Promise<AuthResponse> {
    await delay(150);
    if (!/^[A-Za-z0-9_]{3,32}$/.test(req.username)) throw new ApiError(422, 'VALIDATION_ERROR', 'Username must be 3–32 letters, numbers, or underscores.');
    if (req.password.length < 10) throw new ApiError(422, 'VALIDATION_ERROR', 'Password must be at least 10 characters.');
    this.sessionIsGuest = false;
    this.guestExpiresAt = null;
    this.user = makeUser({ id: 'u-nova', username: req.username, displayName: req.displayName || req.username, accentColor: '#3A9A6C', bio: this.users[0].bio });
    return this.authResp();
  }

  async login(req: { username: string; password: string }): Promise<AuthResponse> {
    await delay(120);
    if (!req.username || req.password.length < 4) throw new ApiError(401, 'UNAUTHORIZED', 'Incorrect username or password.');
    this.sessionIsGuest = false;
    this.guestExpiresAt = null;
    this.user = { ...this.users[0], username: req.username.toLowerCase(), displayName: req.username.charAt(0).toUpperCase() + req.username.slice(1) };
    return this.authResp();
  }

  async refresh(): Promise<AuthResponse> { return this.authResp(); }
  async logout() {}

  async getMe() { return { user: this.user, session: this.session() }; }

  async updateProfile(patch: Partial<User>): Promise<User> {
    await delay();
    if (this.sessionIsGuest && (patch.bio !== undefined || patch.customStatus !== undefined || patch.avatarUrl !== undefined || patch.bannerUrl !== undefined)) {
      this.guestError('Guests can only change name and color. Create an account for a full profile.');
    }
    this.user = { ...this.user, ...patch };
    return this.user;
  }

  async uploadAvatar(file: File): Promise<string> {
    if (this.sessionIsGuest) this.guestError('Guests cannot upload avatars.');
    return URL.createObjectURL(file);
  }

  async uploadChatAttachment(file: File): Promise<MessageAttachment> {
    if (file.size > 20 * 1024 * 1024) throw new ApiError(413, 'FILE_TOO_LARGE', 'Files can be up to 20 MB.');
    await delay(220);
    const kind = file.type.startsWith('image/') ? 'image' : 'file';
    return {
      id: uuid(),
      url: URL.createObjectURL(file),
      kind,
      name: file.name || (kind === 'image' ? 'image' : 'file'),
      size: file.size,
      mime: kind === 'image' ? file.type : 'application/octet-stream',
    };
  }

  async listEmotes(serverId: string): Promise<ServerEmote[]> {
    this.ensureEmotes();
    return [...(this.emotesByServer[serverId] || [])];
  }

  async createEmote(serverId: string, name: string, file: File): Promise<ServerEmote> {
    this.ensureEmotes();
    const srv = this.servers.find((s) => s.id === serverId);
    if (!srv || (srv.role !== 'admin' && !this.user.isSuperuser)) throw new ApiError(403, 'FORBIDDEN', 'Only server admins can add custom emotes.');
    const clean = name.trim().toLowerCase().replace(/^:|:$/g, '');
    if (!/^[a-z0-9_]{2,32}$/.test(clean)) throw new ApiError(422, 'VALIDATION_ERROR', 'Emote names need 2–32 lowercase letters, numbers, or underscores.');
    if (file.size > 2 * 1024 * 1024) throw new ApiError(413, 'FILE_TOO_LARGE', 'Emote images can be up to 2 MB.');
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new ApiError(422, 'VALIDATION_ERROR', 'Emotes must be PNG, JPEG, WebP, or GIF images.');
    const list = this.emotesByServer[serverId] || (this.emotesByServer[serverId] = []);
    if (list.some((e) => e.name === clean)) throw new ApiError(409, 'CONFLICT', `An emote named :${clean}: already exists on this server.`);
    const emote: ServerEmote = { id: uuid(), serverId, name: clean, url: URL.createObjectURL(file), createdBy: this.user.id, createdAt: new Date().toISOString() };
    list.push(emote);
    list.sort((a, b) => a.name.localeCompare(b.name));
    return emote;
  }

  async deleteEmote(serverId: string, emoteId: string): Promise<void> {
    this.ensureEmotes();
    const srv = this.servers.find((s) => s.id === serverId);
    if (!srv || (srv.role !== 'admin' && !this.user.isSuperuser)) throw new ApiError(403, 'FORBIDDEN', 'Only server admins can remove custom emotes.');
    const list = this.emotesByServer[serverId] || [];
    if (!list.some((e) => e.id === emoteId)) throw new ApiError(404, 'NOT_FOUND', 'Emote not found');
    this.emotesByServer[serverId] = list.filter((e) => e.id !== emoteId);
  }

  async trendingGifs(): Promise<GifSearchResponse> {
    await delay(120);
    return { state: 'ok', items: [...this.demoGifs] };
  }

  async searchGifs(query: string): Promise<GifSearchResponse> {
    await delay(120);
    const q = query.trim().toLowerCase();
    return { state: 'ok', items: this.demoGifs.filter((g) => !q || g.title.toLowerCase().includes(q)) };
  }

  async searchUsers(query: string) {
    const q = query.toLowerCase();
    return this.users.filter((u) => !u.isGuest && u.id !== this.user.id && (u.username.includes(q) || u.displayName.toLowerCase().includes(q)));
  }

  async getUser(id: string) {
    const u = this.users.find((x) => x.id === id);
    if (!u) throw new ApiError(404, 'NOT_FOUND', 'User not found');
    return u;
  }

  async listServers() { return this.servers.filter((s) => s.joined || s.isPublic); }
  async discoverServers() { return this.servers.filter((s) => s.isPublic); }

  async resolveInvite(code: string): Promise<Server> {
    const srv = this.servers.find((s) => s.inviteCode.toUpperCase() === code.toUpperCase() || s.slug.toLowerCase() === code.toLowerCase());
    if (!srv) throw new ApiError(404, 'NOT_FOUND', 'No server matches that invite code.');
    return { ...srv };
  }

  async createServer(req: { name: string; description: string; isPublic: boolean }) {
    if (this.sessionIsGuest) this.guestError('Sign in with an account to create servers.');
    await delay();
    const srv: Server = { id: `srv-${Date.now()}`, name: req.name, slug: req.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), description: req.description, iconUrl: '', isPublic: req.isPublic, inviteCode: Math.random().toString(36).slice(2, 8).toUpperCase(), ownerId: this.user.id, role: 'admin', joined: true, memberCount: 1, createdAt: new Date().toISOString() };
    this.servers.unshift(srv);
    this.roomsByServer[srv.id] = [
      { id: `${srv.id}-0`, serverId: srv.id, name: 'The Lounge', topic: 'Drop in and say hello', kind: 'voice', position: 0, maxParticipants: 64, spatialX: 0, spatialY: 0, sizeTier: 3, createdAt: new Date().toISOString(), participants: [], serverIsPublic: req.isPublic, liveKitRoom: `demo_${srv.id}_0` },
      { id: `${srv.id}-1`, serverId: srv.id, name: 'Cinema', topic: 'Watch together', kind: 'voice', position: 1, maxParticipants: 64, spatialX: 340, spatialY: -150, sizeTier: 2, createdAt: new Date().toISOString(), participants: [], serverIsPublic: req.isPublic, liveKitRoom: `demo_${srv.id}_1` },
    ];
    for (const r of this.roomsByServer[srv.id]) { this.roomMap.set(r.id, r); this.seedBot(r); this.seedMessages(r); }
    return srv;
  }

  async joinServer(id: string, inviteCode = '') {
    if (this.sessionIsGuest) this.guestError('Guests cannot become permanent server members.');
    const srv = this.servers.find((s) => s.id === id);
    if (!srv) throw new ApiError(404, 'NOT_FOUND', 'Server not found');
    if (!srv.isPublic && srv.inviteCode.toUpperCase() !== inviteCode.trim().toUpperCase() && !srv.joined) {
      throw new ApiError(403, 'FORBIDDEN', 'Invalid invite code. Hint for this demo private server: VELVET.');
    }
    srv.joined = true;
    return { ...srv };
  }

  async visitServer(id: string, inviteCode = '') {
    const srv = this.servers.find((s) => s.id === id);
    if (!srv) throw new ApiError(404, 'NOT_FOUND', 'Server not found');
    if (!srv.isPublic && srv.inviteCode.toUpperCase() !== inviteCode.trim().toUpperCase()) {
      throw new ApiError(403, 'FORBIDDEN', 'Private server. an invite code is required.');
    }
    this.visitedServers.add(srv.id);
    return { server: { ...srv }, ephemeral: true };
  }

  async leaveServer(id: string) {
    const srv = this.servers.find((s) => s.id === id);
    if (srv) { srv.joined = false; }
  }

  private roleMap: Record<string, Record<string, 'admin' | 'member'>> = {};

  private rolesFor(serverId: string): Record<string, 'admin' | 'member'> {
    if (!this.roleMap[serverId]) {
      const srv = this.servers.find((s) => s.id === serverId);
      this.roleMap[serverId] = {
        'u-nova': 'admin',
        'u-kai': srv?.ownerId === 'u-kai' ? 'admin' : 'admin',
        'u-mira': 'member',
        'u-theo': srv?.ownerId === 'u-theo' ? 'admin' : 'member',
        'u-jun': 'member',
      };
      if (srv) this.roleMap[serverId][srv.ownerId] = 'admin';
      this.roleMap[serverId][this.user.id] = this.roleMap[serverId][this.user.id] || 'admin';
    }
    return this.roleMap[serverId];
  }

  async listMembers(serverId: string): Promise<ServerMember[]> {
    const ids = Object.keys(this.rolesFor(serverId));
    const srv = this.servers.find((s) => s.id === serverId);
    const out: ServerMember[] = [];
    ids.forEach((uid, i) => {
      const u = this.users.find((x) => x.id === uid);
      if (!u) return;
      const isOwner = srv?.ownerId === uid;
      out.push({
        userId: u.id, username: u.username, displayName: u.displayName, avatarUrl: u.avatarUrl,
        accentColor: u.accentColor, customStatus: u.customStatus,
        role: isOwner ? 'admin' : this.rolesFor(serverId)[uid] || 'member',
        isSuperuser: Boolean(u.isSuperuser), isOwner, joinedAt: iso(-i * 1e8),
      });
    });
    return out.sort((a, b) => (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1));
  }

  private canManage(serverId: string): boolean {
    const srv = this.servers.find((s) => s.id === serverId);
    return Boolean(this.user.isSuperuser || (srv && srv.ownerId === this.user.id) || this.rolesFor(serverId)[this.user.id] === 'admin');
  }

  async updateServer(serverId: string, patch: { name?: string; description?: string; iconUrl?: string; isPublic?: boolean }) {
    if (!this.canManage(serverId)) throw new ApiError(403, 'FORBIDDEN', 'Only server admins or the superuser can edit server settings.');
    const srv = this.servers.find((s) => s.id === serverId);
    if (!srv) throw new ApiError(404, 'NOT_FOUND', 'Server not found');
    if (patch.name !== undefined) srv.name = patch.name.trim() || srv.name;
    if (patch.description !== undefined) srv.description = patch.description;
    if (patch.iconUrl !== undefined) srv.iconUrl = patch.iconUrl;
    if (patch.isPublic !== undefined) srv.isPublic = patch.isPublic;
    return { ...srv };
  }

  async setMemberRole(serverId: string, userId: string, role: 'admin' | 'member'): Promise<ServerMember[]> {
    if (this.sessionIsGuest || !this.canManage(serverId)) throw new ApiError(403, 'FORBIDDEN', 'Only server admins or the superuser can change roles.');
    const srv = this.servers.find((s) => s.id === serverId);
    if (srv && userId === srv.ownerId) {
      if (role !== 'admin') throw new ApiError(422, 'VALIDATION_ERROR', 'The server creator always stays an admin of this server.');
      this.rolesFor(serverId)[userId] = 'admin';
    } else {
      const target = this.users.find((u) => u.id === userId);
      if (!target) throw new ApiError(404, 'NOT_FOUND', 'User not found');
      if (target.isGuest) throw new ApiError(422, 'VALIDATION_ERROR', 'Guests cannot hold server roles.');
      const existing = userId in this.rolesFor(serverId);
      if (!existing && !this.user.isSuperuser) throw new ApiError(422, 'VALIDATION_ERROR', 'Only the superuser can grant roles to non-members.');
      this.rolesFor(serverId)[userId] = role;
      if (role && srv && !existing && userId === this.user.id) srv.joined = true;
    }
    if (userId === this.user.id && srv) srv.role = this.rolesFor(serverId)[userId];
    this.handlers?.onEvent('server.roles', { serverId, targetUserId: userId, userId, role });
    return this.listMembers(serverId);
  }

  async assignRole(serverId: string, req: { userId?: string; username?: string; usernameOrId?: string; role: 'admin' | 'member' }): Promise<ServerMember[]> {
    const ref = (req.userId || req.usernameOrId || req.username || '').replace(/^@/, '').toLowerCase();
    const u = this.users.find((x) => x.id === req.userId || x.username.toLowerCase() === ref);
    if (!u) throw new ApiError(404, 'NOT_FOUND', 'User not found');
    return this.setMemberRole(serverId, u.id, req.role);
  }

  async kickMember(serverId: string, userId: string) {
    if (!this.canManage(serverId)) throw new ApiError(403, 'FORBIDDEN', 'Only server admins or the superuser can remove members.');
    const srv = this.servers.find((s) => s.id === serverId);
    if (srv?.ownerId === userId) throw new ApiError(422, 'VALIDATION_ERROR', 'The server creator cannot be removed.');
    delete this.rolesFor(serverId)[userId];
    this.handlers?.onEvent('server.roles', { serverId, targetUserId: userId, userId, role: '', removed: true });
  }

  async setSuperuser(req: { userId?: string; usernameOrId?: string; isSuperuser: boolean }) {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only the superuser can grant or revoke superuser access.');
    const ref = (req.usernameOrId || '').toLowerCase();
    const u = this.users.find((x) => x.id === req.userId || x.username.toLowerCase() === ref);
    if (!u) throw new ApiError(404, 'NOT_FOUND', 'User not found');
    if (!req.isSuperuser && u.id === this.user.id) throw new ApiError(422, 'VALIDATION_ERROR', 'You cannot remove your own superuser status.');
    u.isSuperuser = req.isSuperuser;
    if (u.id === this.user.id) this.user = { ...this.user, isSuperuser: req.isSuperuser };
    return { ...u };
  }

  async listSuperusers(): Promise<User[]> {
    return this.users.filter((u) => u.isSuperuser).map((u) => ({ ...u }));
  }

  async listAllServers(): Promise<Server[]> {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only a superuser can view all servers.');
    return this.servers.map((s) => ({ ...s }));
  }

  private ytProxy: YouTubeProxyStatus = { configured: false, source: '' };

  async getYouTubeProxy(): Promise<YouTubeProxyStatus> {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only a superuser can change the music proxy.');
    return { ...this.ytProxy };
  }

  async saveYouTubeProxy(proxy: string): Promise<YouTubeProxyStatus> {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only a superuser can change the music proxy.');
    const raw = proxy.trim();
    let parsed: URL;
    try { parsed = new URL(raw); } catch { throw new ApiError(422, 'VALIDATION_ERROR', 'This is not a valid proxy URL.'); }
    if (!['http:', 'https:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(parsed.protocol) || !parsed.hostname || !parsed.port) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'Proxy URL needs a scheme, host and port, for example socks5://1.2.3.4:1080.');
    }
    const masked = `${parsed.protocol}//${parsed.username ? `${parsed.username}${parsed.password ? ':***' : ''}@` : ''}${parsed.host}`;
    this.ytProxy = { configured: true, source: 'saved', proxy: masked, updatedAt: Math.floor(Date.now() / 1000) };
    return { ...this.ytProxy };
  }

  async deleteYouTubeProxy(): Promise<YouTubeProxyStatus> {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only a superuser can change the music proxy.');
    this.ytProxy = { configured: false, source: '' };
    return { ...this.ytProxy };
  }

  private demoMusicInfo() {
    return {
      cachedFiles: 0, cacheBytes: 0, maxBytes: 350 * 1024 * 1024, jobsRunning: 0,
      proxy: { configured: this.ytProxy.configured, source: this.ytProxy.source, proxy: this.ytProxy.proxy },
    };
  }

  async getAdminOverview(): Promise<AdminOverview> {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only a superuser can use the admin panel.');
    const rooms = Object.values(this.roomsByServer).flat();
    const active = rooms.filter((r) => r.participants.length > 0);
    const online = new Set<string>();
    active.forEach((r) => r.participants.forEach((p) => online.add(p.userId)));
    const messages = Object.values(this.messagesByRoom).reduce((n, list) => n + list.length, 0);
    const registered = this.users.filter((u) => !u.isGuest).length;
    return {
      system: {
        uptimeSeconds: Math.floor(performance.now() / 1000), now: new Date().toISOString(), goVersion: 'demo mode',
        numCpu: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4, goroutines: 0, memoryAllocMb: 0, memorySysMb: 0,
      },
      counts: {
        usersTotal: this.users.length, usersRegistered: registered, usersGuests: this.users.length - registered,
        superusers: this.users.filter((u) => u.isSuperuser).length, usersOnline: online.size,
        servers: this.servers.length, rooms: rooms.length, activeRooms: active.length, messages, botItems: 0,
      },
      health: { databaseOk: true, databaseLatencyMs: 0, redisOk: true, redisLatencyMs: 0 },
      music: this.demoMusicInfo(),
    };
  }

  async getAdminLogs(opts?: { limit?: number; level?: string; q?: string }): Promise<AdminLogsResult> {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only a superuser can use the admin panel.');
    const sample: AdminLogEntry[] = [
      { time: new Date().toISOString(), level: 'INFO', msg: 'demo mode: server logs use sample data', attrs: { mode: 'demo' } },
      { time: new Date(Date.now() - 60_000).toISOString(), level: 'INFO', msg: 'nebula api listening', attrs: { addr: ':8080' } },
    ];
    const rank = (l: string) => (l === 'ERROR' ? 3 : l === 'WARN' ? 2 : l === 'INFO' ? 1 : 0);
    const min = rank((opts?.level || '').toUpperCase());
    const q = (opts?.q || '').toLowerCase();
    const items = sample.filter((e) => rank(e.level) >= min && (!q || e.msg.toLowerCase().includes(q))).slice(0, opts?.limit || 200);
    return { items, bufferSize: sample.length, capacity: 2000 };
  }

  async getAdminServersOverview(): Promise<AdminServerInfo[]> {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only a superuser can use the admin panel.');
    return this.servers.map((s) => {
      const owner = this.users.find((u) => u.id === s.ownerId);
      return {
        id: s.id, name: s.name, isPublic: s.isPublic, inviteCode: s.inviteCode,
        ownerUsername: owner?.username || '', ownerDisplayName: owner?.displayName || '',
        memberCount: s.memberCount, roomCount: (this.roomsByServer[s.id] || []).length, createdAt: s.createdAt,
      };
    });
  }

  async clearMP3Cache(): Promise<AdminCacheClearResult> {
    if (!this.user.isSuperuser) throw new ApiError(403, 'FORBIDDEN', 'Only a superuser can use the admin panel.');
    return { filesRemoved: 0, bytesFreed: 0, music: this.demoMusicInfo() };
  }

  async listRooms(serverId: string) {
    const srv = this.servers.find((s) => s.id === serverId);
    if (srv && !srv.isPublic && !srv.joined && !this.visitedServers.has(srv.id)) throw new ApiError(403, 'FORBIDDEN', 'Private server. visit with an invite code first.');
    return (this.roomsByServer[serverId] || []).map((r) => ({ ...r, participants: r.participants.map((p) => ({ ...p })) }));
  }

  async createRoom(serverId: string, name: string, topic: string, moonNames?: string[]) {
    if (this.sessionIsGuest) this.guestError('Guests cannot create planets. Sign in to create one.');
    const defaults = ['Luna', 'Phobos', 'Deimos'];
    const names = [0, 1, 2].map((i) => (moonNames?.[i]?.trim() || defaults[i]));
    const list = this.roomsByServer[serverId] || (this.roomsByServer[serverId] = []);
    const pid = `${serverId}-planet-${Date.now()}`;
    const isPublic = this.servers.find((s) => s.id === serverId)?.isPublic !== false;
    const angle = list.filter((r) => !r.parentId).length * 1.1;
    const planet: Room = { id: pid, serverId, name, topic, kind: 'planet', parentId: null, position: list.length, maxParticipants: 128, spatialX: Math.round(Math.cos(angle) * 420), spatialY: Math.round(Math.sin(angle) * 300), sizeTier: 2, createdAt: new Date().toISOString(), participants: [], serverIsPublic: isPublic, liveKitRoom: `demo_${pid}` };
    list.push(planet);
    names.forEach((mn, i) => {
      list.push({ id: `${pid}-m${i}`, serverId, name: mn, topic: `${name}'s moon`, kind: 'moon', parentId: pid, position: i, maxParticipants: 32, spatialX: 0, spatialY: 0, sizeTier: 1, createdAt: new Date().toISOString(), participants: [], serverIsPublic: isPublic, liveKitRoom: `demo_${pid}` });
    });
    for (const r of [planet, ...list.filter((x) => x.parentId === pid)]) {
      this.roomMap.set(r.id, r);
      this.seedBot(r);
      this.seedMessages(r);
    }
    return planet;
  }

  async deleteRoom(roomId: string) {
    const r = this.roomMap.get(roomId);
    if (!r) return;
    const sid = r.serverId;
    if (!this.canManage(sid)) throw new ApiError(403, 'FORBIDDEN', 'Only server admins can delete planets.');
    const toDelete = (this.roomsByServer[sid] || []).filter((x) => x.id === roomId || x.parentId === roomId).map((x) => x.id);
    this.roomsByServer[sid] = (this.roomsByServer[sid] || []).filter((x) => !toDelete.includes(x.id));
    toDelete.forEach((id) => { this.roomMap.delete(id); this.botMap.delete(id); });
  }

  async getVoiceToken(roomId: string): Promise<VoiceTokenResponse> {
    const r = this.roomMap.get(roomId);
    const parentId = r?.parentId || roomId;
    const isMoon = Boolean(r?.parentId);
    return {
      token: 'demo', url: '', room: `demo_${parentId}`, roomId, zoneId: roomId,
      parentPlanetId: parentId, zoneKind: isMoon ? 'moon' : 'planet', identity: this.user.id,
    };
  }

  async listMessages(roomId: string) { return [...(this.messagesByRoom[roomId] || [])]; }

  async sendMessage(roomId: string, body: string, attachment?: MessageAttachment) {
    const msg: Message = { id: uuid(), roomId, author: this.user, body, attachmentUrl: attachment?.url || '', attachment, createdAt: new Date().toISOString() };
    (this.messagesByRoom[roomId] ||= []).push(msg);
    return msg;
  }

  private effectivePos(roomId: string): { pos: number; isPlaying: boolean } {
    const entry = this.botMap.get(roomId)!;
    return { pos: entry.st.isPlaying ? entry.basePosMs + (Date.now() - entry.startedAt) : entry.st.positionMs, isPlaying: entry.st.isPlaying };
  }

  async getBotState(roomId: string): Promise<BotState> {
    const entry = this.botMap.get(roomId);
    if (!entry) return { roomId, currentItem: null, isPlaying: false, positionMs: 0, queue: [], skipVotes: 0, skipNeeded: 1, updatedAt: Date.now(), repeatMode: 'off', shuffle: false };
    const { pos, isPlaying } = this.effectivePos(roomId);
    return { ...entry.st, isPlaying, positionMs: pos, queue: entry.st.queue.map((i) => ({ ...i })), currentItem: entry.st.currentItem ? { ...entry.st.currentItem } : null };
  }

  async addBotItem(roomId: string, url: string, kind: 'audio' | 'video' = 'audio', opts?: { playNext?: boolean; title?: string; durationSeconds?: number; thumbnailUrl?: string }): Promise<BotState> {
    await delay(120);
    const entry = this.botMap.get(roomId)!;
    let ytId = '';
    try {
      const u = new URL(url);
      ytId = u.hostname.includes('youtu.be') ? u.pathname.slice(1, 12) : u.searchParams.get('v') || '';
    } catch { if (/^[A-Za-z0-9_-]{11}$/.test(url.trim())) ytId = url.trim(); }
    const known = DEMO_YT.find((d) => d.id === ytId);
    const item = ytId
      ? this.mkItem(roomId, 'youtube', ytId, opts?.title || known?.title || `YouTube · ${ytId}`, this.user.displayName, entry.st.queue.length + 2)
      : this.mkItem(roomId, 'media', url, opts?.title || url.split('/').pop() || 'Direct stream', this.user.displayName, entry.st.queue.length + 2);
    if (ytId) {
      item.durationSeconds = opts?.durationSeconds || known?.durationSeconds || 0;
      if (opts?.thumbnailUrl) item.thumbnailUrl = opts.thumbnailUrl;
    }
    if (!ytId) item.kind = kind;
    if (!entry.st.currentItem) {
      this.advanceTo(roomId, item);
    } else if (opts?.playNext) {
      entry.st.queue = [item, ...entry.st.queue];
    } else {
      entry.st.queue = [...entry.st.queue, item];
    }
    return this.getBotState(roomId);
  }

  private advanceTo(roomId: string, item: BotItem | null) {
    const entry = this.botMap.get(roomId)!;
    entry.st.currentItem = item;
    entry.st.isPlaying = Boolean(item);
    entry.basePosMs = 0;
    entry.st.positionMs = 0;
    entry.startedAt = Date.now();
    entry.st.skipVotes = 0;
    entry.st.updatedAt = Date.now();
    entry.st.queue = entry.st.queue.filter((q) => q.id !== item?.id);
    this.handlers?.onEvent('bot.updated', this.snapshotBot(roomId));
  }

  private snapshotBot(roomId: string): BotState {
    const entry = this.botMap.get(roomId)!;
    const pos = entry.st.isPlaying ? entry.basePosMs + (Date.now() - entry.startedAt) : entry.st.positionMs;
    return { ...entry.st, positionMs: pos };
  }

  async botControl(roomId: string, action: BotControlAction, opts?: BotControlOpts): Promise<BotState> {
    const entry = this.botMap.get(roomId)!;
    if (action === 'play') {
      if (!entry.st.currentItem && entry.st.queue.length) {
        this.advanceTo(roomId, entry.st.queue[0]);
        return this.getBotState(roomId);
      }
      entry.st.isPlaying = true;
      entry.startedAt = Date.now();
    } else if (action === 'pause') {
      entry.st.positionMs = entry.st.isPlaying ? entry.basePosMs + (Date.now() - entry.startedAt) : entry.st.positionMs;
      entry.basePosMs = entry.st.positionMs;
      entry.st.isPlaying = false;
    } else if (action === 'seek') {
      entry.basePosMs = opts?.positionMs || 0;
      entry.st.positionMs = entry.basePosMs;
      entry.startedAt = Date.now();
    } else if (action === 'play_item' && opts?.itemId) {
      const found = entry.st.queue.find((q) => q.id === opts.itemId);
      if (found) { this.advanceTo(roomId, found); return this.getBotState(roomId); }
    } else if (action === 'next') {
      const next = entry.st.queue[0] || null;
      this.advanceTo(roomId, next);
      return this.getBotState(roomId);
    } else if (action === 'ended') {
      if (opts?.itemId && entry.st.currentItem?.id !== opts.itemId) return this.getBotState(roomId);
      if (entry.st.repeatMode === 'one' && entry.st.currentItem) {
        this.advanceTo(roomId, entry.st.currentItem);
      } else {
        const next = entry.st.queue[0] || (entry.st.repeatMode === 'all' && entry.st.currentItem ? entry.st.currentItem : null);
        this.advanceTo(roomId, next);
      }
      return this.getBotState(roomId);
    } else if (action === 'repeat') {
      const nextMode = opts?.repeatMode || (entry.st.repeatMode === 'off' ? 'all' : entry.st.repeatMode === 'all' ? 'one' : 'off');
      entry.st.repeatMode = nextMode;
    } else if (action === 'shuffle') {
      entry.st.shuffle = opts?.shuffle ?? !entry.st.shuffle;
    } else if (action === 'remove' && opts?.itemId) {
      if (entry.st.currentItem?.id === opts.itemId) {
        this.advanceTo(roomId, entry.st.queue[0] || null);
        return this.getBotState(roomId);
      }
      entry.st.queue = entry.st.queue.filter((i) => i.id !== opts.itemId);
    } else if (action === 'clear') {
      entry.st.queue = [];
    }
    entry.st.updatedAt = Date.now();
    this.handlers?.onEvent('bot.updated', this.snapshotBot(roomId));
    return this.getBotState(roomId);
  }

  async getBotAudioUrl(roomId: string) {
    await delay(150);
    const cur = this.botMap.get(roomId)?.st.currentItem;
    if (!cur) throw new Error('Nothing is playing.');
    if (cur.sourceType !== 'youtube') return { url: cur.sourceId, sourceType: 'direct', durationSeconds: cur.durationSeconds };
    return { url: this.syntheticMp3Url(), sourceType: 'mp3', durationSeconds: cur.durationSeconds };
  }

  async getMP3Status(roomId: string): Promise<MP3Status> {
    const cur = this.botMap.get(roomId)?.st.currentItem;
    return { videoId: cur?.sourceId, state: cur ? 'ready' : 'idle', cached: true };
  }

  private wavUrl: string | null = null;
  private syntheticMp3Url(): string {
    if (this.wavUrl) return this.wavUrl;
    const sr = 22050;
    const secs = 24;
    const n = sr * secs;
    const data = new DataView(new ArrayBuffer(44 + n * 2));
    const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) data.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF'); data.setUint32(4, 36 + n * 2, true); writeStr(8, 'WAVE'); writeStr(12, 'fmt ');
    data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true); data.setUint32(24, sr, true);
    data.setUint32(28, sr * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
    writeStr(36, 'data'); data.setUint32(40, n * 2, true);
    const notes = [220, 277.18, 329.63, 440, 329.63, 277.18];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = notes[Math.floor(t / 2) % notes.length];
      const env = Math.min(1, (t % 2) * 8) * Math.min(1, (2 - (t % 2)) * 4);
      const v = Math.sin(2 * Math.PI * f * t) * 0.22 * env + Math.sin(2 * Math.PI * (f / 2) * t) * 0.12 * env;
      data.setInt16(44 + i * 2, Math.round(v * 32767), true);
    }
    this.wavUrl = URL.createObjectURL(new Blob([data.buffer], { type: 'audio/wav' }));
    return this.wavUrl;
  }

  async voteSkip(roomId: string): Promise<BotState> {
    const entry = this.botMap.get(roomId)!;
    entry.st.skipVotes += 1;
    if (entry.st.skipVotes >= entry.st.skipNeeded) {
      this.advanceTo(roomId, entry.st.queue[0] || null);
    }
    return this.getBotState(roomId);
  }

  async searchYouTube(query: string, opts?: { music?: boolean }): Promise<BotSearchResponse> {
    await delay(380);
    const q = query.toLowerCase().trim();
    if (q.includes('quota')) {
      return { state: 'quota_exceeded', items: [], message: 'Daily search limit reached. Paste a link instead.' };
    }
    if (q.includes('empty') || q.includes('zzzzz')) {
      return { state: 'ok', items: [] };
    }
    // Rank tag matches first and keep other catalog tracks below so chips always return a useful ranked list.
    const tagHit = DEMO_YT.filter((d) => d.tags.some((t) => q.includes(t)));
    const rest = DEMO_YT.filter((d) => !tagHit.includes(d));
    const pool = [...tagHit, ...rest];
    const matched = pool.filter((d) => d.title.toLowerCase().includes(q) || d.channel.toLowerCase().includes(q));
    const finalPool = (matched.length ? [...matched, ...pool.filter((d) => !matched.includes(d))] : pool).slice(0, 8);
    const items = finalPool.map((d) => ({ id: d.id, title: d.title, channel: d.channel, durationSeconds: d.durationSeconds, thumbnailUrl: `https://i.ytimg.com/vi/${d.id}/mqdefault.jpg` }));
    return { state: 'ok', items };
  }

  private mockDMs: DMThread[] = [
    { id: 'dm-mira', isGroup: false, title: '', participants: [], updatedAt: iso(-4 * 60_000) },
    { id: 'dm-kai', isGroup: false, title: '', participants: [], updatedAt: iso(-38 * 60_000) },
  ];

  private friendIds = new Set<string>(['u-mira', 'u-kai']);

  async listFriends(): Promise<User[]> {
    return this.users.filter((u) => this.friendIds.has(u.id)).map((u) => ({ ...u, isOnline: true }));
  }

  async addFriend(userId: string): Promise<User[]> {
    if (this.sessionIsGuest) this.guestError('Friends require an account.');
    if (userId !== this.user.id && this.users.some((u) => u.id === userId)) this.friendIds.add(userId);
    return this.listFriends();
  }

  async removeFriend(userId: string): Promise<User[]> {
    this.friendIds.delete(userId);
    return this.listFriends();
  }

  async listDMs(): Promise<DMThread[]> {
    if (this.sessionIsGuest) this.guestError('Sign in to use private messages.');
    return this.mockDMs.map((t) => ({
      ...t,
      participants: t.isGroup ? t.participants : [this.user, this.users.find((u) => u.id === (t.id === 'dm-mira' ? 'u-mira' : 'u-kai'))!],
      lastMessage: this.dmMessages[t.id]?.slice(-1)[0],
    }));
  }

  async openDM(req: { userId?: string; username?: string; participantIds?: string[]; title?: string }): Promise<DMThread> {
    if (this.sessionIsGuest) this.guestError('Private messages require an account.');
    let thread: DMThread;
    if (req.participantIds?.length) {
      thread = { id: `dm-${Date.now()}`, isGroup: true, title: req.title || 'Group DM', participants: [this.user], updatedAt: new Date().toISOString() };
    } else {
      const target = this.users.find((u) => u.id === req.userId || u.username === req.username?.toLowerCase()) || this.users[1];
      thread = { id: `dm-${target.id}`, isGroup: false, title: '', participants: [this.user, target], updatedAt: new Date().toISOString() };
    }
    this.mockDMs = [thread, ...this.mockDMs.filter((t) => t.id !== thread.id)];
    this.handlers?.onEvent('dm.thread', thread);
    return thread;
  }

  async listDMMessages(dmId: string): Promise<Message[]> {
    if (this.dmMessages[dmId]) return this.dmMessages[dmId];
    const other = this.users.find((u) => dmId.includes(u.id)) || this.users[2];
    this.dmMessages[dmId] = [
      { id: uuid(), dmId, author: other, body: dmId.includes('mira') ? "Want to watch something in Saturn tonight? I queued a movie." : "Got ten minutes for a question later?", createdAt: iso(-20 * 60_000) },
    ];
    return [...this.dmMessages[dmId]];
  }

  async sendDMMessage(dmId: string, body: string, attachment?: MessageAttachment): Promise<Message> {
    const m: Message = { id: uuid(), dmId, author: this.user, body, attachmentUrl: attachment?.url || '', attachment, createdAt: new Date().toISOString() };
    (this.dmMessages[dmId] ||= []).push(m);
    return m;
  }

  async getDMCallToken(dmId: string): Promise<VoiceTokenResponse> {
    return { token: 'demo', url: '', room: `nebula_dm_${dmId}`, identity: this.user.id };
  }

  connectRealtime(_token: string, handlers: RealtimeHandlers): RealtimeConnection {
    this.handlers = handlers;
    handlers.onStatus?.('connected');
    if (!this.speakerTimer) {
      this.speakerTimer = window.setInterval(() => {
        for (const room of this.roomMap.values()) {
          const remotes = room.participants.filter((p) => p.userId !== this.user.id);
          if (!remotes.length) continue;
          for (const p of remotes) p.speaking = false;
          if (Math.random() > 0.25) {
            const chosen = remotes[Math.floor(Math.random() * remotes.length)];
            chosen.speaking = true;
            handlers.onEvent('presence.updated', { ...chosen });
            // Clear speaking after 2s so pulses breathe naturally.
            window.setTimeout(() => {
              chosen.speaking = false;
              handlers.onEvent('presence.updated', { ...chosen });
            }, 2000);
          } else {
            handlers.onEvent('presence.updated', { ...remotes[0] });
          }
        }
      }, 3800);
    }
    return {
      subscribeRoom: () => {},
      unsubscribeRoom: () => {},
      sendPresence: (patch) => {
        const r = this.roomMap.get(patch.roomId);
        if (!r) return;
        const existing = r.participants.find((p) => p.userId === this.user.id);
        const next: Participant = {
          userId: this.user.id, username: this.user.username, displayName: this.user.displayName,
          avatarUrl: this.user.avatarUrl, accentColor: this.user.accentColor, isGuest: this.user.isGuest,
          micMuted: patch.micMuted, deafened: patch.deafened, cameraOn: patch.cameraOn,
          screenSharing: Boolean(patch.screenSharing),
          speaking: patch.speaking && !patch.micMuted, edgeOverhearing: patch.edgeOverhearing,
          x: patch.x, y: patch.y, joinedAt: existing?.joinedAt || new Date().toISOString(), roomId: patch.roomId,
        };
        if (existing) Object.assign(existing, next); else r.participants.push(next);
      },
      leaveRoom: (roomId) => {
        const r = this.roomMap.get(roomId);
        if (r) r.participants = r.participants.filter((p) => p.userId !== this.user.id);
      },
      subscribeDM: () => {},
      close: () => {
        if (this.speakerTimer) { clearInterval(this.speakerTimer); this.speakerTimer = null; }
        this.handlers = null;
      },
    };
  }
}
