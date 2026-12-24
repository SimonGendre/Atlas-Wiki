import React, { useEffect, useRef, useState } from 'react';
import { Calendar, FileText, Search, Tag, X } from 'lucide-react';
import type { EntrySummary, SearchResult } from '../types';
import { api } from '../api';

interface QuickSearchModalProps {
  worldId: string;
  entries: EntrySummary[];
  propertyKeys?: string[];
  onClose: () => void;
  onSelectEntry: (entryId: string) => void;
  onSelectJournal: (journalId: string) => void;
}

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  worldId,
  entries,
  propertyKeys = [],
  onClose,
  onSelectEntry,
  onSelectJournal,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      requestIdRef.current += 1;
      setResults([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const reqId = ++requestIdRef.current;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.searchWorld(worldId, trimmed);
        if (!cancelled && reqId === requestIdRef.current) {
          setResults(res);
        }
      } catch {
        if (!cancelled && reqId === requestIdRef.current) {
          setResults([]);
        }
      } finally {
        if (!cancelled && reqId === requestIdRef.current) {
          setLoading(false);
        }
      }
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [worldId, query]);

  const insertPropertyFilter = (key: string) => {
    setQuery((prev) => {
      const trimmed = prev.trim();
      return trimmed ? `${trimmed} ${key}:` : `${key}:`;
    });
    inputRef.current?.focus();
  };

  const showQuickList = query.trim() === '';

  return (
    <div className="modal-backdrop search-modal-backdrop" onClick={onClose}>
      <div className="modal-card search-modal-card" onClick={(e) => e.stopPropagation()}>
        <div
          className="search-modal-input-row"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <Search size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search entries, journals, or properties (e.g. region:Highspire)..."
            className="search-modal-input"
            style={{
              flex: 1,
              minWidth: 0,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 16,
            }}
          />
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close search">
            <X size={16} />
          </button>
        </div>

        {propertyKeys.length > 0 && (
          <div className="search-prop-bar">
            <span className="muted" style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Tag size={11} /> Property:
            </span>
            {propertyKeys.slice(0, 10).map((key) => (
              <button
                key={key}
                type="button"
                className="search-prop-chip"
                onClick={() => insertPropertyFilter(key)}
                title={`Filter by ${key}:value`}
              >
                {key}:
              </button>
            ))}
          </div>
        )}

        <div className="search-modal-results">
          {showQuickList ? (
            <>
              <div className="muted" style={{ fontSize: 11, padding: '4px 8px 6px' }}>
                Quick Jump — Entries
              </div>
              {entries.slice(0, 12).map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className="wiki-suggest-item"
                  onClick={() => {
                    onSelectEntry(e.id);
                    onClose();
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <FileText size={14} style={{ opacity: 0.65 }} />
                    {e.title}
                  </span>
                  <span className={`kind-badge kind-${e.kind}`}>{e.kind}</span>
                </button>
              ))}
            </>
          ) : loading ? (
            <div className="muted" style={{ padding: 16 }}>
              Searching...
            </div>
          ) : results.length === 0 ? (
            <div className="muted" style={{ padding: 16 }}>
              No matching entries or journals found.
            </div>
          ) : (
            results.map((r) => (
              <button
                key={`${r.doc_type}-${r.doc_id}`}
                type="button"
                className="wiki-suggest-item"
                style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}
                onClick={() => {
                  if (r.doc_type === 'journal') {
                    onSelectJournal(r.doc_id);
                  } else {
                    onSelectEntry(r.doc_id);
                  }
                  onClose();
                }}
              >
                <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
                    {r.doc_type === 'journal' ? <Calendar size={14} /> : <FileText size={14} />}
                    {r.title}
                  </span>
                  <span className={`kind-badge kind-${r.kind || 'other'}`}>
                    {r.doc_type === 'journal' ? 'journal' : r.kind || 'lore'}
                  </span>
                </div>
                {r.snippet && (
                  <span className="muted" style={{ fontSize: 12 }}>
                    {r.snippet}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
