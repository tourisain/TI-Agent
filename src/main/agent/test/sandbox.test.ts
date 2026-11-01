// 权限分级、超时熔断与审计：三层收敛的行为契约。
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-sandbox-'));
vi.mock('electron', () => ({ app: { getPath: () => root } }));

import { checkCommand, checkPath } from '../permissions';
import {
  DEFAULT_TIMEOUT_SECONDS,
  MAX_TIMEOUT_SECONDS,
  effectiveTimeout,
  sandboxBashOperations,
} from '../sandbox';
import { auditList, auditRollback, auditWrite, hashOf } from '../audit';

const cwd = join(root, 'project');
const roots = [cwd];

beforeEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(cwd, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('权限分级', () => {
  it('工作区档：项目目录内放行，外面拦下', () => {
    expect(checkPath('workspace', roots, join(cwd, 'src', 'a.ts')).allowed).toBe(true);
    const outside = checkPath('workspace', roots, join(root, 'other', 'a.ts'));
    expect(outside.allowed).toBe(false);
    expect(outside.reason).toContain('不在允许的目录内');
  });

  it('完全档：不拦路径', () => {
    expect(checkPath('full', roots, join(root, 'other', 'a.ts')).allowed).toBe(true);
  });

  it('只读档：写、删、装类命令拦下', () => {
    expect(checkCommand('read-only', roots, 'npm install left-pad').allowed).toBe(false);
    expect(checkCommand('read-only', roots, 'rm -rf build').allowed).toBe(false);
    expect(checkCommand('read-only', roots, 'git commit -m x').allowed).toBe(false);
    // shell 重定向也是写。
    expect(checkCommand('read-only', roots, 'echo hi > out.txt').allowed).toBe(false);
    expect(checkCommand('read-only', roots, 'echo hi >> out.txt').allowed).toBe(false);
    expect(checkCommand('read-only', roots, 'ls -la').allowed).toBe(true);
    expect(checkCommand('read-only', roots, 'rg -n TODO src').allowed).toBe(true);
    // fd 复制与比较运算不算写文件。
    expect(checkCommand('read-only', roots, 'cat a.txt 2>&1 | head').allowed).toBe(true);
  });

  it('只读档：项目目录内的写入也拦下，读放行', () => {
    expect(checkPath('read-only', roots, join(cwd, 'a.ts'), 'write').allowed).toBe(false);
    expect(checkPath('read-only', roots, join(cwd, 'a.ts'), 'read').allowed).toBe(true);
  });

  it('各档都拦破坏性命令', () => {
    for (const tier of ['read-only', 'workspace', 'full'] as const) {
      expect(checkCommand(tier, roots, 'rm -rf /').allowed).toBe(false);
      expect(checkCommand(tier, roots, 'mkfs.ext4 /dev/sda1').allowed).toBe(false);
    }
  });

  it('工作区档：命令写到允许目录之外也拦下', () => {
    const decision = checkCommand('workspace', roots, 'cp a.txt C:/Windows/evil.txt');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('允许目录之外');
  });

  it('工作区档：命令在项目目录内放行', () => {
    expect(checkCommand('workspace', roots, 'cp a.txt out/b.txt').allowed).toBe(true);
  });
});

describe('命令桥前缀', () => {
  it('判定与审计只看用户写的命令，token 不进日志', async () => {
    const prefix = "export TI_AGENT_COMMAND_TOKEN='secret-token'\n";
    const base = { exec: async () => ({ exitCode: 0 }) };
    const operations = sandboxBashOperations(base as never, {
      cwd,
      tier: 'read-only',
      sessionId: 's1',
      commandPrefix: prefix,
    });
    await expect(
      operations.exec(`${prefix}npm install left-pad`, cwd, { onData: () => {} }),
    ).rejects.toThrow('拦截');
    const event = auditList(10).find((item) => item.tool === 'bash');
    expect(event?.target).toBe('npm install left-pad');
    expect(event?.target).not.toContain('secret-token');
  });
});

describe('超时熔断', () => {
  it('没给超时用默认值，给了不能超过上限', () => {
    expect(effectiveTimeout(undefined)).toBe(DEFAULT_TIMEOUT_SECONDS);
    expect(effectiveTimeout(99999)).toBe(MAX_TIMEOUT_SECONDS);
    expect(effectiveTimeout(30)).toBe(30);
  });
});

describe('审计与回滚', () => {
  it('记下的执行可以读回来', () => {
    auditWrite({ sessionId: 's1', tool: 'bash', target: 'ls', allowed: true });
    const events = auditList(10);
    expect(events.some((event) => event.target === 'ls')).toBe(true);
  });

  it('被拦下的执行也留记录', () => {
    auditWrite({
      sessionId: 's1',
      tool: 'bash',
      target: 'rm -rf /',
      allowed: false,
      reason: '递归删除根目录或家目录',
    });
    const event = auditList(10).find((item) => item.target === 'rm -rf /');
    expect(event?.allowed).toBe(false);
  });

  it('改文件前的内容够小就记下来，回滚能写回去', () => {
    const file = join(cwd, 'a.txt');
    writeFileSync(file, 'old', 'utf8');
    auditWrite({
      sessionId: 's1',
      tool: 'write',
      target: file,
      path: file,
      allowed: true,
      before: 'old',
    });
    writeFileSync(file, 'new', 'utf8');
    const event = auditList(10).find((item) => item.path === file);
    const result = auditRollback(event!.id);
    expect(result.ok).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe('old');
  });

  it('文件此后又被改过就不回滚', () => {
    const file = join(cwd, 'b.txt');
    writeFileSync(file, 'old', 'utf8');
    const event = auditWrite({
      sessionId: 's1',
      tool: 'write',
      target: file,
      path: file,
      allowed: true,
      before: 'old',
      afterHash: hashOf('mid'),
    });
    writeFileSync(file, 'new', 'utf8');
    const result = auditRollback(event.id);
    expect(result.ok).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe('new');
  });

  it('没有原文的记录回滚不了', () => {
    const event = auditWrite({ sessionId: 's1', tool: 'bash', target: 'ls', allowed: true });
    expect(auditRollback(event.id).ok).toBe(false);
  });
});
