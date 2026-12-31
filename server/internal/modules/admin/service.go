package admin

import (
	"context"
	"log/slog"
	"runtime"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"nebula/server/internal/modules/bot"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/logbuf"
)

type Service struct {
	pool    *pgxpool.Pool
	rdb     *redis.Client
	logs    *logbuf.Buffer
	bot     *bot.Service
	started time.Time
}

func NewService(pool *pgxpool.Pool, rdb *redis.Client, logs *logbuf.Buffer, botSvc *bot.Service) *Service {
	return &Service{pool: pool, rdb: rdb, logs: logs, bot: botSvc, started: time.Now()}
}

func (s *Service) isSuperuser(ctx context.Context, userID string) bool {
	if s.pool == nil || userID == "" {
		return false
	}
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND is_superuser=TRUE AND is_guest=FALSE)`, userID).Scan(&ok)
	return err == nil && ok
}

func (s *Service) requireSuperuser(ctx context.Context, actorID string) error {
	if !s.isSuperuser(ctx, actorID) {
		return apperror.ErrForbidden("Only a superuser can use the admin panel.")
	}
	return nil
}

type SystemInfo struct {
	UptimeSeconds int64   `json:"uptimeSeconds"`
	Now           string  `json:"now"`
	GoVersion     string  `json:"goVersion"`
	NumCPU        int     `json:"numCpu"`
	Goroutines    int     `json:"goroutines"`
	MemoryAllocMB float64 `json:"memoryAllocMb"`
	MemorySysMB   float64 `json:"memorySysMb"`
}

type Counts struct {
	UsersTotal      int `json:"usersTotal"`
	UsersRegistered int `json:"usersRegistered"`
	UsersGuests     int `json:"usersGuests"`
	Superusers      int `json:"superusers"`
	UsersOnline     int `json:"usersOnline"`
	Servers         int `json:"servers"`
	Rooms           int `json:"rooms"`
	ActiveRooms     int `json:"activeRooms"`
	Messages        int `json:"messages"`
	BotItems        int `json:"botItems"`
}

type Health struct {
	DatabaseOK        bool    `json:"databaseOk"`
	DatabaseLatencyMs float64 `json:"databaseLatencyMs"`
	RedisOK           bool    `json:"redisOk"`
	RedisLatencyMs    float64 `json:"redisLatencyMs"`
}

type MusicInfo struct {
	CachedFiles int              `json:"cachedFiles"`
	CacheBytes  int64            `json:"cacheBytes"`
	MaxBytes    int64            `json:"maxBytes"`
	JobsRunning int              `json:"jobsRunning"`
	Proxy       bot.ProxySummary `json:"proxy"`
}

type Overview struct {
	System SystemInfo `json:"system"`
	Counts Counts     `json:"counts"`
	Health Health     `json:"health"`
	Music  MusicInfo  `json:"music"`
}

func (s *Service) presenceStats(ctx context.Context) (online, activeRooms int) {
	if s.rdb == nil {
		return 0, 0
	}
	seen := map[string]struct{}{}
	var cursor uint64
	for {
		keys, next, err := s.rdb.Scan(ctx, cursor, "nebula:presence:*", 500).Result()
		if err != nil {
			break
		}
		for _, k := range keys {
			parts := strings.Split(k, ":")
			if len(parts) >= 4 {
				online++
				seen[parts[2]] = struct{}{}
			}
		}
		cursor = next
		if cursor == 0 {
			break
		}
	}
	return online, len(seen)
}

func (s *Service) Overview(ctx context.Context, actorID string) (Overview, error) {
	if err := s.requireSuperuser(ctx, actorID); err != nil {
		return Overview{}, err
	}
	var out Overview
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	out.System = SystemInfo{
		UptimeSeconds: int64(time.Since(s.started).Seconds()),
		Now:           time.Now().UTC().Format(time.RFC3339),
		GoVersion:     runtime.Version(),
		NumCPU:        runtime.NumCPU(),
		Goroutines:    runtime.NumGoroutine(),
		MemoryAllocMB: round2(float64(ms.Alloc) / (1024 * 1024)),
		MemorySysMB:   round2(float64(ms.Sys) / (1024 * 1024)),
	}

	pctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	t0 := time.Now()
	if err := s.pool.Ping(pctx); err == nil {
		out.Health.DatabaseOK = true
		out.Health.DatabaseLatencyMs = round2(float64(time.Since(t0).Microseconds()) / 1000)
	}
	t1 := time.Now()
	if s.rdb != nil && s.rdb.Ping(pctx).Err() == nil {
		out.Health.RedisOK = true
		out.Health.RedisLatencyMs = round2(float64(time.Since(t1).Microseconds()) / 1000)
	}

	err := s.pool.QueryRow(ctx, `
		SELECT
			(SELECT count(*) FROM users),
			(SELECT count(*) FROM users WHERE NOT is_guest),
			(SELECT count(*) FROM users WHERE is_guest),
			(SELECT count(*) FROM users WHERE is_superuser AND NOT is_guest),
			(SELECT count(*) FROM servers),
			(SELECT count(*) FROM rooms),
			(SELECT count(*) FROM messages),
			(SELECT count(*) FROM bot_items)`,
	).Scan(
		&out.Counts.UsersTotal, &out.Counts.UsersRegistered, &out.Counts.UsersGuests, &out.Counts.Superusers,
		&out.Counts.Servers, &out.Counts.Rooms, &out.Counts.Messages, &out.Counts.BotItems,
	)
	if err != nil {
		return Overview{}, err
	}
	out.Counts.UsersOnline, out.Counts.ActiveRooms = s.presenceStats(ctx)

	if s.bot != nil {
		st := s.bot.MP3CacheStats()
		out.Music = MusicInfo{
			CachedFiles: st.Files, CacheBytes: st.Bytes, MaxBytes: st.MaxBytes, JobsRunning: st.JobsRunning,
			Proxy: s.bot.ProxySummary(),
		}
	}
	return out, nil
}

func round2(v float64) float64 {
	return float64(int64(v*100+0.5)) / 100
}

type LogsResult struct {
	Items      []logbuf.Entry `json:"items"`
	BufferSize int            `json:"bufferSize"`
	Capacity   int            `json:"capacity"`
}

func (s *Service) Logs(ctx context.Context, actorID string, limit int, level, query string) (LogsResult, error) {
	if err := s.requireSuperuser(ctx, actorID); err != nil {
		return LogsResult{}, err
	}
	if limit <= 0 {
		limit = 200
	}
	if limit > 1000 {
		limit = 1000
	}
	return LogsResult{Items: s.logs.Snapshot(limit, level, query), BufferSize: s.logs.Len(), Capacity: 2000}, nil
}

type ServerInfo struct {
	ID               string    `json:"id"`
	Name             string    `json:"name"`
	IsPublic         bool      `json:"isPublic"`
	InviteCode       string    `json:"inviteCode"`
	OwnerUsername    string    `json:"ownerUsername"`
	OwnerDisplayName string    `json:"ownerDisplayName"`
	MemberCount      int       `json:"memberCount"`
	RoomCount        int       `json:"roomCount"`
	CreatedAt        time.Time `json:"createdAt"`
}

func (s *Service) Servers(ctx context.Context, actorID string) ([]ServerInfo, error) {
	if err := s.requireSuperuser(ctx, actorID); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT s.id::text, s.name, s.is_public, s.invite_code,
			COALESCE(u.username::text, ''), COALESCE(u.display_name, ''), s.created_at,
			(SELECT count(*) FROM server_members sm WHERE sm.server_id = s.id),
			(SELECT count(*) FROM rooms r WHERE r.server_id = s.id)
		FROM servers s LEFT JOIN users u ON u.id = s.owner_id
		ORDER BY s.created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ServerInfo{}
	for rows.Next() {
		var v ServerInfo
		if err := rows.Scan(&v.ID, &v.Name, &v.IsPublic, &v.InviteCode, &v.OwnerUsername, &v.OwnerDisplayName, &v.CreatedAt, &v.MemberCount, &v.RoomCount); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

type CacheClearResult struct {
	FilesRemoved int               `json:"filesRemoved"`
	BytesFreed   int64             `json:"bytesFreed"`
	Music        bot.MP3CacheStats `json:"music"`
}

func (s *Service) ClearMP3Cache(ctx context.Context, actorID string) (CacheClearResult, error) {
	if err := s.requireSuperuser(ctx, actorID); err != nil {
		return CacheClearResult{}, err
	}
	if s.bot == nil {
		return CacheClearResult{}, apperror.ErrInternal()
	}
	files, bytes, err := s.bot.ClearMP3Cache()
	if err != nil {
		return CacheClearResult{}, err
	}
	slog.Info("admin action: cleared mp3 cache", "actor", actorID, "files", files, "bytes", bytes)
	return CacheClearResult{FilesRemoved: files, BytesFreed: bytes, Music: s.bot.MP3CacheStats()}, nil
}
