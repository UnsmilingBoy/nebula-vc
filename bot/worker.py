"""
Nebula Room Media Worker

Publishes direct audio/video URLs into LiveKit rooms via FFmpeg so every listener
receives the same media track. YouTube items are intentionally NOT downloaded or
extracted; they are rendered by each client's official YouTube IFrame player using
the shared room playback state.

State sources (idempotent reconciliation + instant pub/sub):
  1. Redis Pub/Sub on `nebula:bot:control` for immediate changes (<250ms).
  2. PostgreSQL polling every 20s for self-healing after worker/API restarts.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import signal
import time
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import asyncpg
from livekit import api, rtc
from redis.asyncio import Redis

CONTROL_CHANNEL = "nebula:bot:control"
SAMPLE_RATE = 48_000
CHANNELS = 2
SAMPLES_PER_FRAME = 960  # 20ms at 48kHz
BYTES_PER_SAMPLE = 2
AUDIO_CHUNK = SAMPLES_PER_FRAME * CHANNELS * BYTES_PER_SAMPLE  # 3840 bytes

VIDEO_W, VIDEO_H, VIDEO_FPS = 960, 540, 24
VIDEO_FRAME_BYTES = VIDEO_W * VIDEO_H * 4  # RGBA

LOG = logging.getLogger("nebula-bot")


def read_exact(stream: Any, size: int) -> bytes:
    buf = bytearray()
    while len(buf) < size:
        chunk = stream.read(size - len(buf))
        if not chunk:
            break
        buf.extend(chunk)
    return bytes(buf)


@dataclass
class DesiredPlayback:
    room_id: str
    livekit_room: str
    source_type: str
    source_id: str
    kind: str
    is_playing: bool
    position_ms: int
    fingerprint: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DesiredPlayback | None:
        if data.get("sourceType") != "media" or not data.get("sourceId"):
            return None
        room_id = str(data["roomId"])
        return cls(
            room_id=room_id,
            livekit_room=str(data.get("livekitRoom") or "nebula_room_" + room_id.replace("-", "")),
            source_type="media",
            source_id=str(data["sourceId"]),
            kind=str(data.get("kind") or "audio"),
            is_playing=bool(data.get("isPlaying")),
            position_ms=int(data.get("positionMs") or 0),
            fingerprint="",
        )

    def with_fingerprint(self) -> DesiredPlayback:
        # Playback position must never be part of the restart fingerprint.
        self.fingerprint = f"{self.source_id}|{self.kind}|{self.is_playing}"
        return self


class MediaSession:
    def __init__(self, room_id: str, livekit_room: str, cfg: dict[str, str]):
        self.room_id = room_id
        self.livekit_room = livekit_room
        self.cfg = cfg
        self.room = rtc.Room()
        self.audio_source = rtc.AudioSource(SAMPLE_RATE, CHANNELS, queue_size_ms=1500)
        self.video_source = rtc.VideoSource(VIDEO_W, VIDEO_H)
        self.audio_track: rtc.LocalAudioTrack | None = None
        self.video_track: rtc.LocalVideoTrack | None = None
        self.video_pub: rtc.LocalTrackPublication | None = None
        self.audio_proc: asyncio.subprocess.Process | None = None
        self.video_proc: asyncio.subprocess.Process | None = None
        self.tasks: list[asyncio.Task] = []
        self.current: DesiredPlayback | None = None
        self.current_started_mono = 0.0
        self.lock = asyncio.Lock()
        self.stopped = False

    async def connect(self) -> None:
        identity = f"nebula-bot-{self.room_id[:12]}"
        token = (
            api.AccessToken(self.cfg["LIVEKIT_API_KEY"], self.cfg["LIVEKIT_API_SECRET"])
            .with_identity(identity)
            .with_name(self.cfg.get("BOT_DISPLAY_NAME", "Nebula Bot"))
            .with_metadata(json.dumps({"zoneId": self.room_id, "isBot": True}))
            .with_ttl(timedelta(hours=6))
            .with_grants(
                api.VideoGrants(
                    room_join=True,
                    room=self.livekit_room,
                    can_publish=True,
                    can_subscribe=False,
                    can_publish_data=False,
                )
            )
            .to_jwt()
        )
        await self.room.connect(self.cfg["LIVEKIT_URL"], token)
        self.audio_track = rtc.LocalAudioTrack.create_audio_track("nebula-music", self.audio_source)
        await self.room.local_participant.publish_track(self.audio_track)
        self.video_track = rtc.LocalVideoTrack.create_video_track("nebula-video", self.video_source)
        self.video_pub = await self.room.local_participant.publish_track(
            self.video_track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_CAMERA)
        )
        await self.video_pub.mute()
        LOG.info("bot joined room", extra={"room": self.livekit_room, "identity": identity})

    async def apply(self, desired: DesiredPlayback) -> None:
        async with self.lock:
            if self.stopped:
                return
            pos_ms = desired.position_ms
            if self.current and self.current.fingerprint == desired.with_fingerprint().fingerprint:
                # Only restart on large drift (>3s) for an active item; seek commands also land here.
                elapsed_ms = int((time.monotonic() - self.current_started_mono) * 1000) + self.current.position_ms
                if abs(elapsed_ms - pos_ms) < 3000 and desired.is_playing == self.current.is_playing:
                    return
            desired = desired.with_fingerprint()
            await self._stop_ffmpeg()
            self.current = desired
            if not desired.is_playing or self.room.connection_state != rtc.ConnectionState.CONN_CONNECTED:
                return
            self.current.position_ms = pos_ms
            self.current_started_mono = time.monotonic()
            self.current.fingerprint = desired.fingerprint
            self.tasks = [
                asyncio.create_task(self._pump_audio(desired.source_id, pos_ms)),
            ]
            if desired.kind == "video":
                if self.video_pub is not None:
                    with contextlib.suppress(Exception):
                        await self.video_pub.unmute()
                self.tasks.append(asyncio.create_task(self._pump_video(desired.source_id, pos_ms)))
            else:
                if self.video_pub is not None:
                    with contextlib.suppress(Exception):
                        await self.video_pub.mute()

    async def _pump_audio(self, url: str, start_ms: int) -> None:
        cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-reconnect", "1", "-reconnect_streamed", "1"]
        if start_ms > 500:
            cmd += ["-ss", f"{start_ms / 1000:.2f}"]
        cmd += ["-i", url, "-vn", "-ac", str(CHANNELS), "-ar", str(SAMPLE_RATE), "-f", "s16le", "pipe:1"]
        try:
            self.audio_proc = await asyncio.create_subprocess_exec(
                *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL
            )
            loop = asyncio.get_running_loop()
            while not self.stopped and self.audio_proc.stdout is not None:
                data = await loop.run_in_executor(None, read_exact, self.audio_proc.stdout, AUDIO_CHUNK)
                if len(data) < AUDIO_CHUNK:
                    break
                frame = rtc.AudioFrame.create(SAMPLE_RATE, CHANNELS, SAMPLES_PER_FRAME)
                frame.data[:] = data
                await self.audio_source.capture_frame(frame)
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            LOG.warning("audio pipeline ended", extra={"room": self.room_id, "error": str(exc)})
        finally:
            await self._terminate_proc(self.audio_proc)

    async def _pump_video(self, url: str, start_ms: int) -> None:
        cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-re"]
        if start_ms > 500:
            cmd += ["-ss", f"{start_ms / 1000:.2f}"]
        cmd += [
            "-i", url, "-an",
            "-vf", f"scale={VIDEO_W}:{VIDEO_H}:force_original_aspect_ratio=decrease,pad={VIDEO_W}:{VIDEO_H}:(ow-iw)/2:(oh-ih)/2,fps={VIDEO_FPS}",
            "-pix_fmt", "rgba", "-f", "rawvideo", "pipe:1",
        ]
        try:
            self.video_proc = await asyncio.create_subprocess_exec(
                *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL
            )
            loop = asyncio.get_running_loop()
            interval = 1.0 / VIDEO_FPS
            next_at = time.monotonic()
            while not self.stopped and self.video_proc.stdout is not None:
                data = await loop.run_in_executor(None, read_exact, self.video_proc.stdout, VIDEO_FRAME_BYTES)
                if len(data) < VIDEO_FRAME_BYTES:
                    break
                frame = rtc.VideoFrame(VIDEO_W, VIDEO_H, rtc.VideoBufferType.RGBA, data)
                await self.video_source.capture_frame(frame)
                next_at += interval
                delay = next_at - time.monotonic()
                if delay > 0:
                    await asyncio.sleep(delay)
                elif delay < -1.0:
                    next_at = time.monotonic()
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            LOG.warning("video pipeline ended", extra={"room": self.room_id, "error": str(exc)})
        finally:
            await self._terminate_proc(self.video_proc)

    async def _terminate_proc(self, proc: asyncio.subprocess.Process | None) -> None:
        if proc is None or proc.returncode is not None:
            return
        with contextlib.suppress(ProcessLookupError):
            proc.terminate()
        try:
            await asyncio.wait_for(proc.wait(), timeout=3)
        except (asyncio.TimeoutError, ProcessLookupError):
            with contextlib.suppress(ProcessLookupError):
                proc.kill()

    async def _stop_ffmpeg(self) -> None:
        procs = [p for p in (self.audio_proc, self.video_proc) if p is not None]
        for t in self.tasks:
            t.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks.clear()
        await asyncio.gather(*(self._terminate_proc(p) for p in procs), return_exceptions=True)
        self.audio_proc = None
        self.video_proc = None
        if self.video_pub is not None:
            with contextlib.suppress(Exception):
                await self.video_pub.mute()

    async def close(self) -> None:
        self.stopped = True
        async with self.lock:
            await self._stop_ffmpeg()
        with contextlib.suppress(Exception):
            await self.room.disconnect()


class BotWorker:
    def __init__(self) -> None:
        self.cfg = {
            "LIVEKIT_URL": os.environ.get("LIVEKIT_URL", "ws://localhost:7880"),
            "LIVEKIT_API_KEY": os.environ["LIVEKIT_API_KEY"],
            "LIVEKIT_API_SECRET": os.environ["LIVEKIT_API_SECRET"],
            "BOT_DISPLAY_NAME": os.environ.get("BOT_DISPLAY_NAME", "Nebula Bot"),
        }
        redis_url = os.environ.get("REDIS_URL")
        if redis_url:
            self.redis = Redis.from_url(redis_url, decode_responses=True)
        else:
            self.redis = Redis(
                host=os.environ.get("REDIS_HOST", "localhost"),
                port=int(os.environ.get("REDIS_PORT", "6379")),
                password=os.environ.get("REDIS_PASSWORD") or None,
                decode_responses=True,
            )
        self.pg_dsn = os.environ.get("DATABASE_URL", "")
        self.sessions: dict[str, MediaSession] = {}
        self.stop_event = asyncio.Event()

    async def desired_from_db(self) -> dict[str, DesiredPlayback]:
        if not self.pg_dsn:
            return {}
        conn = await asyncpg.connect(self.pg_dsn)
        try:
            rows = await conn.fetch(
                """
                SELECT s.room_id::text AS room_id,
                       'nebula_room_' || replace(COALESCE(r.parent_id, r.id)::text, '-', '') AS livekit_room,
                       i.source_type, i.source_id, i.kind, s.is_playing,
                       s.position_ms + CASE WHEN s.is_playing AND s.started_at IS NOT NULL
                                            THEN CAST(EXTRACT(EPOCH FROM (NOW() - s.started_at)) * 1000 AS BIGINT)
                                            ELSE 0 END AS effective_pos
                FROM room_bot_state s
                JOIN bot_items i ON i.id = s.current_item_id
                JOIN rooms r ON r.id = s.room_id
                WHERE i.source_type = 'media'
                """
            )
        finally:
            await conn.close()
        out: dict[str, DesiredPlayback] = {}
        for r in rows:
            item = DesiredPlayback(
                room_id=r["room_id"], livekit_room=r["livekit_room"], source_type=r["source_type"],
                source_id=r["source_id"], kind=r["kind"], is_playing=bool(r["is_playing"]),
                position_ms=int(r["effective_pos"]), fingerprint="",
            ).with_fingerprint()
            out[r["room_id"]] = item
        return out

    async def reconcile(self, _incoming: dict[str, Any] | None = None) -> None:
        # Always read fresh state from Postgres; Redis pub/sub only wakes reconciliation up.
        target_map = await self.desired_from_db()

        for rid in list(self.sessions.keys()):
            if rid not in target_map:
                await self.sessions[rid].close()
                del self.sessions[rid]

        # Connect only newly created sessions; existing sessions stay connected.
        new_rids: set[str] = set()
        for rid, desired in list(target_map.items()):
            if rid not in self.sessions:
                self.sessions[rid] = MediaSession(desired.room_id, desired.livekit_room, self.cfg)
                new_rids.add(rid)

        async def apply_one(rid: str, desired: DesiredPlayback) -> None:
            try:
                session = self.sessions[rid]
                if rid in new_rids:
                    await session.connect()
                await session.apply(desired)
            except Exception as exc:
                LOG.error("failed to reconcile room", extra={"room": rid, "error": str(exc)})
                if rid in self.sessions:
                    await self.sessions[rid].close()
                    del self.sessions[rid]

        await asyncio.gather(*(apply_one(rid, d) for rid, d in target_map.items()))

    async def listen_redis(self) -> None:
        pubsub = self.redis.pubsub(ignore_subscribe_messages=True)
        await pubsub.subscribe(CONTROL_CHANNEL)
        try:
            async for msg in pubsub.listen():
                if msg.get("type") != "message":
                    continue
                try:
                    payload = json.loads(msg["data"])
                except (ValueError, TypeError):
                    continue
                # Redis pub/sub signals contain a position snapshot; refresh from DB for exact base position.
                with contextlib.suppress(Exception):
                    await self.reconcile(payload)
        finally:
            with contextlib.suppress(Exception):
                await pubsub.aclose()

    async def periodic_sync(self) -> None:
        while not self.stop_event.is_set():
            try:
                await asyncio.wait_for(self.stop_event.wait(), timeout=20)
            except asyncio.TimeoutError:
                with contextlib.suppress(Exception):
                    await self.reconcile()

    async def run(self) -> None:
        LOG.info("Nebula media worker starting")
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGTERM, signal.SIGINT):
            with contextlib.suppress(NotImplementedError):
                loop.add_signal_handler(sig, self.stop_event.set)
        for attempt in range(30):
            try:
                await self.reconcile()
                break
            except Exception as exc:
                LOG.info("waiting for database schema", extra={"attempt": attempt + 1, "error": str(exc)})
                await asyncio.sleep(2)
        tasks = [
            asyncio.create_task(self.listen_redis()),
            asyncio.create_task(self.periodic_sync()),
        ]
        stopper = asyncio.create_task(self.stop_event.wait())
        _, pending = await asyncio.wait([stopper, *tasks], return_when=asyncio.FIRST_COMPLETED)
        for t in [*tasks, *pending]:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        for s in list(self.sessions.values()):
            await s.close()
        await self.redis.aclose()
        LOG.info("media worker stopped cleanly")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(BotWorker().run())
