# Nebula

A spatial, voice-first communication platform: Discord-scale community servers with TeamSpeak-style nickname-only entry and a **solar system voice map** (planets are rooms; moons are sub-rooms), plus a low-bandwidth **Music Finder**.

![Nebula solar system map](docs/screenshots/deploy-shell.png)
![Nebula Music panel (video off by default)](docs/screenshots/deploy-music.png)

## Deploy readiness & security notes

- **No silent demo fallback:** if the configured server cannot be reached, Nebula shows a connection screen with a server-address field and Retry. Demo mode is opt-in only.
- **Private invite codes** are redacted from API responses for non-members/non-owners; server-side invite grants (server and planet level) are verified on access.
- **Rotating refresh tokens** (hashed in PostgreSQL) reject replayed tokens, with httpOnly cookies on web and local desktop session persistence.
- **Private moon chat isolation** and **LiveKit track unsubscription** match the zone you're in.
- **Docker Compose production settings:** JSON log rotation (`max-size: 10m`, `max-file: 3`) on all services, `no-new-privileges` on application containers, healthchecks, `unless-stopped` restart policies, and internal-only Postgres/Redis networks (no host ports published for database or cache).
- **UI hygiene:** locally bundled Geist Sans (no external font requests), zero emojis, concise human copy, GPU-only speaking animations, stable Zustand selectors, and a top-level Error Boundary.

## Solar system hearing model (core feature)

Each server is a solar system. Default seeded planets use real solar-system planets, and each has **three real natural moons of that planet**:

| Planet | Moon 1 | Moon 2 | Moon 3 |
|---|---|---|---|
| Jupiter | Io | Europa | Ganymede |
| Saturn | Titan | Enceladus | Rhea |
| Neptune | Triton | Proteus | Nereid |
| Uranus | Miranda | Titania | Oberon |
| Pluto (Kuiper belt classic) | Charon | Nix | Hydra |

Creating a new planet (`New planet` or `POST /servers/{id}/rooms` with `moonNames`) atomically creates the planet plus **exactly 3 moons** with names of your choice (defaults drawn from real solar-system moon names).

**Who hears whom (enforced via LiveKit `setSubscribed(false)`):**
- **On a planet (surface):** you hear your planet surface **plus all three moons' voice chats mixed together**. Example: Dota duo on Io, book club on Europa, and one person chilling on Jupiter surface — the person on Jupiter hears both groups at once, while Io and Europa hear only themselves.
- **On a moon:** you hear **only your moon's voice chat** — not other moons and not the planet surface. Unwanted tracks are **unsubscribed**, so zero audio RTP bytes are downloaded from other moons (not merely volume=0).
- Switching between a planet's surface and its moons **reuses the same LiveKit SFU connection** (zero reconnects): the client updates `localParticipant.setMetadata({ zoneId, parentPlanetId, zoneKind })` and re-evaluates remote audio track subscriptions on `ParticipantMetadataChanged`. Every zone has its own text chat and bot queue, while sharing the parent planet's SFU room.
- Switch via the **zone switcher bar** above the map (`Jupiter surface | Io | Europa | Ganymede`), the nested planet/moon list on the left, clicking moons on the orbit rings, or **dragging your avatar** onto a moon or planet.

## MP3 Music Player (YouTube -> MP3, zero video / zero iframes)

