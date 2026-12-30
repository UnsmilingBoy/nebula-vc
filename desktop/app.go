package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync/atomic"

	"fyne.io/systray"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed build/trayicon.ico
var trayIconData []byte

const defaultServerURL = "https://nebula.sepanta.space"

type App struct {
	ctx      context.Context
	quitting atomic.Bool
}

type session struct {
	RefreshToken string `json:"refreshToken"`
}

func NewApp() *App { return &App{} }

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	go a.runTray()
}

// onBeforeClose hides the window to the system tray instead of exiting.
// Voice connections, WebSockets and timers keep running in the background.
func (a *App) onBeforeClose(ctx context.Context) bool {
	if a.quitting.Load() {
		return false
	}
	runtime.WindowHide(ctx)
	return true
}

func (a *App) onShutdown(ctx context.Context) {
	systray.Quit()
}

func (a *App) runTray() {
	systray.Run(func() {
		systray.SetIcon(trayIconData)
		systray.SetTitle("Nebula")
		systray.SetTooltip("Nebula (running in background)")
		mOpen := systray.AddMenuItem("Open Nebula", "Show the Nebula window")
		systray.AddSeparator()
		mQuit := systray.AddMenuItem("Quit Nebula", "Exit Nebula completely")
		go func() {
			for {
				select {
				case <-mOpen.ClickedCh:
					if a.ctx != nil {
						runtime.WindowShow(a.ctx)
						runtime.WindowUnminimise(a.ctx)
					}
				case <-mQuit.ClickedCh:
					a.quitApp()
					return
				}
			}
		}()
	}, func() {})
}

func (a *App) quitApp() {
	if a.quitting.Swap(true) {
		return
	}
	systray.Quit()
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
}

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

// GetServerURL returns the fixed Nebula server address.
func (a *App) GetServerURL() string {
	return defaultServerURL
}

func (a *App) SetServerURL(raw string) string {
	// Server address is fixed in the client build; kept for bridge compatibility.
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

// IsWindowMaximized lets the custom title bar show restore vs maximize icon.
func (a *App) IsWindowMaximized() bool {
	if a.ctx == nil {
		return false
	}
	return runtime.WindowIsMaximised(a.ctx)
}

// CloseWindow also hides to tray (never quits directly from the close button).
func (a *App) CloseWindow() {
	if a.ctx != nil {
		runtime.WindowHide(a.ctx)
	}
}

// QuitWindow exits Nebula completely (including tray icon and voice session).
func (a *App) QuitWindow() {
	a.quitApp()
}
