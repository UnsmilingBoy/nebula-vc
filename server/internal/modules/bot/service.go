package bot

import (
	"context"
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
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/realtime"
)

const mediaControlChannel = "nebula:bot:control"

type Item struct {
	ID              string `json:"id"`
	RoomID          string `json:"roomId"`
	SourceType      string `json:"sourceType"` // youtube | media
	SourceID        string `json:"sourceId"`
	Title           string `json:"title"`
	ThumbnailURL    string `json:"thumbnailUrl"`
	DurationSeconds int    `json:"durationSeconds"`
	Kind            string `json:"kind"` // audio | video
	AddedBy         string `json:"addedBy"`
	AddedByName     string `json:"addedByName"`
	Position        int64  `json:"position"`
}

type State struct {
	RoomID      string `json:"roomId"`
	CurrentItem *Item  `json:"currentItem"`
	IsPlaying   bool   `json:"isPlaying"`
	PositionMs  int64  `json:"positionMs"` // live, drift-corrected position
	Queue       []Item `json:"queue"`
	SkipVotes   int    `json:"skipVotes"`
	SkipNeeded  int    `json:"skipNeeded"`
	UpdatedAt   int64  `json:"updatedAt"`
}

type Service struct {
	pool     *pgxpool.Pool
	rdb      *redis.Client
	presence *realtime.PresenceStore
	bus      *realtime.Bus
	http     *http.Client
	ytAPIKey string
	ytSem    chan struct{}
}

func NewService(pool *pgxpool.Pool, rdb *redis.Client, presence *realtime.PresenceStore, bus *realtime.Bus, ytAPIKey string) *Service {
	return &Service{pool: pool, rdb: rdb, presence: presence, bus: bus, ytAPIKey: ytAPIKey, ytSem: make(chan struct{}, 2), http: newIPv4HTTPClient(12 * time.Second)}
}

func (s *Service) SetBus(bus *realtime.Bus) { s.bus = bus }

var ytIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)

// ExtractYouTubeID recognizes standard YouTube URLs and bare 11-character IDs.
func ExtractYouTubeID(raw string) string {
	s := strings.TrimSpace(raw)
	if ytIDRe.MatchString(s) {
		return s
	}
	u, err := url.Parse(s)
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if host == "youtu.be" || host == "www.youtu.be" {
		id := strings.Trim(strings.Split(strings.TrimPrefix(u.Path, "/"), "/")[0], " ")
		if ytIDRe.MatchString(id) {
			return id
		}
	}
	if strings.Contains(host, "youtube.com") || strings.Contains(host, "youtube-nocookie.com") {
		if v := u.Query().Get("v"); ytIDRe.MatchString(v) {
			return v
		}
		parts := strings.Split(strings.Trim(u.Path, "/"), "/")
		if len(parts) >= 2 && (parts[0] == "shorts" || parts[0] == "embed" || parts[0] == "live") && ytIDRe.MatchString(parts[1]) {
			return parts[1]
		}
	}
	return ""
}

const itemCols = `id, room_id, source_type, source_id, title, thumbnail_url, duration_seconds, kind, COALESCE(added_by::text,''), added_by_name, position`

func scanItem(row interface{ Scan(...any) error }) (Item, error) {
	var it Item
	err := row.Scan(&it.ID, &it.RoomID, &it.SourceType, &it.SourceID, &it.Title, &it.ThumbnailURL, &it.DurationSeconds, &it.Kind, &it.AddedBy, &it.AddedByName, &it.Position)
	return it, err
}

