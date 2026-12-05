# 优化与增强方案

> 2026-11 巡检产出。四个方向并行静态勘察：**性能与体积 / 可靠性与数据安全 / Agent 内核与工具面 / 界面体验与功能缺口**。
> 每条都带 `文件:行号` 证据；**静态阅读得出、未实跑验证的结论已单独标注**，动手前先复现。
> 下面按「先做什么」排，不按发现顺序排。

## 进度（2026-11-03，第一批 2.40.0，第二批 2.41.0，第三批 2.42.0，第四批 2.43.0，第五批 2.44.0，第六批 2.45.0，第七批 2.47.0，第八批 2.48.0）

**已做完（2.40.0）**：1（凭据加密 + 界面只拿脱敏条目）、2（截屏过授权闸门 + 临时目录清理）、
3（bash 的出网边界）、4（grep/find/ls 也走路径判定）、7（Agent 写文件原子化）、
8（只读档不做自动验证 + 验证记审计）、24（删掉搜索里的死分区）、25（删掉死快捷键）、
33（模型目录挪出启动关键路径）、39（删掉没用的依赖，装包少约 3.8 MB）。

**已做完（2.41.0）**：5（路径判定解符号链接与 junction）、6（MCP 工具纳入权限与审计）、
9（备份恢复入口）、10（迁移幂等 + 凭据文件挪到提交后写）、11（检查点恢复先留整体快照）、
12（审计按类分别留条数）、13（压缩时单独调摘要预算）、14（编辑唯一性失败给候选 + 补丁式编辑）、
15（召回整份索引 + 抬高正文上限）、16（记忆可搜可删 + 总量上限）、
17（验证口径把 lint 拆出来）、18（评估：10 场景 × 3 次取中位数 + 跨场景聚合）、
19（诊断计数默认记 + 每步耗时可见）、20（思考档位未知时如实说）、21（设置页讲清只支持 OpenAI 兼容）、
26（--ink-3 提到 WCAG AA）、27（5 个自绘浮层换 Radix Dialog）、28（资料页空状态 / 会话重命名 /
导入进度与取消）、29（错误标题目录 ~20 条 + toast 带「重试」）、31（补 5 个高频快捷键）、
32（ChatHome 改 lazy，首屏少三块重依赖）、34（启动的媒体清理改异步）、35（审计按天倒序、够数即停）、
36（仓库根与文件清单记忆 + 没变不重写缓存）、37（会话文件只看尾部）、38（会话私有目录 / 索引缓存 /
阅读位置都不再无界增长）。

**已做完（2.42.0）**：22 / 23 的前三批 —— 界面上的文字、按钮与输入框提示、通知标题与描述、
表单校验提示接进语言包（900 条译文）；错误标题目录 22 键改成取值器；模块级文案表改惰性求值；
门禁口径修正（注释、测试夹具与 t() 的中文兜底都不再算进硬编码中文）。

**已做完（2.43.0）**：14 的工具本体（`apply_patch`：模型给统一 diff，工具按上下文贴上去，
行号偏几行也能贴上，对不上就报错并指出位置）；设置分组标题的 key 修复（不再显示
`settings.group.basic` 这类原始 key）；出包收尾进仓库（`scripts/package-finish.ts`）。

**已做完（2.44.0）**：22 / 23 的第四批 —— 渲染层剩下的界面文案继续进语言包（新增 278 条译文，
硬编码中文 713 → 337 行）；模块级 `t()` 全量改惰性求值并加门禁（`scripts/module-scope.ts`
按作用域判定，导入时求值的调用点一律拦下）；全局搜索里设置入口的分类名与摘要跟着界面语言走。

**已做完（2.45.0）**：22 / 23 的第五批 —— 渲染层 `.ts` 文件里的界面文案接进语言包（新增 70 条译文，
硬编码中文 337 → 259 行）；模块级 `t()` 的守卫修好四类误判（多行函数签名、类型标注、返回类型标注、
箭头函数）；试验功能三处「开了没效果」修掉：验证回路不再每一轮都跑、开关读失败不再被缓存成全关、
侧栏 Git 芯片不再是没有会话时的死按钮。

**已做完（2.46.0）**：22 / 23 的第六批 —— 前几批正则够不着的三类（JSX 文本节点、跨行 JSX 文本、
模板字面量里的中文）改用 TypeScript 语法树按语法取，新增 102 条译文，硬编码中文 258 → **143 行**。

