// 补丁式编辑：统一 diff 的解析、套用与工具本身的落盘流程。
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { applyUnifiedDiff, parseUnifiedDiff } from '../unified-diff';
import { createPatchTool } from '../patch-tool';

const FILE = [
  'export function add(a: number, b: number): number {',
  '  return a + b;',
  '}',
  '',
].join('\n');

describe('统一 diff 的解析', () => {
  it('取出每一段的起始行与旧行/新行', () => {
    const diff = [
      '--- a/src/calc.ts',
      '+++ b/src/calc.ts',
      '@@ -1,3 +1,3 @@',
      ' export function add(a: number, b: number): number {',
      '-  return a + b;',
      '+  return a + b + 0;',
      ' }',
      '',
    ].join('\n');
    const hunks = parseUnifiedDiff(diff);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]!.start).toBe(1);
    expect(hunks[0]!.before).toEqual([
      'export function add(a: number, b: number): number {',
      '  return a + b;',
      '}',
    ]);
    expect(hunks[0]!.after).toEqual([
      'export function add(a: number, b: number): number {',
      '  return a + b + 0;',
      '}',
    ]);
  });

  it('空行按空上下文行处理，\\ 标记跳过', () => {
    const diff = ['@@ -1,2 +1,3 @@', ' a', '', '+b', '\\ No newline at end of file'].join('\n');
    const hunks = parseUnifiedDiff(diff);
    expect(hunks[0]!.before).toEqual(['a', '']);
    expect(hunks[0]!.after).toEqual(['a', '', 'b']);
  });
});

describe('统一 diff 的套用', () => {
  it('按上下文把改动贴上去', () => {
    const hunks = parseUnifiedDiff(
      [
        '@@ -1,3 +1,3 @@',
        ' export function add(a: number, b: number): number {',
        '-  return a + b;',
        '+  return a + b + 0;',
        ' }',
      ].join('\n'),
    );
    const result = applyUnifiedDiff(FILE, hunks);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toBe(
      ['export function add(a: number, b: number): number {', '  return a + b + 0;', '}', ''].join(
        '\n',
      ),
    );
  });

  it('行号差几行也能贴上（模型算的行号常常偏一点）', () => {
    const hunks = parseUnifiedDiff(
      ['@@ -40,2 +40,2 @@', '-  return a + b;', '+  return a + b + 0;', ' }'].join('\n'),
    );
    const result = applyUnifiedDiff(FILE, hunks);
    expect(result.ok).toBe(true);
  });

  it('上下文对不上就报错，并指出位置', () => {
    const hunks = parseUnifiedDiff(
      ['@@ -1,2 +1,2 @@', '-  return a - b;', '+  return a + b;'].join('\n'),
    );
    const result = applyUnifiedDiff(FILE, hunks);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('第 1 行附近对不上');
  });

  it('Windows 的换行：比对时忽略，落盘时还原', () => {
    const crlf = FILE.replace(/\n/g, '\r\n');
    const hunks = parseUnifiedDiff(
      [
        '@@ -1,3 +1,3 @@',
        ' export function add(a: number, b: number): number {',
        '-  return a + b;',
        '+  return a + b + 0;',
        ' }',
      ].join('\n'),
    );
    const result = applyUnifiedDiff(crlf, hunks);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain('return a + b + 0;\r\n');
  });
});

describe('补丁工具', () => {
  it('读原文、套补丁、写回去', async () => {
    const writes: { path: string; content: string }[] = [];
    const tool = createPatchTool({
      cwd: '/work',
      read: async () => Buffer.from(FILE, 'utf8'),
      write: async (path, content) => {
        writes.push({ path, content });
      },
    });
    const result = await tool.execute(
      'call-1',
      {
        path: 'src/calc.ts',
        diff: [
          '--- a/src/calc.ts',
          '+++ b/src/calc.ts',
          '@@ -1,3 +1,3 @@',
          ' export function add(a: number, b: number): number {',
          '-  return a + b;',
          '+  return a + b + 0;',
          ' }',
        ].join('\n'),
      },
      undefined,
      undefined,
      {} as never,
    );
    expect((result.content[0] as { text: string }).text).toContain('src/calc.ts');
    expect(writes).toHaveLength(1);
    expect(writes[0]!.path).toBe(resolve('/work', 'src/calc.ts'));
    expect(writes[0]!.content).toContain('return a + b + 0;');
  });

  it('补丁里没有 @@ 段就说清格式', async () => {
    const tool = createPatchTool({
      cwd: '/work',
      read: async () => Buffer.from(FILE, 'utf8'),
      write: async () => {},
    });
    await expect(
      tool.execute(
        'call-2',
        { path: 'src/calc.ts', diff: '这不是补丁' },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/没有可用的 @@ 段/);
  });

  it('补丁贴不上时报错并说清怎么改', async () => {
    const tool = createPatchTool({
      cwd: '/work',
      read: async () => Buffer.from(FILE, 'utf8'),
      write: async () => {},
    });
    await expect(
      tool.execute(
        'call-3',
        {
          path: 'src/calc.ts',
          diff: ['@@ -1,2 +1,2 @@', '-  return a - b;', '+  return a + b;'].join('\n'),
        },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow(/补丁没贴上/);
  });
});
