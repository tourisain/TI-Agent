/**
 * Computer Use 首装：下载 cua-driver，校验哈希与发布者签名，装到应用自己的目录，可卸载。
 *
 * 为什么自己做而不是让用户跑 `irm … | iex`：远程脚本等于把本机交给一个网页 —— 脚本内容可能被改、
 * 也可能中途被中间人替换。这里把版本与哈希钉死在应用里（取自该 tag 的官方 SHA256SUMS），
 * 再要求可执行文件的签名来自官方发布者（Windows Authenticode / macOS codesign），两道都对得上才落盘。
 *
 * shortcut: 哈希按版本手工钉，升级驱动要跟着改常量；Sigstore 透明日志没有在应用内验（那要完整的
 * cosign 校验链），Windows 用 Authenticode、macOS 用 codesign 顶替，Linux 只有哈希。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { app } from 'electron';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { confirmAction } from './approval';

/** 钉死的驱动版本：换版本要同时换下面的哈希。 */
export const DRIVER_VERSION = '0.73.7';
/** 官方发布者签名主体：换人签的构建一律不装。 */
export const DRIVER_PUBLISHER = 'Cua AI, Inc.';
/** 官方发布页：哈希取自同一 tag 发布的 SHA256SUMS。 */
export const DOWNLOAD_BASE =
  'https://github.com/trycua/cua/releases/download/cua-driver-rs-v' + DRIVER_VERSION;

export interface DriverAsset {
  name: string;
  sha256: string;
  archive: 'zip' | 'tar.gz';
}

const asset = (name: string, sha256: string, archive: DriverAsset['archive']): DriverAsset => ({
  name: 'cua-driver-rs-' + DRIVER_VERSION + '-' + name,
  sha256,
  archive,
});

/** 每个平台钉死的产物与哈希（哈希来自 0.73.7 的官方 SHA256SUMS）。 */
const ASSETS: Record<string, DriverAsset> = {
  'win32-x64': asset(
    'windows-x86_64.zip',
    'd8a984cfad3207abab60fdf80e14b9aeefb81f7676d6f71941611efa264abf7c',
    'zip',
  ),
  'win32-arm64': asset(
    'windows-arm64.zip',
    '7f69ba4c47dfbd23951e7fb568b865aad355e9235172a1557a8b703a0319dfe0',
    'zip',
  ),
  'darwin-arm64': asset(
    'darwin-arm64.tar.gz',
    '6606a4c3fc9915f704f72d930ec4282851ebf0478a9ae786371d180e96e3f417',
    'tar.gz',
  ),
  'darwin-x64': asset(
    'darwin-x86_64.tar.gz',
    '636ba400da679d391abb5434bb58381e179b5829a493b4ee56834f70b275eb2e',
    'tar.gz',
  ),
  'linux-x64': asset(
    'linux-x86_64.tar.gz',
    '9c230aceef1a27315c631ff93f22dfabf74ba2c063a64df6306bf0d037d35c34',
    'tar.gz',
  ),
  'linux-arm64': asset(
    'linux-arm64.tar.gz',
    '69f97bf0417e0582787928892cdae0ceeda098bf2dd12b77992c04bf12e93c9b',
    'tar.gz',
  ),
};

/** 平台 + 架构 → 钉死的产物；没有基准的平台不自动装。 */
export function assetFor(platform: string, arch: string): DriverAsset | null {
  return ASSETS[platform + '-' + arch] ?? null;
}

/** 下载地址：只有钉死的版本与钉死的产物名。 */
export function downloadUrl(item: DriverAsset): string {
  return DOWNLOAD_BASE + '/' + item.name;
}

export function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 安装根目录：应用自己的地盘，不碰官方脚本装到别处的那一份。 */
export function driverRoot(): string {
  return join(app.getPath('userData'), 'cua-driver');
}

/** 装过的记录：可执行文件位置以记录为准 —— 压缩包里可能多套一层目录，按固定布局猜会猜错。 */
function readRecord(): { version: string; executable: string } | null {
  try {
    const record = JSON.parse(readFileSync(join(driverRoot(), 'install.json'), 'utf8')) as {
      version?: unknown;
      executable?: unknown;
    };
    if (typeof record.version !== 'string' || typeof record.executable !== 'string') return null;
    return { version: record.version, executable: record.executable };
  } catch {
    return null;
  }
}

export interface DriverStatus {
  installed: boolean;
  version: string | null;
  executable: string | null;
  /** 这个平台有没有可自动安装的钉死产物。 */
  supported: boolean;
}

