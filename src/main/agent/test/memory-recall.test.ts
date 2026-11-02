// 会话记忆召回：读 Pi 的会话记录、按关键词把更早的对话找回来、记忆预算之外的最老记录不再可召回。
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let database: DatabaseSync;
// 预算档位：测试里可改（记忆预算之外的最老记录不再可召回）。
const state = vi.hoisted(() => ({ budget: '256k' }));

vi.mock('../../database', () => ({ getDatabase: () => database }));
vi.mock('../../settings/prefs', () => ({ getContextBudget: () => state.budget }));

import {
  createRecallTool,
  estimateTokens,
  readTranscript,
  searchTranscript,
  terms,
  withinMemoryBudget,
} from '../memory-recall';

beforeEach(() => {
  database = new DatabaseSync(':memory:');
  database.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, file TEXT)');
});

function transcript(lines: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'ti-agent-recall-'));
  const file = join(dir, 'session.jsonl');
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n'), 'utf8');
  return file;
}

const message = (role: string, content: string) => ({
  type: 'message',
  id: Math.random().toString(16).slice(2, 10),
  timestamp: '2026-11-01T10:00:00.000Z',
  message: { role, content },
});

describe('会话记录', () => {
  it('只收对话消息：系统提示不算，坏行跳过', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ti-agent-recall-')), 'session.jsonl');
    writeFileSync(
      file,
      [
        JSON.stringify({ type: 'session', id: 's1' }),
        JSON.stringify(message('system', '你是 TI Agent')),
        '{半截坏行',
        JSON.stringify(message('user', '把上下文窗口调大一点')),
        JSON.stringify(message('assistant', '好，改成 1M')),
      ].join('\n'),
      'utf8',
    );
    const messages = readTranscript(file);
    expect(messages.map((item) => item.role)).toEqual(['user', 'assistant']);
    expect(messages[0]!.text).toBe('把上下文窗口调大一点');
    expect(messages[0]!.tokens).toBe(estimateTokens('把上下文窗口调大一点'));
  });

  it('正文是块数组时拼起来', () => {
    const file = transcript([
      {
        type: 'message',
        id: 'a',
        timestamp: '2026-11-01T10:00:00.000Z',
        message: {
          role: 'user',
          content: [
            { type: 'text', text: '第一段' },
            { type: 'text', text: '第二段' },
          ],
        },
      },
    ]);
    expect(readTranscript(file)[0]!.text).toBe('第一段\n第二段');
  });
});

describe('检索', () => {
  it('中文按二元组也能对上', () => {
    expect(terms('上下文')).toEqual(['上下', '下文']);
    expect(terms('fix bug')).toEqual(['fix', 'bug']);
  });

  it('记录超过 16 MB 时，靠前的内容也能搜到', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ti-agent-recall-'));
    const file = join(dir, 'session.jsonl');
    const lines = [JSON.stringify(message('user', '最早的一个决定：采用分段索引'))];
    const filler = '填充内容'.repeat(5000);
    for (let index = 0; index < 400; index++)
      lines.push(JSON.stringify(message('assistant', filler)));
    lines.push(JSON.stringify(message('user', '最后一条：继续做')));
    writeFileSync(file, lines.join('\n'), 'utf8');
    expect(statSync(file).size).toBeGreaterThan(16 * 1024 * 1024);
    const hits = searchTranscript(readTranscript(file), '分段索引', 3);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.message.text).toContain('最早的一个决定');
  });

  it('跨过分段边界的一行不会被劈开', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ti-agent-recall-'));
    const file = join(dir, 'session.jsonl');
    writeFileSync(
      file,
      [
        JSON.stringify(message('user', 'A'.repeat(1024 * 1024))),
        JSON.stringify(message('assistant', '边界之后的一条')),
      ].join('\n'),
      'utf8',
    );
    // 第一行比一个分段还长：读的时候要跨块拼回来，劈开了就解析不出来。
    const messages = readTranscript(file);
    expect(messages.map((item) => item.role)).toEqual(['user', 'assistant']);
    expect(messages[1]!.text).toBe('边界之后的一条');
  });

  it('按关键词找回更早的那一段', () => {
    const file = transcript([
      message('user', '我们决定把上下文预算调到 1M'),
      message('assistant', '收到，改完会告诉你结果'),
      message('user', '顺便把测试也跑一遍'),
      message('assistant', '测试全绿'),
    ]);
    const hits = searchTranscript(readTranscript(file), '上下文预算', 3);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.message.text).toContain('上下文预算');
  });

  it('搜不到就真的没有结果', () => {
    const file = transcript([message('user', '今天天气不错')]);
    expect(searchTranscript(readTranscript(file), 'kubernetes 部署', 3)).toEqual([]);
  });
});

