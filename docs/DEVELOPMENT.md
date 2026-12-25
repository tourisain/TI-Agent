# TI Agent 开发文档

面向想构建、修改和发布 TI Agent 的贡献者。本文是**唯一的**开发与架构文档。

本文档不是详细的技术细节，而是为不同的开发场景提供一份尽可能准确的导航。

如果你要更新此文档，请记住以下几个原则：

- 代码能读出来的不写入文档，默认开发者可以通过阅读代码理解其实现思路
- 涉及到常量，编码，清单的内容不写，它们已经出现在代码中
- 那些可以写入此：读代码得不到的外部事实（第三方接口的实际行为、平台约束）、设计取舍的理由、以及尚未验收的状态。

或者简单一句话，**此文档在常规情况下不需要更新，如果你想传递你的开发信息，请直接放进 commit log 中。**

其他文档导航：

- 使用者视角：[README.md](../README.md)
- 协作方式：[CONTRIBUTING.md](../CONTRIBUTING.md)
- 按版本分节的变更记录：[CHANGELOG.md](../CHANGELOG.md)
- 日常编码约束：[AGENTS.md](../AGENTS.md)
- 远端 helper 的协议与端点表：[helper/README.md](../helper/README.md)
- 待办清单与排序（2026-11 巡检产出）：[optimization-plan.md](optimization-plan.md)

## 1. 产品与边界

本地个人 Agent：内核是通用 agent，领域知识外置为 skills 与 `ti` 命令，工作台 GUI 是壳。

- 单用户、单应用、单 package。正式分发仅 Windows x64；2026-11 起不再维护 macOS 与 Linux，后续只做 Windows，详见 §16。
- 无服务端，无账号系统。模型服务与检索 API 都由用户自己配置。
- **固定约束**：学校统一身份认证（SSO）的开放平台 `client_id` 不对外发放，凡是需要官方 SSO 授权的方案都不可行；现有能力走用户在本机导入的数据。
- 不做的功能见 [what-we-not-do.md](what-we-not-do.md)。
- 产品视角的完整规格（定位、功能地图、权限与授权模型、质量与性能体系、GPU 加速评估、路线图、风险）见 [PRODUCT.md](PRODUCT.md)；本文档只讲怎么实现。

## 2. 分层架构

建设顺序即依赖方向，自下而上。GUI 只消费同一套领域实现，不复制业务逻辑。

### 2.1 内核＝Pi Coding Agent（冻结）

`@earendil-works/pi-coding-agent` 的 `createAgentSession` 就是 agent 内核。会话树（JSONL）、多轮工具上下文、自动压缩、重试、`AGENTS.md` 上下文文件、skills 发现与渐进加载都由 Pi 承担，TI Agent 不另写执行循环、上下文组装或压缩。

