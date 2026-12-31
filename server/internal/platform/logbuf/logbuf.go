// Package logbuf keeps the most recent server log records in memory so a
// superuser can read them from the admin panel without shell access.
package logbuf

import (
	"context"
	"fmt"
	"log/slog"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Entry struct {
	Time  string            `json:"time"`
	Level string            `json:"level"`
	Msg   string            `json:"msg"`
	Attrs map[string]string `json:"attrs,omitempty"`
}

type Buffer struct {
	mu      sync.Mutex
	entries []Entry
	max     int
}

func New(max int) *Buffer {
	if max <= 0 {
		max = 2000
	}
	return &Buffer{max: max}
}

// credentialRe matches scheme://user:password@ and keeps only the scheme and user.
var credentialRe = regexp.MustCompile(`([a-zA-Z][a-zA-Z0-9+.-]*://[^/\s:@]+):[^/\s@]+@`)

func redact(s string) string { return credentialRe.ReplaceAllString(s, "$1:***@") }

func (b *Buffer) add(e Entry) {
	if b == nil {
		return
	}
	// Successful HTTP access logs are noisy (status polling) and are already in
	// container logs; keep only failed requests in the admin log view.
	if e.Level == "INFO" && e.Msg == "http_request" {
		if st, err := strconv.Atoi(e.Attrs["status"]); err == nil && st < 400 {
			return
		}
	}
	e.Msg = redact(e.Msg)
	for k, v := range e.Attrs {
		e.Attrs[k] = redact(v)
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if len(b.entries) >= b.max {
		copy(b.entries, b.entries[len(b.entries)-b.max+1:])
		b.entries = b.entries[:b.max-1]
	}
	b.entries = append(b.entries, e)
}

func levelRank(l string) int {
	switch strings.ToUpper(strings.TrimSpace(l)) {
	case "DEBUG":
		return 0
	case "INFO":
		return 1
	case "WARN", "WARNING":
		return 2
	case "ERROR":
		return 3
	}
	return 0
}

func levelName(l slog.Level) string {
	switch {
	case l >= slog.LevelError:
		return "ERROR"
	case l >= slog.LevelWarn:
		return "WARN"
	case l >= slog.LevelInfo:
		return "INFO"
	default:
		return "DEBUG"
	}
}

// Snapshot returns matching entries, newest first.
func (b *Buffer) Snapshot(limit int, minLevel, query string) []Entry {
	if b == nil {
		return []Entry{}
	}
	if limit <= 0 {
		limit = 200
	}
	if limit > b.max {
		limit = b.max
	}
	min := levelRank(minLevel)
	if strings.TrimSpace(minLevel) == "" {
		min = 0
	}
	q := strings.ToLower(strings.TrimSpace(query))
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]Entry, 0, limit)
	for i := len(b.entries) - 1; i >= 0 && len(out) < limit; i-- {
		e := b.entries[i]
		if levelRank(e.Level) < min {
			continue
		}
		if q != "" {
			if !strings.Contains(strings.ToLower(e.Msg), q) {
				match := false
				for k, v := range e.Attrs {
					if strings.Contains(strings.ToLower(k), q) || strings.Contains(strings.ToLower(v), q) {
						match = true
						break
					}
				}
				if !match {
					continue
				}
			}
		}
		cp := e
		if e.Attrs != nil {
			cp.Attrs = make(map[string]string, len(e.Attrs))
			for k, v := range e.Attrs {
				cp.Attrs[k] = v
			}
		}
		out = append(out, cp)
	}
	return out
}

// Len returns the number of buffered entries.
func (b *Buffer) Len() int {
	if b == nil {
		return 0
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.entries)
}

// Handler is a slog.Handler that tees records into a Buffer.
type Handler struct {
	next   slog.Handler
	buf    *Buffer
	attrs  []slog.Attr
	groups []string
}

func NewHandler(next slog.Handler, buf *Buffer) *Handler {
	return &Handler{next: next, buf: buf, attrs: []slog.Attr{}}
}

func (h *Handler) Enabled(ctx context.Context, l slog.Level) bool {
	return h.next.Enabled(ctx, l)
}

func joinKey(prefix, key string) string {
	switch {
	case prefix == "":
		return key
	case key == "":
		return prefix
	default:
		return prefix + "." + key
	}
}

func addAttr(attrs map[string]string, prefix string, a slog.Attr) {
	a.Value = a.Value.Resolve()
	if a.Equal(slog.Attr{}) {
		return
	}
	if a.Value.Kind() == slog.KindGroup {
		groupPrefix := joinKey(prefix, a.Key)
		for _, ga := range a.Value.Group() {
			addAttr(attrs, groupPrefix, ga)
		}
		return
	}
	key := joinKey(prefix, a.Key)
	if key == "" {
		return
	}
	v := fmt.Sprint(a.Value.Any())
	attrs[key] = redact(v)
}

func (h *Handler) Handle(ctx context.Context, r slog.Record) error {
	attrs := map[string]string{}
	prefix := strings.Join(h.groups, ".")
	for _, a := range h.attrs {
		addAttr(attrs, prefix, a)
	}
	r.Attrs(func(a slog.Attr) bool {
		addAttr(attrs, prefix, a)
		return true
	})
	e := Entry{
		Time:  r.Time.UTC().Format(time.RFC3339),
		Level: levelName(r.Level),
		Msg:   r.Message,
	}
	if len(attrs) > 0 {
		e.Attrs = attrs
	}
	h.buf.add(e)
	return h.next.Handle(ctx, r)
}

func (h *Handler) WithAttrs(attrs []slog.Attr) slog.Handler {
	cp := *h
	cp.next = h.next.WithAttrs(attrs)
	cp.attrs = append(append([]slog.Attr{}, h.attrs...), attrs...)
	return &cp
}

func (h *Handler) WithGroup(name string) slog.Handler {
	if name == "" {
		return h
	}
	cp := *h
	cp.next = h.next.WithGroup(name)
	cp.groups = append(append([]string{}, h.groups...), name)
	return &cp
}
