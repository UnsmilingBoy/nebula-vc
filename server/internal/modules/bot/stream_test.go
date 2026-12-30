package bot

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

func TestStreamTicketSigningAndVerification(t *testing.T) {
	s := &Service{}
	s.SetStreamSecret("test-secret-123")
	exp := time.Now().Add(time.Hour).Unix()
	path := s.StreamProxyPath("room-1", "item-1")
	u, err := url.Parse(path)
	if err != nil || u.Path != "/api/v1/rooms/room-1/bot/audio-stream" {
		t.Fatalf("unexpected proxy path: %s", path)
	}
	q := u.Query()
	if q.Get("itemId") != "item-1" || q.Get("sig") == "" || q.Get("exp") == "" {
		t.Fatalf("proxy URL missing signed query params: %s", path)
	}

	sig := s.signStreamTicket("room-1", "item-1", exp)
	if !s.verifyStreamTicket("room-1", "item-1", exp, sig) {
		t.Fatal("expected valid ticket to verify")
	}
	if s.verifyStreamTicket("room-1", "item-2", exp, sig) {
		t.Fatal("ticket must not verify for different item")
	}
	if s.verifyStreamTicket("room-2", "item-1", exp, sig) {
		t.Fatal("ticket must not verify for different room")
	}
	if s.verifyStreamTicket("room-1", "item-1", exp+1, sig) {
		t.Fatal("ticket must not verify for tampered expiry")
	}
	expired := time.Now().Add(-time.Minute).Unix()
	expSig := s.signStreamTicket("room-1", "item-1", expired)
	if s.verifyStreamTicket("room-1", "item-1", expired, expSig) {
		t.Fatal("expired ticket must be rejected")
	}
}

func TestRealYTDLPQuickJSResolve(t *testing.T) {
	if os.Getenv("NEBULA_REAL_YT") != "1" {
		t.Skip("set NEBULA_REAL_YT=1 to run live YouTube resolve")
	}
	s := NewService(nil, nil, nil, nil, "")
	ra, err := s.resolveYouTubeAudio(context.Background(), "60ItHLz5WEA", true)
	if err != nil {
		t.Fatalf("live resolve failed: %v", err)
	}
	if ra.URL == "" || !strings.Contains(ra.URL, "googlevideo") {
		t.Fatalf("unexpected url: %s", ra.URL[:min(80, len(ra.URL))])
	}
	req, _ := http.NewRequest("GET", ra.URL, nil)
	req.Header.Set("Range", "bytes=0-1023")
	ua := ra.UserAgent
	if ua == "" {
		ua = "Mozilla/5.0"
	}
	req.Header.Set("User-Agent", ua)
	resp, err := s.streamHTTPClient().Do(req)
	if err != nil {
		t.Fatalf("upstream fetch failed: %v", err)
	}
	defer resp.Body.Close()
	n, _ := io.Copy(io.Discard, io.LimitReader(resp.Body, 2048))
	if resp.StatusCode != http.StatusPartialContent && resp.StatusCode != http.StatusOK {
		t.Fatalf("unexpected upstream status %d", resp.StatusCode)
	}
	t.Logf("LIVE OK: got HTTP %d, %d bytes, content-type=%s, ua=%s", resp.StatusCode, n, resp.Header.Get("Content-Type"), ua)
}
