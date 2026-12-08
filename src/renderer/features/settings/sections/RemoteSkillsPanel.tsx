import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { errorTitle, showToast } from '../../../app/toasts';
import { errorText } from '../../../workspace/store';
import { t } from '../../../app/i18n';
import type { SkillRegistryScanView } from '../../../../shared/capabilities';

function api() {
  const bridge = window.tiAgent;
  if (!bridge) throw new Error(t('skills.registry.offline', '技能库不可用'));
  return bridge.capability;
}

/**
 * 来源大类的界面说法：品牌名保留，后面补一句人话，跟随界面语言。
 *
 * 写成函数而不是常量表：模块级的 t() 在导入时就定型了，切语言不会跟着变。
 */
const SOURCE_LABEL: Record<string, () => string> = {
  anthropic: () => t('skills.registry.source.anthropic', 'Anthropic 官方技能'),
  cyber: () => t('skills.registry.source.cyber', 'Anthropic 安全技能'),
  wigolo: () => t('skills.registry.source.wigolo', 'Wigolo 技能集'),
  spector: () => t('skills.registry.source.spector', 'NVIDIA 技能检测器'),
  rea: () => t('skills.registry.source.rea', 'REA 提示词'),
};

/** 认不出来的来源就照上游给的名字显示，不编。 */
function sourceLabel(sourceId: string, fallback: string): string {
  return SOURCE_LABEL[sourceId]?.() ?? fallback;
}

/**
 * 远程技能库：点刷新才访问网络，勾选后才下载正文。
 *
 * 默认一个都不勾：上游技能是外部代码，装不装由人决定；被投毒扫描拦下的不留文件。
 */
export function RemoteSkillsPanel({ onInstalled }: { onInstalled: () => void }) {
  const [scan, setScan] = useState<SkillRegistryScanView | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => {
    const bySource = new Map<
      string,
      { label: string; items: SkillRegistryScanView['candidates'] }
    >();
    for (const candidate of scan?.candidates ?? []) {
      const group = bySource.get(candidate.sourceId) ?? { label: candidate.sourceLabel, items: [] };
      group.items.push(candidate);
      bySource.set(candidate.sourceId, group);
    }
    return [...bySource.entries()];
  }, [scan]);

  const refresh = async () => {
    setBusy(true);
    try {
      const next = await api().scanSkillRegistry();
      setScan(next);
      setPicked(new Set());
    } catch (error) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    if (!picked.size) return;
    setBusy(true);
    try {
      const result = await api().installRegistrySkills([...picked]);
      showToast({
        variant: result.failed.length || result.blocked.length ? 'error' : 'success',
        title: t('skills.registry.done', '安装完成'),
        description: t('skills.registry.counts', '已装 {{0}}，跳过 {{1}}，拦下 {{2}}，失败 {{3}}', {
          0: result.installed.length,
          1: result.skipped.length,
          2: result.blocked.length,
          3: result.failed.length,
        }),
      });
      setPicked(new Set());
      await refresh();
      onInstalled();
    } catch (error) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const failures = (scan?.sources ?? []).filter((source) => source.error);

  return (
    <section className="mb-8 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-15 font-medium text-primary">
            {t('skills.registry.title', '远程技能库')}
          </h2>
          <p className="text-12 text-tertiary">
            {t('skills.registry.hint', '点刷新才联网；勾选后才下载')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button disabled={busy} onClick={() => void refresh()} variant="secondary">
            <RefreshCw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
            {t('skills.registry.refresh', '刷新')}
          </Button>
          <Button disabled={busy || picked.size === 0} onClick={() => void install()}>
            {t('skills.registry.install', '安装选中')}
          </Button>
        </div>
      </div>

      {failures.length > 0 && (
        <p className="text-12 text-warning">
          {t('skills.registry.partial', '部分仓库拉取失败')}：
          {failures.map((source) => source.label + '（' + source.error + '）').join('、')}
        </p>
      )}
      {!scan && <p className="text-13 text-tertiary">{t('skills.registry.empty', '尚未扫描')}</p>}

      {groups.length > 0 && (
        // 全部列出来，但只占这一块：来源有五个、候选可能很多，页面不该被它撑长。
        <div
          className="flex max-h-[55vh] flex-col gap-5 overflow-y-auto rounded-card border border-line p-3"
          data-setting-id="skills-registry-list"
        >
          {groups.map(([sourceId, group]) => (
            <div className="flex flex-col gap-1" key={sourceId}>
              <span className="text-12 font-medium text-secondary">
                {sourceLabel(sourceId, group.label)}
                <span className="ml-1 font-normal text-tertiary">（{group.items.length}）</span>
              </span>
              <ul className="flex flex-col">
                {group.items.map((candidate) => (
                  <li key={candidate.id} className="flex items-center gap-2 py-1 text-13">
                    <input
                      checked={picked.has(candidate.id)}
                      disabled={candidate.exists}
                      onChange={(event) =>
                        setPicked((previous) => {
                          const next = new Set(previous);
                          if (event.target.checked) next.add(candidate.id);
                          else next.delete(candidate.id);
                          return next;
                        })
                      }
                      type="checkbox"
                    />
                    <span
                      className={candidate.exists ? 'text-tertiary line-through' : 'text-primary'}
                    >
                      {candidate.name}
                    </span>
                    {candidate.exists && (
                      <span className="text-11 text-tertiary">
                        {t('skills.registry.existing', '已存在')}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
