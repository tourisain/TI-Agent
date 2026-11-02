import { useEffect, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import { Textarea } from '../../../components/ui/textarea';
import type {
  WebSearchEntry,
  WebSearchEntryView,
  WebSearchKeySource,
} from '../../../../shared/api';
import { errorText } from '../../../workspace/store';
import { dialogOverlay, dialogPanel } from '../../../components/ui/motion';
import { Switch } from '../../../components/ui/beautifului/atoms/Switch';
import { cn } from '../../../lib/utils';
import { t } from '../../../app/i18n';

/** 各类型展示名（键序即表单类型按钮的排列顺序，DeepSeek 置首）。 */
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const webSearchProviderLabels = (): Record<WebSearchEntry['provider'], string> => ({
  deepseek: 'DeepSeek',
  brave: 'Brave Search API',
  google: t('auto.9297fe10', 'Google 搜索'),
  custom: t('auto.2f30bf50', '自定义端点'),
});

const providers = Object.keys(webSearchProviderLabels()) as WebSearchEntry['provider'][];

/**
 * 表单里的一份草稿：**密钥与自定义请求头不在里面** —— 它们存在主进程，界面拿不到真值。
 * hasKey / hasHeaders 只回答「配没配」，留空表示不改。
 */
interface EntryDraft {
  id?: string;
  name: string;
  provider: WebSearchEntry['provider'];
  cx?: string;
  url?: string;
  useForFetch?: boolean;
  hasKey?: boolean;
  hasHeaders?: boolean;
}

function parseHeaders(
  text: string,
): { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  const headers: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const index = line.indexOf(':');
    if (index <= 0 || !line.slice(index + 1).trim())
      return {
        ok: false,
        error: t('auto.17bb6fff', '请求头格式错误（应为 Key: Value）：{{0}}', { 0: line.trim() }),
      };
    headers[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return { ok: true, headers };
}

const headerAreaClass = 'min-h-20 resize-y py-2 font-mono text-xs';

/** 列表与新增/编辑表单两态；当前使用哪一条在聊天输入框左下角选择。 */
export function SearchConfigDialog({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<WebSearchEntryView[] | null>(null);
  /** null = 列表态；有值为表单态（无 id = 新建）。 */
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 可导入密钥的 DeepSeek 供应商；多于一个时展开选择。 */
  const [keySources, setKeySources] = useState<WebSearchKeySource[] | null>(null);
  /** 两步删除防误触：待确认的条目 id，删除键先变「确认删除」。 */
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const load = () => {
    void window.tiAgent?.capability
      .listWebSearchEntries()
      .then((list) => {
        setEntries(list);
        setError(null);
      })
      .catch((cause) => setError(errorText(cause)));
  };
  useEffect(load, []);

  const remove = async (id: string) => {
    const tiAgent = window.tiAgent;
    if (!tiAgent || busy) return;
    setBusy(true);
    try {
      const list = await tiAgent.capability.removeWebSearchEntry(id);
      setEntries(list);
      setConfirmDeleteId(null);
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  /**
   * 从「模型供应商」复制一份 DeepSeek 搜索配置。
   *
   * 密钥在主进程内部搬 —— 界面拿不到真值，也就不存在「复制到剪贴板 / 截屏泄出去」这类事。
   */
  const importFromProvider = async (providerId?: string) => {
    const tiAgent = window.tiAgent;
    if (!tiAgent || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sources = keySources ?? (await tiAgent.capability.listWebSearchKeySources());
      setKeySources(sources);
      if (sources.length === 0) {
        setError(
          t(
            'auto.5a6a4db5',
            '没有找到已配置密钥的 DeepSeek 模型供应商，请先在「模型供应商」中添加',
          ),
        );
        return;
      }
      const list = await tiAgent.capability.importWebSearchKey(providerId ?? sources[0]!.id);
      if (!list) {
        setError(t('auto.bb623c90', '导入失败：该供应商没有可用的密钥'));
        return;
      }
      setEntries(list);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root onOpenChange={(open) => !open && onClose()} open>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={cn(dialogPanel, 'max-h-[85vh] max-w-md overflow-y-auto')}>
          {draft ? (
            <EntryForm
              draft={draft}
              busy={busy}
              error={error}
              onCancel={() => {
                setDraft(null);
                setError(null);
              }}
              onBusy={setBusy}
              onError={setError}
              onSaved={(list) => {
                setEntries(list);
                setDraft(null);
                setError(null);
              }}
            />
          ) : (
            <>
              <Dialog.Title className="text-base font-semibold">
                {t('auto.9eb59138', '搜索服务')}
              </Dialog.Title>
              <Dialog.Description className="mt-2 text-xs leading-relaxed text-ink-3">
                {t(
                  'auto.5accdb10',
                  '管理搜索服务配置；当前使用哪一条在聊天输入框左下角选择。密钥加密存在本机，界面不显示原文。',
                )}
              </Dialog.Description>
              <ul className="mt-4 flex flex-col gap-2">
                {(entries ?? []).map((entry) => (
                  <li
                    className="flex items-center gap-3 rounded-card border px-3 py-2.5"
                    key={entry.id}
                  >
                    <div className="min-w-0 flex-1 grid gap-0.5">
                      <span className="truncate text-13 font-medium">{entry.name}</span>
                      <span className="text-xs text-ink-3">
                        {webSearchProviderLabels()[entry.provider]}
                        {entry.provider === 'deepseek' ? t('auto.67d19018', ' · 按次计费') : ''}
                      </span>
                    </div>
                    {confirmDeleteId === entry.id ? (
                      <Button
                        disabled={busy}
                        onClick={() => void remove(entry.id)}
                        size="sm"
                        variant="destructive"
                      >
                        {t('auto.a3ea3c17', '确认删除')}
                      </Button>
                    ) : (
                      <>
                        <Button
                          aria-label={t('auto.43478e8a', '编辑 {{0}}', { 0: entry.name })}
                          disabled={busy}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            setDraft(entry);
                          }}
                          size="icon-xs"
                          title={t('auto.05183656', '编辑')}
                          variant="ghost"
                        >
                          <Pencil />
                        </Button>
                        <Button
                          aria-label={t('auto.13620aeb', '删除 {{0}}', { 0: entry.name })}
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(entry.id)}
                          size="icon-xs"
                          title={t('auto.1147d963', '删除（含密钥，需二次确认）')}
                          variant="ghost"
                        >
                          <Trash2 />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
                {entries?.length === 0 && (
                  <li className="py-6 text-center text-13 text-ink-3">
                    {t('auto.ddceb2d0', '还没有搜索配置，点下方添加。')}
                  </li>
                )}
              </ul>
              <div className="mt-3 grid gap-2">
                <Button
                  className="w-full"
                  disabled={busy}
                  onClick={() => setDraft({ name: '', provider: 'deepseek', useForFetch: false })}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Plus />
                  {t('auto.e55f571a', '添加搜索服务')}
                </Button>
                {keySources && keySources.length > 1 ? (
                  <Select onValueChange={(value) => void importFromProvider(value)} value="">
                    <SelectTrigger
                      aria-label={t('auto.53f59455', '选择要导入密钥的 DeepSeek 供应商')}
                      className="w-full"
                    >
                      <SelectValue placeholder={t('auto.12e5cc67', '从模型供应商导入…')} />
                    </SelectTrigger>
                    <SelectContent>
                      {keySources.map((source) => (
                        <SelectItem key={source.id} value={source.id}>
                          {source.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Button
                    className="w-full"
                    disabled={busy}
                    onClick={() => void importFromProvider()}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t('auto.53235039', '从模型供应商导入')}
                  </Button>
                )}
              </div>
            </>
          )}
          {error && !draft && (
            <p className="mt-2 text-xs text-red" role="alert">
              {error}
            </p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function EntryForm({
  busy,
  draft,
  error,
  onBusy,
  onCancel,
  onError,
  onSaved,
}: {
  busy: boolean;
  draft: EntryDraft;
  error: string | null;
  onBusy: (value: boolean) => void;
  onCancel: () => void;
  onError: (message: string | null) => void;
  onSaved: (entries: WebSearchEntryView[]) => void;
}) {
  const [provider, setProvider] = useState<WebSearchEntry['provider']>(draft.provider);
  const [name, setName] = useState(draft.name);
  // 密钥与请求头不预填：界面拿不到真值。留空 = 沿用已存的那一份。
  const [apiKey, setApiKey] = useState('');
  const [cx, setCx] = useState(draft.cx ?? '');
  const [url, setUrl] = useState(draft.url ?? '');
  const [headers, setHeaders] = useState('');
  const [useForFetch, setUseForFetch] = useState(draft.useForFetch ?? false);
  /** 密钥提示：已配置时说明「留空则不修改」。 */
  const keyPlaceholder = draft.hasKey ? t('auto.dfd07104', '已配置，留空则不修改') : '';
  const keyRequired = !draft.id;

  const save = async () => {
    const tiAgent = window.tiAgent;
    if (!tiAgent || busy) return;
    onBusy(true);
    const base = { id: draft.id, name: name.trim() };
    try {
      if (provider === 'brave')
        onSaved(
          await tiAgent.capability.saveWebSearchEntry({
            ...base,
            provider: 'brave',
            apiKey: apiKey.trim(),
          }),
        );
      else if (provider === 'google')
        onSaved(
          await tiAgent.capability.saveWebSearchEntry({
            ...base,
            provider: 'google',
            apiKey: apiKey.trim(),
            cx: cx.trim(),
          }),
        );
      else if (provider === 'deepseek')
        onSaved(
          await tiAgent.capability.saveWebSearchEntry({
            ...base,
            provider: 'deepseek',
            apiKey: apiKey.trim(),
            useForFetch,
          }),
        );
      else {
        // 请求头留空 = 不改（沿用已存的那份）；填了才覆盖。
        const parsed = headers.trim()
          ? parseHeaders(headers)
          : { ok: true as const, headers: undefined };
        if (!parsed.ok) {
          onError(parsed.error);
          return;
        }
        onSaved(
          await tiAgent.capability.saveWebSearchEntry({
            ...base,
            provider: 'custom',
            url: url.trim(),
            ...(parsed.headers ? { headers: parsed.headers } : {}),
          }),
        );
      }
    } catch (cause) {
      onError(errorText(cause));
    } finally {
      onBusy(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Dialog.Title className="text-base font-semibold">
        {draft.id ? t('auto.1111a58b', '编辑搜索服务') : t('auto.e55f571a', '添加搜索服务')}
      </Dialog.Title>
      <div className="mt-4 flex flex-col gap-4">
        <div
          aria-label={t('auto.938f5d03', '搜索服务类型')}
          className="flex flex-wrap gap-2"
          role="radiogroup"
        >
          {providers.map((id) => (
            <Button
              aria-pressed={provider === id}
              disabled={busy}
              key={id}
              onClick={() => {
                if (provider === id) return;
                setProvider(id);
                // 换了类型就是另一条配置，密钥要重填（主进程不会拿旧的那份顶替）。
                setApiKey('');
              }}
              size="sm"
              type="button"
              variant={provider === id ? 'default' : 'outline'}
            >
              {webSearchProviderLabels()[id]}
            </Button>
          ))}
        </div>
        <label className="grid gap-2 text-13">
          {t('auto.d44e9b3d', '名称')}
          <Input
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            placeholder={t('auto.cca5d0f5', '区分用途或账号，如「学校账号」')}
            required
            value={name}
          />
        </label>
        {provider === 'brave' && (
          <label className="grid gap-2 text-13">
            API Key
            <Input
              autoComplete="off"
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={keyPlaceholder || 'BSA…'}
              required={keyRequired}
              spellCheck={false}
              type="password"
              value={apiKey}
            />
            <span className="text-xs leading-relaxed text-ink-3">
              {t(
                'auto.2bb33c09',
                '走 Brave 为大模型设计的 LLM Context 端点，返回从页面抽取的内容片段。',
              )}
            </span>
          </label>
        )}
        {provider === 'google' && (
          <>
            <label className="grid gap-2 text-13">
              API Key
              <Input
                autoComplete="off"
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={keyPlaceholder || 'AIza…'}
                required={keyRequired}
                spellCheck={false}
                type="password"
                value={apiKey}
              />
            </label>
            <label className="grid gap-2 text-13">
              {t('auto.23087867', '搜索引擎 ID（cx）')}
              <Input
                autoComplete="off"
                onChange={(event) => setCx(event.target.value)}
                placeholder={t('auto.55438a45', 'Programmable Search 的搜索引擎 ID')}
                required
                spellCheck={false}
                value={cx}
              />
            </label>
          </>
        )}
        {provider === 'deepseek' && (
          <>
            <label className="grid gap-2 text-13">
              API Key
              <Input
                autoComplete="off"
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={keyPlaceholder || 'sk-…'}
                required={keyRequired}
                spellCheck={false}
                type="password"
                value={apiKey}
              />
              <span className="text-xs leading-relaxed text-ink-3">
                {t('auto.9e157d65', '按成功请求计费：5 元 / 千次。')}
              </span>
            </label>
            <div className="flex items-start justify-between gap-3 rounded-card border p-3">
              <div className="grid gap-0.5">
                <span className="text-13 font-medium">
                  {t('auto.6fa856aa', '网页读取也使用 DeepSeek')}
                </span>
                <span className="text-xs leading-relaxed text-ink-3">
                  {t(
                    'auto.15037e01',
                    'web_fetch 改走官方接口，取不到正文或 PDF 时回退本地抓取；同样按次计费。',
                  )}
                </span>
              </div>
              <Switch
                checked={useForFetch}
                label={t('auto.6fa856aa', '网页读取也使用 DeepSeek')}
                onChange={setUseForFetch}
              />
            </div>
          </>
        )}
        {provider === 'custom' && (
          <>
            <label className="grid gap-2 text-13">
              {t('auto.66fb194a', '端点地址')}
              <Input
                autoComplete="off"
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://example.com/search"
                required
                spellCheck={false}
                type="url"
                value={url}
              />
              <span className="text-xs leading-relaxed text-ink-3">
                {t('auto.c6dc212d', '需返回 {{0}} 形状的 JSON（SearXNG 兼容）。', {
                  0: '{ results: [{ title, url, content }] }',
                })}
              </span>
            </label>
            <label className="grid gap-2 text-13">
              {t('auto.19895cef', '自定义请求头（可选，每行 Key: Value）')}
              <Textarea
                className={headerAreaClass}
                onChange={(event) => setHeaders(event.target.value)}
                placeholder={
                  draft.hasHeaders
                    ? t('auto.43f10288', '已配置请求头；留空则不修改，填写则覆盖')
                    : 'Authorization: Bearer …\nX-API-Key: …'
                }
                rows={3}
                spellCheck={false}
                value={headers}
              />
            </label>
          </>
        )}
      </div>
      {error && (
        <p className="mt-2 text-xs text-red" role="alert">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2 pt-4">
        <Button disabled={busy} onClick={onCancel} type="button" variant="ghost">
          {t('auto.2cd0f3be', '取消')}
        </Button>
        <Button disabled={busy} type="submit">
          {t('auto.a3030bf8', '保存')}
        </Button>
      </div>
    </form>
  );
}