describe('记忆预算', () => {
  it('超出预算的最老记录不再可召回', () => {
    const messages = [
      { id: '1', role: 'user', timestamp: '', text: '老的一段', tokens: 100 },
      { id: '2', role: 'assistant', timestamp: '', text: '新的一段', tokens: 100 },
    ];
    // 预算只够最近的一条：最老的那条被裁掉。
    expect(withinMemoryBudget(messages, 150).map((item) => item.id)).toEqual(['2']);
    // 预算够两条就都留着。
    expect(withinMemoryBudget(messages, 500).map((item) => item.id)).toEqual(['1', '2']);
    // 不限就全留。
    expect(withinMemoryBudget(messages, Number.POSITIVE_INFINITY)).toHaveLength(2);
  });
});

describe('召回工具', () => {
  it('按关键词把早先的对话找回来', async () => {
    const file = transcript([
      message('user', '我们决定把上下文预算调到 1M'),
      message('assistant', '收到'),
    ]);
    database.prepare('INSERT INTO sessions VALUES (?, ?)').run('s1', file);
    const tool = createRecallTool('s1')!;
    const result = await tool.execute(
      'call-1',
      { query: '上下文预算' },
      undefined,
      undefined,
      {} as never,
    );
    const body = (result.content[0] as { text: string }).text;
    expect(body).toContain('上下文预算');
    expect(body).toContain('1M');
  });

  it('搜不到时如实说没有', async () => {
    const file = transcript([message('user', '今天天气不错')]);
    database.prepare('INSERT INTO sessions VALUES (?, ?)').run('s2', file);
    const tool = createRecallTool('s2')!;
    const result = await tool.execute(
      'call-2',
      { query: 'kubernetes' },
      undefined,
      undefined,
      {} as never,
    );
    expect((result.content[0] as { text: string }).text).toContain('没有与');
  });

  it('会话还没落盘时不给结果，也不报错', async () => {
    const tool = createRecallTool('s3')!;
    const result = await tool.execute(
      'call-3',
      { query: '任何' },
      undefined,
      undefined,
      {} as never,
    );
    expect((result.content[0] as { text: string }).text).toContain('还没有可检索的历史');
  });

  it('超出记忆预算的最老记录不再可召回，并如实说有几条被裁掉', async () => {
    state.budget = '256k';
    // 记忆预算是窗口的 4 倍（256K 档 → 1M token）：这条老消息得比它还大才被裁掉。
    const huge = 'x'.repeat(4_200_000);
    const file = transcript([
      message('user', `最早的决定：${huge}`),
      message('user', '最近的一条：继续做'),
    ]);
    database.prepare('INSERT INTO sessions VALUES (?, ?)').run('s4', file);
    const tool = createRecallTool('s4')!;
    const result = await tool.execute(
      'call-4',
      { query: '最早的决定' },
      undefined,
      undefined,
      {} as never,
    );
    const body = (result.content[0] as { text: string }).text;
    expect(body).toContain('超出记忆预算');
    expect(body).not.toContain('最早的决定：');
  });
});
