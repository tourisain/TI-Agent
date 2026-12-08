// 跨会话读取：挑会话、读 JSONL（坏行不崩）、算分化点、按 limit 截断。
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => 'C:/ti-test', isPackaged: false } }));
vi.mock('../../database', () => ({
  getDatabase: () => ({ prepare: () => ({ get: () => undefined }) }),
}));
vi.mock('../../settings/prefs', () => ({ getContextBudget: () => '256k' }));

import {
  contentText,
  divergenceIfComplete,
  divergencePoint,
  formatSession,
  idFromName,
  listSessions,
  pickSession,
  readSession,
  samePath,
} from '../read-session';
import type { SessionContent } from '../read-session';

const SELF = '01a250fa-bd4d-75d0-96ff-477e66a27276';
const OTHER = '01a255ee-7f64-75a1-862f-736c16f9fc3d';
const THIRD = '01a25598-33b7-75ae-a7e4-3f30e0a46286';

function sessionLine(id: string, cwd: string, timestamp: string): string {
  return JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp });
}

function messageLine(
  id: string,
  parentId: string,
  timestamp: string,
  role: string,
  content: unknown,
): string {
  return JSON.stringify({ type: 'message', id, parentId, timestamp, message: { role, content } });
}

function workspace(): string {
  return mkdtempSync(join(tmpdir(), 'ti-agent-read-session-'));
}

function write(dir: string, name: string, body: string, mtimeSeconds = 0): string {
  const file = join(dir, name);
  writeFileSync(file, body, 'utf8');
  if (mtimeSeconds) utimesSync(file, mtimeSeconds, mtimeSeconds);
  return file;
}

describe('listSessions', () => {
  it('按修改时间从新到旧，头行坏掉时用文件名兜底 id', () => {
    const dir = workspace();
    write(
      dir,
      `2026-12-07T14-48-59-472Z_${OTHER}.jsonl`,
      sessionLine(OTHER, 'D:\\ceshi2', '2026-12-07T14:48:59.472Z'),
      1_000,
    );
    write(dir, `2026-12-08T13-53-43-269Z_${THIRD}.jsonl`, '这不是 JSON', 2_000);
    const sessions = listSessions(dir);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.id).toBe(THIRD);
    expect(sessions[1]!.cwd).toBe('D:\\ceshi2');
  });

  it('目录不存在时给空表而不是抛异常', () => {
    expect(listSessions(join(tmpdir(), 'ti-agent-not-here'))).toEqual([]);
  });
});

