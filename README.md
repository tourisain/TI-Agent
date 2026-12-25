# TI Agent

<div align="center">

![TI Agent banner](docs/images/banner.png)

**本地优先的桌面 AI Agent 与工作台**

[![CI](https://github.com/tourisain/TI-Agent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tourisain/TI-Agent/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/tourisain/TI-Agent?style=flat-square)](https://github.com/tourisain/TI-Agent/releases)
[![License](https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-3b82f6?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D4?style=flat-square&logo=windows&logoColor=white)](#下载安装)
[![Website](https://img.shields.io/badge/website-tiagent.net-38bdf8?style=flat-square)](https://tiagent.net)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-22c55e?style=flat-square)](CONTRIBUTING.md)

**简体中文** | [English](README_EN.md)

</div>

## 简介

TI Agent 是一款本地优先的桌面 AI Agent 与工作台，面向学习、编程与日常知识工作。它将对话、代码编辑、终端、文件与学习任务收进同一个桌面应用，所有数据与凭据默认保存在本机。

- **本地优先**：SQLite、会话记录、工作区文件与加密凭据都在本机；无账号系统、无远程数据库、无使用统计。
- **模型自由**：接入任意 OpenAI 兼容服务，或直连 Ollama、llama.cpp、vLLM、LM Studio 等本机推理服务。
- **编程与扩展**：基于 Pi Agent 运行时，内置规划、子代理、检查点、代码检索、Skills、MCP 与 Pi Packages 支持。
- **源码可用**：以 PolyForm Noncommercial 1.0.0 许可证发布，允许非商业用途；商业用途需另行取得授权。

> [!NOTE]
> 下载、安装或使用 TI Agent，即表示你已阅读并同意[使用条款](docs/terms.md)与[隐私条款](docs/privacy.md)。官方下载与更新见 [tiagent.net](https://tiagent.net)。

## 目录

- [简介](#简介)
- [功能特性](#功能特性)
- [界面预览](#界面预览)
- [架构](#架构)
- [技术栈](#技术栈)
- [快速开始](#快速开始)
- [项目结构](#项目结构)
- [文档](#文档)
- [贡献](#贡献)
- [安全](#安全)
- [许可证](#许可证)

## 功能特性

![功能概览](docs/images/features.png)

- **Agent 核心**：Pi Coding Agent 运行时，支持规划、子代理、检查点、项目记忆、代码检索与语义召回；上下文预算 256K / 512K。
- **模型接入**：多提供商配置、手动 / 本地优先 / 云端优先路由、端点故障自动切换、离线模式、思考档位与提示词缓存。
- **扩展生态**：内置 Skills、第三方 Skills、MCP 客户端与本机 MCP 服务、Pi Packages，以及加载前的安全扫描。
- **工作台**：标签页与分屏、Markdown 笔记、任意文本文件编辑、多格式预览、内置终端（Git Bash / SSH）。
- **远程项目**：通过 SSH 登记远端目录，helper runtime 维持稳定通道，读写、命令执行与目录变化实时同步。
- **学习与效率**：课表日历导入、TODO、全局搜索、定时任务、通知中心与 Obsidian 库。
- **多模态输入**：语音输入与本机转写、区域截图标注、实时看屏、内置浏览器，以及从其他 Agent 迁移配置。
- **本地优先与安全**：系统钥匙串加密凭据、四档执行权限、执行审计与回滚、网络边界与永不触碰清单。

完整能力与设置入口见 [功能说明](docs/FEATURES.md)。

## 界面预览

![工作台界面示意](docs/images/workbench.png)

> 界面示意图，实际界面以最新版本为准。

## 架构

![架构图](docs/images/architecture.svg)

- **本机分层**：React 渲染层只通过 preload 暴露的受限 API 与主进程通信；主进程负责 Agent 运行时、工具执行、数据库、工作区与远程项目。
- **数据留在本机**：SQLite、会话 JSONL、工作区文件与经系统钥匙串加密的凭据保存在用户设备上。
- **显式外部边界**：模型服务、网络能力、SSH 主机与更新/通知服务仅在用户使用对应功能时访问；应用无遥测。

详见 [架构文档](docs/ARCHITECTURE.md)。

## 技术栈

![Electron](https://img.shields.io/badge/Electron-v44-47848F?style=for-the-badge&logo=electron&logoColor=white&labelColor=1F2328)
![React](https://img.shields.io/badge/React-v19-087EA4?style=for-the-badge&logo=react&logoColor=white&labelColor=1F2328)
![TypeScript](https://img.shields.io/badge/TypeScript-v7-3178C6?style=for-the-badge&logo=typescript&logoColor=white&labelColor=1F2328)
![Vite](https://img.shields.io/badge/Vite-v8-646CFF?style=for-the-badge&logo=vite&logoColor=white&labelColor=1F2328)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white&labelColor=1F2328)
![Pi](https://img.shields.io/badge/Pi-v1.10-1E293B?style=for-the-badge&logoColor=white&labelColor=1F2328)
![Go](https://img.shields.io/badge/Go-v1.22-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=1F2328)

## 快速开始

### 下载安装

从 [TI Agent 官网](https://tiagent.net) 下载 Windows 安装包，支持应用内更新。当前安装包未做代码签名，Windows SmartScreen 可能提示，请选择「更多信息 → 仍要运行」，并确认只从官网下载。

### 从源码运行

需要 Windows 10/11 x64、Git Bash，以及 [`.node-version`](.node-version) 指定的 Node.js 与 [`package.json`](package.json) `packageManager` 指定的 pnpm（Windows 上可运行 `. ./scripts/use-local-tools.ps1` 启用仓库内固定版本）：

```sh
pnpm install
pnpm dev
```

| 命令                | 用途                                             |
| ------------------- | ------------------------------------------------ |
| `pnpm dev`          | 启动开发服务器和窗口，监听主进程/preload 变更    |
| `pnpm build`        | 类型检查并构建 main/preload/worker/renderer 入口 |
| `pnpm test`         | Vitest 单元测试                                  |
| `pnpm check`        | 格式、lint、i18n、构建与测试的完整本地检查       |
| `pnpm smoke`        | Electron 内 SQLite、渲染与 preload 隔离冒烟检查  |
| `pnpm package:dist` | 生成 Windows 安装包                              |

环境搭建细节、代码组织约定与发布流程见 [开发文档](docs/DEVELOPMENT.md)。

## 项目结构

| 路径                         | 说明                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| `src/main/`                  | Electron 主进程：Agent 运行时、模型供应商、工具与权限、数据库、工作区、远程项目、更新与通知 |
| `src/preload/`               | 预加载脚本：向渲染层暴露受限的 IPC API                                                      |
| `src/renderer/`              | React 19 渲染层界面                                                                         |
| `src/shared/`                | 主进程与渲染层共享的类型、工具与多语言文本                                                  |
| `helper/`                    | 远程项目 helper runtime（Go）                                                               |
| `vendor/`                    | 随包分发的第三方组件及其许可文本                                                            |
| `scripts/`                   | 开发、构建、打包与发布脚本                                                                  |
| `assets/`、`build/`、`docs/` | 图标与字体、安装器资源、文档与介绍图                                                        |
| `sandbox-launcher/`、`eval/` | 沙箱启动器与评测相关代码                                                                    |

## 文档

完整文档索引见 [docs/README.md](docs/README.md)。

| 文档                                                         | 内容                                 |
| ------------------------------------------------------------ | ------------------------------------ |
| [产品文档](docs/PRODUCT.md)                                  | 定位、功能地图、权限模型与路线图     |
| [功能说明](docs/FEATURES.md)                                 | 完整功能清单与设置入口               |
| [架构文档](docs/ARCHITECTURE.md)                             | 进程分层、Agent 运行时与数据边界     |
| [开发文档](docs/DEVELOPMENT.md)                              | 开发约定、子系统说明、构建与发布流程 |
| [使用条款](docs/terms.md) · [隐私条款](docs/privacy.md)      | 使用责任与数据处理说明               |
| [更新日志](CHANGELOG.md)                                     | 按版本分节的变更记录                 |
| [更新发布](docs/update-publish.md)                           | 更新产物、上传顺序与自测步骤         |
| [功能边界](docs/what-we-not-do.md)                           | 明确不做与需先讨论的功能             |
| [贡献指南](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) | 参与贡献与社区规范                   |
| [安全策略](SECURITY.md) · [支持说明](SUPPORT.md)             | 漏洞报告与获取帮助                   |
| [第三方声明](THIRD_PARTY_NOTICES.md)                         | 上游项目、随包组件与许可说明         |

## 贡献

欢迎提交 Issue 与 Pull Request。参与前请阅读 [贡献指南](CONTRIBUTING.md) 与 [行为准则](CODE_OF_CONDUCT.md)，并先搜索已有 Issue。安全漏洞请勿公开提交，按 [SECURITY.md](SECURITY.md) 私下报告。

## 安全

如果你发现安全问题，请勿在公开 Issue、讨论区或 Pull Request 中披露细节。请通过 [GitHub Security Advisories](https://github.com/tourisain/TI-Agent/security/advisories/new) 或邮件 `tourisain@163.com` 私下联系维护者，详见 [SECURITY.md](SECURITY.md)。

## 许可证

本软件以 [PolyForm Noncommercial License 1.0.0](LICENSE) 发布，Copyright (C) 2026 tourisain。

- 个人学习、研究、实验以及教育机构、非营利组织等非商业用途，可在许可证范围内使用、修改与分发本软件。
- 分发本软件或修改版本时，须随附许可证条款及 Required Notice 声明。
- 任何商业用途均不在许可范围内，需另行取得开发者的书面授权（联系 `tourisain@163.com`）。

随包分发的第三方组件与早期上游归属见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 致谢

- [Pi Coding Agent](https://github.com/badlogic/pi-mono)（`@earendil-works/pi-*`，MIT）：Agent 运行时内核。
- 所有随包分发的开源组件、依赖项目及其作者，以及参与贡献的社区成员。完整归属与许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
