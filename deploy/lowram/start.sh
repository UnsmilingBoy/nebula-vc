#!/usr/bin/env bash
# Runs on the VPS. Adds swap if missing and starts Nebula without building anything.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  echo "Created .env — edit it with your domains, public IPv4 and generated secrets, then run ./start.sh again:"
  echo "  nano .env"
  exit 1
fi

# Auto-create a 2 GB swapfile on first run (prevents OOM freezes on 1 GB RAM VPS).
if [ "$(id -u)" = "0" ] && [ "$(swapon --show --noheadings 2>/dev/null | wc -l)" -eq 0 ]; then
  echo "No swap detected — creating a 2 GB swapfile..."
  if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile || true
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 >/dev/null 2>&1 || true
fi

for f in server-bin/nebula-api server-bin/qjs server-bin/yt-dlp server-bin/ffmpeg; do
  [ ! -f "$f" ] || chmod +x "$f"
done
echo "Pulling container images (no local builds)..."
docker compose pull -q
docker compose up -d
echo ""
echo "Done. Container status:"
docker compose ps
echo ""
echo "Memory:"
free -m || true
