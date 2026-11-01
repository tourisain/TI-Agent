/**
 * unified patch 生成。
 *
 * 为什么不直接用 `createTwoFilesPatch`：它内部超时**不抛错**，而是返回一个被截断的
 * 残缺 patch —— 界面照常渲染，用户看不出差异只算了一半。自己拼一遍就能拿到超时信号，
 * 超时如实降级（不给残缺结果，改成「仍可读取前后文本」）。
 *
 * 顺带的好处：只输出改动点附近的上下文，patch 本身就更小。
 */
import { diffLines } from 'diff';

/** 一行补丁操作。 */
type PatchOp = {
  kind: 'ctx' | 'add' | 'del';
  text: string;
  oldLine: number | null;
  newLine: number | null;
};

export interface PatchResult {
  /** unified patch 文本；超时或无改动时为 null。 */
  patch: string | null;
  /** 差异计算是否超时（超时说明结果不完整，不能当完整差异用）。 */
  timedOut: boolean;
}

/** 默认上下文行数：与 git 一致。 */
const DEFAULT_CONTEXT = 3;
/** 默认差异计算预算（毫秒）。 */
const DEFAULT_TIMEOUT = 100;

export function buildUnifiedPatch(
  oldText: string,
  newText: string,
  options: {
    oldName: string;
    newName: string;
    context?: number;
    timeout?: number;
  },
): PatchResult {
  const context = options.context ?? DEFAULT_CONTEXT;
  const changes = diffLines(oldText, newText, { timeout: options.timeout ?? DEFAULT_TIMEOUT });
  // diff 包超时时不抛错，而是返回 undefined（算了一半的结果被丢掉）。
  // createTwoFilesPatch 拿到 undefined 还会照样拼出一份残缺 patch —— 界面看不出差异只算了一半。
  if (!changes || (changes as { timeout?: boolean }).timeout)
    return { patch: null, timedOut: true };

  const ops: PatchOp[] = [];
  for (const change of changes) {
    const kind = change.added ? 'add' : change.removed ? 'del' : 'ctx';
    const lines = change.value.split('\n');
    // 中间段的 value 以换行结尾，split 会多出一个空元素。
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    for (const text of lines) ops.push({ kind, text, oldLine: null, newLine: null });
  }
  if (ops.length === 0) return { patch: null, timedOut: false };

  let oldLine = 1;
  let newLine = 1;
  for (const op of ops) {
    op.oldLine = op.kind === 'add' ? null : oldLine;
    op.newLine = op.kind === 'del' ? null : newLine;
    if (op.kind !== 'add') oldLine += 1;
    if (op.kind !== 'del') newLine += 1;
  }

  // 变更簇：连续的增删行算一处改动。
  const clusters: number[][] = [];
  let current: number[] = [];
  ops.forEach((op, index) => {
    if (op.kind === 'ctx') {
      if (current.length) clusters.push(current);
      current = [];
      return;
    }
    current.push(index);
  });
  if (current.length) clusters.push(current);
  if (clusters.length === 0) return { patch: null, timedOut: false };

  // 每簇前后各留 context 行上下文；挨得近的簇合并成一个 hunk。
  const hunks: { start: number; end: number }[] = [];
  for (const cluster of clusters) {
    const start = Math.max(0, cluster[0]! - context);
    const end = Math.min(ops.length - 1, cluster[cluster.length - 1]! + context);
    const last = hunks[hunks.length - 1];
    if (last && start <= last.end + 1 + context) last.end = Math.max(last.end, end);
    else hunks.push({ start, end });
  }

  const lines = [`--- a/${options.oldName}`, `+++ b/${options.newName}`];
  for (const hunk of hunks) {
    const rows = ops.slice(hunk.start, hunk.end + 1);
    const oldCount = rows.filter((row) => row.kind !== 'add').length;
    const newCount = rows.filter((row) => row.kind !== 'del').length;
    const oldStart = rows.find((row) => row.oldLine !== null)?.oldLine ?? 0;
    const newStart = rows.find((row) => row.newLine !== null)?.newLine ?? 0;
    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const row of rows) {
      const prefix = row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' ';
      lines.push(prefix + row.text);
    }
  }
  return { patch: lines.join('\n'), timedOut: false };
}
