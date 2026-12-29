//go:build devstack

// Devstack runs ephemeral PostgreSQL and Redis locally without Docker so developers
// can run `nebula-api` on bare metal for debugging. Not intended for production.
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
	mr := miniredis.NewMiniRedis()
	if err := mr.StartAddr("127.0.0.1:6379"); err != nil {
		log.Fatalf("start dev redis on 6379: %v", err)
	}
	defer mr.Close()
	mr.RequireAuth("dev-redis-password")

	dataPath := os.Getenv("DEVSTACK_PG_DIR")
	if dataPath == "" {
		dataPath = os.TempDir() + string(os.PathSeparator) + "nebula-devstack-pg"
	}
	pg := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(embeddedpostgres.V16).
		Port(55432).
		Database("nebula").
		Username("nebula").
		Password("dev-postgres-password").
		RuntimePath(os.TempDir() + string(os.PathSeparator) + "nbpg-runtime").
		DataPath(dataPath))
	if err := pg.Start(); err != nil {
		log.Fatalf("start dev postgres on 55432: %v", err)
	}
	defer pg.Stop()

	fmt.Println("Dev Postgres ready on 127.0.0.1:55432, Redis on 127.0.0.1:6379")
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	cmd := exec.CommandContext(ctx, "go", "run", "./cmd/api")
	cmd.Dir = "."
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Env = append(os.Environ(),
		"NEBULA_ENV=development",
		"API_PORT=8080",
		"PUBLIC_URL=http://localhost:8080",
		"DATABASE_URL=postgres://nebula:dev-postgres-password@127.0.0.1:55432/nebula?sslmode=disable",
		"REDIS_ADDR=127.0.0.1:6379",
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
