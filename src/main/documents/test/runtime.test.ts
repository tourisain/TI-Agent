import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  profile: '',
  fetch: vi.fn(),
  spawn: vi.fn(),
  digests: [] as string[],
}));
vi.mock('electron', () => ({ app: { getPath: () => mocks.profile }, net: { fetch: mocks.fetch } }));
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }));
vi.mock('node:crypto', () => ({
  createHash: () => ({ update() {}, digest: () => mocks.digests.shift() }),
}));

const platforms = [
  {
    platform: 'darwin',
    arch: 'arm64',
    python: ['python', 'bin', 'python3'],
    packages: ['python', 'lib', 'python3.12', 'site-packages'],
    // 依次是：Python 压缩包、uv 的 wheel、uv 的 GitHub 压缩包。
    hashes: [
      '2579c9ffcbb0a745f1de3d645612c7466269eb9a23316a54ece49d50c1c9122f',
      '1a7b74e5a15b9bc6e61ce807adeca5a2807f557d3f06a5586de1da309d844c1d',
      'f7815f739ed5d0e4202e6292acedb8659b9ae7de663d07188d8c6cbd7f96303f',
    ],
  },
  {
    platform: 'win32',
    arch: 'x64',
    python: ['python.exe'],
    packages: ['Lib', 'site-packages'],
    hashes: [
      '4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3',
      'd6a1c4cdb1064e9ceaa59e89a7489dd196222a0b90cfb77ca37a909b5e024ea0',
      '6659250cebbd3bb6ee48bcb21a3f0c6656450d63fb97f0f069bcb532bdb688ed',
    ],
  },
];
let runtime: typeof import('../runtime');
let root: string;
let failVerification = false;
let cancelInstall = false;

function fixture(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, 'fixture');
}

async function setup(platform = platforms[0]!) {
  vi.stubGlobal('process', { ...process, platform: platform.platform, arch: platform.arch });
  mocks.digests = [...platform.hashes];
  runtime = await import('../runtime');
  root = runtime.documentRuntimeDirectory();
  mocks.spawn.mockImplementation(
    (command: string, args: string[], options: { signal?: AbortSignal }) => {
      const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
      queueMicrotask(() => {
        if (args[0] === '-xf' && args[1]!.includes('python.')) fixture(runtime.documentPython());
        if (args[0] === '-xf' && args[1]!.includes('uv.')) {
          // wheel 里的可执行文件在 uv-0.11.1.data/scripts/ 下，GitHub 压缩包在根目录。
          const binary = platform.platform === 'darwin' ? 'uv' : 'uv.exe';
          fixture(join(args[3]!, 'uv-0.11.1.data', 'scripts', binary));
          fixture(join(args[3]!, binary));
        }
        if (args.includes('install')) {
          fixture(join(root, ...platform.packages, 'markitdown', '__init__.py'));
          if (cancelInstall) runtime.cancelDocumentInstallation();
        }
        if (options.signal?.aborted) {
          child.emit('error', new Error('aborted'));
        } else if (command === runtime.documentPython() && failVerification) {
          child.stderr.emit('data', 'broken native library');
          child.emit('close', 1);
        } else {
          if (
            command === runtime.documentPython() &&
            runtime.documentDependency().status === 'installing'
          )
            expect(existsSync(join(root, 'ready'))).toBe(false);
          child.emit('close', 0);
        }
      });
      return child;
    },
  );
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.profile = mkdtempSync(join(tmpdir(), 'ti-document-runtime-中文 '));
  mocks.fetch.mockImplementation(async () => new Response('archive fixture'));
  failVerification = false;
  cancelInstall = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(mocks.profile, { recursive: true, force: true });
});

