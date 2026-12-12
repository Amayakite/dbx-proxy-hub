package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"

	"go.yaml.in/yaml/v3"
)

const maxFeed = 2 << 20

func decode64(s string) string {
	s = strings.TrimRight(strings.TrimSpace(s), "=")
	for _, enc := range []*base64.Encoding{base64.RawURLEncoding, base64.RawStdEncoding} {
		if b, e := enc.DecodeString(s); e == nil {
			return string(b)
		}
	}
	return ""
}
func str(m M, k string) string {
	if v := m[k]; v != nil {
		return fmt.Sprint(v)
	}
	return ""
}
func first(ss ...string) string {
	for _, s := range ss {
		if s != "" {
			return s
		}
	}
	return ""
}
func number(s string) int { n, _ := strconv.Atoi(s); return n }
func fromMap(m M) (Node, error) {
	n := Node{ID: uid(), Name: str(m, "name"), Kind: str(m, "type"), Host: str(m, "server"), Port: number(str(m, "port")), User: str(m, "username"), Secret: str(m, "password"), TLS: str(m, "tls") == "true", SNI: first(str(m, "servername"), str(m, "sni")), Transport: str(m, "network")}
	if n.Kind == "socks5" {
		n.Kind = "socks"
	}
	if n.Kind == "ss" {
		n.Kind = "shadowsocks"
	}
	if n.Kind == "hy2" {
		n.Kind = "hysteria2"
	}
	if list, ok := m["alpn"].([]any); ok {
		var items []string
		for _, v := range list {
			items = append(items, fmt.Sprint(v))
		}
		n.ALPN = strings.Join(items, ",")
	} else {
		n.ALPN = str(m, "alpn")
	}
	if !disabled(str(m, "skip-cert-verify")) || m["reality-opts"] != nil || m["plugin"] != nil || m["dialer-proxy"] != nil || m["ports"] != nil || m["fingerprint"] != nil || m["client-fingerprint"] != nil || m["ip-version"] != nil {
		return Node{}, errors.New("unsupported TLS, routing or plugin options")
	}
	switch n.Kind {
	case "vmess", "vless":
		n.Secret = str(m, "uuid")
		n.Extra = first(str(m, "flow"), str(m, "cipher"))
		if number(str(m, "alterId")) != 0 {
			return Node{}, errors.New("legacy VMess unsupported")
		}
	case "shadowsocks":
		n.Extra = str(m, "cipher")
	case "hysteria2":
		if o := str(m, "obfs"); o != "" && o != "salamander" {
			return Node{}, errors.New("unsupported obfuscation")
		}
		n.Obfs = str(m, "obfs-password")
	case "tuic":
		n.User = str(m, "uuid")
		n.Extra = str(m, "congestion-controller")
	case "wireguard":
		n.Secret = str(m, "private-key")
		n.Extra = str(m, "public-key")
		n.Address = str(m, "ip")
		if n.Address != "" && !strings.Contains(n.Address, "/") {
			n.Address += "/32"
		}
		n.Obfs = str(m, "pre-shared-key")
	}
	if opt, ok := m["ws-opts"].(M); ok {
		n.Path = str(opt, "path")
		if h, ok := opt["headers"].(M); ok {
			n.Authority = str(h, "Host")
		}
	}
	if opt, ok := m["grpc-opts"].(M); ok {
		n.Path = str(opt, "grpc-service-name")
	}
	return n, n.check()
}
func disabled(s string) bool { return s == "" || s == "0" || s == "false" }
func parseLink(line string) (Node, error) {
	bad := errors.New("unsupported or incomplete share link")
	scheme, raw, ok := strings.Cut(line, "://")
	if !ok {
		return Node{}, bad
	}
	scheme = strings.ToLower(scheme)
	if scheme == "vmess" {
		var m M
		if json.Unmarshal([]byte(decode64(raw)), &m) != nil || number(str(m, "aid")) != 0 || str(m, "type") != "" && str(m, "type") != "none" || str(m, "tls") == "reality" || !disabled(str(m, "allowInsecure")) || !disabled(str(m, "insecure")) {
			return Node{}, bad
		}
		n := Node{ID: uid(), Kind: scheme, Name: first(str(m, "ps"), str(m, "add")), Host: str(m, "add"), Port: number(str(m, "port")), Secret: str(m, "id"), TLS: str(m, "tls") == "tls", SNI: str(m, "sni"), Transport: str(m, "net"), Path: str(m, "path"), Authority: str(m, "host"), Extra: str(m, "scy"), ALPN: str(m, "alpn")}
		return n, n.check()
	}
	if scheme == "ss" {
		core, frag, _ := strings.Cut(raw, "#")
		if !strings.Contains(core, "@") {
			decoded := decode64(core)
			idx := strings.LastIndexByte(decoded, '@')
			if idx < 1 {
				return Node{}, bad
			}
			pair, addr := decoded[:idx], decoded[idx+1:]
			raw = base64.RawURLEncoding.EncodeToString([]byte(pair)) + "@" + addr + "#" + frag
		}
	}
	u, err := url.Parse(scheme + "://" + raw)
	if err != nil || u.Hostname() == "" || u.Port() == "" || (u.Path != "" && u.Path != "/") {
		return Node{}, bad
	}
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return Node{}, bad
	}
	for k := range q {
		if len(q[k]) != 1 {
			return Node{}, bad
		}
		switch k {
		case "security", "sni", "type", "host", "path", "serviceName", "flow", "encryption", "obfs", "obfs-password", "congestion_control", "insecure", "allowInsecure", "tls", "peer", "alpn":
		default:
			return Node{}, bad
		}
	}
	if v := q.Get("security"); v != "" && v != "none" && v != "tls" {
		return Node{}, bad
	}
	if v := q.Get("encryption"); v != "" && v != "none" {
		return Node{}, bad
	}
	for _, k := range []string{"insecure", "allowInsecure"} {
		if v := q.Get(k); v != "" && v != "0" && v != "false" {
			return Node{}, bad
		}
	}
	if q.Get("obfs") != "" && (q.Get("obfs") != "salamander" || q.Get("obfs-password") == "") {
		return Node{}, bad
	}
	n := Node{ID: uid(), Name: first(u.Fragment, u.Hostname()), Kind: scheme, Host: u.Hostname(), Port: number(u.Port()), SNI: first(q.Get("sni"), q.Get("peer")), TLS: q.Get("security") == "tls" || q.Get("tls") == "true", Transport: q.Get("type"), Path: first(q.Get("serviceName"), q.Get("path")), Authority: q.Get("host"), Extra: q.Get("flow"), Obfs: q.Get("obfs-password")}
	n.ALPN = q.Get("alpn")
	if v := q.Get("tls"); v == "1" || v == "tls" {
		n.TLS = true
	} else if !disabled(v) && v != "true" {
		return Node{}, bad
	}
	user := u.User.Username()
	pass, hasPass := u.User.Password()
	switch scheme {
	case "ss":
		n.Kind = "shadowsocks"
		if hasPass {
			n.Extra, n.Secret = user, pass
		} else {
			n.Extra, n.Secret, _ = strings.Cut(decode64(user), ":")
		}
	case "socks", "socks5", "http", "https":
		if scheme == "socks5" {
			n.Kind = "socks"
		}
		if scheme == "https" {
			n.Kind = "http"
			n.TLS = true
		}
		n.User, n.Secret = user, pass
	case "hy2", "hysteria2":
		n.Kind = "hysteria2"
		n.Secret = user
		if hasPass {
			n.Secret += ":" + pass
		}
	case "trojan", "vless", "anytls":
		n.Secret = user
		if hasPass {
			return Node{}, bad
		}
	case "tuic":
		n.User, n.Secret = user, pass
		n.Extra = q.Get("congestion_control")
	default:
		return Node{}, bad
	}
	return n, n.check()
}
func parseList(raw string) (nodes []Node, skipped int, err error) {
	if len(raw) > maxFeed {
		return nil, 0, errors.New("import exceeds 2 MiB")
	}
	raw = strings.TrimSpace(raw)
	if !strings.Contains(raw, "://") && !strings.Contains(raw, "proxies:") && !strings.HasPrefix(raw, "{") {
		if s := decode64(raw); s != "" {
			raw = s
		}
	}
	seen := map[string]bool{}
	add := func(n Node, e error) {
		if e != nil || seen[n.Name] {
			skipped++
			return
		}
		seen[n.Name] = true
		nodes = append(nodes, n)
	}
	if strings.Contains(raw, "proxies:") || strings.HasPrefix(raw, "{") {
		var doc struct {
			Proxies []M `yaml:"proxies"`
		}
		if yaml.Unmarshal([]byte(raw), &doc) != nil {
			return nil, 0, errors.New("invalid Clash YAML")
		}
		for _, v := range doc.Proxies {
			add(fromMap(v))
		}
	} else {
		for _, line := range strings.Split(raw, "\n") {
			line = strings.TrimSpace(line)
			if line != "" && !strings.HasPrefix(line, "#") {
				add(parseLink(line))
			}
		}
	}
	if len(nodes) == 0 {
		return nil, skipped, errors.New("no supported nodes; check credentials, TLS and transport options")
	}
	if len(nodes) > 512 {
		return nil, skipped, errors.New("too many nodes")
	}
	return
}

