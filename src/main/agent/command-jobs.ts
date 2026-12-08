/**
 * 转到后台的长命令：命令的所有权从「这条工具调用」交给任务表，跑完再叫醒模型。
 *
 * 为什么接管超时：内核的 bash 在 timeout 到点时会杀掉整棵进程树，于是一个要跑几分钟的
 * 构建/测试到点就死、输出全丢。这里把两件事拆开 —— 前台最多等 timeout 秒（原来是杀点），
 * 到点转后台继续跑；进程自己的寿命另有硬上限，防止 runaway 命令常年占着句柄。
 *
 * 完成回调走 wakeup 注册表（与看屏唤醒同一条路）：sendCustomMessage + triggerTurn，
 * 界面上不冒充用户发言，但会真的开一轮把结果交给模型。
 */
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { appendBuffer } from '../terminal/limits';
import { wakeup } from './wakeup';

/** 转后台之后进程最多还能活这么久：runaway 的命令不能无限占着内存与句柄。
 *  shortcut: 固定 1 小时且没有按命令调整的入口；要跑更久的构建请拆步骤。
 */
export const COMMAND_HARD_LIMIT_SECONDS = 60 * 60;
/** 任务表最多留几个：更早的已结束任务不再有价值，还白占着输出缓冲。 */
const MAX_JOBS = 20;
/** 唤醒时带多少尾部输出（模型要的是结论，不是整份日志）。 */
const WAKE_TAIL = 4000;
/** `command_jobs` 主动查看时给多少：模型主动要的，比唤醒时宽松。 */
const VIEW_TAIL = 8000;

export type JobStatus = 'running' | 'done' | 'stopped' | 'failed';

/** 给模型看的一个后台任务。 */
export interface CommandJobView {
  id: number;
  command: string;
  cwd: string;
  status: JobStatus;
  exitCode: number | null;
  durationMs: number;
  outputTail: string;
}

interface Job {
  id: number;
  sessionId: string | null;
  command: string;
  cwd: string;
  startedAt: number;
  endedAt: number | null;
  status: JobStatus;
  exitCode: number | null;
  output: string;
  kill: () => void;
}

const jobs = new Map<number, Job>();
let nextId = 1;

/** 只留最近的若干个已结束任务；还在跑的一律不淘汰（跑到一半的任务不能悄悄消失）。 */
function trimJobs(): void {
  if (jobs.size <= MAX_JOBS) return;
  for (const job of [...jobs.values()].sort((a, b) => a.id - b.id)) {
    if (jobs.size <= MAX_JOBS) break;
    if (job.status === 'running') continue;
    jobs.delete(job.id);
  }
}

function view(job: Job, tail = VIEW_TAIL): CommandJobView {
  return {
    id: job.id,
    command: job.command,
    cwd: job.cwd,
    status: job.status,
    exitCode: job.exitCode,
    durationMs: (job.endedAt ?? Date.now()) - job.startedAt,
    outputTail: job.output.slice(Math.max(0, job.output.length - tail)),
  };
}

/** 用时写成「3 秒 / 2 分 10 秒」：模型与用户看这个比看毫秒直观。 */
export function describeDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}

/** 一条命令在前台等满 timeout 秒后交出去的那段说明：模型得知道结果不在这次调用里。 */
export function detachNotice(id: number, timeoutSeconds: number): string {
  return (
    `\n（命令超过 ${timeoutSeconds} 秒还没结束：已转后台继续跑，任务号 #${id}，退出码不再代表它。）` +
    `完成时会自动把结果发给你；也可以用 command_jobs 看进度或停掉它。`
  );
}

function startJob(input: {
  sessionId: string | null;
  command: string;
  cwd: string;
  kill: () => void;
}): Job {
  const job: Job = {
    id: nextId++,
    sessionId: input.sessionId,
    command: input.command,
    cwd: input.cwd,
    startedAt: Date.now(),
    endedAt: null,
    status: 'running',
    exitCode: null,
    output: '',
    kill: input.kill,
  };
  jobs.set(job.id, job);
  trimJobs();
  return job;
}

function appendJobOutput(id: number, text: string): void {
  const job = jobs.get(id);
  if (!job || !text) return;
  job.output = appendBuffer(job.output, text);
}

/** 结束一个后台任务：落状态，并把结果发回会话（用户自己停掉的不再叫醒）。 */
async function completeJob(job: Job, status: JobStatus, exitCode: number | null): Promise<void> {
  if (job.status !== 'running') return;
  job.status = status;
  job.exitCode = exitCode;
  job.endedAt = Date.now();
  if (status === 'stopped' || !job.sessionId) return;
  const took = describeDuration(job.endedAt - job.startedAt);
  const head =
    status === 'done'
      ? `后台命令 #${job.id} 已结束（退出码 ${exitCode}，用时 ${took}）。`
      : `后台命令 #${job.id} 没能跑完（用时 ${took}）。`;
  const body = job.output.slice(Math.max(0, job.output.length - WAKE_TAIL));
  const lines = [
    head,
    `命令：${job.command}`,
    body ? `输出（最后 ${WAKE_TAIL} 字）：\n${body}` : `（没有输出）`,
  ];
  try {
    await wakeup(job.sessionId, {
      customType: 'command-done',
      content: [{ type: 'text', text: lines.join('\n') }],
    });
  } catch (error) {
    // 唤醒失败不影响结果本身：模型还能用 command_jobs 把输出取回来。
    console.error('[command-jobs] 唤醒失败', error);
  }
}

