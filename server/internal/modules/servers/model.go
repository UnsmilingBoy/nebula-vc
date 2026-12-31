package servers

import "time"

type Server struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Slug        string    `json:"slug"`
	Description string    `json:"description"`
	IconURL     string    `json:"iconUrl"`
	IsPublic    bool      `json:"isPublic"`
	InviteCode  string    `json:"inviteCode"`
	OwnerID     string    `json:"ownerId"`
	Role        string    `json:"role,omitempty"`
	Joined      bool      `json:"joined"`
	MemberCount int       `json:"memberCount"`
	CreatedAt   time.Time `json:"createdAt"`
}

// RedactInvite hides private invite codes from users who are not members or the owner.
func RedactInvite(srv Server, userID string) Server {
	if !srv.IsPublic && srv.InviteCode != "" && !srv.Joined && srv.OwnerID != userID {
		srv.InviteCode = ""
	}
	return srv
}

type Member struct {
	UserID       string    `json:"userId"`
	Username     string    `json:"username"`
	DisplayName  string    `json:"displayName"`
	AvatarURL    string    `json:"avatarUrl"`
	AccentColor  string    `json:"accentColor"`
	CustomStatus string    `json:"customStatus"`
	Role         string    `json:"role"`
	IsSuperuser  bool      `json:"isSuperuser"`
	IsOwner      bool      `json:"isOwner"`
	IsGuest      bool      `json:"isGuest"`
	JoinedAt     time.Time `json:"joinedAt"`
}
