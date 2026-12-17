import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronRight,
  Map as MapIcon,
  Plus,
} from 'lucide-react';
import type { EntryKind, EntrySummary, SectionMode } from '../types';

const KINDS: Array<'all' | EntryKind> = ['all', 'lore', 'location', 'character', 'objective', 'other'];

interface WikiTreeSidebarProps {
  entries: EntrySummary[];
  section: SectionMode;
  selectedEntryId: string | null;
  onSelectSection: (section: SectionMode) => void;
  onSelectEntry: (entryId: string) => void;
  onCreateEntry: (parentId: string | null) => void;
}

export const WikiTreeSidebar: React.FC<WikiTreeSidebarProps> = ({
  entries,
  section,
  selectedEntryId,
  onSelectSection,
  onSelectEntry,
  onCreateEntry,
}) => {
  const [kindFilter, setKindFilter] = useState<'all' | EntryKind>('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const childrenMap = useMemo(() => {
    const map: Record<string, EntrySummary[]> = { __root__: [] };
    const idSet = new Set(entries.map((e) => e.id));
    for (const e of entries) {
      const key = e.parent_id && idSet.has(e.parent_id) ? e.parent_id : '__root__';
      if (!map[key]) map[key] = [];
      map[key].push(e);
    }
    return map;
  }, [entries]);

  const mapEntries = useMemo(() => entries.filter((e) => e.has_map), [entries]);

  const filteredFlat = useMemo(() => {
    if (kindFilter === 'all') return [];
    return entries.filter((e) => e.kind === kindFilter);
  }, [entries, kindFilter]);

  const toggleCollapse = (id: string, ev: React.MouseEvent) => {
    ev.stopPropagation();
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderTree = (parentKey: string, depth: number): React.ReactNode => {
    const list = childrenMap[parentKey] || [];
    return list.map((entry) => {
      const kids = childrenMap[entry.id] || [];
      const isCollapsed = !!collapsed[entry.id];
      return (
        <div key={entry.id}>
          <div
            className={`tree-row ${selectedEntryId === entry.id && section === 'wiki' ? 'selected' : ''}`}
            style={{ paddingLeft: 6 + depth * 14 }}
            onClick={() => {
              onSelectSection('wiki');
              onSelectEntry(entry.id);
            }}
          >
            <button
              type="button"
              className="tree-caret"
              onClick={(ev) => toggleCollapse(entry.id, ev)}
              style={{ visibility: kids.length > 0 ? 'visible' : 'hidden' }}
            >
              {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            </button>
            <span className="tree-title">{entry.title}</span>
            {entry.has_map && <MapIcon size={12} style={{ opacity: 0.7, flexShrink: 0 }} />}
            <span className={`kind-badge kind-${entry.kind}`} style={{ fontSize: 10 }}>
              {entry.kind.slice(0, 3)}
            </span>
            <button
              type="button"
              className="tree-add-child"
              title="Add child entry"
              onClick={(ev) => {
                ev.stopPropagation();
                onCreateEntry(entry.id);
              }}
            >
              <Plus size={13} />
            </button>
          </div>
          {!isCollapsed && kids.length > 0 && renderTree(entry.id, depth + 1)}
        </div>
      );
    });
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-tabs">
        <button
          type="button"
          className={`sidebar-tab ${section === 'wiki' ? 'active' : ''}`}
          onClick={() => onSelectSection('wiki')}
        >
          <BookOpen size={13} /> Wiki
        </button>
        <button
          type="button"
          className={`sidebar-tab ${section === 'journals' ? 'active' : ''}`}
          onClick={() => onSelectSection('journals')}
        >
          <Calendar size={13} /> Journal
        </button>
        <button
          type="button"
          className={`sidebar-tab ${section === 'maps' ? 'active' : ''}`}
          onClick={() => onSelectSection('maps')}
        >
          <MapIcon size={13} /> Maps
        </button>
      </div>

      {section === 'wiki' && (
        <>
          <div className="sidebar-controls">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ justifyContent: 'center' }}
              onClick={() => onCreateEntry(null)}
            >
              <Plus size={14} /> New Entry
            </button>
            <div className="kind-filters">
              {KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`pill ${kindFilter === k ? 'active' : ''}`}
                  onClick={() => setKindFilter(k)}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>

          <div className="sidebar-scroll">
            {entries.length === 0 ? (
              <div className="muted" style={{ padding: 12 }}>
                No entries yet. Click “New Entry” to start writing.
              </div>
            ) : kindFilter === 'all' ? (
              renderTree('__root__', 0)
            ) : (
              filteredFlat.map((entry) => (
                <div
                  key={entry.id}
                  className={`tree-row ${selectedEntryId === entry.id ? 'selected' : ''}`}
                  onClick={() => onSelectEntry(entry.id)}
                >
                  <span className="tree-title">{entry.title}</span>
                  {entry.has_map && <MapIcon size={12} style={{ opacity: 0.7 }} />}
                  <span className={`kind-badge kind-${entry.kind}`}>{entry.kind}</span>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {section === 'maps' && (
        <div className="sidebar-scroll">
          <div className="muted" style={{ padding: '6px 8px 10px', fontSize: 12 }}>
            Entries with an attached map image:
          </div>
          {mapEntries.length === 0 ? (
            <div className="muted" style={{ padding: 12 }}>
              No maps attached yet. Open any wiki entry and upload a map image.
            </div>
          ) : (
            mapEntries.map((entry) => (
              <div
                key={entry.id}
                className={`tree-row ${selectedEntryId === entry.id ? 'selected' : ''}`}
                onClick={() => {
                  onSelectEntry(entry.id);
                }}
              >
                <MapIcon size={14} />
                <span className="tree-title">{entry.title}</span>
                <span className={`kind-badge kind-${entry.kind}`}>{entry.kind}</span>
              </div>
            ))
          )}
        </div>
      )}

      {section === 'journals' && (
        <div className="sidebar-scroll">
          <div className="muted" style={{ padding: 12, lineHeight: 1.5 }}>
            Viewing chronological session recaps. Mentions written with <code>[[</code> automatically link back to wiki entries.
          </div>
        </div>
      )}
    </aside>
  );
};
