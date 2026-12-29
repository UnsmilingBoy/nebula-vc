package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"log/slog"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/security"
)

type RoomAccessFunc func(ctx context.Context, userID, roomID string, isGuest bool) bool
type DMAccessFunc func(ctx context.Context, userID, dmID string) bool

type outboundMessage struct {
	Event   string          `json:"event"`
	Payload json.RawMessage `json:"payload"`
}

type Client struct {
	hub         *Hub
	conn        *websocket.Conn
	send        chan []byte
	closeOnce   sync.Once
	userID      string
	username    string
	displayName string
	isGuest     bool
	mu          sync.Mutex
	rooms       map[string]bool
	dms         map[string]bool
}

type Hub struct {
	mu        sync.RWMutex
	clients   map[*Client]struct{}
	upgrader  websocket.Upgrader
	jwtSecret string
	presence  *PresenceStore
	checkRoom RoomAccessFunc
	checkDM   DMAccessFunc
	logger    *slog.Logger
	bus       *Bus
}

func NewHub(jwtSecret string, origins []string, presence *PresenceStore, checkRoom RoomAccessFunc, checkDM DMAccessFunc, logger *slog.Logger) *Hub {
	allowed := map[string]bool{}
	for _, o := range origins {
		allowed[strings.ToLower(o)] = true
	}
	return &Hub{
		clients:   make(map[*Client]struct{}),
		jwtSecret: jwtSecret,
		presence:  presence,
		checkRoom: checkRoom,
		checkDM:   checkDM,
		logger:    logger,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 8192,
			Subprotocols:    []string{"nebula"},
			CheckOrigin: func(r *http.Request) bool {
				origin := strings.ToLower(r.Header.Get("Origin"))
				return origin == "" || allowed[origin]
			},
		},
	}
}

func (h *Hub) SetBus(b *Bus) { h.bus = b }

func (h *Hub) publishRoom(roomID, event string, payload any) {
	if h.bus != nil {
		h.bus.PublishRoom(context.Background(), roomID, event, payload)
	} else {
		raw, _ := json.Marshal(payload)
		h.Deliver("room", roomID, event, raw)
	}
}

func extractWSToken(r *http.Request) string {
	for _, part := range strings.Split(r.Header.Get("Sec-WebSocket-Protocol"), ",") {
		p := strings.TrimSpace(part)
		if strings.HasPrefix(p, "nebula.auth.") {
			return strings.TrimPrefix(p, "nebula.auth.")
		}
	}
	h := r.Header.Get("Authorization")
	if strings.HasPrefix(h, "Bearer ") {
		return strings.TrimSpace(strings.TrimPrefix(h, "Bearer "))
	}
	if c, err := r.Cookie("nebula_access"); err == nil {
		return c.Value
	}
	return ""
}

func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p, err := security.ParseAccess(h.jwtSecret, extractWSToken(r))
	if err != nil {
		apperror.WriteError(w, r, apperror.ErrUnauthorized("Invalid WebSocket credentials."))
		return
	}
	conn, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	c := &Client{
		hub: h, conn: conn, send: make(chan []byte, 256),
		userID: p.UserID, username: p.Username, displayName: p.DisplayName, isGuest: p.IsGuest,
		rooms: make(map[string]bool), dms: make(map[string]bool),
	}
	h.mu.Lock()
	h.clients[c] = struct{}{}
	h.mu.Unlock()

	go c.writePump()
	c.readPump()
}

func (h *Hub) Deliver(kind, target, event string, payload json.RawMessage) {
	msg, err := json.Marshal(outboundMessage{Event: event, Payload: payload})
	if err != nil {
		return
	}
	h.mu.RLock()
	targetClients := make([]*Client, 0)
	for c := range h.clients {
		c.mu.Lock()
		interested := (kind == "room" && c.rooms[target]) || (kind == "dm" && c.dms[target]) || (kind == "user" && c.userID == target)
		c.mu.Unlock()
		if interested {
			targetClients = append(targetClients, c)
		}
	}
	h.mu.RUnlock()

	for _, c := range targetClients {
		select {
		case c.send <- msg:
		default:
			c.close()
		}
	}
}

