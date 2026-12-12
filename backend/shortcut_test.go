package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestConnectionShortcuts(t *testing.T) {
	dir := t.TempDir()
	h, err := newHub(dir, "", "local")
	if err != nil {
		t.Fatal(err)
	}
	defer h.close()
	a := func(method string, q Request) {
		t.Helper()
		q.Revision = h.s.Revision
		if _, err := h.action(method, q); err != nil {
			t.Fatal(err)
		}
	}
	a("hub/node", Request{Node: Node{Name: "gateway", Kind: "socks", Host: "proxy.example.test", Port: 1080}})
	r := Route{Name: "private", Port: 17900, Chain: []string{h.s.Nodes[0].ID}, Targets: []string{"dev.example.test:3306", "test.example.test:3306"}}
	a("hub/route", Request{Route: r})
	r = h.s.Routes[0]
	before := clone(h.s)
	p := Shortcut{Name: "Orders", Driver: "MySQL", RouteID: r.ID, Target: r.Targets[0]}
	a("hub/shortcut", Request{Shortcut: p})
	p.Driver = "mysql"
	if len(h.s.Shortcuts) != 1 || h.s.Shortcuts[0] != p {
		t.Fatal("shortcut not normalized")
	}
	other := p
	other.Target = "unknown.example.test:3306"
	for _, q := range []Request{{Revision: h.s.Revision, Shortcut: other}, {Revision: h.s.Revision - 1, Shortcut: p}} {
		if _, err := h.action("hub/shortcut", q); err == nil {
			t.Fatal("accepted stale or disallowed target")
		}
	}
	if h.s.Shortcuts[0] != p || !reflect.DeepEqual(h.s.Routes, before.Routes) {
		t.Fatal("shortcut changed the active route")
	}
	raw, err := os.ReadFile(filepath.Join(dir, "hub.secrets"))
	if err != nil || bytes.Contains(raw, []byte("Orders")) {
		t.Fatal("plaintext shortcut on disk")
	}
	state, err := h.v.read()
	if err != nil || !reflect.DeepEqual(state.Shortcuts, h.s.Shortcuts) {
		t.Fatal("failed to persist shortcuts")
	}
	old, _ := json.Marshal(before)
	if bytes.Contains(old, []byte("shortcuts")) {
		t.Fatal("legacy vault representation changed")
	}
	other = p
	other.Target = r.Targets[1]
	a("hub/shortcut", Request{Shortcut: other})
	if len(h.s.Shortcuts) != 1 || h.s.Shortcuts[0] != other {
		t.Fatal("duplicate remembered name")
	}
	if _, err := h.action("hub/forget", Request{Shortcut: p, Revision: h.s.Revision}); err == nil {
		t.Fatal("removed another target")
	}
	a("hub/forget", Request{Shortcut: other})
	a("hub/shortcut", Request{Shortcut: p})
	other.Name = "Stock"
	a("hub/shortcut", Request{Shortcut: other})
	r.Targets = []string{other.Target}
	a("hub/route", Request{Route: r})
	if len(h.s.Shortcuts) != 1 || h.s.Shortcuts[0] != other {
		t.Fatal("did not prune removed target")
	}
	a("hub/deleteRoute", Request{ID: r.ID})
	if len(h.s.Shortcuts) != 0 {
		t.Fatal("orphaned shortcuts")
	}
}