describe('pickSession', () => {
  it('默认取当前项目下、除自己以外最近修改的会话', () => {
    const dir = workspace();
    write(dir, `a_${SELF}.jsonl`, sessionLine(SELF, 'D:\\ceshi2', '2026-12-07T00:00:00Z'), 3_000);
    write(dir, `b_${OTHER}.jsonl`, sessionLine(OTHER, 'D:\\ceshi2', '2026-12-08T00:00:00Z'), 2_000);
    write(dir, `c_${THIRD}.jsonl`, sessionLine(THIRD, 'D:\\other', '2026-12-09T00:00:00Z'), 1_000);
    const picked = pickSession(listSessions(dir), { selfId: SELF, selfCwd: 'D:\\ceshi2' });
    expect(picked.ok).toBe(true);
    if (picked.ok) expect(picked.session.id).toBe(OTHER);
  });

  it('按 id 前缀命中唯一会话', () => {
    const dir = workspace();
    write(dir, `b_${OTHER}.jsonl`, sessionLine(OTHER, 'D:\\ceshi2', '2026-12-08T00:00:00Z'));
    const picked = pickSession(listSessions(dir), {
      id: '01a255',
      selfId: SELF,
      selfCwd: 'D:\\ceshi2',
    });
    expect(picked.ok).toBe(true);
    if (picked.ok) expect(picked.session.id).toBe(OTHER);
  });

  it('前缀命中多个时列出候选而不是猜一个', () => {
    const dir = workspace();
    write(dir, `b_${OTHER}.jsonl`, sessionLine(OTHER, 'D:\\ceshi2', '2026-12-08T00:00:00Z'));
    write(dir, `c_${THIRD}.jsonl`, sessionLine(THIRD, 'D:\\ceshi2', '2026-12-09T00:00:00Z'));
    const picked = pickSession(listSessions(dir), {
      id: '01a25',
      selfId: SELF,
      selfCwd: 'D:\\ceshi2',
    });
    expect(picked.ok).toBe(false);
    if (!picked.ok) {
      expect(picked.error).toContain(OTHER);
      expect(picked.error).toContain(THIRD);
    }
  });

  it('id 不存在时给可读错误', () => {
    const dir = workspace();
    const picked = pickSession(listSessions(dir), {
      id: 'deadbeef',
      selfId: SELF,
      selfCwd: 'D:\\ceshi2',
    });
    expect(picked.ok).toBe(false);
    if (!picked.ok) expect(picked.error).toContain('deadbeef');
  });

  it('跨项目只认完整 id：前缀被拒，完整 id 放行并标注', () => {
    const dir = workspace();
    write(dir, `c_${THIRD}.jsonl`, sessionLine(THIRD, 'D:\\other', '2026-12-09T00:00:00Z'));
    const sessions = listSessions(dir);
    const prefix = pickSession(sessions, { id: '01a255', selfId: SELF, selfCwd: 'D:\\ceshi2' });
    expect(prefix.ok).toBe(false);
    if (!prefix.ok) expect(prefix.error).toContain('完整 id');
    const full = pickSession(sessions, { id: THIRD, selfId: SELF, selfCwd: 'D:\\ceshi2' });
    expect(full.ok).toBe(true);
    if (full.ok) expect(full.crossProject).toBe(true);
  });
});

describe('readSession', () => {
  it('半行损坏只跳过那一条，其余照常读出来', () => {
    const dir = workspace();
    const body = [
      sessionLine(OTHER, 'D:\\ceshi2', '2026-12-08T00:00:00Z'),
      messageLine('m1', 'm0', '2026-12-08T00:00:01Z', 'user', [{ type: 'text', text: '第一条' }]),
      '{"type":"message","id":"m2","mess',
      messageLine('m3', 'm2', '2026-12-08T00:00:03Z', 'assistant', [
        { type: 'text', text: '第三条' },
      ]),
    ].join('\n');
    const file = write(dir, `b_${OTHER}.jsonl`, body);
    const content = readSession(file);
    expect(content.lines).toBe(4);
    expect(content.messages).toHaveLength(2);
    expect(content.messages[1]!.text).toBe('第三条');
  });

  it('超过读取上限时只读尾部，并标记不完整', () => {
    const dir = workspace();
    const filler = `${JSON.stringify({ type: 'message', id: 'big', message: { role: 'user', content: 'x'.repeat(9 * 1024 * 1024) } })}\n`;
    const tail = messageLine('last', 'big', '2026-12-08T00:00:09Z', 'user', [
      { type: 'text', text: '最后一条' },
    ]);
    const file = write(dir, `b_${OTHER}.jsonl`, filler + tail);
    const content = readSession(file);
    expect(content.partial).toBe(true);
    expect(content.messages.at(-1)!.text).toBe('最后一条');
  });

  it('文件读不到时给空结果而不是抛异常', () => {
    expect(readSession(join(tmpdir(), 'ti-agent-missing.jsonl'))).toEqual({
      lines: 0,
      messages: [],
    });
  });
});

describe('contentText', () => {
  it('文本块保留、工具调用压成一行、思考块不进', () => {
    const text = contentText([
      { type: 'thinking', thinking: '草稿' },
      { type: 'text', text: '正文' },
      { type: 'toolCall', name: 'bash', arguments: { command: 'ls' } },
    ]);
    expect(text).toBe('正文\n[工具 bash]');
  });

  it('剥掉用户消息前面挂的元数据块', () => {
    const text = contentText([
      { type: 'text', text: '<ti-agent-meta>{"turnId":"x"}</ti-agent-meta>\n你是什么' },
    ]);
    expect(text).toBe('你是什么');
  });
});

