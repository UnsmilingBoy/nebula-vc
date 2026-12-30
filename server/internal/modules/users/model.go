package users

import (
	"time"
)

type User struct {
	ID             string     `json:"id"`
	Username       string     `json:"username"`
	DisplayName    string     `json:"displayName"`
	AvatarURL      string     `json:"avatarUrl"`
	BannerURL      string     `json:"bannerUrl"`
	Bio            string     `json:"bio"`
	Pronouns       string     `json:"pronouns"`
	CustomStatus   string     `json:"customStatus"`
	AccentColor    string     `json:"accentColor"`
	IsGuest        bool       `json:"isGuest"`
	IsSuperuser    bool       `json:"isSuperuser"`
	GuestExpiresAt *time.Time `json:"guestExpiresAt,omitempty"`
	LastSeenAt     time.Time  `json:"lastSeenAt"`
	CreatedAt      time.Time  `json:"createdAt"`
	IsOnline       bool       `json:"isOnline,omitempty"`
}

const SelectColumns = `id, username::text, display_name, avatar_url, banner_url, bio, pronouns, custom_status, accent_color, is_guest, is_superuser, guest_expires_at, last_seen_at, created_at`

type Scanner interface {
	Scan(dest ...any) error
}

func Scan(s Scanner) (User, error) {
	var u User
	err := s.Scan(&u.ID, &u.Username, &u.DisplayName, &u.AvatarURL, &u.BannerURL, &u.Bio, &u.Pronouns, &u.CustomStatus, &u.AccentColor, &u.IsGuest, &u.IsSuperuser, &u.GuestExpiresAt, &u.LastSeenAt, &u.CreatedAt)
	return u, err
}

type SessionInfo struct {
	IsGuest   bool       `json:"isGuest"`
	ExpiresAt *time.Time `json:"expiresAt,omitempty"`
	Limits    []string   `json:"limits"`
}

func GuestLimits() []string {
	return []string{
		"Guest pass lasts 2 hours",
		"Public rooms and invite links only",
		"No permanent server membership",
		"Cannot create servers or planets",
		"No private messages",
		"Profile limited to name and color",
	}
}
