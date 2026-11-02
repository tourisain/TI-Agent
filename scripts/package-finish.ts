// 出包收尾：把临时出包目录搬回 dist/，再把实际校验值回填到两份文档。
//
// 为什么单独一步：dist/win-unpacked 常常被内核句柄占着（上一版跑过就没释放），
// 所以实际流程是先出到 dist-tmp、冒烟过了再搬回来 —— 见 docs/update-publish.md。
//
// 校验值以 electron-builder 生成的 latest.yml 与产物文件为准，文档里只替换数值，不手写。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const tmp = join(root, 'dist-tmp');

/**
 * 按正则替换文档里的数值。值已经是对的就跳过 —— 收尾可能重复跑，
 * 那不是错，不该报错退出。
 */
export function patchText(text: string, pairs: [RegExp, string][]): string {
  for (const [pattern, replacement] of pairs) {
    const next = text.replace(pattern, replacement);
    if (next === text) {
      if (text.includes(replacement)) continue;
      throw new Error(`正则没匹配上 ${pattern}`);
    }
    text = next;
  }
  return text;
}

function patch(file: string, pairs: [RegExp, string][]) {
  const target = join(root, file);
  const text = readFileSync(target, 'utf8');
  const next = patchText(text, pairs);
  if (next === text) {
    console.log('无需回填', file);
    return;
  }
  writeFileSync(target, next, 'utf8');
  console.log('已回填', file);
}

export function main() {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const exe = `TI-Agent-${version}-win-x64.exe`;

  // 1) 搬回 dist/：旧 win-unpacked 可能被内核句柄锁着，锁住就保留旧的，只搬安装包相关文件。
  // 临时目录不在（已经搬过、或出包失败）就跳过这一段，后面回填校验值照做。
  if (existsSync(tmp)) {
    for (const name of readdirSync(tmp)) {
      const from = join(tmp, name);
      const to = join(dist, name);
      try {
        if (existsSync(to))
          rmSync(to, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
        renameSync(from, to);
        console.log('搬入', name);
      } catch (error) {
        console.log('跳过（被占用）', name, error instanceof Error ? error.message : error);
      }
    }
    // 清理临时目录：冒烟跑完可能还有句柄没放开，删不掉就算了 —— 残留一个空目录
    // 不影响产物，别让这一步把后面的校验值回填也带崩。
    try {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 1000 });
    } catch (error) {
      console.log(
        '临时目录没删掉（被占用，不影响产物）',
        error instanceof Error ? error.message : error,
      );
    }
  }

  // 2) 校验值：sha512 与 size 取自 latest.yml，sha256 自己算。
  const latest = readFileSync(join(dist, 'latest.yml'), 'utf8');
  const sha512 = /sha512:\s*(\S+)/.exec(latest)?.[1];
  const size = Number(/size:\s*(\d+)/.exec(latest)?.[1]);
  if (!sha512 || !size) throw new Error('latest.yml 里没解析出 size/sha512');
  const sha256 = (file: string) =>
    createHash('sha256')
      .update(readFileSync(join(dist, file)))
      .digest('hex');
  const exeSha256 = sha256(exe);
  const blockmapSha256 = sha256(`${exe}.blockmap`);

  console.log('版本', version);
  console.log('size', size);
  console.log('sha512', sha512);
  console.log('exe sha256', exeSha256);
  console.log('blockmap sha256', blockmapSha256);

  // 3) 回填文档（只换数值，格式与文案不动）
  patch('docs/update-publish.md', [
    [/^  size: \d+$/m, `  size: ${size}`],
    [/^  sha512: \S+$/m, `  sha512: ${sha512}`],
    [/^安装包 SHA256: \S+$/m, `安装包 SHA256: ${exeSha256}`],
    [/^blockmap SHA256: \S+$/m, `blockmap SHA256: ${blockmapSha256}`],
  ]);

  patch('docs/ai-assistant-prompt.md', [
    [
      /version \d+\.\d+\.\d+ \/ size \d+ 字节 \/ sha512 \S+/,
      `version ${version} / size ${size} 字节 / sha512 ${sha512}`,
    ],
  ]);
}

// 直接跑这个文件才做收尾；被 import 时只导出函数（单测会 import 它）。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
