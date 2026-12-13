/**
 * 沙箱工具：把 bash / read / write / edit 换成宿主自带的一套，执行前后都过权限分级与审计。
 *
 * 三层收敛（参照 Anthropic 的多层权限模型）：
 * 1. 内核沙箱（kernel-sandbox.ts）：命令交给操作系统内核强制 —— Windows 低完整性 + Job Object，
 *    macOS Seatbelt。应用层规则绕得过的（编码、别名、子进程）由内核兜底。
 * 2. 权限分级（permissions.ts）：命令与路径按档位放行或拦下，给模型一条快速反馈。
 * 3. 危险操作硬拦截：各档都禁的破坏性命令。
 *
 * 每一次执行都留一条审计（audit.ts）：放行的、被拦下的、改文件前的原文都记。
 */
import { spawn } from 'node:child_process';
import { access, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import type { BashOperations, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { loadPi } from './pi';
import { auditWrite, hashOf } from './audit';
import { writeFileAtomic } from './atomic-write';
import { editFailureHints } from './edit-hints';
import { createPatchTool } from './patch-tool';
import { checkCommand, checkCommandUrls, checkPath, type PathDecision } from './permissions';
import { confirmAction } from './approval';
import { COMMAND_HARD_LIMIT_SECONDS, createCommandJobsTool, runWithHandoff } from './command-jobs';
import type { SandboxTier } from '../../shared/permissions';
import { describePathProblems, precheck as precheckFile } from './syntax-check';
import { countGap } from './session-stats';
import {
  macosKernelLaunch,
  windowsKernelLaunch,
  type KernelLaunch,
  type KernelSandboxStatus,
  type KernelTier,
} from './kernel-sandbox';
import { seatbeltProfile } from './sandbox-seatbelt';

/** 模型没给 timeout 时用这个（秒）。 */
export const DEFAULT_TIMEOUT_SECONDS = 120;

/** 模型能要到的上限（秒）：再长就让它自己放后台跑并轮询。 */
export const MAX_TIMEOUT_SECONDS = 600;

/** 生效的超时：模型没给就用默认值，给了也不能超过上限。 */
export function effectiveTimeout(timeout: number | undefined): number {
  if (timeout === undefined || !Number.isFinite(timeout) || timeout <= 0)
    return DEFAULT_TIMEOUT_SECONDS;
  return Math.min(Math.floor(timeout), MAX_TIMEOUT_SECONDS);
}

export interface SandboxContext {
  /** 会话的项目目录：工作区档的允许根。 */
  cwd: string;
  /** 额外允许的目录（用户显式授权的）。 */
  extraRoots?: string[];
  /** 权限档位。 */
  tier: SandboxTier;
  /** 会话 id：写进审计。 */
  sessionId?: string | null;
  /** 文档组件里的 python（Python 语法预检要用）。 */
  python?: string;
  /** Bash 路径（Git Bash）。 */
  shellPath?: string;
  /** 每条命令前注入的脚本（ti 命令桥）。 */
  commandPrefix?: string;
  /** 内核沙箱状态：就绪才把命令交给内核跑。 */
  kernel?: KernelSandboxStatus;
  /** 内核档：AppContainer 档再加一层读隔离。 */
  kernelTier?: KernelTier;
}

function rootsOf(context: SandboxContext): string[] {
  return [context.cwd, ...(context.extraRoots ?? [])];
}

/**
 * 路径或命令被拒时给模型一条能立刻走的路：允许的目录在哪、接下来怎么做。
 *
 * 只说「被拦截了」的话模型只能猜 —— 多一个来回就多花一轮 token，
 * 画字写到工作区外被卡住就是这么拖出来的。
 */
function rootsHint(roots: string[]): string {
  return `允许的目录：${roots.join('、')}。把文件写到这些目录里，或改用 read/write/edit 工具操作其中的路径。`;
}

/** 二进制探测：前 8 KB 里有 NUL 就当二进制（UTF-16 带 BOM 的文件正常含 NUL，排除掉）。 */
export function looksBinary(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 8192);
  if (
    head.length >= 2 &&
    ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff))
  )
    return false;
  return head.includes(0);
}

