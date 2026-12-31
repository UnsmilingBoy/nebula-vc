package rooms

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"nebula/server/internal/config"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/security"
	"nebula/server/internal/realtime"
)

type Room struct {
	ID              string                 `json:"id"`
	ServerID        string                 `json:"serverId"`
	Name            string                 `json:"name"`
	Topic           string                 `json:"topic"`
	Kind            string                 `json:"kind"` // planet | moon
	ParentID        *string                `json:"parentId,omitempty"`
	Position        int                    `json:"position"`
	MaxParticipants int                    `json:"maxParticipants"`
	SpatialX        float64                `json:"spatialX"`
	SpatialY        float64                `json:"spatialY"`
	SizeTier        int                    `json:"sizeTier"`
	CreatedAt       time.Time              `json:"createdAt"`
	Participants    []realtime.Participant `json:"participants"`
	ServerIsPublic  bool                   `json:"serverIsPublic"`
	LiveKitRoom     string                 `json:"liveKitRoom"`
}

type Service struct {
	pool     *pgxpool.Pool
	rdb      *redis.Client
	presence *realtime.PresenceStore
	cfg      config.Config
}

func NewService(pool *pgxpool.Pool, rdb *redis.Client, presence *realtime.PresenceStore, cfg config.Config) *Service {
	return &Service{pool: pool, rdb: rdb, presence: presence, cfg: cfg}
}

var defaultMoonPool = []string{"Luna", "Phobos", "Titan", "Europa", "Io", "Enceladus", "Triton", "Deimos", "Rhea", "Charon", "Ganymede", "Miranda"}

// ZonePlacement resolves a room (planet surface or moon) to the shared LiveKit SFU room
// of its parent planet plus the participant's zone metadata.
func ZonePlacement(r Room) (zoneID, parentPlanetID, zoneKind, liveKitRoom string) {
	zoneID = r.ID
	parentPlanetID = r.ID
	zoneKind = "planet"
	if r.ParentID != nil && *r.ParentID != "" {
		parentPlanetID = *r.ParentID
		zoneKind = "moon"
	}
	liveKitRoom = "nebula_room_" + strings.ReplaceAll(parentPlanetID, "-", "")
	return
}

const roomSelect = `SELECT r.id, r.server_id, r.name, r.topic, r.kind, r.parent_id, r.position, r.max_participants, r.spatial_x, r.spatial_y, r.size_tier, r.created_at, s.is_public
	FROM rooms r JOIN servers s ON s.id = r.server_id`

func scanRoom(row interface{ Scan(...any) error }) (Room, error) {
	var r Room
	err := row.Scan(&r.ID, &r.ServerID, &r.Name, &r.Topic, &r.Kind, &r.ParentID, &r.Position, &r.MaxParticipants, &r.SpatialX, &r.SpatialY, &r.SizeTier, &r.CreatedAt, &r.ServerIsPublic)
	r.LiveKitRoom = "nebula_room_" + strings.ReplaceAll(r.ID, "-", "")
	r.Participants = []realtime.Participant{}
	return r, err
}

