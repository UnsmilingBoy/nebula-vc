package main

import (
	"embed"
	"log"
	"os"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	app := NewApp()
	err := wails.Run(&options.App{
		Title:             "Nebula",
		Width:             1320,
		Height:            820,
		MinWidth:          960,
		MinHeight:         640,
		BackgroundColour:  &options.RGBA{R: 12, G: 13, B: 12, A: 255},
		AssetServer:       &assetserver.Options{Assets: assets},
		OnStartup:         app.startup,
		OnBeforeClose:     app.onBeforeClose,
		OnShutdown:        app.onShutdown,
		Bind:              []interface{}{app},
		DisableResize:     false,
		Fullscreen:        false,
		Frameless:         false,
		StartHidden:       false,
		HideWindowOnClose: false,
		Windows: &windows.Options{
			Theme:                               windows.Dark,
			DisableWindowIcon:                   false,
			WebviewIsTransparent:                false,
			WebviewGpuIsDisabled:                os.Getenv("NEBULA_DISABLE_GPU") == "1",
			WebviewDisableRendererCodeIntegrity: os.Getenv("NEBULA_DISABLE_RCI") == "1",
			WebviewUserDataPath:                 os.Getenv("NEBULA_WEBVIEW2_DATA"),
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}
