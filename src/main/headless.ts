/**
 * 无头模式：不起窗口，跑一轮会话，把结果打到标准输出。
 *
 * 给谁用：CI、脚本、评测框架（Harbor 那类「在容器里跑一个命令行代理」的跑法）。
 * 指令从**命令行参数或标准输入**读 —— 两种都支持：评测框架有的把指令写进参数，
 * 有的用管道喂给标准输入。
 *
 * 模型配置优先级：命令行参数 > 环境变量 > 应用里已存的服务商。
 * 走环境变量时不写库 —— 评测容器里不该留下用户的配置。
 */
import { resolve } from 'node:path';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { StoredLlmProvider } from './credentials';
import { usableLlmProviders } from './agent/providers';
import { agentEnvironment } from './agent/environment';
import { openPiSession } from './agent/pi';

export interface HeadlessOptions {
  /** 工作目录：模型在这个目录里干活（评测里就是被改的那个仓库）。 */
  cwd: string;
  /** 指令正文。 */
  instruction: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  /** 输出 JSON（给脚本读）而不是纯正文。 */
  json: boolean;
  /** 单轮超时（毫秒）。 */
  timeoutMs: number;
}

/**
 * 解析命令行参数。
 *
 * 未知参数不报错 —— 评测框架常带一堆自己的参数，撞上了不该让整轮失败。
 * 但「没有指令」要报错：那是调用方没把活说清楚。
 */
export function parseHeadlessArgs(argv: string[]): Omit<HeadlessOptions, 'instruction'> & {
  text: string;
} {
  // 等号形式（--base-url=http://…）摊平成两段再解析：Chromium 在启动阶段就把「空格形式 +
  // 带协议的地址」当成要打开的网页，进程直接退出、轮不到我们解析 —— 所以命令行只认等号形式，
  // 或者干脆用环境变量（Harbor 适配器走的就是环境变量）。
  const args = argv.flatMap((arg) => {
    const match = /^--(cwd|model|base-url|api-key|timeout)=([\s\S]*)$/.exec(arg);
    return match ? [`--${match[1]}`, match[2]!] : [arg];
  });
  let cwd = process.cwd();
  let model: string | undefined;
  let baseUrl: string | undefined;
  let apiKey: string | undefined;
  let json = false;
  let timeoutMs = 30 * 60 * 1000;
  const words: string[] = [];

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    const next = () => args[++index];
    if (arg === '--cwd') {
      const value = next();
      if (value) cwd = resolve(value);
    } else if (arg === '--model') {
      model = next();
    } else if (arg === '--base-url') {
      baseUrl = next();
    } else if (arg === '--api-key') {
      apiKey = next();
    } else if (arg === '--timeout') {
      const value = Number(next());
      if (Number.isFinite(value) && value > 0) timeoutMs = value * 1000;
    } else if (arg === '--json') {
      json = true;
    } else if (arg.startsWith('--')) {
      // 别人的参数：多半带值（评测框架常传 --agent-env KEY=VALUE）。
      // 只在「下一个看着像 KEY=VALUE」时吃掉它 —— 否则会把指令当成了它的值。
      const following = args[index + 1];
      if (following && /^[A-Za-z_][A-Za-z0-9_]*=/.test(following)) index++;
    } else {
      words.push(arg);
    }
  }
  return { cwd, model, baseUrl, apiKey, json, timeoutMs, text: words.join(' ') };
}

/**
 * 无头模式的参数：从 `--headless` 之后取。
 *
 * 开发态 argv[1] 是入口脚本路径，打包态才是用户参数 —— 混着取会把脚本路径
 * 当成指令的一部分。
 */
export function headlessArgsFrom(argv: string[]): string[] {
  const index = argv.indexOf('--headless');
  return index >= 0 ? argv.slice(index + 1) : [];
}

/** 标准输入的正文（管道喂进来的指令）。终端里不读 —— 会把会话卡住。 */
export async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8').trim();
}

