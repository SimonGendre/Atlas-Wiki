import React from 'react';
import {
  Archive,
  Globe2,
  LogOut,
  Moon,
  Palette,
  Plus,
  Shield,
  Sun,
  User,
} from 'lucide-react';
import type {
  AppSettings,
  AppearanceSettings,
  EntrySummary,
  SettingsTab,
  ThemeMode,
  World,
} from '../types';
import { TAB_HEADER_META } from './settings/constants';
import { WorldSettingsTab } from './settings/WorldSettingsTab';
import { AppearanceSettingsTab } from './settings/AppearanceSettingsTab';
import { BackupsSettingsTab } from './settings/BackupsSettingsTab';
import { SecuritySettingsTab } from './settings/SecuritySettingsTab';
import { ProfileSettingsTab } from './settings/ProfileSettingsTab';

const SETTINGS_TABS = [
  { id: 'world', label: 'World', icon: Globe2 },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'backups', label: 'Backups', icon: Archive },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'profile', label: 'Profile', icon: User },
] as const;

interface SettingsViewProps {
  tab: SettingsTab;
  settings: AppSettings;
  worlds: World[];
  activeWorld: World | null;
  entries: EntrySummary[];
  journalsCount: number;
  isCompact: boolean;
  themeMode: ThemeMode;
  authDisabled: boolean;
  onSelectTab: (tab: SettingsTab) => void;
  onToggleTheme: () => void;
  onLogout: () => void;
  onOpenCreateWorld: () => void;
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
  isCompact,
  themeMode,
  authDisabled,
  onSelectTab,
  onToggleTheme,
  onLogout,
  onOpenCreateWorld,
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
      {isCompact && (
        <div className="settings-mobile-nav-wrap">
          <div className="settings-mobile-nav" role="tablist" aria-label="Settings sections">
            {SETTINGS_TABS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  className={`settings-mobile-pill ${tab === item.id ? 'active' : ''}`}
                  onClick={() => onSelectTab(item.id)}
                >
                  <Icon size={14} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <div className="settings-mobile-quick">
            <button type="button" className="btn btn-sm" onClick={onOpenCreateWorld}>
              <Plus size={13} /> New World
            </button>
            <button type="button" className="btn btn-sm" onClick={onToggleTheme}>
              {themeMode === 'light' ? <Moon size={13} /> : <Sun size={13} />}
              {themeMode === 'light' ? 'Dark' : 'Light'}
            </button>
            {!authDisabled && (
              <button type="button" className="btn btn-sm btn-danger" onClick={onLogout}>
                <LogOut size={13} /> Sign Out
              </button>
            )}
          </div>
        </div>
      )}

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
