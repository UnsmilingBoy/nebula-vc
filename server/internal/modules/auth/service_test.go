package auth

import "testing"

func TestCleanNicknameValidation(t *testing.T) {
	if _, err := cleanNickname("x"); err == nil {
		t.Fatal("expected too-short nickname to fail")
	}
	if _, err := cleanNickname("‎Star‌Light​"); err == nil {
		// Zero-width marks are stripped; resulting "StarLight" is valid and safe.
	}
	out, err := cleanNickname("  \u200bStarLight\u200f  ")
	if err != nil || out != "StarLight" {
		t.Fatalf("expected zero-width characters stripped, got %q err=%v", out, err)
	}
}