func (s *Service) GetState(ctx context.Context, roomID string) (State, error) {
	st := State{RoomID: roomID, Queue: []Item{}, UpdatedAt: time.Now().UnixMilli()}
	var currentID *string
	var isPlaying bool
	var posMs int64
	var startedAt *time.Time
	err := s.pool.QueryRow(ctx, `SELECT current_item_id::text, is_playing, position_ms, started_at FROM room_bot_state WHERE room_id=$1`, roomID).Scan(&currentID, &isPlaying, &posMs, &startedAt)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return State{}, err
	}
	if startedAt != nil && isPlaying {
		posMs += time.Since(*startedAt).Milliseconds()
	}
	st.IsPlaying = isPlaying
	st.PositionMs = posMs
	if currentID != nil {
		it, err := scanItem(s.pool.QueryRow(ctx, `SELECT `+itemCols+` FROM bot_items WHERE id=$1`, *currentID))
		if err == nil {
			st.CurrentItem = &it
		} else {
			st.IsPlaying = false
		}
	}
	rows, err := s.pool.Query(ctx, `SELECT `+itemCols+` FROM bot_items WHERE room_id=$1 ORDER BY position ASC LIMIT 100`, roomID)
	if err != nil {
		return State{}, err
	}
	defer rows.Close()
	for rows.Next() {
		it, err := scanItem(rows)
		if err != nil {
			return State{}, err
		}
		if st.CurrentItem == nil || it.ID != st.CurrentItem.ID {
			st.Queue = append(st.Queue, it)
		}
	}
	votes, _ := s.rdb.SCard(ctx, votesKey(roomID)).Result()
	listeners, _ := s.presence.List(ctx, roomID)
	st.SkipVotes = int(votes)
	st.SkipNeeded = majority(len(listeners))
	return st, nil
}

func majority(listeners int) int {
	if listeners < 1 {
		return 1
	}
	return (listeners / 2) + 1
}

func votesKey(roomID string) string { return "nebula:bot:votes:" + roomID }

func (s *Service) publish(ctx context.Context, roomID string) (State, error) {
	st, err := s.GetState(ctx, roomID)
	if err != nil {
		return State{}, err
	}
	if s.bus != nil {
		s.bus.PublishRoom(ctx, roomID, "bot.updated", st)
	}
	// Send compact sync signal to the media worker (bots publish into the parent planet's SFU room).
	var parentID string
	_ = s.pool.QueryRow(ctx, `SELECT COALESCE(parent_id, id)::text FROM rooms WHERE id=$1`, roomID).Scan(&parentID)
	lkRoom := "nebula_room_" + strings.ReplaceAll(parentID, "-", "")
	signal := map[string]any{"roomId": roomID, "zoneId": roomID, "livekitRoom": lkRoom, "ts": time.Now().UnixMilli()}
	if st.CurrentItem != nil {
		signal["sourceType"] = st.CurrentItem.SourceType
		signal["sourceId"] = st.CurrentItem.SourceID
		signal["kind"] = st.CurrentItem.Kind
		signal["title"] = st.CurrentItem.Title
	}
	signal["isPlaying"] = st.IsPlaying
	signal["positionMs"] = st.PositionMs
	if b, err := json.Marshal(signal); err == nil {
		_ = s.rdb.Publish(ctx, mediaControlChannel, b).Err()
	}
	return st, nil
}