var reserved = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("64:ff9b::/96"),
	netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("2001::/32"), netip.MustParsePrefix("::/96"),
}

func public(a netip.Addr) bool {
	a = a.Unmap()
	if !a.IsGlobalUnicast() || a.IsPrivate() || a.IsLinkLocalUnicast() {
		return false
	}
	for _, p := range reserved {
		if p.Contains(a) {
			return false
		}
	}
	return true
}
func fetchFeed(raw string) (string, error) {
	u, e := url.Parse(raw)
	if e != nil || u.Scheme != "https" || u.User != nil || !validHost(u.Hostname()) || len(raw) > 4096 {
		return "", errors.New("use an HTTPS subscription URL without userinfo")
	}
	tr := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, _ := net.SplitHostPort(addr)
		ips, e := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if e != nil || len(ips) == 0 {
			return nil, errors.New("DNS failed")
		}
		for _, ip := range ips {
			if !public(ip) {
				return nil, errors.New("private subscription address")
			}
		}
		var d net.Dialer
		for _, ip := range ips {
			c, e := d.DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), port))
			if e == nil {
				return c, nil
			}
		}
		return nil, errors.New("unreachable")
	}}
	client := http.Client{Timeout: 12 * time.Second, Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, e := http.NewRequest(http.MethodGet, raw, nil)
	if e != nil {
		return "", errors.New("invalid URL")
	}
	req.Header.Set("User-Agent", "ClashMeta/ProxyHub-"+version)
	resp, e := client.Do(req)
	if e != nil {
		return "", errors.New("HTTPS subscription unreachable; check public DNS and TLS")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("subscription HTTP %d; redirects are disabled", resp.StatusCode)
	}
	b, e := io.ReadAll(io.LimitReader(resp.Body, maxFeed+1))
	if e != nil || len(b) > maxFeed {
		return "", errors.New("subscription too large or incomplete")
	}
	return string(b), nil
}
