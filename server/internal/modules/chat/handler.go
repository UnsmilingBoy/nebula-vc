package chat

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/redis/go-redis/v9"
	"nebula/server/internal/modules/rooms"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

type Handler struct {
	svc      *Service
	roomsSvc *rooms.Service
	rdb      *redis.Client
}

func NewHandler(svc *Service, roomsSvc *rooms.Service, rdb *redis.Client) *Handler {
	return &Handler{svc: svc, roomsSvc: roomsSvc, rdb: rdb}
}

func (h *Handler) ListRoomMessages(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	roomID := chi.URLParam(r, "id")
	if !h.roomsSvc.CanAccess(r.Context(), p.UserID, roomID, p.IsGuest) {
		apperror.WriteError(w, r, apperror.ErrForbidden("You do not have access to this room."))
		return
	}
	items, err := h.svc.ListRoom(r.Context(), roomID, r.URL.Query().Get("before"), 50)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) PostRoomMessage(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	roomID := chi.URLParam(r, "id")
	if !h.roomsSvc.CanAccess(r.Context(), p.UserID, roomID, p.IsGuest) {
		apperror.WriteError(w, r, apperror.ErrForbidden("You do not have access to this room."))
		return
	}
	// Per-user burst protection (30 messages per 10 seconds).
	key := "rl:chat:" + p.UserID + ":" + roomID
	count, err := h.rdb.Incr(r.Context(), key).Result()
	if err == nil {
		if count == 1 {
			h.rdb.Expire(r.Context(), key, 10*time.Second)
		}
		if count > 30 {
			apperror.WriteError(w, r, apperror.ErrRateLimited())
			return
		}
	}
	var req struct {
		Body          string      `json:"body"`
		AttachmentURL string      `json:"attachmentUrl"`
		Attachment    *Attachment `json:"attachment"`
	}
	if !middleware.DecodeJSON(w, r, &req, 32<<10) {
		return
	}
	msg, err := h.svc.CreateRoom(r.Context(), p.UserID, roomID, req.Body, req.Attachment, req.AttachmentURL)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusCreated, msg)
}
