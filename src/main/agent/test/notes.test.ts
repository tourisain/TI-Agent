// 会话计划与项目记忆：写进去、读回来、跨会话还在。
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appendMemory,
  createMemoryTool,
  createPlanTool,
  planSection,
  readMemory,
  readPlan,
  writePlan,
  type Plan,
} from '../notes';

let root: string;

const plan: Plan = {
  goal: '把登录流程改好',
  constraints: ['不要改数据库结构'],
  steps: [
    { text: '读现有实现', status: 'done' },
    { text: '改登录表单', status: 'doing' },
  ],
  notes: ['入口在 src/auth/login.ts'],
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tiAgent-notes-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('会话计划', () => {
  it('写进去能原样读回来', () => {
    writePlan(root, 's1', plan);
    expect(readPlan(root, 's1')).toEqual(plan);
    expect(existsSync(join(root, 'notes', 'plan', 's1.md'))).toBe(true);
  });

  it('没有计划就没有计划节（空节只会占位置骗人）', () => {
    expect(readPlan(root, 's2')).toBeUndefined();
    expect(planSection(root, 's2')).toBeUndefined();
  });

  it('计划节带着目标、约束与步骤', () => {
    writePlan(root, 's1', plan);
    const section = planSection(root, 's1')!;
    expect(section).toContain('把登录流程改好');
    expect(section).toContain('不要改数据库结构');
    expect(section).toContain('[done]读现有实现');
    expect(section).toContain('[doing]改登录表单');
  });

  it('目标正文里的 markdown 标题不会把目标截没', () => {
    // 目标被截短 → 整份计划读不出来 → 这一轮完全没有目标上下文。
    writePlan(root, 's1', { ...plan, goal: '第一行\n# 补充说明\n最后一行' });
    const read = readPlan(root, 's1');
    expect(read?.goal).toContain('第一行');
    expect(read?.goal).toContain('最后一行');
    expect(read?.steps).toHaveLength(2);
  });

  it('文件坏了就当没有计划，不阻断这一轮对话', () => {
    writePlan(root, 's1', plan);
    const path = join(root, 'notes', 'plan', 's1.md');
    require('node:fs').writeFileSync(path, '# 目标\n\n# 步骤\n- [乱写] x\n', 'utf8');
    expect(readPlan(root, 's1')).toBeUndefined();
  });

  it('工具写入的是文件，且参数不合法时如实报错', async () => {
    const tool = createPlanTool(root, 's3')!;
    const ok = await tool.execute(
      'call-1',
      { goal: '目标', steps: [{ text: '一步', status: 'todo' }] },
      undefined,
      undefined,
      {} as never,
    );
    expect((ok.content[0] as { text: string }).text).toContain('计划已更新');
    expect(readPlan(root, 's3')?.goal).toBe('目标');

    const bad = await tool.execute('call-2', { steps: [] }, undefined, undefined, {} as never);
    expect((bad.content[0] as { text: string }).text).toContain('计划格式不对');
  });
});

describe('项目记忆', () => {
  it('追加后能读回来，按项目分开', () => {
    appendMemory(root, 'p1', '登录入口在 src/auth/login.ts');
    expect(readMemory(root, 'p1')).toContain('src/auth/login.ts');
    expect(readMemory(root, 'p2')).toBe('');
  });

  it('reflect 把结论归纳成决策与教训，view 时一并给出，原始条目仍在', async () => {
    const tool = createMemoryTool(root, 'p1')!;
    appendMemory(root, 'p1', '端口是 8080');
    const reflected = await tool.execute(
      'call-1',
      { command: 'reflect', lessons: ['本地服务端口固定 8080', '改配置前先读 README'] },
      undefined,
      undefined,
      {} as never,
    );
    expect((reflected.content[0] as { text: string }).text).toContain('已归纳 2 条');
    const viewed = await tool.execute(
      'call-2',
      { command: 'view' },
      undefined,
      undefined,
      {} as never,
    );
    const text = (viewed.content[0] as { text: string }).text;
    expect(text).toContain('决策与教训');
    expect(text).toContain('本地服务端口固定 8080');
    // 原始条目不因为归纳而消失。
    expect(text).toContain('端口是 8080');
  });

  it('reflect 覆盖旧的一份教训，lessons 为空时如实报错', async () => {
    const tool = createMemoryTool(root, 'p1')!;
    await tool.execute(
      'call-1',
      { command: 'reflect', lessons: ['第一条'] },
      undefined,
      undefined,
      {} as never,
    );
    const again = await tool.execute(
      'call-2',
      { command: 'reflect', lessons: ['第二条'] },
      undefined,
      undefined,
      {} as never,
    );
    expect((again.content[0] as { text: string }).text).toContain('替换了原来的 1 条');
    const empty = await tool.execute(
      'call-3',
      { command: 'reflect', lessons: [] },
      undefined,
      undefined,
      {} as never,
    );
    expect((empty.content[0] as { text: string }).text).toContain('不能为空');
  });

  it('工具可以写入并读出（跨会话复用同一个项目键）', async () => {
    const tool = createMemoryTool(root, 'p1')!;
    const written = await tool.execute(
      'call-1',
      { command: 'append', text: '端口是 8080' },
      undefined,
      undefined,
      {} as never,
    );
    expect((written.content[0] as { text: string }).text).toContain('已记下');
    const viewed = await tool.execute(
      'call-2',
      { command: 'view' },
      undefined,
      undefined,
      {} as never,
    );
    expect((viewed.content[0] as { text: string }).text).toContain('端口是 8080');
  });

  it('view 能按关键词筛，也能翻页', async () => {
    const tool = createMemoryTool(root, 'p1')!;
    for (const text of ['端口是 8080', '登录入口在 src/auth', '数据库用 sqlite']) {
      await tool.execute('call', { command: 'append', text }, undefined, undefined, {} as never);
    }
    const filtered = await tool.execute(
      'call-q',
      { command: 'view', q: '登录' },
      undefined,
      undefined,
      {} as never,
    );
    const filteredText = (filtered.content[0] as { text: string }).text;
    expect(filteredText).toContain('src/auth');
    expect(filteredText).not.toContain('sqlite');

    // 翻页：跳过前两条，第三条才出现。
    const paged = await tool.execute(
      'call-offset',
      { command: 'view', offset: 2 },
      undefined,
      undefined,
      {} as never,
    );
    const pagedText = (paged.content[0] as { text: string }).text;
    expect(pagedText).toContain('sqlite');
    expect(pagedText).not.toContain('8080');
  });

  it('remove 删掉与关键词有关的条目', async () => {
    const tool = createMemoryTool(root, 'p1')!;
    for (const text of ['端口是 8080', '登录入口在 src/auth']) {
      await tool.execute('call', { command: 'append', text }, undefined, undefined, {} as never);
    }
    const removed = await tool.execute(
      'call-remove',
      { command: 'remove', q: '登录' },
      undefined,
      undefined,
      {} as never,
    );
    expect((removed.content[0] as { text: string }).text).toContain('已删掉 1 条');
    expect(readMemory(root, 'p1')).toContain('8080');
    expect(readMemory(root, 'p1')).not.toContain('src/auth');
  });

  it('记忆满了就让模型自己合并，不再追加', async () => {
    const tool = createMemoryTool(root, 'p1')!;
    for (let index = 0; index < 200; index++) {
      await tool.execute(
        'call',
        { command: 'append', text: `第 ${index} 条` },
        undefined,
        undefined,
        {} as never,
      );
    }
    const full = await tool.execute(
      'call-full',
      { command: 'append', text: '再来一条' },
      undefined,
      undefined,
      {} as never,
    );
    expect((full.content[0] as { text: string }).text).toContain('已满');
    expect(readMemory(root, 'p1')).not.toContain('再来一条');
  });
});
