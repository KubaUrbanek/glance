package handler

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestHomeViewDoesNotExposeTargets(t *testing.T) {
	var snapshot homeSnapshot
	raw := `{"tiles":[{"entity":"scene.test","label":"Test","room":"A","state":"unknown","match":"active","targets":{"light.test":{}}}]}`
	if err := json.Unmarshal([]byte(raw), &snapshot); err != nil {
		t.Fatal(err)
	}
	tile := snapshot.Tiles[0]
	if !homeEntityID.MatchString(tile.Entity) || tile.Room != "A" || tile.Match != "active" {
		t.Fatal("missing display fields")
	}
	body, err := json.Marshal(snapshot)
	if err != nil || strings.Contains(string(body), "light.test") {
		t.Fatal("only display fields may pass through")
	}
}
