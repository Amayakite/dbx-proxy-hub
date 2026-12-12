package main

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"time"
)

type Hub struct {
	fetch func(string) (string, error)
	mu    sync.Mutex
	s     State
	v     *vault
	g     *Engine
	mode  string
	quit  chan struct{}
}
type Request struct {
	Revision    uint64   `json:"revision"`
	ID          string   `json:"id"`
	Target      string   `json:"target"`
	Node        Node     `json:"node"`
	Route       Route    `json:"route"`
	Feed        Feed     `json:"feed"`
	Shortcut    Shortcut `json:"shortcut"`
	Text        string   `json:"text"`
	ClearSecret bool     `json:"clearSecret"`
	ClearObfs   bool     `json:"clearObfs"`
}

func newHub(dir, bin, mode string) (*Hub, error) {
	v, e := openVault(dir)
	if e != nil {
		return nil, e
	}
	s, e := v.read()
	if e != nil {
		return nil, e
	}
	h := &Hub{fetch: fetchFeed, s: s, v: v, g: newEngine(bin), mode: mode, quit: make(chan struct{})}
	h.g.recover(s)
	go h.watch()
	return h, nil
}
func (h *Hub) close() { close(h.quit); h.mu.Lock(); defer h.mu.Unlock(); h.g.stopAll() }
func (h *Hub) watch() {
	tick := time.NewTicker(4 * time.Second)
	defer tick.Stop()
	attempts := map[string]time.Time{}
	for {
		select {
		case <-h.quit:
			return
		case <-tick.C:
			h.mu.Lock()
			select {
			case <-h.quit:
				h.mu.Unlock()
				return
			default:
			}
			h.g.recover(h.s)
			var due []Feed
			for _, f := range h.s.Feeds {
				if f.Hours > 0 && time.Since(f.Updated) >= time.Duration(f.Hours)*time.Hour && time.Since(attempts[f.ID]) >= 15*time.Minute {
					due = append(due, f)
					attempts[f.ID] = time.Now()
				}
			}
			h.mu.Unlock()
			for _, f := range due {
				select {
				case <-h.quit:
					return
				default:
				}
				raw, err := h.fetch(f.URL)
				h.mu.Lock()
				select {
				case <-h.quit:
					h.mu.Unlock()
					return
				default:
				}
				if idx := slices.Index(h.s.Feeds, f); idx >= 0 {
					next := clone(h.s)
					if err == nil {
						_, err = mergeFeed(&next, f, raw)
					}
					if err == nil {
						err = h.commit(next)
					}
					if err != nil {
						next = clone(h.s)
						next.Feeds[idx].Error = "refresh failed; last valid configuration retained"
						_ = h.commit(next)
					}
				}
				h.mu.Unlock()
			}
		}
	}
}
func clone(s State) State {
	s.Nodes = slices.Clone(s.Nodes)
	s.Feeds = slices.Clone(s.Feeds)
	s.Shortcuts = slices.Clone(s.Shortcuts)
	s.Routes = slices.Clone(s.Routes)
	for i, r := range s.Routes {
		s.Routes[i].Chain = slices.Clone(r.Chain)
		s.Routes[i].Targets = slices.Clone(r.Targets)
	}
	return s
}
func (h *Hub) view() M {
	s := clone(h.s)
	status := map[string]string{}
	for i := range s.Nodes {
		s.Nodes[i].Secret = ""
		s.Nodes[i].Obfs = ""
		if s.Nodes[i].Kind == "tuic" {
			s.Nodes[i].User = ""
		}
	}
	for i := range s.Feeds {
		s.Feeds[i].URL = ""
	}
	for _, r := range s.Routes {
		switch {
		case !r.Enabled:
			status[r.ID] = "off"
		case h.g.active[r.ID].alive():
			status[r.ID] = "listening"
		default:
			status[r.ID] = "retrying"
		}
	}
	return M{"state": s, "status": status, "mode": h.mode, "engine": h.g.bin != "", "version": version}
}
func (h *Hub) commit(s State) error {
	if err := s.check(); err != nil {
		return err
	}
	s.Revision = h.s.Revision + 1
	if e := h.g.apply(s); e != nil {
		_ = h.g.apply(h.s)
		return e
	}
	if e := h.v.write(s); e != nil {
		_ = h.g.apply(h.s)
		return errors.New("could not write encrypted state")
	}
	h.s = s
	return nil
}
func mergeFeed(s *State, f Feed, raw string) (int, error) {
	nodes, skipped, err := parseList(raw)
	if err != nil {
		return 0, err
	}
	old := map[string]Node{}
	other := []Node{}
	for _, n := range s.Nodes {
		if n.Source == f.ID {
			old[n.Name] = n
		} else {
			other = append(other, n)
		}
	}
	for i := range nodes {
		n := &nodes[i]
		n.Source = f.ID
		if p, ok := old[n.Name]; ok && p.Kind == n.Kind {
			n.ID = p.ID
		}
	}
	s.Nodes = append(other, nodes...)
	f.Updated = time.Now().UTC()
	f.Error = ""
	i := slices.IndexFunc(s.Feeds, func(x Feed) bool { return x.ID == f.ID })
	if i < 0 {
		s.Feeds = append(s.Feeds, f)
	} else {
		s.Feeds[i] = f
	}
	if err = s.check(); err != nil {
		return 0, errors.New("subscription changed a referenced node or exceeds the limit; previous configuration retained")
	}
	return skipped, nil
}
func (h *Hub) action(method string, q Request) (any, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if method == "hub/list" {
		return h.view(), nil
	}
	if q.Revision != h.s.Revision {
		return nil, errors.New("configuration changed; refresh and retry")
	}
	s := clone(h.s)
	skipped := 0
	switch method {
	case "hub/node":
		n := q.Node
		n.Source = ""
		n.Name = strings.TrimSpace(n.Name)
		if n.ID == "" {
			n.ID = uid()
			s.Nodes = append(s.Nodes, n)
		} else {
			i := slices.IndexFunc(s.Nodes, func(x Node) bool { return x.ID == n.ID && x.Source == "" })
			if i < 0 {
				return nil, errors.New("edit imported nodes at the subscription source")
			}
			old := s.Nodes[i]
			if n.Kind == "tuic" && old.Kind == n.Kind && n.User == "" {
				if n.Host != old.Host || n.Port != old.Port || n.SNI != old.SNI {
					return nil, errors.New("re-enter UUID when changing endpoint")
				}
				n.User = old.User
			}
			if n.Secret == "" && !q.ClearSecret && n.Kind == old.Kind {
				n.Secret = old.Secret
			}
			if n.Obfs == "" && !q.ClearObfs && n.Kind == old.Kind {
				n.Obfs = old.Obfs
			}
			destinationChanged := old.Host != n.Host || old.Port != n.Port || old.SNI != n.SNI ||
				old.TLS != n.TLS || old.Authority != n.Authority || old.User != n.User ||
				old.Path != n.Path || first(old.Transport, "tcp") != first(n.Transport, "tcp") ||
				(old.Kind == "wireguard" && old.Extra != n.Extra)
			keepingCredential := (old.Secret != "" && q.Node.Secret == "" && !q.ClearSecret) ||
				(old.Obfs != "" && q.Node.Obfs == "" && !q.ClearObfs)
			if destinationChanged && keepingCredential && old.Kind == n.Kind {
				return nil, errors.New("re-enter credentials when changing endpoint or identity")
			}
			s.Nodes[i] = n
		}
	case "hub/import":
		nodes, count, e := parseList(q.Text)
		if e != nil {
			return nil, e
		}
		skipped = count
		s.Nodes = append(s.Nodes, nodes...)
	case "hub/shortcut", "hub/forget":
		if err := s.changeShortcut(q.Shortcut, method == "hub/forget"); err != nil {
			return nil, err
		}
	case "hub/route":
		r := q.Route
		r.Name = strings.TrimSpace(r.Name)
		if r.ID == "" {
			r.ID = uid()
			s.Routes = append(s.Routes, r)
		} else {
			i := slices.IndexFunc(s.Routes, func(x Route) bool { return x.ID == r.ID })
			if i < 0 {
				return nil, errors.New("route not found")
			}
			s.Routes[i] = r
		}
		s.pruneShortcuts()
	case "hub/deleteRoute":
		if !slices.ContainsFunc(s.Routes, func(x Route) bool { return x.ID == q.ID }) {
			return nil, errors.New("route not found")
		}
		s.Routes = slices.DeleteFunc(s.Routes, func(x Route) bool { return x.ID == q.ID })
		s.pruneShortcuts()
	case "hub/deleteNode":
		if n, ok := s.node(q.ID); !ok || n.Source != "" {
			return nil, errors.New("manual node not found")
		}
		s.Nodes = slices.DeleteFunc(s.Nodes, func(x Node) bool { return x.ID == q.ID && x.Source == "" })
	case "hub/deleteFeed":
		if q.ID == "" || !slices.ContainsFunc(s.Feeds, func(x Feed) bool { return x.ID == q.ID }) {
			return nil, errors.New("subscription not found")
		}
		s.Feeds = slices.DeleteFunc(s.Feeds, func(x Feed) bool { return x.ID == q.ID })
		s.Nodes = slices.DeleteFunc(s.Nodes, func(x Node) bool { return x.Source == q.ID })
	case "hub/feed", "hub/refresh":
		f := q.Feed
		if method == "hub/refresh" {
			if q.ID == "" {
				return nil, errors.New("subscription not found")
			}
			f.ID = q.ID
		}
		if f.ID == "" {
			f.ID = uid()
		} else {
			i := slices.IndexFunc(s.Feeds, func(x Feed) bool { return x.ID == f.ID })
			if i < 0 {
				return nil, errors.New("subscription not found")
			}
			if method == "hub/refresh" {
				f = s.Feeds[i]
			} else if f.URL == "" {
				f.URL = s.Feeds[i].URL
			}
		}
		if f.Hours < 0 || f.Hours > 720 || !validName(f.Name) {
			return nil, errors.New("set name and a 0–720 hour interval")
		}
		h.mu.Unlock()
		raw, err := h.fetch(f.URL)
		h.mu.Lock()
		if h.s.Revision != q.Revision {
			return nil, errors.New("configuration changed; refresh and retry")
		}
		if err != nil {
			return nil, err
		}
		skipped, err = mergeFeed(&s, f, raw)
		if err != nil {
			return nil, err
		}
	case "hub/test":
		for _, r := range s.Routes {
			if r.ID == q.ID && r.Enabled && h.g.active[r.ID].alive() {
				h.mu.Unlock()
				result, err := probe(r, q.Target)
				h.mu.Lock()
				if h.s.Revision != q.Revision {
					return nil, errors.New("configuration changed; refresh and retry")
				}
				return result, err
			}
		}
		return nil, errors.New("enable the route and wait for a listener first")
	default:
		return nil, errors.New("unknown operation")
	}
	if err := h.commit(s); err != nil {
		return nil, err
	}
	v := h.view()
	v["skipped"] = skipped
	return v, nil
}
