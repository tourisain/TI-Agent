/**
 * Obsidian Vault：笔记树、读写与 Agent 的 vault_open 工具。
 *
 * Vault 是用户自己的目录（不在工作区里），路径存 workspace_settings('obsidian-vault-path')。
 * 对外一律用「相对 Vault 根的路径」：拼绝对路径前先挡住绝对路径与 ..，
 * 读之前再按真实路径核对一次 —— 软链指向 Vault 外时同样挡掉。
 */
import { BrowserWindow, dialog, ipcMain } from 'electron';
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { readSetting, writeSetting } from '../settings/prefs';
import { checkWorkspaceSender } from '../ipc';
import { writeFileAtomic } from './atomic-write';
import type { VaultNote, VaultTree } from '../../shared/layout';

/** Vault 路径的设置键。 */
export const VAULT_PATH_KEY = 'obsidian-vault-path';
/** 单篇笔记的体积上限：再大就用外部编辑器打开。 */
export const MAX_NOTE_BYTES = 2 * 1024 * 1024;
/** 笔记清单上限：条数与目录深度，超出在结果里标 truncated。 */
export const MAX_TREE_NOTES = 5000;
export const MAX_TREE_DEPTH = 12;
/** 这些目录不进清单：Obsidian 的配置与回收站、git 元数据。 */
const SKIP_DIRS = new Set(['.obsidian', '.trash', '.git']);
/** 工具回给模型的正文上限：整篇塞进上下文会把这一轮挤爆。 */
const TOOL_OUTPUT_MAX_CHARS = 40_000;

/** 当前 Vault 根目录；用户还没选过（或设置库还没开）时为 null。 */
export function vaultRoot(): string | null {
  try {
    const value = readSetting(VAULT_PATH_KEY)?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

function requireVaultRoot(): string {
  const root = vaultRoot();
  if (!root) throw new Error('还没有设置 Obsidian Vault');
  return root;
}

/**
 * 相对路径 → 绝对路径；越界（绝对路径、.. 、跳出根目录）一律拒绝。
 *
 * 纯函数：主进程与测试共用同一套判定，测试不必碰设置库。
 */
export function resolveVaultPath(root: string, relPath: string): string {
  const cleaned = relPath.trim().replace(/[\\/]+/g, '/');
  if (!cleaned) throw new Error('笔记路径不能为空');
  if (cleaned.includes('\0')) throw new Error('笔记路径含非法字符');
  if (isAbsolute(cleaned) || /^[a-z]:/i.test(cleaned))
    throw new Error('笔记路径必须是 Vault 内的相对路径');
  const segments = cleaned.split('/').filter((part) => part && part !== '.');
  if (segments.some((part) => part === '..')) throw new Error('笔记路径不能跳出 Vault');
  const target = resolve(root, ...segments);
  const inside = relative(root, target);
  if (!inside || inside.startsWith('..') || isAbsolute(inside))
    throw new Error('笔记路径越出 Vault');
  return target;
}

/** realpath 失败（路径不存在）时返回 null，不抛。 */
async function realPathOf(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

/** 真实路径必须落在 Vault 内。 */
function insideOrThrow(realRoot: string, real: string): string {
  const inside = relative(realRoot, real);
  if (inside.startsWith('..') || isAbsolute(inside)) throw new Error('笔记路径越出 Vault');
  return real;
}

/**
 * 真实路径核对：软链可能指向 Vault 外，读之前按解析后的路径再判一次。
 * 新文件连目录都不存在时，从最近存在的祖先往上核对。
 */
async function realPathInside(root: string, target: string): Promise<string> {
  const realRoot = await realpath(root);
  const direct = await realPathOf(target);
  if (direct) return insideOrThrow(realRoot, direct);
  const missing: string[] = [];
  let dir = dirname(target);
  for (;;) {
    const realDir = await realPathOf(dir);
    if (realDir) return insideOrThrow(realRoot, join(realDir, ...missing));
    const parent = dirname(dir);
    if (parent === dir) throw new Error('笔记路径越出 Vault');
    missing.unshift(basename(dir));
    dir = parent;
  }
}

/** 读一篇笔记的原文（相对 Vault 根的路径）。 */
export async function readNoteAt(root: string, relPath: string): Promise<string> {
  const target = resolveVaultPath(root, relPath);
  const real = await realPathInside(root, target);
  const info = await stat(real);
  if (!info.isFile()) throw new Error('不是文件');
  if (info.size > MAX_NOTE_BYTES)
    throw new Error(`笔记超过 ${MAX_NOTE_BYTES / 1024 / 1024} MB，无法在应用内打开`);
  return readFile(real, 'utf8');
}

/** 写一篇笔记（原子写，相对 Vault 根的路径）。 */
export async function writeNoteAt(root: string, relPath: string, text: string): Promise<void> {
  const target = resolveVaultPath(root, relPath);
  const real = await realPathInside(root, target);
  await mkdir(dirname(real), { recursive: true });
  await writeFileAtomic(real, text);
}

/** 读一篇笔记（走设置里的 Vault 根）。 */
export function readNote(relPath: string): Promise<string> {
  return readNoteAt(requireVaultRoot(), relPath);
}

/** 写一篇笔记（走设置里的 Vault 根）。 */
export function writeNote(relPath: string, text: string): Promise<void> {
  return writeNoteAt(requireVaultRoot(), relPath, text);
}

/**
 * 列出 Vault 下的 Markdown 笔记与 .excalidraw 画布：相对路径、字节数、修改时间。
 * 深度与条数有上限，超出时 truncated 为 true（清单不完整，界面要说明）。
 */
export async function listVaultTreeAt(
  root: string,
  options: { maxNotes?: number; maxDepth?: number } = {},
): Promise<VaultTree> {
  const maxNotes = options.maxNotes ?? MAX_TREE_NOTES;
  const maxDepth = options.maxDepth ?? MAX_TREE_DEPTH;
  const notes: VaultNote[] = [];
  let truncated = false;
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    if (depth > maxDepth) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (notes.length >= maxNotes) {
        truncated = true;
        return;
      }
      const name = entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(name)) continue;
        await walk(join(dir, name), prefix ? `${prefix}/${name}` : name, depth + 1);
        continue;
      }
      const lowerName = name.toLowerCase();
      if (!entry.isFile() || (!lowerName.endsWith('.md') && !lowerName.endsWith('.excalidraw')))
        continue;
      let size = 0;
      let modified = 0;
      try {
        const info = await stat(join(dir, name));
        size = info.size;
        modified = info.mtimeMs;
      } catch {
        /* 刚被删掉的文件：照样列出来，刷新时自然消失。 */
      }
      notes.push({ path: prefix ? `${prefix}/${name}` : name, size, modified });
    }
  };
  await walk(root, '', 0);
  notes.sort((left, right) => left.path.localeCompare(right.path));
  return { notes, truncated };
}