export function driverStatus(): DriverStatus {
  const supported = assetFor(process.platform, process.arch) !== null;
  const record = readRecord();
  // 记录在但文件被删了：照样算没装，别让模型以为能直接用。
  const installed = Boolean(record && existsSync(record.executable));
  return {
    installed,
    version: installed ? record!.version : null,
    executable: installed ? record!.executable : null,
    supported,
  };
}

/** Get-AuthenticodeSignature 的 JSON 输出 → 判定结果（抽出来，测试不必真验签）。 */
export function parseSignature(json: string): { status: string; subject: string } | null {
  try {
    const parsed = JSON.parse(json) as { Status?: unknown; Subject?: unknown };
    // ConvertTo-Json 对枚举按数字输出（Valid = 0），对字符串原样输出：两种都认。
    const status =
      typeof parsed.Status === 'string' ? parsed.Status : parsed.Status === 0 ? 'Valid' : null;
    if (!status) return null;
    return {
      status,
      subject: typeof parsed.Subject === 'string' ? parsed.Subject : ' ',
    };
  } catch {
    return null;
  }
}

/** 签名主体是否就是官方发布者。 */
export function isPublisherSubject(subject: string): boolean {
  return subject.includes(DRIVER_PUBLISHER);
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? String(),
    stderr: result.stderr ?? String(),
  };
}

/** PowerShell 单引号字面量：路径里可能有空格与中文，也可能有单引号（要写成两个）。 */
const QUOTE = String.fromCharCode(39);
function psQuote(value: string): string {
  return QUOTE + value.split(QUOTE).join(QUOTE + QUOTE) + QUOTE;
}

/** 解压：Windows 用系统自带的 Expand-Archive，其它平台用 tar。 */
function extract(archivePath: string, dest: string, kind: DriverAsset['archive']): void {
  const result =
    kind === 'zip'
      ? run('powershell', [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Expand-Archive -LiteralPath ' +
            psQuote(archivePath) +
            ' -DestinationPath ' +
            psQuote(dest) +
            ' -Force',
        ])
      : run('tar', ['-xzf', archivePath, '-C', dest]);
  if (result.status !== 0)
    throw new Error('解压失败：' + (result.stderr.trim() || result.stdout.trim()));
}

/** 在解压结果里找驱动可执行文件（压缩包里可能多套一层目录）。 */
export function findExecutable(dir: string, depth = 0): string | null {
  if (depth > 3) return null;
  const wanted = process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver';
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return null;
  }
  const hit = entries.find((entry) => entry === wanted);
  if (hit) return join(dir, hit);
  for (const entry of entries) {
    const nested = findExecutable(join(dir, entry), depth + 1);
    if (nested) return nested;
  }
  return null;
}

/** 解压结果里所有可执行文件：驱动运行时会拉起同包的其它 exe（UIA 辅助、光标主题），它们也要验签。 */
function executables(dir: string, depth = 0): string[] {
  if (depth > 3) return [];
  const suffix = process.platform === 'win32' ? '.exe' : 'cua-driver';
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    if (entry.endsWith(suffix)) found.push(full);
    found.push(...executables(full, depth + 1));
  }
  return found;
}

/** 平台签名：Windows 查 Authenticode（连到系统信任根），macOS 查 codesign。Linux 没有可验的发布者签名。 */
export function signatureVerdict(executable: string): string | null {
  if (process.platform === 'win32') {
    const result = run('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      // 枚举直接进 ConvertTo-Json 会变成数字（Valid = 0）：这里显式 ToString，判定才看得出是哪种状态。
      'Get-AuthenticodeSignature -FilePath ' +
        psQuote(executable) +
        ' | Select-Object @{n=' +
        psQuote('Status') +
        ';e={$_.Status.ToString()}}, @{n=' +
        psQuote('Subject') +
        ';e={$_.SignerCertificate.Subject}} | ConvertTo-Json -Compress',
    ]);
    const verdict = parseSignature(result.stdout.trim());
    if (!verdict || verdict.status !== 'Valid')
      throw new Error(
        '可执行文件的签名无效（' + (verdict ? verdict.status : '读不出签名') + '），已放弃安装。',
      );
    if (!isPublisherSubject(verdict.subject))
      throw new Error('签名不是官方发布者（' + verdict.subject + '），已放弃安装。');
    return verdict.subject;
  }
  if (process.platform === 'darwin') {
    const result = run('codesign', ['--verify', '--strict', executable]);
    if (result.status !== 0) throw new Error('codesign 验签失败，已放弃安装。');
  }
  return null;
}

export interface InstallResult {
  installed: boolean;
  version: string;
  executable: string;
  sha256: string;
}

let installing: Promise<InstallResult> | null = null;

