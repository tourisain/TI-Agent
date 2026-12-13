// 权限判定：带空格的路径不能被误判越界，越界时要说清允许哪些目录。
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkCommand, checkCommandUrls, checkPath, selfStatePaths } from '../permissions';

const roots = ['D:\\work\\项目', 'D:\\work\\资料 库'];

describe('拒绝之后给得出下一步', () => {
  it('越界路径指向「放进允许目录 / 调档位」', () => {
    expect(checkPath('workspace', roots, 'C:\\secret\\a.md').hint).toContain('设置 › 执行权限');
  });

  it('只读档的写操作说明怎么调档位', () => {
    expect(checkPath('read-only', roots, 'D:\\work\\项目\\a.md', 'write').hint).toContain(
      '执行权限',
    );
    expect(checkCommand('read-only', roots, 'rm -rf build').hint).toContain('执行权限');
  });

  it('命令越界与破坏性命令各有各的下一步', () => {
    const outside = checkCommand('workspace', roots, 'type "C:\\Program Files\\app\\a.txt"');
    expect(outside.hint).toContain('完全');
    expect(checkCommand('workspace', roots, 'rm -rf /').hint).toContain('具体目录');
  });
});

describe('自身状态目录：写一律拒绝', () => {
  const configDir = selfStatePaths()[0]?.path;

  it.runIf(configDir)('不受限档也不许写自己的审计与 MCP 配置', () => {
    const audit = join(configDir!, 'audit', '2026-12-13.jsonl');
    const decision = checkPath('unrestricted', roots, audit, 'write');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('自己的状态目录');
    // 读仍然允许：排查问题要看审计与配置。
    expect(checkPath('unrestricted', roots, audit).allowed).toBe(true);
    expect(
      checkPath('unrestricted', roots, join(configDir!, 'mcp', 'config.json'), 'write').allowed,
    ).toBe(false);
  });

  it.runIf(configDir)('命令里的写动词同样被拒，读动词照旧放行', () => {
    const config = join(configDir!, 'mcp', 'config.json');
    expect(checkCommand('unrestricted', roots, `Remove-Item "${config}"`).allowed).toBe(false);
    expect(checkCommand('unrestricted', roots, `Get-Content "${config}"`).allowed).toBe(true);
  });
});

describe('路径归属', () => {
  it('工作区内的路径放行', () => {
    expect(checkPath('workspace', roots, 'D:\\work\\项目\\a.md').allowed).toBe(true);
  });

  it('工作区外的路径拦下，并说清允许哪些目录', () => {
    const decision = checkPath('workspace', roots, 'C:\\secret\\a.md');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('D:\\work\\项目');
    expect(decision.reason).toContain('D:\\work\\资料 库');
  });

  it('完全档不拦', () => {
    expect(checkPath('full', roots, 'C:\\secret\\a.md').allowed).toBe(true);
  });

  it('只读档不许写', () => {
    expect(checkPath('read-only', roots, 'D:\\work\\项目\\a.md', 'write').allowed).toBe(false);
  });

  it('不受限档：工作区外的路径也放行', () => {
    expect(checkPath('unrestricted', roots, 'C:\\secret\\a.md', 'write').allowed).toBe(true);
  });
});

