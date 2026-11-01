// 模型价格表（试验功能）：手填每百万 token 的单价，把 token 用量换算成钱。
//
// 存 workspace_settings 的一个 JSON 键，不动数据库 schema —— schema 一变，
// 老用户的数据目录就拒绝打开了。
import { readSetting, writeSetting } from './prefs';

/** 单个模型的单价，单位：元 / 百万 token。 */
export interface ModelPrice {
  /** 输入 token 单价。 */
  input: number;
  /** 输出 token 单价。 */
  output: number;
  /** 缓存读取 token 单价（提供商不上报缓存时用不上）。 */
  cacheRead: number;
}

/** 模型 id → 单价。键是模型 id（如 gpt-5、deepseek-chat）。 */
export type PriceTable = Record<string, ModelPrice>;

const KEY = 'model-pricing';

/** 价格表文本：每行「模型id 输入 输出 缓存读」，空格或逗号分隔。 */
export function formatPricing(table: PriceTable): string {
  return Object.entries(table)
    .map(([model, price]) => `${model} ${price.input} ${price.output} ${price.cacheRead}`)
    .join('\n');
}

/**
 * 解析价格表文本。坏行不丢弃整份表：逐行报错，好行照收。
 *
 * @returns 表与逐行错误说明（错误非空时仍会保存能用的部分，由调用方决定要不要拦）。
 */
export function parsePricing(text: string): { table: PriceTable; errors: string[] } {
  const table: PriceTable = {};
  const errors: string[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/[\s,]+/).filter(Boolean);
    if (parts.length < 4) {
      errors.push(`第 ${index + 1} 行：应为「模型id 输入 输出 缓存读」`);
      continue;
    }
    const [model, ...rest] = parts;
    const values = rest.slice(0, 3).map(Number);
    if (values.length < 3 || values.some((value) => !Number.isFinite(value) || value < 0)) {
      errors.push(`第 ${index + 1} 行：单价必须是非负数字`);
      continue;
    }
    table[model!] = { input: values[0]!, output: values[1]!, cacheRead: values[2]! };
  }
  return { table, errors };
}

/**
 * 价格表缓存：流式期每 100ms 一帧都要算花费，不缓存就是每帧一次 SQL 查询 + 一次 JSON 解析。
 * 缓存 1 秒——用户改完价目表界面一秒内跟上，而流式期的重复查询被压掉。
 */
const CACHE_MS = 1000;
let cached: { table: PriceTable; at: number } | null = null;

/** 读已存的价格表：键缺失或 JSON 损坏都按空表处理（没配价就不显示钱）。 */
export function savedPricing(): PriceTable {
  const now = Date.now();
  if (cached && now - cached.at < CACHE_MS) return cached.table;
  const table = loadPricing();
  cached = { table, at: now };
  return table;
}

function loadPricing(): PriceTable {
  const raw = readSetting(KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const table: PriceTable = {};
    for (const [model, price] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof price !== 'object' || price === null) continue;
      const { input, output, cacheRead } = price as Record<string, unknown>;
      if (![input, output, cacheRead].every((value) => typeof value === 'number' && value >= 0))
        continue;
      table[model] = {
        input: input as number,
        output: output as number,
        cacheRead: cacheRead as number,
      };
    }
    return table;
  } catch {
    return {};
  }
}

/** 存价格表文本：有坏行就不写，免得半张表被当成完整配置。 */
export function savePricing(text: string): { table: PriceTable; errors: string[] } {
  const { table, errors } = parsePricing(text);
  if (errors.length === 0) {
    writeSetting(KEY, JSON.stringify(table));
    cached = null; // 立刻失效：刚存的价格表下一帧就要用上。
  }
  return { table, errors };
}

/**
 * 会话累计花费。两条口径：
 * 1. 用户手填了价格表 → 按他填的单价算（元 / 百万 token，精确到分）；
 * 2. 没填 → 用模型目录里的官方费率（models.dev 口径，美元）折算，标成估算。
 *
 * 两条都没有就不给数 —— 宁可显示「—」，也不拿一个猜出来的价格说「花了多少钱」。
 */
export interface SessionCost {
  /** 花费（元）。 */
  amount: number;
  /** true＝按模型目录的官方费率估算；false＝按用户手填的单价算。 */
  estimated: boolean;
}

/** 模型目录里的官方费率是美元计价，按这个汇率折成人民币显示；要精确价格就手填价格表。 */
const USD_TO_CNY = 7.2;

export function sessionCost(
  model: string | null,
  tokens: { input: number; output: number; cacheRead: number },
  table: PriceTable,
  autoCostUsd?: number,
): SessionCost | undefined {
  if (!model) return undefined;
  const price = table[model];
  if (price) {
    const cost =
      (tokens.input * price.input +
        tokens.output * price.output +
        tokens.cacheRead * price.cacheRead) /
      1_000_000;
    return { amount: Math.round(cost * 10_000) / 10_000, estimated: false };
  }
  if (autoCostUsd === undefined || autoCostUsd <= 0) return undefined;
  return { amount: Math.round(autoCostUsd * USD_TO_CNY * 10_000) / 10_000, estimated: true };
}
