// unified patch 的只读呈现：按改动点分段，默认只显示改动的行，上下文折叠；
// 改动点之间可跳转。行级数据来自 shared/diff 的解析，长 diff 分页，
// 避免小体积、多行文件一次创建大量 DOM；长行横向滚动。
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { parseUnifiedPatchHunks, type DiffRow } from '../../../shared/diff';
import { Button } from '@/components/ui/button';
import { t } from '../../app/i18n';

// 每页约 500 个元素，限制渲染量且保留足够的上下文。
const PAGE_ROWS = 500;

const rowBackground: Record<string, string> = {
  hunk: 'bg-field text-ink-3',
  add: 'bg-green-tint',
  del: 'bg-red-tint',
  context: '',
};

const rowText: Record<string, string> = {
  hunk: 'text-ink-3',
  add: 'text-green',
  del: 'text-red',
  context: '',
};

/** 展示行：补丁里的一行，或一条「展开上下文」的占位。 */
type DisplayRow =
  | { kind: DiffRow['kind']; row: DiffRow; hunk: number }
  | { kind: 'fold'; hunk: number; count: number };

export const DiffView = memo(function DiffView({ patch }: { patch: string }) {
  const hunks = useMemo(() => parseUnifiedPatchHunks(patch), [patch]);
  // 单个改动点被展开（上下文行放出来）。
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  // 全局开关：把所有上下文都放出来。
  const [showContext, setShowContext] = useState(false);
  const [page, setPage] = useState(0);
  // 当前改动点（全局序号），跳转时高亮定位。
  const [cursor, setCursor] = useState(0);
  const viewRef = useRef<HTMLDivElement>(null);

  // patch 换了：页码、折叠与游标回到起点。
  useEffect(() => {
    setExpanded(new Set());
    setShowContext(false);
    setPage(0);
    setCursor(0);
  }, [patch]);

  // 展示行序列：默认只给改动行，上下文折叠成一行占位。
  const { rows, starts } = useMemo(() => {
    const rows: DisplayRow[] = [];
    const starts: number[] = [];
    hunks.forEach((hunk, index) => {
      starts.push(rows.length);
      rows.push({
        kind: 'hunk',
        hunk: index,
        row: { kind: 'hunk', oldLine: null, newLine: null, text: hunk.header },
      });
      for (const row of hunk.changed) rows.push({ kind: row.kind, row, hunk: index });
      if (hunk.context.length === 0) return;
      if (showContext || expanded.has(index))
        for (const row of hunk.context) rows.push({ kind: 'context', row, hunk: index });
      else rows.push({ kind: 'fold', hunk: index, count: hunk.context.length });
    });
    return { rows, starts };
  }, [hunks, expanded, showContext]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_ROWS));
  const start = page * PAGE_ROWS;
  const visible = rows.slice(start, start + PAGE_ROWS);

  /** 跳到第 n 个改动点：翻到它所在的页并把它滚进视野。 */
  const goto = (index: number) => {
    const next = Math.max(0, Math.min(hunks.length - 1, index));
    setCursor(next);
    setPage(Math.floor((starts[next] ?? 0) / PAGE_ROWS));
    requestAnimationFrame(() => {
      // scrollIntoView 在 jsdom 里没有这个方法，用可选调用免得整段崩掉。
      viewRef.current
        ?.querySelector(`[data-hunk="${next}"]`)
        ?.scrollIntoView?.({ block: 'center' });
    });
  };

  return (
    <div ref={viewRef}>
      {hunks.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-2 text-xs text-ink-3">
          <Button
            disabled={cursor === 0}
            onClick={() => goto(cursor - 1)}
            size="sm"
            variant="outline"
          >
            {t('auto.256af965', '上一处改动')}
          </Button>
          <span role="status">
            {t('auto.4ee6af92', '第 {{0}} / {{1}} 处', { 0: cursor + 1, 1: hunks.length })}
          </span>
          <Button
            disabled={cursor === hunks.length - 1}
            onClick={() => goto(cursor + 1)}
            size="sm"
            variant="outline"
          >
            {t('auto.b8e7b9db', '下一处改动')}
          </Button>
          <label className="ml-auto flex items-center gap-1.5">
            <input
              checked={showContext}
              onChange={(event) => setShowContext(event.target.checked)}
              type="checkbox"
            />
            {t('auto.6531249b', '显示上下文')}
          </label>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center gap-2 px-3 pb-2 text-xs text-ink-3">
          <Button
            size="sm"
            variant="outline"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {t('auto.c9b9ae7a', '上一页')}
          </Button>
          <span role="status">
            {t('auto.4a29821d', '第 {{0}} / {{1}} 页 · 共 {{2}} 行', {
              0: page + 1,
              1: pages,
              2: rows.length,
            })}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={page + 1 === pages}
            onClick={() => setPage(page + 1)}
          >
            {t('auto.8a8542f6', '下一页')}
          </Button>
        </div>
      )}
      <div
        aria-label={t('auto.8764e343', '文件差异')}
        className="min-w-0 overflow-x-auto font-mono text-2xs leading-5"
        role="table"
      >
        {visible.map((item, index) =>
          item.kind === 'fold' ? (
            <button
              className="w-full px-4 py-0.5 text-left text-ink-3 hover:bg-hover"
              key={`fold-${item.hunk}`}
              onClick={() => setExpanded((previous) => new Set(previous).add(item.hunk))}
              type="button"
            >
              {t('auto.ac879c08', '⋯ 展开上下文（{{0}} 行）', { 0: item.count })}
            </button>
          ) : (
            <DiffRowView hunk={item.hunk} key={`${item.hunk}-${index}`} row={item.row} />
          ),
        )}
      </div>
    </div>
  );
});

/** 单行：只随自己的内容变化重渲，翻页与折叠时不牵连其它行。 */
const DiffRowView = memo(function DiffRowView({ hunk, row }: { hunk: number; row: DiffRow }) {
  return (
    <div
      className={`flex min-w-max ${rowBackground[row.kind]}`}
      data-hunk={row.kind === 'hunk' ? hunk : undefined}
      role="row"
    >
      <span className="w-10 shrink-0 select-none pr-1.5 text-right text-ink-3" role="rowheader">
        {row.oldLine ?? ''}
      </span>
      <span className="w-10 shrink-0 select-none pr-1.5 text-right text-ink-3" role="rowheader">
        {row.newLine ?? ''}
      </span>
      <span aria-hidden className="w-4 shrink-0 select-none text-center text-ink-3">
        {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ''}
      </span>
      <span className={`whitespace-pre pr-4 ${rowText[row.kind]}`} role="cell">
        {row.text || ' '}
      </span>
    </div>
  );
});
