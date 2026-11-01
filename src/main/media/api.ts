// 本地媒体视图：工作区存储目录里的视频与图片即「视图」里的内容，不联网也不需要账号。
import { readdir, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { shell } from 'electron';
import { getDatabase } from '../database';
import { storageDirectory } from '../storage';
import { hiddenWorkspaceNames } from '../../shared/workspace';
import type { MediaItem } from '../../shared/media';

/** 视频扩展名与 MIME：白名单与预览协议共用一份。 */
export const mediaMime: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/msvideo',
  '.ogv': 'video/ogg',
};

/** 图片扩展名与 MIME：浏览器与系统看图都能认的那些（含矢量与常见位图）。 */
export const imageMime: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};

const mediaExtensions = new Set(Object.keys(mediaMime));
const imageExtensions = new Set(Object.keys(imageMime));

/** 条目类型：视频与图片分两类，界面按类型选播放器。 */
export function mediaKind(path: string): 'video' | 'image' | null {
  const ext = extname(path).toLowerCase();
  if (mediaExtensions.has(ext)) return 'video';
  if (imageExtensions.has(ext)) return 'image';
  return null;
}

/** 列表上限：媒体文件稀疏，但存储目录可能很大，超出后只留修改时间最新的这些。 */
const MAX_MEDIA = 1000;

/** 媒体扫描根目录：工作区存储目录（项目、资料与通用会话的产物都在这里）。 */
export function mediaRoot(): string {
  return resolve(storageDirectory());
}

interface ProjectDir {
  id: string;
  path: string;
}

/** 本地项目目录：远程项目的 local_path 是远端路径，本机没有对应目录。 */
function localProjects(): ProjectDir[] {
  return getDatabase()
    .prepare(
      `SELECT id, local_path AS path FROM workspace_entries
       WHERE kind='project' AND local_path IS NOT NULL AND remote_id IS NULL`,
    )
    .all() as ProjectDir[];
}

/** 媒体归属的项目：路径相对项目目录的前缀匹配，最深的一个项目获胜。 */
function projectOf(path: string, projects: ProjectDir[]): string | null {
  let owner: ProjectDir | null = null;
  for (const project of projects) {
    const within = relative(project.path, path);
    if (!within || within.startsWith('..') || isAbsolute(within)) continue;
    if (!owner || project.path.length > owner.path.length) owner = project;
  }
  return owner?.id ?? null;
}

async function collect(
  directory: string,
  root: string,
  projects: ProjectDir[],
  found: MediaItem[],
): Promise<void> {
  let children;
  try {
    children = await readdir(directory, { withFileTypes: true });
  } catch {
    return; // 目录不可读（已删除或无权限）：跳过这一支。
  }
  for (const child of children) {
    if (child.isSymbolicLink()) continue;
    const path = join(directory, child.name);
    if (child.isDirectory()) {
      if (child.name === 'node_modules' || hiddenWorkspaceNames.has(child.name)) continue;
      await collect(path, root, projects, found);
      continue;
    }
    if (!child.isFile()) continue;
    const kind = mediaKind(child.name);
    if (!kind) continue;
    try {
      const info = await stat(path);
      found.push({
        id: relative(root, path).split(sep).join('/'),
        name: child.name,
        path,
        kind,
        size: info.size,
        modifiedAt: info.mtime.toISOString(),
        projectId: projectOf(path, projects),
      });
    } catch {
      // 扫描期间被移走：跳过这一条。
    }
  }
}

/** 工作区里的全部视频与图片，按修改时间倒序。 */
export async function listMedia(): Promise<MediaItem[]> {
  const root = mediaRoot();
  const projects = localProjects();
  const found: MediaItem[] = [];
  await collect(root, root, projects, found);
  found.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt));
  return found.slice(0, MAX_MEDIA);
}

/** 把媒体标识还原成磁盘路径：越出存储目录或不是媒体文件一律拒绝。 */
export function resolveMediaPath(id: string): string {
  if (!id || id.includes('\\') || id.split('/').some((part) => !part || part === '..'))
    throw new Error('无效的媒体标识');
  const root = mediaRoot();
  const path = resolve(root, ...id.split('/'));
  const within = relative(root, path);
  if (!within || within.startsWith('..') || isAbsolute(within)) throw new Error('媒体不在工作区内');
  if (!mediaKind(path)) throw new Error('不是媒体文件');
  return path;
}

/** 用系统默认应用打开（外部播放器 / 看图程序）。 */
export async function openMedia(id: string): Promise<void> {
  const error = await shell.openPath(resolveMediaPath(id));
  if (error) throw new Error(error);
}

/** 应用内预览地址：走 ti-resource 协议，renderer 只作 <video> / <img> 的 src 使用。 */
export async function mediaPreviewUrl(id: string): Promise<string | null> {
  const info = await stat(resolveMediaPath(id)).catch(() => null);
  if (!info?.isFile()) return null;
  return `ti-resource://media/${encodeURIComponent(id)}`;
}
