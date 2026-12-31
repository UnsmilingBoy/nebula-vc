package bot

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

// MP3 conversion & disk cache.
//
// Flow: pick a song on YouTube -> server downloads best audio via yt-dlp and
// converts it to a real MP3 file with FFmpeg -> caches it on disk -> serves
// audio/mpeg with full HTTP Range support. No YouTube iframe or video stream is
// ever used.
//
// Reliability notes (learned from production failures on small VPS hosts):
//   - yt-dlp's standalone Linux build is a PyInstaller one-file binary that
//     unpacks ~60 MB into $TMPDIR on every run. Pointing TMPDIR at our own
//     volume-backed scratch dir keeps it away from small/noexec/full /tmp mounts
//     and lets us clean abandoned extractions.
//   - Errors must never be swallowed: every failure returns a human-readable
//     reason extracted from yt-dlp/ffmpeg output (logged in full, truncated in
//     the API response) so the UI can tell the user what actually happened.
//   - Conversion runs detached from HTTP requests and is deduplicated per video
//     ID, so ten listeners starting the same track trigger one conversion.

type MP3StatusInfo struct {
	VideoID   string `json:"videoId"`
	State     string `json:"state"` // idle | queued | converting | ready | error
	Message   string `json:"message,omitempty"`
	SizeBytes int64  `json:"sizeBytes,omitempty"`
	Cached    bool   `json:"cached"`
}

type ytMeta struct {
	Title     string `json:"title"`
	Duration  int    `json:"duration"`
	Thumbnail string `json:"thumbnail"`
}

type mp3Job struct {
	done   chan struct{}
	state  string
	err    error
	path   string
	size   int64
	closed bool
}

const (
	mp3MetaPrefix    = "NEBULA_META\x1f"
	mp3MinFileBytes  = 2048
	mp3AttemptBudget = 300 * time.Second
	mp3RetryBudget   = 180 * time.Second
	mp3JobTimeout    = 20 * time.Minute
)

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
		s.mp3TmpDir = filepath.Join(dir, "tmp")
		_ = os.MkdirAll(s.mp3TmpDir, 0o755)
		s.mp3Jobs = map[string]*mp3Job{}
		s.mp3Sem = make(chan struct{}, n)
		s.cleanStaleWorkDirs()
		// Log tool availability once at boot (stat only — never executes anything here).
		for _, tool := range []struct{ env, name string }{{"YT_DLP_PATH", "yt-dlp"}, {"FFMPEG_PATH", "ffmpeg"}} {
			if p, err := resolveTool(tool.env, tool.name); err != nil {
				slog.Warn("music converter tool unavailable", "tool", tool.name, "error", err)
			} else {
				slog.Info("music converter tool ready", "tool", tool.name, "path", p)
			}
		}
		if q := qjsArgs(); len(q) == 2 {
			slog.Info("music converter JS runtime ready", "path", strings.TrimPrefix(q[1], "quickjs:"))
		} else {
			slog.Info("music converter JS runtime not found (yt-dlp will use JS-less clients)")
		}
	})
}

// cleanStaleWorkDirs removes abandoned scratch directories from earlier runs.
func (s *Service) cleanStaleWorkDirs() {
	if entries, err := os.ReadDir(s.mp3CacheDir); err == nil {
		for _, e := range entries {
			if e.IsDir() && strings.HasPrefix(e.Name(), "tmp-") {
				if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > 2*time.Hour {
					_ = os.RemoveAll(filepath.Join(s.mp3CacheDir, e.Name()))
				}
			}
		}
	}
	if s.mp3TmpDir == "" {
		return
	}
	if entries, err := os.ReadDir(s.mp3TmpDir); err == nil {
		for _, e := range entries {
			if e.IsDir() && strings.HasPrefix(e.Name(), "_MEI") {
				if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > 30*time.Minute {
					_ = os.RemoveAll(filepath.Join(s.mp3TmpDir, e.Name()))
				}
			}
		}
	}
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
	if err != nil || info.IsDir() || info.Size() < mp3MinFileBytes {
		return "", false
	}
	now := time.Now()
	_ = os.Chtimes(p, now, now)
	return p, true
}

// isExecutableFile reports whether p is a regular file we are allowed to execute.
func isExecutableFile(p string) bool {
	info, err := os.Stat(p)
	if err != nil || info.IsDir() {
		return false
	}
	if runtime.GOOS == "windows" {
		return true
	}
	return info.Mode().Perm()&0o111 != 0
}