func (s *Service) AddItem(ctx context.Context, roomID, userID, userDisplayName, rawURL, explicitKind string) (State, error) {
	rawURL = strings.TrimSpace(rawURL)
	if len(rawURL) > 2048 || rawURL == "" {
		return State{}, apperror.ErrValidation("Provide a YouTube link, video ID, or direct media stream URL.")
	}
	// Rate limit additions: 20 per 5 minutes per user per room.
	rlKey := "rl:bot:add:" + roomID + ":" + userID
	n, err := s.rdb.Incr(ctx, rlKey).Result()
	if err == nil {
		if n == 1 {
			s.rdb.Expire(ctx, rlKey, 5*time.Minute)
		}
		if n > 20 {
			return State{}, apperror.ErrRateLimited()
		}
	}

	item := Item{RoomID: roomID, AddedBy: userID, AddedByName: userDisplayName, Kind: "audio"}
	if ytID := ExtractYouTubeID(rawURL); ytID != "" {
		item.SourceType = "youtube"
		item.SourceID = ytID
		item.Kind = "video"
		item.ThumbnailURL = "https://i.ytimg.com/vi/" + ytID + "/hqdefault.jpg"
		item.Title = s.fetchYouTubeTitle(ctx, ytID)
		item.DurationSeconds = s.fetchYouTubeDuration(ctx, ytID)
	} else {
		u, err := url.Parse(rawURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return State{}, apperror.ErrValidation("Media links must be http(s) URLs (or paste a valid YouTube link).")
		}
		item.SourceType = "media"
		item.SourceID = rawURL
		low := strings.ToLower(u.Path)
		for _, ext := range []string{".mp4", ".webm", ".m3u8", ".mov", ".mkv"} {
			if strings.HasSuffix(low, ext) {
				item.Kind = "video"
			}
		}
		if explicitKind == "audio" || explicitKind == "video" {
			item.Kind = explicitKind
		}
		base := u.Path[strings.LastIndex(u.Path, "/")+1:]
		if base == "" {
			base = u.Hostname()
		}
		item.Title = base
		item.ThumbnailURL = ""
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return State{}, err
	}
	defer tx.Rollback(ctx)
	var newID string
	var pos int64
	if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX(position),0)+1 FROM bot_items WHERE room_id=$1`, roomID).Scan(&pos); err != nil {
		return State{}, err
	}
	if err := tx.QueryRow(ctx, `INSERT INTO bot_items(room_id, source_type, source_id, title, thumbnail_url, kind, added_by, added_by_name, position) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
		roomID, item.SourceType, item.SourceID, item.Title, item.ThumbnailURL, item.Kind, userID, item.AddedByName, pos).Scan(&newID); err != nil {
		return State{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO room_bot_state(room_id, current_item_id, is_playing, position_ms, started_at, updated_at) VALUES($1,$2,TRUE,0,NOW(),NOW()) ON CONFLICT (room_id) DO UPDATE SET current_item_id = COALESCE(room_bot_state.current_item_id, EXCLUDED.current_item_id)`, roomID, newID); err != nil {
		return State{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return State{}, err
	}
	s.rdb.Del(ctx, votesKey(roomID))
	return s.publish(ctx, roomID)
}

func (s *Service) fetchYouTubeTitle(ctx context.Context, id string) string {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v="+id+"&format=json", nil)
	if err != nil {
		return "YouTube · " + id
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return "YouTube · " + id
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "YouTube · " + id
	}
	var out struct {
		Title string `json:"title"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out) == nil && out.Title != "" {
		if len([]rune(out.Title)) > 200 {
			return string([]rune(out.Title)[:200])
		}
		return out.Title
	}
	return "YouTube · " + id
}

