/**
 * ssh 边界：只承担引导 helper（探测、上传、启动、诊断）、连接自检、隧道与终端的连接参数。
 * 远程项目的工具调用、目录树与预览都经 helper（见 helper.ts），不在这里。
 * 默认调用系统 OpenSSH（Windows 10 1809+ 自带），缺失时回退随包分发的 openssh。
 * 每条命令都是一个独立的 ssh 子进程（Windows OpenSSH 不支持 ControlMaster 多路复用）。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

export interface RemoteTarget {
  /** ssh 的第一个位置参数：`~/.ssh/config` 里的别名，或 `user@host`。 */
  host: string;
  port?: number | null;
  /** 私钥文件；留空则交给 ssh 自己按 config、agent 与 `~/.ssh/id_*` 解析。 */
  keyPath?: string | null;
}

/** 目标的身份：helper 通道与目录 watch 各自要判断「这是不是同一个连接」，两处必须是同一个算法。 */
export function targetKey(target: RemoteTarget): string {
  return `${target.host}|${target.port ?? ''}|${target.keyPath ?? ''}`;
}

interface ExecOptions {
  stdin?: Buffer | string;
  /** 分块写 stdin 并报告已写字节（上传 helper 用）；不传就一次写完。 */
  onStdinProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface ExecResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

export interface RemoteDirEntry {
  name: string;
  directory: boolean;
  size: number | null;
  modifiedAt: number | null;
}

/** 单条命令的兜底超时：远端挂住时不能让调用方永久等待。 */
const DEFAULT_TIMEOUT_MS = 120_000;
const CONNECT_TIMEOUT_SECONDS = 10;
/** 静默超过这么久就发一个加密保活包：中间的 NAT/防火墙会把长时间没流量的连接丢掉，
 *  实测一次 10 分钟无输出的远端命令会让会话被对端 reset，加上它就没再复现。 */
const KEEPALIVE_SECONDS = 15;
const KEEPALIVE_COUNT_MAX = 3;

function binaryCandidates(binary: 'ssh' | 'sftp'): string[] {
  if (process.platform === 'darwin') return [join('/usr/bin', binary)];
  const name = `${binary}.exe`;
  const bundledRoot = app.isPackaged
    ? join(process.resourcesPath, 'openssh')
    : join(app.getAppPath(), 'vendor', 'openssh');
  return [
    join(process.env.WINDIR ?? 'C:\\Windows', 'System32', 'OpenSSH', name),
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'OpenSSH', name),
    join(bundledRoot, name),
  ];
}

const located = new Map<string, string>();

/** 探测顺序即回退顺序：系统路径优先，自带二进制兜底。 */
export function locateSsh(binary: 'ssh' | 'sftp' = 'ssh'): string {
  const cached = located.get(binary);
  if (cached) return cached;
  const found = binaryCandidates(binary).find((path) => existsSync(path));
  if (!found)
    throw new Error(
      process.platform === 'darwin'
        ? `未找到 macOS 系统 SSH 客户端（/usr/bin/${binary}），请检查系统环境`
        : '未找到 SSH 客户端：请在「设置 › 应用 › 可选功能」安装 OpenSSH 客户端，或把 openssh 目录放到 TI Agent 资源目录后重试',
    );
  located.set(binary, found);
  return found;
}

/** 单引号包裹，内部单引号用 '\'' 转义；所有进 shell 的路径与命令都过这里。 */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** 连接级参数：命令、终端与 helper 隧道都用同一套，避免某条路径漏掉认证或保活。 */
export function sshBaseArguments(target: RemoteTarget): string[] {
  // BatchMode：不接受任何交互式提问，认证失败就立刻报错，不把窗口挂死。
  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    `ConnectTimeout=${CONNECT_TIMEOUT_SECONDS}`,
    '-o',
    `ServerAliveInterval=${KEEPALIVE_SECONDS}`,
    '-o',
    `ServerAliveCountMax=${KEEPALIVE_COUNT_MAX}`,
  ];
  if (target.port) args.push('-p', String(target.port));
  if (target.keyPath) args.push('-i', target.keyPath);
  return args;
}

function sshArguments(target: RemoteTarget, command: string): string[] {
  return [...sshBaseArguments(target), target.host, command];
}

