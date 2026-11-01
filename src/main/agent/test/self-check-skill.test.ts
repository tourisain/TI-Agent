// 自检 Skill：随应用写进 ~/.ti-agent/skills，模型按它描述的顺序跑检查、最多 5 轮。
// 这份正文是运行时资产（模型会照着做），所以「轮次上限」与「检查顺序」都要盯住。
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const home = mkdtempSync(join(tmpdir(), 'tiAgent-selfcheck-'));
let database: DatabaseSync;
vi.mock('electron', () => ({ app: { getPath: () => home }, shell: {} }));
vi.mock('../../database', () => ({ getDatabase: () => database }));
vi.mock('../../settings/prefs', () => ({
  readSetting: () => undefined,
  writeSetting: () => {},
}));
vi.mock('../packages', () => ({ listPackages: async () => [], packagesEnabled: () => false }));

import { builtinSkillsDirectory, ensureBuiltinSkills, listSkills } from '../skills';

beforeEach(() => {
  database = new DatabaseSync(':memory:');
  database.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  database.exec(
    'CREATE TABLE workspace_entries (id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL, kind TEXT NOT NULL, local_path TEXT, remote_id TEXT, updated_at TEXT NOT NULL)',
  );
});

beforeAll(() => {
  ensureBuiltinSkills();
}, 30_000);

afterAll(() => rmSync(home, { recursive: true, force: true }));

const skillText = () =>
  readFileSync(join(builtinSkillsDirectory(), 'self-check', 'SKILL.md'), 'utf8');

describe('自检 Skill', () => {
  it('作为内置 Skill 写进 ~/.ti-agent/skills，并在清单里可见', async () => {
    expect(
      readFileSync(join(builtinSkillsDirectory(), 'self-check', 'SKILL.md'), 'utf8'),
    ).toContain('name: self-check');
    const skills = await listSkills();
    expect(skills.map((skill) => skill.name)).toContain('self-check');
  });

  it('描述说清何时用，模型才知道该不该加载它', () => {
    const text = skillText();
    const description = /^description:\s*(.+)$/m.exec(text)?.[1] ?? '';
    expect(description).toContain('自检');
    // 描述要能被模型匹配上：说明「改完代码之后」这个触发条件。
    expect(description).toContain('改完');
  });

  it('轮次上限是 5 轮，且写明超限要停下来报告', () => {
    const text = skillText();
    expect(text).toContain('5 轮');
    expect(text).toContain('停下来');
    // 明确禁止继续试第 6 轮。
    expect(text).toContain('第 6 轮');
  });

  it('给出固定的检查顺序（类型 → lint → 测试）', () => {
    const text = skillText();
    const order = ['pnpm typecheck', 'pnpm lint', 'pnpm test'].map((command) =>
      text.indexOf(command),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    // 顺序不能乱。
    expect(order[0]).toBeLessThan(order[1]!);
    expect(order[1]).toBeLessThan(order[2]!);
  });

  it('提醒区分「我改坏的」和「本来就坏的」，别乱改断言', () => {
    const text = skillText();
    expect(text).toContain('我改坏的');
    expect(text).toContain('别直接改断言');
  });

  it('一次拿全失败集再动手，不卡在第一个失败', () => {
    const text = skillText();
    expect(text).toContain('一次拿全失败集');
    expect(text).toContain('按根因分组');
  });

  it('卡住与回归都有明确的退出规则', () => {
    const text = skillText();
    expect(text).toContain('完全一样');
    expect(text).toContain('回归');
    expect(text).toContain('需要人来看');
  });

  it('证据先于结论：不许拿上一轮的结果当这一轮的证据', () => {
    const text = skillText();
    expect(text).toContain('证据先于结论');
    expect(text).toContain('红牌');
  });
});
