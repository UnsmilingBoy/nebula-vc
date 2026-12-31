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
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
	"github.com/redis/go-redis/v9"
	"nebula/server/internal/config"
	"nebula/server/internal/platform/db"
)

func TestAudioStreamProxyIntegration(t *testing.T) {
	if os.Getenv("NEBULA_INTEGRATION") != "1" {
		t.Skip("set NEBULA_INTEGRATION=1 to run integration tests")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelError}))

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
		Database("nebula_audio_test").
		Username("postgres").
		Password("postgres").
		RuntimePath(os.TempDir() + string(os.PathSeparator) + "nbpg-runtime").
		DataPath(t.TempDir()).
		Port(uint32(pgPort)))
	if err := pg.Start(); err != nil {
		t.Fatalf("pg start: %v", err)
	}
	defer pg.Stop()

	pool, err := db.Connect(ctx, fmt.Sprintf("postgres://postgres:postgres@127.0.0.1:%d/nebula_audio_test?sslmode=disable", pgPort), 8)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	// Expected MP3 payload (served from disk cache after conversion).

	// Stub yt-dlp/ffmpeg executable:
	//   - `-hide_banner -i <file>` (ffmpeg duration probe) prints a Duration line.
	//   - yt-dlp `-x --audio-format mp3 ... -o <pattern>` writes a valid ID3-tagged
	//     .mp3 and counts invocations. URL with ID "FAILVID0001" fails with an ERROR line.
	dir := t.TempDir()
	stubSrc := `package main
import (
  "fmt"
  "os"
  "strconv"
  "strings"
)
func main() {
  args := os.Args[1:]
  for _, a := range args {
    if a == "-hide_banner" {
      fmt.Fprintln(os.Stderr, "Input #0, mp3, from 'track.mp3':")
      fmt.Fprintln(os.Stderr, "  Duration: 00:00:16.38, start: 0.000000, bitrate: 128 kb/s")
      return
    }
  }
  f := os.Getenv("COUNTER_FILE")
  n := 0
  if b, err := os.ReadFile(f); err == nil { n, _ = strconv.Atoi(strings.TrimSpace(string(b))) }
  n++
  _ = os.WriteFile(f, []byte(strconv.Itoa(n)), 0600)
  outPat := ""
  for i := 0; i < len(args)-1; i++ {
    if args[i] == "-o" { outPat = args[i+1] }
  }
  last := args[len(args)-1]
  if strings.Contains(last, "FAILVID0001") {
    fmt.Fprintln(os.Stderr, "ERROR: [youtube] FAILVID0001: Video unavailable (sign in required)")
    os.Exit(1)
  }
  outPath := strings.ReplaceAll(outPat, "%(ext)s", "mp3")
  body := make([]byte, 16384)
  copy(body, []byte("ID3"))
  for i := 3; i < len(body); i++ { body[i] = byte(i % 251) }
  if err := os.WriteFile(outPath, body, 0600); err != nil { panic(err) }
  fmt.Println("ok")
}
`
	srcPath := filepath.Join(dir, "stub.go")
	if err := os.WriteFile(srcPath, []byte(stubSrc), 0o600); err != nil {
		t.Fatal(err)
	}
	exeName := "ytdlp-stub"
	if os.PathSeparator == '\\' {
		exeName += ".exe"
	}
	exePath := filepath.Join(dir, exeName)
	buildCmd := exec.Command("go", "build", "-o", exePath, srcPath)
	if out, err := buildCmd.CombinedOutput(); err != nil {
		t.Fatalf("build stub: %v %s", err, out)
	}
	counterFile := filepath.Join(dir, "count.txt")
	mp3CacheDir := t.TempDir()
	t.Setenv("YT_DLP_PATH", exePath)
	t.Setenv("FFMPEG_PATH", exePath)
	t.Setenv("MP3_CACHE_DIR", mp3CacheDir)
	t.Setenv("COUNTER_FILE", counterFile)
	t.Setenv("QJS_PATH", "")

	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	cfg := config.Config{
		Env: "test", Host: "127.0.0.1", Port: 0, PublicURL: "http://127.0.0.1",
		DatabaseURL: "unused", RedisAddr: mr.Addr(),
		JWTSecret: "audio-integration-secret-0123456789abcdef", AccessTokenTTL: 15 * time.Minute,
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

	code, reg := doJSON("POST", "/api/v1/auth/register", "", map[string]any{"username": "audiophile", "displayName": "Audiophile", "password": "password12345"})
	if code != 201 && code != 200 {
		t.Fatalf("register failed: %d %v", code, reg)
	}
	tok := reg["accessToken"].(string)
	code, srvObj := doJSON("POST", "/api/v1/servers", tok, map[string]any{"name": "Audio Lab", "description": "test", "isPublic": true})
	if code != 201 {
		t.Fatalf("create server failed: %d %v", code, srvObj)
	}
	srvID := srvObj["id"].(string)
	_, roomsObj := doJSON("GET", "/api/v1/servers/"+srvID+"/rooms", tok, nil)
	roomsList := roomsObj["items"].([]any)
	roomID := roomsList[0].(map[string]any)["id"].(string)

	code, addRes := doJSON("POST", "/api/v1/rooms/"+roomID+"/bot/items", tok, map[string]any{"url": "https://www.youtube.com/watch?v=60ItHLz5WEA", "kind": "audio"})
	if code != 201 {
		t.Fatalf("add item failed: %d %v", code, addRes)
	}
	cur := addRes["currentItem"].(map[string]any)
	itemID := cur["id"].(string)

	code, au := doJSON("GET", "/api/v1/rooms/"+roomID+"/bot/audio-url?itemId="+itemID, tok, nil)
	if code != 200 {
		t.Fatalf("audio-url failed: %d %v", code, au)
	}
	proxyURL := au["url"].(string)
	if au["sourceType"] != "mp3" || !strings.HasPrefix(proxyURL, "/api/v1/rooms/") || !strings.Contains(proxyURL, "/bot/audio-stream?") {
		t.Fatalf("expected signed mp3 proxy path, got %v", au)
	}

	// 1. Unauthenticated <audio>-style GET returns MP3 audio/mpeg bytes from converter.
	resp, err := http.Get(srv.URL + proxyURL)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	wantBody := make([]byte, 16384)
	copy(wantBody, []byte("ID3"))
	for i := 3; i < len(wantBody); i++ {
		wantBody[i] = byte(i % 251)
	}
	if resp.StatusCode != http.StatusOK || !bytes.Equal(b, wantBody) {
		t.Fatalf("MP3 stream failed: status=%d len=%d body=%s", resp.StatusCode, len(b), string(b[:min(200, len(b))]))
	}
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "audio/mpeg") {
		t.Fatalf("expected audio/mpeg Content-Type, got %s", ct)
	}

	// Wait for status to settle to ready and confirm cache is shared.
	stCode, stObj := doJSON("GET", "/api/v1/rooms/"+roomID+"/bot/mp3-status?itemId="+itemID, tok, nil)
	if stCode != 200 || stObj["state"] != "ready" {
		t.Fatalf("expected ready mp3 status, got %d %v", stCode, stObj)
	}
	// The server must fill in the real duration from the converted MP3 (ffmpeg probe)
	// so seek bars and server-side auto-advance work even without YouTube metadata.
	durDeadline := time.Now().Add(5 * time.Second)
	filled := false
	for time.Now().Before(durDeadline) {
		_, stNow := doJSON("GET", "/api/v1/rooms/"+roomID+"/bot", tok, nil)
		if cur, ok := stNow["currentItem"].(map[string]any); ok {
			if d, _ := cur["durationSeconds"].(float64); d == 16 {
				filled = true
				break
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !filled {
		t.Fatal("expected current item durationSeconds to be filled from converted MP3")
	}

	// 2. Range seek request: 206 and exact slice from cached MP3 file without re-converting.
	req2, _ := http.NewRequest("GET", srv.URL+proxyURL, nil)
	req2.Header.Set("Range", "bytes=100-199")
	resp2, err := http.DefaultClient.Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	b2, _ := io.ReadAll(resp2.Body)
	resp2.Body.Close()
	if resp2.StatusCode != http.StatusPartialContent || !bytes.Equal(b2, wantBody[100:200]) {
		t.Fatalf("range seek failed: status=%d len=%d", resp2.StatusCode, len(b2))
	}
	c1, _ := os.ReadFile(counterFile)
	if strings.TrimSpace(string(c1)) != "1" {
		t.Fatalf("expected exactly 1 conversion for cached track, got %s", string(c1))
	}

	// 3. Download attachment disposition works.
	dlResp, err := http.Get(srv.URL + proxyURL + "&download=1")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = io.Copy(io.Discard, dlResp.Body)
	dlResp.Body.Close()
	if cd := dlResp.Header.Get("Content-Disposition"); !strings.Contains(cd, "attachment") || !strings.Contains(cd, ".mp3") {
		t.Fatalf("expected MP3 download attachment header, got %q", cd)
	}

	// 4. Failed conversion surfaces the REAL yt-dlp reason, pauses the room clock and
	// returns a 502 JSON error on the stream endpoint.
	_, failAdd := doJSON("POST", "/api/v1/rooms/"+roomID+"/bot/items", tok, map[string]any{"url": "https://www.youtube.com/watch?v=FAILVID0001", "kind": "audio"})
	failItemID := ""
	for _, q := range failAdd["queue"].([]any) {
		m := q.(map[string]any)
		if m["sourceId"] == "FAILVID0001" {
			failItemID = m["id"].(string)
		}
	}
	if failItemID == "" {
		t.Fatalf("could not find failed test item in queue: %v", failAdd)
	}
	code, ctrlRes := doJSON("POST", "/api/v1/rooms/"+roomID+"/bot/control", tok, map[string]any{"action": "play_item", "itemId": failItemID})
	if code != 200 {
		t.Fatalf("play_item failed: %d %v", code, ctrlRes)
	}
	var failStatus map[string]any
	failDeadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(failDeadline) {
		_, failStatus = doJSON("GET", "/api/v1/rooms/"+roomID+"/bot/mp3-status?itemId="+failItemID, tok, nil)
		if failStatus["state"] == "error" {
			break
		}
		time.Sleep(150 * time.Millisecond)
	}
	if failStatus["state"] != "error" {
		t.Fatalf("expected failed mp3 status, got %v", failStatus)
	}
	if msg, _ := failStatus["message"].(string); !strings.Contains(msg, "Video unavailable") {
		t.Fatalf("expected real yt-dlp error surfaced, got %q", msg)
	}
	// Room clock must pause instead of running silently on a track that failed.
	pauseDeadline := time.Now().Add(5 * time.Second)
	paused := false
	for time.Now().Before(pauseDeadline) {
		_, stNow := doJSON("GET", "/api/v1/rooms/"+roomID+"/bot", tok, nil)
		if stNow["isPlaying"] == false {
			paused = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !paused {
		t.Fatal("expected room to auto-pause when the current track fails to convert")
	}
	_, auFail := doJSON("GET", "/api/v1/rooms/"+roomID+"/bot/audio-url?itemId="+failItemID, tok, nil)
	failProxy, _ := auFail["url"].(string)
	if failProxy != "" {
		failResp, err := http.Get(srv.URL + failProxy)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, failResp.Body)
		failResp.Body.Close()
		if failResp.StatusCode != http.StatusBadGateway {
			t.Fatalf("expected 502 for failed MP3 conversion, got %d", failResp.StatusCode)
		}
	}

	// 5. Tampered signature must be rejected without touching converter.
	badURL := strings.Replace(proxyURL, "sig=", "sig=deadbeef", 1)
	resp3, err := http.Get(srv.URL + badURL)
	if err != nil {
		t.Fatal(err)
	}
	resp3.Body.Close()
	if resp3.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for tampered ticket, got %d", resp3.StatusCode)
	}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
