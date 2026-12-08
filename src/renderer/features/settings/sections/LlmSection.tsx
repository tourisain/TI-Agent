import { useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';

/** 当前毫秒。放在模块级：组件体内直接调 Date.now() 会被 react(purity) 当成渲染期副作用。 */
const nowMs = () => Date.now();
import { Check, LoaderCircle, Lock, Pencil, PlugZap, Plus, Search, Trash2, X } from 'lucide-react';
import { StatusPill } from '@/components/ui/beautifului/atoms/StatusPill';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import { cn } from '../../../lib/utils';
import type { LlmModelSettings, LlmProviderView, LlmVerifyResult } from '../../../../shared/api';
import {
  isLoopbackUrl,
  LOCAL_ENDPOINT_HINTS,
  ROUTING_POLICIES,
  type RoutingPolicy,
} from '../../../../shared/api';
import {
  findLlmPreset,
  llmProviderPresets,
  reasoningEffortLevels,
  llmModelSettings,
  effortLevelLabel,
  LLM_MODEL_LIMIT,
  LLM_DEFAULT_CONTEXT_WINDOW,
  LLM_DEFAULT_OUTPUT_TOKENS,
  type LlmProviderPreset,
} from '../../../../shared/llm-presets';
import { SectionHeader } from '../SectionHeader';
import { UsageSection } from './UsageSection';
import { SettingsGroup } from '../SettingsGroup';
import { SettingRow } from '../SettingRow';
import { SegmentedControl } from '../../../components/ui/beautifului/atoms/SegmentedControl';
import { errorText } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { dialogOverlay, dialogPanel } from '../../../components/ui/motion';
import { t } from '../../../app/i18n';

type Detail = { mode: 'create' } | { mode: 'edit'; id: string };

/** 提供商首字母块（学 ZCode 的品牌位）：没有品牌图标时的身份标识。 */
function ProviderMonogram({ name, size }: { name: string; size: 'sm' | 'md' }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid shrink-0 place-items-center rounded-card bg-hover-2 font-medium text-ink-2',
        size === 'sm' ? 'size-6 text-2xs' : 'size-8 text-13',
      )}
    >
      {(name.trim()[0] ?? t('auto.3cc493bc', '新')).toUpperCase()}
    </span>
  );
}

function defaultDetail(providers: LlmProviderView[]): Detail | null {
  const provider = providers.find(({ enabled }) => enabled) ?? providers[0];
  return provider ? { mode: 'edit', id: provider.id } : null;
}

