package chat

import (
	"context"
	"strings"
	"testing"
)

func TestValidateContent(t *testing.T) {
	if _, err := validateContent("   ", false); err == nil {
		t.Fatal("expected empty message without attachment to fail")
	}
	body, err := validateContent("   ", true)
	if err != nil || body != "" {
		t.Fatalf("attachment-only message should be allowed, got %q, %v", body, err)
	}
	body, err = validateContent("  hello  ", false)
	if err != nil || body != "hello" {
		t.Fatalf("unexpected body %q, %v", body, err)
	}
	if _, err := validateContent(strings.Repeat("a", 4001), false); err == nil {
		t.Fatal("expected over-long message to fail")
	}
}

func TestIsAllowedGiphyURL(t *testing.T) {
	cases := map[string]bool{
		"https://media.giphy.com/media/abc123/giphy.gif":       true,
		"https://i.giphy.com/abc123.gif":                       true,
		"https://media.giphy.com/media/v1.Y2lk/giphy.gif":      true,
		"http://media.giphy.com/media/abc123/giphy.gif":        false,
		"https://evil.com/media/abc123/giphy.gif":              false,
		"https://media.giphy.com.evil.com/media/abc/giphy.gif": false,
		"https://media.giphy.com/media/abc123/giphy.mp4":       false,
		"https://user@media.giphy.com/media/abc/giphy.gif":     false,
		"javascript:alert(1)//.giphy.com/x.gif":                false,
		"":                                                     false,
	}
	for raw, want := range cases {
		if got := isAllowedGiphyURL(raw); got != want {
			t.Errorf("isAllowedGiphyURL(%q) = %v, want %v", raw, got, want)
		}
	}
}

func TestResolveAttachmentGifAndSticker(t *testing.T) {
	svc := &Service{}
	att, err := svc.resolveAttachment(context.Background(), &Attachment{URL: "https://media.giphy.com/media/x/giphy.gif", Kind: "gif", Name: "  Party time  "}, "")
	if err != nil || att == nil || att.Kind != "gif" || att.Name != "Party time" || att.Mime != "image/gif" {
		t.Fatalf("gif resolve failed: %+v %v", att, err)
	}
	if _, err := svc.resolveAttachment(context.Background(), &Attachment{URL: "https://evil.com/x.gif", Kind: "gif"}, ""); err == nil {
		t.Fatal("expected non-giphy gif to be rejected")
	}
	st, err := svc.resolveAttachment(context.Background(), &Attachment{URL: "sticker:nebula-rocket", Kind: "sticker"}, "")
	if err != nil || st == nil || st.Kind != "sticker" || st.Name != "nebula-rocket" {
		t.Fatalf("sticker resolve failed: %+v %v", st, err)
	}
	if _, err := svc.resolveAttachment(context.Background(), &Attachment{URL: "sticker:../evil", Kind: "sticker"}, ""); err == nil {
		t.Fatal("expected malformed sticker id to be rejected")
	}
	if _, err := svc.resolveAttachment(context.Background(), &Attachment{URL: "/uploads/chat/not-a-uuid", Kind: "image"}, ""); err == nil {
		t.Fatal("expected non-uuid upload url to be rejected")
	}
	if _, err := svc.resolveAttachment(context.Background(), &Attachment{URL: "https://example.com/a.png", Kind: "image"}, ""); err == nil {
		t.Fatal("expected arbitrary remote image url to be rejected")
	}
	if _, err := svc.resolveAttachment(context.Background(), &Attachment{URL: "sticker:x", Kind: "video"}, ""); err == nil {
		t.Fatal("expected unsupported kind to be rejected")
	}
}

func TestResolveAttachmentLegacy(t *testing.T) {
	svc := &Service{}
	att, err := svc.resolveAttachment(context.Background(), nil, "https://example.com/pics/cat.png?size=2")
	if err != nil || att == nil || att.Kind != "image" || att.Name != "cat.png" || att.URL != "https://example.com/pics/cat.png?size=2" {
		t.Fatalf("legacy image resolve failed: %+v %v", att, err)
	}
	att, err = svc.resolveAttachment(context.Background(), nil, "https://example.com/docs/report.pdf")
	if err != nil || att == nil || att.Kind != "file" || att.Name != "report.pdf" {
		t.Fatalf("legacy file resolve failed: %+v %v", att, err)
	}
	if _, err := svc.resolveAttachment(context.Background(), nil, "javascript:alert(1)"); err == nil {
		t.Fatal("expected unsafe legacy url to be rejected")
	}
	if att, err := svc.resolveAttachment(context.Background(), nil, ""); err != nil || att != nil {
		t.Fatalf("empty legacy attachment should resolve to nil, got %+v %v", att, err)
	}
}
