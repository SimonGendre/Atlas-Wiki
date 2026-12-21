import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderTree,
  Globe2,
  Search,
  X,
} from 'lucide-react';
import type { EntrySummary } from '../types';

interface ParentTreeSelectorProps {
  entries: EntrySummary[];
  value: string | null;
  excludeEntryId?: string | null;
  disabled?: boolean;
  onChange: (parentId: string | null) => void;
}

export const ParentTreeSelector: React.FC<ParentTreeSelectorProps> = ({
  entries,
  value,
  excludeEntryId,
  disabled = false,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const byId = useMemo(() => {
    const map = new Map<string, EntrySummary>();
    for (const e of entries) map.set(e.id, e);
    return map;
  }, [entries]);

  // Exclude the current entry and all its descendants to prevent hierarchy cycles
  const excludedIds = useMemo(() => {
    const excluded = new Set<string>();
    if (!excludeEntryId) return excluded;

    const childrenByParent = new Map<string, string[]>();
    for (const e of entries) {
      if (e.parent_id) {
        const list = childrenByParent.get(e.parent_id) || [];
        list.push(e.id);
        childrenByParent.set(e.parent_id, list);
      }
    }

    const stack = [excludeEntryId];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (excluded.has(cur)) continue;
      excluded.add(cur);
      const kids = childrenByParent.get(cur);
      if (kids) {
        for (const k of kids) stack.push(k);
      }
    }
    return excluded;
  }, [entries, excludeEntryId]);

  const allowedEntries = useMemo(
    () => entries.filter((e) => !excludedIds.has(e.id)),
    [entries, excludedIds]
  );

  const childrenMap = useMemo(() => {
    const map: Record<string, EntrySummary[]> = { __root__: [] };
    const allowedSet = new Set(allowedEntries.map((e) => e.id));
    for (const e of allowedEntries) {
      const key = e.parent_id && allowedSet.has(e.parent_id) ? e.parent_id : '__root__';
      if (!map[key]) map[key] = [];
      map[key].push(e);
    }
    return map;
  }, [allowedEntries]);

  // Compute readable breadcrumb path for the selected parent
  const selectedPath = useMemo(() => {
    if (!value) return null;
    const parts: string[] = [];
    const visited = new Set<string>();
    let curId: string | null | undefined = value;
    while (curId && !visited.has(curId)) {
      visited.add(curId);
      const item = byId.get(curId);
      if (!item) break;
      parts.unshift(item.title);
      curId = item.parent_id;
    }
    return parts.length > 0 ? parts.join(' › ') : null;
  }, [value, byId]);

  // When filtering, keep nodes that match OR have a matching descendant so hierarchy stays visible
  const trimmedQuery = query.trim().toLowerCase();
  const visibleIds = useMemo(() => {
    if (!trimmedQuery) return null;
    const matching = new Set<string>();
    const kept = new Set<string>();

    for (const e of allowedEntries) {
      if (
        e.title.toLowerCase().includes(trimmedQuery) ||
        e.kind.toLowerCase().includes(trimmedQuery)
      ) {
        matching.add(e.id);
      }
    }

    const allowedSet = new Set(allowedEntries.map((e) => e.id));
    for (const id of matching) {
      let cur: string | null | undefined = id;
      const visited = new Set<string>();
      while (cur && allowedSet.has(cur) && !visited.has(cur)) {
        visited.add(cur);
        kept.add(cur);
        cur = byId.get(cur)?.parent_id;
      }
    }
    return { matching, kept };
  }, [allowedEntries, byId, trimmedQuery]);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) return;

    // Auto-expand ancestors of currently selected parent when opening
    if (value) {
      setCollapsed((prev) => {
        const next = { ...prev };
        let cur: string | null | undefined = value;
        const visited = new Set<string>();
        while (cur && !visited.has(cur)) {
          visited.add(cur);
          delete next[cur];
          cur = byId.get(cur)?.parent_id;
        }
        return next;
      });
    }

    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);

    const onMouseDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(false);
      }
    };

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, value, byId]);

  const handleSelect = (parentId: string | null) => {
    onChange(parentId);
    setOpen(false);
    setQuery('');
  };

  const toggleCollapse = (id: string, ev: React.MouseEvent) => {
    ev.stopPropagation();
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderNodes = (parentKey: string, depth: number): React.ReactNode => {
    const rawList = childrenMap[parentKey] || [];
    const list = visibleIds ? rawList.filter((e) => visibleIds.kept.has(e.id)) : rawList;

    return list.map((entry) => {
      const allKids = childrenMap[entry.id] || [];
      const visibleKids = visibleIds
        ? allKids.filter((k) => visibleIds.kept.has(k.id))
        : allKids;
      const hasKids = visibleKids.length > 0;
      const isCollapsed = !trimmedQuery && !!collapsed[entry.id];
      const isSelected = value === entry.id;
      const isDirectMatch = !visibleIds || visibleIds.matching.has(entry.id);

      return (
        <div key={entry.id}>
          <div
            role="treeitem"
            aria-selected={isSelected}
            aria-expanded={hasKids ? !isCollapsed : undefined}
            className={`parent-tree-option ${isSelected ? 'selected' : ''} ${!isDirectMatch ? 'ancestor-context' : ''}`}
            style={{ paddingLeft: 8 + depth * 16 }}
            onClick={() => handleSelect(entry.id)}
          >
            <button
              type="button"
              className="tree-caret"
              onClick={(ev) => toggleCollapse(entry.id, ev)}
              style={{ visibility: hasKids ? 'visible' : 'hidden' }}
              aria-label={isCollapsed ? 'Expand branch' : 'Collapse branch'}
              tabIndex={-1}
            >
              {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
            <span className="parent-tree-option-title">{entry.title}</span>
            <span className={`kind-badge kind-${entry.kind}`} style={{ fontSize: 10 }}>
              {entry.kind.slice(0, 3)}
            </span>
            {isSelected && <Check size={13} className="parent-tree-check" />}
          </div>
          {!isCollapsed && hasKids && renderNodes(entry.id, depth + 1)}
        </div>
      );
    });
  };

  const hasVisibleNodes = visibleIds
    ? visibleIds.kept.size > 0
    : allowedEntries.length > 0;

  return (
    <div ref={rootRef} className="parent-tree-selector">
      <div className={`parent-tree-trigger-wrap ${open ? 'open' : ''}`}>
        <button
          type="button"
          className="parent-tree-trigger"
          disabled={disabled}
          aria-haspopup="tree"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          title={selectedPath ? `Parent: ${selectedPath}` : 'Parent: Root (Top-level)'}
        >
          <FolderTree size={13} className="parent-tree-icon" />
          <span className="parent-tree-label">
            {selectedPath || 'Root (Top-level)'}
          </span>
          <ChevronDown size={13} className={`parent-tree-chevron ${open ? 'rotated' : ''}`} />
        </button>
        {value && !disabled && (
          <button
            type="button"
            className="parent-tree-clear"
            onClick={() => handleSelect(null)}
            title="Move to Root (Top-level)"
            aria-label="Clear parent and move to Root"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {open && (
        <div className="parent-tree-popover" role="tree" aria-label="Choose parent entry">
          <div className="parent-tree-search-wrap">
            <Search size={13} className="sidebar-filter-icon" />
            <input
              ref={searchInputRef}
              type="text"
              className="sidebar-filter-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter hierarchy..."
              aria-label="Filter parent entries"
            />
            {query && (
              <button
                type="button"
                className="sidebar-filter-clear"
                onClick={() => setQuery('')}
                aria-label="Clear filter"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="parent-tree-list">
            {(!trimmedQuery || 'root top-level'.includes(trimmedQuery)) && (
              <div
                role="treeitem"
                aria-selected={!value}
                className={`parent-tree-option parent-tree-root ${!value ? 'selected' : ''}`}
                onClick={() => handleSelect(null)}
              >
                <Globe2 size={13} style={{ flexShrink: 0, opacity: 0.75 }} />
                <span className="parent-tree-option-title">Root (Top-level)</span>
                {!value && <Check size={13} className="parent-tree-check" />}
              </div>
            )}

            {hasVisibleNodes ? (
              renderNodes('__root__', 0)
            ) : (
              <div className="muted" style={{ padding: '10px 12px', fontSize: 12.5 }}>
                {trimmedQuery
                  ? 'No matching parent entries.'
                  : 'No other entries available as parent.'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
