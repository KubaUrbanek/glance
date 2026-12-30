// Package tasks exposes only dated tasks and conditional status changes.
package tasks

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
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

const origin = "https://glance-psi-seven.vercel.app"
const root = "https://tasks.googleapis.com/tasks/v1/"
const fields = "id,title,due,status,etag"

var idPattern = regexp.MustCompile("^[a-zA-Z0-9_:-]{1,256}={0,2}$")
var unavailable = errors.New("tasks unavailable")
var client = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

type credentials struct{ ClientID, ClientSecret, RefreshToken string }
type googleTask struct{ ID, Title, Due, Status, Etag string }
type item struct {
	Title string `json:"title"`
	Date  string `json:"date"`
	Done  bool   `json:"done"`
	Ref   string `json:"ref"`
}
type reference struct {
	List, ID, Etag string
	Done           bool
	Expires        int64
}

// Bind actions to a task version returned by this server, never a client URL.
func (c credentials) sign(payload string) string {
	mac := hmac.New(sha256.New, []byte(c.RefreshToken))
	mac.Write([]byte("glance-task-v1:" + payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (c credentials) encode(ref reference) string {
	b, _ := json.Marshal(ref)
	p := base64.RawURLEncoding.EncodeToString(b)
	return p + "." + c.sign(p)
}

func (c credentials) decode(s string) (reference, bool) {
	var ref reference
	p, sig, ok := strings.Cut(s, ".")
	if !ok || !hmac.Equal([]byte(sig), []byte(c.sign(p))) {
		return ref, false
	}
	b, err := base64.RawURLEncoding.DecodeString(p)
	valid := err == nil && json.Unmarshal(b, &ref) == nil && ref.Expires > time.Now().Unix() && idPattern.MatchString(ref.ID) && idPattern.MatchString(ref.List) && ref.Etag != ""
	return ref, valid
}

func execute(req *http.Request, out any) error {
	res, err := client.Do(req)
	if err != nil {
		return unavailable
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return unavailable
	}
	return json.NewDecoder(io.LimitReader(res.Body, 3<<20)).Decode(out)
}

func (c credentials) access(ctx context.Context) (string, error) {
	form := url.Values{"grant_type": {"refresh_token"}, "client_id": {c.ClientID}, "client_secret": {c.ClientSecret}, "refresh_token": {c.RefreshToken}}
	req, _ := http.NewRequestWithContext(ctx, "POST", "https://oauth2.googleapis.com/token", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	var token struct {
		Access string `json:"access_token"`
	}
	if execute(req, &token) != nil || token.Access == "" {
		return "", unavailable
	}
	return token.Access, nil
}

func pages[T any](ctx context.Context, token, path string, query url.Values, visit func(T) error) error {
	query.Set("maxResults", "100")
	for n := 0; n < 100; n++ {
		req, _ := http.NewRequestWithContext(ctx, "GET", root+path+"?"+query.Encode(), nil)
		req.Header.Set("Authorization", "Bearer "+token)
		var page struct {
			Items         []T
			NextPageToken string
		}
		if execute(req, &page) != nil {
			return unavailable
		}
		for _, v := range page.Items {
			if err := visit(v); err != nil {
				return err
			}
		}
		if page.NextPageToken == "" {
			return nil
		}
		query.Set("pageToken", page.NextPageToken)
	}
	return unavailable
}

func (c credentials) list(ctx context.Context, token string, from time.Time) ([]item, error) {
	result := []item{}
	end := from.AddDate(0, 0, 42)
	expiry := time.Now().Add(30 * time.Minute).Unix()
	err := pages(ctx, token, "users/@me/lists", url.Values{"fields": {"nextPageToken,items(id)"}}, func(list struct{ ID string }) error {
		if !idPattern.MatchString(list.ID) {
			return unavailable
		}
		// Google serializes date-only Tasks as UTC timestamps. Keep the date
		// component as-is, including for users west of UTC.
		q := url.Values{
			"fields":        {"nextPageToken,items(" + fields + ")"},
			"showCompleted": {"true"}, "showHidden": {"true"},
			"dueMin": {from.Add(-time.Second).Format(time.RFC3339)},
			"dueMax": {end.Format(time.RFC3339)},
		}
		return pages(ctx, token, "lists/"+list.ID+"/tasks", q, func(t googleTask) error {
			if len(t.Due) < 10 {
				return nil
			}
			d, err := time.Parse(time.DateOnly, t.Due[:10])
			if err != nil || d.Before(from) || !d.Before(end) {
				return nil
			}
			if !idPattern.MatchString(t.ID) || t.Etag == "" || (t.Status != "completed" && t.Status != "needsAction") {
				return unavailable
			}
			done := t.Status == "completed"
			result = append(result, item{t.Title, t.Due[:10], done, c.encode(reference{list.ID, t.ID, t.Etag, done, expiry})})
			return nil
		})
	})
	return result, err
}

func (c credentials) update(ctx context.Context, token string, ref reference) (item, error) {
	status := "completed"
	if ref.Done {
		status = "needsAction"
	}
	body, _ := json.Marshal(map[string]string{"status": status})
	req, _ := http.NewRequestWithContext(ctx, "PATCH", root+"lists/"+ref.List+"/tasks/"+ref.ID+"?fields="+fields, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("If-Match", ref.Etag)
	var t googleTask
	if execute(req, &t) != nil || t.ID != ref.ID || t.Status != status || t.Etag == "" || len(t.Due) < 10 {
		return item{}, unavailable
	}
	ref.Done, ref.Etag = !ref.Done, t.Etag
	return item{t.Title, t.Due[:10], ref.Done, c.encode(ref)}, nil
}

func Handler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/json")
	if !auth.RequireAuth(w, r) {
		return
	}
	var c credentials
	raw := os.Getenv("GLANCE_TASKS_OAUTH")
	if !auth.IsRequired() || auth.IsMisconfigured() || os.Getenv("VERCEL_ENV") != "production" ||
		"https://"+r.Host != origin || raw == "" || r.URL.Query().Get("demo") != "" {
		if r.Method == "GET" {
			io.WriteString(w, `{"enabled":false}`)
		} else {
			w.WriteHeader(403)
		}
		return
	}
	if json.Unmarshal([]byte(raw), &c) != nil || c.ClientID == "" || c.ClientSecret == "" || c.RefreshToken == "" {
		w.WriteHeader(503)
		return
	}
	var ref reference
	var start time.Time
	switch r.Method {
	case "GET":
		var err error
		start, err = time.Parse(time.DateOnly, r.URL.Query().Get("start"))
		if err != nil {
			w.WriteHeader(400)
			return
		}
	case "PATCH":
		if r.Header.Get("Origin") != origin || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Glance-Tasks") != "status" {
			w.WriteHeader(403)
			return
		}
		var input struct{ Ref string }
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
		dec.DisallowUnknownFields()
		if dec.Decode(&input) != nil || dec.Decode(new(any)) != io.EOF {
			w.WriteHeader(400)
			return
		}
		var ok bool
		ref, ok = c.decode(input.Ref)
		if !ok {
			w.WriteHeader(409)
			return
		}
	default:
		w.WriteHeader(405)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	token, err := c.access(ctx)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if r.Method == "GET" {
		items, err := c.list(ctx, token, start)
		if err != nil {
			w.WriteHeader(502)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"enabled": true, "items": items})
	} else {
		updated, err := c.update(ctx, token, ref)
		if err != nil {
			w.WriteHeader(409)
			return
		}
		json.NewEncoder(w).Encode(updated)
	}
}