// resolveTool locates a required external binary. An explicitly configured path
// (env key) must exist and be executable; otherwise we fall back to PATH.
func resolveTool(envKey, name string) (string, error) {
	if v := strings.TrimSpace(os.Getenv(envKey)); v != "" {
		if isExecutableFile(v) {
			return v, nil
		}
		return "", fmt.Errorf("%s is set to %q but that file is missing or not executable on the server", envKey, v)
	}
	for _, cand := range []string{name, name + ".exe"} {
		if p, err := exec.LookPath(cand); err == nil && isExecutableFile(p) {
			return p, nil
		}
	}
	return "", fmt.Errorf("%s is not installed on the server", name)
}

// findBinary returns the resolved tool path, or "" when unavailable.
func findBinary(envKey string, name string) string {
	p, err := resolveTool(envKey, name)
	if err != nil {
		return ""
	}
	return p
}

// mergeEnv replaces or appends key=value pairs in a copy of base.
func mergeEnv(base []string, kv ...string) []string {
	out := make([]string, 0, len(base)+len(kv))
	replace := map[string]bool{}
	for i := 0; i+1 < len(kv); i += 2 {
		replace[envKeyOf(kv[i])] = true
	}
	for _, e := range base {
		if replace[envKeyOf(e)] {
			continue
		}
		out = append(out, e)
	}
	return append(out, kv...)
}

func envKeyOf(kv string) string {
	if i := strings.IndexByte(kv, '='); i >= 0 {
		return strings.ToUpper(kv[:i])
	}
	return strings.ToUpper(kv)
}

// ytdlpEnv builds the environment for yt-dlp/ffmpeg child processes: CA trust
// for TLS, a writable scratch dir on the MP3 volume for PyInstaller extraction,
// and a persistent cache dir so player scripts survive between conversions.
func (s *Service) ytdlpEnv() []string {
	env := append([]string{}, os.Environ()...)
	kv := []string{"PYTHONUTF8=1", "PYTHONIOENCODING=utf-8"}
	kv = append(kv, caEnv()...)
	if s.mp3TmpDir != "" {
		_ = os.MkdirAll(s.mp3TmpDir, 0o755)
		kv = append(kv, "TMPDIR="+s.mp3TmpDir, "TEMP="+s.mp3TmpDir, "TMP="+s.mp3TmpDir)
	}
	if s.mp3CacheDir != "" {
		cacheDir := filepath.Join(s.mp3CacheDir, "cache")
		_ = os.MkdirAll(cacheDir, 0o755)
		kv = append(kv, "XDG_CACHE_HOME="+cacheDir)
	}
	return mergeEnv(env, kv...)
}

