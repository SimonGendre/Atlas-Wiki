import React, { useEffect, useState } from 'react';
import { Check, KeyRound, LogOut, Save } from 'lucide-react';
import type { AppSettings } from '../../types';
import { api } from '../../api';
import { useDialog } from '../DialogProvider';

interface SecuritySettingsTabProps {
  settings: AppSettings;
  onSettingsSaved: (next: AppSettings) => void;
  onLoggedOut: () => void;
}

export const SecuritySettingsTab: React.FC<SecuritySettingsTabProps> = ({
  settings,
  onSettingsSaved,
  onLoggedOut,
}) => {
  const { confirm } = useDialog();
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
    setSessionTTLDays(settings.security.session_ttl_days || 7);
  }, [settings.security.session_ttl_days]);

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
    const confirmed = await confirm({
      title: keepCurrent ? 'Revoke all other sessions?' : 'Sign out everywhere?',
      message: keepCurrent
        ? 'All other browser sessions will be invalidated while keeping this browser signed in.'
        : 'Every active session will be invalidated and you will be signed out immediately.',
      confirmLabel: keepCurrent ? 'Yes, Revoke' : 'Yes, Sign Out',
      cancelLabel: 'No',
      danger: !keepCurrent,
    });
    if (!confirmed) return;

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

  return (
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

      {securityNotice && (
        <div className="settings-notice">
          <Check size={13} /> {securityNotice}
        </div>
      )}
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
            <code>ADMIN_PASSWORD</code> environment variable (and unset <code>AUTH_DISABLED</code>) to enable login
            protection.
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
  );
};