/** 环境变量或命令行给的提供商；两者都没有就返回 null（走应用里存的）。 */
function providerFromEnv(options: HeadlessOptions): StoredLlmProvider | null {
  const baseUrl = options.baseUrl ?? process.env.TI_AGENT_BASE_URL;
  const apiKey = options.apiKey ?? process.env.TI_AGENT_API_KEY;
  if (!baseUrl || !apiKey) return null;
  const model = options.model ?? process.env.TI_AGENT_MODEL ?? 'gpt-4o-mini';
  return {
    id: 'headless',
    name: 'headless',
    baseUrl,
    apiKey,
    models: [model],
    presetId: null,
    enabled: true,
  };
}

/** 助手最后一条回复的正文。 */
function replyText(session: AgentSession): string {
  const last = session.messages.findLast((message) => message.role === 'assistant');
  if (!last || last.role !== 'assistant') return '';
  const content = last.content;
  return typeof content === 'string'
    ? content
    : content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
}

export interface HeadlessResult {
  ok: boolean;
  text: string;
  durationMs: number;
  error?: string;
}

/**
 * 跑一轮：开一个会话、把指令喂进去、等它做完，把回复交回去。
 *
 * 失败不抛 —— 调用方要的是「退出码 + 输出」，异常留给它自己处理。
 */
export async function runHeadless(options: HeadlessOptions): Promise<HeadlessResult> {
  const started = Date.now();
  let session: AgentSession | undefined;
  try {
    const provider = providerFromEnv(options);
    const usable = provider ? [provider] : usableLlmProviders();
    const chosen = usable[0];
    if (!chosen)
      return {
        ok: false,
        text: '',
        durationMs: Date.now() - started,
        error: '没有可用的模型服务：请在设置里配置一个，或用 --base-url/--api-key/--model 指定。',
      };
    const model = options.model ?? chosen.models[0];
    if (!model)
      return {
        ok: false,
        text: '',
        durationMs: Date.now() - started,
        error: `提供商 ${chosen.name} 里没有模型。`,
      };

    const environment = agentEnvironment();
    const sessionOptions = await environment.sessionOptions(null, options.cwd, null);
    session = await openPiSession({
      cwd: options.cwd,
      selection: { provider: chosen, model, effort: null },
      ...sessionOptions,
    });

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolveTimeout) => {
      timer = setTimeout(() => resolveTimeout('timeout'), options.timeoutMs);
    });
    const running = session.prompt(options.instruction).then(() => 'done' as const);
    const outcome = await Promise.race([running, timeout]);
    if (timer) clearTimeout(timer);
    if (outcome === 'timeout') {
      await session.abort().catch(() => {});
      return {
        ok: false,
        text: '',
        durationMs: Date.now() - started,
        error: `超过 ${Math.round(options.timeoutMs / 1000)} 秒还没跑完，已中止。`,
      };
    }
    const text = replyText(session);
    return { ok: true, text, durationMs: Date.now() - started };
  } catch (error) {
    return {
      ok: false,
      text: '',
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    try {
      session?.dispose();
    } catch {
      // 关会话失败不影响结果：这一轮已经跑完了。
    }
  }
}

/** 无头模式的入口：解析参数、跑一轮、把结果写出去，返回退出码。 */
export async function headlessMain(argv: string[]): Promise<number> {
  const parsed = parseHeadlessArgs(argv);
  const instruction = parsed.text || (await readStdin());
  if (!instruction) {
    process.stderr.write(
      '用法：ti-agent --headless [--cwd <目录>] [--model <id>] "<指令>"\n' +
        '模型配置用环境变量 TI_AGENT_BASE_URL / TI_AGENT_API_KEY / TI_AGENT_MODEL，或等号形式\n' +
        '--base-url=<地址>（空格形式会被 Chromium 当成要打开的网页，启动阶段就退出）。\n',
    );
    process.stderr.write('指令也可以从标准输入读入。\n');
    return 2;
  }
  const result = await runHeadless({ ...parsed, instruction });
  if (parsed.json)
    process.stdout.write(
      `${JSON.stringify({ ok: result.ok, text: result.text, durationMs: result.durationMs, error: result.error })}\n`,
    );
  else if (result.ok) process.stdout.write(`${result.text}\n`);
  if (!result.ok) process.stderr.write(`${result.error ?? '跑完了，但没拿到结果。'}\n`);
  return result.ok ? 0 : 1;
}
