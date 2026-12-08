// `/` 候选缓存：同一会话 30 秒内复用、并发请求合成一次、空结果不缓存。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSessionCommands } from '../extension-session';

const calls: string[] = [];

function install(list: (id: string) => Promise<unknown>) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      tiAgent: {
        chat: {
          listSessionCommands: vi.fn(async (id: string) => {
            calls.push(id);
            return list(id);
          }),
        },
      },
    },
  });
}

describe('loadSessionCommands', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('同一会话复用缓存，换会话才重新问', async () => {
    install(async (id) => [{ name: id + '-cmd' }]);
    expect(await loadSessionCommands('a')).toEqual([{ name: 'a-cmd' }]);
    expect(await loadSessionCommands('a')).toEqual([{ name: 'a-cmd' }]);
    expect(calls).toEqual(['a']);
    await loadSessionCommands('b');
    expect(calls).toEqual(['a', 'b']);
  });

  it('并发打开只发一次请求', async () => {
    install(async () => [{ name: 'x' }]);
    const [one, two] = await Promise.all([loadSessionCommands('c'), loadSessionCommands('c')]);
    expect(one).toEqual([{ name: 'x' }]);
    expect(two).toEqual([{ name: 'x' }]);
    expect(calls).toEqual(['c']);
  });

  it('空列表不缓存，下次打开重新问一次', async () => {
    install(async () => []);
    await loadSessionCommands('d');
    await loadSessionCommands('d');
    expect(calls).toEqual(['d', 'd']);
  });

  it('请求失败按空列表处理且不缓存', async () => {
    install(async () => Promise.reject(new Error('boom')));
    expect(await loadSessionCommands('e')).toEqual([]);
    expect(await loadSessionCommands('e')).toEqual([]);
    expect(calls).toEqual(['e', 'e']);
  });
});