func qjsArgs() []string {
	p := strings.TrimSpace(os.Getenv("QJS_PATH"))
	if p == "" || !isExecutableFile(p) {
		p = findBinary("", "qjs")
	}
	if p == "" {
		return nil
	}
	return []string{"--js-runtimes", "quickjs:" + p}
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

// ytClientAttempts are the yt-dlp extraction strategies tried in order. Client
// names are valid for yt-dlp 2026.x; the first attempt uses yt-dlp's own
// defaults. When YouTube refuses anonymous server IPs with its bot check, the
// embedded/TV/mobile clients are sometimes still served; cookies fix the rest.
func ytClientAttempts() [][]string {
	return [][]string{
		{},
		{"--extractor-args", "youtube:player_client=web_embedded"},
		{"--extractor-args", "youtube:player_client=android_vr,tv_simply,web_embedded"},
		{"--extractor-args", "youtube:player_client=web_safari,mweb,ios", "--impersonate", "chrome"},
	}
}

func (s *Service) mp3Attempts() [][]string { return ytClientAttempts() }

func (s *Service) runMP3Job(videoID string, job *mp3Job) {
	defer func() {
		if r := recover(); r != nil {
			slog.Error("MP3 job panicked", "video", videoID, "panic", r)
			s.failMP3Job(videoID, job, errors.New("MP3 conversion failed unexpectedly on the server."))
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), mp3JobTimeout)
	defer cancel()

	select {
	case s.mp3Sem <- struct{}{}:
		defer func() { <-s.mp3Sem }()
	case <-ctx.Done():
		s.failMP3Job(videoID, job, errors.New("MP3 conversion timed out in queue."))
		return
	}

	s.mp3Mu.Lock()
	job.state = "converting"
	s.mp3Mu.Unlock()

	ffmpegPath, err := resolveTool("FFMPEG_PATH", "ffmpeg")
	if err != nil {
		s.failMP3Job(videoID, job, fmt.Errorf("MP3 converter is not available on the server: %v", err))
		return
	}
	ytPath, err := resolveTool("YT_DLP_PATH", "yt-dlp")
	if err != nil {
		s.failMP3Job(videoID, job, fmt.Errorf("YouTube downloader is not available on the server: %v", err))
		return
	}

	tmpRoot, err := os.MkdirTemp(s.mp3CacheDir, "tmp-"+videoID+"-")
	if err != nil {
		s.failMP3Job(videoID, job, fmt.Errorf("could not create a conversion workspace (check disk space): %v", err))
		return
	}
	defer os.RemoveAll(tmpRoot)

	var lastErr error
	var meta ytMeta
	for i, extra := range s.mp3Attempts() {
		if ctx.Err() != nil {
			break
		}
		attemptDir := filepath.Join(tmpRoot, "a"+strconv.Itoa(i))
		_ = os.MkdirAll(attemptDir, 0o755)
		timeout := mp3RetryBudget
		if i == 0 {
			timeout = mp3AttemptBudget
		}
		p, m, err := s.convertMP3Once(ctx, ytPath, ffmpegPath, attemptDir, videoID, timeout, extra...)
		if err == nil && p != "" {
			if m.Title != "" || m.Duration > 0 {
				meta = m
			}
			outPath := mp3CacheFile(s.mp3CacheDir, videoID)
			if instErr := installMP3File(p, outPath); instErr != nil {
				lastErr = instErr
				slog.Warn("MP3 install failed", "video", videoID, "error", instErr)
				continue
			}
			s.cleanupMP3Cache(outPath)
			info, _ := os.Stat(outPath)
			var sz int64
			if info != nil {
				sz = info.Size()
			}
			if meta.Duration <= 0 {
				if d := probeMP3Duration(ffmpegPath, outPath); d > 0 {
					meta.Duration = d
				}
			}
			slog.Info("MP3 ready", "video", videoID, "sizeBytes", sz, "attempt", i+1, "durationSeconds", meta.Duration, "title", meta.Title)
			s.finishMP3Job(job, outPath, sz, nil)
			s.onMP3Ready(videoID, meta)
			return
		}
		lastErr = err
		slog.Warn("yt-dlp MP3 attempt failed", "video", videoID, "attempt", i+1, "error", err)
	}

	// Optional Piped audio fallback (downloaded server-side and converted to MP3 by ffmpeg).
	if ctx.Err() == nil {
		if p, perr := s.convertPipedToMP3(ctx, ffmpegPath, tmpRoot, videoID); perr == nil && p != "" {
			outPath := mp3CacheFile(s.mp3CacheDir, videoID)
			if instErr := installMP3File(p, outPath); instErr == nil {
				s.cleanupMP3Cache(outPath)
				info, _ := os.Stat(outPath)
				var sz int64
				if info != nil {
					sz = info.Size()
				}
				if meta.Duration <= 0 {
					if d := probeMP3Duration(ffmpegPath, outPath); d > 0 {
						meta.Duration = d
					}
				}
				slog.Info("MP3 ready via Piped fallback", "video", videoID, "sizeBytes", sz)
				s.finishMP3Job(job, outPath, sz, nil)
				s.onMP3Ready(videoID, meta)
				return
			} else {
				slog.Warn("Piped MP3 install failed", "video", videoID, "error", instErr)
			}
		}
	}

	msg := "YouTube conversion failed. Try another track."
	if lastErr != nil && strings.TrimSpace(lastErr.Error()) != "" {
		msg = lastErr.Error()
	}
	if isYouTubeBotCheck(msg) {
		msg = withYouTubeBotCheckHint(msg)
	}
	s.failMP3Job(videoID, job, errors.New(msg))
}

// failMP3Job records the failure and pauses rooms whose current track could not
// be converted so the shared clock never drifts on a silent track.
func (s *Service) failMP3Job(videoID string, job *mp3Job, err error) {
	s.finishMP3Job(job, "", 0, err)
	s.onMP3Failed(videoID)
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

// onMP3Ready fills in real title/duration metadata for every queue entry that
// references this video and pushes fresh state to rooms where it is playing.
func (s *Service) onMP3Ready(videoID string, meta ytMeta) {
	if s.pool == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()

	title := sanitizeTitle(meta.Title)
	thumb := ""
	if strings.HasPrefix(meta.Thumbnail, "https://") {
		thumb = meta.Thumbnail
	}
	if _, err := s.pool.Exec(ctx, `
		UPDATE bot_items
		SET title = CASE
				WHEN $2 <> '' AND (title = '' OR title = 'YouTube · ' || $1 OR title = 'YouTube - ' || $1 OR title = $1)
				THEN $2 ELSE title END,
			duration_seconds = CASE WHEN duration_seconds = 0 AND $3 > 0 THEN $3 ELSE duration_seconds END,
			thumbnail_url = CASE WHEN thumbnail_url = '' AND $4 <> '' THEN $4 ELSE thumbnail_url END
		WHERE source_type = 'youtube' AND source_id = $1`,
		videoID, title, meta.Duration, thumb); err != nil {
		slog.Warn("update track metadata failed", "video", videoID, "error", err)
	}

	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT s.room_id::text
		FROM room_bot_state s JOIN bot_items i ON i.id = s.current_item_id
		WHERE i.source_type = 'youtube' AND i.source_id = $1`, videoID)
	if err != nil {
		return
	}
	var rooms []string
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			rooms = append(rooms, id)
		}
	}
	rows.Close()

	for _, roomID := range rooms {
		// If this room was paused because this exact video failed, resume now that it converted.
		if s.rdb != nil {
			if v, err := s.rdb.Get(ctx, pauseMarkerKey(roomID)).Result(); err == nil && v == videoID {
				_ = s.rdb.Del(ctx, pauseMarkerKey(roomID)).Err()
				if _, err := s.pool.Exec(ctx, `
					UPDATE room_bot_state
					SET is_playing = TRUE, position_ms = 0, started_at = NOW(), updated_at = NOW()
					WHERE room_id = $1 AND current_item_id IN (
						SELECT id FROM bot_items WHERE room_id = $1 AND source_type = 'youtube' AND source_id = $2
					)`, roomID, videoID); err == nil {
					slog.Info("auto-resumed room after successful conversion", "room", roomID, "video", videoID)
				}
			}
		}
		if s.bus != nil {
			_, _ = s.publish(ctx, roomID)
		}
	}
}

// onMP3Failed pauses any room that is currently "playing" this video and marks
// the room so a later successful retry resumes automatically.
func (s *Service) onMP3Failed(videoID string) {
	if s.pool == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT s.room_id::text
		FROM room_bot_state s JOIN bot_items i ON i.id = s.current_item_id
		WHERE s.is_playing = TRUE AND i.source_type = 'youtube' AND i.source_id = $1`, videoID)
	if err != nil {
		return
	}
	var rooms []string
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			rooms = append(rooms, id)
		}
	}
	rows.Close()
	for _, roomID := range rooms {
		_, err := s.pool.Exec(ctx, `
			UPDATE room_bot_state
			SET is_playing = FALSE,
				position_ms = position_ms + CASE WHEN started_at IS NOT NULL
					THEN GREATEST(0, CAST(EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000 AS BIGINT)) ELSE 0 END,
				started_at = NULL, updated_at = NOW()
			WHERE room_id = $1 AND is_playing = TRUE`, roomID)
		if err != nil {
			continue
		}
		if s.rdb != nil {
			_ = s.rdb.Set(ctx, pauseMarkerKey(roomID), videoID, time.Hour).Err()
		}
		slog.Warn("paused room: current track failed to convert", "room", roomID, "video", videoID)
		if s.bus != nil {
			_, _ = s.publish(ctx, roomID)
		}
	}
}

