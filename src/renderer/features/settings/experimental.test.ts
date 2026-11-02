// @vitest-environment jsdom
// 试验开关镜像：读失败不能被缓存成"全关"。
//
// 一次启动抖动（IPC 还没就绪）就把试验项整个变成关的、且不会自愈 ——
// 用户看不出开关是"关"还是"没读到"，只会觉得"开了没效果"。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExperimentState } from '../../../shared/api';

/** 模块级缓存（loading）跨用例不重置：用例各自拿一份全新的模块实例。 */
async function freshStore() {
  vi.resetModules();
  const module = await import('./experimental');
  return module.useExperimental;
}

const allOn: ExperimentState = {
  master: true,
  'usage-cost': true,
  'context-strategy': true,
  checkpoint: true,
  'git-sidebar': true,
  verifier: true,
};

function stubApi(getExperiments: () => Promise<ExperimentState>) {
  (window as unknown as { tiAgent: unknown }).tiAgent = {
    settings: { getExperiments },
  };
}

afterEach(() => {
  Reflect.deleteProperty(window, 'tiAgent');
});

describe('试验开关镜像', () => {
  it('读失败不当成全关缓存住：下次 load() 会重试', async () => {
    const useExperimental = await freshStore();
    let calls = 0;
    stubApi(async () => {
      calls += 1;
      if (calls === 1) throw new Error('IPC 还没就绪');
      return allOn;
    });

    await useExperimental.getState().load();
    expect(calls).toBe(1);
    // 没读到就是没读到：不是"全关"。
    expect(useExperimental.getState().state).toBeNull();

    await useExperimental.getState().load();
    expect(calls).toBe(2);
    expect(useExperimental.getState().state).toEqual(allOn);
  });

  it('读到过之后不再重复问主进程', async () => {
    const useExperimental = await freshStore();
    let calls = 0;
    stubApi(async () => {
      calls += 1;
      return allOn;
    });
    await useExperimental.getState().load();
    await useExperimental.getState().load();
    expect(calls).toBe(1);
  });
});
