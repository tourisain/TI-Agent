/**
 * 仓库级索引：跨文件、跨模块的代码关联检索。
 *
 * 做法：读一遍源文件 → 抽出符号定义与文件里出现的标识符 → 建倒排表
 * （符号 → 定义它的文件，标识符 → 提到它的文件）。索引落盘并按 mtime+size 增量更新，
 * 第二次开同一个项目直接读缓存，冷启动几乎为零。
 *
 * 索引是给模型做「渐进式揭露」用的：先知道仓库里有什么、在哪里、谁引用了谁，
 * 再决定读哪几个文件 —— 而不是让它一轮轮 grep 试探、每次只拿一个文件。
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { excluded, projectFilePaths } from './changes';
import { repoIndexCacheDirectory } from '../cache-dir';
import { LANGUAGE_BY_EXTENSION, IDENTIFIER_LIKE, STOP_WORDS } from './analysis-rules';
import { analyzeFiles } from './analysis';

interface IndexFile {
  /** mtime+size：变了才重新抽符号与标识符。 */
  stamp: string;
  /** 文件里定义的符号。 */
  symbols: string[];
  /** 文件里出现的标识符（去重、限长）。 */
  tokens: string[];
}

export interface RepoIndex {
  /** 项目根目录。 */
  root: string;
  /** 抽取引擎版本：规则变了就整份重建，别拿旧缓存凑合。 */
  version: number;
  files: Record<string, IndexFile>;
  /** 索引不完整时的说明（仓库过大被截断等），要如实告诉用户。 */
  warning?: string;
}

/** 抽取引擎版本。改动符号规则或标识符规则时 +1，旧缓存整份作废。 */
const INDEX_VERSION = 4;

/**
 * 缓存刚写过（30 秒内）就直接用，不再逐个文件 stat 核对。
 *
 * 核对要按文件数分批 stat：本仓库 827 个源文件约 42 ms，而索引只增不减，
 * 晚半分钟看到新符号的代价远小于每次检索都付这笔钱。与检索侧 30 秒有效期同一口径。
 * shortcut: 30 秒内新增/改动的符号命不中，要更实时就调小。
 */
const INDEX_FRESH_MS = 30_000;

/** 攒多少个变过的文件才给 worker 跑一趟：一次往返几十毫秒，批次太小大仓库要多花好几秒。 */
const WORKER_BATCH = 128;

/** 索引缓存目录：按项目路径散列分文件，换项目不互相覆盖。 */
function cachePath(root: string): string {
  const key = createHash('sha256').update(root).digest('hex').slice(0, 16);
  return join(repoIndexCacheDirectory(), `${key}.json`);
}

function stampOf(path: string, mtimeMs: number, size: number): string {
  return `${Math.round(mtimeMs)}:${size}`;
}

/**
 * 文件清单的进程内记忆（短 TTL）。
 *
 * 列一次清单要 spawn 一次 git（一百毫秒上下），而一次操作里会问好几次：
 * 建索引、刷新索引、出仓库地图。索引本来就是检索缓存（检索侧另有 30 秒有效期），
 * 清单晚几秒不算什么 —— 变更检测那条路不用这份记忆，它要的是准的清单。
 */
const FILE_LIST_TTL_MS = 5000;
const fileLists = new Map<string, { at: number; paths: string[] }>();

async function cachedFilePaths(root: string): Promise<string[]> {
  const cached = fileLists.get(root);
  if (cached && Date.now() - cached.at < FILE_LIST_TTL_MS) return cached.paths;
  const paths = await projectFilePaths(root).catch(() => [] as string[]);
  // 项目开得多了就把最早的挤掉：记忆表不该一直长。
  if (fileLists.size >= 32) {
    const oldest = fileLists.keys().next().value;
    if (oldest) fileLists.delete(oldest);
  }
  fileLists.delete(root);
  fileLists.set(root, { at: Date.now(), paths });
  return paths;
}

/**
 * 取（并在需要时更新）项目索引。
 *
 * 命中缓存时只重新解析变动过的文件；没有缓存就全量扫一遍。
 * files 可以显式给出（测试与内部复用），不给就按 git ls-files / rg 列。
 */
