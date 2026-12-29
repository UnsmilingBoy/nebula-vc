package security

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

type Principal struct {
	UserID      string
	Username    string
	DisplayName string
	IsGuest     bool
	ExpiresAt   time.Time
}

type Claims struct {
	Username    string `json:"username"`
	DisplayName string `json:"name"`
	IsGuest     bool   `json:"guest"`
	jwt.RegisteredClaims
}

func SignAccess(secret string, p Principal, ttl time.Duration) (string, error) {
	now := time.Now()
	exp := now.Add(ttl)
	if !p.ExpiresAt.IsZero() && p.ExpiresAt.Before(exp) {
		exp = p.ExpiresAt
	}
	claims := Claims{
		Username: p.Username, DisplayName: p.DisplayName, IsGuest: p.IsGuest,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: p.UserID, IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(exp),
			NotBefore: jwt.NewNumericDate(now), ID: uuid.NewString(), Issuer: "nebula-api",
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
}

func ParseAccess(secret, tokenString string) (Principal, error) {
	claims := &Claims{}
	token, err := jwt.ParseWithClaims(tokenString, claims, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method")
		}
		return []byte(secret), nil
	}, jwt.WithIssuer("nebula-api"), jwt.WithValidMethods([]string{"HS256"}))
	if err != nil || !token.Valid {
		return Principal{}, errors.New("invalid or expired access token")
	}
	exp := time.Time{}
	if claims.ExpiresAt != nil {
		exp = claims.ExpiresAt.Time
	}
	return Principal{UserID: claims.Subject, Username: claims.Username, DisplayName: claims.DisplayName, IsGuest: claims.IsGuest, ExpiresAt: exp}, nil
}

func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// LiveKitVideoGrant matches LiveKit's JWT grant schema (https://docs.livekit.io/home/server/generating-tokens/).
type LiveKitVideoGrant struct {
	RoomJoin             bool   `json:"roomJoin,omitempty"`
	Room                 string `json:"room,omitempty"`
	CanPublish           *bool  `json:"canPublish,omitempty"`
	CanSubscribe         *bool  `json:"canSubscribe,omitempty"`
	CanPublishData       *bool  `json:"canPublishData,omitempty"`
	CanUpdateOwnMetadata *bool  `json:"canUpdateOwnMetadata,omitempty"`
}

type liveKitClaims struct {
	Video LiveKitVideoGrant `json:"video"`
	Meta  string            `json:"metadata,omitempty"`
	jwt.RegisteredClaims
}

func boolPtr(b bool) *bool { return &b }

func SignLiveKit(apiKey, apiSecret, identity, name, room string, canPublish bool, metadata map[string]any, ttl time.Duration) (string, error) {
	metaJSON := ""
	if metadata != nil {
		if b, err := json.Marshal(metadata); err == nil {
			metaJSON = string(b)
		}
	}
	now := time.Now()
	claims := liveKitClaims{
		Video: LiveKitVideoGrant{
			RoomJoin: true, Room: room, CanPublish: boolPtr(canPublish),
			CanSubscribe: boolPtr(true), CanPublishData: boolPtr(true), CanUpdateOwnMetadata: boolPtr(true),
		},
		Meta: metaJSON,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: apiKey, Subject: identity, IssuedAt: jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now.Add(-5 * time.Second)), ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(apiSecret))
}