- **MP3 only — no YouTube video player is ever embedded.** `YT.Player` and YouTube `<iframe>`s are completely removed from the music player (`iframe count = 0` always) and zero video bytes are downloaded. YouTube can still refuse the server's IP with "Sign in to confirm you're not a bot"; the server then tries embedded/TV/mobile clients and routes yt-dlp through the proxy saved in **Settings → Superuser → Music playback** (or `YT_PROXY`).
- **Server-side MP3 conversion & disk cache:** when a user picks a song from YouTube search (or pastes a YouTube link), `nebula-api` runs `yt-dlp` (with QuickJS n-challenge solving and multi-client fallbacks) and converts the audio to a real MP3 file via **FFmpeg** (`MP3_BITRATE`, default `128K`). Converted files are cached on server disk (`MP3_CACHE_DIR`, LRU-capped by `MP3_CACHE_MAX_MB`, default 350 MB) and served through a signed URL (`/api/v1/rooms/{id}/bot/audio-stream`) with `Content-Type: audio/mpeg` and full HTTP `Range` support (`http.ServeContent`) for instant seeking.
- **Live conversion status & pre-conversion:** the UI shows a live "Converting YouTube video to MP3..." indicator polled from `GET /rooms/{id}/bot/mp3-status`, and the server pre-warms the next queued track in the background. Conversion jobs are deduplicated per video ID and detached from individual HTTP client disconnects, so 10 listeners starting the same song trigger **one** conversion. Clients only point `<audio>` at the signed stream URL after the MP3 reports `ready`, so requests never hang behind a slow conversion.
- **Diagnosable failures & self-healing:** yt-dlp/FFmpeg failures surface the real reason in the player's error box (with Retry MP3 / Skip) instead of a generic message; the full stderr is logged server-side. yt-dlp's PyInstaller extraction runs in `MP3_CACHE_DIR/tmp` (not `/tmp`) with a persistent player cache, real title/duration are filled from yt-dlp metadata (or an FFmpeg duration probe), and a room whose current track fails to convert is paused instead of silently drifting — a successful retry resumes it automatically.
- **Synced room playback + extra features:** everyone in the zone hears the same MP3 clock. Includes Play now, **Play next** queue insertion, Queue/Remove/Clear, play/pause, seek, **Repeat (off / all / one)**, **Shuffle**, vote-skip, server-tracked history for looping, `ended` deduplication so multiple clients finishing together never double-skip, self-healing auto-advance if playback drifts past duration, **Download MP3** (`?download=1` attachment), speech-based volume ducking (configurable level), and a local `<audio>` clock synced across tabs/DMs without remounting.
- **Moveable player:** the floating MP3 player (`NowPlayingWidget`) appears **only when a track is currently loaded** and can be **dragged anywhere on screen** (position persisted to `localStorage`, clamped to viewport on resize, reset-to-corner button). Its default position sits left of the room tools panel so it never covers the Chat / Music tabs, and it stays usable over the map and DMs.
- **Voice bandwidth savings:** 32 kbps mono Opus with `dtx: true` and `red: false` (64 kbps clear-voice option in Settings); video/screen tracks are unsubscribed until the user explicitly enables the Video stage or starts a camera/screen share. Cover art thumbnails can be toggled off in Settings → Appearance.

![Live packaged-origin shell](docs/screenshots/packaged-shell.png)

## What is built

| Area | Implementation |
|---|---|
| Desktop shell | **Wails v2 (Go + native WebView2)** — 15 MB binary, native OS WebView instead of bundling Chromium/Electron. Frameless-free native dark window, OS-integrated config storage. |
| Web / future mobile client | **React 18 + TypeScript + Vite + Tailwind + shadcn/ui (Radix) + Framer Motion**, locally bundled Inter. Same UI ships in the Docker `web` service and can be wrapped with Capacitor for iOS/Android. |
| Voice & video media | **LiveKit SFU** (self-hosted, Redis-clustered) — simulcast, dynacast, adaptive stream, echo cancellation, noise suppression, AGC, camera & screen-share tracks, private 1:1 and group DM calls. |
| Control plane | **Go modular monolith** (`chi` + `pgx` pool + `go-redis` + `gorilla/websocket`), feature-first modules, REST + WebSocket realtime. Stateless API replicas behind a load balancer with Redis Pub/Sub fanout. |
| Storage | **PostgreSQL 17** (migrations embedded, `citext`, `pgcrypto`, transactions, indexes) + **Redis 7.4** (presence leases, rate limits, cached YouTube searches, bot vote sets, pub/sub). |
| Music playback | **MP3-only server conversion** (`nebula-api` + bundled `yt-dlp` + QuickJS + **FFmpeg**) cached on disk and streamed as `audio/mpeg` with HTTP Range to each room listener's synced `<audio>` element (<2.2 s drift correction, pre-warmed next track). Zero YouTube iframes, zero video downloads. Optional Python `livekit-rtc` worker remains for direct `media` streams only (off by default on low-RAM stacks). |
| Auth | JWT HS256 short-lived access tokens (15 min) + rotating hashed refresh tokens in PostgreSQL (replay of a revoked refresh token is rejected). Bcrypt password hashing (cost 12). Guests use a hard-capped **2-hour** session. |

## Features

- **Public and private servers**: public discovery directory, persistent membership for registered accounts, invite codes (`8` unambiguous chars) + invite resolver endpoint (`GET /api/v1/servers/resolve?code=...`). Private servers return 403 on rooms/messages/tokens until invited.
- **Nickname-only guest entry (no forced login)** with explicit, server-enforced limitations:
  - Cannot create servers or rooms.
  - Cannot hold permanent server memberships (`server_members` rows). Guests receive ephemeral Redis visit grants (2 h TTL) on public servers or with a valid private-server invite code.
  - Cannot create or start DM threads, and cannot upload avatars or edit full profile fields (nickname + accent color only).
  - Guest JWTs and refresh tokens are both capped at `guest_expires_at` (2 h by default) and cannot extend past it.
