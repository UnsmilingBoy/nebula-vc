package bot

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestYTDLPRunnerAndSearchParser(t *testing.T) {
	if testing.Short() {
		t.Skip("short mode")
	}
	dir := t.TempDir()
	src := `package main
import ("fmt"; "strings"; "os")
func main() {
	for _, a := range os.Args[1:] { if strings.HasPrefix(a, "ytsearch") { fmt.Print(` + "`" + `{"entries":[{"id":"Zi_XLOBDo_Y","title":"Billie Jean","uploader":"Michael Jackson","duration":294}]} ` + "`" + `); return } }
	fmt.Println("https://rr1.googlevideo.com/videoplayback?mime=audio%2Fwebm")
}`
	srcFile := filepath.Join(dir, "stub.go")
	if err := os.WriteFile(srcFile, []byte(src), 0o600); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(dir, "yt-dlp-stub.exe")
	cmd := exec.Command("go", "build", "-o", exe, srcFile)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build stub: %v %s", err, out)
	}

	t.Setenv("YT_DLP_PATH", exe)
	t.Setenv("SSL_CERT_FILE", filepath.Join(dir, "ca.crt"))
	_ = os.WriteFile(filepath.Join(dir, "ca.crt"), []byte("test"), 0o600)

	s := &Service{ytSem: make(chan struct{}, 2)}
	res, err := s.ytDlpSearch(context.Background(), "billie jean")
	if err != nil {
		t.Fatalf("search failed: %v", err)
	}
	if len(res.Items) != 1 || res.Items[0].ID != "Zi_XLOBDo_Y" || res.Items[0].Channel != "Michael Jackson" || res.Items[0].DurationSeconds != 294 {
		t.Fatalf("unexpected parsed search: %+v", res.Items)
	}
	out, err := s.runYTDLP(context.Background(), 5*time.Second, "-f", "bestaudio", "-g")
	if err != nil || !strings.Contains(string(out), "mime=audio%2Fwebm") {
		t.Fatalf("audio url run err: %v out=%s", err, out)
	}
}
