package bot

import (
	"os"
	"strings"
)

// Optional YouTube cookies support.
//
// Cookies are read from YT_COOKIES_FILE when an operator provides a cookies.txt
// file. The normal fix for YouTube's "Sign in to confirm you're not a bot" on a
// server is a proxy, configured in Settings -> Superuser -> Music playback.

func (s *Service) resolveYouTubeCookies() (path string) {
	if p := strings.TrimSpace(os.Getenv("YT_COOKIES_FILE")); p != "" {
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() && fi.Size() > 0 {
			return p
		}
	}
	for _, p := range []string{"/data/cookies.txt", "cookies.txt"} {
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() && fi.Size() > 0 {
			return p
		}
	}
	return ""
}

// cookiesArgs returns `--cookies <path>` when a cookie file is available and
// the operator did not already pass cookie flags through YT_DLP_EXTRA_ARGS.
func (s *Service) cookiesArgs() []string {
	for _, a := range extraYTDLPArgs() {
		if a == "--cookies" || strings.HasPrefix(a, "--cookies=") ||
			a == "--cookies-from-browser" || strings.HasPrefix(a, "--cookies-from-browser=") {
			return nil
		}
	}
	path := s.resolveYouTubeCookies()
	if path == "" {
		return nil
	}
	return []string{"--cookies", path}
}
