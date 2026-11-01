/**
 * 代码分析的 worker 池：批量符号抽取挪出主进程。
 *
 * 一个池子若干 worker，任务按批发下去，结果按文件归拢。
 * 调度交给 TaskQueue：并发上限、同一批文件不重复算、一个批次失败不拖垮其它批次。
 * worker 起不来（开发环境、平台不支持）就退回主进程同步算 —— 慢一点，但不能没有。
 */
import { cpus } from 'node:os';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { analyze, type AnalysisItem, type AnalysisResult } from './analysis-worker';
import { TaskQueue } from './task-queue';

/** worker 入口：打包后与主进程同目录（out/main/analysis-worker.cjs）。 */
function workerPath(): string | null {
  const candidates = [
    // 打包后与开发期：主进程和 worker 都在 out/main 下。
    join(__dirname, 'analysis-worker.cjs'),
    // 探针脚本打成单文件放在 .tools 下：往上一级就是仓库的 out/main。
    join(__dirname, '..', 'out', 'main', 'analysis-worker.cjs'),
    // 直接从源码跑（测试）：src/main/agent → 仓库根的 out/main。
    join(__dirname, '..', '..', '..', 'out', 'main', 'analysis-worker.cjs'),
  ];
  return candidates.find((path) => existsSync(path)) ?? null;
}

/** 池子大小：核数的一半，至少 1，最多 4 —— 别把机器打满。 */
const POOL_SIZE = Math.max(1, Math.min(4, Math.floor(cpus().length / 2) || 1));

/** 一批多少个文件。一次往返几十毫秒，批次太小大仓库光等往返就要好几秒。 */
const BATCH_SIZE = 128;

interface Pending {
  resolve: (results: AnalysisResult[]) => void;
}

let pool: Worker[] | null = null;
let failed = false;
const pending = new Map<number, Pending>();
let nextId = 1;
let nextWorker = 0;

/** 批次调度队列：同时在跑的批次数不超过 worker 个数。 */
const queue = new TaskQueue(POOL_SIZE);

function ensurePool(): Worker[] | null {
  if (failed) return null;
  if (pool) return pool;
  const path = workerPath();
  if (!path) {
    failed = true;
    console.warn('代码分析 worker 不在预期位置，改在主进程计算');
    return null;
  }
  try {
    pool = Array.from({ length: POOL_SIZE }, () => {
      const worker = new Worker(path);
      worker.on('message', (message: { id: number; results: AnalysisResult[] }) => {
        const entry = pending.get(message.id);
        if (!entry) return;
        pending.delete(message.id);
        entry.resolve(message.results);
      });
      worker.on('error', (error) => {
        // worker 崩了：这一批退回主进程算，不影响其它批次。
        failed = true;
        console.warn('代码分析 worker 异常，改在主进程计算', error);
        for (const entry of pending.values()) entry.resolve([]);
        pending.clear();
      });
      return worker;
    });
    return pool;
  } catch (error) {
    failed = true;
    console.warn('代码分析 worker 起不来，改在主进程计算', error);
    return null;
  }
}

/**
 * worker 池是不是真的起来了。
 *
 * 打包后 worker 在 asar 里，起不来时分析会静默退回主进程（结果照样对，只是慢）。
 * 冒烟与探针用它把这件事显式验出来：起不来要看得见，不能悄悄降级。
 */
export function analysisWorkerReady(): boolean {
  return ensurePool() !== null;
}

/** 把一批文件丢给某个 worker；worker 不接活时这批返回空，不抛。 */
function runBatch(workers: Worker[], batch: AnalysisItem[]): Promise<AnalysisResult[]> {
  return new Promise((resolve) => {
    const id = nextId++;
    const worker = workers[nextWorker++ % workers.length]!;
    pending.set(id, { resolve });
    try {
      // 轮转分配：随机分配会偶发把两批压到同一个 worker 上，那个 worker 排队、
      // 另一个空转（实测 10000 个文件差 10%）。
      worker.postMessage({ id, items: batch });
    } catch {
      pending.delete(id);
      resolve([]);
    }
  });
}

/**
 * 批量分析一批文件。
 *
 * @returns 每个输入文件一条结果：worker 不可用时退回主进程同步算，
 *          worker 中途挂掉导致少给结果时，缺的在主进程补算（索引不能缺文件）。
 */
export async function analyzeFiles(items: AnalysisItem[]): Promise<AnalysisResult[]> {
  if (items.length === 0) return [];
  const workers = ensurePool();
  if (!workers) return items.map(analyze);
  const batches: AnalysisItem[][] = [];
  for (let start = 0; start < items.length; start += BATCH_SIZE)
    batches.push(items.slice(start, start + BATCH_SIZE));
  const results = await Promise.all(
    batches.map((batch) =>
      queue.run(() => runBatch(workers, batch), {
        // 去重键：同一批文件重复排队只算一次（前台扫描与后台补全会撞上同一批）。
        key: batch.map((item) => item.path).join('|'),
      }),
    ),
  );
  const byFile = new Map(results.flat().map((result) => [result.file, result]));
  return items.map((item) => byFile.get(item.file) ?? analyze(item));
}

/** 收工：把 worker 停掉（应用退出时调用）。 */
export function closeAnalysisWorkers(): void {
  // 停掉 worker 后在途的批次不会有人回话了：先给个空结果，别让调用方一直等。
  for (const entry of pending.values()) entry.resolve([]);
  pending.clear();
  for (const worker of pool ?? []) void worker.terminate();
  pool = null;
  failed = false;
}
