// 审计的保留策略：按天 + 按字节，不按条数；「保留全部」打开时什么都不删。
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

function todayFile(): string {
  const day = new Date().toISOString().slice(0, 10);
  return join(state.root, 'audit', `${day}.jsonl`);
}

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'ti-audit-'));
  counter = 0;
});

afterEach(() => {
  rmSync(state.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('执行审计保留策略', () => {
  it('一次跑十几条命令也全部留下：不再按条数裁剪', () => {
    write(15);
    const events = auditList(100);
    expect(events).toHaveLength(15);
    expect(events[0]!.target).toBe('cmd-15');
    expect(events.at(-1)!.target).toBe('cmd-1');
  });

  it('被拒绝的操作同样留在审计里（不再被裁剪挤掉）', () => {
    for (let index = 0; index < 12; index += 1) {
      auditWrite({ sessionId: 's1', tool: 'bash', target: `allow-${index}`, allowed: true });
    }
    auditWrite({
      sessionId: 's1',
      tool: 'bash',
      target: 'denied-1',
      allowed: false,
      reason: '越界',
    });
    const denied = auditList(100).filter((event) => !event.allowed);
    expect(denied).toHaveLength(1);
    expect(denied[0]!.target).toBe('denied-1');
  });

  it('单日超过体积上限才裁：裁最旧的，并在开头留一条说明', () => {
    write(10);
    pruneAudit(400);
    const lines = readFileSync(todayFile(), 'utf8')
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as { tool: string; target: string });
    expect(lines[0]!.tool).toBe('prune');
    // 最新的那条还在，最旧的被裁掉了。
    expect(lines.at(-1)!.target).toBe('cmd-10');
    expect(lines.some((line) => line.target === 'cmd-1')).toBe(false);
  });

  it('上限小到一条都装不下时留下裁剪说明，而不是 1 字节空文件', () => {
    write(3);
    pruneAudit(1);
    const lines = readFileSync(todayFile(), 'utf8')
      .split('\n')
      .filter((line) => line.trim());
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).tool).toBe('prune');
  });

  it('「保留全部」打开后不再自动删除', () => {
    setAuditKeepAll(true);
    write(20);
    expect(auditKeepAll()).toBe(true);
    expect(auditList(100)).toHaveLength(20);
    // 打开时裁剪也不动它。
    pruneAudit(1);
    expect(auditList(100)).toHaveLength(20);
    setAuditKeepAll(false);
  });

  it('保留全部的开关是个标志文件，放在审计目录旁边', () => {
    expect(auditKeepAll()).toBe(false);
    setAuditKeepAll(true);
    expect(existsSync(join(state.root, 'audit', 'keep-all'))).toBe(true);
    setAuditKeepAll(false);
    expect(existsSync(join(state.root, 'audit', 'keep-all'))).toBe(false);
  });
});
