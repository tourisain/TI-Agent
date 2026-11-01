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
  /** 栏目标题，全表唯一，兼作列表 key */
  title: string;
  people: CreditPerson[];
}

// 开发者信息即联系方式，更新走 PR + 发版，用户端不可改。
export const creditSections: CreditSection[] = [
  {
    title: '开发者',
    people: [
      {
        name: 'tourisain',
        links: [{ kind: 'email', url: 'mailto:tourisain@163.com', label: 'tourisain@163.com' }],
      },
    ],
  },
];
