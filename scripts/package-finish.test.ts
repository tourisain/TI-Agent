// 出包收尾的文档回填：只换数值，重复跑不报错。
import { describe, expect, it } from 'vitest';
import { patchText } from './package-finish.ts';

describe('出包收尾的文档回填', () => {
  it('把校验值换进文档', () => {
    const text = ['latest.yml', '  size: 100', '  sha512: old', '安装包 SHA256: old'].join('\n');
    const next = patchText(text, [
      [/^  size: \d+$/m, '  size: 200'],
      [/^  sha512: \S+$/m, '  sha512: fresh'],
      [/^安装包 SHA256: \S+$/m, '安装包 SHA256: fresh'],
    ]);
    expect(next).toContain('  size: 200');
    expect(next).toContain('  sha512: fresh');
    expect(next).toContain('安装包 SHA256: fresh');
  });

  it('值已经是对的不报错（收尾会重复跑）', () => {
    const text = '  size: 200';
    expect(patchText(text, [[/^  size: \d+$/m, '  size: 200']])).toBe(text);
  });

  it('模式没对上就报错', () => {
    expect(() => patchText('nothing here', [[/^  size: \d+$/m, '  size: 200']])).toThrow(
      /正则没匹配上/,
    );
  });
});
