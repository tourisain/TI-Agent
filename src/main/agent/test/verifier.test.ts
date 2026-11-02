// 验证器：认项目的验证命令、并行跑一遍、只把像错误的那几行喂回模型。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 验证器现在会写执行审计（audit.ts 读 app.getPath）。
vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }));

import {
  detectVerifyCommand,
  detectVerifyCommands,
  needsVerification,
  runVerifier,
  summarizeFailure,
} from '../verifier';

let cwd = '';

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'ti-verifier-'));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('验证器', () => {
  it('只读的一轮不验；动过工作区的要验', () => {
    expect(needsVerification([])).toBe(false);
    expect(needsVerification(['read', 'grep', 'find', 'ls', 'search_code'])).toBe(false);
    expect(needsVerification(['write'])).toBe(true);
    expect(needsVerification(['bash'])).toBe(true);
    // 不认识的名字一律当"可能改过"：宁可多验一轮，也不能漏掉一次真的改动。
    expect(needsVerification(['mcp_some_server_write'])).toBe(true);
    expect(needsVerification(['read', 'mcp_some_server_write'])).toBe(true);
  });

  it('Node 项目认 package.json 的 test 脚本（按包管理器选命令）', () => {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
    writeFileSync(join(cwd, 'pnpm-lock.yaml'), '');
    expect(detectVerifyCommand(cwd)).toBe('pnpm test');
  });

  it('没有 test 时认 typecheck', () => {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc' } }));
    expect(detectVerifyCommand(cwd)).toBe('npm run typecheck');
  });

  it('测试与类型检查都认：两条并行跑，总耗时不是加起来', () => {
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ scripts: { test: 'vitest run', typecheck: 'tsc' } }),
    );
    expect(detectVerifyCommands(cwd)).toEqual(['npm test', 'npm run typecheck']);
  });

  it('认不出验证器就不做这个回路', () => {
    expect(detectVerifyCommand(cwd)).toBeNull();
  });

  it('跑一次验证：通过与失败都说得清', async () => {
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }),
    );
    const passed = await runVerifier(cwd, 30_000);
    expect(passed?.passed).toBe(true);
    expect(passed?.steps[0]?.command).toContain('test');

    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ scripts: { test: 'node -e "console.error(\'炸了\'); process.exit(3)"' } }),
    );
    const failed = await runVerifier(cwd, 30_000);
    expect(failed?.passed).toBe(false);
    expect(failed?.steps[0]?.code).toBe(3);
    expect(failed?.steps[0]?.output).toContain('炸了');
    // 喂回模型的摘要里要说得清是哪条命令、退出码多少。
    expect(failed?.summary).toContain('test');
    expect(failed?.summary).toContain('3');
  });

  it('失败摘要只留像错误的那几行，不把整份日志搬进上下文', () => {
    const summary = summarizeFailure(
      ['普通输出', '普通输出', 'error TS2322: 类型不匹配', '普通输出', '普通输出'].join('\n'),
    );
    expect(summary).toContain('error TS2322');
    expect(summary.split('\n').length).toBeLessThan(10);
  });

  it('没有验证命令时返回 null', async () => {
    expect(await runVerifier(cwd)).toBeNull();
  });

  it('只读档不做这个回路：测试会写缓存与覆盖率', async () => {
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }),
    );
    expect(await runVerifier(cwd, 30_000, { tier: 'read-only' })).toBeNull();
  });

  it('lint 单独跑一遍、非阻塞：跑过了才算真，但不让模型为它反复改', async () => {
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({
        scripts: { test: 'node -e "process.exit(0)"', lint: 'node -e "process.exit(1)"' },
      }),
    );
    const result = await runVerifier(cwd, 30_000);
    expect(result?.steps.map((step) => step.command)).toContain('npm run lint');
    // lint 失败了，但它是非阻塞的：整体仍算过（摘要里也不出现它）。
    expect(result?.passed).toBe(true);
    expect(result?.summary).toBe('');
  });
});
