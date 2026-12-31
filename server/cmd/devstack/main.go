//go:build devstack

// Devstack runs ephemeral PostgreSQL and Redis locally without Docker so developers
// can run `nebula-api` on bare metal for debugging. Not intended for production.
//
// Ports default to 6379 (Redis), 55432 (Postgres) and 8080 (API); override with
// DEVSTACK_REDIS_PORT, DEVSTACK_PG_PORT and DEVSTACK_API_PORT to run an isolated
// stack next to another local instance.
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"time"

	"github.com/alicebob/miniredis/v2"
	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
)

func getOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	redisPort := getOr("DEVSTACK_REDIS_PORT", "6379")
	pgPort := getOr("DEVSTACK_PG_PORT", "55432")
	apiPort := getOr("DEVSTACK_API_PORT", "8080")

	mr := miniredis.NewMiniRedis()
	if err := mr.StartAddr("127.0.0.1:" + redisPort); err != nil {
		log.Fatalf("start dev redis on %s: %v", redisPort, err)
	}
	defer mr.Close()
	mr.RequireAuth("dev-redis-password")

	dataPath := os.Getenv("DEVSTACK_PG_DIR")
	if dataPath == "" {
		dataPath = os.TempDir() + string(os.PathSeparator) + "nebula-devstack-pg"
	}
	pg := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(embeddedpostgres.V16).
		Port(uint32(atoiOr(pgPort, 55432))).
		Database("nebula").
		Username("nebula").
		Password("dev-postgres-password").
		RuntimePath(os.TempDir() + string(os.PathSeparator) + "nbpg-runtime").
		DataPath(dataPath))
	if err := pg.Start(); err != nil {
		log.Fatalf("start dev postgres on %s: %v", pgPort, err)
	}
	defer pg.Stop()

	fmt.Printf("Dev Postgres ready on 127.0.0.1:%s, Redis on 127.0.0.1:%s, API on 127.0.0.1:%s\n", pgPort, redisPort, apiPort)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	cmd := exec.CommandContext(ctx, "go", "run", "./cmd/api")
	cmd.Dir = "."
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Env = append(os.Environ(),
		"NEBULA_ENV=development",
		"API_PORT="+apiPort,
		"PUBLIC_URL=http://localhost:"+apiPort,
		"DATABASE_URL=postgres://nebula:dev-postgres-password@127.0.0.1:"+pgPort+"/nebula?sslmode=disable",
		"REDIS_ADDR=127.0.0.1:"+redisPort,
		"REDIS_PASSWORD=dev-redis-password",
		"JWT_SECRET="+getOr("JWT_SECRET", "dev-jwt-secret-change-me-0123456789abcdefXYZ"),
		"LIVEKIT_API_KEY="+getOr("LIVEKIT_API_KEY", "nebula_dev_key"),
		"LIVEKIT_API_SECRET="+getOr("LIVEKIT_API_SECRET", "dev-livekit-secret-0123456789abcdef"),
		"LIVEKIT_PUBLIC_URL="+getOr("LIVEKIT_PUBLIC_URL", "ws://localhost:7880"),
		"SEED_DEFAULT_SERVER=true",
	)
	if err := cmd.Start(); err != nil {
		log.Fatal(err)
	}
	go func() { _ = cmd.Wait() }()
	<-ctx.Done()
	fmt.Println("Devstack shutting down…")
	time.Sleep(500 * time.Millisecond)
}

func atoiOr(s string, fallback int) int {
	n := 0
	for _, r := range s {
		if r < '0' || r > '9' {
			return fallback
		}
		n = n*10 + int(r-'0')
	}
	if n == 0 {
		return fallback
	}
	return n
}
