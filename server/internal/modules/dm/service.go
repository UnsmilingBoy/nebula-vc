package dm

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/config"
	"nebula/server/internal/modules/chat"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/security"
	"nebula/server/internal/realtime"
)

type Thread struct {
	ID           string        `json:"id"`
	IsGroup      bool          `json:"isGroup"`
	Title        string        `json:"title"`
	Participants []users.User  `json:"participants"`
	UpdatedAt    time.Time     `json:"updatedAt"`
	LastMessage  *chat.Message `json:"lastMessage,omitempty"`
}

type Service struct {
	pool *pgxpool.Pool
	chat *chat.Service
	cfg  config.Config
	bus  *realtime.Bus
}

func NewService(pool *pgxpool.Pool, chatSvc *chat.Service, cfg config.Config, bus *realtime.Bus) *Service {
	return &Service{pool: pool, chat: chatSvc, cfg: cfg, bus: bus}
}

func (s *Service) SetBus(bus *realtime.Bus) { s.bus = bus }

func (s *Service) CanAccess(ctx context.Context, userID, dmID string) bool {
	var ok bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM dm_participants WHERE dm_id=$1 AND user_id=$2)`, dmID, userID).Scan(&ok); err != nil {
		return false
	}
	return ok
}

func (s *Service) participants(ctx context.Context, dmID string) ([]users.User, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+users.SelectColumns+` FROM dm_participants dp JOIN users u ON u.id=dp.user_id WHERE dp.dm_id=$1 ORDER BY u.display_name`, dmID)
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
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *Service) ListThreads(ctx context.Context, userID string) ([]Thread, error) {
	rows, err := s.pool.Query(ctx, `SELECT t.id, t.is_group, t.title, t.updated_at FROM dm_threads t JOIN dm_participants p ON p.dm_id=t.id WHERE p.user_id=$1 ORDER BY t.updated_at DESC LIMIT 100`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	threads := []Thread{}
	for rows.Next() {
		var t Thread
		if err := rows.Scan(&t.ID, &t.IsGroup, &t.Title, &t.UpdatedAt); err != nil {
			return nil, err
		}
		threads = append(threads, t)
	}
	for i := range threads {
		parts, err := s.participants(ctx, threads[i].ID)
		if err != nil {
			return nil, err
		}
		threads[i].Participants = parts
		msgs, err := s.chat.ListDM(ctx, threads[i].ID, 1)
		if err == nil && len(msgs) > 0 {
			threads[i].LastMessage = &msgs[len(msgs)-1]
		}
	}
	return threads, nil
}

func (s *Service) OpenDirect(ctx context.Context, userID, targetID, targetUsername string) (Thread, error) {
	if targetID == "" && targetUsername != "" {
		if err := s.pool.QueryRow(ctx, `SELECT id FROM users WHERE lower(username)=lower($1) AND is_guest=FALSE`, strings.TrimSpace(targetUsername)).Scan(&targetID); err != nil {
			return Thread{}, apperror.ErrNotFound("User")
		}
	}
	if targetID == "" || targetID == userID {
		return Thread{}, apperror.ErrValidation("Choose another user to message.")
	}
	var targetExists bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND is_guest=FALSE)`, targetID).Scan(&targetExists); err != nil || !targetExists {
		return Thread{}, apperror.ErrNotFound("User")
	}
	var dmID string
	err := s.pool.QueryRow(ctx, `SELECT dm_id FROM dm_participants WHERE user_id IN ($1,$2) GROUP BY dm_id HAVING COUNT(DISTINCT user_id)=2 AND (SELECT COUNT(*) FROM dm_participants x WHERE x.dm_id=dm_participants.dm_id)=2 AND (SELECT is_group FROM dm_threads WHERE id=dm_participants.dm_id)=FALSE LIMIT 1`, userID, targetID).Scan(&dmID)
	if errors.Is(err, pgx.ErrNoRows) {
		tx, txErr := s.pool.Begin(ctx)
		if txErr != nil {
			return Thread{}, txErr
		}
		defer tx.Rollback(ctx)
		if err := tx.QueryRow(ctx, `INSERT INTO dm_threads(is_group, title, created_by) VALUES(FALSE,'',$1) RETURNING id`, userID).Scan(&dmID); err != nil {
			return Thread{}, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO dm_participants(dm_id, user_id) VALUES($1,$2),($1,$3) ON CONFLICT DO NOTHING`, dmID, userID, targetID); err != nil {
			return Thread{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return Thread{}, err
		}
	} else if err != nil {
		return Thread{}, err
	}
	return s.getThread(ctx, dmID)
}

func (s *Service) getThread(ctx context.Context, dmID string) (Thread, error) {
	var t Thread
	err := s.pool.QueryRow(ctx, `SELECT id, is_group, title, updated_at FROM dm_threads WHERE id=$1`, dmID).Scan(&t.ID, &t.IsGroup, &t.Title, &t.UpdatedAt)
	if err != nil {
		return Thread{}, err
	}
	parts, err := s.participants(ctx, dmID)
	t.Participants = parts
	msgs, err2 := s.chat.ListDM(ctx, dmID, 1)
	if err2 == nil && len(msgs) > 0 {
		t.LastMessage = &msgs[len(msgs)-1]
	}
	return t, err
}

func (s *Service) CreateGroup(ctx context.Context, userID, title string, memberIDs []string) (Thread, error) {
	if len(memberIDs) < 2 || len(memberIDs) > 20 {
		return Thread{}, apperror.ErrValidation("Group DMs need between 2 and 20 other people.")
	}
	title = strings.TrimSpace(title)
	if len([]rune(title)) > 64 {
		return Thread{}, apperror.ErrValidation("Group name must be 64 characters or fewer.")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Thread{}, err
	}
	defer tx.Rollback(ctx)
	var dmID string
	if err := tx.QueryRow(ctx, `INSERT INTO dm_threads(is_group, title, created_by) VALUES(TRUE,$1,$2) RETURNING id`, title, userID).Scan(&dmID); err != nil {
		return Thread{}, err
	}
	ids := append([]string{userID}, memberIDs...)
	for _, uid := range ids {
		if _, err := tx.Exec(ctx, `INSERT INTO dm_participants(dm_id, user_id) SELECT $1, id FROM users WHERE id=$2 AND is_guest=FALSE ON CONFLICT DO NOTHING`, dmID, uid); err != nil {
			return Thread{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Thread{}, err
	}
	t, err := s.getThread(ctx, dmID)
	for _, u := range t.Participants {
		if s.bus != nil {
			s.bus.PublishUser(ctx, u.ID, "dm.thread", t)
		}
	}
	return t, err
}

func (s *Service) CallToken(ctx context.Context, userID, displayName, avatarURL, dmID string) (map[string]any, error) {
	if !s.CanAccess(ctx, userID, dmID) {
		return nil, apperror.ErrForbidden("You are not a participant in this conversation.")
	}
	lkRoom := "nebula_dm_" + strings.ReplaceAll(dmID, "-", "")
	token, err := security.SignLiveKit(s.cfg.LiveKitAPIKey, s.cfg.LiveKitAPISecret, userID, displayName, lkRoom, true, map[string]any{"userId": userID, "dmId": dmID, "avatarUrl": avatarURL}, 6*time.Hour)
	if err != nil {
		return nil, err
	}
	if s.bus != nil {
		if parts, err := s.participants(ctx, dmID); err == nil {
			for _, u := range parts {
				if u.ID != userID {
					s.bus.PublishUser(ctx, u.ID, "dm.call", map[string]any{"dmId": dmID, "from": displayName, "fromUserId": userID})
				}
			}
		}
	}
	return map[string]any{"token": token, "url": s.cfg.LiveKitPublicURL, "room": lkRoom, "dmId": dmID}, nil
}