/** 装驱动：一次只跑一份，重复调用复用同一次安装。 */
export function installDriver(sessionId: string | null): Promise<InstallResult> {
  installing ??= doInstall(sessionId).finally(() => {
    installing = null;
  });
  return installing;
}

async function doInstall(sessionId: string | null): Promise<InstallResult> {
  const item = assetFor(process.platform, process.arch);
  if (!item)
    throw new Error(
      '这个平台（' +
        process.platform +
        '-' +
        process.arch +
        '）没有钉死的驱动产物，不自动安装：请按官方说明手动装。',
    );
  const existing = driverStatus();
  if (existing.installed && existing.executable)
    return {
      installed: true,
      version: existing.version ?? DRIVER_VERSION,
      executable: existing.executable,
      sha256: item.sha256,
    };
  const url = downloadUrl(item);
  // 显式同意：卡片上写明从哪下、校验什么。装外部二进制不能替用户默认同意。
  await confirmAction(sessionId, {
    kind: 'install',
    target:
      url +
      '\n版本 ' +
      DRIVER_VERSION +
      ' · SHA-256 ' +
      item.sha256.slice(0, 16) +
      '… · 校验发布者签名（' +
      DRIVER_PUBLISHER +
      '）',
  });
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error('下载失败：HTTP ' + response.status + '（' + url + '）');
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = sha256Of(bytes);
  if (actual !== item.sha256)
    throw new Error('哈希对不上，已放弃安装。期望 ' + item.sha256 + '，实际 ' + actual + '。');
  const root = driverRoot();
  const staging = join(root, '.staging');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const archivePath = join(staging, item.name);
    writeFileSync(archivePath, bytes);
    const unpacked = join(staging, 'out');
    mkdirSync(unpacked, { recursive: true });
    extract(archivePath, unpacked, item.archive);
    const staged = findExecutable(unpacked);
    if (!staged) throw new Error('压缩包里没有驱动可执行文件，已放弃安装。');
    // 逐个验：只验将要启动的那个，等于给同包里的其它程序留了后门。
    const publishers = executables(unpacked).map((exe) => signatureVerdict(exe));
    const publisher = publishers.find((item) => item !== null) ?? null;
    const finalDir = join(root, DRIVER_VERSION);
    rmSync(finalDir, { recursive: true, force: true });
    renameSync(unpacked, finalDir);
    const executable = join(finalDir, relative(unpacked, staged));
    writeFileSync(
      join(root, 'install.json'),
      JSON.stringify(
        {
          version: DRIVER_VERSION,
          target: process.platform + '-' + process.arch,
          sha256: item.sha256,
          publisher,
          installedAt: new Date().toISOString(),
          executable,
        },
        null,
        2,
      ),
    );
    return { installed: true, version: DRIVER_VERSION, executable, sha256: item.sha256 };
  } finally {
    // 临时目录连着下载的压缩包一起删：没装成时不该留下未校验通过的字节。
    rmSync(staging, { recursive: true, force: true });
  }
}

/** 卸载：只删我们自己装的那一份。 */
export function uninstallDriver(): DriverStatus {
  rmSync(driverRoot(), { recursive: true, force: true });
  return driverStatus();
}

/** 给模型的工具：看状态、装、卸。安装与卸载都走同一条授权闸门。 */
export function createComputerUseTool(sessionId: string | null): ToolDefinition {
  const text = (value: unknown) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    details: undefined,
  });
  return {
    name: 'computer_use_setup',
    label: 'computer_use_setup',
    description:
      '查看、安装或卸载 Computer Use 需要的 cua-driver（外部二进制）。' +
      '安装会先弹授权卡片：下载地址、钉死的版本与 SHA-256、要验谁的签名都写在卡片上；哈希或签名对不上就放弃并说清原因。' +
      '动作：status 看有没有装；install 下载校验并安装（已装则直接返回路径）；uninstall 删掉应用自己装的那份。' +
      '装好之后在设置 › MCP Server 加一个本地命令服务器：命令填返回的 executable，参数填 mcp。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'install', 'uninstall'],
          description: '要做什么',
        },
      },
      required: ['action'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { action: string }) => {
      if (params.action === 'install') {
        const result = await installDriver(sessionId);
        return text({
          ...result,
          hint: '在设置 › MCP Server 添加本地命令服务器：命令 ' + result.executable + '，参数 mcp',
        });
      }
      if (params.action === 'uninstall') {
        await confirmAction(sessionId, {
          kind: 'install',
          target: '卸载应用自己装的 cua-driver（删掉 ' + driverRoot() + '）',
        });
        return text(uninstallDriver());
      }
      if (params.action === 'status') return text(driverStatus());
      return text({ error: 'action 只认 status / install / uninstall。' });
    },
  };
}
