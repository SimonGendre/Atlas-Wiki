import React, { useState } from 'react';
import { Compass } from 'lucide-react';
import type { AuthState } from '../types';
import { api } from '../api';

interface LoginScreenProps {
  loading: boolean;
  onAuthenticated: (state: AuthState) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ loading, onAuthenticated }) => {
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return (
      <div className="login-shell">
        <div className="muted">Loading Atlas Wiki...</div>
      </div>
    );
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setSubmitting(true);
    try {
      const state = await api.login(password);
      setPassword('');
      onAuthenticated(state);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-shell">
      <form className="login-card" onSubmit={handleLogin}>
        <div className="brand" style={{ fontSize: 19, marginBottom: 6 }}>
          <Compass size={22} /> Atlas Wiki
        </div>
        <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
          Personal worldbuilding wiki &amp; interactive atlas.
        </p>
        <label className="field-label">Admin Password</label>
        <input
          type="password"
          className="text-input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Enter password..."
          autoFocus
        />
        {loginError && (
          <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>{loginError}</div>
        )}
        <button
          type="submit"
          className="btn btn-primary"
          disabled={submitting}
          style={{ width: '100%', justifyContent: 'center', marginTop: 14 }}
        >
          {submitting ? 'Signing In...' : 'Sign In'}
        </button>
      </form>
    </div>
  );
};
