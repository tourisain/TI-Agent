// 试验功能：总开关 + 五个子项（用量与成本 / 上下文策略 / 自动检查点 / 侧边栏 Git / 执行-验证-迭代）。
// 子项只在总开关开启时生效；每个子项都能单独关掉，不影响别的。
import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import type {
  ContextBudgetTier,
  ContextCompactionPrefs,
  ExperimentKey,
} from '../../../../shared/api';
import { CONTEXT_BUDGET_TIERS } from '../../../../shared/api';
import { useExperimental } from '../experimental';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { t } from '../../../app/i18n';

/** 子项说明：写清它到底做什么，别让用户靠猜。 */
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const items = (): {
  key: Exclude<ExperimentKey, 'master'>;
  title: string;
  description: string;
}[] => [
  {
    key: 'usage-cost',
    title: t('auto.7b4ecbf0', '用量与成本'),
    description: t(
      'auto.9428a2a2',
      '按所选模型的官方费率自动把 token 换算成花费，并统计这一路的检索与缺页次数；需要精确价格时可手填价格表覆盖。',
    ),
  },
  {
    key: 'context-strategy',
    title: t('auto.d0026fc4', '上下文策略'),
    description: t(
      'auto.a3bc45a4',
      '会话内可直接压缩上下文，压缩前自动刷新仓库索引；可调上下文预算，并给模型挂上召回工具，让被压缩掉的历史随时找得回来。',
    ),
  },
  {
    key: 'checkpoint',
    title: t('auto.3db5907d', '自动检查点'),
    description: t(
      'auto.14ee1329',
      '每轮结束在独立 ref 上留一份代码快照，出错能回到某一轮；不碰你的分支与提交历史。',
    ),
  },
  {
    key: 'git-sidebar',
    title: t('auto.ee62e886', '侧边栏 Git'),
    description: t('auto.4a9601dc', '项目名旁显示当前分支与工作区改动数，点开看改动。默认关闭。'),
  },
  {
    key: 'verifier',
    title: t('auto.5a8ea950', '执行-验证-迭代'),
    description: t(
      'auto.146a77b5',
      '一轮改完代码后自动跑一遍项目自带的验证（测试 / 类型检查）；没过就把结果交回模型改，最多两轮。',
    ),
  },
];

