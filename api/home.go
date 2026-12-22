package handler

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"glance/auth"
)

type homeTile struct {
	Entity string `json:"entity"`
	Label  string `json:"label"`
	State  string `json:"state"`
	Unit   string `json:"unit,omitempty"`
}

var homeEntityID = regexp.MustCompile(`^[a-z0-9_]+\.[a-z0-9_]+$`)
var homeClient = &http.Client{
	Timeout: 5 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func HomeHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method != http.MethodGet {
		auth.WriteJSONError(w, http.StatusMethodNotAllowed, "Niedozwolona metoda")
		return
	}
	if !auth.RequireAuth(w, r) {
		return
	}

	result := struct {
		DashboardURL string     `json:"dashboardUrl,omitempty"`
		Status       string     `json:"status"`
		Tiles        []homeTile `json:"tiles"`
	}{Status: "setup", Tiles: []homeTile{}}

	dashboard, err := url.Parse(os.Getenv("GLANCE_HA_DASHBOARD_URL"))
	if err == nil && (dashboard.Scheme == "https" || dashboard.Scheme == "http") &&
		dashboard.Hostname() != "" && dashboard.User == nil {
		result.DashboardURL = dashboard.String()
	}

	base, err := url.Parse(strings.TrimSpace(os.Getenv("GLANCE_HA_API_URL")))
	token := strings.TrimSpace(os.Getenv("GLANCE_HA_TOKEN"))
	var tiles []homeTile
	if err == nil && base.Scheme == "https" && base.Hostname() != "" && base.User == nil &&
		token != "" && json.Unmarshal([]byte(os.Getenv("GLANCE_HA_TILES")), &tiles) == nil &&
		len(tiles) > 0 && len(tiles) <= 12 {
		result.Tiles = tiles
		var wg sync.WaitGroup
		for i := range result.Tiles {
			tile := &result.Tiles[i]
			tile.State, tile.Unit = "unavailable", ""
			if !homeEntityID.MatchString(tile.Entity) {
				continue
			}
			wg.Add(1)
			go func(tile *homeTile) {
				defer wg.Done()
				endpoint := base.JoinPath("api", "states", tile.Entity)
				req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, endpoint.String(), nil)
				if err != nil {
					return
				}
				req.Header.Set("Authorization", "Bearer "+token)
				resp, err := homeClient.Do(req)
				if err != nil {
					return
				}
				defer resp.Body.Close()
				if resp.StatusCode != http.StatusOK {
					return
				}

				var data struct {
					State      string `json:"state"`
					Attributes struct {
						Unit string `json:"unit_of_measurement"`
					} `json:"attributes"`
				}
				if json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&data) == nil {
					tile.State, tile.Unit = data.State, data.Attributes.Unit
				}
			}(tile)
		}
		wg.Wait()
		result.Status = "offline"
		for _, tile := range result.Tiles {
			if tile.State != "unavailable" && tile.State != "unknown" {
				result.Status = "online"
				break
			}
		}
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(result)
}
