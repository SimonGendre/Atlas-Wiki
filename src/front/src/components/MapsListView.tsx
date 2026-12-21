import React from 'react';
import { ChevronRight, Map as MapIcon } from 'lucide-react';
import type { EntrySummary } from '../types';

interface MapsListViewProps {
  entries: EntrySummary[];
  onOpenMapEntry: (entryId: string) => void;
}

export const MapsListView: React.FC<MapsListViewProps> = ({ entries, onOpenMapEntry }) => {
  const mapEntries = entries.filter((e) => e.has_map);

  return (
    <main className="workspace">
      <div className="journal-stream">
        <div style={{ marginBottom: 4 }}>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 26, margin: 0 }}>Atlas Maps</h1>
          <div className="muted">Tap any map to inspect pins and jump into linked entries.</div>
        </div>

        {mapEntries.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: 32 }}>
            <MapIcon size={28} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div className="muted">
              No maps attached yet. Open any wiki entry, tap Map, and upload an image.
            </div>
          </div>
        ) : (
          <div className="maps-mobile-list">
            {mapEntries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="map-list-card"
                onClick={() => onOpenMapEntry(entry.id)}
              >
                <div className="map-list-card-icon">
                  <MapIcon size={18} />
                </div>
                <div className="map-list-card-body">
                  <div className="map-list-card-top">
                    <strong>{entry.title}</strong>
                    <span className={`kind-badge kind-${entry.kind}`}>{entry.kind}</span>
                  </div>
                  {entry.excerpt && <p className="related-item-excerpt" style={{ margin: 0 }}>{entry.excerpt}</p>}
                </div>
                <ChevronRight size={16} className="muted" style={{ flexShrink: 0 }} />
              </button>
            ))}
          </div>
        )}
      </div>
    </main>
  );
};
