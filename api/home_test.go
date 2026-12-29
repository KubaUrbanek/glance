package handler

import (
	"encoding/json"
	"glance/auth"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHomeControl(t *testing.T) {
	control, claim, push := strings.Repeat("c", 32), strings.Repeat("a", 32), strings.Repeat("p", 32)
	for k, v := range map[string]string{"GLANCE_HOME_CONTROL_KEY": control, "GLANCE_HOME_CLAIM_KEY": claim, "GLANCE_HA_PUSH_KEY": push, "GLANCE_HOME_ALLOWED": "light.mock", "GLANCE_PASSCODE": "1234", "GLANCE_SESSION_SECRET": strings.Repeat("s", 40), "KV_REST_API_TOKEN": "mock"} {
		t.Setenv(k, v)
	}
	store := map[string]string{}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var cmd []any
		json.NewDecoder(r.Body).Decode(&cmd)
		key := cmd[1].(string)
		var result any
		if v, ok := store[key]; ok {
			result = v
		}
		switch cmd[0] {
		case "SET":
			if len(cmd) == 5 || result == nil {
				store[key] = cmd[2].(string)
				result = "OK"
			} else {
				result = nil
			}
		case "EXISTS":
			if result == nil {
				result = 0
			} else {
				result = 1
			}
		case "GETDEL":
			delete(store, key)
		}
		json.NewEncoder(w).Encode(map[string]any{"result": result})
	}))
	defer server.Close()
	t.Setenv("KV_REST_API_URL", server.URL)
	old := homeClient
	homeClient = server.Client()
	defer func() { homeClient = old }()
	login := httptest.NewRecorder()
	auth.SetSessionCookie(login, httptest.NewRequest("GET", "https://example.org", nil))
	request := func(mode, key, body string, session bool, origin string, want int) string {
		t.Helper()
		r := httptest.NewRequest("POST", "https://example.org/api/home", strings.NewReader(body))
		if session {
			r.AddCookie(login.Result().Cookies()[0])
		}
		r.Header.Set("X-Glance-Home", mode)
		r.Header.Set("Authorization", "Bearer "+key)
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		HomeHandler(w, r)
		if w.Code != want {
			t.Fatalf("%s got %d want %d", mode, w.Code, want)
		}
		b, _ := io.ReadAll(w.Result().Body)
		return string(b)
	}
	const payload = `{"tiles":[{"entity":"light.group","room":"A","label":"Group","state":"off","control":true},{"entity":"light.mock","eligible":true,"label":"Test","state":"off"},{"entity":"scene.mock","eligible":true,"label":"Scene","state":"unknown"}]}`
	request("", push, payload, false, "", 204)
	hint := func(want string) {
		t.Helper()
		if got := strings.TrimSpace(request("snapshot", push, payload, false, "", 200)); got != want {
			t.Fatalf("unexpected push response %s", got)
		}
	}
	hint(`{"pending":false}`)
	var snap homeSnapshot
	json.Unmarshal([]byte(store[homeSnapshotKey]), &snap)
	if len(snap.Tiles) != 3 || snap.Tiles[0].Control || snap.Tiles[0].Room != "A" {
		t.Fatal("push must preserve room and strip injected controls")
	}
	body := func(id, action string, stamp time.Time) string {
		b, _ := json.Marshal(homeAction{id, action, stamp})
		return string(b)
	}
	good := body("light.mock", "on", snap.UpdatedAt)
	const origin = "https://example.org"
	request("control", control, body("light.group", "on", snap.UpdatedAt), true, origin, 400)
	request("control", control, good, false, origin, 401)
	request("control", push, good, true, origin, 403)
	request("control", control, good, true, "https://other.example", 403)
	request("control", control, body("light.mock", "on", time.Now().Add(-time.Hour)), true, origin, 409)
	for _, bad := range []string{"switch.mock", "light.other", "lock.mock", "scene.mock", "climate.mock"} {
		request("control", control, body(bad, "on", snap.UpdatedAt), true, origin, 400)
	}
	request("control", control, body("light.mock", "toggle", snap.UpdatedAt), true, origin, 400)
	request("control", control, good, true, origin, 202)
	hint(`{"pending":true}`)
	request("claim", push, "", false, "", 403)
	if !strings.Contains(request("claim", claim, "", false, "", 200), "light.mock") {
		t.Fatal("missing intent")
	}
	request("control", control, good, true, origin, 409)
	if request("claim", claim, "", false, "", 200) != "{}" {
		t.Fatal("duplicate claim")
	}
	hint(`{"pending":false}`)
	json.Unmarshal([]byte(store[homeSnapshotKey]), &snap)
	if len(snap.Tiles) != 3 || snap.Tiles[0].Control || snap.Tiles[0].Room != "A" {
		t.Fatal("push must preserve room and strip injected controls")
	}
	request("control", control, body("scene.mock", "run", snap.UpdatedAt), true, origin, 400)
	request("control", control, body("light.mock", "on", snap.UpdatedAt), true, origin, 202)
	request("snapshot", push, strings.Replace(payload, "true,\"label", "false,\"label", 1), false, "", 200)
	if request("claim", claim, "", false, "", 200) != "{}" {
		t.Fatal("revoked light")
	}
	for _, id := range []string{"", "light.mock,light.other", "scene.mock", "switch.mock"} {
		t.Setenv("GLANCE_HOME_ALLOWED", id)
		if allowed(id) || allowed("light.mock") {
			t.Fatal("unsafe allowlist")
		}
	}
}
