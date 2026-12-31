package bot

import (
	"os"
	"path/filepath"
	"testing"
)

func TestYouTubeProxySettingsLifecycle(t *testing.T) {
	t.Setenv("MP3_CACHE_DIR", t.TempDir())
	t.Setenv("YT_PROXY", "")
	t.Setenv("YT_DLP_EXTRA_ARGS", "")
	s := NewService(nil, nil, nil, nil, "")

	if st := s.YouTubeProxyStatus(); st.Configured {
		t.Fatalf("expected no proxy at boot, got %+v", st)
	}
	if args := s.proxyArgs(); len(args) != 0 {
		t.Fatalf("expected no proxy args without config, got %v", args)
	}

	bad := []string{"", "not a url", "ftp://1.2.3.4:21", "http://example.com", "http://1.2.3.4:8080/path", "http://1.2.3.4:8080 extra"}
	for _, raw := range bad {
		if _, err := s.SaveYouTubeProxy(raw); err == nil {
			t.Fatalf("expected validation error for %q", raw)
		}
	}

	st, err := s.SaveYouTubeProxy("socks5://alice:secret@proxy.example.com:1080")
	if err != nil {
		t.Fatalf("save failed: %v", err)
	}
	if !st.Configured || st.Source != "saved" || st.Proxy != "socks5://alice:***@proxy.example.com:1080" {
		t.Fatalf("unexpected status after save: %+v", st)
	}
	if got := s.proxyArgs(); len(got) != 2 || got[0] != "--proxy" || got[1] != "socks5://alice:secret@proxy.example.com:1080" {
		t.Fatalf("unexpected proxy args: %v", got)
	}
	if b, err := os.ReadFile(filepath.Join(s.mp3CacheDir, savedYouTubeProxyFile)); err != nil || string(b) != "socks5://alice:secret@proxy.example.com:1080\n" {
		t.Fatalf("saved proxy file unexpected: %q %v", string(b), err)
	}
	args := s.mp3YTDLPArgs(t.TempDir(), "dQw4w9WgXcQ", "ffmpeg")
	found := false
	for i := 0; i+1 < len(args); i++ {
		if args[i] == "--proxy" && args[i+1] == "socks5://alice:secret@proxy.example.com:1080" {
			found = true
		}
	}
	if !found {
		t.Fatalf("mp3 args do not include proxy: %v", args)
	}

	// YT_DLP_EXTRA_ARGS --proxy and YT_PROXY env take precedence.
	t.Setenv("YT_DLP_EXTRA_ARGS", "--proxy http://9.9.9.9:3128")
	if args := s.proxyArgs(); len(args) != 0 {
		t.Fatalf("expected operator --proxy args to take precedence, got %v", args)
	}
	t.Setenv("YT_DLP_EXTRA_ARGS", "")
	t.Setenv("YT_PROXY", "http://8.8.8.8:8080")
	st = s.YouTubeProxyStatus()
	if st.Source != "env" || st.Proxy != "http://8.8.8.8:8080" {
		t.Fatalf("expected env proxy in status, got %+v", st)
	}
	t.Setenv("YT_PROXY", "")

	st, err = s.DeleteYouTubeProxy()
	if err != nil {
		t.Fatalf("delete failed: %v", err)
	}
	if st.Configured {
		t.Fatalf("expected proxy removed, got %+v", st)
	}
}

func TestYouTubeBotCheckHint(t *testing.T) {
	if !isYouTubeBotCheck("[youtube] abc: Sign in to confirm you're not a bot. This helps protect our community.") {
		t.Fatal("expected bot check detection")
	}
	if isYouTubeBotCheck("[youtube] abc: Video unavailable") {
		t.Fatal("unexpected bot check detection")
	}
	msg := withYouTubeBotCheckHint("[youtube] abc: Sign in to confirm you're not a bot.")
	if msg == "" || !containsAll(msg, "Sign in to confirm", "Settings → Superuser → Music playback") {
		t.Fatalf("unexpected hint message: %q", msg)
	}
}

func containsAll(s string, subs ...string) bool {
	for _, sub := range subs {
		found := false
		for i := 0; i+len(sub) <= len(s); i++ {
			if s[i:i+len(sub)] == sub {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}
