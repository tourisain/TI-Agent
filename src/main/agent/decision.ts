/**
 * 判断点：用一次「只出一个标签」的请求换各候选的概率。
 *
 * 做法与 llm2jev 一样：把候选编成 A/B/C…，让小模型只回一个字母，再从 logprobs 里
 * 取每个字母的概率 —— 不解析自由文本，也不指望模型自己编概率。
 *
 * 用途只有两个：先试哪个端点、要不要再来一轮。**绝不参与放行判断** ——
 * 能不能写、能不能越界是确定性规则的活，不交给概率模型。
 *
 * 判断本身必须快：慢于两秒就不判断（省时间的事不能被判断拖慢），判断不了就照旧行事。
 */
import {
  decisionEnabled,
  savedDecisionApiKey,
  savedDecisionEndpoint,
  savedDecisionModelId,
} from '../settings/prefs';
import { isLoopbackUrl } from '../../shared/llm';
import { offlineMode } from './offline';
/** 判断的超时：判断慢于这个就不值得（省时间的事不能被判断拖慢）。 */
const DEFAULT_TIMEOUT_MS = 2000;
/** 判定门槛：宁可多试一次，也不要冤枉一个好端点。 */
export const DECISION_THRESHOLD = 0.8;
/** 候选最多几个：字母表与 top_logprobs 都以五个为限。 */
const MAX_OPTIONS = 5;
const LETTERS = 'ABCDE';

export interface Decision {
  /** 选中的候选。 */
  choice: string;
  /** 选中项的概率。 */
  probability: number;
  /** 每个候选的概率（与传入顺序一致）。 */
  probabilities: number[];
}

/** 判断模型的配置；没配就没有判断点。 */
export function decisionEndpoint(): { baseUrl: string; model: string; apiKey: string } | null {
  // 用户关掉就彻底不判断：连地址都不看，更不会把会话状态发出去。
  if (!decisionEnabled()) return null;
  const baseUrl = savedDecisionEndpoint().trim();
  const model = savedDecisionModelId().trim();
  if (!baseUrl || !model) return null;
  let apiKey = '';
  try {
    apiKey = savedDecisionApiKey();
  } catch {
    // 读不到密钥就当没有：判断不了而已，不该把主流程带崩。
    apiKey = '';
  }
  return { baseUrl, model, apiKey };
}

/**
 * 问一次：这些候选里哪个更可能，概率各多少。
 *
 * 判断不了（没配、端点不支持 logprobs、超时、报错）一律返回 null ——
 * 调用方必须把 null 当成「没有判断」，照原来的路子走。
 */
export async function decide(input: {
  question: string;
  options: string[];
  state: string;
  timeoutMs?: number;
}): Promise<Decision | null> {
  // 配置读不到（数据库不可用等）也不该影响主流程：判断不了就当没有判断。
  let endpoint: { baseUrl: string; model: string; apiKey: string } | null = null;
  try {
    endpoint = decisionEndpoint();
  } catch {
    return null;
  }
  if (!endpoint) return null;
  // 离线模式下不找云端判断服务：判断不了就照旧，别把会话状态发出去。
  if (offlineMode() && !isLoopbackUrl(endpoint.baseUrl)) return null;
  if (input.options.length < 2 || input.options.length > MAX_OPTIONS) return null;
  const prompt = [
    '你是一个判断器：只回答一个字母，不要解释。',
    `问题：${input.question}`,
    '候选：',
    ...input.options.map((option, index) => `${LETTERS[index]}. ${option}`),
    '证据：',
    input.state.slice(0, 4000),
  ].join('\n');
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // 云端判断服务要带密钥；本机服务一般不要。
    if (endpoint.apiKey) headers.authorization = `Bearer ${endpoint.apiKey}`;
    const response = await fetch(`${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: endpoint.model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 1,
        temperature: 0,
        logprobs: true,
        top_logprobs: MAX_OPTIONS,
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      choices?: {
        message?: { content?: string };
        logprobs?: { content?: { top_logprobs?: { token: string; logprob: number }[] }[] };
      }[];
    };
    const choice = body.choices?.[0];
    const top = choice?.logprobs?.content?.[0]?.top_logprobs;
    if (!top?.length) return null;
    // 每个字母的概率：缺失的算 0，再按总和归一。
    const raw = input.options.map((_, index) => {
      const letter = LETTERS[index]!;
      const hit = top.find((item) => item.token.trim().toUpperCase() === letter);
      return hit ? Math.exp(hit.logprob) : 0;
    });
    const total = raw.reduce((sum, value) => sum + value, 0);
    if (total <= 0) return null;
    const probabilities = raw.map((value) => value / total);
    // 模型自己说的字母优先；它没说（解析不出）才按概率最高的那项。
    // 取独立字母而不是第一个字符：「Answer: B」的第一个字符是 A，照抄会选反。
    // shortcut: 模型要是回一整句散文（冠词 a 之类），仍可能读错 —— 概率门槛会挡住大部分。
    const said = /(?:^|[^A-Z])([A-E])(?![A-Z])/.exec(
      (choice?.message?.content ?? '').toUpperCase(),
    );
    const saidIndex = said ? LETTERS.indexOf(said[1]!) : -1;
    let best = saidIndex;
    if (best < 0) {
      best = 0;
      for (let index = 1; index < probabilities.length; index += 1)
        if (probabilities[index]! > probabilities[best]!) best = index;
    }
    return { choice: input.options[best]!, probability: probabilities[best]!, probabilities };
  } catch {
    // 判断不了就是判断不了：返回 null，调用方照旧。
    return null;
  }
}
