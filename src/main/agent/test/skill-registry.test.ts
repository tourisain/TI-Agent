// 远程技能库：路径白名单、slug 归一、frontmatter 解析。
import { describe, expect, it } from 'vitest';

import { isAllowedPath, readFrontmatter, slugOf } from '../skill-registry';

describe('技能库路径白名单', () => {
  it('只认 skills/<名字>/SKILL.md 这一种形状', () => {
    expect(isAllowedPath('skills/docx/SKILL.md')).toBe(true);
    expect(isAllowedPath('Skills/reap-01-getting-started/SKILL.md')).toBe(true);
    expect(isAllowedPath('SKILL.md')).toBe(false);
    expect(isAllowedPath('crates/setup/src/skill.md')).toBe(false);
  });

  it('测试夹具与依赖目录一律排除：那里面是故意做坏的样本', () => {
    expect(isAllowedPath('tests/fixtures/malicious_skill/SKILL.md')).toBe(false);
    expect(isAllowedPath('skills/thing/tests/SKILL.md')).toBe(false);
    expect(isAllowedPath('node_modules/pkg/SKILL.md')).toBe(false);
    expect(isAllowedPath('crates/setup/SKILL.md')).toBe(false);
  });
});

describe('本地目录名', () => {
  it('带来源前缀，避免与内置技能撞名', () => {
    expect(slugOf('anthropic', 'docx')).toBe('anthropic-docx');
    expect(slugOf('cyber', 'Analyzing Bootkit Samples')).toBe('cyber-analyzing-bootkit-samples');
    expect(slugOf('rea', '  ')).toBe('rea-skill');
  });
});

describe('frontmatter', () => {
  it('取 name 与 description，去掉包裹引号', () => {
    const text = ['---', 'name: "docx"', "description: 'Word 文档处理'", '---', '', '正文'].join(
      '\n',
    );
    expect(readFrontmatter(text)).toEqual({ name: 'docx', description: 'Word 文档处理' });
  });

  it('没有 frontmatter 时返回空对象，不抛异常', () => {
    expect(readFrontmatter('# 只有正文')).toEqual({});
    expect(readFrontmatter('')).toEqual({});
  });
});
