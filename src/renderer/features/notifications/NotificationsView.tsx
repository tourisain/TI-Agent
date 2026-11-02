import { useEffect, useState } from 'react';
import {
  CircleCheckBig,
  BellOff,
  Check,
  CheckCheck,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import type { NotificationFilter, NotificationItem, NotificationState } from '../../../shared/api';
import { Button } from '../../components/ui/button';
import { cn } from '../../lib/utils';
import { t } from '../../app/i18n';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu';

type NotificationsViewProps = {
  state: NotificationState | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onSnooze: (until: string | null) => void;
  onOpen: (item: NotificationItem) => void;
};

/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const filterLabels = (): Record<NotificationFilter, string> => ({
  all: t('auto.9f357adb', '全部来源'),
  todo: 'TODO',
  remote: t('auto.59149b70', '服务通知'),
});

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const minutes = Math.round((date.getTime() - Date.now()) / 60_000);
  if (minutes > -1) return t('auto.de6785d9', '刚刚');
  if (minutes > -60) return t('auto.0fe12b75', '{{0}} 分钟前', { 0: Math.abs(minutes) });
  const hours = Math.round(minutes / 60);
  if (hours > -24) return t('auto.f4a72d6a', '{{0}} 小时前', { 0: Math.abs(hours) });
  const days = Math.round(hours / 24);
  if (days > -7) return t('auto.9c85a36d', '{{0}} 天前', { 0: Math.abs(days) });
  return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(date);
}

function snoozeUntil(kind: '30m' | '1h' | 'tomorrow'): string {
  const until = new Date();
  if (kind === '30m') until.setMinutes(until.getMinutes() + 30);
  else if (kind === '1h') until.setHours(until.getHours() + 1);
  else {
    until.setDate(until.getDate() + 1);
    until.setHours(9, 0, 0, 0);
  }
  return until.toISOString();
}

function SourceIcon() {
  return <CircleCheckBig aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-ink-3" />;
}

