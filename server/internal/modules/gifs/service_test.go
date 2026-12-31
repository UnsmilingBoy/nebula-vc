package gifs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

const sampleGiphy = `{
  "data": [
    {
      "id": "abc",
      "title": "Happy Dance",
      "images": {
        "fixed_height": {"url": "https://media.giphy.com/media/abc/200.gif", "width": "356", "height": "200"},
        "fixed_height_small": {"url": "https://media.giphy.com/media/abc/100.gif"},
        "downsized_medium": {"url": "https://media.giphy.com/media/abc/giphy.gif"}
      }
    },
    {
      "id": "evil",
      "title": "Not Giphy",
      "images": {
        "fixed_height": {"url": "https://evil.example/x.gif", "width": "10", "height": "10"}
      }
    },
    {
      "id": "fallback",
      "title": "",
      "images": {
        "fixed_height": {"url": "https://media.giphy.com/media/fallback/200.gif", "width": "bad", "height": "150"}
      }
    }
  ]
}`

func TestNormalizeGiphyResponse(t *testing.T) {
	items, err := normalizeGiphyResponse([]byte(sampleGiphy))
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("expected 2 valid items (foreign host skipped), got %d: %+v", len(items), items)
	}
	if items[0].URL != "https://media.giphy.com/media/abc/giphy.gif" || items[0].Preview != "https://media.giphy.com/media/abc/100.gif" || items[0].Width != 356 || items[0].Height != 200 {
		t.Fatalf("unexpected first item: %+v", items[0])
	}
	if items[1].Title != "GIF" || items[1].Preview != items[1].URL || items[1].Width != 0 || items[1].Height != 150 {
		t.Fatalf("unexpected fallback item: %+v", items[1])
	}
}

func TestTrendingNotConfigured(t *testing.T) {
	svc := NewService("", nil)
	resp, err := svc.Trending(context.Background(), "user-1")
	if err != nil {
		t.Fatalf("trending: %v", err)
	}
	if resp.State != "not_configured" || len(resp.Items) != 0 || resp.Message == "" {
		t.Fatalf("unexpected response: %+v", resp)
	}
}

func TestSearchUsesGiphyAndCaches(t *testing.T) {
	mr, err := miniredis.Run()
	if err != nil {
		t.Fatalf("miniredis: %v", err)
	}
	defer mr.Close()
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	var calls int32
	var gotQuery, gotKey, gotRating string
	stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		if r.URL.Path != "/search" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		gotQuery = r.URL.Query().Get("q")
		gotKey = r.URL.Query().Get("api_key")
		gotRating = r.URL.Query().Get("rating")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(sampleGiphy))
	}))
	defer stub.Close()

	svc := NewService("test-key", rdb)
	svc.SetBaseURL(stub.URL)
	resp, err := svc.Search(context.Background(), "u1", "dance")
	if err != nil {
		t.Fatalf("search: %v", err)
	}
	if resp.State != "ok" || len(resp.Items) != 2 {
		t.Fatalf("unexpected response: %+v", resp)
	}
	if gotQuery != "dance" || gotKey != "test-key" || gotRating != "pg-13" {
		t.Fatalf("unexpected upstream params q=%q key=%q rating=%q", gotQuery, gotKey, gotRating)
	}
	// Second identical search is served from Redis cache.
	if _, err := svc.Search(context.Background(), "u1", "  DANCE "); err != nil {
		t.Fatalf("cached search: %v", err)
	}
	if atomic.LoadInt32(&calls) != 1 {
		t.Fatalf("expected 1 upstream call, got %d", calls)
	}
}

func TestSearchUnavailableOnUpstreamError(t *testing.T) {
	stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"message":"Invalid API key"}`))
	}))
	defer stub.Close()
	svc := NewService("bad-key", nil)
	svc.SetBaseURL(stub.URL)
	resp, err := svc.Trending(context.Background(), "u1")
	if err != nil {
		t.Fatalf("trending: %v", err)
	}
	if resp.State != "unavailable" || resp.Message == "" {
		b, _ := json.Marshal(resp)
		t.Fatalf("expected unavailable state, got %s", b)
	}
}
