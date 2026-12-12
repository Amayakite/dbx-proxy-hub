# 提交到 DBX 官方插件市场

以 [DBX Store 贡献指南](https://github.com/t8y2/dbx-store/blob/main/CONTRIBUTING.md) 和[官方 PR 模板](https://github.com/t8y2/dbx-store/blob/main/.github/pull_request_template.md)为准。首次发布通过一个 PR 完成。插件源码留在本仓库。商店维护者审核、签名、发布资产并合并后，官方目录才会出现该版本。

## 直接使用已发布候选

1. 打开 [v0.2.0 预发布](https://github.com/Amayakite/dbx-proxy-hub/releases/tag/v0.2.0)，核对 tag、五个未签名 `.dbxp` 的 SHA-256 和大小。下载 `store-pr.zip` 和 `SHA256SUMS`，验证压缩包。
2. [Fork t8y2/dbx-store](https://github.com/t8y2/dbx-store/fork)，基于最新 `main` 新建分支。把压缩包内两个文件放到仓库根目录对应的路径。
   - `publishers/amayakite.json` 首次登记发布者，状态为 `unverified`。如果市场已有这个发布者，先核实归属，更新版本无需重复提交。
   - `candidates/io.github.amayakite.proxy-hub.json` 描述本次未签名候选。不要修改校验值来适配不同的构建。
3. 在商店仓库运行 `node scripts/validate.mjs --plan-candidates`。检查输出中自己的插件 ID 和发布版本。确认变更仅含上述两个文件。
4. 向 `t8y2/dbx-store:main` 提交 PR，使用[已准备好的 PR 正文](STORE_PR.md)，逐项核对确认框。允许维护者更新 PR 分支以便完成签名。无需单独开投稿 Issue。
5. 提交后若出现 `open candidate(s) awaiting DBX Store signing`，表示正在等待签名。其他校验失败仍需处理。维护者审核并执行受保护的 **Sign plugin PR candidates** 工作流。它校验字节、签名并更新同一 PR 上的正式清单和索引。等待最终合并。

### 使用 GitHub CLI 准备分支

以下指令只创建本地候选分支。在已完成 Fork 后执行。将 `YOUR_GITHUB_LOGIN` 替换成 Fork 所属用户名。

```sh
gh repo clone YOUR_GITHUB_LOGIN/dbx-store
cd dbx-store
git switch -c submit/proxy-hub-0.2.0
gh release download v0.2.0 -R Amayakite/dbx-proxy-hub -p store-pr.zip -p SHA256SUMS -D ..
(cd .. && grep '  store-pr.zip$' SHA256SUMS | shasum -a 256 -c -)
unzip -n ../store-pr.zip
node scripts/validate.mjs --plan-candidates
git add publishers/amayakite.json candidates/io.github.amayakite.proxy-hub.json
git diff --cached --stat
```

确认无误后提交和推送分支，在 GitHub 的 Compare 页面创建 PR。不要把插件源码、二进制、私钥、Token、`plugins/*.json` 或 `catalog/index.json` 加进投稿分支。

## 为下一个版本重新生成

先统一更新 `manifest.json`、`backend/model.go`、`package.json` 和锁文件中的版本号，修改发布说明与 PR 正文。构建测试通过后运行 `npm run package && npm run store`。脚本会验证五个平台的身份、版本、文件清单、哈希、大小以及未签名状态，再生成 `dist/release-candidates.json`、`dist/SHA256SUMS` 和 `dist/store-pr.zip`。使用新的不可变 tag 和独立发布资产，勿覆盖已提交审核的版本。首次之后通常只需提交候选文件。
