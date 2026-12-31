package bot

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"nebula/server/internal/platform/apperror"
)

// resolvedAudio holds an upstream audio-only stream URL plus the User-Agent
// yt-dlp used to obtain it. Stored as JSON in Redis (short TTL).
type resolvedAudio struct {
	URL       string `json:"url"`
	UserAgent string `json:"ua"`
}

type audioCacheEntry struct {
	resolvedAudio
	ExpiresAt int64 `json:"expiresAt"`
}

const audioResolveCacheTTL = 45 * time.Minute

func (s *Service) SetStreamSecret(secret string) {
	s.streamSecret = strings.TrimSpace(secret)
}

func (s *Service) signStreamTicket(roomID, itemID string, exp int64) string {
	secret := s.streamSecret
	if secret == "" {
		secret = "nebula-audio-stream-local"
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = fmt.Fprintf(mac, "nebula-audio:%s:%s:%d", roomID, itemID, exp)
	return hex.EncodeToString(mac.Sum(nil))[:40]
}

func (s *Service) verifyStreamTicket(roomID, itemID string, exp int64, sig string) bool {
	if exp < time.Now().Unix() || itemID == "" || sig == "" {
		return false
	}
	want := s.signStreamTicket(roomID, itemID, exp)
	return hmac.Equal([]byte(want), []byte(strings.ToLower(strings.TrimSpace(sig))))
}

// StreamProxyPath returns the signed same-server stream URL for a room track.
// The client <audio> element fetches audio bytes from our API instead of
// googlevideo.com directly: googlevideo URLs are bound to the resolver's public
// IP, so client browsers fetching them directly get HTTP 403.
func (s *Service) StreamProxyPath(roomID, itemID string) string {
	exp := time.Now().Add(6 * time.Hour).Unix()
	sig := s.signStreamTicket(roomID, itemID, exp)
	return fmt.Sprintf("/api/v1/rooms/%s/bot/audio-stream?itemId=%s&exp=%d&sig=%s", roomID, url.PathEscape(itemID), exp, sig)
}

func audioCacheKey(videoID string) string { return "nebula:ytaudio:v2:" + videoID }

func (s *Service) readAudioCache(ctx context.Context, videoID string) *resolvedAudio {
	if s.rdb == nil {
		return nil
	}
	raw, err := s.rdb.Get(ctx, audioCacheKey(videoID)).Bytes()
	if err != nil || len(raw) == 0 {
		return nil
	}
	var ent audioCacheEntry
	if json.Unmarshal(raw, &ent) != nil || ent.URL == "" || ent.ExpiresAt < time.Now().Unix() {
		return nil
	}
	return &ent.resolvedAudio
}

func (s *Service) writeAudioCache(ctx context.Context, videoID string, ra *resolvedAudio) {
	if s.rdb == nil || ra == nil || ra.URL == "" {
		return
	}
	ent := audioCacheEntry{resolvedAudio: *ra, ExpiresAt: time.Now().Add(audioResolveCacheTTL).Unix()}
	if b, err := json.Marshal(ent); err == nil {
		_ = s.rdb.Set(ctx, audioCacheKey(videoID), b, audioResolveCacheTTL).Err()
	}
}

func (s *Service) clearAudioCache(ctx context.Context, videoID string) {
	if s.rdb != nil {
		_ = s.rdb.Del(ctx, audioCacheKey(videoID)).Err()
	}
}

// extraYTDLPArgs lets operators pass cookies, PO tokens or extractor overrides
// without rebuilding the binary (env YT_DLP_EXTRA_ARGS, space separated).
func extraYTDLPArgs() []string {
	raw := strings.TrimSpace(os.Getenv("YT_DLP_EXTRA_ARGS"))
	if raw == "" {
		return nil
	}
	var out []string
	var cur strings.Builder
	inQuote := false
	for _, r := range raw {
		switch {
		case r == '"':
			inQuote = !inQuote
		case (r == ' ' || r == '\t') && !inQuote:
			if cur.Len() > 0 {
				out = append(out, cur.String())
				cur.Reset()
			}
		default:
			cur.WriteRune(r)
		}
	}
	if cur.Len() > 0 {
		out = append(out, cur.String())
	}
	return out
}

func parseResolvedOutput(out []byte) (*resolvedAudio, error) {
	// Preferred: yt-dlp --dump-json JSON objects (one per line).
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "{") {
			continue
		}
		var obj struct {
			URL         string            `json:"url"`
			HTTPHeaders map[string]string `json:"http_headers"`
		}
		if json.Unmarshal([]byte(line), &obj) == nil && (strings.HasPrefix(obj.URL, "https://") || strings.HasPrefix(obj.URL, "http://")) {
			ua := obj.HTTPHeaders["User-Agent"]
			if ua == "" {
				ua = obj.HTTPHeaders["user-agent"]
			}
			return &resolvedAudio{URL: obj.URL, UserAgent: ua}, nil
		}
	}
	// Fallback: bare URL lines (e.g. -g stubs).
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "https://") || strings.HasPrefix(line, "http://") {
			return &resolvedAudio{URL: line}, nil
		}
	}
	return nil, errors.New("no stream URL returned by yt-dlp")
}

