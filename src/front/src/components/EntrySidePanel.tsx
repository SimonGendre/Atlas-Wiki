import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Link2,
  Map as MapIcon,
  Network,
  PanelRightClose,
  Upload,
  X,
} from 'lucide-react';
import type { Entry, EntryContext, EntrySummary, MapPin } from '../types';
import { MapCanvas } from './MapCanvas';

export type SidePanelTab = 'map' | 'related';

interface EntrySidePanelProps {
  worldId: string;
  entry: Entry;
  context: EntryContext | null;
  entries: EntrySummary[];
  entryPins: MapPin[];
  activeTab: SidePanelTab;
  uploadingMap: boolean;
  isCompact?: boolean;
  onChangeTab: (tab: SidePanelTab) => void;
  onClose: () => void;
  onRequestUploadMap: () => void;
  onDetachMap: () => void;
  onPinsChanged: () => void;
  onEntryCreated: () => void;
  onNavigateEntry: (entryId: string) => void;
  onOpenJournal: (journalId: string) => void;
}

export const EntrySidePanel: React.FC<EntrySidePanelProps> = ({
  worldId,
  entry,
  context,
  entries,
  entryPins,
  activeTab,
  uploadingMap,
  isCompact = false,
  onChangeTab,
  onClose,
  onRequestUploadMap,
  onDetachMap,
  onPinsChanged,
  onEntryCreated,
  onNavigateEntry,
  onOpenJournal,
}) => {
  const [sectionOpenOverrides, setSectionOpenOverrides] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSectionOpenOverrides({});
  }, [entry.id]);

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

  const relatedCount =
    (context?.ancestors.length || 0) +
    (context?.children.length || 0) +
    (context?.outgoing_links.length || 0) +
    (context?.backlinks.length || 0) +
    (context?.journal_mentions.length || 0);

  const ownMap = entry.map_asset || null;
  const pinnedMap = !ownMap && context?.applicable_map ? context.applicable_map : null;
  const activePinCount = ownMap ? entryPins.length : pinnedMap ? pinnedMap.pins.length : 0;

  return (
    <div className="entry-side-panel">
      {/* Unified Right-Pane Mode Bar: Map | Related Web + Collapse */}
      <div className="entry-side-bar">
        <div className="view-toggle" role="tablist" aria-label="Side Panel Mode">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'map'}
            className={activeTab === 'map' ? 'active' : ''}
            onClick={() => onChangeTab('map')}
          >
            <MapIcon size={13} /> Map
            {activePinCount > 0 && (
              <span style={{ fontSize: 11, opacity: 0.75 }}>({activePinCount})</span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'related'}
            className={activeTab === 'related' ? 'active' : ''}
            onClick={() => onChangeTab('related')}
          >
            <Network size={13} /> Related Web ({relatedCount})
          </button>
        </div>

        <button
          type="button"
          className="btn btn-icon btn-ghost"
          onClick={onClose}
          title={isCompact ? 'Close Panel' : 'Collapse Side Panel'}
          aria-label={isCompact ? 'Close Panel' : 'Collapse Side Panel'}
        >
          {isCompact ? <X size={18} /> : <PanelRightClose size={15} />}
        </button>
      </div>

      {/* Panel Body */}
      <div className="side-panel-body">
        {activeTab === 'map' ? (
          ownMap ? (
            <MapCanvas
              worldId={worldId}
              mapEntryId={entry.id}
              mapTitle={`${entry.title} — Map`}
              asset={ownMap}
              pins={entryPins}
              entries={entries}
              editable={true}
              fullHeight={true}
              headerActions={
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={uploadingMap}
                    onClick={onRequestUploadMap}
                    title="Replace map image (pin positions stay intact)"
                  >
                    <Upload size={12} /> Replace
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={onDetachMap}
                    title="Remove map from this entry"
                  >
                    Remove
                  </button>
                </>
              }
              onPinsChanged={onPinsChanged}
              onEntryCreated={onEntryCreated}
              onNavigateEntry={onNavigateEntry}
            />
          ) : pinnedMap ? (
            <MapCanvas
              worldId={worldId}
              mapEntryId={pinnedMap.map_entry_id}
              mapTitle={`Pinned on: ${pinnedMap.map_entry_name}`}
              asset={pinnedMap.asset}
              pins={pinnedMap.pins}
              entries={entries}
              focusedPinId={pinnedMap.focused_pin_id}
              editable={true}
              fullHeight={true}
              headerActions={
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={uploadingMap}
                  onClick={onRequestUploadMap}
                  title="Attach a dedicated map image directly to this entry"
                >
                  <Upload size={12} /> Upload Own Map
                </button>
              }
              onPinsChanged={onPinsChanged}
              onEntryCreated={onEntryCreated}
              onNavigateEntry={onNavigateEntry}
            />
          ) : (
            <div className="global-map-empty">
              <MapIcon size={28} style={{ color: 'var(--text-muted)', opacity: 0.6 }} />
              <strong style={{ fontSize: 14 }}>No map attached yet</strong>
              <p className="muted" style={{ margin: 0, textAlign: 'center', maxWidth: 280 }}>
                Upload PNG, JPG, WebP, or SVG to turn this entry into an interactive atlas layer.
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={uploadingMap}
                onClick={onRequestUploadMap}
              >
                <Upload size={13} /> {uploadingMap ? 'Uploading...' : 'Upload Map'}
              </button>
            </div>
          )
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
    </div>
  );
};
