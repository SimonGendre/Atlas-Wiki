import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  FileDown,
  Globe2,
  Map as MapIcon,
  Network,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { Entry, EntryContext, EntryKind, EntrySummary, MapPin, Visibility } from '../types';
import { api } from '../api';
import { markdownToHtml } from '../markdown';
import { useSaveShortcut, useSplitResize, useViewportMode } from '../hooks/useWorkspaceHelpers';
import { WikiEditor } from './WikiEditor';
import { EntrySidePanel, type SidePanelTab } from './EntrySidePanel';
import { ParentTreeSelector } from './ParentTreeSelector';
import { ActionMenu, type ActionMenuItem } from './ActionMenu';
import { useDialog } from './DialogProvider';

interface EntryWorkspaceProps {
  worldId: string;
  section: 'wiki' | 'maps';
  selectedEntryId: string | null;
  entries: EntrySummary[];
  propertyKeys: string[];
  reloadNonce: number;
  autoEditEntryId?: string | null;
  openMapTrigger?: number;
  onConsumeAutoEditEntry?: () => void;
  onCreateChildEntry?: (parentId: string) => void;
  onEntriesChanged: () => Promise<void> | void;
  onPropertyKeysChanged: () => Promise<void> | void;
  onEntryDeleted: () => Promise<void> | void;
  onNavigateEntry: (entryId: string) => void;
  onOpenJournal: (journalId: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onEditingChange?: (editing: boolean) => void;
}

export const EntryWorkspace: React.FC<EntryWorkspaceProps> = ({
  worldId,
  section,
  selectedEntryId,
  entries,
  propertyKeys,
  reloadNonce,
  autoEditEntryId,
  openMapTrigger = 0,
  onConsumeAutoEditEntry,
  onCreateChildEntry,
  onEntriesChanged,
  onPropertyKeysChanged,
  onEntryDeleted,
  onNavigateEntry,
  onOpenJournal,
  onDirtyChange,
  onEditingChange,
}) => {
  const { confirm, notify } = useDialog();
  const viewport = useViewportMode();
  const isCompactRef = useRef(viewport.isCompact);
  isCompactRef.current = viewport.isCompact;
  const [activeEntry, setActiveEntry] = useState<Entry | null>(null);
  const [savedEntry, setSavedEntry] = useState<Entry | null>(null);
  const [entryContext, setEntryContext] = useState<EntryContext | null>(null);
  const [entryPins, setEntryPins] = useState<MapPin[]>([]);
  const [isEditing, setIsEditing] = useState(false);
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
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const lastLoadedEntryIdRef = useRef<string | null>(null);
  const lastAutoSideEntryIdRef = useRef<string | null>(null);
  const userCollapsedSidePanelRef = useRef<boolean>(false);
  const loadReqIdRef = useRef<number>(0);
  const activeEntryRef = useRef<Entry | null>(null);
  activeEntryRef.current = activeEntry;
  const autoEditEntryIdRef = useRef<string | null | undefined>(autoEditEntryId);
  autoEditEntryIdRef.current = autoEditEntryId;
  const onConsumeAutoEditEntryRef = useRef(onConsumeAutoEditEntry);
  onConsumeAutoEditEntryRef.current = onConsumeAutoEditEntry;

  const {
    panelPct: sidePanelPct,
    dragging: draggingSidePanel,
    stageRef: globalStageRef,
    startResize: startSidePanelResize,
    resetPct: resetSidePanelPct,
  } = useSplitResize({
    initialPct: viewport.mode === 'tablet' ? 56 : 44,
    minPct: viewport.mode === 'tablet' ? 32 : 22,
    maxPct: viewport.mode === 'tablet' ? 92 : 72,
  });

  useEffect(() => {
    onDirtyChange(dirtyEntry);
  }, [dirtyEntry, onDirtyChange]);

  useEffect(() => {
    return () => onDirtyChange(false);
  }, [onDirtyChange]);

  useEffect(() => {
    onEditingChange?.(isEditing);
  }, [isEditing, onEditingChange]);

  useEffect(() => {
    return () => onEditingChange?.(false);
  }, [onEditingChange]);

  // Close side panel automatically when transitioning from desktop to compact viewport
  const prevCompactRef = useRef(viewport.isCompact);
  useEffect(() => {
    if (!prevCompactRef.current && viewport.isCompact) {
      setSidePanelOpen(false);
    }
    prevCompactRef.current = viewport.isCompact;
  }, [viewport.isCompact]);

  // Close compact side sheet on Escape key
  useEffect(() => {
    if (!viewport.isCompact || !sidePanelOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidePanelOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewport.isCompact, sidePanelOpen]);

  // Keep property selector synced with available world property keys
  useEffect(() => {
    setSelectedPropKey((cur) => {
      if (cur && (cur === '__custom__' || propertyKeys.includes(cur))) return cur;
      return propertyKeys[0] || '__custom__';
    });
  }, [propertyKeys]);

  const titleLookup = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of entries) map[e.id] = e.title;
    return map;
  }, [entries]);

  const renderedReadingHtml = useMemo(() => {
    if (!activeEntry || isEditing) return '';
    return markdownToHtml(activeEntry.content_md, titleLookup);
  }, [activeEntry, isEditing, titleLookup]);

  // Show live breadcrumb preview if parent is changed in Edit mode before saving
  const displayedAncestors = useMemo(() => {
    if (!activeEntry) return [];
    const draftParent = activeEntry.parent_id || null;
    const persistedParent = savedEntry?.parent_id || null;
    if (!isEditing || draftParent === persistedParent) {
      return entryContext?.ancestors || [];
    }
    const byId = new Map<string, EntrySummary>();
    for (const e of entries) byId.set(e.id, e);

    const chain: EntrySummary[] = [];
    const visited = new Set<string>([activeEntry.id]);
    let cur: string | null | undefined = draftParent;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const item = byId.get(cur);
      if (!item) break;
      chain.unshift(item);
      cur = item.parent_id;
    }
    return chain;
  }, [activeEntry, savedEntry, isEditing, entryContext, entries]);

  const loadActiveEntry = useCallback(async (entryId: string | null) => {
    const reqId = ++loadReqIdRef.current;
    if (!entryId) {
      lastLoadedEntryIdRef.current = null;
      lastAutoSideEntryIdRef.current = null;
      setActiveEntry(null);
      setSavedEntry(null);
      setEntryContext(null);
      setEntryPins([]);
      setDirtyEntry(false);
      setIsEditing(false);
      setDetailsOpen(false);
      setSidePanelOpen(false);
      return;
    }

    try {
      const [entry, ctx] = await Promise.all([api.getEntry(entryId), api.getEntryContext(entryId)]);
      if (reqId !== loadReqIdRef.current) return;

      const pins = entry.map_asset_id ? await api.listEntryPins(entry.id) : [];
      if (reqId !== loadReqIdRef.current) return;

      const isNewSelection = lastLoadedEntryIdRef.current !== entry.id;
      lastLoadedEntryIdRef.current = entry.id;

      setActiveEntry(entry);
      setSavedEntry(entry);
      setEntryContext(ctx);
      setEntryPins(pins);
      setDirtyEntry(false);

      if (isNewSelection) {
        if (autoEditEntryIdRef.current === entry.id) {
          setIsEditing(true);
          setDetailsOpen(true);
          onConsumeAutoEditEntryRef.current?.();
          window.requestAnimationFrame(() => {
            titleInputRef.current?.focus();
            titleInputRef.current?.select();
          });
        } else {
          setIsEditing(false);
          setDetailsOpen(false);
        }
      }

      if (lastAutoSideEntryIdRef.current !== entry.id) {
        lastAutoSideEntryIdRef.current = entry.id;
        const hasDirectMap = Boolean(entry.map_asset_id);
        setSideTab(hasDirectMap ? 'map' : 'related');
        if (!isCompactRef.current && !userCollapsedSidePanelRef.current) {
          setSidePanelOpen(true);
        }
      }
    } catch {
      if (reqId !== loadReqIdRef.current) return;
      lastLoadedEntryIdRef.current = null;
      setActiveEntry(null);
      setSavedEntry(null);
      setEntryContext(null);
      setEntryPins([]);
      setDirtyEntry(false);
      setIsEditing(false);
      setDetailsOpen(false);
    }
  }, []);

  useEffect(() => {
    void loadActiveEntry(selectedEntryId);
  }, [selectedEntryId, reloadNonce, loadActiveEntry]);

  // Open the collapsible Map panel automatically when browsing from the Maps sidebar tab on desktop
  useEffect(() => {
    if (section === 'maps' && !viewport.isCompact) {
      userCollapsedSidePanelRef.current = false;
      setSideTab('map');
      setSidePanelOpen(true);
    }
  }, [section, viewport.isCompact]);

  // Explicit request from mobile Maps directory to open the Map sheet directly
  const lastOpenMapTriggerRef = useRef(openMapTrigger);
  useEffect(() => {
    if (openMapTrigger > lastOpenMapTriggerRef.current) {
      lastOpenMapTriggerRef.current = openMapTrigger;
      setSideTab('map');
      setSidePanelOpen(true);
    }
  }, [openMapTrigger]);

  const handleEnterEditMode = useCallback(() => {
    if (!activeEntry) return;
    setIsEditing(true);
    setDetailsOpen(true);
  }, [activeEntry]);

  const handleSaveEntry = useCallback(
    async (exitAfterSave = false): Promise<boolean> => {
      if (!activeEntry) return false;
      setSavingEntry(true);
      try {
        const draftParentId = activeEntry.parent_id || null;
        const persistedParentId = savedEntry?.parent_id || null;
        if (draftParentId !== persistedParentId) {
          await api.moveEntry(activeEntry.id, draftParentId);
        }

        const updated = await api.updateEntry(activeEntry.id, {
          title: activeEntry.title,
          kind: activeEntry.kind,
          content_md: activeEntry.content_md,
          properties: activeEntry.properties,
          visibility: activeEntry.visibility,
        });
        setActiveEntry(updated);
        setSavedEntry(updated);
        setDirtyEntry(false);
        if (exitAfterSave) {
          setIsEditing(false);
          setDetailsOpen(false);
        }
        await Promise.all([onEntriesChanged(), loadActiveEntry(updated.id)]);
        return true;
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Save failed', 'error');
        return false;
      } finally {
        setSavingEntry(false);
      }
    },
    [activeEntry, savedEntry, loadActiveEntry, notify, onEntriesChanged]
  );

  const handleDoneEditing = useCallback(async () => {
    if (!activeEntry || savingEntry) return;
    if (dirtyEntry) {
      await handleSaveEntry(true);
    } else {
      setIsEditing(false);
      setDetailsOpen(false);
    }
  }, [activeEntry, savingEntry, dirtyEntry, handleSaveEntry]);

  const handleCancelEditing = useCallback(async () => {
    if (savingEntry) return;
    if (dirtyEntry) {
      const confirmed = await confirm({
        title: 'Discard unsaved changes?',
        message: 'Your edits to this entry have not been saved yet.',
        confirmLabel: 'Yes, Discard',
        cancelLabel: 'No',
        danger: true,
      });
      if (!confirmed) return;
    }
    if (savedEntry) {
      setActiveEntry(savedEntry);
    }
    setDirtyEntry(false);
    setIsEditing(false);
    setDetailsOpen(false);
  }, [confirm, dirtyEntry, savedEntry, savingEntry]);

  useSaveShortcut(Boolean(activeEntry && isEditing && dirtyEntry && !savingEntry), () => {
    void handleSaveEntry(false);
  });

  const handleChangeParent = (newParentId: string | null) => {
    if (!activeEntry) return;
    const normalized = newParentId || null;
    if ((activeEntry.parent_id || null) === normalized) return;
    setActiveEntry({ ...activeEntry, parent_id: normalized });
    setDirtyEntry(true);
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
      setIsEditing(false);
      setDetailsOpen(false);
      await onEntryDeleted();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const refreshContextAndPins = useCallback(async (entryId: string, hasMap: boolean) => {
    const reqId = loadReqIdRef.current;
    try {
      const [ctx, pins] = await Promise.all([
        api.getEntryContext(entryId),
        hasMap ? api.listEntryPins(entryId) : Promise.resolve<MapPin[]>([]),
      ]);
      if (reqId !== loadReqIdRef.current || activeEntryRef.current?.id !== entryId) return;
      setEntryContext(ctx);
      setEntryPins(pins);
    } catch {
      // keep existing state if refresh fails transiently
    }
  }, []);

  const handleUploadMap = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || !activeEntry) return;
    setUploadingMap(true);
    try {
      const updated = await api.attachEntryMap(activeEntry.id, file);
      setActiveEntry((prev) =>
        prev && prev.id === updated.id
          ? { ...prev, map_asset_id: updated.map_asset_id, map_asset: updated.map_asset }
          : prev
      );
      setSavedEntry((prev) =>
        prev && prev.id === updated.id
          ? { ...prev, map_asset_id: updated.map_asset_id, map_asset: updated.map_asset }
          : prev
      );
      userCollapsedSidePanelRef.current = false;
      setSideTab('map');
      setSidePanelOpen(true);
      await Promise.all([
        onEntriesChanged(),
        refreshContextAndPins(updated.id, Boolean(updated.map_asset_id)),
      ]);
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
      setActiveEntry((prev) =>
        prev && prev.id === current.id
          ? { ...prev, map_asset_id: null, map_asset: null }
          : prev
      );
      setSavedEntry((prev) =>
        prev && prev.id === current.id
          ? { ...prev, map_asset_id: null, map_asset: null }
          : prev
      );
      await Promise.all([onEntriesChanged(), refreshContextAndPins(current.id, false)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove map', 'error');
    }
  }, [confirm, notify, onEntriesChanged, refreshContextAndPins]);

  const handlePinsChanged = useCallback(async () => {
    const current = activeEntryRef.current;
    if (!current) return;
    await refreshContextAndPins(current.id, Boolean(current.map_asset_id));
  }, [refreshContextAndPins]);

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

  const handleReadingBodyClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    const target = ev.target as HTMLElement | null;
    const linkEl = target?.closest?.('[data-wikilink-id]') as HTMLElement | null;
    if (!linkEl) return;
    const entryId = linkEl.getAttribute('data-wikilink-id');
    if (entryId) {
      ev.preventDefault();
      onNavigateEntry(entryId);
    }
  };

  const toggleSidePanelTab = (tab: SidePanelTab) => {
    if (sidePanelOpen && sideTab === tab) {
      if (!viewport.isCompact) {
        userCollapsedSidePanelRef.current = true;
      }
      setSidePanelOpen(false);
    } else {
      if (!viewport.isCompact) {
        userCollapsedSidePanelRef.current = false;
      }
      setSideTab(tab);
      setSidePanelOpen(true);
    }
  };

  const closeSidePanel = useCallback(() => {
    if (!isCompactRef.current) {
      userCollapsedSidePanelRef.current = true;
    }
    setSidePanelOpen(false);
  }, []);

  const handleSideNavigateEntry = useCallback(
    (entryId: string) => {
      if (isCompactRef.current) setSidePanelOpen(false);
      onNavigateEntry(entryId);
    },
    [onNavigateEntry]
  );

  const handleSideOpenJournal = useCallback(
    (journalId: string) => {
      if (isCompactRef.current) setSidePanelOpen(false);
      onOpenJournal(journalId);
    },
    [onOpenJournal]
  );

  const requestUploadMap = useCallback(() => {
    mapUploadInputRef.current?.click();
  }, []);

  const sortedProperties = useMemo(() => {
    if (!activeEntry) return [];
    return Object.entries(activeEntry.properties || {}).sort(([a], [b]) => a.localeCompare(b));
  }, [activeEntry]);

  return (
    <div ref={globalStageRef} className="global-stage">
      <main className="workspace">
        {activeEntry ? (
          <div className="editor-container">
            {/* Compact Entry Action Bar */}
            <div className="entry-header-bar">
              <div className="entry-header-left">
                {viewport.isPhone ? (
                  displayedAncestors.length > 0 ? (
                    <button
                      type="button"
                      className="btn btn-sm mobile-parent-chip"
                      onClick={() => onNavigateEntry(displayedAncestors[displayedAncestors.length - 1].id)}
                      title={`Go to parent: ${displayedAncestors[displayedAncestors.length - 1].title}`}
                    >
                      <ArrowLeft size={13} />
                      <span>{displayedAncestors[displayedAncestors.length - 1].title}</span>
                    </button>
                  ) : (
                    <span className={`kind-badge kind-${activeEntry.kind}`}>{activeEntry.kind}</span>
                  )
                ) : (
                  <nav className="breadcrumbs" style={{ marginBottom: 0 }} aria-label="Entry hierarchy">
                    {displayedAncestors.map((anc) => (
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
                )}

                {isEditing && !viewport.isPhone && (
                  <button
                    type="button"
                    className={`btn btn-sm ${detailsOpen ? 'active' : ''}`}
                    onClick={() => setDetailsOpen((o) => !o)}
                    title="Toggle metadata, hierarchy, and properties"
                  >
                    <SlidersHorizontal size={12} />
                    Details
                    {sortedProperties.length > 0 && (
                      <span className="muted" style={{ fontSize: 11 }}>
                        ({sortedProperties.length})
                      </span>
                    )}
                    {detailsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                )}
              </div>

              <div className="entry-header-right">
                {isEditing ? (
                  <>
                    {viewport.isPhone && (
                      <button
                        type="button"
                        className={`btn btn-sm ${detailsOpen ? 'active' : ''}`}
                        onClick={() => setDetailsOpen((o) => !o)}
                        title="Toggle metadata, hierarchy, and properties"
                      >
                        <SlidersHorizontal size={13} />
                        Details
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={savingEntry}
                      onClick={() => void handleCancelEditing()}
                      title="Discard edits and return to reading view"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={savingEntry}
                      onClick={() => void handleDoneEditing()}
                      title={dirtyEntry ? 'Save changes and finish editing (Ctrl/Cmd+S to save in place)' : 'Finish editing'}
                    >
                      <Check size={13} />
                      {savingEntry ? 'Saving...' : 'Done'}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleEnterEditMode}
                      title="Edit this entry"
                    >
                      <Pencil size={13} /> Edit
                    </button>

                    {!viewport.isPhone && (
                      <a
                        className="btn btn-sm"
                        href={api.entryPdfUrl(activeEntry.id)}
                        style={{ textDecoration: 'none' }}
                        title="Download print-ready A4 PDF of this entry"
                      >
                        <FileDown size={13} /> PDF
                      </a>
                    )}
                  </>
                )}

                {!viewport.isPhone && (
                  <button
                    type="button"
                    className="btn btn-icon btn-danger"
                    onClick={() => void handleDeleteEntry()}
                    title="Delete Entry"
                    aria-label="Delete Entry"
                  >
                    <Trash2 size={14} />
                  </button>
                )}

                {(!viewport.isPhone || !isEditing) && (
                  <>
                    <button
                      type="button"
                      className={`btn btn-sm ${sidePanelOpen && sideTab === 'map' ? 'btn-active-accent' : ''}`}
                      onClick={() => toggleSidePanelTab('map')}
                      title={sidePanelOpen && sideTab === 'map' ? 'Collapse Map Panel' : 'Open Map Panel'}
                    >
                      <MapIcon size={13} />
                      {!viewport.isPhone && 'Map'}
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
                      {!viewport.isPhone && 'Related'}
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
                  </>
                )}

                {viewport.isPhone && !isEditing && (
                  <ActionMenu
                    label="Entry actions"
                    items={[
                      ...(onCreateChildEntry
                        ? [
                            {
                              id: 'add-child',
                              label: 'Add Child Entry',
                              icon: <Plus size={15} />,
                              onSelect: () => onCreateChildEntry(activeEntry.id),
                            } as ActionMenuItem,
                          ]
                        : []),
                      {
                        id: 'export-pdf',
                        label: 'Export PDF',
                        icon: <FileDown size={15} />,
                        href: api.entryPdfUrl(activeEntry.id),
                      },
                      {
                        id: 'delete-entry',
                        label: 'Delete Entry',
                        icon: <Trash2 size={15} />,
                        danger: true,
                        onSelect: () => void handleDeleteEntry(),
                      },
                    ]}
                  />
                )}
              </div>
            </div>

            {/* Document Title: Static heading in View mode, editable input in Edit mode */}
            {isEditing ? (
              <input
                ref={titleInputRef}
                className="entry-title-input"
                value={activeEntry.title}
                onChange={(e) => {
                  setActiveEntry({ ...activeEntry, title: e.target.value });
                  setDirtyEntry(true);
                }}
                placeholder="Entry Title..."
              />
            ) : (
              <h1 className="entry-title-display">{activeEntry.title || 'Untitled'}</h1>
            )}

            {/* Slim Inline Metadata Summary (always shown in View mode, or in Edit mode when Details is collapsed) */}
            {(!isEditing || !detailsOpen) && (
              <div className="entry-summary-strip">
                <span className={`kind-badge kind-${activeEntry.kind}`}>{activeEntry.kind}</span>
                <span className="entry-summary-tag">{activeEntry.visibility}</span>
                {sortedProperties.map(([k, v]) => (
                  <span key={k} className="entry-summary-tag">
                    <strong>{k}:</strong> {v}
                  </span>
                ))}
              </div>
            )}

            {/* Collapsible Metadata, Hierarchy & Properties Drawer (Edit mode) */}
            {isEditing && detailsOpen && (
              <div className="details-drawer">
                <div className="details-meta-grid">
                  <div className="details-field details-field-parent">
                    <span className="details-field-label">Parent Hierarchy</span>
                    <ParentTreeSelector
                      entries={entries}
                      value={activeEntry.parent_id || null}
                      excludeEntryId={activeEntry.id}
                      onChange={handleChangeParent}
                    />
                  </div>

                  <label className="details-field">
                    <span className="details-field-label">Kind</span>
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
                  </label>

                  <label className="details-field">
                    <span className="details-field-label">Visibility</span>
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
                  </label>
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
                  {sortedProperties.length > 0 && (
                    <div className="props-grid">
                      {sortedProperties.map(([k, v]) => (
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

            {/* Read-only Article View vs Rich Tiptap Editor */}
            {isEditing ? (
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
            ) : activeEntry.content_md.trim() ? (
              <div
                className="entry-reading-body"
                onClick={handleReadingBodyClick}
                dangerouslySetInnerHTML={{ __html: renderedReadingHtml }}
              />
            ) : (
              <div className="entry-reading-empty">
                <p className="muted" style={{ margin: 0 }}>
                  This entry has no content yet.
                </p>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleEnterEditMode}
                >
                  <Pencil size={12} /> Start writing
                </button>
              </div>
            )}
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

      {/* Collapsible & Draggable Right-Hand Panel (Desktop) / Overlay Sheet (Phone & Tablet) */}
      {sidePanelOpen && activeEntry && (
        <>
          {viewport.isCompact ? (
            <div
              className="side-sheet-backdrop"
              onClick={closeSidePanel}
              aria-hidden="true"
            />
          ) : (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize editor and side panel"
              className={`split-resizer ${draggingSidePanel ? 'dragging' : ''}`}
              onPointerDown={startSidePanelResize}
              onDoubleClick={resetSidePanelPct}
              title="Drag to resize • Double-click to reset"
            />
          )}
          <aside
            className={`global-map-panel ${viewport.isCompact ? 'side-panel-sheet' : ''}`}
            style={
              viewport.isPhone
                ? undefined
                : viewport.isCompact
                  ? { width: `${sidePanelPct}%` }
                  : { flexBasis: `${sidePanelPct}%` }
            }
          >
            {viewport.mode === 'tablet' && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize side panel"
                className={`side-sheet-resizer ${draggingSidePanel ? 'dragging' : ''}`}
                onPointerDown={startSidePanelResize}
                onDoubleClick={resetSidePanelPct}
                title="Drag to resize • Double-click to reset"
              />
            )}
            <EntrySidePanel
              worldId={worldId}
              entry={activeEntry}
              context={entryContext}
              entries={entries}
              entryPins={entryPins}
              activeTab={sideTab}
              uploadingMap={uploadingMap}
              isCompact={viewport.isCompact}
              onChangeTab={setSideTab}
              onClose={closeSidePanel}
              onRequestUploadMap={requestUploadMap}
              onDetachMap={() => void handleDetachMap()}
              onPinsChanged={handlePinsChanged}
              onEntryCreated={() => void onEntriesChanged()}
              onNavigateEntry={handleSideNavigateEntry}
              onOpenJournal={handleSideOpenJournal}
            />
          </aside>
        </>
      )}
    </div>
  );
};
