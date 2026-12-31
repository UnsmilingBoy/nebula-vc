#!/usr/bin/env bash
# Builds Nebula for a 1-core / 1 GB RAM VPS on your local machine (no VPS compilation).
# Output: release/nebula-lowram-bundle.tar.gz
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "1/4 Building static Linux Go API binary (local cross-compile)..."
rm -rf release/nebula-lowram
mkdir -p release/nebula-lowram/server-bin
(
  cd server
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o ../release/nebula-lowram/server-bin/nebula-api ./cmd/api
)
chmod +x release/nebula-lowram/server-bin/nebula-api

echo "2/4 Building React frontend on this machine..."
(
  cd client
  npm run build
)
rm -rf release/nebula-lowram/web-dist
cp -r client/dist release/nebula-lowram/web-dist


if [ ! -s scripts/cache/yt-dlp_linux ]; then
  echo "Downloading yt-dlp_linux (one-time cache)..."
  mkdir -p scripts/cache
  curl -sL -o scripts/cache/yt-dlp_linux "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux"
fi
cp scripts/cache/yt-dlp_linux release/nebula-lowram/server-bin/yt-dlp

if [ ! -s scripts/cache/cacert.pem ]; then
  mkdir -p scripts/cache
  curl -sL -o scripts/cache/cacert.pem "https://curl.se/ca/cacert.pem"
fi
cp scripts/cache/cacert.pem release/nebula-lowram/server-bin/ca-bundle.crt

if [ ! -s scripts/cache/qjs-linux-x86_64 ]; then
  echo "Downloading QuickJS-ng static Linux binary (one-time cache, 2.8MB)..."
  mkdir -p scripts/cache
  curl -fL --retry 2 -o scripts/cache/qjs-linux-x86_64 "https://github.com/quickjs-ng/quickjs/releases/download/v0.19.0/qjs-linux-x86_64"
fi
cp scripts/cache/qjs-linux-x86_64 release/nebula-lowram/server-bin/qjs

if [ ! -s scripts/cache/ffmpeg-linux-amd64 ]; then
  echo "Downloading static Linux ffmpeg (one-time cache)..."
  mkdir -p scripts/cache
  curl -fL --retry 2 -o scripts/cache/ffmpeg-linux.tar.xz "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz"
  python - <<'PYF'
import tarfile
t = tarfile.open('scripts/cache/ffmpeg-linux.tar.xz')
m = [x for x in t.getmembers() if x.name.endswith('/ffmpeg') and x.isfile()][0]
with t.extractfile(m) as src, open('scripts/cache/ffmpeg-linux-amd64', 'wb') as dst:
    dst.write(src.read())
PYF
fi
cp scripts/cache/ffmpeg-linux-amd64 release/nebula-lowram/server-bin/ffmpeg
chmod +x release/nebula-lowram/server-bin/yt-dlp release/nebula-lowram/server-bin/qjs release/nebula-lowram/server-bin/ffmpeg

echo "3/4 Copying low-RAM runtime config..."
cp deploy/lowram/docker-compose.yml release/nebula-lowram/docker-compose.yml
cp deploy/lowram/env.example release/nebula-lowram/.env.example
cp deploy/lowram/start.sh release/nebula-lowram/start.sh
cp deploy/lowram/Caddyfile release/nebula-lowram/Caddyfile
cp deploy/lowram/livekit.yaml release/nebula-lowram/livekit.yaml
chmod +x release/nebula-lowram/start.sh

cat > release/nebula-lowram/DEPLOY.txt <<'TXT'
Nebula low-RAM deployment (1 core CPU / 1 GB RAM) — NO builds run on your server, and NO web container.
Caddy serves the prebuilt static files directly and terminates HTTPS.

1. Upload from your PC (Git Bash):
     scp release/nebula-lowram-bundle.tar.gz root@YOUR_SERVER_IP:/root/

2. On the VPS:
     cd /root
     tar -xzf nebula-lowram-bundle.tar.gz
     cd nebula-lowram
     cp .env.example .env && chmod 600 .env
     nano .env
   Fill in .env:
     PUBLIC_DOMAIN=your-real-domain          (e.g. nebula.example.org)
     RTC_DOMAIN=rtc.your-real-domain
     PUBLIC_URL=https://your-real-domain
     LIVEKIT_PUBLIC_URL=wss://rtc.your-real-domain
     LIVEKIT_NODE_IP=77.37.65.215            (your VPS public IPv4)
     POSTGRES_PASSWORD / REDIS_PASSWORD / JWT_SECRET / LIVEKIT_API_KEY / LIVEKIT_API_SECRET
   Generate secrets on the VPS with:
     openssl rand -hex 24; openssl rand -hex 32; openssl rand -base64 48

