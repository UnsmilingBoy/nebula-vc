package admin

import (
	"net/http"
	"strconv"

	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

func actorID(r *http.Request) string {
	p, _ := middleware.PrincipalFrom(r.Context())
	return p.UserID
}

func (h *Handler) Overview(w http.ResponseWriter, r *http.Request) {
	out, err := h.svc.Overview(r.Context(), actorID(r))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, out)
}

func (h *Handler) Logs(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	res, err := h.svc.Logs(r.Context(), actorID(r), limit, r.URL.Query().Get("level"), r.URL.Query().Get("q"))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, res)
}

func (h *Handler) Servers(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.Servers(r.Context(), actorID(r))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) ClearMP3Cache(w http.ResponseWriter, r *http.Request) {
	res, err := h.svc.ClearMP3Cache(r.Context(), actorID(r))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, res)
}
