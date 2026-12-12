# 安装与配置

先确认执行数据库连接的是哪台主机。用浏览器访问 DBX Web 时，插件、sing-box 和数据库驱动都运行在 Web 后端。即使浏览器在 Mac 上，Linux x64 后端仍应选择 `linux-x64.dbxp`。

## 桌面端

1. 在 DBX 所在机器上按 [sing-box 官方说明](https://sing-box.sagernet.org/installation/) 安装独立内核。开发验证使用 1.14.4，部分协议要求编译时具备 QUIC、WireGuard 等特性。
2. 确认 `sing-box version` 可用，完全退出并重启 DBX。插件从 PATH 查找内核。macOS 额外检查 `/opt/homebrew/bin` 和 `/usr/local/bin`，Linux 额外检查 `/usr/local/bin` 和 `/usr/bin`。
3. 下载[对应平台的候选包](https://github.com/Amayakite/dbx-proxy-hub/releases/tag/v0.2.0)，对照 `SHA256SUMS` 校验。macOS 可执行 `shasum -a 256 文件名.dbxp`。在插件中心显式开启“允许安装未签名开发包”，从本地文件安装，完成后关闭该选项。
4. 在插件中心或工作台入口打开 Proxy Hub。工作台顶部会显示模式。没有内核时仍可管理节点、导入并保存停用线路。

本地模式随插件后端的生命周期启停。DBX 退出、卸载插件、宿主主动终止插件进程都可能让线路停止。需要在无人打开界面时通过 MCP 或 CLI 访问连接，请使用下文的常驻服务。

<a id="docker"></a>
## Docker

推荐先跑[独立测试环境](TESTING.md)。常规示例 `examples/compose.yaml` 会在一个新的 `runtime/` 目录创建 DBX Web 和代理常驻服务。请为示例和测试环境分别使用独立的仓库副本。

### 新实例

以下命令在 Linux x64 或 arm64 的 Docker 主机运行，需 Python 3.9+、Docker Compose v2+、Git 和 GitHub CLI。先确认发行来源和校验值。下载命令会按 CPU 架构选择插件。

```sh
git clone --branch v0.2.0 https://github.com/Amayakite/dbx-proxy-hub.git
cd dbx-proxy-hub
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) exit 1 ;;
esac
pkg="io.github.amayakite.proxy-hub-0.2.0-linux-$arch.dbxp"
gh release download v0.2.0 -p "$pkg" -p SHA256SUMS
hash=$(awk -v file="$pkg" '$2 == file {print $1}' SHA256SUMS)
python3 scripts/prepare.py "$pkg" --sha256 "$hash" --port 18424
docker compose --env-file runtime/compose.env -f examples/compose.yaml up -d --wait
```

准备脚本只从校验过的插件包提取同一个可执行程序，并下载校验过的独立 sing-box。登录密码只保存在本机 `runtime/login.env`。默认 Web 地址为 `http://127.0.0.1:18424`。从另一台机器访问请使用已有的安全隧道。未对外发布代理端口。

Web 端默认禁止安装未签名包。测试候选版本可在**全新隔离实例**的 `runtime/login.env` 临时添加 `DBX_ALLOW_UNSIGNED_PLUGINS=1`，运行以下命令重新创建 Web 容器。在插件中心选择已校验的同一份 `.dbxp` 安装。完成后删除这行，再运行相同命令恢复默认限制。

```sh
docker compose --env-file runtime/compose.env -f examples/compose.yaml up -d --no-deps --force-recreate web
```

常规示例不会自动开启 Web MCP。需要时遵循 [DBX MCP 文档](https://dbxio.com/cn/docs/mcp)设置鉴权、允许访问的 Host 和只读策略。`DBX_WEB_MCP_ALLOWED_HOSTS` 应匹配客户端实际使用的 Host 和端口。stdio 与 CLI 需要指定同一实例的 `DBX_WEB_URL`。

### 接入原有 Compose

请先备份并安排重启窗口。完整示例适合新部署。已有实例请把以下要点合并到自己的 Compose 中，保持原 DBX 数据卷、密钥、网络别名、反向代理、监听方式和鉴权设置。切勿将实验环境覆盖到已有实例。

- 让 DBX 与 companion 共享网络命名空间。示例中 DBX 使用 `network_mode: service:companion`，原本由 DBX 发布的端口及需要的网络应移到 companion。DBX 持续使用原有的容器内端口。
- 两个容器挂载相同的私有目录。DBX 内路径是 `/app/data/plugin-data/io.github.amayakite.proxy-hub`，companion 内路径是 `/hub`。后者的 `DBX_PLUGIN_DATA_DIR` 指向 `/hub`。如修改过 DBX 数据根目录，请相应调整。两个进程需要相同的 UID 或兼容的目录所有权。
- 常驻服务复用插件包中的 Linux 可执行文件，以 `serve` 启动，经 `hub.sock` 接收工作台请求。`ready` 检查版本、内核和所有启用的监听端口。主机和容器无需 TUN 或 NET_ADMIN 权限。
- 先启动 companion，健康检查通过后再启动 DBX。`companion` 标记文件让插件使用 Unix socket，服务异常时停止管理操作，避免错误创建另一个本地引擎。
- 本地模式迁往常驻模式时，请先关闭插件。若需保留设置，妥善迁移自己的 `hub.key` 和 `hub.secrets`，不要在多个实例间并发挂载。升级时同步更新插件和 companion，保留私有目录。
- 已有企业 VPN 网关时，把 companion 加入获准访问该网关的专用网络，在工作台使用网关的服务名和 SOCKS5 端口。容器里的 `127.0.0.1` 只表示当前网络命名空间。无需把 VPN 代理对外发布。

## 从连接开始

- **已有连接**　右键连接名称，点「配置代理…」。第一次使用时，选一个已允许的数据库地址，或填写精确的 `主机:端口`。DBX 传给插件的是连接摘要，插件不会读取原生表单里的主机、密码或代理设置。
- **准备新连接**　在 DBX 的插件快捷栏里点「为新连接配置代理」。默认位置在右上方，可从「插件中心 → 设置 → 全局配置」调整。也可以直接从工作台的「配置连接代理」开始。填入新目标后，点「沿用其他连接或地址的线路」。选一个记住的名称或已配置的地址。若新目标尚未获准，会打开一份独立草稿，按需修改并保存。原有线路及其允许范围保持不变。
- **就地创建**　点「新建线路」，再选「添加已有代理」「新建代理」或「导入链接」。只导入一个新节点时会自动添加到草稿。多个节点请按需选择。保存过的节点独立保留，取消线路编辑不会删除它们。高级设置里可指定监听端口。
- **启用与检查**　选择已停用的线路后，点「启用线路」并核对弹窗列出的所有目标。如果只希望当前目标能用这条路径，请选「复制并调整」。处于监听状态时，页面会显示可复制的 SOCKS5 地址，右上角的「接入指南」也会带入该端口。
- **记住选择**　从右键进入时，可在已允许的目标旁选择「记住此选择」。下次按数据库类型和连接名称精确匹配。它是一个可撤销的提示，不会替你切换 DBX 线路。名称重复时请核对地址，名称改变后可重新记住。移除目标或删除线路会同时清理相关提示。
- **完成接入**　在 DBX 的「隧道/代理」中添加或选中「代理」层，从「隧道档案」中选对应项。若暂时只给当前连接使用，可以选「自定义（仅此连接）」并填写插件显示的 SOCKS5 端点。保留原数据库地址、SSH 与 TLS 设置，按实际网络检查层级顺序，再测试、保存、重连。

当前插件不向 DBX 的原生新建表单插入控件，也不直接保存数据库连接。参见 [DBX 的工作台和连接编辑接口](https://dbxio.com/cn/docs/plugin-development)。

### 从上一版本升级

先备份插件包、常驻二进制、插件私有目录和 Compose。升级时保留同一私有目录中的 `hub.key`、`hub.secrets` 和 `companion`，不要在两个运行实例间共享写权限。插件和常驻二进制使用同一版本。重建常驻服务会短暂中断通过代理建立的会话。回退时一并切回原版插件和二进制，并核对新旧配置。旧版不识别快捷选择，再次写入配置可能丢失这类提示。

## 配置线路

**单项目**　添加节点后点“创建线路”，填项目名。本地端口默认从 17801 分配，可以自定义。允许列表每行写一个精确地址，如 `db.example.org:3306` 或 `[2001:db8::5]:5432`。主机名和 IP 不可互换。不要使用 CIDR 或通配符。

**链式代理**　按 DBX 到目标的顺序选择节点，例如 `SOCKS5 → HTTP CONNECT → 数据库`。用上箭头调整顺序，减号移除一跳。节点间的协议必须相容。HTTP CONNECT 不能为下一跳传送 QUIC。远端域名解析由所选协议和服务端决定，WireGuard 建议使用具体目标 IP。

**接入 DBX**　线路卡片中的“接入 DBX”会显示要填的端口。在「设置 → 隧道维护」新增共享 SOCKS5 代理，填写 `127.0.0.1` 和该端口，用户名密码留空。编辑对应数据库，在其隧道或代理设置引用共享代理。为不同项目创建不同的线路和共享代理。

**连接验证**　“监听中”表示本地进程就绪。“测试目标”不发送数据库登录信息。MySQL 会主动发送协议问候，其他协议可能等待客户端先发数据。卡片耗时是本地 SOCKS 请求到获得应答的时间。完整验证请用 DBX 测试连接，并用低权限账号执行只读常量查询。

## 节点格式

| 类型 | 主要参数与支持范围 |
| --- | --- |
| SOCKS5、HTTP / HTTPS | 可选用户名和密码。为 HTTPS CONNECT 勾选 TLS，必要时填 SNI |
| Hysteria 2 | 密码、SNI、ALPN、可选 Salamander 混淆密码。支持 `hy2://` 和 `hysteria2://` |
| Shadowsocks | 方法和密码，支持常用 `ss://` 格式。SSR 需要外部网关暴露受限的 SOCKS5 入口 |
| VMess、VLESS、Trojan | UUID 或密码、TCP / WS / gRPC、TLS、WS Host、路径或服务名。VMess 使用 alterId 0 |
| TUIC、AnyTLS | TUIC 使用 UUID 和密码，可选拥塞控制。AnyTLS 使用密码 |
| WireGuard | 用户态单跳，私钥、对端公钥、接口 CIDR、可选预共享密钥。手动填写或使用 Clash YAML 单对端配置 |

只支持上表中的常用参数组合。Reality、第三方 SS 插件、端口跳跃、跳过证书校验、完整 Clash 配置执行等不在支持范围。导入后请核对参数，尤其是 TLS、认证和传输方式。内核校验通过以后仍需验证上游可达。

## 订阅

可以在“代理节点 → 批量导入”粘贴离线内容。示例使用虚构地址。

```yaml
proxies:
  - name: Test gateway
    type: socks5
    server: proxy.example.org
    port: 1080
  - name: Test QUIC
    type: hysteria2
    server: quic.example.org
    port: 443
    password: "example-only"
    sni: quic.example.org
    alpn: [h3]
```

“订阅”页支持公网 HTTPS 直链，不跟随重定向。内网站点、自签证书和需要登录跳转的订阅请使用离线导入。仅解析 `proxies` 或节点链接，忽略订阅里的规则、组和脚本。节点按名称和协议匹配，改名或删除已引用节点会导致该次更新被拒绝。更新失败保留上一次有效配置，自动更新失败后至少间隔 15 分钟重试。

## 故障排查与停用

- **找不到内核**　检查进程 PATH、CPU 架构、二进制执行权限和编译特性。Docker 应在 companion 容器内检查。
- **常驻服务离线**　检查共享 socket 挂载、目录所有权和 companion 健康状态。不要删除标记文件强制两个进程同时接管线路。
- **线路恢复中**　检查端口冲突。异常退出后会按退避时间重新启动。配置更改可能断开现有会话。
- **MCP 连接失败**　核对同一个 DBX Web 后端、连接 ID、授权范围和数据库读权限。CLI 用连接显示名。请先用普通 DBX 测试连接验证线路。
- **卸载**　解绑对应的共享代理，停用线路，停止 companion，再卸载插件。保管或按需销毁密钥与加密数据。切勿删除 DBX 主数据卷。
