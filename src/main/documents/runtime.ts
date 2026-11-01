import { app, net } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SkillDependency } from '../../shared/capabilities';
import requirements from './requirements.lock?raw';
import notices from './runtime-licenses.txt?raw';

export const DOCUMENT_SKILL = 'document-reading';
const VERSION = '1';
/**
 * 下载源按「大陆直连快 → 官方源兜底」排序，每个源都过同一个 SHA256 校验：
 * 镜像只加速，不作信任源（与 MinGit 同一条规矩）。
 *
 * 实测（2026-10，大陆网络）：npmmirror 与华为云拉 11MB 的 Python 各 1~2 秒，
 * python.org 直连要十几秒甚至超时；GitHub Releases 在大陆基本连不上，
 * uv 只有第三方代理能通。官方源一律放最后 —— 在境外网络里它才是最快的那个。
 */
const PYTHON_URLS = [
  'https://registry.npmmirror.com/-/binary/python/3.12.10/python-3.12.10-embed-amd64.zip',
  'https://mirrors.huaweicloud.com/python/3.12.10/python-3.12.10-embed-amd64.zip',
  'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip',
];
const PYTHON_SHA256 = '4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3';
const MAC_PYTHON_SHA256 = '2579c9ffcbb0a745f1de3d645612c7466269eb9a23316a54ece49d50c1c9122f';
// macOS 的 Python 只有 python-build-standalone 的 GitHub 发布物（没有官方镜像），
// 走第三方代理兜底，完整性同样靠 SHA256。
const MAC_PYTHON_URLS = [
  'https://gh-proxy.com/https://github.com/astral-sh/python-build-standalone/releases/download/20250529/cpython-3.12.10%2B20250529-aarch64-apple-darwin-install_only_stripped.tar.gz',
  'https://github.com/astral-sh/python-build-standalone/releases/download/20250529/cpython-3.12.10%2B20250529-aarch64-apple-darwin-install_only_stripped.tar.gz',
];

/**
 * uv 的来源。
 *
 * 首选是 Astral 官方发布的 PyPI wheel：国内 PyPI 镜像实测 23.7MB 只要 1 秒。
 * GitHub release 压缩包留作兜底 —— 走 GitHub 代理实测只有 60KB/s（23MB 要 6 分钟，
 * 还会中途断），但在境外网络里它才是最快的那个。
 *
 * 两者都是 0.11.1，完整性各自用**压缩包自身**的 SHA256 兜底（wheel 的哈希由 PyPI
 * 公布并写进 simple index）。wheel 里的可执行文件在 `uv-0.11.1.data/scripts/` 下，
 * 压缩包在根目录。
 */
interface UvSource {
  /** 同一份文件的多面镜像，按「大陆直连快 → 官方源」排序。 */
  urls: string[];
  /** 压缩包自身的 SHA256。 */
  sha256: string;
  /** 下载后保存的文件名（扩展名要跟格式对上）。 */
  archive: string;
  /** 解压后 uv 可执行文件相对解压根目录的位置。 */
  binary: string;
}

const WINDOWS_UV_SOURCES: UvSource[] = [
  {
    urls: [
      'https://pypi.tuna.tsinghua.edu.cn/packages/aa/87/8dadfe03944a4a493cd58b6f4f13e5181069a0048aeb2fae7da2c587a542/uv-0.11.1-py3-none-win_amd64.whl',
      'https://mirrors.aliyun.com/pypi/packages/aa/87/8dadfe03944a4a493cd58b6f4f13e5181069a0048aeb2fae7da2c587a542/uv-0.11.1-py3-none-win_amd64.whl',
      'https://mirrors.cloud.tencent.com/pypi/packages/aa/87/8dadfe03944a4a493cd58b6f4f13e5181069a0048aeb2fae7da2c587a542/uv-0.11.1-py3-none-win_amd64.whl',
      'https://files.pythonhosted.org/packages/aa/87/8dadfe03944a4a493cd58b6f4f13e5181069a0048aeb2fae7da2c587a542/uv-0.11.1-py3-none-win_amd64.whl',
    ],
    sha256: 'd6a1c4cdb1064e9ceaa59e89a7489dd196222a0b90cfb77ca37a909b5e024ea0',
    archive: 'uv.whl',
    binary: 'uv-0.11.1.data/scripts/uv.exe',
  },
  {
    urls: [
      'https://gh-proxy.com/https://github.com/astral-sh/uv/releases/download/0.11.1/uv-x86_64-pc-windows-msvc.zip',
      'https://github.com/astral-sh/uv/releases/download/0.11.1/uv-x86_64-pc-windows-msvc.zip',
    ],
    sha256: '6659250cebbd3bb6ee48bcb21a3f0c6656450d63fb97f0f069bcb532bdb688ed',
    archive: 'uv.zip',
    binary: 'uv.exe',
  },
];

