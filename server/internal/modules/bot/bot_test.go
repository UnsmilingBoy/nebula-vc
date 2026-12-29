package bot

import "testing"

func TestExtractYouTubeID(t *testing.T) {
	cases := map[string]string{
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ": "dQw4w9WgXcQ",
		"https://youtu.be/dQw4w9WgXcQ?t=10":           "dQw4w9WgXcQ",
		"https://www.youtube.com/shorts/dQw4w9WgXcQ":  "dQw4w9WgXcQ",
		"dQw4w9WgXcQ":                   "dQw4w9WgXcQ",
		"https://example.com/audio.mp3": "",
		"javascript:alert(1)":           "",
	}
	for input, want := range cases {
		if got := ExtractYouTubeID(input); got != want {
			t.Errorf("ExtractYouTubeID(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestParseISODuration(t *testing.T) {
	cases := map[string]int{"PT4M13S": 253, "PT3H2M1S": 10921, "PT45S": 45, "PT0S": 0, "invalid": 0, "P1DT1S": 86401}
	for in, want := range cases {
		if got := parseISODuration(in); got != want {
			t.Errorf("parseISODuration(%q)=%d want %d", in, got, want)
		}
	}
}

func TestMajority(t *testing.T) {
	if majority(0) != 1 || majority(2) != 2 || majority(3) != 2 || majority(10) != 6 {
		t.Fatal("unexpected vote-skip majority thresholds")
	}
}
