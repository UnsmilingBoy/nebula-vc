package media

import (
	"io"
	"net/http"
	"os"
	"path/filepath"

	"github.com/google/uuid"
	"nebula/server/internal/platform/apperror"
)

type Handler struct {
	dir string
}

func NewHandler(dir string) (*Handler, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &Handler{dir: dir}, nil
}

func (h *Handler) UploadAvatar(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 5<<20)
	if err := r.ParseMultipartForm(4 << 20); err != nil {
		apperror.WriteError(w, r, apperror.ErrValidation("Image must be smaller than 4 MB."))
		return
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		apperror.WriteError(w, r, apperror.ErrValidation("Choose an image file to upload."))
		return
	}
	defer file.Close()
	head := make([]byte, 512)
	n, _ := io.ReadFull(file, head)
	mime := http.DetectContentType(head[:n])
	exts := map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}
	ext, ok := exts[mime]
	if !ok {
		apperror.WriteError(w, r, apperror.ErrValidation("Only JPEG, PNG, WebP, or GIF images are supported."))
		return
	}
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
	if _, err := io.Copy(dst, file); err != nil {
		apperror.WriteError(w, r, err)
		return
	}
	apperror.WriteJSON(w, http.StatusOK, map[string]string{"url": "/uploads/" + name})
}
