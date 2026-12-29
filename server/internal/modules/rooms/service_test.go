package rooms

import "testing"

func TestZonePlacementPlanetAndMoon(t *testing.T) {
	planet := Room{ID: "planet-1", Kind: "planet"}
	z, parent, kind, lk := ZonePlacement(planet)
	if z != "planet-1" || parent != "planet-1" || kind != "planet" || lk != "nebula_room_planet1" {
		t.Fatalf("unexpected planet placement: %s %s %s %s", z, parent, kind, lk)
	}

	moonParent := "planet-1"
	moon := Room{ID: "moon-9", Kind: "moon", ParentID: &moonParent}
	z, parent, kind, lk = ZonePlacement(moon)
	if z != "moon-9" || parent != "planet-1" || kind != "moon" || lk != "nebula_room_planet1" {
		t.Fatalf("moon must share parent planet LiveKit room, got: %s %s %s %s", z, parent, kind, lk)
	}
}

func TestNormalizeMoonNamesAlwaysThreeRealDistinctNames(t *testing.T) {
	m, err := normalizeMoonNames([]string{"Io", "Io", ""}, 0)
	if err != nil || len(m) != 3 || m[0] != "Io" || m[1] == "Io" || m[2] == "Io" {
		t.Fatalf("unexpected normalized moons: %#v err=%v", m, err)
	}
	if _, err := normalizeMoonNames([]string{"x"}, 0); err == nil {
		t.Fatal("expected short moon name to fail")
	}
}
