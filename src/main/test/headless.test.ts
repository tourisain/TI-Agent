// 无头模式：命令行参数怎么解析（指令从参数或标准输入来）。
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('./agent/environment', () => ({ agentEnvironment: () => ({}) }));
vi.mock('./agent/pi', () => ({ openPiSession: async () => ({}) }));
vi.mock('./agent/providers', () => ({ usableLlmProviders: () => [] }));

import { headlessArgsFrom, parseHeadlessArgs } from '../headless';

describe('无头模式的命令行参数', () => {
  it('指令就是位置参数', () => {
    const parsed = parseHeadlessArgs(['--headless', '修好这个 bug']);
    expect(parsed.text).toBe('修好这个 bug');
  });

  it('多个位置参数拼成一句', () => {
    const parsed = parseHeadlessArgs(['先读', 'README', '再总结']);
    expect(parsed.text).toBe('先读 README 再总结');
  });

  it('认得工作目录、模型与超时', () => {
    const parsed = parseHeadlessArgs([
      '--cwd',
      'D:\\work\\repo',
      '--model',
      'gpt-5',
      '--timeout',
      '60',
      '干活',
    ]);
    expect(parsed.cwd).toContain('work');
    expect(parsed.model).toBe('gpt-5');
    expect(parsed.timeoutMs).toBe(60_000);
    expect(parsed.text).toBe('干活');
  });

  it('等号形式的模型配置也认（空格形式会被 Chromium 当成要打开的网页，启动阶段就退出）', () => {
    const parsed = parseHeadlessArgs([
      '--base-url=http://127.0.0.1:9/v1',
      '--api-key=test-only',
      '--model=fake',
      '--timeout=30',
      '干活',
    ]);
    expect(parsed.baseUrl).toBe('http://127.0.0.1:9/v1');
    expect(parsed.apiKey).toBe('test-only');
    expect(parsed.model).toBe('fake');
    expect(parsed.timeoutMs).toBe(30_000);
    expect(parsed.text).toBe('干活');
  });

  it('别人的参数不认，也不报错', () => {
    const parsed = parseHeadlessArgs(['--agent-env', 'FOO=bar', '--json', '干活']);
    expect(parsed.json).toBe(true);
    expect(parsed.text).toBe('干活');
  });

  it('超时不是正数就用默认', () => {
    const parsed = parseHeadlessArgs(['--timeout', 'abc', '干活']);
    expect(parsed.timeoutMs).toBe(30 * 60 * 1000);
  });

  it('参数只取 --headless 之后的（开发态 argv[1] 是入口脚本路径）', () => {
    const argv = ['/path/to/electron', '/path/to/out/main/index.cjs', '--headless', '干活'];
    expect(headlessArgsFrom(argv)).toEqual(['干活']);
  });

  it('没有 --headless 就没有参数', () => {
    expect(headlessArgsFrom(['/path/to/electron', 'app.cjs'])).toEqual([]);
  });
});
