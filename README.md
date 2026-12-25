# TI Agent

<div align="center">

![TI Agent](docs/images/banner.png)

**面向大学生的本地优先桌面 AI Agent 与学习工作台**

[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-2F6FEB?style=flat-square)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0078D4?style=flat-square&logo=windows&logoColor=white)](#下载安装)
[![Website](https://img.shields.io/badge/Website-tiagent.net-1F2328?style=flat-square&logo=googlechrome&logoColor=white)](https://tiagent.net)
[![Issues](https://img.shields.io/github/issues/tourisain/TI-Agent?style=flat-square)](https://github.com/tourisain/TI-Agent/issues)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square)](CONTRIBUTING.md)

**简体中文** | [English](README_EN.md)

_The world keeps changing. TI Agent stays with you._

</div>

---

> [!IMPORTANT]
> 下载、安装或使用 TI Agent，即视为你已阅读并同意本项目的[使用条款](docs/terms.md)与[隐私条款](docs/privacy.md)。
> 如果你不同意其中部分内容，可以跳过对应服务的配置、不提供该项凭据，从而仅使用其余功能；如果你不同意全部条款，请停止使用并卸载本软件。
>
> Demo 演示与下载见 [TI Agent 官网](https://tiagent.net)。

TI Agent 是一款本地优先的桌面 Agent 工作台。

TI Agent 的内核基于 Pi 构建，所有能力都在本机运行。凭据经系统钥匙串加密后保存在本机，其余数据保存在本地，不上传服务器。

![功能概览](docs/images/features.png)

## 功能概览

**所有侧栏功能入口可在 “设置 > 通用 > 导航入口” 中隐藏。**

### 本机信息管理

- **课表日历**：粘贴课表文本或选择一张课表截图即可自动生成课表（接了模型走模型识别，否则本机规则解析）；月视图支持“滑拽式”创建事件，支持和 TODO 双向互通
- **全局搜索**：搜索内容跨项目、会话、笔记和设置
- **TODO**：支持待办完成状态提醒，支持写入课表日历；可以在月历图和列表两种视图中切换

### Agent 功能

TI Agent 基于 Pi 构建，可以作为一款通用 agent 产品使用，并且 TI Agent 在 Coding 领域进行了特别加强。

TI Agent 支持导入第三方 skills 和接入 MCPs，通过**内置的课程相关 skills** 可以快速获取到你的课程信息数据，比如查询课表、读取课程资料等，详情可以直接阅读应用内的内置 skills。

TI Agent 提供自定义的 `web_search` 工具接入（如 DeepSeek、Brave、Google，默认关闭，需自备 API KEY），还提供免费的 `web_fetch` 工具（默认开启，只允许访问公网的 80/443 端口，内网与环回地址会被拒绝）。

模型服务也可以直接连**本机上的推理服务**（llama.cpp 的 llama-server、Ollama、vLLM、LM Studio）：API 地址填成 `127.0.0.1` 即可，不用 API Key —— 用自己的显卡跑模型，调用费归零、数据不出本机。

多配了几家模型服务时，可以设定**路由策略**（手动 / 本地优先 / 云端优先）：没有手动选定模型的会话按策略挑服务，端点不通时自动换下一家并弹窗说明换给了谁。手动选定了模型的会话不会被换走。

语音输入也能留在本机：设置 › 通用 › 语音 里填一个**转写服务地址**（whisper.cpp 的 whisper-server，或任何 OpenAI 兼容的转写服务），录音就由你自己的机器转写，不发给聊天用的那家服务商。

代码检索也能多一路：设置 › 模型供应商 里填一个带 embedding 模型的本机推理服务地址，检索就会按意思一起找 —— 文件名对不上但说的是同一件事也找得着。

TI Agent 也能反过来当别人的工具：设置 › MCP Server 里打开「对外提供本机 MCP 服务」，本机的 MCP 客户端（别的 Agent）就能把 TI Agent 当工具调 —— 跑一轮对话、按符号检索代码。服务只监听本机、请求要带令牌，默认关闭。

不联网也能用：设置 › 通用 里打开「离线模式」，Agent 就只用你本机的推理服务，联网搜索、抓网页、内置浏览器的自动操作与更新检查一概不做。

占了这台机器多少也看得见：设置 › 通用 › 本机资源 列出内存、应用数据目录与工作目录的占用；更新前的备份只留最近三份，代码检索缓存有份数与字节两道闸，不会一直涨。

评测集也能从自己的提交历史生成：`pnpm eval:history` 挑出「base 上跑不过、提交后跑得过」的提交当任务，`pnpm eval:history:run` 在真仓库的工作树上让 Agent 做一遍再判分。

长会话更省：读一次就过时的旧工具结果（文件内容、搜索输出、测试日志、截图）攒够后换成一行占位，不再每轮重发；占位里写清怎么找回，会话记录本身不动。

装的第三方技能与 MCP 服务器会先过一遍安全扫描：藏指令、下载后直接执行、读本机密钥外发的直接拦下不加载，被拦的原因在设置里写明。

命令与文件工具的边界更硬：浏览器登录数据、Windows 凭据库与 TI Agent 自己的模型密钥属于「永不触碰」清单，任何权限档位都读不到（不受限档除外）；命令里不带协议的网络目标（`ping 169.254.169.254` 之类）同样按公网地址判定。

长会话的花费也能压下来：设置 › 模型供应商 里打开「提示词缓存」，端点认 Anthropic 风格 `cache_control` 时，请求会带缓存断点，提示词前缀命中后按约十分之一的价计费。默认关着 —— 不认这个字段的端点会直接报错。

此外 TI Agent 还兼容大部分 Pi Packages 生态。可以安装 Pi 社区的 package（扩展、skills、提示模板），来源支持 npm、git 与本地目录；扩展与 TI Agent 同权限运行，安装前请确认来源可信。

TI Agent 的 **remote project** 可以把远端服务器目录登记为项目：通过 SSH 建立连接后，TI Agent 上传 helper runtime 维持本机与服务器之间的稳定通道，Agent 的读写与命令直接在服务器上执行，远端目录变化实时同步到文件树。远端文件可在应用内预览与下载。

### 工作台功能

- **Markdown 笔记编辑**：支持对 `.md` 文件即时渲染编辑，支持数学公式与 mermaid 流程图
- **文件编辑**：任意文本文件都能打开编辑（包括 `.env`、`Makefile`、无后缀日志），按内容而不是扩展名识别；1 MB 以上只读预览
- **内置终端**：用户可以直接在应用打开内置终端（Git Bash），如果是 remote project 则默认为 ssh，默认继承项目目录作为启动路径

## 架构

![架构图](docs/images/architecture.svg)

- **本机分层**：渲染层（React）只通过 preload 暴露的有限 API 与主进程通信；主进程负责文件、SQLite、模型供应商、工具执行、远程项目与更新。
- **数据留在本机**：数据库、会话 JSONL、工作区文件与经系统钥匙串加密的凭据都保存在用户设备上。
- **显式外部边界**：模型服务、搜索服务、校园服务、SSH 主机与更新/通知服务（tiagent.net）仅在对应功能启用时访问；应用不含使用统计与崩溃上报。

## 技术栈

![Electron](https://img.shields.io/badge/Electron-v44-47848F?style=for-the-badge&logo=electron&logoColor=white&labelColor=1F2328)
![React](https://img.shields.io/badge/React-v19-087EA4?style=for-the-badge&logo=react&logoColor=white&labelColor=1F2328)
![TypeScript](https://img.shields.io/badge/TypeScript-v7-3178C6?style=for-the-badge&logo=typescript&logoColor=white&labelColor=1F2328)
![Vite](https://img.shields.io/badge/Vite-v8-646CFF?style=for-the-badge&logo=vite&logoColor=white&labelColor=1F2328)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white&labelColor=1F2328)
![Pi](https://img.shields.io/badge/Pi-v1.1-1E293B?style=for-the-badge&logoColor=white&labelColor=1F2328)
![Go](https://img.shields.io/badge/Go-v1.22-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=1F2328)

## 下载安装

从 [TI Agent 官网](https://tiagent.net) 下载 Windows 安装包。TI Agent 支持应用内更新。当前安装包未做代码签名，Windows SmartScreen 可能提示，请选择「更多信息 → 仍要运行」并确认只从官网下载。

## 本地开发

推荐使用 [`.node-version`](.node-version) 指定的 Node.js 与 [`package.json`](package.json) 的 `packageManager` 指定的 pnpm，兼容范围见 `engines`（本机可用 `. ./scripts/use-local-tools.ps1` 启用仓库内固定版本）：

```sh
pnpm install
pnpm dev
```

| 命令                | 用途                                                  |
| ------------------- | ----------------------------------------------------- |
| `pnpm dev`          | 启动开发服务器和窗口，监听主进程/preload 变更         |
| `pnpm build`        | 类型检查与 main/preload/renderer 三入口生产构建       |
| `pnpm test`         | Vitest 单元测试                                       |
| `pnpm check`        | 格式、lint、i18n、构建与测试的完整本地检查            |
| `pnpm smoke`        | Electron 内 SQLite、React 渲染与 preload 隔离冒烟检查 |
| `pnpm package:dist` | 生成 Windows 安装包                                   |

环境搭建细节、冒烟测试与代码组织约定见 [开发文档](docs/DEVELOPMENT.md)；版本与发布流程同样在其中。

## 项目结构

| 路径                         | 说明                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| `src/main/`                  | Electron 主进程：Agent 内核接线、模型供应商、工具与权限、数据库、工作区、远程项目、更新与通知 |
| `src/preload/`               | 预加载脚本：向渲染层暴露受限的 IPC API                                                        |
| `src/renderer/`              | React 19 渲染层界面                                                                           |
| `src/shared/`                | 主进程与渲染层共享的类型、工具与多语言文本                                                    |
| `helper/`                    | 远程项目 helper runtime（Go）                                                                 |
| `vendor/`                    | 随包分发的第三方组件及其许可文本                                                              |
| `scripts/`                   | 开发、构建、打包与发布脚本                                                                    |
| `assets/`、`build/`、`docs/` | 图标与字体、安装器资源、文档与介绍图                                                          |
| `sandbox-launcher/`、`eval/` | 沙箱启动器与评测相关代码                                                                      |

## 贡献

欢迎提交 Issue 与 Pull Request。参与贡献前请阅读：

- [贡献指南](CONTRIBUTING.md)：开发环境、提交规范与 PR 检查项
- [行为准则](CODE_OF_CONDUCT.md)：社区交流的基本约定
- [安全策略](SECURITY.md)：漏洞请走私密渠道，不要提交公开 Issue

## 安全

如果你发现安全问题，请勿在公开 Issue、讨论区或 Pull Request 中披露细节。请通过 [GitHub Security Advisories](https://github.com/tourisain/TI-Agent/security/advisories/new) 或邮件 `tourisain@163.com` 私下联系开发者，详见 [SECURITY.md](SECURITY.md)。

## 文档

| 文档                                         | 内容                               | 读者           |
| -------------------------------------------- | ---------------------------------- | -------------- |
| [产品文档](docs/PRODUCT.md)                  | 定位、功能地图、权限模型、路线图   | 使用者、贡献者 |
| [开发文档](docs/DEVELOPMENT.md)              | 架构、各子系统约定、构建与发布流程 | 贡献者（先读） |
| [使用条款](docs/terms.md)                    | 软件性质、责任划分与免责范围       | 使用者         |
| [隐私条款](docs/privacy.md)                  | 数据存放位置与联网去向             | 使用者         |
| [更新日志](CHANGELOG.md)                     | 按版本分节的变更记录               | 开发者         |
| [功能边界](docs/what-we-not-do.md)           | 明确不做与需先讨论的功能           | 开发者         |
| [更新发布](docs/update-publish.md)           | 更新产物、上传顺序与自测步骤       | 开发者         |
| [AI 助手提示词](docs/ai-assistant-prompt.md) | 官网 AI 助手的系统提示词           | 开发者         |
| [安全策略](SECURITY.md)                      | 漏洞报告渠道、支持范围与安全边界   | 使用者、贡献者 |
| [贡献指南](CONTRIBUTING.md)                  | 参与开发与提交 PR 的方式           | 贡献者         |
| [行为准则](CODE_OF_CONDUCT.md)               | 社区行为规范                       | 所有参与者     |

## 开发者

| 角色   | 联系方式          |
| ------ | ----------------- |
| 开发者 | tourisain@163.com |

## 许可

本软件以 [GPL-3.0-or-later](LICENSE) 许可证开源，Copyright (C) 2026 tourisain。你可以依该许可证使用、研究、修改与分发本软件；分发本软件或其衍生作品时，须遵守该许可证关于保留版权与许可声明、提供对应源码及相同许可的要求。完整条款见 [LICENSE](LICENSE)。

随包分发的第三方组件（OpenSSH、ripgrep、fd、KaTeX、Apache ECharts、Monaco Editor、PDF.js 等）各自遵循其原有开源协议，许可文本随分发一并提供。

## 致谢

- [Pi Coding Agent](https://github.com/badlogic/pi-mono)（`@earendil-works/pi-*`）：TI Agent 的 Agent 内核
- [Dela](https://github.com/Chang-Yo/Dela)（ChangYo，GPL-3.0）：TI Agent 的早期开源基础
- 所有随包分发的开源组件及其作者、以及参与贡献的社区成员
