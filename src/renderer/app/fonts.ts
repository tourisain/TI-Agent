// 已下载字体的注册与下载：把主进程下好的字体挂进页面，浏览器按需取用。
//
// 用 FontFace 对象而不是 CSS @font-face：Chromium 不允许 file:// 页面用 CSS url()
// 从自定义协议取字体（会报 NetworkError），取回字节再构造 FontFace 才work。
import { fontOption, type FontFaceFile, type FontFamilyFiles } from '../../shared/fonts';

/** 已经注册过的字体文件（同一份不重复解码）。 */
const loaded = new Set<string>();

/** 取回一个字体文件并注册成 FontFace。 */
async function loadFace(family: string, face: FontFaceFile): Promise<void> {
  const key = `${family}/${face.file}`;
  if (loaded.has(key)) return;
  const response = await fetch(`ti-resource://font/${face.file}`);
  if (!response.ok) throw new Error(`字体文件取不到：${face.file}`);
  const buffer = await response.arrayBuffer();
  const font = new FontFace(family, buffer, {
    weight: String(face.weight),
    style: face.style,
    display: 'swap',
  });
  await font.load();
  document.fonts.add(font);
  loaded.add(key);
}

/** 注册一个已下载的字体家族。 */
export async function registerFontFamily(entry: FontFamilyFiles): Promise<void> {
  for (const face of entry.faces) await loadFace(entry.family, face);
}

const pending = new Map<string, Promise<void>>();

async function install(kind: 'ui' | 'code', id: string): Promise<void> {
  const api = window.tiAgent?.settings;
  if (!api) throw new Error('浏览器预览里没有主进程，字体下载不可用。');
  const option = fontOption(kind, id);
  const known = await api.getDownloadedFonts();
  const existing = known.find((entry) => entry.family === option.family);
  const entry = existing ?? (await api.installFont(kind, id));
  await registerFontFamily(entry);
}

/**
 * 确保选中的字体真的能用：系统自带的直接过；没有的先下载再注册。
 *
 * 下载失败不静默 —— 调用方要把原因告诉用户（没下成的字体会悄悄变成兜底字体）。
 */
export function ensureFont(kind: 'ui' | 'code', id: string): Promise<void> {
  const option = fontOption(kind, id);
  if (!option.download) return Promise.resolve();
  const key = `${kind}:${id}`;
  let task = pending.get(key);
  if (!task) {
    task = install(kind, id).catch((error) => {
      // 失败不留缓存：下次还要能重试。
      pending.delete(key);
      throw error;
    });
    pending.set(key, task);
  }
  return task;
}
