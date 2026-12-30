package servers

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
)

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

func validRole(role string) bool { return role == "admin" || role == "member" }

func (s *Service) IsSuperuser(ctx context.Context, userID string) bool {
	if userID == "" {
		return false
	}
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND is_superuser=TRUE AND is_guest=FALSE)`, userID).Scan(&ok)
	return err == nil && ok
}

// RoleOf returns the effective server role ('admin', 'member', or ”) and whether the user is a member.
func (s *Service) RoleOf(ctx context.Context, serverID, userID string) (string, bool) {
	var role string
	var isMember bool
	err := s.pool.QueryRow(ctx, `SELECT CASE WHEN s.owner_id=$2 THEN 'admin' ELSE COALESCE(sm.role, '') END,
		(sm.user_id IS NOT NULL OR s.owner_id=$2)
		FROM servers s LEFT JOIN server_members sm ON sm.server_id=s.id AND sm.user_id=$2
		WHERE s.id=$1`, serverID, userID).Scan(&role, &isMember)
	if err != nil {
		return "", false
	}
	return role, isMember
}

// CanManage returns true when the user may manage server roles/settings (server admin or instance superuser).
func (s *Service) CanManage(ctx context.Context, serverID, userID string) bool {
	if userID == "" {
		return false
	}
	if s.IsSuperuser(ctx, userID) {
		return true
	}
	role, _ := s.RoleOf(ctx, serverID, userID)
	return role == "admin"
}

func (s *Service) resolveUserID(ctx context.Context, userID, username string) (string, error) {
	ref := strings.TrimSpace(userID)
	if ref == "" {
		ref = strings.TrimSpace(username)
	}
	if ref == "" {
		return "", apperror.ErrValidation("Provide a username or user ID.")
	}
	var id string
	var err error
	if uuidRe.MatchString(ref) {
		err = s.pool.QueryRow(ctx, `SELECT id FROM users WHERE id=$1`, ref).Scan(&id)
	} else {
		ref = strings.TrimPrefix(ref, "@")
		err = s.pool.QueryRow(ctx, `SELECT id FROM users WHERE username=$1`, strings.ToLower(ref)).Scan(&id)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return "", apperror.ErrNotFound("User")
	}
	return id, err
}

func (s *Service) publishRolesChanged(ctx context.Context, serverID, targetUserID, role string, actorID string, removed bool) {
	if s.bus == nil {
		return
	}
	payload := map[string]any{
		"serverId": serverID, "targetUserId": targetUserID, "userId": targetUserID,
		"role": role, "actorId": actorID, "removed": removed,
	}
	rows, err := s.pool.Query(ctx, `SELECT id FROM rooms WHERE server_id=$1`, serverID)
	if err == nil {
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
	s.bus.PublishUser(ctx, actorID, "server.roles", payload)
}

// SetMemberRole sets a target user's server role to admin or member.
// Server admins may promote/demote existing members (except the server creator).
// Superusers may also grant roles to registered non-members in any server.
func (s *Service) SetMemberRole(ctx context.Context, actorID, serverID, targetUserID, role string) ([]Member, error) {
	role = strings.ToLower(strings.TrimSpace(role))
	if !validRole(role) {
		return nil, apperror.ErrValidation("Role must be either 'admin' or 'member'.")
	}
	var actorGuest bool
	_ = s.pool.QueryRow(ctx, `SELECT is_guest FROM users WHERE id=$1`, actorID).Scan(&actorGuest)
	if actorGuest {
		return nil, apperror.ErrGuestLimit("Guests cannot manage server roles.")
	}
	actorSuper := s.IsSuperuser(ctx, actorID)
	actorRole, _ := s.RoleOf(ctx, serverID, actorID)
	if !actorSuper && actorRole != "admin" {
		return nil, apperror.ErrForbidden("Only server admins or the superuser can change roles.")
	}

	var ownerID string
	if err := s.pool.QueryRow(ctx, `SELECT owner_id FROM servers WHERE id=$1`, serverID).Scan(&ownerID); errors.Is(err, pgx.ErrNoRows) {
		return nil, apperror.ErrNotFound("Server")
	} else if err != nil {
		return nil, err
	}

	if targetUserID == ownerID {
		if role != "admin" {
			return nil, apperror.ErrValidation("The server creator always stays an admin of this server.")
		}
	} else if !actorSuper {
		// Non-superuser admins can only change existing members.
		var memberExists bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM server_members WHERE server_id=$1 AND user_id=$2)`, serverID, targetUserID).Scan(&memberExists); err != nil || !memberExists {
			return nil, apperror.ErrValidation("That user is not a member of this server. Only the superuser can grant roles to non-members.")
		}
		// Admins cannot demote another superuser (unless creator, handled above).
		if s.IsSuperuser(ctx, targetUserID) && role != "admin" {
			return nil, apperror.ErrForbidden("Only a superuser can change another superuser's role.")
		}
	}

	var targetGuest bool
	if err := s.pool.QueryRow(ctx, `SELECT is_guest FROM users WHERE id=$1`, targetUserID).Scan(&targetGuest); errors.Is(err, pgx.ErrNoRows) {
		return nil, apperror.ErrNotFound("User")
	} else if err != nil {
		return nil, err
	}
	if targetGuest {
		return nil, apperror.ErrValidation("Guests cannot hold server roles. Ask them to create an account first.")
	}

	if _, err := s.pool.Exec(ctx, `INSERT INTO server_members(server_id, user_id, role) VALUES($1,$2,$3)
		ON CONFLICT (server_id, user_id) DO UPDATE SET role=EXCLUDED.role`, serverID, targetUserID, role); err != nil {
		return nil, err
	}
	s.publishRolesChanged(ctx, serverID, targetUserID, role, actorID, false)
	return s.Members(ctx, serverID, actorID)
}

