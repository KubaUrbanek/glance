package handler

import (
	"encoding/json"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAirlyMeasurement(t *testing.T) {
	const payload = `{"current":{"tillDateTime":"2026-08-01T12:00:00Z","indexes":[{"name":"AIRLY_CAQI","description":"Dobra"}],"values":[{"name":"PM25","value":0},{"name":"PM10","value":20}],"standards":[{"pollutant":"PM25","percent":0},{"pollutant":"PM10","percent":47.5}]}}`
	m := parseAirly(strings.NewReader(payload))
	if m == nil || m.Percent["PM10"] != 47.5 || m.PM["PM25"] != 0 {
		t.Fatal(m)
	}
	for _, bad := range []string{"{}", strings.Replace(payload, "47.5", "null", 1), strings.Replace(payload, "20}", "null}", 1)} {
		if parseAirly(strings.NewReader(bad)) != nil {
			t.Fatal("accepted incomplete reading")
		}
	}
}

// Exercise the production Lua against an isolated Redis with a deterministic clock.
func TestAirlyReservations(t *testing.T) {
	for _, bin := range []string{"redis-server", "redis-cli"} {
		if _, err := exec.LookPath(bin); err != nil {
			t.Skip("install Redis for integration test")
		}
	}
	dir := t.TempDir()
	sock := dir + "/redis.sock"
	server := exec.Command("redis-server", "--port", "0", "--unixsocket", sock, "--dir", dir)
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { server.Process.Kill(); server.Wait() }()
	cli := func(args ...string) (string, error) {
		b, e := exec.Command("redis-cli", append([]string{"-s", sock, "--raw"}, args...)...).CombinedOutput()
		return string(b), e
	}
	for i := 0; i < 100; i++ {
		if _, e := cli("PING"); e == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	run := func(now string, args ...string) airState {
		script := strings.Replace(airlyScript, "t[1]*1000 + math.floor(t[2]/1000)", now, 1)
		out, e := cli(append([]string{"EVAL", script, "1", "airly"}, args...)...)
		var s airState
		if e != nil || json.Unmarshal([]byte(out), &s) != nil {
			t.Errorf("%v %s", e, out)
		}
		return s
	}
	var wg sync.WaitGroup
	grants := make(chan airState, 16)
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s := run("100000000", "reserve")
			if s.Grant {
				grants <- s
			}
		}()
	}
	wg.Wait()
	if len(grants) != 1 {
		t.Fatal(len(grants))
	}
	run("100000100", "finish", (<-grants).ID, `{"label":"Dobra"}`, "100", "")
	if run("100863999", "reserve").Grant {
		t.Fatal("early click")
	}
	s := run("100864000", "reserve")
	if !s.Grant {
		t.Fatal("boundary click")
	}
	s = run("100864020", "finish", s.ID, "", "20", "")
	if s.Good == nil || s.Good.Label != "Dobra" || !s.Failed || run("101727999", "reserve").Grant {
		t.Fatal("failed request lost cache or quota")
	}
	// A full window with the spacing gate already open must still block.
	starts := make([]int64, 100)
	for i := range starts {
		starts[i] = 100000000 + int64(i)*850000
	}
	b, _ := json.Marshal(map[string]any{"starts": starts})
	if _, err := cli("SET", "airly", string(b)); err != nil {
		t.Fatal(err)
	}
	if s := run("186399999", "reserve"); s.Grant || s.Next != 186400000 {
		t.Fatal(s)
	}
	s = run("186400000", "reserve")
	if !s.Grant {
		t.Fatal("window boundary")
	}
	s = run("186400000", "finish", s.ID, "", "0", "429")
	if s.Next != 272800000 {
		t.Fatal("provider backoff", s)
	}
}

func TestAirlyRedisConfig(t *testing.T) {
	const primary = "https://primary.invalid"
	const kv = "https://kv.invalid"
	for _, tc := range []struct{ name, url, token, kvURL, kvToken, wantURL, wantToken string }{
		{"primary", primary, "a", kv, "b", primary, "a"},
		{"existing KV", "", "", kv, "b", kv, "b"},
		{"partial primary URL", primary, "", kv, "b", "", ""},
		{"partial primary token", "", "a", kv, "b", "", ""},
		{"invalid primary", "http://invalid", "a", kv, "b", "", ""},
		{"read only", "", "", kv, "", "", ""},
		{"no KV URL", "", "", "", "b", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("UPSTASH_REDIS_REST_URL", tc.url)
			t.Setenv("UPSTASH_REDIS_REST_TOKEN", tc.token)
			t.Setenv("KV_REST_API_URL", tc.kvURL)
			t.Setenv("KV_REST_API_TOKEN", tc.kvToken)
			t.Setenv("KV_REST_API_READ_ONLY_TOKEN", "readonly")
			u, v := airRedisConfig()
			if u != tc.wantURL || v != tc.wantToken {
				t.Fatal("unexpected Redis pair")
			}
		})
	}
}
