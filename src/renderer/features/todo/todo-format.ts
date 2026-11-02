import { t } from '../../app/i18n';
export function dateLabel(value: string | null) {
  return value
    ? new Date(value).toLocaleString('zh-CN', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : t('auto.6a5e9a88', '无截止日期');
}