export function exec(
  target: RemoteTarget,
  command: string,
  options: ExecOptions = {},
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(locateSsh(), sshArguments(target, command), {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const onAbort = () => child.kill();
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (result: ExecResult) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      reject(error);
    });
    child.on('close', (code) => {
      const stderr = Buffer.concat(errors).toString();
      if (timedOut) {
        finish({ code: 124, stdout: Buffer.concat(chunks), stderr: `命令超时未结束\n${stderr}` });
        return;
      }
      finish({ code: code ?? 1, stdout: Buffer.concat(chunks), stderr });
    });

    if (options.stdin === undefined) child.stdin.end();
    else if (!options.onStdinProgress) child.stdin.end(options.stdin);
    else
      void writeChunked(child.stdin, Buffer.from(options.stdin), options.onStdinProgress).catch(
        () => {},
      );
  });
}

/** 进度粒度：64 KB 一块，等管道 drain 再写下一块，报出的字节数才是真的写进了 ssh。 */
const STDIN_CHUNK = 64 * 1024;

async function writeChunked(
  stream: NodeJS.WritableStream,
  body: Buffer,
  onProgress: (sent: number, total: number) => void,
): Promise<void> {
  for (let offset = 0; offset < body.length; offset += STDIN_CHUNK) {
    const chunk = body.subarray(offset, offset + STDIN_CHUNK);
    if (!stream.write(chunk))
      await new Promise<void>((resolve) => {
        const done = () => {
          stream.off('drain', done);
          stream.off('close', done);
          resolve();
        };
        stream.on('drain', done);
        stream.on('close', done);
      });
    onProgress(Math.min(offset + chunk.length, body.length), body.length);
  }
  stream.end();
}

/** 远端失败的归类：用户能按提示动手，而不是对着一行英文原文。 */
export type SshFailureKind =
  | 'host-key'
  | 'host-key-changed'
  | 'auth'
  | 'dns'
  | 'refused'
  | 'network'
  | 'timeout'
  | 'disk'
  | 'sessions'
  | 'unknown';

/**
 * 按 stderr 归类。顺序有意义：并发的认证失败也算 auth，不能落到 sessions 里。
 * 指纹变了单独一类 —— 不一定有坏事，但绝不能当成「没确认过」糊过去。
 */
export function classifySshFailure(text: string): SshFailureKind {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(text)) return 'host-key-changed';
  if (/Host key verification failed/i.test(text)) return 'host-key';
  if (
    /Permission denied|no such identity|Authentication failed|Too many authentication failures/i.test(
      text,
    )
  )
    return 'auth';
  if (/Could not resolve hostname|Name or service not known|nodename nor servname/i.test(text))
    return 'dns';
  if (/No space left on device|Disk quota exceeded/i.test(text)) return 'disk';
  if (/MaxSessions|Too many connections|Connection closed by remote host|session limit/i.test(text))
    return 'sessions';
  if (/Connection refused/i.test(text)) return 'refused';
  if (/No route to host|Network is unreachable/i.test(text)) return 'network';
  if (/Connection timed out|Operation timed out|timed out/i.test(text)) return 'timeout';
  return 'unknown';
}

const SSH_FAILURE_MESSAGES: Record<Exclude<SshFailureKind, 'unknown'>, string> = {
  'host-key': '主机指纹未确认：请先在终端执行一次 ssh 连接，或把主机写入 known_hosts 后重试',
  'host-key-changed':
    '主机指纹和上次不一样：可能是系统重装，也可能是有人在中间。确认这台机器确实换过密钥，再删掉 known_hosts 里对应的旧记录后重连',
  auth: '认证失败：确认公钥已加到远端 authorized_keys，或填写正确的私钥文件',
  dns: '域名解析失败：找不到这个主机名。核对机器名有没有写错，或改成填 IP；本机要能解析到它（hosts 或内网 DNS）',
  refused: '目标端口没有服务在监听：确认远端开了 sshd，端口对得上（默认 22）',
  network: '网络不可达：本机到那台机器没有路由。确认是否在同一网段、VPN 是否连着',
  timeout: '连接超时：包发出去没有回应，多半是防火墙拦了，或那台机器已经关机',
  disk: '远端磁盘满了，写不进去。先清出空间再重试',
  sessions: '远端到了并发会话上限：关掉一些别的连接，或让管理员调高 sshd 的 MaxSessions',
};

