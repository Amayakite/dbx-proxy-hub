package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	sdk "github.com/t8y2/dbx/plugins/sdk/go/dbx-plugin-sdk"
)

type call struct {
	Method string
	Q      Request
}
type reply struct {
	Value any
	Error string
}
type bridge struct {
	local  *Hub
	socket string
}

func (b *bridge) forward(req call) (any, error) {
	if b.local != nil {
		return b.local.action(req.Method, req.Q)
	}
	conn, e := net.DialTimeout("unix", b.socket, 2*time.Second)
	if e != nil {
		return nil, errors.New("companion offline; check the shared socket and restart the companion")
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(45 * time.Second))
	if json.NewEncoder(conn).Encode(req) != nil {
		return nil, errors.New("cannot contact companion")
	}
	var res reply
	if json.NewDecoder(io.LimitReader(conn, 8<<20)).Decode(&res) != nil {
		return nil, errors.New("companion response incomplete")
	}
	if res.Error != "" {
		return nil, errors.New(res.Error)
	}
	return res.Value, nil
}
func (b *bridge) Handle(_ sdk.RequestContext, method string, params json.RawMessage, _ *sdk.Emitter) (any, *sdk.PluginError) {
	if !strings.HasPrefix(method, "hub/") {
		return nil, sdk.MethodNotFound(method)
	}
	// The DBX dev host masks credentials in its RPC traces. Include entire
	// payloads for operations that can contain URLs, imported text or keys.
	if method == "hub/node" || method == "hub/import" || method == "hub/feed" || method == "hub/shortcut" || method == "hub/forget" {
		var input struct {
			Credentials json.RawMessage `json:"credentials"`
		}
		if json.Unmarshal(params, &input) != nil || len(input.Credentials) == 0 {
			return nil, sdk.NewError(-32602, "missing credentials envelope")
		}
		params = input.Credentials
	}
	var req Request
	if len(params) > 0 && json.Unmarshal(params, &req) != nil {
		return nil, sdk.NewError(-32602, "invalid input")
	}
	val, err := b.forward(call{method, req})
	if err != nil {
		return nil, sdk.NewError(-32000, err.Error())
	}
	return val, nil
}
func serve(h *Hub, path string) error {
	if _, err := os.Lstat(path); err == nil {
		if c, e := net.DialTimeout("unix", path, time.Second); e == nil {
			c.Close()
			return errors.New("companion already running")
		}
		fi, e := os.Lstat(path)
		if e != nil || fi.Mode()&os.ModeSocket == 0 {
			return errors.New("unexpected file at socket path")
		}
		if err = os.Remove(path); err != nil {
			return err
		}
	}
	l, e := net.Listen("unix", path)
	if e != nil {
		return e
	}
	defer l.Close()
	if e = os.Chmod(path, 0600); e != nil {
		return e
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	go func() { <-ctx.Done(); l.Close() }()
	// A slow probe or feed must not block another session's health check.
	slots := make(chan struct{}, 12)
	var present sync.WaitGroup
	defer present.Wait()
	for {
		c, e := l.Accept()
		if e != nil {
			if ctx.Err() != nil {
				return nil
			}
			return e
		}
		select {
		case slots <- struct{}{}:
		default:
			c.Close()
			continue
		}
		present.Add(1)
		go func(c net.Conn) {
			defer present.Done()
			defer func() { <-slots }()
			defer c.Close()
			c.SetDeadline(time.Now().Add(50 * time.Second))
			var msg call
			if json.NewDecoder(io.LimitReader(c, 8<<20)).Decode(&msg) != nil {
				return
			}
			v, err := h.action(msg.Method, msg.Q)
			resp := reply{Value: v}
			if err != nil {
				resp.Error = err.Error()
			}
			_ = json.NewEncoder(c).Encode(resp)
		}(c)
	}
}

func enginePath() string {
	paths := []string{"sing-box"}
	if runtime.GOOS == "darwin" {
		paths = append(paths, "/opt/homebrew/bin/sing-box", "/usr/local/bin/sing-box")
	}
	if runtime.GOOS == "linux" {
		paths = append(paths, "/usr/local/bin/sing-box", "/usr/bin/sing-box")
	}
	for _, path := range paths {
		if bin, err := exec.LookPath(path); err == nil && filepath.IsAbs(bin) {
			return bin
		}
	}
	return ""
}
func run() error {
	dir := os.Getenv("DBX_PLUGIN_DATA_DIR")
	if !filepath.IsAbs(dir) {
		return errors.New("plugin data directory unavailable")
	}
	sock := filepath.Join(dir, "hub.sock")
	if len(os.Args) == 2 && os.Args[1] == "ready" {
		b := &bridge{socket: sock}
		v, err := b.forward(call{Method: "hub/list"})
		if err != nil {
			return err
		}
		info, ok := v.(map[string]any)
		if !ok || info["version"] != version || info["engine"] != true {
			return errors.New("companion unavailable")
		}
		states, ok := info["status"].(map[string]any)
		if !ok {
			return errors.New("unknown route state")
		}
		for _, state := range states {
			if state != "listening" && state != "off" {
				return errors.New("waiting for local listeners")
			}
		}
		return nil
	}
	bin := enginePath()
	if len(os.Args) == 2 && os.Args[1] == "serve" {
		if bin == "" {
			return errors.New("sing-box missing")
		}
		if e := os.MkdirAll(dir, 0700); e != nil {
			return e
		}
		if e := os.WriteFile(filepath.Join(dir, "companion"), []byte("1\n"), 0600); e != nil {
			return e
		}
		h, err := newHub(dir, bin, "companion")
		if err != nil {
			return err
		}
		defer h.close()
		return serve(h, sock)
	}
	b := &bridge{socket: sock}
	if _, e := os.Stat(filepath.Join(dir, "companion")); os.IsNotExist(e) {
		h, err := newHub(dir, bin, "local")
		if err != nil {
			return err
		}
		defer h.close()
		b.local = h
	}
	return sdk.NewServer(sdk.Metadata{ID: pluginID, Version: version, Capabilities: []string{}}, b).Serve()
}
func main() {
	if e := run(); e != nil {
		fmt.Fprintln(os.Stderr, "Proxy Hub startup failed; check the runtime, vault and socket permissions")
		os.Exit(1)
	}
}
