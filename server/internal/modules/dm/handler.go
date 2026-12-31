package dm

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/modules/chat"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

type Handler struct {
	svc  *Service
	chat *chat.Service
	pool *pgxpool.Pool
}

func NewHandler(svc *Service, chatSvc *chat.Service, pool *pgxpool.Pool) *Handler {
	return &Handler{svc: svc, chat: chatSvc, pool: pool}
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	items, err := h.svc.ListThreads(r.Context(), p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) Open(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		UserID         string   `json:"userId"`
		Username       string   `json:"username"`
		ParticipantIDs []string `json:"participantIds"`
		Title          string   `json:"title"`
	}
	if !middleware.DecodeJSON(w, r, &req, 32<<10) {
		return
	}
	var t Thread
	var err error
	if len(req.ParticipantIDs) > 0 {
		t, err = h.svc.CreateGroup(r.Context(), p.UserID, req.Title, req.ParticipantIDs)
	} else {
		t, err = h.svc.OpenDirect(r.Context(), p.UserID, req.UserID, req.Username)
	}
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, t)
}

func (h *Handler) check(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	p, _ := middleware.PrincipalFrom(r.Context())
	id := chi.URLParam(r, "id")
	if !h.svc.CanAccess(r.Context(), p.UserID, id) {
		apperror.WriteError(w, r, apperror.ErrForbidden("You do not have access to this conversation."))
		return p.UserID, id, false
	}
	return p.UserID, id, true
}

func (h *Handler) Messages(w http.ResponseWriter, r *http.Request) {
	_, id, ok := h.check(w, r)
	if !ok {
		return
	}
	items, err := h.chat.ListDM(r.Context(), id, 50)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) PostMessage(w http.ResponseWriter, r *http.Request) {
	uid, id, ok := h.check(w, r)
	if !ok {
		return
	}
	var req struct {
		Body          string          `json:"body"`
		AttachmentURL string          `json:"attachmentUrl"`
		Attachment    *chat.Attachment `json:"attachment"`
	}
	if !middleware.DecodeJSON(w, r, &req, 32<<10) {
		return
	}
	m, err := h.chat.CreateDM(r.Context(), id, uid, req.Body, req.Attachment, req.AttachmentURL)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusCreated, m)
}

func (h *Handler) CallToken(w http.ResponseWriter, r *http.Request) {
	uid, id, ok := h.check(w, r)
	if !ok {
		return
	}
	u, err := users.Scan(h.pool.QueryRow(r.Context(), `SELECT `+users.SelectColumns+` FROM users WHERE id=$1`, uid))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	resp, err := h.svc.CallToken(r.Context(), uid, u.DisplayName, u.AvatarURL, id)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, resp)
}