const MAC_UV_SOURCES: UvSource[] = [
  {
    urls: [
      'https://pypi.tuna.tsinghua.edu.cn/packages/93/bd/1ac91bc704c22a427a44262f09e208ae897817a856d0e8dc0d60e4032e92/uv-0.11.1-py3-none-macosx_11_0_arm64.whl',
      'https://mirrors.aliyun.com/pypi/packages/93/bd/1ac91bc704c22a427a44262f09e208ae897817a856d0e8dc0d60e4032e92/uv-0.11.1-py3-none-macosx_11_0_arm64.whl',
      'https://mirrors.cloud.tencent.com/pypi/packages/93/bd/1ac91bc704c22a427a44262f09e208ae897817a856d0e8dc0d60e4032e92/uv-0.11.1-py3-none-macosx_11_0_arm64.whl',
      'https://files.pythonhosted.org/packages/93/bd/1ac91bc704c22a427a44262f09e208ae897817a856d0e8dc0d60e4032e92/uv-0.11.1-py3-none-macosx_11_0_arm64.whl',
    ],
    sha256: '1a7b74e5a15b9bc6e61ce807adeca5a2807f557d3f06a5586de1da309d844c1d',
    archive: 'uv.whl',
    binary: 'uv-0.11.1.data/scripts/uv',
  },
  {
    urls: [
      'https://gh-proxy.com/https://github.com/astral-sh/uv/releases/download/0.11.1/uv-aarch64-apple-darwin.tar.gz',
      'https://github.com/astral-sh/uv/releases/download/0.11.1/uv-aarch64-apple-darwin.tar.gz',
    ],
    sha256: 'f7815f739ed5d0e4202e6292acedb8659b9ae7de663d07188d8c6cbd7f96303f',
    archive: 'uv.tar.gz',
    binary: 'uv-aarch64-apple-darwin/uv',
  },
];

/**
 * pip 索引：国内镜像 300ms 内，pypi.org 要 3 秒以上（它每次都要拉整页索引）。
 * 锁文件里的 SHA256 与源无关，换源不换结果，所以哪个源快用哪个。
 */
const PIP_INDEXES = [
  'https://pypi.tuna.tsinghua.edu.cn/simple',
  'https://mirrors.aliyun.com/pypi/simple',
  'https://pypi.org/simple',
];

/** 每个源连接 15 秒无响应即换下一个；连上之后不再限时，完整下载只受用户取消控制。 */
const CONNECT_TIMEOUT_MS = 15_000;

export function documentRuntimeDirectory(): string {
  return join(app.getPath('userData'), 'components', DOCUMENT_SKILL, VERSION);
}

export function documentPython(root = documentRuntimeDirectory()): string {
  return process.platform === 'darwin'
    ? join(root, 'python', 'bin', 'python3')
    : join(root, 'python.exe');
}

/** 内置 Python 解释器是否就绪：解释器本体装好即可用，文档依赖是另一层。 */
export function pythonRuntimeReady(root = documentRuntimeDirectory()): boolean {
  if (!existsSync(documentPython(root))) return false;
  // 嵌入版缺了 ._pth 就找不到 site-packages：装到一半不算就绪。
  return process.platform === 'darwin' || existsSync(join(root, 'python312._pth'));
}

/** 解释器版本：装的就是这一个版本，界面直接写死，不额外跑一次 python -V。 */
export const PYTHON_VERSION = '3.12.10';

function sitePackages(root: string): string {
  return process.platform === 'darwin'
    ? join(root, 'python', 'lib', 'python3.12', 'site-packages')
    : join(root, 'Lib', 'site-packages');
}

let installation: Promise<void> | undefined;
let controller: AbortController | undefined;
let state: SkillDependency = { status: 'missing' };

export function documentDependency(): SkillDependency {
  if (installation) return { ...state };
  try {
    const root = documentRuntimeDirectory();
    if (
      readFileSync(join(root, 'ready'), 'utf8') === VERSION &&
      existsSync(documentPython()) &&
      existsSync(join(sitePackages(root), 'markitdown', '__init__.py'))
    )
      return { status: 'ready' };
  } catch {
    // Only an environment that completed validation is available to skills.
  }
  return state.status === 'error' ? { ...state } : { status: 'missing' };
}

export function assertDocumentDependency(): void {
  if (documentDependency().status !== 'ready')
    throw new Error('请先在设置 › Skills 安装文档读取组件');
}

function run(
  command: string,
  args: string[],
  signal?: AbortSignal,
  env = process.env,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      signal,
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let detail = '';
    child.stderr.on('data', (chunk) => {
      detail = (detail + String(chunk)).slice(-4000);
    });
    child.once('error', reject);
    child.once('close', (code) =>
      code === 0 ? resolve() : reject(new Error(detail.trim() || `组件命令退出（${code}）`)),
    );
  });
}

