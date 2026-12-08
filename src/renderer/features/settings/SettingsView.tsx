import { useEffect, useState } from 'react';
import { AboutSection } from './sections/AboutSection';
import { AppearanceSection } from './sections/AppearanceSection';
import { ArchivedSection } from './sections/ArchivedSection';
import { CapabilitiesSection } from './sections/CapabilitiesSection';
import { DevicesSection } from './sections/DevicesSection';
import { CommandsSection } from './sections/CommandsSection';
import { GeneralSection } from './sections/GeneralSection';
import { LlmSection } from './sections/LlmSection';
import { McpSection } from './sections/McpSection';
import { PackagesSection } from './sections/PackagesSection';
import { PrivacySection } from './sections/PrivacySection';
import { RemoteSection } from './sections/RemoteSection';
import { ShortcutsSection } from './sections/ShortcutsSection';
import { SkillsSection } from './sections/SkillsSection';
import { TermsSection } from './sections/TermsSection';
import { WorkspaceSection } from './sections/WorkspaceSection';
import { SettingsNav, type SettingsSectionId } from './SettingsNav';
import type { FontId, ThemePreference, ZoomPreference } from '../../../shared/api';

type SettingsViewProps = {
  codeFont: FontId;
  fontSize: number;
  onCodeFontChange: (font: FontId) => Promise<void>;
  onFontSizeChange: (size: number) => Promise<void>;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  onUiFontChange: (font: FontId) => Promise<void>;
  onZoomChange: (zoom: ZoomPreference) => Promise<void>;
  /** 全局搜索选中设置入口时的定位请求;对象每次新建,已在设置页也会触发切换。 */
  sectionRequest?: { section: SettingsSectionId };
  theme: ThemePreference;
  uiFont: FontId;
  zoom: ZoomPreference;
};

export function SettingsView({
  codeFont,
  fontSize,
  onCodeFontChange,
  onFontSizeChange,
  onThemeChange,
  onUiFontChange,
  onZoomChange,
  sectionRequest,
  theme,
  uiFont,
  zoom,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSectionId>('general');

  useEffect(() => {
    if (sectionRequest) setSection(sectionRequest.section);
  }, [sectionRequest]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface md:flex-row">
      <SettingsNav onSectionChange={setSection} value={section} />
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]">
        {/* 内容宽度 912px = 原 760px 增大 20%（用户裁决，2026-10-06）。 */}
        <div className="mx-auto w-full max-w-[57rem] px-4 pb-8 pt-5 md:px-10 md:pt-8">
          {section === 'general' && <GeneralSection />}
          {section === 'appearance' && (
            <AppearanceSection
              codeFont={codeFont}
              fontSize={fontSize}
              onCodeFontChange={onCodeFontChange}
              onFontSizeChange={onFontSizeChange}
              onThemeChange={onThemeChange}
              onUiFontChange={onUiFontChange}
              onZoomChange={onZoomChange}
              theme={theme}
              uiFont={uiFont}
              zoom={zoom}
            />
          )}
          {section === 'shortcuts' && <ShortcutsSection />}
          {section === 'workspace' && <WorkspaceSection />}
          {section === 'archived' && <ArchivedSection />}
          {section === 'providers' && <LlmSection />}
          {section === 'remotes' && <RemoteSection />}
          {section === 'capabilities' && <CapabilitiesSection />}
          {section === 'devices' && <DevicesSection />}
          {section === 'commands' && <CommandsSection />}
          {section === 'skills' && <SkillsSection />}
          {section === 'mcp' && <McpSection />}
          {section === 'packages' && <PackagesSection />}
          {section === 'about' && <AboutSection />}
          {section === 'privacy' && <PrivacySection />}
          {section === 'terms' && <TermsSection />}
        </div>
      </div>
    </div>
  );
}
