package main

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net"
	"os/exec"
	"testing"
	"time"
)

// The integration checks only run if a local sing-box is installed. No external
// address is dialled. The generated credentials are disposable.
func TestEngineChecks(t *testing.T) {
	bin, err := exec.LookPath("sing-box")
	if err != nil {
		t.Skip("sing-box not installed")
	}
	g := newEngine(bin)
	key, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	public := base64.StdEncoding.EncodeToString(key.PublicKey().Bytes())
	private := base64.StdEncoding.EncodeToString(key.Bytes())
	uuid := "a09f3489-b243-41b0-8517-df46a9b860bd"
	cases := []Node{
		{Kind: "socks", User: "test", Secret: "example"},
		{Kind: "http"},
		{Kind: "http", TLS: true, SNI: "localhost"},
		{Kind: "hysteria2", Secret: "example", Obfs: "example"},
		{Kind: "shadowsocks", Secret: "example", Extra: "aes-256-gcm"},
		{Kind: "vmess", Secret: uuid, Transport: "grpc", Path: "test", TLS: true},
		{Kind: "vless", Secret: uuid, Transport: "ws", Path: "/test", Authority: "example.org", TLS: true},
		{Kind: "tuic", User: uuid, Secret: "example", Extra: "cubic"},
		{Kind: "trojan", Secret: "example"},
		{Kind: "anytls", Secret: "example"},
		{Kind: "wireguard", Address: "192.0.2.2/32", Extra: public, Secret: private},
	}
	for _, n := range cases {
		t.Run(n.Kind, func(t *testing.T) {
			n.ID = "test"
			n.Name = "test"
			n.Host = "127.0.0.1"
			n.Port = 1080
			r := Route{ID: "r", Name: "test", Port: 19300, Chain: []string{n.ID}, Targets: []string{"db.example:3306", "192.0.2.5:5432", "[2001:db8::1]:6379"}, Enabled: true}
			s := State{Nodes: []Node{n}, Routes: []Route{r}}
			if err := s.check(); err != nil {
				t.Fatal(err)
			}
			raw, _ := json.Marshal(config(s, r))
			if err := g.validate(raw); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestEngineRollbackAndRecovery(t *testing.T) {
	bin, err := exec.LookPath("sing-box")
	if err != nil {
		t.Skip("sing-box not installed")
	}
	reserve := func() net.Listener {
		l, e := net.Listen("tcp4", "127.0.0.1:0")
		if e != nil {
			t.Fatal(e)
		}
		return l
	}
	busy := reserve()
	defer busy.Close()
	l := reserve()
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	h, e := newHub(t.TempDir(), bin, "local")
	if e != nil {
		t.Fatal(e)
	}
	defer h.close()
	h.mu.Lock()
	defer h.mu.Unlock()
	n := Node{ID: "test", Name: "test", Kind: "socks", Host: "127.0.0.1", Port: 1080}
	r := Route{ID: "r", Name: "test", Port: port, Chain: []string{n.ID}, Targets: []string{"db.example:3306"}, Enabled: true}
	s := State{Nodes: []Node{n}, Routes: []Route{r}}
	if e = h.commit(s); e != nil {
		t.Fatal(e)
	}
	next := clone(h.s)
	next.Routes[0].Port = busy.Addr().(*net.TCPAddr).Port
	if h.commit(next) == nil || h.s.Routes[0].Port != port || !h.g.active[r.ID].alive() {
		t.Fatal("failed rollback")
	}
	h.g.active[r.ID].stop()
	h.g.recover(h.s)
	if !h.g.active[r.ID].alive() {
		t.Fatal("failed recovery")
	}
	c, e := net.DialTimeout("tcp4", loopback(port), time.Second)
	if e != nil {
		t.Fatal(e)
	}
	c.Close()
	if _, e = probe(r, "db.example:3307"); e == nil {
		t.Fatal("probed an unauthorised destination")
	}
	if e = h.commit(State{}); e != nil || len(h.g.active) > 0 {
		t.Fatal("cleanup", e)
	}
}
