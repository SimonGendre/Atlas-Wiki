import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpDown, Calendar, FileDown, Plus, Save, Trash2 } from 'lucide-react';
import type { EntrySummary, Journal, Visibility } from '../types';
import { api } from '../api';
import { WikiEditor } from './WikiEditor';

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
  worldName,
  entries,
  initialJournalId,
  onSelectJournalId,
  onNavigateEntry,
  onJournalsMutated,
}) => {
  const [journals, setJournals] = useState<Journal[]>([]);
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const [active, setActive] = useState<Journal | null>(null);
  const [saving, setSaving] = useState(false);

  const selectActive = (j: Journal | null) => {
    setActive(j);
    onSelectJournalId?.(j ? j.id : null);
  };

  const loadJournals = async (sortOrder = order) => {
    const list = await api.listJournals(worldId, sortOrder);
    setJournals(list);
    if (initialJournalId) {
      const found = list.find((j) => j.id === initialJournalId);
      setActive(found || null);
    } else {
      setActive((cur) => (cur ? list.find((j) => j.id === cur.id) || null : null));
    }
  };

  useEffect(() => {
    void loadJournals(order);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldId, order, initialJournalId]);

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
      await loadJournals();
      onJournalsMutated();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to save session');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this session journal?')) return;
    await api.deleteJournal(id);
    selectActive(null);
    await loadJournals();
    onJournalsMutated();
  };

  if (active) {
    return (
      <div className="editor-container">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <button type="button" className="btn btn-sm" onClick={() => selectActive(null)}>
            <ArrowLeft size={14} /> Back to Journal Stream
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <a
              className="btn btn-sm"
              href={api.journalPdfUrl(active.id)}
              style={{ textDecoration: 'none' }}
              title="Download print-ready PDF of this session recap with clickable wiki links"
            >
              <FileDown size={14} /> Export PDF
            </a>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDelete(active.id)}>
              <Trash2 size={14} /> Delete
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={handleSave}>
              <Save size={14} /> {saving ? 'Saving...' : 'Save Session'}
            </button>
          </div>
        </div>

        <input
          className="entry-title-input"
          value={active.title}
          onChange={(e) => setActive({ ...active, title: e.target.value })}
          placeholder="Session Title..."
        />

        <div className="meta-bar">
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <span className="muted">Session #</span>
            <input
              type="number"
              className="meta-input"
              style={{ width: 68 }}
              min={1}
              value={active.session_num}
              onChange={(e) => setActive({ ...active, session_num: Number(e.target.value) || 1 })}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <span className="muted">Real Date</span>
            <input
              type="date"
              className="meta-input"
              value={active.real_date}
              onChange={(e) => setActive({ ...active, real_date: e.target.value })}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, flex: 1 }}>
            <span className="muted">In-World Date</span>
            <input
              type="text"
              className="meta-input"
              style={{ flex: 1, minWidth: 160 }}
              placeholder="e.g. 4th of Frostfall, Year 312"
              value={active.in_world_date}
              onChange={(e) => setActive({ ...active, in_world_date: e.target.value })}
            />
          </label>
          <select
            className="meta-select"
            value={active.visibility}
            onChange={(e) => setActive({ ...active, visibility: e.target.value as Visibility })}
          >
            <option value="private">Private</option>
            <option value="shared">Shared</option>
          </select>
        </div>

        <WikiEditor
          docKey={`journal-${active.id}`}
          worldId={worldId}
          value={active.content_md}
          entries={entries}
          placeholder="Summarize the episode/session. Type [[ to link characters, locations, or objectives..."
          onChange={(md) => setActive((prev) => (prev ? { ...prev, content_md: md } : prev))}
          onNavigateEntry={onNavigateEntry}
        />

        {active.mentions && active.mentions.length > 0 && (
          <div className="card" style={{ marginTop: 18 }}>
            <h4 className="card-title">Linked Wiki Entries</h4>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {active.mentions.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onNavigateEntry(m.id)}
                >
                  <span>{m.title}</span>
                  <span className={`kind-badge kind-${m.kind}`}>{m.kind}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="journal-stream">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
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
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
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
  );
};
