// 数据目录与单实例锁的先后：顺序反了用户的会话就「搬家」，这里钉死。
// 只能读源码断言 —— 直接 import 主进程会把窗口、数据库、托盘全拉起来。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('主进程的启动顺序', () => {
  it('先钉住数据目录，再抢单实例锁（锁文件也写在 userData 里）', () => {
    const source = readFileSync('src/main/index.ts', 'utf8');
    const setPath = source.indexOf("setPath('userData'");
    const lock = source.indexOf('requestSingleInstanceLock');
    expect(setPath).toBeGreaterThan(-1);
    expect(lock).toBeGreaterThan(-1);
    expect(setPath).toBeLessThan(lock);
  });
});
