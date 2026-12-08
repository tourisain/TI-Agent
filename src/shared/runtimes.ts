// 本地开发运行时的检测结果（设置 › 工作区 展示）：只报事实，不改任何环境。

export type RuntimeId = 'python' | 'node' | 'java' | 'go';

export interface RuntimeStatus {
  id: RuntimeId;
  name: string;
  found: boolean;
  /** 版本号（如 3.12.1）；没装时为 null。 */
  version: string | null;
  /** 没装或跑不起来时给一句下一步怎么办。 */
  hint: string | null;
}

/** env:* IPC 面。 */
export interface RuntimeApi {
  /** 探测本机的 Python / Node.js / Java / Go；每次调用都重新跑一遍命令。 */
  probe(): Promise<RuntimeStatus[]>;
}
