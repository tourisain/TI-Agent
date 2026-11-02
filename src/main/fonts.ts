/**
 * 字体下载：把系统没装的字体抓下来，放进用户数据目录，页面按需取用。
 *
 * 为什么自己下而不是装进系统：装系统字体要管理员权限、要改注册表，卸载时还留不下痕迹；
 * 放进应用自己的目录，删掉目录就干净了 —— 应用不碰系统字体这件事本身就是边界。
 *
 * 只认两个域名：CSS 来自 fonts.googleapis.com，字体文件来自 fonts.gstatic.com。
 * CSS 是远端内容，里面的地址一律重新校验域名 —— 否则被改过的 CSS 能把下载指向任意主机。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FontDownload, FontFaceFile, FontFamilyFiles } from '../shared/fonts';

const CSS_ENDPOINT = 'https://fonts.googleapis.com/css2?family=';
const FILE_HOST = 'fonts.gstatic.com';
/** 单个字体文件的上限：最大的中文字体约 10 MB，留一倍余量。 */
const MAX_FILE_BYTES = 24 * 1024 * 1024;
const CSS_TIMEOUT_MS = 30_000;
const FILE_TIMEOUT_MS = 180_000;

export function fontDirectory(root: string): string {
  return join(root, 'fonts');
}

function manifestPath(root: string): string {
  return join(fontDirectory(root), 'manifest.json');
}

/** 字体文件的绝对路径；文件名必须是我们自己起的那种，挡掉路径穿越。 */
export function fontFilePath(root: string, file: string): string {
  if (!/^[a-z0-9][a-z0-9-]*\.ttf$/.test(file)) throw new Error('非法的字体文件名');
  return join(fontDirectory(root), file);
}

/** 已下载的字体清单；清单坏了就当没有（重新下一次即可）。 */
export function listFontFamilies(root: string): FontFamilyFiles[] {
  const path = manifestPath(root);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { families?: FontFamilyFiles[] };
    return Array.isArray(parsed.families) ? parsed.families : [];
  } catch {
    return [];
  }
}

function writeManifest(root: string, families: FontFamilyFiles[]): void {
  const directory = fontDirectory(root);
  mkdirSync(directory, { recursive: true });
  writeFileSync(manifestPath(root), JSON.stringify({ families }), 'utf8');
}

/** 家族名转文件名片段：小写、非字母数字换成连字符。 */
function slug(family: string): string {
  return family
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** 从 CSS 里取出 @font-face 的地址与字重。 */
export function parseFontFaces(css: string): { url: string; weight: number; style: string }[] {
  const faces: { url: string; weight: number; style: string }[] = [];
  for (const block of css.match(/@font-face\s*{[^}]*}/g) ?? []) {
    const url = /url\((https:\/\/[^)]+)\)/.exec(block)?.[1];
    if (!url) continue;
    const weight = Number(/font-weight:\s*(\d+)/.exec(block)?.[1] ?? 400);
    const style = /font-style:\s*([a-z]+)/.exec(block)?.[1] ?? 'normal';
    faces.push({ url, weight, style });
  }
  return faces;
}

function assertAllowedUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== FILE_HOST)
    throw new Error(`字体下载地址不在允许的域名内：${parsed.hostname}`);
}

/** 下载一个字体文件；超过上限就中断，别把内存吃满。 */
async function downloadBinary(url: string): Promise<Buffer> {
  assertAllowedUrl(url);
  const response = await fetch(url, { signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`下载字体失败：HTTP ${response.status}`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('下载字体失败：没有响应体');
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_FILE_BYTES) {
      await reader.cancel();
      throw new Error('字体文件超过大小上限');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * 下载一个家族的所有字重，写进字体目录，更新清单。
 *
 * 已经下过的文件直接跳过 —— 重复切换字体不该重新下载。
 */
export async function downloadFontFamily(
  root: string,
  family: string,
  spec: FontDownload,
): Promise<FontFamilyFiles> {
  const directory = fontDirectory(root);
  mkdirSync(directory, { recursive: true });
  const weights = spec.weights.join(';');
  const cssResponse = await fetch(`${CSS_ENDPOINT}${spec.query}:wght@${weights}`, {
    signal: AbortSignal.timeout(CSS_TIMEOUT_MS),
  });
  if (!cssResponse.ok) throw new Error(`获取字体信息失败：HTTP ${cssResponse.status}`);
  const faces = parseFontFaces(await cssResponse.text());
  if (faces.length === 0) throw new Error(`没有取到 ${family} 的字体文件`);

  const files: FontFaceFile[] = [];
  for (const face of faces) {
    const file = `${slug(family)}-${face.weight}-${face.style}.ttf`;
    const target = join(directory, file);
    if (!existsSync(target)) {
      const data = await downloadBinary(face.url);
      // 先写临时文件再改名：中途断电不会留下半个字体文件（那会让浏览器加载失败）。
      const temp = `${target}.part`;
      try {
        writeFileSync(temp, data);
        renameSync(temp, target);
      } catch (error) {
        rmSync(temp, { force: true });
        throw error;
      }
    }
    files.push({ file, weight: face.weight, style: face.style });
  }

  const families = listFontFamilies(root).filter((entry) => entry.family !== family);
  const entry: FontFamilyFiles = { family, faces: files };
  families.push(entry);
  writeManifest(root, families);
  return entry;
}
