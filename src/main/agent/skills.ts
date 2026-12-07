// Skills：发现、加载与渐进注入由 Pi 完成（agentskills.io 规范）。这里只负责
// 把 TI Agent 内置的领域 skill 写进 ~/.ti-agent/skills、给设置页列出可见 skill、维护禁用名单。
// 设置页按来处分组：内置、本机目录、Pi package、每个本地项目；后两者按 SKILL.md 路径开关。
import { app, shell } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { SkillOrigin, SkillView } from '../../shared/capabilities';
import { getDatabase } from '../database';
import { readSetting, writeSetting } from '../settings/prefs';
import { discoverProjectSkills } from './discovery';
import { listPackages, packagesEnabled } from './packages';
import { findingLabels, hasBlock, scanSkillFile } from './skill-scan';
import {
  DOCUMENT_SKILL,
  assertDocumentDependency,
  documentDependency,
  documentPython,
  verifyDocumentRuntime,
} from '../documents/runtime';

const SKILL_ENTRY_FILE = 'SKILL.md';
const CAPABILITY_SETUP_KEY = 'capabilities-onboarding-completed';

export function needsCapabilitySetup(): boolean {
  const row = getDatabase()
    .prepare('SELECT value FROM workspace_settings WHERE key=?')
    .get(CAPABILITY_SETUP_KEY) as { value: string } | undefined;
  return row?.value !== '1';
}

export function completeCapabilitySetup(): void {
  getDatabase()
    .prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
    .run(CAPABILITY_SETUP_KEY, '1');
}

/** 全局 Skill 根目录：~/.ti-agent/skills（内置 Skill 随应用写入；用户自己的 Skill 也放这里）。 */
export function builtinSkillsDirectory(): string {
  return join(app.getPath('home'), '.ti-agent', 'skills');
}

/**
 * 内置 Skill 的 SKILL.md 路径：会话装配时当作「不扫」的可信集合传下去 ——
 * 内置技能是我们自己写的，安全研究类技能里本来就写着那些措辞。
 */
export function builtinSkillPaths(): Set<string> {
  const directory = builtinSkillsDirectory();
  const paths = new Set<string>();
  if (!existsSync(directory)) return paths;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !(entry.name in BUILTIN_SKILLS)) continue;
    const path = join(directory, entry.name, SKILL_ENTRY_FILE);
    if (existsSync(path)) paths.add(path);
  }
  return paths;
}

/** 本机全局 Skill 目录（与 Pi 的默认位置一致）；项目级的随会话 cwd 由 Pi 发现，见 discovery.ts。 */
export function globalSkillDirectories(): string[] {
  return [builtinSkillsDirectory(), join(app.getPath('home'), '.agents', 'skills')];
}

/**
 * 内置 Skill 资产：./skills/<名字>/** 整个目录在构建期内联（多文件技能随应用一起分发）。
 * 只收文件：目录不会被 import.meta.glob 匹配到。
 */
const SKILL_FILES = import.meta.glob('./skills/**/*', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** 内置 Skill 清单：技能名 → 该技能要写盘的文件（路径相对技能目录，用 / 分隔）。 */
const BUILTIN_SKILLS: Readonly<Record<string, { path: string; content: string }[]>> = (() => {
  const grouped: Record<string, { path: string; content: string }[]> = {};
  for (const [key, content] of Object.entries(SKILL_FILES)) {
    const relative = key.slice('./skills/'.length);
    const cut = relative.indexOf('/');
    if (cut < 0) continue;
    const name = relative.slice(0, cut);
    (grouped[name] ??= []).push({ path: relative.slice(cut + 1), content });
  }
  return grouped;
})();

/** 依赖文档组件（随包 Python）的技能：组件没装好时不启用，不给模型一条走不通的路。 */
export const DOCUMENT_DEPENDENT_SKILLS = [DOCUMENT_SKILL, 'pptx', 'docx'] as const;
const DOCUMENT_DEPENDENT = new Set<string>(DOCUMENT_DEPENDENT_SKILLS);

let builtinEnsured = false;
const USER_EDITED_KEY = 'skills-user-edited';

/**
 * 用户改过的内置技能。
 *
 * 内置技能本来每次启动都会被应用内的版本覆写 —— 用户改的内容会被还原。
 * 记下改过的名字，这些就不再覆写；「恢复默认」时再把应用内的版本写回去。
 */
export function readUserEditedSkills(): Set<string> {
  try {
    const names = z.array(z.string()).parse(JSON.parse(readSetting(USER_EDITED_KEY) ?? '[]'));
    return new Set(names);
  } catch {
    return new Set();
  }
}

function setUserEdited(name: string, edited: boolean): void {
  const names = readUserEditedSkills();
  if (edited) names.add(name);
  else names.delete(name);
  writeSetting(USER_EDITED_KEY, JSON.stringify([...names]));
}

/**
 * 进程内首次使用时把内置 Skill 覆写到 ~/.ti-agent/skills：正文与 ti 命令面强绑定，
 * 始终以应用内版本为准 —— **用户改过的那几个除外**（改了就以用户的为准）。
 * 先比后写：无变化不写盘，也避开文件被短暂占用时启动失败。
 */
export function ensureBuiltinSkills(): void {
  if (builtinEnsured) return;
  builtinEnsured = true;
  const userEdited = readUserEditedSkills();
  for (const [name, files] of Object.entries(BUILTIN_SKILLS)) {
    if (userEdited.has(name)) continue;
    for (const file of files) {
      const path = join(builtinSkillsDirectory(), name, file.path);
      if (existsSync(path) && readFileSync(path, 'utf8') === file.content) continue;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content, 'utf8');
    }
  }
}

