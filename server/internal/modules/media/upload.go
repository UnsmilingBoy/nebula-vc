package media

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/middleware"
)

const (
	// MaxChatUploadBytes is the hard limit for a single chat attachment (20 MB).
	MaxChatUploadBytes = 20 << 20
	// MaxEmoteBytes is the hard limit for a custom server emote image (2 MB).
	MaxEmoteBytes = 2 << 20
	// MaxAvatarBytes is the hard limit for a profile avatar image (4 MB).
	MaxAvatarBytes = 4 << 20
)

var (
	imageExts = map[string]string{
		"image/jpeg": ".jpg",
		"image/png":  ".png",
		"image/webp": ".webp",
		"image/gif":  ".gif",
	}
	uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

	// blockedExts are active-content / executable types that chat uploads may never carry.
	blockedExts = map[string]bool{
		".html": true, ".htm": true, ".xhtml": true, ".xht": true, ".svg": true, ".svgz": true,
		".js": true, ".mjs": true, ".cjs": true, ".jsx": true, ".wasm": true,
		".exe": true, ".bat": true, ".cmd": true, ".com": true, ".msi": true, ".msp": true, ".scr": true, ".pif": true,
		".ps1": true, ".psm1": true, ".vbs": true, ".vbe": true, ".wsf": true, ".wsh": true, ".hta": true,
		".jar": true, ".dll": true, ".sys": true, ".sh": true, ".bash": true, ".zsh": true, ".csh": true,
		".php": true, ".phtml": true, ".php5": true, ".asp": true, ".aspx": true, ".jsp": true, ".jspx": true, ".cgi": true,
		".lnk": true, ".reg": true, ".scf": true, ".application": true, ".appref-ms": true,
	}
	blockedSniffed = map[string]bool{
		"text/html":              true,
		"application/xhtml+xml":  true,
		"image/svg+xml":          true,
		"text/xml":               true,
		"application/xml":        true,
		"application/javascript": true,
		"text/javascript":        true,
	}
)

// Attachment is the canonical metadata returned by the upload endpoint and embedded in messages.
type Attachment struct {
	ID   string `json:"id,omitempty"`
	URL  string `json:"url"`
	Kind string `json:"kind"`
	Name string `json:"name,omitempty"`
	Size int64  `json:"size,omitempty"`
	Mime string `json:"mime,omitempty"`
}

type Handler struct {
	dir  string
	pool *pgxpool.Pool
}

func NewHandler(dir string, pool *pgxpool.Pool) (*Handler, error) {
	for _, sub := range []string{"", "chat", "emotes"} {
		if err := os.MkdirAll(filepath.Join(dir, sub), 0o755); err != nil {
			return nil, err
		}
	}
	return &Handler{dir: dir, pool: pool}, nil
}

func (h *Handler) Dir() string { return h.dir }

// DetectImage identifies supported raster image types from their leading bytes.
func DetectImage(head []byte) (mimeType, ext string, ok bool) {
	m := http.DetectContentType(head)
	if i := strings.IndexByte(m, ';'); i >= 0 {
		m = strings.TrimSpace(m[:i])
	}
	ext, ok = imageExts[m]
	return m, ext, ok
}

// SanitizeFilename strips path segments and control characters from a user supplied file name.
func SanitizeFilename(raw string) string {
	raw = strings.ReplaceAll(raw, "\\", "/")
	if i := strings.LastIndex(raw, "/"); i >= 0 {
		raw = raw[i+1:]
	}
	raw = strings.Map(func(r rune) rune {
		if r == 0 || unicode.IsControl(r) || strings.ContainsRune(`"<>|:*?`, r) {
			return -1
		}
		return r
	}, strings.TrimSpace(raw))
	raw = strings.Trim(raw, ". ")
	if raw == "" {
		return "file"
	}
	runes := []rune(raw)
	if len(runes) > 160 {
		ext := filepath.Ext(raw)
		extRunes := []rune(ext)
		if len(extRunes) > 16 {
			ext, extRunes = "", nil
		}
		base := []rune(strings.TrimSuffix(raw, ext))
		keep := 160 - len(extRunes)
		if keep < 1 {
			keep = 1
		}
		if len(base) > keep {
			base = base[:keep]
		}
		raw = strings.TrimRight(string(base), ". ") + ext
		if raw == "" || raw == ext {
			raw = "file" + ext
		}
	}
	return raw
}

func attachmentDisposition(name string) string {
	ascii := strings.Map(func(r rune) rune {
		if r < 32 || r > 126 || r == '"' || r == '\\' || r == ';' {
			return '_'
		}
		return r
	}, name)
	if strings.TrimSpace(ascii) == "" {
		ascii = "download"
	}
	return fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, ascii, url.PathEscape(name))
}

