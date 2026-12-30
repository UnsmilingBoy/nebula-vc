package chat

import (
	"context"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/realtime"
)

type Message struct {
	ID            string     `json:"id"`
	RoomID        *string    `json:"roomId,omitempty"`
	DMID          *string    `json:"dmId,omitempty"`
	Author        users.User `json:"author"`
	Body          string     `json:"body"`
	AttachmentURL string     `json:"attachmentUrl,omitempty"`
	CreatedAt     time.Time  `json:"createdAt"`
	EditedAt      *time.Time `json:"editedAt,omitempty"`
}

const msgSelect = `SELECT m.id, m.room_id, m.dm_id, m.body, m.attachment_url, m.created_at, m.edited_at, u.id, u.username::text, u.display_name, u.avatar_url, u.banner_url, u.bio, u.pronouns, u.custom_status, u.accent_color, u.is_guest, u.is_superuser, u.guest_expires_at, u.last_seen_at, u.created_at FROM messages m JOIN users u ON u.id=m.author_id `

func scanMessage(row interface{ Scan(...any) error }) (Message, error) {
	var m Message
	err := row.Scan(&m.ID, &m.RoomID, &m.DMID, &m.Body, &m.AttachmentURL, &m.CreatedAt, &m.EditedAt,
		&m.Author.ID, &m.Author.Username, &m.Author.DisplayName, &m.Author.AvatarURL, &m.Author.BannerURL, &m.Author.Bio, &m.Author.Pronouns, &m.Author.CustomStatus, &m.Author.AccentColor, &m.Author.IsGuest, &m.Author.IsSuperuser, &m.Author.GuestExpiresAt, &m.Author.LastSeenAt, &m.Author.CreatedAt)
	return m, err
}

type Service struct {
	pool *pgxpool.Pool
	bus  *realtime.Bus
}

func NewService(pool *pgxpool.Pool, bus *realtime.Bus) *Service {
	return &Service{pool: pool, bus: bus}
}

func (s *Service) SetBus(bus *realtime.Bus) { s.bus = bus }

func validateContent(body, attachmentURL string) (string, error) {
	body = strings.TrimSpace(body)
	if len([]rune(body)) > 4000 {
		return "", apperror.ErrValidation("Message must be 4,000 characters or fewer.")
	}
	if len(attachmentURL) > 2048 {
		return "", apperror.ErrValidation("Attachment URL is too long.")
	}
	if body == "" && attachmentURL == "" {
		return "", apperror.ErrValidation("Message cannot be empty.")
	}
	if body == "" {
		body = "Shared an attachment"
	}
	return body, nil
}

func (s *Service) ListRoom(ctx context.Context, roomID, before string, limit int) ([]Message, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	var rows pgxRows
	var err error
	if before != "" {
		ts, parseErr := time.Parse(time.RFC3339Nano, before)
		if parseErr != nil {
			return nil, apperror.ErrValidation("Invalid cursor.")
		}
		rows, err = s.pool.Query(ctx, msgSelect+` WHERE m.room_id=$1 AND m.created_at < $2 ORDER BY m.created_at DESC LIMIT $3`, roomID, ts, limit)
	} else {
		rows, err = s.pool.Query(ctx, msgSelect+` WHERE m.room_id=$1 ORDER BY m.created_at DESC LIMIT $2`, roomID, limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Message{}
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	// Return chronological order for rendering.
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, rows.Err()
}

type pgxRows interface {
	Next() bool
	Scan(dest ...any) error
	Close()
	Err() error
}

const msgInsertSelect = `SELECT i.id, i.room_id, i.dm_id, i.body, i.attachment_url, i.created_at, i.edited_at, u.id, u.username::text, u.display_name, u.avatar_url, u.banner_url, u.bio, u.pronouns, u.custom_status, u.accent_color, u.is_guest, u.is_superuser, u.guest_expires_at, u.last_seen_at, u.created_at FROM inserted i JOIN users u ON u.id=i.author_id`

func (s *Service) CreateRoom(ctx context.Context, userID, roomID, body, attachmentURL string) (Message, error) {
	clean, err := validateContent(body, attachmentURL)
	if err != nil {
		return Message{}, err
	}
	m, err := scanMessage(s.pool.QueryRow(ctx, `WITH inserted AS (INSERT INTO messages(room_id, author_id, body, attachment_url) VALUES($1,$2,$3,$4) RETURNING id, room_id, dm_id, body, attachment_url, created_at, edited_at, author_id) `+msgInsertSelect, roomID, userID, clean, attachmentURL))
	if err != nil {
		return Message{}, err
	}
	if s.bus != nil {
		s.bus.PublishRoom(ctx, roomID, "message.created", m)
	}
	return m, nil
}

func (s *Service) ListDM(ctx context.Context, dmID string, limit int) ([]Message, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := s.pool.Query(ctx, msgSelect+` WHERE m.dm_id=$1 ORDER BY m.created_at DESC LIMIT $2`, dmID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Message{}
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, rows.Err()
}

func (s *Service) CreateDM(ctx context.Context, dmID, userID, body, attachmentURL string) (Message, error) {
	clean, err := validateContent(body, attachmentURL)
	if err != nil {
		return Message{}, err
	}
	m, err := scanMessage(s.pool.QueryRow(ctx, `WITH inserted AS (INSERT INTO messages(dm_id, author_id, body, attachment_url) VALUES($1,$2,$3,$4) RETURNING id, room_id, dm_id, body, attachment_url, created_at, edited_at, author_id) `+msgInsertSelect, dmID, userID, clean, attachmentURL))
	if err != nil {
		return Message{}, err
	}
	_, _ = s.pool.Exec(ctx, `UPDATE dm_threads SET updated_at=NOW() WHERE id=$1`, dmID)
	if s.bus != nil {
		s.bus.PublishDM(ctx, dmID, "dm.message", m)
	}
	return m, nil
}
