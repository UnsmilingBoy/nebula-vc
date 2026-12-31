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
		URL             string `json:"url"`
		Kind            string `json:"kind"`
		PlayNext        bool   `json:"playNext"`
		Title           string `json:"title"`
		DurationSeconds int    `json:"durationSeconds"`
		ThumbnailURL    string `json:"thumbnailUrl"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	st, err := h.svc.AddItem(r.Context(), roomID, p.UserID, p.DisplayName, req.URL, req.Kind, AddItemOptions{
		PlayNext:        req.PlayNext,
		Title:           req.Title,
		DurationSeconds: req.DurationSeconds,
		ThumbnailURL:    req.ThumbnailURL,
	})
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
		Action     string  `json:"action"` // play | pause | seek | next | ended | remove | clear | play_item | repeat | shuffle
		PositionMs int64   `json:"positionMs"`
		ItemID     string  `json:"itemId"`
		RepeatMode *string `json:"repeatMode"`
		Shuffle    *bool   `json:"shuffle"`
	}
	if !middleware.DecodeJSON(w, r, &req, 16<<10) {
		return
	}
	st, err := h.svc.Control(r.Context(), roomID, p.UserID, req.Action, req.ItemID, req.PositionMs, ControlOptions{RepeatMode: req.RepeatMode, Shuffle: req.Shuffle})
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

func (h *Handler) requireSuperuser(w http.ResponseWriter, r *http.Request) bool {
	p, _ := middleware.PrincipalFrom(r.Context())
	if !h.svc.IsSuperuser(r.Context(), p.UserID) {
		apperror.WriteError(w, r, apperror.ErrForbidden("Only a superuser can change the music proxy."))
		return false
	}
	return true
}

func (h *Handler) YouTubeProxy(w http.ResponseWriter, r *http.Request) {
	if !h.requireSuperuser(w, r) {
		return
	}
	apperror.WriteJSON(w, http.StatusOK, h.svc.YouTubeProxyStatus())
}

func (h *Handler) SaveYouTubeProxy(w http.ResponseWriter, r *http.Request) {
	if !h.requireSuperuser(w, r) {
		return
	}
	var req struct {
		Proxy string `json:"proxy"`
	}
	if !middleware.DecodeJSON(w, r, &req, 8<<10) {
		return
	}
	st, err := h.svc.SaveYouTubeProxy(req.Proxy)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, st)
}

func (h *Handler) DeleteYouTubeProxy(w http.ResponseWriter, r *http.Request) {
	if !h.requireSuperuser(w, r) {
		return
	}
	st, err := h.svc.DeleteYouTubeProxy()
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, st)
}

func (h *Handler) MP3Status(w http.ResponseWriter, r *http.Request) {
	roomID, ok := h.allowed(w, r)
	if !ok {
		return
	}
	itemID := r.URL.Query().Get("itemId")
	var videoID string
	if itemID != "" {
		if err := h.svc.pool.QueryRow(r.Context(), `SELECT source_id FROM bot_items WHERE id=$1 AND room_id=$2 AND source_type='youtube'`, itemID, roomID).Scan(&videoID); err != nil {
			apperror.WriteJSON(w, http.StatusOK, MP3StatusInfo{State: "idle"})
			return
		}
	} else {
		st, err := h.svc.GetState(r.Context(), roomID)
		if err != nil || st.CurrentItem == nil || st.CurrentItem.SourceType != "youtube" {
			apperror.WriteJSON(w, http.StatusOK, MP3StatusInfo{State: "idle"})
			return
		}
		videoID = st.CurrentItem.SourceID
	}
	info := h.svc.GetMP3Status(videoID)
	// A YouTube item with no cached file and no job yet: start conversion now so the
	// status endpoint always reflects real work instead of reporting "idle".
	if info.State == "idle" && ytIDRe.MatchString(videoID) {
		h.svc.EnsureMP3Async(videoID)
		info = h.svc.GetMP3Status(videoID)
	}
	apperror.WriteJSON(w, http.StatusOK, info)
}