it.each(platforms)(
  '$platform installs and verifies before publishing readiness',
  async (platform) => {
    await setup(platform);
    expect(runtime.documentDependency().status).toBe('missing');
    const first = runtime.installDocumentDependency();
    expect(runtime.installDocumentDependency()).toBe(first);
    await first;
    expect(runtime.documentPython()).toBe(join(root, ...platform.python));
    expect(runtime.documentDependency()).toEqual({ status: 'ready' });
    expect(readFileSync(join(root, 'ready'), 'utf8')).toBe('1');
    expect(readFileSync(join(root, 'THIRD-PARTY-NOTICES.txt'), 'utf8')).toContain('MarkItDown');
    const install = mocks.spawn.mock.calls.find(([, args]) => args.includes('install'))!;
    expect(install[1]).toEqual(
      expect.arrayContaining([
        '--python',
        runtime.documentPython(),
        '--target',
        join(root, ...platform.packages),
        '--require-hashes',
        '--only-binary',
        ':all:',
        '--no-deps',
        '--no-config',
      ]),
    );
    expect(mocks.fetch.mock.calls.map(([url]) => url)).toEqual(
      platform.platform === 'darwin'
        ? [
            expect.stringContaining('aarch64-apple-darwin-install_only_stripped.tar.gz'),
            expect.stringContaining('uv-0.11.1-py3-none-macosx_11_0_arm64.whl'),
          ]
        : [
            expect.stringContaining('embed-amd64.zip'),
            expect.stringContaining('uv-0.11.1-py3-none-win_amd64.whl'),
          ],
    );
    if (platform.platform === 'darwin') {
      expect(mocks.spawn.mock.calls[0]![0]).toBe('/usr/bin/tar');
      expect(install[0]).toBe(join(root, 'installer', 'uv'));
      expect(existsSync(join(root, 'python312._pth'))).toBe(false);
    } else {
      expect(mocks.spawn.mock.calls[0]![0]).toMatch(/System32[/\\]tar\.exe$/);
      expect(install[0]).toBe(join(root, 'installer', 'uv.exe'));
      expect(readFileSync(join(root, 'python312._pth'), 'utf8')).toContain('Lib/site-packages');
    }
    for (const name of [
      'installer',
      'uv-src',
      'python.zip',
      'uv.whl',
      'uv.zip',
      'python.tar.gz',
      'uv.tar.gz',
    ])
      expect(existsSync(join(root, name))).toBe(false);
    await runtime.installDocumentDependency();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  },
);

it('rejects a marker with missing interpreter or packages', async () => {
  await setup();
  fixture(join(root, 'ready'));
  writeFileSync(join(root, 'ready'), '1');
  expect(runtime.documentDependency().status).toBe('missing');
  fixture(runtime.documentPython());
  expect(runtime.documentDependency().status).toBe('missing');
});

it.each([0, 1])(
  'rejects archive %i checksum failure, cleans partial files and allows retry',
  async (index) => {
    await setup();
    mocks.digests[index] = 'wrong hash';
    await expect(runtime.installDocumentDependency()).rejects.toThrow('校验失败');
    // 解释器已经就位就留着（用户的 python 还能用），组件不算装好。
    expect(runtime.documentDependency().status).toBe('error');
    expect(existsSync(join(root, 'ready'))).toBe(false);
    mocks.digests = [...platforms[0]!.hashes];
    await runtime.installDocumentDependency();
    expect(runtime.documentDependency().status).toBe('ready');
  },
);

it('cancels the package process and removes partial installation before retry', async () => {
  await setup();
  cancelInstall = true;
  await expect(runtime.installDocumentDependency()).rejects.toThrow('aborted');
  // 解释器已经装好就留着（用户的 python 还能用），但组件不算装好。
  expect(runtime.pythonRuntimeReady()).toBe(true);
  expect(existsSync(join(root, 'ready'))).toBe(false);
  expect(runtime.documentDependency().status).toBe('missing');
  cancelInstall = false;
  mocks.digests = [...platforms[0]!.hashes];
  await runtime.installDocumentDependency();
  expect(runtime.documentDependency().status).toBe('ready');
});

it('单独装 Python 运行时只下解释器，文档组件随后复用不再重下', async () => {
  await setup();
  await runtime.installPythonRuntime();
  expect(runtime.pythonRuntimeReady()).toBe(true);
  expect(existsSync(join(root, 'markitdown'))).toBe(false);
  await runtime.installDocumentDependency();
  expect(runtime.documentDependency().status).toBe('ready');
  // 解释器只下载过一次：组件安装时看到它在位就跳过。
  const pythonDownloads = mocks.fetch.mock.calls.filter(([url]) => String(url).includes('python'));
  expect(pythonDownloads).toHaveLength(1);
});

