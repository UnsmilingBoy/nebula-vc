package auth

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
	"nebula/server/internal/config"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/security"
)

var usernameRe = regexp.MustCompile(`^[A-Za-z0-9_]{3,32}$`)
var accentPalette = []string{"#3A9A6C", "#7DD3FC", "#C4B5FD", "#FDA4AF", "#FCD34D", "#6EE7B7", "#F9A8D4"}

type AuthResponse struct {
	AccessToken  string            `json:"accessToken"`
	RefreshToken string            `json:"refreshToken"`
	ExpiresIn    int               `json:"expiresIn"`
	User         users.User        `json:"user"`
	Session      users.SessionInfo `json:"session"`
}

type Service struct {
	pool *pgxpool.Pool
	cfg  config.Config
}

func NewService(pool *pgxpool.Pool, cfg config.Config) *Service {
	return &Service{pool: pool, cfg: cfg}
}

func randomToken(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func cleanNickname(s string) (string, error) {
	s = strings.TrimSpace(s)
	// Strip invisible/control characters to prevent spoofing.
	s = strings.Map(func(r rune) rune {
		if r < 32 || (r >= 0x200B && r <= 0x200F) || r == 0xFEFF {
			return -1
		}
		return r
	}, s)
	n := len([]rune(s))
	if n < 2 || n > 32 {
		return "", apperror.ErrValidation("Nickname must be between 2 and 32 characters.")
	}
	return s, nil
}

func (s *Service) issuePair(ctx context.Context, u users.User, ua string) (AuthResponse, error) {
	now := time.Now()
	refreshTTL := s.cfg.RefreshTokenTTL
	if u.IsGuest && u.GuestExpiresAt != nil {
		remaining := u.GuestExpiresAt.Sub(now)
		if remaining <= 0 {
			return AuthResponse{}, apperror.ErrUnauthorized("Guest session has expired.")
		}
		if remaining < refreshTTL {
			refreshTTL = remaining
		}
	}
	accessTTL := s.cfg.AccessTokenTTL
	if u.IsGuest && u.GuestExpiresAt != nil && u.GuestExpiresAt.Sub(now) < accessTTL {
		accessTTL = u.GuestExpiresAt.Sub(now)
	}
	p := security.Principal{UserID: u.ID, Username: u.Username, DisplayName: u.DisplayName, IsGuest: u.IsGuest, ExpiresAt: now.Add(accessTTL)}
	access, err := security.SignAccess(s.cfg.JWTSecret, p, accessTTL)
	if err != nil {
		return AuthResponse{}, apperror.Wrap(err, 500, "INTERNAL_ERROR", "Could not sign access token.")
	}
	refresh := randomToken(32)
	_, err = s.pool.Exec(ctx, `INSERT INTO refresh_tokens(user_id, token_hash, user_agent, expires_at) VALUES($1,$2,$3,$4)`,
		u.ID, security.HashToken(refresh), ua[:min(len(ua), 200)], now.Add(refreshTTL))
	if err != nil {
		return AuthResponse{}, err
	}
	limits := []string{}
	if u.IsGuest {
		limits = users.GuestLimits()
	}
	return AuthResponse{
		AccessToken: access, RefreshToken: refresh,
		ExpiresIn: int(time.Until(now.Add(accessTTL)).Seconds()),
		User:      u,
		Session:   users.SessionInfo{IsGuest: u.IsGuest, ExpiresAt: u.GuestExpiresAt, Limits: limits},
	}, nil
}

func (s *Service) Guest(ctx context.Context, nickname, ua string) (AuthResponse, error) {
	name, err := cleanNickname(nickname)
	if err != nil {
		return AuthResponse{}, err
	}
	exp := time.Now().UTC().Add(s.cfg.GuestSessionTTL)
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	username := "guest_" + hex.EncodeToString(b)
	accent := accentPalette[int(time.Now().UnixNano())%len(accentPalette)]
	u, err := users.Scan(s.pool.QueryRow(ctx, `INSERT INTO users(username, display_name, is_guest, guest_expires_at, accent_color) VALUES($1,$2,TRUE,$3,$4) RETURNING `+users.SelectColumns,
		username, name, exp, accent))
	if err != nil {
		return AuthResponse{}, err
	}
	return s.issuePair(ctx, u, ua)
}

func (s *Service) Register(ctx context.Context, username, displayName, password, ua string) (AuthResponse, error) {
	username = strings.ToLower(strings.TrimSpace(username))
	if !usernameRe.MatchString(username) {
		return AuthResponse{}, apperror.ErrValidation("Username must be 3-32 letters, numbers, or underscores.")
	}
	displayName = strings.TrimSpace(displayName)
	if displayName == "" {
		displayName = username
	}
	if n := len([]rune(displayName)); n < 1 || n > 32 {
		return AuthResponse{}, apperror.ErrValidation("Display name must be 1-32 characters.")
	}
	if len(password) < 10 || len(password) > 128 {
		return AuthResponse{}, apperror.ErrValidation("Password must be between 10 and 128 characters.")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	if err != nil {
		return AuthResponse{}, err
	}
	u, err := users.Scan(s.pool.QueryRow(ctx, `INSERT INTO users(username, display_name, password_hash) VALUES($1,$2,$3) RETURNING `+users.SelectColumns,
		username, displayName, string(hash)))
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return AuthResponse{}, apperror.ErrConflict("That username is already taken.")
		}
		return AuthResponse{}, err
	}
	// First human-registered account on an instance with no superuser yet becomes
	// its initial superuser (unless superuser usernames are explicitly pinned via env).
	u = s.ensureConfiguredSuperuser(ctx, u)
	if !u.IsSuperuser && strings.ToLower(u.Username) != "nebula_system" && len(s.cfg.SuperuserUsernames) == 0 && strings.TrimSpace(s.cfg.SeedAdminUsername) == "" {
		var hasSuper bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE is_superuser=TRUE AND username <> 'nebula_system')`).Scan(&hasSuper); err == nil && !hasSuper {
			if refreshed, err := users.Scan(s.pool.QueryRow(ctx, `UPDATE users SET is_superuser=TRUE WHERE id=$1 RETURNING `+users.SelectColumns, u.ID)); err == nil {
				u = refreshed
			}
		}
	}
	return s.issuePair(ctx, u, ua)
}

func (s *Service) Login(ctx context.Context, username, password, ua string) (AuthResponse, error) {
	username = strings.ToLower(strings.TrimSpace(username))
	var hash string
	row := s.pool.QueryRow(ctx, `SELECT `+users.SelectColumns+`, COALESCE(password_hash, '') FROM users WHERE username=$1`, username)
	var full users.User
	err := row.Scan(&full.ID, &full.Username, &full.DisplayName, &full.AvatarURL, &full.BannerURL, &full.Bio, &full.Pronouns, &full.CustomStatus, &full.AccentColor, &full.IsGuest, &full.IsSuperuser, &full.GuestExpiresAt, &full.LastSeenAt, &full.CreatedAt, &hash)
	if errors.Is(err, pgx.ErrNoRows) || hash == "" {
		return AuthResponse{}, apperror.ErrUnauthorized("Incorrect username or password.")
	}
	if err != nil {
		return AuthResponse{}, err
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
		return AuthResponse{}, apperror.ErrUnauthorized("Incorrect username or password.")
	}
	_, _ = s.pool.Exec(ctx, `UPDATE users SET last_seen_at=NOW() WHERE id=$1`, full.ID)
	full = s.ensureConfiguredSuperuser(ctx, full)
	return s.issuePair(ctx, full, ua)
}

func (s *Service) Refresh(ctx context.Context, refreshToken, ua string) (AuthResponse, error) {
	if refreshToken == "" {
		return AuthResponse{}, apperror.ErrUnauthorized("Refresh token missing.")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AuthResponse{}, err
	}
	defer tx.Rollback(ctx)

	var tokenID string
	var userID string
	var expiresAt time.Time
	err = tx.QueryRow(ctx, `SELECT id, user_id, expires_at FROM refresh_tokens WHERE token_hash=$1 AND revoked_at IS NULL FOR UPDATE`, security.HashToken(refreshToken)).Scan(&tokenID, &userID, &expiresAt)
	if errors.Is(err, pgx.ErrNoRows) || time.Now().After(expiresAt) {
		return AuthResponse{}, apperror.ErrUnauthorized("Session expired. Please sign in again.")
	}
	if err != nil {
		return AuthResponse{}, err
	}
	u, err := users.Scan(tx.QueryRow(ctx, `SELECT `+users.SelectColumns+` FROM users WHERE id=$1`, userID))
	if err != nil {
		return AuthResponse{}, err
	}
	// Apply env superuser list on refresh too (tx query).
	if !u.IsGuest {
		name := strings.ToLower(u.Username)
		match := (s.cfg.SeedAdminUsername != "" && name == strings.ToLower(strings.TrimSpace(s.cfg.SeedAdminUsername)))
		for _, n := range s.cfg.SuperuserUsernames {
			if strings.ToLower(strings.TrimSpace(n)) == name {
				match = true
			}
		}
		if match {
			_, _ = tx.Exec(ctx, `UPDATE users SET is_superuser=TRUE WHERE id=$1`, u.ID)
			u.IsSuperuser = true
		}
	}
	if u.IsGuest && u.GuestExpiresAt != nil && time.Now().After(*u.GuestExpiresAt) {
		return AuthResponse{}, apperror.ErrUnauthorized("Your 2-hour guest session has ended. Create a free account to stay.")
	}
	if _, err := tx.Exec(ctx, `UPDATE refresh_tokens SET revoked_at=NOW() WHERE id=$1`, tokenID); err != nil {
		return AuthResponse{}, err
	}
	// issuePair runs against pool outside tx; create inline within tx to keep atomicity.
	resp, err := s.issuePairInTx(ctx, tx, u, ua)
	if err != nil {
		return AuthResponse{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AuthResponse{}, err
	}
	return resp, nil
}

func (s *Service) issuePairInTx(ctx context.Context, tx pgx.Tx, u users.User, ua string) (AuthResponse, error) {
	now := time.Now()
	refreshTTL := s.cfg.RefreshTokenTTL
	if u.IsGuest && u.GuestExpiresAt != nil {
		if u.GuestExpiresAt.Sub(now) < refreshTTL {
			refreshTTL = u.GuestExpiresAt.Sub(now)
		}
	}
	accessTTL := s.cfg.AccessTokenTTL
	if u.IsGuest && u.GuestExpiresAt != nil && u.GuestExpiresAt.Sub(now) < accessTTL {
		accessTTL = u.GuestExpiresAt.Sub(now)
	}
	access, err := security.SignAccess(s.cfg.JWTSecret, security.Principal{UserID: u.ID, Username: u.Username, DisplayName: u.DisplayName, IsGuest: u.IsGuest, ExpiresAt: now.Add(accessTTL)}, accessTTL)
	if err != nil {
		return AuthResponse{}, err
	}
	refresh := randomToken(32)
	if _, err := tx.Exec(ctx, `INSERT INTO refresh_tokens(user_id, token_hash, user_agent, expires_at) VALUES($1,$2,$3,$4)`, u.ID, security.HashToken(refresh), ua[:min(len(ua), 200)], now.Add(refreshTTL)); err != nil {
		return AuthResponse{}, err
	}
	limits := []string{}
	if u.IsGuest {
		limits = users.GuestLimits()
	}
	return AuthResponse{AccessToken: access, RefreshToken: refresh, ExpiresIn: int(accessTTL.Seconds()), User: u,
		Session: users.SessionInfo{IsGuest: u.IsGuest, ExpiresAt: u.GuestExpiresAt, Limits: limits}}, nil
}

func (s *Service) Logout(ctx context.Context, refreshToken string) error {
	if refreshToken != "" {
		_, err := s.pool.Exec(ctx, `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at, NOW()) WHERE token_hash=$1`, security.HashToken(refreshToken))
		return err
	}
	return nil
}