/** 同目录下与目标名字相近的条目（最多 5 个）：给「是不是名字打错了」一个抓手。 */
async function nearbyNames(path: string): Promise<string[]> {
  try {
    const names = await readdir(dirname(path));
    const base = basename(path).toLowerCase();
    const stem = base.split('.')[0]!.slice(0, 3);
    return names
      .filter((name) => name.toLowerCase() !== base && name.toLowerCase().includes(stem))
      .slice(0, 5);
  } catch {
    return [];
  }
}

/**
 * 读不到目标时的报错：带上「下一步」。
 *
 * 内核原本把 Node 的原文直接丢给模型（`ENOENT: no such file or directory, access '…'`），
 * 它只能把整个目录重列一遍再猜路径 —— 一轮 token 换一句「文件不存在」。
 */
async function readFailure(path: string, error: unknown): Promise<Error> {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') {
    const nearby = await nearbyNames(path);
    return new Error(
      `${path} 不存在。${nearby.length ? `同目录下有：${nearby.join('、')}。` : '父目录里没有同名条目。'}先用 ls 看一眼目录，或用 glob / grep 按名字找，别猜路径。`,
    );
  }
  if (code === 'EISDIR')
    return new Error(`${path} 是目录，不是文件：用 ls 列出它里面的文件再读具体那一个。`);
  if (code === 'EACCES' || code === 'EPERM')
    return new Error(
      `${path} 读不了（${code}）：权限不足，或文件被别的程序独占；先复制到项目目录再读。`,
    );
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * 写入失败时的报错：说清目标与原因，不露出内部的临时文件名。
 *
 * 内核的实现是「写同目录临时文件再改名」，失败时原文是
 * `EPERM: operation not permitted, rename '…\.a.txt.ti-agent-<uuid>.tmp' -> '…\a.txt'`：
 * 模型会把它读成「权限不足」，然后再试一次同样的写法。
 */
function writeFailure(path: string, error: unknown): Error {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const why =
    code === 'EPERM' || code === 'EACCES'
      ? '权限不足，或目标被其它程序占用（只读文件、以管理员身份装过、或正被打开）'
      : code === 'ENOENT'
        ? '上级目录不存在，先用 bash 的 mkdir -p 建出来'
        : code === 'ENOSPC'
          ? '磁盘空间不足'
          : code === 'EBUSY'
            ? '文件正被占用'
            : undefined;
  return new Error(
    `${path} 写入失败${code ? `（${code}）` : ''}：${why ?? (error instanceof Error ? error.message : String(error))}`,
  );
}

/** 拒绝消息：理由 + 下一步。理由常以句号结尾，拼之前先剪掉，别出现「。。」。 */
function denyText(action: string, decision: PathDecision, roots: string[]): string {
  const reason = (decision.reason ?? '未通过权限判定').replace(/。+$/, '');
  return `${action}已被 TI Agent 拦截：${reason}。${decision.hint ?? rootsHint(roots)}`;
}

/** 去掉 Pi 拼在命令前面的命令桥前缀，剩下用户真正写的那段。 */
function userCommand(context: SandboxContext, command: string): string {
  const prefix = context.commandPrefix;
  if (!prefix || !command.startsWith(prefix)) return command;
  return command.slice(prefix.length).trim();
}

/** 审计里记的改前原文的字符上限：回滚靠它，但审计目录不值得存整篇大文件。 */
const BEFORE_CONTENT_LIMIT = 8 * 1024;

/** 这些文件的内容不进审计：里面是密钥与凭据，留明文等于把它们写进日志。 */
const SECRET_FILE =
  /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pgpass|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?|credentials(?:\..*)?|.*\.(?:pem|key|p12|pfx|keystore|jks)|.*(?:secret|token|password|passwd|api-?key).*)$/i;

/**
 * 审计里记的改前原文：够小才带（回滚要用），密钥类与大文件只留哈希。
 *
 * 原来这里存整篇旧内容：改一次 100 KB 的文件就多 100 KB 审计；改的是 `.env` 或身份
 * 材料时，内容会以明文永久留在审计目录里 —— 而那个目录当时 Agent 自己也能写。
 */
