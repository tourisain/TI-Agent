// Obsidian Vault：目录穿越、清单上限、笔记读写与文本解析。
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { listVaultTreeAt, readNoteAt, resolveVaultPath, writeNoteAt } from '../vault';
// remark 插件是纯函数（不碰 DOM）：主进程的测试直接 import 它，测的是同一份判定。
import {
  extractWikiLinks,
  parseCalloutMarker,
  parseWikiLink,
  remarkObsidian,
  splitFrontmatter,
  type RemarkNode,
} from '../../../renderer/content/obsidian/obsidian-remark';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tiAgent-vault-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('Vault 路径安全', () => {
  it('拒绝绝对路径与 ..', () => {
    expect(() => resolveVaultPath(root, '../outside.md')).toThrow();
    expect(() => resolveVaultPath(root, 'notes/../../outside.md')).toThrow();
    expect(() => resolveVaultPath(root, '/etc/passwd')).toThrow();
    expect(() => resolveVaultPath(root, 'C:\\Windows\\win.ini')).toThrow();
    expect(() => resolveVaultPath(root, '')).toThrow();
  });

  it('读不到 Vault 外的文件', async () => {
    const outside = join(root, '..', `outside-${basename(root)}.md`);
    writeFileSync(outside, 'x');
    try {
      await expect(readNoteAt(root, `../${basename(outside)}`)).rejects.toThrow();
    } finally {
      rmSync(outside, { force: true });
    }
  });

  it('软链指向 Vault 外也读不到', async () => {
    const outsideDir = mkdtempSync(join(tmpdir(), 'tiAgent-vault-out-'));
    const outsideFile = join(outsideDir, 'secret.md');
    writeFileSync(outsideFile, 'secret');
    try {
      symlinkSync(outsideFile, join(root, 'link.md'));
    } catch {
      // Windows 没给创建软链的权限就跳过这一条。
      rmSync(outsideDir, { recursive: true, force: true });
      return;
    }
    try {
      await expect(readNoteAt(root, 'link.md')).rejects.toThrow();
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});

describe('笔记清单', () => {
  it('只列 .md 与 .excalidraw，跳过 Obsidian 与 git 的目录', async () => {
    writeFileSync(join(root, 'a.md'), 'a');
    writeFileSync(join(root, 'b.txt'), 'b');
    writeFileSync(join(root, 'sheet.excalidraw'), JSON.stringify({ elements: [] }));
    mkdirSync(join(root, '.obsidian'), { recursive: true });
    writeFileSync(join(root, '.obsidian', 'c.md'), 'c');
    writeFileSync(join(root, '.obsidian', 'c.excalidraw'), '{}');
    mkdirSync(join(root, 'sub'), { recursive: true });
    writeFileSync(join(root, 'sub', 'd.md'), 'd');
    const tree = await listVaultTreeAt(root);
    expect(tree.notes.map((note) => note.path)).toEqual(
      expect.arrayContaining(['a.md', 'sub/d.md', 'sheet.excalidraw']),
    );
    expect(tree.notes).toHaveLength(3);
    expect(tree.truncated).toBe(false);
  });

  it('条数超限时截断并标出来', async () => {
    for (let index = 0; index < 5; index += 1) writeFileSync(join(root, `n${index}.md`), 'x');
    const tree = await listVaultTreeAt(root, { maxNotes: 2 });
    expect(tree.notes).toHaveLength(2);
    expect(tree.truncated).toBe(true);
  });

  it('目录太深不再往下走', async () => {
    const deep = join(root, 'a', 'b', 'c');
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, 'deep.md'), 'x');
    const tree = await listVaultTreeAt(root, { maxDepth: 1 });
    expect(tree.notes).toHaveLength(0);
    expect(tree.truncated).toBe(true);
  });

  it('写进去能原样读回来', async () => {
    await writeNoteAt(root, 'notes/想法.md', '# 标题\n');
    expect(await readNoteAt(root, 'notes/想法.md')).toBe('# 标题\n');
  });
});

describe('笔记文本解析', () => {
  it('frontmatter 变成属性，正文里不再有 ---', () => {
    const note = splitFrontmatter('---\ntags: [a, b]\ntitle: "我的笔记"\n---\n\n# 正文\n');
    expect(note.properties).toEqual([
      { key: 'tags', value: 'a, b' },
      { key: 'title', value: '我的笔记' },
    ]);
    expect(note.body).toBe('\n# 正文\n');
  });

  it('没有 frontmatter 时正文原样', () => {
    const note = splitFrontmatter('# 正文\n');
    expect(note.properties).toEqual([]);
    expect(note.body).toBe('# 正文\n');
  });

  it('认出 Callout 标记', () => {
    expect(parseCalloutMarker('[!NOTE] 标题')).toEqual({ type: 'NOTE', title: '标题' });
    expect(parseCalloutMarker('[!warning]-')).toEqual({ type: 'WARNING', title: '' });
    expect(parseCalloutMarker('普通引用')).toBeNull();
  });

  it('抽出双链并拆出目标与别名', () => {
    expect(extractWikiLinks('看 [[想法]] 与 [[另一篇|别名]]')).toEqual(['想法', '另一篇|别名']);
    expect(parseWikiLink('另一篇|别名')).toEqual({ target: '另一篇', alias: '别名' });
    expect(parseWikiLink('想法#小节')).toEqual({ target: '想法', alias: '想法' });
  });
});

describe('remark 插件', () => {
  const tree = (): RemarkNode => ({
    type: 'root',
    children: [
      {
        type: 'blockquote',
        children: [
          { type: 'paragraph', children: [{ type: 'text', value: '[!NOTE] 标题' }] },
          { type: 'paragraph', children: [{ type: 'text', value: '正文' }] },
        ],
      },
      {
        type: 'table',
        children: [
          {
            type: 'tableRow',
            children: [
              {
                type: 'tableCell',
                children: [
                  { type: 'paragraph', children: [{ type: 'text', value: '见 [[想法]]' }] },
                ],
              },
            ],
          },
        ],
      },
    ],
  });

  it('Callout 变成带类型的提示框', () => {
    const root = tree();
    remarkObsidian()(root);
    const callout = root.children?.[0];
    expect(callout?.data?.hName).toBe('div');
    expect(callout?.data?.hProperties?.className).toEqual(['obs-callout', 'obs-callout-note']);
    expect(callout?.children?.[0]?.children?.[0]?.value).toBe('标题');
  });

  it('表格单元格里的双链也变成链接', () => {
    const root = tree();
    remarkObsidian()(root);
    const cell = root.children?.[1]?.children?.[0]?.children?.[0]?.children?.[0]?.children;
    const link = cell?.find((node) => node.type === 'link');
    expect(link?.url).toBe(`obsidian://note/${encodeURIComponent('想法')}`);
  });
});
