package chat

import (
	"context"
	"errors"
	"net/url"
	"path"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/realtime"
)

// Attachment describes rich media attached to a chat message.
type Attachment struct {
	URL  string `json:"url"`
	Kind string `json:"kind"` // image | gif | sticker | file
	Name string `json:"name,omitempty"`
	Size int64  `json:"size,omitempty"`
	Mime string `json:"mime,omitempty"`
}

type Message struct {
	ID            string      `json:"id"`
	RoomID        *string     `json:"roomId,omitempty"`
	DMID          *string     `json:"dmId,omitempty"`
	Author        users.User  `json:"author"`
	Body          string      `json:"body"`
	AttachmentURL string      `json:"attachmentUrl,omitempty"`
	Attachment    *Attachment `json:"attachment,omitempty"`
	CreatedAt     time.Time   `json:"createdAt"`
	EditedAt      *time.Time  `json:"editedAt,omitempty"`
}

var (
	chatUploadURLRe = regexp.MustCompile(`^/uploads/chat/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$`)
	stickerURLRe    = regexp.MustCompile(`^sticker:[a-z0-9_-]{1,32}$`)
)

const msgCols = `m.id, m.room_id, m.dm_id, m.body, m.attachment_url, m.attachment_kind, m.attachment_name, m.attachment_size, m.attachment_mime, m.created_at, m.edited_at, u.id, u.username::text, u.display_name, u.avatar_url, u.banner_url, u.bio, u.pronouns, u.custom_status, u.accent_color, u.is_guest, u.is_superuser, u.guest_expires_at, u.last_seen_at, u.created_at`
const msgSelect = `SELECT ` + msgCols + ` FROM messages m JOIN users u ON u.id=m.author_id `

func scanMessage(row interface{ Scan(...any) error }) (Message, error) {
	var m Message
	var kind, name, mime string
	var size int64
	err := row.Scan(&m.ID, &m.RoomID, &m.DMID, &m.Body, &m.AttachmentURL, &kind, &name, &size, &mime, &m.CreatedAt, &m.EditedAt,
		&m.Author.ID, &m.Author.Username, &m.Author.DisplayName, &m.Author.AvatarURL, &m.Author.BannerURL, &m.Author.Bio, &m.Author.Pronouns, &m.Author.CustomStatus, &m.Author.AccentColor, &m.Author.IsGuest, &m.Author.IsSuperuser, &m.Author.GuestExpiresAt, &m.Author.LastSeenAt, &m.Author.CreatedAt)
	if err != nil {
		return m, err
	}
	if m.AttachmentURL != "" {
		if kind == "" {
			kind = inferLegacyKind(m.AttachmentURL)
		}
		m.Attachment = &Attachment{URL: m.AttachmentURL, Kind: kind, Name: name, Size: size, Mime: mime}
	}
	return m, nil
}

func inferLegacyKind(raw string) string {
	ext := strings.ToLower(path.Ext(strings.SplitN(raw, "?", 2)[0]))
	switch ext {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif":
		return "image"
	default:
		return "file"
	}
}

type Service struct {
	pool *pgxpool.Pool
	bus  *realtime.Bus
}

func NewService(pool *pgxpool.Pool, bus *realtime.Bus) *Service {
	return &Service{pool: pool, bus: bus}
}

func (s *Service) SetBus(bus *realtime.Bus) { s.bus = bus }

func validateContent(body string, hasAttachment bool) (string, error) {
	body = strings.TrimSpace(body)
	if len([]rune(body)) > 4000 {
		return "", apperror.ErrValidation("Message must be 4,000 characters or fewer.")
	}
	if body == "" && !hasAttachment {
		return "", apperror.ErrValidation("Message cannot be empty.")
	}
	return body, nil
}

// isAllowedGiphyURL accepts only HTTPS media URLs hosted on giphy.com or its subdomains.
func isAllowedGiphyURL(raw string) bool {
	if len(raw) > 1024 {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if host != "giphy.com" && !strings.HasSuffix(host, ".giphy.com") {
		return false
	}
	return strings.HasSuffix(strings.ToLower(u.Path), ".gif")
}

func truncateRunes(s string, max int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) > max {
		r = r[:max]
	}
	return string(r)
}

