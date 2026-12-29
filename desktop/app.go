package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type App struct {
	ctx context.Context
}

type settings struct {
	ServerURL string `json:"serverUrl"`
}

type session struct {
	RefreshToken string `json:"refreshToken"`
}

func NewApp() *App { return &App{} }

func (a *App) startup(ctx context.Context) { a.ctx = ctx }

func configDir() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, "nebula")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

// GetServerURL resolves the active control-plane URL (native bridge for Wails).
func (a *App) GetServerURL() string {
	if v := strings.TrimSpace(os.Getenv("NEBULA_SERVER_URL")); v != "" {
		return strings.TrimRight(v, "/")
	}
	dir, err := configDir()
	if err != nil {
		return "http://localhost:8080"
	}
	b, err := os.ReadFile(filepath.Join(dir, "settings.json"))
	if err != nil {
		return "http://localhost:8080"
	}
	var s settings
	if json.Unmarshal(b, &s) != nil || s.ServerURL == "" {
		return "http://localhost:8080"
	}
	return s.ServerURL
}

func (a *App) SetServerURL(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "Invalid server URL. Use http:// or https://."
	}
	dir, err := configDir()
	if err != nil {
		return err.Error()
	}
	b, _ := json.MarshalIndent(settings{ServerURL: strings.TrimRight(u.String(), "/")}, "", "  ")
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), b, 0o600); err != nil {
		return err.Error()
	}
	return ""
}

func (a *App) SaveSession(refreshToken string) string {
	dir, err := configDir()
	if err != nil {
		return err.Error()
	}
	b, _ := json.Marshal(session{RefreshToken: refreshToken})
	if err := os.WriteFile(filepath.Join(dir, "session.json"), b, 0o600); err != nil {
		return err.Error()
	}
	return ""
}

func (a *App) LoadSession() string {
	dir, err := configDir()
	if err != nil {
		return ""
	}
	b, err := os.ReadFile(filepath.Join(dir, "session.json"))
	if err != nil {
		return ""
	}
	var s session
	if json.Unmarshal(b, &s) != nil {
		return ""
	}
	return s.RefreshToken
}

func (a *App) ClearSession() string {
	dir, err := configDir()
	if err != nil {
		return err.Error()
	}
	if err := os.Remove(filepath.Join(dir, "session.json")); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err.Error()
	}
	return ""
}

func (a *App) MinimizeWindow() {
	if a.ctx != nil {
		runtime.WindowMinimise(a.ctx)
	}
}

func (a *App) ToggleMaximizeWindow() {
	if a.ctx != nil {
		runtime.WindowToggleMaximise(a.ctx)
	}
}

func (a *App) CloseWindow() {
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
}