function beforeContent(
  absolutePath: string,
  content: string | undefined,
): { before?: string; beforeHash?: string } {
  if (content === undefined) return {};
  const hash = hashOf(content);
  if (SECRET_FILE.test(basename(absolutePath))) return { beforeHash: hash };
  if (content.length > BEFORE_CONTENT_LIMIT) return { beforeHash: hash };
  return { before: content };
}

/**
 * 已经报告过的路径解析问题。
 *
 * 同一处问题只报一次：模型收到提示后若改不动（可选依赖、平台专有写法），
 * 不该被同一个错误反复顶回来。
 */
const reportedPathIssues = new Set<string>();

/**
 * 刚被拒过的命令（命令原文 → 第一次被拒的理由）。
 *
 * 同一个错不犯第二次：重试预算只有一次，原样重试会被换成「换个做法」的提示，
 * 而不是把同一个错误再顶回去一次。命令后来放行了就把记录清掉。
 */
const rejectedCommands = new Map<string, string>();
const REJECTED_COMMAND_LIMIT = 50;

function rememberRejection(command: string, reason: string): void {
  if (rejectedCommands.size >= REJECTED_COMMAND_LIMIT) {
    const oldest = rejectedCommands.keys().next();
    if (!oldest.done) rejectedCommands.delete(oldest.value);
  }
  rejectedCommands.set(command, reason);
}

/**
 * 带权限与审计的 bash 工具。
 *
 * 命令被拦时不执行，并记一条 allowed:false 的审计（被拦也要可追溯）。
 */
export function sandboxBashOperations(
  base: BashOperations,
  context: SandboxContext,
): BashOperations {
  const roots = rootsOf(context);
  return {
    exec: async (command, cwd, options) => {
      // Pi 在调用 exec 之前会把命令桥前缀拼到命令前面（里面带 bridge token）。
      // 判定与审计只看用户真正写的那一段，别把 token 写进日志。
      const target = userCommand(context, command);
      // 出网边界：命令里的地址也得是公网的（web_fetch 有自己的判定，bash 原来没有）。
      let decision = checkCommand(context.tier, roots, target);
      if (decision.allowed) decision = await checkCommandUrls(context.tier, target);
      const started = Date.now();
      if (!decision.allowed) {
        // 同一个错不犯第二次：重试预算只有一次，原样重试会被换成「换路子」的提示。
        const seen = rejectedCommands.get(target);
        const reason = seen
          ? `这条命令刚被拒过（${seen}）。不要再原样重试：换个做法（用 read/write/edit 文件工具、换路径、换写法），或先向用户说明为什么必须这么做。`
          : decision.reason;
        rememberRejection(target, decision.reason ?? '未通过权限判定');
        auditWrite({
          sessionId: context.sessionId ?? null,
          tool: 'bash',
          target,
          allowed: false,
          reason,
          durationMs: Date.now() - started,
        });
        throw new Error(denyText('命令', { ...decision, reason }, roots));
      }
      rejectedCommands.delete(target);
      // 授权闸门：按会话的授权档位决定要不要用户点头（越界与破坏性命令已在上面拦下）。
      try {
        await confirmAction(context.sessionId, { kind: 'bash', target });
      } catch (error) {
        auditWrite({
          sessionId: context.sessionId ?? null,
          tool: 'bash',
          target,
          allowed: false,
          reason: error instanceof Error ? error.message : '未获批准',
          durationMs: Date.now() - started,
        });
        throw error;
      }
      const timeout = effectiveTimeout(options.timeout);
      try {
        // 前台最多等 timeout 秒：到点不再杀进程，而是转后台接着跑，跑完把结果发回会话。
        // 进程寿命另有硬上限（内核要在启动时就知道这个数）。
        const result = await runWithHandoff({
          sessionId: context.sessionId ?? null,
          command: target,
          cwd,
          timeoutSeconds: timeout,
          signal: options.signal,
          forward: options.onData,
          exec: ({ onData, signal }) =>
            runCommand(
              base,
              context,
              command,
              cwd,
              { ...options, onData, signal },
              COMMAND_HARD_LIMIT_SECONDS,
            ),
        });
        auditWrite({
          sessionId: context.sessionId ?? null,
          tool: 'bash',
          target,
          allowed: true,
          exitCode: result.exitCode ?? undefined,
          reason: result.jobId
            ? `超过 ${timeout} 秒未结束，已转后台任务 #${result.jobId}`
            : undefined,
          durationMs: Date.now() - started,
        });
        return { exitCode: result.exitCode };
      } catch (error) {
        auditWrite({
          sessionId: context.sessionId ?? null,
          tool: 'bash',
          target,
          allowed: true,
          reason: error instanceof Error ? error.message : '命令失败',
          durationMs: Date.now() - started,
        });
        throw error;
      }
    },
  };
}

