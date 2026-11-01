/**
 * 环境探针：把「这个环境是什么样」一次说清楚。
 *
 * 沙箱管得住的是**写与执行**；读的面本来就应该放开 —— 模型看不到系统路径、
 * 装了什么字体、网络通不通，就只能靠猜，猜错的代价是改错文件或给出错的方案。
 *
 * 这里只报事实：不写任何文件、不改任何设置。版本号用固定参数的子进程查
 * （没有 shell 拼接），网络只做 DNS 解析与 TCP 连通性探测，不发送任何内容。
 */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { arch, cpus, freemem, platform, release, totalmem } from 'node:os';
import { delimiter, join } from 'node:path';
import { lookup } from 'node:dns/promises';
import { connect } from 'node:net';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

export type ProbeAspect = 'paths' | 'fonts' | 'network' | 'runtime' | 'all';

/** 常见可执行文件：模型要动手前先知道这台机器上有什么。 */
const COMMON_TOOLS = [
  'node',
  'npm',
  'pnpm',
  'git',
  'python',
  'python3',
  'bash',
  'pwsh',
  'curl',
  'rg',
];

/** 字体目录：Windows 与 macOS 的位置不一样。 */
function fontDirectories(): string[] {
  if (platform() === 'win32') {
    const windows = process.env.WINDIR ?? 'C:\\Windows';
    return [join(windows, 'Fonts')];
  }
  if (platform() === 'darwin') {
    return [
      '/System/Library/Fonts',
      '/Library/Fonts',
      join(process.env.HOME ?? '', 'Library/Fonts'),
    ];
  }
  return ['/usr/share/fonts', join(process.env.HOME ?? '', '.fonts')];
}

/** PATH 里的可执行文件：只扫目录，不起进程。 */
function pathFacts(): string[] {
  const entries = (process.env.PATH ?? '')
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const lines = [`PATH（${entries.length} 个目录）：`];
  for (const entry of entries) lines.push(`  ${entry}`);
  lines.push('常见命令的位置：');
  for (const name of COMMON_TOOLS) {
    const found = entries.map((dir) => join(dir, name)).find((candidate) => existsSync(candidate));
    lines.push(`  ${name}：${found ?? '没有'}`);
  }
  return lines;
}

function fontFacts(): string[] {
  const lines: string[] = [];
  for (const dir of fontDirectories()) {
    if (!existsSync(dir)) {
      lines.push(`${dir}：不存在`);
      continue;
    }
    let names: string[] = [];
    try {
      names = readdirSync(dir)
        .filter((name) => /\.(ttf|otf|ttc|dfont)$/i.test(name))
        .sort();
    } catch (error) {
      lines.push(`${dir}：读不了（${error instanceof Error ? error.message : String(error)}）`);
      continue;
    }
    lines.push(`${dir}：${names.length} 个字体文件`);
    // 只列前面几个：模型要的是「有没有这一类」，不是一份字体清单。
    lines.push(`  例：${names.slice(0, 12).join('、') || '（无）'}`);
  }
  return lines;
}

/** 跑一个固定命令取版本号：没有 shell 拼接，超时就当没有。 */
async function versionOf(command: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    try {
      execFile(command, args, { timeout: 5000, windowsHide: true }, (error, stdout) => {
        if (error) resolve('没装或跑不起来');
        else resolve(stdout.split('\n')[0]?.trim() || '有输出但取不到版本');
      });
    } catch {
      resolve('没装或跑不起来');
    }
  });
}

/** 连通性探测：只握手，不发内容。 */
async function tcpProbe(host: string, port: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const finish = (value: string) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(4000);
    socket.once('connect', () => finish(`TCP ${host}:${port} 通`));
    socket.once('timeout', () => finish(`TCP ${host}:${port} 超时`));
    socket.once('error', (error) => finish(`TCP ${host}:${port} 不通（${error.message}）`));
  });
}

async function networkFacts(host: string): Promise<string[]> {
  const lines: string[] = [];
  try {
    const address = await lookup(host);
    lines.push(`DNS ${host} → ${address.address}`);
  } catch (error) {
    lines.push(`DNS ${host} 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  lines.push(await tcpProbe(host, 443));
  return lines;
}

async function runtimeFacts(): Promise<string[]> {
  const lines = [
    `系统：${platform()} ${release()}（${arch()}）`,
    `CPU：${cpus()[0]?.model ?? '未知'}（${cpus().length} 核）`,
    `内存：${(totalmem() / 1024 ** 3).toFixed(1)} GB 总 / ${(freemem() / 1024 ** 3).toFixed(1)} GB 空闲`,
    `Node：${process.version}`,
    `Git：${await versionOf('git', ['--version'])}`,
  ];
  return lines;
}

/** 环境探针工具：只读，模型据此判断「这台机器上有什么」。 */
export function createEnvProbeTool(): ToolDefinition {
  return {
    name: 'env_probe',
    label: 'env_probe',
    description:
      '探查这台机器的环境（只读，不改任何东西）：系统与运行时版本、PATH 里有哪些命令、装了什么字体、' +
      '网络通不通。动手改东西之前先探一次：猜错环境比多探一次贵得多。',
    parameters: {
      type: 'object',
      properties: {
        aspect: {
          type: 'string',
          enum: ['paths', 'fonts', 'network', 'runtime', 'all'],
          description: '查哪一块（默认 all）',
        },
        host: {
          type: 'string',
          maxLength: 200,
          description: '要探测连通性的主机名（默认 example.com）',
        },
      },
      required: [],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { aspect?: string; host?: string }) => {
      const aspect = (params.aspect ?? 'all') as ProbeAspect;
      const host = (params.host ?? 'example.com').trim() || 'example.com';
      const lines: string[] = [];
      if (aspect === 'paths' || aspect === 'all') lines.push(...pathFacts(), '');
      if (aspect === 'fonts' || aspect === 'all') lines.push(...fontFacts(), '');
      if (aspect === 'network' || aspect === 'all') lines.push(...(await networkFacts(host)), '');
      if (aspect === 'runtime' || aspect === 'all') lines.push(...(await runtimeFacts()), '');
      return {
        content: [{ type: 'text' as const, text: lines.join('\n').trim() }],
        details: undefined,
      };
    },
  };
}
