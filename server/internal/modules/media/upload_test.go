package media

import (
	"strings"
	"testing"
)

func TestSanitizeFilename(t *testing.T) {
	cases := map[string]string{
		"cat.png":                     "cat.png",
		`C:\Users\me\Desktop\cat.png`: "cat.png",
		"../../etc/passwd":            "passwd",
		"  report \"final\".pdf  ":    "report final.pdf",
		"..":                          "file",
		"":                            "file",
		"a/b/":                        "file",
	}
	for raw, want := range cases {
		if got := SanitizeFilename(raw); got != want {
			t.Errorf("SanitizeFilename(%q) = %q, want %q", raw, got, want)
		}
	}
	long := strings.Repeat("x", 300) + ".png"
	got := SanitizeFilename(long)
	if len([]rune(got)) > 160 || !strings.HasSuffix(got, ".png") {
		t.Fatalf("long filename not truncated correctly: len=%d suffix=%q", len([]rune(got)), got[len(got)-4:])
	}
}

func TestDetectImage(t *testing.T) {
	png := []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0}
	if mime, ext, ok := DetectImage(png); !ok || mime != "image/png" || ext != ".png" {
		t.Fatalf("png detect failed: %q %q %v", mime, ext, ok)
	}
	if _, _, ok := DetectImage([]byte("<html><body>hi</body></html>")); ok {
		t.Fatal("html must not be detected as image")
	}
	if _, _, ok := DetectImage([]byte("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>")); ok {
		t.Fatal("svg must not be detected as image")
	}
}