/** 内核沙箱下的启动方式；不可用时返回 null（退回内核自带的执行）。 */
function kernelLaunch(
  context: SandboxContext,
  command: string,
  cwd: string,
  timeout: number,
): KernelLaunch | null {
  if (!context.kernel?.available) return null;
  const bash = context.shellPath;
  if (!bash) return null;
  if (process.platform === 'win32')
    return windowsKernelLaunch({
      command,
      cwd,
      bash,
      tier: context.tier,
      timeoutSeconds: timeout,
      kernelTier: context.kernelTier,
    });
  if (process.platform === 'darwin')
    return macosKernelLaunch({
      command,
      cwd,
      bash,
      timeoutSeconds: timeout,
      // 只读档连项目目录都不许写，工作区档可以。
      profile: seatbeltProfile(cwd, context.tier === 'workspace'),
    });
  return null;
}

/**
 * 内核沙箱里执行命令。
 *
 * Windows 的超时与杀树由 Job Object 在内核里做（启动器负责）；macOS 没有 Job Object，
 * 这里按进程组杀（sandbox-exec 单独起一个进程组）。
 */
function spawnInKernelSandbox(
  launch: KernelLaunch,
  options: { onData: (data: Buffer) => void; signal?: AbortSignal; env?: NodeJS.ProcessEnv },
  timeout: number,
): Promise<{ exitCode: number | null }> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env) };
    for (const [key, value] of Object.entries(launch.env)) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
    const child = spawn(launch.file, launch.args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // macOS 上独立进程组，超时才能整组杀掉。
      detached: process.platform !== 'win32',
    });
    child.stdout?.on('data', options.onData);
    child.stderr?.on('data', options.onData);
    const kill = () => {
      if (process.platform === 'win32') child.kill();
      else {
        try {
          process.kill(-(child.pid ?? 0), 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    };
    // Windows 的超时由启动器在 Job Object 里兜底，这里只是防止启动器本身卡住。
    const timer = setTimeout(kill, (timeout + 5) * 1000);
    options.signal?.addEventListener('abort', kill, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1 });
    });
  });
}

/** 内核沙箱优先，没有就退回内核自带的执行（仍带超时熔断）。 */
async function runCommand(
  base: BashOperations,
  context: SandboxContext,
  command: string,
  cwd: string,
  options: { onData: (data: Buffer) => void; signal?: AbortSignal; env?: NodeJS.ProcessEnv },
  timeout: number,
): Promise<{ exitCode: number | null }> {
  const launch = kernelLaunch(context, command, cwd, timeout);
  if (!launch) return base.exec(command, cwd, { ...options, timeout });
  return spawnInKernelSandbox(launch, options, timeout);
}

/** 单次 read 的字节上限：整篇读进主进程内存，读一个几 GB 的日志会把整个应用拖垮。 */
const MAX_READ_BYTES = 8 * 1024 * 1024;

