package servers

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

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	items, err := h.svc.ListVisible(r.Context(), p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	out := make([]Server, 0, len(items))
	for _, s := range items {
		out = append(out, RedactInvite(s, p.UserID))
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (h *Handler) Discover(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	items, err := h.svc.Discover(r.Context(), p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	out := make([]Server, 0, len(items))
	for _, s := range items {
		out = append(out, RedactInvite(s, p.UserID))
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (h *Handler) Resolve(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	srv, err := h.svc.ResolveInvite(r.Context(), p.UserID, r.URL.Query().Get("code"))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, RedactInvite(srv, p.UserID))
}

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	srv, err := h.svc.Get(r.Context(), chi.URLParam(r, "id"), p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, RedactInvite(srv, p.UserID))
}

func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		IsPublic    bool   `json:"isPublic"`
		IconURL     string `json:"iconUrl"`
	}
	if !middleware.DecodeJSON(w, r, &req, 32<<10) {
		return
	}
	srv, err := h.svc.Create(r.Context(), p.UserID, req.Name, req.Description, req.IsPublic, req.IconURL)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusCreated, srv)
}

func (h *Handler) Join(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		InviteCode string `json:"inviteCode"`
	}
	_ = decodeLenient(r, &req)
	srv, err := h.svc.Join(r.Context(), p.UserID, p.IsGuest, chi.URLParam(r, "id"), req.InviteCode)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, RedactInvite(srv, p.UserID))
}

func (h *Handler) Visit(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	var req struct {
		InviteCode string `json:"inviteCode"`
	}
	_ = decodeLenient(r, &req)
	srv, err := h.svc.Visit(r.Context(), p.UserID, chi.URLParam(r, "id"), req.InviteCode)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"server": RedactInvite(srv, p.UserID), "ephemeral": true, "grantTtlSeconds": 7200})
}

func (h *Handler) Leave(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	if err := h.svc.Leave(r.Context(), p.UserID, chi.URLParam(r, "id")); err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) Members(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	items, err := h.svc.Members(r.Context(), chi.URLParam(r, "id"), p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}
