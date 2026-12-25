# 架构

![TI Agent 架构图](images/architecture.svg)

TI Agent 是一款本地优先的桌面应用：界面、Agent 运行时、工具执行与数据存储都在用户设备上；外部网络请求只在用户使用对应能力时发生。

## 进程与分层

| 层          | 位置            | 职责                                                                                 |
| ----------- | --------------- | ------------------------------------------------------------------------------------ |
| 渲染层      | `src/renderer/` | React 19 + Vite + Tailwind CSS 界面；不直接访问数据库、文件系统或凭据                |
| 预加载桥    | `src/preload/`  | 开启 `contextIsolation` 与 `sandbox`，向渲染层暴露白名单 IPC API                     |
| 主进程      | `src/main/`     | 窗口管理、Agent 运行时、模型供应商、工具与权限、数据库、工作区、远程项目、更新与通知 |
| 共享层      | `src/shared/`   | 主进程与渲染层共享的类型、工具函数与多语言文本                                       |
| 远程 helper | `helper/`       | Go 编写的 helper runtime，通过 SSH 在远端执行文件与命令操作                          |

## Agent 运行时

- **内核**：使用 Pi Coding Agent SDK（`@earendil-works/pi-agent-core`、`pi-ai`、`pi-coding-agent`、`pi-mcp`），主进程负责会话创建、供应商注册与工具接线。
- **会话存储**：会话正文由内核写入 JSONL；SQLite 保存会话索引、设置、课表、待办、通知与缓存索引等结构化数据。
- **工具与权限**：内置文件、命令、搜索、浏览器、语音与看屏等工具；工具执行经过权限档位、授权确认与执行审计。
- **模型接入**：支持自定义 OpenAI 兼容提供商与本机推理服务；会话按路由策略选择端点，并在故障时自动切换。
- **扩展**：Skills 采用 `SKILL.md` 规范；MCP 服务器由内核管理；Pi Packages 可安装扩展、技能与提示模板。
- **上下文**：系统提示分为静态与动态节，支持提示词缓存、上下文预算、工具结果瘦身与会话压缩。

## 远程项目

远程项目通过 SSH 连接用户登记的主机。主进程上传并启动 helper runtime，维持本机与服务器之间的稳定通道；Agent 的文件读写与命令直接在远端执行，目录变化实时同步到本机文件树。远端文件支持应用内预览、下载与本机文件上传。

## 数据与安全边界

- **本机数据**：应用数据目录保存 SQLite 数据库、会话 JSONL、媒体附件、更新缓存与加密凭据；工作目录保存用户文件与笔记。
- **凭据**：模型 API Key、搜索配置与 MCP 凭据经 Electron `safeStorage` 加密后保存在本机，密文不出主进程。
- **网络边界**：`web_fetch` 默认只允许公网 80/443；内网、环回与云元数据地址会被拒绝。模型请求、搜索、SSH 与更新/通知服务仅在对应功能启用时访问。
- **遥测**：应用不包含使用统计、行为分析或崩溃上报。
- **供应链**：第三方 Skills 与 MCP 服务器加载前进行安全扫描；随包分发的第三方组件保留原始许可文本。

## 构建与打包

- **构建**：Vite 分别构建 main、preload、worker 与 renderer 入口；`pnpm build` 包含 TypeScript 类型检查与产物构建。
- **打包**：electron-builder 生成 Windows NSIS 安装包；`scripts/prepare-runtime.ts` 准备随包运行时与 helper。
- **测试**：Vitest 单元测试覆盖主进程、渲染层、远程项目与共享模块；Electron 冒烟测试覆盖 SQLite、渲染、preload 隔离与 Agent 运行时。
- **CI**：GitHub Actions 在 Windows 上执行格式、lint、i18n、类型检查与单元测试。

更详细的开发约定、构建步骤与发布流程见 [开发文档](DEVELOPMENT.md)。