/** 带权限与审计的 read 工具。 */
export function sandboxReadOperations(context: SandboxContext) {
  const roots = rootsOf(context);
  return {
    readFile: async (absolutePath: string) => {
      const decision = checkPath(context.tier, roots, absolutePath);
      if (!decision.allowed) {
        auditWrite({
          sessionId: context.sessionId ?? null,
          tool: 'read',
          target: absolutePath,
          path: absolutePath,
          allowed: false,
          reason: decision.reason,
        });
        throw new Error(denyText('读取', decision, roots));
      }
      // 先看大小再读：整篇读进内存，读一个几 GB 的日志会把整个应用拖垮。
      // 不静默截断 —— 那会让模型以为文件就这么短。
      let size: number;
      try {
        size = (await stat(absolutePath)).size;
      } catch (error) {
        // 读不到目标文件：模型要的证据没拿到，记一次缺页。
        countGap(context.sessionId ?? null);
        throw await readFailure(absolutePath, error);
      }
      if (size > MAX_READ_BYTES)
        throw new Error(
          `${absolutePath} 有 ${(size / 1048576).toFixed(1)} MB，超过单次读取上限 ${MAX_READ_BYTES / 1048576} MB：改用 bash 分段读（head、sed -n '1,200p'、tail），或先 grep 定位再读那一段。`,
        );
      let content: Buffer;
      try {
        content = await readFile(absolutePath);
      } catch (error) {
        // 读不到目标文件：模型要的证据没拿到，记一次缺页。
        countGap(context.sessionId ?? null);
        throw await readFailure(absolutePath, error);
      }
      // 二进制文件不往模型那边送：一屏乱码它还会当成文本去 edit，把 .docx 改坏是不可逆的。
      if (looksBinary(content))
        throw new Error(
          `${absolutePath} 是二进制文件（前 8 KB 里有 NUL 字节），文本工具读不了它：文档（pdf/docx/xlsx/pptx）用 document-reading skill，图片音视频用预览或 read_resource；确实要看字节就用 bash 的 Format-Hex（PowerShell）或 xxd。`,
        );
      // 读不改文件，不给它算哈希：那要把整篇 buffer 再转成字符串（内存峰值翻倍）
      // 再跑一次 sha256，读 8 MB 的文件要多花几十毫秒，换来的指纹没有任何用处。
      auditWrite({
        sessionId: context.sessionId ?? null,
        tool: 'read',
        target: absolutePath,
        path: absolutePath,
        allowed: true,
      });
      return content;
    },
    access: async (absolutePath: string) => {
      const decision = checkPath(context.tier, roots, absolutePath);
      if (!decision.allowed) throw new Error(denyText('访问', decision, roots));
      await access(absolutePath).catch(async (error: unknown) => {
        throw await readFailure(absolutePath, error);
      });
    },
  };
}