export async function verifyDocumentRuntime(
  root = documentRuntimeDirectory(),
  signal?: AbortSignal,
): Promise<void> {
  try {
    await run(
      documentPython(root),
      [
        '-I',
        '-c',
        "from importlib.metadata import version; from markitdown import MarkItDown; import pypdfium2,openpyxl,pptx,mammoth,pdfminer; assert version('markitdown') == '0.1.8'; MarkItDown(enable_plugins=False)",
      ],
      signal,
    );
  } catch (error) {
    if (root === documentRuntimeDirectory()) {
      await rm(join(root, 'ready'), { force: true });
      state = { status: 'error', error: '文档组件检查失败，请重新安装' };
    }
    throw error;
  }
}

async function download(
  urls: string[],
  path: string,
  hash: string,
  signal: AbortSignal,
): Promise<void> {
  const failures: string[] = [];
  for (const url of urls) {
    try {
      await downloadOnce(url, path, hash, signal);
      return;
    } catch (cause) {
      if (signal.aborted) throw new Error('已取消');
      failures.push(`${new URL(url).host}：${cause instanceof Error ? cause.message : cause}`);
      await rm(path, { force: true });
    }
  }
  throw new Error(`组件下载失败（${failures.join('；')}）`);
}

async function downloadOnce(
  url: string,
  path: string,
  hash: string,
  signal: AbortSignal,
): Promise<void> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error('连接超时')), CONNECT_TIMEOUT_MS);
  try {
    const response = await net.fetch(url, { signal: controller.signal });
    // 连上之后不再限时：慢速下载不该被当成「源不可用」而切走。
    clearTimeout(timeout);
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const total = Number(response.headers.get('content-length')) || undefined;
    const file = await open(path, 'wx');
    const digest = createHash('sha256');
    let received = 0;
    try {
      for await (const chunk of response.body) {
        await file.writeFile(chunk);
        digest.update(chunk);
        received += chunk.length;
        state = { status: 'installing', phase: '下载组件', received, total };
      }
    } finally {
      await file.close();
    }
    if (digest.digest('hex') !== hash) throw new Error('校验失败');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

async function extract(archive: string, target: string, signal: AbortSignal): Promise<void> {
  await mkdir(target, { recursive: true });
  await run(
    process.platform === 'darwin'
      ? '/usr/bin/tar'
      : join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'),
    ['-xf', archive, '-C', target],
    signal,
  );
}

export function cancelDocumentInstallation(): void {
  controller?.abort();
}

/** 取 uv 可执行文件：按来源逐个试，成功就复制成统一的文件名（Windows 是 uv.exe，macOS 是 uv）。 */
async function installUv(staging: string, mac: boolean, signal: AbortSignal): Promise<void> {
  const failures: string[] = [];
  for (const source of mac ? MAC_UV_SOURCES : WINDOWS_UV_SOURCES) {
    const archive = join(staging, source.archive);
    const extracted = join(staging, 'uv-src');
    try {
      await rm(archive, { force: true });
      await rm(extracted, { recursive: true, force: true });
      await download(source.urls, archive, source.sha256, signal);
      await extract(archive, extracted, signal);
      await mkdir(join(staging, 'installer'), { recursive: true });
      await copyFile(
        join(extracted, ...source.binary.split('/')),
        join(staging, 'installer', mac ? 'uv' : 'uv.exe'),
      );
      await rm(archive, { force: true });
      await rm(extracted, { recursive: true, force: true });
      return;
    } catch (cause) {
      if (signal.aborted) throw cause;
      failures.push(
        `${new URL(source.urls[0]!).host}：${cause instanceof Error ? cause.message : cause}`,
      );
      // 半截的压缩包与解出来的目录不能留在组件目录里（下一个来源用的是另一个文件名）。
      await rm(archive, { force: true });
      await rm(extracted, { recursive: true, force: true });
    }
  }
  throw new Error(`组件下载失败（${failures.join('；')}）`);
}

/** 装文档解析依赖：按 PIP_INDEXES 逐个索引试，第一个成功的算数（哈希校验保证结果一致）。 */
async function installPythonPackages(
  uv: string,
  staging: string,
  lock: string,
  signal: AbortSignal,
): Promise<void> {
  const failures: string[] = [];
  for (const index of PIP_INDEXES) {
    try {
      await run(
        uv,
        [
          '--no-config',
          'pip',
          'install',
          '--python',
          documentPython(staging),
          '--target',
          sitePackages(staging),
          '--only-binary',
          ':all:',
          '--no-deps',
          '--require-hashes',
          '--default-index',
          index,
          '--no-cache',
          '-r',
          lock,
        ],
        signal,
      );
      return;
    } catch (cause) {
      if (signal.aborted) throw cause;
      failures.push(`${new URL(index).host}：${cause instanceof Error ? cause.message : cause}`);
    }
  }
  throw new Error(`组件安装失败（${failures.join('；')}）`);
}

/**
 * 装内置 Python 解释器（组件目录里的那一份）：文档组件要用它，用户自己的脚本也要用它。
 * 已装好就直接返回，不重复下载。
 */
async function installInterpreter(root: string, mac: boolean, signal: AbortSignal): Promise<void> {
  const archive = join(root, mac ? 'python.tar.gz' : 'python.zip');
  await download(
    mac ? MAC_PYTHON_URLS : PYTHON_URLS,
    archive,
    mac ? MAC_PYTHON_SHA256 : PYTHON_SHA256,
    signal,
  );
  await extract(archive, root, signal);
  // 嵌入版默认只认自身目录：加上 site-packages，装的第三方包才进得来。
  if (!mac)
    await writeFile(
      join(root, 'python312._pth'),
      'python312.zip\n.\nLib/site-packages\nimport site\n',
    );
  await rm(archive, { force: true });
}

let runtimeInstallation: Promise<void> | undefined;

/**
 * 单独装解释器（11MB 左右）：设置里「Python 运行时」用，用户也能直接跑 python。
 * 文档组件安装时若解释器已在位，就不再下一份。
 */
export function installPythonRuntime(): Promise<void> {
  if (pythonRuntimeReady()) return Promise.resolve();
  // 组件正在装（里面也带解释器）：等它装完，别同时往同一个目录里下两份。
  if (installation) return installation.then(() => installPythonRuntime());
  runtimeInstallation ??= (async () => {
    const mac = process.platform === 'darwin' && process.arch === 'arm64';
    if (!mac && !(process.platform === 'win32' && process.arch === 'x64'))
      throw new Error('内置 Python 仅支持 Windows x64 和 Apple Silicon Mac');
    const root = documentRuntimeDirectory();
    await mkdir(root, { recursive: true });
    state = { status: 'installing', phase: '下载 Python 运行时' };
    await installInterpreter(root, mac, new AbortController().signal);
    state = { status: 'ready' };
  })().finally(() => {
    runtimeInstallation = undefined;
  });
  return runtimeInstallation;
}

export function installDocumentDependency(): Promise<void> {
  if (installation) return installation;
  // 解释器正在单独装：等它装完再装依赖，不重复下载也不互相踩目录。
  if (runtimeInstallation) return runtimeInstallation.then(() => installDocumentDependency());
  if (documentDependency().status === 'ready') return verifyDocumentRuntime();
  controller = new AbortController();
  const signal = controller.signal;
  state = { status: 'installing', phase: '准备组件' };
  const root = documentRuntimeDirectory();
  const staging = root;
  let completed = false;
  installation = (async () => {
    const mac = process.platform === 'darwin' && process.arch === 'arm64';
    if (!mac && !(process.platform === 'win32' && process.arch === 'x64'))
      throw new Error('文档组件仅支持 Windows x64 和 Apple Silicon Mac');
    // 解释器已经在了就不重下：用户可能刚装过「Python 运行时」。
    if (!pythonRuntimeReady(staging)) {
      await rm(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      await mkdir(staging, { recursive: true });
      await installInterpreter(staging, mac, signal);
    }
    await installUv(staging, mac, signal);
    const lock = join(staging, 'requirements.lock');
    await writeFile(lock, requirements);
    await writeFile(join(staging, 'THIRD-PARTY-NOTICES.txt'), notices);
    state = { status: 'installing', phase: '安装文档解析依赖' };
    await installPythonPackages(
      join(staging, 'installer', mac ? 'uv' : 'uv.exe'),
      staging,
      lock,
      signal,
    );
    state = { status: 'installing', phase: '检查组件' };
    await verifyDocumentRuntime(staging, signal);
    signal.throwIfAborted();
    await rm(join(staging, 'installer'), { recursive: true, force: true });
    // Publish readiness only after validation; Windows may keep imported DLLs locked briefly.
    signal.throwIfAborted();
    await writeFile(join(staging, 'ready'), VERSION);
    signal.throwIfAborted();
    completed = true;
    state = { status: 'ready' };
  })()
    .catch((error: unknown) => {
      state = signal.aborted
        ? { status: 'missing' }
        : { status: 'error', error: error instanceof Error ? error.message : '组件安装失败' };
      throw error;
    })
    .finally(async () => {
      // 装失败时只清场，不动已经装好的解释器：用户的 python 还能用。
      if (!completed && !pythonRuntimeReady(staging))
        await rm(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(
          () => {},
        );
      installation = undefined;
      controller = undefined;
    });
  return installation;
}