var ansiEscapeRe = regexp.MustCompile(`\x1b\[[0-9;]*[A-Za-z]`)

// stripExecWrapper removes the `yt-dlp: exit status N (` prefix and trailing `)`
// that exec errors are wrapped in when an error string is re-parsed.
func stripExecWrapper(s string) string {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "yt-dlp: exit status ") || strings.HasPrefix(s, "yt-dlp: signal: ") {
		if i := strings.Index(s, " ("); i > 0 {
			s = s[i+2:]
		}
	}
	s = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), ")"))
	return s
}

// summarizeYTDLPError turns raw yt-dlp/ffmpeg stderr into a short, readable
// reason. It never returns an empty or generic placeholder when real output
// exists — the previous implementation dropped the message whenever stderr
// ended with a newline, which hid every production failure.
func summarizeYTDLPError(stderrText string, runErr error) string {
	clean := strings.TrimSpace(ansiEscapeRe.ReplaceAllString(stderrText, ""))
	lines := strings.Split(clean, "\n")
	chosen := ""
	for _, raw := range lines {
		ln := strings.TrimSpace(raw)
		if ln == "" {
			continue
		}
		lower := strings.ToLower(ln)
		if idx := strings.LastIndex(ln, "ERROR: "); idx >= 0 {
			if d := strings.TrimSpace(ln[idx+len("ERROR: "):]); d != "" {
				chosen = d
			}
		} else if idx := strings.LastIndex(lower, "error: "); idx >= 0 {
			if d := strings.TrimSpace(ln[idx+len("error: "):]); d != "" {
				chosen = d
			}
		}
	}
	if chosen == "" {
		for i := len(lines) - 1; i >= 0; i-- {
			ln := strings.TrimSpace(lines[i])
			if ln == "" || ln == ")" || ln == "(" || strings.HasPrefix(ln, "Usage:") {
				continue
			}
			cand := stripExecWrapper(ln)
			if cand == "" {
				cand = ln
			}
			chosen = cand
			break
		}
	}
	chosen = strings.TrimSpace(strings.TrimPrefix(chosen, "yt-dlp: "))
	if chosen == "" && runErr != nil {
		if errors.Is(runErr, context.DeadlineExceeded) {
			return "YouTube took too long to respond. Try again."
		}
		chosen = runErr.Error()
	}
	chosen = strings.Join(strings.Fields(chosen), " ")
	if r := []rune(chosen); len(r) > 280 {
		chosen = string(r[:280]) + "…"
	}
	if chosen == "" {
		return "YouTube conversion failed. Try another track."
	}
	return chosen
}

