import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { BalanceView, UsageSummary } from '../../../../shared/usage';
import { Button } from '../../../components/ui/button';
import { SectionHeader } from '../SectionHeader';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { t } from '../../../app/i18n';

/** token 数：超过一万用「万/亿」更好读（单位走语言包，别硬编码中文）。 */
function formatTokens(value: number): string {
  if (value >= 100_000_000)
    return `${(value / 100_000_000).toFixed(2)} ${t('usage.unitHundredMillion', '亿')}`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} ${t('usage.unitTenThousand', '万')}`;
  return String(value);
}

/** 费用：小于 1 元保留更多小数，否则两位。 */
function formatCost(value: number): string {
  return value > 0 && value < 1 ? `¥${value.toFixed(4)}` : `¥${value.toFixed(2)}`;
}

/**
 * 用量与余额：今天与累计的 token 与花费（从本机会话记录扫出来），
 * 外加各服务商的余额（只有开放余额接口的才查得到）。
 */
export function UsageSection() {
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [balances, setBalances] = useState<BalanceView[] | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const tiAgent = window.tiAgent;
    if (!tiAgent) return;
    setBusy(true);
    try {
      const [usage, balance] = await Promise.all([
        tiAgent.usage.summary(),
        tiAgent.usage.balances().catch(() => [] as BalanceView[]),
      ]);
      setSummary(usage);
      setBalances(balance);
    } catch {
      setSummary(null);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="grid gap-10" data-setting-id="usage">
      <SectionHeader title={t('usage.section', '用量与余额')} />
      <SettingsGroup
        description={t(
          'usage.balanceHint',
          '余额由服务商自己报：只有开放余额接口的才查得到，其余会写明原因。',
        )}
        settingId="usage-balance"
        title={t('usage.groupBalance', '服务商余额')}
      >
        {balances?.length ? (
          balances.map((item) => (
            <SettingRow
              key={item.providerId}
              description={
                item.status === 'ok'
                  ? t('usage.balanceOf', '{{0}} 的账户余额', { 0: item.name })
                  : (item.detail ?? t('usage.balanceUnknown', '查不到余额。'))
              }
              settingId={`usage-balance-${item.providerId}`}
              title={item.name}
            >
              <span className="text-13 tabular-nums text-ink-2">
                {item.status === 'ok'
                  ? `${formatCost(item.balance ?? 0)} ${item.currency ?? ''}`.trim()
                  : t('usage.balanceNone', '—')}
              </span>
            </SettingRow>
          ))
        ) : (
          <SettingRow
            description={t('usage.balanceEmpty', '还没有配置服务商。')}
            settingId="usage-balance-empty"
            title={t('usage.groupBalance', '服务商余额')}
          >
            <span className="text-13 text-ink-3">—</span>
          </SettingRow>
        )}
        <SettingRow
          description={t('usage.refreshHint', '余额是服务商实时报的，点一下重新查。')}
          settingId="usage-refresh"
          title={t('usage.refresh', '刷新')}
        >
          <Button
            aria-label={t('usage.refresh', '刷新')}
            disabled={busy}
            onClick={() => void refresh()}
            size="sm"
            variant="ghost"
          >
            <RefreshCw className={busy ? 'animate-spin' : undefined} />
          </Button>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup
        description={t(
          'usage.usageHint',
          '用量从本机的会话记录里统计：每次模型回复的 token 与花费都算在内。',
        )}
        settingId="usage-totals"
        title={t('usage.groupUsage', '本机用量')}
      >
        <SettingRow
          description={
            summary?.today.requests
              ? t('usage.todayHint', '{{0}} 次模型回复', { 0: String(summary.today.requests) })
              : t('usage.noRecords', '还没有可统计的模型回复记录。')
          }
          settingId="usage-today"
          title={t('usage.today', '今日用量')}
        >
          <span className="text-13 tabular-nums text-ink-2">
            {summary
              ? `${formatTokens(summary.today.tokens)} · ${formatCost(summary.today.cost)}`
              : '—'}
          </span>
        </SettingRow>
        <SettingRow
          description={
            summary?.records
              ? t('usage.totalHint', '{{0}} 次模型回复，扫了 {{1}} 个会话文件', {
                  0: String(summary.records),
                  1: String(summary.files),
                })
              : undefined
          }
          settingId="usage-total"
          title={t('usage.total', '累计用量')}
        >
          <span className="text-13 tabular-nums text-ink-2">
            {summary
              ? `${formatTokens(summary.total.tokens)} · ${formatCost(summary.total.cost)}`
              : '—'}
          </span>
        </SettingRow>
        {summary?.truncated && (
          <p className="text-xs text-ink-3">
            {t('usage.truncated', '会话太多，只统计了最近的一部分。')}
          </p>
        )}
      </SettingsGroup>
      <SettingsGroup
        description={t('usage.byModelHint', '按模型拆开：谁花的、用了多少。')}
        settingId="usage-models"
        title={t('usage.byModel', '模型明细')}
      >
        {summary?.byModel.length ? (
          <ul className="grid gap-1">
            {summary.byModel.map((row) => (
              <li
                className="flex items-baseline justify-between gap-3 text-13"
                key={`${row.provider}@${row.model}`}
              >
                <span className="truncate text-ink-2">{row.model || row.provider}</span>
                <span className="shrink-0 tabular-nums text-ink-3">
                  {formatTokens(row.tokens)} · {formatCost(row.cost)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-13 text-ink-3">
            {t('usage.noRecords', '还没有可统计的模型回复记录。')}
          </p>
        )}
      </SettingsGroup>
    </div>
  );
}
