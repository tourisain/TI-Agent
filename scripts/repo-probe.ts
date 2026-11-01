// 仓库加载真机压测：在临时目录造一个大仓库，测清单、索引与目录快照各花多久。
//
// 关注三件事：
// 1. 清单不再静默变空（大仓库也要列得出来）。
// 2. 索引有并发与时间预算，冷建不能把开会话拖死。
// 3. 目录快照是增量的：文件没变的那一轮不该重读重算哈希。
//
// 用法：node scripts/run-ts-smoke.ts repo-probe [文件数]
// 纯 node 跑（electron 由 node-probe-loader.cjs 换成最小桩），不依赖图形环境。
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureDirectory, projectFileList } from '../src/main/agent/changes';
import { repoIndex } from '../src/main/agent/repo-index';
import { projectOverview } from '../src/main/agent/project-overview';

const probeArgs: string[] = JSON.parse(process.env.TI_PROBE_ARGS ?? '[]');
const fileCount = Number(probeArgs[0] ?? 3000);
const dataDir = process.env.TI_PROBE_USERDATA ?? mkdtempSync(join(tmpdir(), 'ti-repo-probe-'));
// 日志另写一份文件：输出被缓冲时，卡住也能看到停在哪一步。
const logFile = join(dataDir, 'probe.log');
const log = (line: string) => {
  console.log(line);
  try {
    appendFileSync(logFile, `${line}\n`, 'utf8');
  } catch {
    // 日志写不进去不影响测量。
  }
};

async function main(): Promise<void> {
  const cwd = mkdtempSync(join(tmpdir(), 'ti-repo-probe-cwd-'));
  // 造一个大仓库：多目录、多文件，模拟真实项目的分布。
  const started = Date.now();
  for (let index = 0; index < fileCount; index += 1) {
    const folder = join(cwd, `src${Math.floor(index / 50)}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, `mod${index}.ts`),
      `export function handler${index}() {\n  return ${index};\n}\n`,
    );
  }
  log(`[探针] 造了 ${fileCount} 个文件，用时 ${Date.now() - started} ms`);

  const listStarted = Date.now();
  const list = await projectFileList(cwd);
  log(
    `[探针] 文件清单：${list.paths.length} 个，用时 ${Date.now() - listStarted} ms` +
      `（完整：${list.complete}${list.reason ? `，${list.reason}` : ''}）`,
  );

  const coldStarted = Date.now();
  const cold = await repoIndex(cwd, list.paths);
  log(
    `[探针] 索引冷建：${Object.keys(cold.files).length} 个文件，用时 ${Date.now() - coldStarted} ms` +
      `${cold.warning ? `（${cold.warning}）` : ''}`,
  );

  const warmStarted = Date.now();
  await repoIndex(cwd, list.paths);
  log(`[探针] 索引热建：用时 ${Date.now() - warmStarted} ms`);

  const overviewStarted = Date.now();
  const overview = await projectOverview(cwd);
  log(`[探针] 仓库地图：${overview.length} 字符，用时 ${Date.now() - overviewStarted} ms`);

  const firstStarted = Date.now();
  await captureDirectory(cwd);
  log(`[探针] 目录快照首轮：用时 ${Date.now() - firstStarted} ms`);

  const secondStarted = Date.now();
  await captureDirectory(cwd);
  log(`[探针] 目录快照次轮（增量）：用时 ${Date.now() - secondStarted} ms`);

  // 临时目录不删：Windows 上递归删一万个文件要几十秒，会把测量结果搅乱。
  log(`[探针] 临时仓库留在：${cwd}`);
}

void main().then(
  () => process.exit(0),
  (error) => {
    log(`[探针] 出错：${error instanceof Error ? error.stack : String(error)}`);
    process.exit(1);
  },
);
