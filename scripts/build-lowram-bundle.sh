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
chmod +x release/nebula-lowram/server-bin/yt-dlp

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
- Python/FFmpeg bot worker and TURN relay are omitted to stay well inside 1 GB RAM.
- Desktop app: connect to https://YOUR_PUBLIC_DOMAIN (NOT :8080 and NOT the rtc. subdomain).
TXT

echo "4/4 Packing release/nebula-lowram-bundle.tar.gz..."
tar -czf release/nebula-lowram-bundle.tar.gz -C release nebula-lowram
ls -lh release/nebula-lowram-bundle.tar.gz release/nebula-lowram/server-bin/nebula-api