// isYouTubeBotCheck reports whether yt-dlp was refused by YouTube's sign-in /
// bot gate (typical for anonymous requests from data-center IPs).
func isYouTubeBotCheck(s string) bool {
	l := strings.ToLower(s)
	return strings.Contains(l, "confirm you're not a bot") ||
		strings.Contains(l, "confirm you\u2019re not a bot") ||
		strings.Contains(l, "sign in to confirm")
}

// withYouTubeBotCheckHint appends an actionable fix to the raw yt-dlp error.
func withYouTubeBotCheckHint(msg string) string {
	const hint = " YouTube is blocking this server's IP. Set a proxy in Settings → Superuser → Music playback, then retry."
	if strings.Contains(msg, "Settings → Superuser") {
		return msg
	}
	msg = strings.TrimSpace(msg)
	if r := []rune(msg); len(r) > 400 {
		msg = string(r[:400]) + "…"
	}
	return msg + hint
}

// cleanYTDLPError keeps compatibility with older call sites/tests.
func cleanYTDLPError(err error) string {
	if err == nil {
		return "Could not convert this track to MP3."
	}
	return summarizeYTDLPError(err.Error(), nil)
}

// mp3YTDLPArgs builds the full argument list for MP3 conversion. Kept separate from
// process execution so flag compatibility tests can verify every flag against the
// real installed yt-dlp binary without downloading a video.
func (s *Service) mp3YTDLPArgs(attemptDir, videoID, ffmpegPath string, extra ...string) []string {
	args := []string{
		"--no-warnings", "--force-ipv4", "--socket-timeout", "15",
		"--no-playlist", "--ignore-config",
		"--retries", "3", "--extractor-retries", "3", "--fragment-retries", "3",
	}
	args = append(args, qjsArgs()...)
	args = append(args, "-f", "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio[acodec!=none]/bestaudio/best")
	args = append(args, extra...)
	args = append(args, s.cookiesArgs()...)
	args = append(args, s.proxyArgs()...)
	args = append(args, extraYTDLPArgs()...)
	// --no-simulate + --print: emit one metadata line while still downloading and
	// converting. Title/thumbnail are JSON-encoded so any characters are safe.
	args = append(args, "--no-simulate", "--print", mp3MetaPrefix+"%(id)s\x1f%(title)j\x1f%(duration)s\x1f%(thumbnail)j")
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
// never fail the whole conversion or waste all attempt strategies. It reports false
// when the named flag is not actually present in args (prevents pointless retries).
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
	removed := false
	for i := 0; i < len(args); i++ {
		if args[i] == flag {
			removed = true
			// Drop value token too if this option takes a following value (not another --flag).
			if i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") && optionTakesValue(flag) {
				i++
			}
			continue
		}
		out = append(out, args[i])
	}
	if !removed {
		return args, "", false
	}
	return out, flag, true
}

