package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const pluginID = "io.github.amayakite.proxy-hub"
const version = "0.2.0"

type M = map[string]any
type Node struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Host      string `json:"host"`
	Port      int    `json:"port"`
	User      string `json:"user,omitempty"`
	Secret    string `json:"secret,omitempty"`
	ALPN      string `json:"alpn,omitempty"`
	SNI       string `json:"sni,omitempty"`
	TLS       bool   `json:"tls,omitempty"`
	Transport string `json:"transport,omitempty"`
	Path      string `json:"path,omitempty"`
	Authority string `json:"authority,omitempty"`
	Extra     string `json:"extra,omitempty"` // cipher, flow, congestion or WG public key
	Obfs      string `json:"obfs,omitempty"`
	Address   string `json:"address,omitempty"`
	Source    string `json:"source,omitempty"`
}
type Route struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Port    int      `json:"port"`
	Chain   []string `json:"chain"`
	Targets []string `json:"targets"`
	Enabled bool     `json:"enabled"`
}
type Feed struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	URL     string    `json:"url,omitempty"`
	Hours   int       `json:"hours"`
	Updated time.Time `json:"updated"`
	Error   string    `json:"error,omitempty"`
}

// A shortcut remembers a user's suggestion, never a DBX connection ID or a login.
// It must point at an existing (route, target) pair. It cannot add destinations.
type Shortcut struct {
	Name    string `json:"name"`
	Driver  string `json:"driver"`
	RouteID string `json:"routeId"`
	Target  string `json:"target"`
}
type State struct {
	Revision  uint64     `json:"revision"`
	Nodes     []Node     `json:"nodes"`
	Routes    []Route    `json:"routes"`
	Feeds     []Feed     `json:"feeds"`
	Shortcuts []Shortcut `json:"shortcuts,omitempty"`
}

func uid() string {
	var b [12]byte
	if _, e := rand.Read(b[:]); e != nil {
		panic("random generator unavailable")
	}
	return hex.EncodeToString(b[:])
}
func validName(s string) bool {
	return strings.TrimSpace(s) != "" && len(s) <= 160 && !strings.ContainsAny(s, "\n\r\x00")
}

var alpnName = regexp.MustCompile(`^[a-zA-Z0-9._/-]{1,64}$`)
var dnsLabel = regexp.MustCompile(`^[a-zA-Z0-9_](?:[a-zA-Z0-9_-]{0,61}[a-zA-Z0-9_])?$`)