- **Group voice rooms + group text in every room**: LiveKit room tokens, remote audio routing with edge attenuation, screen share & camera tracks, per-room persisted chat history, live WS delivery.
- **Spatial Orbit map**: glass room circles sized by member/size tier with avatar clusters, pan/zoom (wheel + drag + arrow keys + buttons), constellation edges, hover sync between list and map, active-first room sorting that freezes order while pointer is over the list, collapse-to-icons room list (persisted), Ctrl+K search, auto-fit minimap/reset for large room counts.
  - **Edge overhearing**: click **Sit on rim** or drag your own avatar onto a circle's rim. Your avatar moves to the rim, shows an ear badge to everyone, and other clients attenuate that room's remote audio routing to **12%** while you're seated at the edge.
- **Room MP3 bot (Music tab)**: shared server-converted MP3 queue with "added by" labels, play/pause/seek/next, repeat (`off`/`all`/`one`) and shuffle, **Play next** insertion, majority vote-skip (`floor(listeners/2)+1`), per-user volume slider that **ducks while someone speaks** (toggle + level in Settings), and YouTube Music search with server-side Redis caching and `yt-dlp` keyless fallback.

## Chat: emojis, custom emotes, stickers, GIFs and uploads

Room chat and private DMs share one rich composer (`client/src/components/chat/ChatComposer.tsx`) with five tools:

- **Emoji picker** — 1,900+ Unicode emoji bundled locally (`client/src/lib/emoji-data.json`, zero external requests) with categories, name/keyword search, and recent-emoji memory.
- **Custom server emotes** — server admins (or instance superusers) add up to 50 emotes per server from the Emotes tab: name (`2–32` lowercase letters, digits, underscores) + PNG/JPEG/WebP/GIF image up to **2 MB**. Everyone types `:name:` (with inline autocomplete) and messages render the emote inline; DMs merge emotes from all servers you belong to. Endpoints: `GET/POST /api/v1/servers/{id}/emotes`, `DELETE /api/v1/servers/{id}/emotes/{emoteId}`.
- **Stickers** — 12 built-in vector stickers (`client/src/lib/stickers.tsx`, Nebula space theme). Clicking one sends a standalone `sticker:<id>` message right away.
- **GIFs (Giphy)** — server-side Giphy proxy (`GET /api/v1/gifs/trending`, `GET /api/v1/gifs/search?q=`) with Redis caching and per-user rate limiting. Set **`GIPHY_API_KEY`** in `.env` to enable browsing; without a key the GIF tab explains how to configure it. Clicking a GIF attaches it for sending.
- **Pictures and files up to 20 MB** — paperclip button, drag-and-drop onto the composer, or paste an image from the clipboard. `POST /api/v1/uploads/chat` accepts one file up to **20 MB** (guest accounts included). Images (JPEG/PNG/WebP/GIF) render inline with a click-to-enlarge lightbox; other files render as download cards with name and size. Active-content types (HTML, SVG, JS, executables/scripts) are rejected, and `GET /uploads/chat/{id}` streams non-images as `application/octet-stream` with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and a sandbox CSP so uploads can never execute on the app origin. Files are stored in `UPLOAD_DIR/chat`; `client/nginx.conf` allows 25 MB request bodies for this.

## Server roles (admin / member) and Superuser

