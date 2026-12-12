# 用临时数据库验证 Proxy Hub

测试目录、数据库、数据库用户、代理节点、TLS 证书、连接 ID 和 MCP Token 均由脚本新建。请使用独立工作目录。无需现有 DBX 地址、凭据、项目数据、订阅地址或外部 VPN。

## 一次运行

在使用 Linux x64 或 arm64 的 Docker 主机上准备 Git、GitHub CLI、Python 3.9+、OpenSSL 和带 `--wait` 的 Docker Compose。MCP 和 CLI 使用官方 glibc 平台包。

```sh
git clone --branch v0.2.0 https://github.com/Amayakite/dbx-proxy-hub.git proxy-hub-lab
cd proxy-hub-lab
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) exit 1 ;;
esac
pkg="io.github.amayakite.proxy-hub-0.2.0-linux-$arch.dbxp"
gh release download v0.2.0 -p "$pkg" -p SHA256SUMS
hash=$(awk -v file="$pkg" '$2 == file {print $1}' SHA256SUMS)
python3 scripts/lab.py up "$pkg" --sha256 "$hash"
```

默认只绑定 `127.0.0.1:18424`。若端口占用，可在初次启动时追加 `--port 18425`。支持通过 `DBX_IMAGE` 和 `MARIADB_IMAGE` 环境变量指定兼容的镜像，也可在启动后写入 `runtime/compose.env` 以便复用。离线时先创建权限为 0700 的 `runtime/`，按原始文件名放入核验过的 sing-box、DBX MCP 和 DBX CLI 压缩包。校验值和下载路径在 [prepare.py](../scripts/prepare.py)。

**预期结果**　脚本打印直连被拒绝、未列入线路的目标被拒绝、12 条 DBX 登录成功、两组 MCP 结果和 12 次 CLI 查询成功。最后显示 `Headless MCP checks passed`。任何断言失败都会返回非零退出码。启动成功后实验室保持运行，直到手动关闭。

### 交互体验

如果这台 Docker 主机已安装 Chrome、Node.js 22+ 和项目依赖，可以在实验室运行时执行 `npm run test:lab-web`。脚本使用实验室的回环端口与临时账号，在独立中文浏览器中检查右键入口、相同主机的多条线路、双跳重排、接入指南、新连接快捷入口和明暗主题切换。适用于 DBX Web v0.6.79-beta.20261209.1 的界面。没有 Chrome 时按以下步骤手动测试。

1. 打开 `http://127.0.0.1:18424`。远程主机需要将自己的本地端口转发到服务器的 `127.0.0.1:18424`。只在受信任的终端查看 `runtime/login.env` 内的 `DBX_PASSWORD`，请勿分享整个文件。
2. 右键 **Fixture HY2**，点 **配置代理…**。工作台应预选对应地址和 `HY2` 线路。点 **测试线路**，应收到 MySQL 握手。换成 **Fixture CHAIN**，确认显示两个按顺序排列的节点。在「复制并调整」里试着重新排序后取消，检查原线路未变。
3. 点击 DBX 插件快捷栏的 **为新连接配置代理**，填写 `sales.example.test:3306`，点 **沿用其他连接或地址的线路**，选择 **Fixture CHAIN**。预期出现双跳草稿，目标仍是新填的地址。可以添加已有节点或直接新建代理。切换 DBX 明暗主题，草稿应保留。取消编辑即可退出。
4. 在 DBX 打开 `Fixture HY2` 和 `Fixture CHAIN`，执行 `SELECT 726400 + 13 AS route_probe`。应显示 `726413`。`CHAIN` 会经过两台独立的 SOCKS5 代理。第一台只能连接第二台代理。
5. 可以在另一个临时线路里练习调换顺序、输入重复端口、切换节点或停用。复测脚本要求保留原始的 12 条线路，记得删除练习线路并恢复改动。
6. 关闭测试工作台后运行以下命令。请在运行命令期间让工作台保持关闭。

```sh
python3 scripts/lab.py check
python3 scripts/lab.py restart
```

`check` 检查目标并关闭实验室插件进程，随后通过 MCP 和 CLI 查询。`restart` 停止并重新启动 DBX 和常驻服务，在没有先调用插件的情况下验证相同查询。

### 关闭与恢复

```sh
python3 scripts/lab.py down
python3 scripts/lab.py resume
```

`down` 仅移除该随机 Compose 项目的容器、网络和临时卷。MariaDB 数据位于 tmpfs，停止时消失。`runtime/` 中保留本次实验的 DBX 实例、密钥、假凭据和插件配置。`resume` 重新生成临时证书，启动空数据库并完整复测。测试证书有效期为 7 天，过期后执行一次 `down` 和 `resume`。不再需要时执行 `down`，随后可销毁专用测试目录。

## 实际覆盖

Linux x64 的验证环境使用 DBX Web 自报版本 0.4.150、官方 MCP 和 CLI 0.4.151、sing-box 1.14.4 及 MariaDB 11.4。其他宿主版本的内部 Web 路由可能变化。测试脚本对这些路由的依赖不属于插件运行时。

| 线路名 | 上游 | 校验方式 |
| --- | --- | --- |
| SOCKS、HTTP、HTTPS | SOCKS5 用户名密码、HTTP CONNECT、HTTPS CONNECT | Web 登录、HTTP MCP、stdio MCP、CLI |
| HY2、TUIC | 带测试证书的 QUIC 代理 | 同上 |
| SS、VMess、VLESS、Trojan、AnyTLS | 独立协议入口 | 同上 |
| WG | 用户态 WireGuard 测试对端 | 同上 |
| CHAIN | 第一台 SOCKS5 → 第二台 SOCKS5 | 同上 |

数据库只加入内部网络。网关是唯一同时接入两个网络的服务。所有测试使用对空库仅有 SELECT 权限的 reader 账号。MCP 脚本分别完成初始化、工具发现、`dbx_query` 调用，并要求结果包含 SQL 文本中没有的计算值。CLI 使用连接显示名，MCP 使用实验室生成的 ID。脚本会校验 Web 容器所属项目和连接集合。

## 开发者检查

```sh
npm ci --ignore-scripts
npm test
npm run test:ui
npm run test:connection
(cd backend && go vet ./... && go test -race ./...)
npm run package
npm run store
```

v0.2.0 发布构建使用 Go 1.26.12，关闭 CGO，并保留仓库中指向 DBX 官方 Go SDK 的相对模块路径。复现发布物时请核对工具链补丁版本，直接比较下载文件的 SHA-256。

使用 Chrome 和 PATH 中的 sing-box 运行 `test:connection`，可验证连接摘要、名称匹配、快捷选择、草稿、实时主题、导入、顺序、精确目标和回环握手。开发宿主没有完整侧边栏，因此使用虚构摘要。另可使用支持直接运行 TypeScript 的 Node.js，将 `DBX_SOURCE_DIR` 设为 DBX 源码根目录，验证上游菜单处理函数。

安装 Chrome 后，`test:ui` 会启动 DBX 官方开发宿主，使用全新临时数据目录测试真实工作台。PATH 中有 sing-box 时还会启用真实监听检查。Go 测试覆盖导入、订阅刷新冲突、配置加密与篡改、目标限制、内核检查、端口冲突回滚及异常恢复。开发测试只用虚构参数。尚未验证所有操作系统上的真实 DBX 桌面安装或每一组协议参数。
