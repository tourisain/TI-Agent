// unified patch 生成：行号、hunk 划分，以及超时时如实降级（不给残缺结果）。
import { describe, expect, it } from 'vitest';
import { buildUnifiedPatch } from '../patch';

describe('buildUnifiedPatch', () => {
  it('单处改动：行号与 hunk 头正确', () => {
    const result = buildUnifiedPatch('一\n二\n三\n', '一\n二点五\n三\n', {
      oldName: 'a.txt',
      newName: 'b.txt',
    });
    expect(result.timedOut).toBe(false);
    expect(result.patch).toContain('--- a/a.txt');
    expect(result.patch).toContain('+++ b/b.txt');
    expect(result.patch).toContain('@@ -1,3 +1,3 @@');
    expect(result.patch).toContain('-二');
    expect(result.patch).toContain('+二点五');
  });

  it('相距很远的改动分成两个 hunk', () => {
    const oldText = Array.from({ length: 40 }, (_, index) => `行 ${index}`).join('\n');
    const newText = oldText.replace('行 2', '行 2 改').replace('行 30', '行 30 改');
    const result = buildUnifiedPatch(oldText, newText, { oldName: 'a.txt', newName: 'b.txt' });
    const headers = result.patch!.split('\n').filter((line) => line.startsWith('@@'));
    expect(headers).toHaveLength(2);
  });

  it('没有改动时不产出 patch', () => {
    const result = buildUnifiedPatch('一样\n', '一样\n', { oldName: 'a.txt', newName: 'b.txt' });
    expect(result.patch).toBeNull();
    expect(result.timedOut).toBe(false);
  });

  it('差异太大超时时如实标记，不给残缺结果', () => {
    // 每一行都不同：差异计算最费劲的形态。
    const oldText = Array.from({ length: 200000 }, (_, index) => `line ${index}`).join('\n');
    const newText = Array.from({ length: 200000 }, (_, index) => `LINE ${index}`).join('\n');
    const result = buildUnifiedPatch(oldText, newText, {
      oldName: 'a.txt',
      newName: 'b.txt',
      timeout: 50,
    });
    expect(result.timedOut).toBe(true);
    expect(result.patch).toBeNull();
  });
});