func (s *Service) AssignRole(ctx context.Context, actorID, serverID, userID, username, role string) ([]Member, error) {
	targetID, err := s.resolveUserID(ctx, userID, username)
	if err != nil {
		return nil, err
	}
	return s.SetMemberRole(ctx, actorID, serverID, targetID, role)
}

func (s *Service) KickMember(ctx context.Context, actorID, serverID, targetUserID string) error {
	actorSuper := s.IsSuperuser(ctx, actorID)
	if !actorSuper {
		if role, _ := s.RoleOf(ctx, serverID, actorID); role != "admin" {
			return apperror.ErrForbidden("Only server admins or the superuser can remove members.")
		}
	}
	var ownerID string
	if err := s.pool.QueryRow(ctx, `SELECT owner_id FROM servers WHERE id=$1`, serverID).Scan(&ownerID); err != nil {
		return apperror.ErrNotFound("Server")
	}
	if targetUserID == ownerID {
		return apperror.ErrValidation("The server creator cannot be removed from their own server.")
	}
	if !actorSuper && s.IsSuperuser(ctx, targetUserID) {
		return apperror.ErrForbidden("Only a superuser can remove a superuser from a server.")
	}
	if _, err := s.pool.Exec(ctx, `DELETE FROM server_members WHERE server_id=$1 AND user_id=$2`, serverID, targetUserID); err != nil {
		return err
	}
	s.publishRolesChanged(ctx, serverID, targetUserID, "", actorID, true)
	return nil
}

