/**
 * 本机语义召回：让「意思相近」的查询也能定位到文件。
 *
 * 靠用户自带的推理服务（llama-server 之类）的两个端点：
 * - embedding 端点（OpenAI 兼容的 `/v1/embeddings`）：把查询与每个文件的符号摘要变成向量，
 *   按余弦相似度排序 —— 符号倒排索引认不出的那一半（名字对不上但说的是同一件事）由它补上；
 * - rerank 端点（llama.cpp 的 `--rerank` 模型服务 `/v1/rerank`）：对候选重排，把最贴题的放前面。
 *
 * 没配地址就整条路关掉：符号倒排索引照旧，既有行为一个字不变。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { savedSemanticEndpoint } from '../settings/prefs';
import { isLoopbackUrl } from '../../shared/llm';
import { repoIndexCacheDirectory } from '../cache-dir';
import { offlineMode } from './offline';
import type { RepoIndex } from './repo-index';
import { pruneCacheFiles } from './repo-index';

const EMBED_TIMEOUT_MS = 20_000;
const RERANK_TIMEOUT_MS = 20_000;
/** 一批送多少条文本：一次往返算一批，批太大服务端要算很久，批太小往返次数多。 */
const EMBED_BATCH = 16;
/** 建向量索引的时间预算：超了就用已经建好的那部分，剩下的下次再补。 */
const BUILD_BUDGET_MS = 8000;
/** 一次最多给多少个文件算向量：再多的先不建。 */
const MAX_FILES = 400;

/** 向量缓存格式版本：缓存结构变了就整份作废。 */
const VECTOR_VERSION = 1;

interface VectorCache {
  version: number;
  /** 建缓存时用的服务地址：换了地址就重建（不同模型的向量不能混用）。 */
  endpoint: string;
  /** 每个文件：文件指纹 + 向量。 */
  files: Record<string, { stamp: string; vector: number[] }>;
}

export interface SemanticHit {
  file: string;
  score: number;
  symbols: string[];
}

export interface SemanticResult {
  hits: SemanticHit[];
  /** 索引没建完、服务端没给向量等说明（如实告诉调用方，别让模型以为「没有相关文件」）。 */
  note?: string;
}

/** 向量缓存与仓库索引放同一个目录，按项目路径散列分文件。 */
function cachePath(root: string): string {
  const key = createHash('sha256').update(root).digest('hex').slice(0, 16);
  return join(repoIndexCacheDirectory(), `${key}.vectors.json`);
}

/** 文件的语义摘要：路径 + 它定义的符号。仓库地图里就是这一行，嵌它不用额外读文件。 */
function digestOf(file: string, symbols: string[]): string {
  return `${file}：${symbols.join('、')}`;
}

function readCache(root: string, endpoint: string): VectorCache {
  const empty: VectorCache = { version: VECTOR_VERSION, endpoint, files: {} };
  try {
    const parsed = JSON.parse(readFileSync(cachePath(root), 'utf8')) as VectorCache;
    if (parsed.version === VECTOR_VERSION && parsed.endpoint === endpoint) return parsed;
  } catch {
    // 缓存坏了就重建。
  }
  return empty;
}

function writeCache(root: string, cache: VectorCache): void {
  const path = cachePath(root);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(cache), 'utf8');
  // 向量表与索引表共用一个目录、一份配额：不跟着裁剪就会一直涨。
  pruneCacheFiles(dirname(path));
}

/** 余弦相似度：长度不同就按短的那个算（不同模型的向量本来也不该混用）。 */
export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let left = 0;
  let right = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    dot += a[i]! * b[i]!;
    left += a[i]! * a[i]!;
    right += b[i]! * b[i]!;
  }
  if (!left || !right) return 0;
  return dot / Math.sqrt(left * right);
}

/** 向量化：OpenAI 兼容的 embedding 端点。 */
async function embedAt(url: string, texts: string[]): Promise<number[][]> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // 端点认单条就发单条：一条输入是所有实现都认的形状。
    body: JSON.stringify({ input: texts.length === 1 ? texts[0] : texts }),
    signal: AbortSignal.timeout(EMBED_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = (await response.json()) as { data?: { embedding?: unknown }[] };
  const vectors = (payload.data ?? []).map((item) => item.embedding);
  if (!vectors.length || !vectors.every((vector) => Array.isArray(vector)))
    throw new Error('返回里没有向量');
  return vectors as number[][];
}

/**
 * 批量向量化。
 *
 * 批量是快路径，但有的服务端只认单条输入 —— 批量失败就退回一条一条发，
 * 慢一点也比没有强。
 */
