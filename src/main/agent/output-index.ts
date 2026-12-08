/**
 * 工具输出索引：被上下文瘦身裁掉的输出，原文存进本机 SQLite（FTS5），模型能按关键字找回来。
 *
 * 为什么要有：占位只说「原文在哪儿」，模型要么重跑（可能有副作用、也可能拿不到同样的结果），
 * 要么放弃 —— 被裁掉的往往正是最费 token 的那几段（构建日志、长 JSON）。
 *
 * 与会话记录的区别：会话记录记的是「这一轮说过什么」，这里记的是「工具吐出来的原文」，
 * 跨会话可搜（同一台机器上换一天再问「上次那个构建错在哪」也能找到）。
 *
 * 存哪儿：应用数据目录下的独立库 —— 主库的格式一变，老用户的数据目录就打不开了，不能往里加表。
 */
import Database from 'better-sqlite3';
import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { terms } from './memory-recall';

/** 单条输出最多存这么多字符：再长也只是一段噪声。 */
const MAX_TEXT_CHARS = 200_000;
/** 一次检索返回多少条。 */
const DEFAULT_LIMIT = 8;
/**
 * 索引最多留多少条。
 *
 * 留着是为了「找回来」，不是当档案 —— 不封顶的话本机会攒下一份工具输出的副本，
 * 而且不在「本机资源」的清理项里，用户自己看不见也删不掉。
 */
const MAX_ROWS = 500;

let database: Database.Database | null = null;
let unavailable = false;
/** 已入库条数：用来判断要不要裁，裁的动作本身很贵。 */
let indexedCount = 0;

/** 索引库：建不出来就当没有索引（裁剪照常，只是找不回来）。 */
function openIndex(): Database.Database | null {
  if (unavailable) return null;
  if (database) return database;
  try {
    const dir = join(app.getPath('userData'), 'agent-cache');
    mkdirSync(dir, { recursive: true });
    const db = new Database(join(dir, 'output-index.db'));
    // tokens 是词元化后的文本（中文按二元组切开）：SQLite 自带的分词器不切中文，
    // 直接拿原文去 MATCH 的话，「编译失败」这种查询永远查不到「编译失败：缺少头文件」那行。
    // 原文另存在 body 列里 —— 检索命中后要给模型看的是原文，不是词元。
    db.exec(
      'CREATE VIRTUAL TABLE IF NOT EXISTS outputs USING fts5(project UNINDEXED, session UNINDEXED, tool UNINDEXED, at UNINDEXED, body UNINDEXED, tokens)',
    );
    database = db;
    const row = db.prepare('SELECT count(*) AS n FROM outputs').get() as { n: number };
    indexedCount = row.n;
    return db;
  } catch {
    unavailable = true;
    return null;
  }
}

export interface OutputHit {
  tool: string;
  session: string;
  project: string;
  at: number;
  snippet: string;
}

/**
 * 记下一条工具输出。返回有没有记进去 —— 记不进去时占位符要改口，不能骗模型说存了。
 */
export function indexOutput(input: {
  project: string;
  session: string;
  tool: string;
  text: string;
}): boolean {
  const text = input.text.trim();
  if (!text) return false;
  const db = openIndex();
  if (!db) return false;
  try {
    const body = text.slice(0, MAX_TEXT_CHARS);
    db.prepare(
      'INSERT INTO outputs (project, session, tool, at, body, tokens) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(input.project, input.session, input.tool, Date.now(), body, terms(body).join(' '));
    indexedCount += 1;
    // 超上限就删最旧的：计数放在内存里，别每插一条都全表扫一遍。
    if (indexedCount > MAX_ROWS) {
      db.prepare(
        'DELETE FROM outputs WHERE rowid NOT IN (SELECT rowid FROM outputs ORDER BY CAST(at AS INTEGER) DESC LIMIT ?)',
      ).run(MAX_ROWS);
      indexedCount = MAX_ROWS;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 命中位置前后各取一段。
 *
 * 自己切而不用 SQLite 的 snippet()：那个内建函数在不同 SQLite 构建里参数个数不一样，
 * 踩上了整条检索直接报错 —— 这种依赖不值得。
 */
function around(text: string, words: string[], radius = 120): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const word of words) {
    const found = lower.indexOf(word);
    if (found >= 0 && (at < 0 || found < at)) at = found;
  }
  if (at < 0) at = 0;
  const start = Math.max(0, at - radius);
  const end = Math.min(text.length, at + radius * 2);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/**
 * 检索：关键词拆成词元（中文二元组、英文单词），任一命中即算命中。
 *
 * 词元切法与 recall_history 同一套 —— 两处口径一致，模型不用记两套规则。
 *
 * **按项目过滤**：同一个项目下的会话互通（模型常常只知道「上次那次」，不必记住是哪个会话），
 * 但别的项目的输出一律查不到 —— 那可能是另一个仓库的代码、日志甚至密钥。
 */
export function searchOutputs(input: {
  query: string;
  project: string;
  limit?: number;
}): OutputHit[] {
  const db = openIndex();
  if (!db) return [];
  const words = [...new Set(terms(input.query))].slice(0, 12);
  if (!words.length) return [];
  const match = words.map((word) => `"${word}"`).join(' OR ');
  try {
    const rows = db
      .prepare(
        `SELECT tool, session, project, at, body
         FROM outputs WHERE project = ? AND outputs MATCH ? ORDER BY CAST(at AS INTEGER) DESC LIMIT ?`,
      )
      .all(input.project, match, input.limit ?? DEFAULT_LIMIT) as {
      tool: string;
      session: string;
      project: string;
      at: string;
      body: string;
    }[];
    return rows.map((row) => ({
      tool: row.tool,
      session: row.session,
      project: row.project,
      at: Number(row.at),
      snippet: around(row.body ?? '', words),
    }));
  } catch {
    return [];
  }
}

/** 关掉索引库（测试收尾用；留着文件锁会让临时目录删不掉）。 */
export function closeOutputIndex(): void {
  try {
    database?.close();
  } catch {
    // 已经关了就算了。
  }
  database = null;
}

/**
 * 检索工具：模型用它把裁掉的输出找回来。
 *
 * 只查这个项目自己的输出：索引里躺着所有项目的历史，不隔开就等于把别的项目摊开给模型看。
 */
export function searchOutputTool(project: string): ToolDefinition {
  return {
    name: 'search_output',
    label: 'search_output',
    description:
      '在「被上下文瘦身裁掉的工具输出」里按关键字检索原文（裁掉时原文存进了本机索引）。返回匹配片段与来源工具；没有匹配就如实说没有。',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { query: string }) => {
      const hits = searchOutputs({ query: params.query, project });
      if (!hits.length)
        return {
          content: [{ type: 'text' as const, text: '本机索引里没有匹配的工具输出。' }],
          details: undefined,
        };
      return {
        content: [
          {
            type: 'text' as const,
            text: hits.map((hit) => `【${hit.tool}】${hit.snippet}`).join('\n\n'),
          },
        ],
        details: undefined,
      };
    },
  };
}