func (h *Handler) UploadAvatar(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, MaxAvatarBytes+(1<<20))
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		apperror.WriteError(w, r, apperror.ErrValidation("Image must be smaller than 4 MB."))
		return
	}
	defer r.MultipartForm.RemoveAll()
	file, _, err := r.FormFile("file")
	if err != nil {
		apperror.WriteError(w, r, apperror.ErrValidation("Choose an image file to upload."))
		return
	}
	defer file.Close()
	head := make([]byte, 512)
	n, _ := io.ReadFull(file, head)
	mimeType, ext, ok := DetectImage(head[:n])
	if !ok {
		apperror.WriteError(w, r, apperror.ErrValidation("Only JPEG, PNG, WebP, or GIF images are supported."))
		return
	}
	_ = mimeType
	name := uuid.NewString() + ext
	dst, err := os.OpenFile(filepath.Join(h.dir, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	defer dst.Close()
	if _, err := dst.Write(head[:n]); err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	copied, err := io.Copy(dst, io.LimitReader(file, MaxAvatarBytes-int64(n)+1))
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	if int64(n)+copied > MaxAvatarBytes {
		_ = dst.Close()
		_ = os.Remove(filepath.Join(h.dir, name))
		apperror.WriteError(w, r, apperror.ErrValidation("Image must be smaller than 4 MB."))
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]string{"url": "/uploads/" + name})
}

// UploadChat accepts one picture or file up to 20 MB and registers it as an attachment.
func (h *Handler) UploadChat(w http.ResponseWriter, r *http.Request) {
	p, _ := middleware.PrincipalFrom(r.Context())
	r.Body = http.MaxBytesReader(w, r.Body, MaxChatUploadBytes+(1<<20))
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			apperror.WriteError(w, r, apperror.New(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Files can be up to 20 MB."))
			return
		}
		apperror.WriteError(w, r, apperror.ErrValidation("Could not read the upload. Try again."))
		return
	}
	defer r.MultipartForm.RemoveAll()
	file, header, err := r.FormFile("file")
	if err != nil {
		apperror.WriteError(w, r, apperror.ErrValidation("Choose a file to upload."))
		return
	}
	defer file.Close()
	if header.Size > MaxChatUploadBytes {
		apperror.WriteError(w, r, apperror.New(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Files can be up to 20 MB."))
		return
	}
	head := make([]byte, 512)
	n, _ := io.ReadFull(file, head)
	head = head[:n]
	if n == 0 {
		apperror.WriteError(w, r, apperror.ErrValidation("The file is empty."))
		return
	}
	sniffed := http.DetectContentType(head)
	if i := strings.IndexByte(sniffed, ';'); i >= 0 {
		sniffed = strings.TrimSpace(sniffed[:i])
	}
	name := SanitizeFilename(header.Filename)
	var kind, mimeType, storageName string
	if imgMime, ext, ok := DetectImage(head); ok {
		kind = "image"
		mimeType = imgMime
		if name == "file" {
			name = "image" + ext
		}
	} else {
		if blockedSniffed[sniffed] || blockedExts[strings.ToLower(filepath.Ext(name))] {
			apperror.WriteError(w, r, apperror.ErrValidation("This file type can't be uploaded. Pictures, documents, archives, audio and video are fine."))
			return
		}
		kind = "file"
		mimeType = "application/octet-stream"
	}
	id := uuid.NewString()
	storageName = id
	if kind == "image" {
		storageName += imageExts[mimeType]
	}
	path := filepath.Join(h.dir, "chat", storageName)
	dst, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	cleanup := func() {
		_ = dst.Close()
		_ = os.Remove(path)
	}
	if _, err := dst.Write(head); err != nil {
		cleanup()
		apperror.WriteError(w, r, err)
		return
	}
	copied, err := io.Copy(dst, io.LimitReader(file, MaxChatUploadBytes-int64(n)+1))
	if err != nil {
		cleanup()
		apperror.WriteError(w, r, err)
		return
	}
	if int64(n)+copied > MaxChatUploadBytes {
		cleanup()
		apperror.WriteError(w, r, apperror.New(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Files can be up to 20 MB."))
		return
	}
	if err := dst.Close(); err != nil {
		_ = os.Remove(path)
		apperror.WriteError(w, r, err)
		return
	}
	size := int64(n) + copied
	if _, err := h.pool.Exec(r.Context(), `INSERT INTO attachments(id, uploader_id, kind, name, mime, size_bytes, storage_name) VALUES($1,$2,$3,$4,$5,$6,$7)`,
		id, p.UserID, kind, name, mimeType, size, storageName); err != nil {
		_ = os.Remove(path)
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusCreated, Attachment{
		ID: id, URL: "/uploads/chat/" + id, Kind: kind, Name: name, Size: size, Mime: mimeType,
	})
}

// ServeChatAttachment streams a stored attachment. Images render inline; every other file is
// forced to download as an opaque octet-stream so uploaded content can never execute on our origin.
func (h *Handler) ServeChatAttachment(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if !uuidRe.MatchString(id) {
		http.NotFound(w, r)
		return
	}
	var name, mimeType, kind, storageName string
	var createdAt time.Time
	err := h.pool.QueryRow(r.Context(), `SELECT name, mime, kind, storage_name, created_at FROM attachments WHERE id=$1`, id).
		Scan(&name, &mimeType, &kind, &storageName, &createdAt)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	f, err := os.Open(filepath.Join(h.dir, "chat", filepath.Base(storageName)))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	inline := kind == "image" && r.URL.Query().Get("download") != "1"
	if inline {
		w.Header().Set("Content-Type", mimeType)
		w.Header().Set("Content-Disposition", "inline")
	} else {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", attachmentDisposition(name))
	}
	http.ServeContent(w, r, name, createdAt, f)
}
