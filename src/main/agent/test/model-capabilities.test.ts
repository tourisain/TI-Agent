import { beforeAll, describe, expect, it } from 'vitest';
import { effortFor, effortLevelsFor, loadModelCatalog, modelThinking } from '../model-capabilities';

beforeAll(async () => {
  await loadModelCatalog();
});

describe('模型目录给的思考档位', () => {
  it('DeepSeek V4 Pro 只有 high/max，V4.1 Flash 多一档 low', () => {
    expect(modelThinking('deepseek-v4-pro')?.levels).toEqual(['none', 'high', 'max']);
    expect(modelThinking('deepseek-flash')?.levels).toEqual(['none', 'low', 'high', 'max']);
  });

  it('智谱 GLM-5.2 支持 none/high/max，GLM-5.3 强制思考只有 low/high/max', () => {
    expect(modelThinking('glm-5.2')?.levels).toEqual(['none', 'high', 'max']);
    expect(modelThinking('glm-5.3')?.levels).toEqual(['low', 'high', 'max']);
  });

  it('不收 reasoning_effort 的模型（GLM-4.7）只有开与关两档', () => {
    expect(modelThinking('glm-4.7')?.levels).toEqual(['none', 'high']);
  });

  it('MiniMax 按目录/官方口径：M3 只开关，M2 不能关也没有档位，M3.1-Flash 与 M4 按目录档位', () => {
    expect(modelThinking('MiniMax-M3')?.levels).toEqual(['none', 'high']);
    expect(modelThinking('MiniMax-M2.7')?.levels).toEqual([]);
    expect(modelThinking('MiniMax-M3.1-Flash')?.levels).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    expect(modelThinking('MiniMax-M4')?.levels).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
  });

  it('目录里没有的模型没有档位', () => {
    expect(modelThinking('my-own-model')).toBeUndefined();
    expect(effortLevelsFor('my-own-model', null, ['low', 'high'])).toEqual(['low', 'high']);
    expect(effortLevelsFor('my-own-model', null, [])).toEqual([]);
  });
});

describe('生效档位', () => {
  it('目录里的模型默认给全量真实档位', () => {
    expect(effortLevelsFor('glm-5.2', 'zhipu-coding', [])).toEqual(['none', 'high', 'max']);
  });

  it('用户手勾的档位只在真实档位里做减法', () => {
    expect(effortLevelsFor('glm-5.2', 'zhipu-coding', ['high', 'max'])).toEqual(['high', 'max']);
    // 勾了模型不支持的档位：不认，按真实档位走。
    expect(effortLevelsFor('glm-5.2', 'zhipu-coding', ['low'])).toEqual(['none', 'high', 'max']);
  });

  it('默认档位必须落在生效档位里', () => {
    expect(effortFor(['high', 'max'], 'max')).toBe('max');
    expect(effortFor(['high', 'max'], 'low')).toBe('high');
    expect(effortFor([], 'high')).toBeUndefined();
    // 默认开着思考：'none'（关闭思考）不当默认档。
    expect(effortFor(['none', 'high', 'max'], undefined)).toBe('high');
  });
});
