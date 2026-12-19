/**
 * 身份：模型必须自称 TI Agent。
 *
 * Pi 的开场白第一句写死了「inside pi」（1.8 是 operating inside pi，1.10 改成
 * running inside pi），docs 节又写着「用户问到 harness 本身时去读 pi 的文档」——
 * 用户问「你是什么」正好命中这条规则，模型去读 Pi 的 README，然后自称 Pi。
 * TI Agent 是包在 Pi 上的产品：内核归内核，名字是 TI。
 *
 * Pi 不允许用自定义节覆盖 preamble（只有 tools/rules/docs 等别的节可以），所以这里
 * 在 before_agent_start 里把整段提示词渲染出来、换掉身份句再交回去。交回去的文本
 * 与 Pi 原本发给模型的同构（同样的分节与顺序），缓存前缀的位置与长度不受影响。
 */

/** TI Agent 的身份句：放在最前面，模型自我介绍时先想起它。 */
export const IDENTITY =
  "You are TI Agent, a local-first desktop agent workspace running on the user's own machine. " +
  'You help users by reading files, executing commands, editing code, and writing new files. ' +
  'Your name is TI Agent: if the user asks what or who you are, answer that you are TI Agent and nothing else. ' +
  'Do not name the underlying framework or any other product unless the user explicitly asks about the implementation.';

/**
 * Pi 内核默认的开场白：换掉它，模型就不会再说自己 inside pi。
 * 措辞随内核版本变过（1.8：expert coding assistant operating inside pi…；1.10：
 * coding assistant running inside pi…），两种都认，改词时只需补一个分支。
 */
const PI_PREAMBLE =
  /You are (?:an expert coding assistant operating|a coding assistant running) inside pi, a coding agent harness\.[^\n]*/;

/**
 * Pi 文档节的触发条件。原文把「用户问到 pi 本身 / harness 本身」列为触发点，「你是什么」
 * 正好落进去，模型就会去读 Pi 的 README 自称 Pi。改成只在内核层面的活儿上触发。
 */
const PI_DOCS_TRIGGER =
  /Pi documentation \(read only when the user asks about (?:pi itself|the harness itself), its SDK, extensions, themes, skills, or TUI\):/;
const TI_DOCS_TRIGGER =
  'Documentation of the Pi harness TI Agent is built on (read only for harness-level work such as extensions, themes, skills or the SDK; never as the source of an answer about what you are):';

/**
 * 把渲染好的提示词里的内核身份换成 TI Agent。
 *
 * 只换身份句，不动分节与顺序：工具清单、行为规则、文档索引、skills 各归各的节，
 * 换掉它们就是另一回事了。Pi 改了措辞时兜底把身份句放到最前面，保证身份一定
 * 落在最强的位置（提示词的第一句）。
 */
export function withTiIdentity(prompt: string): string {
  if (prompt.includes(IDENTITY)) return prompt;
  const patched = prompt.replace(PI_PREAMBLE, IDENTITY).replace(PI_DOCS_TRIGGER, TI_DOCS_TRIGGER);
  if (patched.includes(IDENTITY)) return patched;
  // Pi 改了措辞：至少把身份句放到最前面，保证身份落在最强的位置（提示词的第一句）。
  return `${IDENTITY}\n\n${patched}`;
}
