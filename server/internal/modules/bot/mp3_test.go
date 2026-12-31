package bot

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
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

type wrapTestErr struct{ msg string }

func (w *wrapTestErr) Error() string { return w.msg }

func TestCleanYTDLPError(t *testing.T) {
	got := cleanYTDLPError(&wrapTestErr{msg: "line1\nERROR: [youtube] abc: Sign in to confirm you're not a bot\nline3"})
	if got != "[youtube] abc: Sign in to confirm you're not a bot" {
		t.Fatalf("unexpected cleaned message: %q", got)
	}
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

// Regression: stderr ending in a newline used to collapse to the generic
// "Try another track" placeholder because the closing parenthesis landed on its
// own line. Real failure text must always survive.
func TestSummarizeYTDLPErrorNeverDropsSingleLineStderr(t *testing.T) {
	cases := map[string]string{
		"yt-dlp: exit status 1 ([PYI-42:ERROR] Failed to extract t: failed to write data chunk!\n)": "[PYI-42:ERROR] Failed to extract t: failed to write data chunk!",
		"yt-dlp: exit status 127 (/usr/local/bin/yt-dlp: cannot execute binary file\n)":            "/usr/local/bin/yt-dlp: cannot execute binary file",
		"yt-dlp: exit status 1 (ERROR: [youtube] x: Sign in to confirm you're not a bot\n)":       "[youtube] x: Sign in to confirm you're not a bot",
		"yt-dlp: exit status 1 (WARNING: something odd happened\n)":                                "WARNING: something odd happened",
	}
	for in, want := range cases {
		if got := cleanYTDLPError(&wrapTestErr{msg: in}); got != want {
			t.Errorf("cleanYTDLPError(%q) = %q, want %q", in, got, want)
		}
	}
	// Empty stderr must still describe the exit failure instead of a generic placeholder.
	got := cleanYTDLPError(&wrapTestErr{msg: "yt-dlp: exit status 1 ()"})
	if got == "" || strings.Contains(got, "Try another track") {
		t.Fatalf("expected exit failure detail, got %q", got)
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
	// A flag that is not present must report false so callers do not retry pointlessly.
	if _, _, ok := stripUnsupportedFlag(args, "no such option: --not-present"); ok {
		t.Fatal("expected ok=false for a flag that is not in args")
	}
}

func TestParseYTDLPMeta(t *testing.T) {
	stdout := "some progress noise\n" +
		mp3MetaPrefix + "60ItHLz5WEA\x1f\"Alan Walker - Faded | Remix \\\"Live\\\"\"\x1f213.4\x1f\"https://i.ytimg.com/vi/60ItHLz5WEA/hqdefault.jpg\"\n"
	meta := parseYTDLPMeta(stdout)
	if meta.Title != `Alan Walker - Faded | Remix "Live"` {
		t.Fatalf("unexpected title %q", meta.Title)
	}
	if meta.Duration != 213 {
		t.Fatalf("unexpected duration %d", meta.Duration)
	}
	if meta.Thumbnail != "https://i.ytimg.com/vi/60ItHLz5WEA/hqdefault.jpg" {
		t.Fatalf("unexpected thumbnail %q", meta.Thumbnail)
	}
	if got := parseYTDLPMeta("no metadata here"); got.Title != "" || got.Duration != 0 {
		t.Fatalf("expected empty meta, got %+v", got)
	}
}

func TestIsValidMP3AndInstall(t *testing.T) {
	dir := t.TempDir()
	payload := append([]byte("ID3"), []byte(strings.Repeat("0123456789abcdef", 400))...)
	id3 := filepath.Join(dir, "id3.mp3")
	if err := os.WriteFile(id3, payload, 0o644); err != nil {
		t.Fatal(err)
	}
	if !isValidMP3(id3) {
		t.Fatal("ID3 file must be accepted as MP3")
	}
	frame := append([]byte{0xFF, 0xFB, 0x90, 0x64}, []byte(strings.Repeat("abcdefgh", 600))...)
	framePath := filepath.Join(dir, "frame.mp3")
	if err := os.WriteFile(framePath, frame, 0o644); err != nil {
		t.Fatal(err)
	}
	if !isValidMP3(framePath) {
		t.Fatal("frame-sync file must be accepted as MP3")
	}
	htmlPath := filepath.Join(dir, "html.mp3")
	if err := os.WriteFile(htmlPath, []byte(strings.Repeat("<html>blocked</html>", 200)), 0o644); err != nil {
		t.Fatal(err)
	}
	if isValidMP3(htmlPath) {
		t.Fatal("HTML page must not be accepted as MP3")
	}
	dst := filepath.Join(dir, "out.mp3")
	if err := os.WriteFile(dst, []byte("old-content"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := installMP3File(id3, dst); err != nil {
		t.Fatalf("install failed: %v", err)
	}
	got, _ := os.ReadFile(dst)
	if string(got) != string(payload) {
		t.Fatal("install did not replace destination atomically")
	}
	if err := installMP3File(htmlPath, dst); err == nil {
		t.Fatal("installing a non-MP3 file must fail")
	}
	if leftover, _ := filepath.Glob(filepath.Join(dir, ".mp3-install-*")); len(leftover) != 0 {
		t.Fatalf("temp install files leaked: %v", leftover)
	}
}

func TestResolveToolRejectsMissingAndDirectory(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("YT_DLP_PATH", dir) // a directory, like a missing bind-mount source
	if p, err := resolveTool("YT_DLP_PATH", "yt-dlp"); err == nil || p != "" {
		t.Fatalf("directory path must be rejected, got %q %v", p, err)
	}
	t.Setenv("YT_DLP_PATH", filepath.Join(dir, "nope"))
	if _, err := resolveTool("YT_DLP_PATH", "yt-dlp"); err == nil || !strings.Contains(err.Error(), "missing or not executable") {
		t.Fatalf("missing path must produce a clear error, got %v", err)
	}
}

func TestMP3YTDLPArgsIncludeMetadataPrint(t *testing.T) {
	s := &Service{}
	args := s.mp3YTDLPArgs(t.TempDir(), "60ItHLz5WEA", "/usr/bin/ffmpeg")
	joined := strings.Join(args, "\x00")
	for _, want := range []string{"--no-simulate", "--print", mp3MetaPrefix, "-x", "--audio-format", "mp3", "--ffmpeg-location", "https://www.youtube.com/watch?v=60ItHLz5WEA"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("expected arg %q in %v", want, args)
		}
	}
	if strings.Contains(joined, "--no-cache-dir") {
		t.Fatal("player cache must stay enabled for faster repeat conversions")
	}
}

func TestProbeMP3DurationWithRealFFmpeg(t *testing.T) {
	ff := findBinary("FFMPEG_PATH", "ffmpeg")
	if ff == "" {
		t.Skip("ffmpeg not available")
	}
	dir := t.TempDir()
	out := filepath.Join(dir, "tone.mp3")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, ff, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=7", "-codec:a", "libmp3lame", "-b:a", "128K", out)
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Skipf("ffmpeg cannot synthesize test tone: %v %s", err, b)
	}
	if got := probeMP3Duration(ff, out); got != 7 {
		t.Fatalf("expected 7s duration, got %d", got)
	}
}

func TestRealYouTubeMP3Conversion(t *testing.T) {
	if os.Getenv("NEBULA_REAL_YT") != "1" {
		t.Skip("set NEBULA_REAL_YT=1 to run live YouTube MP3 conversion")
	}
	s := NewService(nil, nil, nil, nil, "")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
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
	if !isValidMP3(p) {
		t.Fatalf("file %s is not a valid MP3", filepath.Base(p))
	}
	t.Logf("LIVE MP3 OK: %s (%d KB) converted in %s, status=%+v", p, info.Size()/1024, time.Since(start).Round(time.Millisecond), s.GetMP3Status("60ItHLz5WEA"))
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
	t.Setenv("MP3_CACHE_DIR", t.TempDir())

	s := NewService(nil, nil, nil, nil, "")
	for i, ex := range s.mp3Attempts() {
		args := append(s.mp3YTDLPArgs(t.TempDir(), "60ItHLz5WEA", ffmpegPath, ex...), "--help")
		cmd := exec.Command(ytPath, args...)
		cmd.Env = s.ytdlpEnv()
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("attempt %d args rejected by real yt-dlp: %v\n%s", i+1, err, string(out))
		}
	}
}
