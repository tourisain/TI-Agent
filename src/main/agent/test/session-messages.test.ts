// Pi 消息 → 界面消息的投影：这一段决定用户看到什么，投影错了界面就是错的。
import { describe, expect, it } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentToolResult, ChatMessage } from '../../../shared/api';
import {
  META_PREFIX,
  META_SUFFIX,
  projectMessages,
  STREAM_FRAME_FAST_MS,
  STREAM_FRAME_SLOW_MS,
  STREAM_FRAME_TURBO_MS,
  STREAM_LONG_CHARS,
  STREAM_SHORT_CHARS,
  streamFrameInterval,
  streamGrowth,
  toolActivity,
} from '../session-messages';

const user = (text: string, timestamp = 1) =>
  ({ role: 'user', content: text, timestamp }) as AgentMessage;
const assistant = (content: unknown[], extra: Record<string, unknown> = {}) =>
  ({ role: 'assistant', content, timestamp: 2, stopReason: 'stop', ...extra }) as AgentMessage;

describe('消息投影', () => {
  it('剥掉 <ti-agent-meta> 前缀，正文照常显示', () => {
    const meta = { turnId: 'turn-1', body: '帮我看下这个文件' };
    const text = `${META_PREFIX}${JSON.stringify(meta)}${META_SUFFIX}`;
    const out = projectMessages([user(text)]);
    expect(out).toHaveLength(1);
    expect(out[0]!.content).toBe('帮我看下这个文件');
    expect(out[0]!.turnId).toBe('turn-1');
  });

  it('meta 里的 JSON 坏了就原样保留，不吞掉用户的话', () => {
    const text = `${META_PREFIX}{坏 JSON`;
    const out = projectMessages([user(text)]);
    expect(out[0]!.content).toBe(text);
  });

  it('tailOnly 只投影最后一轮：流式推送每 100ms 一次，不能把历史全展开', () => {
    const messages = [
      user('第一问', 1),
      assistant([{ type: 'text', text: '第一答' }], { timestamp: 2 }),
      user('第二问', 3),
      assistant([{ type: 'text', text: '第二答' }], { timestamp: 4 }),
    ];
    const all = projectMessages(messages);
    expect(all.map((message) => message.content)).toEqual(['第一问', '第一答', '第二问', '第二答']);
    const tail = projectMessages(messages, undefined, false, true);
    expect(tail.map((message) => message.content)).toEqual(['第二问', '第二答']);
  });

  it('工具调用与结果配对，错误结果标出来', () => {
    const messages = [
      user('读文件'),
      assistant([
        { type: 'text', text: '我来读' },
        { type: 'toolCall', id: 't1', name: 'read', arguments: { path: 'a.ts' } },
        { type: 'toolCall', id: 't2', name: 'read', arguments: { path: 'b.ts' } },
      ]),
      {
        role: 'toolResult',
        toolCallId: 't1',
        content: [{ type: 'text', text: '文件内容' }],
        timestamp: 5,
        isError: false,
      },
      {
        role: 'toolResult',
        toolCallId: 't2',
        content: [{ type: 'text', text: '不存在' }],
        timestamp: 6,
        isError: true,
      },
    ] as AgentMessage[];
    const [reply] = projectMessages(messages).filter((message) => message.role === 'assistant');
    expect(reply!.toolResults).toHaveLength(2);
    expect(reply!.toolResults![0]!.output?.text).toBe('文件内容');
    expect(reply!.toolResults![1]!.output?.isError).toBe(true);
  });

  it('内核报错的一轮标成 interrupted，并写清原因', () => {
    const messages = [
      user('问'),
      assistant([{ type: 'text', text: '半句话' }], {
        stopReason: 'error',
        errorMessage: '模型服务返回 403',
      }),
    ];
    const reply = projectMessages(messages)[1]!;
    expect(reply.interrupted).toBe(true);
    expect(reply.content).toContain('模型服务返回 403');
  });

  it('运行中末条是用户消息时补一条空占位，界面才有「正在想」的位置', () => {
    const out = projectMessages([user('问')], undefined, true);
    expect(out).toHaveLength(2);
    expect(out[1]!.role).toBe('assistant');
    expect(out[1]!.finishedAt).toBeUndefined();
  });

  it('流式帧的投影不复制已结束工具的 output（文本与图片），运行中的步骤照带；全量投影照旧带', () => {
    const messages = [
      user('读文件'),
      assistant([
        { type: 'toolCall', id: 't1', name: 'screenshot', arguments: {} },
        { type: 'toolCall', id: 't2', name: 'bash', arguments: { command: 'x' } },
      ]),
      {
        role: 'toolResult',
        toolCallId: 't1',
        content: [{ type: 'text', text: '很长的输出' }],
        timestamp: 5,
        isError: false,
      },
    ] as AgentMessage[];
    const done = {
      id: 't1',
      name: 'screenshot',
      input: {},
      output: { text: '很长的输出', image: { mimeType: 'image/png', data: 'AAA' } },
      startedAt: 4,
      finishedAt: 5,
    };
    const running = {
      id: 't2',
      name: 'bash',
      input: { command: 'x' },
      output: { text: '一半' },
      startedAt: 4,
    };
    const pending = new Map<string, AgentToolResult>([
      ['t1', done],
      ['t2', running],
    ]);
    const [light] = projectMessages(messages, pending, true, true, true).filter(
      (message) => message.role === 'assistant',
    );
    const lightSteps = light!.toolResults!;
    expect(lightSteps.find((step) => step.id === 't1')!.output).toBeUndefined();
    expect(lightSteps.find((step) => step.id === 't1')!.finishedAt).toBe(5);
    expect(lightSteps.find((step) => step.id === 't2')!.output?.text).toBe('一半');
    // 原对象不被改写：全量快照仍拿得到完整输出。
    expect(done.output.image.data).toBe('AAA');
    const [full] = projectMessages(messages, pending).filter(
      (message) => message.role === 'assistant',
    );
    expect(full!.toolResults!.find((step) => step.id === 't1')!.output?.text).toBe('很长的输出');
  });

  it('流式帧间隔：短内容 33ms、中等 50ms、长内容 100ms，思考字符也算长度', () => {
    expect(streamFrameInterval(undefined)).toBe(STREAM_FRAME_TURBO_MS);
    expect(streamFrameInterval({ content: [{ type: 'text', text: 'x'.repeat(100) }] })).toBe(
      STREAM_FRAME_TURBO_MS,
    );
    expect(
      streamFrameInterval({
        content: [{ type: 'text', text: 'x'.repeat(STREAM_SHORT_CHARS + 1) }],
      }),
    ).toBe(STREAM_FRAME_FAST_MS);
    expect(
      streamFrameInterval({
        content: [{ type: 'thinking', thinking: '想'.repeat(STREAM_LONG_CHARS + 1) }],
      }),
    ).toBe(STREAM_FRAME_SLOW_MS);
    expect(
      streamFrameInterval({
        content: [
          { type: 'thinking', thinking: '想'.repeat(STREAM_LONG_CHARS / 2) },
          { type: 'text', text: '答'.repeat(STREAM_LONG_CHARS / 2) },
        ],
      }),
    ).toBe(STREAM_FRAME_FAST_MS);
  });
});

