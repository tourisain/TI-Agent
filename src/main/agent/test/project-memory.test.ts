// 项目记忆：符号链接安全、知识核验到期判定、会话建议规则与记忆文件读写。
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  root: '',
  sessions: [] as { id: string; title: string; file: string; updated_at: string }[],
  handled: [] as string[],
  invoked: [] as string[],
}));

vi.mock('electron', () => ({
  app: { getPath: () => state.root, isPackaged: false },
  ipcMain: { handle: (channel: string) => state.handled.push(channel), on: () => {} },
  ipcRenderer: {
    invoke: (channel: string) => {
      state.invoked.push(channel);
      return Promise.resolve(null);
    },
    on: () => () => {},
    removeListener: () => {},
  },
  BrowserWindow: { getAllWindows: () => [] },
  clipboard: { writeText: () => {} },
  Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
}));

vi.mock('../../database', () => ({
  getDatabase: () => ({
    prepare: (sql: string) => ({
      all: () => (sql.includes('FROM sessions') ? state.sessions : []),
    }),
  }),
}));

import {
  appendMemory,
  knowledgeNeedsReview,
  readKnowledge,
  readMemory,
  resolvedMemoryFile,
  writeKnowledge,
  writeMemoryText,
} from '../notes';
import {
  applySuggestion,
  buildSuggestions,
  ignoreSuggestion,
  markDueKnowledgeReviews,
  readSuggestions,
  registerProjectMemoryIpc,
  scanProjectSessions,
  verifyProjectKnowledge,
  type ScannedSession,
} from '../project-memory';

/**
 * Windows 上建符号链接要管理员或开发者模式：建不出来就把符号链接那几条用例跳过，
 * 免得门禁红在一个跟功能无关的地方。
 */
