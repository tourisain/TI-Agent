/**
 * 内核沙箱：命令执行交给操作系统内核强制，不靠应用层的模式匹配。
 *
 * **Windows**：Job Object —— 同时活动进程数上限、整棵进程树的内存上限、超时由内核
 * 杀掉整棵树、主进程退出即清场。这是普通用户机器上真实可用的内核级保护。
 *
 * **macOS**：Seatbelt（系统自带的 sandbox-exec）—— 文件写入按 profile 限制，
 * 是真正的读写隔离（网络按用户选择保持连通）。
 *
 * **写隔离为什么不做**：Windows 上更严的两条路（低完整性、AppContainer）都要求
 * "要执行的程序本身也是低完整性"，而低完整性进程执行不了普通完整性级别的程序
 * （内核的 no-execute-up 规则）。实测：普通用户降不了目录的完整性标签
 * （命令返回成功但标签没变，只有单文件可以），所以 Git Bash 那一整棵运行时降不下来，
 * 命令根本起不来。真要做，得让用户自己把项目与运行时降级或用管理员权限装 ——
 * 代价与风险都超出「点一下就生效」的范围，因此不假装有这层能力。
 */
import { execFile, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { SandboxTier } from '../../shared/permissions';
import { isUnlimited } from '../../shared/permissions';

const run = promisify(execFile);

/** 内核沙箱能兜住的内核级约束。 */
export const KERNEL_MAX_PROCESSES = 512;
export const KERNEL_MAX_MEMORY_BYTES = 8 * 1024 * 1024 * 1024;

export type KernelBackend = 'job-object' | 'seatbelt' | 'appcontainer';

/** 内核档：进程限额（默认）或 AppContainer 严格档。 */
export type KernelTier = 'job-limits' | 'appcontainer';

export const KERNEL_TIERS: readonly { id: KernelTier; label: string; description: string }[] = [
  {
    id: 'job-limits',
    label: '进程限额',
    description: '内核限制命令的进程数、内存与存活时间，超时杀掉整棵进程树。',
  },
  {
    id: 'appcontainer',
    label: 'AppContainer',
    description: '再加一层内核隔离：命令读不到未授权的目录。需要系统支持，不支持时自动退回。',
  },
];

export interface KernelSandboxStatus {
  /** 内核沙箱是否可用（完全档可以显式不用）。 */
  available: boolean;
  backend?: KernelBackend;
  /** 实际生效的档（可能被降级）。 */
  tier?: KernelTier;
  /** 不可用或降级的原因，直接给界面看。 */
  reason?: string;
}

/** 启动一条命令的方式：可执行文件 + 参数 + 环境变量覆盖。 */
export interface KernelLaunch {
  file: string;
  args: string[];
  /** 覆盖或删除的环境变量（值为 undefined 表示删除）。 */
  env: Record<string, string | undefined>;
}

/** 给界面看的内核沙箱能力（只报告，不做任何准备）。 */
export interface KernelSandboxCapability {
  platform: string;
  available: boolean;
  backend?: KernelBackend;
  reason?: string;
}

/** 内核沙箱能不能用（只报告，不做任何准备）。 */
export function kernelSandboxCapability(): KernelSandboxCapability {
  if (process.platform === 'darwin')
    return existsSync('/usr/bin/sandbox-exec')
      ? { platform: 'macOS', backend: 'seatbelt', available: true }
      : { platform: 'macOS', available: false, reason: '系统里没有 sandbox-exec' };
  if (process.platform !== 'win32')
    return { platform: process.platform, available: false, reason: '当前平台没有可用的内核沙箱' };
  return launcherSource()
    ? { platform: 'Windows', backend: 'job-object', available: true }
    : { platform: 'Windows', available: false, reason: '缺少内核沙箱启动器' };
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

/** 打包后的启动器在 resources 下，开发期在 vendor 里。 */
function launcherSource(): string | null {
  const candidates = [
    join(process.resourcesPath ?? '', 'ti-sandbox', 'TiSandbox.exe'),
    join(process.cwd(), 'vendor', 'ti-sandbox', 'TiSandbox.exe'),
    join(__dirname, '..', '..', '..', 'vendor', 'ti-sandbox', 'TiSandbox.exe'),
  ];
  return candidates.find((path) => existsSync(path)) ?? null;
}

/** 启动器：自己跑在普通完整性下，把命令放进 Job Object（需要时再放进 AppContainer）。 */
let launcherPath = '';

/** 准备启动器：复制一份到应用数据目录。 */
async function prepareLauncher(): Promise<void> {
  if (launcherPath) return;
  const source = launcherSource();
  if (!source) throw new Error('找不到内核沙箱启动器');
  const home = join(process.env.APPDATA ?? '', 'ti-agent', 'sandbox');
  mkdirSync(home, { recursive: true });
  const target = join(home, 'TiSandbox.exe');
  if (!existsSync(target)) copyFileSync(source, target);
  launcherPath = target;
}

/** 低完整性进程唯一能写的地方：%LOCALAPPDATA%\Low 是 Windows 为它预留的。 */
function scratchRoot(): string {
  const base = process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Local');
  return join(base, 'Low', 'ti-agent');
}

export function kernelScratchDirs(): { tmp: string; npm: string; pip: string } {
  const root = scratchRoot();
  return {
    tmp: join(root, 'tmp'),
    npm: join(root, 'npm-cache'),
    pip: join(root, 'pip-cache'),
  };
}

/** AppContainer profile 名：按用户存，普通用户就能建。 */
const APP_CONTAINER_PROFILE = 'TI Agent 沙箱';

/** 给目录加 AppContainer 的访问权（Package SID 是它的身份）。 */
async function grantAppContainer(sid: string, target: string, rights: string): Promise<void> {
  await run('icacls.exe', [target, '/grant', `*${sid}:${rights}`], { encoding: 'utf8' });
}

/**
 * 准备 AppContainer 档：profile、目录授权、命令桥的本地回环豁免。
 *
 * 授权的目录只有三处：项目目录（读写）、随包运行时（只读可执行）、低完整性可写区。
 * 其它地方 —— 你的 SSH 私钥、别的项目、浏览器数据 —— 容器里读不到。
 */
async function prepareAppContainer(
  launcher: string,
  bash: string,
  cwd: string,
): Promise<{ ok: boolean; reason?: string }> {
  try {
    const { stdout } = await run(launcher, ['--appcontainer-sid', APP_CONTAINER_PROFILE], {
      encoding: 'utf8',
    });
    const sid = stdout.trim();
    if (!sid) return { ok: false, reason: '取不到 AppContainer 的标识' };
    const scratch = kernelScratchDirs();
    for (const dir of Object.values(scratch)) mkdirSync(dir, { recursive: true });
    await grantAppContainer(sid, cwd, '(OI)(CI)M');
    const runtime = runtimeDirectories().find((dir) => existsSync(dir));
    if (runtime) await grantAppContainer(sid, runtime, '(OI)(CI)RX');
    await grantAppContainer(sid, scratchRoot(), '(OI)(CI)M');
    // 命令桥走 127.0.0.1：容器默认连不上本地回环，要单独豁免。
    await run('CheckNetIsolation.exe', ['LoopbackExempt', '-a', `-n=${sid}`], {
      encoding: 'utf8',
    }).catch(() => {});
    return probeAppContainer(launcher, bash);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** 随包运行时目录（Git Bash 等）：容器要读它才能跑起来。 */
function runtimeDirectories(): string[] {
  return [
    join(process.resourcesPath ?? '', 'mingit'),
    join(process.cwd(), '.build', 'mingit'),
    join(process.resourcesPath ?? '', 'ti-agent-helper'),
  ];
}

/**
 * 探测这台机器能不能用 AppContainer。
 *
 * 内核会拒绝某些机器上的非管理员进程创建 AppContainer 进程（错误 50），
 * 所以不靠猜：真跑一条命令试试，跑不通就明说，不能让用户以为隔离生效了。
 */
let appContainerProbe: Promise<{ ok: boolean; reason?: string }> | null = null;

async function probeAppContainer(
  launcher: string,
  bash: string,
): Promise<{ ok: boolean; reason?: string }> {
  if (appContainerProbe) return appContainerProbe;
  appContainerProbe = (async () => {
    try {
      const result = await runCommand(
        launcher,
        ['--appcontainer', APP_CONTAINER_PROFILE, '--timeout', '20', '--', bash, '-c', 'exit 0'],
        {},
      );
      return result.ok ? { ok: true } : { ok: false, reason: result.reason };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  })();
  return appContainerProbe;
}

/** 跑一条命令并报告成败（给探测用）。 */
async function runCommand(
  file: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => resolve({ ok: false, reason: error.message }));
    child.on('close', (code) =>
      resolve(code === 0 ? { ok: true } : { ok: false, reason: stderr.trim().slice(0, 200) }),
    );
  });
}

/**
 * 准备 Windows 内核沙箱：启动器就位、低可写目录建好。
 * 任何一步失败都不阻断会话，只是内核沙箱用不上。
 *
 * AppContainer 档再加一层内核隔离（读隔离）：要建 profile、给项目与运行时授权、
 * 豁免命令桥的本地回环，然后真跑一条命令探一探 —— 这台机器不支持就退回并说清楚。
 */
export async function prepareKernelSandbox(
  cwd: string,
  tier: SandboxTier,
  kernelTier: KernelTier = 'job-limits',
  bash = '',
): Promise<KernelSandboxStatus> {
  if (process.platform === 'darwin') {
    if (!usesKernel(tier))
      return { available: false, reason: '完全档与不受限档按你的要求不加限制' };
    if (!existsSync('/usr/bin/sandbox-exec'))
      return { available: false, reason: '系统里没有 sandbox-exec，无法启用 Seatbelt' };
    return { available: true, backend: 'seatbelt', tier: 'job-limits' };
  }
  if (process.platform !== 'win32')
    return { available: false, reason: '当前平台没有可用的内核沙箱' };
  if (!usesKernel(tier)) return { available: false, reason: '完全档与不受限档按你的要求不加限制' };
  try {
    await prepareLauncher();
    const scratch = kernelScratchDirs();
    for (const dir of Object.values(scratch)) mkdirSync(dir, { recursive: true });
    if (kernelTier === 'appcontainer' && bash) {
      const probe = await prepareAppContainer(launcherPath, bash, cwd);
      if (probe.ok) return { available: true, backend: 'appcontainer', tier: 'appcontainer' };
      return {
        available: true,
        backend: 'job-object',
        tier: 'job-limits',
        reason: `AppContainer 在本机不可用（${probe.reason ?? '系统拒绝'}），已退回进程限额`,
      };
    }
    return { available: true, backend: 'job-object', tier: 'job-limits' };
  } catch (error) {
    return {
      available: false,
      reason: error instanceof Error ? error.message : '内核沙箱准备失败',
    };
  }
}

/** 完全档与不受限档：用户明确要求不加限制，不套内核沙箱。 */
function usesKernel(tier: SandboxTier): boolean {
  return !isUnlimited(tier);
}

/** Windows 上命令怎么跑：启动器既套 Job Object 限额，也能按需放进 AppContainer。 */
export function windowsKernelLaunch(input: {
  command: string;
  cwd: string;
  bash: string;
  tier: SandboxTier;
  timeoutSeconds: number;
  /** 内核档：AppContainer 档由启动器把命令放进容器。 */
  kernelTier?: KernelTier;
}): KernelLaunch | null {
  if (!launcherPath) return null;
  const args = [
    '--cwd',
    input.cwd,
    '--timeout',
    String(input.timeoutSeconds),
    '--max-processes',
    String(KERNEL_MAX_PROCESSES),
    '--max-memory',
    String(KERNEL_MAX_MEMORY_BYTES),
  ];
  if (input.kernelTier === 'appcontainer') args.unshift('--appcontainer', APP_CONTAINER_PROFILE);
  args.push('--', input.bash, '-c', input.command);
  const scratch = kernelScratchDirs();
  return {
    file: launcherPath,
    args,
    env: {
      TEMP: scratch.tmp,
      TMP: scratch.tmp,
      TMPDIR: scratch.tmp,
      npm_config_cache: scratch.npm,
      PIP_CACHE_DIR: scratch.pip,
      // Electron 自己的环境变量会让 node 子进程变成 node 模式，必须去掉。
      ELECTRON_RUN_AS_NODE: undefined,
    },
  };
}

// ---------------------------------------------------------------------------
// macOS
// ---------------------------------------------------------------------------

/** macOS 用系统自带的 Seatbelt；profile 由 sandbox-seatbelt.ts 生成。 */
export function macosKernelLaunch(input: {
  command: string;
  cwd: string;
  bash: string;
  timeoutSeconds: number;
  profile: string;
}): KernelLaunch | null {
  if (process.platform !== 'darwin') return null;
  if (!existsSync('/usr/bin/sandbox-exec')) return null;
  return {
    file: '/usr/bin/sandbox-exec',
    args: ['-p', input.profile, input.bash, '-c', input.command],
    env: {
      // Seatbelt 下临时目录与缓存要落在允许写的位置。
      TMPDIR: '/private/tmp',
      npm_config_cache: '/private/tmp/ti-agent-npm-cache',
      PIP_CACHE_DIR: '/private/tmp/ti-agent-pip-cache',
    },
  };
}
