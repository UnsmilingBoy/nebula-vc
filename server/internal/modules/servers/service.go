package servers

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
	"nebula/server/internal/platform/apperror"
)

type Service struct {
	pool *pgxpool.Pool
	rdb  *redis.Client
}

func NewService(pool *pgxpool.Pool, rdb *redis.Client) *Service {
	return &Service{pool: pool, rdb: rdb}
}

var nonSlug = regexp.MustCompile(`[^a-z0-9]+`)

func randomCode(n int) string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, n)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(b)
}

func slugify(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = nonSlug.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if s == "" {
		s = "server"
	}
	if len(s) > 40 {
		s = s[:40]
	}
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	return fmt.Sprintf("%s-%s", s, hex.EncodeToString(b))
}

const serverSelect = `SELECT s.id, s.name, s.slug, s.description, s.icon_url, s.is_public, s.invite_code, s.owner_id,
	COALESCE(sm.role, ''), (sm.user_id IS NOT NULL) AS joined,
	(SELECT COUNT(*) FROM server_members sm2 WHERE sm2.server_id = s.id) AS member_count, s.created_at
	FROM servers s
	LEFT JOIN server_members sm ON sm.server_id = s.id AND sm.user_id = $1`

func scanServer(row interface{ Scan(...any) error }) (Server, error) {
	var s Server
	err := row.Scan(&s.ID, &s.Name, &s.Slug, &s.Description, &s.IconURL, &s.IsPublic, &s.InviteCode, &s.OwnerID, &s.Role, &s.Joined, &s.MemberCount, &s.CreatedAt)
	return s, err
}

