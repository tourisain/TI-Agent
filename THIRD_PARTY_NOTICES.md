# 第三方声明

TI Agent 以 [GNU General Public License v3.0 or later](LICENSE)（GPL-3.0-or-later）开源，Copyright (C) 2026 tourisain。

## 上游项目

- **Dela** — <https://github.com/Chang-Yo/Dela>，GPL-3.0-or-later。TI Agent 早期版本基于该项目的代码，版权归其原作者所有。
- **Pi Coding Agent** — `@earendil-works/pi-agent-core`、`pi-ai`、`pi-coding-agent`、`pi-mcp`，MIT License。作为 Agent 运行时依赖使用。

## 随包分发的第三方组件

应用随包分发以下组件，各组件的许可文本保存在仓库的 `vendor/` 目录或对应组件目录中：

- OpenSSH 客户端（`vendor/openssh/`）
- 命令行工具与运行时（`vendor/bin/`）
- dsh-see-now（Apache-2.0，改动说明见 `vendor/dsh-see-now/`）
- SheetJS xlsx（`vendor/xlsx/`）
- 其他通过 npm 安装的依赖（见 `package.json` 与 `pnpm-lock.yaml`；构建产物中保留各包的许可文件）

## 其他开源组件

KaTeX、Apache ECharts、Monaco Editor、PDF.js、ripgrep、fd 等组件分别遵循其原有开源许可，完整文本随应用与仓库分发。

若认为本文件遗漏了某项归属或许可信息，请通过 Issue 或邮件联系维护者补充。
