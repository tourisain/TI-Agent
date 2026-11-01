// 内置多文件技能的落盘与脚本取用：资产整目录写进 ~/.ti-agent/skills，
// 依赖随包 Python 的技能在组件没装好时不启用，skill_script 只放行技能自带的脚本。
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const home = mkdtempSync(join(tmpdir(), 'tiAgent-skill-assets-'));
const state = vi.hoisted(() => ({ ready: false, python: 'C:/fake/python.exe' }));
vi.mock('electron', () => ({ app: { getPath: () => home }, shell: {} }));
vi.mock('../../database', () => ({
  getDatabase: () => ({ prepare: () => ({ get: () => undefined, all: () => [], run: () => {} }) }),
}));
vi.mock('../../settings/prefs', () => ({
  readSetting: () => undefined,
  writeSetting: () => {},
}));
vi.mock('../packages', () => ({ packagesEnabled: () => false, listPackages: async () => [] }));
vi.mock('../../documents/runtime', () => ({
  DOCUMENT_SKILL: 'document-reading',
  documentDependency: () => (state.ready ? { status: 'ready' } : { status: 'missing' }),
  documentPython: () => state.python,
  assertDocumentDependency: () => {
    if (!state.ready) throw new Error('请先在设置 › Skills 安装文档读取组件');
  },
  verifyDocumentRuntime: async () => {},
}));
import {
  effectiveDisabledSkills,
  listSkills,
  readDisabledSkills,
  resolveSkillScript,
  setGlobalSkillEnabled,
} from '../skills';

const root = join(home, '.ti-agent', 'skills');
const byName = async (name: string) => (await listSkills()).find((skill) => skill.name === name);

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('内置技能资产', () => {
  it('整目录写进技能目录：正文、脚本、步骤、样式一个不少', async () => {
    await listSkills();
    for (const file of [
      'pptx/SKILL.md',
      'pptx/scripts/extract_pptx.py',
      'docx/SKILL.md',
      'docx/scripts/extract_docx_text.py',
      'docx/assets/styles/default_styles.xml',
      'deep-research/SKILL.md',
      'deep-research/steps/1_background.md',
      'humanizer-zh/SKILL.md',
      'visual-page/SKILL.md',
      'computer-use/SKILL.md',
      'computer-use/references/windows.md',
      'context-mode/SKILL.md',
      'web-search/SKILL.md',
      'todo/SKILL.md',
    ]) {
      expect(existsSync(join(root, file))).toBe(true);
    }
  });

  it('组件没装好时，依赖 Python 的技能停用，其余照常可用', async () => {
    // 组件只有一个，下载入口也只有一处：依赖它的技能只说明「得先装组件」，不各挂一个下载按钮。
    expect(await byName('document-reading')).toMatchObject({
      enabled: false,
      dependency: { status: 'missing' },
    });
    expect(await byName('pptx')).toMatchObject({
      enabled: false,
      lockedReason: '需先安装文档组件',
    });
    expect(await byName('docx')).toMatchObject({
      enabled: false,
      lockedReason: '需先安装文档组件',
    });
    expect(await byName('humanizer-zh')).toMatchObject({ enabled: true });
    expect(effectiveDisabledSkills().has('pptx')).toBe(true);
    expect(effectiveDisabledSkills().has('docx')).toBe(true);
    expect(effectiveDisabledSkills().has('humanizer-zh')).toBe(false);
  });

  it('组件没装好时开不了依赖它的技能，装好后才开得了', async () => {
    state.ready = false;
    await expect(setGlobalSkillEnabled('pptx', true)).rejects.toThrow('安装文档读取组件');
    state.ready = true;
    await setGlobalSkillEnabled('pptx', true);
    expect(readDisabledSkills().has('pptx')).toBe(false);
  });
});

describe('skill_script', () => {
  it('给出解释器与脚本的绝对路径', async () => {
    state.ready = true;
    await listSkills();
    expect(resolveSkillScript('pptx', 'scripts/extract_pptx.py')).toEqual({
      python: state.python,
      script: join(root, 'pptx', 'scripts', 'extract_pptx.py'),
    });
  });

  it('只认技能自带的脚本，不给越界路径开口子', async () => {
    state.ready = true;
    await listSkills();
    expect(() => resolveSkillScript('pptx', '../../evil.py')).toThrow('技能里没有这个脚本');
    expect(() => resolveSkillScript('pptx', 'scripts/../scripts/extract_pptx.py')).toThrow(
      '技能里没有这个脚本',
    );
    expect(() => resolveSkillScript('not-a-skill', 'scripts/extract_pptx.py')).toThrow(
      '技能不存在',
    );
  });

  it('组件没装好时直接报错，不给一条走不通的路径', async () => {
    state.ready = false;
    await listSkills();
    expect(() => resolveSkillScript('docx', 'scripts/extract_docx_text.py')).toThrow(
      '安装文档读取组件',
    );
  });
});
