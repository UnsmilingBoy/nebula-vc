package auth

import (
	"net/http"
	"strings"

	"nebula/server/internal/config"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

type Handler struct {
	svc *Service
	cfg config.Config
}

func NewHandler(svc *Service, cfg config.Config) *Handler {
	return &Handler{svc: svc, cfg: cfg}
}

func (h *Handler) setCookies(w http.ResponseWriter, resp AuthResponse) {
	secure := h.cfg.Env == "production" && strings.HasPrefix(h.cfg.PublicURL, "https")
	http.SetCookie(w, &http.Cookie{Name: "nebula_access", Value: resp.AccessToken, Path: "/", MaxAge: resp.ExpiresIn, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: secure})
	http.SetCookie(w, &http.Cookie{Name: "nebula_refresh", Value: resp.RefreshToken, Path: "/api/v1/auth", MaxAge: 86400 * 30, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: secure})
}

func (h *Handler) clearCookies(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: "nebula_access", Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
	http.SetCookie(w, &http.Cookie{Name: "nebula_refresh", Value: "", Path: "/api/v1/auth", MaxAge: -1, HttpOnly: true})
}

func (h *Handler) Guest(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Nickname string `json:"nickname"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	resp, err := h.svc.Guest(r.Context(), req.Nickname, r.UserAgent())
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	h.setCookies(w, resp)
	apperror.WriteJSON(w, http.StatusOK, resp)
}

func (h *Handler) Register(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username    string `json:"username"`
		DisplayName string `json:"displayName"`
		Password    string `json:"password"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	resp, err := h.svc.Register(r.Context(), req.Username, req.DisplayName, req.Password, r.UserAgent())
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	h.setCookies(w, resp)
	apperror.WriteJSON(w, http.StatusCreated, resp)
}

func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	resp, err := h.svc.Login(r.Context(), req.Username, req.Password, r.UserAgent())
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	h.setCookies(w, resp)
	apperror.WriteJSON(w, http.StatusOK, resp)
}

func (h *Handler) Refresh(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refreshToken"`
	}
	_ = decodeOptionalJSON(r, &req)
	if req.RefreshToken == "" {
		if c, err := r.Cookie("nebula_refresh"); err == nil {
			req.RefreshToken = c.Value
		}
	}
	resp, err := h.svc.Refresh(r.Context(), req.RefreshToken, r.UserAgent())
	if err != nil {
		h.clearCookies(w)
		apperror.WriteError(w, r, err)
		return
	}
	h.setCookies(w, resp)
	apperror.WriteJSON(w, http.StatusOK, resp)
}

func decodeOptionalJSON(r *http.Request, dst any) error {
	if r.Body == nil || r.ContentLength == 0 {
		return nil
	}
	defer func() { _ = recover() }()
	return jsonDecode(r.Body, dst)
}

func (h *Handler) Logout(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refreshToken"`
	}
	_ = decodeOptionalJSON(r, &req)
	if req.RefreshToken == "" {
		if c, err := r.Cookie("nebula_refresh"); err == nil {
			req.RefreshToken = c.Value
		}
	}
	_ = h.svc.Logout(r.Context(), req.RefreshToken)
	h.clearCookies(w)
	w.WriteHeader(http.StatusNoContent)
}
