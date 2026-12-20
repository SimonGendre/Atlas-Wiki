import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileDown,
  Globe2,
  Map as MapIcon,
  Network,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { Entry, EntryContext, EntryKind, EntrySummary, MapPin, Visibility } from '../types';
import { api } from '../api';
import { useSaveShortcut, useSplitResize } from '../hooks/useWorkspaceHelpers';
import { WikiEditor } from './WikiEditor';
import { EntrySidePanel, type SidePanelTab } from './EntrySidePanel';
import { useDialog } from './DialogProvider';

interface EntryWorkspaceProps {
  worldId: string;
  section: 'wiki' | 'maps';
  selectedEntryId: string | null;
  entries: EntrySummary[];
  propertyKeys: string[];
  reloadNonce: number;
  onEntriesChanged: () => Promise<void> | void;
  onPropertyKeysChanged: () => Promise<void> | void;
  onEntryDeleted: () => Promise<void> | void;
  onNavigateEntry: (entryId: string) => void;
  onOpenJournal: (journalId: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export const EntryWorkspace: React.FC<EntryWorkspaceProps> = ({
  worldId,
  section,
  selectedEntryId,
  entries,
  propertyKeys,
  reloadNonce,
  onEntriesChanged,
  onPropertyKeysChanged,
  onEntryDeleted,
  onNavigateEntry,
  onOpenJournal,
  onDirtyChange,
}) => {
  const { confirm, notify } = useDialog();
  const [activeEntry, setActiveEntry] = useState<Entry | null>(null);
  const [entryContext, setEntryContext] = useState<EntryContext | null>(null);
  const [entryPins, setEntryPins] = useState<MapPin[]>([]);
  const [savingEntry, setSavingEntry] = useState(false);
  const [dirtyEntry, setDirtyEntry] = useState(false);
  const [uploadingMap, setUploadingMap] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const [sideTab, setSideTab] = useState<SidePanelTab>('related');

  const [selectedPropKey, setSelectedPropKey] = useState<string>('');
  const [customPropKey, setCustomPropKey] = useState<string>('');
  const [propVal, setPropVal] = useState('');

  const mapUploadInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoSideEntryIdRef = useRef<string | null>(null);
  const userCollapsedSidePanelRef = useRef<boolean>(false);
  const loadReqIdRef = useRef<number>(0);
  const activeEntryRef = useRef<Entry | null>(null);
  activeEntryRef.current = activeEntry;

  const {
    panelPct: sidePanelPct,
    dragging: draggingSidePanel,
    stageRef: globalStageRef,
    startResize: startSidePanelResize,
    resetPct: resetSidePanelPct,
  } = useSplitResize({ initialPct: 44, minPct: 22, maxPct: 72 });

  useEffect(() => {
    onDirtyChange(dirtyEntry);
  }, [dirtyEntry, onDirtyChange]);

  useEffect(() => {
    return () => onDirtyChange(false);
  }, [onDirtyChange]);

  // Keep property selector synced with available world property keys
  useEffect(() => {
    setSelectedPropKey((cur) => {
      if (cur && (cur === '__custom__' || propertyKeys.includes(cur))) return cur;
      return propertyKeys[0] || '__custom__';
    });
  }, [propertyKeys]);

  const loadActiveEntry = useCallback(async (entryId: string | null) => {
    const reqId = ++loadReqIdRef.current;
    if (!entryId) {
      lastAutoSideEntryIdRef.current = null;
      setActiveEntry(null);
      setEntryContext(null);
      setEntryPins([]);
      setDirtyEntry(false);
      setSidePanelOpen(false);
      return;
    }

    try {
      const [entry, ctx] = await Promise.all([api.getEntry(entryId), api.getEntryContext(entryId)]);
      if (reqId !== loadReqIdRef.current) return;

      const pins = entry.map_asset_id ? await api.listEntryPins(entry.id) : [];
      if (reqId !== loadReqIdRef.current) return;

      setActiveEntry(entry);
      setEntryContext(ctx);
      setEntryPins(pins);
      setDirtyEntry(false);

      if (lastAutoSideEntryIdRef.current !== entry.id) {
        lastAutoSideEntryIdRef.current = entry.id;
        const hasDirectMap = Boolean(entry.map_asset_id);
        setSideTab(hasDirectMap ? 'map' : 'related');
        if (!userCollapsedSidePanelRef.current) {
          setSidePanelOpen(true);
        }
      }
    } catch {
      if (reqId !== loadReqIdRef.current) return;
      setActiveEntry(null);
      setEntryContext(null);
      setEntryPins([]);
      setDirtyEntry(false);
    }
  }, []);

  useEffect(() => {
    void loadActiveEntry(selectedEntryId);
  }, [selectedEntryId, reloadNonce, loadActiveEntry]);

  // Open the collapsible Map panel automatically when browsing from the Maps sidebar tab
  useEffect(() => {
    if (section === 'maps') {
      userCollapsedSidePanelRef.current = false;
      setSideTab('map');
      setSidePanelOpen(true);
    }
  }, [section]);

  const handleSaveEntry = useCallback(async () => {
    if (!activeEntry) return;
    setSavingEntry(true);
    try {
      const updated = await api.updateEntry(activeEntry.id, {
        title: activeEntry.title,
        kind: activeEntry.kind,
        content_md: activeEntry.content_md,
        properties: activeEntry.properties,
        visibility: activeEntry.visibility,
      });
      setActiveEntry(updated);
      setDirtyEntry(false);
      await Promise.all([onEntriesChanged(), loadActiveEntry(updated.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSavingEntry(false);
    }
  }, [activeEntry, loadActiveEntry, notify, onEntriesChanged]);

  useSaveShortcut(Boolean(activeEntry && dirtyEntry && !savingEntry), () => {
    void handleSaveEntry();
  });

  const handleMoveParent = async (newParentId: string) => {
    if (!activeEntry) return;
    try {
      const updated = await api.moveEntry(activeEntry.id, newParentId || null);
      setActiveEntry(updated);
      await Promise.all([onEntriesChanged(), loadActiveEntry(updated.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Move failed', 'error');
    }
  };

  const handleDeleteEntry = async () => {
    if (!activeEntry) return;
    const entryTitle = activeEntry.title.trim() || 'Untitled';
    const confirmed = await confirm({
      title: `Delete "${entryTitle}"?`,
      message: 'Child entries will be promoted to root.',
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'No',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteEntry(activeEntry.id);
      setDirtyEntry(false);
      await onEntryDeleted();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleUploadMap = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || !activeEntry) return;
    setUploadingMap(true);
    try {
      const updated = await api.attachEntryMap(activeEntry.id, file);
      setActiveEntry(updated);
      userCollapsedSidePanelRef.current = false;
      setSideTab('map');
      setSidePanelOpen(true);
      await Promise.all([onEntriesChanged(), loadActiveEntry(updated.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Map upload failed', 'error');
    } finally {
      setUploadingMap(false);
    }
  };

  const handleDetachMap = useCallback(async () => {
    const current = activeEntryRef.current;
    if (!current) return;
    const confirmed = await confirm({
      title: `Remove map from "${current.title.trim() || 'Untitled'}"?`,
      message: 'The map image will be detached from this entry.',
      confirmLabel: 'Yes, Remove',
      cancelLabel: 'No',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.detachEntryMap(current.id);
      await Promise.all([onEntriesChanged(), loadActiveEntry(current.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove map', 'error');
    }
  }, [confirm, loadActiveEntry, notify, onEntriesChanged]);

  const handlePinsChanged = useCallback(async () => {
    const current = activeEntryRef.current;
    if (!current) return;
    const reqId = loadReqIdRef.current;
    try {
      const [ctx, pins] = await Promise.all([
        api.getEntryContext(current.id),
        current.map_asset_id ? api.listEntryPins(current.id) : Promise.resolve<MapPin[]>([]),
      ]);
      if (reqId !== loadReqIdRef.current || activeEntryRef.current?.id !== current.id) return;
      setEntryContext(ctx);
      setEntryPins(pins);
    } catch {
      // keep existing state if refresh fails transiently
    }
  }, []);

  const handleAddProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEntry) return;
    const key = (selectedPropKey === '__custom__' ? customPropKey : selectedPropKey).trim().toLowerCase();
    if (!key) return;
    if (worldId && !propertyKeys.includes(key)) {
      try {
        await api.createPropertyKey(worldId, key);
        await onPropertyKeysChanged();
      } catch {
        // non-blocking: saving the entry also registers keys on the server
      }
    }
    setSelectedPropKey(key);
    const nextProps: Record<string, string> = {};
    for (const [existingKey, existingVal] of Object.entries(activeEntry.properties || {})) {
      const normalizedExisting = existingKey.trim().toLowerCase();
      if (normalizedExisting && normalizedExisting !== key) {
        nextProps[normalizedExisting] = existingVal;
      }
    }
    nextProps[key] = propVal.trim();
    setActiveEntry({
      ...activeEntry,
      properties: nextProps,
    });
    setCustomPropKey('');
    setPropVal('');
    setDirtyEntry(true);
  };

  const handleRemoveProperty = (key: string) => {
    if (!activeEntry) return;
    const next = { ...activeEntry.properties };
    delete next[key];
    setActiveEntry({ ...activeEntry, properties: next });
    setDirtyEntry(true);
  };

  const toggleSidePanelTab = (tab: SidePanelTab) => {
    if (sidePanelOpen && sideTab === tab) {
      userCollapsedSidePanelRef.current = true;
      setSidePanelOpen(false);
    } else {
      userCollapsedSidePanelRef.current = false;
      setSideTab(tab);
      setSidePanelOpen(true);
    }
  };

  const closeSidePanel = useCallback(() => {
    userCollapsedSidePanelRef.current = true;
    setSidePanelOpen(false);
  }, []);

  const requestUploadMap = useCallback(() => {
    mapUploadInputRef.current?.click();
  }, []);

  return (
    <div ref={globalStageRef} className="global-stage">
      <main className="workspace">
        {activeEntry ? (
          <div className="editor-container">
            {/* Compact Entry Action Bar */}
            <div className="entry-header-bar">
              <div className="entry-header-left">
                <nav className="breadcrumbs" style={{ marginBottom: 0 }} aria-label="Entry hierarchy">
                  {entryContext?.ancestors.map((anc) => (
                    <React.Fragment key={anc.id}>
                      <button type="button" onClick={() => onNavigateEntry(anc.id)}>
                        {anc.title}
                      </button>
                      <ChevronRight size={12} />
                    </React.Fragment>
                  ))}
                  <span style={{ color: 'var(--text)', fontWeight: 600 }}>
                    {activeEntry.title || 'Untitled'}
                  </span>
                </nav>

                <button
                  type="button"
                  className={`btn btn-sm ${detailsOpen ? 'active' : ''}`}
                  onClick={() => setDetailsOpen((o) => !o)}
                  title="Toggle metadata and properties"
                >
                  <SlidersHorizontal size={12} />
                  Details
                  {Object.keys(activeEntry.properties || {}).length > 0 && (
                    <span className="muted" style={{ fontSize: 11 }}>
                      ({Object.keys(activeEntry.properties).length})
                    </span>
                  )}
                  {detailsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>
              </div>

              <div className="entry-header-right">
                {savingEntry ? (
                  <span className="save-status">Saving...</span>
                ) : dirtyEntry ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void handleSaveEntry()}
                    title="Save changes (Ctrl/Cmd+S)"
                  >
                    <Save size={13} /> Save
                  </button>
                ) : (
                  <span className="save-status saved" title="All changes saved">
                    <Check size={13} /> Saved
                  </span>
                )}

                <a
                  className="btn btn-sm"
                  href={api.entryPdfUrl(activeEntry.id)}
                  style={{ textDecoration: 'none' }}
                  title="Download print-ready A4 PDF of this entry"
                >
                  <FileDown size={13} /> PDF
                </a>

                <button
                  type="button"
                  className="btn btn-icon btn-danger"
                  onClick={() => void handleDeleteEntry()}
                  title="Delete Entry"
                  aria-label="Delete Entry"
                >
                  <Trash2 size={14} />
                </button>

                <button
                  type="button"
                  className={`btn btn-sm ${sidePanelOpen && sideTab === 'map' ? 'btn-active-accent' : ''}`}
                  onClick={() => toggleSidePanelTab('map')}
                  title={sidePanelOpen && sideTab === 'map' ? 'Collapse Map Panel' : 'Open Map Panel'}
                >
                  <MapIcon size={13} />
                  Map
                  {(() => {
                    const count = activeEntry.map_asset
                      ? entryPins.length
                      : entryContext?.applicable_map?.pins.length || 0;
                    return count > 0 ? (
                      <span style={{ fontSize: 11, opacity: 0.8 }}>({count})</span>
                    ) : null;
                  })()}
                </button>

                <button
                  type="button"
                  className={`btn btn-sm ${sidePanelOpen && sideTab === 'related' ? 'btn-active-accent' : ''}`}
                  onClick={() => toggleSidePanelTab('related')}
                  title={sidePanelOpen && sideTab === 'related' ? 'Collapse Related Web' : 'Open Related Web'}
                >
                  <Network size={13} />
                  Related
                  {entryContext && (
                    <span style={{ fontSize: 11, opacity: 0.8 }}>
                      ({entryContext.ancestors.length +
                        entryContext.children.length +
                        entryContext.outgoing_links.length +
                        entryContext.backlinks.length +
                        entryContext.journal_mentions.length})
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Inline-Editable Document Title */}
            <input
              className="entry-title-input"
              value={activeEntry.title}
              onChange={(e) => {
                setActiveEntry({ ...activeEntry, title: e.target.value });
                setDirtyEntry(true);
              }}
              placeholder="Entry Title..."
            />

            {/* Slim Inline Metadata Summary when Details Drawer is Collapsed */}
            {!detailsOpen && (
              <div className="entry-summary-strip">
                <span className={`kind-badge kind-${activeEntry.kind}`}>{activeEntry.kind}</span>
                <span className="entry-summary-tag">{activeEntry.visibility}</span>
                {Object.entries(activeEntry.properties || {})
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([k, v]) => (
                    <span key={k} className="entry-summary-tag">
                      <strong>{k}:</strong> {v}
                    </span>
                  ))}
              </div>
            )}

            {/* Collapsible Metadata & Properties Drawer */}
            {detailsOpen && (
              <div className="details-drawer">
                <div className="details-meta-row">
                  <select
                    className="meta-select"
                    value={activeEntry.kind}
                    onChange={(e) => {
                      setActiveEntry({ ...activeEntry, kind: e.target.value as EntryKind });
                      setDirtyEntry(true);
                    }}
                  >
                    <option value="lore">Lore</option>
                    <option value="location">Location</option>
                    <option value="character">Character</option>
                    <option value="objective">Objective</option>
                    <option value="other">Other</option>
                  </select>

                  <select
                    className="meta-select"
                    value={activeEntry.visibility}
                    onChange={(e) => {
                      setActiveEntry({ ...activeEntry, visibility: e.target.value as Visibility });
                      setDirtyEntry(true);
                    }}
                  >
                    <option value="private">Private</option>
                    <option value="shared">Shared (Player-Ready)</option>
                  </select>

                  <select
                    className="meta-select"
                    value={activeEntry.parent_id || ''}
                    onChange={(e) => void handleMoveParent(e.target.value)}
                    title="Parent Entry"
                  >
                    <option value="">Parent: Root</option>
                    {entries
                      .filter((e) => e.id !== activeEntry.id)
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          Parent: {e.title}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <form
                    onSubmit={handleAddProperty}
                    style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
                  >
                    <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
                      Properties:
                    </span>
                    <select
                      className="meta-select"
                      value={selectedPropKey}
                      onChange={(e) => setSelectedPropKey(e.target.value)}
                      aria-label="Property Key"
                    >
                      {propertyKeys.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                      <option value="__custom__">+ Add new key...</option>
                    </select>
                    {selectedPropKey === '__custom__' && (
                      <input
                        className="meta-input"
                        placeholder="New property name (lowercase)..."
                        value={customPropKey}
                        onChange={(e) => setCustomPropKey(e.target.value)}
                        autoFocus
                      />
                    )}
                    <input
                      className="meta-input"
                      placeholder="Value"
                      value={propVal}
                      onChange={(e) => setPropVal(e.target.value)}
                    />
                    <button type="submit" className="btn btn-sm">
                      <Plus size={12} /> Set
                    </button>
                  </form>
                  {Object.keys(activeEntry.properties || {}).length > 0 && (
                    <div className="props-grid">
                      {Object.entries(activeEntry.properties)
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([k, v]) => (
                          <span key={k} className="prop-chip">
                            <strong>{k}:</strong> {v}
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ padding: 0, border: 'none' }}
                              onClick={() => handleRemoveProperty(k)}
                              title="Remove property"
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Centered Rich Tiptap Editor with [[ Autocomplete */}
            <WikiEditor
              docKey={activeEntry.id}
              worldId={worldId}
              value={activeEntry.content_md}
              entries={entries}
              onChange={(md) => {
                setActiveEntry((prev) => (prev ? { ...prev, content_md: md } : prev));
                setDirtyEntry(true);
              }}
              onNavigateEntry={onNavigateEntry}
            />
          </div>
        ) : (
          <div style={{ textAlign: 'center', paddingTop: 80 }}>
            <Globe2 size={36} style={{ opacity: 0.35, marginBottom: 10 }} />
            <p className="muted">Select an entry from the Wiki Tree or create a new one.</p>
          </div>
        )}
      </main>

      {/* Hidden file input for attaching/replacing maps */}
      <input
        ref={mapUploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        style={{ display: 'none' }}
        onChange={handleUploadMap}
      />

      {/* Collapsible & Draggable Right-Hand Panel: Map | Related Web */}
      {sidePanelOpen && activeEntry && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize editor and side panel"
            className={`split-resizer ${draggingSidePanel ? 'dragging' : ''}`}
            onMouseDown={startSidePanelResize}
            onDoubleClick={resetSidePanelPct}
            title="Drag to resize • Double-click to reset"
          />
          <aside className="global-map-panel" style={{ flexBasis: `${sidePanelPct}%` }}>
            <EntrySidePanel
              worldId={worldId}
              entry={activeEntry}
              context={entryContext}
              entries={entries}
              entryPins={entryPins}
              activeTab={sideTab}
              uploadingMap={uploadingMap}
              onChangeTab={setSideTab}
              onClose={closeSidePanel}
              onRequestUploadMap={requestUploadMap}
              onDetachMap={() => void handleDetachMap()}
              onPinsChanged={handlePinsChanged}
              onEntryCreated={() => void onEntriesChanged()}
              onNavigateEntry={onNavigateEntry}
              onOpenJournal={onOpenJournal}
            />
          </aside>
        </>
      )}
    </div>
  );
};
