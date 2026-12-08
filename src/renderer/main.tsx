import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './app/App';
import './styles/globals.css';
import { startOpenDraftBridge } from './content/chat/open-draft';
import { useI18n } from './app/i18n';

/**
 * 根部兜底：AppShell/侧栏抛错时降级为可重试的错误页，而非整树卸载成白屏。
 *
 * 放在组件里而不是模块顶层：顶层 JSX 在导入时求值，标题会被定在启动那一刻的语言上。
 */
function Root() {
  const { t } = useI18n();
  return (
    <StrictMode>
      <ErrorBoundary title={t('auto.9c87507a', '应用遇到错误')}>
        <App />
      </ErrorBoundary>
    </StrictMode>
  );
}

// 系统「打开方式」是全局通道：挂一次，别跟着组件生命周期。
startOpenDraftBridge();

createRoot(document.getElementById('root')!).render(<Root />);
