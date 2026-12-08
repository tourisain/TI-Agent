import { BrowserWindow, app, dialog, nativeImage, type NativeImage } from 'electron';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChatMediaView } from '../../shared/api';
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_DOCUMENT_MAX_BYTES,
  CHAT_TEXT_ATTACHMENT_MAX_BYTES,
  chatFileKind,
} from '../../shared/chat-input';
import { SNIFF_BYTES } from '../../shared/files';
import { getDatabase } from '../database';
import { DOCUMENT_SKILL, assertDocumentDependency } from '../documents/runtime';
import { readDisabledSkills } from './skills';

// 内联图片暂存在 userData/chat-media/<UUID>.<ext>：模型拿到的是 base64（随 Pi 会话落盘），
// 文档同样保留本地副本供 skill 按需读取；文本附件只进内存。启动时按会话引用回收孤儿文件。
const attachments = new Map<string, { name: string } & ({ bytes: Buffer } | { path: string })>();

function assertDocumentSkill(): void {
  assertDocumentDependency();
  if (readDisabledSkills().has(DOCUMENT_SKILL)) throw new Error('请先在设置 › Skills 启用文档读取');
}

function mediaDir(): string {
  const dir = join(app.getPath('userData'), 'chat-media');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function safeExtension(name: string): string {
  return (/\.[A-Za-z0-9]+$/.exec(name)?.[0] ?? '').toLowerCase();
}

function previewDataUrl(image: NativeImage): string | null {
  if (image.isEmpty()) return null;
  const size = image.getSize();
  return (size.width > 480 ? image.resize({ width: 480, quality: 'good' }) : image).toDataURL();
}

function readHead(path: string, size: number): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(size, SNIFF_BYTES));
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(fd);
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

export function stageChatMedia(name: string, bytes: Buffer): ChatMediaView {
  const kind = chatFileKind(name, bytes);
  if (kind === 'document') {
    assertDocumentSkill();
    if (bytes.length > CHAT_DOCUMENT_MAX_BYTES) throw new Error('文档附件超过 128 MiB 上限');
    const id = randomUUID();
    const path = join(mediaDir(), id + safeExtension(name));
    writeFileSync(path, bytes);
    attachments.set(id, { name, path });
    return { id, name, size: bytes.length, kind: 'attachment', previewUrl: null };
  }
  if (kind === 'image') {
    if (bytes.length > CHAT_IMAGE_MAX_BYTES) throw new Error('图片超过 5 MB 上限');
    const id = randomUUID();
    writeFileSync(join(mediaDir(), id + safeExtension(name)), bytes);
    return {
      id,
      name,
      size: bytes.length,
      kind: 'image',
      previewUrl: previewDataUrl(nativeImage.createFromBuffer(bytes)),
    };
  }
  if (bytes.length > CHAT_TEXT_ATTACHMENT_MAX_BYTES) throw new Error('文本附件超过 1 MB 上限');
  const id = randomUUID();
  attachments.set(id, { name, bytes });
  return { id, name, size: bytes.length, kind: 'attachment', previewUrl: null };
}

/**
 * 把磁盘上的文件登记成会话附件。
 *
 * 「选择文件」与系统「打开方式」走同一条路：大小上限、类型判定、文档技能检查只有一份，
 * 两个入口不会因为校验不一致而出现「拖进来行、双击不行」。
 */
export function stagePathsAsMedia(paths: readonly string[]): ChatMediaView[] {
  const picked: ChatMediaView[] = [];
  try {
    for (const path of paths) {
      const stat = statSync(path);
      if (!stat.isFile()) continue;
      const kind = chatFileKind(basename(path), readHead(path, stat.size), stat.size > SNIFF_BYTES);
      const limit =
        kind === 'image'
          ? CHAT_IMAGE_MAX_BYTES
          : kind === 'text'
            ? CHAT_TEXT_ATTACHMENT_MAX_BYTES
            : CHAT_DOCUMENT_MAX_BYTES;
      if (stat.size > limit)
        throw new Error(`“${basename(path)}”超过 ${limit / 1024 / 1024} MiB 上限`);
      if (kind === 'document') assertDocumentSkill();
      picked.push(stageChatMedia(basename(path), readFileSync(path)));
    }
    return picked;
  } catch (error) {
    releaseChatMedia(picked.map(({ id }) => id));
    throw error;
  }
}

export async function pickChatMedia(owner: BrowserWindow): Promise<ChatMediaView[]> {
  const result = await dialog.showOpenDialog(owner, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '文件', extensions: ['*'] }],
  });
  if (result.canceled) return [];
  return stagePathsAsMedia(result.filePaths);
}

