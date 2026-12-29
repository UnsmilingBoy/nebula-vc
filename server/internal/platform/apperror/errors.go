package apperror

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
)

type AppError struct {
	Code      string `json:"title"`
	Status    int    `json:"status"`
	Detail    string `json:"detail"`
	RequestID string `json:"requestId,omitempty"`
	Field     string `json:"field,omitempty"`
	Internal  error  `json:"-"`
}

func (e *AppError) Error() string {
	if e.Internal != nil {
		return fmt.Sprintf("%s: %s (%v)", e.Code, e.Detail, e.Internal)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Detail)
}

func (e *AppError) Unwrap() error { return e.Internal }

func New(status int, code, detail string) *AppError {
	return &AppError{Status: status, Code: code, Detail: detail}
}

func Wrap(err error, status int, code, detail string) *AppError {
	return &AppError{Status: status, Code: code, Detail: detail, Internal: err}
}

var (
	ErrUnauthorized = func(detail string) *AppError { return New(http.StatusUnauthorized, "UNAUTHORIZED", detail) }
	ErrForbidden    = func(detail string) *AppError { return New(http.StatusForbidden, "FORBIDDEN", detail) }
	ErrGuestLimit   = func(detail string) *AppError { return New(http.StatusForbidden, "GUEST_RESTRICTED", detail) }
	ErrNotFound     = func(resource string) *AppError { return New(http.StatusNotFound, "NOT_FOUND", resource+" not found") }
	ErrValidation   = func(detail string) *AppError { return New(http.StatusUnprocessableEntity, "VALIDATION_ERROR", detail) }
	ErrRateLimited  = func() *AppError {
		return New(http.StatusTooManyRequests, "RATE_LIMITED", "Too many requests. Please slow down.")
	}
	ErrConflict = func(detail string) *AppError { return New(http.StatusConflict, "CONFLICT", detail) }
	ErrInternal = func() *AppError {
		return New(http.StatusInternalServerError, "INTERNAL_ERROR", "Something went wrong on our side.")
	}
)

func WriteJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if payload != nil {
		_ = json.NewEncoder(w).Encode(payload)
	}
}

func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	var appErr *AppError
	if errors.As(err, &appErr) {
		if appErr.Internal != nil {
			slog.Error("http internal error", "code", appErr.Code, "path", r.URL.Path, "error", err)
		}
		out := *appErr
		out.Internal = nil
		if out.RequestID == "" {
			out.RequestID, _ = r.Context().Value(RequestIDKey).(string)
		}
		WriteJSON(w, out.Status, out)
		return
	}
	notFound := New(http.StatusNotFound, "NOT_FOUND", "Resource not found")
	if errors.Is(err, ErrNoRowsSentinel) {
		WriteError(w, r, notFound)
		return
	}
	internal := ErrInternal()
	internal.RequestID, _ = r.Context().Value(RequestIDKey).(string)
	internal.Internal = err
	slog.Error("unhandled http error", "path", r.URL.Path, "method", r.Method, "request_id", internal.RequestID, "error", err)
	WriteJSON(w, internal.Status, map[string]any{
		"title": internal.Code, "status": internal.Status,
		"detail": internal.Detail, "requestId": internal.RequestID,
	})
}

var ErrNoRowsSentinel = errors.New("no rows")

// RequestIDKey is set by RequestID middleware.
type ctxKey string

const RequestIDKey ctxKey = "request_id"
