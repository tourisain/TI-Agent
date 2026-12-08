// 目录信任：只有带「会被自动加载」的资源才问；决定按最接近的祖先生效；
// 不受信时项目自己的 AGENTS.md/CLAUDE.md 被摘掉，用户级文件照旧保留。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ home: '', data: '' }));
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'home' ? state.home : state.data),
  },
}));

import {
  filterProjectContextFiles,
  hasProjectResources,
  projectTrust,
  setProjectTrust,
} from '../project-trust';

let dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ti-trust-'));
  dirs.push(dir);
  return dir;
}

function writeFile(dir: string, path: string): void {
  const full = join(dir, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, 'x');
}

beforeEach(() => {
  // 家目录用真的：实现要跳过用户自己的 ~/.agents/skills，而临时目录就在家目录之下，
  // 换成假的会让真实家目录里的 skills 变成「祖先目录的项目资源」。
  state.home = homedir();
  state.data = tempDir();
});

afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

describe('什么时候需要问', () => {
  it('普通目录不问，按可信处理（行为与过去一致）', () => {
    const project = tempDir();
    expect(hasProjectResources(project)).toBe(false);
    expect(projectTrust(project)).toEqual({ path: project, trusted: true, needsDecision: false });
  });

  it('项目规则文件、TI 的项目技能与 Pi 的配置目录都会触发询问', () => {
    const rules = tempDir();
    writeFile(rules, 'AGENTS.md');
    expect(projectTrust(rules).needsDecision).toBe(true);
    expect(projectTrust(rules).trusted).toBe(false);

    const skill = tempDir();
    writeFile(skill, join('.agent', 'skills', 'lint', 'SKILL.md'));
    expect(projectTrust(skill).needsDecision).toBe(true);

    const piConfig = tempDir();
    writeFile(piConfig, join('.pi', 'extensions', 'hooks.ts'));
    expect(projectTrust(piConfig).needsDecision).toBe(true);
  });

  it('祖先目录里的 .agents/skills 也算项目资源（与 Pi 的扫描范围一致）', () => {
    const root = tempDir();
    writeFile(root, join('.agents', 'skills', 'shared', 'SKILL.md'));
    expect(hasProjectResources(join(root, 'app'))).toBe(true);
  });
});

describe('决定怎么生效', () => {
  it('点过信任之后不再询问，子目录也继承', () => {
    const project = tempDir();
    writeFile(project, 'CLAUDE.md');
    const child = join(project, 'packages', 'app');
    mkdirSync(child, { recursive: true });
    setProjectTrust(project, true);
    expect(projectTrust(project)).toMatchObject({ trusted: true, needsDecision: false });
    expect(projectTrust(child)).toMatchObject({ trusted: true, needsDecision: false });
  });

  it('选了不信任：仍然不加载，也不再追问', () => {
    const project = tempDir();
    writeFile(project, join('.pi', 'mcp.json'));
    setProjectTrust(project, false);
    expect(projectTrust(project)).toMatchObject({ trusted: false, needsDecision: false });
  });
});

describe('不受信时的上下文文件', () => {
  const userFiles = [{ path: join('/agent', 'AGENTS.md') }, { path: join('/home', 'AGENTS.md') }];

  it('去掉项目自己的规则文件，保留用户级文件', () => {
    const project = join('/repo', 'app');
    const all = [
      ...userFiles,
      { path: join(project, 'AGENTS.md') },
      { path: join(project, 'docs', 'CLAUDE.md') },
    ];
    expect(filterProjectContextFiles(all, project, true)).toEqual(all);
    expect(filterProjectContextFiles(all, project, false)).toEqual(userFiles);
  });

  it('前缀相同的兄弟目录不会被误删', () => {
    const sibling = { path: join('/repo', 'app-web', 'AGENTS.md') };
    expect(filterProjectContextFiles([sibling], join('/repo', 'app'), false)).toEqual([sibling]);
  });
});