func (c *Client) readPump() {
	defer c.close()
	_ = c.conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	c.conn.SetReadLimit(1 << 20)
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	})
	for {
		_, data, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		var in struct {
			Type    string          `json:"type"`
			Payload json.RawMessage `json:"payload"`
		}
		if json.Unmarshal(data, &in) != nil {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		switch in.Type {
		case "ping":
			_ = c.sendJSON("pong", map[string]any{"ts": time.Now().UnixMilli()})
		case "room.subscribe":
			var p struct {
				RoomID string `json:"roomId"`
			}
			if json.Unmarshal(in.Payload, &p) == nil && p.RoomID != "" && c.hub.checkRoom(ctx, c.userID, p.RoomID, c.isGuest) {
				c.mu.Lock()
				c.rooms[p.RoomID] = true
				c.mu.Unlock()
				_ = c.sendJSON("room.subscribed", map[string]any{"roomId": p.RoomID})
			}
		case "room.unsubscribe":
			var p struct {
				RoomID string `json:"roomId"`
			}
			if json.Unmarshal(in.Payload, &p) == nil {
				c.mu.Lock()
				delete(c.rooms, p.RoomID)
				c.mu.Unlock()
			}
		case "room.presence":
			var p Participant
			if json.Unmarshal(in.Payload, &p) == nil && p.RoomID != "" {
				allowed := c.hub.checkRoom != nil && c.hub.checkRoom(ctx, c.userID, p.RoomID, c.isGuest)
				if allowed {
					p.UserID = c.userID
					p.Username = c.username
					p.DisplayName = c.displayName
					p.IsGuest = c.isGuest
					c.mu.Lock()
					c.rooms[p.RoomID] = true
					c.mu.Unlock()
					if c.hub.presence != nil {
						_ = c.hub.presence.Touch(ctx, p.RoomID, p)
					}
					c.hub.publishRoom(p.RoomID, "presence.updated", p)
				}
			}
		case "room.leave":
			var p struct {
				RoomID string `json:"roomId"`
			}
			if json.Unmarshal(in.Payload, &p) == nil && p.RoomID != "" {
				c.mu.Lock()
				delete(c.rooms, p.RoomID)
				c.mu.Unlock()
				if c.hub.presence != nil {
					c.hub.presence.Leave(ctx, p.RoomID, c.userID)
				}
				c.hub.publishRoom(p.RoomID, "presence.left", map[string]any{"roomId": p.RoomID, "userId": c.userID})
			}
		case "dm.subscribe":
			var p struct {
				DMID string `json:"dmId"`
			}
			if json.Unmarshal(in.Payload, &p) == nil && p.DMID != "" && c.hub.checkDM != nil && c.hub.checkDM(ctx, c.userID, p.DMID) {
				c.mu.Lock()
				c.dms[p.DMID] = true
				c.mu.Unlock()
			}
		}
		cancel()
	}
}

func (c *Client) writePump() {
	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()
	defer c.close()
	for {
		select {
		case msg, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if !ok {
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

func (c *Client) sendJSON(event string, payload any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	msg, err := json.Marshal(outboundMessage{Event: event, Payload: raw})
	if err != nil {
		return err
	}
	select {
	case c.send <- msg:
		return nil
	default:
		return errors.New("websocket send buffer full")
	}
}

func (c *Client) close() {
	c.closeOnce.Do(func() {
		h := c.hub
		h.mu.Lock()
		delete(h.clients, c)
		h.mu.Unlock()

		c.mu.Lock()
		roomIDs := make([]string, 0, len(c.rooms))
		for rid := range c.rooms {
			roomIDs = append(roomIDs, rid)
		}
		c.mu.Unlock()

		cleanupCtx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		if h.presence != nil {
			for _, rid := range roomIDs {
				h.presence.Leave(cleanupCtx, rid, c.userID)
			}
			for _, rid := range h.presence.LeaveAll(cleanupCtx, c.userID) {
				if !contains(roomIDs, rid) {
					roomIDs = append(roomIDs, rid)
				}
			}
		}
		cancel()
		for _, rid := range roomIDs {
			h.publishRoom(rid, "presence.left", map[string]any{"roomId": rid, "userId": c.userID})
		}
		close(c.send)
		_ = c.conn.Close()
	})
}

func contains(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}
