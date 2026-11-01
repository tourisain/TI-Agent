// 语法预检：写文件前先看能不能解析。
//
// 只在可靠的检查器上拦写入：JSON（进程内解析）、JS（node --check，ESM/CJS 都准）、
// Python（组件里的 python）。TypeScript 与 JSX 没有可靠检查器，只报告不拦 ——
// 误拦一次合法写入比漏拦一次语法错误更糟。
import { describe, expect, it, vi } from 'vitest';

const root = 'C:/tmp';
vi.mock('electron', () => ({ app: { getPath: () => root } }));

import { checkSyntax, guardWrite } from '../syntax-check';

describe('语法预检', () => {
  it('JSON 坏了要报出来', async () => {
    const verdict = await checkSyntax('a.json', '{ "a": 1,, }');
    expect(verdict.reliable).toBe(true);
    expect(verdict.message).toBeTruthy();
  });

  it('JSON 对了不报', async () => {
    expect(await checkSyntax('a.json', '{"a":1}')).toEqual({ reliable: true });
  });

  it('JS 语法错要报出来', async () => {
    const verdict = await checkSyntax('a.js', 'function f( {\n');
    expect(verdict.reliable).toBe(true);
    expect(verdict.message).toBeTruthy();
  });

  it('JS 的 ESM 与 CJS 都算对', async () => {
    expect((await checkSyntax('a.mjs', 'import x from "y";\n')).reliable).toBe(true);
    expect((await checkSyntax('a.js', 'const x = require("y");\n')).reliable).toBe(true);
  });

  it('TypeScript 与 JSX 没有可靠检查器：不拦只报', async () => {
    const ts = await checkSyntax('a.ts', 'const x: number = 1;\n');
    expect(ts.reliable).toBe(false);
    const tsx = await checkSyntax('a.tsx', 'export const A = () => <div/>;\n');
    expect(tsx.reliable).toBe(false);
  });

  it('没有检查器的语言不算语法错', async () => {
    expect(await checkSyntax('a.go', 'package main\n')).toEqual({ reliable: false });
  });
});

describe('写入守卫', () => {
  it('语法有问题时把错误抛给调用方，并且不落盘（模型会立刻看到）', async () => {
    const written: string[] = [];
    const write = guardWrite(async (path, _content) => void written.push(path));
    await expect(write('a.json', '{ bad }')).rejects.toThrow(/语法/);
    // 写前拦下：坏文件不留在磁盘上。
    expect(written).toEqual([]);
  });

  it('语法没问题就安静放过', async () => {
    const write = guardWrite(async () => {});
    await expect(write('a.json', '{"a":1}')).resolves.toBeUndefined();
  });

  it('没有可靠检查器时安静放过', async () => {
    const write = guardWrite(async () => {});
    await expect(write('a.ts', 'const x: number = 1;\n')).resolves.toBeUndefined();
  });
});
