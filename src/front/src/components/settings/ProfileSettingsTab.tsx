import React, { useEffect, useState } from 'react';
import { Check, Save } from 'lucide-react';
import type { AppSettings, ProfileSettings } from '../../types';
import { api } from '../../api';
import { getInitials } from '../../utils/format';
import { ACCENT_SWATCHES } from './constants';

interface ProfileSettingsTabProps {
  profile: ProfileSettings;
  onSettingsSaved: (next: AppSettings) => void;
}

export const ProfileSettingsTab: React.FC<ProfileSettingsTabProps> = ({ profile, onSettingsSaved }) => {
  const [profileDraft, setProfileDraft] = useState<ProfileSettings>(profile);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');

  useEffect(() => {
    setProfileDraft(profile);
  }, [profile]);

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

  const initials = getInitials(profileDraft.display_name);

  return (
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
            <div style={{ fontWeight: 700, fontSize: 16 }}>{profileDraft.display_name || 'Worldbuilder'}</div>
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
          <div className="settings-label" style={{ marginBottom: 8 }}>
            Avatar Badge Color
          </div>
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
        {profileNotice && (
          <span className="settings-notice">
            <Check size={13} /> {profileNotice}
          </span>
        )}
        <button type="submit" className="btn btn-primary btn-sm" disabled={savingProfile}>
          <Save size={13} /> {savingProfile ? 'Saving...' : 'Save Profile'}
        </button>
      </div>
    </form>
  );
};
