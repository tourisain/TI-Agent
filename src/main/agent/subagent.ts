/**
 * 子智能体：主会话派一个独立的只读子会话去查一件事，把结论结构化交接回来。
 *
 * 借鉴 pi-agent-suite 的 run-subagent 与 pi-harness-runtime 的 AgentHandoff 契约，
 * 刻意做得更小也更安全：
 * - **只读**：子会话禁掉 write / edit，改文件永远由主会话来做。
 * - **同权限**：沿用主会话的模型、目录、技能、工具与权限档位，子代理的动作照样受
 *   权限分级、AI 行为授权与执行审计约束。
 * - **防递归**：子代理手里没有 subagent 工具（同上游 maxDepth 的做法）。
 */
import type { AgentSession, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { rmSync } from 'node:fs';
import { agentEnvironment } from './environment';
import { openPiSession, type SessionModel } from './pi';

/** 子代理结论的长度上限：超了截断，别把主会话又被灌一大段。 */
const OUTPUT_LIMIT = 8000;
/** 子代理最长跑多久（毫秒）。 */
const TIMEOUT_MS = 600_000;

/** 交接给主会话的结果。 */
export interface SubagentHandoff {
  status: 'completed' | 'failed' | 'timeout';
  output: string;
  durationMs: number;
  reason?: string;
}

/** 子代理的系统提示：它是被派去调查的，不是去改东西的。 */
const SUBAGENT_PROMPT = [
  '你是一个子智能体：由主会话派出，负责调查一件具体的事并把结论汇报回去。',
  '你只读不改：不创建、不修改、不删除任何文件，不提交、不推送。',
  '汇报要求：结论先行；说清你查到了什么、依据在哪（文件路径、命令、链接）；',
  '不确定就明说不确定，不要编；不要用「我查到了」这类对话口气，直接给结论。',
].join('\n');

/** 正在跑的子代理层数：防递归。 */
let depth = 0;

export interface SubagentContext {
  cwd: string;
  selection: SessionModel;
  projectId: string | null;
  sessionId: string | null;
}

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], details: undefined };
}

/** 子代理回复里的正文（文本块）。 */
function replyText(session: AgentSession): string {
  const last = session.messages.findLast((message) => message.role === 'assistant');
  if (!last) return '';
  const content = last.content;
  return typeof content === 'string'
    ? content
    : content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
}

/** 截断过长的结论，并标明被截断。 */
function clip(value: string): string {
  if (value.length <= OUTPUT_LIMIT) return value;
  return `${value.slice(0, OUTPUT_LIMIT)}\n…（结论过长，已截断）`;
}

/**
 * 跑一个子代理。
 *
 * 超时与取消用「竞速 + 中止」实现：Pi 的 prompt 不收 signal，所以超时要主动 abort
 * 它，不让主会话干等。
 */
async function runSubagent(
  context: SubagentContext,
  task: string,
  signal?: AbortSignal,
  systemPrompt: string = SUBAGENT_PROMPT,
): Promise<SubagentHandoff> {
  const started = Date.now();
  const question = task.trim();
  if (!question) throw new Error('要子智能体查什么？给一句说明。');
  if (depth > 0) throw new Error('子代理不能再派子代理。');
  depth += 1;
  let child: AgentSession | undefined;
  try {
    const environment = agentEnvironment();
    const options = await environment.sessionOptions(
      context.projectId,
      context.cwd,
      context.sessionId,
    );
    child = await openPiSession({
      cwd: context.cwd,
      selection: context.selection,
      ...options,
      // 不注入 ti 命令桥：桥里有会写数据的领域命令（建条目、写待办），
      // 子代理是去查东西的，不该有这些口子。
      commandPrefix: undefined,
      appendSystemPrompt: [...(options.appendSystemPrompt ?? []), systemPrompt],
      // 只读：子代理不许写文件。
      disabledTools: [...(options.disabledTools ?? []), 'write', 'edit'],
      // 防递归：子代理手里没有 subagent 工具。
      customTools: (options.customTools ?? []).filter((tool) => tool.name !== 'subagent'),
    });

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), TIMEOUT_MS);
    });
    const cancelled = new Promise<'cancelled'>((resolve) => {
      signal?.addEventListener('abort', () => resolve('cancelled'), { once: true });
    });
    const running = child
      .prompt(question)
      .then(() => 'completed' as const)
      .catch((error: unknown) => ({ error }));
    const outcome = await Promise.race([running, timeout, cancelled]);
    if (timer) clearTimeout(timer);

    const output = replyText(child);
    if (outcome === 'timeout') {
      void child.abort().catch(() => {});
      return {
        status: 'timeout',
        output,
        durationMs: Date.now() - started,
        reason: `子代理跑了超过 ${TIMEOUT_MS / 60000} 分钟，已中止。`,
      };
    }
    if (outcome === 'cancelled') {
      void child.abort().catch(() => {});
      return {
        status: 'failed',
        output,
        durationMs: Date.now() - started,
        reason: '调用已取消。',
      };
    }
    if (typeof outcome !== 'string') {
      return {
        status: 'failed',
        output,
        durationMs: Date.now() - started,
        reason: outcome.error instanceof Error ? outcome.error.message : String(outcome.error),
      };
    }
    const failure = child.messages.findLast((message) => message.role === 'assistant');
    if (failure?.role === 'assistant' && failure.stopReason === 'error') {
      return {
        status: 'failed',
        output,
        durationMs: Date.now() - started,
        reason: failure.errorMessage ?? '子代理这一轮报错了。',
      };
    }
    if (!output)
      return {
        status: 'failed',
        output: '',
        durationMs: Date.now() - started,
        reason: '子代理没有给出回复。',
      };
    return { status: 'completed', output: clip(output), durationMs: Date.now() - started };
  } catch (error) {
    return {
      status: 'failed',
      output: '',
      durationMs: Date.now() - started,
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    depth -= 1;
    // 子会话的临时记录别留在磁盘上：交接只需要结论。
    const file = child?.sessionFile;
    try {
      await child?.dispose();
    } catch {
      // 清理失败不影响主会话。
    }
    if (file)
      try {
        rmSync(file, { force: true });
      } catch {
        // 删不掉就算了：它只是 Pi 目录里的一个会话文件。
      }
  }
}

/**
 * 跑一个只读子代理并把它的结论原样带回来（规划器用这一层：换个系统提示）。
 *
 * 导出它是为了让「规划」复用同一套子会话机制：干净上下文、只读、同权限。
 */
export async function runReadonlySubagent(
  context: SubagentContext,
  task: string,
  signal: AbortSignal | undefined,
  systemPrompt: string,
): Promise<SubagentHandoff> {
  return runSubagent(context, task, signal, systemPrompt);
}

/** 子代理工具：主会话用它派一个只读子会话去查一件事。 */
export function createSubagentTool(context: SubagentContext): ToolDefinition {
  return {
    name: 'subagent',
    label: 'subagent',
    description:
      '派一个独立的只读子智能体去查一件事（翻代码、查资料、读大量日志或文档）。它改不了任何文件，跑完把结论交回来；中间过程不会挤占你的上下文。',
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string', description: '要子智能体查什么：一句话说清目标与范围。' },
      },
      required: ['task'],
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { task: string }, signal) =>
      text(await runSubagent(context, params.task, signal ?? undefined)),
  };
}
