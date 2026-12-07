// Obsidian Vault 的渲染层通道：读写笔记、选 Vault、订阅 Agent 打开笔记的事件。
import type { VaultApi } from '../shared/layout';
import { invoke, on } from './lib';

export const vault = {
  root: () => invoke('vault:root'),
  choose: () => invoke('vault:choose'),
  tree: () => invoke('vault:tree'),
  read: (path: string) => invoke('vault:read', path),
  write: (path: string, text: string) => invoke('vault:write', path, text),
  current: () => invoke('vault:current'),
  onOpenNote: (listener: (path: string) => void) => on('vault:open-note', listener),
} satisfies VaultApi;
