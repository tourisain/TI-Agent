// capabilities: 的通道名在 preload 与主进程各写一遍，改一处漏一处只会在真窗口里表现为一直转圈。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

function channels(file: string, pattern: RegExp): string[] {
  const text = readFileSync(join(root, file), 'utf8');
  return [...text.matchAll(pattern)].map((match) => match[1]!);
}

describe('capabilities 通道契约', () => {
  it('preload 会调的通道，主进程都注册了', () => {
    const preload = channels('src/preload/capabilities.ts', /invoke\('(capabilities:[^']+)'/g);
    const main = channels('src/main/agent/index.ts', /handle\('(capabilities:[^']+)'/g);
    expect(preload.filter((channel) => !main.includes(channel))).toEqual([]);
    // 迁移的两个通道确实在两边都写了。
    expect(preload).toContain('capabilities:scan-migration-sources');
    expect(preload).toContain('capabilities:run-migration');
    expect(main).toContain('capabilities:scan-migration-sources');
    expect(main).toContain('capabilities:run-migration');
  });
});
