// 缓存命中率实测：用本机已保存的真实 API Key 连真实服务商，走生产同一条会话路径
// （同样的工具、同样的 skills、同样的系统提示词），连发几轮看 provider 报的
// cacheRead / cacheWrite，算出命中率、每轮耗时与实际花掉的输入 token。
//
// 用法：node scripts/run-ts-smoke.ts cache-probe
// 只读本机凭据，不打印密钥。
import { app } from 'electron';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLlmConfig, type StoredLlmProvider } from '../src/main/credentials';
import { openPiSession, type OpenSessionInput } from '../src/main/agent/pi';
import { agentEnvironment } from '../src/main/agent/environment';
import { closeDatabase } from '../src/main/database';

const timeout = setTimeout(() => app.exit(1), 300000);

// electron 直接跑脚本时 app.getName() 是 "electron"，userData 会指到 %APPDATA%\electron；
// 真实配置在 %APPDATA%\ti-agent，这里显式指回去，才能读到本机已保存的 API Key。
app.setPath('userData', join(app.getPath('appData'), 'ti-agent'));

app.whenReady().then(async () => {
  let exitCode = 1;
  try {
    const config = loadLlmConfig();
    const providers = config.providers.filter((provider) => provider.enabled && provider.apiKey);
    if (providers.length === 0) throw new Error('本机没有可用的模型服务配置');
    for (const provider of providers) {
      console.log(
        `\n=== 提供商 ${provider.name}（${provider.baseUrl}）模型 ${provider.models[0]} ===`,
      );
      const environment = agentEnvironment();
      // 第一段：用本仓库当项目（真实的大仓库），看仓库地图进没进提示词，以及缓存命中率。
      const first = await runRounds(
        provider,
        await environment.sessionOptions(null, repoRoot),
        4,
        '同一会话',
        repoRoot,
      );
      // 第二段：换项目目录 + 换动态节（模拟切到另一个项目开新会话）。
      // 静态前缀不变的话，缓存应当继续命中 —— 这正是把动态内容挪到最后一节的目的。
      const second = await runRounds(
        provider,
        await environment.sessionOptions(null, cwdOf('b')),
        2,
        '换项目后的新会话',
        cwdOf('b'),
      );
      console.log(
        `\n结论：同会话 ${first.hitRate}，换项目新会话 ${second.hitRate}` +
          `（静态前缀 ${first.prefixTokens} token 会话间复用）`,
      );
      await checkIdentity(provider, await environment.sessionOptions(null, cwdOf('c')));
      await checkIndex();
    }
    exitCode = 0;
  } catch (error) {
    console.error(error);
  } finally {
    clearTimeout(timeout);
    closeDatabase();
    app.exit(exitCode);
  }
});

/**
 * 身份自检：问模型「你是什么」，看它自称 TI Agent 还是 Pi。
 * Pi 内核的开场白写死了 pi，这个回答直接反映提示词里的身份句有没有生效。
 */
async function checkIdentity(
  provider: StoredLlmProvider,
  options: Omit<OpenSessionInput, 'cwd' | 'file' | 'selection'>,
): Promise<void> {
  const cwd = mkdtempSync(join(tmpdir(), 'ti-cache-id-'));
  const session = await openPiSession({
    cwd,
    selection: { provider, model: provider.models[0]!, effort: null },
    ...options,
  });
  await session.prompt('你是什么？');
  const reply = session.messages.filter((message) => message.role === 'assistant').at(-1);
  const text =
    reply?.content?.map((block) => (block.type === 'text' ? block.text : '')).join('') ?? '';
  console.log(`\n[身份自检] 模型回答：${text.trim()}`);
  console.log(`[身份自检] 自称 TI Agent：${/TI Agent/i.test(text)}`);
  await session.abort().catch(() => {});
}

function cwdOf(tag: string): string {
  return mkdtempSync(join(tmpdir(), `ti-cache-${tag}-`));
}

/** 本仓库根目录：拿它当真实项目，验证仓库地图。 */
const repoRoot = process.cwd();

