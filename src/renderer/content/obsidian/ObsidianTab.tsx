// Obsidian 标签页：左侧 Vault 笔记树，右侧笔记面板。
import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, LoaderCircle, RefreshCw } from 'lucide-react';
import { Button } from '../../components/ui/button';
import type { TabId, VaultTree as VaultTreeSnapshot } from '../../../shared/layout';
import { openVaultNote, useVaultSelection, vaultApi } from '../../workbench/registry';
import { errorTitle, showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import { t } from '../../app/i18n';
import { NoteView } from './NoteView';
import { VaultTree } from './VaultTree';
import './obsidian.css';

/** Obsidian 标签页内容：Vault 笔记树 + 笔记面板。 */
export function ObsidianTab({ groupId }: { tabId: TabId; groupId: string }) {
  const [root, setRoot] = useState<string | null>(null);
  const [tree, setTree] = useState<VaultTreeSnapshot>({ notes: [], truncated: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 选中的笔记放在共享状态里：标签页是固定的，换笔记不换标签。
  const notePath = useVaultSelection((state) => state.path);

  const load = useCallback(async () => {
    const api = vaultApi();
    if (!api) {
      setError(t('vault.notWired', 'Vault 能力尚未接入'));
      return;
    }
    setLoading(true);
    try {
      const vault = await api.root();
      setRoot(vault);
      setTree(vault ? await api.tree() : { notes: [], truncated: false });
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 还没选笔记时，Agent 最近打开过的那篇就是最合理的起点。
  useEffect(() => {
    if (notePath) return;
    let active = true;
    void vaultApi()
      ?.current()
      .then((path) => {
        if (active && path) useVaultSelection.getState().setPath(path);
      });
    return () => {
      active = false;
    };
  }, [notePath]);

  const choose = async () => {
    const api = vaultApi();
    if (!api) return;
    try {
      const picked = await api.choose();
      if (!picked) return;
      await load();
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.open, description: errorText(cause) });
    }
  };

  /** 双链按名字找笔记（先按文件名，再按路径）；找不到就提示一句。 */
  const openLink = (target: string) => {
    const wanted = target.trim().toLowerCase();
    const hit =
      tree.notes.find(
        (note) => (note.path.split('/').pop() ?? '').replace(/\.md$/i, '').toLowerCase() === wanted,
      ) ??
      tree.notes.find(
        (note) =>
          note.path.toLowerCase() === `${wanted}.md` ||
          note.path.toLowerCase().endsWith(`/${wanted}.md`),
      );
    if (!hit) {
      showToast({
        variant: 'error',
        title: t('vault.notFound', '找不到笔记：{{0}}', { 0: target }),
      });
      return;
    }
    openVaultNote(hit.path, groupId);
  };

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      aria-label={t('vault.tab', 'Obsidian')}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <FolderOpen className="size-4 shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1 truncate text-13 text-ink-2" title={root ?? ''}>
          {root ?? t('vault.noVault', '未选择 Vault')}
        </span>
        {loading && <LoaderCircle className="size-4 shrink-0 animate-spin text-ink-3" />}
        <Button size="sm" variant="ghost" onClick={() => void choose()}>
          {t('vault.choose', '选择 Vault')}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => void load()}
          title={t('vault.refresh', '刷新')}
          aria-label={t('vault.refresh', '刷新')}
        >
          <RefreshCw />
        </Button>
      </header>
      {error && (
        <p role="alert" className="shrink-0 border-b border-line px-4 py-2 text-xs text-red">
          {error}
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <VaultTree
          notes={tree.notes}
          selected={notePath}
          truncated={tree.truncated}
          onSelect={(path) => useVaultSelection.getState().setPath(path)}
        />
        <NoteView path={notePath} onOpenLink={openLink} />
      </div>
    </section>
  );
}
