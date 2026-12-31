package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Env                string
	Host               string
	Port               int
	PublicURL          string
	DatabaseURL        string
	DBMaxConns         int
	RedisAddr          string
	RedisPassword      string
	RedisDB            int
	JWTSecret          string
	AccessTokenTTL     time.Duration
	RefreshTokenTTL    time.Duration
	GuestSessionTTL    time.Duration
	LiveKitAPIKey      string
	LiveKitAPISecret   string
	LiveKitPublicURL   string
	LiveKitInternalURL string
	YouTubeAPIKey      string
	GiphyAPIKey        string
	CORSAllowedOrigins []string
	UploadDir          string
	SeedDemoData       bool
	SeedAdminUsername  string
	SeedAdminPassword  string
	SuperuserUsernames []string
}

func Load() (Config, error) {
	c := Config{
		Env:                getEnv("NEBULA_ENV", "development"),
		Host:               getEnv("HOST", "0.0.0.0"),
		Port:               getInt("API_PORT", 8080),
		PublicURL:          getEnv("PUBLIC_URL", "http://localhost:8080"),
		DatabaseURL:        os.Getenv("DATABASE_URL"),
		DBMaxConns:         getInt("DB_MAX_CONNS", 20),
		RedisAddr:          getEnv("REDIS_ADDR", "localhost:6379"),
		RedisPassword:      os.Getenv("REDIS_PASSWORD"),
		RedisDB:            getInt("REDIS_DB", 0),
		JWTSecret:          os.Getenv("JWT_SECRET"),
		AccessTokenTTL:     getDuration("ACCESS_TOKEN_TTL", 15*time.Minute),
		RefreshTokenTTL:    getDuration("REFRESH_TOKEN_TTL", 30*24*time.Hour),
		GuestSessionTTL:    getDuration("GUEST_SESSION_TTL", 2*time.Hour),
		LiveKitAPIKey:      os.Getenv("LIVEKIT_API_KEY"),
		LiveKitAPISecret:   os.Getenv("LIVEKIT_API_SECRET"),
		LiveKitPublicURL:   getEnv("LIVEKIT_PUBLIC_URL", "ws://localhost:7880"),
		LiveKitInternalURL: getEnv("LIVEKIT_INTERNAL_URL", "ws://localhost:7880"),
		YouTubeAPIKey:      os.Getenv("YOUTUBE_API_KEY"),
		GiphyAPIKey:        strings.TrimSpace(os.Getenv("GIPHY_API_KEY")),
		CORSAllowedOrigins: mergeOrigins(
			splitCSV(getEnv("CORS_ALLOWED_ORIGINS", "https://localhost,http://localhost:5173")),
			// Desktop (Wails) and local dev origins are always allowed; browsers cannot spoof Origin headers.
			[]string{"http://wails.localhost", "https://wails.localhost", "wails://wails", "app://wails", "http://localhost:34115", "http://localhost:1420", "http://localhost:5173"},
		),
		UploadDir:         getEnv("UPLOAD_DIR", "./data/uploads"),
		SeedDemoData:      getEnv("SEED_DEFAULT_SERVER", "true") == "true",
		SeedAdminUsername: os.Getenv("SEED_ADMIN_USERNAME"),
		SeedAdminPassword: os.Getenv("SEED_ADMIN_PASSWORD"),
		SuperuserUsernames: mergeOrigins(
			splitCSV(os.Getenv("SUPERUSER_USERNAMES")),
			splitCSV(strings.ToLower(strings.TrimSpace(os.Getenv("SUPERUSER_USERNAME")))),
		),
	}

	var missing []string
	if c.DatabaseURL == "" {
		missing = append(missing, "DATABASE_URL")
	}
	if len(c.JWTSecret) < 32 {
		missing = append(missing, "JWT_SECRET (min 32 chars)")
	}
	if c.LiveKitAPIKey == "" {
		missing = append(missing, "LIVEKIT_API_KEY")
	}
	if len(c.LiveKitAPISecret) < 16 {
		missing = append(missing, "LIVEKIT_API_SECRET (min 16 chars)")
	}
	if c.Port < 1 || c.Port > 65535 {
		return Config{}, fmt.Errorf("invalid API_PORT: %d", c.Port)
	}
	if len(missing) > 0 {
		return Config{}, fmt.Errorf("missing or invalid required configuration: %s", strings.Join(missing, ", "))
	}
	return c, nil
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func getInt(key string, fallback int) int {
	v, err := strconv.Atoi(os.Getenv(key))
	if err != nil {
		return fallback
	}
	return v
}

func getDuration(key string, fallback time.Duration) time.Duration {
	d, err := time.ParseDuration(os.Getenv(key))
	if err != nil || d <= 0 {
		return fallback
	}
	return d
}

func splitCSV(s string) []string {
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func mergeOrigins(groups ...[]string) []string {
	seen := map[string]bool{}
	var out []string
	for _, g := range groups {
		for _, o := range g {
			o = strings.TrimSpace(o)
			if o != "" && !seen[o] {
				seen[o] = true
				out = append(out, o)
			}
		}
	}
	return out
}
