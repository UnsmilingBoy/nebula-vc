package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
	"github.com/redis/go-redis/v9"
	"nebula/server/internal/config"
	"nebula/server/internal/platform/db"
)

// TestRealYouTubeMusicEndToEnd exercises the exact user flow with the real
// converter binaries (yt-dlp + ffmpeg + qjs): search YouTube -> queue a result
// with metadata hints -> server converts to MP3 -> stream plays with Range.
// Requires NEBULA_INTEGRATION=1 and NEBULA_REAL_YT=1 plus YT_DLP_PATH /
// FFMPEG_PATH (and optionally QJS_PATH) pointing at real binaries.
func TestRealYouTubeMusicEndToEnd(t *testing.T) {
	if os.Getenv("NEBULA_INTEGRATION") != "1" || os.Getenv("NEBULA_REAL_YT") != "1" {
		t.Skip("set NEBULA_INTEGRATION=1 and NEBULA_REAL_YT=1 to run the real YouTube end-to-end test")
	}
	if strings.TrimSpace(os.Getenv("YT_DLP_PATH")) == "" || strings.TrimSpace(os.Getenv("FFMPEG_PATH")) == "" {
		t.Skip("YT_DLP_PATH and FFMPEG_PATH must point at real yt-dlp/ffmpeg binaries")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelWarn}))

	mr, err := miniredis.Run()
	if err != nil {
		t.Fatalf("miniredis: %v", err)
	}
	defer mr.Close()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	pgPort := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()

	pg := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(embeddedpostgres.V16).
		Database("nebula_real_music_test").
		Username("postgres").
		Password("postgres").
		RuntimePath(os.TempDir() + string(os.PathSeparator) + "nbpg-runtime").
		DataPath(t.TempDir()).
		Port(uint32(pgPort)))
	if err := pg.Start(); err != nil {
		t.Fatalf("pg start: %v", err)
	}
	defer pg.Stop()

	pool, err := db.Connect(ctx, fmt.Sprintf("postgres://postgres:postgres@127.0.0.1:%d/nebula_real_music_test?sslmode=disable", pgPort), 8)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	// Fresh cache dir so the conversion really runs.
	cacheDir := t.TempDir()
	t.Setenv("MP3_CACHE_DIR", cacheDir)

	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	cfg := config.Config{
		Env: "test", Host: "127.0.0.1", Port: 0, PublicURL: "http://127.0.0.1",
		DatabaseURL: "unused", RedisAddr: mr.Addr(),
		JWTSecret: "real-music-integration-secret-0123456789", AccessTokenTTL: 15 * time.Minute,
		RefreshTokenTTL: 24 * time.Hour, GuestSessionTTL: 2 * time.Hour,
		LiveKitAPIKey: "lk_test", LiveKitAPISecret: "lk_secret_0123456789abcdef", LiveKitPublicURL: "ws://localhost:7880",
		CORSAllowedOrigins: []string{"http://localhost:5173"}, UploadDir: t.TempDir(), SeedDemoData: false,
	}
	srv := httptest.NewServer(buildRouter(routerDeps{cfg: cfg, pool: pool, rdb: rdb, logger: logger, ctx: ctx}))
	defer srv.Close()

	doJSON := func(method, path, token string, body any) (int, map[string]any) {
		var rd io.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rd = bytes.NewReader(b)
		}
		req, _ := http.NewRequest(method, srv.URL+path, rd)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}

	code, reg := doJSON("POST", "/api/v1/auth/register", "", map[string]any{"username": "musiclover", "displayName": "Music Lover", "password": "password12345"})
	if code != 201 && code != 200 {
		t.Fatalf("register failed: %d %v", code, reg)
	}
	tok := reg["accessToken"].(string)
	code, srvObj := doJSON("POST", "/api/v1/servers", tok, map[string]any{"name": "Music Lab", "description": "test", "isPublic": true})
	if code != 201 {
		t.Fatalf("create server failed: %d %v", code, srvObj)
	}
	srvID := srvObj["id"].(string)
	_, roomsObj := doJSON("GET", "/api/v1/servers/"+srvID+"/rooms", tok, nil)
	roomID := roomsObj["items"].([]any)[0].(map[string]any)["id"].(string)

	// 1. Search YouTube (keyless yt-dlp fallback in tests).
	code, searchRes := doJSON("GET", "/api/v1/youtube/search?q=alan+walker+faded&music=1", tok, nil)
	if code != 200 {
		t.Fatalf("search failed: %d %v", code, searchRes)
	}
	items, _ := searchRes["items"].([]any)
	if len(items) == 0 {
		t.Fatalf("search returned no results: %v", searchRes)
	}
	first := items[0].(map[string]any)
	videoID := first["id"].(string)
	t.Logf("search top result: %s (%v) dur=%v", videoID, first["title"], first["durationSeconds"])

	// 2. Queue it as "play now" with the search metadata hints the client sends.
	code, addRes := doJSON("POST", "/api/v1/rooms/"+roomID+"/bot/items", tok, map[string]any{
		"url":             "https://www.youtube.com/watch?v=" + videoID,
		"kind":            "audio",
		"title":           first["title"],
		"durationSeconds": first["durationSeconds"],
		"thumbnailUrl":    first["thumbnailUrl"],
	})
	if code != 201 {
		t.Fatalf("add item failed: %d %v", code, addRes)
	}
	cur := addRes["currentItem"].(map[string]any)
	itemID := cur["id"].(string)
	if cur["title"] != first["title"] {
		t.Fatalf("expected metadata hint title %q, got %v", first["title"], cur["title"])
	}
	if addRes["isPlaying"] != true {
		t.Fatalf("expected new track to start playing: %v", addRes)
	}

	// 3. Kick conversion and poll status like the client does.
	code, au := doJSON("GET", "/api/v1/rooms/"+roomID+"/bot/audio-url?itemId="+itemID, tok, nil)
	if code != 200 {
		t.Fatalf("audio-url failed: %d %v", code, au)
	}
	streamPath := au["url"].(string)
	if au["sourceType"] != "mp3" {
		t.Fatalf("expected mp3 source type, got %v", au)
	}
	deadline := time.Now().Add(4 * time.Minute)
	var st map[string]any
	for time.Now().Before(deadline) {
		_, st = doJSON("GET", "/api/v1/rooms/"+roomID+"/bot/mp3-status?itemId="+itemID, tok, nil)
		if st["state"] == "ready" || st["state"] == "error" {
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	if st["state"] != "ready" {
		t.Fatalf("expected MP3 conversion ready, got %v", st)
	}
	t.Logf("conversion ready: %v", st)

	// 4. Stream bytes: audio/mpeg, valid MP3 header, sizable file, Range works.
	resp, err := http.Get(srv.URL + streamPath)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "audio/mpeg") {
		t.Fatalf("stream failed: status=%d ct=%s", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	if len(body) < 100_000 {
		t.Fatalf("streamed MP3 too small: %d bytes", len(body))
	}
	if !(string(body[:3]) == "ID3" || (body[0] == 0xFF && body[1]&0xE0 == 0xE0)) {
		t.Fatalf("streamed bytes are not MP3 (first bytes %x)", body[:4])
	}
	req, _ := http.NewRequest("GET", srv.URL+streamPath, nil)
	req.Header.Set("Range", "bytes=1000-1999")
	rr, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	part, _ := io.ReadAll(rr.Body)
	rr.Body.Close()
	if rr.StatusCode != http.StatusPartialContent || len(part) != 1000 || !bytes.Equal(part, body[1000:2000]) {
		t.Fatalf("range request failed: status=%d len=%d", rr.StatusCode, len(part))
	}

	// 5. Metadata was filled from the real conversion (title + duration > 0).
	_, stateNow := doJSON("GET", "/api/v1/rooms/"+roomID+"/bot", tok, nil)
	curNow := stateNow["currentItem"].(map[string]any)
	if d, _ := curNow["durationSeconds"].(float64); d <= 0 {
		t.Fatalf("expected durationSeconds > 0 after conversion, got %v", curNow)
	}
	if strings.HasPrefix(curNow["title"].(string), "YouTube · ") {
		t.Fatalf("expected real title after conversion, got %v", curNow["title"])
	}
	t.Logf("E2E OK: %s — %v s, %d KB MP3", curNow["title"], curNow["durationSeconds"], len(body)/1024)
}
