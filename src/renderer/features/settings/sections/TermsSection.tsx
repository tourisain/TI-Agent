import terms from '../../../../../docs/terms.md?raw';
import { LegalDocument } from './legal-doc';
import { t } from '../../../app/i18n';

/**
 * 正文即 docs/terms.md（?raw 内联），官网发布同一份文本，改条款只改该文件。
 * 开头引用块是「安装或使用即接受」的声明，由 legal-doc 渲染成卡片。
 */
export function TermsSection() {
  return (
    <LegalDocument markdown={terms} settingId="terms" title={t('auto.c3bc331f', '使用条款')} />
  );
}
