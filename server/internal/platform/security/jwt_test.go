package security

import (
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestAccessTokenRoundTripAndGuestCap(t *testing.T) {
	secret := "0123456789abcdef0123456789abcdef"
	guestExpiry := time.Now().Add(30 * time.Minute)
	tok, err := SignAccess(secret, Principal{UserID: "u1", Username: "nova", DisplayName: "Nova", IsGuest: true, ExpiresAt: guestExpiry}, 24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	p, err := ParseAccess(secret, tok)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if !p.IsGuest || p.UserID != "u1" {
		t.Fatalf("unexpected principal: %+v", p)
	}
	if p.ExpiresAt.After(guestExpiry.Add(2 * time.Second)) {
		t.Fatalf("guest token outlived guest session cap: %v > %v", p.ExpiresAt, guestExpiry)
	}
	if _, err := ParseAccess("wrong-secret-wrong-secret-wrong", tok); err == nil {
		t.Fatal("expected signature verification failure")
	}
}

func TestLiveKitTokenClaims(t *testing.T) {
	tok, err := SignLiveKit("key", "secret-key-value-123", "user-1", "Nova", "nebula_room_1", false, map[string]any{"guest": true}, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	claims := jwt.MapClaims{}
	_, err = jwt.ParseWithClaims(tok, claims, func(*jwt.Token) (any, error) { return []byte("secret-key-value-123"), nil })
	if err != nil {
		t.Fatal(err)
	}
	video, ok := claims["video"].(map[string]any)
	if !ok || video["room"] != "nebula_room_1" || video["canPublish"] != false {
		t.Fatalf("unexpected video grant: %#v", claims["video"])
	}
}
