package auth

import (
	"context"
	"strings"

	"nebula/server/internal/modules/users"
)

// ensureConfiguredSuperuser promotes accounts named in SUPERUSER_USERNAMES / SEED_ADMIN_USERNAME
// on login and registration, so env-based superuser assignment always applies to fresh tokens.
func (s *Service) ensureConfiguredSuperuser(ctx context.Context, u users.User) users.User {
	if u.IsGuest || u.IsSuperuser {
		return u
	}
	name := strings.ToLower(u.Username)
	want := name == strings.ToLower(strings.TrimSpace(s.cfg.SeedAdminUsername)) && name != ""
	if !want {
		for _, n := range s.cfg.SuperuserUsernames {
			if strings.ToLower(strings.TrimSpace(n)) == name && name != "" {
				want = true
				break
			}
		}
	}
	if !want {
		return u
	}
	if refreshed, err := users.Scan(s.pool.QueryRow(ctx, `UPDATE users SET is_superuser=TRUE WHERE id=$1 RETURNING `+users.SelectColumns, u.ID)); err == nil {
		return refreshed
	}
	return u
}