func (s *Service) fetchYouTubeDuration(ctx context.Context, id string) int {
	if s.ytAPIKey == "" {
		return 0
	}
	u := "https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=" + url.QueryEscape(id) + "&key=" + url.QueryEscape(s.ytAPIKey)
	resp, err := s.http.Get(u)
	if err != nil || resp.StatusCode != http.StatusOK {
		if resp != nil {
			resp.Body.Close()
		}
		return 0
	}
	defer resp.Body.Close()
	var out struct {
		Items []struct {
			ContentDetails struct {
				Duration string `json:"duration"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out) == nil && len(out.Items) > 0 {
		return parseISODuration(out.Items[0].ContentDetails.Duration)
	}
	return 0
}

func (s *Service) Control(ctx context.Context, roomID, userID, action, itemID string, positionMs int64) (State, error) {
	if positionMs < 0 {
		positionMs = 0
	}
	switch action {
	case "play", "pause":
		st, err := s.GetState(ctx, roomID)
		if err != nil {
			return State{}, err
		}
		if st.CurrentItem == nil {
			return State{}, apperror.ErrValidation("The queue is empty.")
		}
		if action == "play" {
			_, err = s.pool.Exec(ctx, `UPDATE room_bot_state SET is_playing=TRUE, started_at=NOW(), updated_at=NOW() WHERE room_id=$1`, roomID)
		} else {
			_, err = s.pool.Exec(ctx, `UPDATE room_bot_state SET is_playing=FALSE, position_ms=$2, started_at=NULL, updated_at=NOW() WHERE room_id=$1`, roomID, st.PositionMs)
		}
		if err != nil {
			return State{}, err
		}
	case "seek":
		_, err := s.pool.Exec(ctx, `UPDATE room_bot_state SET position_ms=$2, started_at=CASE WHEN is_playing THEN NOW() ELSE NULL END, updated_at=NOW() WHERE room_id=$1`, roomID, positionMs)
		if err != nil {
			return State{}, err
		}
	case "next", "skip":
		return s.advance(ctx, roomID)
	case "play_item":
		if itemID == "" {
			return State{}, apperror.ErrValidation("Missing item ID.")
		}
		res, err := s.pool.Exec(ctx, `UPDATE room_bot_state SET current_item_id=$2, is_playing=TRUE, position_ms=0, started_at=NOW(), updated_at=NOW() WHERE room_id=$1 AND EXISTS(SELECT 1 FROM bot_items WHERE id=$2 AND room_id=$1)`, roomID, itemID)
		if err != nil || res.RowsAffected() == 0 {
			return State{}, apperror.ErrValidation("Track is not in this room's queue.")
		}
		s.rdb.Del(ctx, votesKey(roomID))
	case "remove":
		if itemID == "" {
			return State{}, apperror.ErrValidation("Missing item ID.")
		}
		st, err := s.GetState(ctx, roomID)
		if err != nil {
			return State{}, err
		}
		if st.CurrentItem != nil && st.CurrentItem.ID == itemID {
			return s.advance(ctx, roomID)
		}
		if _, err := s.pool.Exec(ctx, `DELETE FROM bot_items WHERE id=$1 AND room_id=$2`, itemID, roomID); err != nil {
			return State{}, err
		}
	case "clear":
		_, err := s.pool.Exec(ctx, `DELETE FROM bot_items WHERE room_id=$1 AND id NOT IN (SELECT current_item_id FROM room_bot_state WHERE room_id=$1 AND current_item_id IS NOT NULL)`, roomID)
		if err != nil {
			return State{}, err
		}
	default:
		return State{}, apperror.ErrValidation("Unknown bot action.")
	}
	return s.publish(ctx, roomID)
}

func (s *Service) advance(ctx context.Context, roomID string) (State, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return State{}, err
	}
	defer tx.Rollback(ctx)
	var oldCurrent *string
	_ = tx.QueryRow(ctx, `SELECT current_item_id::text FROM room_bot_state WHERE room_id=$1 FOR UPDATE`, roomID).Scan(&oldCurrent)
	if oldCurrent != nil {
		_, _ = tx.Exec(ctx, `DELETE FROM bot_items WHERE id=$1 AND room_id=$2`, *oldCurrent, roomID)
	}
	var nextID *string
	_ = tx.QueryRow(ctx, `SELECT id::text FROM bot_items WHERE room_id=$1 ORDER BY position ASC LIMIT 1`, roomID).Scan(&nextID)
	isPlaying := nextID != nil
	if _, err := tx.Exec(ctx, `INSERT INTO room_bot_state(room_id, current_item_id, is_playing, position_ms, started_at, updated_at) VALUES($1,$2,$3,0,CASE WHEN $3 THEN NOW() ELSE NULL END,NOW()) ON CONFLICT (room_id) DO UPDATE SET current_item_id=EXCLUDED.current_item_id, is_playing=EXCLUDED.is_playing, position_ms=0, started_at=EXCLUDED.started_at, updated_at=NOW()`, roomID, nextID, isPlaying); err != nil {
		return State{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return State{}, err
	}
	s.rdb.Del(ctx, votesKey(roomID))
	return s.publish(ctx, roomID)
}

func (s *Service) VoteSkip(ctx context.Context, roomID, userID string) (State, error) {
	if err := s.rdb.SAdd(ctx, votesKey(roomID), userID).Err(); err != nil {
		return State{}, err
	}
	s.rdb.Expire(ctx, votesKey(roomID), 30*time.Minute)
	st, err := s.GetState(ctx, roomID)
	if err != nil {
		return State{}, err
	}
	if st.CurrentItem == nil {
		return st, nil
	}
	if st.SkipVotes >= st.SkipNeeded {
		return s.advance(ctx, roomID)
	}
	return st, nil
}

// SearchResultItem and SearchResponse back the server-side YouTube search proxy.
type SearchResultItem struct {
	ID              string `json:"id"`
	Title           string `json:"title"`
	Channel         string `json:"channel"`
	ThumbnailURL    string `json:"thumbnailUrl"`
	DurationSeconds int    `json:"durationSeconds"`
}

type SearchResponse struct {
	State   string             `json:"state"` // ok | not_configured | quota_exceeded | unavailable
	Items   []SearchResultItem `json:"items"`
	Message string             `json:"message,omitempty"`
}

var isoDurationRe = regexp.MustCompile(`^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$`)

func parseISODuration(s string) int {
	m := isoDurationRe.FindStringSubmatch(s)
	if m == nil {
		return 0
	}
	digits := []int{0, 0, 0, 0}
	for i := 1; i <= 4; i++ {
		n, _ := strconv.Atoi(m[i])
		digits[i-1] = n
	}
	return digits[0]*86400 + digits[1]*3600 + digits[2]*60 + digits[3]
}

func (s *Service) SearchYouTube(ctx context.Context, userID, query string, musicOnly bool) (SearchResponse, error) {
	query = strings.TrimSpace(query)
	if len([]rune(query)) < 2 || len([]rune(query)) > 100 {
		return SearchResponse{}, apperror.ErrValidation("Search query must be between 2 and 100 characters.")
	}
	cachePrefix := "video"
	if musicOnly {
		cachePrefix = "music"
	}
	sum := sha256.Sum256([]byte(cachePrefix + ":" + strings.ToLower(query)))
	cacheKey := "nebula:ytcache:" + hex.EncodeToString(sum[:])
	if cached, err := s.rdb.Get(ctx, cacheKey).Bytes(); err == nil {
		var out SearchResponse
		if json.Unmarshal(cached, &out) == nil && out.State == "ok" {
			return out, nil
		}
	}
	rlKey := "rl:ytsearch:" + userID
	n, _ := s.rdb.Incr(ctx, rlKey).Result()
	if n == 1 {
		s.rdb.Expire(ctx, rlKey, time.Hour)
	}
	if n > 40 {
		return SearchResponse{}, apperror.ErrRateLimited()
	}

	var out SearchResponse
	var apiErr error
	if s.ytAPIKey != "" {
		out, apiErr = s.searchGoogleAPI(ctx, query, musicOnly)
		if apiErr == nil && out.State == "ok" && len(out.Items) > 0 {
			if b, err := json.Marshal(out); err == nil {
				_ = s.rdb.Set(ctx, cacheKey, b, time.Hour).Err()
			}
			return out, nil
		}
		if apiErr == nil && out.State == "ok" {
			// Zero Google results -> return empty result directly.
			return out, nil
		}
		if apiErr != nil {
			slog.Warn("google api search failed, trying yt-dlp fallback", "error", apiErr)
		} else {
			slog.Warn("google api search non-ok state, trying yt-dlp fallback", "state", out.State)
		}
	}

	// Fallback / keyless path via yt-dlp search (no quota, no API key required).
	dlpOut, dlpErr := s.ytDlpSearch(ctx, query)
	if dlpErr == nil && len(dlpOut.Items) > 0 {
		if b, err := json.Marshal(dlpOut); err == nil {
			_ = s.rdb.Set(ctx, cacheKey, b, 30*time.Minute).Err()
		}
		return dlpOut, nil
	}

	if s.ytAPIKey == "" && dlpErr != nil {
		return SearchResponse{State: "not_configured", Items: []SearchResultItem{}, Message: "Search is unavailable right now. Paste a YouTube link below."}, nil
	}
	return SearchResponse{State: "unavailable", Items: []SearchResultItem{}, Message: "Search failed right now. Paste a YouTube link below."}, nil
}

func (s *Service) searchGoogleAPI(ctx context.Context, query string, musicOnly bool) (SearchResponse, error) {
	u := "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=12&q=" + url.QueryEscape(query) + "&key=" + url.QueryEscape(s.ytAPIKey)
	if musicOnly {
		u += "&videoCategoryId=10"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return SearchResponse{}, err
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return SearchResponse{State: "unavailable"}, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode == 403 {
		var apiErr struct {
			Error struct {
				Errors []struct {
					Reason string `json:"reason"`
				} `json:"errors"`
			} `json:"error"`
		}
		_ = json.Unmarshal(body, &apiErr)
		for _, e := range apiErr.Error.Errors {
			r := strings.ToLower(e.Reason)
			if strings.Contains(r, "quota") || strings.Contains(r, "dailylimit") {
				return SearchResponse{State: "quota_exceeded"}, apperror.New(403, "QUOTA", "quota exceeded")
			}
		}
		return SearchResponse{State: "unavailable"}, apperror.New(502, "API_REJECTED", "YouTube Data API rejected the request (HTTP 403).")
	}
	if resp.StatusCode != http.StatusOK {
		return SearchResponse{State: "unavailable"}, fmt.Errorf("google API HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Items []struct {
			ID struct {
				VideoID string `json:"videoId"`
			} `json:"id"`
			Snippet struct {
				Title        string `json:"title"`
				ChannelTitle string `json:"channelTitle"`
				Thumbnails   struct {
					Medium struct {
						URL string `json:"url"`
					} `json:"medium"`
				} `json:"thumbnails"`
			} `json:"snippet"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return SearchResponse{State: "unavailable"}, err
	}
	out := SearchResponse{State: "ok", Items: []SearchResultItem{}}
	ids := []string{}
	idxByID := map[string]int{}
	for _, it := range parsed.Items {
		if it.ID.VideoID == "" {
			continue
		}
		idxByID[it.ID.VideoID] = len(out.Items)
		ids = append(ids, it.ID.VideoID)
		out.Items = append(out.Items, SearchResultItem{ID: it.ID.VideoID, Title: it.Snippet.Title, Channel: it.Snippet.ChannelTitle, ThumbnailURL: it.Snippet.Thumbnails.Medium.URL})
	}
	if len(ids) > 0 {
		vu := "https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=" + strings.Join(ids, ",") + "&key=" + url.QueryEscape(s.ytAPIKey)
		if vresp, verr := s.http.Do(mustGetReq(ctx, vu)); verr == nil {
			defer vresp.Body.Close()
			if vresp.StatusCode == http.StatusOK {
				var vparsed struct {
					Items []struct {
						ID             string `json:"id"`
						ContentDetails struct {
							Duration string `json:"duration"`
						} `json:"contentDetails"`
					} `json:"items"`
				}
				if json.NewDecoder(io.LimitReader(vresp.Body, 1<<20)).Decode(&vparsed) == nil {
					for _, vi := range vparsed.Items {
						if idx, ok := idxByID[vi.ID]; ok {
							out.Items[idx].DurationSeconds = parseISODuration(vi.ContentDetails.Duration)
						}
					}
				}
			}
		}
	}
	return out, nil
}

func mustGetReq(ctx context.Context, u string) *http.Request {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	return req
}

type AudioURLResponse struct {
	URL             string `json:"url"`
	SourceType      string `json:"sourceType"` // direct | youtube-audio
	DurationSeconds int    `json:"durationSeconds,omitempty"`
}

// GetAudioURL resolves an audio-only stream URL for the room's current track.
// YouTube audio uses yt-dlp bestaudio (audio-only stream, zero video bytes) cached in Redis for 2h.
// The client plays the URL directly from the CDN via <audio>, so audio traffic does not flow through the VPS.
func (s *Service) GetAudioURL(ctx context.Context, roomID string, itemID string, force bool) (AudioURLResponse, error) {
	st, err := s.GetState(ctx, roomID)
	if err != nil {
		return AudioURLResponse{}, err
	}
	item := st.CurrentItem
	if itemID != "" && (item == nil || item.ID != itemID) {
		// Fallback to a specific queued item if still queued; otherwise current.
		found := false
		for _, q := range st.Queue {
			if q.ID == itemID {
				copyQ := q
				item = &copyQ
				found = true
				break
			}
		}
		if !found && (item == nil) {
			return AudioURLResponse{}, apperror.New(404, "NOT_PLAYING", "Nothing is playing in this room.")
		}
	}
	if item == nil {
		return AudioURLResponse{}, apperror.New(404, "NOT_PLAYING", "Nothing is playing in this room.")
	}
	if item.SourceType != "youtube" {
		return AudioURLResponse{URL: item.SourceID, SourceType: "direct", DurationSeconds: item.DurationSeconds}, nil
	}
	videoID := strings.TrimSpace(item.SourceID)
	if !regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`).MatchString(videoID) {
		return AudioURLResponse{}, apperror.New(400, "BAD_VIDEO_ID", "Invalid YouTube video ID.")
	}
	cacheKey := "nebula:ytaudio:" + videoID
	if !force && s.rdb != nil {
		if cached, err := s.rdb.Get(ctx, cacheKey).Result(); err == nil && cached != "" {
			return AudioURLResponse{URL: cached, SourceType: "youtube-audio", DurationSeconds: item.DurationSeconds}, nil
		}
	}

	resolve := func(extraArgs ...string) (string, error) {
		args := []string{"-f", "bestaudio[ext=webm]/bestaudio/best", "--no-playlist", "-g"}
		args = append(args, extraArgs...)
		args = append(args, "https://www.youtube.com/watch?v="+videoID)
		out, runErr := s.runYTDLP(ctx, 30*time.Second, args...)
		if runErr != nil {
			return "", runErr
		}
		for _, line := range strings.Split(string(out), "\n") {
			line = strings.TrimSpace(line)
			if strings.HasPrefix(line, "https://") || strings.HasPrefix(line, "http://") {
				return line, nil
			}
		}
		return "", fmt.Errorf("no stream URL returned")
	}

	audioURL, resolveErr := resolve()
	if resolveErr != nil {
		slog.Warn("yt-dlp default audio resolve failed, retrying with alternate clients", "video", videoID, "error", resolveErr)
		audioURL, resolveErr = resolve("--extractor-args", "youtube:player_client=android,mweb")
	}
	if resolveErr != nil {
		slog.Error("yt-dlp audio resolve failed", "video", videoID, "error", resolveErr)
		return AudioURLResponse{}, apperror.Wrap(resolveErr, 502, "AUDIO_RESOLVE_FAILED", "Could not load audio for this YouTube track right now. Try another track or a direct mp3 link.")
	}
	if s.rdb != nil {
		_ = s.rdb.Set(ctx, cacheKey, audioURL, 2*time.Hour).Err()
	}
	return AudioURLResponse{URL: audioURL, SourceType: "youtube-audio", DurationSeconds: item.DurationSeconds}, nil
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

// newIPv4HTTPClient forces IPv4 dialing so broken IPv6 routes on VPS hosts never blackhole HTTPS calls.
func newIPv4HTTPClient(timeout time.Duration) *http.Client {
	d := &net.Dialer{Timeout: 8 * time.Second}
	tr := &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return d.DialContext(ctx, "tcp4", addr)
		},
		TLSHandshakeTimeout: 8 * time.Second,
		MaxIdleConns:        10,
	}
	return &http.Client{Timeout: timeout, Transport: tr}
}

func caBundleArgs() []string {
	p := strings.TrimSpace(os.Getenv("SSL_CERT_FILE"))
	if p == "" {
		p = "/etc/ssl/certs/ca-certificates.crt"
	}
	if _, err := os.Stat(p); err == nil {
		return []string{"--ca-certificates", p}
	}
	return nil
}

func (s *Service) runYTDLP(parentCtx context.Context, timeout time.Duration, args ...string) ([]byte, error) {
	if s.ytSem != nil {
		select {
		case s.ytSem <- struct{}{}:
			defer func() { <-s.ytSem }()
		case <-parentCtx.Done():
			return nil, parentCtx.Err()
		}
	}
	fullArgs := append([]string{"--no-cache-dir", "--no-warnings", "--socket-timeout", "12"}, caBundleArgs()...)
	fullArgs = append(fullArgs, "--force-ipv4")
	fullArgs = append(fullArgs, args...)
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	ytPath := strings.TrimSpace(os.Getenv("YT_DLP_PATH"))
	if ytPath == "" {
		ytPath = "yt-dlp"
	}
	cmd := exec.CommandContext(ctx, ytPath, fullArgs...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if len(msg) > 300 {
			msg = msg[len(msg)-300:]
		}
		return nil, fmt.Errorf("yt-dlp error: %w (%s)", err, msg)
	}
	return out, nil
}

// ytDlpSearch searches YouTube without an API key or quota using yt-dlp flat-playlist search.
func (s *Service) ytDlpSearch(ctx context.Context, query string) (SearchResponse, error) {
	out, err := s.runYTDLP(ctx, 25*time.Second, "--flat-playlist", "--dump-single-json", "--ignore-errors", "ytsearch10:"+query)
	if err != nil {
		return SearchResponse{}, err
	}
	var parsed struct {
		Entries []struct {
			ID        string  `json:"id"`
			Title     string  `json:"title"`
			Channel   string  `json:"channel"`
			Uploader  string  `json:"uploader"`
			Duration  float64 `json:"duration"`
			Thumbnail string  `json:"thumbnail"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return SearchResponse{}, err
	}
	res := SearchResponse{State: "ok", Items: []SearchResultItem{}}
	for _, e := range parsed.Entries {
		if e.ID == "" {
			continue
		}
		ch := e.Channel
		if ch == "" {
			ch = e.Uploader
		}
		thumb := e.Thumbnail
		if thumb == "" {
			thumb = "https://i.ytimg.com/vi/" + e.ID + "/mqdefault.jpg"
		}
		res.Items = append(res.Items, SearchResultItem{ID: e.ID, Title: e.Title, Channel: ch, ThumbnailURL: thumb, DurationSeconds: int(e.Duration)})
	}
	return res, nil
}
