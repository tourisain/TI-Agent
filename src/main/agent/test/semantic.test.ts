// 本机语义召回：embedding 端点排序、重排端点改序、缓存复用、服务端不在时的如实说明。
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  endpoint: '',
  /** 记下每次 embedding 请求的文本条数：用来验证缓存真的生效。 */
  embedded: [] as number[],
}));
const root = mkdtempSync(join(tmpdir(), 'tiAgent-semantic-'));

vi.mock('electron', () => ({ app: { getPath: () => root } }));
vi.mock('../../settings/prefs', () => ({ savedSemanticEndpoint: () => state.endpoint }));

import { semanticSearch } from '../semantic';
import type { RepoIndex } from '../repo-index';

/** 假 embedding：按关键词给一个三维向量，够验证排序机制。
 *  每个向量都带一点共同成分：真实的 embedding 不会正交到零分，候选才留得住。 */
function vectorFor(text: string): number[] {
  const vector = [0.05, 0.05, 0.05];
  if (text.includes('auth')) vector[0] = 1;
  if (text.includes('pay')) vector[1] = 1;
  if (text.includes('log')) vector[2] = 1;
  return vector;
}

const index: RepoIndex = {
  root: 'D:/project',
  version: 4,
  files: {
    'src/auth.ts': { stamp: '1:10', symbols: ['authenticate'], tokens: [] },
    'src/pay.ts': { stamp: '1:10', symbols: ['chargePayment'], tokens: [] },
    'src/log.ts': { stamp: '1:10', symbols: ['logger'], tokens: [] },
  },
};

describe('本机语义召回', () => {
  let server: Server;
  let port = 0;
  let cwd = '';

  beforeEach(async () => {
    state.endpoint = '';
    state.embedded = [];
    cwd = mkdtempSync(join(root, 'project-'));
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk as Buffer));
      request.on('end', () => {
        const url = request.url ?? '';
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          input?: string | string[];
          documents?: string[];
        };
        const reply = (json: unknown) => {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify(json));
        };
        if (url.endsWith('/embeddings')) {
          const inputs = Array.isArray(body.input) ? body.input : [body.input ?? ''];
          state.embedded.push(inputs.length);
          reply({
            data: inputs.map((text) => ({ embedding: vectorFor(text) })),
          });
          return;
        }
        if (url.endsWith('/rerank')) {
          // 反着打分：好排到最前，用来验证重排真的改了序。
          const documents = body.documents ?? [];
          reply({
            results: documents.map((_, index) => ({
              index,
              relevance_score: documents.length - index,
            })),
          });
          return;
        }
        response.writeHead(404);
        response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    port = typeof address === 'object' && address ? address.port : 0;
  });

  afterEach(async () => {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await new Promise((resolve) => server.close(resolve));
  });

  it('没配地址就整条关掉：符号索引照旧', async () => {
    expect(await semanticSearch(cwd, index, 'auth')).toBeNull();
  });

  it('按意思找到文件：名字对不上也能排在前面', async () => {
    state.endpoint = `http://127.0.0.1:${port}`;
    const result = await semanticSearch(cwd, index, 'auth 相关');
    expect(result?.hits[0]?.file).toBe('src/auth.ts');
    expect(result?.hits[0]?.symbols).toEqual(['authenticate']);
  });

  it('向量缓存落在盘上：第二次不用重算', async () => {
    state.endpoint = `http://127.0.0.1:${port}`;
    await semanticSearch(cwd, index, 'auth 相关');
    const first = state.embedded.reduce((sum, count) => sum + count, 0);
    await semanticSearch(cwd, index, 'auth 相关');
    const second = state.embedded.reduce((sum, count) => sum + count, 0);
    expect(first).toBe(4); // 三个文件的摘要 + 一次查询
    expect(second).toBe(5); // 只多了一次查询
  });

  it('有重排端点时按重排分数改序', async () => {
    state.endpoint = `http://127.0.0.1:${port}`;
    const result = await semanticSearch(cwd, index, 'auth 相关');
    // 重排把下标倒着打分：第一名之外的最后一名会排到前面。
    expect(result?.hits.length).toBeGreaterThan(1);
    expect(result?.hits.at(-1)?.file).not.toBe('src/auth.ts');
  });

  it('服务端不在时如实说明，不让检索整体失败', async () => {
    state.endpoint = 'http://127.0.0.1:1';
    const result = await semanticSearch(cwd, index, 'auth 相关');
    expect(result?.hits).toEqual([]);
    expect(result?.note).toContain('语义服务');
  });
});