func (s *Service) ytdlpAudioAttempt(ctx context.Context, videoID string, timeout time.Duration, extra ...string) (*resolvedAudio, error) {
	args := []string{
		"-f", "bestaudio[ext=webm][acodec!=none]/bestaudio[ext=m4a]/bestaudio/best",
		"--no-playlist",
		"--dump-json",
	}
	args = append(args, qjsArgs()...)
	args = append(args, extra...)
	args = append(args, extraYTDLPArgs()...)
	args = append(args, "https://www.youtube.com/watch?v="+videoID)
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	out, err := s.runYTDLP(runCtx, timeout, args...)
	if ra, perr := parseResolvedOutput(out); perr == nil && ra != nil && ra.URL != "" {
		// yt-dlp can emit a valid stream JSON and still exit non-zero on non-fatal
		// secondary format warnings; salvage the resolved audio URL.
		return ra, nil
	}
	if err != nil {
		return nil, err
	}
	return nil, errors.New("yt-dlp exited without an audio stream URL")
}

func (s *Service) resolveYouTubeAudio(ctx context.Context, videoID string, force bool) (*resolvedAudio, error) {
	if !force {
		if cached := s.readAudioCache(ctx, videoID); cached != nil {
			return cached, nil
		}
	}
	if s.rdb != nil && force {
		s.clearAudioCache(ctx, videoID)
	}

	v, err, _ := s.audioResolveGroup.Do(videoID, func() (any, error) {
		// Another goroutine may have populated cache while we waited for singleflight.
		if !force {
			if cached := s.readAudioCache(ctx, videoID); cached != nil {
				return cached, nil
			}
		}
		attempts := [][]string{
			// 1. Standard yt-dlp clients + QuickJS n-challenge solver.
			{},
			// 2. Safari/TV/embedded clients + Chrome TLS impersonation.
			{"--extractor-args", "youtube:player_client=web_safari,tv,web_embedded", "--impersonate", "chrome"},
			// 3. Mobile clients + impersonation.
			{"--extractor-args", "youtube:player_client=android_vr,ios,mweb", "--impersonate", "chrome"},
			// 4. Embedded clients without impersonation.
			{"--extractor-args", "youtube:player_client=web_embedded,web_safari,tv_simply"},
		}
		var lastErr error
		for i, extra := range attempts {
			if ctx.Err() != nil {
				return (*resolvedAudio)(nil), ctx.Err()
			}
			budget := 16 * time.Second
			if i == 0 {
				budget = 18 * time.Second
			}
			ra, err := s.ytdlpAudioAttempt(ctx, videoID, budget, extra...)
			if err == nil && ra != nil && ra.URL != "" {
				s.writeAudioCache(context.Background(), videoID, ra)
				return ra, nil
			}
			lastErr = err
			slog.Warn("yt-dlp audio attempt failed", "video", videoID, "attempt", i+1, "error", err)
		}
		// Optional external Piped API fallback (operator-configured comma-separated list).
		if ra, err := s.pipedAudioFallback(ctx, videoID); err == nil && ra != nil {
			s.writeAudioCache(context.Background(), videoID, ra)
			return ra, nil
		}
		if lastErr == nil {
			lastErr = errors.New("all audio resolvers failed")
		}
		return (*resolvedAudio)(nil), lastErr
	})
	if err != nil {
		return nil, err
	}
	return v.(*resolvedAudio), nil
}

// pipedAudioFallback tries optional Piped-compatible API URLs from env.
func (s *Service) pipedAudioFallback(ctx context.Context, videoID string) (*resolvedAudio, error) {
	raw := strings.TrimSpace(os.Getenv("PIPED_API_URLS"))
	if raw == "" {
		return nil, errors.New("no piped endpoints configured")
	}
	for _, base := range strings.Split(raw, ",") {
		base = strings.TrimRight(strings.TrimSpace(base), "/")
		if base == "" {
			continue
		}
		cctx, cancel := context.WithTimeout(ctx, 6*time.Second)
		req, err := http.NewRequestWithContext(cctx, http.MethodGet, base+"/streams/"+url.PathEscape(videoID), nil)
		if err != nil {
			cancel()
			continue
		}
		resp, err := s.http.Do(req)
		if err != nil {
			cancel()
			continue
		}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		cancel()
		if resp.StatusCode != http.StatusOK {
			continue
		}
		var parsed struct {
			AudioStreams []struct {
				URL       string `json:"url"`
				MimeType  string `json:"mimeType"`
				Bandwidth int    `json:"bandwidth"`
			} `json:"audioStreams"`
		}
		if json.Unmarshal(body, &parsed) != nil || len(parsed.AudioStreams) == 0 {
			continue
		}
		best := parsed.AudioStreams[0]
		for _, st := range parsed.AudioStreams {
			if strings.HasPrefix(st.MimeType, "audio/") && st.Bandwidth > best.Bandwidth {
				best = st
			}
		}
		if best.URL != "" {
			return &resolvedAudio{URL: best.URL}, nil
		}
	}
	return nil, errors.New("piped fallback failed")
}

