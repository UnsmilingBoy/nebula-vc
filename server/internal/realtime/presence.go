package realtime

import (
	"context"
	"encoding/json"
	"sort"
	"time"

	"github.com/redis/go-redis/v9"
)

const presenceTTL = 45 * time.Second

type Participant struct {
	RoomID          string  `json:"roomId,omitempty"`
	UserID          string  `json:"userId"`
	Username        string  `json:"username"`
	DisplayName     string  `json:"displayName"`
	AvatarURL       string  `json:"avatarUrl"`
	AccentColor     string  `json:"accentColor"`
	IsGuest         bool    `json:"isGuest"`
	MicMuted        bool    `json:"micMuted"`
	Deafened        bool    `json:"deafened"`
	CameraOn        bool    `json:"cameraOn"`
	ScreenSharing   bool    `json:"screenSharing"`
	Speaking        bool    `json:"speaking"`
	EdgeOverhearing bool    `json:"edgeOverhearing"`
	X               float64 `json:"x"`
	Y               float64 `json:"y"`
	JoinedAt        string  `json:"joinedAt"`
	UpdatedAt       int64   `json:"updatedAt"`
}

type PresenceStore struct {
	rdb *redis.Client
}

func NewPresenceStore(rdb *redis.Client) *PresenceStore {
	return &PresenceStore{rdb: rdb}
}

func memberKey(roomID, userID string) string { return "nebula:presence:" + roomID + ":" + userID }
func roomSetKey(roomID string) string        { return "nebula:room:members:" + roomID }
func userRoomsKey(userID string) string      { return "nebula:user:rooms:" + userID }

func (s *PresenceStore) Touch(ctx context.Context, roomID string, p Participant) error {
	if p.JoinedAt == "" {
		p.JoinedAt = time.Now().UTC().Format(time.RFC3339)
	}
	p.UpdatedAt = time.Now().UnixMilli()
	data, err := json.Marshal(p)
	if err != nil {
		return err
	}
	pipe := s.rdb.TxPipeline()
	pipe.Set(ctx, memberKey(roomID, p.UserID), data, presenceTTL)
	pipe.SAdd(ctx, roomSetKey(roomID), p.UserID)
	pipe.Expire(ctx, roomSetKey(roomID), 24*time.Hour)
	pipe.SAdd(ctx, userRoomsKey(p.UserID), roomID)
	pipe.Expire(ctx, userRoomsKey(p.UserID), presenceTTL*3)
	_, err = pipe.Exec(ctx)
	return err
}

func (s *PresenceStore) Leave(ctx context.Context, roomID, userID string) {
	pipe := s.rdb.TxPipeline()
	pipe.Del(ctx, memberKey(roomID, userID))
	pipe.SRem(ctx, roomSetKey(roomID), userID)
	pipe.SRem(ctx, userRoomsKey(userID), roomID)
	_, _ = pipe.Exec(ctx)
}

func (s *PresenceStore) List(ctx context.Context, roomID string) ([]Participant, error) {
	uids, err := s.rdb.SMembers(ctx, roomSetKey(roomID)).Result()
	if err != nil {
		return nil, err
	}
	if len(uids) == 0 {
		return []Participant{}, nil
	}
	keys := make([]string, len(uids))
	for i, uid := range uids {
		keys[i] = memberKey(roomID, uid)
	}
	vals, err := s.rdb.MGet(ctx, keys...).Result()
	if err != nil {
		return nil, err
	}
	out := make([]Participant, 0, len(vals))
	var stale []any
	for i, v := range vals {
		if v == nil {
			stale = append(stale, uids[i])
			continue
		}
		str, ok := v.(string)
		if !ok {
			continue
		}
		var p Participant
		if json.Unmarshal([]byte(str), &p) == nil {
			out = append(out, p)
		}
	}
	if len(stale) > 0 {
		_ = s.rdb.SRem(ctx, roomSetKey(roomID), stale...).Err()
	}
	sort.Slice(out, func(i, j int) bool { return out[i].JoinedAt < out[j].JoinedAt })
	return out, nil
}

func (s *PresenceStore) IsOnline(ctx context.Context, userID string) bool {
	if s == nil || s.rdb == nil || userID == "" {
		return false
	}
	n, err := s.rdb.SCard(ctx, userRoomsKey(userID)).Result()
	return err == nil && n > 0
}

func (s *PresenceStore) LeaveAll(ctx context.Context, userID string) []string {
	roomIDs, err := s.rdb.SMembers(ctx, userRoomsKey(userID)).Result()
	if err != nil || len(roomIDs) == 0 {
		return nil
	}
	pipe2 := s.rdb.Pipeline()
	for _, rid := range roomIDs {
		pipe2.Del(ctx, memberKey(rid, userID))
		pipe2.SRem(ctx, roomSetKey(rid), userID)
	}
	pipe2.Del(ctx, userRoomsKey(userID))
	_, _ = pipe2.Exec(ctx)
	return roomIDs
}
