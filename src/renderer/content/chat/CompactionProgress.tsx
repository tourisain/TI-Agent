import { t } from '../../app/i18n';
import type { CompactionProgressView } from '../../../shared/api';

/**
 * 压缩进度：对话流里的一行提示。
 *
 * 字号与正文一致（text-13）：它只是「正在做什么」的一句话，不做成横幅，也不做成小字灰条。
 * 压缩结束这行就消失（主进程把进度清空）。
 */
export function CompactionProgress({ view }: { view: CompactionProgressView }) {
  return (
    <p className="my-2 text-13 leading-7 text-ink-2" role="status">
      {copy(view)}
    </p>
  );
}

/** 进度文案：种类由主进程给，数字也是；这里只按语言拼成一行。 */
function copy(view: CompactionProgressView): string {
  if (view.kind === 'spilled') {
    const count = view.count ?? 0;
    return t('compaction.spilled', '正在压缩：已释放 {{0}} 条旧工具输出', { 0: count });
  }
  if (view.kind === 'rebuilding') {
    const attempt = view.attempt ?? 1;
    const max = view.max ?? 1;
    return t('compaction.rebuilding', '正在重建（第 {{0}}/{{1}} 次）', { 0: attempt, 1: max });
  }
  return t('compaction.inProgress', '正在压缩上下文');
}
