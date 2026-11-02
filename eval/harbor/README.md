# Harbor 适配：让 TI Agent 跑在 Harbor 的评测容器里

[Harbor](https://github.com/harbor-framework/harbor)（Apache-2.0，Terminal-Bench 2.0 的官方 harness）
的做法是：把任务装进一个容器，让 agent 在容器里干活，然后跑容器里的测试脚本算分。
本目录里的 `ti_agent.py` 就是一个 Harbor agent 适配器，让容器里跑的是 **TI Agent 的无头模式**。

## 前置条件：Linux 构建

Harbor 的容器是 Linux，TI Agent 目前只出 Windows / macOS 安装包。
**没有 Linux 构建之前，这个适配器跑不起来** —— 这是硬前提，不是配置问题。

拿到 Linux 构建后，把它放在 Harbor 宿主机能下载到的地址上，用环境变量告诉适配器：

```bash
export TI_AGENT_DOWNLOAD_URL=https://example.com/ti-agent-linux-x64
```

下载地址指向的东西必须是一个**自包含的可执行文件**，接受 `--headless` 参数。

## 接进 Harbor（三步）

在一个 Harbor checkout 上：

1. 复制适配器：

   ```bash
   cp eval/harbor/ti_agent.py <harbor>/src/harbor/agents/installed/ti_agent.py
   ```

2. 在 `src/harbor/models/agent/name.py` 的 `AgentName` 里加一项：

   ```python
   TI_AGENT = "ti-agent"
   ```

3. 在 `src/harbor/agents/factory.py` 的映射表里加一行：

   ```python
   AgentName.TI_AGENT: "harbor.agents.installed.ti_agent:TiAgent",
   ```

然后照 Harbor 的常规方式跑：

```bash
harbor run --agent ti-agent --model openai/gpt-4o -t terminal-bench@2.0
```

模型连接沿用 Harbor 的 BYOK 机制：把 API key 放在宿主机环境里（`OPENAI_API_KEY` 等），
或者用 `--ae` 传。适配器只负责把它转成 `TI_AGENT_*` 环境变量交给 TI Agent。

只支持 **OpenAI 兼容的 chat-completions 端点** —— TI Agent 的 pi 内核对所有服务商都用
`api: 'openai-completions'` 注册，Anthropic 原生端点不能直接用。

## TI Agent 无头模式的命令行契约

适配器只是这层契约的一个消费者。别的框架（Terminal-Bench、CI、自写脚本）照抄这一段就行：

```bash
TI_AGENT_BASE_URL=https://api.example.com/v1 \
TI_AGENT_API_KEY=sk-... \
TI_AGENT_MODEL=gpt-4o \
  "TI Agent.exe" --headless --json --cwd /path/to/repo "把 README 里的安装步骤跑一遍"
```

- **指令来源**：命令行参数或标准输入，两种都支持（参数优先）。
- **模型配置优先级**：命令行参数（`--model` / `--base-url` / `--api-key`）
  > 环境变量（`TI_AGENT_MODEL` / `TI_AGENT_BASE_URL` / `TI_AGENT_API_KEY`）
  > 应用里已存的服务商。走环境变量时**不写库**，容器里不会留下配置。
- **其它参数**：`--cwd <目录>`（干活目录）、`--json`（输出 JSON 而不是纯正文）、
  `--timeout <秒>`（单轮超时，默认 1800）。
- **退出码**：0 = 跑完了；1 = 没跑完（没有可用服务商、超时、进程出错）；2 = 没给指令。
- **未知参数**：不报错，只吃掉形如 `KEY=VALUE` 的下一个参数 —— 评测框架常带一堆自己的参数。

不抢单实例锁，所以评测时并发跑很多个没问题。

### Windows 上调用的两个坑

- **打包版是 GUI 子系统程序**：PowerShell 里直接 `& "TI Agent.exe" --headless ...` 不会等它跑完，
  也接不到输出。脚本里要用 `Start-Process -Wait -RedirectStandardOutput out.txt`，
  或者 `cmd /c start /wait "" "TI Agent.exe" --headless ...`。Linux 与 macOS 没有这个问题。
- **输出是 UTF-8 字节**：用 `Get-Content` 读要显式 `-Encoding UTF8`，否则按系统 ANSI 代码页
  （中文 Windows 是 GBK）解出来是乱码。

## 已知边界

- 只有 Windows / macOS 构建；Linux 构建是上面的硬前提。
- 适配器不接管工具权限与工作区边界，那些是 TI Agent 自己的沙箱策略。
- 轨迹导出（ATIF）没接 —— Harbor 能跑完这一轮，但轨迹要进 RL 训练还得再补一层。