// streamHTTPClient streams bytes without an overall request timeout so long tracks
// never get cut off, while bounding connection and header latencies.
func (s *Service) streamHTTPClient() *http.Client {
	s.streamClientOnce.Do(func() {
		d := &net.Dialer{Timeout: 8 * time.Second}
		tr := &http.Transport{
			Proxy: http.ProxyFromEnvironment,
			DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
				return d.DialContext(ctx, "tcp4", addr)
			},
			TLSHandshakeTimeout:   10 * time.Second,
			ResponseHeaderTimeout: 15 * time.Second,
			MaxIdleConns:          32,
			MaxIdleConnsPerHost:   8,
			IdleConnTimeout:       90 * time.Second,
			DisableCompression:    true,
		}
		s.streamClient = &http.Client{Transport: tr, Timeout: 0}
	})
	return s.streamClient
}

// StreamAudio serves signed MP3 audio bytes to <audio> elements. YouTube tracks
// are converted to MP3 on the server (yt-dlp + FFmpeg) and served from local disk
// cache with HTTP Range support. Validates HMAC ticket (no JWT header needed).
func (h *Handler) StreamAudio(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin")
	origin := r.Header.Get("Origin")
	if origin != "" {
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Add("Vary", "Origin")
	} else {
		w.Header().Set("Access-Control-Allow-Origin", "*")
	}

	roomID := chi.URLParam(r, "id")
	itemID := r.URL.Query().Get("itemId")
	exp, err := strconv.ParseInt(r.URL.Query().Get("exp"), 10, 64)
	if err != nil || !h.svc.verifyStreamTicket(roomID, itemID, exp, r.URL.Query().Get("sig")) {
		apperror.WriteError(w, r, apperror.ErrForbidden("Invalid or expired audio stream ticket."))
		return
	}

	var sourceType, sourceID, title string
	err = h.svc.pool.QueryRow(r.Context(), `SELECT source_type, source_id, title FROM bot_items WHERE id=$1 AND room_id=$2`, itemID, roomID).Scan(&sourceType, &sourceID, &title)
	if errors.Is(err, pgx.ErrNoRows) {
		st, stErr := h.svc.GetState(r.Context(), roomID)
		if stErr == nil && st.CurrentItem != nil && st.CurrentItem.ID == itemID {
			sourceType, sourceID, title = st.CurrentItem.SourceType, st.CurrentItem.SourceID, st.CurrentItem.Title
		} else {
			apperror.WriteError(w, r, apperror.ErrNotFound("Track"))
			return
		}
	} else if err != nil {
		apperror.WriteError(w, r, err)
		return
	}

	if sourceType != "youtube" {
		http.Redirect(w, r, sourceID, http.StatusFound)
		return
	}
	videoID := strings.TrimSpace(sourceID)
	if !ytIDRe.MatchString(videoID) {
		apperror.WriteError(w, r, apperror.ErrValidation("Invalid track source."))
		return
	}

	force := r.URL.Query().Get("refresh") == "1"
	// Conversion runs detached from this HTTP request so an impatient tab refreshing
	// never aborts the shared conversion for everyone else in the room. Wait at most
	// three minutes here; clients normally poll /mp3-status and only request the
	// stream once the file is ready, so this is effectively instant.
	waitCtx, cancelWait := context.WithTimeout(r.Context(), 3*time.Minute)
	defer cancelWait()
	mp3Path, err := h.svc.waitMP3(waitCtx, videoID, force)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		if errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "5")
			apperror.WriteError(w, r, apperror.New(http.StatusServiceUnavailable, "MP3_NOT_READY", "This track is still converting. Try again in a moment."))
			return
		}
		slog.Warn("MP3 stream unavailable", "room", roomID, "video", videoID, "error", err)
		apperror.WriteError(w, r, apperror.New(http.StatusBadGateway, "MP3_CONVERT_FAILED", err.Error()))
		return
	}

	f, err := os.Open(mp3Path)
	if err != nil {
		apperror.WriteError(w, r, apperror.ErrNotFound("Converted MP3 file"))
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		apperror.WriteError(w, r, apperror.ErrInternal())
		return
	}

	w.Header().Set("Content-Type", "audio/mpeg")
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	if r.URL.Query().Get("download") == "1" {
		fname := sanitizeFileName(title)
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.mp3"`, fname))
	}
	// http.ServeContent handles Range (206 Partial Content), Content-Length and seeks
	// directly from the local MP3 file on disk.
	http.ServeContent(w, r, videoID+".mp3", info.ModTime(), f)
}

func sanitizeFileName(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "nebula-track"
	}
	var b strings.Builder
	for _, r := range s {
		switch {
		case r == '/' || r == '\\' || r == '"' || r == ':' || r == '*' || r == '?' || r < 32:
			b.WriteByte(' ')
		default:
			b.WriteRune(r)
		}
	}
	out := strings.TrimSpace(b.String())
	runes := []rune(out)
	if len(runes) > 120 {
		out = string(runes[:120])
	}
	if out == "" {
		return "nebula-track"
	}
	return out
}
