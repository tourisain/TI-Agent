import type { TaskSchedule } from '../../../shared/api';

const momentFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** 上次/下次执行时间：本地时刻。 */
export function formatMoment(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : momentFormat.format(date);
}

/** 调度说明：一次、每天某时刻，或每隔多久。 */
export function scheduleText(schedule: TaskSchedule): string {
  if (schedule.kind === 'once') return `一次 · ${formatMoment(schedule.at)}`;
  if (schedule.kind === 'daily') return `每天 ${schedule.time}`;
  return schedule.unit === 'hour' ? `每隔 ${schedule.every} 小时` : `每隔 ${schedule.every} 分钟`;
}

/** datetime-local 输入框要的是本地时间字符串（不带时区）。 */
export function toLocalInput(date: Date): string {
  const pad = (value: number) => `${value}`.padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
