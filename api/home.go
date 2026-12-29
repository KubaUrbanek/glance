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

type homeTile struct {
	Entity string `json:"entity"`
	Label  string `json:"label"`
	State  string `json:"state"`
	Unit   string `json:"unit,omitempty"`
	Room   string `json:"room,omitempty"`
	Match  string `json:"match,omitempty"`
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
		writeHomeSnapshot(w, r)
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
			time.Since(snapshot.UpdatedAt) < 3*time.Minute {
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
	for _, tile := range snapshot.Tiles {
		if !homeEntityID.MatchString(tile.Entity) || seen[tile.Entity] ||
			len(tile.Label) == 0 || len(tile.Label) > 160 || len(tile.State) > 80 || len(tile.Unit) > 24 || len(tile.Room) > 160 ||
			(tile.Match != "" && tile.Match != "unknown" && tile.Match != "active" && tile.Match != "inactive") {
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
	w.WriteHeader(http.StatusNoContent)
}
