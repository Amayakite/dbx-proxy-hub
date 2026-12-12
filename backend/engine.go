package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"os"
	"os/exec"
	"slices"
	"time"
)

type child struct {
	cmd  *exec.Cmd
	done chan struct{}
	hash [32]byte
}

func (p *child) alive() bool {
	if p == nil {
		return false
	}
	select {
	case <-p.done:
		return false
	default:
		return true
	}
}
func (p *child) stop() {
	if p.alive() {
		p.cmd.Process.Kill()
		<-p.done
	}
}

type Engine struct {
	bin    string
	active map[string]*child
	failed map[string]int
	retry  map[string]time.Time
}

func newEngine(bin string) *Engine {
	return &Engine{bin: bin, active: map[string]*child{}, failed: map[string]int{}, retry: map[string]time.Time{}}
}
func (g *Engine) command(ctx context.Context, action string, raw []byte) *exec.Cmd {
	c := exec.CommandContext(ctx, g.bin, action, "-c", "stdin")
	c.Env = []string{"PATH=" + os.Getenv("PATH"), "SYSTEMROOT=" + os.Getenv("SYSTEMROOT"), "TMPDIR=" + os.TempDir()}
	c.Stdin = bytes.NewReader(raw)
	protectChild(c)
	return c
}
func (g *Engine) validate(raw []byte) error {
	if g.bin == "" {
		return errors.New("sing-box is missing; install it on the DBX host or start the companion")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	if err := g.command(ctx, "check", raw).Run(); err != nil {
		return errors.New("sing-box rejected the route; check the protocol, credentials, chain and engine version")
	}
	return nil
}
func loopback(port int) string { return fmt.Sprintf("127.0.0.1:%d", port) }
func (g *Engine) start(id string, port int, raw []byte) error {
	l, err := net.Listen("tcp4", loopback(port))
	if err != nil {
		return fmt.Errorf("port %d is already in use", port)
	}
	l.Close()
	p := &child{cmd: g.command(context.Background(), "run", raw), hash: sha256.Sum256(raw), done: make(chan struct{})}
	if err = p.cmd.Start(); err != nil {
		return errors.New("cannot start sing-box")
	}
	go func() { _ = p.cmd.Wait(); close(p.done) }()
	for i := 0; i < 60 && p.alive(); i++ {
		conn, e := net.DialTimeout("tcp4", loopback(port), 70*time.Millisecond)
		if e == nil {
			conn.Close()
			if p.alive() {
				g.active[id] = p
				return nil
			}
		}
		time.Sleep(35 * time.Millisecond)
	}
	p.stop()
	return errors.New("sing-box did not open its listener; check engine compatibility and port")
}
func (g *Engine) stopAll() {
	for id, p := range g.active {
		p.stop()
		delete(g.active, id)
	}
}
func (g *Engine) apply(s State) error {
	next := map[string][]byte{}
	for _, r := range s.Routes {
		if !r.Enabled {
			continue
		}
		raw, err := json.Marshal(config(s, r))
		if err != nil {
			return err
		}
		next[r.ID] = raw
		if p := g.active[r.ID]; !p.alive() || p.hash != sha256.Sum256(raw) {
			if err = g.validate(raw); err != nil {
				return err
			}
		}
	}
	for id, p := range g.active {
		if raw, ok := next[id]; !ok || p.hash != sha256.Sum256(raw) || !p.alive() {
			p.stop()
			delete(g.active, id)
		}
	}
	for _, r := range s.Routes {
		if r.Enabled && !g.active[r.ID].alive() {
			if err := g.start(r.ID, r.Port, next[r.ID]); err != nil {
				return err
			}
			delete(g.retry, r.ID)
			delete(g.failed, r.ID)
		}
	}
	return nil
}

// Keep other routes available when one listener or one upstream fails.
func (g *Engine) recover(s State) {
	for _, r := range s.Routes {
		if !r.Enabled || g.active[r.ID].alive() || time.Now().Before(g.retry[r.ID]) {
			continue
		}
		raw, _ := json.Marshal(config(s, r))
		if g.validate(raw) == nil && g.start(r.ID, r.Port, raw) == nil {
			delete(g.failed, r.ID)
			delete(g.retry, r.ID)
			continue
		}
		g.failed[r.ID]++
		g.retry[r.ID] = time.Now().Add(time.Second * time.Duration(1<<min(6, g.failed[r.ID])))
	}
}
func probe(r Route, target string) (M, error) {
	if !slices.Contains(r.Targets, target) {
		return nil, errors.New("choose a target on this route")
	}
	h, p, e := targetParts(target)
	if e != nil {
		return nil, e
	}
	started := time.Now()
	c, e := net.DialTimeout("tcp4", loopback(r.Port), 2*time.Second)
	if e != nil {
		return nil, errors.New("SOCKS listener unavailable")
	}
	defer c.Close()
	c.SetDeadline(started.Add(10 * time.Second))
	var resp [4]byte
	if _, e = c.Write([]byte{5, 1, 0}); e != nil {
		return nil, errors.New("cannot reach local proxy")
	}
	if _, e = io.ReadFull(c, resp[:2]); e != nil || resp[0] != 5 || resp[1] != 0 {
		return nil, errors.New("SOCKS handshake failed")
	}
	request := []byte{5, 1, 0}
	if addr, e := netip.ParseAddr(h); e == nil {
		if addr.Is4() {
			request = append(request, 1)
		} else {
			request = append(request, 4)
		}
		request = append(request, addr.AsSlice()...)
	} else {
		request = append(request, 3, byte(len(h)))
		request = append(request, []byte(h)...)
	}
	request = binary.BigEndian.AppendUint16(request, uint16(p))
	if _, e = c.Write(request); e != nil {
		return nil, errors.New("SOCKS request failed")
	}
	if _, e = io.ReadFull(c, resp[:]); e != nil || resp[0] != 5 || resp[1] != 0 {
		return nil, errors.New("target refused, timed out or proxy authentication failed")
	}
	n := map[byte]int{1: 4, 4: 16}[resp[3]]
	if resp[3] == 3 {
		var b [1]byte
		if _, e = io.ReadFull(c, b[:]); e != nil {
			return nil, errors.New("bad proxy reply")
		}
		n = int(b[0])
	}
	if n == 0 {
		return nil, errors.New("invalid SOCKS response")
	}
	if _, e = io.CopyN(io.Discard, c, int64(n+2)); e != nil {
		return nil, errors.New("incomplete SOCKS response")
	}
	ms := time.Since(started).Milliseconds()
	// A MySQL server sends a v10 greeting before the client sends credentials.
	c.SetReadDeadline(time.Now().Add(1200 * time.Millisecond))
	var hdr [5]byte
	_, e = io.ReadFull(c, hdr[:])
	if e != nil {
		if ne, ok := e.(net.Error); !ok || !ne.Timeout() {
			return nil, errors.New("upstream closed before greeting")
		}
	}
	return M{"ms": ms, "mysql": e == nil && hdr[3] == 0 && hdr[4] == 10, "target": target}, nil
}
