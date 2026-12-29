package users

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

func (h *Handler) Me(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	u, err := h.svc.Get(r.Context(), p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	limits := []string{}
	if p.IsGuest {
		limits = GuestLimits()
	}
	info := SessionInfo{IsGuest: p.IsGuest, ExpiresAt: u.GuestExpiresAt, Limits: limits}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"user": u, "session": info})
}

func (h *Handler) UpdateMe(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	var req UpdateRequest
	if !middleware.DecodeJSON(w, r, &req, 32<<10) {
		return
	}
	u, err := h.svc.Update(r.Context(), p.UserID, p.IsGuest, req)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, u)
}

func (h *Handler) GetUser(w http.ResponseWriter, r *http.Request) {
	u, err := h.svc.Get(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, u)
}

func (h *Handler) Search(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.Search(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}