func (s *Service) ListVisible(ctx context.Context, userID string) ([]Server, error) {
	rows, err := s.pool.Query(ctx, serverSelect+` WHERE s.is_public = TRUE OR sm.user_id IS NOT NULL ORDER BY (sm.user_id IS NOT NULL) DESC, s.name`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Server{}
	for rows.Next() {
		v, err := scanServer(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Service) Discover(ctx context.Context, userID string) ([]Server, error) {
	rows, err := s.pool.Query(ctx, serverSelect+` WHERE s.is_public = TRUE ORDER BY member_count DESC, s.created_at`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Server{}
	for rows.Next() {
		v, err := scanServer(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Service) ResolveInvite(ctx context.Context, userID, code string) (Server, error) {
	v, err := scanServer(s.pool.QueryRow(ctx, serverSelect+` WHERE upper(s.invite_code)=upper($2) OR lower(s.slug)=lower($2)`, userID, strings.TrimSpace(code)))
	if errors.Is(err, pgx.ErrNoRows) {
		return Server{}, apperror.ErrNotFound("Server invite")
	}
	return v, err
}

func (s *Service) Get(ctx context.Context, serverID, userID string) (Server, error) {
	v, err := scanServer(s.pool.QueryRow(ctx, serverSelect+` WHERE s.id=$2`, userID, serverID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Server{}, apperror.ErrNotFound("Server")
	}
	return v, err
}

func (s *Service) Create(ctx context.Context, ownerID, name, description string, isPublic bool, iconURL string) (Server, error) {
	name = strings.TrimSpace(name)
	if len([]rune(name)) < 2 || len([]rune(name)) > 64 {
		return Server{}, apperror.ErrValidation("Server name must be 2-64 characters.")
	}
	if len([]rune(description)) > 300 {
		return Server{}, apperror.ErrValidation("Server description must be 300 characters or fewer.")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Server{}, err
	}
	defer tx.Rollback(ctx)

	id := ""
	err = tx.QueryRow(ctx, `INSERT INTO servers(name, slug, description, icon_url, is_public, invite_code, owner_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
		name, slugify(name), description, iconURL, isPublic, randomCode(8), ownerID).Scan(&id)
	if err != nil {
		return Server{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO server_members(server_id, user_id, role) VALUES($1,$2,'owner')`, id, ownerID); err != nil {
		return Server{}, err
	}
	var planetID string
	if err := tx.QueryRow(ctx, `INSERT INTO rooms(server_id, name, topic, kind, position, spatial_x, spatial_y, size_tier, created_by) VALUES($1,'Jupiter','Surface hears all three moons · moons hear only their own group','planet',0,0,0,3,$2) RETURNING id`, id, ownerID).Scan(&planetID); err != nil {
		return Server{}, err
	}
	for idx, mn := range []string{"Io", "Europa", "Ganymede"} {
		if _, err := tx.Exec(ctx, `INSERT INTO rooms(server_id, name, topic, kind, parent_id, position, spatial_x, spatial_y, size_tier) VALUES($1,$2,'','moon',$3,$4,0,0,1)`, id, mn, planetID, idx); err != nil {
			return Server{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Server{}, err
	}
	return s.Get(ctx, id, ownerID)
}

func (s *Service) Join(ctx context.Context, userID string, isGuest bool, serverID, inviteCode string) (Server, error) {
	if isGuest {
		return Server{}, apperror.ErrGuestLimit("Guests can visit but cannot become permanent members. Sign in with an account to join.")
	}
	srv, err := s.Get(ctx, serverID, userID)
	if err != nil {
		return Server{}, err
	}
	if !srv.Joined && !srv.IsPublic && srv.InviteCode != strings.TrimSpace(inviteCode) {
		return Server{}, apperror.ErrForbidden("This server is private. Provide a valid invite code.")
	}
	if _, err := s.pool.Exec(ctx, `INSERT INTO server_members(server_id, user_id, role) VALUES($1,$2,'member') ON CONFLICT (server_id, user_id) DO NOTHING`, serverID, userID); err != nil {
		return Server{}, err
	}
	return s.Get(ctx, serverID, userID)
}

// Visit grants temporary room access without creating a persistent server_members row.
// Guests on private servers present an invite code and receive a 2-hour access grant.
func (s *Service) Visit(ctx context.Context, userID string, serverID, inviteCode string) (Server, error) {
	srv, err := s.Get(ctx, serverID, userID)
	if err != nil {
		return Server{}, err
	}
	if !srv.IsPublic && srv.InviteCode != strings.TrimSpace(inviteCode) && !srv.Joined {
		return Server{}, apperror.ErrForbidden("This server is private. Provide an invite code to visit.")
	}
	return srv, s.rdb.Set(ctx, "nebula:access:server:"+serverID+":"+userID, 1, 2*time.Hour).Err()
}

func (s *Service) Leave(ctx context.Context, userID, serverID string) error {
	srv, err := s.Get(ctx, serverID, userID)
	if err != nil {
		return err
	}
	if srv.OwnerID == userID {
		return apperror.ErrConflict("You own this server. Transfer ownership or delete the server instead.")
	}
	_, err = s.pool.Exec(ctx, `DELETE FROM server_members WHERE server_id=$1 AND user_id=$2`, serverID, userID)
	return err
}

func (s *Service) Members(ctx context.Context, serverID, userID string) ([]Member, error) {
	var canView bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM servers s WHERE s.id=$1 AND (s.is_public OR EXISTS(SELECT 1 FROM server_members sm WHERE sm.server_id=s.id AND sm.user_id=$2)))`, serverID, userID).Scan(&canView); err != nil {
		return nil, err
	}
	if !canView {
		return nil, apperror.ErrForbidden("Join the server to view its member list.")
	}
	rows, err := s.pool.Query(ctx, `SELECT u.id, u.username::text, u.display_name, u.avatar_url, u.accent_color, u.custom_status, sm.role, sm.joined_at FROM server_members sm JOIN users u ON u.id=sm.user_id WHERE sm.server_id=$1 ORDER BY CASE sm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.display_name LIMIT 500`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.UserID, &m.Username, &m.DisplayName, &m.AvatarURL, &m.AccentColor, &m.CustomStatus, &m.Role, &m.JoinedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// SeedDefaults creates a starter public community if the instance has no servers yet.
func (s *Service) SeedDefaults(ctx context.Context) error {
	var count int
	if err := s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM servers`).Scan(&count); err != nil || count > 0 {
		return err
	}
	hash, _ := bcrypt.GenerateFromPassword([]byte(randomCode(32)), 10)
	ownerID := ""
	err := s.pool.QueryRow(ctx, `INSERT INTO users(username, display_name, password_hash, accent_color, bio) VALUES('nebula_system','Nebula',$1,'#B6F23A','Official Nebula system account') ON CONFLICT (username) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING id`, string(hash)).Scan(&ownerID)
	if err != nil {
		return err
	}
	serverID := ""
	err = s.pool.QueryRow(ctx, `INSERT INTO servers(name, slug, description, is_public, invite_code, owner_id) VALUES('Nebula Commons','nebula-commons','Public lounge for music, code, cinema nights, and late-night talk.', TRUE, 'NEBULA', $1) ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name RETURNING id`, ownerID).Scan(&serverID)
	if err != nil {
		return err
	}
	_, _ = s.pool.Exec(ctx, `INSERT INTO server_members(server_id, user_id, role) VALUES($1,$2,'owner') ON CONFLICT DO NOTHING`, serverID, ownerID)
	planets := []struct {
		name, topic string
		x, y        float64
		size        int
		moons       [3]string
		moonTopics  [3]string
	}{
		{"Jupiter", "Main hangout · sit on the planet to hear all moons, or step onto one to focus", 0, 0, 3,
			[3]string{"Io", "Europa", "Ganymede"},
			[3]string{"Dota & co-op squads · comms stay on this moon", "Book club & deep conversations", "Music requests and late-night chill"}},
		{"Saturn", "Ringed planet · cinema nights and long-form talks", -360, -165, 2,
			[3]string{"Titan", "Enceladus", "Rhea"},
			[3]string{"Movie premieres & synced IFrame watch parties", "Quiet podcasts & audiobooks", "Philosophy and late-night debates"}},
		{"Neptune", "Deep blue outer system · gaming and dev squads", 360, -165, 2,
			[3]string{"Triton", "Proteus", "Nereid"},
			[3]string{"MMO & co-op raids", "Code review & pair programming", "Chill creative projects"}},
		{"Uranus", "Ice giant · side projects and music labs", -280, 250, 2,
			[3]string{"Miranda", "Titania", "Oberon"},
			[3]string{"Indie dev & modding", "Synth & sound design", "Art and worldbuilding"}},
		{"Pluto", "Small, cozy Kuiper-belt corner for close friends", 280, 250, 1,
			[3]string{"Charon", "Nix", "Hydra"},
			[3]string{"Close friends voice chat", "Study together in silence", "Late-night insomnia club"}},
	}
	for i, p := range planets {
		var planetID string
		err := s.pool.QueryRow(ctx, `INSERT INTO rooms(server_id, name, topic, kind, position, spatial_x, spatial_y, size_tier, created_by) VALUES($1,$2,$3,'planet',$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
			serverID, p.name, p.topic, i, p.x, p.y, p.size, ownerID).Scan(&planetID)
		if err != nil {
			// Existing planet (idempotent seed): fetch its ID.
			err = s.pool.QueryRow(ctx, `SELECT id FROM rooms WHERE server_id=$1 AND name=$2 AND parent_id IS NULL`, serverID, p.name).Scan(&planetID)
			if err != nil {
				return err
			}
		}
		for mIdx, moonName := range p.moons {
			_, err := s.pool.Exec(ctx, `INSERT INTO rooms(server_id, name, topic, kind, parent_id, position, spatial_x, spatial_y, size_tier) VALUES($1,$2,$3,'moon',$4,$5,0,0,1) ON CONFLICT DO NOTHING`,
				serverID, moonName, p.moonTopics[mIdx], planetID, mIdx)
			if err != nil {
				return err
			}
		}
	}
	// Seed a verified-embeddable starter track into Jupiter's music bot (embeddings verified).
	_, _ = s.pool.Exec(ctx, `
		WITH r AS (SELECT id FROM rooms WHERE server_id=$1 AND name='Jupiter' AND parent_id IS NULL),
		ins AS (
			INSERT INTO bot_items(room_id, source_type, source_id, title, thumbnail_url, kind, added_by, added_by_name, position)
			SELECT id, 'youtube', '60ItHLz5WEA', 'Alan Walker - Faded', 'https://i.ytimg.com/vi/60ItHLz5WEA/hqdefault.jpg', 'video', $2, 'Nebula', 1 FROM r
			WHERE NOT EXISTS (SELECT 1 FROM bot_items b WHERE b.room_id = r.id)
			RETURNING id, room_id
		)
		INSERT INTO room_bot_state(room_id, current_item_id, is_playing, position_ms, started_at)
		SELECT room_id, id, TRUE, 0, NOW() FROM ins
		ON CONFLICT (room_id) DO NOTHING`, serverID, ownerID)
	return nil
}
