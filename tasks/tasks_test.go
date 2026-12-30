package tasks

import (
	"encoding/json"
	"glance/auth"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type fakeGoogle func(*http.Request) (*http.Response, error)

func (f fakeGoogle) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestTaskFlow(t *testing.T) {
	t.Setenv("VERCEL_ENV", "production")
	t.Setenv("GLANCE_PASSCODE", "1234")
	t.Setenv("GLANCE_SESSION_SECRET", strings.Repeat("s", 42))
	w := httptest.NewRecorder()
	auth.SetSessionCookie(w, httptest.NewRequest("GET", origin, nil))
	cookie := w.Result().Cookies()[0]
	call := func(method, source, body string, session bool, want int) string {
		t.Helper()
		r := httptest.NewRequest(method, origin+"/api/calendar?tasks=1&start=2027-01-01", strings.NewReader(body))
		r.Header.Set("Origin", source)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Glance-Tasks", "status")
		if session {
			r.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		Handler(rec, r)
		if rec.Code != want || rec.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("status %v wanted %v", rec.Code, want)
		}
		return rec.Body.String()
	}
	t.Setenv("GLANCE_TASKS_OAUTH", "")
	if call("GET", origin, "", true, 200) != `{"enabled":false}` {
		t.Fatal("off")
	}
	t.Setenv("GLANCE_TASKS_OAUTH", `{"ClientID":"mock","ClientSecret":"fixture","RefreshToken":"private"}`)
	old := client.Transport
	defer func() { client.Transport = old }()
	calls := 0
	etag := "one"
	status := "needsAction"
	client.Transport = fakeGoogle(func(r *http.Request) (*http.Response, error) {
		calls++
		result := ""
		if r.URL.Host == "oauth2.googleapis.com" {
			result = `{"access_token":"fixture-access"}`
		} else {
			if r.URL.Host != "tasks.googleapis.com" || r.Header.Get("Authorization") != "Bearer fixture-access" {
				t.Fatal("wrong destination")
			}
			switch r.URL.Path {
			case "/tasks/v1/users/@me/lists":
				result = `{"items":[{"id":"list"}]}`
			case "/tasks/v1/lists/list/tasks":
				if r.URL.Query().Get("showHidden") != "true" {
					t.Fatal("missing completed")
				}
				result = `{"items":[{"id":"none"},{"id":"next","due":"2027-02-12T00:00:00Z"}],"nextPageToken":"page"}`
				if r.URL.Query().Get("pageToken") == "page" {
					result = `{"items":[{"id":"task","title":"Test","due":"2027-01-17T00:00:00Z","status":"needsAction","etag":"one","notes":"private"}]}`
				}
			case "/tasks/v1/lists/list/tasks/task":
				if r.Method != "PATCH" {
					t.Fatal("wrong method")
				}
				if r.Header.Get("If-Match") != etag {
					return &http.Response{StatusCode: 412, Body: io.NopCloser(strings.NewReader(""))}, nil
				}
				if status == "needsAction" {
					status = "completed"
				} else {
					status = "needsAction"
				}
				b, _ := io.ReadAll(r.Body)
				if string(b) != `{"status":"`+status+`"}` {
					t.Fatal("non-status mutation")
				}
				etag += "x"
				result = `{"id":"task","title":"Test","due":"2027-01-17T00:00:00Z","status":"` + status + `","etag":"` + etag + `"}`
			default:
				t.Fatal("wrong resource")
			}
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(result))}, nil
	})
	call("GET", origin, "", false, 401)
	call("PATCH", origin, "{}", false, 401)
	call("PATCH", "https://other.invalid", "{}", true, 403)
	call("PATCH", origin, `{"ref":"tamper"}`, true, 409)
	call("PATCH", origin, `{"title":"new"}`, true, 400)
	if calls != 0 {
		t.Fatal("unauthorized outbound request")
	}
	var data struct{ Items []item }
	out := call("GET", origin, "", true, 200)
	if strings.Contains(out, "private") || strings.Contains(out, "fixture") || json.Unmarshal([]byte(out), &data) != nil || len(data.Items) != 1 || data.Items[0].Date != "2027-01-17" {
		t.Fatal("unexpected payload")
	}
	body := `{"ref":"` + data.Items[0].Ref + `"}`
	var changed item
	if json.Unmarshal([]byte(call("PATCH", origin, body, true, 200)), &changed) != nil || !changed.Done {
		t.Fatal("completion")
	}
	call("PATCH", origin, body, true, 409)
	call("PATCH", origin, `{"ref":"`+changed.Ref+`"}`, true, 200)
	if status != "needsAction" {
		t.Fatal("reopen")
	}
	t.Setenv("VERCEL_ENV", "preview")
	call("PATCH", origin, body, true, 403)
}
