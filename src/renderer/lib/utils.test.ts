import { describe, expect, it } from 'vitest';
import { formatBytes } from './utils';

describe('formatBytes', () => {
  it('按量级给出带单位的可读体积', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1500)).toBe('1.5 KB');
    expect(formatBytes(424_277_175)).toBe('405 MB');
    expect(formatBytes(2 ** 31)).toBe('2 GB');
  });

  it('非正数与无效值回退 null', () => {
    expect(formatBytes(0)).toBeNull();
    expect(formatBytes(-1)).toBeNull();
    expect(formatBytes(Number.NaN)).toBeNull();
  });
});
