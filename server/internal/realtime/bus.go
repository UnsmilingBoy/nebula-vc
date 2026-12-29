package realtime

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/redis/go-redis/v9"
)

const broadcastChannel = "nebula:realtime:v1"

type wireEnvelope struct {
	Kind    string          `json:"kind"` // room | user
	Target  string          `json:"target"`
	Event   string          `json:"event"`
	Payload json.RawMessage `json:"payload"`
}

// Bus fans events out across every API replica through Redis Pub/Sub.
type Bus struct {
	rdb    *redis.Client
	hub    *Hub
	logger *slog.Logger
}

func NewBus(rdb *redis.Client, hub *Hub, logger *slog.Logger) *Bus {
	return &Bus{rdb: rdb, hub: hub, logger: logger}
}

func (b *Bus) PublishRoom(ctx context.Context, roomID, event string, payload any) {
	b.publish(ctx, wireEnvelope{Kind: "room", Target: roomID, Event: event, Payload: mustJSON(payload)})
}

func (b *Bus) PublishUser(ctx context.Context, userID, event string, payload any) {
	b.publish(ctx, wireEnvelope{Kind: "user", Target: userID, Event: event, Payload: mustJSON(payload)})
}

func (b *Bus) PublishDM(ctx context.Context, dmID, event string, payload any) {
	b.publish(ctx, wireEnvelope{Kind: "dm", Target: dmID, Event: event, Payload: mustJSON(payload)})
}

func (b *Bus) publish(ctx context.Context, env wireEnvelope) {
	data, err := json.Marshal(env)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err := b.rdb.Publish(ctx, broadcastChannel, data).Err(); err != nil {
		b.logger.Warn("redis broadcast publish failed", "error", err)
	}
}

func (b *Bus) Run(ctx context.Context) {
	for {
		if ctx.Err() != nil {
			return
		}
		pubsub := b.rdb.Subscribe(ctx, broadcastChannel)
		ch := pubsub.Channel()
		for {
			select {
			case <-ctx.Done():
				_ = pubsub.Close()
				return
			case msg, ok := <-ch:
				if !ok {
					_ = pubsub.Close()
					time.Sleep(2 * time.Second)
					goto reconnect
				}
				var env wireEnvelope
				if err := json.Unmarshal([]byte(msg.Payload), &env); err != nil {
					continue
				}
				b.hub.Deliver(env.Kind, env.Target, env.Event, env.Payload)
			}
		}
	reconnect:
	}
}

func mustJSON(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}
