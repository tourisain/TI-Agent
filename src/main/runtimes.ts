/**
 * 本地开发运行时检测：Python / Node.js / Java / Go 在不在、版本是多少。
 *
 * 与 env-probe.ts 的分工：那个是给模型看的自由文本事实；这里是给设置页的结构化结果，
 * 要能区分「没装」与「装了但跑不起来」，并给出下一步该装什么。
 * 只读：跑固定参数的子进程，不写文件、不改 PATH。
 */
import { execFile } from 'node:child_process';
import { ipcMain } from 'electron';
import type { RuntimeId, RuntimeStatus } from '../shared/runtimes';
import { checkWorkspaceSender } from './ipc';

/** 单个命令的上限：装没装不该让用户等。 */
const PROBE_TIMEOUT_MS = 4_000;

interface RuntimeSpec {
  id: RuntimeId;
  name: string;
  /** 依次尝试，第一个能跑通的算数（Windows 上 python 常被 Store 别名占着）。 */
  attempts: { command: string; args: string[] }[];
  hint: string;
}

const SPECS: RuntimeSpec[] = [
  {
    id: 'python',
    name: 'Python',
    attempts: [
      { command: 'python', args: ['--version'] },
      { command: 'python3', args: ['--version'] },
    ],
    hint: '到 python.org 安装 Python 3，安装时勾选 Add to PATH。',
  },
  {
    id: 'node',
    name: 'Node.js',
    attempts: [{ command: 'node', args: ['--version'] }],
    hint: '到 nodejs.org 安装 LTS 版本；装好后面板里的 pnpm 脚本即可用。',
  },
  {
    id: 'java',
    name: 'Java',
    attempts: [{ command: 'java', args: ['-version'] }],
    hint: '安装 JDK 17 或更新版本，并把 bin 目录加进 PATH。',
  },
  {
    id: 'go',
    name: 'Go',
    attempts: [{ command: 'go', args: ['version'] }],
    hint: '到 go.dev 下载安装包，默认会配置好 PATH。',
  },
];

/**
 * 从命令输出里取版本号。
 *
 * 各家格式不同：python 写 stdout 的 `Python 3.12.1`，java 写 stderr 的
 * `openjdk version "21.0.1"`，node 是 `v24.22.1`，go 是 `go version go1.22.1 windows/amd64`。
 * 取不到时返回 null（调用方据此报「有输出但认不出版本」）。
 */
export function parseRuntimeVersion(id: RuntimeId, output: string): string | null {
  const text = output.trim();
  if (!text) return null;
  if (id === 'python') return /Python\s+([\w.]+)/i.exec(text)?.[1] ?? null;
  if (id === 'node') return /v?(\d+\.\d+\.\d+[\w.-]*)/.exec(text)?.[1] ?? null;
  if (id === 'java') {
    // 引号形式（9+）优先；1.8 这类老版本号没有引号。
    const quoted = /version\s+"([^"]+)"/i.exec(text)?.[1];
    if (quoted) return quoted;
    return /version\s+(\d[\w._-]*)/i.exec(text)?.[1] ?? null;
  }
  return /go(\d+\.\d+(?:\.\d+)?)/i.exec(text)?.[1] ?? null;
}

/**
 * 命令能跑、但其实是占位或被破坏的别名。
 *
 * Windows 上很常见：Python 安装被卸载后残留的执行别名、Microsoft Store 的占位程序，
 * 都会「成功执行」并吐一段提示而不是版本号。把它当成「已安装」会误导用户 ——
 * 真正跑脚本时才发现没有解释器。
 */
export function isBrokenAliasOutput(text: string): boolean {
  return /Microsoft Store|app execution alias|No Python at|was not found|无法找到|应用执行别名/i.test(
    text,
  );
}

/** 跑一条命令：成功返回合并后的输出，失败或超时返回 null。 */
function runVersion(spec: { command: string; args: string[] }): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        spec.command,
        spec.args,
        { timeout: PROBE_TIMEOUT_MS, windowsHide: true },
        (error, stdout, stderr) => {
          // java -version 把内容写 stderr 并以 0 退出；两路都要看。
          const text = `${stdout ?? ''}${stderr ?? ''}`.trim();
          resolve(error && !text ? null : text || null);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

async function probeOne(spec: RuntimeSpec): Promise<RuntimeStatus> {
  let sawAlias = false;
  for (const attempt of spec.attempts) {
    const output = await runVersion(attempt);
    if (output === null) continue;
    const version = parseRuntimeVersion(spec.id, output);
    if (version) return { id: spec.id, name: spec.name, found: true, version, hint: null };
    // 占位别名：当没装，继续试下一个命令名（python → python3）。
    if (isBrokenAliasOutput(output)) {
      sawAlias = true;
      continue;
    }
    // 跑得起来但认不出版本：算装了，版本留空，别谎报没装。
    return {
      id: spec.id,
      name: spec.name,
      found: true,
      version: null,
      hint: '命令有输出但认不出版本号，可能是别的同名程序占着这个名字。',
    };
  }
  if (sawAlias)
    return {
      id: spec.id,
      name: spec.name,
      found: false,
      version: null,
      // 说清真正的原因：用户照着装一遍也没用，得先关掉那个占位。
      hint: `系统里有个同名的占位程序（执行别名或残留 shim），它不是真正的解释器。先在「设置 › 应用 › 应用执行别名」里关掉它，再装一个真正的版本。`,
    };
  return { id: spec.id, name: spec.name, found: false, version: null, hint: spec.hint };
}

/** 探测全部运行时：并发跑，最慢的那条决定总耗时（约 4 秒上限）。 */
export async function probeRuntimes(): Promise<RuntimeStatus[]> {
  return Promise.all(SPECS.map(probeOne));
}

/** env:* IPC：主入口调用一次（模块顶层不注册 ipcMain）。 */
export function registerRuntimeIpc(): void {
  ipcMain.removeHandler('env:runtimes');
  ipcMain.handle('env:runtimes', (event) => {
    checkWorkspaceSender(event);
    return probeRuntimes();
  });
}
