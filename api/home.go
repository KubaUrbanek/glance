package handler

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"glance/auth"
)

type homeInk struct {
	Black   *float64 `json:"black,omitempty"`
	Cyan    *float64 `json:"cyan,omitempty"`
	Magenta *float64 `json:"magenta,omitempty"`
	Yellow  *float64 `json:"yellow,omitempty"`
}

type homeTile struct {
	Door            bool     `json:"door,omitempty"`
	Current         *float64 `json:"current,omitempty"`
	Target          *float64 `json:"target,omitempty"`
	TemperatureUnit string   `json:"temperatureUnit,omitempty"`
	Ink             *homeInk `json:"ink,omitempty"`
	Entity          string   `json:"entity"`
	Label           string   `json:"label"`
	Room            string   `json:"room,omitempty"`
	State           string   `json:"state"`
	Match           string   `json:"match,omitempty"`
	Eligible        bool     `json:"eligible,omitempty"`
	Control         bool     `json:"control,omitempty"`
	Unit            string   `json:"unit,omitempty"`
}

type homeSnapshot struct {
	Tiles     []homeTile `json:"tiles"`
	UpdatedAt time.Time  `json:"updatedAt"`
}

const homeSnapshotKey = "glance:home:snapshot:v1"

var homeEntityID = regexp.MustCompile(`^(scene|sensor|binary_sensor|light|switch|fan|climate|vacuum|cover)\.[a-z0-9_]+$`)
var homeClient = &http.Client{
	Timeout: 5 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func homeStoreConfig() (string, string) {
	endpoint := os.Getenv("KV_REST_API_URL")
	token := os.Getenv("KV_REST_API_TOKEN")
	if endpoint == "" && token == "" {
		endpoint = os.Getenv("UPSTASH_REDIS_REST_URL")
		token = os.Getenv("UPSTASH_REDIS_REST_TOKEN")
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return "", ""
	}
	return endpoint, token
}

func homeStore(r *http.Request, command ...any) (json.RawMessage, error) {
	endpoint, token := homeStoreConfig()
	body, err := json.Marshal(command)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := homeClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var result struct {
		Result json.RawMessage `json:"result"`
		Error  string          `json:"error"`
	}
	if resp.StatusCode != http.StatusOK ||
		json.NewDecoder(io.LimitReader(resp.Body, 128<<10)).Decode(&result) != nil ||
		result.Error != "" || result.Result == nil {
		return nil, errors.New("magazyn danych domu jest niedostępny")
	}
	return result.Result, nil
}

func HomeHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	switch r.Method {
	case http.MethodGet:
		if auth.RequireAuth(w, r) {
			readHomeSnapshot(w, r)
		}
	case http.MethodPost:
		switch r.Header.Get("X-Glance-Home") {
		case "control":
			controlHome(w, r)
		case "claim":
			claimHome(w, r)
		case "", "snapshot":
			writeHomeSnapshot(w, r)
		default:
			w.WriteHeader(400)
		}
	default:
		w.Header().Set("Allow", "GET, POST")
		auth.WriteJSONError(w, http.StatusMethodNotAllowed, "Niedozwolona metoda")
	}
}

