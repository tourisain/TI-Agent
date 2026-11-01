// 模块路径解析：相对路径按扩展名试解，包名走 node_modules / tsconfig paths / workspace。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkModulePaths, importSpecifiers, resolveRelative } from '../import-resolve';

const root = mkdtempSync(join(tmpdir(), 'ti-import-'));

beforeEach(() => {
  rmSync(join(root, 'src'), { recursive: true, force: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('说明符提取', () => {
  it('抓出 import / require / 动态 import，跳过 node 内置模块', () => {
    const code = [
      "import a from './a';",
      'import { b } from "pkg-b";',
      "const c = require('./c');",
      "const d = await import('./d');",
      "import 'node:fs';",
    ].join('\n');
    expect(importSpecifiers(code)).toEqual(['./a', 'pkg-b', './c', './d']);
  });
});

describe('相对路径', () => {
  it('按扩展名解析到真实文件', () => {
    expect(resolveRelative('./a', join(root, 'src', 'x.ts')).ok).toBe(true);
  });

  it('解析不到时给出同目录下最接近的文件名', () => {
    const result = resolveRelative('./a.tsx', join(root, 'src', 'x.ts'));
    expect(result.ok).toBe(false);
    expect(result.suggestion).toBe('./a.ts');
  });
});

describe('包名解析', () => {
  it('node_modules 里的包算解析成功', () => {
    mkdirSync(join(root, 'node_modules', 'left-pad'), { recursive: true });
    expect(checkModulePaths("import x from 'left-pad';", join(root, 'src', 'x.ts'), root)).toEqual(
      [],
    );
  });

  it('tsconfig 的 paths 别名能解析', () => {
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }),
    );
    expect(checkModulePaths("import a from '@/a';", join(root, 'src', 'x.ts'), root)).toEqual([]);
  });

  it('pnpm workspace 里的包能解析', () => {
    mkdirSync(join(root, 'packages', 'ui'), { recursive: true });
    writeFileSync(join(root, 'packages', 'ui', 'package.json'), '{"name":"@scope/ui"}');
    writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    expect(checkModulePaths("import u from '@scope/ui';", join(root, 'src', 'x.ts'), root)).toEqual(
      [],
    );
  });

  it('解析不到就报出来并说明原因', () => {
    const problems = checkModulePaths(
      "import x from 'no-such-pkg';",
      join(root, 'src', 'x.ts'),
      root,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]!.reason).toContain('no-such-pkg');
  });
});

describe('Python 包内相对导入', () => {
  beforeEach(() => {
    mkdirSync(join(root, 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '__init__.py'), '');
    writeFileSync(join(root, 'pkg', 'sub', '__init__.py'), '');
    writeFileSync(join(root, 'pkg', 'sub', 'helper.py'), 'x = 1\n');
  });

  it('当前包里存在的模块算解析成功', () => {
    const problems = checkModulePaths(
      'from .helper import x\n',
      join(root, 'pkg', 'sub', 'mod.py'),
      root,
    );
    expect(problems).toEqual([]);
  });

  it('写错的模块名会报出来并给最接近的文件', () => {
    const problems = checkModulePaths(
      'from .helpr import x\n',
      join(root, 'pkg', 'sub', 'mod.py'),
      root,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]!.reason).toContain('from .helpr import');
    expect(problems[0]!.suggestion).toBe('./helper.py');
  });

  it('标准库与第三方绝对导入不误报', () => {
    const problems = checkModulePaths(
      'import os\nimport json\nimport requests\n',
      join(root, 'pkg', 'sub', 'mod.py'),
      root,
    );
    expect(problems).toEqual([]);
  });
});