/** 图片与文档来自磁盘，文本附件来自内存。 */
export function readChatMediaBytes(id: string): Buffer {
  if (!isUuid(id)) throw new Error('文件引用无效');
  const attachment = attachments.get(id);
  if (attachment) return 'bytes' in attachment ? attachment.bytes : readFileSync(attachment.path);
  for (const file of readdirSync(mediaDir())) {
    if (file.startsWith(id)) return readFileSync(join(mediaDir(), file));
  }
  throw new Error('文件不存在或已过期，请重新添加');
}

export function readChatAttachment(id: string) {
  const attachment = attachments.get(id);
  if (!attachment) throw new Error('附件不存在或已发送，请重新添加');
  if ('path' in attachment) assertDocumentSkill();
  return attachment;
}

export function readChatMediaPreview(id: string): string | null {
  if (!isUuid(id)) return null;
  for (const file of readdirSync(mediaDir())) {
    if (!file.startsWith(id)) continue;
    return previewDataUrl(nativeImage.createFromPath(join(mediaDir(), file)));
  }
  return null;
}

export function releaseChatMedia(ids: readonly string[]): void {
  for (const id of ids) {
    if (!isUuid(id)) continue;
    attachments.delete(id);
    for (const file of readdirSync(mediaDir())) {
      if (file.startsWith(id)) rmSync(join(mediaDir(), file));
    }
  }
}

/** 释放附件的内存索引；图片与文档落盘文件由消息引用，交给 GC。 */
export function releaseChatAttachments(ids: readonly string[]): void {
  for (const id of ids) attachments.delete(id);
}

/** 清理宽限：刚放进来的附件先留一天 —— 草稿里的附件还没进会话，删了就丢了。 */
const GRACE_MS = 24 * 60 * 60 * 1000;

/** 草稿里的图片 id：草稿存在渲染层的 localStorage，主进程只能等它告诉。 */
const PIN_FILE = 'draft-media.json';

/**
 * 记下「还在草稿里、没发出去」的图片 id，让启动清理别把它们收走。
 *
 * 光靠 24 小时宽限不够：草稿放一天以上再回来，图片就没了 —— 用户看不到任何提示。
 */
export function pinDraftMedia(ids: readonly string[]): void {
  try {
    mkdirSync(mediaDir(), { recursive: true });
    writeFileSync(pinFile(), JSON.stringify(ids.filter(isUuid).slice(0, 200)), 'utf8');
  } catch {
    // 写不进去只意味着下次启动可能收走草稿图片；不值得让「保存草稿」也跟着失败。
  }
}

function pinFile(): string {
  return join(mediaDir(), PIN_FILE);
}

function pinnedDraftIds(): string[] {
  try {
    const parsed = JSON.parse(readFileSync(pinFile(), 'utf8')) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    // 没有 pin 文件或文件坏了：按老规矩只认会话引用。
    return [];
  }
}

/**
 * 删除没有被任何会话引用的图片/文档文件；引用记在 Pi 会话用户消息元数据里。
 *
 * 异步：这里要把全部历史会话文件读一遍（长的会话文件几十 MB），放在启动关键路径上
 * 会把「窗口已创建但主进程卡住」的时间拉长。改成异步后启动不等它。
 */
export async function gcChatMedia(): Promise<void> {
  const referenced = new Set<string>();
  const rows = getDatabase().prepare("SELECT file FROM sessions WHERE file != ''").all() as {
    file: string;
  }[];
  for (const { file } of rows) {
    if (!existsSync(file)) continue;
    // 图片 id 只出现在该会话用户消息的元数据里：按 UUID 形状整文件匹配即可。
    const text = await readFile(file, 'utf8');
    for (const [id] of text.matchAll(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    ))
      referenced.add(id);
  }
  // 草稿里的图片：扫会话文件很慢，pin 可能这几秒才到，所以放在删除前再读一次。
  for (const id of pinnedDraftIds()) referenced.add(id);
  for (const file of readdirSync(mediaDir())) {
    const id = file.slice(0, 36);
    if (!isUuid(id) || referenced.has(id)) continue;
    // 刚放进来的附件先留着：它可能还没发出去（草稿），启动清掉就等于丢了用户的产出物。
    const mtime = statSync(join(mediaDir(), file), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (Date.now() - mtime < GRACE_MS) continue;
    rmSync(join(mediaDir(), file));
  }
}
