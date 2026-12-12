package main

import (
	"errors"
	"slices"
	"strings"
)

// Shortcuts are intentionally independent of listeners, port assignments and
// DBX transport profiles. Resolving one is a UI preselection only.
func (s State) allowsShortcut(h Shortcut) bool {
	for _, r := range s.Routes {
		if h.RouteID == r.ID {
			return slices.Contains(r.Targets, h.Target)
		}
	}
	return false
}

func (s State) checkShortcuts() error {
	if len(s.Shortcuts) > 512 {
		return errors.New("limit: 512 connection shortcuts")
	}
	seen := map[[2]string]bool{}
	for _, h := range s.Shortcuts {
		key := [2]string{h.Driver, h.Name}
		if !validName(h.Driver) || len(h.Driver) > 64 || !validName(h.Name) || h.Driver != strings.ToLower(strings.TrimSpace(h.Driver)) || h.Name != strings.TrimSpace(h.Name) || seen[key] || !s.allowsShortcut(h) {
			return errors.New("choose an allowed route target and a unique shortcut name per driver")
		}
		seen[key] = true
	}
	return nil
}

func (s *State) pruneShortcuts() {
	s.Shortcuts = slices.DeleteFunc(s.Shortcuts, func(h Shortcut) bool { return !s.allowsShortcut(h) })
}

func (s *State) changeShortcut(h Shortcut, forget bool) error {
	h.Name = strings.TrimSpace(h.Name)
	h.Driver = strings.ToLower(strings.TrimSpace(h.Driver))
	idx := slices.IndexFunc(s.Shortcuts, func(c Shortcut) bool { return c.Driver == h.Driver && c.Name == h.Name })
	if forget {
		if idx < 0 || s.Shortcuts[idx] != h {
			return errors.New("shortcut changed; refresh and retry")
		}
		s.Shortcuts = slices.Delete(s.Shortcuts, idx, idx+1)
	} else if idx < 0 {
		s.Shortcuts = append(s.Shortcuts, h)
	} else {
		s.Shortcuts[idx] = h
	}
	return nil
}