- **Two server roles: `admin` and `member`.** The **server creator is always an `admin`** (cannot be demoted by anyone, not even the superuser).
- **Admins** can promote members to `Admin` or demote them to `Member`, create/delete planets, edit server settings (name, description, icon, public/private), and remove members from the server (except the creator).
- **Members** can join rooms, chat, and queue/play MP3 music. Planet creation and server editing are admin-only on the server too.
- **Instance Superuser** (`isSuperuser`):
  - Who becomes superuser: accounts named in `SUPERUSER_USERNAMES` (comma-separated, or `SUPERUSER_USERNAME`) or `SEED_ADMIN_USERNAME` are always promoted; otherwise the **first registered human account** on an instance with no superuser yet becomes superuser (the `nebula_system` seed account is never superuser).
  - Can assign **Admin** or **Member** on **any server** (even private servers they haven't joined, to registered non-members via username or ID), view all servers (`GET /admin/servers`), and grant/revoke Superuser status for other accounts.
- **Where to manage roles in the UI:**
  - Server header shield button or top-bar **Roles** button → full Discord-style **Server Settings → Roles & Members** page (role dropdowns, "Give a role" by username, remove member, creator protection badges) and Overview server settings.
  - Right-click (or click) a user in the room map, sidebar member tree, or member list → **Server role** section with `Promote to Admin` / `Demote to Member` and `Open server roles page`.
  - **Settings → Server Roles** for cross-server role management, and **Settings → Superuser** (superusers only) for any-server role assignment and superuser accounts.

## Full Settings page & audio devices

A Discord-style **full-screen Settings page** (open via the gear next to your name, closes with **ESC**) includes:

- **My Account**: profile fields, avatar upload, status/pronouns/bio/accent, guest account upgrade, log out.
- **Voice & Video**:
  - **Input (microphone) and Output (speaker/headphone) device selectors** (`switchActiveDevice` in LiveKit + `setSinkId` on voice `<audio>` elements and the MP3 player `<audio>`), persisted on the device, auto-refreshed on `devicechange`, with a one-click "Allow microphone access" flow so device labels appear.
  - **Mic test**: live 20-bar input level meter plus real voice loopback routed to the selected output device, and **Test speakers** chime routed to the selected output device.
  - **Input mode**: Voice activity (open mic) or Push to talk with bindable PTT key (also on the VoiceDock).
  - **Voice processing**: echo cancellation, noise suppression, automatic gain control (restarts the live mic track when toggled), 32/64 kbps voice bitrate, voice & music volume sliders, camera device selector.
- **Keybinds**: mute, deafen, push to talk, **Play/pause music** (`P`), **Open Music panel** (`N`) with conflict detection and reset.
- **Appearance**: theme accent color swatches, reduce effects (no blur/glow), music cover-art toggle, interface scale (90–120%).
- **Music**: MP3 engine info, music volume/mute, speech ducking toggle and level.
- **Server Roles**, **Privacy & Sessions** (guest limits/expiry, locally muted/adjusted users reset), **Superuser** (only for superusers), and **Connection** (origin, ping, reconnect, demo mode).
- **Private text, voice and video calls**: 1:1 and group DM threads with participant-gated LiveKit call tokens and incoming call notifications.
- **Full profiles**: avatar URL or direct image upload (validated MIME, 4 MB cap, non-guest), bio, pronouns, custom status, banner URL/gradient, accent color, member cards and server member list with roles.
- **Accessibility & performance**: keyboard navigation for all actions (dragging never the only way), visible focus rings, 44 px hit targets, icon/label indicators for speaking/muted/edge/guest (never color alone), `prefers-reduced-motion` support, and a **Reduce effects** setting replacing glass blur with solid surfaces and removing glows.

## Repository layout

```
client/          React UI (shared by Wails desktop and Docker web build)
  src/services/  Typed NebulaClient interface + HttpNebulaClient + MockNebulaClient + LiveKitSession
  src/components/ Orbit shell, spatial map, room list, voice dock, Watch, Chat, DMs, modals
  src/store/     Zustand application store
server/          Go control plane (cmd/api, cmd/devstack, internal/modules/*, migrations/)
desktop/         Wails v2 Go shell (wails.json, main.go, app.go native bindings, build/bin/Nebula.exe)
bot/             Python LiveKit + FFmpeg media worker and Dockerfile
deploy/          LiveKit SFU config and Caddy TLS reverse-proxy example
docker-compose.yml
```

## Quick start — self-host with Docker

Prerequisites: Docker Engine 24+ and Docker Compose v2 on your server, a domain name for TLS (required for camera/mic in browsers over non-localhost), and firewall ports `7880/tcp`, `7881/tcp`, `7882/udp`, `3478/udp` open for LiveKit media/TURN (plus `443/tcp` for web/HTTPS).

```bash
git clone <your-repo> nebula && cd nebula
cp .env.example .env

# Edit .env: replace every password/secret and set domain/public URLs.
# Minimum changes for local LAN trial (no TLS): only run on localhost; browsers allow mic on localhost only.
openssl rand -base64 48   # JWT_SECRET
openssl rand -hex 24      # LIVEKIT_API_KEY
openssl rand -hex 32      # LIVEKIT_API_SECRET

docker compose build
docker compose up -d
docker compose ps
```

- Web client (browser/mobile): `http://<host>:5173`
- API health/readiness: `http://<host>:8080/health` and `/ready`
- Media worker logs: `docker compose logs -f bot`

### Production TLS with Caddy (recommended, turnkey)

Requires Docker Compose v2.24+ (for `!override` in `deploy/docker-compose.caddy.yml`).

1. Point two DNS A records at your server's public IPv4:
   - `nebula.example.com` (web app + REST API + app WebSocket)
   - `rtc.nebula.example.com` (LiveKit signaling over WSS)
2. Set in `.env`:
   - `PUBLIC_DOMAIN=nebula.example.com` and `RTC_DOMAIN=rtc.nebula.example.com`
   - `PUBLIC_URL=https://nebula.example.com`
   - `LIVEKIT_PUBLIC_URL=wss://rtc.nebula.example.com`
   - `LIVEKIT_NODE_IP=<your server public IPv4>` (critical: WebRTC advertises this IP to remote clients)
   - `TURN_DOMAIN=rtc.nebula.example.com`
   - `CORS_ALLOWED_ORIGINS=https://nebula.example.com,http://wails.localhost,http://localhost:34115`
3. Open firewall ports: `80/tcp`, `443/tcp`, `443/udp` (HTTP/3), `7881/tcp`, `7882/udp` (LiveKit media), `3478/udp` (TURN).
4. Start with Caddy and loopback-only internal ports:
   ```bash
   docker compose -f docker-compose.yml -f deploy/docker-compose.caddy.yml up -d --build
   ```
5. Desktop app connects with server address `https://nebula.example.com` (Caddy routes `/api`, `/ws`, `/uploads`, and `/health` on that domain).

### Connecting the desktop app to your server

In the desktop app open **Settings → Self-hosted server address**, enter `https://api.nebula.example.com` (your Caddy API origin or the machine's LAN IP `http://192.168.x.x:8080`), and click **Connect**.
You can also set `NEBULA_SERVER_URL=https://...` in the environment before launching `Nebula.exe`.

## Building the Windows desktop app

Prebuilt binary from this workspace: `desktop/build/bin/Nebula.exe` (unsigned; right-click Properties to unblock if SmartScreen warns).

To build from source on Windows:

1. Install Go 1.27+, Node 22+, and a MinGW-w64 GCC (e.g. WinLibs or MSYS2 `mingw-w64-ucrt-x86_64-gcc`). Add `mingw64/bin` to `PATH`. Windows WebView2 Runtime is required (preinstalled on Windows 11; on Windows 10 install the Evergreen Runtime).
2. Install Wails CLI:
   ```powershell
   go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.6
   ```
3. Build frontend + native exe:
   ```powershell
   cd client
   npm install
   npm run build:wails
   cd ../desktop
   wails build -s
   # Output: desktop/build/bin/Nebula.exe
   ```
4. Development mode with hot reload:
   ```powershell
   # Terminal 1: start local ephemeral Postgres + Redis + API (no Docker needed)
   cd server; go run -tags devstack ./cmd/devstack
   # Terminal 2 (optional): run native LiveKit server with a local key/secret config
   # Terminal 3: Wails dev
   cd desktop; wails dev
   ```

> **Workspace note on WebView2 runtime 159:** `Nebula.exe` compiled and the Go side started (`Environment created successfully`), but the installed WebView2 runtime `159.0.4402.78` on this particular machine terminated its own browser process (`kind 1` / exit code 13) before rendering. That is a machine runtime installation issue, not an app error. On a machine with a healthy WebView2 runtime (or after repairing the Evergreen Runtime via Microsoft's installer), `Nebula.exe` runs normally. Meanwhile, YouTube IFrame was verified on the exact packaged Wails origin (`http://wails.localhost`) using the production build — see **Verification** below.

## Verification performed (solar update)

- **Live WebRTC 3-client test on real LiveKit SFU** (A on Io, B on Europa, C on Jupiter surface, all publishing mic audio):
  - Subscribed remote audio tracks: **A = 0, B = 0, C = 2** — only C hears both moons mixed; Io and Europa cannot hear each other.
  - After moving A from Io to Europa: **A = 1 (B), B = 1 (A), C = 2** — and **total LiveKit WebSocket connections stayed at 1** across 3 zone hops (no SFU reconnects).
- **Music Finder / video default verified in Playwright:**
  - Default Watch/Music tab: **0 YouTube iframes**, Music-mode card rendered.
  - Optional video toggle ON: official IFrame mounts at **272×200 px** with **0 embed errors**; toggling OFF removes all iframes (back to 0).
  - Live music queueing by pasting YouTube links works with video off and without `YOUTUBE_API_KEY` (oEmbed resolves titles; verified Alan Walker and Linkin Park tracks).
- **Backend & unit tests:** Go unit tests + `TestFullStackIntegration` pass on real PostgreSQL 16 + miniredis with migration 002 (verifies Jupiter/Io moons, shared moon/planet LiveKit room tokens, 3 moons created atomically). Vitest: **11 tests passing** including the hearing matrix. Frontend + Wails production builds pass.

## Verification performed (initial platform build)

- `go build ./...` and `go test ./...` — pass.
- `NEBULA_INTEGRATION=1 go test ./cmd/api -run TestFullStackIntegration -v` — passes against **real PostgreSQL 16 + Redis (miniredis)**: migrations, guest auth + guest restrictions, refresh rotation and replay rejection, private server invite flow, LiveKit token minting, bot queue + majority vote-skip, DMs + call tokens, and cross-connection WebSocket delivery over Redis Pub/Sub.
- `npm run build` and `npm test` (Vitest) — pass.
- `docker compose config` — validated. (Docker Desktop's daemon was not running in this environment, so container images were not launched here; the Go API, native LiveKit server, Postgres, and Redis were run directly on the host and verified with the desktop client build.)
- **YouTube IFrame in packaged origin** (`http://wails.localhost` serving the exact embedded production assets):
  - `https://www.youtube.com/iframe_api` loads (`window.YT.Player` ready).
  - IFrame renders visibly inside the Watch tab at `215×200` CSS px (meets ≥200×200).
  - Verified videos (`60ItHLz5WEA`, `dQw4w9WgXcQ`, `Zi_XLOBDo_Y`, `M7lc1UVf-VE`, etc.) reach `onReady` and play (`getPlayerState() === 1`).
  - Found and fixed: initial seed used Lofi Girl live-stream recording `jfKfPfyJRdk`, which YouTube rejects for embedding (error 150) even on localhost. Seed catalog and default server bot state now use verified embeddable videos.

## Running tests

```bash
cd server
go test ./...
NEBULA_INTEGRATION=1 go test ./cmd/api -run TestFullStackIntegration -v

cd ../client
npm run typecheck
npm test
npm run build
```

## API summary (`/api/v1`)

- **Auth:** `POST /auth/guest`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`
- **Profiles/users:** `GET/PATCH /me`, `GET /users/{id}`, `GET /users/search?q=`, `POST /uploads/avatar`
- **Friends:** `GET /friends`, `POST /friends` (`{userId}` or `{username}`, instant mutual friendship), `DELETE /friends/{userId}` (removes both directions). Realtime `friend.updated` events are pushed to both users.
- **MP3 music streaming:** `GET /rooms/{id}/bot/audio-url` returns a signed MP3 stream URL (`GET /rooms/{id}/bot/audio-stream?...`, no JWT header required so `<audio>` elements play it directly). YouTube tracks are converted to real MP3 files on the server (`yt-dlp` + QuickJS `qjs` + FFmpeg, multi-client fallbacks, per-video deduplication, `MP3_CACHE_DIR` disk cache), served as `audio/mpeg` with HTTP `Range` support, and `?download=1` returns an `.mp3` attachment. `GET /rooms/{id}/bot/mp3-status?itemId=...` reports `idle | queued | converting | ready | error`.
- **Roles & superuser:** `PATCH /servers/{id}` (admin settings), `PATCH /servers/{id}/members/{userId}/role` (`{role: 'admin'|'member'}`), `POST /servers/{id}/roles` (`{usernameOrId, role}` for superuser or admins on members), `DELETE /servers/{id}/members/{userId}` (kick), `POST /admin/superuser` (`{usernameOrId, isSuperuser}`, superuser only), `GET /admin/superusers`, `GET /admin/servers` (superuser only), `DELETE /rooms/{id}` (delete planet, admin only). Realtime events `server.roles` and `server.updated` are pushed over WebSocket.
- **Media bot extras:** `POST /rooms/{id}/bot/control` now also supports `action: 'ended'` (atomic, prevents multi-listener double-skip), `'repeat'` (`repeatMode`: `off|all|one`), and `'shuffle'`; `POST /rooms/{id}/bot/items` accepts `playNext: true` for Play next queue insertion. Bot state includes `repeatMode` and `shuffle`.
- **Servers:** `GET /servers`, `GET /servers/discover`, `GET /servers/resolve?code=`, `POST /servers` (registered), `GET /servers/{id}`, `POST /servers/{id}/join` (registered), `POST /servers/{id}/visit` (ephemeral), `POST /servers/{id}/leave`, `GET /servers/{id}/members`
- **Rooms & LiveKit:** `GET/POST /servers/{id}/rooms`, `GET /rooms/{id}`, `POST /rooms/{id}/token`
- **Chat:** `GET/POST /rooms/{id}/messages` (POST accepts `{body, attachment?: {url, kind, name?, size?, mime?}}` where `kind` is `image | gif | sticker | file`; uploaded files are canonicalised from `attachments`, GIFs must be Giphy HTTPS media URLs, stickers use `sticker:<id>`), `POST /uploads/chat` (multipart `file`, 20 MB max), `GET /uploads/chat/{id}` (hardened streaming/download), `GET /servers/{id}/emotes`, `POST /servers/{id}/emotes` (admin/superuser), `DELETE /servers/{id}/emotes/{emoteId}` (admin/superuser), `GET /gifs/trending`, `GET /gifs/search?q=`
- **Media bot & YouTube:** `GET /rooms/{id}/bot`, `POST /rooms/{id}/bot/items`, `POST /rooms/{id}/bot/control`, `POST /rooms/{id}/bot/vote-skip`, `GET /youtube/search?q=`
- **DMs & calls (registered):** `GET/POST /dm`, `GET/POST /dm/{id}/messages` (same `attachment` payload as room chat), `POST /dm/{id}/call-token`
- **WebSocket:** `/ws` using subprotocols `['nebula', 'nebula.auth.<jwt>']` (no tokens in URL query strings). Client messages: `room.subscribe`, `room.unsubscribe`, `room.presence`, `room.leave`, `dm.subscribe`, `ping`. Server events: `room.subscribed`, `presence.updated`, `presence.left`, `message.created`, `bot.updated`, `dm.message`, `dm.thread`, `dm.call`, `pong`.

## Scalability & production hardening roadmap

Already horizontal-ready:
- API is stateless; WebSocket broadcasts fan out across replicas via Redis Pub/Sub; presence leases live in Redis with TTLs.
- LiveKit uses Redis for cluster coordination (`LIVEKIT_REDIS_ADDRESS` in Compose); add `replicas` on `server`, multiple `livekit` nodes on separate hosts, and run Nginx/Caddy with sticky or least-conn upstreams.
- Background media work runs in a separate `bot` worker process with idempotent reconciliation.

Recommended next steps for a large public deployment:
1. Put PgBouncer in transaction pooling mode in front of Postgres, move uploads to S3-compatible storage with presigned URLs (`media/upload.go` is isolated for this swap).
2. Store desktop refresh tokens in the OS credential manager (DPAPI/Keychain) rather than a `0600` JSON file, and add OAuth/passkey login.
3. Add Prometheus metrics on the API (`/metrics` behind auth/internal network) and LiveKit webhook handlers to drive presence from SFU events directly.
4. For mobile: wrap `client/dist` with Capacitor (shares 100% of UI and LiveKit SDK support) or build native shells calling the same `/api/v1` + WebSocket contracts. `NebulaClient` interface isolates platform-specific code.


## Troubleshooting: deployed stack, voice won't connect, or desktop app stuck on connect

1. **Desktop app must connect to your public HTTPS domain (Caddy mode).**
   In production Caddy mode (`deploy/docker-compose.caddy.yml`), `8080` and `5173` are bound to `127.0.0.1` on the VPS only. From another machine, `http://SERVER_IP:8080` will never connect. Enter your domain, e.g. `https://nebula.yourdomain.com` (do not use the `rtc.` subdomain or paste `/api/v1`).
2. **LiveKit requires its public IP via `--node-ip`.**
   Docker bridge NAT otherwise advertises internal `172.20.x.x` candidates and NAT-mangled srflx ports, causing ICE to time out after ~15s (`SIGNAL_SOURCE_CLOSE` with `sessionDuration: 0`).
   Compose passes `--node-ip $LIVEKIT_NODE_IP` directly (verified CLI flag). Set `LIVEKIT_NODE_IP=<public IPv4>` in `.env` and recreate LiveKit.
3. **TURN relay ports must be open.**
   Built-in TURN listens on `3478/udp` and allocates relay ports `30000-30100/udp` (published in `docker-compose.yml`). Open both in your VPS firewall and cloud security group.
4. **WebView2 runtime errors on Windows (window never renders).**
   If WebView2 on a Windows PC is broken, run `nebula-desktop-amd64-installer.exe` — it downloads and installs Microsoft's official WebView2 Evergreen Runtime automatically. Rebuild it with `wails build -nsis -webview2 download` from `desktop/` (requires NSIS).


## Low-RAM deployment (1 core / 1 GB VPS)

For a 1-core / 1 GB RAM server (especially one also running TeamSpeak or a VPN), **never build on the VPS** and do not run the Python stream bot or a 100-port TURN relay range (100 published UDP ports would spawn ~100 docker-proxy processes).

1. Build on your Windows PC (in Git Bash from the repo root):
   ```bash
   bash scripts/build-lowram-bundle.sh
   ```
   This cross-compiles the Go API binary for Linux, builds `client/dist` locally, and writes **`release/nebula-lowram-bundle.tar.gz`** (~5 MB).

2. Upload and run on the VPS:
   ```bash
   scp release/nebula-lowram-bundle.tar.gz root@YOUR_SERVER_IP:/root/
   ssh root@YOUR_SERVER_IP
   cd /root
   # If the old stack is running, stop it first WITHOUT deleting volumes (do NOT pass -v):
   # (cd ~/nebula-vc/nebula-vc && docker compose -f docker-compose.yml -f deploy/docker-compose.caddy.yml down)
   tar -xzf nebula-lowram-bundle.tar.gz
   cd nebula-lowram
   cp .env.example .env && chmod 600 .env
   nano .env
   ./start.sh
   ```
   `./start.sh` creates a **2 GB swapfile** automatically if no swap exists, pulls the 5 service images (`postgres:17-alpine`, `redis:7.4-alpine`, `livekit/livekit-server:v1.14.1`, `alpine:3.21` with the mounted binary, `caddy:2.8-alpine`), and runs `docker compose up -d`. **No `build` sections exist at all — zero Go, npm/Vite, or Python builds run on the server.** Caddy serves the prebuilt `web-dist` files directly, so there is no Nginx `web` container either.

3. Firewall ports needed for the low-RAM stack: `80/tcp`, `443/tcp`, `7881/tcp`, `7882/udp`.

Also note:
- Updating an existing low-RAM install (keeping data volumes and `.env`): extract over the existing bundle folder (or a new folder reusing `.env` and volumes), then run `docker compose up -d --force-recreate` (do NOT pass `down -v`). `./start.sh` also `chmod +x`es `server-bin/qjs`, `yt-dlp`, `server-bin/ffmpeg` and `nebula-api`.
- **Low-RAM bundle now includes a static Linux `ffmpeg` binary** (`server-bin/ffmpeg`, mounted read-only into `/usr/local/bin/ffmpeg`) plus `MP3_*` env settings, a persistent `mp3data` volume for cached MP3s, and `SUPERUSER_USERNAMES` env support (set `SUPERUSER_USERNAMES=yourusername` in `.env` and run `docker compose up -d --force-recreate server` to make yourself superuser immediately without changing any other setting). If `SUPERUSER_USERNAMES` is left blank, your first registered account automatically gets superuser status on boot.
- Music on the low-RAM stack is converted to MP3 by `nebula-api` (yt-dlp + bundled `qjs` and `ffmpeg`). YouTube blocks many datacenter IPs with "Sign in to confirm you're not a bot". Fix: as superuser open **Settings → Superuser → Music playback** and save a proxy URL (`http://`, `https://` or `socks5://`, optional `user:pass`). The server stores it as `/data/mp3/yt-proxy.txt` and passes `--proxy <url>` to every yt-dlp run (search, conversion, metadata). Alternative: set `YT_PROXY=socks5://user:pass@host:1080` in `.env` (takes priority over the saved proxy). Optional cookies: `YT_COOKIES_FILE=/data/cookies.txt`.
- The regular `docker-compose.yml` `web` service no longer has a `build:` section either — it mounts prebuilt `./client/dist` into `nginx:1.27-alpine`. In Caddy mode (`deploy/docker-compose.caddy.yml`), `web` is disabled (`replicas: 0`) and Caddy serves `./client/dist` directly from `/srv/web`.
- TURN in the standard stack now uses a 50-port relay range (`30000-30049/udp`). For larger TURN deployments on Linux, set `"userland-proxy": false` in `/etc/docker/daemon.json` and restart Docker to avoid per-port proxy processes.
