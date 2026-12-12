package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestVaultAndOptimisticConcurrency(t *testing.T) {
	d := t.TempDir()
	h, e := newHub(d, "", "local")
	if e != nil {
		t.Fatal(e)
	}
	defer h.close()
	n := Node{Kind: "hysteria2", Name: "dev", Host: "proxy.example", Port: 443, Secret: "never-expose-1", Obfs: "never-expose-2"}
	v, e := h.action("hub/node", Request{Node: n})
	if e != nil {
		t.Fatal(e)
	}
	raw, _ := json.Marshal(v)
	if bytes.Contains(raw, []byte("never-expose")) {
		t.Fatal("secret in view")
	}
	if _, e = h.action("hub/node", Request{Node: n}); e == nil {
		t.Fatal("stale edit accepted")
	}
	db := filepath.Join(d, "hub.secrets")
	b, e := os.ReadFile(db)
	if e != nil || bytes.Contains(b, []byte("never-expose")) {
		t.Fatal("not encrypted")
	}
	reloaded, e := h.v.read()
	if e != nil || reloaded.Nodes[0].Secret != n.Secret {
		t.Fatal("cannot reopen")
	}
	n.ID = reloaded.Nodes[0].ID
	n.Host = "other.example"
	n.Secret = ""
	n.Obfs = ""
	if _, e = h.action("hub/node", Request{Node: n, Revision: 1}); e == nil {
		t.Fatal("redirected hidden credentials")
	}
	b[len(b)-1] ^= 1
	if err := os.WriteFile(db, b, 0600); err != nil {
		t.Fatal(err)
	}
	if _, e = h.v.read(); e == nil {
		t.Fatal("tampered vault accepted")
	}
}
func TestImports(t *testing.T) {
	u := "a09f3489-b243-41b0-8517-df46a9b860bd"
	enc := func(s string) string { return base64.RawStdEncoding.EncodeToString([]byte(s)) }
	samples := []string{
		"hy2://a+b%40c@edge.example:443?sni=cert.example&obfs=salamander&obfs-password=demo#H",
		"ss://" + enc("aes-256-gcm:abc@123") + "@edge.example:8388#S",
		"vmess://" + enc(`{"ps":"M","add":"edge.example","port":"443","id":"`+u+`","tls":"tls","net":"ws","path":"/socket"}`),
		"vless://" + u + "@example.org:443?encryption=none&security=tls&type=ws&path=%2Fx#V",
		"tuic://" + u + ":test-secret@edge.example:443#T",
		"trojan://abc@edge.example:443#R", "anytls://abc@edge.example:443#A",
		"socks5://user:p%3Ass@[::1]:1080#B", "https://user:test@edge.example:9443#C",
	}
	for _, raw := range []string{strings.Join(samples, "\n"), enc(strings.Join(samples, "\n"))} {
		nodes, skipped, e := parseList(raw)
		if e != nil || skipped != 0 || len(nodes) != 9 {
			t.Fatal(e, skipped, len(nodes))
		}
		if nodes[0].Secret != "a+b@c" || nodes[1].Secret != "abc@123" || nodes[2].Path != "/socket" || nodes[7].Secret != "p:ss" || !nodes[8].TLS {
			t.Fatal("lost import metadata")
		}
	}
	for _, bad := range []string{"hy2://a@example.org:443?insecure=1", "vless://uuid@example.org:80?security=reality", "ssr://bad", "http://user@edge:8080", "socks5://host:0", "trojan://demo@host:443?allowInsecure=true", "https://a/b:80"} {
		if _, _, err := parseList(bad); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
}
func TestFeedRefresh(t *testing.T) {
	s := State{}
	f := Feed{ID: uid(), Name: "Office", URL: "https://example.org/private", Hours: 1}
	raw := `proxies:
 - {name: A, type: socks5, server: first.example, port: 1080}
 - {name: B, type: hysteria2, server: edge.example, port: 443, password: test}
 - {name: unsupported, type: ssr, server: edge.example, port: 1080}
rules: ["MATCH,DIRECT"]`
	n, e := mergeFeed(&s, f, raw)
	if e != nil || n != 1 || len(s.Nodes) != 2 {
		t.Fatal(e, n)
	}
	id := s.Nodes[0].ID
	s.Routes = []Route{{ID: "r", Name: "Example", Port: 17801, Chain: []string{id}, Targets: []string{"db:3306"}}}
	if _, e := mergeFeed(&s, f, strings.Replace(raw, "first", "second", 1)); e != nil || s.Nodes[0].ID != id || s.Nodes[0].Host != "second.example" {
		t.Fatal(e)
	}
	candidate := clone(s)
	if _, e := mergeFeed(&candidate, f, strings.Replace(raw, "name: A", "name: moved", 1)); e == nil {
		t.Fatal("orphaned a route")
	}
	if s.Nodes[0].ID != id {
		t.Fatal("mutated last valid state")
	}
}
func TestRouteConstraints(t *testing.T) {
	s := State{Nodes: []Node{{ID: "a", Kind: "socks", Host: "edge", Port: 1080, Name: "A"}, {ID: "b", Kind: "http", Host: "another", Port: 8080, Name: "B"}}}
	r := Route{ID: "r", Name: "Read", Port: 17801, Chain: []string{"a", "b"}, Targets: []string{"db.example:3306", "[::1]:5432"}}
	s.Routes = []Route{r}
	if e := s.check(); e != nil {
		t.Fatal(e)
	}
	c := config(s, r)
	rules := c["route"].(M)["rules"].([]M)
	if rules[0]["domain"] != "db.example" || rules[0]["port"] != 3306 || rules[1]["ip_cidr"] != "::1/128" || rules[2]["action"] != "reject" || c["outbounds"].([]M)[1]["detour"] != "hop-1" {
		t.Fatal("route is not fail closed", c)
	}
	for _, bad := range []string{"*:3306", "0.0.0.0:3306", "10.0.0.0/8:80", "db:0", "db:99999", "db:80-90", "db:080", "db", "x\ny:80"} {
		if _, _, e := targetParts(bad); e == nil {
			t.Fatal(bad)
		}
	}
	for _, chain := range [][]string{{"a", "a"}, {"missing"}, {}} {
		s.Routes[0].Chain = chain
		if s.check() == nil {
			t.Fatal(chain)
		}
	}
	s.Routes = []Route{r, r}
	s.Routes[1].ID = "r2"
	if s.check() == nil {
		t.Fatal("duplicate local port")
	}
}
func TestFeedNetworkBoundary(t *testing.T) {
	for _, a := range []string{"127.0.0.1", "169.254.169.254", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "10.10.10.1", "100.64.0.2", "192.168.0.2", "::1", "2001:db8::1", "64:ff9b::7f00:1"} {
		if public(netip.MustParseAddr(a)) {
			t.Error(a)
		}
	}
	for _, raw := range []string{"file:///etc/hosts", "http://example.com", "https://127.0.0.1:443/x", "https://user:pass@host.org/test"} {
		if _, err := fetchFeed(raw); err == nil {
			t.Fatal(raw)
		}
	}
}
func TestRejectBrokenUpdateAndDelete(t *testing.T) {
	h, e := newHub(t.TempDir(), "", "local")
	if e != nil {
		t.Fatal(e)
	}
	defer h.close()
	_, e = h.action("hub/import", Request{Text: "socks5://proxy.example:1080#Office"})
	if e != nil {
		t.Fatal(e)
	}
	id := h.s.Nodes[0].ID
	r := Route{Name: "CRM", Port: 18901, Targets: []string{"db:3306"}, Chain: []string{id}}
	if _, e := h.action("hub/route", Request{Revision: 1, Route: r}); e != nil {
		t.Fatal(e)
	}
	if _, e := h.action("hub/deleteNode", Request{Revision: 2, ID: id}); e == nil {
		t.Fatal("removed referenced node")
	}
	r = h.s.Routes[0]
	r.Enabled = true
	if _, e := h.action("hub/route", Request{Revision: 2, Route: r}); e == nil || h.s.Routes[0].Enabled {
		t.Fatal("lost valid configuration")
	}
}