/** 技能文件的路径校验：必须是全局技能目录下的 SKILL.md。 */
function resolveSkillFile(path: string): string {
  const resolved = resolve(path);
  if (basename(resolved) !== SKILL_ENTRY_FILE) throw new Error('只能改 SKILL.md');
  for (const directory of globalSkillDirectories()) {
    const root = resolve(directory);
    if (resolved.startsWith(root + sep)) return resolved;
  }
  throw new Error('这个技能不在全局技能目录里，改不了');
}

/**
 * 改写一个技能的 SKILL.md。
 *
 * 改的是内置技能就记一笔：不然下次启动会被应用内的版本盖回去，用户的编辑就白费了。
 */
export async function writeSkillContent(path: string, content: string): Promise<SkillView[]> {
  const target = resolveSkillFile(path);
  writeFileSync(target, content, 'utf8');
  const name = basename(dirname(target));
  if (name in BUILTIN_SKILLS) setUserEdited(name, true);
  return listSkills();
}

/** 内置技能恢复默认：把应用内的版本写回去，并撤掉「用户改过」的标记。 */
export async function restoreBuiltinSkill(name: string): Promise<SkillView[]> {
  const files = BUILTIN_SKILLS[name];
  if (!files) throw new Error('这不是内置技能');
  for (const file of files) {
    const path = join(builtinSkillsDirectory(), name, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content, 'utf8');
  }
  setUserEdited(name, false);
  return listSkills();
}

function description(path: string): string {
  const match = /^description:\s*(.*)$/m.exec(readFileSync(path, 'utf8'));
  return match?.[1]?.trim() ?? '';
}

export function readDisabledSkills(): Set<string> {
  const row = getDatabase()
    .prepare("SELECT value FROM workspace_settings WHERE key='skills-disabled'")
    .get() as { value: string } | undefined;
  const parsed = z.array(z.string()).safeParse(row ? JSON.parse(row.value) : []);
  return new Set(parsed.success ? parsed.data : []);
}

/** 注入 Pi 的禁用名单：用户禁用的技能；文档组件没装好时，依赖它的技能一并停用。 */
export function effectiveDisabledSkills(): Set<string> {
  const disabled = new Set(readDisabledSkills());
  if (documentDependency().status !== 'ready')
    for (const name of DOCUMENT_DEPENDENT_SKILLS) disabled.add(name);
  return disabled;
}

const DISABLED_PATHS_KEY = 'skills-disabled-paths';

/** 按 SKILL.md 路径停用的项目与包 Skill。 */
export function readDisabledSkillPaths(): Set<string> {
  try {
    const paths = z.array(z.string()).parse(JSON.parse(readSetting(DISABLED_PATHS_KEY) ?? '[]'));
    return new Set(paths.map((path) => resolve(path)));
  } catch {
    return new Set();
  }
}

function globalSkills(): SkillView[] {
  const disabled = readDisabledSkills();
  const userEdited = readUserEditedSkills();
  const skills: SkillView[] = [];
  const seen = new Set<string>();
  for (const directory of globalSkillDirectories()) {
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name, SKILL_ENTRY_FILE);
      if (!entry.isDirectory() || seen.has(entry.name) || !existsSync(path)) continue;
      seen.add(entry.name);
      const origin: SkillOrigin =
        directory === builtinSkillsDirectory() && entry.name in BUILTIN_SKILLS ? 'builtin' : 'user';
      const dependent = DOCUMENT_DEPENDENT.has(entry.name);
      const ready = documentDependency().status === 'ready';
      skills.push({
        id: path,
        name: entry.name,
        description: description(path),
        enabled: !disabled.has(entry.name) && (!dependent || ready),
        path,
        origin,
        // 用户改过的内置技能：界面标出来，也给一个「恢复默认」。
        ...(userEdited.has(entry.name) ? { userEdited: true } : {}),
        // 组件只有一个，下载入口也只有一处：依赖它的技能只说明「得先装组件」，
        // 不再各挂一个同样的下载按钮（否则设置里会出现三份一模一样的组件）。
        ...(dependent && !ready
          ? entry.name === DOCUMENT_SKILL
            ? { dependency: documentDependency() }
            : { lockedReason: '需先安装文档组件' }
          : {}),
      });
    }
  }
  return skills;
}

