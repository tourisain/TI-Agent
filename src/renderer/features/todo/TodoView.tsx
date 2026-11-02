import { useEffect, useState } from 'react';
import {
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheckBig,
  List,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { CalendarEventColor, TodoItem, TodoSaveInput, TodoState } from '../../../shared/api';
import { todoCompleted, todoStatusLabels } from '../../../shared/todo';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import { cn } from '../../lib/utils';
import { errorTitle, showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import { EventColorRow } from '../timetable/EventColorRow';
import { roundToMinute, startOfDay } from '../timetable/timetable-format';
import { DateTimeStepper } from './DateTimeStepper';
import { TodoCalendar } from './TodoCalendar';
import { monthLabel } from './todo-calendar';
import { TodoDetail } from './TodoDetail';
import { TodoSheet } from './TodoSheet';
import { dateLabel } from './todo-format';
import { t } from '../../app/i18n';

const inputClass =
  'w-full rounded-control bg-field px-2.5 py-1.5 text-13 text-ink shadow-hairline outline-none transition-[background-color,box-shadow] duration-150 placeholder:text-ink-3 focus-visible:bg-surface focus-visible:shadow-[0_0_0_1px_var(--bui-accent),0_0_0_3px_var(--bui-accent-tint)]';

// 行尾操作图标：始终占位避免悬停时行内容位移，悬停/键盘聚焦时浮现，触屏常显。
const rowActionClass =
  'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100';

// 颜色与「写入日历」两行在新建和编辑面板共用，结构与日历新建事件的分组行一致。
function CalendarOptionRows({
  calendar,
  color,
  onCalendarChange,
  onColorChange,
}: {
  calendar: boolean;
  color: CalendarEventColor;
  onCalendarChange: (value: boolean) => void;
  onColorChange: (value: CalendarEventColor) => void;
}) {
  return (
    <>
      <EventColorRow onColorChange={onColorChange} value={color} />
      <div className="flex h-11 items-center gap-2 px-3">
        <span className="w-8 shrink-0 text-xs text-ink-3">{t('auto.a00f295c', '日历')}</span>
        <div className="flex flex-1 items-center justify-between gap-2">
          <span className="text-13">{t('auto.a83fac4b', '写入日历')}</span>
          <Switch
            checked={calendar}
            label={t('auto.a83fac4b', '写入日历')}
            onChange={onCalendarChange}
          />
        </div>
      </div>
    </>
  );
}

/** 新建/编辑待办共用的底部滑出面板：标题、备注、截止时间、颜色与写入日历开关。 */
function TodoComposer({
  item,
  busy,
  onCancel,
  onDelete,
  onSave,
}: {
  item?: TodoItem;
  busy: boolean;
  onCancel: () => void;
  onDelete?: () => void;
  onSave: (input: TodoSaveInput) => void;
}) {
  const [title, setTitle] = useState(item?.title ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  // 新建默认取创建时刻（向下取整到分钟）；编辑保留原值，允许为空。
  const [dueAt, setDueAt] = useState<Date | null>(() =>
    item ? (item.dueAt ? roundToMinute(new Date(item.dueAt)) : null) : roundToMinute(new Date()),
  );
  const [calendar, setCalendar] = useState(item?.calendar ?? false);
  const [color, setColor] = useState<CalendarEventColor>(item?.color ?? 'slate');
  return (
    <TodoSheet
      label={item ? t('auto.2c279284', '编辑待办') : t('auto.6cb1f607', '新建待办')}
      title={item ? t('auto.2c279284', '编辑待办') : t('auto.6cb1f607', '新建待办')}
      onClose={onCancel}
    >
      <form
        className="mt-4 flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({
            id: item?.id,
            title,
            notes,
            dueAt: dueAt ? dueAt.toISOString() : null,
            calendar,
            color,
          });
        }}
      >
        <Input
          autoFocus
          className="h-10 px-0 text-15 font-medium"
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={t('auto.4ac3136e', '例如：准备小组展示')}
          value={title}
          variant="ghost"
        />
        <div className="grid divide-y overflow-hidden rounded-card border border-line">
          <div className="flex min-h-11 items-center gap-2 px-3">
            <span className="w-8 shrink-0 text-xs text-ink-3">{t('auto.fb37c618', '截止')}</span>
            <div className="min-w-0 flex-1">
              {dueAt === null ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDueAt(roundToMinute(new Date()))}
                >
                  <Plus className="size-4" />
                  {t('auto.48e1c9ff', '设置截止时间')}
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <DateTimeStepper onChange={setDueAt} value={dueAt} />
                  </div>
                  <button
                    className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-3 transition-colors hover:text-ink"
                    onClick={() => setDueAt(null)}
                    type="button"
                  >
                    <X className="size-3" />
                    {t('auto.bce23772', '清除')}
                  </button>
                </div>
              )}
            </div>
          </div>
          <CalendarOptionRows
            calendar={calendar}
            color={color}
            onCalendarChange={setCalendar}
            onColorChange={setColor}
          />
        </div>
        <textarea
          aria-label={t('auto.daede988', '备注')}
          className={cn(inputClass, 'min-h-20 resize-y')}
          maxLength={10000}
          onChange={(event) => setNotes(event.target.value)}
          placeholder={t('auto.daede988', '备注')}
          rows={3}
          value={notes}
        />
        <div className="flex items-center justify-between gap-2">
          {item && onDelete ? (
            <Button
              variant="ghost"
              aria-label={t('auto.9d366d53', '删除待办')}
              title={t('auto.9d366d53', '删除待办')}
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 className="size-4" />
              {t('auto.2f9daa82', '删除')}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onCancel}>
              {t('auto.2cd0f3be', '取消')}
            </Button>
            <Button disabled={busy || !title.trim()} type="submit">
              {t('auto.a3030bf8', '保存')}
            </Button>
          </div>
        </div>
      </form>
    </TodoSheet>
  );
}

