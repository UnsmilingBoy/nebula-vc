package emotes

import (
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/modules/media"
	"nebula/server/internal/modules/rooms"
	"nebula/server/internal/modules/servers"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

const maxEmotesPerServer = 50

var nameRe = regexp.MustCompile(`^[a-z0-9_]{2,32}$`)

type Emote struct {
	ID        string    `json:"id"`
	ServerID  string    `json:"serverId"`
	Name      string    `json:"name"`
	URL       string    `json:"url"`
	CreatedBy string    `json:"createdBy,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

type Handler struct {
	pool      *pgxpool.Pool
	roomsSvc  *rooms.Service
	serversSv *servers.Service
	dir       string
}

func NewHandler(pool *pgxpool.Pool, roomsSvc *rooms.Service, serversSvc *servers.Service, uploadDir string) *Handler {
	return &Handler{pool: pool, roomsSvc: roomsSvc, serversSv: serversSvc, dir: uploadDir}
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	serverID := chi.URLParam(r, "id")
	allowed, err := h.roomsSvc.CanViewServer(r.Context(), serverID, p.UserID)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	if !allowed {
		apperror.WriteError(w, r, apperror.ErrForbidden("This server's emotes are private. Join or visit with an invite first."))
		return
	}
	rows, err := h.pool.Query(r.Context(), `SELECT id, server_id, name::text, url, COALESCE(created_by::text, ''), created_at FROM server_emotes WHERE server_id=$1 ORDER BY name LIMIT $2`, serverID, maxEmotesPerServer)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	defer rows.Close()
	out := []Emote{}
	for rows.Next() {
		var e Emote
		if err := rows.Scan(&e.ID, &e.ServerID, &e.Name, &e.URL, &e.CreatedBy, &e.CreatedAt); err != nil {
			apperror.WriteError(w, r, err)
			return
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}

// Create adds a custom server emote. Only server admins (or instance superusers) may add them.
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	serverID := chi.URLParam(r, "id")
	if !h.serversSv.CanManage(r.Context(), serverID, p.UserID) {
		apperror.WriteError(w, r, apperror.ErrForbidden("Only server admins can add custom emotes."))
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, media.MaxEmoteBytes+(512<<10))
	if err := r.ParseMultipartForm(512 << 10); err != nil {
		apperror.WriteError(w, r, apperror.New(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Emote images can be up to 2 MB."))
		return
	}
	defer r.MultipartForm.RemoveAll()

	name := strings.ToLower(strings.TrimSpace(r.FormValue("name")))
	name = strings.Trim(name, ":")
	if !nameRe.MatchString(name) {
		apperror.WriteError(w, r, apperror.ErrValidation("Emote names need 2–32 lowercase letters, numbers, or underscores."))
		return
	}
	var count int
	if err := h.pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM server_emotes WHERE server_id=$1`, serverID).Scan(&count); err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	if count >= maxEmotesPerServer {
		apperror.WriteError(w, r, apperror.ErrValidation("This server already has the maximum of 50 emotes."))
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		apperror.WriteError(w, r, apperror.ErrValidation("Choose an image for the emote."))
		return
	}
	defer file.Close()
	if header.Size > media.MaxEmoteBytes {
		apperror.WriteError(w, r, apperror.New(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Emote images can be up to 2 MB."))
		return
	}
	head := make([]byte, 512)
	n, _ := io.ReadFull(file, head)
	head = head[:n]
	if n == 0 {
		apperror.WriteError(w, r, apperror.ErrValidation("The emote image is empty."))
		return
	}
	_, ext, ok := media.DetectImage(head)
	if !ok {
		apperror.WriteError(w, r, apperror.ErrValidation("Emotes must be PNG, JPEG, WebP, or GIF images."))
		return
	}
	fileName := uuid.NewString() + ext
	path := filepath.Join(h.dir, "emotes", fileName)
	dst, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	fail := func(err error) {
		_ = dst.Close()
		_ = os.Remove(path)
		apperror.WriteError(w, r, err)
	}
	if _, err := dst.Write(head); err != nil {
		fail(err)
		return
	}
	copied, err := io.Copy(dst, io.LimitReader(file, media.MaxEmoteBytes-int64(n)+1))
	if err != nil {
		fail(err)
		return
	}
	if int64(n)+copied > media.MaxEmoteBytes {
		fail(apperror.New(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Emote images can be up to 2 MB."))
		return
	}
	if err := dst.Close(); err != nil {
		_ = os.Remove(path)
		apperror.WriteError(w, r, err)
		return
	}
	e := Emote{ServerID: serverID, Name: name, URL: "/uploads/emotes/" + fileName, CreatedBy: p.UserID}
	err = h.pool.QueryRow(r.Context(), `INSERT INTO server_emotes(server_id, name, url, created_by) VALUES($1,$2,$3,$4) RETURNING id, created_at`, serverID, name, e.URL, p.UserID).Scan(&e.ID, &e.CreatedAt)
	if err != nil {
		_ = os.Remove(path)
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			apperror.WriteError(w, r, apperror.ErrConflict("An emote named :"+name+": already exists on this server."))
			return
		}
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusCreated, e)
}

func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	serverID := chi.URLParam(r, "id")
	emoteID := chi.URLParam(r, "emoteId")
	if !h.serversSv.CanManage(r.Context(), serverID, p.UserID) {
		apperror.WriteError(w, r, apperror.ErrForbidden("Only server admins can remove custom emotes."))
		return
	}
	var url string
	err := h.pool.QueryRow(r.Context(), `DELETE FROM server_emotes WHERE id=$1 AND server_id=$2 RETURNING url`, emoteID, serverID).Scan(&url)
	if errors.Is(err, pgx.ErrNoRows) {
		apperror.WriteError(w, r, apperror.ErrNotFound("Emote"))
		return
	}
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	if strings.HasPrefix(url, "/uploads/emotes/") {
		_ = os.Remove(filepath.Join(h.dir, "emotes", filepath.Base(url)))
	}
	w.WriteHeader(http.StatusNoContent)
}
