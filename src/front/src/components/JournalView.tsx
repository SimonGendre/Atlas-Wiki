import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Calendar,
  Check,
  FileDown,
  Link2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type { EntrySummary, Journal, Visibility } from '../types';
import { api } from '../api';
import { WikiEditor } from './WikiEditor';

const WIKILINK_ID_RE = /\[\[entry:([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\]\]/g;

interface JournalViewProps {
  worldId: string;
  worldName: string;
  entries: EntrySummary[];
  initialJournalId?: string | null;
  onSelectJournalId?: (journalId: string | null) => void;
  onNavigateEntry: (entryId: string) => void;
  onJournalsMutated: () => void;
}

export const JournalView: React.FC<JournalViewProps> = ({
  worldId,
  entries,
  initialJournalId,
  onSelectJournalId,
  onNavigateEntry,
  onJournalsMutated,
}) => {
  const [journals, setJournals] = useState<Journal[]>([]);
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const [active, setActive] = useState<Journal | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refsOpen, setRefsOpen] = useState(false);
  const [refsPanelPct, setRefsPanelPct] = useState<number>(34);
  const [draggingRefs, setDraggingRefs] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lastAutoJournalIdRef = useRef<string | null>(null);

  const selectActive = (j: Journal | null) => {
    setActive(j);
    setDirty(false);
    onSelectJournalId?.(j ? j.id : null);
  };

  const loadJournals = async (sortOrder = order) => {
    const list = await api.listJournals(worldId, sortOrder);
    setJournals(list);
    if (initialJournalId) {
      const found = list.find((j) => j.id === initialJournalId) || null;
      setActive(found);
      setDirty(false);
    } else {
      setActive((cur) => (cur ? list.find((j) => j.id === cur.id) || null : null));
    }
  };

  useEffect(() => {
    void loadJournals(order);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldId, order, initialJournalId]);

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
    const md = active.content_md || '';
    for (const match of md.matchAll(WIKILINK_ID_RE)) {
      const id = match[1];
      if (!seen.has(id)) {
        const entry = byId.get(id);
        if (entry) {
          seen.add(id);
          ordered.push(entry);
        }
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

  // Auto-open References panel when opening a journal that has references (like maps on wiki entries)
  useEffect(() => {
    if (!active) {
      lastAutoJournalIdRef.current = null;
      setRefsOpen(false);
      return;
    }
    if (lastAutoJournalIdRef.current !== active.id) {
      lastAutoJournalIdRef.current = active.id;
      setRefsOpen((active.mentions?.length || 0) > 0);
    }
  }, [active]);

  const handleCreate = async () => {
    try {
      const created = await api.createJournal(worldId, {
        title: 'New Session Recap',
        content_md: '',
      });
      await loadJournals();
      selectActive(created);
      onJournalsMutated();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to create session');
    }
  };

  const handleSave = async () => {
    if (!active) return;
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
      setDirty(false);
      await loadJournals();
      onJournalsMutated();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to save session');
    } finally {
      setSaving(false);
    }
  };

  // Cmd/Ctrl+S shortcut inside journal editor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (active && dirty && !saving) {
          e.preventDefault();
          void handleSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this session journal?')) return;
    await api.deleteJournal(id);
    selectActive(null);
    await loadJournals();
    onJournalsMutated();
  };

  const startResizeRefs = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;

    setDraggingRefs(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEv: MouseEvent) => {
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rightPx = rect.right - moveEv.clientX;
      const pct = Math.max(22, Math.min(55, (rightPx / rect.width) * 100));
      setRefsPanelPct(pct);
    };

    const onUp = () => {
      setDraggingRefs(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (active) {
    return (
      <div ref={stageRef} className="global-stage">
        <main className="workspace">
          <div className="editor-container">
            {/* Aligned Journal Header Bar (matches Wiki Entry Header) */}
            <div className="entry-header-bar">
              <div className="entry-header-left">
                <button type="button" className="btn btn-sm" onClick={() => selectActive(null)}>
                  <ArrowLeft size={13} /> All Sessions
                </button>
                <span className="pill active">Session #{active.session_num}</span>
              </div>

              <div className="entry-header-right">
                {saving ? (
                  <span className="save-status">Saving...</span>
                ) : dirty ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleSave}
                    title="Save session (Ctrl/Cmd+S)"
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
                  href={api.journalPdfUrl(active.id)}
                  style={{ textDecoration: 'none' }}
                  title="Download print-ready PDF of this session recap"
                >
                  <FileDown size={13} /> PDF
                </a>

                <button
                  type="button"
                  className="btn btn-icon btn-danger"
                  onClick={() => handleDelete(active.id)}
                  title="Delete Session"
                  aria-label="Delete Session"
                >
                  <Trash2 size={14} />
                </button>

                <button
                  type="button"
                  className={`btn btn-sm ${refsOpen ? 'btn-active-accent' : ''}`}
                  onClick={() => setRefsOpen((open) => !open)}
                  title={refsOpen ? 'Collapse References Panel' : 'Open References Panel'}
                >
                  {refsOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
                  <Link2 size={13} />
                  References
                  {referencedEntries.length > 0 && (
                    <span style={{ fontSize: 11, opacity: 0.8 }}>({referencedEntries.length})</span>
                  )}
                </button>
              </div>
            </div>

            <input
              className="entry-title-input"
              value={active.title}
              onChange={(e) => {
                setActive({ ...active, title: e.target.value });
                setDirty(true);
              }}
              placeholder="Session Title..."
            />

            {/* Clean, uniformly aligned Journal Metadata Grid */}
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
          </div>
        </main>

        {/* Collapsible & Draggable Right-Hand References Panel (matches Current View Related Web) */}
        {refsOpen && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize journal editor and references panel"
              className={`split-resizer ${draggingRefs ? 'dragging' : ''}`}
              onMouseDown={startResizeRefs}
              onDoubleClick={() => setRefsPanelPct(34)}
              title="Drag to resize • Double-click to reset"
            />
            <aside className="global-map-panel journal-refs-panel" style={{ flexBasis: `${refsPanelPct}%` }}>
              <div className="global-map-panel-bar">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                  <Link2 size={14} style={{ color: 'var(--accent)' }} />
                  Linked Wiki Entries
                </span>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  onClick={() => setRefsOpen(false)}
                  title="Collapse References Panel"
                  aria-label="Collapse References Panel"
                >
                  <PanelRightClose size={15} />
                </button>
              </div>

              <div className="current-right-body">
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
                              onClick={() => onNavigateEntry(item.id)}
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
            const cleanExcerpt = j.content_md
              .replace(/\[\[entry:[^|\]]+\|([^\]]+)\]\]/g, '$1')
              .replace(/[#*_`>]/g, '')
              .trim()
              .slice(0, 220);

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
                    {cleanExcerpt.length >= 220 ? '...' : ''}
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
