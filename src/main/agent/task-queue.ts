/**
 * 异步任务队列：批量工作排队跑，不占着主进程。
 *
 * 主进程同时是 UI 线程与进程协调者（Electron 官方明确：长任务阻塞 main 会冻结整个应用），
 * 所以大仓库的符号抽取这类批量 CPU 工作要挪出去。队列本身管三件事：
 *
 * 1. **并发上限**：批量分析别把 CPU 与磁盘打满。
 * 2. **同键去重**：同一份分析不排两遍（索引与检索常常要同一份结果）。
 * 3. **错误隔离**：一个任务失败只让它自己失败，不拖垮整批。
 *
 * 任务本身跑在 worker 线程（见 analysis-worker.ts）：纯 JS 计算，不碰原生模块，
 * 符合 Node 官方对 worker_threads 的适用边界。
 */

/** 一个排队中的任务。 */
interface QueueEntry {
  key?: string;
  job: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

export interface TaskOptions {
  /** 去重键：同一个键同时只跑一份，后来者拿同一份结果。 */
  key?: string;
}

export class TaskQueue {
  private readonly pending: QueueEntry[] = [];
  /** 进行中的任务（含排队中的）：key → 同一个 promise，后来者直接复用。 */
  private readonly inflight = new Map<string, Promise<unknown>>();
  private active = 0;

  constructor(private readonly limit: number) {}

  /** 排队中的任务数（不含正在跑的）。 */
  get queued(): number {
    return this.pending.length;
  }

  /** 正在跑的任务数。 */
  get runningCount(): number {
    return this.active;
  }

  /** 跑一个任务：队列满了就排队，任务自己失败只影响自己。 */
  run<T>(job: () => Promise<T>, options: TaskOptions = {}): Promise<T> {
    const key = options.key;
    if (key) {
      const existing = this.inflight.get(key);
      if (existing) return existing as Promise<T>;
    }
    let settle!: (value: unknown) => void;
    let fail!: (error: unknown) => void;
    const promise = new Promise<T>((resolve, reject) => {
      settle = resolve as (value: unknown) => void;
      fail = reject;
    });
    if (key) this.inflight.set(key, promise as Promise<unknown>);
    this.pending.push({ key, job: job as () => Promise<unknown>, resolve: settle, reject: fail });
    this.pump();
    return promise;
  }

  /** 队列排空且没有在跑的任务。 */
  idle(): Promise<void> {
    if (this.active === 0 && this.pending.length === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (this.active === 0 && this.pending.length === 0) resolve();
        else setTimeout(check, 20);
      };
      check();
    });
  }

  private pump(): void {
    while (this.active < this.limit && this.pending.length > 0) {
      const entry = this.pending.shift()!;
      this.active += 1;
      void entry
        .job()
        .then(entry.resolve, entry.reject)
        .finally(() => {
          this.active -= 1;
          if (entry.key) this.inflight.delete(entry.key);
          this.pump();
        });
    }
  }
}