/** 当前 Vault 的笔记清单。 */
export async function listVaultTree(): Promise<VaultTree> {
  const root = vaultRoot();
  if (!root) return { notes: [], truncated: false };
  return listVaultTreeAt(root);
}

/** 按名字找笔记：双链给的是笔记名，路径可能带目录也可能不带。 */
export async function findNoteByName(root: string, name: string): Promise<string | null> {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  const { notes } = await listVaultTreeAt(root);
  const byName = notes.find((note) => basename(note.path, '.md').toLowerCase() === wanted);
  if (byName) return byName.path;
  const byPath = notes.find(
    (note) =>
      note.path.toLowerCase() === `${wanted}.md` ||
      note.path.toLowerCase().endsWith(`/${wanted}.md`),
  );
  return byPath?.path ?? null;
}

/** Agent 最近打开的笔记（工具按空路径调用时用它）。 */
let lastOpenedNote: string | null = null;

/** Agent 最近打开的笔记；没有则 null。 */
export function currentNote(): string | null {
  return lastOpenedNote;
}

/**
 * 把笔记摆到渲染层的 Obsidian 标签页：事件推给所有窗口，
 * 渲染层订阅后开标签并选中这篇笔记。
 */
export function openNoteInRenderer(relPath: string): void {
  lastOpenedNote = relPath;
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('vault:open-note', relPath);
  }
}

/** vault:* IPC：主入口调用一次（模块顶层不注册 ipcMain）。 */
export function registerVaultIpc(): void {
  const handle = (name: string, fn: (...args: unknown[]) => unknown) =>
    ipcMain.handle(`vault:${name}`, (event, ...args) => {
      checkWorkspaceSender(event);
      return fn(...args);
    });
  handle('root', () => vaultRoot());
  handle('choose', async () => {
    const picked = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
    });
    const path = picked.filePaths[0];
    if (picked.canceled || !path) return null;
    writeSetting(VAULT_PATH_KEY, path);
    return path;
  });
  handle('tree', () => listVaultTree());
  // IPC 参数是外部来的，一律按字符串收：非字符串参数不许混进来。
  handle('read', (path: unknown) => readNote(String(path ?? '')));
  handle('write', (path: unknown, text: unknown) =>
    writeNote(String(path ?? ''), String(text ?? '')),
  );
  handle('current', () => currentNote());
}

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
  details: undefined,
});

/**
 * Agent 的 vault_open 工具：把一篇笔记摆到右侧 Obsidian 标签页，正文同时回给模型。
 *
 * 正文回给模型是它存在的理由：模型据此引用笔记内容，而不是只知道「有一篇笔记」。
 */
export function createVaultTool(): ToolDefinition {
  return {
    name: 'vault_open',
    label: 'vault_open',
    description:
      '打开 Obsidian Vault 里的一篇笔记：笔记正文会回给你，同时在右侧 Obsidian 标签页里显示它。' +
      'path 是相对 Vault 根的路径（如 ideas/某篇.md）；只给笔记名也行，会按名字找。' +
      '不给 path 则打开最近打开过的那篇。用户还没设置 Vault 时这个工具不可用。',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          maxLength: 512,
          description: '相对 Vault 根的笔记路径，或 Vault 里的笔记名',
        },
      },
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { path?: string }) => {
      const root = vaultRoot();
      if (!root) return text('用户还没有设置 Obsidian Vault。');
      const wanted = (params.path ?? '').trim() || lastOpenedNote || '';
      if (!wanted) return text('没有指定路径，也没有最近打开过的笔记。');
      let target = '';
      try {
        const absolute = resolveVaultPath(root, wanted);
        await stat(absolute);
        target = wanted;
      } catch (cause) {
        const found = await findNoteByName(root, wanted);
        if (!found)
          return text(
            `Vault 里打不开「${wanted}」：${cause instanceof Error ? cause.message : String(cause)}`,
          );
        target = found;
      }
      let content: string;
      try {
        content = await readNoteAt(root, target);
      } catch (cause) {
        return text(
          `读不了笔记「${target}」：${cause instanceof Error ? cause.message : String(cause)}`,
        );
      }
      openNoteInRenderer(target);
      const body =
        content.length > TOOL_OUTPUT_MAX_CHARS
          ? `${content.slice(0, TOOL_OUTPUT_MAX_CHARS)}\n（笔记太长，已截断）`
          : content;
      return text(`笔记：${target}\n\n${body}`);
    },
  };
}
