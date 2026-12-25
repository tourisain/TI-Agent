# 贡献指南

感谢你愿意为 TI Agent 做出贡献！在提交 Issue 或 Pull Request 之前，请先阅读本指南。

## 开始之前

- 先阅读 [README](README.md)、[产品文档](docs/PRODUCT.md)、[开发文档](docs/DEVELOPMENT.md) 与 [功能边界](docs/what-we-not-do.md)，了解项目定位与明确不做的事情。
- 参与本项目即表示你同意遵守 [行为准则](CODE_OF_CONDUCT.md)。
- **安全漏洞不要通过公开 Issue 或 PR 报告**，请按 [SECURITY.md](SECURITY.md) 私下联系开发者。

## 报告问题

- 提交前先搜索已有 Issue，避免重复。
- 使用 Bug 报告 / 功能请求模板，写清 TI Agent 版本、操作系统、复现步骤与实际/期望行为。
- 附上日志或截图前，请移除 token、密码、邮箱正文、他人个人数据等敏感信息。

## 开发环境

- Windows 10/11 x64（当前仅发布 Windows 安装包；macOS 仍在开发中）。
- Node.js 版本见 [`.node-version`](.node-version)，pnpm 版本见 [`package.json`](package.json) 的 `packageManager`。
- 内置终端依赖 Git Bash。

```sh
pnpm install
pnpm dev
```

## 提交改动

1. Fork 仓库并从 `main` 创建分支，分支名简洁描述改动主题。
2. 每次提交聚焦同一个主题，提交信息沿用仓库的 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/) 风格（如 `feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`）。
3. 提交前本地运行相关检查：

   ```sh
   pnpm format:check
   pnpm lint
   pnpm i18n:check
   pnpm typecheck
   pnpm test
   ```

   或直接运行 `pnpm check`（包含构建）。只改文档时至少确认 Markdown 链接与格式正确。

4. 新增或修改行为时补充对应的回归测试；界面改动请在 PR 中附上截图或录屏。
5. 面向用户的显著变更请更新 [CHANGELOG.md](CHANGELOG.md) 中对应版本条目；文档只在需要时更新，保持简洁。

## 代码约定

- 代码以自解释为原则，尽量少写注释；注释只说明代码表达不了的「为什么」。
- 遵循现有目录结构与分层：渲染层不直接访问数据库、文件系统与凭据，一律通过 preload 暴露的受限 API 与主进程交互。
- 使用 TypeScript，不新增 `.mjs` 文件；不为几行代码引入新依赖。
- 不提交 `.env`、个人数据、日志、token 或真实凭据。

## 许可证

本项目以 [GPL-3.0-or-later](LICENSE) 许可证开源。你提交的贡献将按同一许可证授权与分发；请只提交你拥有合法权利、且许可与本项目兼容的代码。复制或修改第三方代码时，必须保留其原有版权与许可证声明并注明改动；来源不明或许可证不兼容的代码不得进入仓库。