/** 带权限、语法预检与审计的 write / edit 工具。 */
export function sandboxWriteOperations(
  context: SandboxContext,
  tool: 'write' | 'edit' | 'patch' = 'write',
) {
  const roots = rootsOf(context);
  const guard = async (absolutePath: string, content: string) => {
    const decision = checkPath(context.tier, roots, absolutePath, 'write');
    if (!decision.allowed) {
      auditWrite({
        sessionId: context.sessionId ?? null,
        tool,
        target: absolutePath,
        path: absolutePath,
        allowed: false,
        reason: decision.reason,
      });
      throw new Error(denyText('写入', decision, roots));
    }
    // 目标是目录：内核要走到 rename 才报 EPERM，还会把内部的临时文件名露出来，
    // 模型读成「权限不足」再试一次同样的写法。先判，直接说清。
    const existing = await stat(absolutePath).catch(() => null);
    if (existing?.isDirectory())
      throw new Error(
        `${absolutePath} 是目录，不是文件：写文件要给出目录里的文件名（例如同一个目录下的 index.ts），要批量建目录用 bash 的 mkdir -p。`,
      );
    // 写前预检：语法有问题就别落盘（坏文件留在磁盘上才是真麻烦）。
    const precheck = await precheckFile(absolutePath, content, context);
    if (precheck.syntax.reliable && precheck.syntax.message) {
      auditWrite({
        sessionId: context.sessionId ?? null,
        tool,
        target: absolutePath,
        path: absolutePath,
        allowed: false,
        reason: precheck.syntax.message,
      });
      throw new Error(`语法有问题，未写入：${precheck.syntax.message}。请修正内容后重写。`);
    }
    // 授权闸门：写文件前按会话的授权档位决定要不要用户点头（语法有问题的不问，白问一次）。
    try {
      await confirmAction(context.sessionId, { kind: 'write', target: absolutePath });
    } catch (error) {
      auditWrite({
        sessionId: context.sessionId ?? null,
        tool,
        target: absolutePath,
        path: absolutePath,
        allowed: false,
        reason: error instanceof Error ? error.message : '未获批准',
      });
      throw error;
    }
    let before: string | undefined;
    try {
      before = (await readFile(absolutePath, 'utf8')) || undefined;
    } catch {
      // 新文件没有原文。
    }
    try {
      await writeFileAtomic(absolutePath, content);
    } catch (error) {
      // 写失败也可能已经落盘（临时文件已 rename，收尾阶段报错或被超时打断）。
      // 先以磁盘为准核一遍：误报失败会让模型重试或让上层回滚，反而把写好的内容弄丢。
      const onDisk = await readFile(absolutePath, 'utf8').catch(() => null);
      if (onDisk !== content) throw writeFailure(absolutePath, error);
    }
    auditWrite({
      sessionId: context.sessionId ?? null,
      tool,
      target: absolutePath,
      path: absolutePath,
      allowed: true,
      ...(before !== undefined ? beforeContent(absolutePath, before) : {}),
      afterHash: hashOf(content),
    });
    // 模块路径解析不到：告诉模型让它自己改（同一处只报一次，别让它反复重写）。
    if (precheck.paths.length > 0) {
      // 路径解析不到也是缺页：模型写的文件引用了不存在的模块。
      countGap(context.sessionId ?? null);
      const detail = describePathProblems(precheck.paths);
      const key = `${absolutePath}:${detail}`;
      if (!reportedPathIssues.has(key)) {
        reportedPathIssues.add(key);
        throw new Error(`文件已写入，但有模块路径解析不到：${detail}。请修正后重写。`);
      }
    }
  };
  return {
    readFile: (absolutePath: string) => readFile(absolutePath),
    writeFile: guard,
    access: async (absolutePath: string) => {
      const decision = checkPath(context.tier, roots, absolutePath);
      if (!decision.allowed) throw new Error(`访问已被 TI Agent 拦截：${decision.reason}。`);
      await access(absolutePath);
    },
    // 建目录同样要过路径判定：否则 write 被拦下了，目录却已经在允许根之外建出来。
    mkdir: async (dir: string) => {
      const decision = checkPath(context.tier, roots, dir, 'write');
      if (!decision.allowed) throw new Error(denyText('创建目录', decision, roots));
      await mkdir(dir, { recursive: true });
    },
  };
}

/**
 * 给 grep / find / ls 加上路径判定。
 *
 * 内核这三个工具只把路径解析到会话目录，不查允许根 —— 工作区档下 read 越界被拦，
 * grep 越界却不拦。判定与 read/write 同一套，允许目录之外就说清楚。
 */
/**
 * grep / find 的报错原文带着内部实现（`rg: regex parse error: …`），与其它工具的说法不一致，
 * 模型也认不出那是「正则写坏了」。这里把这一段翻成能照着改的话，其它输出原样返回。
 */
function explainToolText(text: string): string {
  if (!/^rg: regex parse error/m.test(text)) return text;
  const reason = /error:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? '语法不合法';
  return `正则写坏了：${reason}。检查括号与字符类 [] 是否配对，别让 ? * + 出现在开头；不确定就先用字面量（把特殊字符转义）搜一次，再逐步加条件。`;
}

export function guardPathTool(tool: ToolDefinition, context: SandboxContext): ToolDefinition {
  const roots = rootsOf(context);
  return {
    ...tool,
    execute: async (toolCallId, params, signal, onUpdate, ctx) => {
      const requested = (params as { path?: unknown } | undefined)?.path;
      if (typeof requested === 'string' && requested.length > 0) {
        // resolve 从右往左拼参数：cwd 必须在最后，否则相对路径会被丢掉。
        const resolved = resolve(context.cwd, requested);
        const decision = checkPath(context.tier, roots, resolved);
        if (!decision.allowed) {
          auditWrite({
            sessionId: context.sessionId ?? null,
            tool: tool.name,
            target: resolved,
            path: resolved,
            allowed: false,
            reason: decision.reason,
          });
          return {
            content: [
              {
                type: 'text' as const,
                text: `路径已被 TI Agent 拦截：${decision.reason}。${rootsHint(roots)}`,
              },
            ],
            details: undefined,
          };
        }
      }
      const result = await tool.execute(toolCallId, params, signal, onUpdate, ctx);
      const content = (result as { content?: { type: string; text?: string }[] }).content;
      if (!Array.isArray(content)) return result;
      return {
        ...result,
        content: content.map((part) =>
          part.type === 'text' && typeof part.text === 'string'
            ? { ...part, text: explainToolText(part.text) }
            : part,
        ),
      } as typeof result;
    },
  };
}

