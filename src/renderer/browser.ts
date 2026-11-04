/**
 * 内置浏览器窗口的地址栏。
 *
 * 页面本身在另一个 WebContentsView 里（原生子视图，盖在这层之上），
 * 这里只管上面那条 44px 的栏。
 */
import './styles/globals.css';

interface BrowserBridge {
  back: () => void;
  forward: () => void;
  navigate: (url: string) => void;
  onState: (
    listener: (state: { url: string; title: string; canGoBack: boolean }) => void,
  ) => () => void;
  openExternal: () => void;
  reload: () => void;
}

declare global {
  interface Window {
    tiBrowser: BrowserBridge;
  }
}

const bridge = window.tiBrowser;
const urlInput = document.getElementById('url') as HTMLInputElement;
const backButton = document.getElementById('back') as HTMLButtonElement;
const forwardButton = document.getElementById('forward') as HTMLButtonElement;

backButton.addEventListener('click', () => bridge.back());
forwardButton.addEventListener('click', () => bridge.forward());
document.getElementById('reload')?.addEventListener('click', () => bridge.reload());
document.getElementById('external')?.addEventListener('click', () => bridge.openExternal());

urlInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  const value = urlInput.value.trim();
  if (!value) return;
  bridge.navigate(/^https?:\/\//i.test(value) ? value : `https://${value}`);
});

bridge.onState((state) => {
  // 光标不在地址栏里时才改写它：用户正在输入别把字冲掉。
  if (document.activeElement !== urlInput) urlInput.value = state.url;
  document.title = state.title ? `${state.title} — TI Agent` : 'TI Agent';
  backButton.disabled = !state.canGoBack;
});