// resolveAttachment validates and canonicalises client supplied attachment metadata.
// Uploaded files are looked up server-side so names, sizes and types cannot be spoofed;
// GIFs must come from Giphy and stickers must be built-in sticker ids.
func (s *Service) resolveAttachment(ctx context.Context, att *Attachment, legacyURL string) (*Attachment, error) {
	if att != nil && strings.TrimSpace(att.URL) != "" {
		raw := strings.TrimSpace(att.URL)
		switch att.Kind {
		case "image", "file":
			match := chatUploadURLRe.FindStringSubmatch(raw)
			if match == nil {
				return nil, apperror.ErrValidation("Attachments must be uploaded before sending.")
			}
			id := match[1]
			var kind, name, mime string
			var size int64
			err := s.pool.QueryRow(ctx, `SELECT kind, name, mime, size_bytes FROM attachments WHERE id=$1`, id).Scan(&kind, &name, &mime, &size)
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, apperror.ErrValidation("That attachment is no longer available. Upload it again.")
			}
			if err != nil {
				return nil, err
			}
			if kind != att.Kind {
				return nil, apperror.ErrValidation("Attachment type does not match the uploaded file.")
			}
			return &Attachment{URL: "/uploads/chat/" + id, Kind: kind, Name: name, Size: size, Mime: mime}, nil
		case "gif":
			if !isAllowedGiphyURL(raw) {
				return nil, apperror.ErrValidation("GIFs must be chosen from Giphy.")
			}
			name := truncateRunes(att.Name, 120)
			if name == "" {
				name = "GIF"
			}
			return &Attachment{URL: raw, Kind: "gif", Name: name, Mime: "image/gif"}, nil
		case "sticker":
			if !stickerURLRe.MatchString(raw) {
				return nil, apperror.ErrValidation("Unknown sticker.")
			}
			return &Attachment{URL: raw, Kind: "sticker", Name: strings.TrimPrefix(raw, "sticker:"), Mime: "image/svg+xml"}, nil
		default:
			return nil, apperror.ErrValidation("Unsupported attachment type.")
		}
	}
	legacy := strings.TrimSpace(legacyURL)
	if legacy == "" {
		return nil, nil
	}
	if len(legacy) > 2048 {
		return nil, apperror.ErrValidation("Attachment URL is too long.")
	}
	if !strings.HasPrefix(legacy, "https://") && !strings.HasPrefix(legacy, "http://") && !strings.HasPrefix(legacy, "/uploads/") {
		return nil, apperror.ErrValidation("Attachment URL is not allowed.")
	}
	clean := strings.SplitN(strings.SplitN(legacy, "#", 2)[0], "?", 2)[0]
	name := truncateRunes(path.Base(clean), 120)
	if name == "" || name == "." || name == "/" {
		name = "Attachment"
	}
	kind := inferLegacyKind(legacy)
	mime := ""
	if kind == "image" {
		mime = "image/gif"
		if !strings.HasSuffix(strings.ToLower(clean), ".gif") {
			mime = "image/*"
		}
	}
	return &Attachment{URL: legacy, Kind: kind, Name: name, Mime: mime}, nil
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

const msgInsertSelect = `SELECT i.id, i.room_id, i.dm_id, i.body, i.attachment_url, i.attachment_kind, i.attachment_name, i.attachment_size, i.attachment_mime, i.created_at, i.edited_at, u.id, u.username::text, u.display_name, u.avatar_url, u.banner_url, u.bio, u.pronouns, u.custom_status, u.accent_color, u.is_guest, u.is_superuser, u.guest_expires_at, u.last_seen_at, u.created_at FROM inserted i JOIN users u ON u.id=i.author_id`

func (s *Service) CreateRoom(ctx context.Context, userID, roomID, body string, att *Attachment, legacyAttachmentURL string) (Message, error) {
	attachment, err := s.resolveAttachment(ctx, att, legacyAttachmentURL)
	if err != nil {
		return Message{}, err
	}
	clean, err := validateContent(body, attachment != nil)
	if err != nil {
		return Message{}, err
	}
	var urlStr, kind, name, mime string
	var size int64
	if attachment != nil {
		urlStr, kind, name, size, mime = attachment.URL, attachment.Kind, attachment.Name, attachment.Size, attachment.Mime
	}
	m, err := scanMessage(s.pool.QueryRow(ctx, `WITH inserted AS (INSERT INTO messages(room_id, author_id, body, attachment_url, attachment_kind, attachment_name, attachment_size, attachment_mime) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, room_id, dm_id, body, attachment_url, attachment_kind, attachment_name, attachment_size, attachment_mime, created_at, edited_at, author_id) `+msgInsertSelect,
		roomID, userID, clean, urlStr, kind, name, size, mime))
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

func (s *Service) CreateDM(ctx context.Context, dmID, userID, body string, att *Attachment, legacyAttachmentURL string) (Message, error) {
	attachment, err := s.resolveAttachment(ctx, att, legacyAttachmentURL)
	if err != nil {
		return Message{}, err
	}
	clean, err := validateContent(body, attachment != nil)
	if err != nil {
		return Message{}, err
	}
	var urlStr, kind, name, mime string
	var size int64
	if attachment != nil {
		urlStr, kind, name, size, mime = attachment.URL, attachment.Kind, attachment.Name, attachment.Size, attachment.Mime
	}
	m, err := scanMessage(s.pool.QueryRow(ctx, `WITH inserted AS (INSERT INTO messages(dm_id, author_id, body, attachment_url, attachment_kind, attachment_name, attachment_size, attachment_mime) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, room_id, dm_id, body, attachment_url, attachment_kind, attachment_name, attachment_size, attachment_mime, created_at, edited_at, author_id) `+msgInsertSelect,
		dmID, userID, clean, urlStr, kind, name, size, mime))
	if err != nil {
		return Message{}, err
	}
	_, _ = s.pool.Exec(ctx, `UPDATE dm_threads SET updated_at=NOW() WHERE id=$1`, dmID)
	if s.bus != nil {
		s.bus.PublishDM(ctx, dmID, "dm.message", m)
	}
	return m, nil
}
