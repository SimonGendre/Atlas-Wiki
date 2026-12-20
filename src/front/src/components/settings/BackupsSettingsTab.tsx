import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, ArrowRight, Check, Database, Download, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { BackupListResponse, World, WorldImportResult } from '../../types';
import { api } from '../../api';
import { formatBytes, formatDateTime } from '../../utils/format';
import { useDialog } from '../DialogProvider';

interface BackupsSettingsTabProps {
  worlds: World[];
  onWorldImported: (world: World) => Promise<void>;
  onSwitchWorld: (worldId: string) => void;
}

export const BackupsSettingsTab: React.FC<BackupsSettingsTabProps> = ({
  worlds,
  onWorldImported,
  onSwitchWorld,
}) => {
  const { confirm } = useDialog();
  const [importWorldName, setImportWorldName] = useState('');
  const [importingZip, setImportingZip] = useState(false);
  const [importResult, setImportResult] = useState<WorldImportResult | null>(null);
  const [importError, setImportError] = useState('');
  const importZipInputRef = useRef<HTMLInputElement | null>(null);

  const [backupsData, setBackupsData] = useState<BackupListResponse | null>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [backupNotice, setBackupNotice] = useState('');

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
    void loadBackups();
  }, [loadBackups]);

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
    const confirmed = await confirm({
      title: `Delete snapshot "${name}"?`,
      message: 'This database backup file will be permanently removed from disk.',
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'No',
      danger: true,
    });
    if (!confirmed) return;
    setBackupNotice('');
    try {
      await api.deleteBackupSnapshot(name);
      await loadBackups();
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  return (
    <div className="settings-stack">
      <section className="settings-card">
        <h2 className="settings-card-title">Restore / Import World from Backup ZIP</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          Upload a ZIP archive created by <strong>Export ZIP</strong> to restore its wiki tree, cross-links, session
          journals, maps, assets, and pins into a new world.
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
            <button type="button" className="btn btn-sm" onClick={() => onSwitchWorld(importResult.world.id)}>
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
                    <div className="muted" style={{ fontSize: 12 }}>
                      {w.description}
                    </div>
                  )}
                </div>
                <a className="btn btn-sm" href={api.worldExportZipUrl(w.id)} style={{ textDecoration: 'none' }}>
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
            <button type="button" className="btn btn-sm" onClick={() => void loadBackups()} disabled={loadingBackups}>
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
                    {formatDateTime(snap.modified_at)} • {formatBytes(snap.size_bytes)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <a className="btn btn-sm" href={api.backupDownloadUrl(snap.name)} style={{ textDecoration: 'none' }}>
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
  );
};
