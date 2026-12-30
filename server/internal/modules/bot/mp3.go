package bot

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// MP3 conversion & disk cache.
// User flow: pick a song on YouTube -> server downloads best audio via yt-dlp and
// converts it to a real MP3 file with FFmpeg -> caches it on disk -> serves audio/mpeg
// with full HTTP Range support. No YouTube iframe or video stream is ever used.

type MP3StatusInfo struct {
	VideoID   string `json:"videoId"`
	State     string `json:"state"` // idle | queued | converting | ready | error
	Message   string `json:"message,omitempty"`
	SizeBytes int64  `json:"sizeBytes,omitempty"`
	Cached    bool   `json:"cached"`
}

type mp3Job struct {
	done   chan struct{}
	state  string
	err    error
	path   string
	size   int64
	closed bool
}

func (s *Service) initMP3() {
	s.mp3InitOnce.Do(func() {
		dir := strings.TrimSpace(os.Getenv("MP3_CACHE_DIR"))
		if dir == "" {
			dir = filepath.Join(os.TempDir(), "nebula-mp3")
		}
		_ = os.MkdirAll(dir, 0o755)
		n, _ := strconv.Atoi(strings.TrimSpace(os.Getenv("MP3_CONCURRENCY")))
		if n < 1 || n > 4 {
			n = 1
		}
		s.mp3CacheDir = dir
		s.mp3Jobs = map[string]*mp3Job{}
		s.mp3Sem = make(chan struct{}, n)
		// Clean up abandoned temp conversion folders from earlier runs.
		if entries, err := os.ReadDir(dir); err == nil {
			for _, e := range entries {
				if e.IsDir() && strings.HasPrefix(e.Name(), "tmp-") {
					if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > 2*time.Hour {
						_ = os.RemoveAll(filepath.Join(dir, e.Name()))
					}
				}
			}
		}
	})
}

func (s *Service) mp3Bitrate() string {
	b := strings.TrimSpace(os.Getenv("MP3_BITRATE"))
	if b == "" {
		return "128K"
	}
	return b
}

func (s *Service) mp3MaxCacheBytes() int64 {
	mb, _ := strconv.Atoi(strings.TrimSpace(os.Getenv("MP3_CACHE_MAX_MB")))
	if mb < 50 {
		mb = 350
	}
	return int64(mb) * 1024 * 1024
}

func mp3CacheFile(dir, videoID string) string { return filepath.Join(dir, videoID+".mp3") }

func (s *Service) cachedMP3(videoID string) (string, bool) {
	s.initMP3()
	p := mp3CacheFile(s.mp3CacheDir, videoID)
	info, err := os.Stat(p)
	if err != nil || info.Size() < 2048 {
		return "", false
	}
	now := time.Now()
	_ = os.Chtimes(p, now, now)
	return p, true
}

func findBinary(envKey string, name string) string {
	if v := strings.TrimSpace(os.Getenv(envKey)); v != "" {
		return v
	}
	if p, err := exec.LookPath(name); err == nil {
		return p
	}
	if p, err := exec.LookPath(name + ".exe"); err == nil {
		return p
	}
	if p, err := exec.LookPath("/usr/local/bin/" + name); err == nil {
		return p
	}
	return ""
}

func qjsArgs() []string {
	p := strings.TrimSpace(os.Getenv("QJS_PATH"))
	if p != "" {
		if _, err := os.Stat(p); err == nil {
			return []string{"--js-runtimes", "quickjs:" + p}
		}
	}
	if q := findBinary("", "qjs"); q != "" {
		return []string{"--js-runtimes", "quickjs:" + q}
	}
	return nil
}

// EnsureMP3Async warms the MP3 cache in the background without blocking the caller.
func (s *Service) EnsureMP3Async(videoID string) {
	if !ytIDRe.MatchString(videoID) {
		return
	}
	_, _ = s.ensureMP3Job(videoID, false)
}

// EnsureMP3Force forces a fresh re-conversion (used by explicit user retry).
func (s *Service) EnsureMP3Force(videoID string) {
	if !ytIDRe.MatchString(videoID) {
		return
	}
	_, _ = s.ensureMP3Job(videoID, true)
}

