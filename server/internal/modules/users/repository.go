package users

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/platform/apperror"
)

type Repository struct {
	pool *pgxpool.Pool
}

func NewRepository(pool *pgxpool.Pool) *Repository {
	return &Repository{pool: pool}
}

func (r *Repository) ByID(ctx context.Context, id string) (User, error) {
	u, err := Scan(r.pool.QueryRow(ctx, `SELECT `+SelectColumns+` FROM users WHERE id=$1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, apperror.ErrNotFound("User")
	}
	return u, err
}

func (r *Repository) Search(ctx context.Context, q string, limit int) ([]User, error) {
	if limit <= 0 || limit > 30 {
		limit = 20
	}
	rows, err := r.pool.Query(ctx, `SELECT `+SelectColumns+` FROM users WHERE is_guest=FALSE AND (username ILIKE '%'||$1||'%' OR display_name ILIKE '%'||$1||'%') ORDER BY username LIMIT $2`, q, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []User{}
	for rows.Next() {
		u, err := Scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (r *Repository) UpdateProfile(ctx context.Context, id string, req UpdateRequest) (User, error) {
	u, err := r.ByID(ctx, id)
	if err != nil {
		return User{}, err
	}
	if req.DisplayName != nil {
		u.DisplayName = *req.DisplayName
	}
	if req.AvatarURL != nil {
		u.AvatarURL = *req.AvatarURL
	}
	if req.BannerURL != nil {
		u.BannerURL = *req.BannerURL
	}
	if req.Bio != nil {
		u.Bio = *req.Bio
	}
	if req.Pronouns != nil {
		u.Pronouns = *req.Pronouns
	}
	if req.CustomStatus != nil {
		u.CustomStatus = *req.CustomStatus
	}
	if req.AccentColor != nil {
		u.AccentColor = *req.AccentColor
	}
	out, err := Scan(r.pool.QueryRow(ctx, `UPDATE users SET display_name=$2, avatar_url=$3, banner_url=$4, bio=$5, pronouns=$6, custom_status=$7, accent_color=$8, updated_at=NOW() WHERE id=$1 RETURNING `+SelectColumns,
		id, u.DisplayName, u.AvatarURL, u.BannerURL, u.Bio, u.Pronouns, u.CustomStatus, u.AccentColor))
	if err != nil {
		return User{}, err
	}
	return out, nil
}
