/**
 * 任务状态条：一条置顶窄条，显示 Agent 在干什么。
 *
 * 不用 React：就一个状态点、一行字、一个关闭钮，DOM 直接写更省。
 * 文案由主进程给（状态说法与细节都是主进程算好的），这里不翻语言包。
 */
import './styles/globals.css';

interface TaskStripState {
  state: string;
  label: string;
  detail: string;
  reply: string;
}

interface TaskStripBridge {
  close: () => void;
  focus: () => Promise<boolean>;
  onState: (listener: (state: TaskStripState) => void) => () => void;
}

declare global {
  interface Window {
    tiTaskStrip: TaskStripBridge;
  }
}

const bridge = window.tiTaskStrip;

const dot = document.getElementById('dot') as HTMLSpanElement;
const label = document.getElementById('label') as HTMLElement;
const detail = document.getElementById('detail') as HTMLParagraphElement;
const reply = document.getElementById('reply') as HTMLParagraphElement;

document.getElementById('close')?.addEventListener('click', (event) => {
  event.stopPropagation();
  bridge.close();
});
// 点条本身：把主窗口叫到前面（别让人自己找）。
document.getElementById('bar')?.addEventListener('click', () => void bridge.focus());

/** 每种状态一个颜色点：一眼分出在跑、在等人、成了、挂了、卡住了。 */
const DOT_CLASS: Record<string, string> = {
  running: 'bg-accent',
  'awaiting-approval': 'bg-warning',
  done: 'bg-success',
  failed: 'bg-destructive',
  stale: 'bg-warning',
};

bridge.onState((state) => {
  label.textContent = state.label;
  detail.textContent = state.detail;
  // 画中画那一段：没有回复就整块不占位。
  reply.textContent = state.reply;
  reply.hidden = !state.reply;
  dot.className = `size-2.5 shrink-0 rounded-full ${DOT_CLASS[state.state] ?? 'bg-muted-foreground'}`;
});
