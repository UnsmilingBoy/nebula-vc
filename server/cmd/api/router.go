package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"

	"nebula/server/internal/config"
	"nebula/server/internal/modules/admin"
	"nebula/server/internal/modules/auth"
	"nebula/server/internal/modules/bot"
	"nebula/server/internal/modules/chat"
	"nebula/server/internal/modules/dm"
	"nebula/server/internal/modules/emotes"
	"nebula/server/internal/modules/friends"
	"nebula/server/internal/modules/gifs"
	"nebula/server/internal/modules/media"
	"nebula/server/internal/modules/rooms"
	"nebula/server/internal/modules/servers"
	"nebula/server/internal/modules/users"
	"nebula/server/internal/platform/apperror"
	"nebula/server/internal/platform/logbuf"
	"nebula/server/internal/platform/middleware"
	"nebula/server/internal/realtime"
)

type routerDeps struct {
	cfg    config.Config
	pool   *pgxpool.Pool
	rdb    *redis.Client
	logger *slog.Logger
	logBuf *logbuf.Buffer
	ctx    context.Context
}

func buildRouter(d routerDeps) http.Handler {
	ctx := d.ctx
	cfg, pool, rdb, logger := d.cfg, d.pool, d.rdb, d.logger
	serversSvc := servers.NewService(pool, rdb)
	if cfg.SeedDemoData {
		if err := serversSvc.SeedDefaults(ctx); err != nil {
			logger.Warn("seed defaults failed", "error", err)
		}
	}
	if cfg.SeedAdminUsername != "" && cfg.SeedAdminPassword != "" {
		hash, _ := bcrypt.GenerateFromPassword([]byte(cfg.SeedAdminPassword), 12)
		_, err := pool.Exec(ctx, `INSERT INTO users(username, display_name, password_hash) VALUES($1,$1,$2) ON CONFLICT (username) DO NOTHING`, cfg.SeedAdminUsername, string(hash))
		if err != nil {
			logger.Warn("seed admin failed", "error", err)
		}
	}
	// Bootstrap instance superuser(s): explicit SUPERUSER_USERNAMES + SEED_ADMIN_USERNAME are always
	// promoted. When none are configured, the earliest registered account becomes superuser if no
	// superuser exists yet.
	superNames := append([]string{}, cfg.SuperuserUsernames...)
	if cfg.SeedAdminUsername != "" {
		superNames = append(superNames, cfg.SeedAdminUsername)
	}
	cleanNames := make([]string, 0, len(superNames))
	for _, n := range superNames {
		n = strings.ToLower(strings.TrimSpace(n))
		if n != "" {
			cleanNames = append(cleanNames, n)
		}
	}
	if len(cleanNames) > 0 {
		if _, err := pool.Exec(ctx, `UPDATE users SET is_superuser=TRUE WHERE is_guest=FALSE AND lower(username::text) = ANY($1::text[])`, cleanNames); err != nil {
			logger.Warn("promote configured superusers failed", "error", err)
		}
	}
	// The system seed account is never a human superuser; always clear any legacy flag on it.
	_, _ = pool.Exec(ctx, `UPDATE users SET is_superuser=FALSE WHERE username='nebula_system'`)
	if len(cleanNames) == 0 {
		var hasSuper bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE is_superuser=TRUE AND is_guest=FALSE AND username <> 'nebula_system')`).Scan(&hasSuper); err == nil && !hasSuper {
			_, _ = pool.Exec(ctx, `UPDATE users SET is_superuser=TRUE WHERE id=(SELECT id FROM users WHERE is_guest=FALSE AND password_hash IS NOT NULL AND username <> 'nebula_system' ORDER BY created_at ASC LIMIT 1)`)
		}
	}

	presence := realtime.NewPresenceStore(rdb)
	roomsSvc := rooms.NewService(pool, rdb, presence, cfg)
	chatSvc := chat.NewService(pool, nil) // bus attached below
	dmSvc := dm.NewService(pool, chatSvc, cfg, nil)
	botSvc := bot.NewService(pool, rdb, presence, nil, cfg.YouTubeAPIKey)
	botSvc.SetStreamSecret(cfg.JWTSecret)

	hub := realtime.NewHub(cfg.JWTSecret, cfg.CORSAllowedOrigins, presence, roomsSvc.CanAccess, dmSvc.CanAccess, logger)
	bus := realtime.NewBus(rdb, hub, logger)
	hub.SetBus(bus)
	chatSvc.SetBus(bus)
	dmSvc.SetBus(bus)
	botSvc.SetBus(bus)
	friendsSvc := friends.NewService(pool, presence)
	friendsSvc.SetBus(bus)
	friendsH := friends.NewHandler(friendsSvc)
	go bus.Run(d.ctx)

	usersSvc := users.NewService(users.NewRepository(pool))
	authSvc := auth.NewService(pool, cfg)

	authH := auth.NewHandler(authSvc, cfg)
	usersH := users.NewHandler(usersSvc)
	serversH := servers.NewHandler(serversSvc)
	serversSvc.SetBus(bus)
	roomsH := rooms.NewHandler(roomsSvc, pool)
	chatH := chat.NewHandler(chatSvc, roomsSvc, rdb)
	dmH := dm.NewHandler(dmSvc, chatSvc, pool)
	botH := bot.NewHandler(botSvc, roomsSvc)
	mediaH, err := media.NewHandler(cfg.UploadDir, pool)
	if err != nil {
		logger.Error("create upload dir failed", "error", err)
		os.Exit(1)
	}
	emotesH := emotes.NewHandler(pool, roomsSvc, serversSvc, cfg.UploadDir)
	gifsH := gifs.NewHandler(gifs.NewService(cfg.GiphyAPIKey, rdb))
	adminH := admin.NewHandler(admin.NewService(pool, rdb, d.logBuf, botSvc))

	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.SecurityHeaders)
	r.Use(middleware.Recover(logger))
	r.Use(middleware.Logger(logger))
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   cfg.CORSAllowedOrigins,
		AllowedMethods:   []string{"GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-Request-ID", "Range", "If-Range"},
		ExposedHeaders:   []string{"X-Request-ID", "Content-Range", "Accept-Ranges", "Content-Length"},
		AllowCredentials: true,
		MaxAge:           300,
	}))

	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		apperror.WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "service": "nebula-api"})
	})
	r.Get("/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		pgErr := pool.Ping(ctx)
		rdErr := rdb.Ping(ctx).Err()
		status := http.StatusOK
		state := "ready"
		if pgErr != nil || rdErr != nil {
			status = http.StatusServiceUnavailable
			state = "degraded"
		}
		apperror.WriteJSON(w, status, map[string]any{"status": state, "checks": map[string]bool{"postgres": pgErr == nil, "redis": rdErr == nil}})
	})

	r.Handle("/ws", hub)
	// Chat attachments are streamed from the attachments table (hardened headers); everything else
	// under /uploads is static avatar/emote imagery.
	r.Get("/uploads/chat/{id}", mediaH.ServeChatAttachment)
	r.Mount("/uploads", cacheStatic(cfg.UploadDir))

	r.Route("/api/v1", func(r chi.Router) {
		r.With(middleware.RateLimit(rdb, 30, time.Minute)).Post("/auth/guest", authH.Guest)
		r.With(middleware.RateLimit(rdb, 20, time.Minute)).Post("/auth/register", authH.Register)
		r.With(middleware.RateLimit(rdb, 20, time.Minute)).Post("/auth/login", authH.Login)
		r.With(middleware.RateLimit(rdb, 40, time.Minute)).Post("/auth/refresh", authH.Refresh)
		r.Post("/auth/logout", authH.Logout)

		// Signed-ticket audio stream proxy (used by <audio> which cannot send Bearer headers).
		// No request Timeout middleware so full tracks can stream uninterrupted.
		r.Get("/rooms/{id}/bot/audio-stream", botH.StreamAudio)

		// Audio URL resolution may run yt-dlp + JS challenge solving: allow up to 80s.
		r.Group(func(r chi.Router) {
			r.Use(middleware.Auth(cfg.JWTSecret))
			r.Use(chimiddleware.Timeout(80 * time.Second))
			r.Get("/rooms/{id}/bot/audio-url", botH.AudioURL)
		})

		r.Group(func(r chi.Router) {
			r.Use(middleware.Auth(cfg.JWTSecret))
			r.Use(chimiddleware.Timeout(30 * time.Second))

			r.Get("/me", usersH.Me)
			r.Patch("/me", usersH.UpdateMe)
			r.Get("/users/search", usersH.Search)
			r.Get("/users/{id}", usersH.GetUser)

			r.Get("/servers", serversH.List)
			r.Get("/servers/discover", serversH.Discover)
			r.Get("/servers/resolve", serversH.Resolve)
			r.With(middleware.RequireRegistered).Post("/servers", serversH.Create)
			r.Get("/servers/{id}", serversH.Get)
			r.Post("/servers/{id}/join", serversH.Join)
			r.Post("/servers/{id}/visit", serversH.Visit)
			r.Post("/servers/{id}/leave", serversH.Leave)
			r.Get("/servers/{id}/members", serversH.Members)
			r.Get("/servers/{id}/rooms", roomsH.ListByServer)
			r.With(middleware.RequireRegistered).Post("/servers/{id}/rooms", roomsH.CreateForServer)

			r.Group(func(r chi.Router) {
				r.Use(middleware.RequireRegistered)
				r.Patch("/servers/{id}", serversH.Update)
				r.Patch("/servers/{id}/members/{userId}/role", serversH.SetRole)
				r.Post("/servers/{id}/roles", serversH.AssignRole)
				r.Delete("/servers/{id}/members/{userId}", serversH.KickMember)
				r.Post("/admin/superuser", serversH.SetSuperuser)
				r.Get("/admin/superusers", serversH.Superusers)
				r.Get("/admin/servers", serversH.AllServers)
				r.Get("/admin/overview", adminH.Overview)
				r.Get("/admin/logs", adminH.Logs)
				r.Get("/admin/server-overview", adminH.Servers)
				r.Delete("/admin/cache/mp3", adminH.ClearMP3Cache)
				r.Get("/admin/youtube-proxy", botH.YouTubeProxy)
				r.Put("/admin/youtube-proxy", botH.SaveYouTubeProxy)
				r.Delete("/admin/youtube-proxy", botH.DeleteYouTubeProxy)
				r.Delete("/rooms/{id}", roomsH.Delete)
			})

			r.Get("/rooms/{id}", roomsH.Get)
			r.Post("/rooms/{id}/token", roomsH.Token)
			r.Get("/rooms/{id}/messages", chatH.ListRoomMessages)
			r.Post("/rooms/{id}/messages", chatH.PostRoomMessage)

			r.Get("/servers/{id}/emotes", emotesH.List)
			r.With(middleware.RequireRegistered).Post("/servers/{id}/emotes", emotesH.Create)
			r.With(middleware.RequireRegistered).Delete("/servers/{id}/emotes/{emoteId}", emotesH.Delete)

			r.Get("/gifs/trending", gifsH.Trending)
			r.Get("/gifs/search", gifsH.Search)

			r.Get("/rooms/{id}/bot", botH.State)
			r.Post("/rooms/{id}/bot/items", botH.Add)
			r.Post("/rooms/{id}/bot/control", botH.Control)
			r.Post("/rooms/{id}/bot/vote-skip", botH.VoteSkip)
			r.Get("/rooms/{id}/bot/mp3-status", botH.MP3Status)
			r.Get("/youtube/search", botH.YouTubeSearch)

			r.With(middleware.RequireRegistered).Post("/uploads/avatar", mediaH.UploadAvatar)
			r.Post("/uploads/chat", mediaH.UploadChat)

			r.Group(func(r chi.Router) {
				r.Use(middleware.RequireRegistered)
				r.Get("/friends", friendsH.List)
				r.Post("/friends", friendsH.Add)
				r.Delete("/friends/{userId}", friendsH.Remove)
				r.Get("/dm", dmH.List)
				r.Post("/dm", dmH.Open)
				r.Get("/dm/{id}/messages", dmH.Messages)
				r.Post("/dm/{id}/messages", dmH.PostMessage)
				r.Post("/dm/{id}/call-token", dmH.CallToken)
			})
		})
	})

	return r
}

func cacheStatic(dir string) http.Handler {
	inlineExts := map[string]string{
		".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	}
	return http.StripPrefix("/uploads/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "..") || strings.Contains(r.URL.Path, "\\") {
			http.NotFound(w, r)
			return
		}
		rel := strings.TrimPrefix(filepath.ToSlash(filepath.Clean("/"+r.URL.Path)), "/")
		if rel == "" || rel == "." {
			http.NotFound(w, r)
			return
		}
		full := filepath.Join(dir, filepath.FromSlash(rel))
		rootAbs, err := filepath.Abs(dir)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		fullAbs, err := filepath.Abs(full)
		if err != nil || !strings.HasPrefix(fullAbs, rootAbs+string(filepath.Separator)) {
			http.NotFound(w, r)
			return
		}
		f, err := os.Open(fullAbs)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		stat, err := f.Stat()
		if err != nil || stat.IsDir() {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=86400, immutable")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		ext := strings.ToLower(filepath.Ext(fullAbs))
		if ct, ok := inlineExts[ext]; ok && r.URL.Query().Get("download") != "1" {
			w.Header().Set("Content-Type", ct)
			w.Header().Set("Content-Disposition", "inline")
		} else {
			// Never let a non-image upload execute inline on our origin.
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("Content-Disposition", "attachment")
		}
		http.ServeContent(w, r, filepath.Base(fullAbs), stat.ModTime(), f)
	}))
}