func readHomeSnapshot(w http.ResponseWriter, r *http.Request) {
	result := struct {
		DashboardURL string `json:"dashboardUrl,omitempty"`
		Status       string `json:"status"`
		homeSnapshot
	}{Status: "setup", homeSnapshot: homeSnapshot{Tiles: []homeTile{}}}

	dashboard, err := url.Parse(os.Getenv("GLANCE_HA_DASHBOARD_URL"))
	if err == nil && (dashboard.Scheme == "https" || dashboard.Scheme == "http") &&
		dashboard.Hostname() != "" && dashboard.User == nil {
		result.DashboardURL = dashboard.String()
	}
	if endpoint, token := homeStoreConfig(); endpoint != "" && token != "" {
		result.Status = "offline"
		raw, err := homeStore(r, "GET", homeSnapshotKey)
		var encoded string
		var snapshot homeSnapshot
		if err == nil && json.Unmarshal(raw, &encoded) == nil &&
			json.Unmarshal([]byte(encoded), &snapshot) == nil &&
			fresh(snapshot) {
			for i, t := range snapshot.Tiles {
				snapshot.Tiles[i].Control = t.Eligible && allowed(t.Entity) && (t.State == "on" || t.State == "off")
			}
			result.Status, result.homeSnapshot = "online", snapshot
		}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(result)
}

func writeHomeSnapshot(w http.ResponseWriter, r *http.Request) {
	secret := os.Getenv("GLANCE_HA_PUSH_KEY")
	provided, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if len(secret) < 32 || !ok || subtle.ConstantTimeCompare([]byte(secret), []byte(provided)) != 1 {
		auth.WriteJSONError(w, http.StatusUnauthorized, "Brak autoryzacji nadajnika")
		return
	}
	if endpoint, token := homeStoreConfig(); endpoint == "" || token == "" {
		auth.WriteJSONError(w, http.StatusServiceUnavailable, "Magazyn danych domu nie jest skonfigurowany")
		return
	}
	var snapshot homeSnapshot
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 20<<10))
	if decoder.Decode(&snapshot) != nil || decoder.Decode(new(any)) != io.EOF ||
		len(snapshot.Tiles) == 0 || len(snapshot.Tiles) > 24 {
		auth.WriteJSONError(w, http.StatusBadRequest, "Nieprawidłowa lista urządzeń")
		return
	}
	seen := make(map[string]bool, len(snapshot.Tiles))
	for i, tile := range snapshot.Tiles {
		view := &snapshot.Tiles[i]
		view.Control = false
		view.Door = tile.Door && strings.HasPrefix(tile.Entity, "binary_sensor.")
		if !strings.HasPrefix(tile.Entity, "sensor.") {
			view.Ink = nil
		}
		if !strings.HasPrefix(tile.Entity, "climate.") || (tile.TemperatureUnit != "°C" && tile.TemperatureUnit != "°F") {
			view.Current, view.Target, view.TemperatureUnit = nil, nil, ""
		}
		if !strings.HasPrefix(tile.Entity, "scene.") || (tile.Match != "active" && tile.Match != "inactive") {
			snapshot.Tiles[i].Match = ""
		}
		if !homeEntityID.MatchString(tile.Entity) || seen[tile.Entity] ||
			len(tile.Label) == 0 || len(tile.Label) > 160 || len(tile.State) > 80 || len(tile.Unit) > 24 || len(tile.Room) > 160 {
			auth.WriteJSONError(w, http.StatusBadRequest, "Nieprawidłowe dane urządzenia")
			return
		}
		seen[tile.Entity] = true
	}

	snapshot.UpdatedAt = time.Now().UTC()
	value, err := json.Marshal(snapshot)
	if err != nil {
		auth.WriteJSONError(w, http.StatusBadRequest, "Nieprawidłowe dane urządzenia")
		return
	}
	reply, err := homeStore(r, "SET", homeSnapshotKey, string(value), "EX", 180)
	if err != nil || string(reply) != `"OK"` {
		auth.WriteJSONError(w, http.StatusServiceUnavailable, "Nie udało się zapisać danych domu")
		return
	}
	// Opt-in push senders receive only a hint. Claiming still requires the
	// independent receiver credential. Never fail a stored snapshot on hint failure.
	if r.Header.Get("X-Glance-Home") == "snapshot" {
		pending := false
		if os.Getenv("VERCEL_ENV") != "preview" && os.Getenv("GLANCE_HOME_ALLOWED") != "" {
			exists, err := homeStore(r, "EXISTS", pendingHome)
			pending = err == nil && string(exists) == "1"
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"pending": pending})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Control and the outbound HA receiver have distinct credentials from snapshot push.
const pendingHome = "glance:home:pending:v1"

type homeAction struct {
	Entity   string    `json:"entity"`
	Action   string    `json:"action"`
	Snapshot time.Time `json:"snapshot"`
}

func fresh(s homeSnapshot) bool {
	age := time.Since(s.UpdatedAt)
	return age >= 0 && age < 3*time.Minute
}