func validHost(h string) bool {
	if a, err := netip.ParseAddr(h); err == nil {
		return a.Zone() == "" && !a.IsUnspecified() && !a.IsMulticast()
	}
	if len(h) > 253 {
		return false
	}
	for _, s := range strings.Split(h, ".") {
		if !dnsLabel.MatchString(s) {
			return false
		}
	}
	return true
}
func targetParts(addr string) (string, int, error) {
	h, p, e := net.SplitHostPort(addr)
	port, err := strconv.Atoi(p)
	if e != nil || err != nil || port < 1 || port > 65535 || !validHost(h) || p != strconv.Itoa(port) {
		return "", 0, errors.New("use an exact database host:port (IPv6 in brackets)")
	}
	return strings.ToLower(h), port, nil
}
func (n Node) check() error {
	if !validName(n.Name) || !validHost(n.Host) || n.Port < 1 || n.Port > 65535 {
		return errors.New("check the node name, host and port")
	}
	if n.SNI != "" && !validHost(n.SNI) {
		return errors.New("invalid TLS server name")
	}
	if n.ALPN != "" {
		if len(n.ALPN) > 256 || !(n.TLS || slices.Contains([]string{"trojan", "tuic", "hysteria2", "anytls"}, n.Kind)) {
			return errors.New("ALPN requires TLS")
		}
		for _, p := range strings.Split(n.ALPN, ",") {
			if !alpnName.MatchString(p) {
				return errors.New("invalid ALPN protocol")
			}
		}
	}
	if n.Authority != "" && (!validHost(n.Authority) || strings.ContainsAny(n.Authority, "\r\n")) {
		return errors.New("invalid transport host")
	}
	for _, s := range []string{n.User, n.Secret, n.Path, n.Obfs, n.Extra, n.Address} {
		if len(s) > 2048 || strings.ContainsAny(s, "\x00\r\n") {
			return errors.New("invalid node field")
		}
	}
	if n.Kind != "http" && n.Kind != "socks" && n.Secret == "" {
		return errors.New("missing node credential")
	}
	if n.Transport != "" && n.Transport != "tcp" {
		if !slices.Contains([]string{"vless", "vmess", "trojan"}, n.Kind) || !slices.Contains([]string{"ws", "grpc"}, n.Transport) {
			return errors.New("unsupported transport")
		}
	}
	switch n.Kind {
	case "http", "socks":
		if (n.User == "") != (n.Secret == "") {
			return errors.New("enter username and password together")
		}
		if n.Kind == "socks" && n.TLS {
			return errors.New("SOCKS over TLS is unsupported")
		}
	case "hysteria2", "trojan", "anytls":
	case "tuic":
		if n.User == "" {
			return errors.New("TUIC requires UUID")
		}
	case "vmess", "vless":
	case "shadowsocks":
		if n.Extra == "" {
			return errors.New("Shadowsocks requires a cipher")
		}
	case "wireguard":
		if n.Extra == "" || n.Address == "" {
			return errors.New("WireGuard requires peer public key and interface CIDR")
		}
		for _, s := range strings.Split(n.Address, ",") {
			if _, e := netip.ParsePrefix(strings.TrimSpace(s)); e != nil {
				return errors.New("invalid local WireGuard CIDR")
			}
		}
	default:
		return errors.New("unsupported protocol")
	}
	return nil
}
func (s State) node(id string) (Node, bool) {
	for _, n := range s.Nodes {
		if n.ID == id {
			return n, true
		}
	}
	return Node{}, false
}
func (s State) check() error {
	if len(s.Nodes) > 512 || len(s.Routes) > 32 || len(s.Feeds) > 16 {
		return errors.New("limit: 512 nodes, 32 routes, 16 feeds")
	}
	ids := map[string]bool{}
	ports := map[int]bool{}
	feeds := map[string]bool{}
	for _, f := range s.Feeds {
		if f.ID == "" || ids[f.ID] || !validName(f.Name) || f.Hours < 0 || f.Hours > 720 || f.URL == "" {
			return errors.New("invalid subscription")
		}
		feeds[f.ID] = true
		ids[f.ID] = true
	}
	for _, n := range s.Nodes {
		if ids[n.ID] || n.ID == "" {
			return errors.New("duplicate node")
		}
		ids[n.ID] = true
		if n.Source != "" && !feeds[n.Source] {
			return errors.New("subscription not found")
		}
		if err := n.check(); err != nil {
			return err
		}
	}
	for _, r := range s.Routes {
		if !validName(r.Name) || r.ID == "" || ids[r.ID] || r.Port < 1024 || r.Port > 65535 || ports[r.Port] {
			return errors.New("use a unique port from 1024 to 65535 and a route name")
		}
		ids[r.ID] = true
		ports[r.Port] = true
		if len(r.Chain) < 1 || len(r.Chain) > 6 || len(r.Targets) < 1 || len(r.Targets) > 64 {
			return errors.New("each route needs 1–6 hops and 1–64 database targets")
		}
		used := map[string]bool{}
		for pos, id := range r.Chain {
			node, ok := s.node(id)
			if !ok || used[id] {
				return errors.New("missing, repeated or referenced node; check dependent routes")
			}
			if node.Kind == "wireguard" && len(r.Chain) > 1 {
				return errors.New("use WireGuard as a single hop")
			}
			if pos > 0 && (node.Kind == "hysteria2" || node.Kind == "tuic") {
				prev, _ := s.node(r.Chain[pos-1])
				if prev.Kind == "http" {
					return errors.New("a QUIC hop needs an upstream with UDP support")
				}
			}
			used[id] = true
		}
		for _, t := range r.Targets {
			if _, _, err := targetParts(t); err != nil {
				return err
			}
		}
	}
	return s.checkShortcuts()
}
func outbound(n Node, tag, prev string) M {
	out := M{"type": n.Kind, "tag": tag, "server": n.Host, "server_port": n.Port}
	if prev != "" {
		out["detour"] = prev
	}
	if n.TLS || slices.Contains([]string{"trojan", "tuic", "hysteria2", "anytls"}, n.Kind) {
		tls := M{"enabled": true}
		if n.SNI != "" {
			tls["server_name"] = n.SNI
		}
		if n.ALPN != "" {
			tls["alpn"] = strings.Split(n.ALPN, ",")
		}
		out["tls"] = tls
	}
	if n.Transport == "ws" {
		ws := M{"type": "ws", "path": n.Path}
		if n.Authority != "" {
			ws["headers"] = M{"Host": n.Authority}
		}
		out["transport"] = ws
	}
	if n.Transport == "grpc" {
		out["transport"] = M{"type": "grpc", "service_name": n.Path}
	}
	switch n.Kind {
	case "socks", "http":
		if n.Kind == "socks" {
			out["version"] = "5"
		}
		if n.User != "" {
			out["username"] = n.User
			out["password"] = n.Secret
		}
	case "vmess":
		out["uuid"] = n.Secret
		out["security"] = "auto"
		if n.Extra != "" {
			out["security"] = n.Extra
		}
	case "vless":
		out["uuid"] = n.Secret
		if n.Extra != "" {
			out["flow"] = n.Extra
		}
	case "shadowsocks":
		out["method"] = n.Extra
		out["password"] = n.Secret
	case "hysteria2":
		out["password"] = n.Secret
		if n.Obfs != "" {
			out["obfs"] = M{"type": "salamander", "password": n.Obfs}
		}
	case "tuic":
		out["uuid"] = n.User
		out["password"] = n.Secret
		if n.Extra != "" {
			out["congestion_control"] = n.Extra
		}
	case "wireguard":
		addrs := strings.Split(n.Address, ",")
		for i := range addrs {
			addrs[i] = strings.TrimSpace(addrs[i])
		}
		peer := M{"address": n.Host, "port": n.Port, "public_key": n.Extra, "allowed_ips": []string{"0.0.0.0/0", "::/0"}}
		if n.Obfs != "" {
			peer["pre_shared_key"] = n.Obfs
		}
		out = M{"type": "wireguard", "tag": tag, "system": false, "address": addrs, "private_key": n.Secret, "peers": []M{peer}}
	default:
		out["password"] = n.Secret
	}
	return out
}
func config(s State, r Route) M {
	var outboundList, endpoints, rules []M
	prev := ""
	for i, id := range r.Chain {
		n, _ := s.node(id)
		tag := fmt.Sprintf("hop-%d", i+1)
		ob := outbound(n, tag, prev)
		if n.Kind == "wireguard" {
			endpoints = append(endpoints, ob)
		} else {
			outboundList = append(outboundList, ob)
		}
		prev = tag
	}
	for _, t := range r.Targets {
		host, port, _ := targetParts(t)
		rule := M{"network": "tcp", "port": port, "action": "route", "outbound": prev}
		if a, err := netip.ParseAddr(host); err == nil {
			rule["ip_cidr"] = netip.PrefixFrom(a, a.BitLen()).String()
		} else {
			rule["domain"] = host
		}
		rules = append(rules, rule)
	}
	rules = append(rules, M{"action": "reject"})
	cfg := M{"log": M{"disabled": true}, "inbounds": []M{{"type": "socks", "listen": "127.0.0.1", "listen_port": r.Port}}, "route": M{"rules": rules}}
	if len(outboundList) > 0 {
		cfg["outbounds"] = outboundList
	}
	if len(endpoints) > 0 {
		cfg["endpoints"] = endpoints
	}
	return cfg
}
