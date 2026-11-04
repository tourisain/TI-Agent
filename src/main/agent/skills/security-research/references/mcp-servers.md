# 逆向与安全工具的 MCP 服务器

在 TI Agent 里打开 设置 › MCP Server 添加。下面这些是社区里被用得最多的几个，
都是本地 MCP 服务器（stdio），装在自己的机器上，代码与数据都不出本机。

## 二进制逆向

| 项目                                                                                                    | 星    | 做什么                                                    | 接入                                                        |
| ------------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------- | ----------------------------------------------------------- |
| [LaurieWired/GhidraMCP](https://github.com/LaurieWired/GhidraMCP)                                       | 11.7k | Ghidra 的 MCP 服务器：函数、反编译、交叉引用              | 需本机装 Ghidra，按仓库 README 启插件并配 `ghidra-mcp` 命令 |
| [bethington/ghidra-mcp](https://github.com/bethington/ghidra-mcp)                                       | 6.1k  | 200+ MCP 工具，GUI 插件 + headless server，工具懒加载     | 仓库里有 headless 启动方式，配成 stdio 服务器               |
| [radareorg/radare2-mcp](https://github.com/radareorg/radare2-mcp)                                       | 348   | radare2 的 MCP stdio server                               | 需要 `radare2` 在 PATH，装完直接配命令                      |
| [sjkim1127/Reversecore_MCP](https://github.com/sjkim1127/Reversecore_MCP)                               | 217   | 安全优先的逆向 / 恶意软件分析 / 取证 MCP                  | 按仓库说明配环境变量与依赖                                  |
| [cyberkaida/reverse-engineering-assistant](https://github.com/cyberkaida/reverse-engineering-assistant) | 934   | Ghidra 里的逆向任务 MCP                                   | Ghidra 插件侧配置                                           |
| [haikow/claude-reverse-skills](https://github.com/haikow/claude-reverse-skills)                         | 131   | 逆向 skill 集合（apk / ida / radare2 / js）+ IDA MCP 接入 | 抄它的 skill 结构，不要抄代码（许可先看清）                 |

多模态/固件方向还有 [LING71671/open-reverselab](https://github.com/LING71671/open-reverselab)（1.3k，
Ghidra + Frida + x64dbg + Rizin 的逆向 agent 平台与 MCP server）。

## 自动化渗透与工具箱

| 项目                                                                            | 星    | 做什么                                                                    |
| ------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------- |
| [0x4m4/hexstrike-ai](https://github.com/0x4m4/hexstrike-ai)                     | 13.3k | MCP 服务器，让 Agent 自主调用 150+ 安全工具（nmap、sqlmap、hydra、ffuf…） |
| [0xSteph/pentest-ai-agents](https://github.com/0xSteph/pentest-ai-agents)       | 2.4k  | 把 Claude Code 变成授权渗透测试的专职子代理                               |
| [gadievron/raptor](https://github.com/gadievron/raptor)                         | 4.0k  | 用 Claude.md 把 Claude Code 变成攻防一体的安全 Agent                      |
| [Armur-Ai/Pentest-Swarm-AI](https://github.com/Armur-Ai/Pentest-Swarm-AI)       | 3.1k  | 自主渗透测试：侦察 → 分类 → 利用 → 报告                                   |
| [ZeroDayEvil/ai-security-tool](https://github.com/ZeroDayEvil/ai-security-tool) | 1.3k  | AI 安全终端与漏洞扫描器（CVE、SBOM、SSH/RDP 等）                          |
| [aielte-research/HackSynth](https://github.com/aielte-research/HackSynth)       | 321   | 自主渗透测试的 LLM agent 与评测框架                                       |
| [verialabs/ctf-agent](https://github.com/verialabs/ctf-agent)                   | 914   | 自主 CTF 求解器（多模型并行）                                             |

领域总览：[Yeti-791/Awesome-Offensive-AI-Agentic-Landscape](https://github.com/Yeti-791/Awesome-Offensive-AI-Agentic-Landscape)、
[morluto/awesome-reverse-engineering](https://github.com/morluto/awesome-reverse-engineering)。

## 接进 TI Agent 的要点

- 这些 MCP 服务器都是本地 stdio 服务：设置 › MCP Server 里填启动命令与参数即可，**不要**把 API Key 写进命令参数。
- 工具调用会被记进执行审计（设置 › 通用 › 执行权限 › 执行审计）；写盘与执行类工具还要过授权闸门。
- 第三方项目的许可各不相同（GPL / MIT / Apache 居多，也有 AGPL）：**只当外部工具用，不要把它们的代码拷进本仓库**。
- 目标范围由本机声明：用户点名的目标，或 `.ti-agent/scope.txt`（项目级）与 `~/.ti-agent/scope.txt`（全局）里列出的目标。
