// 打包镜像的固化：写错 URL 会让每次出包都卡满 100 秒 TCP 超时后失败。
import { describe, expect, it } from 'vitest';
import { BUILDER_BINARIES_MIRROR, ELECTRON_MIRROR, applyBuilderMirrors } from '../builder-env.ts';

describe('出包镜像', () => {
  it('两个镜像都指向 npmmirror 且以斜杠结尾（URL 拼在后面）', () => {
    for (const url of [ELECTRON_MIRROR, BUILDER_BINARIES_MIRROR]) {
      expect(url.startsWith('https://registry.npmmirror.com/-/binary/')).toBe(true);
      expect(url.endsWith('/')).toBe(true);
    }
  });

  it('没有设置过就填上默认值', () => {
    const env: NodeJS.ProcessEnv = {};
    applyBuilderMirrors(env);
    expect(env.ELECTRON_MIRROR).toBe(ELECTRON_MIRROR);
    expect(env.ELECTRON_BUILDER_BINARIES_MIRROR).toBe(BUILDER_BINARIES_MIRROR);
  });

  it('外部已经设置的值不被覆盖（换源不必改代码）', () => {
    const env: NodeJS.ProcessEnv = { ELECTRON_MIRROR: 'https://example.test/electron/' };
    applyBuilderMirrors(env);
    expect(env.ELECTRON_MIRROR).toBe('https://example.test/electron/');
    expect(env.ELECTRON_BUILDER_BINARIES_MIRROR).toBe(BUILDER_BINARIES_MIRROR);
  });
});