func (s *Service) SetSuperuser(ctx context.Context, actorID, targetRef, targetUserID, targetUsername string, value bool) (users.User, error) {
	if !s.IsSuperuser(ctx, actorID) {
		return users.User{}, apperror.ErrForbidden("Only the superuser can grant or revoke superuser access.")
	}
	id, err := s.resolveUserID(ctx, firstNonEmpty(targetUserID, targetRef), targetUsername)
	if err != nil {
		return users.User{}, err
	}
	var guest bool
	if err := s.pool.QueryRow(ctx, `SELECT is_guest FROM users WHERE id=$1`, id).Scan(&guest); errors.Is(err, pgx.ErrNoRows) {
		return users.User{}, apperror.ErrNotFound("User")
	} else if err != nil {
		return users.User{}, err
	}
	if guest {
		return users.User{}, apperror.ErrValidation("Guests cannot be superusers.")
	}
	if !value && id == actorID {
		return users.User{}, apperror.ErrValidation("You cannot remove your own superuser status.")
	}
	return users.Scan(s.pool.QueryRow(ctx, `UPDATE users SET is_superuser=$2 WHERE id=$1 RETURNING `+users.SelectColumns, id, value))
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func (s *Service) ListSuperusers(ctx context.Context, actorID string) ([]users.User, error) {
	if !s.IsSuperuser(ctx, actorID) {
		return nil, apperror.ErrForbidden("Only a superuser can view superuser accounts.")
	}
	rows, err := s.pool.Query(ctx, `SELECT `+users.SelectColumns+` FROM users WHERE is_superuser=TRUE ORDER BY username`)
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

// ListAllServers lists every server on the instance (superuser only, unredacted invites).
func (s *Service) ListAllServers(ctx context.Context, actorID string) ([]Server, error) {
	if !s.IsSuperuser(ctx, actorID) {
		return nil, apperror.ErrForbidden("Only a superuser can view all servers.")
	}
	rows, err := s.pool.Query(ctx, serverSelect+` ORDER BY s.name`, actorID)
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

type UpdateServerRequest struct {
	Name        *string `json:"name"`
	Description *string `json:"description"`
	IconURL     *string `json:"iconUrl"`
	IsPublic    *bool   `json:"isPublic"`
}

func (s *Service) UpdateServer(ctx context.Context, actorID, serverID string, req UpdateServerRequest) (Server, error) {
	if !s.CanManage(ctx, serverID, actorID) {
		return Server{}, apperror.ErrForbidden("Only server admins or the superuser can edit server settings.")
	}
	var guest bool
	_ = s.pool.QueryRow(ctx, `SELECT is_guest FROM users WHERE id=$1`, actorID).Scan(&guest)
	if guest {
		return Server{}, apperror.ErrGuestLimit("Guests cannot edit server settings.")
	}
	srv, err := s.Get(ctx, serverID, actorID)
	if err != nil {
		return Server{}, err
	}
	if req.Name != nil {
		v := strings.TrimSpace(*req.Name)
		if len([]rune(v)) < 2 || len([]rune(v)) > 64 {
			return Server{}, apperror.ErrValidation("Server name must be 2-64 characters.")
		}
		srv.Name = v
	}
	if req.Description != nil {
		v := strings.TrimSpace(*req.Description)
		if len([]rune(v)) > 300 {
			return Server{}, apperror.ErrValidation("Server description must be 300 characters or fewer.")
		}
		srv.Description = v
	}
	if req.IconURL != nil {
		v := strings.TrimSpace(*req.IconURL)
		if len(v) > 2048 {
			return Server{}, apperror.ErrValidation("Server icon URL is too long.")
		}
		srv.IconURL = v
	}
	if req.IsPublic != nil {
		srv.IsPublic = *req.IsPublic
	}
	if _, err := s.pool.Exec(ctx, `UPDATE servers SET name=$2, description=$3, icon_url=$4, is_public=$5, updated_at=NOW() WHERE id=$1`,
		serverID, srv.Name, srv.Description, srv.IconURL, srv.IsPublic); err != nil {
		return Server{}, err
	}
	updated, err := s.Get(ctx, serverID, actorID)
	if err == nil && s.bus != nil {
		rows, qErr := s.pool.Query(ctx, `SELECT id FROM rooms WHERE server_id=$1`, serverID)
		if qErr == nil {
			var ids []string
			for rows.Next() {
				var rid string
				if rows.Scan(&rid) == nil {
					ids = append(ids, rid)
				}
			}
			rows.Close()
			for _, rid := range ids {
				s.bus.PublishRoom(ctx, rid, "server.updated", map[string]any{"serverId": serverID, "actorId": actorID})
			}
		}
	}
	return updated, err
}
