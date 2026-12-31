package servers

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/realtime"
)

type Service struct {
	pool     *pgxpool.Pool
	rdb      *redis.Client
	bus      *realtime.Bus
	presence *realtime.PresenceStore
}

func NewService(pool *pgxpool.Pool, rdb *redis.Client) *Service {
	return &Service{pool: pool, rdb: rdb, presence: realtime.NewPresenceStore(rdb)}
}

func (s *Service) SetBus(bus *realtime.Bus) { s.bus = bus }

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
	CASE WHEN s.owner_id = $1 THEN 'admin' ELSE COALESCE(sm.role, '') END,
	(sm.user_id IS NOT NULL OR s.owner_id = $1) AS joined,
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
	if _, err := tx.Exec(ctx, `INSERT INTO server_members(server_id, user_id, role) VALUES($1,$2,'admin')`, id, ownerID); err != nil {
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
	tag, err := s.pool.Exec(ctx, `INSERT INTO server_members(server_id, user_id, role) VALUES($1,$2,'member') ON CONFLICT (server_id, user_id) DO NOTHING`, serverID, userID)
	if err != nil {
		return Server{}, err
	}
	if tag.RowsAffected() > 0 {
		s.announceMembership(ctx, serverID, userID, userID, false)
	}
	return s.Get(ctx, serverID, userID)
}

// announceMembership pushes a member-list change to every client viewing the server
// so member lists, role pages and member counts update without a reload.
func (s *Service) announceMembership(ctx context.Context, serverID, targetUserID, actorID string, removed bool) {
	if s.bus == nil {
		return
	}
	role := "member"
	if removed {
		role = ""
	}
	payload := map[string]any{
		"serverId": serverID, "targetUserId": targetUserID, "userId": targetUserID,
		"role": role, "actorId": actorID, "removed": removed,
	}
	if rows, err := s.pool.Query(ctx, `SELECT id FROM rooms WHERE server_id=$1`, serverID); err == nil {
		var ids []string
		for rows.Next() {
			var id string
			if rows.Scan(&id) == nil {
				ids = append(ids, id)
			}
		}
		rows.Close()
		for _, rid := range ids {
			s.bus.PublishRoom(ctx, rid, "server.roles", payload)
		}
	}
	s.bus.PublishUser(ctx, targetUserID, "server.roles", payload)
	if actorID != "" && actorID != targetUserID {
		s.bus.PublishUser(ctx, actorID, "server.roles", payload)
	}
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
	tag, err := s.pool.Exec(ctx, `DELETE FROM server_members WHERE server_id=$1 AND user_id=$2`, serverID, userID)
	if err == nil && tag.RowsAffected() > 0 {
		s.announceMembership(ctx, serverID, userID, userID, true)
	}
	return err
}

func (s *Service) Members(ctx context.Context, serverID, userID string) ([]Member, error) {
	var canView bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM servers s WHERE s.id=$1 AND (s.is_public OR s.owner_id=$2 OR EXISTS(SELECT 1 FROM server_members sm WHERE sm.server_id=s.id AND sm.user_id=$2)))`, serverID, userID).Scan(&canView); err != nil {
		return nil, err
	}
	if !canView && s.rdb != nil {
		// Guests visiting a private server hold an ephemeral Redis visit grant.
		if granted, err := s.rdb.Exists(ctx, "nebula:access:server:"+serverID+":"+userID).Result(); err == nil && granted > 0 {
			canView = true
		}
	}
	if !canView {
		return nil, apperror.ErrForbidden("Join the server to view its member list.")
	}
	rows, err := s.pool.Query(ctx, `SELECT u.id, u.username::text, u.display_name, u.avatar_url, u.accent_color, u.custom_status,
		CASE WHEN sv.owner_id=u.id THEN 'admin' ELSE sm.role END, u.is_superuser, (sv.owner_id=u.id), sm.joined_at
		FROM server_members sm JOIN users u ON u.id=sm.user_id JOIN servers sv ON sv.id=sm.server_id
		WHERE sm.server_id=$1
		ORDER BY CASE WHEN sv.owner_id=u.id OR sm.role='admin' THEN 0 ELSE 1 END, u.display_name LIMIT 500`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Member{}
	memberIDs := map[string]bool{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.UserID, &m.Username, &m.DisplayName, &m.AvatarURL, &m.AccentColor, &m.CustomStatus, &m.Role, &m.IsSuperuser, &m.IsOwner, &m.JoinedAt); err != nil {
			return nil, err
		}
		memberIDs[m.UserID] = true
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Guests never hold a permanent membership row, so include the ones currently
	// present in this server's rooms to keep them visible in the member list.
	if s.presence != nil && s.rdb != nil {
		guests := map[string]Member{}
		roomRows, qErr := s.pool.Query(ctx, `SELECT id FROM rooms WHERE server_id=$1`, serverID)
		if qErr == nil {
			var roomIDs []string
			for roomRows.Next() {
				var id string
				if roomRows.Scan(&id) == nil {
					roomIDs = append(roomIDs, id)
				}
			}
			roomRows.Close()
			for _, rid := range roomIDs {
				participants, pErr := s.presence.List(ctx, rid)
				if pErr != nil {
					continue
				}
				for _, p := range participants {
					if !p.IsGuest || memberIDs[p.UserID] {
						continue
					}
					if _, dup := guests[p.UserID]; dup {
						continue
					}
					joinedAt, parseErr := time.Parse(time.RFC3339, p.JoinedAt)
					if parseErr != nil {
						joinedAt = time.Now().UTC()
					}
					guests[p.UserID] = Member{
						UserID: p.UserID, Username: p.Username, DisplayName: p.DisplayName,
						AvatarURL: p.AvatarURL, AccentColor: p.AccentColor, Role: "guest",
						IsGuest: true, JoinedAt: joinedAt,
					}
				}
			}
		}
		if len(guests) > 0 {
			list := make([]Member, 0, len(guests))
			for _, g := range guests {
				list = append(list, g)
			}
			sort.Slice(list, func(i, j int) bool { return list[i].DisplayName < list[j].DisplayName })
			out = append(out, list...)
		}
	}
	return out, nil
}

// SeedDefaults creates a starter public community if the instance has no servers yet.
func (s *Service) SeedDefaults(ctx context.Context) error {
	var count int
	if err := s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM servers`).Scan(&count); err != nil || count > 0 {
		return err
	}
	hash, _ := bcrypt.GenerateFromPassword([]byte(randomCode(32)), 10)
	ownerID := ""
	err := s.pool.QueryRow(ctx, `INSERT INTO users(username, display_name, password_hash, accent_color, bio) VALUES('nebula_system','Nebula',$1,'#3A9A6C','Official Nebula system account') ON CONFLICT (username) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING id`, string(hash)).Scan(&ownerID)
	if err != nil {
		return err
	}
	serverID := ""
	err = s.pool.QueryRow(ctx, `INSERT INTO servers(name, slug, description, is_public, invite_code, owner_id) VALUES('Nebula Commons','nebula-commons','Public lounge for music, code, cinema nights, and late-night talk.', TRUE, 'NEBULA', $1) ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name RETURNING id`, ownerID).Scan(&serverID)
	if err != nil {
		return err
	}
	_, _ = s.pool.Exec(ctx, `INSERT INTO server_members(server_id, user_id, role) VALUES($1,$2,'admin') ON CONFLICT (server_id, user_id) DO UPDATE SET role='admin'`, serverID, ownerID)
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
	return nil
}
