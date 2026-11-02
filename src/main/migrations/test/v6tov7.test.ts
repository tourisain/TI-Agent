import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { v6tov7 } from '../v6tov7';

// 明文「加密」：只验证迁移读写的内容，不依赖系统钥匙串。
const seal = {
  encrypt: (text: string) => Buffer.from(text),
  decrypt: (data: Buffer) => data.toString(),
};

let userData: string;
const configPath = () => join(userData, 'llm-providers.bin');

const v6Config = {
  activeId: 'p2',
  providers: [
    { id: 'p1', name: 'A', baseUrl: 'https://a', apiKey: 'ka', models: ['a1'], model: 'a1' },
    {
      id: 'p2',
      name: 'B',
      baseUrl: 'https://b',
      apiKey: 'kb',
      models: ['b1', 'b2'],
      model: 'b2',
      modelConfigs: { b2: { effortLevels: ['low', 'high'], effort: 'high' } },
      presetId: null,
    },
  ],
};

const backfilled = { provider_id: 'p2', model: 'b2', effort: 'high' };

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'tiAgent-migrate-v6-'));
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

/** 直接跑一步迁移：返回的动作是「事务提交后」才做的，这里手动补上。 */
function migrate(db: Database.Database): void {
  const afterCommit = v6tov7(db, { userData, seal });
  if (typeof afterCommit === 'function') afterCommit();
}

it('v6→v7 直接调用可重复执行（幂等）', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, file TEXT NOT NULL)`);
  db.prepare("INSERT INTO sessions (id, file) VALUES ('s1', '')").run();
  db.prepare("INSERT INTO sessions (id, file) VALUES ('s2', '')").run();
  writeFileSync(configPath(), seal.encrypt(JSON.stringify(v6Config)));

  // 第一次：加列、回填会话、把配置改成 v7 形态。
  migrate(db);
  expect(
    db.prepare('SELECT provider_id, model, effort FROM sessions WHERE id=?').get('s1'),
  ).toEqual(backfilled);
  const config = JSON.parse(readFileSync(configPath(), 'utf8'));
  expect(config).not.toHaveProperty('activeId');
  expect(
    config.providers.map((provider: Record<string, unknown>) => [
      provider.id,
      provider.enabled,
      'model' in provider,
    ]),
  ).toEqual([
    ['p1', true, false],
    ['p2', true, false],
  ]);

  // 第二次：列已在、配置已是 v7 形态，不报错也不动数据。
  migrate(db);
  expect(
    db.prepare('SELECT provider_id, model, effort FROM sessions WHERE id=?').get('s1'),
  ).toEqual(backfilled);
  expect(JSON.parse(readFileSync(configPath(), 'utf8'))).toEqual(config);

  // 提交前就退出、配置还是 v6 形态时重跑：列不重复加，没选过模型的会话照旧回填，
  // 用户改过的会话不被盖掉，配置补改成 v7 形态。
  writeFileSync(configPath(), seal.encrypt(JSON.stringify(v6Config)));
  db.prepare("UPDATE sessions SET provider_id='p1', model='a1' WHERE id='s1'").run();
  db.prepare('UPDATE sessions SET provider_id=NULL, model=NULL, effort=NULL WHERE id=?').run('s2');
  migrate(db);
  expect(
    db.prepare('SELECT provider_id, model, effort FROM sessions WHERE id=?').get('s2'),
  ).toEqual(backfilled);
  expect(db.prepare('SELECT provider_id, model FROM sessions WHERE id=?').get('s1')).toEqual({
    provider_id: 'p1',
    model: 'a1',
  });
  expect(JSON.parse(readFileSync(configPath(), 'utf8'))).toEqual(config);
  db.close();
});
