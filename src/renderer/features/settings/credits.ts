import { t } from '../../app/i18n';
export type SocialLinkKind = 'email' | 'github' | 'website';

export interface SocialLink {
  kind: SocialLinkKind;
  url: string;
  label?: string;
}

export interface CreditPerson {
  name: string;
  links?: SocialLink[];
}

export interface CreditSection {
  /** 栏目标识（稳定键）：查找用它 —— 显示文字会随语言变，拿它当键英文界面就找不到这一栏。 */
  id: string;
  /** 栏目标题 */
  title: string;
  people: CreditPerson[];
}

// 开发者信息即联系方式，更新走 PR + 发版，用户端不可改。
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
export const creditSections = (): CreditSection[] => [
  {
    id: 'developer',
    title: t('auto.38084d30', '开发者'),
    people: [
      {
        name: 'tourisain',
        links: [{ kind: 'email', url: 'mailto:tourisain@163.com', label: 'tourisain@163.com' }],
      },
    ],
  },
];
