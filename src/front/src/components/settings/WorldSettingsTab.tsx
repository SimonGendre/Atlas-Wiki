import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, FileDown, Globe2, Save, Trash2 } from 'lucide-react';
import type { EntrySummary, World } from '../../types';
import { api } from '../../api';

interface WorldSettingsTabProps {
  activeWorld: World | null;
  entries: EntrySummary[];
  journalsCount: number;
  onWorldUpdated: () => void;
  onWorldDeleted: (deletedWorldId: string) => Promise<void>;
}

export const WorldSettingsTab: React.FC<WorldSettingsTabProps> = ({
  activeWorld,
  entries,
  journalsCount,
  onWorldUpdated,
  onWorldDeleted,
}) => {
  const [worldNameDraft, setWorldNameDraft] = useState(activeWorld?.name || '');
  const [worldDescDraft, setWorldDescDraft] = useState(activeWorld?.description || '');
  const [savingWorld, setSavingWorld] = useState(false);
  const [worldNotice, setWorldNotice] = useState('');
  const [armingDeleteWorld, setArmingDeleteWorld] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingWorld, setDeletingWorld] = useState(false);
  const [deleteWorldError, setDeleteWorldError] = useState('');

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

  const mapsCount = entries.filter((e) => e.has_map).length;
  const sharedCount = entries.filter((e) => e.visibility === 'shared').length;
  const kindCounts = entries.reduce<Record<string, number>>((acc, e) => {
    acc[e.kind] = (acc[e.kind] || 0) + 1;
    return acc;
  }, {});

  return (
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
              href={api.worldPdfUrl(activeWorld.id)}
              style={{ textDecoration: 'none' }}
              title="Export the entire world (WikiTree TOC, all entries, maps, and session journals) as a single PDF"
            >
              <FileDown size={13} /> Export World as PDF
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
              {worldNotice && (
                <span className="settings-notice">
                  <Check size={13} /> {worldNotice}
                </span>
              )}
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
  );
};
