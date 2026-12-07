// 上下文瘦身：只有「够老 + 可重新获得 + 够大」的工具结果被换成占位，且同一批消息每次结果一致。
import { describe, expect, it } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { contextPruneExtension } from '../context-prune';

const BIG = 'x'.repeat(20_000);

const toolResult = (toolName: string, text: string, id = 'c1'): AgentMessage =>
  ({
    role: 'toolResult',
    toolCallId: id,
    toolName,
    content: [{ type: 'text', text }],
    isError: false,
    timestamp: 0,
  }) as unknown as AgentMessage;

const user = (text: string): AgentMessage =>
  ({ role: 'user', content: text, timestamp: 0 }) as unknown as AgentMessage;

/** 装上扩展，把 context 钩子拿出来当函数调。 */
function pruner() {
  let handler!: (event: {
    type: 'context';
    messages: AgentMessage[];
  }) => { messages?: AgentMessage[] } | undefined;
  contextPruneExtension({ project: 'p', session: 's' }).factory({
    on: (event: string, fn: unknown) => {
      if (event === 'context') handler = fn as typeof handler;
    },
  } as unknown as ExtensionAPI);
  return (messages: AgentMessage[]) => handler({ type: 'context', messages })?.messages ?? messages;
}

/** 一段够长的历史：旧结果在前，最近 12 条在后。 */
function history(): AgentMessage[] {
  return [
    user('第一轮'),
    toolResult('read', BIG, 'old-read'),
    toolResult('write', BIG, 'old-write'),
    toolResult('read', '短', 'old-small'),
    toolResult('mcp_foo_query', BIG, 'old-mcp'),
    ...Array.from({ length: 12 }, (_, index) => user(`最近 ${index}`)),
  ];
}

describe('上下文瘦身', () => {
  it('未裁的尾巴还小：什么都不动', () => {
    const messages = [user('一轮'), toolResult('read', BIG)];
    expect(pruner()(messages)).toBe(messages);
  });

  it('够老、够大、可重新获得的结果换成占位；其余原样', () => {
    const out = pruner()(history());
    const text = (message: AgentMessage) =>
      (message as unknown as { content: { text?: string }[] }).content[0]?.text ?? '';
    expect(text(out[1]!)).toContain('已省略 read 的输出（原 20000 字符）');
    expect(text(out[1]!)).toContain('recall_history');
    // 写盘、MCP、短结果不动。
    expect(text(out[2]!)).toBe(BIG);
    expect(text(out[3]!)).toBe('短');
    expect(text(out[4]!)).toBe(BIG);
    // 用户消息与最近窗口原样。
    expect(out[0]).toEqual(history()[0]);
    expect(out.at(-1)).toEqual(history().at(-1));
  });

  it('同一批消息再算一次，结果逐字节相同（缓存前缀才稳定）', () => {
    const messages = history();
    const prune = pruner();
    expect(JSON.stringify(prune(messages))).toBe(JSON.stringify(prune(messages)));
  });

  it('bash 的占位提醒重跑前先确认无副作用', () => {
    const messages = [
      toolResult('bash', 'z'.repeat(60_000), 'old-bash'),
      ...Array.from({ length: 12 }, (_, index) => user(`最近 ${index}`)),
    ];
    const out = pruner()(messages);
    const text = (out[0] as unknown as { content: { text?: string }[] }).content[0]?.text ?? '';
    expect(text).toContain('确认没有副作用后重新执行');
  });

  it('图片结果按数据长度算，同样换成占位', () => {
    const image = {
      role: 'toolResult',
      toolCallId: 'shot',
      toolName: 'screen_capture',
      content: [{ type: 'image', data: 'y'.repeat(60_000), mimeType: 'image/png' }],
      isError: false,
      timestamp: 0,
    } as unknown as AgentMessage;
    const messages = [image, ...Array.from({ length: 12 }, (_, index) => user(`最近 ${index}`))];
    const out = pruner()(messages);
    expect((out[0] as unknown as { content: { type: string }[] }).content[0]?.type).toBe('text');
  });

  it('压缩后历史变短：重新开始裁', () => {
    const prune = pruner();
    prune(history());
    const short = [user('压缩后的摘要')];
    expect(prune(short)).toBe(short);
  });
});
