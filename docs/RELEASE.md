## Proxy Hub 0.2.0

右键 DBX 连接打开「配置代理…」，或从插件快捷栏点「为新连接配置代理」。可以在一页内选择、创建或导入代理，调整多跳顺序，测试线路并复制 SOCKS5 地址。快捷选择按连接名称和数据库类型预选既有目标，支持随时清除。复制线路只保留当前目标。主色、背景、圆角和字体跟随 DBX。

- 首次关联或更换实际代理，仍需在 DBX「隧道/代理」中选择或填写端点，测试后保存并重连。插件不保存 DBX 数据库密码或连接 ID。
- Docker 升级请保留私有配置和密钥，同步升级常驻服务。切换常驻服务会短暂中断代理会话。sing-box 需另行安装。
- 在隔离的 Linux x64 Docker 环境复测了 12 条线路、DBX 登录、HTTP MCP、stdio MCP、CLI 和冷启动恢复。其他平台提供构建候选。
- 以下包未签名，尚未在官方插件市场上架。请按 DBX 后端所在平台选择 `.dbxp`，并核对 `SHA256SUMS`。仅在可信环境中安装开发包。`store-pr.zip` 仅供投稿。

[部署与升级](https://github.com/Amayakite/dbx-proxy-hub/blob/v0.2.0/docs/SETUP.md) · [独立测试](https://github.com/Amayakite/dbx-proxy-hub/blob/v0.2.0/docs/TESTING.md) · [English](https://github.com/Amayakite/dbx-proxy-hub/blob/v0.2.0/docs/EN.md)