func allowed(id string) bool {
	if os.Getenv("VERCEL_ENV") == "preview" {
		return false
	}
	control, claim := os.Getenv("GLANCE_HOME_CONTROL_KEY"), os.Getenv("GLANCE_HOME_CLAIM_KEY")
	push := os.Getenv("GLANCE_HA_PUSH_KEY")
	if len(control) < 32 || len(claim) < 32 || len(push) < 32 || control == claim || control == push || claim == push || !auth.IsRequired() || auth.IsMisconfigured() || !homeEntityID.MatchString(id) || !strings.HasPrefix(id, "light.") {
		return false
	}
	// A list, whitespace or an unset binding must fail closed.
	return id == os.Getenv("GLANCE_HOME_ALLOWED")
}

func validAction(a homeAction) bool {
	return allowed(a.Entity) && (a.Action == "on" || a.Action == "off")
}

func homeBearer(r *http.Request, key string) bool {
	secret := os.Getenv(key)
	return len(secret) >= 32 && subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+secret)) == 1
}

func controlHome(w http.ResponseWriter, r *http.Request) {
	if !auth.RequireAuth(w, r) {
		return
	}
	if !homeBearer(r, "GLANCE_HOME_CONTROL_KEY") || r.Header.Get("Origin") != "https://"+r.Host || r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(403)
		return
	}
	var a homeAction
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	d.DisallowUnknownFields()
	if d.Decode(&a) != nil || d.Decode(new(any)) != io.EOF || !validAction(a) {
		w.WriteHeader(400)
		return
	}
	raw, err := homeStore(r, "GET", homeSnapshotKey)
	var encoded string
	var snap homeSnapshot
	if err != nil || json.Unmarshal(raw, &encoded) != nil || json.Unmarshal([]byte(encoded), &snap) != nil || !fresh(snap) || !snap.UpdatedAt.Equal(a.Snapshot) {
		w.WriteHeader(409)
		return
	}
	for _, t := range snap.Tiles {
		if !t.Eligible || t.Entity != a.Entity || t.State == "unavailable" || !(a.Action == "on" && t.State == "off" || a.Action == "off" && t.State == "on") {
			continue
		}
		// At most one intent per entity per snapshot, even after the consumer claims it.
		key := "glance:home:used:" + a.Entity + ":" + snap.UpdatedAt.UTC().Format(time.RFC3339Nano)
		reply, err := homeStore(r, "SET", key, "1", "NX", "EX", 200)
		if err != nil || string(reply) != `"OK"` {
			w.WriteHeader(409)
			return
		}
		body, _ := json.Marshal(a)
		reply, err = homeStore(r, "SET", pendingHome, string(body), "NX", "EX", 70)
		if err != nil || string(reply) != `"OK"` {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(202)
		return
	}
	w.WriteHeader(409)
}

func claimHome(w http.ResponseWriter, r *http.Request) {
	if os.Getenv("VERCEL_ENV") == "preview" {
		w.WriteHeader(403)
		return
	}
	if !allowed(os.Getenv("GLANCE_HOME_ALLOWED")) || !homeBearer(r, "GLANCE_HOME_CLAIM_KEY") {
		w.WriteHeader(403)
		return
	}
	raw, err := homeStore(r, "GETDEL", pendingHome)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	var encoded string
	var a homeAction
	w.Header().Set("Content-Type", "application/json")
	if json.Unmarshal(raw, &encoded) != nil || json.Unmarshal([]byte(encoded), &a) != nil || !validAction(a) || !fresh(homeSnapshot{UpdatedAt: a.Snapshot}) {
		io.WriteString(w, "{}")
		return
	}
	// The push preceding a claim may have withdrawn permission or changed state.
	raw, err = homeStore(r, "GET", homeSnapshotKey)
	var current homeSnapshot
	if err == nil && json.Unmarshal(raw, &encoded) == nil && json.Unmarshal([]byte(encoded), &current) == nil &&
		fresh(current) && current.UpdatedAt.After(a.Snapshot) {
		for _, t := range current.Tiles {
			if t.Eligible && t.Entity == a.Entity && (a.Action == "on" && t.State == "off" || a.Action == "off" && t.State == "on") {
				json.NewEncoder(w).Encode(a)
				return
			}
		}
	}
	io.WriteString(w, "{}")
}
