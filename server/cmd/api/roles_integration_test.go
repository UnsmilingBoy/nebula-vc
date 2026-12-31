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
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
	"github.com/redis/go-redis/v9"

	"nebula/server/internal/config"
	"nebula/server/internal/platform/db"
	"nebula/server/internal/platform/logbuf"
)

func TestRolesAndSuperuserIntegration(t *testing.T) {
	if os.Getenv("NEBULA_INTEGRATION") != "1" {
		t.Skip("set NEBULA_INTEGRATION=1 to run integration tests")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	logBuf := logbuf.New(200)
	logger := slog.New(logbuf.NewHandler(slog.NewJSONHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelInfo}), logBuf))

	mr, err := miniredis.Run()
	if err != nil {
		t.Fatal(err)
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
		Database("nebula_roles_test").
		Username("postgres").
		Password("postgres").
		RuntimePath(os.TempDir() + string(os.PathSeparator) + "nbpg-runtime").
		DataPath(t.TempDir()).
		Port(uint32(pgPort)))
	if err := pg.Start(); err != nil {
		t.Fatalf("pg start: %v", err)
	}
	defer pg.Stop()

	pool, err := db.Connect(ctx, fmt.Sprintf("postgres://postgres:postgres@127.0.0.1:%d/nebula_roles_test?sslmode=disable", pgPort), 8)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()
	cfg := config.Config{
		Env: "test", Host: "127.0.0.1", Port: 0, PublicURL: "http://127.0.0.1",
		DatabaseURL: "unused", RedisAddr: mr.Addr(),
		JWTSecret: "roles-integration-secret-0123456789abcdef", AccessTokenTTL: 15 * time.Minute,
		RefreshTokenTTL: 24 * time.Hour, GuestSessionTTL: 2 * time.Hour,
		LiveKitAPIKey: "lk_test", LiveKitAPISecret: "lk_secret_0123456789abcdef", LiveKitPublicURL: "ws://localhost:7880",
		CORSAllowedOrigins: []string{"http://localhost:5173"}, UploadDir: t.TempDir(), SeedDemoData: false,
	}
	srv := httptest.NewServer(buildRouter(routerDeps{cfg: cfg, pool: pool, rdb: rdb, logger: logger, logBuf: logBuf, ctx: ctx}))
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
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}

	register := func(username string) (string, string) {
		code, out := call("POST", "/api/v1/auth/register", "", map[string]any{"username": username, "displayName": username, "password": "password12345"})
		if code != 200 && code != 201 {
			t.Fatalf("register %s failed: %d %v", username, code, out)
		}
		return out["accessToken"].(string), out["user"].(map[string]any)["id"].(string)
	}

	// First registered user becomes initial superuser automatically.
	tokA, _ := register("super_amin")
	_, idB := register("creator_bob")
	code, bobLoginOut := call("POST", "/api/v1/auth/login", "", map[string]any{"username": "creator_bob", "password": "password12345"})
	if code != 200 {
		t.Fatalf("bob login failed: %d", code)
	}
	tokB := bobLoginOut["accessToken"].(string)

	tokC, idC := register("member_carol")

	// Verify A is superuser on /me.
	_, meA := call("GET", "/api/v1/me", tokA, nil)
	if meA["user"].(map[string]any)["isSuperuser"] != true {
		t.Fatalf("expected first registered user to be superuser, got %v", meA)
	}

	// Bob creates a server -> Bob is creator and role is 'admin'.
	code, srvB := call("POST", "/api/v1/servers", tokB, map[string]any{"name": "Bob Space", "isPublic": true})
	if code != 201 {
		t.Fatalf("bob create server failed: %d %v", code, srvB)
	}
	serverID := srvB["id"].(string)
	if srvB["role"] != "admin" || srvB["ownerId"] != idB {
		t.Fatalf("creator must be admin, got role=%v owner=%v", srvB["role"], srvB["ownerId"])
	}

	// Carol joins as member.
	_, carolJoined := call("POST", "/api/v1/servers/"+serverID+"/join", tokC, map[string]any{})
	if carolJoined["role"] != "member" {
		t.Fatalf("expected joiner role member, got %v", carolJoined["role"])
	}

	// Carol (member) cannot create a planet or grant herself admin.
	if code, _ := call("POST", "/api/v1/servers/"+serverID+"/rooms", tokC, map[string]any{"name": "Mars"}); code != 403 {
		t.Fatalf("member should not create planet, got %d", code)
	}
	if code, _ := call("PATCH", "/api/v1/servers/"+serverID+"/members/"+idC+"/role", tokC, map[string]any{"role": "admin"}); code != 403 {
		t.Fatalf("member should not promote herself, got %d", code)
	}

	// Bob (server admin) promotes Carol to admin and back to member.
	code, rolesOut := call("PATCH", "/api/v1/servers/"+serverID+"/members/"+idC+"/role", tokB, map[string]any{"role": "admin"})
	if code != 200 {
		t.Fatalf("admin promote carol failed: %d %v", code, rolesOut)
	}
	_, meC := call("GET", "/api/v1/me", tokC, nil)
	_ = meC
	// Server admin (Bob) can also create a planet once admin.
	if code, _ := call("POST", "/api/v1/servers/"+serverID+"/rooms", tokB, map[string]any{"name": "Venus"}); code != 201 {
		t.Fatalf("server admin should create planet, got %d", code)
	}

	// Nobody (not even superuser) can demote the server creator.
	if code, out := call("PATCH", "/api/v1/servers/"+serverID+"/members/"+idB+"/role", tokB, map[string]any{"role": "member"}); code != 422 {
		t.Fatalf("creator demote must be rejected 422, got %d %v", code, out)
	}
	if code, _ := call("PATCH", "/api/v1/servers/"+serverID+"/members/"+idB+"/role", tokA, map[string]any{"role": "member"}); code != 422 {
		t.Fatalf("even superuser cannot demote creator, got %d", code)
	}

	// Superuser A (not a member of Bob's server) grants admin role to a non-member by username via /roles.
	_, idD := register("outsider_dave")
	code, assignOut := call("POST", "/api/v1/servers/"+serverID+"/roles", tokA, map[string]any{"usernameOrId": "outsider_dave", "role": "admin"})
	if code != 200 {
		t.Fatalf("superuser cross-server role grant failed: %d %v", code, assignOut)
	}
	items := assignOut["items"].([]any)
	foundDave := false
	for _, it := range items {
		m := it.(map[string]any)
		if m["userId"] == idD && m["role"] == "admin" {
			foundDave = true
		}
	}
	if !foundDave {
		t.Fatalf("expected dave in admin list, got %v", items)
	}

	// Non-superuser (Bob) cannot grant role to non-member via /roles.
	if code, _ := call("POST", "/api/v1/servers/"+serverID+"/roles", tokB, map[string]any{"usernameOrId": "member_carol2", "role": "admin"}); code == 200 {
		t.Fatalf("unexpected success for non-member role grant by non-superuser")
	}

	// Guests cannot hold or change roles.
	_, gOut := call("POST", "/api/v1/auth/guest", "", map[string]any{"nickname": "RoleGuest"})
	guestTok := gOut["accessToken"].(string)
	if code, _ := call("PATCH", "/api/v1/servers/"+serverID+"/members/"+idC+"/role", guestTok, map[string]any{"role": "admin"}); code != 403 {
		t.Fatalf("guest role change should 403, got %d", code)
	}
	// Promoting guest fails cleanly.
	guestID := gOut["user"].(map[string]any)["id"].(string)
	if code, _ := call("POST", "/api/v1/servers/"+serverID+"/roles", tokA, map[string]any{"userId": guestID, "role": "member"}); code != 422 {
		t.Fatalf("granting role to guest should 422, got %d", code)
	}

	// Superuser management + admin server list.
	if code, _ := call("GET", "/api/v1/admin/servers", tokB, nil); code != 403 {
		t.Fatalf("non-superuser /admin/servers must 403, got %d", code)
	}
	if code, allSrv := call("GET", "/api/v1/admin/servers", tokA, nil); code != 200 || len(allSrv["items"].([]any)) < 1 {
		t.Fatalf("superuser /admin/servers failed: %d %v", code, allSrv)
	}
	if code, suList := call("GET", "/api/v1/admin/superusers", tokA, nil); code != 200 || len(suList["items"].([]any)) != 1 {
		t.Fatalf("expected exactly 1 initial superuser, got %d %v", code, suList)
	}
	// Grant superuser to Carol by username; verify reflected on /me; Carol cannot remove own superuser flag.
	if code, _ := call("POST", "/api/v1/admin/superuser", tokA, map[string]any{"usernameOrId": "member_carol", "isSuperuser": true}); code != 200 {
		t.Fatalf("grant superuser failed: %d", code)
	}
	_, meC2 := call("GET", "/api/v1/me", tokC, nil)
	if meC2["user"].(map[string]any)["isSuperuser"] != true {
		t.Fatalf("carol isSuperuser not persisted: %v", meC2)
	}
	if code, _ := call("POST", "/api/v1/admin/superuser", tokC, map[string]any{"userId": idC, "isSuperuser": false}); code != 422 {
		t.Fatalf("self superuser revoke should 422, got %d", code)
	}

	// Music bot controls: play_next queue insertion, repeat-one, shuffle, anti-double-skip ended.
	_, roomsObj := call("GET", "/api/v1/servers/"+serverID+"/rooms", tokB, nil)
	roomID := roomsObj["items"].([]any)[0].(map[string]any)["id"].(string)
	_, st1 := call("POST", "/api/v1/rooms/"+roomID+"/bot/items", tokB, map[string]any{"url": "https://www.youtube.com/watch?v=60ItHLz5WEA"})
	_, _ = call("POST", "/api/v1/rooms/"+roomID+"/bot/items", tokB, map[string]any{"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"})
	if st1["currentItem"].(map[string]any)["sourceId"] != "60ItHLz5WEA" {
		t.Fatalf("first item should play immediately: %v", st1)
	}

	_, afterPlayNext := call("POST", "/api/v1/rooms/"+roomID+"/bot/items", tokB, map[string]any{"url": "https://www.youtube.com/watch?v=kXYiU_JCYtU", "playNext": true})
	q := afterPlayNext["queue"].([]any)
	if len(q) == 0 || q[0].(map[string]any)["sourceId"] != "kXYiU_JCYtU" {
		t.Fatalf("playNext item must be first in queue, got %v", q)
	}

	// Repeat one: ended repeats current.
	_, _ = call("POST", "/api/v1/rooms/"+roomID+"/bot/control", tokB, map[string]any{"action": "repeat", "repeatMode": "one"})
	curID := ""
	_, stNow := call("GET", "/api/v1/rooms/"+roomID+"/bot", tokB, nil)
	curID = stNow["currentItem"].(map[string]any)["id"].(string)
	_, afterEnd := call("POST", "/api/v1/rooms/"+roomID+"/bot/control", tokB, map[string]any{"action": "ended", "itemId": curID})
	if afterEnd["currentItem"].(map[string]any)["id"] != curID || afterEnd["repeatMode"] != "one" {
		t.Fatalf("repeat one ended must keep current track, got %v", afterEnd)
	}

	// Manual next skips even in repeat-one; stale ended event does not double-advance.
	_, afterManualNext := call("POST", "/api/v1/rooms/"+roomID+"/bot/control", tokB, map[string]any{"action": "next"})
	nextID := afterManualNext["currentItem"].(map[string]any)["id"].(string)
	if nextID == curID {
		t.Fatalf("manual next should advance to different track in repeat-one, got %v", afterManualNext)
	}
	_, afterStaleEnd := call("POST", "/api/v1/rooms/"+roomID+"/bot/control", tokB, map[string]any{"action": "ended", "itemId": curID})
	if afterStaleEnd["currentItem"].(map[string]any)["id"] != nextID {
		t.Fatalf("stale ended must not skip next track: %v", afterStaleEnd)
	}
	// Shuffle toggle works.
	_, shuf := call("POST", "/api/v1/rooms/"+roomID+"/bot/control", tokB, map[string]any{"action": "shuffle"})
	if shuf["shuffle"] != true {
		t.Fatalf("shuffle toggle failed: %v", shuf)
	}

	// Admin panel: overview, logs, server overview, MP3 cache clear, superuser-only access.
	logger.Warn("admin panel integration marker", "probe", "ok")
	if code, ov := call("GET", "/api/v1/admin/overview", tokA, nil); code != 200 || ov["health"].(map[string]any)["databaseOk"] != true {
		t.Fatalf("admin overview failed: %d %v", code, ov)
	} else if counts := ov["counts"].(map[string]any); counts["usersTotal"].(float64) < 3 || counts["servers"].(float64) < 1 {
		t.Fatalf("unexpected admin counts: %v", counts)
	}
	if code, _ := call("GET", "/api/v1/admin/overview", tokB, nil); code != 403 {
		t.Fatalf("non-superuser overview should 403, got %d", code)
	}
	if code, _ := call("GET", "/api/v1/admin/overview", "", nil); code != 401 {
		t.Fatalf("anonymous overview should 401, got %d", code)
	}
	if code, lg := call("GET", "/api/v1/admin/logs?limit=20&level=warn&q=marker", tokA, nil); code != 200 {
		t.Fatalf("admin logs failed: %d %v", code, lg)
	} else if items := lg["items"].([]any); len(items) != 1 || items[0].(map[string]any)["msg"] != "admin panel integration marker" {
		t.Fatalf("expected marker log entry, got %v", items)
	}
	if code, _ := call("GET", "/api/v1/admin/logs", tokB, nil); code != 403 {
		t.Fatalf("non-superuser logs should 403, got %d", code)
	}
	if code, sv := call("GET", "/api/v1/admin/server-overview", tokA, nil); code != 200 || len(sv["items"].([]any)) < 1 {
		t.Fatalf("admin server overview failed: %d %v", code, sv)
	} else if first := sv["items"].([]any)[0].(map[string]any); first["ownerUsername"] == "" || first["roomCount"].(float64) < 1 {
		t.Fatalf("unexpected server overview entry: %v", first)
	}
	if code, cl := call("DELETE", "/api/v1/admin/cache/mp3", tokA, nil); code != 200 {
		t.Fatalf("admin cache clear failed: %d %v", code, cl)
	}
	if code, _ := call("DELETE", "/api/v1/admin/cache/mp3", tokB, nil); code != 403 {
		t.Fatalf("non-superuser cache clear should 403, got %d", code)
	}
}
