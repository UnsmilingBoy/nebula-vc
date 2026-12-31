package logbuf

import (
	"log/slog"
	"strings"
	"testing"
	"time"
)

func TestBufferRedactsSecretsAndFiltersAccessNoise(t *testing.T) {
	b := New(10)
	h := NewHandler(slog.NewTextHandler(&strings.Builder{}, &slog.HandlerOptions{Level: slog.LevelInfo}), b)
	logger := slog.New(h)

	logger.Warn("yt-dlp failed via socks5://alice:secret@proxy.example.com:1080", "error", "GET http://bob:pw@host/x failed")
	logger.Info("http_request", "method", "GET", "path", "/health", "status", 200)
	logger.Info("http_request", "method", "GET", "path", "/secret", "status", 403)
	logger.Error("boom", "n", 3)

	got := b.Snapshot(10, "", "")
	if len(got) != 3 {
		t.Fatalf("expected 3 kept entries, got %d: %+v", len(got), got)
	}
	if got[0].Msg != "boom" || got[0].Level != "ERROR" {
		t.Fatalf("expected newest entry first, got %+v", got[0])
	}
	if !strings.Contains(got[2].Msg, "socks5://alice:***@proxy.example.com:1080") || strings.Contains(got[2].Msg, "secret") {
		t.Fatalf("msg credentials not redacted: %q", got[2].Msg)
	}
	if !strings.Contains(got[2].Attrs["error"], "http://bob:***@host/x") {
		t.Fatalf("attr credentials not redacted: %q", got[2].Attrs["error"])
	}
	if got[1].Attrs["status"] != "403" {
		t.Fatalf("failed request should be kept, got %+v", got[1])
	}

	if errs := b.Snapshot(10, "error", ""); len(errs) != 1 || errs[0].Msg != "boom" {
		t.Fatalf("level filter failed: %+v", errs)
	}
	if hits := b.Snapshot(10, "", "ALICE"); len(hits) != 1 {
		t.Fatalf("query filter failed: %+v", hits)
	}
}

func TestBufferRingCapacityAndWithAttrs(t *testing.T) {
	b := New(3)
	logger := slog.New(NewHandler(slog.NewTextHandler(&strings.Builder{}, &slog.HandlerOptions{Level: slog.LevelDebug}), b)).With("component", "bot")
	for i := 0; i < 5; i++ {
		logger.Info("entry", "i", i)
	}
	got := b.Snapshot(10, "", "")
	if len(got) != 3 || b.Len() != 3 {
		t.Fatalf("expected ring of 3, got %d (%d)", len(got), b.Len())
	}
	if got[0].Attrs["i"] != "4" || got[0].Attrs["component"] != "bot" {
		t.Fatalf("unexpected attrs: %+v", got[0].Attrs)
	}
	if _, err := time.Parse(time.RFC3339, got[0].Time); err != nil {
		t.Fatalf("bad time format: %q", got[0].Time)
	}
	// Nil buffer must be safe.
	var nilBuf *Buffer
	if entries := nilBuf.Snapshot(5, "", ""); len(entries) != 0 || nilBuf.Len() != 0 {
		t.Fatal("nil buffer should be empty")
	}
}