func (s *Service) ensureMP3Job(videoID string, force bool) (*mp3Job, error) {
	s.initMP3()
	if !ytIDRe.MatchString(videoID) {
		return nil, errors.New("invalid YouTube video ID")
	}
	if !force {
		if p, ok := s.cachedMP3(videoID); ok {
			return &mp3Job{done: closedChan(), state: "ready", path: p, closed: true}, nil
		}
	}
	s.mp3Mu.Lock()
	if existing, ok := s.mp3Jobs[videoID]; ok {
		if !existing.closed {
			s.mp3Mu.Unlock()
			return existing, nil
		}
		if !force && existing.err == nil && existing.path != "" {
			if _, ok := s.cachedMP3(videoID); ok {
				s.mp3Mu.Unlock()
				return existing, nil
			}
		}
	}
	job := &mp3Job{done: make(chan struct{}), state: "queued"}
	s.mp3Jobs[videoID] = job
	s.mp3Mu.Unlock()

	go s.runMP3Job(videoID, job)
	return job, nil
}

func closedChan() chan struct{} {
	ch := make(chan struct{})
	close(ch)
	return ch
}

func (s *Service) waitMP3(ctx context.Context, videoID string, force bool) (string, error) {
	if !force {
		if p, ok := s.cachedMP3(videoID); ok {
			return p, nil
		}
	}
	job, err := s.ensureMP3Job(videoID, force)
	if err != nil {
		return "", err
	}
	select {
	case <-job.done:
		if job.err != nil {
			return "", job.err
		}
		return job.path, nil
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func (s *Service) GetMP3Status(videoID string) MP3StatusInfo {
	videoID = strings.TrimSpace(videoID)
	out := MP3StatusInfo{VideoID: videoID, State: "idle"}
	if !ytIDRe.MatchString(videoID) {
		out.State = "error"
		out.Message = "Invalid track ID."
		return out
	}
	if p, ok := s.cachedMP3(videoID); ok {
		info, _ := os.Stat(p)
		out.State = "ready"
		out.Cached = true
		if info != nil {
			out.SizeBytes = info.Size()
		}
		return out
	}
	s.mp3Mu.Lock()
	defer s.mp3Mu.Unlock()
	if job := s.mp3Jobs[videoID]; job != nil {
		if !job.closed {
			out.State = job.state
			if out.State == "" {
				out.State = "converting"
			}
			return out
		}
		if job.err != nil {
			out.State = "error"
			out.Message = job.err.Error()
			return out
		}
	}
	return out
}

func (s *Service) cleanupMP3Cache(protect string) {
	entries, err := os.ReadDir(s.mp3CacheDir)
	if err != nil {
		return
	}
	type fileInfo struct {
		path string
		size int64
		mod  time.Time
	}
	var files []fileInfo
	var total int64
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".mp3") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		p := filepath.Join(s.mp3CacheDir, e.Name())
		files = append(files, fileInfo{path: p, size: info.Size(), mod: info.ModTime()})
		total += info.Size()
	}
	limit := s.mp3MaxCacheBytes()
	if total <= limit {
		return
	}
	sort.Slice(files, func(i, j int) bool { return files[i].mod.Before(files[j].mod) })
	for _, f := range files {
		if total <= limit {
			break
		}
		if f.path == protect {
			continue
		}
		if os.Remove(f.path) == nil {
			total -= f.size
		}
	}
}

