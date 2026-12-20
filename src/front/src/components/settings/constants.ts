import type { SettingsTab } from '../../types';

export const ACCENT_SWATCHES = [
  '#3b5bdb',
  '#2563eb',
  '#2b7a57',
  '#9a5b25',
  '#b91c1c',
  '#7c3aed',
  '#0f766e',
  '#be185d',
];

export const TAB_HEADER_META: Record<SettingsTab, { title: string; subtitle: string }> = {
  world: {
    title: 'World Dashboard',
    subtitle: 'Overview metrics and details for the currently active world.',
  },
  appearance: {
    title: 'Appearance & Fonts',
    subtitle: 'Customize color mode, theme presets, accent colors, and typography.',
  },
  backups: {
    title: 'Backups & Exports',
    subtitle: 'Download portable world ZIP archives and manage SQLite database snapshots.',
  },
  security: {
    title: 'Security',
    subtitle: 'Manage admin password, session cookie lifetime, and active sessions.',
  },
  profile: {
    title: 'Profile',
    subtitle: 'Configure your display name, role, bio, and sidebar avatar badge.',
  },
};