export async function repoIndex(
  cwd: string,
  files?: string[],
  options: { deadline?: number; background?: boolean } = {},
): Promise<RepoIndex> {
  const root = cwd;
  const listed = files ?? (await cachedFilePaths(root));
  const source = listed.filter(
    (file) =>
      LANGUAGE_BY_EXTENSION[file.split('.').pop()?.toLowerCase() ?? ''] &&
      // 构建产物与依赖不进索引：它们体积大、符号多，对定位代码没帮助。
      !file.split('/').some((part) => excluded.has(part)),
  );
  let cached: RepoIndex = { root, version: INDEX_VERSION, files: {} };
  let fresh = false;
  const path = cachePath(root);
  try {
    if (existsSync(path)) {
      const age = Date.now() - statSync(path).mtimeMs;
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as RepoIndex;
      if (parsed.root === root && parsed.version === INDEX_VERSION) {
        cached = parsed;
        // 调用方显式给了清单就走核对：那是「按这份清单看」，不能拿旧缓存顶。
        fresh = files === undefined && age < INDEX_FRESH_MS;
      }
    }
  } catch {
    // 缓存坏了就重建。
  }
  if (fresh) return cached;
  const next: RepoIndex = { root, version: INDEX_VERSION, files: {} };
  // 分批并发：串行 stat + 全文读在大仓库上是分钟级；一批 64 个并发后同一份工作几十毫秒。
  const BATCH = 64;
  let scanned = 0;
  let skipped = 0;
  // 预算用尽时还没扫到的文件：交给后台补。全量扫完时这里保持空 —— 否则后台会把
  // 刚扫完的整份文件再扫一遍，冷建的时间直接翻倍。
  let pending: string[] = [];
  // 重算的文件攒够一批再交给 worker：一次往返几十毫秒，批次太小大仓库光等往返就要好几秒。
  const stale: { file: string; stamp: string }[] = [];
  const flushing: Promise<void>[] = [];
  // 这次真正重算了多少个文件：一个都没重算说明索引没变，不必重写缓存。
  let recomputed = 0;
  // 不 await：主进程接着 stat 下一批，worker 在别的线程同时把符号抽完。
  // 任务队列限着同时在跑的批次数，机器不会被这几千个文件压垮。
  const flush = () => {
    if (stale.length === 0) return Promise.resolve();
    const batch = stale.splice(0, stale.length);
    return scanFiles(root, batch).then((entries) => {
      for (const { file, entry } of entries) {
        next.files[file] = entry;
        scanned += 1;
        recomputed += 1;
      }
    });
  };
  for (let start = 0; start < source.length; start += BATCH) {
    // 时间预算用尽就收手：已扫到的部分照常可用，剩下的交给后台补。
    if (options.deadline !== undefined && Date.now() > options.deadline) {
      skipped += source.length - start;
      pending = source.slice(start);
      break;
    }
    const batch = source.slice(start, start + BATCH);
    // 先 stat（异步 I/O，主线程不阻塞），再把要重算的文件一批交给 worker 抽取符号。
    const stamped = await Promise.all(
      batch.map(async (file) => {
        try {
          const info = await stat(join(root, file));
          return { file, stamp: stampOf(file, info.mtimeMs, info.size) };
        } catch {
          // 文件没了或读不到：这次先不收它。
          return null;
        }
      }),
    );
    for (const item of stamped) {
      if (!item) continue;
      const previous = cached.files[item.file];
      if (previous && previous.stamp === item.stamp) {
        next.files[item.file] = previous;
        scanned += 1;
        continue;
      }
      stale.push(item);
    }
    if (stale.length >= WORKER_BATCH) flushing.push(flush());
  }
  flushing.push(flush());
  await Promise.all(flushing);
  if (skipped > 0)
    next.warning = `仓库较大，只索引了 ${scanned} 个文件，其余 ${skipped} 个正在后台补全`;
  // 写缓存时**合并**已有的条目：这次的索引可能只是部分（比如开了时间预算），
  // 直接覆盖会把上一次的全量索引弄丢，检索就会大面积漏命中。
  // 这次没重算过任何文件 → 合并结果与缓存一致，不必重写整份。
  // 清单就是权威：这次列出来的文件之外，索引里的条目要么被删了、要么改了名，
  // 留着它们 search_code 会返回不存在的路径。原来只增不删，删掉的文件永远查得到。
  const merged = mergeIndex(cached, next, new Set(source));
  if (recomputed > 0 || next.warning !== cached.warning || merged.removed > 0)
    writeCache(path, merged.index);
  // 预算用尽不意味着放弃：剩下的文件在后台扫完并回写缓存，下次开会话就是全量。
  if (pending.length > 0 && options.background !== false)
    scheduleBackgroundScan(root, pending, cached);
  return next;
}

/**
 * 合并两个索引：新的优先，旧的条目保留（部分索引不能覆盖全量索引）。
 *
 * `alive` 是这次列出的文件清单：不在里面的旧条目直接丢掉。没有它（后台补扫那种
 * 只知道一部分的场合）就保持旧行为，只增不删。
 */
