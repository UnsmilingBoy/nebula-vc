package bot

import (
	"context"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"nebula/server/internal/platform/apperror"
)

// YouTube music proxy.
//
// YouTube refuses anonymous downloads from many data-center IPs with
// "Sign in to confirm you're not a bot". yt-dlp can send all YouTube traffic
// (API calls and audio downloads) through an HTTP(S) or SOCKS proxy. The proxy
// URL is saved on the persistent MP3 volume from the superuser settings UI and
// passed to every yt-dlp run as `--proxy <url>`.
//
// Sources: YT_PROXY env var (operator override), then <MP3_CACHE_DIR>/yt-proxy.txt.

const savedYouTubeProxyFile = "yt-proxy.txt"

type YouTubeProxyStatus struct {
	Configured bool   `json:"configured"`
	Source     string `json:"source"` // saved | env | ""
	Proxy      string `json:"proxy,omitempty"` // masked, never includes the password
	UpdatedAt  int64  `json:"updatedAt,omitempty"`
}

func (s *Service) savedYouTubeProxyPath() string {
	s.initMP3()
	return filepath.Join(s.mp3CacheDir, savedYouTubeProxyFile)
}

func (s *Service) resolveYouTubeProxy() (proxy, source string) {
	if p := strings.TrimSpace(os.Getenv("YT_PROXY")); p != "" {
		return p, "env"
	}
	if b, err := os.ReadFile(s.savedYouTubeProxyPath()); err == nil {
		if p := strings.TrimSpace(string(b)); p != "" {
			return p, "saved"
		}
	}
	return "", ""
}

// maskProxyURL hides proxy credentials before the URL is returned to clients.
func maskProxyURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return ""
	}
	if u.User == nil {
		return u.Scheme + "://" + u.Host
	}
	if _, hasPass := u.User.Password(); hasPass {
		return u.Scheme + "://" + u.User.Username() + ":***@" + u.Host
	}
	return u.Scheme + "://" + u.User.Username() + "@" + u.Host
}

// ProxySummary is a short proxy status for the admin overview.
type ProxySummary struct {
	Configured bool   `json:"configured"`
	Source     string `json:"source"`
	Proxy      string `json:"proxy,omitempty"`
}

// ProxySummary returns the masked proxy status for the admin overview.
func (s *Service) ProxySummary() ProxySummary {
	st := s.YouTubeProxyStatus()
	return ProxySummary{Configured: st.Configured, Source: st.Source, Proxy: st.Proxy}
}

// YouTubeProxyStatus reports whether yt-dlp uses a proxy. Credentials are masked.
func (s *Service) YouTubeProxyStatus() YouTubeProxyStatus {
	proxy, source := s.resolveYouTubeProxy()
	if proxy == "" {
		return YouTubeProxyStatus{}
	}
	st := YouTubeProxyStatus{Configured: true, Source: source, Proxy: maskProxyURL(proxy)}
	if source == "saved" {
		if fi, err := os.Stat(s.savedYouTubeProxyPath()); err == nil {
			st.UpdatedAt = fi.ModTime().Unix()
		}
	}
	return st
}

// proxyArgs returns `--proxy <url>` when a proxy is configured and the operator
// did not already pass --proxy through YT_DLP_EXTRA_ARGS.
func (s *Service) proxyArgs() []string {
	for _, a := range extraYTDLPArgs() {
		if a == "--proxy" || strings.HasPrefix(a, "--proxy=") {
			return nil
		}
	}
	proxy, _ := s.resolveYouTubeProxy()
	if proxy == "" {
		return nil
	}
	return []string{"--proxy", proxy}
}

// normalizeProxyURL validates a proxy URL and returns it in canonical form.
func normalizeProxyURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", apperror.ErrValidation("Enter a proxy URL first.")
	}
	if len(raw) > 2048 {
		return "", apperror.ErrValidation("Proxy URL is too long.")
	}
	if strings.ContainsAny(raw, " \t\r\n\x00") {
		return "", apperror.ErrValidation("Proxy URL must not contain spaces.")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", apperror.ErrValidation("This is not a valid proxy URL.")
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https", "socks4", "socks4a", "socks5", "socks5h":
	default:
		return "", apperror.ErrValidation("Proxy URL must start with http://, https://, socks4:// or socks5://.")
	}
	u.Scheme = strings.ToLower(u.Scheme)
	if u.Host == "" || u.Hostname() == "" || u.Port() == "" {
		return "", apperror.ErrValidation("Proxy URL needs a host and port, for example http://1.2.3.4:8080 or socks5://user:pass@1.2.3.4:1080.")
	}
	if u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
		return "", apperror.ErrValidation("Proxy URL must only contain scheme, optional user and password, host and port.")
	}
	u.Path = ""
	return u.String(), nil
}

// SaveYouTubeProxy stores the proxy URL on the persistent MP3 volume so every
// yt-dlp run uses it immediately.
func (s *Service) SaveYouTubeProxy(raw string) (YouTubeProxyStatus, error) {
	proxy, err := normalizeProxyURL(raw)
	if err != nil {
		return YouTubeProxyStatus{}, err
	}
	s.initMP3()
	_ = os.MkdirAll(s.mp3CacheDir, 0o755)
	dst := s.savedYouTubeProxyPath()
	tmp, err := os.CreateTemp(s.mp3CacheDir, ".yt-proxy-*")
	if err != nil {
		return YouTubeProxyStatus{}, apperror.New(http.StatusInternalServerError, "PROXY_SAVE_FAILED", "Could not save the proxy on the server.")
	}
	tmpName := tmp.Name()
	_, werr := tmp.WriteString(proxy + "\n")
	cerr := tmp.Close()
	_ = os.Chmod(tmpName, 0o600)
	if werr != nil || cerr != nil {
		_ = os.Remove(tmpName)
		return YouTubeProxyStatus{}, apperror.New(http.StatusInternalServerError, "PROXY_SAVE_FAILED", "Could not save the proxy on the server.")
	}
	if err := os.Rename(tmpName, dst); err != nil {
		// Windows cannot rename over an existing file; remove then rename.
		_ = os.Remove(dst)
		if err2 := os.Rename(tmpName, dst); err2 != nil {
			_ = os.Remove(tmpName)
			return YouTubeProxyStatus{}, apperror.New(http.StatusInternalServerError, "PROXY_SAVE_FAILED", "Could not save the proxy on the server.")
		}
	}
	return s.YouTubeProxyStatus(), nil
}

// DeleteYouTubeProxy removes the saved proxy so yt-dlp connects directly.
func (s *Service) DeleteYouTubeProxy() (YouTubeProxyStatus, error) {
	if err := os.Remove(s.savedYouTubeProxyPath()); err != nil && !os.IsNotExist(err) {
		return YouTubeProxyStatus{}, apperror.New(http.StatusInternalServerError, "PROXY_DELETE_FAILED", "Could not remove the proxy from the server.")
	}
	return s.YouTubeProxyStatus(), nil
}

// IsSuperuser reports whether userID is a registered instance superuser.
func (s *Service) IsSuperuser(ctx context.Context, userID string) bool {
	if s.pool == nil || userID == "" {
		return false
	}
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND is_superuser=TRUE AND is_guest=FALSE)`, userID).Scan(&ok)
	return err == nil && ok
}
