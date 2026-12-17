import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  ChevronRight,
  Edit3,
  Eye,
  GitBranch,
  Link2,
  Map as MapIcon,
} from 'lucide-react';
import type { Entry, EntryContext, EntrySummary } from '../types';
import { markdownToHtml } from '../markdown';
import { WikiEditor } from './WikiEditor';
import { MapCanvas } from './MapCanvas';

interface CurrentViewProps {
  worldId: string;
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

  const propEntries = Object.entries(entry.properties || {});
  const renderedHtml = markdownToHtml(entry.content_md, titleLookup);

  return (
    <div className="current-split">
      {/* Left Pane: Clean Reading & Quick-Edit */}
      <section className="current-left">
        {context && context.ancestors.length > 0 && (
          <nav className="breadcrumbs">
            {context.ancestors.map((anc) => (
              <React.Fragment key={anc.id}>
                <button type="button" onClick={() => onNavigateEntry(anc.id)}>
                  {anc.title}
                </button>
                <ChevronRight size={12} />
              </React.Fragment>
            ))}
            <span>{entry.title}</span>
          </nav>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 32, margin: '0 0 8px', letterSpacing: '-0.02em' }}>
              {entry.title}
            </h1>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 }}>
              <span className={`kind-badge kind-${entry.kind}`}>{entry.kind}</span>
              <span className="pill">{entry.visibility}</span>
              {entry.map_asset && (
                <span className="pill active" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <MapIcon size={11} /> Has Map
                </span>
              )}
            </div>
          </div>

          {!quickEditing ? (
            <button type="button" className="btn btn-sm" onClick={startEdit}>
              <Edit3 size={13} /> Quick Edit
            </button>
          ) : (
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => setQuickEditing(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={saveEdit}>
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          )}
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
      </section>

      {/* Right Pane: Context-Aware Live Map OR Related Entries Fallback */}
      <section className="current-right">
        {context?.applicable_map ? (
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
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Eye size={16} />
                <strong style={{ fontSize: 15 }}>Related Entries</strong>
              </div>
              <span className="muted" style={{ fontSize: 12 }}>
                No map attached or pinned — showing context graph
              </span>
            </div>

            {/* Hierarchy: Ancestors & Children */}
            <div className="card">
              <h3 className="card-title">
                <GitBranch size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />
                Hierarchy ({(context?.ancestors.length || 0) + (context?.children.length || 0)})
              </h3>
              <div className="related-list">
                {context?.ancestors.map((a) => (
                  <button key={a.id} type="button" className="related-item" onClick={() => onNavigateEntry(a.id)}>
                    <span>
                      <span className="muted" style={{ marginRight: 6 }}>Parent:</span>
                      {a.title}
                    </span>
                    <span className={`kind-badge kind-${a.kind}`}>{a.kind}</span>
                  </button>
                ))}
                {context?.children.map((c) => (
                  <button key={c.id} type="button" className="related-item" onClick={() => onNavigateEntry(c.id)}>
                    <span>
                      <span className="muted" style={{ marginRight: 6 }}>Child:</span>
                      {c.title}
                    </span>
                    <span className={`kind-badge kind-${c.kind}`}>{c.kind}</span>
                  </button>
                ))}
                {(!context || (context.ancestors.length === 0 && context.children.length === 0)) && (
                  <span className="muted">No parent or child entries.</span>
                )}
              </div>
            </div>

            {/* Outgoing Links */}
            <div className="card">
              <h3 className="card-title">
                <ArrowRight size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />
                Outgoing Cross-References ({context?.outgoing_links.length || 0})
              </h3>
              <div className="related-list">
                {context?.outgoing_links.length ? (
                  context.outgoing_links.map((item) => (
                    <button key={item.id} type="button" className="related-item" onClick={() => onNavigateEntry(item.id)}>
                      <span>{item.title}</span>
                      <span className={`kind-badge kind-${item.kind}`}>{item.kind}</span>
                    </button>
                  ))
                ) : (
                  <span className="muted">No outgoing [[links]] yet.</span>
                )}
              </div>
            </div>

            {/* Backlinks */}
            <div className="card">
              <h3 className="card-title">
                <Link2 size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />
                Backlinks ({context?.backlinks.length || 0})
              </h3>
              <div className="related-list">
                {context?.backlinks.length ? (
                  context.backlinks.map((item) => (
                    <button key={item.id} type="button" className="related-item" onClick={() => onNavigateEntry(item.id)}>
                      <span>{item.title}</span>
                      <span className={`kind-badge kind-${item.kind}`}>{item.kind}</span>
                    </button>
                  ))
                ) : (
                  <span className="muted">No other entries mention this entry yet.</span>
                )}
              </div>
            </div>

            {/* Journal Mentions */}
            <div className="card">
              <h3 className="card-title">
                <Calendar size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />
                Session Journal Mentions ({context?.journal_mentions.length || 0})
              </h3>
              <div className="related-list">
                {context?.journal_mentions.length ? (
                  context.journal_mentions.map((j) => (
                    <button key={j.id} type="button" className="related-item" onClick={() => onOpenJournal(j.id)}>
                      <span>
                        <strong>#{j.session_num}</strong> {j.title}
                      </span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {j.in_world_date || j.real_date}
                      </span>
                    </button>
                  ))
                ) : (
                  <span className="muted">Not mentioned in any session journal yet.</span>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