/**
 * 给编辑工具补上失败候选。
 *
 * 内核的 edit 只丢一句「Found N occurrences」/「Could not find the exact text」，
 * 模型不知道该改哪一处，只能重读整个文件再猜 —— 补上候选行号与片段，
 * 它就能直接多带几行上下文重试。
 */
function guardEditTool(tool: ToolDefinition, context: SandboxContext): ToolDefinition {
  const roots = rootsOf(context);
  return {
    ...tool,
    execute: async (toolCallId, params, signal, onUpdate, ctx) => {
      try {
        return await tool.execute(toolCallId, params, signal, onUpdate, ctx);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/occurrences of|Could not find/.test(message)) throw error;
        const input = params as { path?: string; edits?: { oldText?: string }[] };
        const target = input.path;
        const oldText = input.edits?.[0]?.oldText;
        if (!target || !oldText) throw error;
        const decision = checkPath(context.tier, roots, resolve(context.cwd, target));
        if (!decision.allowed) throw error;
        const content = await readFile(resolve(context.cwd, target), 'utf8');
        const hints = editFailureHints(content, oldText);
        if (!hints) throw error;
        throw new Error(`${message}\n${hints}`);
      }
    },
  };
}

/**
 * 宿主自带的四个工具：内核的默认实现（schema、输出、渲染都一样），
 * 只把执行换成带权限与审计的版本。自定义工具按名字覆盖内置工具，
 * 所以模型看到的工具描述不变。
 */
export async function createSandboxTools(context: SandboxContext): Promise<ToolDefinition[]> {
  const pi = await loadPi();
  const bash = pi.createBashToolDefinition(context.cwd, {
    ...(context.shellPath ? { shellPath: context.shellPath } : {}),
    ...(context.commandPrefix ? { commandPrefix: context.commandPrefix } : {}),
    operations: sandboxBashOperations(
      pi.createLocalBashOperations(
        context.shellPath ? { shellPath: context.shellPath } : undefined,
      ),
      context,
    ),
  });
  const read = pi.createReadToolDefinition(context.cwd, {
    operations: sandboxReadOperations(context),
  });
  const writeOperations = sandboxWriteOperations(context);
  const write = pi.createWriteToolDefinition(context.cwd, {
    operations: {
      writeFile: writeOperations.writeFile,
      mkdir: writeOperations.mkdir,
    },
  });
  // edit 单独一份 operations：审计里要能分清「写文件」和「改文件」（改代码主要靠 edit）。
  const edit = guardEditTool(
    pi.createEditToolDefinition(context.cwd, {
      operations: sandboxWriteOperations(context, 'edit'),
    }) as unknown as ToolDefinition,
    context,
  );
  // 补丁式编辑：模型给统一 diff，只发改动的那几行（edit 要把整段原文逐字发回来）。
  const patch = createPatchTool({
    cwd: context.cwd,
    read: (absolutePath) => sandboxReadOperations(context).readFile(absolutePath),
    write: writeOperations.writeFile,
  });
  // grep / find / ls 也走一遍路径判定：内核默认实现只解析路径、不查允许根。
  const grep = guardPathTool(
    pi.createGrepToolDefinition(context.cwd) as unknown as ToolDefinition,
    context,
  );
  const find = guardPathTool(
    pi.createFindToolDefinition(context.cwd) as unknown as ToolDefinition,
    context,
  );
  const ls = guardPathTool(
    pi.createLsToolDefinition(context.cwd) as unknown as ToolDefinition,
    context,
  );
  // 长命令转后台之后要能查、能停：任务表本身在主进程里，工具只做读写。
  const jobs = createCommandJobsTool(context.sessionId ?? null);
  return [bash, read, write, edit, patch, grep, find, ls, jobs] as unknown as ToolDefinition[];
}