describe('流式增量（相邻帧只发新增文本）', () => {
  const reply = (content: string, parts: ChatMessage['parts'], extra: Partial<ChatMessage> = {}) =>
    ({
      role: 'assistant',
      content,
      parts,
      toolResults: [],
      startedAt: 10,
      ...extra,
    }) as ChatMessage;

  it('正文与思考追加时给出补丁，按 parts 下标定位', () => {
    const before = reply('你好', [
      { type: 'reasoning', text: '先想' },
      { type: 'text', text: '你好' },
    ]);
    const after = reply('你好世界', [
      { type: 'reasoning', text: '先想一下' },
      { type: 'text', text: '你好世界' },
    ]);
    expect(streamGrowth(before, after)).toEqual({
      startedAt: 10,
      patches: [
        { index: 0, from: 2, append: '一下' },
        { index: 1, from: 2, append: '世界' },
      ],
      content: { from: 2, append: '世界' },
    });
  });

  it('没有新增内容、结构变化、工具步骤变化都退回整包', () => {
    const base = reply('答', [{ type: 'text', text: '答' }]);
    expect(streamGrowth(base, base)).toBeNull();
    expect(
      streamGrowth(
        base,
        reply('答', [
          { type: 'text', text: '答' },
          { type: 'text', text: '二' },
        ]),
      ),
    ).toBeNull();
    expect(
      streamGrowth(
        reply('答', [{ type: 'text', text: '答' }]),
        reply('回', [{ type: 'text', text: '回' }]),
      ),
    ).toBeNull();
    expect(streamGrowth(base, { ...base, startedAt: 11 })).toBeNull();
    expect(streamGrowth(base, { ...base, finishedAt: 20 })).toBeNull();
    const input = {};
    const tool = (text: string) =>
      reply('', [
        {
          type: 'tools',
          results: [{ id: 't1', name: 'bash', input, output: { text }, startedAt: 4 }],
        },
      ]);
    expect(streamGrowth(tool('一半'), tool('一半多'))).toBeNull();
    const withTool = (answer: string) =>
      reply(answer, [
        {
          type: 'tools',
          results: [{ id: 't1', name: 'bash', input, output: { text: '输出' }, startedAt: 4 }],
        },
        { type: 'text', text: answer },
      ]);
    expect(streamGrowth(withTool('答'), withTool('答更多'))).toEqual({
      startedAt: 10,
      patches: [{ index: 1, from: 1, append: '更多' }],
      content: { from: 1, append: '更多' },
    });
  });

  it('流式投影是工具步骤的快照：liveSteps 原地改写不影响上一帧基线', () => {
    const messages = [
      user('跑命令'),
      assistant([
        { type: 'toolCall', id: 't1', name: 'bash', arguments: { command: 'x' } },
        { type: 'text', text: '答' },
      ]),
    ] as AgentMessage[];
    const step: AgentToolResult = {
      id: 't1',
      name: 'bash',
      input: { command: 'x' },
      output: { text: '一' },
      startedAt: 4,
    };
    const pending = new Map<string, AgentToolResult>([['t1', step]]);
    const frame1 = projectMessages(messages, pending, true, true, true).at(-1)!;
    step.output = { text: '一 + 二' };
    const frame2 = projectMessages(messages, pending, true, true, true).at(-1)!;
    expect(frame1.toolResults![0]!.output?.text).toBe('一');
    expect(streamGrowth(frame1, frame2)).toBeNull();
  });
});

describe('执行中的活动文案', () => {
  it('只说文件名与字数，不把命令正文抄进去', () => {
    expect(toolActivity('write', { path: 'D:\\a\\b.ts', content: 'x'.repeat(2500) })).toBe(
      'write b.ts · 2.5k 字符',
    );
    // 命令类工具：args 里有 token，文案里不能出现。
    expect(
      toolActivity('bash', { command: 'curl -H "Authorization: Bearer secret-token" x' }),
    ).toBe('bash');
  });
});
