package users

import (
	"context"
	"regexp"
	"strings"

	"nebula/server/internal/platform/apperror"
)

var colorRe = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)

type UpdateRequest struct {
	DisplayName  *string `json:"displayName"`
	AvatarURL    *string `json:"avatarUrl"`
	BannerURL    *string `json:"bannerUrl"`
	Bio          *string `json:"bio"`
	Pronouns     *string `json:"pronouns"`
	CustomStatus *string `json:"customStatus"`
	AccentColor  *string `json:"accentColor"`
}

type Service struct {
	repo *Repository
}

func NewService(repo *Repository) *Service {
	return &Service{repo: repo}
}

func (s *Service) Get(ctx context.Context, id string) (User, error) {
	return s.repo.ByID(ctx, id)
}

func (s *Service) Search(ctx context.Context, q string) ([]User, error) {
	q = strings.TrimSpace(q)
	if len([]rune(q)) < 1 || len([]rune(q)) > 64 {
		return []User{}, nil
	}
	return s.repo.Search(ctx, q, 20)
}

func (s *Service) Update(ctx context.Context, userID string, isGuest bool, req UpdateRequest) (User, error) {
	if req.DisplayName != nil {
		v := strings.TrimSpace(*req.DisplayName)
		if len([]rune(v)) < 1 || len([]rune(v)) > 32 {
			return User{}, apperror.ErrValidation("Display name must be between 1 and 32 characters.")
		}
		req.DisplayName = &v
	}
	if req.AccentColor != nil {
		if !colorRe.MatchString(*req.AccentColor) {
			return User{}, apperror.ErrValidation("Accent color must be a hex color like #B6F23A.")
		}
		upper := strings.ToUpper(*req.AccentColor)
		req.AccentColor = &upper
	}
	if isGuest {
		if req.AvatarURL != nil || req.BannerURL != nil || req.Bio != nil || req.Pronouns != nil || req.CustomStatus != nil {
			return User{}, apperror.ErrGuestLimit("Guests can only change nickname and accent color. Create an account for a full profile.")
		}
	}
	if req.AvatarURL != nil && len(*req.AvatarURL) > 2048 {
		return User{}, apperror.ErrValidation("Avatar URL is too long.")
	}
	if req.Bio != nil && len([]rune(*req.Bio)) > 320 {
		return User{}, apperror.ErrValidation("Bio must be 320 characters or fewer.")
	}
	if req.CustomStatus != nil && len([]rune(*req.CustomStatus)) > 128 {
		return User{}, apperror.ErrValidation("Custom status must be 128 characters or fewer.")
	}
	if req.Pronouns != nil && len([]rune(*req.Pronouns)) > 40 {
		return User{}, apperror.ErrValidation("Pronouns must be 40 characters or fewer.")
	}
	return s.repo.UpdateProfile(ctx, userID, req)
}