/** 前台等待与后台续跑的交接结果。 */
export interface HandoffResult {
  exitCode: number | null;
  /** 转后台了：这次工具结果的退出码不代表命令结果，真结果在任务里。 */
  jobId?: number;
}

export interface HandoffInput {
  sessionId: string | null;
  command: string;
  cwd: string;
  /** 前台最多等这么久（秒）；到点转后台。 */
  timeoutSeconds: number;
  /** 用户停止这一轮时的中断信号。 */
  signal?: AbortSignal;
  /** 把输出转进工具结果（转后台之后不再调用）。 */
  forward: (data: Buffer) => void;
  exec: (options: {
    onData: (data: Buffer) => void;
    signal: AbortSignal;
  }) => Promise<{ exitCode: number | null }>;
}

export async function runWithHandoff(input: HandoffInput): Promise<HandoffResult> {
  // 两个中断源合成一个：「停掉这个任务」与「用户停止这一轮」都要能杀掉进程。
  const stop = new AbortController();
  const signal = input.signal ? AbortSignal.any([input.signal, stop.signal]) : stop.signal;
  // 用容器装任务句柄：闭包里赋值时，TS 会把裸 let 窄化成初始值 null。
  const current: { job: Job | null } = { job: null };
  let buffered = '';
  let detach!: () => void;
  const detached = new Promise<void>((resolve) => (detach = resolve));
  const onData = (data: Buffer) => {
    const text = data.toString('utf8');
    // 转后台之后工具结果已经收尾：再往里写字只会被丢掉，输出全部进任务缓冲。
    if (current.job) {
      appendJobOutput(current.job.id, text);
      return;
    }
    buffered = appendBuffer(buffered, text);
    input.forward(data);
  };
  let done = false;
  const settled = input.exec({ onData, signal }).then(
    (result) => {
      done = true;
      if (current.job) void completeJob(current.job, 'done', result.exitCode);
      return { ok: true as const, exitCode: result.exitCode };
    },
    (error: unknown) => {
      done = true;
      if (current.job) void completeJob(current.job, signal.aborted ? 'stopped' : 'failed', null);
      return { ok: false as const, error };
    },
  );
  const timer = setTimeout(
    () => {
      if (done) return;
      const started = startJob({
        sessionId: input.sessionId,
        command: input.command,
        cwd: input.cwd,
        kill: () => stop.abort(),
      });
      current.job = started;
      // 前台已经收下的输出不能丢：整段接进任务缓冲，模型之后还能看全。
      appendJobOutput(started.id, buffered);
      input.forward(Buffer.from(detachNotice(started.id, input.timeoutSeconds), 'utf8'));
      detach();
    },
    Math.max(0, input.timeoutSeconds) * 1000,
  );
  const outcome = await Promise.race([settled, detached.then(() => null)]);
  clearTimeout(timer);
  if (outcome === null) return { exitCode: 0, jobId: current.job?.id };
  if (!outcome.ok) throw outcome.error;
  return { exitCode: outcome.exitCode };
}

/** 模型这一侧的任务表工具：看有哪些、看输出、停掉。 */
export function createCommandJobsTool(sessionId: string | null): ToolDefinition {
  const mine = () =>
    [...jobs.values()].filter((job) => job.sessionId === sessionId).sort((a, b) => b.id - a.id);
  const text = (value: unknown) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    details: undefined,
  });
  return {
    name: 'command_jobs',
    label: 'command_jobs',
    description:
      `查看或停掉转到后台的命令。命令在前台等满超时还没结束就会被转到后台（那时 bash 的结果里会给出任务号），结束时结果会自动发回给你。` +
      `动作：list 列出本会话的后台任务；output 看某个任务的输出（要 id）；stop 停掉它（要 id）。`,
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'output', 'stop'],
          description: '要做什么',
        },
        id: {
          type: 'integer',
          minimum: 1,
          description: 'output / stop 用的任务号',
        },
      },
      required: ['action'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { action: string; id?: number }) => {
      const action = params.action;
      if (action === 'list') {
        const list = mine();
        if (!list.length) return text({ jobs: [], note: '本会话没有转到后台的命令。' });
        return text({ jobs: list.map((job) => ({ ...view(job, 200), outputTail: undefined })) });
      }
      const id = params.id;
      if (action !== 'output' && action !== 'stop')
        return text({ error: 'action 只认 list / output / stop。' });
      if (id === undefined) return text({ error: '要给任务号（list 里有）。' });
      const job = mine().find((item) => item.id === id);
      if (!job) return text({ error: `没有任务 #${id}（用 list 看现有任务）。` });
      if (action === 'stop') {
        if (job.status !== 'running')
          return text({ error: `任务 #${id} 已经结束（${job.status}），不用停。` });
        job.kill();
        return text({ id, note: `已发出停止，进程结束时会落到 stopped。` });
      }
      return text(view(job));
    },
  };
}
