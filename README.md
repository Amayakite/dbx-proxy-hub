# Proxy Hub for DBX

[![Test and package](https://github.com/Amayakite/dbx-proxy-hub/actions/workflows/test.yml/badge.svg)](https://github.com/Amayakite/dbx-proxy-hub/actions/workflows/test.yml)
[下载测试包](https://github.com/Amayakite/dbx-proxy-hub/releases/tag/v0.2.0) · [中文部署指南](docs/SETUP.md) · [隔离测试](docs/TESTING.md) · [English](docs/EN.md) · [插件市场提交](docs/STORE.md)

右键一条 DBX 连接，就能选线路、沿用其他目标的代理顺序、添加节点或导入分享链接。常用选择可按连接名称和数据库类型记住。界面跟随 DBX 的主题、字体和圆角。

![在 DBX Web 中为示例连接检查双跳线路](docs/workbench.png)

[查看新连接的编排界面](docs/new-connection.png) · [查看暗色主题](docs/workbench-dark.png)

## 先试一条线路

1. 在 **运行 DBX 的主机** 上准备 [sing-box](https://github.com/SagerNet/sing-box/releases/tag/v1.14.4)。桌面端可用本地模式。Docker、MCP 或无人值守任务推荐[常驻服务](docs/SETUP.md#docker)。
2. 在 DBX 插件中心安装对应平台的 `.dbxp`，打开 **Proxy Hub · 代理管理**。当前 GitHub 候选包尚未签名，仅在受信任的测试环境中使用。
3. 右键已保存的数据库连接，选 **配置代理…**。准备新连接时，点击 DBX 插件快捷栏的 **为新连接配置代理**。如果隐藏了快捷栏，可在插件中心打开工作台的 **配置连接代理**。选择或填写数据库的精确地址，如 `reports.example.org:3306`。
4. 从已有线路中选一条，或点 **新建线路**。在同一个页面添加已有代理、新建代理或导入分享链接。按从 DBX 到数据库的顺序排列。复制线路时只保留这次选择的目标。
5. 选 **测试线路** 检查代理，再到 DBX 新建或编辑连接。在 **隧道/代理 → 代理** 里选择已有隧道档案。没有档案时，可选 **自定义（仅此连接）**，使用线路提供的 SOCKS5 地址。用 DBX 测试登录，保存并重新连接。
6. 右键打开的页面可以点 **记住此选择**。再次从同名、同类型连接打开时会预选这条线路。请核对地址。同名同类型连接共用提示，重命名后需重新选择。

其他项目继续使用自己的连接设置。更新节点并保持本地端口不变时，无须逐条修改数据库连接。更换正在使用的线路会中断该线路上的会话，请在合适的时间操作。

## 连接路径

```text
DBX Desktop / DBX Web / MCP / CLI
       │
       └─ DBX 保存的共享 SOCKS5 代理
             └─ 127.0.0.1:17801
                   └─ 节点 A → 可选的节点 B → 被允许的数据库地址和端口
```

插件使用 DBX 的右键菜单、工作台和 Go SDK，不申请数据库权限。DBX 传入的连接摘要不含主机、端口或密码，快捷选择只用于预填插件页面。新增或切换 DBX 的实际代理仍需在宿主表单确认。宿主的 `proxy_route` 能为连接型插件提供 SOCKS5 路由，详情见 [DBX 插件开发文档](https://dbxio.com/cn/docs/plugin-development)。

| 功能 | v0.2.0 |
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
npm run test:connection
npm run dev
```

浏览器测试需要 Chrome。运行连接流程测试前，请把 sing-box 放入 PATH。开发宿主仅用于虚构数据。运行 `npm run package` 构建五个平台，或用 `npm run package -- linux-x64` 单独打包。五个平台齐备后运行 `npm run store` 校验并生成候选材料。

源代码采用 [Apache-2.0](LICENSE)。sing-box 是单独安装的程序，未打入插件包。详见[依赖说明](assets/licenses/NOTICE.txt)和[安全说明](SECURITY.md)。本项目由社区开发，与 DBX 官方团队无隶属关系。