/** 带分类的 SSH 失败：调用方按 kind 决定要不要重试 —— 认证与指纹重试只会把同一句话再说一遍。 */
export class SshFailureError extends Error {
  constructor(
    readonly kind: SshFailureKind,
    message: string,
  ) {
    super(message);
    this.name = 'SshFailureError';
  }
}

/** 把一次失败的 ssh 结果包成带分类的错误。 */
export function sshFailure(result: ExecResult): SshFailureError {
  return new SshFailureError(classifySshFailure(result.stderr), sshErrorMessage(result));
}

/**
 * 暂时性失败：远端刚开机、sshd 还没起来、网络刚抖了一下 —— 值得在窗口内退避重试。
 * 认证、指纹、DNS 写错、磁盘满都不在此列。
 */
export function isTransientSshFailure(error: unknown): boolean {
  if (!(error instanceof SshFailureError)) return false;
  return error.kind === 'refused' || error.kind === 'timeout' || error.kind === 'network';
}

/** stderr 是英文原文；翻译成用户能动手的说明。归类不了就把原文给他。 */
export function sshErrorMessage(result: ExecResult): string {
  const stderr = result.stderr.trim();
  const kind = classifySshFailure(stderr);
  if (kind === 'unknown') return stderr || '远端命令退出码 ' + result.code;
  const message = SSH_FAILURE_MESSAGES[kind];
  // 磁盘满与会话上限是「连上之后」才出的问题，附原文第一行更利于定位。
  if (kind === 'disk' || kind === 'sessions') {
    const first = stderr.split(/\n/)[0];
    return first ? message + '（原文：' + first + '）' : message;
  }
  return message;
}

/** 家目录剩余空间（KB）；拿不到返回 null（远端可能没有 df）。 */
export async function remoteDiskFreeKb(target: RemoteTarget): Promise<number | null> {
  const result = await exec(target, 'df -Pk ~ 2>/dev/null | tail -n 1', {
    timeoutMs: 15_000,
  });
  if (result.code !== 0) return null;
  return freeKbFromDf(result.stdout.toString());
}

/** 从 df -Pk 的最后一行取可用 KB。
 *  列序：Filesystem 1024-blocks Used Available Capacity Mounted-on —— 第 4 列才是可用。
 *  读不出来（格式不认识、没有这一行）返回 null：拿不到余量不是连接失败的理由。 */
export function freeKbFromDf(text: string): number | null {
  const line = text.trim().split(/\r?\n/).at(-1) ?? '';
  const available = Number(line.trim().split(/\s+/)[3]);
  return Number.isFinite(available) && available >= 0 ? available : null;
}

/** 低于这个余量就值得提醒：一次依赖安装就可能吃掉几百 MB。 */
export const REMOTE_DISK_WARN_KB = 512 * 1024;

async function run(target: RemoteTarget, command: string, options: ExecOptions = {}) {
  const result = await exec(target, command, options);
  if (result.code !== 0) throw new Error(sshErrorMessage(result));
  return result;
}

/** 连接自检：一次调用拿到系统、架构、主机名与 bash 可用性。 */
export async function probeRemote(target: RemoteTarget) {
  const result = await exec(
    target,
    `printf '%s\\n%s\\n%s\\n%s' "$(uname -s)" "$(uname -m)" "$(hostname)" "$(command -v bash || true)"`,
    { timeoutMs: 20_000 },
  );
  if (result.code !== 0) throw new Error(sshErrorMessage(result));
  const [system = '', machine = '', hostname = '', bash = ''] = result.stdout
    .toString()
    .split('\n');
  return { system, machine, hostname, bash, home: await remoteHome(target) };
}

async function remoteHome(target: RemoteTarget): Promise<string> {
  const result = await run(target, 'printf %s "$HOME"', { timeoutMs: 20_000 });
  const home = result.stdout.toString().trim();
  if (!home.startsWith('/')) throw new Error('未能解析远端主目录');
  return home;
}
