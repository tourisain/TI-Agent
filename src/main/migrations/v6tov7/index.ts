import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { MigrationContext } from '../types';

interface V6Provider {
  id: string;
  model?: unknown;
  modelConfigs?: Record<string, { effort?: unknown; effortLevels?: unknown }>;
  [key: string]: unknown;
}

/** 列在不在：ALTER TABLE ADD COLUMN 二次执行会报 duplicate column。 */
function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some((info) => info.name === column);
}

/**
 * 模型选择从全局改成按会话：sessions 加 provider_id/model/effort，旧会话回填 v6 使用中的提供商与模型；
 * llm-providers.bin 去掉 activeId 与提供商上的 model，提供商改为 enabled 开关（全部启用）。
 *
 * 幂等：加列前先查列在不在；会话回填只补还没选的会话。凭据文件的改写挪到事务提交之后
 * （见返回的回调），提交前崩了配置还是 v6 形态，重跑还能按 v6 配置回填会话。
 */
export function v6tov7(
  db: Database.Database,
  { userData, seal }: MigrationContext,
): void | (() => void) {
  for (const column of ['provider_id', 'model', 'effort'])
    if (!hasColumn(db, 'sessions', column))
      db.exec(`ALTER TABLE sessions ADD COLUMN ${column} TEXT`);
  const path = join(userData, 'llm-providers.bin');
  if (!existsSync(path)) return;
  let config: { providers?: V6Provider[]; activeId?: unknown };
  try {
    config = JSON.parse(seal.decrypt(readFileSync(path)));
  } catch {
    // 本机解不开的配置留给设置页重新配置；会话列保持 NULL，按「沿用最近会话」处理。
    return;
  }
  const providers = Array.isArray(config.providers) ? config.providers : [];
  // 会话回填：v6 的全局选择（activeId + model）落到每个会话上。
  // 只补还没选的会话，重跑不会盖掉用户后来在会话里改过的模型。
  const active = providers.find(({ id }) => id === config.activeId);
  if (active && typeof active.model === 'string') {
    const effort = active.modelConfigs?.[active.model]?.effort;
    db.prepare(
      'UPDATE sessions SET provider_id=?, model=?, effort=? WHERE provider_id IS NULL',
    ).run(active.id, active.model, typeof effort === 'string' ? effort : null);
  }
  // 配置改写：去掉全局选择与提供商上的 model，提供商改为 enabled 开关（全部启用）。
  // 已经是 v7 形态（没有 activeId、没有 model、每家都有 enabled）就不用再动。
  const alreadyV7 =
    !('activeId' in config) &&
    providers.every((provider) => !('model' in provider) && 'enabled' in provider);
  if (alreadyV7) return;
  const next = {
    providers: providers.map(({ model: _model, ...provider }) => ({ ...provider, enabled: true })),
  };
  // 加密在事务里做（失败即回滚），写盘留到事务提交之后。
  const payload = seal.encrypt(JSON.stringify(next));
  return () => {
    const temporary = `${path}.v7.tmp`;
    writeFileSync(temporary, payload);
    renameSync(temporary, path);
  };
}
