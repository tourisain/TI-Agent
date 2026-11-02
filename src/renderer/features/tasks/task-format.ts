import type { TaskSchedule } from '../../../shared/api';
import { t } from '../../app/i18n';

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
  if (schedule.kind === 'once')
    return t('auto.b50446cd', '一次 · {{0}}', { 0: formatMoment(schedule.at) });
  if (schedule.kind === 'daily') return t('auto.51e95cda', '每天 {{0}}', { 0: schedule.time });
  return schedule.unit === 'hour'
    ? t('auto.363d7c00', '每隔 {{0}} 小时', { 0: schedule.every })
    : t('auto.8bfec8d5', '每隔 {{0}} 分钟', { 0: schedule.every });
}

/** datetime-local 输入框要的是本地时间字符串（不带时区）。 */
export function toLocalInput(date: Date): string {
  const pad = (value: number) => `${value}`.padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