/** 已装的 Pi package 里的 Skill；总开关关闭时一个都不列（会话也不加载任何包）。 */
async function packageSkills(disabledPaths: Set<string>): Promise<SkillView[]> {
  if (!packagesEnabled()) return [];
  return (await listPackages()).flatMap((item) =>
    item.provides.skills.map((skill) => ({
      id: skill.path,
      name: skill.name,
      description: skill.description,
      path: skill.path,
      origin: 'package' as const,
      group: { id: item.id, label: item.name },
      enabled: item.enabled && item.resources.skills && !disabledPaths.has(skill.path),
      ...(!item.enabled
        ? { lockedReason: '所属包未启用' }
        : !item.resources.skills
          ? { lockedReason: '所属包关闭了 Skills' }
          : {}),
    })),
  );
}

/** 每个本地项目里 Pi 会加载的项目级 Skill。远程项目的 Skill 在打开会话时从远端镜像，不在这里列。 */
async function projectSkills(disabledPaths: Set<string>): Promise<SkillView[]> {
  const projects = getDatabase()
    .prepare(
      "SELECT id, name, local_path AS path FROM workspace_entries WHERE kind='project' AND remote_id IS NULL AND local_path IS NOT NULL ORDER BY name",
    )
    .all() as { id: string; name: string; path: string }[];
  const lists = await Promise.all(
    projects
      .filter((project) => existsSync(project.path))
      .map(async (project) =>
        (await discoverProjectSkills(project.path)).map((skill) => ({
          id: skill.path,
          name: skill.name,
          description: skill.description,
          path: skill.path,
          origin: 'project' as const,
          group: { id: project.id, label: project.name },
          enabled: !disabledPaths.has(skill.path),
        })),
      ),
  );
  return lists.flat();
}

/**
 * 扫描结论落到视图上：被拦下的不能开（设置页显示原因），措辞类只标一句。
 * 与会话加载用同一个判定（`skillBlocked`），设置页与实际加载不会各说各话。
 */
function withScanVerdict(skill: SkillView): SkillView {
  if (skill.origin === 'builtin') return skill;
  const findings = scanSkillFile(skill.path);
  if (hasBlock(findings))
    return {
      ...skill,
      enabled: false,
      lockedReason: `已被安全扫描拦下：${findingLabels(findings, 'block')}`,
    };
  const warn = findingLabels(findings, 'warn');
  return warn ? { ...skill, warning: `可疑措辞：${warn}` } : skill;
}

export async function listSkills(): Promise<SkillView[]> {
  ensureBuiltinSkills();
  const disabledPaths = readDisabledSkillPaths();
  const [packages, projects] = await Promise.all([
    packageSkills(disabledPaths),
    projectSkills(disabledPaths),
  ]);
  return [...globalSkills(), ...packages, ...projects].map(withScanVerdict);
}

/** 全局 Skill 按名称开关（内置的文档读取要先装好组件）。 */
export async function setGlobalSkillEnabled(name: string, enabled: boolean): Promise<void> {
  if (DOCUMENT_DEPENDENT.has(name) && enabled) {
    assertDocumentDependency();
    await verifyDocumentRuntime();
  }
  const disabled = readDisabledSkills();
  if (enabled) disabled.delete(name);
  else disabled.add(name);
  getDatabase()
    .prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('skills-disabled', ?)")
    .run(JSON.stringify([...disabled]));
}

export async function setSkillEnabled(id: string, enabled: boolean): Promise<SkillView[]> {
  const skill = await findSkill(id);
  if (skill.lockedReason) throw new Error(skill.lockedReason);
  if (skill.origin === 'package' || skill.origin === 'project') {
    const disabled = readDisabledSkillPaths();
    if (enabled) disabled.delete(skill.path);
    else disabled.add(skill.path);
    writeSetting(DISABLED_PATHS_KEY, JSON.stringify([...disabled]));
  } else await setGlobalSkillEnabled(skill.name, enabled);
  return listSkills();
}

/** 按清单解析再读文件：渲染端传来的 id 必须是清单里的某一项，主进程不读清单外的路径。 */
export async function findSkill(id: string): Promise<SkillView> {
  const skill = (await listSkills()).find((item) => item.id === id);
  if (!skill) throw new Error('Skill 不存在或已被移除');
  return skill;
}

export async function readSkill(id: string): Promise<string> {
  return readFileSync((await findSkill(id)).path, 'utf8');
}

export async function revealSkill(id: string): Promise<void> {
  shell.showItemInFolder((await findSkill(id)).path);
}

/** 技能目录（SKILL.md 所在目录）：上传到远端时按目录整体带走。 */
export function skillDirectory(skill: SkillView): string {
  return dirname(skill.path);
}

/**
 * 内置技能脚本的运行路径：解释器取文档组件自带的 Python，脚本必须是该技能自带的那一个文件。
 * 只认清单里的相对路径——模型传不了任意路径，也跑不了用户目录里的脚本。
 */
export function resolveSkillScript(
  skill: string,
  script: string,
): { python: string; script: string } {
  const files = BUILTIN_SKILLS[skill];
  if (!files) throw new Error(`技能不存在：${skill}`);
  if (!files.some((file) => file.path === script)) throw new Error(`技能里没有这个脚本：${script}`);
  assertDocumentDependency();
  ensureBuiltinSkills();
  return { python: documentPython(), script: join(builtinSkillsDirectory(), skill, script) };
}