func optionTakesValue(flag string) bool {
	switch flag {
	case "--js-runtimes", "--impersonate", "--extractor-args", "--extractor-retries", "--retries", "--fragment-retries",
		"--ffmpeg-location", "--audio-format", "--audio-quality", "--socket-timeout", "--cookies",
		"--sleep-requests", "--ca-certificates", "--print", "--format", "--output", "--user-agent", "--proxy":
		return true
	}
	return false
}

// parseYTDLPMeta extracts the metadata line printed by --print.
func parseYTDLPMeta(stdout string) ytMeta {
	var meta ytMeta
	for _, raw := range strings.Split(stdout, "\n") {
		line := strings.TrimSpace(raw)
		if !strings.HasPrefix(line, strings.TrimSpace(mp3MetaPrefix)) {
			continue
		}
		parts := strings.Split(strings.TrimPrefix(line, strings.TrimSpace(mp3MetaPrefix)), "\x1f")
		if len(parts) < 4 {
			continue
		}
		var title, thumb string
		if json.Unmarshal([]byte(parts[1]), &title) != nil {
			title = strings.Trim(parts[1], "\"")
		}
		if json.Unmarshal([]byte(parts[3]), &thumb) != nil {
			thumb = strings.Trim(parts[3], "\"")
		}
		dur, _ := strconv.ParseFloat(parts[2], 64)
		meta.Title = sanitizeTitle(title)
		meta.Duration = int(dur + 0.5)
		if strings.HasPrefix(thumb, "https://") {
			meta.Thumbnail = thumb
		}
	}
	return meta
}

// findConvertedMP3 looks for a finished MP3 in the attempt directory.
func findConvertedMP3(dir string) (string, int64) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", 0
	}
	var best string
	var bestSize int64
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := strings.ToLower(e.Name())
		if !strings.HasSuffix(name, ".mp3") || strings.Contains(name, ".part") {
			continue
		}
		full := filepath.Join(dir, e.Name())
		info, err := os.Stat(full)
		if err != nil || info.Size() < mp3MinFileBytes {
			continue
		}
		if best == "" || info.Size() > bestSize {
			best, bestSize = full, info.Size()
		}
	}
	return best, bestSize
}

// isValidMP3 checks that a converted file actually looks like MP3 audio (ID3 tag
// or MPEG frame sync) instead of an HTML error page saved with an .mp3 suffix.
func isValidMP3(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() < mp3MinFileBytes {
		return false
	}
	head := make([]byte, 3)
	if _, err := io.ReadFull(f, head); err != nil {
		return false
	}
	if string(head) == "ID3" {
		return true
	}
	return head[0] == 0xFF && head[1]&0xE0 == 0xE0
}

// installMP3File atomically replaces dst with src via a temp file + rename so
// concurrent <audio> readers never observe a missing or half-written file.
func installMP3File(src, dst string) error {
	if !isValidMP3(src) {
		return errors.New("converted file is not a valid MP3")
	}
	dir := filepath.Dir(dst)
	tmp, err := os.CreateTemp(dir, ".mp3-install-*")
	if err != nil {
		return fmt.Errorf("could not write MP3 cache: %w", err)
	}
	tmpName := tmp.Name()
	in, err := os.Open(src)
	if err != nil {
		tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	_, cpErr := io.Copy(tmp, in)
	_ = in.Close()
	closeErr := tmp.Close()
	if cpErr != nil || closeErr != nil {
		_ = os.Remove(tmpName)
		if cpErr != nil {
			return cpErr
		}
		return closeErr
	}
	_ = os.Chmod(tmpName, 0o644)
	if err := os.Rename(tmpName, dst); err != nil {
		// Windows cannot rename over an existing file; remove then rename.
		_ = os.Remove(dst)
		if err2 := os.Rename(tmpName, dst); err2 != nil {
			_ = os.Remove(tmpName)
			return err2
		}
	}
	return nil
}

var ffDurationRe = regexp.MustCompile(`Duration:\s*(\d+):(\d+):(\d+)(?:\.\d+)?`)

// probeMP3Duration reads the real track length from the MP3 header using ffmpeg.
// Used when yt-dlp metadata is unavailable (e.g. Piped fallback) so seek bars
// and server-side auto-advance always know the duration.
func probeMP3Duration(ffmpegPath, path string) int {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpegPath, "-hide_banner", "-i", path)
	out, _ := cmd.CombinedOutput()
	m := ffDurationRe.FindSubmatch(out)
	if m == nil {
		return 0
	}
	h, _ := strconv.Atoi(string(m[1]))
	mi, _ := strconv.Atoi(string(m[2]))
	sec, _ := strconv.Atoi(string(m[3]))
	total := h*3600 + mi*60 + sec
	if total < 0 {
		return 0
	}
	return total
}

