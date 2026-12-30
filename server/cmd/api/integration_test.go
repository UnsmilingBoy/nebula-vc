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
	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"

	"nebula/server/internal/config"
	"nebula/server/internal/platform/db"
)

// Run with: NEBULA_INTEGRATION=1 go test ./cmd/api -run TestFullStackIntegration -v
func TestFullStackIntegration(t *testing.T) {
	if os.Getenv("NEBULA_INTEGRATION") != "1" {
		t.Skip("set NEBULA_INTEGRATION=1 to run Postgres/Redis integration tests")
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelError}))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	mr, err := miniredis.Run()
	if err != nil {
		t.Fatalf("miniredis: %v", err)
	}
	defer mr.Close()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("free port: %v", err)
	}
	pgPort := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()

	pgData := t.TempDir()
	pg := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(embeddedpostgres.V16).
		Database("nebula_test").
		Username("postgres").
		Password("postgres").
		RuntimePath(os.TempDir() + string(os.PathSeparator) + "nbpg-runtime").
		DataPath(pgData).
		Port(uint32(pgPort)))
	if err := pg.Start(); err != nil {
		t.Fatalf("embedded postgres start: %v", err)
	}
	defer pg.Stop()

	dsn := fmt.Sprintf("postgres://postgres:postgres@127.0.0.1:%d/nebula_test?sslmode=disable", pgPort)
	pool, err := db.Connect(ctx, dsn, 10)
	if err != nil {
		t.Fatalf("db connect: %v", err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	cfg := config.Config{
		Env: "test", Host: "127.0.0.1", Port: 0, PublicURL: "http://127.0.0.1",
		DatabaseURL: dsn, RedisAddr: mr.Addr(),
		JWTSecret: "integration-test-secret-0123456789abcdefXYZ", AccessTokenTTL: 15 * time.Minute,
		RefreshTokenTTL: 24 * time.Hour, GuestSessionTTL: 2 * time.Hour,
		LiveKitAPIKey: "lk_test_key", LiveKitAPISecret: "lk_test_secret_0123456789abcdef",
		LiveKitPublicURL:   "ws://localhost:7880",
		CORSAllowedOrigins: []string{"http://localhost:5173"},
		UploadDir:          t.TempDir(), SeedDemoData: true,
	}
	srv := httptest.NewServer(buildRouter(routerDeps{cfg: cfg, pool: pool, rdb: rdb, logger: logger, ctx: ctx}))
	defer srv.Close()

	call := func(method, path, token string, body any) (int, map[string]any) {
		t.Helper()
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
			t.Fatalf("%s %s failed: %v", method, path, err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		out := map[string]any{}
		_ = json.Unmarshal(raw, &out)
		return resp.StatusCode, out
	}

	// Health
	if code, _ := call("GET", "/ready", "", nil); code != 200 {
		t.Fatalf("ready status = %d", code)
	}

	// Guest flow + limitations
	code, g1 := call("POST", "/api/v1/auth/guest", "", map[string]any{"nickname": "KaiGuest"})
	if code != 200 {
		t.Fatalf("guest login = %d %v", code, g1)
	}
	gtok := g1["accessToken"].(string)
	gUser := g1["user"].(map[string]any)
	if gUser["isGuest"] != true {
		t.Fatal("expected guest flag true")
	}
	if code, body := call("POST", "/api/v1/servers", gtok, map[string]any{"name": "Nope", "isPublic": true}); code != 403 || body["title"] != "GUEST_RESTRICTED" {
		t.Fatalf("guest create server should be GUEST_RESTRICTED, got %d %v", code, body)
	}
	if code, _ := call("PATCH", "/api/v1/me", gtok, map[string]any{"bio": "guest bio"}); code != 403 {
		t.Fatalf("guest bio update should be forbidden, got %d", code)
	}
	if code, _ := call("POST", "/api/v1/dm", gtok, map[string]any{"username": "nobody"}); code != 403 {
		t.Fatalf("guest DM should be forbidden, got %d", code)
	}

	_, srvList := call("GET", "/api/v1/servers", gtok, nil)
	servers := srvList["items"].([]any)
	commons := servers[0].(map[string]any)
	commonsID := commons["id"].(string)
	if code, _ := call("POST", "/api/v1/servers/"+commonsID+"/join", gtok, map[string]any{}); code != 403 {
		t.Fatalf("guest permanent membership must be rejected, got %d", code)
	}
	_, roomResp := call("GET", "/api/v1/servers/"+commonsID+"/rooms", gtok, nil)
	rooms := roomResp["items"].([]any)
	if len(rooms) < 6 {
		t.Fatalf("expected seeded rooms, got %d", len(rooms))
	}
	var jupiter, ioMoon map[string]any
	for _, raw := range rooms {
		m := raw.(map[string]any)
		if m["name"] == "Jupiter" && m["kind"] == "planet" {
			jupiter = m
		}
		if m["name"] == "Io" && m["kind"] == "moon" {
			ioMoon = m
		}
	}
	if jupiter == nil || ioMoon == nil {
		t.Fatalf("expected Jupiter planet and Io moon in seeded solar system, got %v", rooms)
	}
	if ioMoon["parentId"] != jupiter["id"] {
		t.Fatalf("Io parentId should equal Jupiter id: %v vs %v", ioMoon["parentId"], jupiter["id"])
	}
	roomID := jupiter["id"].(string)
	ioID := ioMoon["id"].(string)

	// Moon voice token must share parent planet LiveKit room while carrying moon zone metadata.
	_, pTok := call("POST", "/api/v1/rooms/"+roomID+"/token", gtok, map[string]any{})
	_, mTok := call("POST", "/api/v1/rooms/"+ioID+"/token", gtok, map[string]any{})
	if pTok["room"] != mTok["room"] || mTok["zoneId"] != ioID || mTok["parentPlanetId"] != jupiter["id"] {
		t.Fatalf("moon token must point to parent SFU room with moon zone metadata: planet=%v moon=%v", pTok, mTok)
	}

	// LiveKit token & chat as guest
	if code, tokBody := call("POST", "/api/v1/rooms/"+roomID+"/token", gtok, map[string]any{}); code != 200 || tokBody["token"] == "" {
		t.Fatalf("guest voice token failed: %d %v", code, tokBody)
	}
	if code, _ := call("POST", "/api/v1/rooms/"+roomID+"/messages", gtok, map[string]any{"body": "Hello from guest"}); code != 201 {
		t.Fatalf("guest room chat failed: %d", code)
	}

	// Registered accounts
	code, aResp := call("POST", "/api/v1/auth/register", "", map[string]any{"username": "alice_dev", "displayName": "Alice", "password": "supersecretpass1"})
	if code != 201 {
		t.Fatalf("register alice: %d %v", code, aResp)
	}
	atok := aResp["accessToken"].(string)
	aref := aResp["refreshToken"].(string)

	code, bResp := call("POST", "/api/v1/auth/register", "", map[string]any{"username": "bob_dev", "displayName": "Bob", "password": "supersecretpass2"})
	if code != 201 {
		t.Fatalf("register bob: %d %v", code, bResp)
	}
	btok := bResp["accessToken"].(string)

	// Refresh token rotation + replay rejection
	code, refBody := call("POST", "/api/v1/auth/refresh", "", map[string]any{"refreshToken": aref})
	if code != 200 {
		t.Fatalf("refresh failed: %d %v", code, refBody)
	}
	if code, _ := call("POST", "/api/v1/auth/refresh", "", map[string]any{"refreshToken": aref}); code != 401 {
		t.Fatalf("replayed refresh token must be rejected, got %d", code)
	}

	// Private server + invite code flow
	_, priv := call("POST", "/api/v1/servers", atok, map[string]any{"name": "Secret Base", "description": "Invite only", "isPublic": false})
	privID := priv["id"].(string)
	invite := priv["inviteCode"].(string)
	// Non-members must not see a private server's invite code in GET responses.
	_, leakedSrv := call("GET", "/api/v1/servers/"+privID, btok, nil)
	if leakedCode, _ := leakedSrv["inviteCode"].(string); leakedCode != "" {
		t.Fatalf("private invite code leaked to non-member: %q", leakedCode)
	}
	if code, _ := call("GET", "/api/v1/servers/"+privID+"/rooms", btok, nil); code != 403 {
		t.Fatalf("non-member must not read private rooms, got %d", code)
	}
	if code, _ := call("POST", "/api/v1/servers/"+privID+"/join", btok, map[string]any{"inviteCode": "WRONG"}); code != 403 {
		t.Fatalf("wrong invite code must fail, got %d", code)
	}
	if code, _ := call("GET", "/api/v1/servers/resolve?code="+invite, btok, nil); code != 200 {
		t.Fatalf("resolve invite failed: %d", code)
	}
	if code, joined := call("POST", "/api/v1/servers/"+privID+"/join", btok, map[string]any{"inviteCode": invite}); code != 200 || joined["joined"] != true {
		t.Fatalf("valid invite join failed: %d %v", code, joined)
	}

	// Bot queue & majority vote skip in a brand new room
	code, newRoom := call("POST", "/api/v1/servers/"+privID+"/rooms", atok, map[string]any{"name": "Mars", "topic": "Red planet", "moonNames": []string{"Phobos", "Deimos", "Luna"}})
	if code != 201 {
		t.Fatalf("create room: %d %v", code, newRoom)
	}
	nrID := newRoom["id"].(string)
	_, privRoomsRes := call("GET", "/api/v1/servers/"+privID+"/rooms", atok, nil)
	moonCount := 0
	for _, raw := range privRoomsRes["items"].([]any) {
		m := raw.(map[string]any)
		if m["kind"] == "moon" && m["parentId"] == nrID {
			moonCount++
		}
	}
	if moonCount != 3 {
		t.Fatalf("expected 3 moons on newly created Mars planet, got %d", moonCount)
	}
	code, b1 := call("POST", "/api/v1/rooms/"+nrID+"/bot/items", atok, map[string]any{"url": "https://youtu.be/Zi_XLOBDo_Y"})
	if code != 201 {
		t.Fatalf("add bot item 1: %d %v", code, b1)
	}
	_, _ = call("POST", "/api/v1/rooms/"+nrID+"/bot/items", atok, map[string]any{"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"})
	_, afterVote := call("POST", "/api/v1/rooms/"+nrID+"/bot/vote-skip", atok, map[string]any{})
	cur, _ := afterVote["currentItem"].(map[string]any)
	if cur == nil || cur["sourceId"] != "dQw4w9WgXcQ" {
		t.Fatalf("majority vote-skip (1/1 listener) should advance to second item, got %v", afterVote)
	}

	// DM & private call token
	_, dmObj := call("POST", "/api/v1/dm", atok, map[string]any{"username": "bob_dev"})
	dmID := dmObj["id"].(string)
	if code, _ := call("POST", "/api/v1/dm/"+dmID+"/messages", atok, map[string]any{"body": "hey Bob"}); code != 201 {
		t.Fatalf("DM message failed")
	}
	if code, callTok := call("POST", "/api/v1/dm/"+dmID+"/call-token", btok, map[string]any{}); code != 200 || callTok["token"] == nil {
		t.Fatalf("Bob DM call token failed: %d", code)
	}

	// Friend system: mutual add, list both sides, self-add rejected, symmetric remove.
	code, meRes := call("GET", "/api/v1/me", atok, nil)
	if code != 200 {
		t.Fatalf("GET /me failed: %d", code)
	}
	aliceID := meRes["user"].(map[string]any)["id"].(string)
	code, addFriends := call("POST", "/api/v1/friends", atok, map[string]any{"username": "bob_dev"})
	if code != 200 {
		t.Fatalf("add friend failed: %d %v", code, addFriends)
	}
	if items, ok := addFriends["items"].([]any); !ok || len(items) != 1 {
		t.Fatalf("expected 1 friend after add, got %v", addFriends)
	}
	code, bobFriends := call("GET", "/api/v1/friends", btok, nil)
	if code != 200 || len(bobFriends["items"].([]any)) != 1 {
		t.Fatalf("mutual friend should appear for Bob too: %d %v", code, bobFriends)
	}
	if code, _ := call("POST", "/api/v1/friends", atok, map[string]any{"userId": aliceID}); code != 400 && code != 422 {
		t.Fatalf("self-add friend should return 400/422, got %d", code)
	}
	if code, _ := call("DELETE", "/api/v1/friends/"+aliceID, btok, nil); code != 200 {
		t.Fatalf("remove friend failed: %d", code)
	}
	_, afterRemoveA := call("GET", "/api/v1/friends", atok, nil)
	if len(afterRemoveA["items"].([]any)) != 0 {
		t.Fatalf("expected Alice's friend list empty after mutual remove, got %v", afterRemoveA)
	}

	// WebSocket subscribe + Redis pubsub cross-connection delivery
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"
	bobWS, _, err := websocket.DefaultDialer.Dial(wsURL, nil) // use subprotocol header via custom dialer below
	_ = bobWS
	_ = err
	dialer := websocket.Dialer{Subprotocols: []string{"nebula", "nebula.auth." + btok}}
	conn, resp, err := dialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("WS dial failed: %v (status %v)", err, resp.Status)
	}
	defer conn.Close()
	subMsg, _ := json.Marshal(map[string]any{"type": "room.subscribe", "payload": map[string]any{"roomId": roomID}})
	_ = conn.WriteMessage(websocket.TextMessage, subMsg)
	time.Sleep(200 * time.Millisecond) // allow subscription frame to register

	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	code, _ = call("POST", "/api/v1/rooms/"+roomID+"/messages", atok, map[string]any{"body": "Realtime fanout test"})
	if code != 201 {
		t.Fatalf("post broadcast message status %d", code)
	}
	gotEvent := false
	for i := 0; i < 5; i++ {
		_, data, err := conn.ReadMessage()
		if err != nil {
			break
		}
		if strings.Contains(string(data), "message.created") && strings.Contains(string(data), "Realtime fanout test") {
			gotEvent = true
			break
		}
	}
	if !gotEvent {
		t.Fatal("Bob WS connection did not receive message.created via Redis bus")
	}
}
