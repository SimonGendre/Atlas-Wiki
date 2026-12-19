import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Check,
  Database,
  Download,
  Globe2,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  RotateCcw,
  Save,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  AppearanceSettings,
  BackupListResponse,
  EntrySummary,
  FontSansOption,
  FontScaleOption,
  FontSerifOption,
  ProfileSettings,
  SettingsTab,
  ThemePreset,
  World,
  WorldImportResult,
} from '../types';
import { api } from '../api';
import {
  DEFAULT_APPEARANCE,
  FONT_SANS_OPTIONS,
  FONT_SCALE_OPTIONS,
  FONT_SERIF_OPTIONS,
  THEME_PRESET_META,
} from '../theme';

const ACCENT_SWATCHES = ['#3b5bdb', '#2563eb', '#2b7a57', '#9a5b25', '#b91c1c', '#7c3aed', '#0f766e', '#be185d'];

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

const TAB_HEADER_META: Record<SettingsTab, { title: string; subtitle: string }> = {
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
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
  // World dashboard draft & safe deletion state
  const [worldNameDraft, setWorldNameDraft] = useState(activeWorld?.name || '');
  const [worldDescDraft, setWorldDescDraft] = useState(activeWorld?.description || '');
  const [savingWorld, setSavingWorld] = useState(false);
  const [worldNotice, setWorldNotice] = useState('');
  const [armingDeleteWorld, setArmingDeleteWorld] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingWorld, setDeletingWorld] = useState(false);
  const [deleteWorldError, setDeleteWorldError] = useState('');

  // World ZIP import state
  const [importWorldName, setImportWorldName] = useState('');
  const [importingZip, setImportingZip] = useState(false);
  const [importResult, setImportResult] = useState<WorldImportResult | null>(null);
  const [importError, setImportError] = useState('');
  const importZipInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setWorldNameDraft(activeWorld?.name || '');
    setWorldDescDraft(activeWorld?.description || '');
    setWorldNotice('');
    setArmingDeleteWorld(false);
    setDeleteConfirmText('');
    setDeleteWorldError('');
  }, [activeWorld?.id, activeWorld?.name, activeWorld?.description]);

  const handleSaveWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorld || !worldNameDraft.trim()) return;
    setSavingWorld(true);
    setWorldNotice('');
    try {
      await api.updateWorld(activeWorld.id, {
        name: worldNameDraft.trim(),
        description: worldDescDraft.trim(),
      });
      onWorldUpdated();
      setWorldNotice('World details saved');
    } catch (err) {
      setWorldNotice(err instanceof Error ? err.message : 'Failed to save world');
    } finally {
      setSavingWorld(false);
    }
  };

  const handleDeleteWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorld) return;
    if (deleteConfirmText.trim() !== activeWorld.name.trim()) {
      setDeleteWorldError(`Please type "${activeWorld.name}" exactly to confirm deletion.`);
      return;
    }
    setDeletingWorld(true);
    setDeleteWorldError('');
    try {
      await api.deleteWorld(activeWorld.id, deleteConfirmText.trim());
      setArmingDeleteWorld(false);
      setDeleteConfirmText('');
      await onWorldDeleted(activeWorld.id);
    } catch (err) {
      setDeleteWorldError(err instanceof Error ? err.message : 'Failed to delete world');
    } finally {
      setDeletingWorld(false);
    }
  };

  const handleImportZipFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setImportingZip(true);
    setImportError('');
    setImportResult(null);
    try {
      const res = await api.importWorldZip(file, importWorldName);
      setImportResult(res);
      setImportWorldName('');
      await onWorldImported(res.world);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import world backup ZIP');
    } finally {
      setImportingZip(false);
    }
  };
  // Profile draft
  const [profileDraft, setProfileDraft] = useState<ProfileSettings>(settings.profile);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');

  // Appearance draft
  const [appearanceDraft, setAppearanceDraft] = useState<AppearanceSettings>(settings.appearance);
  const [savingAppearance, setSavingAppearance] = useState(false);
  const [appearanceNotice, setAppearanceNotice] = useState('');

  // Backups state
  const [backupsData, setBackupsData] = useState<BackupListResponse | null>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [backupNotice, setBackupNotice] = useState('');

  // Security state
  const [sessionTTLDays, setSessionTTLDays] = useState<number>(settings.security.session_ttl_days || 7);
  const [savingTTL, setSavingTTL] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [securityNotice, setSecurityNotice] = useState('');
  const [securityError, setSecurityError] = useState('');

  useEffect(() => {
    setProfileDraft(settings.profile);
  }, [settings.profile]);

  useEffect(() => {
    setAppearanceDraft(settings.appearance);
  }, [settings.appearance]);

  useEffect(() => {
    setSessionTTLDays(settings.security.session_ttl_days || 7);
  }, [settings.security.session_ttl_days]);

  const loadBackups = useCallback(async () => {
    setLoadingBackups(true);
    try {
      const res = await api.listBackups();
      setBackupsData(res);
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : 'Failed to load backups');
    } finally {
      setLoadingBackups(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'backups') {
      void loadBackups();
    }
  }, [tab, loadBackups]);

  const updateAppearanceDraft = (patch: Partial<AppearanceSettings>) => {
    const next = { ...appearanceDraft, ...patch };
    setAppearanceDraft(next);
    setAppearanceNotice('');
    onPreviewAppearance(next);
  };

  const handleSaveAppearance = async () => {
    setSavingAppearance(true);
    setAppearanceNotice('');
    try {
      const updated = await api.updateSettings({ appearance: appearanceDraft });
      onSettingsSaved(updated);
      setAppearanceNotice('Appearance saved');
    } catch (err) {
      setAppearanceNotice(err instanceof Error ? err.message : 'Failed to save appearance');
    } finally {
      setSavingAppearance(false);
    }
  };

  const handleResetAppearance = async () => {
    const reset: AppearanceSettings = {
      ...DEFAULT_APPEARANCE,
      theme_mode: appearanceDraft.theme_mode,
    };
    setAppearanceDraft(reset);
    onPreviewAppearance(reset);
    setSavingAppearance(true);
    setAppearanceNotice('');
    try {
      const updated = await api.updateSettings({ appearance: reset });
      onSettingsSaved(updated);
      setAppearanceNotice('Appearance reset to default');
    } catch (err) {
      setAppearanceNotice(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setSavingAppearance(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileNotice('');
    try {
      const updated = await api.updateSettings({ profile: profileDraft });
      onSettingsSaved(updated);
      setProfileNotice('Profile saved');
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateSnapshot = async () => {
    setCreatingSnapshot(true);
    setBackupNotice('');
    try {
      const snap = await api.createBackupSnapshot();
      setBackupNotice(`Snapshot created: ${snap.name}`);
      await loadBackups();
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : 'Snapshot failed');
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleDeleteSnapshot = async (name: string) => {
    if (!confirm(`Delete snapshot "${name}"?`)) return;
    setBackupNotice('');
    try {
      await api.deleteBackupSnapshot(name);
      await loadBackups();
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleSaveTTL = async () => {
    setSavingTTL(true);
    setSecurityNotice('');
    setSecurityError('');
    try {
      const updated = await api.updateSettings({ security: { session_ttl_days: sessionTTLDays } });
      onSettingsSaved(updated);
      setSecurityNotice(`Session duration set to ${sessionTTLDays} days (applies on next login or session rotation).`);
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Failed to update session duration');
    } finally {
      setSavingTTL(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityNotice('');
    setSecurityError('');
    if (newPassword.length < 6) {
      setSecurityError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setSecurityError('New passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      const res = await api.updatePassword(currentPassword, newPassword);
      onSettingsSaved({ ...settings, security: res.security });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSecurityNotice('Admin password updated.');
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Password update failed');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleRevokeSessions = async (keepCurrent: boolean) => {
    const prompt = keepCurrent
      ? 'Invalidate all other browser sessions while keeping this browser signed in?'
      : 'Invalidate every active session and sign out immediately?';
    if (!confirm(prompt)) return;

    setRevokingSessions(true);
    setSecurityNotice('');
    setSecurityError('');
    try {
      await api.revokeAllSessions(keepCurrent);
      if (!keepCurrent && !settings.security.auth_disabled) {
        onLoggedOut();
      } else {
        setSecurityNotice('All other sessions have been invalidated.');
      }
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Failed to revoke sessions');
    } finally {
      setRevokingSessions(false);
    }
  };

  const initials = (profileDraft.display_name || 'W')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'W';

  const currentPalette = THEME_PRESET_META[appearanceDraft.theme_preset]?.[appearanceDraft.theme_mode] ||
    THEME_PRESET_META.default.light;

  const headerMeta = TAB_HEADER_META[tab] || TAB_HEADER_META.appearance;
  const mapsCount = entries.filter((e) => e.has_map).length;
  const sharedCount = entries.filter((e) => e.visibility === 'shared').length;
  const kindCounts = entries.reduce<Record<string, number>>((acc, e) => {
    acc[e.kind] = (acc[e.kind] || 0) + 1;
    return acc;
  }, {});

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

      {/* WORLD DASHBOARD TAB */}
      {tab === 'world' && (
        <div className="settings-stack">
          <section className="settings-card">
            <div className="settings-row" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
              <h2 className="settings-card-title" style={{ margin: 0 }}>
                <Globe2 size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                {activeWorld ? `${activeWorld.name} — Statistics` : 'World Statistics'}
              </h2>
              {activeWorld && (
                <a
                  className="btn btn-sm"
                  href={`/api/v1/worlds/${encodeURIComponent(activeWorld.id)}/export.zip`}
                  style={{ textDecoration: 'none' }}
                  title="Download full world backup (Markdown, journals, assets, maps.json ZIP)"
                >
                  <Archive size={13} /> Backup World (ZIP)
                </a>
              )}
            </div>
            <div className="world-stats-grid">
              <div className="world-stat-card">
                <strong>{entries.length}</strong>
                <span>Wiki Entries</span>
              </div>
              <div className="world-stat-card">
                <strong>{mapsCount}</strong>
                <span>Attached Maps</span>
              </div>
              <div className="world-stat-card">
                <strong>{journalsCount}</strong>
                <span>Session Journals</span>
              </div>
              <div className="world-stat-card">
                <strong>{sharedCount}</strong>
                <span>Shared Entries</span>
              </div>
            </div>

            {entries.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                {(['lore', 'location', 'character', 'objective', 'other'] as const).map((kind) => (
                  <span key={kind} className={`kind-badge kind-${kind}`}>
                    {kind}: {kindCounts[kind] || 0}
                  </span>
                ))}
              </div>
            )}
          </section>

          {activeWorld && (
            <>
              <form onSubmit={handleSaveWorld} className="settings-stack">
                <section className="settings-card">
                  <h2 className="settings-card-title">World Details</h2>
                  <div className="settings-form-stack">
                    <label className="settings-field">
                      <span className="settings-label">World Name</span>
                      <input
                        className="text-input"
                        value={worldNameDraft}
                        onChange={(e) => {
                          setWorldNameDraft(e.target.value);
                          setWorldNotice('');
                        }}
                        required
                      />
                    </label>
                    <label className="settings-field">
                      <span className="settings-label">Description</span>
                      <textarea
                        className="text-input"
                        rows={3}
                        value={worldDescDraft}
                        onChange={(e) => {
                          setWorldDescDraft(e.target.value);
                          setWorldNotice('');
                        }}
                        placeholder="Short premise or campaign summary..."
                      />
                    </label>
                  </div>
                </section>
                <div className="settings-actions-bar">
                  <div style={{ flex: 1 }} />
                  {worldNotice && <span className="settings-notice"><Check size={13} /> {worldNotice}</span>}
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingWorld}>
                    <Save size={13} /> {savingWorld ? 'Saving...' : 'Save World Details'}
                  </button>
                </div>
              </form>

              <section className="settings-card settings-danger-card">
                <div className="settings-row" style={{ flexWrap: 'wrap', gap: 12 }}>
                  <div>
                    <h2 className="settings-card-title" style={{ color: 'var(--danger)', marginBottom: 4 }}>
                      <AlertTriangle size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                      Danger Zone — Delete World
                    </h2>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      Permanently delete <strong>{activeWorld.name}</strong> along with all {entries.length}{' '}
                      {entries.length === 1 ? 'entry' : 'entries'}, {mapsCount}{' '}
                      {mapsCount === 1 ? 'map' : 'maps'}, {journalsCount}{' '}
                      {journalsCount === 1 ? 'journal' : 'journals'}, pins, and uploaded files. This cannot be undone.
                    </div>
                  </div>
                  {!armingDeleteWorld && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => {
                        setArmingDeleteWorld(true);
                        setDeleteConfirmText('');
                        setDeleteWorldError('');
                      }}
                    >
                      <Trash2 size={13} /> Delete World...
                    </button>
                  )}
                </div>

                {armingDeleteWorld && (
                  <form onSubmit={handleDeleteWorld} className="danger-confirm-box">
                    <label className="settings-field">
                      <span className="settings-label">
                        Type <code>{activeWorld.name}</code> to confirm permanent deletion:
                      </span>
                      <input
                        type="text"
                        className="text-input"
                        value={deleteConfirmText}
                        onChange={(e) => {
                          setDeleteConfirmText(e.target.value);
                          setDeleteWorldError('');
                        }}
                        placeholder={activeWorld.name}
                        autoComplete="off"
                        autoFocus
                      />
                    </label>
                    {deleteWorldError && <div className="settings-error">{deleteWorldError}</div>}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setArmingDeleteWorld(false);
                          setDeleteConfirmText('');
                          setDeleteWorldError('');
                        }}
                        disabled={deletingWorld}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="btn btn-danger-solid btn-sm"
                        disabled={deletingWorld || deleteConfirmText.trim() !== activeWorld.name.trim()}
                      >
                        <Trash2 size={13} /> {deletingWorld ? 'Deleting...' : 'Permanently Delete World'}
                      </button>
                    </div>
                  </form>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* APPEARANCE TAB */}
      {tab === 'appearance' && (
        <div className="settings-stack">
          <section className="settings-card">
            <h2 className="settings-card-title">Theme &amp; Colors</h2>

            <div className="settings-row">
              <div>
                <div className="settings-label">Color Mode</div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  Switch between light and dark base surfaces.
                </div>
              </div>
              <div className="view-toggle">
                <button
                  type="button"
                  className={appearanceDraft.theme_mode === 'light' ? 'active' : ''}
                  onClick={() => updateAppearanceDraft({ theme_mode: 'light' })}
                >
                  <Sun size={13} /> Light
                </button>
                <button
                  type="button"
                  className={appearanceDraft.theme_mode === 'dark' ? 'active' : ''}
                  onClick={() => updateAppearanceDraft({ theme_mode: 'dark' })}
                >
                  <Moon size={13} /> Dark
                </button>
              </div>
            </div>

            <div style={{ marginTop: 16 }}>
              <div className="settings-label" style={{ marginBottom: 8 }}>Theme Preset</div>
              <div className="preset-grid">
                {(Object.keys(THEME_PRESET_META) as ThemePreset[]).map((presetKey) => {
                  const meta = THEME_PRESET_META[presetKey];
                  const preview = meta[appearanceDraft.theme_mode];
                  const active = appearanceDraft.theme_preset === presetKey;
                  return (
                    <button
                      key={presetKey}
                      type="button"
                      className={`preset-card ${active ? 'active' : ''}`}
                      onClick={() => {
                        const patch: Partial<AppearanceSettings> = {
                          theme_preset: presetKey,
                        };
                        if (presetKey !== 'custom') {
                          patch.custom_accent = meta[appearanceDraft.theme_mode].accent;
                        } else {
                          patch.custom_bg = appearanceDraft.custom_bg || currentPalette.bg;
                          patch.custom_surface = appearanceDraft.custom_surface || currentPalette.bgElev;
                          patch.custom_text = appearanceDraft.custom_text || currentPalette.text;
                        }
                        updateAppearanceDraft(patch);
                      }}
                    >
                      <div className="preset-swatches">
                        <span style={{ background: preview.bg }} />
                        <span style={{ background: preview.bgElev }} />
                        <span style={{ background: preview.accent }} />
                      </div>
                      <div className="preset-name">{meta.label}</div>
                      <div className="muted" style={{ fontSize: 11.5 }}>{meta.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="settings-divider" />

            <div>
              <div className="settings-label" style={{ marginBottom: 8 }}>Accent Color</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={`color-swatch ${appearanceDraft.custom_accent.toLowerCase() === hex ? 'active' : ''}`}
                    style={{ backgroundColor: hex }}
                    onClick={() => updateAppearanceDraft({ custom_accent: hex })}
                    title={hex}
                    aria-label={`Accent ${hex}`}
                  />
                ))}
                <label className="color-picker-chip">
                  <input
                    type="color"
                    value={appearanceDraft.custom_accent || '#3b5bdb'}
                    onChange={(e) => updateAppearanceDraft({ custom_accent: e.target.value })}
                  />
                  <span>{appearanceDraft.custom_accent}</span>
                </label>
              </div>
            </div>

            {appearanceDraft.theme_preset === 'custom' && (
              <div className="custom-colors-grid">
                <label className="color-field">
                  <span>Background</span>
                  <div className="color-picker-chip">
                    <input
                      type="color"
                      value={appearanceDraft.custom_bg || currentPalette.bg}
                      onChange={(e) => updateAppearanceDraft({ custom_bg: e.target.value })}
                    />
                    <span>{appearanceDraft.custom_bg || currentPalette.bg}</span>
                  </div>
                </label>
                <label className="color-field">
                  <span>Surface / Panels</span>
                  <div className="color-picker-chip">
                    <input
                      type="color"
                      value={appearanceDraft.custom_surface || currentPalette.bgElev}
                      onChange={(e) => updateAppearanceDraft({ custom_surface: e.target.value })}
                    />
                    <span>{appearanceDraft.custom_surface || currentPalette.bgElev}</span>
                  </div>
                </label>
                <label className="color-field">
                  <span>Text</span>
                  <div className="color-picker-chip">
                    <input
                      type="color"
                      value={appearanceDraft.custom_text || currentPalette.text}
                      onChange={(e) => updateAppearanceDraft({ custom_text: e.target.value })}
                    />
                    <span>{appearanceDraft.custom_text || currentPalette.text}</span>
                  </div>
                </label>
              </div>
            )}
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">Typography</h2>

            <div className="settings-form-grid">
              <label className="settings-field">
                <span className="settings-label">Interface Font</span>
                <select
                  className="text-input"
                  value={appearanceDraft.font_sans}
                  onChange={(e) => updateAppearanceDraft({ font_sans: e.target.value as FontSansOption })}
                >
                  {(Object.keys(FONT_SANS_OPTIONS) as FontSansOption[]).map((k) => (
                    <option key={k} value={k}>
                      {FONT_SANS_OPTIONS[k].label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="settings-field">
                <span className="settings-label">Headings &amp; Reading Serif</span>
                <select
                  className="text-input"
                  value={appearanceDraft.font_serif}
                  onChange={(e) => updateAppearanceDraft({ font_serif: e.target.value as FontSerifOption })}
                >
                  {(Object.keys(FONT_SERIF_OPTIONS) as FontSerifOption[]).map((k) => (
                    <option key={k} value={k}>
                      {FONT_SERIF_OPTIONS[k].label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="settings-field">
                <span className="settings-label">Base Text Size</span>
                <select
                  className="text-input"
                  value={appearanceDraft.font_scale}
                  onChange={(e) => updateAppearanceDraft({ font_scale: e.target.value as FontScaleOption })}
                >
                  {(Object.keys(FONT_SCALE_OPTIONS) as FontScaleOption[]).map((k) => (
                    <option key={k} value={k}>
                      {FONT_SCALE_OPTIONS[k].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="typography-preview">
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 22, fontWeight: 700, marginBottom: 4 }}>
                Chronicles of Aethelgard
              </div>
              <p style={{ margin: 0, lineHeight: 1.6, color: 'var(--text-muted)' }}>
                Built into chalk cliffs above the Salt Reach, Highspire houses the Grand Observatory and the tidal locks.
              </p>
            </div>
          </section>

          <div className="settings-actions-bar">
            <button type="button" className="btn btn-sm" onClick={handleResetAppearance} disabled={savingAppearance}>
              <RotateCcw size={13} /> Reset Defaults
            </button>
            <div style={{ flex: 1 }} />
            {appearanceNotice && <span className="settings-notice"><Check size={13} /> {appearanceNotice}</span>}
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveAppearance} disabled={savingAppearance}>
              <Save size={13} /> {savingAppearance ? 'Saving...' : 'Save Appearance'}
            </button>
          </div>
        </div>
      )}

      {/* BACKUPS TAB */}
      {tab === 'backups' && (
        <div className="settings-stack">
          <section className="settings-card">
            <h2 className="settings-card-title">Restore / Import World from Backup ZIP</h2>
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
              Upload a ZIP archive created by <strong>Export ZIP</strong> to restore its wiki tree, cross-links, session journals, maps, assets, and pins into a new world.
            </p>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="text"
                className="text-input"
                style={{ flex: 1, minWidth: 220 }}
                value={importWorldName}
                onChange={(e) => setImportWorldName(e.target.value)}
                placeholder="Optional world name override (defaults to backup name)..."
                disabled={importingZip}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={importingZip}
                onClick={() => importZipInputRef.current?.click()}
              >
                <Upload size={13} /> {importingZip ? 'Importing ZIP...' : 'Upload & Import ZIP'}
              </button>
              <input
                ref={importZipInputRef}
                type="file"
                accept=".zip,application/zip"
                style={{ display: 'none' }}
                onChange={handleImportZipFile}
              />
            </div>

            {importError && (
              <div className="settings-error" style={{ marginTop: 12 }}>
                {importError}
              </div>
            )}

            {importResult && (
              <div className="import-success-banner">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Check size={14} style={{ color: 'var(--accent)' }} />
                    Imported “{importResult.world.name}”
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    {importResult.entries_imported} entries • {importResult.journals_imported} journals •{' '}
                    {importResult.assets_imported} assets • {importResult.pins_imported} map pins
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onSwitchWorld(importResult.world.id)}
                >
                  Open World <ArrowRight size={13} />
                </button>
              </div>
            )}
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">World Exports (Markdown + Assets ZIP)</h2>
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
              Portable backups containing Markdown entries, session journals, uploaded maps, and <code>maps.json</code>.
            </p>
            {worlds.length === 0 ? (
              <div className="muted">No worlds available.</div>
            ) : (
              <div className="backup-list">
                {worlds.map((w) => (
                  <div key={w.id} className="backup-row">
                    <div>
                      <strong>{w.name}</strong>
                      {w.description && (
                        <div className="muted" style={{ fontSize: 12 }}>{w.description}</div>
                      )}
                    </div>
                    <a
                      className="btn btn-sm"
                      href={`/api/v1/worlds/${encodeURIComponent(w.id)}/export.zip`}
                      style={{ textDecoration: 'none' }}
                    >
                      <Archive size={13} /> Export ZIP
                    </a>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="settings-card">
            <div className="settings-row" style={{ marginBottom: 12 }}>
              <div>
                <h2 className="settings-card-title" style={{ marginBottom: 2 }}>
                  SQLite Database Snapshots
                </h2>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  Atomic online snapshots stored in <code>/data/backups</code>
                  {backupsData ? ` • Live DB: ${formatBytes(backupsData.database_size_bytes)}` : ''}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void loadBackups()}
                  disabled={loadingBackups}
                >
                  <RefreshCw size={13} /> Refresh
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleCreateSnapshot}
                  disabled={creatingSnapshot}
                >
                  <Database size={13} /> {creatingSnapshot ? 'Creating...' : 'Create Snapshot'}
                </button>
              </div>
            </div>

            {backupNotice && (
              <div className="settings-notice" style={{ marginBottom: 10 }}>
                <Check size={13} /> {backupNotice}
              </div>
            )}

            {loadingBackups && !backupsData ? (
              <div className="muted">Loading snapshots...</div>
            ) : !backupsData || backupsData.backups.length === 0 ? (
              <div className="muted">
                No snapshots yet. Click “Create Snapshot” to save a point-in-time copy of the database.
              </div>
            ) : (
              <div className="backup-list">
                {backupsData.backups.map((snap) => (
                  <div key={snap.name} className="backup-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <code style={{ fontSize: 12.5 }}>{snap.name}</code>
                        <span className="pill">{snap.kind}</span>
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                        {formatDate(snap.modified_at)} • {formatBytes(snap.size_bytes)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      <a
                        className="btn btn-sm"
                        href={api.backupDownloadUrl(snap.name)}
                        style={{ textDecoration: 'none' }}
                      >
                        <Download size={13} /> Download
                      </a>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void handleDeleteSnapshot(snap.name)}
                        title="Delete snapshot"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SECURITY TAB */}
      {tab === 'security' && (
        <div className="settings-stack">
          <section className="settings-card">
            <h2 className="settings-card-title">Authentication Status</h2>
            <div className="security-meta-grid">
              <div className="security-stat">
                <span className="muted">Auth Mode</span>
                <strong>{settings.security.auth_disabled ? 'Disabled (AUTH_DISABLED=true)' : 'Password Protected'}</strong>
              </div>
              <div className="security-stat">
                <span className="muted">Password Source</span>
                <strong style={{ textTransform: 'capitalize' }}>
                  {settings.security.password_source === 'database'
                    ? 'Custom (Database)'
                    : settings.security.password_source === 'env'
                      ? 'Environment Variable'
                      : 'None'}
                </strong>
              </div>
              <div className="security-stat">
                <span className="muted">Session Cookie</span>
                <strong>HttpOnly, SameSite=Lax</strong>
              </div>
            </div>
          </section>

          {securityNotice && <div className="settings-notice"><Check size={13} /> {securityNotice}</div>}
          {securityError && <div className="settings-error">{securityError}</div>}

          <section className="settings-card">
            <h2 className="settings-card-title">Session Lifetime &amp; Revocation</h2>
            <div className="settings-row" style={{ flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div className="settings-label">Session Duration</div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  How long login cookies remain valid before requiring re-authentication.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <select
                  className="text-input"
                  style={{ width: 'auto' }}
                  value={sessionTTLDays}
                  onChange={(e) => setSessionTTLDays(Number(e.target.value))}
                >
                  <option value={1}>1 day</option>
                  <option value={7}>7 days</option>
                  <option value={14}>14 days</option>
                  <option value={30}>30 days</option>
                  <option value={90}>90 days</option>
                </select>
                <button type="button" className="btn btn-sm" onClick={handleSaveTTL} disabled={savingTTL}>
                  <Save size={13} /> {savingTTL ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>

            <div className="settings-divider" />

            <div className="settings-row" style={{ flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div className="settings-label">Active Sessions</div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  Rotate the server session epoch to invalidate existing login cookies.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleRevokeSessions(true)}
                  disabled={revokingSessions || settings.security.auth_disabled}
                >
                  Revoke Other Sessions
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => void handleRevokeSessions(false)}
                  disabled={revokingSessions || settings.security.auth_disabled}
                >
                  <LogOut size={13} /> Sign Out Everywhere
                </button>
              </div>
            </div>
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">
              <KeyRound size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
              Change Admin Password
            </h2>
            {settings.security.auth_disabled ? (
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Authentication is currently disabled via <code>AUTH_DISABLED=true</code>. Set an{' '}
                <code>ADMIN_PASSWORD</code> environment variable (and unset <code>AUTH_DISABLED</code>) to enable login protection.
              </p>
            ) : (
              <form onSubmit={handleUpdatePassword} className="settings-form-stack">
                <label className="settings-field">
                  <span className="settings-label">Current Password</span>
                  <input
                    type="password"
                    className="text-input"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                  />
                </label>
                <div className="settings-form-grid">
                  <label className="settings-field">
                    <span className="settings-label">New Password</span>
                    <input
                      type="password"
                      className="text-input"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      minLength={6}
                      required
                    />
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">Confirm New Password</span>
                    <input
                      type="password"
                      className="text-input"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      minLength={6}
                      required
                    />
                  </label>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingPassword}>
                    <Save size={13} /> {savingPassword ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}

      {/* PROFILE TAB */}
      {tab === 'profile' && (
        <form onSubmit={handleSaveProfile} className="settings-stack">
          <section className="settings-card">
            <h2 className="settings-card-title">Worldbuilder Profile</h2>

            <div className="profile-preview-row">
              <span
                className="sidebar-avatar"
                style={{
                  width: 44,
                  height: 44,
                  fontSize: 17,
                  backgroundColor: profileDraft.avatar_color || 'var(--accent)',
                }}
              >
                {initials}
              </span>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>
                  {profileDraft.display_name || 'Worldbuilder'}
                </div>
                <div className="muted" style={{ fontSize: 13 }}>
                  {profileDraft.role || 'Game Master'}
                </div>
              </div>
            </div>

            <div className="settings-form-grid" style={{ marginTop: 14 }}>
              <label className="settings-field">
                <span className="settings-label">Display Name</span>
                <input
                  className="text-input"
                  value={profileDraft.display_name}
                  onChange={(e) => {
                    setProfileDraft({ ...profileDraft, display_name: e.target.value });
                    setProfileNotice('');
                  }}
                  maxLength={80}
                  placeholder="Your name..."
                />
              </label>

              <label className="settings-field">
                <span className="settings-label">Role / Title</span>
                <input
                  className="text-input"
                  value={profileDraft.role}
                  onChange={(e) => {
                    setProfileDraft({ ...profileDraft, role: e.target.value });
                    setProfileNotice('');
                  }}
                  maxLength={80}
                  placeholder="Game Master, Author, Cartographer..."
                />
              </label>
            </div>

            <label className="settings-field" style={{ marginTop: 12 }}>
              <span className="settings-label">Bio / Campaign Notes</span>
              <textarea
                className="text-input"
                rows={3}
                value={profileDraft.bio}
                onChange={(e) => {
                  setProfileDraft({ ...profileDraft, bio: e.target.value });
                  setProfileNotice('');
                }}
                maxLength={500}
                placeholder="Optional bio or campaign credits..."
              />
            </label>

            <div style={{ marginTop: 14 }}>
              <div className="settings-label" style={{ marginBottom: 8 }}>Avatar Badge Color</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={`color-swatch ${profileDraft.avatar_color.toLowerCase() === hex ? 'active' : ''}`}
                    style={{ backgroundColor: hex }}
                    onClick={() => {
                      setProfileDraft({ ...profileDraft, avatar_color: hex });
                      setProfileNotice('');
                    }}
                    title={hex}
                  />
                ))}
                <label className="color-picker-chip">
                  <input
                    type="color"
                    value={profileDraft.avatar_color || '#3b5bdb'}
                    onChange={(e) => {
                      setProfileDraft({ ...profileDraft, avatar_color: e.target.value });
                      setProfileNotice('');
                    }}
                  />
                  <span>{profileDraft.avatar_color}</span>
                </label>
              </div>
            </div>
          </section>

          <div className="settings-actions-bar">
            <div style={{ flex: 1 }} />
            {profileNotice && <span className="settings-notice"><Check size={13} /> {profileNotice}</span>}
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingProfile}>
              <Save size={13} /> {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
