// 数据集包：能读、格式错时说清是哪一条。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadEvalPack } from './pack';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tiAgent-eval-pack-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function write(name: string, content: string): string {
  const file = join(dir, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

const valid = {
  name: 'ruler-sample',
  source: 'https://github.com/NVIDIA/RULER',
  license: '见上游',
  scenarios: [
    {
      id: 'ruler-001',
      title: '在长文里找出答案',
      task: '在 docs/manual.md 里找出「重试间隔」是多少秒。',
      workspace: { 'docs/manual.md': '重试间隔是 30 秒。' },
      rubric: {
        id: 'ruler-001',
        title: '找到了答案',
        requirePlan: false,
        maxToolCalls: 8,
      },
    },
  ],
};

describe('数据集包', () => {
  it('读得出场景', () => {
    const pack = loadEvalPack(write('pack.json', JSON.stringify(valid)));
    expect(pack.name).toBe('ruler-sample');
    expect(pack.scenarios).toHaveLength(1);
    expect(pack.scenarios[0]?.workspace['docs/manual.md']).toContain('30 秒');
    expect(pack.scenarios[0]?.rubric.maxToolCalls).toBe(8);
    // 旧包没有档位这一项。
    expect(pack.scenarios[0]?.rubric.levels).toBeUndefined();
  });

  it('带档位的包读得出档位', () => {
    const scenario = valid.scenarios[0]!;
    const withLevels = {
      ...valid,
      scenarios: [
        {
          ...scenario,
          rubric: {
            ...scenario.rubric,
            levels: [
              { score: 0.5, description: '只找到了文件名', expectTools: ['grep'] },
              { score: 1, description: '给出了秒数', expectText: '30 秒' },
            ],
          },
        },
      ],
    };
    const pack = loadEvalPack(write('levels.json', JSON.stringify(withLevels)));
    expect(pack.scenarios[0]?.rubric.levels).toHaveLength(2);
    expect(pack.scenarios[0]?.rubric.levels?.[1]?.description).toBe('给出了秒数');
  });

  it('不是 JSON 就说清', () => {
    expect(() => loadEvalPack(write('bad.json', '{不是 json'))).toThrow(/不是合法 JSON/);
  });

  it('字段不对时指出是哪一条', () => {
    const broken = { ...valid, scenarios: [{ ...valid.scenarios[0], rubric: { id: 'x' } }] };
    expect(() => loadEvalPack(write('bad2.json', JSON.stringify(broken)))).toThrow(/格式不对/);
  });

  it('读不到文件就说清', () => {
    expect(() => loadEvalPack(join(dir, 'nope.json'))).toThrow(/读不了数据集包/);
  });
});
