# Proxy Hub for DBX

[![Test and package](https://github.com/Amayakite/dbx-proxy-hub/actions/workflows/test.yml/badge.svg)](https://github.com/Amayakite/dbx-proxy-hub/actions/workflows/test.yml)
[下载测试包](https://github.com/Amayakite/dbx-proxy-hub/releases/tag/v0.1.0) · [中文部署指南](docs/SETUP.md) · [隔离测试](docs/TESTING.md) · [English](docs/EN.md) · [插件市场提交](docs/STORE.md)

让不同项目的 DBX 连接使用各自的代理。你可以在一个工作台里维护节点、更新订阅、调整代理顺序、测试数据库目标。每条线路保留一个固定的本地 SOCKS5 端口，数据库账号和登录密码仍由 DBX 管理。

![两个虚构项目分别使用 Hysteria 2 和两跳代理的工作台](docs/workbench.png)

## 先试一条线路

1. 在 **运行 DBX 的主机** 上准备 [sing-box](https://github.com/SagerNet/sing-box/releases/tag/v1.14.4)。桌面端可用本地模式。Docker、MCP 或无人值守任务推荐[常驻服务](docs/SETUP.md#docker)。
2. 在 DBX 插件中心安装对应平台的 `.dbxp`，打开 **Proxy Hub · 代理管理**。当前 GitHub 候选包尚未签名，仅在受信任的测试环境中使用。
3. 在 **代理节点** 添加上游，也可粘贴分享链接、Base64 内容、Clash YAML，或在 **订阅** 添加可信的公网 HTTPS 地址。
4. 选择 **创建线路**，例如把 `reports.example.org:3306` 加入允许目标，按从 DBX 到数据库的顺序排列节点。启用后点击 **测试目标**。
5. 在 DBX 的 **设置 → 隧道** 添加 SOCKS5 共享代理，主机填 `127.0.0.1`，端口从线路卡片复制，账号和密码留空。编辑要走这条线路的数据库连接，选择该共享代理，测试、保存、重连。

其他项目继续使用自己的连接设置。更新节点并保持本地端口不变时，无须逐条修改数据库连接。更换正在使用的线路会中断该线路上的会话，请在合适的时间操作。

## 连接路径

```text
DBX Desktop / DBX Web / MCP / CLI
       │
       └─ DBX 保存的共享 SOCKS5 代理
             └─ 127.0.0.1:17801
                   └─ 节点 A → 可选的节点 B → 被允许的数据库地址和端口
```

插件使用 DBX 的工作台和 Go SDK。它不读取或改写已有连接，也不要求数据库权限。首次使用需要手动把共享代理选进目标连接。宿主的 `proxy_route` 能为连接型插件提供 SOCKS5 路由，详情见 [DBX 插件开发文档](https://dbxio.com/cn/docs/plugin-development)。

| 功能 | v0.1.0 |
| --- | --- |
| 代理 | SOCKS5、HTTP CONNECT、HTTPS CONNECT、Hysteria 2、Shadowsocks、VMess、VLESS、Trojan、TUIC、AnyTLS、WireGuard |
| 链式代理 | 1–6 跳，支持重排。WireGuard 单跳。Hysteria 2 和 TUIC 需要可用的 UDP 路径 |
| 线路 | 最多 32 条，每条允许 1–64 个精确 TCP 目标，支持域名、IPv4、方括号 IPv6 |
| 订阅 | 最多 16 个源、合计 512 个节点。手动更新或每 1–720 小时更新，同名同协议保留引用 |
| 诊断 | 监听状态、SOCKS 握手、MySQL 初始问候、占用端口回滚、异常退出重试 |
| 运行环境 | Linux x64/arm64、macOS Intel/Apple Silicon、Windows x64 候选包。可选常驻模式面向 Linux Docker |

企业 VPN 客户端可通过其已有的 SOCKS5 或 HTTP 入口接入。ShadowsocksR、REALITY、跳过证书验证、任意内核配置和订阅脚本均未实现。支持的字段、限制和安全边界见[部署说明](docs/SETUP.md)。

## 用空数据库验证

[可复现测试](docs/TESTING.md) 会建立独立的 DBX Web、只读 MariaDB、两台代理和常驻进程。数据库仅在内部 Docker 网络内可达。测试覆盖 12 条线路、DBX 登录、HTTP MCP、stdio MCP、CLI、重启恢复和拒绝未授权目标。

## 开发

需 Node.js 22+、Go 1.23+、Python 3.9+。本仓库使用 `@dbx-app/plugin-cli` 随附的 Go SDK。安装 npm 依赖后再执行 Go 命令。

```sh
npm ci --ignore-scripts
npm test
npm run test:ui
npm run dev
```

浏览器测试需要 Chrome。把 sing-box 放入 PATH 可同时运行内核检查及真实的回环监听测试。开发宿主仅用于虚构数据。运行 `npm run package` 构建五个平台，或用 `npm run package -- linux-x64` 单独打包。五个平台齐备后运行 `npm run store` 校验并生成候选材料。

源代码采用 [Apache-2.0](LICENSE)。sing-box 是单独安装的程序，未打入插件包。详见[依赖说明](assets/licenses/NOTICE.txt)和[安全说明](SECURITY.md)。本项目由社区开发，与 DBX 官方团队无隶属关系。