func (s *Service) convertMP3Once(parent context.Context, ytPath, ffmpegPath, attemptDir, videoID string, timeout time.Duration, extra ...string) (string, ytMeta, error) {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()

	args := s.mp3YTDLPArgs(attemptDir, videoID, ffmpegPath, extra...)
	var lastErr error
	for tries := 0; tries < 4; tries++ {
		cmd := exec.CommandContext(ctx, ytPath, args...)
		cmd.Env = s.ytdlpEnv()
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		runErr := cmd.Run()

		if p, _ := findConvertedMP3(attemptDir); p != "" {
			// yt-dlp can emit a valid MP3 and still exit non-zero on non-fatal
			// secondary warnings; the produced file is what matters.
			return p, parseYTDLPMeta(stdout.String()), nil
		}
		if runErr == nil {
			lastErr = errors.New("yt-dlp finished without producing an MP3 file")
			break
		}
		if nextArgs, badFlag, ok := stripUnsupportedFlag(args, stderr.String()); ok {
			slog.Warn("stripping unsupported yt-dlp flag and retrying", "flag", badFlag)
			args = nextArgs
			continue
		}
		if ctx.Err() != nil {
			detail := summarizeYTDLPError(stderr.String(), nil)
			if detail == "YouTube conversion failed. Try another track." || detail == "" {
				detail = fmt.Sprintf("YouTube took too long to respond (timed out after %s)", timeout)
			}
			lastErr = errors.New(detail)
			break
		}
		raw := stderr.String()
		if len(raw) > 4000 {
			raw = raw[len(raw)-4000:]
		}
		slog.Warn("yt-dlp stderr", "video", videoID, "runError", runErr.Error(), "stderr", raw)
		lastErr = errors.New(summarizeYTDLPError(stderr.String(), runErr))
		break
	}
	if lastErr == nil {
		lastErr = errors.New("YouTube conversion failed. Try another track.")
	}
	return "", ytMeta{}, lastErr
}

func (s *Service) convertPipedToMP3(ctx context.Context, ffmpegPath, tmpRoot, videoID string) (string, error) {
	ra, err := s.pipedAudioFallback(ctx, videoID)
	if err != nil || ra == nil || ra.URL == "" {
		return "", errors.New("no piped audio")
	}
	dir := filepath.Join(tmpRoot, "piped")
	_ = os.MkdirAll(dir, 0o755)
	out := filepath.Join(dir, "track.mp3")
	cctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(cctx, ffmpegPath, "-hide_banner", "-loglevel", "error", "-y",
		"-user_agent", "Mozilla/5.0", "-i", ra.URL, "-vn", "-codec:a", "libmp3lame", "-b:a", s.mp3Bitrate(), out)
	cmd.Env = s.ytdlpEnv()
	if b, err := cmd.CombinedOutput(); err != nil {
		return "", fmt.Errorf("ffmpeg piped conversion failed: %s", summarizeYTDLPError(string(b), err))
	}
	if info, err := os.Stat(out); err == nil && info.Size() >= mp3MinFileBytes {
		return out, nil
	}
	return "", errors.New("piped MP3 missing")
}

// pickRandomIndex returns a random index in [0, n). Isolated for testability.
func pickRandomIndex(n int) int {
	if n <= 1 {
		return 0
	}
	return rand.New(rand.NewSource(time.Now().UnixNano())).Intn(n)
}