export function ExperimentSection() {
  const experiments = useExperimental((state) => state.state);
  const loadExperiments = useExperimental((state) => state.load);
  const [busy, setBusy] = useState(false);
  const master = experiments?.master ?? false;

  useEffect(() => {
    void loadExperiments();
  }, [loadExperiments]);

  const toggle = async (key: ExperimentKey, next: boolean) => {
    setBusy(true);
    try {
      await useExperimental.getState().set(key, next);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-2">
      {/* 有主语开关的组：从属子项靠缩进表达层级。 */}
      <SettingsGroup settingId="experimental-features">
        <SettingRow
          description={t('auto.7432653c', '允许使用试验阶段的功能；关闭时全部子项停用。')}
          settingId="experimental-master"
          title={t('auto.f20d21ce', '试验功能')}
        >
          <Switch
            checked={master}
            disabled={experiments === null || busy}
            label={t('auto.f20d21ce', '试验功能')}
            onChange={(next) => void toggle('master', next)}
          />
        </SettingRow>
        {master &&
          items().map((item) => (
            <SettingRow
              description={item.description}
              key={item.key}
              nested
              settingId={`experimental-${item.key}`}
              title={item.title}
            >
              <Switch
                checked={experiments?.[item.key] ?? false}
                disabled={experiments === null || busy}
                label={item.title}
                onChange={(next) => void toggle(item.key, next)}
              />
            </SettingRow>
          ))}
      </SettingsGroup>
      {master && (experiments?.['usage-cost'] ?? false) && <PricingEditor />}
      {master && (experiments?.['context-strategy'] ?? false) && <ContextStrategyEditor />}
    </div>
  );
}

/**
 * 上下文策略：上下文预算档位 + 自动压缩的余量（留多少 token 给模型）与保留量
 * （最近多少 token 原样留着）。
 *
 * 余量越大越早压缩，省 token 但丢历史；保留量越大近期的对话越完整，摘要越短。
 */
function ContextStrategyEditor() {
  const [prefs, setPrefs] = useState<ContextCompactionPrefs | null>(null);
  const [budget, setBudget] = useState<ContextBudgetTier | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.tiAgent?.settings
      .getContextCompaction()
      .then(setPrefs)
      .catch(() => setPrefs(null));
    void window.tiAgent?.settings
      .getContextBudget()
      .then(setBudget)
      .catch(() => setBudget(null));
  }, []);

  const update = async (next: Partial<ContextCompactionPrefs>) => {
    if (!prefs) return;
    const merged = { ...prefs, ...next };
    setBusy(true);
    try {
      setPrefs(await window.tiAgent!.settings.setContextCompaction(merged));
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const updateBudget = async (tier: ContextBudgetTier) => {
    setBusy(true);
    try {
      setBudget(await window.tiAgent!.settings.setContextBudget(tier));
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  if (!prefs) return null;
  return (
    <div className="grid gap-2" data-setting-id="context-strategy">
      <div className="grid gap-1">
        <h3 className="text-13 font-medium text-ink">{t('auto.d0026fc4', '上下文策略')}</h3>
        <p className="text-xs leading-relaxed text-ink-3">
          {t(
            'auto.2571f46f',
            '上下文快满时自动压缩成摘要。留的余量越大越早压缩；保留的近期内容越多，进摘要的历史越少。对新开的会话生效。',
          )}
        </p>
      </div>
      <div className="grid gap-3">
        <label className="grid gap-1 text-13">
          {t('auto.19529842', '上下文预算')}
          <select
            aria-label={t('auto.19529842', '上下文预算')}
            className="w-40 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
            disabled={busy || budget === null}
            onChange={(event) => void updateBudget(event.target.value as ContextBudgetTier)}
            value={budget ?? 'auto'}
          >
            {CONTEXT_BUDGET_TIERS.map((tier) => (
              <option key={tier.id} value={tier.id}>
                {tier.label}
              </option>
            ))}
          </select>
          <span className="text-xs leading-relaxed text-ink-3">
            {t(
              'auto.20d03a77',
              '这一轮能带多少历史。默认 256K，最高 512K —— 没有哪家的公开端点稳定支持单次发 1M 以上，假装能只会换来服务端的 400。超出窗口的历史仍完整留在会话记录里， 模型可以用召回工具找回来。',
            )}
          </span>
        </label>
        <label className="grid gap-1 text-13">
          {t('auto.fbce09a2', '自动压缩余量（token）')}
          <input
            aria-label={t('auto.3ee44882', '自动压缩余量')}
            className="w-40 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
            disabled={busy}
            min={0}
            onChange={(event) => void update({ reserveTokens: Number(event.target.value) || 0 })}
            step={1024}
            type="number"
            value={prefs.reserveTokens}
          />
        </label>
        <label className="grid gap-1 text-13">
          {t('auto.b70c5e93', '保留最近内容（token）')}
          <input
            aria-label={t('auto.0af003c9', '保留最近内容')}
            className="w-40 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
            disabled={busy}
            min={0}
            onChange={(event) => void update({ keepRecentTokens: Number(event.target.value) || 0 })}
            step={1024}
            type="number"
            value={prefs.keepRecentTokens}
          />
        </label>
      </div>
    </div>
  );
}

/**
 * 模型价格表：每行「模型id 输入 输出 缓存读」，单位元 / 百万 token。
 *
 * 不用表格组件：这是给愿意手填价格的人用的，一块文本框最省事。
 */
function PricingEditor() {
  const [text, setText] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);

  useEffect(() => {
    const api = window.tiAgent;
    if (!api) return;
    void api.settings
      .getPricing()
      .then((value) => {
        setText(value);
        setDraft(value);
      })
      .catch(() => setText(''));
    // 已配置的模型 id 当提示：用户照着填，不用猜模型名。
    void api.llm
      .list()
      .then((providers) =>
        setModels([...new Set(providers.flatMap((provider) => provider.models))]),
      )
      .catch(() => setModels([]));
  }, []);

  const save = async () => {
    const api = window.tiAgent;
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.settings.setPricing(draft);
      setText(saved);
      setDraft(saved);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-2" data-setting-id="model-pricing">
      <div className="grid gap-1">
        <h3 className="text-13 font-medium text-ink">{t('auto.192f30d0', '模型价格')}</h3>
        <p className="text-xs leading-relaxed text-ink-3">
          {t(
            'auto.bb493566',
            '花费默认按模型目录里的官方费率自动算（美元费率按 1 美元 ≈ 7.2 元折算，显示为估算值）。 这里每行一个模型填人民币单价，填了以你填的为准（目录里没有的模型只能这样算）。',
          )}
          {models.length > 0 &&
            t('auto.2653b792', ' 本机已配置：{{0}}。', { 0: models.join('、') })}
        </p>
      </div>
      <textarea
        aria-label={t('auto.192f30d0', '模型价格')}
        className="min-h-24 rounded-control bg-field px-2.5 py-1.5 text-13 leading-relaxed text-ink shadow-hairline outline-none transition-[background-color,box-shadow] duration-150 placeholder:text-ink-3 focus-visible:bg-surface focus-visible:shadow-[0_0_0_1px_var(--bui-accent),0_0_0_3px_var(--bui-accent-tint)]"
        disabled={text === null || busy}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={t('auto.45f11b11', '例如：\ngpt-5 7 42 0.7\ndeepseek-chat 2 8 0.4')}
        rows={4}
        value={draft}
      />
      {error && (
        <p className="text-xs text-red" role="alert">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <button
          className="rounded-control bg-accent px-3 py-1.5 text-13 font-medium text-white transition-opacity duration-150 disabled:opacity-50"
          disabled={text === null || busy || draft === text}
          onClick={() => void save()}
          type="button"
        >
          {t('auto.a3030bf8', '保存')}
        </button>
      </div>
    </div>
  );
}