const symlinkAvailable = (() => {
  const probe = mkdtempSync(join(tmpdir(), 'tiAgent-symlink-'));
  try {
    writeFileSync(join(probe, 'target.txt'), 'x', 'utf8');
    symlinkSync(join(probe, 'target.txt'), join(probe, 'link.txt'));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
})();

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tiAgent-projectMemory-'));
  state.root = root;
  state.sessions = [];
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('记忆文件的符号链接安全', () => {
  it.skipIf(!symlinkAvailable)('记忆文件是链接时，写入落在真实文件上，链接本身留着', () => {
    const dir = join(root, 'notes', 'memory');
    mkdirSync(dir, { recursive: true });
    const real = join(dir, 'real.md');
    writeFileSync(real, '', 'utf8');
    symlinkSync(real, join(dir, 'p1.md'));

    appendMemory(root, 'p1', '端口是 8080');

    expect(readFileSync(real, 'utf8')).toContain('端口是 8080');
    expect(lstatSync(join(dir, 'p1.md')).isSymbolicLink()).toBe(true);
    expect(readMemory(root, 'p1')).toContain('端口是 8080');
  });

  it.skipIf(!symlinkAvailable)('记忆目录整体链到别处时，写入落在链接后的真实目录', () => {
    const vault = mkdtempSync(join(tmpdir(), 'tiAgent-vault-'));
    try {
      mkdirSync(join(root, 'notes'), { recursive: true });
      symlinkSync(vault, join(root, 'notes', 'memory'));

      appendMemory(root, 'p1', '记在库里');

      expect(readFileSync(join(vault, 'p1.md'), 'utf8')).toContain('记在库里');
    } finally {
      rmSync(vault, { recursive: true, force: true });
    }
  });

  it('文件名带路径就是目录穿越，直接拒绝', () => {
    expect(() => resolvedMemoryFile(root, '../evil.md')).toThrow();
    expect(() => resolvedMemoryFile(root, 'sub/evil.md')).toThrow();
    // 键里的分隔符被换成下划线，落点仍在记忆目录里。
    appendMemory(root, '../../evil', '别想跑到外面去');
    const names = readdirSync(join(root, 'notes', 'memory'));
    expect(names).toHaveLength(1);
    expect(names.some((name) => name.includes('..'))).toBe(false);
  });
});

describe('项目知识的核验时间', () => {
  it('超过 7 天没核验才算该复核', () => {
    const now = Date.parse('2026-12-08T00:00:00Z');
    expect(knowledgeNeedsReview(null, now)).toBe(true);
    expect(knowledgeNeedsReview('2026-12-07 00:00', now)).toBe(false);
    expect(knowledgeNeedsReview('2026-11-30 00:00', now)).toBe(true);
  });

  it('知识写回后带着核验时间，正文原样读回来', () => {
    writeKnowledge(root, 'p1', '## 项目结构\n- src/main', '2026-12-08 04:20');
    const knowledge = readKnowledge(root, 'p1');
    expect(knowledge.verifiedAt).toBe('2026-12-08 04:20');
    expect(knowledge.content).toContain('src/main');
  });

  it('过期的知识挂上待办标记，核验完就不再提醒', () => {
    writeKnowledge(root, 'p1', '## 项目结构\n- src/main', '2026-11-01 00:00');

    const due = markDueKnowledgeReviews(root, ['p1']);
    expect(due).toHaveLength(1);
    expect(due[0]?.projectId).toBe('p1');
    // 提醒过一次就不再重复提醒。
    expect(markDueKnowledgeReviews(root, ['p1'])).toHaveLength(0);

    verifyProjectKnowledge(root, 'p1');
    expect(markDueKnowledgeReviews(root, ['p1'])).toHaveLength(0);
  });
});

describe('会话扫描的建议规则', () => {
  const sessions: ScannedSession[] = [
    {
      id: 's1',
      title: '修复登录失败',
      updatedAt: '2026-12-01T00:00:00Z',
      messages: [
        { role: 'assistant', text: '先跑测试', commands: ['pnpm test'] },
        { role: 'toolResult', text: 'Error: build failed\nat src/main.ts:12', commands: [] },
        { role: 'user', text: '为什么登录失败？', commands: [] },
        { role: 'assistant', text: 'TODO: 补一个回归测试', commands: [] },
      ],
    },
    {
      id: 's2',
      title: '修复登录报错',
      updatedAt: '2026-12-02T00:00:00Z',
      messages: [
        { role: 'assistant', text: '再跑一次', commands: ['pnpm test'] },
        { role: 'toolResult', text: 'Error: build failed\nat src/main.ts:34', commands: [] },
        { role: 'user', text: '为什么登录失败？', commands: [] },
      ],
    },
  ];

  it('重复命令、重复报错、重复提问、标题高频词与待办都能产出建议', () => {
    const suggestions = buildSuggestions(sessions);

    expect(suggestions.find((item) => item.kind === 'command')?.text).toContain('pnpm test');
    expect(suggestions.find((item) => item.kind === 'error')?.text).toContain(
      'Error: build failed',
    );
    expect(suggestions.find((item) => item.kind === 'question')?.text).toContain('为什么登录失败');
    expect(suggestions.some((item) => item.kind === 'keyword' && item.text.includes('登录'))).toBe(
      true,
    );
    expect(suggestions.find((item) => item.kind === 'todo')?.text).toContain('补一个回归测试');
  });

  it('只出现一次的不算建议', () => {
    const suggestions = buildSuggestions([
      {
        id: 's1',
        title: '一次性会话',
        updatedAt: '2026-12-01T00:00:00Z',
        messages: [{ role: 'assistant', text: '跑一次', commands: ['pnpm build'] }],
      },
    ]);
    expect(suggestions).toHaveLength(0);
  });
});

describe('建议的落库与处理', () => {
  beforeEach(() => {
    const transcript = join(root, 'session.jsonl');
    writeFileSync(
      transcript,
      [
        JSON.stringify({
          type: 'message',
          id: '1',
          message: {
            role: 'assistant',
            content: [
              { type: 'toolCall', id: 't1', name: 'bash', arguments: { command: 'pnpm test' } },
            ],
          },
        }),
        JSON.stringify({
          type: 'message',
          id: '2',
          message: {
            role: 'assistant',
            content: [
              { type: 'toolCall', id: 't2', name: 'bash', arguments: { command: 'pnpm test' } },
            ],
          },
        }),
      ].join('\n'),
      'utf8',
    );
    state.sessions = [
      { id: 's1', title: '跑测试', file: transcript, updated_at: '2026-12-01T00:00:00Z' },
    ];
  });

  it('采纳的建议写进记忆，再次扫描不会又问一遍', () => {
    const suggestions = scanProjectSessions('p1');
    const command = suggestions.find((item) => item.kind === 'command');
    expect(command?.text).toContain('pnpm test');
    expect(readSuggestions(root, 'p1').some((item) => item.id === command?.id)).toBe(true);

    applySuggestion(root, 'p1', command!.id);
    expect(readMemory(root, 'p1')).toContain('pnpm test');
    expect(readSuggestions(root, 'p1').find((item) => item.id === command!.id)?.status).toBe(
      'applied',
    );

    const again = scanProjectSessions('p1');
    expect(again.find((item) => item.id === command!.id)?.status).toBe('applied');
  });

  it('忽略的建议留痕，再次扫描也不会再问', () => {
    const suggestions = scanProjectSessions('p1');
    const command = suggestions.find((item) => item.kind === 'command');

    ignoreSuggestion(root, 'p1', command!.id);
    expect(readSuggestions(root, 'p1').find((item) => item.id === command!.id)?.status).toBe(
      'ignored',
    );
    expect(readMemory(root, 'p1')).toBe('');

    const again = scanProjectSessions('p1');
    expect(again.find((item) => item.id === command!.id)?.status).toBe('ignored');
  });
});

describe('IPC 通道契约', () => {
  it('preload 调的通道就是主进程注册的那些', async () => {
    registerProjectMemoryIpc();
    const { projectMemory } = await import('../../../preload/project-memory-bridge');

    await projectMemory.read('p1');
    await projectMemory.saveMemory('p1', 'x');
    await projectMemory.saveKnowledge('p1', 'x');
    await projectMemory.verifyKnowledge('p1');
    await projectMemory.scan('p1');
    await projectMemory.applySuggestion('p1', 'a1');
    await projectMemory.ignoreSuggestion('p1', 'a1');

    expect([...new Set(state.invoked)].sort()).toEqual([...new Set(state.handled)].sort());
    expect(state.handled).toHaveLength(7);
  });
});

describe('记忆文件的读写', () => {
  it('面板保存原样写回，不动已有条目的格式', () => {
    appendMemory(root, 'p1', '端口是 8080');
    const before = readMemory(root, 'p1');

    writeMemoryText(root, 'p1', before + '- [2026-12-08 04:20] 补充：数据库用 sqlite\n');

    const after = readMemory(root, 'p1');
    expect(after).toContain('端口是 8080');
    expect(after).toContain('数据库用 sqlite');
    expect(after.startsWith(before)).toBe(true);
  });

  it('项目之间各记各的', () => {
    appendMemory(root, 'p1', 'p1 的结论');
    appendMemory(root, 'p2', 'p2 的结论');
    expect(readMemory(root, 'p1')).toContain('p1 的结论');
    expect(readMemory(root, 'p1')).not.toContain('p2 的结论');
    expect(existsSync(join(root, 'notes', 'memory', 'p2.md'))).toBe(true);
  });
});
