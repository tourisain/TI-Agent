import { useState } from 'react';
import { SkillsTab } from './plugins/SkillsTab';
import { RemoteSkillsPanel } from './RemoteSkillsPanel';

/** 设置 › Skills：远程技能库（拉取/安装）+ ~/.ti-agent/skills 的发现与启停。 */
export function SkillsSection() {
  // 装完远程技能后换 key 重挂列表：SkillsTab 自己拉一次清单，不必给它加刷新协议。
  const [generation, setGeneration] = useState(0);
  return (
    <>
      <RemoteSkillsPanel onInstalled={() => setGeneration((value) => value + 1)} />
      <SkillsTab key={generation} />
    </>
  );
}