**已做完（2.47.0）**：**实时看屏**（用户追加的需求，不在原 40 条里）—— 移植
[SAOS-3624/dsh-see-now](https://github.com/SAOS-3624/dsh-see-now)（Apache-2.0，许可与 NOTICE
在 `vendor/dsh-see-now/`，改动说明见同目录 README）：变化分与留帧的三条判据
（`src/shared/screen-frames.ts`）、分镜拼图的排布（`src/shared/screen-pack.ts`）。
采集在离屏窗口里做（`offscreen: true` + `getDisplayMedia`，用户看不见、不抢焦点、不占任务栏），
主进程只收成品图；`screen_watch` 工具四个动作（watch / peek / stop / status），
画面变了用 Pi 的 `sendCustomMessage(..., { triggerTurn: true })` 把模型叫醒；
质量档位（采样帧率与单格大小）与节奏档位（切点门槛 20/12/7、叫醒间隔 30/15/8 秒，取自上游 `PACES`）、
区域截取、摄像头与本地视频文件源、黑帧探针（macOS 未授权）与失败诊断（扫描帧数与最高变化分）。
**已知边界**：小面积变化按上游设计抓不到（改看局部区域或用节奏档位 dense）；
macOS 未给屏幕录制权限时会拿到纯黑帧，采集页会探出来并如实报。

**已做完（2.48.0）**：把上一轮列下的「跳过」全部补上：

- **图标钮收敛到共享组件**（#30）：24 处裸 `<button>` 换成 `IconButton`，`nav-styles.ts` 里两份
  本地 class 串删掉；`IconButton` 补上与 `button.tsx` 一致的焦点环。剩下 12 处各有形态上的理由
  （窗口标题栏控件、分段按钮的一半、开关、树项行……），逐条写在上面。
- **看屏的灵敏度**：上游那三档节奏是按「整屏换了画面」标的，桌面上的小变化摊到全屏平均里就没了。
  新加一条**局部判据**（数「有多少格明显变了」）与一档 `fine`；门槛按实测矩阵定（0.2% 的画面变化
  = 10 格，0.5% = 16 格 → 门槛取 12 格 ≈ 屏幕面积的 0.25%）。
- **看屏结果窗**：模型这一轮说完后弹一个置顶小窗，显示它看到的那张图与结论，20 秒自己收起、
  不抢焦点；朗读用系统自带的 TTS（文本走环境变量，不拼进命令行），默认关。
- **macOS 屏幕录制权限**：黑帧时不再只给一句话，直接把系统设置的「屏幕录制」那一页打开。
- **Windows 默认档写隔离**：写隔离本身仍做不到（平台限制），但界面把这条限制写清楚了。
- **Linux 构建**：给评测容器用的 Dockerfile 与 electron-builder 目标（**未验收**：本机没有容器
  运行时）；非 Windows 不再下载 MinGit 与编译 Windows 沙箱启动器。

**平台收敛（2026-11-03，2.49.0）**：产品**只做 Windows** —— macOS 的构建目标、随包发布物
（`vendor/bin/darwin-arm64/`）、打包校验脚本（`scripts/verify-macos-package.ts`）与文档一并删除；
截图、登录项、窗口标题栏等 macOS 分支也去掉了。运行时里还留着少量 macOS 分支（终端、文档组件、
内核沙箱的 Seatbelt、键位表）—— 它们在 Windows 上永远走不到，删它们是一次没有收益的回归风险，
留着不再改。Linux 只留评测容器用的那一份构建（`build/linux.Dockerfile`），不再维护。

**已做完（2.50.0）**：**内置浏览器**（用户追加的需求）—— 模型可以用 `browser_use` 自己开网页、读页面、点按钮、
填输入框、按键、截图；页面容器用 Electron 自带的 `WebContentsView`，**不引 Playwright / Puppeteer**
（那些要额外带浏览器二进制），动作模型与 browser-use、chrome-devtools-mcp 一致（元素编号 + 动作）。
**任务栏的名字与图标**：应用名补上 `productName: "TI Agent"`（之前只有包名 `ti-agent`，开发态显示的是
"Electron" 与 Electron 默认图标），同时把数据目录钉死在 `%APPDATA%\ti-agent` —— 应用名一变，
Electron 会把 userData 算到 `%APPDATA%\TI Agent`，老用户的数据会「不见了」。

**没做完（按批次留着）**：

- **22 / 23 i18n 全量英文：界面文案已经全部进语言包**（门禁显示未翻译 0 条）。渲染层还剩
  **143 行**硬编码中文，但这 143 行按设计留着中文：报错信息（给维护者看，29 行）、
  检索关键词与检索索引的条目标题（用户按中文找设置，91 行）、labelKey 的兜底表（8 行）、
  主进程写进数据的协议串（3 行）、CJK 正则与法律文档的匹配串（12 行）。
  门禁的这个数从现在起只是「不许再涨」的闸门，不是待办量。
- **8 的另一半（内核沙箱）**：内核沙箱**已经接在 bash 路径上**（`sandbox.ts` 的 `kernelLaunch` +
  `environment.ts` 的 `prepareKernelSandbox`）：macOS 用 Seatbelt 按 profile 限写，Windows 用 Job Object
  限进程与内存，AppContainer 严格档再加读隔离。剩下的缺口只在 **Windows 默认档**：进程限额不限制写，
  `npm test` 这类包装命令仍能写到项目外 —— Windows 的写隔离要么把整个运行时降完整性（命令就跑不起来），
  要么用 AppContainer（需用户显式选严格档，部分机器不支持）。代码里写明了原因，不假装有这层能力。
  **2.48.0 把这条限制摆到界面上**：设置 › 通用 › 执行权限的内核沙箱那一行，在 Windows 默认档下
  直接写明「进程限额只限进程数、内存与存活时间，不限制写 —— 命令仍能写到工作区之外」，并指向
  AppContainer 严格档。写隔离本身仍做不到（平台限制），但用户不必再猜自己处在哪一档。
- **30 同类控件多套实现**：按钮 3 套、图标钮 3 套样式、空状态各写各的。空状态已由 28 顺带收敛，
  按钮与图标钮的统一还没做（改动面大，先没动）。**悬浮底色已按组件库的约定统一**（2.47.0）：
  8 处小图标钮的 `hover:bg-hover-2` 改成 `hover:bg-hover`，与 `IconButton`、`button.tsx` 的
  outline/ghost 变体一致；侧栏与轨道的强高亮（`--sidebar-accent` 映射到 `--hover-2`）、分段控件与
  选中态按设计保持重色。**图标钮已收敛到共享组件**（2.48.0）：24 处裸 `<button>` 换成
  `IconButton`（`nav-styles.ts` 里的 `chromeIconButton` / `rowIconButton` 两份本地 class 串随之
  删掉，只留 IconButton 没有的「选中态」与「小一号尺寸」两段）；`IconButton` 补上与 `button.tsx`
  一致的焦点环（键盘用户要看得见自己在哪）。**剩下 12 处不收**，各有形态上的理由：窗口标题栏控件
  5 处（`AppShell` 3 + 引导窗口 2，整列宽 48px、关闭是红底）、分段按钮的右半 2 处（`AppShell` 1 +
  `TurnChangesCard` 1，圆角与边框要接左半）、开关 1 处（`role="switch"`）、树项行 1 处、
  图片放大 1 处（包着图片不是图标）、悬浮圆钮 1 处、行内 16px 展开箭头 1 处、标签页里的 20px
  关闭叉 1 处（带扩大点击区的伪元素）。硬换会把版式改坏。
- **14 的完整补丁式编辑**：候选提示与补丁工具本体都已落地（`apply_patch`：模型给统一 diff，
  工具按上下文贴上去；行号偏几行也能贴上，对不上就报错并指出位置）。

## P0 · 安全与数据

> **2026-12-05 复核：下面六条都已修复并接线** —— 1 搜索与 MCP 的密钥已迁到加密文件；2 截屏已过授权闸门；3 命令出网已按公网地址判定（`checkCommandUrls`）；4 grep/find/ls 已过 `guardPathTool`；5 `checkPath` 已 realpath；6 MCP 工具已纳入路径判定、授权闸门与审计。2.63.0 另补两处：与档位无关的「永不触碰」清单，以及命令里不带协议的网络目标判定。下面的原始记录保留作背景。

**1. 搜索服务与 MCP 的密钥明文入库，还完整下发到渲染层**
`src/main/agent/web-search.ts:133-137` 把含 `apiKey` 的 JSON 直接写进 `workspace_settings`；`src/main/agent/mcp.ts:94-98` 的 MCP 配置（`env` 里带 token）同样明文；`src/main/agent/index.ts:403`（`capabilities:list-web-search-entries`）与 `:416-418`（`read-web-search-key`）把原始密钥交给渲染层。
对照：模型服务商的密钥走 safeStorage 加密文件（`src/main/credentials.ts:29-46`），`viewOf` 不含 key（`src/main/agent/providers.ts:79-96`）—— 这条路是对的，搜索/MCP 没跟上。
**做法**：复用 `writeSealed` 把两类密钥挪出 `workspace_settings`；IPC 只回脱敏条目。
**连带**：`docs/DEVELOPMENT.md:389` 写的是「凭据经 safeStorage 加密」，与实现不符 —— 代码改一处，或文档改一处，不能两边都留着。

**2. 截屏没有授权闸门，整屏画面直接进模型上下文**
`src/main/agent/environment.ts:207` 无条件挂载 `screen_capture`；`src/main/agent/screen-capture.ts:41-56` 抓整屏，`:136-147` 把 base64 放进工具结果（随请求发往模型服务商）。bash/write 都有 `confirmAction` 闸门（`src/main/agent/sandbox.ts:154`、`:363`），截屏没有。
另外 `screen-capture.ts:136` 的 `mkdtempSync` 目录从不删除，PNG 留在 `%TEMP%`。
**做法**：截屏纳入同一套授权档位；临时目录用完即删。

**3. bash 没有出网边界**
`src/main/agent/permissions.ts:94-116` 的 `checkCommand` 只查破坏性命令与越界绝对路径；`src/main/agent/shell-lex.ts:93-95` 不认 URL，`http://169.254.169.254/x` 不是路径候选 → 不拦。`src/main/agent/url-guard.ts:56-82` 的公网校验只在 `web-fetch.ts` 里生效。
**做法**：`checkCommand` 对 URL 候选复用 `publicUrl`（解析后必须全是公网地址）。

**4. `grep` / `find` / `ls` 不走权限判定**（_未实跑验证，优先级取决于这条是否成立_）
TI Agent 只接管了 bash/read/write/edit 四个工具（`src/main/agent/sandbox.ts:420-444`），内核的 find/grep/ls 用 `resolveToCwd` 解析路径、没有 allowed-roots 检查（`node_modules/@earendil-works/pi-coding-agent/dist/core/tools/find.js:65`、`grep.js:57`、`ls.js:40`）。若成立，工作区档下 `read` 越界被拦、`grep` 越界不拦。
**做法**：先造一个越界路径实测；成立就把这三个工具也接进 `checkPath`。

**5. `checkPath` 只做词法 resolve，不解析符号链接与 Windows junction**
`src/main/agent/permissions.ts:80-86`（resolve + relative，无 realpath）、`src/main/agent/sandbox.ts:336`、`:381`。同仓库的差异引擎已经把它当边界问题处理（`src/main/agent/changes.ts:224-228`，用 lstat 拒绝 symlink 与 junction）。项目目录里有指向外部的 junction 时（Windows 的 `node_modules` 里很常见），read/write/edit 可以读到越界内容。
**做法**：判定前对目标与 root 各做一次 `realpath` 再比较。

**6. MCP 工具在权限分级、授权闸门与执行审计之外**
`src/main/agent/mcp.ts` 的服务器是主进程直接拉起的子进程，经 `src/main/agent/environment.ts:154`、`:201` 注入；`sandbox.ts` 只覆盖 bash/read/write/edit。叠加第 1 条（MCP 的 `env` 明文且含 token）。
**做法**：MCP 工具调用接入同一套 `checkPath` / `confirmAction` / 审计包装。

## P1 · 可靠性

**7. write/edit 落盘不是原子的**
`src/main/agent/sandbox.ts:381` 直接 `writeFile` 覆写；`src/main/agent/notes.ts:118` 同样。断电会留下半截文件，下一轮模型读到半截内容、`edit` 的 oldText 对不上，变成反复空转。
**注意**：不能一刀切 temp+rename —— `src/main/workspace/files.ts:2-3` 明确说过 rename 会丢掉可执行位、硬链接与符号链接，按目标是不是 symlink 分支处理。

**8. 验证器绕过沙箱与权限分级**
`src/main/agent/verifier.ts:117-125` 用 `execFile` 直接起子进程，不经过 `sandbox.ts` 的 `checkCommand` / `confirmAction` / 内核沙箱。只读档下自动验证照样会写测试缓存、coverage、快照 —— 只读语义被从后门绕过。
**做法**：接到 `sandboxBashOperations` 上，或至少在只读档跳过验证回路。

**9. 数据库版本不符即拒绝打开，应用内没有导入/恢复入口**
`src/main/database.ts:131-132`（`user_version` 不等于 9 直接抛错）、`src/main/migrations/index.ts:21`（文案引导用户删库）。导出只有单向通道：全仓库没有 `backup:import`。
**做法**：加「从备份目录恢复」的导入通道；错误文案从「删掉它」改成「用备份恢复或换个数据目录启动」。

**10. v6→v7 迁移不幂等，重试会跳过会话回填**
`src/main/migrations/v6tov7/index.ts:18-20` 的 `ALTER TABLE ADD COLUMN` 二次执行会报 duplicate column；`:44-46` 凭据文件在 SQL 事务外写盘；`:31` 的提前 return 会在重试时跳过 `:35-39` 的会话 `provider_id/model/effort` 回填 —— 表现为「沿用最近会话」的无声降级。v7→v8、v8→v9 是幂等的（`IF EXISTS`）。
**做法**：先查 `PRAGMA table_info` 再决定是否 ADD COLUMN；凭据文件挪到事务提交之后写。

**11. 检查点恢复逐文件写回，中途崩溃留下半恢复状态**
`src/main/agent/checkpoint.ts:164-173` 逐个 `git restore`，`:143-157` 的 preview 只算差异不做整体快照。
**做法**：恢复前把当前工作区打成一个临时 tree，失败可整体回到恢复前。

**12. 审计默认只留 10 条，文件类回滚窗口很窄**
`src/main/agent/audit.ts:39`（`AUDIT_KEEP_DEFAULT = 10`）、`:104-131`、`:76-97`（只读最近 7 天）。且「改前原文」只在 ≤64 KB 时才留（`src/main/agent/sandbox.ts:87-90`），命令类操作完全无法回滚。
**做法**：文件类（带 `before`）与命令类分开计数，前者保留更久。

## P2 · Agent 能力

**13. 自动压缩不用 TI 的交接单指令，摘要被砍到约 13K token**
`src/main/agent/rules.ts:43-50` 的交接单要求（摘要写清「改了哪些文件/函数名/跑过什么检查」）只在手动 `/compact` 时传入（`src/main/agent/session.ts:1368-1370`）；自动压缩走内核通用摘要。上限是 `min(0.8 × reserveTokens, maxTokens)`，而 `reserveTokens` 默认 16384（`src/main/settings/prefs.ts:232-235`）→ 约 13K token 要顶替 256K 窗口里的 250K 历史。
**做法**：把「余量」与「摘要 token 上限」拆成两个配置；或在 `GLOBAL_RULES` 里强制模型每轮自报改动范围（`rules.ts:17` 已有雏形）。

**14. 没有补丁式编辑，改一行要回传整段原文**
内核 `edit` 要求 `oldText` 在文件里唯一且不重叠（`node_modules/@earendil-works/pi-coding-agent/dist/core/tools/edit.js:85`）；仓库里唯一的 diff 产出是给界面渲染用的（`src/main/agent/patch.ts:32` → `src/main/agent/changes.ts:365`）。改 500 行文件里的一行，要先读整个文件再回传一大段原文，空白差一个字符就整次失败。
**做法（先做这个）**：oldText 唯一性失败时给出最接近候选 —— 比新增整套 diff 工具便宜得多，直接消掉「反复读同一个文件」的空转。

**15. 会话内召回有三条确定的失效路径**
`src/main/agent/memory-recall.ts:41` 的 `TAIL_BYTES = 16MB`，`:96-113` 超过就只读尾部 —— 16MB 之前的历史不是搜不到，是压根没进过内存；可召回总量 = 档位 token × 4，超出被裁（`:198-211`）；纯词面 BM25 对不上（「鉴权 bug」vs「auth middleware」），工具只能提示换个词，而模型手里没有那个词。单条消息正文还截断到 2000 字符（`:34,219`）。
**做法（小）**：分段全量索引、抬高单条截断阈值。（大）真语义召回。

**16. 跨会话记忆只能模型自己写，view 只给最近 40 条且不能搜**
`src/main/agent/notes.ts:148-154` 追加无上限，`:157` 的 `MEMORY_VIEW_LINES = 40`，没有分页也没有按关键词检索。模型这轮忘了 append，下个会话就重做一遍；append 多了，早期结论对它等于永久消失。
**做法**：给 `memory` 工具加 `q`（按关键词筛）与 `offset`，并加总量上限（超限让模型自己合并）。

**17. 验证器不跑 lint，但打分器把 lint 算成「验证过」**
`src/main/agent/verifier.ts:63` 只取 `['test','typecheck','check']`（注释写明「lint 常常又慢又吵，先不跑」），而 `src/main/agent/eval/score.ts:65-73` 的 `VERIFICATION_PATTERNS` 把 `lint` 列为可接受 —— 台账显示「验证过」时 lint 实际从没跑过。
**做法**：把 lint 作为独立、不阻塞的一条接进验证器；打分口径拆成「跑过测试」与「跑过 lint」。

**18. 评估闭环的样本量与阈值撑不起「变好还是变坏」**
`src/main/agent/eval/scenarios.ts:21-58` 只有 2 个玩具级场景；`src/main/agent/test/agent-eval-live.test.ts:33` 退步阈值 0.2；每场景只跑一次；打分是「通过项比例」，场景之间没有聚合分；`:39` 的 `describe.skipIf` 让它在日常开发里根本不跑。5 个检查项翻 1 个就是 0.2，真实退步 0.15 反而被放行 —— 噪声与信号同量级。
**做法**：每场景 N=3 取中位数，场景扩到 ≥10，加跨场景聚合分，接进 CI nightly。

**19. 「这一轮为什么慢」答不出来；行为统计默认根本不记**
每步耗时其实已经在投影里（`src/main/agent/session.ts:832-855`），但渲染层只用它判断运行状态，不显示每步耗时（`src/renderer/content/chat/ToolTimeline.tsx:113-116`），只显示整轮 duration（`:279-282`）。行为统计挂在 `usage-cost` 试验项下，而它默认关（`src/main/settings/prefs.ts:71`；`src/main/agent/session-stats.ts:37-39`）。
**做法（小）**：工具折叠行上显示每步耗时（数据已在手）；把诊断计数从 `usage-cost` 解耦，默认开。

**20. 换模型时，目录外的模型思考被静默关掉**
`src/main/agent/pi.ts:172` 在档位为空时得出 `thinking: 'off'`；目录（models.dev）里查不到的模型档位退回用户手勾（`src/main/agent/model-capabilities.ts:193-194`），没手勾就是空数组。
**做法**：档位未知时用最低档而不是 `off`，并在切模型时如实告诉用户「该模型思考能力未知」。

**21. 只支持 OpenAI 兼容协议，但设置页没讲清**
`src/main/agent/pi.ts:122` 的 `api: 'openai-completions'` 写死；`:157` 对所有提供商强制 `supportsDeveloperRole: false`（对 TI 预设的 DeepSeek/智谱/MiniMax 必要，对用户自填的 OpenAI 兼容服务是多余的一刀切）。用户拿原生 Anthropic key 填进去只会看到看不懂的 HTTP 400。
**做法**：设置页明确只支持 OpenAI 兼容端点；`supportsDeveloperRole` 按提供商标识逐个判断。

## P3 · 体验与体积

**22. 英文界面基本没生效 —— i18n 覆盖率约 1%**
`t('key','中文')` 的字面量调用点只有 2 个文件（`src/renderer/app/i18n.ts` 本身与 `src/renderer/features/settings/sections/AppearanceSection.tsx` 11 处）；渲染层 1879 行中文全是硬编码。英文包只有 49 条（`src/shared/locales/en.ts`）。`scripts/check-i18n.ts` 只扫 `t()` 模式，对硬编码中文完全无感。
**做法**：改成批量方案（按目录扫中文字面量 → 生成 key → 补语言包），门禁对「渲染层剩余中文行数」设阈值。一次性成本大，之后每条文案只加一个 key。

**23. 设置页 14 个分区正文全中文；全局搜索里的设置入口在英文下仍是中文**
`src/renderer/features/settings/SettingsView.tsx:60-87` 只有 `appearance` 用了 `t()`；`src/renderer/features/settings/search-index.ts:296-297` 直接用中文字典，没走 `translate()`。
**做法**：先修 search-index 那两行（小），再按分区优先级逐个补（大）。设置区合计约 720 行中文。

**24. 「连接」是全局搜索里的死路 —— 点进去是空白页**
`search-index.ts:236`、`:263` 保留了 `connections`，`:279` 让它必然进搜索结果；而 `SettingsView.tsx:60-87` 没有对应渲染分支，`SettingsNav.tsx:28-44` 也没有。
**做法**：删掉那两处字典项与 `src/shared/settings.ts:143` 的类型。3 处小改。

**25. Ctrl+2 是死快捷键，Ctrl+3 标签与落地页不符**
`src/shared/keybindings.ts:59` 注册了 `open-mail`（Mod+2），但 `src/renderer/components/AppShell.tsx:337-371` 的 switch 没有对应 case，且 `event.preventDefault()` 在 switch 之前无条件执行 —— 键被吃掉、毫无反馈；邮箱功能已不存在。`:60` 的 `open-timetable` 标签是「课表」，实际落在任务页（`TasksView.tsx:87-88`）。
**做法**：删掉 `open-mail`；`open-timetable` 改标签或补 `open-tasks`。

**26. `--ink-3` 对比度不达 WCAG AA，全仓用了 451 处**
亮色 `--ink-3: oklch(0.695 0.009 264.505)`（`src/renderer/components/ui/beautifului/beautifului.css:18`）在 `--page` 上只有 **2.61:1**、在 `--surface` 上 2.72:1；暗色（`:69`）3.52:1 / 3.08:1。对照 `--ink-2` 是 5.60:1 / 7.45:1。另有 8 处 `/80` 透明度修饰进一步降到约 1.97:1。
**做法（小）**：亮色调到 L≈0.56、暗色调到 L≈0.62 —— 改 token，全仓 451 处自动受益。

**27. 5 个自绘浮层没有焦点陷阱与焦点归还**
24 个 Radix Dialog 全部自带（且 `Dialog.Title` 1:1 配齐）；手写的 5 个只做了一部分：`src/renderer/components/ui/lightbox.tsx:16-22`（只做 Esc）、`src/renderer/features/todo/TodoSheet.tsx:40-53`、`src/renderer/content/chat/ChatSessions.tsx:192-199`、`src/renderer/features/timetable/SemesterStartDialog.tsx:40-50`、`src/renderer/features/timetable/NewEventDialog.tsx:68-75`。
**做法**：换成 Radix Dialog，项目已有依赖与现成写法。

**28. 资料页没有空状态；会话重命名没有 UI 入口；导入与索引无进度无取消**

- `src/renderer/workbench/WorkbenchExplorer.tsx:505-524` 与 `src/renderer/components/ui/explorer.tsx:412-418`：文件树为空时只有 pending 行，列表全空白；而任务页/视图页/TODO/课表都有引导。
- 会话只能置顶与归档（`src/renderer/navigation/SessionRow.tsx:140-161`、`src/renderer/content/chat/ChatSessions.tsx:78-85`），重命名只有 Agent 的 `/name` 一条路（`src/renderer/content/chat/use-chat.ts:246-252`）—— IPC 契约里根本没有 title 字段（`src/shared/session.ts:198`）。
- `src/renderer/workspace/entry-actions.ts:78-96` 的导入没有进度也没有取消；仓库索引只在 设置 › 通用 › 缓存占用 里以静态一行呈现。

**29. 错误文案逐点自拼（111 种标题），崩溃页没有「复制详情」**
toast 出口是统一的（`src/renderer/app/toasts.tsx`，4 条上限、`errorText()` 人话化、173 处使用），但字面量标题约 111 种，同一动作在不同入口说法不一；错误 toast 一律没有「重试」。`src/renderer/components/ErrorBoundary.tsx:39-47` 的崩溃页只有「重试」，用户无法把详情反馈给开发者。
**做法**：收敛到 ~20 个错误 key；给 toast 加可选 `action`（承载「重试」）；崩溃页加「复制详情」。

**30. 同类控件多套实现**
按钮 3 套（`components/ui/button.tsx` 243 处 / `beautifului/atoms/IconButton.tsx` 15 处 / 裸 `<button>` 143 处）；图标钮 3 套样式（`IconButton.tsx:18-22`、`navigation/nav-styles.ts:21-22`、`:24-25`，尺寸圆角 hover 都不同）；空状态各写各的（`text-ink-2` vs `text-ink-3`，`py-8`/`py-5`/`py-3.5` 三种内边距），唯一的共用组件 `workbench/EmptyState.tsx` 只服务一个地方。

**31. 快捷键只有 17 个动作**
`src/shared/keybindings.ts:4-21` 全集 17 项，**没有一条**覆盖「新建对话」「聚焦输入框」「发送」「切换侧栏」「打开通知」「打开 TODO」。机制本身是完整的（录制、冲突检测、逐条恢复默认），缺的是动作条目。
**做法**：加 4~6 个高频动作，两处 dispatch 加 case。

**32. 首屏把聊天渲染栈、图标 manifest 与 codemirror 全家桶都拉进来了**

- **聊天渲染栈**：`src/renderer/content/chat/markdown.tsx:5-13` 静态 import `@streamdown/code`（它静态引 shiki 根入口，`node_modules/@streamdown/code/dist/index.js:1`）与 `@streamdown/math`（静态引 rehype-katex）。于是 shiki core 引擎（`@shikijs/core` 211.9 KB、vscode-textmate 97.7 KB）+ katex 266.1 KB + streamdown 74.6 KB + unified/remark 生态全在首屏 chunk 被解析 —— 首屏一条消息都还没渲染。
- **material-icon-theme 全量 manifest 441.1 KB**：`src/renderer/components/ui/file-icons.ts:5` 静态 import，`:10-27` 在模块加载时建 3 个 Map（1251 + 1381 + 2148 条，约 4800 次插入）。实测只保留 `fileExtensions`/`fileNames`→svg 名约 136.8 KB，能省约 300 KB。
- **codemirror 核心 5 包**：`src/renderer/content/chat/ComposerEditor.tsx:8-10` 静态 import（`@codemirror/language` 913.6 KB、`commands` 887.3 KB、`lang-markdown` 1024.6 KB、`view` 636.8 KB、`state` 150.5 KB）—— 而编辑器只有用户点进输入框才需要。
- **根因**：`src/renderer/workbench/registry.ts:11-25` 的懒加载边界被 `src/renderer/workbench/WorkbenchShell.tsx:37` 静态引入 ChatHome 击穿，registry 的设计意图整个失效（`src/renderer/app/App.tsx:17` 的 ExtensionUiHost 同理）。
  **做法**：把 `ChatHome` 改成 `lazy()` —— 一处改动同时让上面三条落到独立 chunk。

**33. 启动路径：`await loadModelCatalog()` 卡住全部 IPC 注册**
`src/main/index.ts:258` 的 await 在所有 `register*Ipc`（`:271-285`）之前；而渲染层挂载后立刻发 `capabilities:needs-setup`（`src/renderer/app/App.tsx:92-99`）。handler 尚未注册时 Electron 会 reject `No handler registered` → `App.tsx:98` 把 setupError 设上 → 用户看到的是「能力拓展」错误页而不是应用（慢机器与冷缓存命中概率更高）。
**做法**：把 `await loadModelCatalog()` 挪到全部 IPC 注册之后 —— 目录只是思考档位的真值源，真正用到它是在建会话时。

**34. 启动时同步全表扫描 + 读全部会话文件**
`src/main/index.ts:288` 的 `gcChatMedia()` → `src/main/agent/media.ts:174-176` 全表 SELECT 出所有会话文件 → `:180` 每个会话文件 `readFileSync` 全文 + 正则扫描 → `:185-192` 逐个 stat + rm。开销等于全部历史会话文件的字节总和，主线程同步做完；而孤儿文件还有 24 小时宽限期（`media.ts:169`），这次扫描常常什么也没删。
**做法**：改成启动后的异步任务；引用判定不需要读全文（扫每行前 512 字节，或按 mtime 判孤儿）。

**35. 每一次工具调用都全量重读 7 天审计日志**
`src/main/agent/audit.ts:63-73` 的 `auditWrite()` 每次都调 `pruneAudit()` → `:104-131` 的 `readAllAudit()` 逐日 `readFileSync` + 每行 `JSON.parse` + 全量 sort + 按天重写。模型每调一次工具就重读一遍最多 7 天的日志。
**做法**：按天倒序读，够 10 条即停。

**36. 仓库索引每次调用都全量重扫 + 整份重写**
`src/main/agent/repo-index.ts:67` 每次 spawn `git ls-files`（失败再 `rg --files`）；`:107-138` 对清单里每个文件 stat 比对 mtime+size（上限 2 万个）；`:145` 合并后 `:180-187` 把整份索引 JSON 序列化写盘，`:78` 再整份读回解析。
**做法**：入口加「缓存新鲜」短路（比目录级 mtime，没变直接返回）；writeCache 改成只写变化条目。

**37. 打开会话要全量读 + 逐行 JSON.parse；每次工具事件又重建全部消息**
`src/main/agent/session-file.ts:75` 把整个会话文件读成 Buffer，`:36-67` 对每一行 `JSON.parse` —— 只为判断尾部有没有半截（调用点 `src/main/agent/session.ts:403,792`，每次打开会话必跑）。`session.ts:815-817` 的 publish 在每次工具开始/结束、压缩结束、一轮结束各推一次全量快照（`:658-687` 重建全部消息对象），渲染层再全量 map（`src/renderer/sessions/store.ts:36-44`）。流式路径已优化过（`session.ts:898-921` 的 tailOnly），工具事件路径没有。
**做法**：scan 改成从尾部读最后 N KB；publish 改增量推送。

**38. 无界增长：会话私有目录、索引缓存、渲染层 Map**

- `src/main/agent/session.ts:1059-1079` 的 `deleteSession()` 只删 DB 行与 JSONL，**不删** `storage/chat-sessions/<id>` → 随会话数线性增长。
- `src/main/agent/repo-index.ts:45-49` 的 `userData/agent-cache/repo-index/<hash>.json` 现在有份数与字节两道闸（2.61.0），不再只增不减。
- `src/renderer/content/preview/PreviewTab.tsx:49` 的 `scrollMemory` Map 只 get/set，从不删。
- `src/renderer/sessions/store.ts:20` 的 `chats` 存每个打开过的会话的全部消息，只在用户手动删会话时才清。
  **做法**：删会话时一并删私有目录；索引缓存加自动淘汰；scrollMemory 在标签关闭时 delete；chats 只留当前打开的。

**39. `imapflow` / `nodemailer` 是完全未使用的依赖**
`package.json:61,63` 的两条 dependency 会被 electron-builder 打进 asar —— 全仓没有任何 import，只有 `vite.main.config.ts:56-57` 的 external 白名单。实测 imapflow 2.76 MB + nodemailer 1.08 MB ≈ **3.8 MB 白进安装包**。
**做法**：删掉这两条 dependency 与 external 白名单。

**40. 首屏不该加载的其它依赖（已确认没问题，列出以免重复排查）**
`xlsx` / `pdfjs-dist` / `docx-preview` / `@xterm/xterm` / `highlight.js` 已用 `lazy()` 拆开（`src/renderer/content/preview/PreviewTab.tsx:17-25`、`src/renderer/workbench/registry.ts:17-25`）；`mermaid` 是动态的（`src/renderer/lib/mermaid.ts:26`）；笔记域的 katex JS 在 lazy chunk 里（`src/renderer/content/note/math.ts:3`），进首屏的是第 32 条那条路径；模型目录有模块级 pending 缓存、全进程只载入一次（`src/main/agent/model-capabilities.ts:47-81`）；字体不占包体（走 `ti-resource://` 按需取）。

## 建议的批次

| 批次                 | 内容                                                           | 理由                                                                                                        |
| -------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **第一批（1 天）**   | 1、2、3、4（先实测）、7、8、24、25、33、39                     | 都是「改一处、修一类」的确定性问题；密钥与截屏是安全面，改动集中在少数文件；33 与 39 各是几行、收益立刻可见 |
| **第二批（1 周）**   | 5、6、9、10、11、14、19、26、27、28、32、34、35                | 路径解析与迁移要配合回归；14 与 19 的收益最直接（消掉空转、看清慢在哪）；32 一次改动让首屏瘦身三块          |
| **第三批（1 季度）** | 12、13、15、16、17、18、20、21、22、23、29、30、31、36、37、38 | i18n 批量与评估闭环是「一次性大投入换长期收益」；评估闭环要先攒够真实任务量；36/37/38 是「跑得久才显现」    |

## 本方案的边界

- 全部结论来自**静态阅读**，未启动应用、未构造攻击面。标了「未实跑验证」的两条（第 4 条越界、第 8 条 verifier 绕过）**动手前必须先复现**。
- 崩溃/断电类结论是按代码路径推的，没有断电实测。
- 内核（`node_modules/@earendil-works/pi-*`）只抽查了 edit/read/find/grep/ls 与压缩、model-runtime 几处，其余未逐行核对。
- 未评估 `electron-updater` 的实际验签行为（需要真实发布环境）；未审计 `src/main/remotes/` 与 `src/main/documents/` 的落盘原子性；未做真实屏幕阅读器验证。
- 未测主进程与 preload 的中文文案体量（英文包的覆盖面比渲染层更窄）。