3. Open firewall ports (cloud panel AND ufw if enabled):
     80/tcp, 443/tcp, 7881/tcp, 7882/udp, 3478/udp, 30000-30015/udp
   (If using ufw: for p in 80/tcp 443/tcp 7881/tcp 7882/udp 3478/udp 30000:30015/udp; do sudo ufw allow $p; done)

4. Start (auto-creates a 2 GB swapfile if none exists, pulls images, runs zero builds):
     ./start.sh

5. Check health:
     docker compose ps
     free -m
     docker compose logs server caddy livekit --tail 40
     curl https://YOUR_PUBLIC_DOMAIN/health     (once DNS resolves and Let's Encrypt issues cert)

Notes:
- Project name is "nebula", so existing Postgres volume nebula_pgdata and Caddy certs in nebula_caddydata are reused.
  Stop the old stack first from its folder: docker compose -f docker-compose.yml -f deploy/docker-compose.caddy.yml down
  (do NOT pass -v to down, so data volumes are not deleted).
- Python/FFmpeg bot worker is omitted to stay well inside 1 GB RAM. LiveKit TURN stays on loopback/TURN range above.
- MP3-only YouTube music: user picks music from YouTube search -> server converts it to real MP3 files (yt-dlp + bundled static
  ffmpeg + QuickJS) cached on disk (/data/mp3 volume) and serves audio/mpeg with Range seek to all listeners in the room.
  YouTube blocks many server IPs with "Sign in to confirm you're not a bot". Fix: sign in as superuser in the app, open
  Settings -> Superuser -> Music playback, and save a proxy URL (http://, https:// or socks5://, with optional user:pass).
  The server saves it on the mp3data volume as /data/mp3/yt-proxy.txt and passes it to yt-dlp as --proxy. Optional .env
  override: YT_PROXY=socks5://user:pass@host:1080 (takes priority over the saved proxy). Other optional overrides:
  SUPERUSER_USERNAMES=yourusername (instance superuser who can grant admin/member roles on any server),
  YT_COOKIES_FILE=/data/cookies.txt (mounted cookies.txt), PIPED_API_URLS=.
- Updating an existing install: unpack over the folder (keep .env and volumes), then run ./start.sh.
- Desktop app: connect to https://YOUR_PUBLIC_DOMAIN (NOT :8080 and NOT the rtc. subdomain).
TXT

echo "4/4 Packing release/nebula-lowram-bundle.tar.gz (with explicit POSIX 0755 modes for binaries)..."
# On Windows, MSYS tar records NTFS files as 0644 (non-executable) even after chmod +x,
# which breaks bind-mounted binaries on Linux with "permission denied". Pack via Python
# tarfile with explicit POSIX modes so tar -xzf on Linux always writes executable files.
python - <<'PY'
import os, tarfile

root = 'release/nebula-lowram'
out = 'release/nebula-lowram-bundle.tar.gz'
exec_names = {'nebula-api', 'qjs', 'yt-dlp', 'ffmpeg', 'start.sh'}

def norm_lf(path):
    with open(path, 'rb') as f:
        data = f.read()
    data = data.replace(b'\r\n', b'\n')
    with open(path, 'wb') as f:
        f.write(data)

for name in ('start.sh',):
    norm_lf(os.path.join(root, name))

with tarfile.open(out, 'w:gz', format=tarfile.PAX_FORMAT) as tf:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        filenames.sort()
        rel_dir = os.path.relpath(dirpath, 'release')
        ti_dir = tf.gettarinfo(dirpath, arcname=rel_dir.replace(os.sep, '/'))
        ti_dir.mode = 0o755
        ti_dir.uid, ti_dir.gid = 0, 0
        ti_dir.uname, ti_dir.gname = 'root', 'root'
        tf.addfile(ti_dir)
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            arc = os.path.join(rel_dir, fn).replace(os.sep, '/')
            ti = tf.gettarinfo(full, arcname=arc)
            ti.mode = 0o755 if fn in exec_names else 0o644
            ti.uid, ti.gid = 0, 0
            ti.uname, ti.gname = 'root', 'root'
            with open(full, 'rb') as fh:
                tf.addfile(ti, fh)
print('Packed with POSIX modes')
PY
python - <<'PY'
import tarfile
with tarfile.open('release/nebula-lowram-bundle.tar.gz', 'r:gz') as tf:
    for m in tf.getmembers():
        if m.name.endswith(('nebula-api', 'qjs', 'yt-dlp', 'ffmpeg', 'start.sh')):
            print(f'{m.mode:04o} {m.name}')
            assert m.mode == 0o755, f'{m.name} must be 0755 in tar, got {oct(m.mode)}'
PY
ls -lh release/nebula-lowram-bundle.tar.gz release/nebula-lowram/server-bin/nebula-api
