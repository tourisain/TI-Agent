// 试验功能开关：总开关是总闸——它关着时子项一律不可用，子项自己开着也不算数。
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let database: DatabaseSync;

vi.mock('../../database', () => ({ getDatabase: () => database }));

import { experimentEnabled, savedExperiments, setExperiment } from '../../settings/prefs';
import { EXPERIMENT_KEYS } from '../../../shared/settings';

/** 子项（不含总开关）：总开关关着时，这些一个都不该生效。 */
const SUB_KEYS = EXPERIMENT_KEYS.filter((key) => key !== 'master');

beforeEach(() => {
  database = new DatabaseSync(':memory:');
  database.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
});

describe('试验功能开关', () => {
  it('默认：上下文策略与执行-验证-迭代开着，其余关着', () => {
    expect(savedExperiments()).toEqual({
      master: true,
      'usage-cost': false,
      'context-strategy': true,
      checkpoint: false,
      'git-sidebar': false,
      verifier: true,
    });
    expect(experimentEnabled('context-strategy')).toBe(true);
    expect(experimentEnabled('verifier')).toBe(true);
    expect(experimentEnabled('usage-cost')).toBe(false);
    expect(experimentEnabled('checkpoint')).toBe(false);
    expect(experimentEnabled('git-sidebar')).toBe(false);
  });

  it('总开关关着时，子项自己开着也一律不可用', () => {
    setExperiment('master', false);
    for (const key of SUB_KEYS) setExperiment(key, true);
    expect(experimentEnabled('master')).toBe(false);
    for (const key of SUB_KEYS) expect(experimentEnabled(key)).toBe(false);
    // 子项的开关本身记着：总开关再打开，子项恢复可用。
    expect(savedExperiments()['usage-cost']).toBe(true);
  });

  it('总开关与子项都打开时子项才可用；总开关一关又立刻不可用', () => {
    setExperiment('master', true);
    for (const key of SUB_KEYS) {
      setExperiment(key, true);
      expect(experimentEnabled(key)).toBe(true);
    }
    setExperiment('master', false);
    for (const key of SUB_KEYS) expect(experimentEnabled(key)).toBe(false);
  });

  it('总开关开着但子项没开，子项仍不可用', () => {
    setExperiment('master', true);
    for (const key of SUB_KEYS) {
      setExperiment(key, false);
      expect(experimentEnabled(key)).toBe(false);
    }
  });

  it('值写坏的开关按默认值算', () => {
    database
      .prepare("INSERT INTO workspace_settings VALUES ('experimental-features', 'broken')")
      .run();
    database
      .prepare("INSERT INTO workspace_settings VALUES ('experimental-checkpoint', 'broken')")
      .run();
    // 总开关的默认值是开：写坏了按默认值走。
    expect(experimentEnabled('master')).toBe(true);
    // 检查点的默认值是关：写坏了按默认值走。
    expect(experimentEnabled('checkpoint')).toBe(false);
  });
});