function mergeIndex(
  base: RepoIndex,
  update: RepoIndex,
  alive?: Set<string>,
): { index: RepoIndex; removed: number } {
  const files: Record<string, IndexFile> = { ...update.files };
  let removed = 0;
  for (const [file, entry] of Object.entries(base.files)) {
    if (file in files) continue;
    if (alive && !alive.has(file)) {
      removed += 1;
      continue;
    }
    files[file] = entry;
  }
  return { index: { ...update, files }, removed };
}

/** 批量抽符号：把路径丢给 worker，读取与扫描都在别的线程，主进程不占 CPU。 */
async function scanFiles(
  root: string,
  items: { file: string; stamp: string }[],
): Promise<{ file: string; entry: IndexFile }[]> {
  const analyzed = await analyzeFiles(
    items.map((item) => ({ file: item.file, path: join(root, item.file) })),
  );
  const byFile = new Map(analyzed.map((result) => [result.file, result]));
  return items.map((item) => ({
    file: item.file,
    entry: {
      stamp: item.stamp,
      symbols: byFile.get(item.file)?.symbols ?? [],
      tokens: byFile.get(item.file)?.tokens ?? [],
    },
  }));
}

/** 索引缓存最多留这么多份：每份都是全量符号表，项目多了会一直涨。 */
const CACHE_FILES_LIMIT = 50;

/**
 * 缓存目录的总字节上限：份数上限管不住大文件（一份符号表、向量表都可能几 MB）。
 * shortcut: 64 MB，超了先删最旧的；真嫌不够用就调这里。
 */
const CACHE_BYTES_LIMIT = 64 * 1024 * 1024;

/** 一份缓存文件的大小与时间。 */
export interface CacheFileInfo {
  path: string;
  size: number;
  mtime: number;
}

/**
 * 挑出该删的缓存文件：份数与字节两道闸，最新的那份永远留着（可能刚写进去）。
 * 纯函数 —— 上限当参数传，好测。
 */
export function cacheFilesToRemove(
  files: CacheFileInfo[],
  filesLimit: number,
  bytesLimit: number,
): Set<string> {
  const sorted = [...files].sort((a, b) => a.mtime - b.mtime);
  const newest = sorted[sorted.length - 1];
  const kept = new Set(sorted.slice(-filesLimit).map((file) => file.path));
  let keptBytes = sorted.reduce((sum, file) => (kept.has(file.path) ? sum + file.size : sum), 0);
  for (const file of sorted) {
    if (keptBytes <= bytesLimit) break;
    if (!kept.has(file.path) || file.path === newest?.path) continue;
    kept.delete(file.path);
    keptBytes -= file.size;
  }
  return new Set(sorted.filter((file) => !kept.has(file.path)).map((file) => file.path));
}

/**
 * 缓存写多之后删最旧的：只增不减的缓存迟早把磁盘吃满。
 * 份数与字节两道闸，最新的那份永远留着（可能刚写进去）。
 */
export function pruneCacheFiles(directory: string): void {
  try {
    const files = readdirSync(directory)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const path = join(directory, name);
        const stat = statSync(path);
        return { path, mtime: stat.mtimeMs, size: stat.size };
      });
    for (const path of cacheFilesToRemove(files, CACHE_FILES_LIMIT, CACHE_BYTES_LIMIT))
      rmSync(path, { force: true });
  } catch {
    // 裁剪失败就让它留着：多几份缓存只是占地方，删错了才是事。
  }
}

/** 写索引缓存。 */
function writeCache(path: string, index: RepoIndex): void {
  try {
    const directory = repoIndexCacheDirectory();
    mkdirSync(directory, { recursive: true });
    writeFileSync(path, JSON.stringify(index));
    pruneCacheFiles(directory);
  } catch {
    // 缓存写不进去不影响本次使用。
  }
}

/** 后台补全：同一个项目同时只跑一个（不同项目可以各自补）。 */
const backgroundScans = new Map<string, Promise<void>>();

/**
 * 后台把剩下的文件扫完并合并进缓存。
 *
 * 前台只用 1.5 秒等索引，其余交给后台；补完的缓存下次直接命中，
 * 大仓库因此只慢一次，而不是每轮都慢。
 */
