package gifs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
	"nebula/server/internal/platform/apperror"
)

type Item struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	URL     string `json:"url"`
	Preview string `json:"preview"`
	Width   int    `json:"width,omitempty"`
	Height  int    `json:"height,omitempty"`
}

type Response struct {
	State   string `json:"state"` // ok | not_configured | unavailable
	Items   []Item `json:"items"`
	Message string `json:"message,omitempty"`
}

type Service struct {
	apiKey  string
	rdb     *redis.Client
	client  *http.Client
	baseURL string
}

func NewService(apiKey string, rdb *redis.Client) *Service {
	return &Service{
		apiKey:  strings.TrimSpace(apiKey),
		rdb:     rdb,
		client:  &http.Client{Timeout: 8 * time.Second},
		baseURL: "https://api.giphy.com/v1/gifs",
	}
}

// SetBaseURL is used by tests to point the proxy at a stub Giphy server.
func (s *Service) SetBaseURL(u string) { s.baseURL = strings.TrimRight(u, "/") }

type giphyPayload struct {
	Data []struct {
		ID     string `json:"id"`
		Title  string `json:"title"`
		Images struct {
			FixedHeight struct {
				URL    string `json:"url"`
				Width  string `json:"width"`
				Height string `json:"height"`
			} `json:"fixed_height"`
			FixedHeightSmall struct {
				URL string `json:"url"`
			} `json:"fixed_height_small"`
			DownsizedMedium struct {
				URL string `json:"url"`
			} `json:"downsized_medium"`
			Downsized struct {
				URL string `json:"url"`
			} `json:"downsized"`
			Original struct {
				URL string `json:"url"`
			} `json:"original"`
		} `json:"images"`
	} `json:"data"`
}

func allowedGiphyMedia(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "giphy.com" || strings.HasSuffix(host, ".giphy.com")
}

func normalizeGiphyResponse(body []byte) ([]Item, error) {
	var payload giphyPayload
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	out := make([]Item, 0, len(payload.Data))
	for _, g := range payload.Data {
		img := g.Images
		send := img.DownsizedMedium.URL
		if send == "" {
			send = img.Downsized.URL
		}
		if send == "" {
			send = img.FixedHeight.URL
		}
		if send == "" {
			send = img.Original.URL
		}
		if !allowedGiphyMedia(send) {
			continue
		}
		preview := img.FixedHeightSmall.URL
		if !allowedGiphyMedia(preview) {
			preview = send
		}
		title := strings.TrimSpace(g.Title)
		if title == "" {
			title = "GIF"
		}
		if len([]rune(title)) > 120 {
			title = string([]rune(title)[:120])
		}
		item := Item{ID: g.ID, Title: title, URL: send, Preview: preview}
		if w, err := strconv.Atoi(img.FixedHeight.Width); err == nil {
			item.Width = w
		}
		if h, err := strconv.Atoi(img.FixedHeight.Height); err == nil {
			item.Height = h
		}
		out = append(out, item)
	}
	return out, nil
}

const (
	gifNotConfigured = "GIF search isn't configured on this server yet. Add GIPHY_API_KEY to the server environment to browse and share Giphy GIFs."
	gifUnavailable   = "GIF search is unavailable right now. Try again in a moment."
)

func (s *Service) cacheGet(ctx context.Context, key string) (Response, bool) {
	if s.rdb == nil {
		return Response{}, false
	}
	raw, err := s.rdb.Get(ctx, key).Bytes()
	if err != nil || len(raw) == 0 {
		return Response{}, false
	}
	var out Response
	if json.Unmarshal(raw, &out) != nil || out.State != "ok" {
		return Response{}, false
	}
	return out, true
}

func (s *Service) cacheSet(ctx context.Context, key string, resp Response, ttl time.Duration) {
	if s.rdb == nil {
		return
	}
	if b, err := json.Marshal(resp); err == nil {
		_ = s.rdb.Set(ctx, key, b, ttl).Err()
	}
}

func (s *Service) rateLimit(ctx context.Context, userID string) error {
	if s.rdb == nil {
		return nil
	}
	key := "rl:gifsearch:" + userID
	n, err := s.rdb.Incr(ctx, key).Result()
	if err != nil {
		return nil
	}
	if n == 1 {
		s.rdb.Expire(ctx, key, time.Minute)
	}
	if n > 60 {
		return apperror.ErrRateLimited()
	}
	return nil
}

func (s *Service) fetch(ctx context.Context, endpoint, query string) (Response, error) {
	if s.apiKey == "" {
		return Response{State: "not_configured", Items: []Item{}, Message: gifNotConfigured}, nil
	}
	params := url.Values{}
	params.Set("api_key", s.apiKey)
	params.Set("limit", "24")
	params.Set("rating", "pg-13")
	if query != "" {
		params.Set("q", query)
		params.Set("lang", "en")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.baseURL+"/"+endpoint+"?"+params.Encode(), nil)
	if err != nil {
		return Response{}, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		slog.Warn("giphy request failed", "error", err)
		return Response{State: "unavailable", Items: []Item{}, Message: gifUnavailable}, nil
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return Response{State: "unavailable", Items: []Item{}, Message: gifUnavailable}, nil
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		slog.Warn("giphy rejected api key", "status", resp.StatusCode)
		return Response{State: "unavailable", Items: []Item{}, Message: "Giphy rejected the server's API key. Check GIPHY_API_KEY."}, nil
	}
	if resp.StatusCode != http.StatusOK {
		slog.Warn("giphy upstream error", "status", resp.StatusCode)
		return Response{State: "unavailable", Items: []Item{}, Message: gifUnavailable}, nil
	}
	items, err := normalizeGiphyResponse(body)
	if err != nil {
		slog.Warn("giphy response decode failed", "error", err)
		return Response{State: "unavailable", Items: []Item{}, Message: gifUnavailable}, nil
	}
	return Response{State: "ok", Items: items}, nil
}

func (s *Service) Trending(ctx context.Context, userID string) (Response, error) {
	if err := s.rateLimit(ctx, userID); err != nil {
		return Response{}, err
	}
	const key = "nebula:gifcache:trending"
	if cached, ok := s.cacheGet(ctx, key); ok {
		return cached, nil
	}
	out, err := s.fetch(ctx, "trending", "")
	if err != nil {
		return Response{}, err
	}
	if out.State == "ok" {
		s.cacheSet(ctx, key, out, 10*time.Minute)
	}
	return out, nil
}

func (s *Service) Search(ctx context.Context, userID, query string) (Response, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return s.Trending(ctx, userID)
	}
	if len([]rune(query)) > 100 {
		return Response{}, apperror.ErrValidation("Search query must be 100 characters or fewer.")
	}
	if err := s.rateLimit(ctx, userID); err != nil {
		return Response{}, err
	}
	sum := sha256.Sum256([]byte(strings.ToLower(query)))
	key := "nebula:gifcache:search:" + hex.EncodeToString(sum[:])
	if cached, ok := s.cacheGet(ctx, key); ok {
		return cached, nil
	}
	out, err := s.fetch(ctx, "search", query)
	if err != nil {
		return Response{}, err
	}
	if out.State == "ok" {
		s.cacheSet(ctx, key, out, 15*time.Minute)
	}
	return out, nil
}
