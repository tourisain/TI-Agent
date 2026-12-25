# 贡献指南

感谢你愿意为 TI Agent 做出贡献！在提交 Issue 或 Pull Request 之前，请先阅读本指南。

## 行为准则

参与本项目即表示你同意遵守 [行为准则](CODE_OF_CONDUCT.md)。请保持尊重、建设性的交流方式。

## 获取帮助与报告问题

- 使用问题请先阅读 [README](README.md)、[文档索引](docs/README.md) 与 [功能说明](docs/FEATURES.md)。
- 提交 Issue 前请先搜索已有 Issue，避免重复。
- **Bug 报告**：使用 [Bug 报告模板](.github/ISSUE_TEMPLATE/bug_report.yml)，写清 TI Agent 版本、操作系统、复现步骤与实际/期望行为。附日志或截图前，请移除 token、密码、邮箱正文与他人个人数据。
- **功能请求**：使用 [功能请求模板](.github/ISSUE_TEMPLATE/feature_request.yml)，说明使用场景、期望行为与替代方案，并先阅读 [功能边界](docs/what-we-not-do.md)。
- **安全漏洞**：不要通过公开 Issue 或 PR 报告，请按 [SECURITY.md](SECURITY.md) 私下联系维护者。

## 开发环境

- Windows 10/11 x64（当前正式发布 Windows 安装包；macOS 仍在适配开发阶段）。
- Node.js 版本见 [`.node-version`](.node-version)，pnpm 版本见 [`package.json`](package.json) 的 `packageManager`；兼容范围见 `engines`。
- 内置终端依赖 Git Bash。

```sh
pnpm install
pnpm dev
```

Windows 上可运行 `. ./scripts/use-local-tools.ps1` 启用仓库内固定版本的工具链。

## 本地检查

提交前请在本地运行相关检查：

```sh
pnpm format:check
pnpm lint
pnpm i18n:check
pnpm typecheck
pnpm test
```

或直接运行 `pnpm check`（包含构建与测试）。只改文档时至少确认 Prettier 格式与链接正确。

## 提交规范

- 从 `main` 创建分支，分支名简洁描述主题，例如 `feat/remote-upload`、`fix/streaming-cache`、`docs/architecture`。
- 每个提交聚焦同一主题；提交信息沿用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/) 风格（`feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`）。
- 新增或修改行为时补充对应的回归测试；界面改动请在 PR 中附上截图或录屏。
- 面向用户的显著变更请更新 [CHANGELOG.md](CHANGELOG.md) 中对应版本条目；文档保持简洁，只在需要时更新。
- 提交前格式化改动文件；不要提交 `.env`、个人数据、日志、token 或任何真实凭据。

## 代码约定

- 代码以自解释为原则，尽量少写注释；注释只说明代码表达不了的「为什么」。
- 遵循现有目录结构与分层：渲染层不直接访问数据库、文件系统与凭据，一律通过 preload 暴露的受限 API 与主进程交互。
- 使用 TypeScript；不新增 `.mjs` 文件，不为几行代码引入新依赖。
- 涉及外部命令时优先使用参数数组，避免拼接不可信字符串；涉及路径处理时遵循现有的归一化与越界检查。
- 新增依赖应说明来源与用途；涉及二进制或下载的改动必须校验固定版本与哈希。
- 架构与子系统约定见 [架构文档](docs/ARCHITECTURE.md) 与 [开发文档](docs/DEVELOPMENT.md)。

## Pull Request 流程

1. Fork 仓库并从 `main` 创建分支。
2. 完成改动与测试，在本地跑通相关检查。
3. 按 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md) 填写改动说明、关联 Issue 与检查项。
4. 维护者会进行审查；必要时会请求修改或补充测试。
5. 合并后由维护者按发布流程更新版本与更新日志。

## 许可证

本项目以 [PolyForm Noncommercial License 1.0.0](LICENSE) 许可证发布。你提交的贡献将按同一许可证授权与分发；本项目不要求签署 CLA，但请只提交你拥有合法权利、且许可与本项目兼容的代码。商业用途需另行取得维护者书面授权。复制或修改第三方代码时，必须保留其原有版权与许可证声明并注明改动；来源不明或许可证不兼容的代码不得进入仓库。第三方归属汇总见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
