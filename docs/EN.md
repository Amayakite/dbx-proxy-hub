# Proxy Hub for DBX

Proxy Hub gives each database project its own SOCKS5 endpoint and an ordered list of upstream proxies. The bilingual workbench uses the DBX Go SDK. DBX keeps database authentication, connection profiles and MCP access controls.

## Try it

1. Install [sing-box](https://github.com/SagerNet/sing-box/releases/tag/v1.14.4) on the machine running DBX. For Docker and unattended MCP traffic, use the optional companion.
2. Verify the SHA-256 of the [candidate](https://github.com/Amayakite/dbx-proxy-hub/releases/tag/v0.1.0) for the DBX host. Install it as an unsigned development package in a trusted test environment. Turn off unsigned installation again after the test installation.
3. Open **Proxy Hub**. Add a node or import supported links, a Base64 list or Clash YAML. Public HTTPS subscriptions can be refreshed manually or on a schedule.
4. Create a route, select hops in order from DBX to the database and list exact TCP destinations, one `host:port` per line. Enable it and use **Test target**. The probe never sends database login details.
5. In DBX, create a shared SOCKS5 proxy in Settings → Tunnels. Use `127.0.0.1` and the route's port, with blank proxy credentials. Link this profile to the intended connection. Test and reconnect in DBX.

Supported nodes include SOCKS5, HTTP(S) CONNECT, Hysteria 2, Shadowsocks, VMess, VLESS, Trojan, TUIC, AnyTLS and single-hop userspace WireGuard. Up to six hops may be chained if the previous hop carries the required transport. QUIC needs UDP. Unsupported options include SSR, REALITY, arbitrary subscription scripts, port hopping and skipping certificate checks. An existing enterprise VPN can be used through a preconfigured SOCKS5 gateway.

## Server mode and MCP

In local mode, routes depend on the plugin process. For headless access, deploy [the Docker example](../examples/compose.yaml) in a fresh Linux directory. Verify a matching Linux candidate, then run `python3 scripts/prepare.py path/to/plugin.dbxp --sha256 EXPECTED_DIGEST` followed by `docker compose --env-file runtime/compose.env -f examples/compose.yaml up -d --wait`. The example binds DBX Web to loopback on port 18424 and creates private sign-in details in `runtime/login.env`. Use the same package for the Web plugin and the companion. Use a signed plugin or a separate isolated test instance with temporary unsigned installation enabled.

The companion shares the DBX network namespace and the plugin's data directory. Use the authenticated Web MCP endpoint or point stdio and CLI to that same DBX Web backend. Consult [DBX MCP documentation](https://dbxio.com/docs/mcp) for configuration. Review the [security model](../SECURITY.md) before deployment.

## Reproducible integration check

From a new checkout on a Linux x64 or arm64 glibc Docker host, run `python3 scripts/lab.py up path/to/plugin.dbxp --sha256 EXPECTED_DIGEST`. This creates a separate Web instance, constrained proxy gateways, an empty MariaDB fixture on an internal network and a read-only account. The lab verifies that direct access fails and that 12 allowed routes return the computed result 726413 over both MCP transports and the CLI.

Run `python3 scripts/lab.py restart` to check headless recovery. Run `python3 scripts/lab.py down` to remove lab containers and networks. The private runtime directory remains for `python3 scripts/lab.py resume`. See [test details](TESTING.md).
