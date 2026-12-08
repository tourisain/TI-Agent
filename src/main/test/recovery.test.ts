// 启动自救的判定：只有「数据真的坏了」才引导重置，版本过高与普通报错都不该触发。
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => 'C:/tmp/ti-agent', relaunch: () => {}, exit: () => {} },
  dialog: { showMessageBoxSync: () => 2, showErrorBox: () => {} },
}));

import { isCorruptionError } from '../recovery';

describe('isCorruptionError', () => {
  it('认出 SQLite 损坏、根本不是数据库、JSON 被截断', () => {
    expect(isCorruptionError(new Error('SQLITE_CORRUPT: database disk image is malformed'))).toBe(
      true,
    );
    expect(isCorruptionError(new Error('file is not a database'))).toBe(true);
    expect(isCorruptionError(new Error('Unexpected end of JSON input'))).toBe(true);
  });

  it('版本过高不算损坏：重置只会白丢数据', () => {
    expect(isCorruptionError(new Error('数据库由更新版本的 TI Agent 创建'))).toBe(false);
  });

  it('普通权限与网络错误不触发重置引导', () => {
    expect(isCorruptionError(new Error('EACCES: permission denied'))).toBe(false);
    expect(isCorruptionError(null)).toBe(false);
    expect(isCorruptionError('fetch failed')).toBe(false);
  });
});
