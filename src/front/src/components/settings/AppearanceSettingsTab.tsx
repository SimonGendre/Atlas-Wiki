import React, { useEffect, useState } from 'react';
import { Check, Moon, RotateCcw, Save, Sun } from 'lucide-react';
import type {
  AppSettings,
  AppearanceSettings,
  FontSansOption,
  FontScaleOption,
  FontSerifOption,
  ThemePreset,
} from '../../types';
import { api } from '../../api';
import {
  DEFAULT_APPEARANCE,
  FONT_SANS_OPTIONS,
  FONT_SCALE_OPTIONS,
  FONT_SERIF_OPTIONS,
  THEME_PRESET_META,
} from '../../theme';
import { ACCENT_SWATCHES } from './constants';

interface AppearanceSettingsTabProps {
  appearance: AppearanceSettings;
  onPreviewAppearance: (next: AppearanceSettings) => void;
  onSettingsSaved: (next: AppSettings) => void;
}

export const AppearanceSettingsTab: React.FC<AppearanceSettingsTabProps> = ({
  appearance,
  onPreviewAppearance,
  onSettingsSaved,
}) => {
  const [appearanceDraft, setAppearanceDraft] = useState<AppearanceSettings>(appearance);
  const [savingAppearance, setSavingAppearance] = useState(false);
  const [appearanceNotice, setAppearanceNotice] = useState('');

  useEffect(() => {
    setAppearanceDraft(appearance);
  }, [appearance]);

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

  const presetMeta = THEME_PRESET_META[appearanceDraft.theme_preset] || THEME_PRESET_META.default;
  const currentPalette = presetMeta[appearanceDraft.theme_mode] || THEME_PRESET_META.default.light;
  const effectiveAccent =
    appearanceDraft.theme_preset !== 'custom' &&
    (!appearanceDraft.custom_accent ||
      appearanceDraft.custom_accent.toLowerCase() === presetMeta.light.accent.toLowerCase() ||
      appearanceDraft.custom_accent.toLowerCase() === presetMeta.dark.accent.toLowerCase())
      ? currentPalette.accent
      : appearanceDraft.custom_accent || currentPalette.accent;

  return (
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
          <div className="settings-label" style={{ marginBottom: 8 }}>
            Theme Preset
          </div>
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
                      // Leave custom_accent empty so the preset automatically adapts between light & dark accents
                      patch.custom_accent = '';
                    } else {
                      patch.custom_accent = effectiveAccent;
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
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    {meta.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="settings-divider" />

        <div>
          <div className="settings-label" style={{ marginBottom: 8 }}>
            Accent Color
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {ACCENT_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                className={`color-swatch ${effectiveAccent.toLowerCase() === hex ? 'active' : ''}`}
                style={{ backgroundColor: hex }}
                onClick={() => updateAppearanceDraft({ custom_accent: hex })}
                title={hex}
                aria-label={`Accent ${hex}`}
              />
            ))}
            <label className="color-picker-chip">
              <input
                type="color"
                value={effectiveAccent}
                onChange={(e) => updateAppearanceDraft({ custom_accent: e.target.value })}
              />
              <span>{effectiveAccent}</span>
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
        {appearanceNotice && (
          <span className="settings-notice">
            <Check size={13} /> {appearanceNotice}
          </span>
        )}
        <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveAppearance} disabled={savingAppearance}>
          <Save size={13} /> {savingAppearance ? 'Saving...' : 'Save Appearance'}
        </button>
      </div>
    </div>
  );
};
