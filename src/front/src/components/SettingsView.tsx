import React from 'react';
import type { AppSettings, AppearanceSettings, EntrySummary, SettingsTab, World } from '../types';
import { TAB_HEADER_META } from './settings/constants';
import { WorldSettingsTab } from './settings/WorldSettingsTab';
import { AppearanceSettingsTab } from './settings/AppearanceSettingsTab';
import { BackupsSettingsTab } from './settings/BackupsSettingsTab';
import { SecuritySettingsTab } from './settings/SecuritySettingsTab';
import { ProfileSettingsTab } from './settings/ProfileSettingsTab';

interface SettingsViewProps {
  tab: SettingsTab;
  settings: AppSettings;
  worlds: World[];
  activeWorld: World | null;
  entries: EntrySummary[];
  journalsCount: number;
  onWorldUpdated: () => void;
  onWorldDeleted: (deletedWorldId: string) => Promise<void>;
  onWorldImported: (world: World) => Promise<void>;
  onSwitchWorld: (worldId: string) => void;
  onPreviewAppearance: (next: AppearanceSettings) => void;
  onSettingsSaved: (next: AppSettings) => void;
  onLoggedOut: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  tab,
  settings,
  worlds,
  activeWorld,
  entries,
  journalsCount,
  onWorldUpdated,
  onWorldDeleted,
  onWorldImported,
  onSwitchWorld,
  onPreviewAppearance,
  onSettingsSaved,
  onLoggedOut,
}) => {
  const headerMeta = TAB_HEADER_META[tab] || TAB_HEADER_META.appearance;

  return (
    <div className="settings-container">
      <div className="settings-header">
        <div>
          <h1 className="settings-title">{headerMeta.title}</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            {headerMeta.subtitle}
          </p>
        </div>
      </div>

      {tab === 'world' && (
        <WorldSettingsTab
          activeWorld={activeWorld}
          entries={entries}
          journalsCount={journalsCount}
          onWorldUpdated={onWorldUpdated}
          onWorldDeleted={onWorldDeleted}
        />
      )}

      {tab === 'appearance' && (
        <AppearanceSettingsTab
          appearance={settings.appearance}
          onPreviewAppearance={onPreviewAppearance}
          onSettingsSaved={onSettingsSaved}
        />
      )}

      {tab === 'backups' && (
        <BackupsSettingsTab
          worlds={worlds}
          onWorldImported={onWorldImported}
          onSwitchWorld={onSwitchWorld}
        />
      )}

      {tab === 'security' && (
        <SecuritySettingsTab
          settings={settings}
          onSettingsSaved={onSettingsSaved}
          onLoggedOut={onLoggedOut}
        />
      )}

      {tab === 'profile' && (
        <ProfileSettingsTab profile={settings.profile} onSettingsSaved={onSettingsSaved} />
      )}
    </div>
  );
};
