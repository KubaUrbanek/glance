package handler

import (
	"bytes"
	"encoding/json"
	"glance/auth"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// One non-expiring document on the Redis primary. Reserve before network I/O.
// A rolling day covers every fixed 24h provider window, independent of timezone.
// Keep a 5s dispatch allowance until completion confirms a tighter upper bound.
const airlyScript = `
if redis.replicate_commands then redis.replicate_commands() end
local key = KEYS[1]
local t = redis.call('TIME')
local now = t[1]*1000 + math.floor(t[2]/1000)
local s = cjson.decode(redis.call('GET',key) or '{"starts":[]}')
local a = s.starts
while #a > 0 and a[1]+86400000 <= now do table.remove(a,1) end
local function deadline()
  return math.max((a[#a] or 0)+864000, #a>=100 and a[1]+86400000 or 0, s.block or 0)
end
local grant = false
if ARGV[1]=='reserve' and now>=deadline() then
  a[#a+1]=now+5000
  s.id=tostring(now)
  s.failed=true
  grant=true
elseif ARGV[1]=='finish' and s.id==ARGV[2] then
  a[#a]=math.min(a[#a],now-tonumber(ARGV[4]))
  if ARGV[3]~='' then s.good=cjson.decode(ARGV[3]) s.failed=false end
  if ARGV[5]=='429' then s.block=now+86400000 end
else
  return cjson.encode({good=s.good,failed=s.failed,next=deadline()})
end
redis.call('SET',key,cjson.encode(s))
return cjson.encode({good=s.good,failed=s.failed,next=deadline(),grant=grant,id=s.id})
`

type airReading struct {
	At      time.Time          `json:"at"`
	Label   string             `json:"label"`
	PM      map[string]float64 `json:"pm"`
	Percent map[string]float64 `json:"percent"`
}
type airState struct {
	Good   *airReading `json:"good"`
	Failed bool        `json:"failed"`
	Next   int64       `json:"next"`
	Grant  bool        `json:"grant,omitempty"`
	ID     string      `json:"id,omitempty"`
}

// Avoid transparent retries of GET on stale pooled connections.
var airClient = &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func airRedisConfig() (string, string) {
	url, token := os.Getenv("UPSTASH_REDIS_REST_URL"), os.Getenv("UPSTASH_REDIS_REST_TOKEN")
	if url == "" && token == "" {
		url, token = os.Getenv("KV_REST_API_URL"), os.Getenv("KV_REST_API_TOKEN")
	}
	if !strings.HasPrefix(url, "https://") || strings.TrimSpace(token) == "" {
		return "", ""
	}
	return url, token
}

func airStore(args ...string) *airState {
	url, token := airRedisConfig()
	if url == "" {
		return nil
	}
	body, _ := json.Marshal(append([]string{"EVAL", airlyScript, "1", "glance:airly:123514"}, args...))
	req, err := http.NewRequest("POST", url, bytes.NewReader(body))
	if err != nil {
		return nil
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	res, err := airClient.Do(req)
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	var envelope struct{ Result string }
	var state airState
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 32768)).Decode(&envelope) != nil || json.Unmarshal([]byte(envelope.Result), &state) != nil || state.Next <= 0 {
		return nil
	}
	return &state
}

func parseAirly(body io.Reader) *airReading {
	var payload struct {
		Current struct {
			TillDateTime time.Time
			Indexes      []struct{ Name, Description string }
			Values       []struct {
				Name  string
				Value *float64
			}
			Standards []struct {
				Name, Pollutant string
				Percent         *float64
			}
		}
	}
	if json.NewDecoder(io.LimitReader(body, 1<<20)).Decode(&payload) != nil {
		return nil
	}
	c := payload.Current
	m := airReading{At: c.TillDateTime, PM: map[string]float64{}, Percent: map[string]float64{}}
	for _, i := range c.Indexes {
		if i.Name == "AIRLY_CAQI" {
			m.Label = i.Description
		}
	}
	for _, name := range []string{"PM25", "PM10"} {
		for _, v := range c.Values {
			if v.Name == name && v.Value != nil && *v.Value >= 0 {
				m.PM[name] = *v.Value
			}
		}
		for _, v := range c.Standards {
			if v.Pollutant == name && v.Percent != nil && *v.Percent >= 0 {
				m.Percent[name] = *v.Percent
				if v.Name == "WHO" {
					break
				}
			}
		}
	}
	if m.At.IsZero() || m.Label == "" || len(m.PM) != 2 || len(m.Percent) != 2 {
		return nil
	}
	return &m
}

func AirlyHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method != "POST" || r.Header.Get("X-Glance-Panel") != "weather" {
		w.WriteHeader(405)
		return
	}
	if !auth.RequireAuth(w, r) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	key := os.Getenv("AIRLY_API_KEY")
	if key == "" {
		io.WriteString(w, `{"fallback":true}`)
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), "GET", "https://airapi.airly.eu/v2/measurements/installation?installationId=123514&indexType=AIRLY_CAQI", nil)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	req.Header.Set("apikey", key)
	req.Header.Set("Accept-Language", "pl")
	req.Header.Set("Accept", "application/json")
	before := time.Now()
	s := airStore("reserve")
	if s == nil {
		w.WriteHeader(503)
		return
	}
	if s.Grant && time.Since(before) < 5*time.Second && r.Context().Err() == nil {
		start := time.Now()
		res, err := airClient.Do(req)
		status, good := "", ""
		if err == nil {
			defer res.Body.Close()
			if res.StatusCode == 429 {
				status = "429"
			}
			if res.StatusCode == 200 {
				if m := parseAirly(res.Body); m != nil && (s.Good == nil || !m.At.Before(s.Good.At)) {
					b, _ := json.Marshal(m)
					good = string(b)
				}
			}
		}
		elapsed := strconv.FormatInt(time.Since(start).Milliseconds(), 10)
		if updated := airStore("finish", s.ID, good, elapsed, status); updated != nil {
			s = updated
		}
	}
	s.Grant = false
	s.ID = ""
	json.NewEncoder(w).Encode(s)
}
