import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileDown,
  GitBranch,
  Globe2,
  Link2,
  Map as MapIcon,
  Network,
} from 'lucide-react';
import type { Entry, EntryContext, EntrySummary } from '../types';
import { markdownToHtml } from '../markdown';
import { api } from '../api';
import { WikiEditor } from './WikiEditor';
import { MapCanvas } from './MapCanvas';

type RightPanePreference = 'map' | 'related';

interface CurrentViewProps {
  worldId: string;
  worldName: string;
  entry: Entry | null;
  context: EntryContext | null;
  entries: EntrySummary[];
  onNavigateEntry: (entryId: string) => void;
  onOpenJournal: (journalId: string) => void;
  onQuickSaveContent: (contentMd: string) => Promise<void>;
  onReloadContext: () => void;
}

export const CurrentView: React.FC<CurrentViewProps> = ({
  worldId,
  worldName,
  entry,
  context,
  entries,
  onNavigateEntry,
  onOpenJournal,
  onQuickSaveContent,
  onReloadContext,
}) => {
  const [quickEditing, setQuickEditing] = useState(false);
  const [draftContent, setDraftContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [rightPanePref, setRightPanePref] = useState<RightPanePreference>('map');
  const [sectionOpenOverrides, setSectionOpenOverrides] = useState<Record<string, boolean>>({});
  const [mapRightPct, setMapRightPct] = useState<number>(50);
  const [relatedRightPct, setRelatedRightPct] = useState<number>(34);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const splitRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setQuickEditing(false);
    setSectionOpenOverrides({});
    setRightPanePref('map');
  }, [entry?.id]);

  const isSectionOpen = (key: string, count: number) => {
    if (key in sectionOpenOverrides) return sectionOpenOverrides[key];
    return count > 0;
  };

  const toggleSection = (key: string, count: number) => {
    setSectionOpenOverrides((prev) => ({
      ...prev,
      [key]: !(key in prev ? prev[key] : count > 0),
    }));
  };

  const titleLookup = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of entries) map[e.id] = e.title;
    return map;
  }, [entries]);

  if (!entry) {
    return (
      <div className="workspace" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="muted">Select a wiki entry to inspect it in Current View.</div>
      </div>
    );
  }

  const startEdit = () => {
    setDraftContent(entry.content_md);
    setQuickEditing(true);
  };

  const saveEdit = async () => {
    setSaving(true);
    try {
      await onQuickSaveContent(draftContent);
      setQuickEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const propEntries = Object.entries(entry.properties || {}).sort(([a], [b]) => a.localeCompare(b));
  const renderedHtml = markdownToHtml(entry.content_md, titleLookup);

  const hasApplicableMap = Boolean(context?.applicable_map);
  const showingMap = hasApplicableMap && rightPanePref === 'map';
  const activeRightPct = showingMap ? mapRightPct : relatedRightPct;

  const startResize = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const container = splitRef.current;
    if (!container) return;

    setDraggingSplit(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEv: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rightPx = rect.right - moveEv.clientX;
      const pct = Math.max(22, Math.min(78, (rightPx / rect.width) * 100));
      if (showingMap) {
        setMapRightPct(pct);
      } else {
        setRelatedRightPct(pct);
      }
    };

    const onUp = () => {
      setDraggingSplit(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const resetSplitRatio = () => {
    if (showingMap) {
      setMapRightPct(50);
    } else {
      setRelatedRightPct(34);
    }
  };

  const relatedCount =
    (context?.ancestors.length || 0) +
    (context?.children.length || 0) +
    (context?.outgoing_links.length || 0) +
    (context?.backlinks.length || 0) +
    (context?.journal_mentions.length || 0);

  return (
    <div ref={splitRef} className="current-split">
      {/* Left Pane: Clean Reading & Quick-Edit */}
      <section className="current-left">
        <div className="current-left-inner">
          {(() => {
            const ancestors = context?.ancestors || [];
            const firstTitle = ancestors.length > 0 ? ancestors[0].title : entry.title;
            const worldMatchesRoot =
              worldName.trim().toLowerCase() === firstTitle.trim().toLowerCase();

            return (
              <nav className="breadcrumbs" aria-label="Entry hierarchy">
                {!worldMatchesRoot && (
                  <>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 500 }}>
                      <Globe2 size={12} /> {worldName}
                    </span>
                    <ChevronRight size={12} />
                  </>
                )}
                {ancestors.map((anc, idx) => (
                  <React.Fragment key={anc.id}>
                    <button
                      type="button"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                      onClick={() => onNavigateEntry(anc.id)}
                    >
                      {worldMatchesRoot && idx === 0 && <Globe2 size={12} />}
                      {anc.title}
                    </button>
                    <ChevronRight size={12} />
                  </React.Fragment>
                ))}
                <span
                  style={{
                    color: 'var(--text)',
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  {worldMatchesRoot && ancestors.length === 0 && <Globe2 size={12} />}
                  {entry.title}
                </span>
              </nav>
            );
          })()}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <h1
                style={{
                  fontFamily: 'var(--font-serif)',
                  fontSize: 'clamp(28px, 2.2vw, 38px)',
                  margin: '0 0 8px',
                  letterSpacing: '-0.02em',
                }}
              >
                {entry.title}
              </h1>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
                <span className={`kind-badge kind-${entry.kind}`}>{entry.kind}</span>
                <span className="pill">{entry.visibility}</span>
                {entry.map_asset && (
                  <span className="pill active" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <MapIcon size={11} /> Has Map
                  </span>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <a
                className="btn btn-sm"
                href={api.entryPdfUrl(entry.id)}
                style={{ textDecoration: 'none' }}
                title="Download print-ready A4 PDF of this entry with clickable links to related entries"
              >
                <FileDown size={13} /> Export PDF
              </a>

              {!quickEditing ? (
                <button type="button" className="btn btn-sm" onClick={startEdit}>
                  <Edit3 size={13} /> Quick Edit
                </button>
              ) : (
                <>
                  <button type="button" className="btn btn-sm" onClick={() => setQuickEditing(false)}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={saveEdit}>
                    {saving ? 'Saving...' : 'Save'}
                  </button>
                </>
              )}
            </div>
          </div>

          {propEntries.length > 0 && (
            <div className="props-grid" style={{ marginBottom: 20 }}>
              {propEntries.map(([k, v]) => (
                <span key={k} className="prop-chip">
                  <strong style={{ color: 'var(--text-muted)' }}>{k}:</strong> {v}
                </span>
              ))}
            </div>
          )}

          {quickEditing ? (
            <WikiEditor
              docKey={`quick-${entry.id}`}
              worldId={worldId}
              value={draftContent}
              entries={entries}
              onChange={setDraftContent}
              onNavigateEntry={onNavigateEntry}
            />
          ) : (
            <article
              className="reading-body"
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
              onClick={(e) => {
                const el = (e.target as HTMLElement | null)?.closest?.('[data-wikilink-id]') as HTMLElement | null;
                const targetId = el?.getAttribute('data-wikilink-id');
                if (targetId) onNavigateEntry(targetId);
              }}
            />
          )}
        </div>
      </section>

      {/* Draggable Split Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize entry and side panel"
        className={`split-resizer ${draggingSplit ? 'dragging' : ''}`}
        onMouseDown={startResize}
        onDoubleClick={resetSplitRatio}
        title="Drag to resize • Double-click to reset"
      />

      {/* Right Pane: Persistent Toggle between Live Map & Related Entries Web */}
      <section className="current-right" style={{ flexBasis: `${activeRightPct}%` }}>
        <div className="current-right-bar">
          <div className="view-toggle" role="tablist" aria-label="Right Pane Mode">
            <button
              type="button"
              role="tab"
              aria-selected={showingMap}
              className={showingMap ? 'active' : ''}
              disabled={!hasApplicableMap}
              title={hasApplicableMap ? 'Show interactive map' : 'No map attached or pinned for this entry'}
              onClick={() => setRightPanePref('map')}
            >
              <MapIcon size={13} /> Map
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!showingMap}
              className={!showingMap ? 'active' : ''}
              onClick={() => setRightPanePref('related')}
            >
              <Network size={13} /> Related Web ({relatedCount})
            </button>
          </div>

          <span className="muted" style={{ fontSize: 12 }}>
            {showingMap && context?.applicable_map
              ? context.applicable_map.is_own_map
                ? 'Entry map'
                : `Pinned on ${context.applicable_map.map_entry_name}`
              : hasApplicableMap
                ? 'Showing entry web (map available)'
                : 'No map attached — showing entry web'}
          </span>
        </div>

        <div className="current-right-body">
          {showingMap && context?.applicable_map ? (
            <MapCanvas
              worldId={worldId}
              mapEntryId={context.applicable_map.map_entry_id}
              mapTitle={
                context.applicable_map.is_own_map
                  ? `${context.applicable_map.map_entry_name} (Map)`
                  : `Pinned on: ${context.applicable_map.map_entry_name}`
              }
              asset={context.applicable_map.asset}
              pins={context.applicable_map.pins}
              entries={entries}
              focusedPinId={context.applicable_map.focused_pin_id}
              editable={false}
              fullHeight={true}
              onPinsChanged={onReloadContext}
              onNavigateEntry={onNavigateEntry}
            />
          ) : (
            <div className="related-panel">
              {/* Hierarchy: Ancestors & Children */}
              {(() => {
                const count = (context?.ancestors.length || 0) + (context?.children.length || 0);
                const open = isSectionOpen('hierarchy', count);
                return (
                  <div className="accordion-card">
                    <button
                      type="button"
                      className="accordion-trigger"
                      aria-expanded={open}
                      onClick={() => toggleSection('hierarchy', count)}
                    >
                      <span className="accordion-trigger-title">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <GitBranch size={12} />
                        Hierarchy
                      </span>
                      <span className="accordion-count">{count}</span>
                    </button>
                    {open && (
                      <div className="accordion-body">
                        <div className="related-list">
                          {context?.ancestors.map((a) => (
                            <button key={a.id} type="button" className="related-item" onClick={() => onNavigateEntry(a.id)}>
                              <div className="related-item-row">
                                <span>
                                  <span className="muted" style={{ marginRight: 6 }}>Parent:</span>
                                  <strong>{a.title}</strong>
                                </span>
                                <span className={`kind-badge kind-${a.kind}`}>{a.kind}</span>
                              </div>
                            </button>
                          ))}
                          {context?.children.map((c) => (
                            <button key={c.id} type="button" className="related-item" onClick={() => onNavigateEntry(c.id)}>
                              <div className="related-item-row">
                                <span>
                                  <span className="muted" style={{ marginRight: 6 }}>Child:</span>
                                  <strong>{c.title}</strong>
                                </span>
                                <span className={`kind-badge kind-${c.kind}`}>{c.kind}</span>
                              </div>
                              {c.excerpt && <span className="related-item-excerpt">{c.excerpt}</span>}
                            </button>
                          ))}
                          {count === 0 && (
                            <span className="muted">No parent or child entries.</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Outgoing Links */}
              {(() => {
                const count = context?.outgoing_links.length || 0;
                const open = isSectionOpen('outgoing', count);
                return (
                  <div className="accordion-card">
                    <button
                      type="button"
                      className="accordion-trigger"
                      aria-expanded={open}
                      onClick={() => toggleSection('outgoing', count)}
                    >
                      <span className="accordion-trigger-title">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <ArrowRight size={12} />
                        Outgoing Cross-References
                      </span>
                      <span className="accordion-count">{count}</span>
                    </button>
                    {open && (
                      <div className="accordion-body">
                        <div className="related-list">
                          {context?.outgoing_links.length ? (
                            context.outgoing_links.map((item) => (
                              <button key={item.id} type="button" className="related-item" onClick={() => onNavigateEntry(item.id)}>
                                <div className="related-item-row">
                                  <strong>{item.title}</strong>
                                  <span className={`kind-badge kind-${item.kind}`}>{item.kind}</span>
                                </div>
                                {item.excerpt && <span className="related-item-excerpt">{item.excerpt}</span>}
                              </button>
                            ))
                          ) : (
                            <span className="muted">No outgoing [[links]] yet.</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Backlinks */}
              {(() => {
                const count = context?.backlinks.length || 0;
                const open = isSectionOpen('backlinks', count);
                return (
                  <div className="accordion-card">
                    <button
                      type="button"
                      className="accordion-trigger"
                      aria-expanded={open}
                      onClick={() => toggleSection('backlinks', count)}
                    >
                      <span className="accordion-trigger-title">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <Link2 size={12} />
                        Backlinks
                      </span>
                      <span className="accordion-count">{count}</span>
                    </button>
                    {open && (
                      <div className="accordion-body">
                        <div className="related-list">
                          {context?.backlinks.length ? (
                            context.backlinks.map((item) => (
                              <button key={item.id} type="button" className="related-item" onClick={() => onNavigateEntry(item.id)}>
                                <div className="related-item-row">
                                  <strong>{item.title}</strong>
                                  <span className={`kind-badge kind-${item.kind}`}>{item.kind}</span>
                                </div>
                                {item.excerpt && <span className="related-item-excerpt">{item.excerpt}</span>}
                              </button>
                            ))
                          ) : (
                            <span className="muted">No other entries mention this entry yet.</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Journal Mentions */}
              {(() => {
                const count = context?.journal_mentions.length || 0;
                const open = isSectionOpen('journals', count);
                return (
                  <div className="accordion-card">
                    <button
                      type="button"
                      className="accordion-trigger"
                      aria-expanded={open}
                      onClick={() => toggleSection('journals', count)}
                    >
                      <span className="accordion-trigger-title">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <Calendar size={12} />
                        Session Journal Mentions
                      </span>
                      <span className="accordion-count">{count}</span>
                    </button>
                    {open && (
                      <div className="accordion-body">
                        <div className="related-list">
                          {context?.journal_mentions.length ? (
                            context.journal_mentions.map((j) => (
                              <button key={j.id} type="button" className="related-item" onClick={() => onOpenJournal(j.id)}>
                                <div className="related-item-row">
                                  <span>
                                    <strong>#{j.session_num}</strong> {j.title}
                                  </span>
                                  <span className="muted" style={{ fontSize: 12 }}>
                                    {j.in_world_date || j.real_date}
                                  </span>
                                </div>
                              </button>
                            ))
                          ) : (
                            <span className="muted">Not mentioned in any session journal yet.</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
