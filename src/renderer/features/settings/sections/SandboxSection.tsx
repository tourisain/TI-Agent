import { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { SegmentedControl } from '../../../components/ui/beautifului/atoms/SegmentedControl';
import { StatusPill } from '../../../components/ui/beautifului/atoms/StatusPill';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import {
  DEFAULT_SANDBOX_TIER,
  SANDBOX_TIERS,
  type AuditEvent,
  type KernelSandboxView,
  type KernelTier,
  type SandboxTier,
} from '../../../../shared/api';

const tierIds = SANDBOX_TIERS.map((tier) => tier.id);
const tierLabels = Object.fromEntries(SANDBOX_TIERS.map((tier) => [tier.id, tier.label])) as Record<
  SandboxTier,
  string
>;

const KERNEL_TIER_OPTIONS: readonly KernelTier[] = ['job-limits', 'appcontainer'];
const KERNEL_TIER_LABELS: Record<KernelTier, string> = {
  'job-limits': '进程限额',
  appcontainer: 'AppContainer',
};

/**
 * 通用 › 执行权限与执行审计。
 *
 * 权限档位是应用层规则，内核沙箱是操作系统强制的隔离：Windows 上命令以低完整性运行，
 * 内核禁止它写工作区之外的任何地方；macOS 上按 Seatbelt profile 限制写入。
 * 界面上把两者分开说，别让人以为应用层规则就是内核级隔离。
 */
export function SandboxSection() {
  const [tier, setTier] = useState<SandboxTier | null>(null);
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [keepAll, setKeepAll] = useState(false);
  const [kernel, setKernel] = useState<KernelSandboxView | null>(null);
  const [kernelTier, setKernelTier] = useState<KernelTier | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const api = window.tiAgent;
    if (!api) return;
    try {
      const [saved, list, capability, kernelSetting, keep] = await Promise.all([
        api.settings.getSandboxTier(),
        api.settings.listAudit(50),
        api.settings.getKernelSandbox(),
        api.settings.getKernelTier(),
        api.settings.getAuditKeepAll(),
      ]);
      setTier(saved);
      setKeepAll(keep);
      setEvents(list);
      setKernel(capability);
      setKernelTier(kernelSetting);
    } catch (cause) {
      showToast({ variant: 'error', title: '读取执行权限失败', description: errorText(cause) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const changeTier = async (next: SandboxTier) => {
    const api = window.tiAgent;
    if (!api || busy || next === tier) return;
    setBusy(true);
    try {
      setTier(await api.settings.setSandboxTier(next));
      showToast({
        variant: 'success',
        title: '权限档位已更新',
        description: '新开的会话按新档位执行；已经开着的会话仍沿用旧档位。',
      });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const changeKernelTier = async (next: KernelTier) => {
    const api = window.tiAgent;
    if (!api || busy || next === kernelTier) return;
    setBusy(true);
    try {
      setKernelTier(await api.settings.setKernelTier(next));
      showToast({
        variant: 'success',
        title: '内核沙箱档位已更新',
        description: '新开的会话按新档位执行；系统不支持时会自动退回低完整性档。',
      });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const toggleKeepAll = async () => {
    const api = window.tiAgent;
    if (!api || busy) return;
    setBusy(true);
    try {
      const next = await api.settings.setAuditKeepAll(!keepAll);
      setKeepAll(next);
      showToast({
        variant: 'success',
        title: next ? '将保留全部审计记录' : '只保留最新的 10 条',
        description: next ? '审计记录不再自动删除。' : '其余记录已从磁盘删除。',
      });
      void refresh();
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const rollback = async (id: string) => {
    const api = window.tiAgent;
    if (!api || busy) return;
    setBusy(true);
    try {
      const result = await api.settings.rollbackAudit(id);
      showToast({
        variant: result.ok ? 'success' : 'error',
        title: result.ok ? '已回滚' : '无法回滚',
        description: result.message,
      });
      if (result.ok) void refresh();
    } catch (cause) {
      showToast({ variant: 'error', title: '回滚失败', description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const current = SANDBOX_TIERS.find((item) => item.id === tier);

  return (
    <>
      <div className="grid gap-2">
        <SettingsGroup
          description="命令与文件读写的管控强度。应用层规则给模型快速反馈，内核沙箱由操作系统兜底。"
          title="执行权限"
        >
          <SettingRow
            description={current?.description ?? '正在读取…'}
            settingId="sandbox-tier"
            title="权限档位"
          >
            <SegmentedControl
              labels={tierLabels}
              onChange={(next) => void changeTier(next)}
              options={tierIds}
              value={tier ?? DEFAULT_SANDBOX_TIER}
            />
          </SettingRow>
          <SettingRow
            description={
              kernel === null
                ? '正在读取…'
                : kernel.available
                  ? `${kernel.platform}：命令以${
                      kernel.backend === 'seatbelt'
                        ? ' Seatbelt 沙箱'
                        : kernel.backend === 'appcontainer'
                          ? ' AppContainer 容器'
                          : ' Job Object 进程限额'
                    }运行。`
                  : `${kernel.platform}：未启用 —— ${kernel.reason ?? '不可用'}`
            }
            settingId="kernel-sandbox"
            title="内核沙箱"
          >
            <StatusPill tone={kernel?.available ? 'green' : 'neutral'}>
              {kernel === null ? '读取中' : kernel.available ? '已启用' : '未启用'}
            </StatusPill>
          </SettingRow>
          <SettingRow
            description="内核隔离强度：进程限额由内核限制进程数、内存与存活时间；AppContainer 再挡读（命令读不到未授权的目录），需要系统支持，不支持时自动退回。"
            settingId="kernel-tier"
            title="内核档位"
          >
            <SegmentedControl
              disabled={busy || kernelTier === null}
              labels={KERNEL_TIER_LABELS}
              onChange={(next) => void changeKernelTier(next)}
              options={KERNEL_TIER_OPTIONS}
              value={kernelTier ?? 'job-limits'}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup
          action={
            <div className="flex items-center gap-1.5">
              <Button
                disabled={busy}
                onClick={() => void toggleKeepAll()}
                size="sm"
                variant="secondary"
              >
                {keepAll ? '只留 10 条' : '保留全部'}
              </Button>
              <Button disabled={busy} onClick={() => void refresh()} size="sm" variant="secondary">
                刷新
              </Button>
            </div>
          }
          description="最近的命令与文件操作记录，写在本机不上传。默认只保留最新的 10 条，其余自动删除；文件改动可以回滚。"
          title="执行审计"
        >
          {events === null ? (
            <SettingRow settingId="audit-list" title="正在读取…">
              <span />
            </SettingRow>
          ) : events.length === 0 ? (
            <SettingRow settingId="audit-list" title="还没有记录">
              <span className="text-xs text-ink-3">Agent 执行命令或读写文件后会出现在这里。</span>
            </SettingRow>
          ) : (
            events.map((event) => (
              <AuditRow
                busy={busy}
                event={event}
                key={event.id}
                onRollback={(id) => void rollback(id)}
              />
            ))
          )}
        </SettingsGroup>
      </div>
    </>
  );
}

/** 一条审计：左边是工具与目标，右边是放行/拦下的状态与回滚。 */
function AuditRow({
  busy,
  event,
  onRollback,
}: {
  busy: boolean;
  event: AuditEvent;
  onRollback: (id: string) => void;
}) {
  const rollbackable = Boolean(event.path) && event.before !== undefined;
  return (
    <SettingRow
      description={
        <>
          {new Date(event.time).toLocaleString('zh-CN')}
          {event.durationMs !== undefined ? ` · ${event.durationMs} ms` : ''}
          {event.reason ? ` · ${event.reason}` : ''}
        </>
      }
      settingId={`audit-${event.id}`}
      title={
        <span className="block truncate" title={event.target}>
          <span className="text-ink-3">{event.tool}</span> {event.target}
        </span>
      }
    >
      <StatusPill tone={event.allowed ? 'green' : 'red'}>
        {event.allowed ? '已放行' : '已拦下'}
      </StatusPill>
      {rollbackable && (
        <Button disabled={busy} onClick={() => onRollback(event.id)} size="sm" variant="secondary">
          <RotateCcw />
          回滚
        </Button>
      )}
    </SettingRow>
  );
}
