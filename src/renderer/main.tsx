import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './app/App';
import './styles/globals.css';
import { t } from './app/i18n';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* 根部兜底：AppShell/侧栏抛错时降级为可重试的错误页，而非整树卸载成白屏。 */}
    <ErrorBoundary title={t('auto.9c87507a', '应用遇到错误')}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
