package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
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

	// ---- Chat media: uploads (20 MB cap), rich attachments, custom emotes, Giphy proxy ----
	pngBytes, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
	upload := func(path, token, field, filename string, content []byte, fields map[string]string) (int, map[string]any) {
		t.Helper()
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		for k, v := range fields {
			_ = mw.WriteField(k, v)
		}
		fw, _ := mw.CreateFormFile(field, filename)
		_, _ = fw.Write(content)
		_ = mw.Close()
		req, _ := http.NewRequest("POST", srv.URL+path, &buf)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("upload %s failed: %v", path, err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		out := map[string]any{}
		_ = json.Unmarshal(raw, &out)
		return resp.StatusCode, out
	}
	rawGet := func(path string) (*http.Response, []byte) {
		t.Helper()
		resp, err := http.Get(srv.URL + path)
		if err != nil {
			t.Fatalf("GET %s failed: %v", path, err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		return resp, raw
	}

	// Guest can upload a picture (20 MB cap) and attach it to a room message.
	code, upImg := upload("/api/v1/uploads/chat", gtok, "file", "holiday photo.png", pngBytes, nil)
	if code != 201 || upImg["kind"] != "image" || upImg["name"] != "holiday photo.png" || upImg["url"] == "" {
		t.Fatalf("guest image upload failed: %d %v", code, upImg)
	}
	imgURL := upImg["url"].(string)
	code, imgMsg := call("POST", "/api/v1/rooms/"+roomID+"/messages", gtok, map[string]any{
		"body":       "",
		"attachment": map[string]any{"url": imgURL, "kind": "image", "name": "spoof.html", "size": 1, "mime": "text/html"},
	})
	if code != 201 {
		t.Fatalf("image message failed: %d %v", code, imgMsg)
	}
	imgAtt, _ := imgMsg["attachment"].(map[string]any)
	if imgAtt == nil || imgAtt["kind"] != "image" || imgAtt["name"] != "holiday photo.png" || imgAtt["mime"] != "image/png" {
		t.Fatalf("attachment metadata must be canonicalised from upload: %v", imgMsg)
	}
	if resp, _ := rawGet(imgURL); resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "image/png" || !strings.HasPrefix(resp.Header.Get("Content-Disposition"), "inline") {
		t.Fatalf("image should be served inline as image/png, got %d %q %q", resp.StatusCode, resp.Header.Get("Content-Type"), resp.Header.Get("Content-Disposition"))
	}

	// Arbitrary file upload: served as a forced download, never inline.
	code, upFile := upload("/api/v1/uploads/chat", atok, "file", "notes.txt", []byte("hello nebula"), nil)
	if code != 201 || upFile["kind"] != "file" {
		t.Fatalf("file upload failed: %d %v", code, upFile)
	}
	code, fileMsg := call("POST", "/api/v1/rooms/"+roomID+"/messages", atok, map[string]any{
		"body": "see attached", "attachment": map[string]any{"url": upFile["url"], "kind": "file"},
	})
	if code != 201 || fileMsg["attachment"].(map[string]any)["name"] != "notes.txt" {
		t.Fatalf("file message failed: %d %v", code, fileMsg)
	}
	if resp, body := rawGet(upFile["url"].(string)); resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(resp.Header.Get("Content-Disposition"), "attachment") || string(body) != "hello nebula" {
		t.Fatalf("file must download as attachment, got %d %q %q", resp.StatusCode, resp.Header.Get("Content-Type"), resp.Header.Get("Content-Disposition"))
	}

	// Dangerous types are rejected; oversized uploads are rejected with 413.
	if code, _ := upload("/api/v1/uploads/chat", atok, "file", "page.html", []byte("<html><script>alert(1)</script></html>"), nil); code != 422 {
		t.Fatalf("html upload should be rejected, got %d", code)
	}
	if code, _ := upload("/api/v1/uploads/chat", atok, "file", "vector.svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`), nil); code != 422 {
		t.Fatalf("svg upload should be rejected, got %d", code)
	}
	tooBig := append(bytes.Repeat([]byte("a"), 20<<20), []byte("0123456789")...)
	if code, _ := upload("/api/v1/uploads/chat", atok, "file", "huge.bin", tooBig, nil); code != 413 {
		t.Fatalf("oversized upload should return 413, got %d", code)
	}

	// Spoofed attachment references are rejected.
	if code, _ := call("POST", "/api/v1/rooms/"+roomID+"/messages", atok, map[string]any{"body": "x", "attachment": map[string]any{"url": "https://evil.example/x.png", "kind": "image"}}); code != 422 {
		t.Fatalf("arbitrary remote image should be rejected, got %d", code)
	}
	if code, _ := call("POST", "/api/v1/rooms/"+roomID+"/messages", atok, map[string]any{"body": "x", "attachment": map[string]any{"url": "https://media.giphy.com/media/x/giphy.gif", "kind": "image"}}); code != 422 {
		t.Fatalf("gif url claimed as upload should be rejected, got %d", code)
	}

	// Giphy GIF + built-in sticker messages (room and DM).
	gifURL := "https://media.giphy.com/media/3o7aD2saalBwwftBIY/giphy.gif"
	code, gifMsg := call("POST", "/api/v1/rooms/"+roomID+"/messages", gtok, map[string]any{"attachment": map[string]any{"url": gifURL, "kind": "gif", "name": "Celebration"}})
	if code != 201 || gifMsg["attachment"].(map[string]any)["kind"] != "gif" || gifMsg["body"] != "" {
		t.Fatalf("gif message failed: %d %v", code, gifMsg)
	}
	code, stickerMsg := call("POST", "/api/v1/rooms/"+roomID+"/messages", gtok, map[string]any{"attachment": map[string]any{"url": "sticker:nebula-rocket", "kind": "sticker"}})
	if code != 201 || stickerMsg["attachment"].(map[string]any)["name"] != "nebula-rocket" {
		t.Fatalf("sticker message failed: %d %v", code, stickerMsg)
	}
	if code, _ := call("POST", "/api/v1/rooms/"+roomID+"/messages", gtok, map[string]any{"attachment": map[string]any{"url": "sticker:../x", "kind": "sticker"}}); code != 422 {
		t.Fatalf("invalid sticker id should be rejected, got %d", code)
	}
	code, dmGif := call("POST", "/api/v1/dm/"+dmID+"/messages", atok, map[string]any{"body": "lol", "attachment": map[string]any{"url": gifURL, "kind": "gif", "name": "Celebration"}})
	if code != 201 || dmGif["attachment"].(map[string]any)["kind"] != "gif" {
		t.Fatalf("DM gif message failed: %d %v", code, dmGif)
	}
	_, dmList := call("GET", "/api/v1/dm/"+dmID+"/messages", btok, nil)
	lastDM := dmList["items"].([]any)[len(dmList["items"].([]any))-1].(map[string]any)
	if lastDM["attachment"].(map[string]any)["kind"] != "gif" {
		t.Fatalf("DM history should include attachment: %v", lastDM)
	}

	// Custom server emotes: admin-only management, members/guests can list and use.
	if code, _ := upload("/api/v1/servers/"+privID+"/emotes", btok, "file", "party.png", pngBytes, map[string]string{"name": "party"}); code != 403 {
		t.Fatalf("non-admin emote upload must be forbidden, got %d", code)
	}
	code, emote := upload("/api/v1/servers/"+privID+"/emotes", atok, "file", "party.png", pngBytes, map[string]string{"name": ":Party:"})
	if code != 201 || emote["name"] != "party" || emote["url"] == "" {
		t.Fatalf("admin emote upload failed: %d %v", code, emote)
	}
	if code, _ := upload("/api/v1/servers/"+privID+"/emotes", atok, "file", "party2.png", pngBytes, map[string]string{"name": "party"}); code != 409 {
		t.Fatalf("duplicate emote name should conflict, got %d", code)
	}
	if code, _ := upload("/api/v1/servers/"+privID+"/emotes", atok, "file", "x.png", pngBytes, map[string]string{"name": "Bad Name!"}); code != 422 {
		t.Fatalf("invalid emote name should be rejected, got %d", code)
	}
	_, emoteList := call("GET", "/api/v1/servers/"+privID+"/emotes", btok, nil)
	if items := emoteList["items"].([]any); len(items) != 1 || items[0].(map[string]any)["name"] != "party" {
		t.Fatalf("emote list failed: %v", emoteList)
	}
	if resp, _ := rawGet(emote["url"].(string)); resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("emote image should be served as png, got %d %q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	// Emote inline usage in a room message body round-trips unchanged.
	code, emoteMsg := call("POST", "/api/v1/rooms/"+nrID+"/messages", btok, map[string]any{"body": "nice :party: move"})
	if code != 201 || emoteMsg["body"] != "nice :party: move" {
		t.Fatalf("emote shortcode message failed: %d %v", code, emoteMsg)
	}
	if code, _ := call("DELETE", "/api/v1/servers/"+privID+"/emotes/"+emote["id"].(string), btok, nil); code != 403 {
		t.Fatalf("non-admin emote delete must be forbidden, got %d", code)
	}
	if code, _ := call("DELETE", "/api/v1/servers/"+privID+"/emotes/"+emote["id"].(string), atok, nil); code != 204 {
		t.Fatalf("admin emote delete failed: %d", code)
	}
	_, emoteList2 := call("GET", "/api/v1/servers/"+privID+"/emotes", atok, nil)
	if len(emoteList2["items"].([]any)) != 0 {
		t.Fatalf("emote should be removed, got %v", emoteList2)
	}
	if code, _ := call("GET", "/api/v1/servers/"+privID+"/emotes", gtok, nil); code != 403 {
		t.Fatalf("guest without private server access must not list emotes, got %d", code)
	}

	// Giphy proxy reports not_configured when no API key is set.
	code, gifResp := call("GET", "/api/v1/gifs/trending", gtok, nil)
	if code != 200 || gifResp["state"] != "not_configured" {
		t.Fatalf("expected gif not_configured state, got %d %v", code, gifResp)
	}
}
