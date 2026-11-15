/**
 * 代码检索工具：在项目里按符号或关键字找代码。
 *
 * 为什么要它：模型默认只有 read/grep/find，一个文件一个文件地找，
 * 每次都是一轮对话往返，还看不出「谁调用了谁」。索引把跨文件、跨模块的关联
 * 一次给出来（定义在哪、谁引用了它），模型据此决定读哪几个文件。
 *
 * 检索不到时给最接近的候选与下一步建议，而不是只回一句「没找到」——
 * 那才是缺页（模型要的证据不在索引里）真正会卡住的地方。
 */
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { repoIndex, searchIndex, type RepoIndex } from './repo-index';
import { semanticSearch } from './semantic';
import { countSearch } from './session-stats';

const text = (value: unknown) => ({
  content: [
    { type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value) },
  ],
  details: undefined,
});

/**
 * 进程内的索引缓存。
 *
 * 每次检索都重建索引，就等于每次都对全仓库做一遍 stat：大仓库里一轮对话能搜十几次，
 * 每次都白扫一遍。缓存住当前索引，下一轮检索直接用（索引本身落盘且按 mtime 增量）。
 *
 * 缓存带有效期：索引按 mtime 增量更新，但一直缓存住第一次那个 Promise 的话，
 * 会话里改了文件再搜，拿到的还是旧索引 —— 那是查不到新代码的真正原因。
 */
const INDEX_TTL_MS = 30_000;
const indexCache = new Map<string, { promise: Promise<RepoIndex>; at: number }>();

function cachedIndex(cwd: string): Promise<RepoIndex> {
  const cached = indexCache.get(cwd);
  if (cached && Date.now() - cached.at < INDEX_TTL_MS) return cached.promise;
  const promise = repoIndex(cwd);
  indexCache.set(cwd, { promise, at: Date.now() });
  // 失败不留在缓存里：否则这一次出错，后面每次搜都拿到同一个坏 promise。
  void promise.catch(() => {
    if (indexCache.get(cwd)?.promise === promise) indexCache.delete(cwd);
  });
  return promise;
}

/** 按会话的项目目录建一个检索工具（目录随会话变，工具按会话建）。 */
export function createCodeSearchTool(cwd: string, sessionId: string | null = null): ToolDefinition {
  return {
    name: 'search_code',
    label: 'search_code',
    description:
      '在项目里按符号或关键字找代码：返回符号的定义处与被引用的文件，跨文件、跨模块一次给全。' +
      '先搜再读，不要逐个文件猜。搜不到时会给最接近的候选。' +
      '配了本机语义服务时，还会按意思找文件（名字对不上但说的是同一件事也能找着）。',
    // 直接给 JSON Schema（不是 zod）：内核把工具参数原样发给上游，
    // zod 对象序列化出来的形状上游不认（会 400 拒掉整个请求）。
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 400, description: '符号名、关键字或一句话描述' },
      },
      required: ['query'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { query: string }) => {
      const index = await cachedIndex(cwd);
      const hits = searchIndex(index, params.query, 20);
      // 检索没命中就是一次缺页：模型要的证据不在索引里。
      countSearch(sessionId, hits.length);
      // 语义召回：配了本机语义服务才走。失败不拖垮检索 —— 符号索引的结果照给。
      const semantic = await semanticSearch(cwd, index, params.query, 8).catch(() => null);
      const related = semantic?.hits ?? [];
      if (hits.length === 0 && related.length === 0)
        return text(
          `没有找到与「${params.query}」相关的符号。` +
            '换用代码里真实出现过的名字再搜一次，或用 grep 在项目里直接搜关键字。',
        );
      const definitions = hits.filter((hit) => hit.kind === '定义');
      const references = hits.filter((hit) => hit.kind === '引用');
      return text(
        [
          ...(hits.length
            ? [`「${params.query}」在项目里有 ${hits.length} 处相关：`]
            : [`「${params.query}」没有同名符号，但意思相近的文件有这些：`]),
          ...definitions.map((hit) => `定义 ${hit.file}：${hit.symbol}`),
          ...references.map((hit) => `引用 ${hit.file}：${hit.symbol}`),
          ...related.map((hit) => `相关 ${hit.file}：${hit.symbols.join('、')}`),
          ...(semantic?.note ? [semantic.note] : []),
          ...(index.warning ? [index.warning] : []),
          '需要看实现时用 read 工具读对应文件。',
        ].join('\n'),
      );
    },
  };
}
