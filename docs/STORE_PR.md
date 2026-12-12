## Plugin submission

- Plugin ID — `io.github.amayakite.proxy-hub`
- Version — `0.2.0`
- Publisher ID — `amayakite`

## Source repository and tag

[Amayakite/dbx-proxy-hub at v0.2.0](https://github.com/Amayakite/dbx-proxy-hub/tree/v0.2.0) · [Unsigned release candidates](https://github.com/Amayakite/dbx-proxy-hub/releases/tag/v0.2.0)

## Capabilities and user workflow

Proxy Hub contributes a connection context menu action and a bilingual workbench styled with the host theme. Users add upstream proxy nodes, import supported share links or Clash subscriptions, and build ordered routes with exact database target lists. Each enabled route provides a loopback SOCKS5 listener. The user explicitly binds that listener through a shared profile or a connection-specific proxy. Existing database drivers and MCP policy stay in DBX.

## Permissions, data access, and network access

The manifest requests no DBX permissions and registers no MCP tools. The host provides a non-secret context for the selected connection. Optional shortcuts store only its name and driver with an existing route and allowed destination, never the DBX connection ID. The plugin does not enumerate existing database profiles, read database login credentials, or issue SQL. Its optional reachability probe opens a SOCKS connection and looks for a MySQL greeting without sending database credentials.

The native process manages proxy credentials, node and target metadata and subscription URLs supplied in the workbench. It stores an AES-256-GCM vault and its separate key in the private plugin-data directory. Anyone with access to both files can decrypt the settings. It may fetch public HTTPS subscription URLs at the user's request or on their configured schedule. The external engine connects to configured proxies and forwards TCP traffic to listed database destinations. There is no telemetry or runtime binary downloader.

## Native sidecar behavior

Each candidate contains a target-specific Go executable using DBX's Go SDK and a static UI. The executable invokes a separately installed `sing-box` executable with `check -c stdin` and `run -c stdin`, passing generated JSON through stdin. One child is supervised per enabled route. The default listener is unauthenticated on IPv4 loopback only. Local processes sharing the namespace can access listed targets. The plugin does not create a TUN interface or modify host routing.

In optional Linux Docker companion mode, the same executable runs with `serve` in a separate container, using a private Unix socket in the shared plugin-data directory. This preserves routes when the workbench is closed. The companion must be separately deployed, upgraded and stopped by the operator. The source repository includes optional Docker and isolated test helpers which are excluded from the candidate packages.

## Verification

The [test guide](https://github.com/Amayakite/dbx-proxy-hub/blob/v0.2.0/docs/TESTING.md) covers the official DBX dev host and an isolated Linux x64 Web deployment with disposable MariaDB fixtures. Twelve routes were checked using DBX logins, native HTTP MCP, stdio MCP and DBX CLI. The deployment was tested after a restart. Other desktop targets are cross-built.

## License

Apache-2.0. The separately installed sing-box engine is not bundled or linked.

## Homepage or support URL

[Project and documentation](https://github.com/Amayakite/dbx-proxy-hub) · [Issues](https://github.com/Amayakite/dbx-proxy-hub/issues)

## Confirmation

- [ ] I verified the unsigned candidate packages against the disclosed source tag.
- [ ] I confirmed that private keys, tokens, real credentials and proprietary data are excluded.
- [ ] The candidates are listed in `candidates/io.github.amayakite.proxy-hub.json`. I have not edited `plugins/` or `catalog/` manually.