describe('符号链接越界', () => {
  it('工作区里指向根外的链接判越界', () => {
    const base = mkdtempSync(join(tmpdir(), 'tiAgent-perm-'));
    const root = join(base, 'root');
    const outside = join(base, 'outside');
    mkdirSync(root);
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    const link = join(root, 'link');
    try {
      // Windows 的目录 junction 不需要管理员权限（pnpm 的 node_modules 就是这种链接）。
      symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      rmSync(base, { recursive: true, force: true });
      return; // 权限受限的环境建不出链接，跳过这条断言。
    }
    try {
      const decision = checkPath('workspace', [root], join(link, 'secret.txt'));
      expect(decision.allowed).toBe(false);
      expect(decision.reason).toContain('符号链接');
      expect(decision.reason).toContain('secret.txt');
      // 新文件还不存在：按父目录的真实路径判，同样越界。
      expect(checkPath('workspace', [root], join(link, 'new.txt')).allowed).toBe(false);
      // 根内的普通文件不受影响。
      writeFileSync(join(root, 'ok.txt'), 'ok');
      expect(checkPath('workspace', [root], join(root, 'ok.txt')).allowed).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('命令里的路径', () => {
  it('带空格的 Windows 路径在工作区内时放行（修前会被按空格切坏）', () => {
    const command = 'type "D:\\work\\项目\\我的 文件.txt"';
    expect(checkCommand('workspace', roots, command).allowed).toBe(true);
  });

  it('带空格的 POSIX 路径在工作区内时放行', () => {
    const command = "cat '/opt/my project/notes.md'";
    expect(checkCommand('workspace', ['/opt/my project'], command).allowed).toBe(true);
  });

  it('带空格的路径在工作区外时拦下，并指出具体路径与允许目录', () => {
    const decision = checkCommand('workspace', roots, 'type "C:\\Program Files\\app\\a.txt"');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('C:\\Program Files\\app\\a.txt');
    expect(decision.reason).toContain('D:\\work\\项目');
  });

  it('相对路径越界也拦：一个绝对路径都没有，按工作目录一归一就跑到外面', () => {
    const decision = checkCommand('workspace', roots, 'cat ..\\..\\Users\\x\\.ssh\\id_rsa');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('允许目录之外');
  });

  it('工作区内的相对路径照旧放行', () => {
    expect(checkCommand('workspace', roots, 'cat src\\index.ts').allowed).toBe(true);
    expect(checkCommand('workspace', roots, 'node --version').allowed).toBe(true);
  });

  it('只读档认识 PowerShell 的写删动词与不带空格的重定向', () => {
    expect(checkCommand('read-only', roots, 'Set-Content a.txt x').allowed).toBe(false);
    expect(checkCommand('read-only', roots, 'Remove-Item a.txt').allowed).toBe(false);
    expect(checkCommand('read-only', roots, 'New-Item -ItemType Directory dump').allowed).toBe(
      false,
    );
    // echo x>a 这种不带空格的写法以前漏掉了。
    expect(checkCommand('read-only', roots, 'echo x>a.txt').allowed).toBe(false);
    // 读操作照旧放行，别把只读档变成不能用。
    expect(checkCommand('read-only', roots, 'Get-Content a.txt').allowed).toBe(true);
  });

  it('环境变量赋值不算路径访问（export PATH=… 不该被拦）', () => {
    expect(checkCommand('workspace', roots, 'export PATH=/usr/local/bin:$PATH').allowed).toBe(true);
  });

  it('选项值里的绝对路径要判归属', () => {
    const decision = checkCommand('workspace', roots, 'curl --output=/etc/passwd https://x');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('/etc/passwd');
  });

  it('重定向目标要判归属', () => {
    const decision = checkCommand('workspace', roots, 'echo hi >/etc/passwd');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('/etc/passwd');
  });

  it('只读档拦写、删、装类命令', () => {
    expect(checkCommand('read-only', roots, 'rm -rf build').allowed).toBe(false);
    expect(checkCommand('read-only', roots, 'npm install left-pad').allowed).toBe(false);
  });

  it('各档都拦破坏性命令', () => {
    expect(checkCommand('workspace', roots, 'rm -rf /').allowed).toBe(false);
    expect(checkCommand('full', roots, 'rm -rf /').allowed).toBe(false);
  });

  it('不受限档：破坏性命令也放行', () => {
    expect(checkCommand('unrestricted', roots, 'rm -rf /').allowed).toBe(true);
  });

  it('完全档不查路径', () => {
    expect(checkCommand('full', roots, 'type "C:\\anywhere\\a.txt"').allowed).toBe(true);
  });
});

describe('命令里的地址', () => {
  it('云元数据与内网地址拦下', async () => {
    const metadata = await checkCommandUrls('workspace', 'curl http://169.254.169.254/latest/');
    expect(metadata.allowed).toBe(false);
    expect(metadata.reason).toContain('公网范围');
    expect((await checkCommandUrls('workspace', 'curl http://127.0.0.1:8080/')).allowed).toBe(
      false,
    );
    expect((await checkCommandUrls('workspace', 'curl http://10.0.0.5/admin')).allowed).toBe(false);
  });

  it('没有地址的命令放行', async () => {
    expect((await checkCommandUrls('workspace', 'npm test')).allowed).toBe(true);
  });

  it('完全档不查地址', async () => {
    expect((await checkCommandUrls('full', 'curl http://127.0.0.1:8080/')).allowed).toBe(true);
  });

  it('不受限档不查地址', async () => {
    expect((await checkCommandUrls('unrestricted', 'curl http://127.0.0.1:8080/')).allowed).toBe(
      true,
    );
  });
});

describe('永不触碰清单', () => {
  afterEach(() => vi.unstubAllEnvs());

  const localBase = () => {
    const base = mkdtempSync(join(tmpdir(), 'tiAgent-never-'));
    const local = join(base, 'Local');
    mkdirSync(local, { recursive: true });
    return { base, local };
  };

  it('完全档也不许读浏览器登录数据', () => {
    const { base, local } = localBase();
    vi.stubEnv('LOCALAPPDATA', local);
    const cookies = join(local, 'Google', 'Chrome', 'User Data', 'Default', 'Cookies');
    const decision = checkPath('full', ['D:\\work\\项目'], cookies);
    rmSync(base, { recursive: true, force: true });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('永不触碰');
  });

  it('工作区档：即使把家目录授权为根，也不许读', () => {
    const { base, local } = localBase();
    vi.stubEnv('LOCALAPPDATA', local);
    const cookies = join(local, 'Google', 'Chrome', 'User Data', 'Default', 'Cookies');
    const decision = checkPath('workspace', [base], cookies);
    rmSync(base, { recursive: true, force: true });
    expect(decision.allowed).toBe(false);
  });

  it('不受限档照旧放行', () => {
    const { base, local } = localBase();
    vi.stubEnv('LOCALAPPDATA', local);
    const cookies = join(local, 'Google', 'Chrome', 'User Data', 'Default', 'Cookies');
    const decision = checkPath('unrestricted', [], cookies);
    rmSync(base, { recursive: true, force: true });
    expect(decision.allowed).toBe(true);
  });

  it('完全档的命令里出现永不触碰的路径也拦下', () => {
    const base = mkdtempSync(join(tmpdir(), 'tiAgent-never-'));
    const roaming = join(base, 'Roaming');
    mkdirSync(roaming, { recursive: true });
    vi.stubEnv('APPDATA', roaming);
    const decision = checkCommand(
      'full',
      ['D:\\work\\项目'],
      `type "${join(roaming, 'ti-agent', 'llm-providers.bin')}"`,
    );
    rmSync(base, { recursive: true, force: true });
    expect(decision.allowed).toBe(false);
  });

  it('普通项目路径不受影响', () => {
    const { base, local } = localBase();
    vi.stubEnv('LOCALAPPDATA', local);
    const ok = join(base, '项目', 'src', 'a.ts');
    const decision = checkPath('full', [base], ok);
    rmSync(base, { recursive: true, force: true });
    expect(decision.allowed).toBe(true);
  });
});

describe('命令里不带协议的网络目标', () => {
  it('ping 云元数据地址拦下', async () => {
    expect((await checkCommandUrls('workspace', 'ping -n 2 169.254.169.254')).allowed).toBe(false);
  });

  it('curl 裸内网 IP 拦下', async () => {
    expect((await checkCommandUrls('workspace', 'curl 10.0.0.5/admin')).allowed).toBe(false);
  });

  it('ping 本机回环拦下', async () => {
    expect((await checkCommandUrls('workspace', 'ping localhost')).allowed).toBe(false);
  });

  it('公网域名放行', async () => {
    expect((await checkCommandUrls('workspace', 'nslookup example.com')).allowed).toBe(true);
  });

  it('版本号不是网络目标', async () => {
    expect((await checkCommandUrls('workspace', 'npm i some-pkg@1.2.3.4')).allowed).toBe(true);
  });

  it('没有网络命令时不查裸 IP', async () => {
    expect((await checkCommandUrls('workspace', 'echo 1.2.3.4')).allowed).toBe(true);
  });
});