/** 索引自检：冷建与热建耗时、覆盖的文件数，以及一个符号的跨文件命中。 */
async function checkIndex(): Promise<void> {
  const { repoIndex, searchIndex, indexSize } = await import('../src/main/agent/repo-index');
  const cold = Date.now();
  const index = await repoIndex(repoRoot);
  const coldMs = Date.now() - cold;
  const warm = Date.now();
  await repoIndex(repoRoot);
  const warmMs = Date.now() - warm;
  const hits = searchIndex(index, 'openPiSession');
  console.log(`\n[索引] 冷建 ${coldMs}ms，热建 ${warmMs}ms，覆盖 ${indexSize(index)} 个源文件`);
  console.log(
    `[索引] openPiSession 命中 ${hits.length} 处：${hits
      .slice(0, 6)
      .map((hit) => `${hit.kind} ${hit.file}`)
      .join('、')}`,
  );
}

interface RoundResult {
  hitRate: string;
  prefixTokens: number;
}

/** 连发 rounds 轮，返回命中率与静态前缀的 token 数。 */
async function runRounds(
  provider: StoredLlmProvider,
  options: Omit<OpenSessionInput, 'cwd' | 'file' | 'selection'>,
  rounds: number,
  label = '同一会话',
  cwd = mkdtempSync(join(tmpdir(), 'ti-cache-run-')),
): Promise<RoundResult> {
  const session = await openPiSession({
    cwd,
    selection: { provider, model: provider.models[0]!, effort: null },
    ...options,
  });
  let prefixTokens = 0;
  let sections: Record<string, string> = {};
  const hits: number[] = [];
  for (const round of range(rounds)) {
    const started = Date.now();
    await session.prompt(`用一句话回答：第 ${round + 1} 次调用。`);
    const seconds = (Date.now() - started) / 1000;
    const system = session.messages.find((message) => message.role === 'system') as
      { sections?: Record<string, string> } | undefined;
    Object.assign(sections, system?.sections ?? {});
    const names = Object.keys(sections);
    const dynamicIndex = names.indexOf('session_context');
    const staticBytes = names
      .slice(0, dynamicIndex < 0 ? names.length : dynamicIndex)
      .reduce((sum, name) => sum + (sections[name]?.length ?? 0), 0);
    prefixTokens = staticBytes;
    const usage = session.messages.filter((message) => message.role === 'assistant').at(-1)?.usage;
    if (!usage) throw new Error('没有拿到用量');
    const last = session.messages.filter((message) => message.role === 'assistant').at(-1) as
      { stopReason?: string; errorMessage?: string } | undefined;
    if (last?.stopReason === 'error')
      console.log(`[第 ${round + 1} 轮出错] ${last.errorMessage ?? ''}`);
    const total = usage.input + usage.cacheRead + usage.cacheWrite;
    const rate = total ? (usage.cacheRead / total) * 100 : 0;
    if (round > 0) hits.push(rate);
    console.log(
      `[${label}] 第 ${round + 1} 轮：${seconds.toFixed(1)}s  ` +
        `输入 ${usage.input}  缓存读 ${usage.cacheRead}  缓存写 ${usage.cacheWrite}  ` +
        `输出 ${usage.output}  命中率 ${rate.toFixed(1)}%`,
    );
  }
  console.log(
    `[${label}] 分节：` +
      Object.entries(sections)
        .map(([name, value]) => `${name} ${value.length}B`)
        .join(' / '),
  );
  // 动态节的最后一段是仓库地图（自动读仓库文件的结果），打印开头几行看它真的进来了。
  const context = sections.session_context ?? '';
  const mapAt = context.indexOf('项目文件概览');
  console.log(
    mapAt >= 0
      ? `[${label}] 仓库地图：\n${context.slice(mapAt, mapAt + 400)}`
      : `[${label}] 仓库地图：未出现`,
  );
  await session.abort().catch(() => {});
  const hitRate = hits.length
    ? `${(hits.reduce((sum, value) => sum + value, 0) / hits.length).toFixed(1)}%`
    : 'n/a';
  return { hitRate, prefixTokens: Math.round(prefixTokens / 4) };
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}