it('把内置 Python 放进 PATH，并给出绝对路径', async () => {
  await setup();
  const { applyPythonEnvironment } = await import('../../python');
  const path = process.env.PATH;
  const marker = process.env.TI_AGENT_PYTHON;
  try {
    // 自己给一条干净的 PATH：本机的 PATH 是 Windows 分隔符，与这里桩掉的平台不一致。
    process.env.PATH = '/usr/bin';
    expect(applyPythonEnvironment()).toBeNull();
    await runtime.installPythonRuntime();
    const python = applyPythonEnvironment() ?? '';
    expect(python).toBe(runtime.documentPython());
    expect(process.env.TI_AGENT_PYTHON).toBe(python);
    // 解释器目录排在 PATH 最前：分开比较会踩到 Windows 盘符里的冒号。
    expect(process.env.PATH?.startsWith(dirname(python))).toBe(true);
  } finally {
    process.env.PATH = path;
    if (marker === undefined) delete process.env.TI_AGENT_PYTHON;
    else process.env.TI_AGENT_PYTHON = marker;
  }
});

it('cleans up a failed initial self-test and invalidates an installed broken runtime', async () => {
  await setup();
  failVerification = true;
  await expect(runtime.installDocumentDependency()).rejects.toThrow('broken native library');
  // 解释器留着但组件没就绪：重装会接着它装，不用重下解释器。
  expect(runtime.pythonRuntimeReady()).toBe(true);
  expect(existsSync(join(root, 'ready'))).toBe(false);
  failVerification = false;
  mocks.digests = [...platforms[0]!.hashes];
  await runtime.installDocumentDependency();
  failVerification = true;
  await expect(runtime.verifyDocumentRuntime()).rejects.toThrow('broken native library');
  expect(existsSync(join(root, 'ready'))).toBe(false);
  expect(runtime.documentDependency()).toEqual({
    status: 'error',
    error: '文档组件检查失败，请重新安装',
  });
});

it.each([
  { platform: 'darwin', arch: 'x64' },
  { platform: 'linux', arch: 'arm64' },
])('rejects unsupported $platform/$arch without downloading', async (platform) => {
  await setup({ ...platforms[0]!, ...platform });
  await expect(runtime.installDocumentDependency()).rejects.toThrow('Apple Silicon Mac');
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(existsSync(root)).toBe(false);
});

it('falls back to the next mirror when the first source cannot be reached', async () => {
  await setup(platforms[1]!);
  let calls = 0;
  mocks.fetch.mockImplementation(async () => {
    calls += 1;
    if (calls === 1) throw new Error('connect ETIMEDOUT');
    return new Response('archive fixture');
  });
  await runtime.installDocumentDependency();
  expect(runtime.documentDependency().status).toBe('ready');
  // 第一个源失败后要换下一个源，而不是整段安装失败。
  expect(mocks.fetch.mock.calls.length).toBeGreaterThan(2);
  const urls = mocks.fetch.mock.calls.map(([url]) => url as string);
  expect(new Set(urls).size).toBe(urls.length);
  // 半截文件不能留在原地，否则下一个源会因为文件已存在而失败。
  expect(existsSync(join(root, 'python.zip'))).toBe(false);
});

it('uv 的 wheel 源不可用时改用 GitHub 压缩包，且不留半截文件', async () => {
  await setup(platforms[1]!);
  // wheel 的四个镜像全部不可达；Python 与压缩包照常。
  mocks.fetch.mockImplementation(async (url: string) => {
    if (url.includes('py3-none-win_amd64.whl')) throw new Error('connect ETIMEDOUT');
    return new Response('archive fixture');
  });
  // 校验值按实际取用的压缩包顺序给：Python、GitHub 压缩包（wheel 没走到校验）。
  mocks.digests = [platforms[1]!.hashes[0]!, platforms[1]!.hashes[2]!];
  await runtime.installDocumentDependency();
  expect(runtime.documentDependency().status).toBe('ready');
  const urls = mocks.fetch.mock.calls.map(([url]) => url as string);
  expect(urls.some((url) => url.includes('uv-x86_64-pc-windows-msvc.zip'))).toBe(true);
  // 下了一半的 wheel 与解出来的目录都不能留在组件目录里。
  expect(existsSync(join(root, 'uv.whl'))).toBe(false);
  expect(existsSync(join(root, 'uv-src'))).toBe(false);
});
