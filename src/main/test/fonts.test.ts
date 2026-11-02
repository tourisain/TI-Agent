// 字体下载：清单读写、文件名约束与 CSS 解析（不联网的部分）。
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fontFilePath, listFontFamilies, parseFontFaces } from '../fonts';
import { CODE_FONTS, UI_FONTS, fontOption, fontStack } from '../../shared/fonts';

const root = () => mkdtempSync(join(tmpdir(), 'tiAgent-fonts-'));

describe('字体下载的清单', () => {
  it('没有清单就是没有字体', () => {
    expect(listFontFamilies(root())).toEqual([]);
  });

  it('清单坏了当没有（重新下一次即可）', () => {
    const dir = root();
    writeFileSync(join(dir, 'fonts-manifest'), 'not json');
    expect(listFontFamilies(dir)).toEqual([]);
  });

  it('字体文件只认自己起的文件名', () => {
    const dir = root();
    expect(fontFilePath(dir, 'inter-400-normal.ttf')).toContain('inter-400-normal.ttf');
    expect(() => fontFilePath(dir, '../secret.ttf')).toThrow();
    expect(() => fontFilePath(dir, 'a/b.ttf')).toThrow();
    expect(() => fontFilePath(dir, 'x.exe')).toThrow();
  });
});

describe('字体 CSS 的解析', () => {
  it('取出地址、字重与字形', () => {
    const css = `
      @font-face {
        font-family: 'Inter';
        font-style: normal;
        font-weight: 400;
        src: url(https://fonts.gstatic.com/s/inter/v20/a.ttf) format('truetype');
      }
      @font-face {
        font-family: 'Inter';
        font-style: italic;
        font-weight: 700;
        src: url(https://fonts.gstatic.com/s/inter/v20/b.ttf) format('truetype');
      }
    `;
    expect(parseFontFaces(css)).toEqual([
      { url: 'https://fonts.gstatic.com/s/inter/v20/a.ttf', weight: 400, style: 'normal' },
      { url: 'https://fonts.gstatic.com/s/inter/v20/b.ttf', weight: 700, style: 'italic' },
    ]);
  });

  it('没有 @font-face 就是没有字体', () => {
    expect(parseFontFaces('body { color: red }')).toEqual([]);
  });
});

describe('字体档位表', () => {
  it('每个可下载的档位都指得出家族与字重', () => {
    for (const option of [...UI_FONTS, ...CODE_FONTS]) {
      if (!option.download) continue;
      expect(option.family.length).toBeGreaterThan(0);
      expect(option.download.query.length).toBeGreaterThan(0);
      expect(option.download.weights.length).toBeGreaterThan(0);
    }
  });

  it('栈里的第一个家族就是这一档的主字体', () => {
    expect(fontStack('ui', 'inter').startsWith('Inter')).toBe(true);
    expect(fontOption('code', 'jetbrains').family).toBe('JetBrains Mono');
  });

  it('认不到的 id 落回默认档', () => {
    expect(fontOption('ui', '不存在的字体').id).toBe('system');
    expect(fontStack('code', undefined)).toBe(fontStack('code', 'system'));
  });
});
