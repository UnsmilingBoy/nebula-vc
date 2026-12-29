package bot

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"nebula/server/internal/modules/rooms"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

type Handler struct {
	svc      *Service
	roomsSvc *rooms.Service
}

func NewHandler(svc *Service, roomsSvc *rooms.Service) *Handler {
	return &Handler{svc: svc, roomsSvc: roomsSvc}
}

func (h *Handler) allowed(w http.ResponseWriter, r *http.Request) (string, bool) {
	p, _ := middleware.PrincipalFrom(r.Context())
	roomID := chi.URLParam(r, "id")
	if !h.roomsSvc.CanAccess(r.Context(), p.UserID, roomID, p.IsGuest) {
		apperror.WriteError(w, r, apperror.ErrForbidden("You do not have access to this room."))
		return "", false
	}
	return roomID, true
}

func (h *Handler) State(w http.ResponseWriter, r *http.Request) {
	roomID, ok := h.allowed(w, r)
	if !ok {
		return
	}
	st, err := h.svc.GetState(r.Context(), roomID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, st)
}

func (h *Handler) Add(w http.ResponseWriter, r *http.Request) {
	roomID, ok := h.allowed(w, r)
	if !ok {
		return
	}
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		URL  string `json:"url"`
		Kind string `json:"kind"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	st, err := h.svc.AddItem(r.Context(), roomID, p.UserID, p.DisplayName, req.URL, req.Kind)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusCreated, st)
}

func (h *Handler) Control(w http.ResponseWriter, r *http.Request) {
	roomID, ok := h.allowed(w, r)
	if !ok {
		return
	}
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		Action     string `json:"action"` // play | pause | seek | next | remove | clear | play_item
		PositionMs int64  `json:"positionMs"`
		ItemID     string `json:"itemId"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	st, err := h.svc.Control(r.Context(), roomID, p.UserID, req.Action, req.ItemID, req.PositionMs)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, st)
}

func (h *Handler) VoteSkip(w http.ResponseWriter, r *http.Request) {
	roomID, ok := h.allowed(w, r)
	if !ok {
		return
	}
	p, _ := middleware.PrincipalFrom(r.Context())
	st, err := h.svc.VoteSkip(r.Context(), roomID, p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, st)
}

func (h *Handler) YouTubeSearch(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	resp, err := h.svc.SearchYouTube(r.Context(), p.UserID, r.URL.Query().Get("q"), r.URL.Query().Get("music") == "1" || r.URL.Query().Get("music") == "true")
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, resp)
}

func (h *Handler) AudioURL(w http.ResponseWriter, r *http.Request) {
	roomID, ok := h.allowed(w, r)
	if !ok {
		return
	}
	resp, err := h.svc.GetAudioURL(r.Context(), roomID, r.URL.Query().Get("itemId"), r.URL.Query().Get("refresh") == "1")
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, resp)
}