func (s *Service) runMP3Job(videoID string, job *mp3Job) {
	defer func() {
		if r := recover(); r != nil {
			s.mp3Mu.Lock()
			job.err = fmt.Errorf("MP3 conversion failed unexpectedly")
			job.closed = true
			close(job.done)
			s.mp3Mu.Unlock()
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	select {
	case s.mp3Sem <- struct{}{}:
		defer func() { <-s.mp3Sem }()
	case <-ctx.Done():
		s.finishMP3Job(job, "", 0, errors.New("MP3 conversion timed out in queue."))
		return
	}

	s.mp3Mu.Lock()
	job.state = "converting"
	s.mp3Mu.Unlock()

	ffmpegPath := findBinary("FFMPEG_PATH", "ffmpeg")
	if ffmpegPath == "" {
		s.finishMP3Job(job, "", 0, errors.New("MP3 converter is not installed on the server (ffmpeg missing)."))
		return
	}
	ytPath := findBinary("YT_DLP_PATH", "yt-dlp")
	if ytPath == "" {
		s.finishMP3Job(job, "", 0, errors.New("yt-dlp is not installed on the server."))
		return
	}

	tmpRoot, err := os.MkdirTemp(s.mp3CacheDir, "tmp-"+videoID+"-")
	if err != nil {
		s.finishMP3Job(job, "", 0, err)
		return
	}
	defer os.RemoveAll(tmpRoot)

	attempts := [][]string{
		{},
		{"--extractor-args", "youtube:player_client=tv_embedded,web_embedded,mweb", "--impersonate", "chrome"},
		{"--extractor-args", "youtube:player_client=android_vr,ios,mweb", "--impersonate", "chrome"},
		{"--extractor-args", "youtube:player_client=tv_embedded,android_vr,web_safari"},
	}

	var lastErr error
	for i, extra := range attempts {
		attemptDir := filepath.Join(tmpRoot, "a"+strconv.Itoa(i))
		_ = os.MkdirAll(attemptDir, 0o755)
		timeout := 75 * time.Second
		if i == 0 {
			timeout = 95 * time.Second
		}
		p, err := s.convertMP3Once(ctx, ytPath, ffmpegPath, attemptDir, videoID, timeout, extra...)
		if err == nil && p != "" {
			outPath := mp3CacheFile(s.mp3CacheDir, videoID)
			_ = os.Remove(outPath)
			if renErr := os.Rename(p, outPath); renErr != nil {
				if cpErr := copyFile(p, outPath); cpErr != nil {
					lastErr = cpErr
					continue
				}
			}
			s.cleanupMP3Cache(outPath)
			info, _ := os.Stat(outPath)
			var sz int64
			if info != nil {
				sz = info.Size()
			}
			slog.Info("MP3 ready", "video", videoID, "sizeBytes", sz, "attempt", i+1)
			s.finishMP3Job(job, outPath, sz, nil)
			return
		}
		lastErr = err
		slog.Warn("yt-dlp MP3 attempt failed", "video", videoID, "attempt", i+1, "error", err)
	}

	// Optional Piped audio fallback (downloaded server-side and converted to MP3 by ffmpeg).
	if p, perr := s.convertPipedToMP3(ctx, ffmpegPath, tmpRoot, videoID); perr == nil && p != "" {
		outPath := mp3CacheFile(s.mp3CacheDir, videoID)
		_ = os.Remove(outPath)
		if os.Rename(p, outPath) == nil {
			s.cleanupMP3Cache(outPath)
			info, _ := os.Stat(outPath)
			var sz int64
			if info != nil {
				sz = info.Size()
			}
			s.finishMP3Job(job, outPath, sz, nil)
			return
		}
	}

	msg := cleanYTDLPError(lastErr)
	s.finishMP3Job(job, "", 0, errors.New(msg))
}

func (s *Service) finishMP3Job(job *mp3Job, path string, size int64, err error) {
	s.mp3Mu.Lock()
	defer s.mp3Mu.Unlock()
	if job.closed {
		return
	}
	job.path = path
	job.size = size
	job.err = err
	job.closed = true
	if err != nil {
		job.state = "error"
	} else {
		job.state = "ready"
	}
	close(job.done)
}

func cleanYTDLPError(err error) string {
	if err == nil {
		return "Could not convert this track to MP3."
	}
	msg := err.Error()
	lines := strings.Split(msg, "\n")
	var chosen string
	for _, ln := range lines {
		ln = strings.TrimSpace(ln)
		if ln == "" {
			continue
		}
		if idx := strings.LastIndex(ln, "ERROR: "); idx >= 0 {
			chosen = strings.TrimSpace(ln[idx+7:])
		} else if idx := strings.LastIndex(ln, "yt-dlp: error: "); idx >= 0 {
			chosen = strings.TrimSpace(ln[idx+len("yt-dlp: error: "):])
		}
	}
	if chosen == "" {
		for i := len(lines) - 1; i >= 0; i-- {
			last := strings.TrimSpace(lines[i])
			if last == "" || strings.HasPrefix(last, "Usage:") {
				continue
			}
			last = strings.TrimPrefix(last, "yt-dlp: ")
			chosen = strings.TrimSpace(strings.TrimSuffix(last, ")"))
			break
		}
	}
	if len(chosen) > 240 {
		chosen = chosen[:240]
	}
	if chosen == "" {
		return "Could not convert this YouTube track to MP3 right now. Try another track."
	}
	return chosen
}

// mp3YTDLPArgs builds the full argument list for MP3 conversion. Kept separate from
// process execution so flag compatibility tests can verify every flag against the
// real installed yt-dlp binary without downloading a video.
func (s *Service) mp3YTDLPArgs(attemptDir, videoID, ffmpegPath string, extra ...string) []string {
	args := []string{
		"--no-cache-dir", "--no-warnings", "--force-ipv4", "--socket-timeout", "15",
		"--no-playlist", "--ignore-config",
	}
	args = append(args, qjsArgs()...)
	args = append(args, "-f", "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best")
	args = append(args, "--extractor-retries", "2")
	args = append(args, extra...)
	args = append(args, extraYTDLPArgs()...)
	args = append(args,
		"-x", "--audio-format", "mp3", "--audio-quality", s.mp3Bitrate(),
		"--ffmpeg-location", ffmpegPath,
		"-o", filepath.Join(attemptDir, "track.%(ext)s"),
		"https://www.youtube.com/watch?v="+videoID,
	)
	return args
}

// stripUnsupportedFlag removes an option yt-dlp rejected as `no such option: --foo`
// (and its value when it takes one), so optional flags from newer/older yt-dlp builds
// never fail the whole conversion or waste all 4 attempt strategies.
func stripUnsupportedFlag(args []string, stderrText string) ([]string, string, bool) {
	idx := strings.Index(stderrText, "no such option: ")
	if idx < 0 {
		return args, "", false
	}
	rest := strings.TrimSpace(stderrText[idx+len("no such option: "):])
	rest = strings.TrimLeft(rest, "'\"")
	end := strings.IndexAny(rest, "\r\n \t'\"")
	flag := rest
	if end > 0 {
		flag = rest[:end]
	}
	flag = strings.TrimRight(flag, ")]")
	if flag == "" {
		return args, "", false
	}
	out := make([]string, 0, len(args))
	for i := 0; i < len(args); i++ {
		if args[i] == flag {
			// Drop value token too if this option takes a following value (not another --flag).
			if i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") && optionTakesValue(flag) {
				i++
			}
			continue
		}
		out = append(out, args[i])
	}
	return out, flag, true
}

func optionTakesValue(flag string) bool {
	switch flag {
	case "--js-runtimes", "--impersonate", "--extractor-args", "--extractor-retries",
		"--ffmpeg-location", "--audio-format", "--audio-quality", "--socket-timeout",
		"--sleep-requests", "--ca-certificates":
		return true
	}
	return false
}

func (s *Service) convertMP3Once(parent context.Context, ytPath, ffmpegPath, attemptDir, videoID string, timeout time.Duration, extra ...string) (string, error) {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()

	args := s.mp3YTDLPArgs(attemptDir, videoID, ffmpegPath, extra...)
	var lastErrText string
	for tries := 0; tries < 3; tries++ {
		cmd := exec.CommandContext(ctx, ytPath, args...)
		if env := caEnv(); len(env) > 0 {
			cmd.Env = append(os.Environ(), env...)
		}
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		runErr := cmd.Run()

		entries, _ := os.ReadDir(attemptDir)
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".mp3") || strings.Contains(e.Name(), ".part") {
				continue
			}
			full := filepath.Join(attemptDir, e.Name())
			if info, err := os.Stat(full); err == nil && info.Size() >= 2048 {
				return full, nil
			}
		}

		if runErr != nil {
			// Exit status 2 = option parsing error -> strip offending optional flag and retry immediately.
			if nextArgs, badFlag, ok := stripUnsupportedFlag(args, stderr.String()); ok {
				slog.Warn("stripping unsupported yt-dlp flag and retrying", "flag", badFlag)
				args = nextArgs
				continue
			}
			lastErrText = fmt.Sprintf("yt-dlp: %v (%s)", runErr, stderr.String())
			return "", errors.New(lastErrText)
		}
		return "", errors.New("MP3 file was not produced by yt-dlp")
	}
	return "", fmt.Errorf("yt-dlp flag error after retries (%s)", cleanYTDLPError(errors.New(lastErrText)))
}

