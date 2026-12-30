package friends

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/realtime"
)

type Service struct {
	pool     *pgxpool.Pool
	presence *realtime.PresenceStore
	bus      *realtime.Bus
}

func NewService(pool *pgxpool.Pool, presence *realtime.PresenceStore) *Service {
	return &Service{pool: pool, presence: presence}
}

func (s *Service) SetBus(bus *realtime.Bus) { s.bus = bus }

const friendUserColumns = `u.id, u.username::text, u.display_name, u.avatar_url, u.banner_url, u.bio, u.pronouns, u.custom_status, u.accent_color, u.is_guest, u.is_superuser, u.guest_expires_at, u.last_seen_at, u.created_at`

func (s *Service) List(ctx context.Context, userID string) ([]users.User, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+friendUserColumns+`
		FROM friends f JOIN users u ON u.id = f.friend_id
		WHERE f.user_id = $1
		ORDER BY u.display_name ASC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []users.User{}
	for rows.Next() {
		u, err := users.Scan(rows)
		if err != nil {
			return nil, err
		}
		u.IsOnline = s.isOnline(ctx, u)
		out = append(out, u)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].IsOnline != out[j].IsOnline {
			return out[i].IsOnline
		}
		return strings.ToLower(out[i].DisplayName) < strings.ToLower(out[j].DisplayName)
	})
	return out, rows.Err()
}

func (s *Service) isOnline(ctx context.Context, u users.User) bool {
	if s.presence != nil && s.presence.IsOnline(ctx, u.ID) {
		return true
	}
	return time.Since(u.LastSeenAt) < 5*time.Minute
}

// Add creates a mutual friendship immediately (both directions in one transaction).
func (s *Service) Add(ctx context.Context, userID, targetUserID, targetUsername string) ([]users.User, error) {
	targetID, err := s.resolveTarget(ctx, targetUserID, targetUsername)
	if err != nil {
		return nil, err
	}
	if targetID == userID {
		return nil, apperror.ErrValidation("You cannot add yourself as a friend.")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `INSERT INTO friends(user_id, friend_id) VALUES($1,$2),($2,$1) ON CONFLICT (user_id, friend_id) DO NOTHING`, userID, targetID); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	if s.bus != nil {
		var actorName string
		_ = s.pool.QueryRow(ctx, `SELECT display_name FROM users WHERE id=$1`, userID).Scan(&actorName)
		s.bus.PublishUser(ctx, userID, "friend.updated", map[string]any{"actorId": userID, "friendId": targetID, "added": true})
		s.bus.PublishUser(ctx, targetID, "friend.updated", map[string]any{"actorId": userID, "actorName": actorName, "friendId": userID, "added": true})
	}
	return s.List(ctx, userID)
}

func (s *Service) Remove(ctx context.Context, userID, targetID string) ([]users.User, error) {
	if targetID == "" || targetID == userID {
		return s.List(ctx, userID)
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM friends WHERE (user_id=$1 AND friend_id=$2) OR (user_id=$2 AND friend_id=$1)`, userID, targetID)
	if err != nil {
		return nil, err
	}
	if s.bus != nil {
		var actorName string
		_ = s.pool.QueryRow(ctx, `SELECT display_name FROM users WHERE id=$1`, userID).Scan(&actorName)
		s.bus.PublishUser(ctx, userID, "friend.updated", map[string]any{"actorId": userID, "friendId": targetID, "added": false})
		s.bus.PublishUser(ctx, targetID, "friend.updated", map[string]any{"actorId": userID, "actorName": actorName, "friendId": userID, "added": false})
	}
	return s.List(ctx, userID)
}

func (s *Service) resolveTarget(ctx context.Context, targetID, username string) (string, error) {
	var id string
	var err error
	if strings.TrimSpace(targetID) != "" {
		err = s.pool.QueryRow(ctx, `SELECT id FROM users WHERE id=$1`, strings.TrimSpace(targetID)).Scan(&id)
	} else {
		err = s.pool.QueryRow(ctx, `SELECT id FROM users WHERE username=$1`, strings.TrimSpace(username)).Scan(&id)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return "", apperror.ErrNotFound("User")
	}
	return id, err
}