function scheduleBackgroundScan(root: string, files: string[], cached: RepoIndex): void {
  if (backgroundScans.has(root)) return;
  const path = cachePath(root);
  backgroundScans.set(
    root,
    (async () => {
      // 从最新的缓存起步：前台这一轮扫到的部分已经写进去了，不能被覆盖掉。
      let merged: RepoIndex = { ...cached, files: { ...cached.files } };
      try {
        if (existsSync(path)) {
          const parsed = JSON.parse(readFileSync(path, 'utf8')) as RepoIndex;
          if (parsed.root === root && parsed.version === INDEX_VERSION)
            merged = { ...parsed, files: { ...parsed.files } };
        }
      } catch {
        // 缓存坏了就按手里的那份来。
      }
      const BATCH = WORKER_BATCH;
      for (let start = 0; start < files.length; start += BATCH) {
        const batch = files.slice(start, start + BATCH);
        const stamped = await Promise.all(
          batch.map(async (file) => {
            try {
              const info = await stat(join(root, file));
              return { file, stamp: stampOf(file, info.mtimeMs, info.size) };
            } catch {
              return null;
            }
          }),
        );
        const stale = stamped.filter(
          (item): item is { file: string; stamp: string } =>
            item !== null && merged.files[item.file]?.stamp !== item.stamp,
        );
        // 重算的一批交给 worker：CPU 不占主进程。
        for (const { file, entry } of await scanFiles(root, stale)) {
          merged.files[file] = entry;
        }
        // 边扫边存：中途退出也不丢已完成的部分。
        writeCache(path, merged);
      }
    })()
      .catch(() => {
        // 后台失败不影响前台使用。
      })
      .finally(() => {
        backgroundScans.delete(root);
      }),
  );
}

/** 索引时间预算：开会话时最多多等这么久，超时用已扫到的部分。 */
export const INDEX_BUDGET_MS = 1500;

/**
 * 刷新一次仓库索引（有时间预算）：压缩前用，让压缩后的检索拿得到最新符号。
 *
 * 刷不动就算了 —— 压缩照常做，别让索引拖住用户的操作。
 */
export async function refreshRepoIndex(cwd: string): Promise<void> {
  try {
    // 清单由 repoIndex 自己列（带记忆）：这里再列一次就是白 spawn 一次 git。
    await repoIndex(cwd, undefined, { deadline: Date.now() + INDEX_BUDGET_MS });
  } catch {
    // 刷新失败不影响压缩。
  }
}

export interface CodeHit {
  file: string;
  /** 命中的符号（定义处是符号本身，引用处是文件里提到的标识符）。 */
  symbol: string;
  kind: '定义' | '引用';
}

/** 从查询串里取出可能的标识符（点号路径按段拆开：`Foo.bar` → Foo、bar）。 */
function queryTokens(query: string): string[] {
  return [
    ...new Set(
      (query.match(/[A-Za-z_$][\w$]{2,}/g) ?? []).filter(
        (token) => !STOP_WORDS.has(token) && IDENTIFIER_LIKE.test(token),
      ),
    ),
  ];
}

/**
 * 按符号或关键字检索：先精确匹配定义与引用，一个都没命中时退回子串近似匹配。
 *
 * 近似匹配是「缺页纠错」：模型找的东西索引里没有时，也要给出最接近的候选，
 * 让它知道该往哪个方向找，而不是只回一句「没找到」。
 */
export function searchIndex(index: RepoIndex, query: string, limit = 20): CodeHit[] {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return [];
  const exact: CodeHit[] = [];
  const seen = new Set<string>();
  const push = (hit: CodeHit) => {
    const key = `${hit.kind}:${hit.file}:${hit.symbol}`;
    if (seen.has(key)) return;
    seen.add(key);
    exact.push(hit);
  };
  for (const token of tokens) {
    for (const [file, entry] of Object.entries(index.files)) {
      if (entry.symbols.includes(token)) push({ file, symbol: token, kind: '定义' });
    }
  }
  for (const token of tokens) {
    for (const [file, entry] of Object.entries(index.files)) {
      if (entry.symbols.includes(token)) continue;
      if (entry.tokens.includes(token)) push({ file, symbol: token, kind: '引用' });
    }
  }
  if (exact.length > 0) return exact.slice(0, limit);
  // 一个都没命中：子串近似，给模型一个方向。
  const lower = tokens.map((token) => token.toLowerCase());
  const near: CodeHit[] = [];
  for (const [file, entry] of Object.entries(index.files)) {
    for (const symbol of entry.symbols) {
      const name = symbol.toLowerCase();
      if (lower.some((token) => name.includes(token) || token.includes(name)))
        near.push({ file, symbol, kind: '定义' });
    }
  }
  return near.slice(0, limit);
}

/** 索引覆盖的文件数（诊断用）。 */
export function indexSize(index: RepoIndex): number {
  return Object.keys(index.files).length;
}