func (s *Service) convertPipedToMP3(ctx context.Context, ffmpegPath, tmpRoot, videoID string) (string, error) {
	ra, err := s.pipedAudioFallback(ctx, videoID)
	if err != nil || ra == nil || ra.URL == "" {
		return "", errors.New("no piped audio")
	}
	dir := filepath.Join(tmpRoot, "piped")
	_ = os.MkdirAll(dir, 0o755)
	out := filepath.Join(dir, "track.mp3")
	cctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cctx, ffmpegPath, "-hide_banner", "-loglevel", "error", "-y",
		"-user_agent", "Mozilla/5.0", "-i", ra.URL, "-vn", "-codec:a", "libmp3lame", "-b:a", s.mp3Bitrate(), out)
	if b, err := cmd.CombinedOutput(); err != nil {
		return "", fmt.Errorf("ffmpeg piped conversion failed: %s", string(b))
	}
	if info, err := os.Stat(out); err == nil && info.Size() >= 2048 {
		return out, nil
	}
	return "", errors.New("piped MP3 missing")
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	buf := make([]byte, 64*1024)
	for {
		n, rerr := in.Read(buf)
		if n > 0 {
			if _, werr := out.Write(buf[:n]); werr != nil {
				out.Close()
				return werr
			}
		}
		if rerr != nil {
			break
		}
	}
	return out.Close()
}

// pickRandomIndex returns a random index in [0, n). Isolated for testability.
func pickRandomIndex(n int) int {
	if n <= 1 {
		return 0
	}
	return rand.New(rand.NewSource(time.Now().UnixNano())).Intn(n)
}