export function NotificationsView({
  state,
  loading,
  error,
  onRefresh,
  onMarkRead,
  onMarkAllRead,
  onSnooze,
  onOpen,
}: NotificationsViewProps) {
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [state]);
  const items = state?.items.filter((item) => filter === 'all' || item.source === filter) ?? [];
  // 远程来源的错误由下面的同步状态行展示，避免同一句话出现两遍。
  const sourceErrors = state
    ? (Object.entries(state.refresh).flatMap(([source, value]) =>
        source !== 'remote' && value?.error
          ? [`${filterLabels()[source as NotificationFilter]}：${value.error}`]
          : [],
      ) as string[])
    : [];
  const remoteStatus = state?.refresh?.remote ?? null;
  const snoozed = state?.snoozedUntil && new Date(state.snoozedUntil).getTime() > now;
  // 初始抓取在途（有通知 API、尚无状态且无错误）时按加载态展示，避免闪现“暂不可用”。
  const initialLoading = !state && !error && Boolean(window.tiAgent?.notifications);

  // 隐藏滑块但保留 overflow-y:scroll 的常驻槽位，条目增减不引起内容横向位移。
  return (
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col overflow-y-auto px-6 py-6 [scrollbar-width:none] max-md:px-4">
      <header className="flex items-center justify-between gap-3 border-b pb-4 max-md:items-start max-md:flex-col">
        <div className="flex items-baseline gap-2">
          <h1 className="text-xl font-semibold tracking-tight">{t('auto.4b6ded8a', '通知')}</h1>
          {state?.unreadCount ? (
            <span className="text-13 tabular-nums text-ink-3">
              {t('auto.63f91864', '{{0}} 未读', { 0: state.unreadCount })}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            aria-label={t('auto.b0183a65', '刷新通知')}
            disabled={loading}
            onClick={onRefresh}
            size="icon-sm"
            title={t('auto.b0183a65', '刷新通知')}
            variant="ghost"
          >
            <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} />
          </Button>
          <Button
            aria-label={t('auto.748ae692', '全部标为已读')}
            disabled={loading || !state?.unreadCount}
            onClick={onMarkAllRead}
            size="sm"
            title={t('auto.748ae692', '全部标为已读')}
            variant="ghost"
          >
            <CheckCheck className="size-4" />
            {t('auto.231cbc43', '全部已读')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label={t('auto.518a155e', '筛选通知类型')}
                size="icon-sm"
                title={t('auto.518a155e', '筛选通知类型')}
                variant="ghost"
              >
                <SlidersHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{t('auto.77717f1d', '通知类型')}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuRadioGroup
                onValueChange={(value) => setFilter(value as NotificationFilter)}
                value={filter}
              >
                {(Object.keys(filterLabels()) as NotificationFilter[]).map((value) => (
                  <DropdownMenuRadioItem key={value} value={value}>
                    {filterLabels()[value]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label={t('auto.2c501982', '暂停通知')}
                disabled={loading}
                size="icon-sm"
                title={t('auto.2c501982', '暂停通知')}
                variant="ghost"
              >
                <BellOff className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{t('auto.2c501982', '暂停通知')}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onSnooze(snoozeUntil('30m'))}>
                {t('auto.a01a28d1', '30 分钟')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onSnooze(snoozeUntil('1h'))}>
                {t('auto.5482d1ab', '1 小时')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onSnooze(snoozeUntil('tomorrow'))}>
                {t('auto.78a136af', '明天早上 9 点')}
              </DropdownMenuItem>
              {state?.snoozedUntil ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onSnooze(null)}>
                    {t('auto.62d984c3', '恢复通知')}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {snoozed ? (
        <div className="mt-4 flex items-start gap-2 rounded-card border border-line bg-inset px-4 py-3 text-13 text-ink-3">
          <BellOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p>
            {t('auto.0adf4b72', '已暂停至 {{0}}；仍会收集新通知。', {
              0: new Date(state!.snoozedUntil!).toLocaleString('zh-CN'),
            })}
          </p>
        </div>
      ) : null}

      {/* 通知服务的同步状态：只读，不给任何可改的地方（服务与令牌都是内置的）。 */}
      {remoteStatus ? (
        <p className="mt-3 text-xs text-ink-3" role="status">
          {remoteStatus.error
            ? t('auto.70bf2040', '通知服务：{{0}}', { 0: remoteStatus.error })
            : remoteStatus.lastSuccessAt
              ? t('auto.e7abbc8b', '通知服务：上次同步 {{0}}', {
                  0: new Date(remoteStatus.lastSuccessAt).toLocaleString('zh-CN'),
                })
              : t('auto.f8fee5cf', '通知服务：尚未同步')}
        </p>
      ) : null}

      {error ? (
        <div
          className="mt-4 rounded-card border border-line border-destructive/30 bg-red-tint px-3 py-2 text-xs text-red"
          role="alert"
        >
          <p>{error}</p>
          <Button className="mt-2" onClick={onRefresh} size="sm" variant="outline">
            {t('auto.b8784c8d', '重试')}
          </Button>
        </div>
      ) : null}
      {sourceErrors.map((message) => (
        <p
          className="mt-3 rounded-card border border-line border-destructive/30 bg-red-tint px-3 py-2 text-xs text-red"
          key={message}
          role="status"
        >
          {message}
        </p>
      ))}

      {(loading || initialLoading) && !state ? (
        <p className="py-12 text-center text-13 text-ink-3">
          {t('auto.83a3c8a0', '正在获取通知…')}
        </p>
      ) : null}
      {!loading && !state && !error && !initialLoading ? (
        <div className="py-12 text-center text-13 text-ink-3">
          <p>{t('auto.c37ab6dd', '通知服务暂不可用。')}</p>
          <Button className="mt-3" onClick={onRefresh} size="sm" variant="outline">
            {t('auto.68891ab3', '重新连接')}
          </Button>
        </div>
      ) : null}
      {state && !loading && items.length === 0 ? (
        <p className="py-12 text-center text-13 text-ink-3">
          {filter === 'all'
            ? t('auto.9dbf2860', '暂时没有通知。')
            : t('auto.161e6c31', '没有{{0}}通知。', { 0: filterLabels()[filter] })}
        </p>
      ) : null}

      <section
        aria-label={t('auto.228ee90a', '通知列表')}
        className="mt-4 flex flex-col gap-1 pb-6"
      >
        {state && state.totalCount > state.items.length && (
          <p className="text-xs text-ink-3">
            {t('auto.7aca0776', '显示最近 {{0}} 条，共 {{1}} 条通知。', {
              0: state.items.length,
              1: state.totalCount,
            })}
          </p>
        )}
        {items.map((item) => (
          <article
            className="relative rounded-card transition-colors duration-150 hover:bg-hover"
            key={item.id}
          >
            <button
              className={cn(
                'flex w-full items-start gap-3 rounded-card px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-bui-accent',
                !item.readAt && 'pr-14',
              )}
              onClick={() => onOpen(item)}
              type="button"
            >
              <SourceIcon />
              <span className="min-w-0 flex-1">
                <span
                  className={
                    item.readAt
                      ? 'block break-words text-13 font-normal'
                      : 'block break-words text-13 font-semibold'
                  }
                >
                  {item.title}
                  {item.source === 'remote' ? (
                    <span className="ml-1.5 rounded-chip bg-inset px-1.5 py-0.5 align-middle text-2xs font-normal text-ink-3">
                      {t('auto.ec309ab2', '服务')}
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block break-words text-13 leading-relaxed text-ink-3 line-clamp-3">
                  {item.body}
                </span>
                <span className="mt-2 block text-xs tabular-nums text-ink-3">
                  {filterLabels()[item.source]} · {formatTime(item.createdAt)}
                </span>
              </span>
              {!item.readAt ? (
                <span
                  aria-label={t('auto.4d0680f9', '未读')}
                  className="mt-1 size-2 shrink-0 rounded-full bg-ink"
                  role="status"
                />
              ) : null}
            </button>
            {!item.readAt ? (
              <Button
                aria-label={t('auto.ae1c03b8', '将“{{0}}”标为已读', { 0: item.title })}
                className="absolute top-2.5 right-2.5"
                disabled={loading}
                onClick={() => onMarkRead(item.id)}
                size="icon-sm"
                title={t('auto.82f35d89', '标为已读')}
                variant="ghost"
              >
                <Check className="size-4" />
              </Button>
            ) : null}
          </article>
        ))}
      </section>
    </div>
  );
}
