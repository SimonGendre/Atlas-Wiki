import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  FileDown,
  Link2,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { EntrySummary, Journal, Visibility } from '../types';
import { api } from '../api';
import { extractWikilinkIds, markdownToHtml, stripMarkdownExcerpt } from '../markdown';
import { useSaveShortcut, useSplitResize, useViewportMode } from '../hooks/useWorkspaceHelpers';
import { WikiEditor } from './WikiEditor';
import { ActionMenu } from './ActionMenu';
import { useDialog } from './DialogProvider';

interface JournalViewProps {
  worldId: string;
  entries: EntrySummary[];
  initialJournalId?: string | null;
  onSelectJournalId?: (journalId: string | null) => void;
  onNavigateEntry: (entryId: string) => void;
  onJournalsMutated: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onEditingChange?: (editing: boolean) => void;
}

export const JournalView: React.FC<JournalViewProps> = ({
  worldId,
  entries,
  initialJournalId,
  onSelectJournalId,
  onNavigateEntry,
  onJournalsMutated,
  onDirtyChange,
  onEditingChange,
}) => {
  const { confirm, notify } = useDialog();
  const viewport = useViewportMode();
  const isCompactRef = useRef(viewport.isCompact);
  isCompactRef.current = viewport.isCompact;
  const [journals, setJournals] = useState<Journal[]>([]);
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const [active, setActive] = useState<Journal | null>(null);
  const [savedJournal, setSavedJournal] = useState<Journal | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refsOpen, setRefsOpen] = useState(false);

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoJournalIdRef = useRef<string | null>(null);
  const lastModeJournalIdRef = useRef<string | null>(null);
  const autoEditJournalIdRef = useRef<string | null>(null);
  const fetchReqIdRef = useRef(0);
  const initialJournalIdRef = useRef(initialJournalId);
  initialJournalIdRef.current = initialJournalId;

  const {
    panelPct: refsPanelPct,
    dragging: draggingRefs,
    stageRef,
    startResize: startResizeRefs,
    resetPct: resetRefsPanelPct,
  } = useSplitResize({
    initialPct: viewport.mode === 'tablet' ? 50 : 34,
    minPct: viewport.mode === 'tablet' ? 32 : 22,
    maxPct: viewport.mode === 'tablet' ? 92 : 55,
  });

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    return () => onDirtyChange?.(false);
  }, [onDirtyChange]);

  useEffect(() => {
    onEditingChange?.(isEditing);
  }, [isEditing, onEditingChange]);

  useEffect(() => {
    return () => onEditingChange?.(false);
  }, [onEditingChange]);

  // Close compact references sheet on Escape or desktop->compact transition
  const prevCompactRef = useRef(viewport.isCompact);
  useEffect(() => {
    if (!prevCompactRef.current && viewport.isCompact) {
      setRefsOpen(false);
    }
    prevCompactRef.current = viewport.isCompact;
  }, [viewport.isCompact]);

  useEffect(() => {
    if (!viewport.isCompact || !refsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRefsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewport.isCompact, refsOpen]);

  const titleLookup = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of entries) map[e.id] = e.title;
    return map;
  }, [entries]);

  const renderedReadingHtml = useMemo(() => {
    if (!active || isEditing) return '';
    return markdownToHtml(active.content_md, titleLookup);
  }, [active, isEditing, titleLookup]);

  const selectActive = useCallback(
    (j: Journal | null) => {
      setActive(j);
      setSavedJournal(j);
      setDirty(false);
      if (!j) {
        lastModeJournalIdRef.current = null;
        setIsEditing(false);
        setDetailsOpen(false);
      }
      onSelectJournalId?.(j ? j.id : null);
    },
    [onSelectJournalId]
  );

  const loadJournals = useCallback(
    async (sortOrder: 'desc' | 'asc' = order) => {
      const reqId = ++fetchReqIdRef.current;
      const list = await api.listJournals(worldId, sortOrder);
      if (reqId !== fetchReqIdRef.current) return;
      setJournals(list);
      const targetId = initialJournalIdRef.current;
      setActive((cur) => {
        const desiredId = targetId || cur?.id || null;
        if (!desiredId) return null;
        const found = list.find((j) => j.id === desiredId) || null;
        if (found) setSavedJournal(found);
        return found;
      });
      setDirty(false);
    },
    [worldId, order]
  );

  useEffect(() => {
    void loadJournals(order);
  }, [loadJournals, order]);

  // Sync active journal from URL/sidebar selection without re-fetching the entire list
  useEffect(() => {
    if (!initialJournalId) {
      setActive((cur) => (cur ? null : cur));
      setSavedJournal(null);
      setDirty(false);
      return;
    }
    setActive((cur) => {
      if (cur?.id === initialJournalId) return cur;
      const found = journals.find((j) => j.id === initialJournalId) || null;
      if (found) {
        setSavedJournal(found);
        setDirty(false);
      }
      return found;
    });
  }, [initialJournalId, journals]);

  // Reset View/Edit mode when switching to a different session journal
  useEffect(() => {
    if (!active) {
      lastModeJournalIdRef.current = null;
      setIsEditing(false);
      setDetailsOpen(false);
      return;
    }
    if (lastModeJournalIdRef.current !== active.id) {
      lastModeJournalIdRef.current = active.id;
      if (autoEditJournalIdRef.current === active.id) {
        autoEditJournalIdRef.current = null;
        setIsEditing(true);
        setDetailsOpen(true);
        window.requestAnimationFrame(() => {
          titleInputRef.current?.focus();
          titleInputRef.current?.select();
        });
      } else {
        setIsEditing(false);
        setDetailsOpen(false);
      }
    }
  }, [active]);

  // Compute live referenced entries from saved mentions + in-editor [[entry:...]] links
  const referencedEntries = useMemo(() => {
    if (!active) return [];
    const byId = new Map<string, EntrySummary>();
    for (const e of entries) byId.set(e.id, e);
    for (const m of active.mentions || []) {
      if (!byId.has(m.id)) byId.set(m.id, m);
    }

    const ordered: EntrySummary[] = [];
    const seen = new Set<string>();
    for (const id of extractWikilinkIds(active.content_md || '')) {
      const entry = byId.get(id);
      if (entry && !seen.has(id)) {
        seen.add(id);
        ordered.push(entry);
      }
    }
    for (const m of active.mentions || []) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        ordered.push(m);
      }
    }
    return ordered;
  }, [active, entries]);

  // Auto-open References panel on desktop when opening a journal that has references
  useEffect(() => {
    if (!active) {
      lastAutoJournalIdRef.current = null;
      setRefsOpen(false);
      return;
    }
    if (lastAutoJournalIdRef.current !== active.id) {
      lastAutoJournalIdRef.current = active.id;
      setRefsOpen(!isCompactRef.current && (active.mentions?.length || 0) > 0);
    }
  }, [active]);

  const handleEnterEditMode = useCallback(() => {
    if (!active) return;
    setIsEditing(true);
    setDetailsOpen(true);
  }, [active]);

  const handleCreate = async () => {
    try {
      const created = await api.createJournal(worldId, {
        title: 'New Session Recap',
        content_md: '',
      });
      autoEditJournalIdRef.current = created.id;
      await loadJournals();
      selectActive(created);
      onJournalsMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create session', 'error');
    }
  };

  const handleSave = useCallback(
    async (exitAfterSave = false): Promise<boolean> => {
      if (!active) return false;
      setSaving(true);
      try {
        const updated = await api.updateJournal(active.id, {
          session_num: active.session_num,
          title: active.title,
          real_date: active.real_date,
          in_world_date: active.in_world_date,
          content_md: active.content_md,
          visibility: active.visibility,
        });
        setActive(updated);
        setSavedJournal(updated);
        setDirty(false);
        if (exitAfterSave) {
          setIsEditing(false);
          setDetailsOpen(false);
        }
        await loadJournals();
        onJournalsMutated();
        return true;
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to save session', 'error');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [active, loadJournals, notify, onJournalsMutated]
  );

  const handleDoneEditing = useCallback(async () => {
    if (!active || saving) return;
    if (dirty) {
      await handleSave(true);
    } else {
      setIsEditing(false);
      setDetailsOpen(false);
    }
  }, [active, saving, dirty, handleSave]);

  const handleCancelEditing = useCallback(async () => {
    if (saving) return;
    if (dirty) {
      const confirmed = await confirm({
        title: 'Discard unsaved changes?',
        message: 'Your edits to this session recap have not been saved yet.',
        confirmLabel: 'Yes, Discard',
        cancelLabel: 'No',
        danger: true,
      });
      if (!confirmed) return;
    }
    if (savedJournal) {
      setActive(savedJournal);
    }
    setDirty(false);
    setIsEditing(false);
    setDetailsOpen(false);
  }, [confirm, dirty, savedJournal, saving]);

  const handleBackToList = useCallback(async () => {
    if (dirty) {
      const confirmed = await confirm({
        title: 'Discard unsaved changes?',
        message: 'Your edits to this session recap have not been saved yet.',
        confirmLabel: 'Yes, Discard',
        cancelLabel: 'No',
        danger: true,
      });
      if (!confirmed) return;
    }
    selectActive(null);
  }, [confirm, dirty, selectActive]);

  // Cmd/Ctrl+S shortcut inside journal editor saves in place while editing
  useSaveShortcut(Boolean(active && isEditing && dirty && !saving), () => {
    void handleSave(false);
  });

  const handleDelete = async (journal: Journal) => {
    const label = journal.title.trim() || `Session #${journal.session_num}`;
    const confirmed = await confirm({
      title: `Delete "${label}"?`,
      message: `Session #${journal.session_num} and its wiki backlinks will be permanently removed.`,
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'No',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteJournal(journal.id);
      selectActive(null);
      await loadJournals();
      onJournalsMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete session', 'error');
    }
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

  if (active) {
    return (
      <div ref={stageRef} className="global-stage">
        <main className="workspace">
          <div className="editor-container">
            {/* Aligned Journal Header Bar (matches Wiki Entry Header) */}
            <div className="entry-header-bar">
              <div className="entry-header-left">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleBackToList()}
                >
                  <ArrowLeft size={13} /> {viewport.isPhone ? 'Sessions' : 'All Sessions'}
                </button>
                <span className="pill active">
                  {viewport.isPhone ? `#${active.session_num}` : `Session #${active.session_num}`}
                </span>

                {isEditing && !viewport.isPhone && (
                  <button
                    type="button"
                    className={`btn btn-sm ${detailsOpen ? 'active' : ''}`}
                    onClick={() => setDetailsOpen((o) => !o)}
                    title="Toggle session details"
                  >
                    <SlidersHorizontal size={12} />
                    Details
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
                        title="Toggle session details"
                      >
                        <SlidersHorizontal size={13} />
                        Details
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={saving}
                      onClick={() => void handleCancelEditing()}
                      title="Discard edits and return to reading view"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={saving}
                      onClick={() => void handleDoneEditing()}
                      title={
                        dirty
                          ? 'Save changes and finish editing (Ctrl/Cmd+S to save in place)'
                          : 'Finish editing'
                      }
                    >
                      <Check size={13} />
                      {saving ? 'Saving...' : 'Done'}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleEnterEditMode}
                      title="Edit this session recap"
                    >
                      <Pencil size={13} /> Edit
                    </button>

                    {!viewport.isPhone && (
                      <a
                        className="btn btn-sm"
                        href={api.journalPdfUrl(active.id)}
                        style={{ textDecoration: 'none' }}
                        title="Download print-ready PDF of this session recap"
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
                    onClick={() => void handleDelete(active)}
                    title="Delete Session"
                    aria-label="Delete Session"
                  >
                    <Trash2 size={14} />
                  </button>
                )}

                {(!viewport.isPhone || !isEditing) && (
                  <button
                    type="button"
                    className={`btn btn-sm ${refsOpen ? 'btn-active-accent' : ''}`}
                    onClick={() => setRefsOpen((open) => !open)}
                    title={refsOpen ? 'Collapse References Panel' : 'Open References Panel'}
                  >
                    {!viewport.isPhone &&
                      (refsOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />)}
                    <Link2 size={13} />
                    {!viewport.isPhone && 'References'}
                    {referencedEntries.length > 0 && (
                      <span style={{ fontSize: 11, opacity: 0.8 }}>({referencedEntries.length})</span>
                    )}
                  </button>
                )}

                {viewport.isPhone && !isEditing && (
                  <ActionMenu
                    label="Session actions"
                    items={[
                      {
                        id: 'export-pdf',
                        label: 'Export PDF',
                        icon: <FileDown size={15} />,
                        href: api.journalPdfUrl(active.id),
                      },
                      {
                        id: 'delete-session',
                        label: 'Delete Session',
                        icon: <Trash2 size={15} />,
                        danger: true,
                        onSelect: () => void handleDelete(active),
                      },
                    ]}
                  />
                )}
              </div>
            </div>

            {/* Session Title: Static heading in View mode, editable input in Edit mode */}
            {isEditing ? (
              <input
                ref={titleInputRef}
                className="entry-title-input"
                value={active.title}
                onChange={(e) => {
                  setActive({ ...active, title: e.target.value });
                  setDirty(true);
                }}
                placeholder="Session Title..."
              />
            ) : (
              <h1 className="entry-title-display">{active.title || 'Untitled Session'}</h1>
            )}

            {/* Slim Inline Metadata Summary (shown in View mode, or in Edit mode when Details is collapsed) */}
            {(!isEditing || !detailsOpen) && (
              <div className="entry-summary-strip">
                {active.real_date && (
                  <span className="entry-summary-tag">
                    <strong>Date:</strong> {active.real_date}
                  </span>
                )}
                {active.in_world_date && (
                  <span className="entry-summary-tag">
                    <strong>In-World:</strong> {active.in_world_date}
                  </span>
                )}
                <span className="entry-summary-tag">{active.visibility}</span>
              </div>
            )}

            {/* Collapsible Journal Metadata Grid (Edit mode) */}
            {isEditing && detailsOpen && (
              <div className="journal-meta-grid">
                <label className="journal-meta-field journal-meta-num">
                  <span className="journal-meta-label">Session #</span>
                  <input
                    type="number"
                    className="meta-input"
                    min={1}
                    value={active.session_num}
                    onChange={(e) => {
                      setActive({ ...active, session_num: Number(e.target.value) || 1 });
                      setDirty(true);
                    }}
                  />
                </label>

                <label className="journal-meta-field journal-meta-date">
                  <span className="journal-meta-label">Real Date</span>
                  <input
                    type="date"
                    className="meta-input"
                    value={active.real_date}
                    onChange={(e) => {
                      setActive({ ...active, real_date: e.target.value });
                      setDirty(true);
                    }}
                  />
                </label>

                <label className="journal-meta-field journal-meta-inworld">
                  <span className="journal-meta-label">In-World Date</span>
                  <input
                    type="text"
                    className="meta-input"
                    placeholder="e.g. 4th of Frostfall, Year 312"
                    value={active.in_world_date}
                    onChange={(e) => {
                      setActive({ ...active, in_world_date: e.target.value });
                      setDirty(true);
                    }}
                  />
                </label>

                <label className="journal-meta-field journal-meta-vis">
                  <span className="journal-meta-label">Visibility</span>
                  <select
                    className="meta-select"
                    value={active.visibility}
                    onChange={(e) => {
                      setActive({ ...active, visibility: e.target.value as Visibility });
                      setDirty(true);
                    }}
                  >
                    <option value="private">Private</option>
                    <option value="shared">Shared</option>
                  </select>
                </label>
              </div>
            )}

            {/* Read-only Recap View vs Rich Tiptap Editor */}
            {isEditing ? (
              <WikiEditor
                docKey={`journal-${active.id}`}
                worldId={worldId}
                value={active.content_md}
                entries={entries}
                placeholder="Summarize the episode/session. Type [[ to link characters, locations, or objectives..."
                onChange={(md) => {
                  setActive((prev) => (prev ? { ...prev, content_md: md } : prev));
                  setDirty(true);
                }}
                onNavigateEntry={onNavigateEntry}
              />
            ) : active.content_md.trim() ? (
              <div
                className="entry-reading-body"
                onClick={handleReadingBodyClick}
                dangerouslySetInnerHTML={{ __html: renderedReadingHtml }}
              />
            ) : (
              <div className="entry-reading-empty">
                <p className="muted" style={{ margin: 0 }}>
                  This session recap has no content yet.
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
        </main>

        {/* Collapsible & Draggable Right-Hand References Panel (Desktop) / Overlay Sheet (Compact) */}
        {refsOpen && (
          <>
            {viewport.isCompact ? (
              <div
                className="side-sheet-backdrop"
                onClick={() => setRefsOpen(false)}
                aria-hidden="true"
              />
            ) : (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize journal editor and references panel"
                className={`split-resizer ${draggingRefs ? 'dragging' : ''}`}
                onPointerDown={startResizeRefs}
                onDoubleClick={resetRefsPanelPct}
                title="Drag to resize • Double-click to reset"
              />
            )}
            <aside
              className={`global-map-panel journal-refs-panel ${viewport.isCompact ? 'side-panel-sheet' : ''}`}
              style={
                viewport.isPhone
                  ? undefined
                  : viewport.isCompact
                    ? { width: `${refsPanelPct}%` }
                    : { flexBasis: `${refsPanelPct}%` }
              }
            >
              {viewport.mode === 'tablet' && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize references panel"
                  className={`side-sheet-resizer ${draggingRefs ? 'dragging' : ''}`}
                  onPointerDown={startResizeRefs}
                  onDoubleClick={resetRefsPanelPct}
                  title="Drag to resize • Double-click to reset"
                />
              )}
              <div className="global-map-panel-bar">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                  <Link2 size={14} style={{ color: 'var(--accent)' }} />
                  Linked Wiki Entries
                </span>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  onClick={() => setRefsOpen(false)}
                  title={viewport.isCompact ? 'Close References' : 'Collapse References Panel'}
                  aria-label={viewport.isCompact ? 'Close References' : 'Collapse References Panel'}
                >
                  {viewport.isCompact ? <X size={18} /> : <PanelRightClose size={15} />}
                </button>
              </div>

              <div className="side-panel-body">
                <div className="related-panel">
                  <div className="accordion-card">
                    <div className="accordion-trigger" style={{ cursor: 'default' }}>
                      <span className="accordion-trigger-title">
                        <Link2 size={12} />
                        References
                      </span>
                      <span className="accordion-count">{referencedEntries.length}</span>
                    </div>
                    <div className="accordion-body">
                      <div className="related-list">
                        {referencedEntries.length > 0 ? (
                          referencedEntries.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              className="related-item"
                              onClick={() => {
                                if (viewport.isCompact) setRefsOpen(false);
                                onNavigateEntry(item.id);
                              }}
                            >
                              <div className="related-item-row">
                                <strong>{item.title}</strong>
                                <span className={`kind-badge kind-${item.kind}`}>{item.kind}</span>
                              </div>
                              {item.excerpt && <span className="related-item-excerpt">{item.excerpt}</span>}
                            </button>
                          ))
                        ) : (
                          <span className="muted">
                            No wiki entries linked yet. Type <code>[[</code> in the session recap to reference entries.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </aside>
          </>
        )}
      </div>
    );
  }

  return (
    <main className="workspace">
      <div className="journal-stream">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
          <div>
            <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 28, margin: 0 }}>Session Journal</h1>
            <div className="muted">Chronological recaps linked directly into your world wiki.</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
            >
              <ArrowUpDown size={13} /> {order === 'desc' ? 'Newest First' : 'Oldest First'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleCreate}>
              <Plus size={14} /> New Session
            </button>
          </div>
        </div>

        {journals.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: 36 }}>
            <Calendar size={28} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div className="muted">No session recaps yet. Start your chronicle with “New Session”.</div>
          </div>
        ) : (
          journals.map((j) => {
            const cleanExcerpt = stripMarkdownExcerpt(j.content_md, 220);

            return (
              <div key={j.id} className="journal-card" onClick={() => selectActive(j)}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="pill active">Session #{j.session_num}</span>
                    <strong style={{ fontSize: 17, fontFamily: 'var(--font-serif)' }}>{j.title}</strong>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {j.in_world_date ? `${j.in_world_date} · ` : ''}
                    {j.real_date}
                  </div>
                </div>

                {cleanExcerpt && (
                  <p className="muted" style={{ margin: '10px 0 0', lineHeight: 1.55 }}>
                    {cleanExcerpt}
                  </p>
                )}

                {j.mentions && j.mentions.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                    {j.mentions.map((m) => (
                      <span
                        key={m.id}
                        className={`kind-badge kind-${m.kind}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onNavigateEntry(m.id);
                        }}
                      >
                        {m.title}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </main>
  );
};
