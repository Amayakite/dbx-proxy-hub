package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestSubscriptionEditAndConflict(t *testing.T) {
	h, err := newHub(t.TempDir(), "", "local")
	if err != nil {
		t.Fatal(err)
	}
	defer h.close()
	url := "https://example.org/feed/private-marker"
	source := "proxies:\n  - {name: Uplink, type: hysteria2, server: proxy.example, port: 443, password: private-marker, alpn: [h3]}\n"
	h.fetch = func(value string) (string, error) {
		if value != url {
			return "", errors.New("URL changed")
		}
		return source, nil
	}
	v, err := h.action("hub/feed", Request{Feed: Feed{Name: "Example", URL: url}})
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(v)
	if bytes.Contains(b, []byte("private-marker")) || h.s.Nodes[0].ALPN != "h3" {
		t.Fatal("leaked credentials or lost ALPN")
	}
	f, id := h.s.Feeds[0], h.s.Nodes[0].ID
	source = strings.Replace(source, "proxy.example", "updated.example", 1)
	f.URL = ""
	f.Name = "New label"
	if _, err = h.action("hub/feed", Request{Feed: f, Revision: 1}); err != nil || h.s.Nodes[0].ID != id || h.s.Nodes[0].Host != "updated.example" {
		t.Fatal("edit broke subscription", err)
	}
	if _, err = h.action("hub/deleteNode", Request{ID: id, Revision: 2}); err == nil {
		t.Fatal("deleted managed node")
	}
	source = "not a subscription"
	if _, err = h.action("hub/refresh", Request{ID: f.ID, Revision: 2}); err == nil || h.s.Revision != 2 || h.s.Nodes[0].ID != id {
		t.Fatal("failed refresh replaced active feed")
	}
	started := make(chan struct{})
	proceed := make(chan struct{})
	finished := make(chan error, 1)
	h.fetch = func(string) (string, error) { close(started); <-proceed; return "socks5://host.example:1080#B", nil }
	go func() { _, e := h.action("hub/refresh", Request{ID: f.ID, Revision: 2}); finished <- e }()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("refresh did not start")
	}
	_, err = h.action("hub/import", Request{Revision: 2, Text: "socks5://dbproxy.example:1080#C"})
	close(proceed)
	if e := <-finished; err != nil || e == nil || !strings.Contains(e.Error(), "configuration changed") {
		t.Fatal("concurrent write lost", err, e)
	}
	if _, err = h.action("hub/deleteFeed", Request{Revision: 3}); err == nil || len(h.s.Nodes) != 2 {
		t.Fatal("empty feed ID removed unrelated nodes")
	}
	if _, err = h.action("hub/deleteFeed", Request{Revision: 3, ID: f.ID}); err != nil || len(h.s.Nodes) != 1 || h.s.Nodes[0].Name != "C" {
		t.Fatal("incorrect feed removal", err)
	}
}

func TestCredentialRedactionAndPreservation(t *testing.T) {
	h, err := newHub(t.TempDir(), "", "local")
	if err != nil {
		t.Fatal(err)
	}
	defer h.close()
	n := Node{Name: "QUIC", Host: "edge.example", Port: 443, Kind: "tuic", User: "a09f3489-b243-41b0-8517-df46a9b860bd", Secret: "hidden-value"}
	view, err := h.action("hub/node", Request{Node: n})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(view)
	if bytes.Contains(raw, []byte(n.User)) || bytes.Contains(raw, []byte(n.Secret)) {
		t.Fatal("credential visible")
	}
	edit := view.(M)["state"].(State).Nodes[0]
	edit.Name = "New alias"
	if _, err = h.action("hub/node", Request{Revision: 1, Node: edit}); err != nil || h.s.Nodes[0].User != n.User || h.s.Nodes[0].Secret != n.Secret {
		t.Fatal("credential lost", err)
	}
	edit.Host = "another.example"
	if _, err = h.action("hub/node", Request{Revision: 2, Node: edit}); err == nil {
		t.Fatal("reused hidden UUID on new endpoint")
	}
}