describe('divergencePoint', () => {
  it('分叉会话与本会话历史一致时报告分化位置与时间', () => {
    const shared = [
      { role: 'user' as const, id: 'm1', timestamp: '', text: '' },
      { role: 'assistant' as const, id: 'm2', timestamp: '', text: '' },
      {
        role: 'user' as const,
        id: 'm3',
        timestamp: '2026-12-08T13:53:52.000Z',
        text: '分叉里的问题',
      },
    ];
    const point = divergencePoint(['m1', 'm2', 'm4'], shared);
    expect(point.shared).toBe(2);
    expect(point.at).toBe('2026-12-08T13:53:52.000Z');
  });

  it('任一侧只读到尾部时不给分化点（否则会说成从第 1 条就分开了）', () => {
    const self: SessionContent = {
      lines: 2,
      messages: [
        { role: 'user', id: 'm1', timestamp: '', text: '' },
        { role: 'user', id: 'm2', timestamp: '', text: '' },
      ],
    };
    const other: SessionContent = {
      lines: 2,
      messages: [
        { role: 'user', id: 'm1', timestamp: '', text: '' },
        { role: 'user', id: 'm9', timestamp: '', text: '' },
      ],
    };
    expect(divergenceIfComplete(self, other)).toEqual({ shared: 1, at: '' });
    expect(divergenceIfComplete({ ...self, partial: true }, other)).toBeNull();
    expect(divergenceIfComplete(self, { ...other, partial: true })).toBeNull();
    expect(divergenceIfComplete(null, other)).toBeNull();
  });
});

describe('formatSession', () => {
  function format(messages: ReturnType<typeof readSession>['messages'], limit = 20) {
    return formatSession({
      session: {
        id: OTHER,
        file: 'x',
        cwd: 'D:\\ceshi2',
        startedAt: '2026-12-08T13:53:43Z',
        mtimeMs: 0,
      },
      content: { lines: 9, messages },
      divergence: { shared: 5, at: '2026-12-08T13:53:52Z' },
      crossProject: false,
      selfCwd: 'D:\\ceshi2',
      limit,
      role: 'all',
    });
  }

  it('头部给出会话与分化点，正文带角色', () => {
    const text = format([
      { role: 'user', id: 'm1', timestamp: '2026-12-08T13:53:52Z', text: '我是谁' },
      { role: 'assistant', id: 'm2', timestamp: '2026-12-08T13:57:53Z', text: '不知道' },
    ]);
    expect(text).toContain(OTHER);
    expect(text).toContain('前 5 条与本会话相同');
    expect(text).toContain('用户：我是谁');
    expect(text).toContain('助手：不知道');
  });

  it('limit 截断时说明还有多少条', () => {
    const messages = Array.from({ length: 5 }, (_, index) => ({
      role: 'user' as const,
      id: `m${index}`,
      timestamp: '2026-12-08T13:53:52Z',
      text: `第 ${index} 条`,
    }));
    const text = format(messages, 2);
    expect(text).toContain('第 4 条');
    expect(text).not.toContain('第 0 条');
    expect(text).toContain('还有 3 条未显示');
  });

  it('超长正文截断到 400 字并标注', () => {
    const text = format([
      { role: 'user', id: 'm1', timestamp: '2026-12-08T13:53:52Z', text: '长'.repeat(500) },
    ]);
    expect(text).toContain('…（截断）');
  });
});

describe('小工具', () => {
  it('路径比较忽略大小写与分隔符', () => {
    expect(samePath('D:\\ceshi2', 'd:/ceshi2/')).toBe(true);
    expect(samePath('D:\\ceshi2', 'D:\\ceshi3')).toBe(false);
  });

  it('文件名里能取到会话 id', () => {
    expect(idFromName(`${SELF}.jsonl`)).toBe('');
    expect(idFromName(`2026-12-07T14-48-59-472Z_${SELF}.jsonl`)).toBe(SELF);
  });
});
