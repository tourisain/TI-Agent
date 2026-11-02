// @vitest-environment jsdom
// 字体注册：取回字节、构造 FontFace、注册进 document.fonts。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerFontFamily } from './fonts';

const added: FakeFontFace[] = [];

class FakeFontFace {
  constructor(
    public family: string,
    public source: ArrayBuffer,
    public descriptors: Record<string, string>,
  ) {}
  async load() {
    return this;
  }
}

beforeEach(() => {
  added.length = 0;
  vi.stubGlobal('FontFace', FakeFontFace);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
  );
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { add: (font: FakeFontFace) => added.push(font) },
  });
});

describe('字体注册', () => {
  it('取回字节并注册成 FontFace', async () => {
    await registerFontFamily({
      family: 'Inter',
      faces: [{ file: 'inter-400-normal.ttf', weight: 400, style: 'normal' }],
    });
    expect(fetch).toHaveBeenCalledWith('ti-resource://font/inter-400-normal.ttf');
    expect(added).toHaveLength(1);
    expect(added[0]?.family).toBe('Inter');
    expect(added[0]?.descriptors.weight).toBe('400');
  });

  it('取不到文件就说清楚', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404 })),
    );
    await expect(
      registerFontFamily({
        family: 'Nope',
        faces: [{ file: 'nope-400-normal.ttf', weight: 400, style: 'normal' }],
      }),
    ).rejects.toThrow(/取不到/);
  });
});
