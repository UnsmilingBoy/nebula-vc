package rooms

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

type Handler struct {
	svc  *Service
	pool *pgxpool.Pool
}

func NewHandler(svc *Service, pool *pgxpool.Pool) *Handler {
	return &Handler{svc: svc, pool: pool}
}

func (h *Handler) ListByServer(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	items, err := h.svc.ListByServer(r.Context(), chi.URLParam(r, "id"), p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) CreateForServer(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		Name      string   `json:"name"`
		Topic     string   `json:"topic"`
		MoonNames []string `json:"moonNames"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	room, err := h.svc.Create(r.Context(), p.UserID, p.IsGuest, chi.URLParam(r, "id"), req.Name, req.Topic, req.MoonNames)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusCreated, room)
}

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	id := chi.URLParam(r, "id")
	if !h.svc.CanAccess(r.Context(), p.UserID, id, p.IsGuest) {
		apperror.WriteError(w, r, apperror.ErrForbidden("You do not have access to this room."))
		return
	}
	room, err := h.svc.Get(r.Context(), id)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, room)
}

func (h *Handler) Token(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		CanPublish *bool  `json:"canPublish"`
		InviteCode string `json:"inviteCode"`
	}
	_ = decodeOptional(r, &req)
	canPublish := true
	if req.CanPublish != nil {
		canPublish = *req.CanPublish
	}
	u, err := users.Scan(h.pool.QueryRow(r.Context(), `SELECT `+users.SelectColumns+` FROM users WHERE id=$1`, p.UserID))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	resp, err := h.svc.VoiceToken(r.Context(), p.UserID, p.Username, u.DisplayName, u.AvatarURL, p.IsGuest, u.GuestExpiresAt, chi.URLParam(r, "id"), canPublish, req.InviteCode)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, resp)
}

func decodeOptional(r *http.Request, dst any) error {
	if r.Body == nil || r.ContentLength == 0 {
		return nil
	}
	return jsonDecode(r.Body, dst)
}

func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	if err := h.svc.Delete(r.Context(), p.UserID, p.IsGuest, chi.URLParam(r, "id")); err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