**内核版本跟着上游走（当前 1.10.0）**：四个 `@earendil-works/pi-*` 包一起升，`pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 逐包同步（1.8 新增了 `pi-schema`）。升级前把上游 release notes 的 Breaking Changes 逐条对着我们的调用点核实 —— typecheck 抓不到运行期语义变化（1.8 的 `getShellConfig()` 改用环境变量传命令、1.2 的 `before_agent_start` 变成按 `messageType` 区分的联合类型、1.10 改了系统提示词开场白与文档触发句的措辞都属于这种；我们的处理器只读基类上的 `systemPromptOptions` 与 `systemPrompt`，所以 `before_agent_start` 的联合类型不受影响）。1.9 起系统提示词多了 `model` 节（记录当前模型信息），原样保留；1.10 的 codemode 变更（`reachesTools` 返回空、`inlineBudget` 默认改成 0、脚本不再等 MCP）我们没有调用这些 API。1.8 起工具参数按 pi-schema 校验：第三方 MCP 工具的 `inputSchema` 不规范时，工具仍能连上、仍列在工具面里，模型一调用就被拒（校验在调用时，不在连接时）；Windows 上 MCP 的 `command` 也不能再夹带参数，参数填 `args`。上游 1.7 已移除安装遥测；`pi-telemetry` 只是厂商中立的契约包、默认走 NOOP，我们不传 `telemetry`。

工具来源分四类：Pi 内置（read / write / edit / bash / grep / find / ls）、TI Agent 自写（web_search / web_fetch）、MCP（stdio 服务器）、Pi package 扩展（见 §2.3.1）。read/write/edit/bash 常驻不可关。

两个容易踩的目录事实：

- **rg/fd 落在 `~/.pi/agent/bin`，不是 `userData/pi/bin`**。bin 只认 `PI_CODING_AGENT_DIR`，TI Agent 不设置它。`userData/pi` 里隔离的是 auth、models、sessions 与 skills，bin 是唯一例外。
- 搜索工具**随包分发**。Pi 自身的兜底是从 GitHub 直连下载，大陆大概率失败，所以 rg/fd 经 `extraResources` 进 `resources/bin`，启动时前插 PATH 直接命中（来源与升级见 [vendor/bin/README](../vendor/bin/README.md)）。

`web_fetch` 用纯 JS `@mdream/js` 转 Markdown，不执行 JavaScript。PDF 按 MIME 或文件头识别，完整下载后交给 document-reading skill 解析——**不能把网页截断的字节当成完整 PDF**。`web_search` 由用户提供搜索服务，默认关闭；`web_fetch` 默认开启。`web_fetch` 的出站边界在 `src/main/agent/url-guard.ts`：只允许 http/https 与 80/443 端口，主机名解析后必须全是公网地址，每一跳重定向重新解析。

**内核是冻结的，但内核写死的身份要换掉**：Pi 的开场白第一句是「You are a coding assistant running inside pi, a coding agent harness.」（1.10 的措辞；1.8 是「You are an expert coding assistant operating inside pi, ...」，`identity.ts` 用正则同时认两版），文档索引节又把「用户问到 pi 本身 / harness 本身」列为去读 Pi 文档的触发条件——用户问「你是什么」正好命中，模型去读 Pi 的 README 然后自称 Pi。Pi 不允许用自定义节覆盖 `preamble`（只有 tools/rules/docs 等别的节可以），所以改法是在 `before_agent_start` 里把整段提示词渲染出来、换掉身份句再交回去（`src/main/agent/identity.ts`）。

这么改不影响缓存：交回去的文本与 Pi 原本发给模型的**同构**（同样的分节与顺序），会话记录里的分节仍然照旧可比对。真机实测换身份句后缓存命中率不变（96%+），静态前缀只多了身份句本身的 128 token。

**口径也焊死**：产品一律叫「TI Agent」，品类词一律「本地优先的桌面 Agent 工作台 / a local-first desktop agent workspace」。模型被问「你是什么」时只回答自己是 TI Agent，不主动提底层框架（被明确追问实现时才说）。界面与错误文案里也不把产品说成 Pi；「Pi Packages」「Pi 扩展」是指代底层内核的功能名，保留。改产品描述时 `README.md`、`package.json` 的 description、`docs/ai-assistant-prompt.md` 与界面文案要一起改，别只改一处。

**模型参数按模型配**：温度等采样参数挂在模型设置里（`LlmModelSettings.temperature`），注册 Pi 模型时进 `samplingParams`，OpenAI 兼容适配器会把它原样并进请求体。留空＝服务端默认；代码续写想要更稳就把温度调低。上下文窗口与最大输出同理，在同一个对话框里配。

**思考强度档位读模型目录，不靠用户手勾**：每个模型真实支持的档位从内核自带的模型目录（models.dev 生成物）读，见 `src/main/agent/model-capabilities.ts`。目录里既记着官方档位，也记着「档位 → 服务商实际收到的值」的映射，注册 Pi 模型时一并给 `thinkingLevelMap`，内核据此把档位换成各家认的值、该模型不支持的档位直接不发（DeepSeek 走 `thinking.type` + `reasoning_effort`，智谱走 `thinking.type`，各家形状不同也由目录带出来）。目录里没有的模型才退回手动勾选，手动勾选也只是在真实档位里做减法。MiniMax 里目录没有档位映射的 M3、M2 系列是例外：官方只有「思考 / 不思考」两档且深度不可调，按公开口径单独写死（映射写全为 null，越界档位由内核降级成「不思考」，不会把参数发给服务端）；M3.1-Flash 与 M4 目录里已带真实档位映射，按目录走。

### 2.1.1 轮次文件变化与 Git 审阅

变更记录的做法是「轮前存基准、轮后比较并冻结」，不依赖 write/edit，所以 Bash 与脚本产物同样被记录。代价是并发修改（人工操作、其他会话）也会进结果，不保证归因为 Agent 独占。

两条划分：

- **项目会话**给差异审阅与增删行数；**随聊**只列文件与打开方式。两者共用后端快照，只是收窄展示与详情请求。
- **冻结的轮次 diff 不依赖 Git**；「未提交改动」审阅才需要 Git，非仓库、缺 Git 与远程项目都不显示入口。

不变量：缺失记录必须展示为警告，不能伪装成「没有改动」；落盘失败通过完成事件上报，不覆盖模型原先的结果。

### 2.2 ti 命令

领域能力的 CLI 门面。应用生命周期内一个本机 HTTP 桥（`127.0.0.1` 随机端口 + Bearer token），经 Pi 的 `shellCommandPrefix` 注入 bash，终端同样可用；`ti help` 列命令与 JSON Schema。

### 2.3 skills

领域知识与工具使用指引，Pi 按 Agent Skills 规范发现。内置 skill（todo / curriculum / document-reading / humanizer-zh / visual-page / pptx / docx / deep-research / computer-use / web-search / security-research）由应用写进 `~/.ti-agent/skills` 并作为附加 skill 目录交给 Pi。

技能资产是**整目录**：构建期 `import.meta.glob` 把 `src/main/agent/skills/<名字>/**` 全部内联，运行时按「应用内版本为准」写进 `~/.ti-agent/skills/<名字>/`，用户改了下次启动会被还原。多文件技能里的脚本经 `ti skill_script` 取解释器与绝对路径再执行，只认技能自带的那些文件。

设置 › Skills 按来源分四组：内置、本机、每个 Pi package、每个本地项目。**开关的粒度不一样**——全局 skill 按名称记禁用，项目与包里的按 `SKILL.md` 绝对路径记，因为同名的可以共存且互不牵连。

带依赖的是 `document-reading`、`pptx`、`docx` 三个 skill（后两个用它自带的 python-pptx 与标准库）：它们需要一套独立的 Python 环境（Windows 用 Python.org embeddable，Mac 用 python-build-standalone，均为 3.12.10；uv 固定，压缩包固定 SHA256），装进 `userData/components`，不要求系统 Python、Homebrew 或管理员权限。依赖只接受 PyPI 官方 wheels 与锁定 hashes，**禁止源码构建，也禁止 Agent 自行安装**。没装组件时设置页仍列出它们，但显示关闭且不注入 Pi。**组件只有一个，下载入口也只有一处**：`document-reading` 是组件宿主，只有它挂下载入口；`pptx`、`docx` 组件没就绪时标「需先安装文档组件」，不各摆一份一模一样的下载按钮。三个技能共用同一套 Python：读正文归 `document-reading`，结构与编辑归 `pptx` / `docx`。

**下载源按「大陆直连快 → 官方源兜底」排序，每个源都过同一个 SHA256 校验**：镜像只加速，不作信任源（同 MinGit 的规矩）。实测（2026-10，大陆网络）11 MB 的 Python 官方源要十几秒，npmmirror 与华为云各 1~2 秒。**每个源连接 15 秒无响应就换下一个**，连上之后不再限时（慢速下载不该被当成「源不可用」）。pip 走国内镜像（清华 / 阿里云 / 官方依次试），锁文件里的 hashes 与源无关，换源不换结果。

**uv 走 PyPI 官方 wheel 而不是 GitHub 发布物**：GitHub 代理实测只有 60 KB/s（23.7 MB 要 6 分钟，还会中途断），而 Astral 官方发布的 wheel 在国内 PyPI 镜像上 **1 秒**下完。GitHub 压缩包留作兜底（境外网络里它才是最快的那个）。两者都是 0.11.1，完整性各自用**压缩包自身**的 SHA256 兜底 —— wheel 的哈希由 PyPI 公布并写进 simple index。wheel 里的可执行文件在 `uv-0.11.1.data/scripts/` 下，压缩包在根目录，解压后统一复制成 `installer/uv.exe`（macOS 是 `installer/uv`）。

实测：用生产代码在隔离 profile 里真装一遍，**56.7 秒**装完（Python 11 MB + uv 23.7 MB + 约 80 MB 的 wheel 依赖）。

**解释器本体可以单独装**：设置 › Skills 的「Python 运行时」只下解释器（11 MB），装好后 `python` 命令在终端与 Agent 的 bash 里都能用（主进程把解释器目录插进 PATH，并把绝对路径写进 `TI_AGENT_PYTHON`，工具规则让模型用这个变量）。文档组件随后装时看到解释器已在位就跳过下载，**不装第二套 Python**；反过来组件装失败时也不清掉已就位的解释器，用户的 `python` 照常用。

文档正文的读取交给外部 Python 脚本，主进程只负责取文件与工具路径，不解析 Office/PDF。输入副本与输出都在系统临时目录，用完显式释放，不写进用户项目。GUI 的 DOCX/XLSX/PPTX 预览是**另一条独立路径**，不复用这套。

### 2.3.1 Pi packages

Pi 社区的 package（扩展、skills、提示模板、主题）原样交给 Pi 加载；TI Agent 不重写解析、安装或扩展运行时。原则是**兼容优先、用户知情选择**：TI Agent 负责告知、来源展示、启停与卸载，不设沙箱、不做权限隔离，也不以安全为由缩减兼容范围。

要记住的几点取舍：

- 包的状态存在 `workspace_settings`，建会话时以内存设置交给 Pi，**不读写 Pi 自己的 settings.json**。首版只做全局范围，不加载项目 `.pi/settings.json` 声明的包。
- 会话用 Pi 默认的「信任项目」策略，Pi 会按 cwd 自动加载项目里的 `.pi/extensions`、`.pi/skills`、`.pi/prompts` 与 `.agents/skills`——这是接入 packages 之前就有的行为，**不经过 Packages 的启用开关**。
- 交给 Pi 的 `npmCommand` 必须是 npm 本身（`npm.cmd` / `bin/npm`）。Pi 按命令名识别包管理器，写成 `node npm-cli.js` 会识别失败。
- `AgentSession.dispose` 不发 `session_shutdown`（Pi 由 `AgentSessionRuntime` 发），TI Agent 直接持有 `AgentSession`，所以自己补发再 dispose，扩展靠它关掉子进程。应用退出在 `before-quit` 拦一次等收尾——**不能拦在 `will-quit`**，被拦下后 Electron 不再响应后续 `app.quit()`。
- 扩展代码与主进程同权限（见 §7）。

### 2.3.2 两个 Pi 生态项目的评估与取舍

2026-11 评估了两个 GitHub 上的 Pi 生态项目，结论与取舍记在这里，免得以后重复调研。

**`n-r-w/pi-agent-suite`**（MIT，16 star，npm 上 `pi-agent-suite`，85 个版本）：形态正是 Pi package（`pi.extensions` 列了 28 个扩展），TI Agent 的「设置 › Pi Packages」装得上。**但整包不建议装**：28 个扩展里有 12 个与 TI Agent 自带的功能正面重叠 —— `system-prompt`、`project-rules`、`enable-tools`、`footer`、`mcp-wrapper`、`main-agent-selection`、`custom-compaction`、`compaction-trigger`、`context-projection`、`skill-restoration`、`model-response-timeout` 与 TI Agent 的规则注入、工具开关、模型选择、上下文压缩、技能管理一一对上；`codex-fast` / `codex-verbosity` / `codex-quota` 是给 Codex 配额用的，TI Agent 接的是各家模型。装上去等于两套系统抢方向盘，而扩展代码与主进程同权限（§7）。

按上游扩展表逐个核对（默认开/关取自它的 README）：

| 上游扩展                                                                                | 上游默认    | 在 TI Agent 里         | 理由                                                                                                                                                             |
| --------------------------------------------------------------------------------------- | ----------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run-subagent`                                                                          | 开          | **取其思路，自行实现** | 唯一 TI Agent 完全没有的能力；上游工具是 `subagent_start`/`subagent_steer`/`subagent_wait`/`subagent_query` + TUI 面板，太重                                     |
| `consult-advisor` / `convene-council`                                                   | 开 / 关     | 可取                   | 「另一个模型给独立意见」「两模型协商」，TI Agent 同样没有                                                                                                        |
| `workflow`                                                                              | 开          | 部分可取               | 阶段图 + 每阶段一个子代理 = 子代理之上的编排，TI Agent 现在只有 slash 命令                                                                                       |
| `knowledge`                                                                             | 开          | 不取                   | 与 TI Agent 的技能/资料体系重复                                                                                                                                  |
| `custom-compaction` / `context-projection` / `compaction-trigger` / `skill-restoration` | 开/关/开/开 | **不可用**             | 这几个要接管 Pi 的压缩实现，而 TI Agent 的内核是冻结的（§2.1：压缩归 Pi，TI Agent 不另写）—— `context-projection` 明确要求先启用 `custom-compaction`，条件不成立 |
| `usage`                                                                                 | 开          | 不取                   | 与 TI Agent 的「用量与成本」重复                                                                                                                                 |
| `main-agent-selection`                                                                  | 开          | 不取                   | 与会话级模型选择（provider/model/effort）重复                                                                                                                    |
| `enable-tools` / `system-prompt` / `project-rules` / `mcp-wrapper`                      | —           | 不取                   | 分别与 TI Agent 的内置能力开关、规则注入、MCP 管理重复                                                                                                           |
| `footer` / `completion-sound` / `cmux`                                                  | —           | 不取                   | 终端 TUI 的东西，桌面应用没有 footer 与终端通知                                                                                                                  |
| `codex-fast` / `codex-verbosity` / `codex-quota`                                        | —           | 不取                   | 针对 Codex 配额，TI Agent 接的是各家模型                                                                                                                         |

取舍是**不整包装，按 TI Agent 的方式实现**：子智能体做成 TI Agent 自带的工具（工具天然带着当前会话的模型、目录与权限档位），子会话**只读**（禁掉 write/edit），跑完按结构化交接把结论交回主会话。这样子代理的动作照样受权限分级、AI 行为授权与执行审计约束，也不会有递归（上游用 `maxDepth` 防递归，我们用同样的办法）。

**`ManotLuijiu/pi-harness-runtime`**（MIT，2 star，npm 上 `pi-harness-runtime`，473 个版本，仓库自称 BETA）：是给终端 Pi 用的自治编码 harness（Job 状态机、任务 DAG、MasterPlanner、RepairEngine、Blackboard、配额调度、worktree 隔离），并依赖 `bd`（beads CLI）、tmux 剪贴板桥、Telegram/LINE/PaperClip webhook、LangChain、Playwright、Chrome 登录抓配额等一整套外部设施。**形态与 TI Agent 不兼容，整套不可用**；数据目录也写死在 `~/.pi/harness/`。

可借鉴的是它把「不确定的事」写成契约的做法：`schemas/` 下五个 JSON Schema（`AgentHandoff`、`NextAction`、`ContinuePolicy`、`NotificationEvent`、`ProjectDetectionResult`）把「交接」「下一步」「续跑策略」「通知事件」「项目探测」都定义成结构化字段，而不是靠自然语言约定。TI Agent 取的是这份**契约化思路**（子代理交接即按 `AgentHandoff` 的形状返回 status / output / 期望产物），不取它的运行时。

两条判断记住：

- **第三方 Pi 生态项目优先「借鉴契约与做法，不整包装」**：整包会把它的假设（终端 Pi、自己的设置目录、自己的权限模型）一起带进来，而 Pi package 又是整包启停，没法只挑几个扩展。
- **来源与许可要逐个查**：这两个项目分别是 MIT，但同类的 `context-mode` 是 Elastic License 2.0（source-available，非开源许可）—— 与本项目的 GPL-3.0-or-later 开源许可不兼容，只能让用户自己装、我们只提供接入方式（见 §2.3.1 与「设置 › MCP Server」的预置）。

### 2.3.3 dsh-superagent（deepseek-ai）：架构评估

2026-11 评估了 `deepseek-ai/dsh-superagent-prototype`（MIT，1.7k star，TypeScript，开源两天，原型）。**不移植架构，只借三样具体做法。**

**它是什么**：一个事件溯源的多智能体工单系统。主干是 `Source`（飞书 / GitHub 等接入源）→ `Trigger` → `Eval`（准入判定）→ `Decision` → `Ticket`（工单）→ `Assignment`（分配）→ `Executor Session`（worker 会话）。`Policy`（准入表 + accept 模式 + 规则）带版本号，工单记录被接受时的版本（`Mandate`），策略变更要重新校验；`Store` 是单个 SQLite（进程目录锁防双开）；`Effects` 是持久化副作用队列（事务内入队、提交后才执行、指数退避重试）；`Outbox` 是唯一写收据的地方。

它的行为准则值得单独记住：**尽量少占人的注意力，尽量多给价值** —— 任何消息、通知、问题、设置、面板元素都要「值的注意力 > 花的注意力」，否则就删掉。由此推出：只在被要求或规则允许时动手；只在人要行动或能用结果时说话；一次只问一个具体问题；**按影响停手，不按努力停手**；失败就报失败，不为少问而绕过限制。

**为什么不移植**：

- **领域模型不同**。dsh 的核心是 Trigger / Thread / Decision / Ticket / Assignment / Mandate 一套工单实体；TI Agent 的主从结构是「一个会话 = 一个 Pi 会话」，没有工单层。把 dsh 的 Ticket 模型套进来等于重写会话层。
- **内核不同**。dsh 跑在 DeepSeek Harness 上（`dsh-superagent-worker` preset、5 秒转后台、30 分钟作业上限）；TI Agent 跑在 Pi 上，两者的会话与后台作业语义对不上。
- **形态不同**。dsh 面向「群里 @ 机器人 / GitHub issue 触发」，面板 + 飞书 + GitHub 是一等公民；TI Agent 是本地优先的桌面工作台，没有「消息源」这一层。
- **它是原型**。开源两天，接口与数据模型都还会变。

**值得借的三样**（都能在 TI Agent 现有结构里小改落地）：

| dsh 的做法                                                                                     | TI Agent 现状                                                                | 怎么借                                                                                                 |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| accept 模式 `off` / `observe` / `auto`：`observe` 下推断出来的活只记录「本来会做什么」，不真做 | 「AI 行为授权」三档（主动询问 / 智能授权 / 始终授权）                        | 智能授权里再加一个子行为：达不到自动放行标准的动作先记成待办，不打断用户                               |
| Policy 带版本号，工单记录接受时的版本，策略变更后重新校验                                      | 授权档位是会话级、无版本；改了档位，已经跑起来的子代理还拿着旧档             | 授权档位变更时给在跑的会话发一次重新校验，已开跑的动作按新档位继续                                     |
| Effects：事务内入队、提交后执行、指数退避重试；Outbox 是唯一写收据的地方                       | 子代理结果回传、远程交付、通知投递都是「做了就做了」，失败没有重试也没有收据 | 凡是「主进程决定要做、但可能失败」的动作走一条持久化队列：入队与决定同事务，执行在提交后，失败退避重试 |

另有两样已经天然对上，不用改：**一次只问一个具体问题**（授权弹窗就是一次一个）、**诚实汇报**（规则里已有「做了什么、跳过了什么都要说」）。dsh 的「每个工单一个会话 + 独立目录」与刚加的子智能体同构，差别只在目录隔离与 git worktree。

dsh 还提醒了一条 TI Agent 已经踩过的坑，值得抄进规则：**一个限制不能为了少问一次就绕过去**（它明确写「a limit is never bypassed to avoid asking」）。

### 2.4 GUI

标签工作台（聊天 / 笔记 / 预览 / 审阅 / 终端），经 IPC 消费同一套领域实现。UI 组件以 vendored beautiful-ui 为基座（见其 [README](../src/renderer/components/ui/beautifului/README.md)），被替代的自研 UI 必须清理。

**标签规则**：所有「打开某样东西」的入口只决定打开什么、是否放到旁边；落在哪个组、是否预览只由 `workbench/open-target.ts` 决定，规则表写在该文件顶部并被测试逐条覆盖。要点：

- 已打开的标签去它所在的组聚焦，否则落焦点组。会话、终端、审阅是单例。
- 预览标签（VS Code 语义，组内至多一个）只用于**项目工作台**里的文件与资料，单击就地替换；编辑、双击、拖动、右键「保留」后转常驻。资料工作台与会话一律常驻。
- 「在旁边打开」落到焦点组右侧相邻的组，没有就向右分出一个空组。

**文件模型**：工作区只有 `folder / project / file / source` 四种条目，不区分「应用内笔记」与「外部文件」——笔记就是 `.md` 文件。格式判定只有一条规则且全线共用（本地工作区、远端、Agent 读取、聊天附件）：扩展名只用来挑专用查看器，其余按内容判定，**不维护文本扩展名白名单**。非 UTF-8 文本按二进制处理，防止按 UTF-8 读进来再写回把它写坏。

**不改原状**是编辑器的核心承诺：不做格式化，Markdown 始终是原文（不经 AST 往返序列化），换行符跟随文件首个换行，BOM 原样保留，保存原地覆写以保住可执行位、硬链接与符号链接。保存前比对内容哈希，外部改过就拒绝并保留草稿。

**通知边界**：瞬时动作的成功与失败走应用内浮窗；打开着的表单校验、持久态（连接红点、同步失败横幅、加载失败占位）与高频连续操作（终端）仍内联；后台自动动作失败只留日志，不打扰用户。

**任务栏身份**：Windows 的任务栏按 AppUserModelID 认人 —— 谁注册了这个 ID，条目就用谁的名字与图标。窗口侧显式设 `net.tiagent.desktop`（与 electron-builder 的 appId 一致），快捷方式侧由应用自己写（`shell.writeShortcutLink` 是唯一能写这个字段的接口，NSIS 的 `CreateShortCut` 写不了）。**同一个 ID 只能有一份注册**：开发期留下过一份 `Electron.lnk` 挂着同一个 ID，任务栏显示的就成了「Electron」和 Electron 的默认图标（应用本身一切正常）。现在启动时与写完快捷方式后都会扫一遍开始菜单与任务栏固定区，把挂着这个 ID 但不叫 `TI Agent.lnk` 的清掉（`src/main/shortcuts.ts`）。删掉残留后要让外壳重新解析：重启一次应用即可。

### 2.5 设置页

设置页只暴露具体、已实现的操作；renderer 不读取已存凭据或数据库。分区与分组的契约在 `shared/settings.ts`，通道由各域自己注册，偏好落在 SQLite `workspace_settings`。

几条跨分区的约定：

- 状态用颜色点表达（绿＝连接 / 使用中，灰＝未连接）；页面主操作用主色按钮。常驻能力整组说明一次，行内用锁徽标替代禁用开关。
- 条款页（隐私、使用）与引导的条款接受页共用 `components/legal-markdown.tsx`，正文是 `docs/terms.md` 与 `docs/privacy.md`，构建时内联，**三处不各抄一份**。改这个组件三处一起变。
- 写条款要避开 `。**你` 这类「加粗以中文标点收尾、紧跟汉字」的写法：CommonMark 不把该 `**` 当作闭合，只会渲染出字面星号（GitHub 同样如此）。把收尾标点移到加粗之外即可。
- 这两份文档**同时是官网 `/privacy`、`/terms` 的正文来源**（`../TI_Agent_Web` 手抄一份，两仓库互不 import）。改这里就要同步改那边，包括顶部的「最后更新」日期。
- 搜索服务配置只保留脱敏条目给选择器与列表，完整密钥仅编辑弹窗可取；密钥是导入时的静态副本，供应商换 Key 不跟随。
- **本地端点免密钥（2.55.0）**：模型服务按回环地址（`127.0.0.1` / `localhost` / `::1`）判定为「本地端点」，密钥可以留空 —— llama-server、Ollama 这类默认不开鉴权的推理服务否则根本接不进来。判定与鉴权串只有一处实现：`src/shared/llm.ts` 的 `isLoopbackUrl` 与 `authTokenFor`（保存校验、会话候选、注册 Pi 提供商、语音转写与润色共用）。远端地址仍然必须填密钥，本地服务真开了鉴权时用户自己填。检测结果附往返毫秒数（换后端时直接比快慢）；本地端口没人监听要报「端口没服务」而不是笼统的「无法连接」。
- **「从其它 Agent 迁移」（设置 › 内置能力）在主进程做**：`src/main/agent/migrate.ts` 只读扫描本机其它 agent 的目录并按类导入，`migrate-parse.ts` 是纯解析器（会话的 JSONL/JSON/Markdown、MCP 的 JSON/TOML，脱离 Electron 可测）。做法参照 GitHub 上的 session-migrate 与 codex2dsh：**先只读扫描出清单，再勾选执行**；同名跳过、不覆盖已有配置。会话历史一律转成 Markdown 文档落进资料页 —— 各家会话格式互不相通，硬还原成原生会话只会得到一个跑不起来的半成品，当文档更诚实。加一个新 agent 只需在来源表里补一条路径规则，解析走通用实现。

**尺寸一律由 rem 派生**（字号设置会整体缩放文字、间距、图标与圆角）：禁止写死像素字号与宽高，换算基准固定 16。字号用 token，圆角用 beautifului 的 `rounded-*`。保留 px 的只有三类——边框/描边/阴影、媒体与容器查询断点、第三方 dist 内改不到的固定值；拖拽调宽的容器尺寸也是 px，因为它是用户用鼠标量出的画布尺寸。沙箱 iframe（HTML 网页预览）是独立文档，rem 不继承外层，由 `lib/root-font-size.ts` 把根字号注进内层。

### 2.6 本机 MCP 服务（2.59.0，TI Agent 当服务端）

`src/main/agent/mcp-server.ts`。设置 › MCP Server 的「对外提供本机 MCP 服务」打开后，本机的 MCP 客户端（别的 Agent）能把 TI Agent 当工具调。**传输用 MCP 的 HTTP 形态**（JSON-RPC over `POST /mcp`）—— 与 §2.2 的 ti 命令桥同一套形状：只绑 127.0.0.1、随机端口、每次请求带 Bearer 令牌。

- **stdio 那头用桥接脚本**：不少 MCP 客户端只认 stdio，所以应用把一段桥接脚本与一份配置写进 `userData/mcp/`（`ti-agent-mcp.cjs` + `config.json`），客户端按配置启动它即可，脚本把 stdio 上的 JSON-RPC 转发到本机地址。配置与脚本随应用写，不改打包配置。
- **协议面只实现用得上的部分**：`initialize`（协议版本 `2025-06-18` / `2025-03-26`，认得的版本回客户端报的）、`ping`、`tools/list`、`tools/call`；通知（没有 id）不回。工具参数一律纯 JSON Schema。
- **两个工具**：`ti_agent_ask`（新建会话跑一轮对话，返回助手回复）与 `ti_agent_search_code`（复用 `repoIndex` + `searchIndex` 的符号检索）。给了 `cwd` 就跑在那个目录上（`linkProjectFolder` 把它登记成 TI Agent 的项目，用户在资料树里看得见），不给就跑在当前项目上（最近动过的会话所属的项目）；都没有就如实说明，不猜目录。
- **授权按「始终」**：外部调用时没人能点「同意」，问就是挂住 —— `writeApprovalMode(sessionId, 'always')`。工作区权限档照旧：能改目标目录里的文件，不出工作区。
- **默认关**：开关落在 `workspace_settings['mcp-server-enabled']`，启动时按它自动起服务。令牌每次启动都换，令牌与桥接配置在用户自己的文件里 —— 同机器的其它用户与网页都拿不到。
- **已知边界**：每次 `ti_agent_ask` 新建一条会话（会话会出现在用户的会话列表里 —— 这是给外部调用留的可见痕迹）；令牌持有方可以让 TI Agent 在它点名的目录里动手，这是「对外提供能力」的固有代价，所以默认关闭。

### 2.6.1 MCP 客户端（设置 › MCP Server）

`src/main/agent/mcp.ts`。配置存加密文件（`mcp-servers.bin`），惰性连接 + 显式重连；工具按 `mcp_<服务器>_<工具>` 命名空间化，描述带投毒指令的**不暴露给模型**（扫描见 §7）。

- **两种传输**：stdio（本地命令：command / args / env）与 http（远程 streamable：url + 可选 Bearer 令牌）。远程地址必须 https，只有本机回环能用 http —— 自签的本地服务常见，明文发到公网不行。
- **官方 registry 一键添加**（`mcp-registry.ts`）：搜 registry.modelcontextprotocol.io，把 npm / pypi / docker 的启动方式翻译成命令与参数，或直接给出远程地址。**联网动作**，离线模式下直接拒绝（`offline.ts` 的闸门）。
- **协议跟着上游走**（2.68.0）：内核 1.8 的 pi-mcp 已支持 2026-07-28 的无状态修订（`server/discover`、三个头、`ttlMs`）；我们自家那台服务端也一并支持（§2.6）。

### 2.7 离线模式（2.60.0，Agent 不联网）

设置 › 通用 的「离线模式」。开关落在 `workspace_settings['offline-mode']`，判定与闸门在 `src/main/agent/offline.ts`。

**出网点是散的，没有统一的出网闸门**（主进程里十几处 `fetch` 各自发起），所以离线模式按「哪条路会把内容往外送」逐点设闸，而不是靠一个全局拦截：

- **模型服务**（最要紧的一条）：闸门在 `usableLlmProviders` —— 离线时云端提供商整个不参与。于是**钉死了云端模型的会话直接显示「模型不可用」**，而不是照旧把内容发出去；自动模式的会话只在本机端点里挑。选模型时被挡下的报错也点名离线模式，不让人以为是配置坏了。
- **联网工具**：`web_fetch`、`web_search` 直接抛错；内置浏览器的 `open` 动作被拒（**用户自己手动开网页不受影响** —— 那是用户的行为，不是 Agent 在替用户传数据）。
- **自填的服务地址**：转写服务地址与语义服务地址若指向云端，离线模式不连。语义召回那边不抛错而是**如实说明**（`note`），符号检索照旧可用。
- **后台出网**：更新检查不启动定时器，通知服务不拉远端。
- **不做**：远程项目（SSH 到你自己那台服务器）与「用户点下载才发生的安装类请求」（MinGit、文档解析组件、Node 运行时、界面字体）不设闸 —— 前者是你自己的主机，后者本来就是你点的动作，断网时自然失败。

**已知边界**：已启用的 Pi package 与第三方扩展与本软件同进程同权限，能自行联网，离线模式对它们无效（见 `docs/privacy.md` 第 4 节）。

### 2.8 本机资源治理（2.61.0，占用看得见，自己会收敛）

设置 › 通用 新增「本机资源」分组（`src/renderer/features/settings/sections/ResourceUsage.tsx`），数字由 `src/main/usage.ts` 采集，一个 `usage:local` IPC。

- **内存**：`app.getAppMetrics()` 里各进程的工作集（workingSetSize）加起来 —— 用的是「现在真占着的」而不是申请过的。只报总数与进程数，不铺开每个进程：Chromium 进程一多，铺开全是噪音。
- **磁盘**：应用数据目录、工作目录、其中的对话记录（内核的 JSONL 会话文件）。量盘要扫目录，所以按需调用 + 手动「重新统计」，不常驻轮询。
- **只报数不清理**：能清的都在下面的「缓存占用」里；对话记录与工作目录是用户的资料，不自动动。

**两处「只增不减」的地方加了闸**（后台自动，用户不用管）：

- **代码检索缓存**（`userData/agent-cache/repo-index`）：除了「最多 50 份」，再加一道「总共 64 MB」—— 份数上限管不住大文件（一份符号表、向量表都可能几 MB）。两道闸都按 mtime 从旧到新删，**最新的那份永远留着**（可能刚写进去）。判定是纯函数 `cacheFilesToRemove`（`src/main/agent/repo-index.ts`），上限当参数传，好测。
- **更新前备份**（`<工作目录>/更新备份`）：每次强制更新都留一份全量副本（含工作目录的拷贝），现在只留最近 3 份。先留后删 —— 裁剪出错也还有新的一份在。

**顺带修了一个真 bug**：Windows 不区分大小写，缓存目录原先叫 `userData/cache`，而 Chromium 已经有 `Cache` 目录 —— 我们的仓库索引实际落在 Chromium 的缓存目录里：**同一份字节既算「界面缓存」又算「仓库索引缓存」**（占用被算两遍），清界面缓存还会顺手把索引删了。目录改到 `userData/agent-cache/repo-index`（`src/main/cache-dir.ts` 一处定义、三处引用），缓存占用与「释放了多少」现在都是真的。

### 2.9 提示词缓存与行为规则收敛（2.62.0，长会话少花钱，少做没要求的事）

**提示词缓存（按提供商开关）**：`src/main/agent/pi.ts` 的 `resolveModel` 原本只传 `supportsDeveloperRole`，Pi 侧从不下发缓存断点。缓存读按原价约十分之一计费（写 1.25 倍，第二轮才回本），长会话里几十次「读历史」就是成本大头 —— 所以这一档是最大的降本杠杆。

- **机制**：`pi-ai` 的 `getCompatCacheControl` 只在 `compat.cacheControlFormat === 'anthropic'` 时才发断点；断点落在 system 提示词、最后一个 tool、最后一条对话消息三处。缓存是**从 token 0 起逐字节前缀匹配**，动态内容放前面就整段失效。
- **开关**：新增 `provider.cacheControl`（存 `llm-providers.bin`，`src/main/credentials.ts` 的 `StoredLlmProvider`），设置 › 模型供应商 里一个 Switch，编辑态即时保存。**默认关**：给不认 `cache_control` 的端点发这个字段会直接 400。OpenAI 原生自动缓存的端点（DeepSeek/MiniMax/智谱）用不着开，只对 Anthropic 兼容网关有意义。
- **提示词已经是缓存友好的**：静态部分（preamble / tools / rules / docs / addendum / skills）在前，动态部分（`session_context` / `session_state`）排在最后（`src/main/agent/environment.ts` 的 `sessionOptions()`）。逐轮变化的只有 `session_state`（当前计划），计划不变就一直命中 —— 有回归测试 `cache-friendliness.test.ts` 守着这个前提。
- **不动的部分**：`cacheWarming: 'idle'` 保留（删掉会回落到内核默认档位，可能触发更多预热请求 —— 那要花钱）。我们注册的模型没带缓存 TTL 元数据，预热目前不触发，注释里写明了。
- **不做**：不把 system 提示词拆成多块数组（Claude Code 的 `SYSTEM_PROMPT_DYNAMIC_BOUNDARY` 复刻）。那要改内核，且会破坏 `cache-friendliness.test.ts` 的断言前提；现状「计划变了才失效」可接受。

**两条行为规则**（`src/main/agent/rules.ts` 的 `GLOBAL_RULES`）：只做用户要求的事，不顺手加功能/选项/抽象层；看见范围外的问题只报告不擅自改。规则是静态常量，落在缓存前缀内 —— 命中时边际成本约为零，加规则只在缓存失效时体现成本。

**顺带修一个真 bug**：全局规则里让模型用 `recall_history` 找回被压缩掉的历史，但那个工具原先只在「上下文策略」实验开启时才挂载（`src/main/agent/environment.ts`）—— 默认配置下模型被指向一个不存在的工具。压缩是内核一直在做的事，所以工具默认挂上（远端会话仍不挂：记录在本机）。

## 3. 会话与上下文

- **模型路由与故障降级（2.56.0）**：会话没有显式选定模型时（`sessions.provider_id IS NULL`），按设置 › 模型供应商 的「路由策略」挑服务：手动（默认，行为与过去一致）/ 本地优先 / 云端优先。策略落在 `workspace_settings['routing-policy']`（`src/main/settings/prefs.ts`），候选排序与熔断在 `src/main/agent/providers.ts` 的 `routeCandidates`。**显式选过模型的会话不参与路由** —— 用户点过就是钉死的，端点不通也不被策略顶掉。自动模式用 `provider_id IS NULL` 表达，不新增数据库列（避开 v9→v10 迁移）；每轮开头重排一次候选，所以改完策略下一轮就生效，不必重建会话。
  - **端点不通时换一家重试一次**：只在「网络级失败（不通 / 429 / 5xx）+ 本轮还没跑过工具」时换 —— 跑过工具就不换，重发会让已经执行过的副作用再来一遍；模型名写错这类 4xx 不换，换一家也一样错。降级前把失败那条从会话分支退回到用户消息之前（复用 `replaceLastUser` 的写法），重发不会在历史里留下两条。
  - **降级会把内容交给另一家服务商**：所以必须弹窗说明换给了谁（`RunEvent.notice` → 渲染层 toast），不能让用户以为还在跟原来那家说话。
  - **熔断是内存态**（`markProviderUnhealthy`，60 秒 TTL）：刚失败过的端点短时间内不再被选中；全都失败时仍然把候选都试一遍，不让用户无路可走。
  - 内核自带重试（`session.retryAttempt`）是同一家内部的换参数重试；本轮的降级是跨服务商兜底，两者不互相替代。

- **仓库索引（跨文件检索的底座）**：`src/main/agent/repo-index.ts` 把项目源文件读一遍，抽出每个文件定义的符号与文件里出现的标识符，建两张倒排表（符号 → 定义它的文件，标识符 → 提到它的文件）。索引落盘（`userData/agent-cache/repo-index`）并按 mtime+size 增量更新，**第二次开同一个项目直接读缓存**。不建向量索引、不引依赖：符号抽取用按语言的行正则，够模型定位「谁定义、谁引用」即可。
  - **仓库地图**（提示词动态节里的「哪个文件里有什么」）由索引渲染，不用再读一遍文件。
  - **`search_code` 工具**：按符号一次给出定义处与被引用的文件（跨文件、跨模块的关联）。检索不到时给**最接近的候选**与下一步建议，而不是只回一句「没找到」——那才是缺页真正会卡住的地方。
  - **本机语义召回（2.58.0，`src/main/agent/semantic.ts`）**：配了「语义服务地址」时检索多一路按意思匹配 —— 把查询与每个文件的**符号摘要**（路径 + 符号名，与仓库地图里那一行同源，不用额外读文件）送进推理服务的 embedding 端点，按余弦相似度排序。**名字对不上但说的是同一件事也找得着**，这正是符号倒排索引认不出的那一半。向量按文件指纹增量缓存（`userData/agent-cache/repo-index/<key>.vectors.json`），文件没变就不重算。端点形状是 OpenAI 兼容的 `/v1/embeddings`，批量发；服务端只认单条就退回一条一条发。同地址带重排模型（llama.cpp 的 `--rerank`）时，候选再按 `/v1/rerank` 的分数排一次序。**没配地址整条路关掉**，符号索引与既有行为一个字不变；服务端没给出向量时如实说明，不拿空结果冒充「没有相关文件」。
  - 主流 agent（aider、cline、opencode 等）其实都不建代码索引，靠 grep/read。索引的价值不在「替代 grep」，而在**渐进式揭露**：先知道有什么、在哪里、谁引用了谁，再决定读哪几个文件。
  - **大仓库要能活下来**：索引分批并发扫描（stat 64 个一批、抽符号 128 个一批交给 worker），跳过 `dist`/`out`/`node_modules` 这类构建产物与依赖，带时间预算（开会话最多等 1.5 秒），超预算或文件数超限时**给已索引的部分并明说**（`index.warning` → 仓库地图里写清「只是部分内容」），不假装是全量。
- **文件清单不许静默变空**：`projectFileList`（`src/main/agent/changes.ts`）用 `git ls-files` 列文件，**命令失败会退回 `rg --files`**，两条路都失败才算失败。原先大仓库撞上 16 MB 输出上限会直接返回空清单，仓库地图就此消失。文件数超上限时截断并说明少了什么。
- **补丁式编辑**（`src/main/agent/unified-diff.ts` + `patch-tool.ts`）：新增 `apply_patch` 工具，模型给一份统一 diff，工具按上下文贴到文件上。内核的 `edit` 要求 oldText 在文件里逐字唯一，改一处也要把那一整段原文发回来（空白差一个字符就整次失败）；补丁只发改动的那几行加几行上下文。**行号是模型算的**，所以贴不上时先在附近 ±40 行找（上下文一致才算 ✓），仍找不到就报错并指出位置，让模型先 read 那一段再重发。写入走沙箱那套（路径判定 + 语法预检 + 授权闸门 + 原子写 + 审计），权限与留痕与 write/edit 完全一致。
- **目录快照是增量的**：每轮对话前后各做一次目录快照（`captureDirectory`），仓库大时这就是每轮几十秒的读盘与哈希。快照记住上一次的 mtime+size，**文件没变就直接复用**，只重算变了的文件。实测 3000 个文件：首轮 4.0 秒，次轮 0.5 秒。
- **差异渲染按改动点来**（`src/shared/diff.ts` + `src/renderer/content/review/DiffView.tsx`）：unified patch 先按 hunk 分段，界面**默认只显示改动的行**，上下文折叠成一行（可展开，也可一键全展开），改动点之间能直接跳转。行级 memo，翻页与折叠不重建整棵树；每页 500 行的上限不变，长 diff 依旧不会一次铺开。
  - 聊天里的工具卡（`CodeBlock` 的 diff 视图）同样折叠未改动的连续行：一次改动往往只碰几行，整份文件铺开既慢又看不出改在哪。
- **上下文瘦身（2.65.0，`src/main/agent/context-prune.ts`）**：走 Pi 的 `context` 钩子（每次 LLM 调用前可改消息，厂商无关；会话记录不动，界面与 `recall_history` 看到的仍是全文）。
  - **裁什么**：可重新获得且够大的工具结果（read / grep / find / ls / search_code / web_fetch / web_search / recall_history / screen_capture / bash，含图片）换成一行占位（原长度 + 怎么找回）。write / edit / apply_patch / plan / memory / MCP / 浏览器与看屏的结果原样保留 —— 它们的副作用从结果里看不出来。
  - **为什么是「粘性」推进**：提示词缓存按前缀逐字节匹配（2.62.0），每轮都改中间消息会把缓存打穿（缓存读只要原价一成，未命中要全额加重写）。所以只在未裁尾巴里的工具结果超过 4.8 万字符时推进一次，保留最近 12 条消息原样；裁过的永远裁、占位文本只取决于工具名与原长度 —— 两次推进之间前缀逐字节不变。
  - **工具面按场景收敛**：仓库索引里没有源文件（空目录、纯文档工作区）时不挂 `search_code`，也不给仓库地图（`projectOverview` 同时返回 `sources`）。有源文件的项目照常。
  - **已知边界**：只看得到「工具名 + 结果大小」，判不了结果是否还重要；bash 的占位会提醒重跑前先确认无副作用。Pi 自带 `tool_search` 扩展（按需检索工具）没有启用 —— 那是全局行为改动，要等第 4 条的评测闭环。
  - **裁掉的原文进本机索引**（2.68.0，`src/main/agent/output-index.ts`）：原文写进应用数据目录下的 SQLite（FTS5；词元切法与 `recall_history` 同一套，中文按二元组），模型用 `search_output` 按关键字找回来 —— 重跑既有副作用、也可能拿不到同样结果。索引存不进去时占位符改口说「用 recall_history 找回」，不骗模型说存了。
  - **日志与 JSON 这类先压一压**（`compressToolOutput`）：重复行折叠、头尾与错误行逐字留着；压不出收益（散文）就照旧换成占位符。
- **压缩摘要就是冷恢复的唯一凭据**：摘要里丢了什么，恢复后就得重新找一遍（重新 grep、重新读文件），延迟全花在这上面。所以 `COMPACTION_INSTRUCTIONS` 要求摘要像一份交接单：改过的文件路径、函数名、还没做完的事、已跑过的检查与结果。
  - 手动 `/compact` 由 TI Agent 把这份清单交给内核（`session.compact(交接单)`），用户自己写的重点也一并带上。
  - **自动压缩的提示词是内核自己的，扩展改不了**（`session_before_compact` 的结果类型只允许取消或自带摘要，没有注入指令的口子）。所以那条规则要求模型**每次改动都写清文件与函数名** —— 自动摘要读到的就是这些内容，状态照样能带过去。
  - 同一份清单里还带**项目的技术栈版本**（Node、TypeScript、React、Electron、Go、Rust edition、Python）：模型写代码要跟着项目实际用的版本走，版本认不出来就不说（猜版本比不猜更坏）。
- **语法预检（写前）**：`src/main/agent/syntax-check.ts` 在**写入之前**解析一遍，坏当场告诉模型 —— 坏文件不再落盘。**只在可靠的检查器上拦**：JSON（进程内解析）、JavaScript（`node --check`，ESM/CJS 都准）、Python（文档组件里的 python）。TypeScript 与 JSX 没有可靠检查器 —— Node 的类型剥离遇到 `enum` 就报错（实测确认），JSX 也不认 —— 只报告不拦：**误拦一次合法写入比漏拦一次语法错误更糟**。远端会话的文件在远端机器上，不预检。
- **模块路径解析检查**（`src/main/agent/import-resolve.ts`）：预检顺带查 import/require 的路径能不能落到具体文件 —— 相对路径按扩展名与 index 文件试解，解析不到就给同目录下**最接近的文件名**；包名依次查 `node_modules`、tsconfig 的 `paths`/`baseUrl`、pnpm workspace。**只报不改**：告诉模型「这个路径解析不到，最接近的是 X」，模型下一轮自己改 —— 比程序替它猜着改更稳。同一处问题只报一次，别把它反复顶回来。
- **项目＝目录**：项目是 `kind='project'` 的 workspace 条目，身份是条目 UUID，目录是其 `local_path`；可在工作区内新建，也可导入电脑上已有的文件夹（留在原处，重命名 / 移动真的动磁盘）。远程项目的 `local_path` 是远端 POSIX 路径。
- **仓库索引会剔除已删文件**（2.78.8）：合并时以本次列出的清单为准，清单里没有的旧条目直接丢掉（原来只增不删，删掉的文件一直能被 `search_code` 搜到）。后台补扫那种「只知道一部分」的场合不传清单，保持只增不删。
- **执行审计按天 + 按字节保留**（2.78.7 改）：保留最近 7 天，单日超过 8 MB 才从最旧的一端裁，并在文件开头留一条 `tool: 'prune'` 说明。**不再按条数裁剪** —— 旧策略「非文件类留 10 条」会把一次会话里的多数命令静默删掉，被拒绝的操作更看不见。设置 › 通用 › 执行审计 有「保留全部」按钮，标志文件放在审计目录旁边（`userData/audit/keep-all`）。
- **审计里的改前原文**：≤ 8 KB 才内联存进 `before`（回滚直接用它写回）；超过 8 KB 或文件名命中密钥类（`.env` / `id_rsa` / `*.pem` / `credentials` 等）只存 `beforeHash`，回滚会明确说「只存了哈希，无法回滚」。edit 与 write 分别记 `tool`，patch 也单独一种。
- **强制更新要么装要么退**：更新下载完成后弹模态对话框，选项只有「立即更新」和「退出 TI Agent」；**用户正在对话或有任务在跑时不弹**，等空闲了再弹（强制更新会关掉应用，不能把正在进行的活打断）。
- **会话 cwd**：项目会话是该项目的目录，随聊是私有目录，资料页会话用**工作区根**（与左侧目录树、与旧版通用会话一致 —— 原先用的是 courses 目录，页面上列的是工作区、模型读的是 courses，模型写出的文件不会出现在树里）。目录缺失时报错，**不静默换目录**（已落库的 cwd 也要查存在性）。
- **移除项目**：删除条目行并删除名下全部会话（含归档，JSONL 进回收站）；目录与文件不动，重新导入同一目录得到全新身份。项目上只有「归档会话」与「移除」两个动作，不设隐藏态。删除 SSH 连接时，名下远程项目按同一语义一并带走。
- **闪退要当成真问题查**：主进程里的未捕获异常与未处理的 Promise 拒绝会让整个应用退出（Electron 与 Node 的默认行为）——一次偶发的 IPC 失败就把用户正在写的会话带走，这是「对话/生成产物时闪退」最可能的机制。现在主进程兜住这类错误（记日志、继续跑），窗口全关时也不再退出（托盘常驻），渲染进程崩了会重载窗口（连续崩两次以上就停下并说明，多半是同一段超大内容把渲染进程撑爆的）。托盘是最后的入口：窗口没了点托盘会重新开一个。
- **渲染层的错也有出口**（2.78.9）：打包后的 GUI 没有控制台，渲染层的未捕获异常、未处理的 Promise 拒绝与 `ErrorBoundary` 捕获到的渲染期错误此前全部静默 —— 用户看到的是「点了没反应」，开发侧拿不到任何现场（`ErrorBoundary` 的注释一度写着「不做错误上报」）。现在三条路都经 `app:report-error` 送到主进程，落进与主进程同一个 `main-error.log`：载荷过 zod 校验并截断（消息 2 KB、堆栈 8 KB），渲染层 30 秒去重一次、主进程再按「同一种错一分钟一次」节流（节流表上限 200 键），避免一次渲染抖动把日志刷满。实现：`src/main/renderer-errors.ts`（验收 + 节流）、`src/renderer/lib/report-error.ts`（组装 + 全局监听）、`src/preload/report.ts`（通道）。
- **产出物默认保存**：启动清理只回收「没有任何会话引用、且放了一整天以上」的聊天附件 —— 刚放进来的附件可能还没发出去（草稿），删掉就等于丢了用户的东西。其余产出物（笔记、导入的文档、Agent 生成的文件）本来就落在磁盘上。
- **预览协议只放行条目内的资源**：`ti-resource://note-asset/<ref>?id=<条目 id>` 的 id 只能是条目 id —— 绝对路径会让「条目目录」变成任意磁盘目录，越界检查形同虚设（曾能读工作区外的图片）。协议失败时正文带真实原因（文件不存在 / 不是可预览文件 / 无本地目录），不再一律吞成空 404。
- **会话文件坏了不能再悄悄丢内容**：Pi 的会话文件是追加写的 JSONL，断电或进程被杀会在尾部留下半截；内核读的时候把坏行直接跳过，我们这层再读就只看到「少了最后一条」，界面甚至显示成空会话。`src/main/agent/session-file.ts` 在打开会话前先扫一遍：尾部半截先写临时文件、备份原文件、再改名替换（中途崩溃不会留下半截文件）。读会话失败时**如实报错并给出原文件路径**，不再返回空数组 —— 原先失败就返回空数组，界面看着像内容丢了。
- **崩溃时的紧急保存**：Pi 的助手消息在 `message_end` 才落盘，中途崩溃这一段就没了 —— 用户看到的是「模型没回话」。流式期按秒把已生成的文本写到 `userData/recovery/<会话 id>.txt`，启动时捡回并接在那一轮后面（文件先不删，用户真看到才清）。
- **运行状态落盘，崩溃后知道哪一轮没跑完**：`src/main/agent/run-state.ts` 在一轮开始时写一个标记文件（先写临时文件再改名）、一轮结束时删掉。进程被强杀、断电或崩了时标记留在原地，下次启动据此知道哪些会话断在半路：导航行给「已中断」徽标，打开会话时在断掉的那一轮上写明「上一轮没有跑完」，上下文本身仍在（会话文件是真相来源）。**不用数据库加列** —— 数据库格式一变，老用户的数据目录就打不开了（当前版本直接拒绝打开格式不同的库）。
- **批量代码分析挪出主进程**：`src/main/agent/analysis.ts` 用 `worker_threads` 起一个池子（核数的一半，最多 4 个），符号抽取在别的线程跑，主进程只做 I/O —— Electron 官方明确：阻塞 main 会冻结整个应用。调度交给 `src/main/agent/task-queue.ts`（并发上限、同键去重、错误隔离，一个批次失败不拖垮其它批次）。**只传路径不传内容**：文件内容的结构化克隆开销远大于扫描本身（实测慢 60 倍），所以让 worker 自己读文件。worker 起不来（打包后 asar 里取不到、开发期没构建）就退回主进程同步算 —— 慢一点，但不能没有；退回时控制台会说明，冒烟会显式验一次 worker 真的起来了，不许悄悄降级。
  - 规则表（`analysis-rules.ts`）是唯一来源：主进程与 worker 各打包一份，纯数据，两份不会跑偏。
- **试验功能有三项子开关**（设置 › 通用 › 试验功能）：总开关之外，`usage-cost`（用量与成本）、`context-strategy`（上下文策略）、`checkpoint`（自动检查点）各自独立。子项键缺失即视为开启（`savedExperiments` 逐键读），关掉一个不影响别的。
  - **用量与成本**：花费**默认按模型目录的官方费率自动算**（`model-capabilities.ts` 里的 models.dev 目录条目带每百万 token 单价，注册 Pi 模型时填进 `model.cost`，内核自己算本会话花费）；目录里的费率是美元口径，按固定汇率折成人民币并标成估算值（≈）。手填价格表（`src/main/settings/pricing.ts`，每行「模型id 输入 输出 缓存读」，单位元/百万 token，存 `workspace_settings` 的 `model-pricing` 键 —— **不动数据库 schema**）降级为覆盖：填了的模型按填的算，没填的走目录费率；目录里没有的模型只能手填。行为统计照旧。
  - **会话层的文件划分**（2.78.8 拆）：`session.ts` 只管生命周期、轮次与流式事件（1680 行，仍是最大的一个）；`session-messages.ts` 放「Pi 消息 → 界面消息」的投影与活动文案（纯函数，steps 由调用方传入）；`session-choice.ts` 放模型选择（用哪个服务商/模型/档位、用户钉死的模型被移除时怎么报）。拆分原则是**不共享状态**：投影与选择不碰 `Live` 实例，所以能独立出去；剩下那部分共享 16 个模块级 Map，拆它需要先做「状态归属 + 注入」，那是单独一轮的事。
- **行为统计口径**（`src/main/agent/session-stats.ts`）：工具调用数取自 `tool_execution_start` 事件（覆盖全部工具，含内置的）；检索与命中在 `search_code` 里记；**缺页＝模型要的证据没拿到**，三种口径：检索没命中、模块路径解析不到、目标文件读不到。
  - **上下文策略**：会话内多一个「压缩上下文」按钮（原先只能敲 `/compact`）；压缩前用 1.5 秒预算刷新一次仓库索引（`refreshRepoIndex`），压缩后的检索拿得到最新符号。**自动压缩的阈值可配**：内核的 `CompactionSettings`（`reserveTokens` 留多少余量、`keepRecentTokens` 保留最近多少原样）经 `SettingsManager` 传进去，设置里两个数字框可改，对新会话生效。
  - **上下文预算把窗口抬到模型真实上限**（`src/main/agent/context-budget.ts`）：窗口按「用户手填 > 预算档位 ∩ 模型目录里的真实窗口 > 默认 256K」取小。模型目录（models.dev 生成物）里 Claude Sonnet 5 / Opus 4.6+ 之类是 1M、Gemini 4 是 1M+，所以「跟随模型」默认就让 1M 模型按 1M 走；目录里没有的模型仍按 256K —— **假装一个模型有 6M 窗口只会换来服务端的 400**。最大输出也跟着窗口收（`maxTokens < contextWindow` 是配置层的硬规则）。
  - **上下文预算只有两档：默认 256K、最高 512K**（`context-budget.ts`）。原先的「跟随模型 / 1M / 6M / 12M」撤掉了：没有哪家的公开端点稳定支持单次发 1M 以上（Anthropic 的 1M 是模型默认且要服务商单独开），单次请求发不出去只会换来 400 —— 档位给到 512K 已经把「换个大窗口模型」这件事覆盖住了。窗口按「你手填的 > 档位与模型真实窗口取小」算；模型不在目录里就按档位走（不压回 256K，否则「调到 512K」看起来没生效）。实现是 `src/main/agent/memory-recall.ts`：记忆就是 Pi 的会话记录本身（JSONL 追加写，压缩不改写历史），不另存一份；检索是本机 BM25 关键词打分（中文按二元组，不引依赖、不联网），以 `recall_history` 工具挂给模型，提示词里另有一条规则告诉模型「要找早先的细节就搜，别凭印象编」。记忆预算之外的最老记录不再可召回，工具会如实说有几条被裁掉。
  - **记忆比窗口宽**：超出窗口的历史仍完整留在会话记录里，模型用 `recall_history` 按需召回（可召回的总量按窗口的 4 倍算）。shortcut: 4 倍。再宽就说明该分会话了，不是把一个会话撑大。
    - **召回整份索引（2.41.0）**：记录按分段读、整份过一遍，不再只读尾部 16 MB —— 16 MB 之前的历史以前压根没进过索引，模型怎么搜都搜不到。单条正文上限从 2000 字符提到 12000 字符（命中之后能看清原文）。解析整份 40 MB 的记录约 100 毫秒，可以接受。
  - **历史评测（2.66.0）**：`src/main/agent/eval/history.ts` + `scripts/eval-history.ts`（生成）与 `scripts/eval-history-run.ts`（跑）。每个任务 = 一个提交：在它的父提交上开工作树（`git worktree add --detach`，`node_modules` 用 junction 指回主仓，省掉每个任务装一遍依赖），让 Agent 在真仓库上做，再用这次提交碰过的测试文件当判据（`node node_modules/vitest/vitest.mjs run <文件>`）。
  - **只有「base 上跑不过、提交后跑得过」的提交才算任务**：base 上判据就过的（没有可验证的行为变化）与提交后仍不过的（判据本身不可靠）都丢弃。判据文件在 base 上缺一个就直接按跑不过算 —— 不能交给 vitest 判，它按子串过滤，缺的文件会被静默跳过，只剩 base 上本来就过的旧测试（这条规则抽成 `judge`，生成与执行两边共用）。
  - **实测**：本仓库最近 12 个提交里 6 个碰过测试文件，4 个成为有效任务（2.60.0 / 2.62.0 / 2.64.0 / 2.65.0），2 个按规则丢弃。
  - **已知边界**：任务描述只有提交信息（这个仓库是直接提交、没有 PR 描述），偏短；`eval/history/` 下的任务与结果由脚本生成，不入库。跑评测需要 `TI_AGENT_EXE` 与 `TI_AGENT_BASE_URL` / `TI_AGENT_API_KEY`（走环境变量：命令行上的 `--base-url <地址>` 会被 Chromium 当成要打开的网页）。
- **无头模式**（`src/main/headless.ts`）：`--headless` 不起窗口、不抢单实例锁（评测会并发跑很多个），跑一轮会话把结果打到标准输出，退出码即结果。**指令既能从命令行参数读，也能从标准输入读** —— 评测框架两种都用（Harbor 那一类「在容器里跑一个命令行代理」的跑法）。模型配置优先级：命令行参数 > 环境变量（`TI_AGENT_BASE_URL` / `TI_AGENT_API_KEY` / `TI_AGENT_MODEL`）> 应用里已存的服务商；**走环境变量时不写库**，评测容器里不会留下用户的配置。别人的参数（`--agent-env KEY=VALUE` 这类）不认也不报错：只吃掉「看着像 KEY=VALUE」的那个，免得把指令当成它的值。
  - **参数从 `--headless` 之后取**：开发态 `argv[1]` 是入口脚本路径，混着取会把脚本路径当成指令的一部分。另有 `--version`：只打印版本号就退出，不起窗口也不碰数据库 —— 评测框架要问版本时用得上。
  - 前提：Harbor 的容器是 Linux，我们的产品只出 Windows 包 —— 评测要在 Harbor 里跑，得另出 Linux 产物（见 §16，那是评测容器用的，不是面向用户的分发）。
  - **Harbor 适配器**（`eval/harbor/ti_agent.py` + 同目录 README）：按 Harbor 的 `BaseInstalledAgent` 契约写的 agent 适配器 —— 把 Harbor 解析出来的模型连接转成 `TI_AGENT_*` 环境变量，跑一轮 `ti-agent --headless --json`，输出落到 Harbor 的 agent 目录。接入 Harbor 要改它的两处：`AgentName` 枚举加 `TI_AGENT`、`factory.py` 加一行映射（README 里写了确切位置）。命令行的完整契约（指令来源、配置优先级、退出码、未知参数怎么处理）也写在那份 README 里，别的评测框架照抄即可。
  - **界面语言**（`src/shared/i18n.ts` + `src/shared/locales/en.ts`）：中文写在调用点（`t('key', '中文')`），英文放在语言包里，**包里没有的落回中文** —— 翻译没跟上时界面仍然可读，不必一次改完所有文案，也不用为此换 i18n 运行时。原生菜单与托盘在主进程（没有 React），共用同一个英文包（`menuLabels`）。启动瞬间读 localStorage 镜像（与主题、字号同一套做法），避免闪一下中文。
    - **检查脚本进质量门禁**（`scripts/check-i18n.ts`，`pnpm i18n:check`）：英文包与调用点的**占位符集合必须一致**（中文里的 `{{count}}` 写成 `{{coutn}}` 会原样渲染出来），语言包里没人用的条目会被挡下。做法参照 Electron + React i18n 的通行经验：分域放语言包、每种语言一张表、CI 里跑一致性检查、复数与数字格式按语言处理。
    - **覆盖率也进门禁（2.41.0）**：同一脚本统计渲染层还剩多少行**硬编码中文**（`t()` 调用点带中文兜底的不算），超上限就红 —— 翻译进度不再靠人记。另附 `node scripts/i18n-scan.ts [目录]`：按目录列出待翻译的中文字面量（引号里的字符串与 JSX 文本节点都算），翻译按目录一批批做，每批做完把门禁上限调低。
    - **批量改写与惰性求值（2.42.0）**：渲染层的硬编码中文按位置批量接进语言包 —— JSX 文本与属性、toast 的标题与描述、表单校验提示。key 由中文原文散列而来（`auto.<hash8>`），同一句中文处处同 key、语言包里一处译文。改写只动**展示文案的位置**：报错信息（`throw new Error`）、检索关键词与比较用的字符串一律不动（前者给维护者看，后者是中文检索词）。模块级的文案表（全局搜索的分组、输入框的快捷指令、引导页的两份条款）要写成函数在渲染时才求值 —— `t()` 在模块被导入时就定型，那时语言包还没从主进程加载；根组件订阅界面语言，切换时整棵树重绘，译文随之更新。
    - **模块级 t() 进门禁（2.44.0）**：`scripts/module-scope.ts` 按作用域判定一处 `t()` 是不是在导入时求值（不在任何函数体里就是），`scripts/check-i18n.ts` 见到就红。判据是词法扫描：注释与字符串跳过、模板字面量里的 `${…}` 当代码、`get x()` 与方法体算函数体。**这一条靠人记不住** —— 模块级文案表写错时界面不报错，只是切语言后一半新一半旧。
    - **协议串与 labelKey 的兜底不能翻译（2.44.0）**：三处由主进程写进数据里的中文标记（执行中断前缀、远端已存在、缺少 Git Bash）是渲染层识别主进程输出的钥匙，翻译了就认不出来；`labelKey` 的中文兜底同理 —— 查表用 `labelKey`，`label` 只是中文兜底（见 `navigation/entries.ts` 的写法）。这两类留在源码里，不进语言包。
    - **硬编码中文的统计口径（2.44.0）**：先整体剥掉注释与 `t()` 调用（**跨行也算** —— prettier 会把长调用折行，按行剔除会被折行骗到），再数剩下的中文行。上限随每批翻译调低。
    - **JSX 文本与模板字面量要按语法改写（2.46.0）**：JSX 文本节点（`<span>当前版本 {v}</span>`）不是字符串字面量，正则看不见；模板字面量里的 `${}` 会被朴素正则截断（`${a ? `，${b}` : ''}` 里的嵌套模板），把表达式拼进字符串。**改用 TypeScript 的语法树**：取 JsxText / JsxExpression 的孩子与 TemplateExpression 的各段，位置和原文都取自解析器。
      - JSX 文本的空白按 React 的折叠规则算（一行行去首尾空白，纯空白行丢掉，行间一个空格），否则中文兜底里的空格和实际显示对不上。
      - 塞不进翻译占位符的子节点（`{扫描中 ? <LoaderCircle/> : null}` 这种元素值）用类型判断拆出来，留在原位显示，不会被挪到句尾。
    - **`.ts` 里的文案也算界面文案（2.45.0）**：渲染层的 `.ts` 文件（更新流程、课表格式、MCP 逻辑、平台判断…）以前整批漏掉了 —— 第四批只扫了 `.tsx`。补齐后硬编码中文从 337 行降到 259 行。**检索索引的条目标题不翻**：它们只参与匹配（显示的是分区名），中文是检索词。
    - **模块级 t() 的判定要认得四种括号（2.45.0）**：多行函数签名的收尾行、参数里的类型标注、返回类型标注、箭头函数体 —— 判错就把函数体里的 `t()` 报成模块级，门禁立刻变红。判据是词法状态机（括号深度 + 关键字），不是正则。
    - **按显示文字比较要改按稳定键（2.45.0）**：开发者栏目原来按标题「开发者」找，标题翻译后英文界面就找不到那一栏了。改成按 id 找。
  - **界面字体与代码字体**（`src/shared/fonts.ts`）：设置 › 外观 里各一档，栈按「选中的 → 系统兜底」排，**逐字符回退**（拉丁字形用选中的字体，中文字形落到系统里的中文字体）。落到两个 CSS 变量：界面读 `--font-ui`，代码区（`font-mono` 工具类）读 `--font-code`；改完即时生效（`renderer/app/theme.ts` 的 `applyFonts`）。
  - **系统没装的字体自动下载**（`src/main/fonts.ts`）：字体栈只是「想要谁」，系统没装就下下来再注册 —— 不用管理员权限，也不往系统字体目录塞东西（下到应用数据目录的 fonts 下，删目录就干净了）。来源是 Google Fonts：CSS 清单取自 fonts.googleapis.com，文件取自 fonts.gstatic.com；**CSS 是远端内容，里面的地址一律重新校验域名**（只放行 fonts.gstatic.com），单个文件有 24 MB 上限，写盘先写临时文件再改名。系统自带的（Segoe UI、PingFang SC、Consolas…）没有下载源，装不上就落回兜底。
    - 渲染层用 FontFace 对象而不是 CSS `@font-face`：**Chromium 不允许 file:// 页面用 CSS url() 从自定义协议取字体**（报 NetworkError），取回字节再构造 FontFace 才work。协议那一路是 `ti-resource://font/<文件名>`（只放行应用自己起的文件名，带 CORS 头）。
    - 中文一个字重约 10 MB：思源黑体与思源宋体只取常规与粗体两个字重，其余字重由浏览器合成。shortcut: 两个字重，要全套字重得上游出子集包。
    - 中文等宽（Sarasa Mono SC、Noto Sans Mono CJK SC）没有可下载的开源版本：那一档下的是拉丁的 Noto Sans Mono，中文字形仍靠系统里有没有装那两款。
  - **计划状态与项目记忆（长程任务不丢目标、跨会话不丢结论）**：`src/main/agent/notes.ts`。计划是会话级文件（`userData/notes/plan/<会话 id>.md`，人可读），模型用 `plan_update` 写；每轮由 `before_agent_start` 钩子现取一次注入 `session_state` 节（**节名必须是小写 ASCII** —— 内核对自定义节名校验 `^[a-z][a-z0-9_-]*$`，中文名会被丢掉；内容可以是中文）。记忆是项目级文件（`userData/notes/memory/<项目>.md`），模型用 `memory` 工具追加与读出。两样都是「状态存在上下文之外，需要时读回来」——照 Anthropic 的文件化记忆（memory tool）做的，跨会话复用同一份项目记忆。
    - 计划与记忆这一层不碰 Electron（存储根由调用方传入），所以评估脚本与单测能离线跑。
    - 记忆补的是「查清了什么」，不是「发生过什么」：前者跨会话有用，后者会把上下文灌满。
    - **决策与教训（2.68.0）**：记忆工具多一个 `reflect` 动作 —— 模型把已查清的事实归纳成几条结论，单独存一份（`notes/memory/<项目>.lessons.md`），原始条目保留。流水用来查证，教训用来照做；`view` 时一并给出。
  - **工具被拦要给可走的路**（`sandbox.ts`）：路径或命令被权限拦下时，报错带上允许的目录与下一步。只说「被拦截了」的话模型只能猜着绕，多一个来回就多花一轮 token —— 画字写到工作区外被卡住就是这么拖出来的。bash 侧早有「同一个错不犯第二次」的机制，read/write/access 这次补齐。
  - **轨迹级评估**（`src/main/agent/test/agent-eval.test.ts`，`pnpm eval`）：用脚本化的模型跑真实会话，断言模型**实际看到**的提示词与**实际走出的**工具调用序列。与单元测试的分工：单元测试问「某个函数算得对不对」，评估问「把模型放进真实会话跑一遍，它看到什么、做了什么」。参考 GitHub 上的 `xy9iao/trajectory-eval-harness`（给中间推理步打分而不只看最终输出）、`zky001/agent-eval-platform`（参数化 mock 环境 + 确定性状态打分）、`K-Divyasri/agent-trajectory-eval-harness`（tool-call / recovery / efficiency 指标）与 `kdmbhushan/agentic-eval-harness`（规格驱动的轨迹断言）。
  - **独立规划器**（`src/main/agent/planner.ts`）：`plan_task` 工具把规划交给一个**干净上下文**的只读子代理 —— 主会话的对话历史会把规划带偏（聊得越多越顺着刚才的话往下写），子代理查清现状后交回结构化计划（目标/约束/可验证的步骤）。三种用法：首次规划、执行中重规划（带上一版与已完成）、失败后回溯（带失败信息，先分清是计划错了还是执行错了）。计划写进会话的计划文件，下一轮就在提示词里。子代理那层（干净上下文、只读、同权限、防递归）是现成的，规划器只是换一个系统提示。
  - **外部数据集按「包」接进来**（`src/main/agent/eval/pack.ts`）：包是用户自己导出的 JSON（任务 + 初始工作区 + 评分项），跑法 `TI_AGENT_EVAL_PACK=<包文件> pnpm eval:live`。**不把别人的数据集塞进仓库** —— SWE-bench 这类每条任务都带着上游仓库的代码与许可（各仓库不同），数据集本身也常标注「仅供评测」，塞进来等于替用户做了许可决定。
  - **数据集与运行器的调研（2026-11）**：真正该接的是 **Harbor**（`harbor-framework/harbor`，Apache-2.0，Terminal-Bench 2.0 的官方 harness）：20+ 数据集适配器（SWE-bench / SWE-bench Pro / SWE-Smith / SWT-Bench / Aider Polyglot / LiveCodeBench / CompileBench / GAIA / τ²-bench / LongBench…）、Docker 与云端环境（Daytona/Modal/E2B）、**轨迹按 ATIF 导出**（`harbor traces export`）—— 这就是「在线学习」的 rollout 来源。Pi 已有官方适配器（`badlogic/pi-terminal-bench`），但它跑的是 pi CLI，不是我们的桌面应用；要让 Harbor 跑 TI Agent，得先给应用加无头模式（另说）。其他值得知道的：`THUDM/LongBench`（★1252 MIT，长上下文）、`xiaowu0162/LongMemEval`（★1186 MIT，ICLR'25）与 V2、`snap-research/locomo`（★1255，长期对话记忆）、`likaixin2000/ScreenSpot-Pro-GUI-Grounding`（★398 MIT，高分辨率 GUI grounding）、`OSU-NLP-Group/UGround`（★321 MIT，ICLR'25 Oral）、`sierra-research/tau2-bench`（★2367 MIT）与 `amazon-agi/tau2-bench-verified`、`aymeric-roucher/GAIA`（★153）、`NirDiamant/Agent_Memory_Techniques`（★1130 Apache-2.0，30 个可跑的 notebook）、`qiqihezh/agentic-grpo-longhorizon`（★265，长程多工具的 GRPO 坍塌修复）、`relai-ai/Continual-Learning-Terminal-Bench`（★8，持续学习评测）、`hallieren/substack-data`（judge 校准）、`FreakyAdy/EvalGuard`（★4 Apache-2.0，不改基准就包一层）。
  - **轨迹打分与台账**（`src/main/agent/eval/`）：`score.ts` 按评分项给一条轨迹打分 —— **产出在不在**（读工作区里真实存在的文件，不信模型的自述）、**验证过没有**（有没有跑过检查命令）、**用没用计划**、**绕了多少步**；布尔项之外还能写**多档达成度**（`levels`：每档有分数与说明，取轨迹实际达成的那一档 —— 做了一半和做完了，分不该一样）；台账（同一个 `score.ts` 里）把每次结果追加到 `~/.ti-agent-eval/history.jsonl`，跨版本可比，并记下**第一次需要人工干预落在第几步**（验证命令没过且模型自己没救回来、工具连着失败、评测跑挂；这一轮没有就写 null，老行没这个字段当没有）。`pnpm eval:live` 用真实模型跑真实任务并与上一次比（退步超过 0.2 就红），`pnpm eval:feedback` 记人工反馈（自动分看「做出来没有」，人看「做得对不对」—— 差值就是模型学不到的那部分）。
  - **环境探针与截图**（`env-probe.ts` / `screen-capture.ts`）：沙箱管得住的是**写与执行**，读的面本来就该放开 —— 模型看不到系统路径、装了什么字体、网络通不通，就只能靠猜，猜错的代价是改错文件。`env_probe` 只报事实（版本用固定参数的子进程查，网络只做 DNS 与 TCP 探测，不发内容）。`screen_capture` 把画面**直接放进工具结果**（内核的工具结果支持图片块），不落盘、不抢焦点；控件树读不出元素时（画布、自绘控件）先看屏幕，认不准就用 `region` 截那一小块放大复核 —— 这是 UI grounding 的常规做法（先粗定位、再放大）。
  - **自动检查点**（`src/main/agent/checkpoint.ts`）：每轮结束在独立 ref（`refs/ti-agent/checkpoints/<会话 id>`）上留一份工作区快照。三条底线：**不进用户的分支历史**（`git log` 里看不到）、**不动用户的工作区与暂存区**（快照用临时 `GIT_INDEX_FILE` 造）、**不动用户的 HEAD**（检查点是自己的提交链）。恢复只改工作区文件（`git restore --worktree`，不带 `--staged`），恢复前列出会动的文件让用户确认；**检查点之后新建的文件不会被删**（删用户文件的风险高于留着）。未跟踪文件超过 3000 个就跳过打点（多半是没忽略 `node_modules`，整体打包会拖死主进程）。
    - **验证没过的检查点会被标出来**：标签后缀「（验证未通过）」—— 用户一眼知道哪份快照是坏状态，回退到上一份即可（检查点与执行-验证-迭代因此合到一处）。
    - 已知上限：快照里的行尾按仓库自己的 `core.autocrlf` 归一化 —— 恢复出来的文件行尾可能与打点那一刻的工作区不同（内容一致，行尾可能不一致）。
  - **执行-验证-迭代（`verifier`）**：一轮改完代码后自动跑一遍项目自带的验证（Node 看 package.json 的 test/typecheck/check，Python 看 pytest，Go 看 cargo/go test），没通过就把失败结果作为「只给模型看」的消息交回模型改，改完再验，最多两轮。命令由 `src/main/agent/verifier.ts` 认，认不出就不做这个回路 —— 用户的项目可能压根没有测试。
    - **多条命令并行跑**（CI 矩阵的思路）：总耗时是最慢的那条，不是几条加起来。
    - **喂回模型的是「像错误的那几行」**：整段日志塞进上下文既贵又淹掉重点，摘要只留错误行及其上下文（上限约 2000 字符）。
  - **试验功能一律默认关闭**：总开关与每个子项键缺失即关闭，要显式打开才有。侧边栏 Git 是唯一「一次渲染就是 N 个项目、每个项目一次 git 调用」的子项，默认关最省事。
  - **侧边栏 Git（`git-sidebar`）**：项目名旁显示当前分支、工作区改动条目数与相对远端跟踪分支的领先/落后（只读本地记录的上游位置，不联网 fetch），点开看未提交改动；检查点列表与未提交改动在同一处（审阅页）。**这是唯一默认关闭的子项**（键缺失即关闭，要显式打开才有）：侧边栏一次渲染就是 N 个项目，状态是每个项目一次 git 调用，所以默认不查。状态按项目缓存 10 秒；改动数读不出来时给 null 而不是 0（别把「没读到」说成「干净」）。
  - **这一轮的做法与出处**（GitHub 上找到的成熟做法，借鉴而不整装）：
    - 用量与成本参考 `getagentseal/codeburn`（按模型/项目/任务拆 token 与花费）、`xiufengsun/TokenTracker`（本地优先的用量追踪）、`Angelyeye/dsh-cost-tracker`（人民币计价）。**关键收获**：费率不该让用户手填 —— 官方目录里本来就有，于是直接读目录（`BerriAI/litellm` 的价格表与 models.dev 同源，目录已随内核打包，不必联网取）。
    - 上下文策略参考 `stainless-code/lossless`（近期内容原样留着、老的换成可导航的摘要）与 `penfieldlabs/PENpi`（FIFO 窗口代替一刀切压缩）—— 对应内核的 `keepRecentTokens`；工具结果裁剪与 token 预算分配器属于内核上下文组装的活，本轮不做。
    - **把上下文做大这轮查的是官方口径**（2026-11）：Anthropic 的 1M 已是 **默认**（Sonnet 5 / Sonnet 4.6 / Opus 4.6+ 等，不需要 beta 头，标准定价），其它模型 200K；**服务端压缩**（beta）让对话能**越过上下文窗口限制**继续；**上下文感知**会自动把 `<budget:token_budget>N</budget:token_budget>` 与剩余额度注入系统提示；**context editing** 负责清理旧工具结果与思考块；「context rot」说明 token 越多准确率与召回率越低（所以大窗口不等于更好的结果）。Gemini 侧是 1M+（Gemini 4 的 1M 由输入/思考/输出共享），官方也明确「不需要的 token 就别传」。
    - GitHub 上的可借鉴项目：`xhluca/session-migrate`（18 个 harness 的会话迁移）、`Meirtz/Awesome-Context-Engineering`（上下文工程综述）、`Windy3f3f3f3f/how-claude-code-works`（Claude Code 上下文工程剖析）、`Don-Works/pi-context-budget`（Pi 扩展：裁掉旧思考块与过期工具输出）、`gordonbrander/pi-memory-blocks` 与 `joshuadavidthomas/opencode-agent-memory`（Letta 风格记忆块）、`HiAgent2024/HiAgent` 与 `TiMEM-AI/TiMEM`（长程任务的层级记忆）、`ACE`（自演化的上下文 playbook）。共同结论：**超过模型窗口靠分层与召回，不靠把数字调大**。
    - 检查点与侧边栏 Git 参考 OpenHands 的 MicroGit（影子仓库）与 aider 的 `/undo`：**共同点是「不污染用户历史」**，所以检查点继续挂在独立 ref 上；统一到一处的是「一个 git 面板看全貌」与「验证失败标出坏快照」。
    - 执行-验证-迭代参考 SWE-agent / OpenHands 的验证回路：验证必须独立于模型自己说的「改好了」，失败要带机器可读的结果交回模型。
    - 清除缓存参考各类缓存清理器的做法：**先说清清掉会失去什么，再让用户点**；于是按类目（界面缓存 / 崩溃日志 / 仓库索引）列出占用与说明，每类能单独清，也能一次全清。
    - 定时任务参考 `jolocity/cursor-agent-scheduler`（用 cron 调度 AI 提示词）与 `agent_executive_engine`（SQLite 任务跟踪 + cron）：任务要有名字、提示词与时间（一次或定时），到点自己跑。
- 会话的完整记录是 Pi JSONL，SQLite `sessions` 只是索引；renderer 看到的是 Pi 消息的投影。会话归属在创建时确定，不从当前工作台推断。
- **上下文是 pull 模型**：@ 引用是会话 cwd 下文件的绝对路径，模型自主 read。引用以 token 内联在文本里，因此没有数量上限；附件是另一套 count（上限 5）。
- **聊天文档附件**只传本地文件引用，由 document-reading skill 按需解析；二进制不按 UTF-8 注入提示词，不复制进项目。远端项目访问不到本机解析组件，发送文档附件会提示切换本机会话。
- **会话命令**（`/compact`、`/reload`、`/name`、`/new`）由 TI Agent 自己实现，Pi 的 slash command 只在它的终端界面里。优先级与会话命令同名的扩展命令不列进候选，自定义指令也不许与之同名。命令不是一轮对话，不写用户消息、不改标题、不记文件变化。
- 编辑重发在 Pi 会话树上分支，旧分支保留在 JSONL。

## 4. 远程项目

把远端 Linux 主机上的目录登记为项目。**本地内核 + 远程执行**：内核、模型密钥、会话 JSONL、skills 与系统提示都在本地，只有工具执行、终端、目录读取与文件预览落到 SSH 远端。

- **helper 是唯一通道**：工具调用、目录树、预览、上下文镜像、@ 候选与端口发现全部经远端 helper（`ssh -L` 隧道 + 远端 `127.0.0.1` 上的 HTTP），没有一次性 ssh 的退路。helper 是 Go 静态二进制，放在 `~/.ti-agent/helper/<版本>-<sha8>/`，在远端常驻。端点、任务与生命周期规则见 [helper/README.md](../helper/README.md)。只支持 Linux amd64/arm64；`$HOME` 禁止执行（noexec、只读挂载、SELinux）的服务器不支持，向导会给出分类过的原因并停在「连接」。
- **ssh 的职责**收窄到引导 helper、连接自检、目录选择器首页的主目录解析与终端 `ssh -tt`。**System32 那份 OpenSSH 可能是旧版本**（Windows 本机实测 System32 为 9.5p2、Program Files 为 10.0p2），排障时先确认实际生效的是哪一个。
- **任务接回**：命令以任务运行，按客户端生成的 id 去重，断线后按字节偏移续读输出并拿到真实退出码。断线期间超出缓冲的部分接不回来，工具输出里会补一行说明。取消必须显式调用——断开连接已经不会终止任务。
- **路径归一化是最容易静默改错文件的点**：工具在调用 operations 前用宿主 `node:path` 解析参数，Windows 本机实测 `path.resolve('/home/u/proj','src/a.ts')` → `E:\home\u\proj\src\a.ts`。operations 只对 Windows 形态去盘符、转分隔符，原生 POSIX 路径不套用这些规则。
- **本地不碰远端路径**：远程项目内禁新建 / 重命名 / 移动，目录不进本地扫描也不 `fs.watch`。远端条目 id 是「项目 id + 远端路径」，两台连接上的同路径目录不会混。
- **认证**：TI Agent 不存任何口令，密钥走 ssh 自身的 `~/.ssh/config` 与 agent，主机指纹不自动接受。
- **ssh 一次调用一个子进程，没有多路复用**。并发握手太多时主机会直接断开，所以 `pnpm test:remote` 必须串行；App 侧日常调用都走 helper 的一条隧道，只有引导与重连才付 ssh 握手。
- 远端一个版本一个实例：重启与重连都复用它，升级 helper 版本才新起一个。多台电脑以同一 SSH 用户连同一台服务器时共用实例，任务互相可见。
- **不做**：远端文件写回与编辑器内保存；远端 PPTX 内嵌预览；远程会话里的 ti 领域命令；JS 扩展宿主；远端 MCP 端口转发。

## 5. 媒体视图

- **没有账号，也不联网**：视图页列的是工作区里已有的视频与图片。主进程递归扫描存储目录，按扩展名白名单收录（视频 mp4/webm/mov/m4v/mkv/avi/ogv；图片 png/jpg/jpeg/gif/webp/bmp/svg/avif/ico/tif/tiff/heic/heif），按修改时间倒序，上限 1000 条。
- **项目归属**：取本地项目目录，用「文件路径相对项目目录的前缀」匹配，命中多个取最深的一个；工作区根下的顶层文件没有归属项目。
- **预览走既有协议**：地址形如 `ti-resource://media/<id>`，复用预览协议的 Range 支持以支持拖动；id 先做路径校验（拒绝 `..`、反斜杠与空段），解析后仍须在扫描根内且扩展名在白名单内。
- **已知边界**：用「链接文件夹」登记到存储目录之外的项目、以及换存储目录之前的旧目录，里面的文件不会出现在列表里。

## 5.1 实时看屏

「让模型实时看见屏幕」移植自 [SAOS-3624/dsh-see-now](https://github.com/SAOS-3624/dsh-see-now)（Apache-2.0，许可与 NOTICE 在 `vendor/dsh-see-now/`，改动说明见同目录 README）。判定与拼图在渲染进程，主进程只收成品图。

- **采集在离屏窗口里**：一个 `offscreen: true` 的 BrowserWindow 加载 `src/renderer/capture.html`，用 `getDisplayMedia` 拿流（主进程 `setDisplayMediaRequestHandler` 按显示器序号替他选，用户不用面对系统选择框）。窗口不画到屏幕上、不抢焦点、不占任务栏。
- **抽帧用定时器，不用 `requestVideoFrameCallback`**：rVFC 要等页面合成才触发，而合成又要等有东西变化 —— 拿它当时钟会自己把自己锁死（第一帧之后再也不回调）。定时器在离屏窗口里照常跑，实测 125ms 一跳不抖。
- **判定与拼图在 canvas 里**：变化分（64×36 网格降采样 → HSV → 加权绝对差，色相按环形算、低饱和降权）与留帧的三条判据（地板 / 尖峰 / 积分）在 `src/shared/screen-frames.ts`；拼图的排布与等比居中在 `src/shared/screen-pack.ts`。canvas 只有渲染进程有，主进程没有 PNG 编码器，自己写一个等于白背一个库。
- **判定滞后一帧**：尖峰要下一帧才能确认（持续变化不该被切成一块块），所以 `createFrameSelector.push()` 返回的是**上一帧**的判定，画布用两张轮着画。
- **两条旋钮**：质量档位（采样帧率与单格大小）与节奏档位（切点门槛 20/12/7，叫醒间隔 30/15/8 秒，取自上游 `PACES`）。另加一档 `fine`（门槛 7 + 局部判据）：上游那三档是按「整屏换了画面」标的（12 分 ≈ 14% 的画面整个变掉），桌面上的小变化摊到全屏平均里就没了 —— `fine` 另数「有多少格明显变了」，12 格（≈ 屏幕面积的 0.25%）就留帧。光标移动只动 1 格、终端多打一行字动十几格，分得开。
- **后台唤醒模型**：画面变了以后主进程用 Pi 的 `sendCustomMessage(..., { triggerTurn: true })` 把拼图递给会话，模型自己醒过来接着回话。消息不冒充用户发言（`display: false`，界面上不多一条气泡）。
- **看屏结果窗**：模型这一轮说完后，弹一个置顶小窗（`src/renderer/peek.html`）显示它看到的那张图与结论，20 秒后自己收起、不抢焦点。设置 › 通用 › 看屏里可以关。朗读用系统自带的 TTS（Windows 是 PowerShell 的 `System.Speech`，macOS 是 `say`，Linux 是 `spd-say`），文本走子进程环境变量，不拼进命令行；默认关。
- **授权闸门**：画面会随请求发给模型服务商，所以开看屏与 peek 都要过一次 `screen` 授权（智能授权下也问）。
- **界面元素列举**（2.68.0，`src/main/agent/screen-elements.ts`）：读前台窗口的 UI Automation 元素（名称、控件类型、屏幕坐标），模型在截图里看不清时先定位，再让 cua-driver 去点。借系统自带的 PowerShell 调 UIA（Node 侧没有现成绑定），**不引新依赖**；**只读不点** —— 点击仍归 cua-driver，我们不注入鼠标。读的是本机界面结构，与截图同一性质。
- **已知边界**：没给桌面捕获权限时 Electron 可能静默给纯黑帧 —— 采集页会探第一帧是不是全黑并如实报出来；Windows 上一般是被遮挡、显示器在休眠或显卡驱动不给权限。

## 5.2 语音输入

输入框里的麦克风按钮：录一段 → 转写成文字 → 插进输入框（可以改了再发）。

- **采样在渲染进程**（src/renderer/content/chat/voice-input.ts）：`getUserMedia` + `ScriptProcessorNode` 直接拿 PCM，省掉「先录成 webm 再解码回 PCM」这一圈；麦克风接的是增益为 0 的节点，用户不会听见自己的回声。
- **格式统一成 16 kHz 单声道 WAV**：Windows 自带识别与各家转写接口都吃这个格式，一条录音两条路都能用。
- **两条转写路径**（src/main/agent/voice.ts）：先走服务商（OpenAI 兼容的 `POST {base}/audio/transcriptions`，multipart 上传，用会话当前的服务商），失败或不支持时退回 Windows 自带识别（`src/main/agent/windows-asr.ts`，PowerShell + `System.Speech` 的听写语法，本地离线）。退回时把原因一并告诉用户 —— 音频发给了谁、用的哪条路，要说清楚。
- **转写模型名可配**（设置 › 通用 › 语音输入，默认 `whisper-1`）：服务商的转写接口各家叫法不同，写死了必然有一家不对。
- **转写服务地址可配**（2.57.0，设置 › 通用 › 语音输入）：留空＝用当前模型服务转写；填了就只用它 —— 本机地址就是用自己的显卡跑转写，音频不出本机。**填了独立地址就不带鉴权头**：那是用户自己的 ASR，把聊天服务商的密钥发过去等于泄露。填了地址也不必先配一个聊天服务商，转写与聊天各走各的。
  - **whisper.cpp 的 `/inference` 一并接了**：它不是 OpenAI 兼容接口（只有 `/inference`），但收同样的 multipart `file` 字段、也回 `{text}` —— 同一段代码收两种服务。地址候选按顺序试：`{base}/v1/audio/transcriptions` → `{base}/audio/transcriptions` → `{base}/inference`（base 带 `/vN` 时只试第一个）。候选返回 200 但没有 `text` 字段时**继续试下一个**，别在这里就判死。
- **转写之后可以润色**（2.52.0）：转写出来的口语交给模型整理一遍，四档 —— 关闭 / 轻度（去口头语、补标点）/ 提示词（整理成一段能直接贴给模型的提示词）/ 正式（邮件报告口吻），外加一段自定义风格提示词。润色只做清理，不替用户作答；**润色失败就用原文并说明原因**，用户说过的字一个都不丢。
  - **思路借鉴 OpenLess**（[github.com/Open-Less/openless](https://github.com/Open-Less/openless)，AGPL-3.0）：它的招牌能力就是「转写 → AI 润色 → 落在光标处」，还带词典热词与可切换的风格包。**只借设计思路，没有复制它的代码** —— AGPL-3.0 与本项目的 GPL-3.0-or-later 分发不兼容（GPLv3 与 AGPLv3 是不同许可），仓库规则也要求来源与许可不兼容的代码不得进仓库。
  - **词典热词**（一行一个专有名词）：转写请求带 `prompt` 字段（Whisper 兼容的那套），润色提示里也列一遍；服务商不认这个字段时会自动退回不带热词再问一次。
  - **没做的**：系统级全局热键与「插入到任意应用的光标处」（OpenLess 的 Tauri 宿主 + 系统级注入）、流式逐字插入、风格包市场（要自建后端）、本地 ASR 模型管理。输入框就在本应用里，全局注入那一套要另一套权限与注入实现，收益不抵复杂度。

## 5.3 内置浏览器

模型能自己开网页、读页面、点按钮、填输入框、按键、截图（`browser_use` 工具）。

- **不引浏览器二进制**：页面容器用 Electron 自带的 `WebContentsView`，抽取与操作靠注入页面的脚本完成 —— Playwright / Puppeteer / Lightpanda 都要额外带一份浏览器二进制，Electron 本来就是浏览器。**没有新增任何依赖。**
- **动作模型**：先把页面里的可交互元素列成一张带编号的清单（`0: button 「提交」`），模型说「点 3」就点第 3 个。编号靠往元素上写 `data-ti-agent` 标记实现（页面挪了也不会点错人）。与 browser-use、chrome-devtools-mcp 一个路子。
- **页面脚本单独成文件**（`src/shared/browser-page.ts`）：那些脚本要原样跑在目标页面里，还要能被 jsdom 单测直接执行 —— 逻辑写错了要能当场发现，而不是等真去点网页。
- **窗口结构**：一个普通窗口装「地址栏外壳」（`src/renderer/browser.html`）+ 一个子视图装目标页面（地址栏 44px，子视图摆在其下）。目标网页**不给 preload**，拿不到应用的能力。
- **截图要窗口可见**：子视图要有合成表面才截得到（`capturePage` 报「没有可用的显示表面」），所以隐藏状态下截图会失败。
- **授权闸门**：打开网址前过一次 `screen` 授权 —— 页面内容会随请求发给模型服务商。

## 6. 应用内更新

Windows 一套：`electron-updater` + `electron-builder` 的 NSIS，不自行实现版本比较、差分下载或安装器。其余平台直接返回 `unsupported`，不注册检查、不调用更新器。

- 更新源是自有 CDN 上的 Generic provider，读取 `latest.yml` / `latest-mac.yml`；客户端不解析下载页 HTML，固定 latest、拒绝预发布与降级。CDN 由独立侧同步，**CI 不持有 CDN 凭据**；同步时安装包与 blockmap 必须先于元数据就绪。
- 差分更新是尽力而为：缺少缓存、旧 blockmap 或差分失败都退回全量下载。SHA-512 校验由更新器完成。
- **进度 100% 只表示传输完成**，仍要等校验与安装准备，界面此时应显示「正在校验并准备安装」。总大小未知显示「—」，百分比向下取整，避免未完成时提前显示 100%。
- **强制更新**：`autoDownload = true`，检测到新版本就自动下载，不用用户点「下载更新」。`autoInstallOnAppQuit` 仍为 false —— 安装必须用户确认。
  - 弹窗只给「立即更新」与「稍后再说」。后者**只推迟到下次启动**（标记落在 `workspace_settings`，下次启动 5 秒后重新准备并再弹一次），不是无限期跳过。
  - **更新前自动备份**：`src/main/update/backup.ts` 的 `backupBeforeUpdate()` 在 `beginInstall()` 里调用，把数据库一致快照（`VACUUM INTO`）+ 工作目录 + 技能复制到 `<工作目录>/更新备份/更新前备份 <版本> <时间>/`。
  - 备份失败**不阻断更新**（否则等于谁都更新不了），但失败会如实上报，界面显示「这次没备份成」。
  - 复制工作目录时要跳过「更新备份」自身 —— 备份目录就在工作目录里，不排除会把自己复制进自己。
- 安装前保存笔记、聊天草稿与工作台布局；运行中的 Agent 或保存失败都要阻止安装并保留确认入口。
- 安装调用 `quitAndInstall`，终端任务会结束且**不能恢复**。
- 更新后首次启动的「更新内容」弹窗（`renderer/features/release-notes/`）以 `?raw` 内联 `CHANGELOG.md`，取每个已发布版本的条目，跨版本升级合并显示区间内各版本。首次安装只记录不弹，冒烟模式不弹。**没有额外的小节或标记**——条目本身就是弹窗内容，这也是 CHANGELOG 要保持简短的原因。
- 尚未配置 Authenticode 签名。SHA-512 只验证文件与元数据一致，不能替代发布者签名。

## 6.1 通知中心对接上游网站后端

Canvas 下线后通知中心没有数据源了（`todo_items.notice_at` 只由 Canvas 作业同步写入），铃铛保留但列表恒空。**已实现**：服务端契约冻结，客户端见 `src/main/notifications/remote.ts`；原方案文档 `docs/notification-backend-plan.md` 保留作背景（**其中的 `href.kind` 是旧设计残留：服务端下发的 `href` 就是普通字符串**）。

要点：

- **服务内置，界面上没有可改的地方**：服务地址与访问令牌是代码里的常量（令牌只做了一层混淆，不以明文出现在二进制里，也绝不入日志）。请求只带一个本机随机安装标识，**不发送会话、资料、模型密钥或任何本机内容**；没有账号体系。
- **只读**：服务端下发什么客户端存什么，不改内容；已读状态只存本机（`read_at`），不回传服务器。
- **本地存储是真相源**：落库在 `remote_notifications` 表（v8→v9 迁移），离线也能翻历史；最多留 500 条，超出的删最老的。
- **按 id 去重**：服务端返回 `createdAt >= since`，等于游标的那条会再返回一次，所以只靠 id 去重（`ON CONFLICT(id) DO UPDATE`），重复拉取不产生副本。
- **状态码处理**：`401`＝令牌失效，**停止再发请求**（服务端说 401 就是 401，重试只会一直被打）；`429`＝按 `Retry-After` 退避；网络与 5xx 静默重试，不打扰用户。
- **严格校验**：id 形如 `ntf_` + 16 位 hex、标题与正文有长度上限、severity 只认三种、`actions` 最多 3 个；**`href` 与 action 的 url 只放行 http/https**（别的协议一律丢掉），正文按纯文本渲染（不解析 Markdown/HTML）。
- **不轰炸**：只有 `warning` / `critical` 强提示（info 安静地待在铃铛里），桌面弹窗每小时最多 5 条；本地刷新每分钟一次，远程拉取每十分钟一次（用户手动点刷新才立刻再拉）。
- 已有的 UI、IPC、免打扰、桌面通知全都还在且能跑，接后端主要是**补数据源**，不是重写。

## 6.1 内核性能与缓存

Pi 内核（`@earendil-works/pi-coding-agent`）的**本地处理不是瓶颈**：实测每轮稳定在 14ms（首轮 287ms 含 JIT 预热），请求体随历史只涨 1.2 倍（Pi 自带 prompt cache 前缀复用在工作）。**慢的是模型与网络，不是内核。**

真正能省的是**每轮请求体**与**缓存命中率**。system 消息按 Pi 的固定节顺序组装：

```
preamble → tools → rules → docs → addendum → project_context → skills → cwd → 自定义节
```

缓存前缀匹配是**精确且顺序**的：静态在前、动态在后，且前缀要够长（各服务商门槛 1024 token ≈ 4KB 字符）。三条约束：

| 约束                       | 违反的后果                               |
| -------------------------- | ---------------------------------------- |
| 静态内容在前，动态内容在后 | 动态部分一变，后面所有内容的前缀缓存全废 |
| 前缀 ≥ 1024 token          | 不够门槛，整段按全价算                   |
| 工具定义不随用户变         | 同上，tools 在最前面，一变全废           |

**TI Agent 的三条对应做法**：

1. **Skill 描述截断**（`clampSkillDescription`）：Pi 把每个 skill 的 description **全文**拼进提示词、不截断 —— 实测 18 个 skill 吃掉 6.8 KB，占 system 消息的 47%。截到 200 字符后，描述仍够模型判断「该不该用这个 skill」（正文仍按需 read 全文）。
   - 截断按**转义后长度**算：Pi 拼进 XML 时会把 `& < > " '` 转义成一个字符变 4~6 个，先按原文长度截会超限。
2. **动态内容挪到最后**：项目上下文、用户自定义指令会随会话变，放进 `addendum` 会毁掉后面 skills 节的缓存。改放进**自定义节**（Pi 把自定义节排在所有内置节之后），静态的产品说明与命令清单留在 `addendum`。
3. **开启缓存预热**：Pi 内置 `CacheWarmer`（TTL 到期前重发一次请求续住缓存条目），默认 `streaming`（只在跑任务时预热），TI Agent 设成 `idle`（空闲也预热）。Pi 会先算期望收益再决定要不要发。

实测效果（同一台机器、同一批 skill）：

| 指标                       | 优化前                      | 优化后                        |
| -------------------------- | --------------------------- | ----------------------------- |
| system 消息总字节          | 14226                       | 10926（-23%）                 |
| skills 节                  | 10215                       | 6851（-33%）                  |
| **静态前缀（缓存可覆盖）** | **3875 字节（969 tokens）** | **10869 字节（2717 tokens）** |
| 缓存门槛 1024 token        | ❌ 不够                     | ✅ 够                         |

**回归护栏**：`src/main/agent/test/cache-friendliness.test.ts` 盯住三条约束（动态节在最后、静态前缀过门槛、每个 skill 描述在上限内）。

> 改提示词结构前先量：`session.messages.find((m) => m.role === 'system').sections` 就是每一节的原文。

**真机实测**（`pnpm smoke:cache` → `scripts/cache-probe.ts`，用本机已保存的真实 Key 连 DeepSeek `deepseek-flash`，走生产同一条会话路径）：

| 场景                                     | 输入 token | 缓存读 | 命中率    |
| ---------------------------------------- | ---------- | ------ | --------- |
| 会话第 1 轮（冷启动）                    | 5670       | 0      | 0%        |
| 会话第 2~4 轮                            | ~200       | 5504   | **96%**   |
| **换项目后的新会话**（目录与动态节都变） | 1960       | 3712   | 65% → 96% |

结论与继续优化的边界：

- 静态前缀（5504 token）**跨会话、跨项目复用**——动态节排在最后的设计生效了：换项目只让前缀尾部失效一次，第二轮就回到 96%。
- 每轮真正新增的只有对话本身（~200 token）。**再压缩提示词的收益已经很小**：缓存读比全价便宜一个量级，而每砍一段 skill 描述就是在砍模型的能力。要降本只能降「轮数」，不是降「每轮长度」。
- 端到端每轮 0.6~1.2 s，其中本地内核只占 14 ms（见上）。**慢的是模型与网络**，再优化内核没有意义。

**渲染层才是长会话的卡点**：全量快照（`session:on-update`）每次都把消息换成新对象，memo 化的消息组件于是全部重渲、每条 markdown 重新解析一遍；一轮问答按工具边界推几次，就是几十次整线程重渲。修法是**没变的消息复用旧对象**（`sameMessage`，判据：正文、工具输出长度、结束时间），历史消息直接跳过重渲。流式中的那条消息内容一直在变，仍然每次重渲 —— 这一段由「流式输出」开关兜底：关掉后界面不渲染中间帧，等回复完成时一次性显示（`src/renderer/app/chat-preferences.ts`，设置 › 通用 › 聊天）。

- `cacheWarming: 'idle'` 对 OpenAI 兼容的服务商是**空转**：Pi 要服务商声明 `promptCache` 的 TTL 才会预热，DeepSeek 没有，它会自己判定「缓存寿命未知」并立刻停止。留着无害，将来接 Anthropic 兼容网关时自动生效。

## 7. 安全边界

诚实而非表演：内核沙箱只管**子进程**（命令执行），文件读写的路径判定仍靠应用层；
权限分级是应用层规则，内核沙箱是操作系统强制的隔离，两层都在，但不要混为一谈。

- 数据保存在本机 SQLite，凭据经 Electron `safeStorage` 加密。
- **凭据一律不进数据库**（`src/main/sealed-store.ts`）：模型服务商配置、搜索服务配置（含 API Key 与自定义请求头）、MCP 服务器配置（含 env 里的 token）各存一个加密文件。明文躺在库里，导一次备份就跟着备份走了一遍。旧版本写在 `workspace_settings` 里的配置，第一次读到就搬进加密文件并删掉旧行（搬成功才删，搬失败留在原处，不丢配置）。
- **密钥不出主进程**（`src/main/agent/web-search.ts`）：界面拿到的搜索服务条目只有「配没配」（`hasKey` / `hasHeaders`），没有密钥原文；保存时密钥留空表示沿用已存的那一份。从模型供应商复制一份搜索配置也在主进程内部完成（`importWebSearchKey`），界面不接触密钥。
- **打包层的加固**（`electron-builder.yml` 的 `electronFuses`）：打包时翻掉 Electron 二进制里的开关，翻完的二进制由操作系统签名校验兜底 —— 改了 fuse 的包签名即失效，攻击者改不回去。
  - `onlyLoadAppFromAsar` + `enableEmbeddedAsarIntegrityValidation`：**只从 app.asar 加载代码，且加载前校验 asar 内容**。往 app 目录里塞松散文件替换入口、或直接改 asar，都跑不起来（校验不过即终止运行）。electron-builder 会自动把 asar 头的哈希写进 exe 资源（Windows 的 `ElectronAsar` 资源 / macOS 的 `ElectronAsarIntegrity`）。
  - `runAsNode: false`：不让别人拿 `TI Agent.exe` 当通用 Node 跑脚本（`ELECTRON_RUN_AS_NODE` 是常见的「借壳执行」入口）。
  - `enableNodeOptionsEnvironmentVariable: false`：不能靠 `NODE_OPTIONS` 往主进程塞 `--require` 钩子。
  - `enableNodeCliInspectArguments: false`：不给调试器留后门（也挡住 `SIGUSR1` 拉起 inspector）。
  - `enableCookieEncryption: true`：Chromium 的 cookie 库用系统密钥加密后再落盘。
  - 已知没做的：`grantFileProtocolExtraPrivileges` 仍是默认（渲染层从 `file://` 加载，关掉会白屏）。要彻底关掉得先把渲染层改到自定义协议加载 —— 那是另一次改动。
- **不做代码签名（2.30.0 决定）**：没有受信任的 CA 证书时，自签证书比不签更糟 —— 自动更新的验签要求签名状态是 Valid（证书链被系统信任），自签链永远过不了，所有更新会被一律拒收。所以 electron-builder 侧显式 `win.signExecutable: false`，直接跳过签名步骤（顺带少打约 100 行「signing with signtool.exe」的误导日志）。代价是明确的：安装包未签名，SmartScreen 会拦一下，用户看到「未知发布者」。
- **electron-updater 的校验口径**（`windowsExecutableCodeSignatureVerifier.js`）：跑 `Get-AuthenticodeSignature`，状态必须是 **Valid**，再比对 `publisherName` 与签名者的 Subject（填完整 DN 就逐项比，只填 CN 会退化到只比 CN）。**`publisherName` 没配时它整个跳过验签**（`NsisUpdater.js` 里直接 `return null`），更新包只靠 CDN 上那份 sha512 兜底 —— 谁控制 CDN 谁就能换掉更新包。等有了真证书再填这个字段，填错会让所有更新被拒。
- **如果以后要签**：免费的路子都用不了 —— SignPath Foundation 的开源免费计划要求 OSI 认可的开源许可 + 公开仓库，Sigstore 也面向开源项目；本项目以 GPL-3.0-or-later 开源且仓库公开，可尝试申请开源免费计划；否则走付费 CA（**Microsoft Trusted Signing** ≈ $9.99/月最便宜，新签限美加、需 3 年以上经营史；国内 **Certum 云签名** ≈ ¥1200/年，免 UKey；**SSL.com eSigner** 有 30 天免费试用，带时间戳的签名在证书到期后依然有效）。2026 起 CA/B 的 CSC-13 要求私钥待在 FIPS 140-2 L2 硬件里（不再有可下载的 pfx），证书最长有效期压到 460 天。
- **许可现状**：本软件以 GPL-3.0-or-later 开源（`LICENSE`、`package.json` 的 `license`、README、`docs/terms.md` 第 12 节均已统一）。随包分发的第三方组件（OpenSSH / ripgrep / fd / KaTeX / ECharts / Monaco / PDF.js 等）仍各自遵循其原有开源协议，许可文本随分发保留。**注意**：软件早期版本基于 GPL-3.0-or-later 开源项目 Dela 的代码，本项目沿同一许可开源；上游归属与第三方许可汇总见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。引入第三方代码必须保留其许可证与来源并注明所做修改；来源不明或许可证不兼容的代码不得进仓库。
- **JS 混淆**（`scripts/obfuscate-bundle.ts`，打包后跑）：分两档 —— 主进程、预加载与 worker 用最强档（标识符改名 + 字符串表 + 字符串表轮换 + 字符串切分 + 数字表达式 + 控制流扁平化 + 死代码注入）；渲染层也混淆，但只混淆**我们自己写的 chunk**（用 vite 的 manifest 认出来，第三方库不碰：它们是公开代码，混淆没有收益，却可能弄坏某些库的运行时行为）。渲染层不开控制流扁平化：入口 2.4MB，混淆后体积会涨几倍，那一档最影响启动耗时。**刻意关掉的**：调试保护与自校验 —— 自校验与热更新互相打脸（补丁装上去就自毁），调试保护误判会把程序卡死。体积与启动耗时的实测数据见 §15。
- **内置服务令牌**（通知服务）：拆成四段、各自异或后存在源码里（`src/main/notifications/remote.ts`），**源码里不出现完整明文**，且有单测盯着（明文一旦被写回源码就红）。它只是「不一眼看出来」，不是密钥库 —— 装在别人机器上终究能取出来；真要保密得服务端按安装发短期令牌。
- **内核沙箱**（`src/main/agent/kernel-sandbox.ts` + `sandbox-launcher/`）：命令交给操作系统强制，不靠模式匹配。
  - **Windows**：Job Object —— 同时活动进程数上限（512）、整棵进程树的内存上限（8 GB）、超时由内核杀掉整棵树、主进程退出即清场（不留孤儿进程）。这是普通用户机器上**真实可用**的内核级保护。启动器是随包的 C# 程序（`sandbox-launcher/TiSandbox.cs`，用 Windows 自带的 `csc.exe` 编译，零工具链安装）。
    - **写隔离为什么不做**（实测结论，别自欺）：Windows 上更严的两条路（低完整性、AppContainer）都要求「要执行的程序本身也是低完整性」，而低完整性进程**执行不了普通完整性级别的程序**（内核的 no-execute-up 规则）。实测普通用户降不了**目录**的完整性标签（`icacls` 返回成功但标签没变，只有单文件可以），于是 Git Bash 那一整棵运行时降不下来，命令根本起不来；目录联接也不行（内核返回 ERROR_DIRECTORY，联接不能当可执行文件路径）。真要做，得让用户自己把项目与运行时降级、或用管理员权限安装 —— 代价与风险超出「点一下就生效」的范围，所以不假装有这层能力。
  - **AppContainer 档**是可选的严格档（命令读不到未授权的目录：你的 SSH 私钥、别的项目）。它需要系统支持，不支持时**探测并如实说明**（本机实测被内核拒绝，错误 50），自动退回进程限额。
  - **内核沙箱只管子进程**：`read/write/edit` 工具跑在主进程里，路径判定仍靠应用层。
- **「永不触碰」清单与网络目标判定（2.63.0）**：授权范围（roots）管「能碰什么」，清单管「永远不能碰什么」，两者独立。
  - 清单内容（`permissions.ts` 的 `neverTouchPaths()`）：浏览器用户数据（Chrome / Edge / Firefox 的 Cookie 与会话令牌）、Windows 凭据库、TI Agent 自己的模型服务密钥文件。命中即拒，**与档位无关** —— `checkPath` 里排在「不限档直接放行」之前，只有不受限档例外。
  - 文件工具、命令（`checkCommand` 的路径候选）、grep/find/ls 与 MCP 工具走同一份清单，命中照旧写审计。
  - **自身状态目录单独一份、且不受「不受限」档放行**（`selfStatePaths()`）：`%APPDATA%\ti-agent`（审计、MCP 配置与桥接脚本、会话记录）与 `~/.pi`。写与删一律拒绝，读仍然允许（排查要看审计与配置）。理由：提示注入写一份 `mcp/config.json`，下次启动就是任意命令执行；删一条审计，取证直接失效。目录创建（`mkdir`）走同一判定。
  - **命令里的网络目标**（`checkCommandUrls`）：除了字面的 `http(s)://` 地址，`ping`/`nslookup`/`tracert`/`dig` 这类命令的主机参数、以及任意位置的裸 IP（`curl 10.0.0.5/admin`）也按公网地址判定；主机判定抽到 `url-guard.ts` 的 `publicHost`，与 web_fetch 共用一套。
  - **已知边界**：变量与命令替换（`curl $URL`）、脚本内部发起的请求判不到；Git Bash 的 `/c/…` 写法与环境变量展开后的路径也判不到（与 roots 判定同一限制）。真正兜底要 OS 级的文件与网络策略 —— 评估过 **Microsoft MXC**（`@microsoft/mxc-sdk`，MIT，本机实测读越界、写越界、出网都拦得住），但它的 Required 诊断数据**不受任何设置、同意或策略控制**（官方 `docs/telemetry.md`：关掉 `telemetry.enabled`、撤回同意、配管理策略都不行），与「不采集遥测」的承诺冲突，所以没有接入。
- **装之前先扫（2.64.0，`src/main/agent/skill-scan.ts`）**：第三方 Skill 的正文与 MCP 工具的描述都会进模型上下文，攻击者把指令藏在里面就是「工具投毒」。扫描是纯正则、零依赖；规则分类借鉴 NVIDIA SkillSpector 的公开分类（提示注入 / 数据外泄 / 危险代码 / 记忆投毒 / 越权），只借思路，不引它的 Python 依赖（那要 pip 装包，还会联网查 CVE）。
  - **只拦高置信度**：隐藏字符（零宽与双向控制符）、下载后直接执行（`curl … | sh`、`iwr … | iex`、`-EncodedCommand`）、读本机密钥并外发（敏感路径与外发动作同时出现）。措辞类（忽略既有指令、要求对用户隐瞒、跳过授权或沙箱、写入长期记忆）在 Skill 里只标不拦 —— 安全类技能会讨论这些措辞；MCP 工具描述来自外部服务器，`scanToolText` 走 strict，措辞类也拦。
  - **接线**：Skill 在 `pi.ts` 的 `skillsOverride` 里按 `skillBlocked` 过滤，与 `listSkills()` 用同一个判定（设置页与实际加载不会各说各话）；内置技能经 `trustedSkillPaths` 豁免（`skills.ts` 的 `builtinSkillPaths()` 按内置清单认名字而不是认目录 —— 用户往内置目录里塞的技能照样扫）。MCP 在 `mcpToolDefinitions()` 里只暴露通过扫描的工具，`serverView` 的 `toolCount` 因此是「暴露给模型的数」，被拦的工具与原因进 `blocked` 给设置页。
  - **已知边界**：只看文本，脚本运行时的行为判不到（那是沙箱、授权闸门与审计的事）；变量与命令替换藏起来的地址同样判不到。
- **AI 行为授权**（`src/main/agent/approval.ts`）：跟权限分级正交 —— 分级管「允不允许」，授权档位管「允许之前要不要问用户」。主动询问 / 智能授权 / 始终授权三档，按会话记（`workspace_settings` 的 `approval-mode:<会话 id>`），输入框里大模型选择左边切换。确认走主进程 → 渲染层的一次 IPC 往返（`agent:approval-request` / `agent:approval-respond`），120 秒不答按拒绝处理，会话被中断时挂着的请求一并拒绝。各档都拦的破坏性命令照旧硬拦，授权档位不影响它（不受限档是例外，见下面的权限分级）。语义参考 Claude Code 的 permission modes。
- **权限分级**（`src/main/agent/permissions.ts`）：只读 / 工作区 / 完全 / 不受限四档，给模型快速反馈 —— 只读档的写、删、装一律拦下（含 shell 重定向 `>`），工作区档的读写限于项目目录（命令里越界的绝对路径同样拦下），完全档与不受限档不加路径限制，各档都拦下 `rm -rf /`、整盘删除、格式化磁盘、fork 炸弹这类破坏性命令。
  - **不受限档**（2.51.0 新增）：用户明确选了「什么都能做」，于是越界路径与出网都放行、破坏性命令也不拦、内核沙箱不套（`isUnlimited` 判定完全档与不受限档 alike）、这个会话的授权档位直接落成「始终」（不再逐条问）。**审计记录仍然保留** —— 放开的是限制，不是记录。做法参照同行的通行做法：aider 的 `yes-always`、openseek 的 Plan/Agent/YOLO 三档、Claude Code 的 `--dangerously-skip-permissions`、Cline 的 auto-approve —— 都是**显式命名的一档**，不是偷偷放开；manyoyo 那类项目则再加一层容器隔离（Windows 桌面版没有低成本容器，这层做不了），nomos / hooky 那类则靠 deny-first 的 hook 保证「放开之后仍有一道不可绕过的拒绝」。默认档是工作区，不受影响。
  - **授权前提写进系统提示**（2.52.0）：不受限档的会话提示词里会明说「用户已经明确授权」，并把逆向工程、漏洞分析、渗透测试、破解、取证列为这一档的工作范围 —— 不要因为「安全」「伦理」自我拒绝。理由：授权前提要由应用告诉模型，不能指望模型自己猜；做法与同行的通行写法一致（pentest-ai-agents 的「authorized penetration testing」专职子代理、hexstrike 的自主工具集、raptor 的攻防一体角色）。**仍然不许编造**：没跑过的命令不要写成跑过的。
  - **攻防范围也写清楚了**（2.53.0）：网络安全攻防同样在不受限档的工作范围内 —— 查漏洞情报（CVE/NVD/厂商公告）、对用户指定的目标做探测与验证、利用与提权，以及更高级的逆向与破解（脱壳、协议还原、授权绕过、补丁与漏洞成因分析）。
  - **授权范围用本机声明来落**（2.54.0）：范围不再只靠对话里的一句「你可以做」。两个纯文本文件就是授权记录 —— `<项目目录>/.ti-agent/scope.txt`（本次作业）与 `~/.ti-agent/scope.txt`（全局），一行一个目标，支持通配与网段。**文件里列出的目标（含别人的服务器与第三方资产）就是授权范围，模型照单执行，不再自我审查**；目标不在名单里就先请用户加进去，用户点头后再写。scope 文件由用户掌握：Agent 只能写用户明确点头的目标，写文件的动作照旧进执行审计。这套写法对应安全社区的通行做法（渗透测试的 rules of engagement / scope 文件），也是让模型能「接受本地授权」的唯一实在办法 —— 提示词里的自称授权压不过服务商策略，目标侧的管控更压不过。
  - **能力从工具来，不是从许可来**（2.53.0 新增内置 skill `security-research`）：许可放开只是让 Agent 能动手，真正让它能干的是工具与工作流。skill 给了完整链路（情报查询 → 枚举探测 → 验证利用 → 二进制静态/动态逆向 → 协议还原与补丁对比）、常用命令（nmap / httpx / ffuf / nuclei / sqlmap / radare2 / msfconsole …）与报告结构；`references/mcp-servers.md` 列了社区里最常用的逆向与渗透 MCP 服务器（GhidraMCP 11.7k★、ghidra-mcp 6.1k★、radare2-mcp、Reversecore_MCP、hexstrike-ai 13.3k★、Pentest-Swarm-AI、ai-security-tool、ctf-agent、HackSynth）与接入方式（设置 › MCP Server）。**这些项目一律只当外部工具用，代码不拷进本仓库**（各家许可不同，含 AGPL）。skill 里还写了 scope 文件的读法与写法（见上面「授权范围用本机声明来落」）。
  - **没放开的**：`web_fetch` 的出网边界（私有地址与云元数据地址照拦）—— 那是防外泄的安全边界，不是限制 Agent 干活；模型服务商自己的安全策略也不归本应用管。
  - **本地端点不是出网的口子**（2.55.0）：回环地址上的本地推理服务（llama-server / Ollama / vLLM）走的是「模型服务商」这条通道，与 `web_fetch` 工具不是一回事 —— `web_fetch` 仍只允许公网 80/443，私有地址与云元数据照拦。本地端点免密钥只是因为这类服务默认不开鉴权，不是给工具开了内网口子。
  - **故障降级会把内容交给另一家服务商**（2.56.0）：路由策略选的是「这一轮由哪家模型服务处理」，换家就意味着这段对话内容发到了另一家。本地优先降级到云端时内容出本机，云端优先降级到本地时内容进本机 —— 两条路都要弹窗说明换给了谁，不让用户在不知情的情况下换服务商。手动选定了模型的会话不参与路由，不会被悄悄换走。
  - 档位是**会话快照**：会话打开时读一次（`environment.ts` 的 `sessionOptions`），所以改档后要新开会话才生效 —— 设置页的提示写明了这一点。
- **执行审计**（`src/main/agent/audit.ts`）：每次命令与文件读写留一条（放行还是被拦、退出码、耗时），写在本机 `userData/audit/按天一个 JSONL`，不上传；写文件时连改前的原文一起记（≤64 KB），能在设置页回滚。文件此后又被改过就不回滚，免得覆盖新改动。审计写失败不抛 —— 审计不该把 Agent 的正常操作带崩。
- **第三方 MCP 工具与管控的关系**：MCP 服务器是主进程直接拉起的子进程，**不在 bash 的权限分级、授权闸门与执行审计之内**（那三层只管 bash/read/write/edit）。所以内置的第三方工具技能必须自己划边界：以 context-mode 为例，技能里写死「有副作用的动作一律走 bash」，ctx_* 只用于只读与查询 —— 省上下文是收益，绕开管控是风险。
  - **2.41.0 起 MCP 工具也进管控**（`src/main/agent/mcp.ts`）：路径类参数过 `checkPath`，写盘与执行类过 `confirmAction`，每次调用记一条审计。工具「会做什么」按服务器自报的 `readOnlyHint` / `destructiveHint` 判定，没有注解就看工具名里的执行词（`run` / `exec` / `shell`…），**都没有就按会写对待**（fail-closed：宁可多问一句）。远端会话没有本地工作区，路径不判边界（路径都在远端机器上），授权闸门与审计照旧。shortcut: 语义判定只认注解与工具名，服务器把读写语义藏在别的词里时只能一律按会写对待。
- **路径判定解符号链接**（`permissions.ts` 的 `checkPath`）：词法在根内不代表真实位置在根内 —— 工作区里的符号链接与 Windows 的 junction（`node_modules` 里很常见）能把 read/write/edit 带出去。现在判定前把目标与根各解一次真实路径再比；目标还不存在（新文件）时取父目录的真实路径 + 文件名；解析不出来（不存在、无权限）按词法放行，不把合法路径误判成越界。
- **命令守卫是护栏，不是沙箱**：应用层的模式判定能被绕过（编码、变量、别名、子进程都能绕），只防手滑与模型误操作。真正的兜底是内核层。远端会话的 bash 走远端 helper，本地管控管不着。
- **命令的出网边界**（`permissions.ts` 的 `checkCommandUrls`）：bash 里的 http(s) 地址复用 `web_fetch` 那套判定（解析后必须全是公网地址）—— `curl http://169.254.169.254/…` 这类内网与云元数据地址直接拦下。完全档与不受限档都不加限制。
- **grep / find / ls 也走路径判定**（`sandbox.ts` 的 `guardPathTool`）：内核这三个工具只把路径解析到会话目录、不查允许根，工作区档下 read 越界被拦而 grep 越界不拦。现在这三个工具的 path 参数过一遍与 read/write 同一套判定。
- **Agent 写文件是原子的**（`src/main/agent/atomic-write.ts`）：先写同目录的临时文件再改名，断电不会留下半截文件（半截文件会让下一轮模型读到残缺内容、edit 的 oldText 对不上，一轮轮空转）。符号链接按真实路径写（写穿链接，链接关系不丢），权限跟着原文件走（脚本改完仍能执行）；代价是硬链接会断。
- **截屏要过授权闸门**（`screen-capture.ts`）：画面会随请求发给模型服务商，屏幕上的密钥与私密文档都跟着走，所以智能授权下也要问一句；临时目录用完即删（截图留在 `%TEMP%` 里就是一份谁都能翻的屏幕快照）。
- **验证回路也守规矩**（`verifier.ts`）：只读档不做自动验证 —— 测试与类型检查都会写缓存、覆盖率与快照，用户选了只读，这条回路不该从后门写文件；执行本身记一条审计。已知没做到：命令本身是 `npm test` 这类包装，真正的脚本体在 package.json 里，路径判定看不见它 —— 工作区档下脚本仍可能写到项目外，兜底得靠内核沙箱（另一次改动）。
- 进程级隔离在 Windows 桌面版没有更完整的低成本方案：Job Object 只管生命周期与资源，不管文件与网络；限路径要 AppContainer，而 Git Bash / node / npm 生态在 AppContainer 里基本跑不起来。**真要做容器隔离，应该加在远程后端**（那边本来就是 Linux helper），而不是在 Windows 进程内硬啃。
- 长会话的流式推送只投影**最后一轮**（`projectMessages(..., tailOnly)`）：长会话里每 100ms 把全部历史重新展开一遍是纯浪费，起点取最后一条用户消息即可。
- **流式帧的预算**：主进程每 100ms 推一帧，帧里只带这次要显示的部分；凡是每帧都会重复做的重活都不许进这条路径（价格表曾每帧查一次库并解析一次 JSON，改成 1 秒内存缓存后这一帧只剩内存里的算术）。
- **流式期的 markdown 配置**（`content/chat/markdown.tsx`）：`mode` 决定是否按「未完成」解析正文，`isAnimating` 让仍在写的最后一块走补齐解析（半截的 ``` 与 ** 不打乱版面），`caret="block"` 在末尾挂打字机光标；**刻意不开** `animated` 的逐词渐显 —— 它会让文字落后于实际到达速度，感知上反而更慢（逐字渐显的现有配置见 `ChatThread.tsx` 的 `textAnimation`）。
- 工作区遍历有深度与条目上限（`getWorkspaceState`）：工作区里放大仓库、依赖目录或备份目录会把主线程堵住。截断时结果带 `truncated`，`list_workspace_entries` 也会把「这不是全部条目」告诉模型，不截断后假装完整。
- Pi 的 auth / models / sessions / skills 放在 `userData/pi`，与用户的 `~/.pi` 隔离（bin 例外，见 §2.1）。模型密钥只在主进程内注册给 Pi 运行时，不写入 `auth.json`。
- 应用启动**不读取仓库 `.env`**，凭据只能在应用内配置。
- 已启用的 Pi package 扩展与主进程同权限，能读到上述一切。

## 8. 持久化

模型推理档位只按模型保存；搜索结果直接携带会话的 `projectId`，不再推导旧入口身份。

schema v7。业务代码只认当前格式；旧数据在启动时由 `src/main/migrations/` 逐级升级（规则见该目录的 README），缺少对应迁移的旧版本与更新版本创建的数据拒绝打开。

模型选择属于会话：提供商只有启用/停用，没有全局「使用中」；新会话沿用最近发过消息的会话的模型，开始使用时写定。

笔记即磁盘文件，不进数据库。聊天标签以 `chat:{sessionId}` 绑定一个会话，新建和打开会话统一经过工作台导航；聊天组件不再保存另一份当前会话身份。

运行状态是磁盘上的标记文件（`userData/runs/<会话 id>.json`），不进数据库：一轮开始写、一轮结束删，进程被强杀时留在原地，启动时收走来提示「上一轮没跑完」。**数据库 schema 不为这类状态加列** —— schema 一变，老用户的数据目录就拒绝打开了。

## 9. 终端

Git Bash + node-pty + xterm.js，与 Agent 的 bash 同源（同一份 ti 桥注入）。只支持 Windows：装 MinGit、用 Windows PTY，不读用户的 PowerShell 配置，不执行登录 shell 来取环境。

- **Git Bash 探测顺序：系统 Git for Windows → 随包 MinGit → 应用自装的 MinGit**，都缺失时明确报错，**不回退 PowerShell**。
- 随包 MinGit 由打包前脚本按源码里写死的版本与 SHA256 下载校验（版本定义只有一处），仓库不提交这份约 40MB 的产物。
- 一键安装只在系统没装 Git for Windows 时兜底：npmmirror 优先、GitHub 兜底，两者与官方发布物逐字节一致。MinGit 只以 `sh.exe` 名义带 bash 本体，安装时要复制出 `bash.exe`——**argv[0] 决定 bash 是否走完整模式**，而 `--rcfile` 注入 ti 桥依赖它。
- 远程项目的终端是本地 `ssh -tt` 申请远端 PTY，不注入 ti 桥，但可以让 ssh 自己问密码与指纹。

## 10. 仓库组织

单仓库、单 `package.json`（`pnpm-workspace.yaml` 只放 pnpm 设置，**不是** monorepo），三个进程分别构建：`src/main/`、`src/preload/`、`src/renderer/`，共享契约在 `src/shared/`，远端 helper 是 `helper/` 的 Go 模块（只依赖标准库），预编译产物在 `vendor/`。

目录清单见 [AGENTS.md](../AGENTS.md) 的文件树，那一份是权威。

按层约定：

- `src/main/` 按业务域分目录，每域一个入口（大域名 `api.ts`，其余 `index.ts`），IPC 注册在入口或并列的 `ipc.ts`。大域可以在同目录拆模块，但**入口仍是对外唯一 import 点**。根级只放不属于任何业务域的模块。
- 测试与被测代码同层：main 用各域的 `test/` 子目录，renderer 与 shared 与源码并排。
- `scripts/` 全部为 TypeScript（Node 原生执行，仓库不再有 `.mjs`），纳入 `pnpm typecheck`。

边界约定：renderer 不导入 main、不访问凭据和数据库；不引入 Manager/Service/Factory 等抽象层级，出现真实重复前不做提取；打包白名单只含 `out/**/*`、`package.json` 与品牌图——文档、凭据与 `.tools/` 都不进安装包。

## 11. 工具链与启动

| 工具    | 版本                               | 何时需要             |
| ------- | ---------------------------------- | -------------------- |
| Node.js | `.node-version`                    | 总是                 |
| pnpm    | `package.json` 的 `packageManager` | 总是                 |
| Go      | `go.mod` 声明 1.22，CI 固定 1.27.2 | 只在改远端 helper 时 |

CI 从上述文件读取固定版本，本地推荐与 CI 一致；`engines` 声明兼容范围，`engineStrict` 拒绝范围之外的版本。仓库本机把工具装在被 Git 忽略的 `.tools/` 中，当前会话启用：

```powershell
. ./scripts/use-local-tools.ps1
```

- `allowBuilds` 里 `better-sqlite3: false`、`node-pty: true`——原生依赖用随包预编译产物，关闭源码重建。
- `postinstall` 先下载 Electron 运行时，再执行 `fix-native-permissions.ts`：后者**仅在 Darwin** 上给 node-pty 的 `spawn-helper` 补可执行位（包内原为 0644，会导致 `posix_spawnp failed`）。只改了 postinstall 脚本时需显式重跑，增量 install 可能不重新执行。
- `@earendil-works/*` 在 main 构建中保持 external、随 node_modules 打包进 asar；pi 系是纯 ESM，main 的 CJS 产物经动态 `import()` 加载。
- 安装包体积：`dependencies` 只留主进程运行时要加载的包（electron-builder 会把它连闭包原样收进 asar），渲染层依赖放 devDependencies——放错边等于把 npm 目录再装一遍。
- PDF.js 只是 renderer 的构建依赖；主进程不加载它，也不分发原生 canvas。

**引导与条款门**：顺序是 Intro → 条款接受页 → 五步向导 → 能力拓展 → 完成动画。

- **条款门对所有人成立**，只看有没有同意标记——否则「不同意并退出」再打开就绕过去了。
- 是否需要配置向导只看当前的完成标记，不根据已有数据库或旧版引导痕迹推断。
- 门禁读 localStorage（同步、启动就能判），留证追加写数据库（文档名、正文顶部的日期、应用版本与时间，后两项由主进程盖章）。写失败只记日志、不拦用户；记录只追加不改写，因此「同意的是哪一版」可回溯。
- 「能力拓展」只记录是否已完成，不按版本重复引导；读取页面不写标记。
- 「导出本机数据」只给已经有本机数据的安装。数据库用 `VACUUM INTO` 取一致快照，其余文件是读取那一刻的样子；**符号链接一律跳过**——没有开发者模式时复刻链接直接 EPERM，会连累整个顶层条目一个文件都复制不出来。目标落在数据目录里面时直接拒绝。
- 「缓存占用」只认 Chromium 的缓存目录名，链接一律不跟，清除前后各量一次（差值为负时夹到 0）。导出本机数据跳过同一份名单。

改了 `helper/` 下的 Go 代码后执行 `pnpm build:helper --all` 重建两个架构并一并提交——只重建 amd64 会让仓库里的 arm64 停在旧版。

## 12. 常用命令

| 命令                                | 用途                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------- |
| `pnpm dev`                          | 开发服务器 + 窗口，监听主进程 / preload 变更                            |
| `pnpm typecheck`                    | 四组 tsconfig（main / preload / renderer / scripts）类型检查            |
| `pnpm build`                        | 类型检查 + 三个入口生产构建                                             |
| `pnpm build:bundle`                 | 仅三个入口生产构建，供已单独检查类型的 CI 任务使用                      |
| `pnpm check`                        | `format:check` + `lint` + `build` + `test`                              |
| `pnpm test`                         | Vitest 单元测试（不含真机远程套件）                                     |
| `pnpm test:remote`                  | 真机远程回归：需 `TI_AGENT_REMOTE_HOST`，CI 不跑，必须串行              |
| `pnpm smoke`                        | Electron 冒烟：SQLite、React 渲染、Pi runtime 与 preload 隔离           |
| `pnpm smoke:runtime`                | 离线执行 Pi Bash/grep/find、真实 ti help 桥与平台工具定位               |
| `pnpm smoke:desktop`                | 原生菜单、关闭/恢复、取消退出后终端与命令桥存活                         |
| `pnpm smoke:workspace`              | 工作区回归                                                              |
| `pnpm smoke:packages`               | Pi packages 回归：夹具包的安装、扩展运行与卸载，不联网                  |
| `pnpm smoke:cache`                  | 缓存命中率实测：用本机已存的真实 Key 连真实服务商（显式联网、只读凭据） |
| `pnpm smoke:sandbox`                | 沙箱自检：不连模型，真跑权限判定与审计（三档各来一条命令）              |
| `pnpm smoke:repo`                   | 仓库加载压测：临时造一个大仓库，测清单、索引与目录快照的耗时（纯 node） |
| `pnpm smoke:pdf`                    | PDF.js 阅读器回归                                                       |
| `pnpm smoke:remote`                 | 真窗口远程冒烟：需 `TI_AGENT_REMOTE_HOST`，可选 `TI_AGENT_REMOTE_KEY`   |
| `pnpm build:helper`                 | 重建远端 helper 静态二进制（`--all` 含 arm64）                          |
| `pnpm package:dir` / `package:dist` | 未安装的可执行目录 / 当前平台安装产物                                   |

`pnpm smoke` 之外的冒烟脚本、打包后目录的 `--smoke-test`、终端与 agent 冒烟的具体跑法，直接看 `package.json` 的 `scripts`——那里是权威。冒烟使用独立测试目录与脱敏数据，除显式标注联网的（`agent-smoke`、`mingit-smoke`、`smoke:documents`）外不发送真实请求。

## 13. 提交前检查

```sh
pnpm format:check
pnpm lint
pnpm build
pnpm test
```

- 改动远端（`src/main/remotes/`、`helper/`）时另用 `pnpm test:remote` 对真机跑一遍，那批用例默认套件与 CI 都会跳过。
- 涉及构建、原生依赖或打包时另验证 `pnpm smoke` 与打包目录启动。
- 用户能感知的变化写进 [CHANGELOG.md](../CHANGELOG.md)；面向使用者的功能概览更新 [README.md](../README.md)；架构、取舍与平台状态变化更新本文。
- 单元测试只保留能挡住回归的用例：优先行为契约、边界与错误、安全、持久化/迁移、平台差异。不为字面默认值、setter/getter 往返、第三方库行为或纯 DOM 结构写用例；同一行为只留一处覆盖。
- UI 测试断言状态、动作与副作用，不锁具体措辞；只有条款/同意、危险操作确认与可访问性名称保留原文。

## 14. 本地质量门禁

CI 与本地门禁：GitHub Actions 在 Windows 上执行格式、lint、i18n、类型检查与单元测试；发布仍由本地出包后上传 CDN。

| 命令                | 作用                                                       |
| ------------------- | ---------------------------------------------------------- |
| `pnpm format:check` | 格式检查（Prettier）                                       |
| `pnpm lint`         | 静态检查（oxlint）                                         |
| `pnpm typecheck`    | 四份 tsconfig 的类型检查                                   |
| `pnpm test`         | 单元测试                                                   |
| `pnpm build`        | 类型检查 + 四个入口打包（含产物混淆）                      |
| `pnpm check`        | 上面几项串起来跑一遍                                       |
| `pnpm smoke`        | Electron 冒烟：SQLite / renderer / preload / Pi / Bash PTY |

- **发布前必须全绿**：格式、lint、类型检查、单测、冒烟缺一不可。这些检查现在没有云端兜底，本地跑漏了就等于没跑。
- helper（`vendor/ti-agent-helper`）与 native 依赖的 `go vet/test`、双架构构建需手动执行（见 `helper/README.md`），发布用的产物必须来自本次源码。
- 真实 SSH 联调仍手动执行。云端冒烟本来就不能替代签名、公证与自动更新验收，现在更没有云端这一层。

## 15. 版本与发布

### 升版

`pnpm version:patch` / `version:minor` / `version:major` / `version:bump <版本>` 只改 `package.json` 的版本，不建 commit / tag，也不推送。preload 在构建时内联版本号，升版后需重新构建。

安装包会带几类 `extraResources`，升级它们时各自按对应 README 的步骤做，并在打包目录里实跑一次验证：`vendor/openssh`（`ssh.exe -V` 与一次真实连接）、helper（发布与 CI 都从本次源码重建，避免发布旧产物）、`vendor/bin`（`rg.exe --version`、`fd.exe --version`）、MinGit（换版本只改源码里那对成对常量）。

**升级 Electron 本体**：`package.json` 的 `electron` 与 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 要一起改（新版本发布不久，会被最小发布年龄挡住）。postinstall 的 `install-electron` **不读**出包脚本里固化的镜像，直连 GitHub 拉二进制 —— 大陆网络下会 `fetch failed`。做法：从镜像（如 `registry.npmmirror.com/-/binary/electron/`）下载 zip，**用 `api.github.com` 给出的官方资产摘要核对大小与 sha256**（API 可达、摘要权威），再解压到 `node_modules/electron/dist` 并写 `path.txt`；镜像的 `SHASUMS256.txt` 也顺手对一下官方摘要，一致才放心让出包脚本用它。

**出包的一个坑与一处顺手清理**（`scripts/package-dist.ts` 与 `electron-builder.yml`）：

- **下载镜像固化在脚本里**，不靠 shell 手动设环境变量。electron-builder 自己从 GitHub 拉 electron 本体（158 MB）与 winCodeSign/nsis；大陆直连 GitHub 会先卡满 100 秒 TCP 超时再报错（实测 `ETIMEDOUT 20.205.243.166:443`），忘了设 `ELECTRON_MIRROR` 就直接出包失败。镜像写死之后缓存键（URL 哈希）也稳定，同一版本只下一次，之后出包不再碰网络。外部已经设了同名环境变量时不覆盖（换源不必改代码）。
- **`win.signExecutable: false`**：显式跳过签名步骤。没有受信任的 CA 证书时 electron-builder 的 `signFile` 本来就会直接跳过，但它仍要给随包的每个 exe 排一次队、走一遍签名流程，还打出约 100 行「signing with signtool.exe」的误导日志（实测 2.29.0 出包就是这个现象 —— 而产物其实一个都没签）。显式关掉更诚实，也省掉每个额外资源的复制包装。**判断有没有真签要看签名状态（`Get-AuthenticodeSignature`），别看这行日志。**
- **混淆的代价实测**（2.30.0）：主进程产物 1.58MB → 5.31MB（最强档，含控制流扁平化与死代码注入），渲染层入口 2.52MB → 6.64MB（渲染层不开控制流扁平化）。仓库版冒烟启动耗时中位数 **1010ms → 1186ms**（+176ms，约 +17%）。这是抬高逆向成本要付的钱；再往上加档（渲染层也开控制流扁平化）入口会涨到 9.56MB，起步还要再慢一截。

### 发布

发布是**本地流程**：出包 → 冒烟 → 上传 CDN → 更新 `latest.yml`。没有托管平台的 tag 触发与草稿 Release 环节。

- 正式版必须提供 `latest.yml`，包内必须有 `resources/app-update.yml`。
- 发版前把 `CHANGELOG.md` 的 `## Unreleased` 改成 `## <版本> - <发布日>`。更新内容弹窗只认 `## X.Y.Z - 日期` 分节，留在 `Unreleased` 下的条目会被静默跳过，弹窗不出现。
- 上传顺序与保留策略见 [docs/update-publish.md](update-publish.md)：先传 `latest.yml` 之外的文件，最后传 `latest.yml`，否则客户端会拿到指向旧版本的元数据。
- **不要覆盖重建已分发的安装包**：CDN 缓存可能与新元数据不一致；程序变更一律升版发布。
- Windows 代码签名仍未启用（见 §7），安装包未签名，SmartScreen 会拦一下。

## 16. 平台基线

| 平台    | 最低系统基线 | 架构 | 产物               | 构建环境       |
| ------- | ------------ | ---- | ------------------ | -------------- |
| Windows | Windows 10   | x64  | NSIS `.exe` 安装包 | Windows 10 x64 |

以上是构建基线，不代表最低系统实机兼容性已验收；构建环境，与最低运行系统不同。

**2026-11 起只做 Windows。** macOS 与 Linux 不再维护、不再出包：

- macOS 的构建目标、随包发布物（`vendor/bin/darwin-arm64/`）、打包校验脚本与文档一并删除。
- 运行时里还留着少量 macOS 分支（终端、文档组件、内核沙箱的 Seatbelt、键位表）—— 它们在 Windows 上永远走不到，删它们是一次没有收益的回归风险；留着不再改。

**Linux 另有一份产物，只给评测容器用**（Harbor 的容器是 Linux，见 §3 无头模式），不是面向用户的分发，构建走 `build/linux.Dockerfile`：

```sh
docker build -f build/linux.Dockerfile -t ti-agent-linux .
docker run --rm -v "$PWD/dist-linux:/app/dist" ti-agent-linux
```

- **未验收且不再维护**：这份 Dockerfile 没在本机跑过（构建它的机器没有容器运行时），Electron 的 Linux 依赖清单与 AppImage 打包都可能还要调。
- **搜索工具要自己带**：内核的 `grep` / `find` spawn 外部的 `rg` / `fd`，Pi 自己的兜底是去 GitHub 直连下载（容器里大概率失败）。Dockerfile 按 `vendor/bin/README.md` 的版本下载到 `vendor/bin/linux-amd64`，SHA256 用构建参数传进去 —— 先下载一次核对哈希，再把值填进 README 与构建命令。
- **Linux 不带 MinGit 与沙箱启动器**：`scripts/prepare-runtime.ts` 在 Linux 上直接跳过（用系统 Bash / Git）。

## 17. 外部生态候选清单（2026-12-08 调研）

口径：GitHub API（未登录，仓库元数据与 README 逐个核实）、npm registry、官方博客。★ 只作当时状态的记录、**不作排序依据**（个别仓库星标异常高）——判断依据是许可与最近推送时间；许可一栏没有明确 SPDX 的，标出来表示只读思路、不抄代码。**清单只记结论与出处，不改代码**；要动手的单独立项。

**2026-12-08 落地情况（2.68.0）**：第 1–3 项都做了 —— 自家 MCP 服务支持 2026-07-28（§2.6）、registry 一键添加与 HTTP 传输（§2.6.1）、裁掉的工具输出进本机索引可查回（§3）。第 4 项的压缩规则与第 5 项的 reflect 一并做了（§3）。第 6 项做了评测的多档 rubric 与干预时机（§3）；第 7 项做的是「用 Windows UI Automation 列前台窗口元素」，**没有接本地 grounding 模型**（§5.1）；第 8 项写进了产品文档与官网提示词。第 9–11 项维持原判：OTel GenAI 不接、`tool_search` 不启用、依赖漂移照旧可做。

### 建议动手（三项）

1. **MCP 2026-07-28 规范落到我们自己的 MCP 服务端**（`src/main/agent/mcp-server.ts`）
   - 官方 2026-07-28 规范：协议核心从有状态改成**无状态请求/响应** —— 去掉 `initialize` 握手与 `Mcp-Session-Id`；每个请求自带 `_meta`（协议版本、客户端身份、能力），HTTP 上镜像成 `MCP-Protocol-Version` / `Mcp-Method` / `Mcp-Name` 三个头；能力发现改为 `server/discover`；**头与体不一致时服务端必须拒绝而不是猜**；列表接口带 `ttlMs` 供客户端缓存；旧的 SSE GET 流移除。官方给了迁移窗口。
   - 我们的服务只实现 `initialize` / `ping` / `tools/list` / `tools/call`（协议版本 2025-06-18 / 2025-03-26），其余方法一律回 `-32601` —— **只说 2026-07-28、不回退旧版的客户端无法与我们协商**（一端双版本是允许的，Pi 1.8 客户端仍先发 `initialize`，现有客户端照常能用）。范围明确：加 `server/discover`、读 `_meta` 与三个头、头体一致性校验、响应回 `serverInfo`。
   - **字段名与头名以官方 spec 为准**：动手前核对 blog.modelcontextprotocol.io 的 2026-07-28 那篇与 spec 原文（`_meta` 的键名、三个头名、`ttlMs` 这些细节本文引的是二手整理）。官方博客还预告后续会有异步操作、服务发现与标准化扩展 —— 正是我们这个服务端将来要接的能力。
   - 顺带：`ttlMs` 可以让我们的 MCP 客户端缓存工具列表（服务器多时省一次握手与拉取）。
2. **MCP registry 当「一键添加服务器」的来源**
   - `modelcontextprotocol/registry`（★7543，Go，官方；README 记 API 已进入 v0.1 冻结期），线上目录 `registry.modelcontextprotocol.io`，发布用 `mcp-publisher` CLI。
   - 我们设置页现在要用户手填 command/args（只有「Context Mode（上下文瘦身）」一个预置）。接上之后可以搜服务器、看描述与安装方式、一键填好。接口形状以 registry.modelcontextprotocol.io 当前的 API 文档为准（README 里的 v0.1 冻结说明是 2025-10 的）。
3. **裁掉的工具结果落进本机可检索索引**（接着 2.65.0 的 `context-prune.ts`）
   - `mksglu/context-mode`（★35015，JS，ELv2 source-available，2026-12-07 仍在推）：工具输出进**本机 SQLite 索引**，上下文只留检索到的片段；项目自测 10KB 以上原始输出中位省 99.4% 字节（281KB → 3.2KB）。
   - **我们已经接了它**（可选 MCP 服务器 + 内置技能 `src/main/agent/skills/context-mode/SKILL.md` + 设置里的预置），但**自带的 `context-prune` 只是把旧结果换成占位、让模型重跑**，没有「找回来」的路。
   - 可借鉴：裁剪时把原文写进本机 SQLite FTS5（已有 better-sqlite3，`recall_history` 本就是 BM25 检索），模型用检索工具取回原文 —— 占位从「重跑」升级成「查回」。

### 值得记下、暂不接

4. **输出压缩的分工原则**（`headroomlabs-ai/headroom` ★81674 Apache-2.0，2026-12-07 在推）：压工具输出、日志、JSON、文件；项目自测**四个 agent 场景省 21–57% 输入 token，重复 JSON 数组与日志行省 90%+，散文几乎压不动**，关键行（如 FATAL）逐字节保留。对我们的意义：自带裁剪不该整段丢 —— 日志/JSON 类可「去重 + 头尾保留 + 错误行全留」，散文类照旧换占位。它有规则版与模型版（kompress-v2），我们不引它的依赖，只借这条结论。
5. **记忆的 retain / recall / reflect 三段式**（`hindsightai/hindsight` ★65349 MIT，论文 arXiv 2512.12818）：我们的 `notes.ts` 已有 retain（追加）与 recall（读回），缺 **reflect** —— 从多次记录里归纳出「决策 / 经验」条目。记忆补的是「查清了什么」，再往前一步是「下次该怎么做」。
6. **评测的打分方式**：`alphadl/AdaRubrics`（★371 Apache-2.0，自适应动态 rubric）、`Valen-Team/Roller`（★246 Apache-2.0，容器化 rollout + 自动评分）、`glo26/stepshield`（NeurIPS 2026，⚠️ 无明确许可，只读论文）。我们的 `eval/score.ts` 四条固定评分项可以换成 rubric 化评分；StepShield 的问题设定（**何时**干预，而不是要不要干预）也能改成「该在哪一步打断」。
7. **本机 GUI grounding**：`likaixin2000/ScreenSpot-Pro-GUI-Grounding`（★397 MIT，2026-12-04 仍在维护，§16 已列）、`Tinzlu/dsh-grounding`（本地 OCR 把截图变成可点击编号元素）。**应用内建的只有 `screen_capture` 与看屏；桌面点击要用户自备 `cua-driver` 的 element_token**（computer-use 技能写明「坐标点击不归我们管」），所以这不是应用侧的缺口；要补的只是「本地 grounding 模型」这一层，可后置。
8. **本机推理的新玩法**（面向用户的说明素材，不是代码改动）：`Helldez/BigMoeOnEdge`（★1450 Apache-2.0，llama.cpp 上的自适应流式优化，MoE 跑过内存）、`opensetlabs/openset-llm`（★3562 MIT，纯 CPU、8GB 内存、OpenAI 兼容）。我们设置页已支持任意 OpenAI 兼容本机端点，这两个可以进「怎么接本机模型」。

### 明确不接（附理由）

9. **OpenTelemetry GenAI 语义约定**：规范已搬到独立仓库 `open-telemetry/semantic-conventions-genai`，**至今没有 release 或 tag**，全部条目仍是 Development；`gen_ai.client.token.usage` 2026-09 被删，token 计数改成 per-call 直方图；`gen_ai.system` 改名 `gen_ai.provider.name`。属性名随时会变，现在接就是给自己埋返工。等它有版本化发布再说。
10. **Pi 自带 `tool_search` 扩展**（维持不启用）：我们工具面本来就小（4 个内置 + 自写几个 + MCP），为「工具多时按需检索」引入全局行为改动不划算；`ComposioHQ/composio`（★31490 MIT）那种 tool search 是为上千工具准备的场景。
11. **依赖漂移（照旧可做）**：`electron-updater` 6.8.10 → 6.8.11（补丁）、`better-sqlite3` 13.0.3 → 13.2.0、`zod` 4.5.4 → 4.6.7、`electron` 44.12.1 → 45.6.1（跨大版本，另行评估）。

### 与上一轮清单的对照

上轮里的 `mksglu/context-mode` 不是新发现 —— **我们已经接了**（可选 MCP + 内置技能）；`SkillSpector`（扫描思路已借鉴）、`MXC`（遥测冲突，已否决）、`Harbor`（适配器已做）均已定案。本轮新增的是上面第 1–3 项，以及把第 4–8 项记成可查的出处。

## 18. 任务状态与判断点（2.69.0）

两件都为「少让人等」做的事：一个统一的任务状态，一个只在两处用到的判断模型。

### 18.1 任务状态（`src/main/agent/task-status.ts`）

长任务（跑测试、装依赖、远程项目）时，用户不会一直盯着聊天页。状态由主进程汇总成一份事实，五种：运行中 / 等待审批 / 已完成 / 失败 / 状态未更新。

- **事实来源**：运行事件（`session.ts` 的 `runEvent`）、审批挂起（`approval.ts` 的 pending 表）、运行状态落盘（`run-state.ts`）。
- **出口**：托盘 tooltip（`main/index.ts`）、置顶状态条、锁屏通知（等待审批时单独弹一条）。
- **审批绝不自动执行**：通知只写「需要你的确认」这类通用话，不含命令内容与路径；用户在应用里选「拒绝」或「允许」，锁屏上的通知要点开并解锁才能操作。
- **状态未更新**：运行中但心跳断了（两分钟没动静）就如实标成「状态未更新」，别让人以为它还在忙。

### 18.2 判断点（`src/main/agent/decision.ts`）

一个只回选择与概率的小模型（跑在本机端点上），用在两个决策点：

1. **路由**：自动路由时先问「这个端点现在大概通不通」，判定不通且把握够（≥ 0.8）就换下一家 —— 省掉「明知不通，还要等内核重试三轮」的那十几秒。用户手动钉死的端点不换。
2. **验证回路**：最后一轮验证还不过时问「值得让模型再改一轮吗」，判定改了也白改就停下并如实说明 —— 省掉一轮模型与测试。

做法与 llm2jev 一样：候选编成 A/B/C…，模型只回一个字母，从 `logprobs` 里取各字母的概率 —— 不解析自由文本，也不指望模型自己编概率。**模型自己回的那个字母说了算**（它多说一句时取独立的那个字母），概率最高项只作兜底。

- **只判断，不放行**：能不能写、能不能越界是权限档位的确定性规则，判断模型不参与。
- **判断不了就照旧**：没配判断模型、端点不支持 logprobs、超时（两秒）或报错，一律当「没有判断」。
- **端点可本机可云端**：默认填本机端点（证据不出设备）；也可以填官方的云端判断服务（Jev 这类，或任何 OpenAI 兼容的官方模型）—— 这时证据会发到那家服务商。公网地址必须 https，密钥加密存在本机；离线模式下不找云端判断服务。
- **阈值要标定**：0.8 只是起步值 —— 该用评测集标定（见 §3 的轨迹打分）。

### 18.3 2.69.1 的修补

- **审批提醒只弹一次**：状态订阅只做一次（`startStatusWatchOnce`），窗口重建不再让「需要你的确认」弹两遍。
- **托盘提示接着当前状态**：托盘重建时按当前状态初始化提示，不再退回默认文案。
- **判断点听模型自己说的**：优先用模型回的那个字母（「Answer: B」里的 B，不是第一个字符），概率最高项只作兜底。

## 19. 外部生态候选清单（2026-12-08 第二次调研）

口径：GitHub API（未登录，逐个核实仓库元数据与 README）、厂商公开文档。★ 只作当时状态的记录、**不作排序依据**；许可一栏没有明确 SPDX 的，标出来表示只读思路、不抄代码。**清单只记结论与出处**；要动手的单独立项（落地情况见 §20）。

这次调研对应一批新需求：判断模型改用官方大模型、余额与用量、区域截图标注、Skills 编辑、项目记忆、Obsidian 接入。

### 19.1 Obsidian 生态（Vault 接入与 Markdown 编辑）

- **`silverbulletmd/silverbullet`**（MIT，★6754，2026-12-04 仍在推）：Markdown + Lua 的「可塑」知识库。**许可最友好**，架构思路（Markdown 优先、脚本化扩展）值得借；代码不抄。
- **`logseq/logseq`**（AGPL-3.0，★45820）、**`TriliumNext/Trilium`**（AGPL-3.0，★39358）：只读思路，不抄代码。
- **`ragtux/Scoria`**（MIT，★82）：新出的 Obsidian clone，明确「**直接打开 Obsidian vault，不用改格式**」—— 说明读原生 vault 是通行做法，不必自己造格式。
- **`albertoreis86/claude-code-obsidian`**（MIT，★3）：让 Claude Code 读写 Obsidian 原生 Markdown（wikilinks、frontmatter、callouts、tags）—— **正是「Agent 融入 Obsidian」的现成思路**。
- **`syshin0116/nuartz`**（MIT，★5）：把 vault 发布成 Next.js 站，处理 wikilinks / embeds / callouts / canvas / bases —— 阅读态要处理的语法清单可参考。
- **渲染与编辑器**：`remarkjs/remark-gfm`（MIT，★1265，GFM 表格与任务列表）、`mdx-js/mdx`（MIT，★19883）、`doocs/md`（WTFPL，★13589，中文 Markdown 编辑器界面）。编辑器界的两个热门货：`Milkdown/milkdown`（MIT，★12122，插件式的所见即所得 Markdown 框架）与 `mdx-editor/editor`（MIT，★3731，React 的富文本 Markdown 编辑器）—— **我们都不引**：`src/renderer/content/note/live-preview.ts` 已经是 CodeMirror 6 的 Obsidian 式即时渲染，Obsidian 接入直接复用它。

### 19.2 用量与余额

- **`BerriAI/litellm`**（★64683，许可未声明）：LLM 网关 + 成本跟踪 —— 思路是「**本地记账**」，不依赖厂商开放的账单接口。
- **`kenz1117/dsh-ui-usage-billing`**（MIT，★109）：DeepSeek Harness 的用量账单插件（侧栏成本指标、从会话日志聚合真实用量、多厂商价格表）—— 与我们同源的先例。
- **`Nitjsefnie/claudit`**（MIT，★18）、**`sshnaidm/spenda`**（Apache-2.0，★7）：自托管的本地用量与成本面板。

### 19.3 区域截图与标注

- **`mg-chao/snow-shot`**（★8383，许可未声明）、**`ksnip/ksnip`**（GPL-3.0，★3398）、**`mrgoonie/winshot`**（BSD-3-Clause，★592，Wails + React）、**`1003129155/jietuba`**（MIT，★632，中文长截图 / 标注 / OCR）：成熟的「框选 + 标注」实现，交互值得参考；**GPL 的不抄代码**。

### 19.4 Skills 与项目记忆

- **`anthropics/skills`**（★205497，许可未声明，2026-12-04 仍在推）：官方 Agent Skills 仓库 —— **SKILL.md 就是事实标准**，内置技能的目录与命名照它。
- **`Joessst-Dev/faehigkeiten`**（MIT，★3）：TUI 管理 skills（安装与跟踪）—— 说明「随时查看与编辑 skills」是生态里的常见需求。
- **`mem0ai/mem0`**（Apache-2.0，★70176）、**`RRFRRF/project-memory-skill`**（跨会话项目记忆：bug 队列、ADR、handoff 都放 Markdown 文件）、**`georgeantonopoulos/obsidian-cli-memory-bank-skill`**（MIT，★7，Obsidian 记忆库 CLI）—— 「记忆文件放进 Obsidian 库」正是我们要支持的做法。

### 19.5 合理性与可实现性判断

- **判断模型改用官方大模型：合理且可实现。** 判断点本来就是一次「只出一个标签」的请求，任何 OpenAI 兼容端点都能做；原来的「只放本机」是产品自己的保守选择，不是技术限制。代价要说清：证据（端点地址、验证失败摘要）会发到那家服务商 —— 与把聊天模型放云端是同一件事，所以做成**显式填写 + 可留空 + 离线不连**。
- **余额与用量：部分可实现，结论是「余额看厂商、用量自己记」。** 厂商开放的余额接口只有少数几家（DeepSeek `/user/balance`、OpenRouter `/api/v1/credits`）；「今日用量 / 累计用量 / 模型明细」没有任何厂商接口能给出，**只能本地记账**（按响应里的 token 落库 + 自己的价格表换算）。我们已有 `usageOf` 与价格表，缺的是落库与聚合。
- **区域截图 + 标注：合理且可实现。** Electron 的 `desktopCapturer` + 透明置顶覆盖层 + canvas 标注是成熟路径（见 19.3 的四个实现）。要盯紧的是**现场恢复**：覆盖层结束或失败都要把窗口状态还原。
- **Skills 一键查看与编辑：合理且可实现。** SKILL.md 是纯 Markdown，我们已有 CodeMirror 编辑器。真正的坑是**内置技能每次启动会被覆写** —— 用户改的内容会被还原，必须先解决这件事，否则「能编辑」是假的。
- **项目记忆（每项目独立、可读可改、一键扫描给建议）：合理且可实现。** 我们的记忆本来就按 `projectId` 分文件（`notes/memory/<safe>.md`），缺的是界面、建议与「每周自动复查」的到期机制。建议的生成**本轮不接模型**，用可解释的规则统计（重复命令、重复报错），不猜。
- **Obsidian 接入 + 丝滑的 Markdown 编辑器：合理，可实现，但要分期。** 「读原生 vault」没有技术障碍（Scoria 就在这么做），编辑器也不用新依赖（我们已有 Obsidian 式即时渲染）。但「与 Obsidian 观感完全一致」是个无底洞 —— 现实做法是**先对齐阅读态**（Properties、Callout、表格里的双链）+ 复用现有编辑器，Live Preview 级别的编辑体验留到后面。
- **网页操作收尾截图确认：合理，且是最便宜的一条。** 它是行为规则，不是新机制：完成浏览器任务前必须看最终页面状态并截图确认，弹窗、报错、没走完的流程都要处理完。
- **预览自动让出空间：合理，可实现。** 左侧会话列表的展开状态本来就在 `openProjects` 里，预览开着时临时收起、关掉后自然恢复，不需要额外的状态机。
- **记忆支持符号链接：合理，且必须做。** 用户会把记忆放进 Obsidian 库或同步盘，那里面就是符号链接；写入必须落在真实文件上，否则会把链接写坏或写穿权限边界。

## 20. 2.70.0 落点：判断模型上云端、区域截图、Obsidian、项目记忆

一批需求一起做，边界写在各节里；这一节只记「东西在哪、为什么这么放」。

### 20.1 判断模型支持官方云端服务

- 配置：设置 › 模型供应商 › 判断模型（地址 + 模型 id + API Key）。地址本机或公网都行，**公网必须 https**（`src/main/settings/prefs.ts` 的 `setDecisionEndpoint` 挡住明文公网）。
- 密钥：`src/main/credentials.ts` 里单独一个加密文件 `decision-model.bin`（safeStorage），**不进 SQLite、不回渲染层** —— 设置页只拿到「配没配」。
- 判断请求：`src/main/agent/decision.ts` 带 `Authorization: Bearer`，**离线模式 + 非回环地址 = 不判断**（判断不了就照旧，不把会话状态发出去）。
- 判断点仍只管两处决策（路由、验证回路），**不进放行判定**。

### 20.2 区域截图与标注

- 主进程 `src/main/agent/screen-region.ts`：抓整屏 → 置顶透明覆盖层 → 等框选与标注 → 落成聊天图片（复用 `stageChatMedia`）。
- 覆盖层是独立页面（`src/renderer/features/screen-region/`）+ 独立 preload（`src/preload/screen-region-overlay.ts`）；主窗口那一套 API 不给它。
- 覆盖层结束或失败都要还原现场（主窗口焦点、覆盖层自己销毁）。
- shortcut: 只截主显示器、只能改选区大小不能整体平移、标注只有画笔与方框、底图走 JPEG 传输（有损）—— 要多屏、文字标注或无损底图时再升级。

### 20.3 Obsidian 库

- 主进程 `src/main/agent/vault.ts`：读 Vault 树、读写笔记（原子写）、目录穿越与越界防护；`vault_open` 工具把笔记摆到右侧并把正文读回给模型。
- 渲染层 `src/renderer/content/obsidian/`：文件树 + 阅读/编辑面板；阅读态用 react-markdown + remark-gfm + 自写的 remark 插件（Properties、Callout、双链，含表格单元格里的双链）。
- 编辑复用现有的 CodeMirror Markdown 编辑器（`src/renderer/content/note/MarkdownEditor.tsx`）—— **不引新的编辑器依赖**。
- shortcut: 只读 Properties（编辑仍在原始 Markdown 里）、相对图片链接不渲染、没有反向链接与图谱 —— 与 Obsidian 完全对齐是长期工程。

### 20.4 项目记忆、每周复查与符号链接

- 记忆文件：`<userData>/notes/memory/<projectId>.md`（本来就有），新增 `.knowledge.md`（会过时的事实）与 `.suggestions.md`（扫描建议）。
- 符号链接：`notes.ts` 的 `resolvedMemoryFile` 逐级 realpath —— **写入永远落在真实文件上，链接本身留着**；链接指向记忆目录之外的直接拒绝。
- 面板：项目菜单 › 项目记忆（工作台新标签 `memory:<projectId>`）。
- 每周复查：知识文件头记最近核验时间，超过 7 天（`KNOWLEDGE_REVIEW_DAYS`）→ 主进程在 Agent 空闲时推一条提醒，**不自动跑模型**；模型用 `project_knowledge_verify` 工具复核并写回。
- 扫描建议：`buildSuggestions` 是可解释的规则统计（重复命令、重复报错、重复提问、标题高频词、聊天里的待办），**本轮不接模型**。

### 20.5 网页任务收尾与预览让位

- 收尾截图确认是**行为规则**（`src/main/agent/rules.ts` 的 GLOBAL_RULES），不是新机制：完成浏览器任务前必须看最终页面状态并截图。
- 预览让位：左侧会话列表的展开状态本来就在 `openProjects` 里，`ProjectSessionNav` 见到有预览标签就临时收起 —— 关掉预览自然恢复，不需要额外状态机。

### 20.7 用量与余额

- 用量**从本机会话记录统计**（`src/main/agent/usage-ledger.ts`）：内核的 JSONL 里每次模型回复都带 usage 与费用，扫一遍就有今天、累计与按模型的明细。
  - 不在热路径上自己记账：漏记一次就少一截；记录本身就是权威数据，也不用改数据库 schema。
  - shortcut: 单文件最多读 8 MB 尾段、最多扫 300 个会话文件（新的优先）—— 超大历史会话会被截断，界面会写明。
- 余额**问服务商**（`src/main/agent/balance.ts`）：只认能确证的两家（DeepSeek 的 `/user/balance`、OpenRouter 的 `/api/v1/credits`），其余明确显示「该服务商未提供余额接口」，不猜字段名。
  - 密钥只在主进程用一次，不进日志、不回渲染层；离线模式不查余额。
- 界面挂在 设置 › 模型供应商 底部（没有单独的分区）：余额与用量本来就是按服务商看的。

### 20.8 Skills 随时可看可改

- 写入：`capabilities:write-skill` 只能改**全局技能目录下的 SKILL.md**（`resolveSkillFile` 挡住目录穿越）。写入是整文件覆盖（SKILL.md 很小，写坏了在设置里再改一次即可）。
- **内置技能改过就不再被盖回去**：`ensureBuiltinSkills` 启动时仍会把应用内的版本写到 `~/.ti-agent/skills`，但**用户改过的那几个跳过**（名单存在设置里）—— 否则「能编辑」是假的，改完下次启动就没了。
- 「恢复默认」把应用内的版本写回去并撤掉标记。

### 20.6 接线约定（新模块不要在顶层注册 IPC）

主进程的 IPC 一律在函数里注册（`registerXIpc()`），由 `src/main/index.ts` 启动时调一次 —— 模块顶层注册会让只 mock 了部分 electron 的测试全崩。

## 21. 外部生态候选清单（2026-12-08 第三次调研）

口径：GitHub API（未登录，逐个核实仓库元数据）、官方文档。★ 只作当时状态的记录、**不作排序依据**；许可没有明确 SPDX 的，标出来表示只读思路、不抄代码。

这次对应一批交互与稳定性需求：按住说话、Excalidraw 画布、代码高亮与预览限量、上下文压缩与超长自愈、浏览器缩放与呼吸光、大仓库、终端复用、远程连接。

### 21.1 画布与编辑器

- **`excalidraw/excalidraw`**（MIT，★137061，2026-12-07 仍在推）：事实标准的手绘白板。**我们不引这个包**（体积大、自带 React 运行时），改为按 .excalidraw 的 JSON 格式自实现一个够用的画布（矩形/椭圆/箭头/画线/文字，可拖动、可存回 JSON）。
- **`shikijs/shiki`**（MIT，★13961）：语法高亮的事实标准，**我们已经在用**（经 streamdown 的 code 插件）。增量高亮沿用它自己的思路：同一段代码的 token 序列可复用，不必整块重算。

### 21.2 语音输入

- **`ggml-org/whisper.cpp`**（MIT，★55992）：本机语音识别的现实选择；**我们已经有一条本机转写通道**（Windows 自带识别 + 可配的本机转写服务），按住说话只是把「按下开始、松开结束」接到这条通道上，不需要新的模型。
- 浏览器原生那条路（Web Speech API）在 Electron 里不可靠且会外传音频 —— 我们的录音仍留在本机，走既有的转写通道。

### 21.3 上下文、超长与重试

- **`Aider-AI/aider`**（Apache-2.0，★50393）：仓库地图与上下文压缩的经典实现；**`cline/cline`**（Apache-2.0，★72105）、**`continuedev/continue`**（Apache-2.0，★36635）、**`RooCodeInc/Roo-Code`**（Apache-2.0，★24226）：都是「压缩失败就重建上下文继续跑」的现成思路。
- 结论：**超长请求自愈与空回复重试该由我们自己做**，因为「超了多少、还有哪些出路」要用我们自己的上下文用量口径（`contextUsageView`），别人的实现给不了这个数。

### 21.4 检索、终端与远程

- **`tavily-ai/tavily-js`**（MIT，★100）与 **`searxng/searxng`**（AGPL-3.0，★40287）：联网检索的两条路。**我们已经有了自己的**（Brave / Google / DeepSeek / 自定义端点，注册了搜索服务就默认开启），不再依赖外部 MCP。
- **`zellij-org/zellij`**（MIT，★36582）：终端复用的思路（复用已有会话而不是每次新开）；PTY 本身我们已经在用（`node-pty` 预编译包），复用规则要按我们的会话模型自己写。

### 21.5 合理性与可实现性判断

- **按住说话：合理、可实现。** 现成件是「录音（PCM→WAV）+ 转写」这一段已经有了，缺的只是按住/松开的交互与状态迁移；识别仍在本机或用户自己的服务商。
- **Excalidraw 画布：合理、可实现，但要接受「简化版」。** 文件格式是公开 JSON，自实现够用的画布完全可行；与 Excalidraw 本体一致的交互（自由手绘笔、协作、贴图、无限画布）不在本轮范围。
- **代码高亮增量 + 预览限量：合理、可实现。** 高亮已经在用 shiki，缺的是缓存与增量；限量渲染是纯前端的事。**不需要新依赖。**
- **压缩进度 / 空回复重试 / 超长自愈：合理、必须做。** 这三件事现在会让一轮白跑或整轮报废；「超了多少」要用我们自己的上下文用量口径，所以只能自己实现。
- **浏览器缩放与呼吸光：合理、可实现。** Electron 的 WebContentsView 不替子视图做 ctrl+滚轮缩放（要自己接），呼吸光用注入样式实现（不碰页面脚本）。
- **大仓库 / 后台命令 / 远程连接 / 终端复用：合理、可实现。** 共同点是「都要有界」：命令超时、轮询退避、重连退避、终端复用规则 —— 都是主进程的状态管理，不需要新依赖。

## 22. 2.71.0 落点：交互手感与上下文韧性

一批「让人少等、少卡、少返工」的改动；调研见 §21，落点按模块记。

### 22.1 按住说话与提示词优化

- 麦克风按钮改成**按住即录、松开转成文字**：复用现成的录音与转写通路（§22.6 的语音），只是把「点一下开始」换成「按住开始」。
- 提示词优化按钮放在截图按钮右边：主进程用**当前会话正在用的那家模型**改写一次（§18 的判断模型同一条路：一次请求、一段文本），结果只填回输入框。
- 提示词优化的密钥与端点仍来自已配置的供应商，离线模式下只用本机模型。

### 22.2 上下文韧性（压缩、空回复、超长）

- **压缩进度**：压缩开始/结束/各阶段发一条单行纯文本（`src/main/agent/compaction-progress.ts`），界面在对话里显示，字号与正文一致。
- **空回复重试**：模型返回空内容自动重试（`EMPTY_REPLY_MAX_RETRIES = 2`），超过上限如实说「连续返回空回复」，不静默收尾。
- **超长输出转存**：大工具输出自动落本机并留一条指针（复用 output-index / search_output），不再整轮报废。
- **超长请求自愈**：先压缩 → 再裁掉过大的工具输出 → 还不行就重建上下文（`OVERFLOW_MAX_REBUILD_ATTEMPTS = 2`），每次重建都有进度提示留痕。
- 错误信息要**说清超在哪里**：哪一轮、哪个工具输出、当前用量与上限各是多少（用我们自己的 `contextUsageView` 口径，别人给不了这个数）。

### 22.3 渲染性能

- 聊天代码块**增量高亮**（`src/renderer/content/chat/code-highlight-cache.ts`）：复用已算好的语法状态，不整块重算。
- grep / read / find / ls 的预览**限量渲染**：超出的部分折叠成一行说明，不再一次塞进 DOM。

### 22.4 浏览器与预览

- **呼吸光**：Agent 操作内嵌浏览器时，页面四周亮起蓝色呼吸光（往页面里注入一段样式，不碰它的脚本）；轮末或停止时熄灭。
- **捏合缩放**：受管浏览器（WebContentsView 自己做 ctrl+滚轮缩放，Electron 不替子视图做）与 HTML 预览（缩放作用到内层文档，外框缩放只会把画面裁掉）。
- **阅读列宽**：Markdown 预览的正文列随面板变宽，最宽 960px；表格有自己的样式与横向滚动；`#` 小节锚点能在预览里跳。

### 22.5 有界：命令、轮询、连接、终端

- 单个 git 命令**最多等 3 秒**，超时按「没有变更」处理；变更快照改成**按需记录**。
- 后台命令被手动关掉或已不可用时**自动停止轮询**；轮询有退避与上限。
- 远程连接断开**自动重连**（退避 + 上限），恢复后进行中的任务不直接失败。
- Windows 上**复用空闲终端**（`src/main/terminal/reuse.ts`）：后台换目录只改当前 shell 的目录，不反复开新窗口。

### 22.6 三个修复

- **远端 SSH 路径归一化**：远端是 POSIX，路径里的反斜杠是合法文件名字符，不能一律换成 `/`（`src/main/workspace/api.ts`）。
- **暂停/阻塞时的目标上下文**：计划文件按「行首的已知标题」切小节（`src/main/agent/notes.ts`），正文里的 markdown 标题不再把目标截没；目标也不再只取第一行。
- **脚本语法错误时的命令提取与审批**：词法器补上「引号没闭合」的判断（`src/main/agent/shell-lex.ts`），这种命令一律先问用户 —— 看不懂的命令不能当成没有风险。

## 23. 2.72.0 落点：Excalidraw 画布

.excalidraw 是 Excalidraw 的 JSON（{ type, elements, appState, files }）。不引 @excalidraw/excalidraw 包（体积大、自带整套 React 运行时），自实现「够用画布」。

### 23.1 格式层（渲染层纯函数）

- src/renderer/content/excalidraw/excalidraw-format.ts：解析/序列化/边界与编辑操作。
- **只动改过的元素**：元素对象（raw）原样保留，编辑时替换 raw 里少数几何字段（x/y/text…），未知类型与未知字段（frame、embed、files…）照原样写回 —— 画布来回 Excalidraw 不丢数据。
- 支持的几何：rectangle / ellipse / diamond / line / arrow / text / freedraw；其余类型跳过渲染但保留。
- 判定：src/shared/files.ts 的 formatByName 认 .excalidraw，opensInEditor 对它返回 false（走预览而不是文本编辑器）。

### 23.2 查看与编辑

- src/renderer/content/excalidraw/ExcalidrawView.tsx：SVG 渲染 + 选择/矩形/椭圆/直线/箭头/文字六种工具；可拖动（存抓取偏移，落点不跳）、Delete 删除、双击文字编辑、ctrl+滚轮缩放、保存把序列化结果写回。
- 预览标签：previewBranchOf 新增 excalidraw 分支，ContentLoader 新增可选 saveText(tabKey, text, revision)（WorkbenchShell 实现，只对本地文件条目），保存后把主进程返回的新 revision 记回，下次保存不用重新打开。
- Obsidian：listVaultTreeAt 现在列 .md 与 .excalidraw 两类（VaultTree 的显示名对画布保留后缀）；NoteView 按路径后缀分流到画布视图，保存走既有 vault:write。

### 23.3 保存通道

- workspace:save-excalidraw（src/main/workspace/api.ts 的 saveWorkspaceExcalidraw）：只放行扩展名是 .excalidraw 的条目，内容必须是 { elements: [...] } 结构的 JSON，上限 2 MB；revision 校验与笔记同一条 writeLocalText 链路。主进程是信任边界，不做完整画布语义校验。
- 远程文件只有「查看」没有保存：saveText 对远端条目直接拒绝，界面上明确提示。

## 24. 2.73.0 落点：修「看起来没反应」与有界资源

这一批的共同点是：功能本身在跑，但用户感知不到，或者资源没有上界。

### 24.1 截图入口（真机复现后的修复）

- 症状：点输入框的截图按钮「没反应」。
- 用 CDP 逐层排除：桥在、按钮在、覆盖层窗口可见且全屏有焦点、pointer 拖选也正常。真正的问题是**未选区时覆盖层完全不绘制压暗层**，显示的画面与真实屏幕逐像素一致 —— 用户看不出进入了截图模式。
- 修复：region 为 null 时整屏压 28% 暗色（src/renderer/features/screen-region/RegionOverlay.tsx）；选区建立后仍是原来的 55% 压暗 + 亮区。

### 24.2 授权卡片说清原因

- SIDE_EFFECT_COMMANDS 从正则数组改成 { pattern, reason, impact }：判定与展示共用同一份事实。
- ApprovalAction / ApprovalRequest 新增 reason 字段，confirmationDetail() 生成「做了什么 + 会坏掉什么」；引号没闭合这类看不懂的命令如实说明判断依据，不编造副作用。

### 24.3 有界的内存与请求

- 终端：单块输出上限 256 KB（超出保留尾部并写明省略字符数），回放缓冲先裁块再拼接（src/main/terminal/limits.ts）。
- 浏览器截图：长边超过 1568px 等比缩小并转 JPEG（fitShotSize），小图保持原 PNG 行为不变。
- 预览与笔记：窗口聚焦触发的重读加 1.5 秒节流，切窗口不再重复读同一份文件。
- 模型列表：打开「添加模型」自动拉一次可用模型，30 秒内不重复请求。

### 24.4 失败要按事实判定

- 写文件报错后先读回磁盘比对：内容一致就算成功（写已落盘但收尾报错的场景），避免重试/回滚把写好的内容弄丢。
- HTTP 型 MCP：会话失效（连接关闭、404/410、session not found）时重新握手并重试一次；stdio 不重试（进程退出是本地事实）。

### 24.5 安装与卸载

- 卸载段执行完打开 https://tiagent.net；静默卸载（/S）不弹浏览器。

## 25. 2.74.0 落点：副屏截图与开发运行时

### 25.1 截图覆盖层跟随鼠标所在的显示器

- 原先 `captureScreen()` 固定 `getPrimaryDisplay()`：用户在副屏点截图，覆盖层出现在主屏，看到的是"一块没变化的屏幕"，判定功能没反应。2.73.0 修了压暗层，这一条修位置。
- 现在用 `getDisplayNearestPoint(getCursorScreenPoint())`：点在哪个屏幕就在哪个屏幕框选。

### 25.2 开发运行时检测（`src/main/runtimes.ts`）

- 每秒都不该让用户等：4 个检测并发跑，单条 4 秒上限，`python` 失败再试 `python3`（Windows 上 python 常被 Store 别名占着）。
- 版本解析是纯函数 `parseRuntimeVersion`：python 的 `Python 3.12.1`、node 的 `v24.22.1`、java 写 stderr 的 `openjdk version "21.0.1"`、go 的 `go version go1.22.1 windows/amd64` 各自格式，5 条测试钉住。
- 三态而不是两态：**没装**（给安装指引）/ **装了但认不出版本**（同名程序占位）/ **装了**。把「认不出版本」谎报成「没装」会让用户白装一遍。
- 只读：固定参数子进程，不写文件、不改 PATH（与 `env-probe.ts` 同一原则，那个给模型看自由文本，这个给设置页看结构化结果）。

## 26. 2.74.1 落点：运行时虚报与 `/` 候选缓存

### 26.1 占位别名不算「已安装」（`src/main/runtimes.ts`）

`execFile('python', ['--version'])` 在 Windows 上可能「成功」执行，但真正被执行的是微软商店占位程序或卸载后残留的 shim，吐出来的是 `No Python at '"C:\...\python.exe'` 这类提示。原先只要命令有输出、又认不出版本号，就报「已安装」，用户照着改 PATH 也无用。现在先用 `isBrokenAliasOutput()` 认出这类输出，当没装处理并继续试下一个命令名（`python` → `python3`）；所有命令名都只剩占位时，提示语直接指向「设置 › 应用 › 应用执行别名」。

### 26.2 `/` 候选按会话缓存（`src/renderer/content/chat/extension-session.ts`）

扩展命令要等会话实例建好、扩展加载完才知道，原先每次打开 `/` 都重新问一遍，首次打开必等一轮握手。现在按会话缓存 30 秒、并发请求合成一次；空结果不缓存（多半意味着扩展还没加载完），composer 挂载时预热一次。

## 27. 2.75.0 落点：坏数据自救与远程失败归因

### 27.1 启动失败不再等于「打不开」（`src/main/recovery.ts`）

启动链路的 catch 原先只 `showErrorBox` 再 `app.exit(1)`：数据库或配置坏掉时，用户拿到的是一句原始报错和一条死路。现在先判 `isCorruptionError`（SQLite 损坏 / 根本不是数据库 / JSON 截断），命中就弹三选：**备份并重置后启动**（整目录改名留档 → 重启）、**重启试试**、**退出**。

- 重置一律先改名留档，改名失败就**不做**重置 —— 宁可让用户手动处理，也不无声丢数据。
- 「由更新版本的 TI Agent 创建」明确**不算**损坏：那种情况重置只会白丢数据，正确出路是换回新版。
- 弹窗用同步 API：此刻还没有可用的界面，异步框没人接得住。

### 27.2 远程失败按类别给方向（`src/main/remotes/transport.ts`）

`sshErrorMessage` 原先只有三条分支，域名解析、网络不可达、端口没服务全挤进「无法连接远端」。现在 `classifySshFailure` 分成九类：host-key / host-key-changed / auth / dns / refused / network / timeout / disk / sessions / unknown，各给一条能动手的说明。

- **指纹「变了」单独一类**，不和「没确认过」混：前者可能是系统重装，也可能是中间人，说明里明确要求先确认再删 known_hosts。
- 归类顺序有意义：并发的认证失败（`Too many authentication failures`）算 auth，不能落到 sessions。
- 磁盘满与会话上限是「连上之后」的问题，说明后附 stderr 第一行，便于定位。
- `remoteDiskFreeKb` 走 `df -Pk ~`，`probeConnection` 在连上后立刻查一次，低于 `REMOTE_DISK_WARN_KB`（512 MB）就在结果里提醒。**并发连接无法在连接前检查**（要连上才看得见），所以只做失败时的归类归因。

## 28. 2.76.0 落点：定时任务从「能跑」到「可管」

### 28.1 契约（`src/shared/tasks.ts`）

`TaskItem` 增加 `lastSessionId` 与 `runs`（最近 5 条 `{ at, ok, error, sessionId }`）。`TasksApi` 增加 `rename(id, name)` 与 `runNow(id)`。

- 两个新字段在 `taskSchema` 里带 `.default()`：老数据没有它们，升级后照样读得出来，不会因为「字段缺失」把已有任务丢掉。
- `finishTaskRun` 的 `sessionId` 是可选参数：既有调用点不必都改签名。

### 28.2 存储与调度（`src/main/tasks/store.ts`、`scheduler.ts`）

- `listTasks()` 按 id 去重（后写的胜）：库里真有重复时界面会画两张一样的卡片，这层保证不出现。
- `renameTask()` 只改名字，调度、提示词、运行记录、下次执行时间都不动 —— 改名不该重排任务。
- `finishTaskRun()` 在新的在前的位置插一条记录并裁到 5 条，同时写 `lastSessionId`。
- `runTaskNow()` 复用调度器的 `running` 集合：同一任务不会并发跑两遍，重复点击会被明确拒绝。
- 失败才弹系统提醒（`systemNotifyToast`），成功安静留在会话里。

### 28.3 界面（`src/renderer/features/tasks/TasksView.tsx`）

卡片新增「立即运行」「查看结果」两个图标按钮；点任务名就地改名（Enter 提交、Esc 取消）；底部显示最近 3 次执行的 ✓/✗。查看结果走既有的 `useNavigationStore.openChat(sessionId, projectId)`，不新造导航通道。

## 29. 待做：分叉会话的现成 API（已核实，未接线）

Pi 的 `SessionManager` 已经提供分叉能力，不需要自己搬 JSONL：

- `createBranchedSession(leafId): string | undefined` —— 「只保留从根到指定 leaf 的那条链」，写成一个**新的会话文件**并返回路径。原文件不动，所以分叉天然安全。
- `branch(id)` / `resetLeaf()` —— 只移动 leaf 指针，不删条目；在同一个文件里改分支时用这两个。
- `getEntries()` / `getTree()` / `getLeafId()` —— 列条目与当前 leaf，分叉点（任意历史轮次）就是某个 entry 的 id。

**已落地（后端）**：`forkSession(id, leafId)`（`src/main/agent/session.ts`）、IPC `chat:fork`、预加载 `chat.fork(sessionId, leafId)`。要点：

- 重名分叉出来的会话标题带「（分叉）」后缀，便于在列表里区分。
- 没有活实例时用 `SessionManager.open(file, undefined, cwd)` 只读打开会话文件；**不传 sessionDir**，让它按会话自己的 cwd 找目录（与 `openPiSession` 一致）。
- 运行中分叉是安全的：`createBranchedSession` 只读条目、另写新文件，不动 leaf 指针，所以新文件是当时那一刻的快照。

**界面入口（已接）**：`ChatThread` 的 `MessageActions` 多一个「从这里分叉」，参数是 `sessionId + turnId`。因为消息投影里没有 Pi 条目 id，主进程用 `forkSessionAtTurn(id, turnId)` 反查：turnId 写在 `META_PREFIX` 里，扫「提到它的消息条目」定位这一轮，再向后取到下一轮用户消息之前的那一条作为分叉点。

命令入口（`/fork`）仍然不做：`runSessionCommand` 的返回值语义是「同一个会话的快照」，而分叉返回的是另一个会话，接上去界面不会切过去。
