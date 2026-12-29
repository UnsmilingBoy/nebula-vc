package middleware

import (
	"fmt"
	"net/http"
	"time"

	"github.com/redis/go-redis/v9"
	"nebula/server/internal/platform/apperror"
)

// RateLimit is a Redis fixed-window limiter keyed by client IP.
func RateLimit(rdb *redis.Client, max int, window time.Duration) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ip := r.RemoteAddr
			bucket := time.Now().Truncate(window).Unix()
			key := fmt.Sprintf("rl:http:%s:%s:%d", r.URL.Path, ip, bucket)
			n, err := rdb.Incr(r.Context(), key).Result()
			if err == nil {
				if n == 1 {
					rdb.Expire(r.Context(), key, window+10*time.Second)
				}
				if n > int64(max) {
					apperror.WriteError(w, r, apperror.ErrRateLimited())
					return
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}