export function TodoView({ request }: { request?: { id: string } }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [state, setState] = useState<TodoState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'calendar' | 'list'>('calendar');
  const [month, setMonth] = useState(() => startOfDay(new Date()));
  const [showCompleted, setShowCompleted] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const api = window.tiAgent?.todo;
    if (!api) return;
    let active = true;
    let updated = false;
    const off = api.onUpdate((value) => {
      updated = true;
      if (active) setState(value);
    });
    void api
      .getState()
      .then((value) => {
        if (active && !updated) setState(value);
      })
      .catch((error: unknown) => {
        if (active) setError(errorText(error));
      });
    return () => {
      active = false;
      off();
    };
  }, []);
  useEffect(() => {
    if (!request) return;
    setCreating(false);
    setEditingId(null);
    setDetailId(request.id);
    void window.tiAgent?.todo.markRead(request.id).catch((reason: unknown) => {
      showToast({ variant: 'error', title: errorTitle.operation, description: errorText(reason) });
    });
  }, [request]);
  const run = async (
    operation: () => Promise<TodoState>,
    options?: { after?: () => void; failTitle?: string },
  ) => {
    setBusy(true);
    try {
      await operation();
      options?.after?.();
    } catch (reason) {
      showToast({
        variant: 'error',
        title: options?.failTitle ?? errorTitle.operation,
        description: errorText(reason),
      });
    } finally {
      setBusy(false);
    }
  };
  const detail = state?.items.find((item) => item.id === detailId);
  const editing = state?.items.find((item) => item.id === editingId);
  const items = state?.items.filter((item) => showCompleted || !todoCompleted(item.status)) ?? [];
  const openItem = (id: string) => {
    setDetailId(id);
    void run(() => window.tiAgent!.todo.markRead(id), {
      failTitle: t('auto.fa3d0bf7', '标记已读失败'),
    });
  };
  // 月份导航放在页头标题右侧，日历网格只负责展示。
  const stepMonth = (amount: number) =>
    setMonth(new Date(month.getFullYear(), month.getMonth() + amount, 1));
  return (
    <div className="relative mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden px-6 py-6 max-md:px-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight">TODO</h1>
          {view === 'calendar' && (
            <span className="flex items-center gap-0.5">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('auto.f9e72722', '上个月')}
                onClick={() => stepMonth(-1)}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <span className="min-w-28 text-center text-sm font-medium tabular-nums text-ink">
                {monthLabel(month)}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('auto.3e0b6346', '下个月')}
                onClick={() => stepMonth(1)}
              >
                <ChevronRight className="size-4" />
              </Button>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* 与「写入日历」同一 Switch 语言，替代原生 checkbox 的默认渲染。 */}
          <label className="flex items-center gap-2 text-xs text-ink-3">
            <Switch
              checked={showCompleted}
              label={t('auto.98b55ef2', '显示已完成')}
              onChange={setShowCompleted}
            />
            {t('auto.98b55ef2', '显示已完成')}
          </label>
          <div className="flex gap-1">
            <Button
              size="sm"
              disabled={!window.tiAgent?.todo}
              onClick={() => {
                setCreating(true);
                setEditingId(null);
                setDetailId(null);
              }}
            >
              <Plus className="size-4" />
              {t('auto.6cb1f607', '新建待办')}
            </Button>
          </div>
          <div
            aria-label={t('auto.d1412564', 'TODO 视图')}
            className="flex items-center gap-0.5 rounded-control bg-inset p-0.5"
            role="group"
          >
            <Button
              size="sm"
              variant={view === 'calendar' ? 'secondary' : 'ghost'}
              aria-pressed={view === 'calendar'}
              onClick={() => setView('calendar')}
            >
              <CalendarDays className="size-4" />
              {t('auto.a00f295c', '日历')}
            </Button>
            <Button
              size="sm"
              variant={view === 'list' ? 'secondary' : 'ghost'}
              aria-pressed={view === 'list'}
              onClick={() => setView('list')}
            >
              <List className="size-4" />
              {t('auto.aedd6814', '列表')}
            </Button>
          </div>
        </div>
      </header>
      {error && (
        <p role="alert" className="mt-3 whitespace-pre-wrap text-13 text-red">
          {error}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]">
        {!state ? (
          <p className="py-8 text-center text-13 text-ink-3">
            {window.tiAgent?.todo
              ? t('auto.21bd738e', '正在加载…')
              : t('auto.f5dc73b8', '请在 TI Agent 桌面端使用 TODO')}
          </p>
        ) : view === 'calendar' ? (
          <TodoCalendar items={items} month={month} onOpenItem={(item) => openItem(item.id)} />
        ) : !items.length ? (
          <p className="py-8 text-center text-13 text-ink-3">
            {t('auto.2ddf7be1', '暂无符合条件的待办')}
          </p>
        ) : (
          <ul className="space-y-1">
            {items.map((item) => {
              const done = todoCompleted(item.status);
              const overdue = !done && item.dueAt && Date.parse(item.dueAt) < now;
              return (
                <li
                  key={item.id}
                  className="group flex items-start gap-3 rounded-card px-3 py-2.5 transition-colors duration-150 hover:bg-hover"
                >
                  {
                    <button
                      type="button"
                      disabled={busy}
                      className="mt-0.5 shrink-0 text-ink-3 hover:text-ink"
                      aria-label={
                        done
                          ? t('auto.6570f236', '重新打开 {{0}}', { 0: item.title })
                          : t('auto.22341585', '完成 {{0}}', { 0: item.title })
                      }
                      onClick={() =>
                        void run(() =>
                          window.tiAgent!.todo.save({
                            id: item.id,
                            title: item.title,
                            completed: !done,
                          }),
                        )
                      }
                    >
                      {done ? <CircleCheckBig className="size-5" /> : <Circle className="size-5" />}
                    </button>
                  }
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => openItem(item.id)}
                  >
                    <div className="flex items-center gap-2">
                      <span className={cn('break-words text-13 font-medium', done && 'text-ink-3')}>
                        {item.title}
                      </span>
                      {!item.readAt && (
                        <span
                          aria-label={t('auto.4d0680f9', '未读')}
                          className="size-1.5 shrink-0 rounded-full bg-ink"
                        />
                      )}
                      {item.calendar && (
                        <span
                          aria-label={t('auto.1d8d50e8', '已写入日历')}
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: `var(--cal-${item.color ?? 'slate'}-bg)` }}
                        />
                      )}
                    </div>
                    <p className="mt-1 text-xs text-ink-3">
                      {t('auto.e68c0a22', '个人待办 · {{0}}', { 0: todoStatusLabels[item.status] })}
                    </p>
                    <p className={cn('mt-1 text-xs', overdue ? 'text-red' : 'text-ink-3')}>
                      {overdue ? t('auto.8fab86bf', '已过截止时间 ·') : ''}
                      {dateLabel(item.dueAt)}
                    </p>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 self-center">
                    <>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy}
                        className={rowActionClass}
                        aria-label={
                          item.calendar
                            ? t('auto.f9c79e90', '取消写入日历 {{0}}', { 0: item.title })
                            : t('auto.3840472d', '写入日历 {{0}}', { 0: item.title })
                        }
                        title={
                          item.calendar
                            ? t('auto.209b4c60', '取消写入日历')
                            : t('auto.a83fac4b', '写入日历')
                        }
                        onClick={() =>
                          void run(() =>
                            window.tiAgent!.todo.save({
                              id: item.id,
                              title: item.title,
                              calendar: !item.calendar,
                            }),
                          )
                        }
                      >
                        {item.calendar ? (
                          <CalendarCheck className="size-4" />
                        ) : (
                          <CalendarPlus className="size-4" />
                        )}
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy}
                        className={rowActionClass}
                        aria-label={t('auto.43478e8a', '编辑 {{0}}', { 0: item.title })}
                        title={t('auto.05183656', '编辑')}
                        onClick={() => {
                          setDetailId(null);
                          setEditingId(item.id);
                          void run(() => window.tiAgent!.todo.markRead(item.id), {
                            failTitle: t('auto.fa3d0bf7', '标记已读失败'),
                          });
                        }}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy}
                        className={rowActionClass}
                        aria-label={t('auto.13620aeb', '删除 {{0}}', { 0: item.title })}
                        title={t('auto.2f9daa82', '删除')}
                        onClick={() =>
                          void run(() => window.tiAgent!.todo.remove(item.id), {
                            failTitle: t('auto.a938767f', '删除待办失败'),
                          })
                        }
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {detail && (
        <TodoDetail
          item={detail}
          now={now}
          onClose={() => setDetailId(null)}
          onEdit={() => {
            setDetailId(null);
            setEditingId(detail.id);
          }}
          onDelete={() =>
            void run(() => window.tiAgent!.todo.remove(detail.id), {
              failTitle: t('auto.a938767f', '删除待办失败'),
            })
          }
        />
      )}
      {(creating || editing) && (
        <TodoComposer
          key={editing ? editing.id : 'new'}
          item={editing}
          busy={busy}
          onCancel={() => {
            setCreating(false);
            setEditingId(null);
          }}
          onDelete={
            editing
              ? () =>
                  void run(() => window.tiAgent!.todo.remove(editing.id), {
                    after: () => setEditingId(null),
                    failTitle: t('auto.a938767f', '删除待办失败'),
                  })
              : undefined
          }
          onSave={(input) =>
            void run(() => window.tiAgent!.todo.save(input), {
              after: () => {
                setCreating(false);
                setEditingId(null);
              },
              failTitle: t('auto.cdf90239', '保存待办失败'),
            })
          }
        />
      )}
    </div>
  );
}
