// 执行审计的保留策略：默认只留最新的 10 条，其余自动删除；「保留全部」打开时不动。
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));

import { auditKeepAll, auditList, auditWrite, pruneAudit, setAuditKeepAll } from '../audit';

let counter = 0;

function write(count: number): void {
  for (let index = 0; index < count; index += 1) {
    counter += 1;
    auditWrite({
      sessionId: 's1',
      tool: 'bash',
      target: `cmd-${counter}`,
      allowed: true,
    });
  }
}

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'ti-audit-'));
  counter = 0;
});

afterEach(() => {
  rmSync(state.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('执行审计保留策略', () => {
  it('默认只留最新的 10 条，其余从磁盘删掉', () => {
    write(15);
    const events = auditList(100);
    expect(events).toHaveLength(10);
    // 留下的是最新的 10 条。
    expect(events[0]!.target).toBe('cmd-15');
    expect(events.at(-1)!.target).toBe('cmd-6');
  });

  it('文件类（带改前原文）留得久一点：回滚靠的就是它们', () => {
    for (let index = 0; index < 20; index += 1) {
      auditWrite({
        sessionId: 's1',
        tool: 'write',
        target: `file-${index}`,
        allowed: true,
        before: '旧内容',
      });
    }
    write(15);
    const events = auditList(100);
    // 命令类 10 条 + 文件类 20 条。
    expect(events.filter((event) => event.tool === 'write')).toHaveLength(20);
    expect(events.filter((event) => event.tool === 'bash')).toHaveLength(10);
  });

  it('「保留全部」打开后不再自动删除', () => {
    setAuditKeepAll(true);
    write(15);
    expect(auditKeepAll()).toBe(true);
    expect(auditList(100)).toHaveLength(15);
    // 关掉之后立刻裁剪一次。
    setAuditKeepAll(false);
    pruneAudit();
    expect(auditList(100)).toHaveLength(10);
  });

  it('保留全部的开关是个标志文件，放在审计目录旁边', () => {
    expect(auditKeepAll()).toBe(false);
    setAuditKeepAll(true);
    expect(existsSync(join(state.root, 'audit', 'keep-all'))).toBe(true);
    setAuditKeepAll(false);
    expect(existsSync(join(state.root, 'audit', 'keep-all'))).toBe(false);
  });
});
