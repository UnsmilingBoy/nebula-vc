package bot

import (
	"os"
	"path/filepath"
	"strings"
)

type MP3CacheStats struct {
	Files       int   `json:"files"`
	Bytes       int64 `json:"bytes"`
	MaxBytes    int64 `json:"maxBytes"`
	JobsRunning int   `json:"jobsRunning"`
}

// MP3CacheStats reports cached MP3 usage and running conversions.
func (s *Service) MP3CacheStats() MP3CacheStats {
	s.initMP3()
	st := MP3CacheStats{MaxBytes: s.mp3MaxCacheBytes()}
	if entries, err := os.ReadDir(s.mp3CacheDir); err == nil {
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".mp3") {
				continue
			}
			if info, err := e.Info(); err == nil {
				st.Files++
				st.Bytes += info.Size()
			}
		}
	}
	s.mp3Mu.Lock()
	for _, j := range s.mp3Jobs {
		if j != nil && !j.closed {
			st.JobsRunning++
		}
	}
	s.mp3Mu.Unlock()
	return st
}

// ClearMP3Cache removes all cached MP3 files. Settings (proxy, cookies) and the
// scratch directory are kept.
func (s *Service) ClearMP3Cache() (files int, bytes int64, err error) {
	s.initMP3()
	entries, err := os.ReadDir(s.mp3CacheDir)
	if err != nil {
		return 0, 0, err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".mp3") {
			continue
		}
		full := filepath.Join(s.mp3CacheDir, e.Name())
		var size int64
		if info, ierr := e.Info(); ierr == nil {
			size = info.Size()
		}
		if rerr := os.Remove(full); rerr == nil {
			files++
			bytes += size
		}
	}
	return files, bytes, nil
}
