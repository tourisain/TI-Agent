// 界面语言与字体：译文回落、占位符、字体栈。
import { describe, expect, it } from 'vitest';

import { interpolate, isLocale, menuLabels, translate } from '../../shared/i18n';
import {
  CODE_FONTS,
  DEFAULT_CODE_FONT,
  DEFAULT_UI_FONT,
  UI_FONTS,
  fontStack,
} from '../../shared/fonts';

describe('界面语言', () => {
  it('英文包里有的走英文', () => {
    expect(translate('en', 'appearance.theme', '主题')).toBe('Theme');
  });

  it('英文包里没有的落回中文原文', () => {
    expect(translate('en', 'not.in.pack', '没翻的一句')).toBe('没翻的一句');
    expect(translate('zh-CN', 'appearance.theme', '主题')).toBe('主题');
  });

  it('占位符会被替换；没有值就原样留着', () => {
    expect(translate('en', 'k', '共 {{n}} 个', { n: 3 })).toBe('共 3 个');
    expect(interpolate('共 {{n}} 个')).toBe('共 {{n}} 个');
    expect(interpolate('共 {{n}} 个', { other: 1 })).toBe('共 {{n}} 个');
  });

  it('认得两种语言', () => {
    expect(isLocale('zh-CN')).toBe(true);
    expect(isLocale('en')).toBe(true);
    expect(isLocale('fr')).toBe(false);
  });

  it('原生菜单的标签跟着语言走', () => {
    expect(menuLabels('en').settings).toBe('Settings…');
    expect(menuLabels('zh-CN').settings).toBe('设置…');
  });
});

describe('字体', () => {
  it('默认档就是系统那档', () => {
    expect(fontStack('ui', DEFAULT_UI_FONT)).toBe(UI_FONTS[0]!.stack);
    expect(fontStack('code', DEFAULT_CODE_FONT)).toBe(CODE_FONTS[0]!.stack);
  });

  it('认不出的档位落回默认（不认的字体不能变成空白）', () => {
    expect(fontStack('ui', '不存在的')).toBe(UI_FONTS[0]!.stack);
    expect(fontStack('code', undefined)).toBe(CODE_FONTS[0]!.stack);
  });

  it('选中的字体排在栈的最前面', () => {
    expect(fontStack('code', 'jetbrains')).toMatch(/^'JetBrains Mono'/);
    expect(fontStack('ui', 'pingfang')).toMatch(/^'PingFang SC'/);
  });
});
