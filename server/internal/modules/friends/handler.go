package friends

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

type Handler struct{ svc *Service }

func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	items, err := h.svc.List(r.Context(), p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) Add(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		UserID   string `json:"userId"`
		Username string `json:"username"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	items, err := h.svc.Add(r.Context(), p.UserID, req.UserID, req.Username)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) Remove(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	items, err := h.svc.Remove(r.Context(), p.UserID, chi.URLParam(r, "userId"))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}
