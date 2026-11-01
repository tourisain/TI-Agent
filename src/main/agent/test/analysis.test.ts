// 代码分析的 worker 池：符号抽取与批量分析（worker 不可用时退回主进程，结果不能缺文件）。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyze } from '../analysis-worker';
import { analyzeFiles, closeAnalysisWorkers } from '../analysis';

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ti-analysis-'));
});

afterEach(() => {
  closeAnalysisWorkers();
  rmSync(dir, { recursive: true, force: true });
});

describe('analyze', () => {
  it('抽出符号与标识符', () => {
    const file = join(dir, 'a.ts');
    writeFileSync(file, 'export function parseUser(input: string) {\n  return input.trim();\n}\n');
    const result = analyze({ file: 'src/a.ts', path: file });
    expect(result.symbols).toContain('parseUser');
    expect(result.tokens).toContain('parseUser');
    // 纯小写英文词不算标识符。
    expect(result.tokens).not.toContain('input');
  });

  it('不认识的语言与读不到的文件都给空结果，不抛', () => {
    expect(analyze({ file: 'a.md', path: join(dir, 'a.md') })).toEqual({
      file: 'a.md',
      symbols: [],
      tokens: [],
    });
    expect(analyze({ file: 'missing.ts', path: join(dir, 'missing.ts') }).symbols).toEqual([]);
  });
});

describe('analyzeFiles', () => {
  it('每个输入文件都有一条结果', async () => {
    const names = ['a.ts', 'b.ts'];
    for (const name of names) writeFileSync(join(dir, name), 'export function f() {}\n');
    const results = await analyzeFiles(
      names.map((name) => ({ file: `src/${name}`, path: join(dir, name) })),
    );
    expect(results.map((result) => result.file)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(results[0]!.symbols).toContain('f');
  });

  it('空输入直接返回空', async () => {
    expect(await analyzeFiles([])).toEqual([]);
  });
});
