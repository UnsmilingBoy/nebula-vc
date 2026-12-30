package bot

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestMP3StatusAndCacheLookup(t *testing.T) {
	t.Setenv("MP3_CACHE_DIR", t.TempDir())
	s := NewService(nil, nil, nil, nil, "")
	vid := "dQw4w9WgXcQ"
	if st := s.GetMP3Status(vid); st.State != "idle" {
		t.Fatalf("expected idle before cache, got %q", st.State)
	}
	fake := []byte("ID3fake-mp3-payload-for-test-purpose-only-0123456789")
	// Make it larger than the minimum 2KB cache threshold.
	buf := make([]byte, 8192)
	copy(buf, fake)
	if err := os.WriteFile(mp3CacheFile(s.mp3CacheDir, vid), buf, 0o644); err != nil {
		t.Fatal(err)
	}
	p, ok := s.cachedMP3(vid)
	if !ok || p == "" {
		t.Fatal("expected cached MP3 to be found")
	}
	st := s.GetMP3Status(vid)
	if st.State != "ready" || !st.Cached || st.SizeBytes != 8192 {
		t.Fatalf("unexpected ready status: %+v", st)
	}
	if _, err := s.waitMP3(context.Background(), vid, false); err != nil {
		t.Fatalf("waitMP3 cache hit failed: %v", err)
	}
	if st := s.GetMP3Status("bad-id!"); st.State != "error" {
		t.Fatalf("expected invalid ID status error, got %q", st.State)
	}
}

func TestCleanYTDLPError(t *testing.T) {
	err := os.ErrPermission
	_ = err
	got := cleanYTDLPError(&wrapTestErr{msg: "line1\nERROR: [youtube] abc: Sign in to confirm you're not a bot\nline3"})
	if got != "[youtube] abc: Sign in to confirm you're not a bot" {
		t.Fatalf("unexpected cleaned message: %q", got)
	}
}

type wrapTestErr struct{ msg string }

func (w *wrapTestErr) Error() string { return w.msg }

func TestRealYouTubeMP3Conversion(t *testing.T) {
	if os.Getenv("NEBULA_REAL_YT") != "1" {
		t.Skip("set NEBULA_REAL_YT=1 to run live YouTube MP3 conversion")
	}
	s := NewService(nil, nil, nil, nil, "")
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	start := time.Now()
	p, err := s.waitMP3(ctx, "60ItHLz5WEA", false)
	if err != nil {
		t.Fatalf("live MP3 conversion failed: %v", err)
	}
	info, err := os.Stat(p)
	if err != nil || info.Size() < 100_000 {
		t.Fatalf("converted MP3 missing or too small: %v size=%v", err, info)
	}
	data, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	isID3 := len(data) >= 3 && string(data[:3]) == "ID3"
	isFrameSync := len(data) >= 2 && data[0] == 0xFF && (data[1]&0xE0) == 0xE0
	if !isID3 && !isFrameSync {
		t.Fatalf("file %s is not a valid MP3 header (first bytes %x)", filepath.Base(p), data[:4])
	}
	t.Logf("LIVE MP3 OK: %s (%d KB) converted in %s, status=%+v", p, info.Size()/1024, time.Since(start).Round(time.Millisecond), s.GetMP3Status("60ItHLz5WEA"))
}

func TestCleanYTDLPErrorMultiLineAndOptionError(t *testing.T) {
	msg := cleanYTDLPError(&wrapTestErr{msg: "yt-dlp: exit status 2 (\nUsage: yt-dlp [OPTIONS] URL [URL...]\n\nyt-dlp: error: no such option: --ca-certificates\n)"})
	if msg != "no such option: --ca-certificates" {
		t.Fatalf("expected real option error surfaced, got %q", msg)
	}
	msg2 := cleanYTDLPError(&wrapTestErr{msg: "yt-dlp: exit status 1 (ERROR: [youtube] abc123: Video unavailable\n)"})
	if msg2 != "[youtube] abc123: Video unavailable" {
		t.Fatalf("expected ERROR detail surfaced, got %q", msg2)
	}
}

func TestStripUnsupportedFlag(t *testing.T) {
	args := []string{"--js-runtimes", "quickjs:/usr/local/bin/qjs", "--impersonate", "chrome", "--no-playlist", "https://www.youtube.com/watch?v=abc12345678"}
	next, flag, ok := stripUnsupportedFlag(args, "Usage: ...\n\nyt-dlp: error: no such option: '--impersonate'\n")
	if !ok || flag != "--impersonate" {
		t.Fatalf("expected --impersonate stripped, got %v %q", ok, flag)
	}
	for _, a := range next {
		if a == "--impersonate" || a == "chrome" {
			t.Fatalf("flag and value not both removed: %v", next)
		}
	}
	if next[len(next)-1] != "https://www.youtube.com/watch?v=abc12345678" {
		t.Fatalf("URL argument must be preserved: %v", next)
	}
}

func TestRealYTDLPFlagCompatibilityWithCACertEnv(t *testing.T) {
	// Regression test for the VPS failure: SSL_CERT_FILE set on Linux container caused
	// `--ca-certificates` (a curl flag, not a yt-dlp flag) to be passed to yt-dlp, exiting 2.
	ytPath := findBinary("YT_DLP_PATH", "yt-dlp")
	if ytPath == "" {
		t.Skip("yt-dlp binary not found on this machine")
	}
	ffmpegPath := findBinary("FFMPEG_PATH", "ffmpeg")
	if ffmpegPath == "" {
		ffmpegPath = "/usr/bin/ffmpeg" // only passed to yt-dlp, not executed with --help
	}
	caFile := filepath.Join(t.TempDir(), "ca-bundle.crt")
	if err := os.WriteFile(caFile, []byte("dummy-ca-bundle-present"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SSL_CERT_FILE", caFile)

	s := NewService(nil, nil, nil, nil, "")
	extras := [][]string{
		{},
		{"--extractor-args", "youtube:player_client=tv_embedded,web_embedded,mweb", "--impersonate", "chrome"},
		{"--extractor-args", "youtube:player_client=android_vr,ios,mweb", "--impersonate", "chrome"},
		{"--extractor-args", "youtube:player_client=tv_embedded,android_vr,web_safari"},
	}
	for i, ex := range extras {
		args := append(s.mp3YTDLPArgs(t.TempDir(), "60ItHLz5WEA", ffmpegPath, ex...), "--help")
		cmd := exec.Command(ytPath, args...)
		cmd.Env = append(os.Environ(), caEnv()...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("attempt %d args rejected by real yt-dlp: %v\n%s", i+1, err, string(out))
		}
	}
}
