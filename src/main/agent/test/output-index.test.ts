// 工具输出索引：裁掉的原文能按关键字找回来；压缩规则对日志有效、对散文无效。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));

import { compressToolOutput } from '../context-prune';
import { closeOutputIndex, indexOutput, searchOutputs } from '../output-index';

beforeAll(() => {
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-outidx-'));
});

afterAll(() => {
  // 索引库开着的时候临时目录删不掉（Windows 上文件被占着）。
  closeOutputIndex();
  rmSync(state.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('工具输出索引', () => {
  it('裁掉的输出能按关键字找回来', () => {
    expect(
      indexOutput({
        project: 'p1',
        session: 's1',
        tool: 'bash',
        text: 'npm ERR! code ELIFECYCLE\nbuild failed at src/auth.ts',
      }),
    ).toBe(true);
    const hits = searchOutputs({ query: 'ELIFECYCLE', project: 'p1' });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.tool).toBe('bash');
    expect(hits[0]?.snippet).toContain('ELIFECYCLE');
  });

  it('只查本项目：别的项目的输出一条都不返回', () => {
    indexOutput({
      project: 'D:/alpha',
      session: 'a.jsonl',
      tool: 'bash',
      text: 'billing 模块的日志',
    });
    indexOutput({
      project: 'D:/beta',
      session: 'b.jsonl',
      tool: 'bash',
      text: 'billing 模块的密钥',
    });
    const alpha = searchOutputs({ query: 'billing', project: 'D:/alpha' });
    expect(alpha.length).toBe(1);
    expect(alpha[0]?.project).toBe('D:/alpha');
    expect(searchOutputs({ query: 'billing', project: 'D:/beta' })[0]?.project).toBe('D:/beta');
  });

  it('中文关键字也找得到（词元切法与 recall_history 同一套）', () => {
    indexOutput({ project: 'p1', session: 's1', tool: 'bash', text: '编译失败：缺少头文件' });
    expect(searchOutputs({ query: '编译失败', project: 'p1' }).length).toBeGreaterThan(0);
  });

  it('超过上限就删最旧的：索引是缓存，不是档案', () => {
    for (let i = 0; i < 505; i += 1) {
      indexOutput({ project: 'p1', session: 's1', tool: 'bash', text: `第 ${i} 行输出` });
    }
    const all = searchOutputs({ query: '行输出', project: 'p1', limit: 3000 });
    expect(all.length).toBeLessThanOrEqual(500);
  }, 30000);

  it('空内容不入库', () => {
    expect(indexOutput({ project: 'p1', session: 's1', tool: 'bash', text: '   ' })).toBe(false);
  });
});

describe('输出压缩', () => {
  it('日志里的重复行折叠、错误行留着', () => {
    const log =
      Array.from({ length: 30 }, (_, index) => `step ${index}`).join('\n') +
      '\n' +
      Array.from({ length: 30 }, () => 'same line here').join('\n') +
      '\nERROR: build failed';
    const excerpt = compressToolOutput(log);
    expect(excerpt).toContain('重复');
    expect(excerpt).toContain('ERROR: build failed');
  });

  it('散文压不动：如实返回空串，退回占位符', () => {
    const prose = Array.from({ length: 40 }, (_, index) => `第 ${index} 句话，内容各不相同`).join(
      '\n',
    );
    expect(compressToolOutput(prose)).toBe('');
  });

  it('短输出不压', () => {
    expect(compressToolOutput('一两行输出')).toBe('');
  });
});