export async function embed(endpoint: string, texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  const urls = [`${endpoint}/v1/embeddings`, `${endpoint}/embeddings`];
  let lastError = '';
  for (const url of urls) {
    try {
      const vectors = await embedAt(url, texts);
      if (vectors.length === texts.length) return vectors;
      lastError = '返回的向量条数对不上';
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  const out: number[][] = [];
  for (const text of texts) {
    let vector: number[] | undefined;
    for (const url of urls) {
      try {
        [vector] = await embedAt(url, [text]);
        break;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    if (!vector) throw new Error(lastError || '语义服务没有返回向量');
    out.push(vector);
  }
  return out;
}

/**
 * 重排：llama.cpp 的 `--rerank` 模型服务。
 *
 * 服务端没这个端点就返回 null —— 不重排也是一种正确结果，不该让检索整体失败。
 */
export async function rerank(
  endpoint: string,
  query: string,
  documents: string[],
): Promise<number[] | null> {
  if (!documents.length) return null;
  for (const url of [`${endpoint}/v1/rerank`, `${endpoint}/rerank`]) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, documents }),
        signal: AbortSignal.timeout(RERANK_TIMEOUT_MS),
      });
      if (!response.ok) continue;
      const payload = (await response.json()) as {
        results?: { index?: number; relevance_score?: number }[];
      };
      if (!Array.isArray(payload.results)) continue;
      const scores = new Array<number>(documents.length).fill(0);
      for (const item of payload.results) {
        const at = item.index ?? -1;
        if (at >= 0 && at < scores.length) scores[at] = item.relevance_score ?? 0;
      }
      return scores;
    } catch {
      // 试下一个地址。
    }
  }
  return null;
}

/**
 * 语义召回：按「意思」找文件。
 *
 * 没配地址就返回 null —— 整条路关掉，符号索引照旧。
 * 首次调用要把项目的向量建出来，受时间预算限制：建不完就用建好的那部分并说明，
 * 下次再补（跟仓库索引那套「不完整就如实说」是一个路子）。
 */
export async function semanticSearch(
  root: string,
  index: RepoIndex,
  query: string,
  limit = 8,
): Promise<SemanticResult | null> {
  const endpoint = savedSemanticEndpoint();
  if (!endpoint) return null;
  // 离线模式：只用本机语义服务。查询文本要发出去，云端地址一律不连。
  if (offlineMode() && !isLoopbackUrl(endpoint))
    return { hits: [], note: '离线模式下语义召回只用本机地址，云端地址已跳过' };
  const cache = readCache(root, endpoint);
  const files = Object.entries(index.files).filter(([, entry]) => entry.symbols.length > 0);
  const stale = files
    .filter(([file, entry]) => cache.files[file]?.stamp !== entry.stamp)
    .slice(0, MAX_FILES);
  let note: string | undefined;
  if (stale.length) {
    const deadline = Date.now() + BUILD_BUDGET_MS;
    for (let i = 0; i < stale.length; i += EMBED_BATCH) {
      if (Date.now() > deadline) {
        note = `语义索引只建了一部分（还有 ${stale.length - i} 个文件没算向量）`;
        break;
      }
      const batch = stale.slice(i, i + EMBED_BATCH);
      try {
        const vectors = await embed(
          endpoint,
          batch.map(([file, entry]) => digestOf(file, entry.symbols)),
        );
        batch.forEach(([file, entry], at) => {
          cache.files[file] = { stamp: entry.stamp, vector: vectors[at]! };
        });
      } catch (error) {
        note = `语义服务没给出向量（${error instanceof Error ? error.message : String(error)}）`;
        break;
      }
    }
    writeCache(root, cache);
  }
  let queryVector: number[] | undefined;
  try {
    const vectors = await embed(endpoint, [query]);
    queryVector = vectors[0];
  } catch (error) {
    return {
      hits: [],
      note: `语义服务没给出向量（${error instanceof Error ? error.message : String(error)}）`,
    };
  }
  if (!queryVector) return { hits: [], note: '语义服务没有返回查询向量' };
  const hits = Object.entries(cache.files)
    .map(([file, entry]) => ({
      file,
      score: cosine(queryVector, entry.vector),
      symbols: index.files[file]?.symbols ?? [],
    }))
    .filter((hit) => hit.symbols.length > 0 && hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  // 有重排模型就让它把最贴题的放前面；没有就按余弦相似度。
  const scores = await rerank(
    endpoint,
    query,
    hits.map((hit) => digestOf(hit.file, hit.symbols)),
  );
  if (scores) {
    // 先把分数跟命中绑好再排：边排边 indexOf 拿到的是正在挪动的下标。
    const paired = hits.map((hit, at) => ({ hit, score: scores[at] ?? 0 }));
    paired.sort((a, b) => b.score - a.score);
    hits.length = 0;
    hits.push(...paired.map((item) => item.hit));
  }
  return { hits, ...(note ? { note } : {}) };
}
