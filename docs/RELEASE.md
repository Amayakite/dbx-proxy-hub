## Proxy Hub 0.1.0

本次发布提供未签名测试包，尚未在官方插件市场上架。仅在可信测试环境使用。请根据 DBX 后端所在的操作系统和 CPU 选择 `.dbxp`，并核对 `SHA256SUMS`。

- 中英文工作台，按项目配置 SOCKS5、HTTP(S)、Hysteria 2、Shadowsocks、VMess、VLESS、Trojan、TUIC、AnyTLS 和 WireGuard。
- 支持多跳、目标允许列表、离线导入、HTTPS 订阅与失败回滚。
- 本地模式需要单独安装 sing-box。需要长期运行的 Web、MCP、CLI 连接可使用 Linux Docker 常驻服务。
- Linux x64 隔离环境已验证 12 条线路的 DBX 登录、HTTP MCP、stdio MCP、CLI 和冷启动恢复。其余平台提供构建候选，未逐个平台验证实际桌面安装。

[安装说明](https://github.com/Amayakite/dbx-proxy-hub/blob/v0.1.0/docs/SETUP.md) · [独立测试](https://github.com/Amayakite/dbx-proxy-hub/blob/v0.1.0/docs/TESTING.md) · [English](https://github.com/Amayakite/dbx-proxy-hub/blob/v0.1.0/docs/EN.md) · [市场投稿](https://github.com/Amayakite/dbx-proxy-hub/blob/v0.1.0/docs/STORE.md)

`store-pr.zip` 是投稿元数据。安装插件请选择对应平台的 `.dbxp`。