func (s *Service) Get(ctx context.Context, roomID string) (Room, error) {
	r, err := scanRoom(s.pool.QueryRow(ctx, roomSelect+` WHERE r.id=$1`, roomID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Room{}, apperror.ErrNotFound("Room")
	}
	if err == nil {
		if list, pErr := s.presence.List(ctx, r.ID); pErr == nil {
			r.Participants = list
		}
	}
	return r, err
}

func (s *Service) CanViewServer(ctx context.Context, serverID, userID string) (bool, error) {
	var public bool
	err := s.pool.QueryRow(ctx, `SELECT is_public FROM servers WHERE id=$1`, serverID).Scan(&public)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, apperror.ErrNotFound("Server")
	}
	if err != nil {
		return false, err
	}
	if public {
		return true, nil
	}
	var member bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM server_members WHERE server_id=$1 AND user_id=$2)`, serverID, userID).Scan(&member); err != nil {
		return false, err
	}
	if member {
		return true, nil
	}
	granted, err := s.rdb.Exists(ctx, "nebula:access:server:"+serverID+":"+userID).Result()
	return granted > 0, err
}

func (s *Service) CanAccess(ctx context.Context, userID, roomID string, isGuest bool) bool {
	var serverID string
	err := s.pool.QueryRow(ctx, `SELECT server_id FROM rooms WHERE id=$1`, roomID).Scan(&serverID)
	if err != nil {
		return false
	}
	ok, err := s.CanViewServer(ctx, serverID, userID)
	if err != nil || ok {
		return ok
	}
	// Also honor room/planet-level invite grants issued by GrantByInvite.
	granted, err := s.rdb.Exists(ctx, "nebula:access:room:"+roomID+":"+userID).Result()
	return err == nil && granted > 0
}

func (s *Service) ListByServer(ctx context.Context, serverID, userID string) ([]Room, error) {
	allowed, err := s.CanViewServer(ctx, serverID, userID)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, apperror.ErrForbidden("This server's planets are private. Visit with a valid invite code first.")
	}
	rows, err := s.pool.Query(ctx, roomSelect+` WHERE r.server_id=$1 ORDER BY (r.parent_id IS NOT NULL), r.position, r.name`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Room{}
	for rows.Next() {
		r, err := scanRoom(rows)
		if err != nil {
			return nil, err
		}
		if list, pErr := s.presence.List(ctx, r.ID); pErr == nil {
			r.Participants = list
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func normalizeMoonNames(moonNames []string, seedOffset int) ([]string, error) {
	out := make([]string, 0, 3)
	seen := map[string]bool{}
	for _, m := range moonNames {
		m = strings.TrimSpace(m)
		if m == "" {
			continue
		}
		if n := len([]rune(m)); n < 2 || n > 32 {
			return nil, apperror.ErrValidation("Moon names must be between 2 and 32 characters.")
		}
		if !seen[m] {
			seen[m] = true
			out = append(out, m)
		}
	}
	for i := 0; len(out) < 3 && i < len(defaultMoonPool)*2; i++ {
		candidate := defaultMoonPool[(seedOffset+i)%len(defaultMoonPool)]
		if !seen[candidate] {
			seen[candidate] = true
			out = append(out, candidate)
		}
	}
	if len(out) != 3 {
		return nil, apperror.ErrValidation("Every planet needs exactly three distinct moon names.")
	}
	return out, nil
}

// Create creates a planet plus its three moons atomically.
func (s *Service) Create(ctx context.Context, userID string, isGuest bool, serverID, name, topic string, moonNames []string) (Room, error) {
	if isGuest {
		return Room{}, apperror.ErrGuestLimit("Guests cannot create planets.")
	}
	var canCreate bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(
		SELECT 1 FROM servers sv
		WHERE sv.id=$1 AND (
			sv.owner_id=$2
			OR EXISTS(SELECT 1 FROM server_members sm WHERE sm.server_id=sv.id AND sm.user_id=$2 AND sm.role='admin')
			OR EXISTS(SELECT 1 FROM users u WHERE u.id=$2 AND u.is_superuser=TRUE AND u.is_guest=FALSE)
		)
	)`, serverID, userID).Scan(&canCreate); err != nil {
		return Room{}, err
	}
	if !canCreate {
		return Room{}, apperror.ErrForbidden("Only server admins can create planets.")
	}
	name = strings.TrimSpace(name)
	if len([]rune(name)) < 2 || len([]rune(name)) > 48 {
		return Room{}, apperror.ErrValidation("Planet name must be 2-48 characters.")
	}
	if len([]rune(topic)) > 160 {
		return Room{}, apperror.ErrValidation("Planet topic must be 160 characters or fewer.")
	}
	var planetCount int
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM rooms WHERE server_id=$1 AND parent_id IS NULL`, serverID).Scan(&planetCount)
	if planetCount >= 40 {
		return Room{}, apperror.ErrValidation("Server planet limit (40) reached.")
	}
	moons, err := normalizeMoonNames(moonNames, planetCount*3)
	if err != nil {
		return Room{}, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Room{}, err
	}
	defer tx.Rollback(ctx)

	angle := float64(planetCount%5) * 1.256
	dist := 420.0 + float64(planetCount/5)*300
	id := ""
	err = tx.QueryRow(ctx, `INSERT INTO rooms(server_id, name, topic, kind, position, spatial_x, spatial_y, size_tier, created_by) VALUES($1,$2,$3,'planet',$4,$5,$6,2,$7) RETURNING id`,
		serverID, name, strings.TrimSpace(topic), planetCount, dist*cos(angle), dist*sin(angle), userID).Scan(&id)
	if err != nil {
		return Room{}, mapUniqueErr(err, "planet")
	}
	for i, mn := range moons {
		if _, err := tx.Exec(ctx, `INSERT INTO rooms(server_id, name, topic, kind, parent_id, position, spatial_x, spatial_y, size_tier) VALUES($1,$2,'','moon',$3,$4,0,0,1)`,
			serverID, mn, id, i); err != nil {
			return Room{}, mapUniqueErr(err, "moon")
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Room{}, err
	}
	return s.Get(ctx, id)
}

func mapUniqueErr(err error, kind string) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return apperror.ErrConflict("A " + kind + " with that name already exists here.")
	}
	return err
}

func (s *Service) GrantByInvite(ctx context.Context, roomID, inviteCode string, userID string) error {
	code := ""
	err := s.pool.QueryRow(ctx, `SELECT s.invite_code FROM rooms r JOIN servers s ON s.id=r.server_id WHERE r.id=$1`, roomID).Scan(&code)
	if err != nil {
		return apperror.ErrNotFound("Room")
	}
	if strings.TrimSpace(inviteCode) == "" || !strings.EqualFold(code, strings.TrimSpace(inviteCode)) {
		return apperror.ErrForbidden("Invalid invite code for this room.")
	}
	return s.rdb.Set(ctx, "nebula:access:room:"+roomID+":"+userID, 1, 2*time.Hour).Err()
}

type TokenResponse struct {
	Token          string `json:"token"`
	URL            string `json:"url"`
	Room           string `json:"room"` // parent planet's LiveKit room
	RoomID         string `json:"roomId"`
	ZoneID         string `json:"zoneId"`
	ParentPlanetID string `json:"parentPlanetId"`
	ZoneKind       string `json:"zoneKind"`
	Identity       string `json:"identity"`
	IsGuest        bool   `json:"isGuest"`
}

func (s *Service) VoiceToken(ctx context.Context, userID, username, displayName, avatarURL string, isGuest bool, guestExpiresAt *time.Time, roomID string, canPublish bool, inviteCode string) (TokenResponse, error) {
	r, err := s.Get(ctx, roomID)
	if err != nil {
		return TokenResponse{}, err
	}
	allowed := s.CanAccess(ctx, userID, roomID, isGuest)
	if !allowed && inviteCode != "" {
		if err := s.GrantByInvite(ctx, roomID, inviteCode, userID); err == nil {
			allowed = true
		}
	}
	if !allowed {
		return TokenResponse{}, apperror.ErrForbidden("You do not have access to this part of the solar system.")
	}
	zoneID, parentPlanetID, zoneKind, lkRoomName := ZonePlacement(r)

	// Capacity counts everyone sharing this zone.
	list, err := s.presence.List(ctx, zoneID)
	currentCount := len(list)
	alreadyThere := false
	for _, p := range list {
		if p.UserID == userID {
			alreadyThere = true
			break
		}
	}
	maxCap := r.MaxParticipants
	if zoneKind == "moon" && maxCap > 32 {
		maxCap = 32
	}
	if currentCount >= maxCap && !alreadyThere {
		return TokenResponse{}, apperror.New(409, "ROOM_FULL", "This space is full.")
	}

	ttl := 6 * time.Hour
	if isGuest && guestExpiresAt != nil && guestExpiresAt.Sub(time.Now()) < ttl {
		ttl = time.Until(*guestExpiresAt)
		if ttl < time.Minute {
			return TokenResponse{}, apperror.ErrUnauthorized("Guest session expired.")
		}
	}
	metadata := map[string]any{
		"userId": userID, "zoneId": zoneID, "parentPlanetId": parentPlanetID,
		"zoneKind": zoneKind, "roomId": zoneID, "guest": isGuest, "avatarUrl": avatarURL,
	}
	token, err := security.SignLiveKit(s.cfg.LiveKitAPIKey, s.cfg.LiveKitAPISecret, userID, displayName, lkRoomName, canPublish, metadata, ttl)
	if err != nil {
		return TokenResponse{}, apperror.Wrap(err, 500, "TOKEN_ERROR", "Could not mint media token.")
	}
	return TokenResponse{
		Token: token, URL: s.cfg.LiveKitPublicURL, Room: lkRoomName,
		RoomID: zoneID, ZoneID: zoneID, ParentPlanetID: parentPlanetID, ZoneKind: zoneKind,
		Identity: userID, IsGuest: isGuest,
	}, nil
}

// Delete removes a planet (and cascades to its moons, chats and queues). Admins/superusers only.
func (s *Service) Delete(ctx context.Context, userID string, isGuest bool, roomID string) error {
	if isGuest {
		return apperror.ErrGuestLimit("Guests cannot delete planets.")
	}
	var serverID string
	var isMoon bool
	err := s.pool.QueryRow(ctx, `SELECT server_id, (parent_id IS NOT NULL) FROM rooms WHERE id=$1`, roomID).Scan(&serverID, &isMoon)
	if errors.Is(err, pgx.ErrNoRows) {
		return apperror.ErrNotFound("Planet")
	}
	if err != nil {
		return err
	}
	if isMoon {
		return apperror.ErrValidation("Moons belong to their planet; delete the planet instead.")
	}
	var ok bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(
		SELECT 1 FROM servers sv WHERE sv.id=$1 AND (
			sv.owner_id=$2
			OR EXISTS(SELECT 1 FROM server_members sm WHERE sm.server_id=sv.id AND sm.user_id=$2 AND sm.role='admin')
			OR EXISTS(SELECT 1 FROM users u WHERE u.id=$2 AND u.is_superuser=TRUE)
		)
	)`, serverID, userID).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return apperror.ErrForbidden("Only server admins can delete planets.")
	}
	_, err = s.pool.Exec(ctx, `DELETE FROM rooms WHERE id=$1`, roomID)
	return err
}
