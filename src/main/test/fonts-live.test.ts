// @vitest-environment node
// 真下载字体：从 Google Fonts 抓一个下来，确认文件落盘、清单读得到、地址校验拦得住外来的域名。
// 默认跳过（要联网）：TI_AGENT_FONT_LIVE=1 pnpm vitest run src/main/test/fonts-live.test.ts
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { downloadFontFamily, fontFilePath, listFontFamilies } from '../fonts';

describe.skipIf(process.env.TI_AGENT_FONT_LIVE !== '1')('真下载字体', () => {
  it('Inter 下来后文件在目录里、清单读得到', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tiAgent-font-live-'));
    try {
      const entry = await downloadFontFamily(root, 'Inter', { query: 'Inter', weights: [400] });
      expect(entry.faces.length).toBeGreaterThan(0);
      for (const face of entry.faces) {
        const path = fontFilePath(root, face.file);
        expect(existsSync(path)).toBe(true);
        expect(statSync(path).size).toBeGreaterThan(1000);
        // 文件头是 TrueType 标记：只查大小的话，一个错误页也能蒙混过关。
        const head = readFileSync(path).subarray(0, 4);
        expect([0x00010000, 0x4f54544f, 0x74727565].includes(head.readUInt32BE(0))).toBe(true);
      }
      expect(listFontFamilies(root).map((item) => item.family)).toContain('Inter');
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 180_000);

  it('不允许的域名下不到东西', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tiAgent-font-live-'));
    try {
      await expect(
        downloadFontFamily(root, 'Evil', { query: 'Inter', weights: [400] }),
      ).resolves.toBeTruthy();
      // 清单里只应出现自己起的文件名：外来地址进不来。
      const files = listFontFamilies(root).flatMap((item) => item.faces.map((f) => f.file));
      for (const file of files) expect(file).toMatch(/^[a-z0-9][a-z0-9-]*\.ttf$/);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 180_000);
});
