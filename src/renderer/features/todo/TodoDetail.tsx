import { BookOpen, CalendarCheck, CalendarClock, Pencil, Trash2 } from 'lucide-react';
import type { TodoItem } from '../../../shared/api';
import { todoCompleted, todoStatusLabels } from '../../../shared/todo';
import { Button } from '../../components/ui/button';
import { cn } from '../../lib/utils';
import { TodoSheet } from './TodoSheet';
import { dateLabel } from './todo-format';
import { t } from '../../app/i18n';

export function TodoDetail({
  item,
  now,
  onClose,
  onEdit,
  onDelete,
}: {
  item: TodoItem;
  now: number;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const done = todoCompleted(item.status);
  const overdue = !done && item.dueAt && Date.parse(item.dueAt) < now;
  return (
    <TodoSheet
      fixedHeight
      label={t('auto.99a12911', '待办详情')}
      title={item.title}
      onClose={onClose}
    >
      <div className="mt-3 shrink-0 space-y-1.5 text-13 text-ink-3">
        <p className="flex items-start gap-1.5">
          <BookOpen className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-words">
            {t('auto.e68c0a22', '个人待办 · {{0}}', { 0: todoStatusLabels[item.status] })}
          </span>
        </p>
        <p className={cn('flex items-center gap-1.5', overdue && 'text-red')}>
          <CalendarClock className="size-3.5 shrink-0" />
          {t('auto.1b29cab5', '截止：{{0}}', { 0: dateLabel(item.dueAt) })}
        </p>
        {item.calendar && (
          <p className="flex items-center gap-1.5">
            <CalendarCheck className="size-3.5 shrink-0" />
            {t('auto.1d8d50e8', '已写入日历')}
          </p>
        )}
      </div>
      {item.notes && (
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words border-t pt-3 text-13 [scrollbar-width:none]">
          {item.notes}
        </div>
      )}
      {
        <div className="mt-auto flex items-center justify-end gap-2 pt-4">
          <>
            <Button variant="ghost" onClick={onDelete}>
              <Trash2 className="size-4" />
              {t('auto.2f9daa82', '删除')}
            </Button>
            <Button onClick={onEdit}>
              <Pencil className="size-4" />
              {t('auto.05183656', '编辑')}
            </Button>
          </>
        </div>
      }
    </TodoSheet>
  );
}