/** 编辑单个模型的草稿；最终随提供商保存，取消不会改变已有配置。 */
function ModelSettingsDialog({
  model,
  settings,
  onClose,
  onSave,
}: {
  model: string;
  settings: LlmModelSettings;
  onClose: () => void;
  onSave: (settings: LlmModelSettings) => void;
}) {
  const [contextWindow, setContextWindow] = useState(settings.contextWindow?.toString() ?? '');
  const [maxOutputTokens, setMaxOutputTokens] = useState(
    settings.maxOutputTokens?.toString() ?? '',
  );
  const [effortLevels, setEffortLevels] = useState(settings.effortLevels ?? []);
  const [effort, setEffort] = useState(settings.effort ?? settings.effortLevels?.[0] ?? '');
  const [vision, setVision] = useState(settings.vision ?? false);
  const [temperature, setTemperature] = useState(settings.temperature?.toString() ?? '');
  const [error, setError] = useState<string | null>(null);
  // 目录里收录的模型只列它真实支持的档位；没收录的才给全套让用户手勾。
  const offered = settings.effortLevels?.length
    ? settings.effortLevels
    : [...reasoningEffortLevels];
  const levels = offered.filter((level) => effortLevels.includes(level));
  const save = () => {
    const context = contextWindow ? Number(contextWindow) : undefined;
    const output = maxOutputTokens ? Number(maxOutputTokens) : undefined;
    const temp = temperature ? Number(temperature) : undefined;
    if (temp !== undefined && (!Number.isFinite(temp) || temp < 0 || temp > 2)) {
      setError(t('auto.a3dde415', '采样温度必须在 0 到 2 之间'));
      return;
    }
    if (
      (context !== undefined && (!Number.isSafeInteger(context) || context <= 0)) ||
      (output !== undefined && (!Number.isSafeInteger(output) || output <= 0))
    ) {
      setError(t('auto.aa398feb', 'Token 数必须是正整数'));
      return;
    }
    if (
      (context !== undefined || output !== undefined) &&
      (output ?? LLM_DEFAULT_OUTPUT_TOKENS) >= (context ?? LLM_DEFAULT_CONTEXT_WINDOW)
    ) {
      setError(t('auto.31d9b79b', '最大输出必须小于上下文窗口'));
      return;
    }
    onSave({
      ...(context ? { contextWindow: context } : {}),
      ...(output ? { maxOutputTokens: output } : {}),
      ...(vision ? { vision: true } : {}),
      ...(temp !== undefined ? { temperature: temp } : {}),
      effortLevels: levels,
      ...(levels.length
        ? { effort: levels.includes(effort as (typeof levels)[number]) ? effort : levels[0] }
        : {}),
    });
  };
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={cn(dialogPanel, 'max-h-[85vh] max-w-lg overflow-y-auto')}>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="text-base font-semibold">
              {t('auto.55a6b1f1', '编辑模型设置')}
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button
                aria-label={t('auto.f7209ab1', '关闭模型设置')}
                size="icon-xs"
                variant="ghost"
              >
                <X />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-2 text-xs text-ink-3">
            {t('auto.2a1bd882', '限制留空时沿用默认值；思考档位须由服务支持。')}
          </Dialog.Description>
          <form
            className="mt-4 grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <label className="grid gap-2 text-13">
              {t('auto.8b84338d', '模型 ID')}
              <Input readOnly value={model} />
            </label>
            <label className="grid gap-2 text-13">
              {t('auto.96458384', '上下文窗口（tokens）')}
              <Input
                aria-label={t('auto.bb074b86', '上下文窗口')}
                type="number"
                min="1"
                step="1"
                placeholder={t('auto.ade5fc53', '默认 {{0}}', { 0: LLM_DEFAULT_CONTEXT_WINDOW })}
                value={contextWindow}
                onChange={(event) => setContextWindow(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-13">
              {t('auto.d998a633', '采样温度')}
              <Input
                aria-label={t('auto.d998a633', '采样温度')}
                type="number"
                min="0"
                max="2"
                step="0.1"
                placeholder={t('auto.e523cd47', '用服务端默认')}
                value={temperature}
                onChange={(event) => setTemperature(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-13">
              {t('auto.11756fd8', '最大输出（tokens）')}
              <Input
                aria-label={t('auto.d6601037', '最大输出')}
                type="number"
                min="1"
                step="1"
                placeholder={t('auto.ade5fc53', '默认 {{0}}', { 0: LLM_DEFAULT_OUTPUT_TOKENS })}
                value={maxOutputTokens}
                onChange={(event) => setMaxOutputTokens(event.target.value)}
              />
            </label>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-13">{t('auto.facc4dee', '输入类型')}</legend>
              <div className="flex flex-wrap gap-1.5">
                {/* 文本输入固定开启：不是开关，是带锁的状态（学 ZCode 的 Text 锁定 chip）。 */}
                <span
                  className="flex items-center gap-1 rounded-control border border-transparent bg-hover-2 px-2 py-1 text-xs text-accent-foreground"
                  title={t('auto.7c19be61', '文本输入固定开启')}
                >
                  {t('auto.dd818618', '文本')}
                  <Lock aria-hidden="true" className="size-3" />
                </span>
                <button
                  type="button"
                  aria-pressed={vision}
                  className={cn(
                    'rounded-control border border-line px-2 py-1 text-xs transition-colors',
                    vision
                      ? 'border-transparent bg-hover-2 text-accent-foreground'
                      : 'text-ink-3 hover:bg-hover-2',
                  )}
                  onClick={() => setVision((current) => !current)}
                >
                  {t('auto.209c47b5', '视觉')}
                </button>
              </div>
              <p className="text-xs text-ink-3">
                {t('auto.4d4a87e6', '勾选视觉表示模型可读图片；文本固定开启。')}
              </p>
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-13">{t('auto.9dfd2ada', '思考强度档位')}</legend>
              <div className="flex flex-wrap gap-1.5">
                {offered.map((level) => (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={effortLevels.includes(level)}
                    className={cn(
                      'rounded-control border border-line px-2 py-1 text-xs transition-colors',
                      effortLevels.includes(level)
                        ? 'border-transparent bg-hover-2 text-accent-foreground'
                        : 'text-ink-3 hover:bg-hover-2',
                    )}
                    onClick={() =>
                      setEffortLevels((current) =>
                        current.includes(level)
                          ? current.filter((item) => item !== level)
                          : [...current, level],
                      )
                    }
                  >
                    {effortLevelLabel(level)}
                  </button>
                ))}
              </div>
              <p className="text-xs text-ink-3">
                {offered.length === reasoningEffortLevels.length
                  ? t('auto.1a005309', '没有查到该模型支持的档位；若它支持思考强度，请勾选后保存。')
                  : t('auto.f6d7d73f', '已按模型目录填入该模型官方支持的档位，可按需增删。')}
              </p>
            </fieldset>
            {levels.length > 0 && (
              <label className="grid gap-2 text-13">
                {t('auto.22bac85f', '默认思考强度')}
                <Select
                  value={levels.includes(effort as (typeof levels)[number]) ? effort : levels[0]}
                  onValueChange={setEffort}
                >
                  <SelectTrigger aria-label={t('auto.22bac85f', '默认思考强度')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {levels.map((level) => (
                      <SelectItem key={level} value={level}>
                        {effortLevelLabel(level)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            )}
            {error && (
              <p className="text-xs text-red" role="alert">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button onClick={onClose} variant="ghost">
                {t('auto.2cd0f3be', '取消')}
              </Button>
              <Button type="submit">{t('auto.63c73c47', '应用')}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** 设置 › 模型供应商：左侧按预设/自定义分组列出提供商，右侧编辑选中的那一个。 */
export function LlmSection() {
  const [providers, setProviders] = useState<LlmProviderView[] | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [policy, setPolicy] = useState<RoutingPolicy | null>(null);
  const [semanticEndpoint, setSemanticEndpoint] = useState('');
  const [decision, setDecision] = useState({
    endpoint: '',
    model: '',
    hasKey: false,
    enabled: true,
  });
  // 密钥不读回：输入框只装「这次要写什么」，保存后清空。
  const [decisionKey, setDecisionKey] = useState('');

  /** 读取最新列表；selectId 指定刷新后选中的提供商（保存时用，新建的此时才出现在列表里）。 */
  const refresh = (selectId?: string) => {
    void Promise.all([
      window.tiAgent?.llm.list(),
      window.tiAgent?.settings.getRoutingPolicy(),
      window.tiAgent?.settings.getSemanticEndpoint(),
      window.tiAgent?.settings.getDecisionModel(),
    ])
      .then(([views, routing, semantic, decisionModel]) => {
        const list = views ?? [];
        setProviders(list);
        setPolicy(routing ?? null);
        setSemanticEndpoint(semantic ?? '');
        setDecision(decisionModel ?? { endpoint: '', model: '', hasKey: false, enabled: true });
        setDetail((current) => {
          if (selectId && list.some(({ id }) => id === selectId)) {
            return { mode: 'edit', id: selectId };
          }
          if (current?.mode === 'create' || (current && list.some(({ id }) => id === current.id))) {
            return current;
          }
          // 首次加载与删除后回落到当前使用中的提供商。
          return defaultDetail(list);
        });
      })
      .catch((cause) => setError(errorText(cause)));
  };

  useEffect(refresh, []);

  const run = async (operation: () => Promise<void>) => {
    if (!window.tiAgent) return;
    setBusy(true);
    try {
      await operation();
      refresh();
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.8dc63d24', '供应商操作失败'),
        description: errorText(cause),
      });
    } finally {
      setBusy(false);
    }
  };

  const changePolicy = async (next: RoutingPolicy) => {
    const api = window.tiAgent;
    if (!api || busy || next === policy) return;
    setBusy(true);
    try {
      setPolicy(await api.settings.setRoutingPolicy(next));
      showToast({
        variant: 'success',
        title: t('settings.routingPolicySaved', '路由策略已更新'),
        description: t(
          'settings.routingPolicyEffect',
          '没钉死模型的会话按新策略挑服务；已经手动选过模型的会话不受影响。',
        ),
      });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  /** 保存判断模型配置：失焦才存，存回主进程归一后的值。 */
  const saveDecision = (next: {
    endpoint: string;
    model: string;
    apiKey?: string;
    enabled?: boolean;
  }) => {
    // 公网地址必须 https：判断要把会话状态发过去，密钥不该走明文。
    if (next.endpoint && !isLoopbackUrl(next.endpoint) && !next.endpoint.startsWith('https://')) {
      showToast({
        variant: 'error',
        title: errorTitle.save,
        description: t(
          'settings.decisionEndpointSecure',
          '判断模型服务地址填公网地址时必须用 https。',
        ),
      });
      return;
    }
    void window.tiAgent?.settings
      .setDecisionModel(next)
      .then((saved) => setDecision(saved))
      .catch((cause) =>
        showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) }),
      );
  };

  if (!window.tiAgent) {
    return (
      <div className="grid gap-10" data-setting-id="providers">
        <SectionHeader title={t('auto.4044def8', '模型供应商')} />
        <p className="text-13 text-ink-3">{t('auto.918641b2', '模型供应商配置仅在桌面端可用。')}</p>
      </div>
    );
  }

  const selected =
    detail?.mode === 'edit' ? ((providers ?? []).find(({ id }) => id === detail.id) ?? null) : null;
  const policyLabels: Record<RoutingPolicy, string> = {
    manual: t('settings.routingManual', '手动'),
    'local-first': t('settings.routingLocalFirst', '本地优先'),
    'cloud-first': t('settings.routingCloudFirst', '云端优先'),
  };
  const policyDescriptions: Record<RoutingPolicy, string> = {
    manual: t('settings.routingManualDesc', '沿用最近用过的模型服务，端点不通也不自动换。'),
    'local-first': t(
      'settings.routingLocalFirstDesc',
      '先用本机推理服务；本机不通时改用云端 —— 这一步会把内容发到云端。',
    ),
    'cloud-first': t(
      'settings.routingCloudFirstDesc',
      '先用云端服务；云端不通时改用本机推理服务 —— 这一步会把内容留在本机。',
    ),
  };
  // 新建草稿没有 provider；编辑态的目标由列表解出（提供商被删除后由 refresh 收敛）。
  const detailProvider = detail?.mode === 'create' ? null : selected;
  const detailOpen = detail?.mode === 'create' || selected !== null;
  const groups = [
    {
      label: t('auto.f1de1e26', '预设'),
      items: (providers ?? []).filter(({ presetId }) => findLlmPreset(presetId)),
    },
    {
      label: t('auto.4eafa9e9', '自定义'),
      items: (providers ?? []).filter(({ presetId }) => !findLlmPreset(presetId)),
    },
  ];

  /** 保存结果并入列表；只有仍停留在本次保存的详情时才切到保存后的提供商。 */
  const handleSaved = (saved: LlmProviderView, source: Detail) => {
    setProviders((current) =>
      current?.some(({ id }) => id === saved.id)
        ? current.map((item) => (item.id === saved.id ? saved : item))
        : [...(current ?? []), saved],
    );
    setDetail((current) => (current === source ? { mode: 'edit', id: saved.id } : current));
    refresh();
  };

  return (
    <div className="grid gap-10" data-setting-id="providers">
      <SectionHeader
        action={
          <Button onClick={() => setDetail({ mode: 'create' })} size="sm">
            <Plus />
            {t('auto.a9606415', '添加提供商')}
          </Button>
        }
        title={t('auto.4044def8', '模型供应商')}
      />
      <SettingsGroup
        description={t(
          'settings.routingPolicyHint',
          '会话没有显式选定模型时，按这个顺序挑模型服务；端点不通时自动换下一家并弹窗提示。',
        )}
        title={t('settings.routingPolicy', '路由策略')}
      >
        <SettingRow
          description={policyDescriptions[policy ?? 'manual']}
          settingId="routing-policy"
          title={t('settings.routingPolicyRow', '策略')}
        >
          <SegmentedControl
            disabled={busy || policy === null}
            labels={policyLabels}
            onChange={(next) => void changePolicy(next)}
            options={[...ROUTING_POLICIES]}
            value={policy ?? 'manual'}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup
        description={t(
          'settings.semanticEndpointHint',
          '填一个本机推理服务的地址（llama-server 之类），检索时会按意思也能找到文件 —— 名字对不上但说的是同一件事也找得着。留空＝只用符号索引。',
        )}
        title={t('settings.semanticEndpointGroup', '语义召回')}
      >
        <SettingRow
          description={t(
            'settings.semanticEndpointRow',
            '服务地址：推理服务要带 embedding 模型；带重排模型时会顺带把最贴题的结果排前面。',
          )}
          settingId="semantic-endpoint"
          title={t('settings.semanticEndpoint', '语义服务地址')}
        >
          <input
            aria-label={t('settings.semanticEndpoint', '语义服务地址')}
            className="w-44 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
            onChange={(event) => setSemanticEndpoint(event.target.value)}
            // 失焦才存：边打字边写盘会把半截地址也存进去。
            onBlur={() => {
              void window.tiAgent?.settings
                .setSemanticEndpoint(semanticEndpoint)
                .then((url) => setSemanticEndpoint(url))
                .catch((cause) =>
                  showToast({
                    variant: 'error',
                    title: errorTitle.save,
                    description: errorText(cause),
                  }),
                );
            }}
            placeholder={t('settings.semanticEndpointPlaceholder', 'http://127.0.0.1:9931')}
            value={semanticEndpoint}
          />
        </SettingRow>
      </SettingsGroup>
      <UsageSection />
      <SettingsGroup
        description={t(
          'settings.decisionHint',
          '内部辅助判断用的模型：只在两个决策点被调用 —— 决定「先试哪个端点」「验证没过要不要再来一轮」。可以填本机小模型，也可以填官方的云端判断服务（填公网地址要把会话状态发过去）；两个都留空＝不启用，行为与现在完全一样。',
        )}
        title={t('settings.decisionGroup', '判断模型（可选）')}
      >
        <SettingRow
          description={t(
            'settings.decisionEnabledRow',
            '关掉后两个决策点都不再调用它：配置留着，随时可以开回来。',
          )}
          settingId="decision-enabled"
          title={t('settings.decisionEnabled', '启用判断模型')}
        >
          <Switch
            checked={decision.enabled}
            label={t('settings.decisionEnabled', '启用判断模型')}
            onChange={(next) =>
              saveDecision({ endpoint: decision.endpoint, model: decision.model, enabled: next })
            }
          />
        </SettingRow>
        <SettingRow
          description={t(
            'settings.decisionEndpointRow',
            'OpenAI 兼容的服务地址：本机服务例如 http://127.0.0.1:8080/v1，官方云端服务填 https 地址。',
          )}
          settingId="decision-endpoint"
          title={t('settings.decisionEndpoint', '判断模型服务地址')}
        >
          <input
            aria-label={t('settings.decisionEndpoint', '判断模型服务地址')}
            className="w-44 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
            onChange={(event) =>
              setDecision((current) => ({ ...current, endpoint: event.target.value }))
            }
            // 失焦才存：边打字边写盘会把半截地址也存进去。
            onBlur={() => saveDecision({ endpoint: decision.endpoint, model: decision.model })}
            placeholder={t(
              'settings.decisionEndpointPlaceholder',
              'http://127.0.0.1:8080/v1 或 https://…/v1',
            )}
            value={decision.endpoint}
          />
        </SettingRow>
        <SettingRow
          description={t(
            'settings.decisionModelRow',
            '这个服务上跑的模型 id；只用来出选择与概率，不写代码也不聊天。',
          )}
          settingId="decision-model"
          title={t('settings.decisionModel', '判断模型 ID')}
        >
          <input
            aria-label={t('settings.decisionModel', '判断模型 ID')}
            className="w-44 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
            onChange={(event) =>
              setDecision((current) => ({ ...current, model: event.target.value }))
            }
            // 失焦才存：模型名同样按回车/失焦整段写入，不逐键落盘。
            onBlur={() => saveDecision({ endpoint: decision.endpoint, model: decision.model })}
            placeholder={t('settings.decisionModelPlaceholder', '例如 qwen2.5-0.5b')}
            value={decision.model}
          />
        </SettingRow>
        <SettingRow
          description={t(
            'settings.decisionApiKeyRow',
            '云端判断服务需要密钥；填了会加密存在本机、不回显。留空＝不改已设的密钥。',
          )}
          settingId="decision-api-key"
          title={t('settings.decisionApiKey', '判断模型 API Key')}
        >
          <div className="flex items-center gap-2">
            <input
              aria-label={t('settings.decisionApiKey', '判断模型 API Key')}
              className="w-44 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
              onChange={(event) => setDecisionKey(event.target.value)}
              onBlur={() => {
                if (!decisionKey) return;
                void saveDecision({
                  endpoint: decision.endpoint,
                  model: decision.model,
                  apiKey: decisionKey,
                });
                setDecisionKey('');
              }}
              placeholder={
                decision.hasKey
                  ? t('settings.decisionApiKeySet', '已设置（填新的可替换）')
                  : t('settings.decisionApiKeyPlaceholder', 'sk-…')
              }
              type="password"
              value={decisionKey}
            />
            {decision.hasKey && (
              <button
                className="text-12 text-ink-3 underline"
                onClick={() =>
                  void saveDecision({
                    endpoint: decision.endpoint,
                    model: decision.model,
                    apiKey: '',
                  })
                }
                type="button"
              >
                {t('settings.decisionApiKeyClear', '清除')}
              </button>
            )}
          </div>
        </SettingRow>
      </SettingsGroup>
      {/* 主从两栏：左栏固定 15rem（w-60 档）承载列表，右栏是详情表单；中屏以下改为上下堆叠。 */}
      <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-6">
        <div className="grid content-start gap-1">
          {groups.map(({ label, items }) =>
            items.length ? (
              <div className="grid" key={label}>
                <p className="px-2 pb-1 pt-3 text-xs font-medium text-ink-3">{label}</p>
                <ul className="grid gap-0.5">
                  {items.map((provider) => {
                    const active = detail?.mode === 'edit' && detail.id === provider.id;
                    return (
                      <li key={provider.id}>
                        <button
                          aria-current={active ? 'true' : undefined}
                          className={cn(
                            'flex h-8 w-full min-w-0 items-center gap-2.5 rounded-card px-2 text-left text-13 transition-colors',
                            active
                              ? 'bg-hover font-medium text-accent-foreground'
                              : 'text-ink-2 hover:bg-hover hover:text-ink',
                          )}
                          onClick={() => setDetail({ mode: 'edit', id: provider.id })}
                          type="button"
                        >
                          <ProviderMonogram name={provider.name} size="sm" />
                          <span className="truncate">{provider.name}</span>
                          {/* 状态点：绿=启用（进入会话的模型候选），灰=停用。 */}
                          <span
                            aria-hidden="true"
                            className={cn(
                              'ms-auto size-1.5 shrink-0 rounded-full',
                              provider.enabled ? 'bg-green' : 'bg-line-strong',
                            )}
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null,
          )}
        </div>
        {detailOpen ? (
          // 详情面板自带底色块：窄屏下两栏堆叠时，它要和上面的提供商列表分得开。
          <SettingsGroup>
            <div className="py-4">
              <ProviderDetail
                busy={busy}
                key={detailProvider?.id ?? 'create'}
                onCancelCreate={() => setDetail(defaultDetail(providers ?? []))}
                onRemove={(id) => void run(() => window.tiAgent!.llm.remove(id))}
                onSaved={(saved) => handleSaved(saved, detail!)}
                onSetEnabled={(id, enabled) =>
                  void run(() => window.tiAgent!.llm.setEnabled(id, enabled))
                }
                provider={detailProvider}
              />
            </div>
          </SettingsGroup>
        ) : providers?.length === 0 ? (
          <SettingsGroup>
            <p className="py-3.5 text-13 text-ink-3">
              {t('auto.b618f711', '还没有配置提供商。添加一个以启用对话。')}
            </p>
          </SettingsGroup>
        ) : null}
      </div>
      {error && (
        <p className="text-xs [overflow-wrap:anywhere] text-red" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** 预设只用于预填默认值；编辑时密钥留空表示沿用已保存密钥。 */
function ProviderDetail({
  busy,
  onCancelCreate,
  onRemove,
  onSaved,
  onSetEnabled,
  provider,
}: {
  /** 切换使用中与删除进行中：与列表共用同一 busy。 */
  busy: boolean;
  onCancelCreate: () => void;
  onRemove: (id: string) => void;
  onSaved: (provider: LlmProviderView) => void;
  onSetEnabled: (id: string, enabled: boolean) => void;
  /** 新建草稿时为 null；编辑时为该提供商的最新视图。 */
  provider: LlmProviderView | null;
}) {
  const creating = provider === null;
  const initialPreset = provider
    ? (findLlmPreset(provider.presetId) ??
      llmProviderPresets.find((preset) => preset.id === 'custom')!)
    : llmProviderPresets[0]!;
  const [presetId, setPresetId] = useState(initialPreset.id);
  const [name, setName] = useState(provider?.name ?? initialPreset.name);
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? initialPreset.baseUrl);
  const [apiKey, setApiKey] = useState('');
  // 回环地址上的本地推理服务默认不开鉴权：密钥留空即可，不必为它编一个假串。
  const localEndpoint = isLoopbackUrl(baseUrl);
  const [models, setModels] = useState<string[]>(
    provider ? [...provider.models] : [...initialPreset.models],
  );
  const [modelInput, setModelInput] = useState('');
  const [modelConfigs, setModelConfigs] = useState<Record<string, LlmModelSettings>>(() =>
    provider
      ? Object.fromEntries(provider.models.map((id) => [id, llmModelSettings(provider, id)]))
      : {},
  );
  const [addingModel, setAddingModel] = useState(false);
  const [editingModel, setEditingModel] = useState<string | null>(null);
  // 提示词缓存：端点认 Anthropic 风格 cache_control 时，请求带缓存断点，前缀按缓存价计费。
  const [cacheControl, setCacheControl] = useState(provider?.cacheControl ?? false);
  const [modelResults, setModelResults] = useState<Record<string, LlmVerifyResult | 'pending'>>({});
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const connectionVersion = useRef(0);
  const modelCheckVersion = useRef<Record<string, number>>({});
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<LlmVerifyResult | null>(null);
  /** 上次拉模型列表的时刻：打开对话框时自动刷新，但短时间内不重复请求同一端点。 */
  const lastVerifyAt = useRef(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 编辑态即时保存的提交快照：所有字段改动同步写这里，persist 读取它组装完整保存载荷。
  const formRef = useRef({ name, baseUrl, apiKey, models, modelConfigs, cacheControl });

  const invalidateDetection = () => {
    connectionVersion.current += 1;
    // 地址或密钥变了：缓存作废，下次打开对话框必须重新拉。
    lastVerifyAt.current = 0;
    setVerifying(false);
    setVerifyResult(null);
    setModelResults({});
    setImportNotice(null);
  };

  const applyPreset = (preset: LlmProviderPreset) => {
    setPresetId(preset.id);
    setName(preset.id === 'custom' ? '' : preset.name);
    setBaseUrl(preset.baseUrl);
    setModels([...preset.models]);
    setModelConfigs({});
    invalidateDetection();
  };

  const addModel = (id: string) => {
    const value = id.trim();
    if (!value || models.includes(value)) return;
    if (value.length > 200) {
      setImportNotice(t('auto.26702f8d', '模型 ID 不能超过 200 个字符'));
      return;
    }
    if (models.length >= LLM_MODEL_LIMIT) {
      setImportNotice(t('auto.8e35a5be', '模型数量已达 64 个，请先移除部分模型'));
      return;
    }
    const nextModels = [...models, value];
    formRef.current.models = nextModels;
    setModels(nextModels);
    setModelInput('');
    setImportNotice(null);
    void persist();
  };

  const removeModel = (value: string) => {
    if (models.length <= 1) {
      setImportNotice(t('auto.81d66d8c', '至少保留一个模型'));
      return;
    }
    modelCheckVersion.current[value] = (modelCheckVersion.current[value] ?? 0) + 1;
    const nextConfigs = { ...modelConfigs };
    delete nextConfigs[value];
    formRef.current.modelConfigs = nextConfigs;
    setModelConfigs(nextConfigs);
    setModelResults((current) => {
      const next = { ...current };
      delete next[value];
      return next;
    });
    const nextModels = models.filter((item) => item !== value);
    formRef.current.models = nextModels;
    setModels(nextModels);
    void persist();
  };

  const importModels = (list: string[]) => {
    const merged = [...new Set([...models, ...list])];
    const imported = merged.slice(0, LLM_MODEL_LIMIT);
    formRef.current.models = imported;
    setModels(imported);
    setImportNotice(
      merged.length > LLM_MODEL_LIMIT
        ? t('auto.5a4acb03', '模型数量过多，最多保留 64 个，{{0}} 个未导入', {
            0: merged.length - LLM_MODEL_LIMIT,
          })
        : t('auto.d0cff0a7', '已导入 {{0}} 个模型', { 0: imported.length - models.length }),
    );
    void persist();
  };

  const verify = async () => {
    if (!window.tiAgent || verifying) return;
    lastVerifyAt.current = nowMs();
    setVerifying(true);
    setVerifyResult(null);
    const version = connectionVersion.current;
    try {
      const result = await window.tiAgent.llm.verify({
        id: provider?.id,
        baseUrl,
        apiKey: apiKey || undefined,
      });
      if (version === connectionVersion.current) {
        setVerifyResult(result);
        // 检测顺带探出的真实 API 根（裸源地址补 /v1）直接采用：对话端点与它同前缀。
        if (result.baseUrl) {
          formRef.current.baseUrl = result.baseUrl;
          setBaseUrl(result.baseUrl);
          void persist();
        }
      }
    } catch (cause) {
      if (version === connectionVersion.current)
        setVerifyResult({ ok: false, message: errorText(cause) });
    } finally {
      if (version === connectionVersion.current) setVerifying(false);
    }
  };

  const verifyModel = async (id: string) => {
    if (!window.tiAgent || modelResults[id] === 'pending') return;
    const version = connectionVersion.current;
    const modelVersion = (modelCheckVersion.current[id] ?? 0) + 1;
    modelCheckVersion.current[id] = modelVersion;
    setModelResults((current) => ({ ...current, [id]: 'pending' }));
    try {
      const result = await window.tiAgent.llm.verifyModel({
        id: provider?.id,
        baseUrl,
        apiKey: apiKey || undefined,
        model: id,
        settings: modelConfigs[id],
      });
      if (version === connectionVersion.current && modelVersion === modelCheckVersion.current[id]) {
        setModelResults((current) => ({ ...current, [id]: result }));
        if (result.baseUrl) {
          formRef.current.baseUrl = result.baseUrl;
          setBaseUrl(result.baseUrl);
          void persist();
        }
      }
    } catch (cause) {
      if (version === connectionVersion.current && modelVersion === modelCheckVersion.current[id])
        setModelResults((current) => ({
          ...current,
          [id]: { ok: false, message: errorText(cause) },
        }));
    }
  };

  /** 编辑态即时保存：整体写入当前表单；创建态不在此路径（由「保存」显式提交）。 */
  const persist = async () => {
    if (creating || !window.tiAgent) return;
    const d = formRef.current;
    if (!d.name.trim()) {
      setError(t('auto.e8365416', '名称不能为空'));
      return;
    }
    try {
      new URL(d.baseUrl);
    } catch {
      setError(t('auto.50237980', 'API 地址格式不正确'));
      return;
    }
    setError(null);
    try {
      const saved = await window.tiAgent.llm.save({
        id: provider.id,
        name: d.name,
        baseUrl: d.baseUrl,
        apiKey: d.apiKey || undefined,
        models: d.models,
        modelConfigs: Object.fromEntries(
          d.models.map((id) => [id, d.modelConfigs[id] ?? { effortLevels: [] }]),
        ),
        presetId: provider.presetId,
        cacheControl: d.cacheControl,
      });
      if (d.apiKey) {
        d.apiKey = '';
        setApiKey('');
      }
      onSaved(saved);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    }
  };

  /** 文本字段失焦时的免打扰保存：与已保存值相同就跳过，不因单纯切焦而写盘。 */
  const persistIfChanged = () => {
    if (creating) return;
    const d = formRef.current;
    if (
      d.name !== provider.name ||
      d.baseUrl.replace(/\/+$/, '') !== provider.baseUrl ||
      d.apiKey !== ''
    )
      void persist();
  };

  const save = async () => {
    if (!window.tiAgent || saving) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await window.tiAgent.llm.save({
        id: provider?.id,
        name,
        baseUrl,
        apiKey: apiKey || undefined,
        models,
        modelConfigs: Object.fromEntries(
          models.map((id) => [id, modelConfigs[id] ?? { effortLevels: [] }]),
        ),
        presetId: provider ? provider.presetId : presetId === 'custom' ? null : presetId,
        cacheControl,
      });
      // 新建即启用；创建成功切换到该提供商的编辑态（组件按 id 重挂载，无需手动同步字段）。
      onSaved(saved);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  };

  const preset = findLlmPreset(presetId);

  return (
    <div className="grid content-start gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <ProviderMonogram name={provider?.name ?? name} size="md" />
          <strong className="truncate text-base font-semibold">
            {provider?.name ?? t('auto.a947c3f9', '新建提供商')}
          </strong>
        </div>
        {provider && (
          <div className="flex shrink-0 items-center gap-2">
            <Switch
              checked={provider.enabled}
              disabled={busy}
              label={
                provider.enabled
                  ? t('auto.b2c73991', '停用 {{0}}', { 0: provider.name })
                  : t('auto.fc8feec0', '启用 {{0}}', { 0: provider.name })
              }
              onChange={(enabled) => onSetEnabled(provider.id, enabled)}
            />
            {confirmDelete ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => onRemove(provider.id)}
                  size="sm"
                  variant="destructive"
                >
                  {t('auto.a3ea3c17', '确认删除')}
                </Button>
                <Button
                  aria-label={t('auto.a6926595', '取消删除')}
                  onClick={() => setConfirmDelete(false)}
                  size="sm"
                  variant="ghost"
                >
                  {t('auto.2cd0f3be', '取消')}
                </Button>
              </>
            ) : (
              <Button
                aria-label={t('auto.13620aeb', '删除 {{0}}', { 0: provider.name })}
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
                size="icon-sm"
                variant="ghost"
              >
                <Trash2 />
              </Button>
            )}
          </div>
        )}
      </div>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (creating) void save();
          else void persist();
        }}
      >
        {creating && (
          <div className="grid gap-2 text-13">
            {t('auto.f1de1e26', '预设')}
            <Select
              onValueChange={(value) =>
                applyPreset(llmProviderPresets.find((item) => item.id === value)!)
              }
              value={presetId}
            >
              <SelectTrigger aria-label={t('auto.f1de1e26', '预设')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {llmProviderPresets.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.id === 'custom' ? t('auto.4eafa9e9', '自定义') : item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <label className="grid gap-2 text-13">
          {t('auto.d44e9b3d', '名称')}
          <Input
            autoComplete="off"
            onBlur={() => persistIfChanged()}
            onChange={(event) => {
              formRef.current.name = event.target.value;
              setName(event.target.value);
            }}
            required
            value={name}
          />
        </label>
        <div className="grid gap-2">
          <label className="grid gap-2 text-13">
            {t('auto.d94c3fb8', 'API 地址')}
            <Input
              autoComplete="off"
              onBlur={() => persistIfChanged()}
              onChange={(event) => {
                formRef.current.baseUrl = event.target.value;
                setBaseUrl(event.target.value);
                invalidateDetection();
              }}
              placeholder="https://api.example.com/v1"
              required
              type="url"
              value={baseUrl}
            />
          </label>
          <p className="text-xs leading-relaxed text-ink-3">
            {t(
              'auto.7cbee82f',
              '只支持 OpenAI 兼容的对话接口：地址填 OpenAI 兼容端点（一般带 /v1）；原生 Anthropic / Gemini 端点不直连，需要经兼容网关接入。',
            )}
          </p>
          {/* 本地推理服务是常见用法：给一键填入，省得用户去翻各家的默认端口。 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-ink-3">
              {t('settings.localEndpointLabel', '本地推理服务：')}
            </span>
            {LOCAL_ENDPOINT_HINTS.map((hint) => (
              <button
                className="rounded border border-ink-3/30 px-1.5 py-0.5 text-xs text-ink-2 hover:border-ink-3/60"
                key={hint.name}
                onClick={() => {
                  formRef.current.baseUrl = hint.baseUrl;
                  setBaseUrl(hint.baseUrl);
                  invalidateDetection();
                }}
                title={hint.baseUrl}
                type="button"
              >
                {hint.name}
              </button>
            ))}
          </div>
          {localEndpoint && (
            <p className="text-xs leading-relaxed text-ink-3">
              {t(
                'settings.localEndpointHint',
                '这是本机地址：可以直接用你自己的显卡跑模型，密钥留空即可。',
              )}
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-3 text-13">
            <span>{t('settings.llmCacheControl', '提示词缓存')}</span>
            <Switch
              checked={cacheControl}
              disabled={busy}
              label={t('settings.llmCacheControl', '提示词缓存')}
              onChange={(next) => {
                setCacheControl(next);
                formRef.current.cacheControl = next;
                // 开关即刻生效，不用等用户点保存。
                if (!creating) void persist();
              }}
            />
          </div>
          <p className="text-xs leading-relaxed text-ink-3">
            {t(
              'settings.llmCacheControlHint',
              '端点认 Anthropic 风格 cache_control 时打开：请求会带缓存断点，提示词前缀命中后按约十分之一的价计费，长会话省得最明显。不认这个字段的端点会直接报错，所以只给兼容网关开。',
            )}
          </p>
        </div>
        <div className="grid gap-2 text-13">
          <div className="flex items-center justify-between">
            <span>API Key</span>
            {preset?.keyUrl && (
              <a
                className="text-xs text-ink-3 underline-offset-2 hover:underline"
                href={preset.keyUrl}
                rel="noreferrer"
                target="_blank"
              >
                {t('auto.4ab9f5af', '获取密钥')}
              </a>
            )}
          </div>
          <Input
            autoComplete="off"
            onBlur={() => persistIfChanged()}
            onChange={(event) => {
              formRef.current.apiKey = event.target.value;
              setApiKey(event.target.value);
              invalidateDetection();
            }}
            placeholder={creating ? 'sk-…' : t('auto.4ae398eb', '已保存，留空保持不变')}
            required={creating && !localEndpoint}
            type="password"
            value={apiKey}
          />
          {/* 密钥去向无法从输入框本身看出，需要就地说明。 */}
          <p className="text-xs leading-relaxed text-ink-3">
            {localEndpoint
              ? t(
                  'settings.localEndpointNoKey',
                  '本地端点默认不开鉴权，密钥留空即可；服务真要鉴权时填任意串。密钥经系统加密保存在本机，不会回传页面。',
                )
              : t(
                  'auto.24380826',
                  '密钥经系统加密保存在本机，不会回传页面。留空即沿用已保存的密钥。',
                )}
          </p>
        </div>
        <div className="grid gap-2 text-13">
          <div className="flex items-center justify-between gap-2">
            <span>
              {t('auto.c411369b', '模型列表{{0}}', { 0: ' ' })}
              <span className="text-xs text-ink-3">
                {models.length} / {LLM_MODEL_LIMIT}
              </span>
            </span>
            <div className="flex items-center gap-2">
              <Button
                disabled={verifying || !baseUrl}
                onClick={() => void verify()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {verifying ? <LoaderCircle className="animate-spin" /> : null}
                {verifying ? t('auto.3a1abf34', '检测中…') : t('auto.6b209970', '检测模型')}
              </Button>
              <Button
                onClick={() => {
                  setAddingModel(true);
                  // 供应商会下架和新增模型：每次打开都刷新一次可用列表，
                  // 30 秒内不重复请求（连续开关对话框时不打接口）。
                  if (!verifying && nowMs() - lastVerifyAt.current > 30_000) void verify();
                }}
                size="sm"
                variant="secondary"
              >
                <Plus />
                {t('auto.168e845a', '添加模型')}
              </Button>
            </div>
          </div>
          {verifyResult && (
            <p
              className={cn(
                'flex flex-wrap items-center gap-1.5 text-xs [overflow-wrap:anywhere]',
                verifyResult.ok ? 'text-success' : 'text-red',
              )}
              role="status"
            >
              {verifyResult.ok && <Check className="size-3.5 shrink-0" />}
              {verifyResult.message}
              {verifyResult.latencyMs !== undefined && (
                <span className="text-ink-3">
                  · {t('settings.llmLatency', '往返 {{0}} ms', { 0: verifyResult.latencyMs })}
                </span>
              )}
              {verifyResult.ok && verifyResult.models?.length ? (
                <button
                  className="underline underline-offset-2"
                  onClick={() => importModels(verifyResult.models!)}
                  type="button"
                >
                  {t('auto.edae252a', '一键导入')}
                </button>
              ) : null}
            </p>
          )}
          <ul className="divide-y">
            {models.map((id) => {
              const settings = modelConfigs[id];
              const result = modelResults[id];
              return (
                <li className="grid gap-1 px-3 py-2" key={id}>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-xs" title={id}>
                      {id}
                    </span>
                    {settings?.vision && (
                      <StatusPill className="h-5 px-2 text-xs" dot={false}>
                        {t('auto.209c47b5', '视觉')}
                      </StatusPill>
                    )}
                    {settings?.contextWindow && (
                      <StatusPill className="h-5 px-2 text-xs" dot={false}>
                        {Intl.NumberFormat('en', { notation: 'compact' }).format(
                          settings.contextWindow,
                        )}
                      </StatusPill>
                    )}
                    <div className="flex shrink-0 items-center">
                      <Button
                        aria-label={t('auto.6e3213ab', '检测模型 {{0}}', { 0: id })}
                        disabled={!baseUrl || result === 'pending'}
                        onClick={() => void verifyModel(id)}
                        size="icon-xs"
                        title={t('auto.584ab75d', '检测可用性')}
                        variant="ghost"
                      >
                        {result === 'pending' ? (
                          <LoaderCircle className="animate-spin" />
                        ) : (
                          <PlugZap />
                        )}
                      </Button>
                      <Button
                        aria-label={t('auto.ac838697', '编辑模型 {{0}}', { 0: id })}
                        onClick={() => setEditingModel(id)}
                        size="icon-xs"
                        title={t('auto.c7ea2c9b', '编辑模型')}
                        variant="ghost"
                      >
                        <Pencil />
                      </Button>
                      <Button
                        aria-label={t('auto.7f2344d9', '移除模型 {{0}}', { 0: id })}
                        onClick={() => removeModel(id)}
                        size="icon-xs"
                        title={t('auto.11c67ef2', '移除模型')}
                        variant="ghost"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  {settings?.effortLevels?.length ? (
                    <span className="text-xs text-ink-3">
                      {t('auto.8595f32f', '思考：{{0}}', { 0: settings.effortLevels.join(' · ') })}
                    </span>
                  ) : null}
                  {result && result !== 'pending' && (
                    <p
                      className={cn(
                        'text-xs [overflow-wrap:anywhere]',
                        result.ok ? 'text-success' : 'text-red',
                      )}
                      role="status"
                    >
                      {result.message}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {importNotice && (
            <p className="text-xs text-ink-3" role="status">
              {importNotice}
            </p>
          )}
          <p className="text-xs leading-relaxed text-ink-3">
            {t('auto.9cd896f0', '列表结果不代表模型可调用，可用性请用模型行的检测按钮确认。')}
          </p>
        </div>
        {error && (
          <p className="text-xs text-red" role="alert">
            {error}
          </p>
        )}
        {/* 创建需一次性提交（密钥与地址无法逐键生效）；编辑态全部即时保存，没有底部按钮。 */}
        {creating && (
          <div className="flex items-center justify-end gap-2">
            <Button onClick={onCancelCreate} variant="ghost">
              {t('auto.2cd0f3be', '取消')}
            </Button>
            <Button disabled={saving || !models.length} type="submit">
              {saving ? t('auto.d3d21191', '处理中…') : t('auto.a3030bf8', '保存')}
            </Button>
          </div>
        )}
      </form>
      {addingModel && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) setAddingModel(false);
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className={dialogOverlay} />
            <Dialog.Content className={cn(dialogPanel, 'max-h-[85vh] max-w-md overflow-y-auto')}>
              <div className="flex items-center justify-between gap-2">
                <Dialog.Title className="text-base font-semibold">
                  {t('auto.168e845a', '添加模型')}
                </Dialog.Title>
                <Dialog.Close asChild>
                  <Button
                    aria-label={t('auto.188881d3', '关闭添加模型')}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <X />
                  </Button>
                </Dialog.Close>
              </div>
              <Dialog.Description className="mt-2 text-xs text-ink-3">
                {t(
                  'auto.de5209ba',
                  '先检测模型列表，再搜索添加；未提供列表接口时可手动输入模型 ID。',
                )}
              </Dialog.Description>
              <div className="mt-4 grid gap-3">
                <Button
                  disabled={verifying || !baseUrl}
                  onClick={() => void verify()}
                  size="sm"
                  variant="secondary"
                >
                  {verifying ? <LoaderCircle className="animate-spin" /> : <Search />}{' '}
                  {verifying ? t('auto.3a1abf34', '检测中…') : t('auto.6b209970', '检测模型')}
                </Button>
                <Input
                  aria-label={t('auto.ecef8b51', '搜索或输入模型 ID')}
                  value={modelInput}
                  onChange={(event) => setModelInput(event.target.value)}
                  placeholder={t('auto.0ac21deb', '搜索或输入模型 ID…')}
                />
                <ul className="max-h-60 overflow-y-auto divide-y rounded-card border border-line">
                  {(verifyResult?.models ?? [])
                    .filter((id) => id.toLowerCase().includes(modelInput.trim().toLowerCase()))
                    .map((id) => (
                      <li className="flex min-w-0 items-center gap-2 px-3 py-2" key={id}>
                        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={id}>
                          {id}
                        </span>
                        <Button
                          aria-label={t('auto.7727d888', '添加模型 {{0}}', { 0: id })}
                          disabled={models.includes(id) || models.length >= LLM_MODEL_LIMIT}
                          onClick={() => addModel(id)}
                          size="icon-xs"
                          variant="ghost"
                        >
                          {models.includes(id) ? <Check /> : <Plus />}
                        </Button>
                      </li>
                    ))}
                </ul>
                {verifyResult && (
                  <p
                    className={cn('text-xs', verifyResult.ok ? 'text-success' : 'text-red')}
                    role="status"
                  >
                    {verifyResult.message}
                  </p>
                )}
                {importNotice && (
                  <p className="text-xs text-ink-3" role="status">
                    {importNotice}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2">
                  {verifyResult?.models?.length ? (
                    <Button
                      onClick={() => importModels(verifyResult.models!)}
                      size="sm"
                      variant="secondary"
                    >
                      {t('auto.edae252a', '一键导入')}
                    </Button>
                  ) : null}
                  <Button
                    disabled={!modelInput.trim() || models.includes(modelInput.trim())}
                    onClick={() => addModel(modelInput)}
                    size="sm"
                  >
                    {t('auto.f70e8f69', '添加此 ID')}
                  </Button>
                </div>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
      {editingModel && (
        <ModelSettingsDialog
          key={editingModel}
          model={editingModel}
          settings={modelConfigs[editingModel] ?? {}}
          onClose={() => setEditingModel(null)}
          onSave={(settings) => {
            modelCheckVersion.current[editingModel] =
              (modelCheckVersion.current[editingModel] ?? 0) + 1;
            const nextConfigs = { ...modelConfigs, [editingModel]: settings };
            formRef.current.modelConfigs = nextConfigs;
            setModelConfigs(nextConfigs);
            setModelResults((current) => {
              const next = { ...current };
              delete next[editingModel];
              return next;
            });
            setEditingModel(null);
            void persist();
          }}
        />
      )}
    </div>
  );
}
