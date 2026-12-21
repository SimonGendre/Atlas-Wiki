import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Globe2,
  Home,
  LogOut,
  Map as MapIcon,
  Moon,
  Palette,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  User,
  X,
} from 'lucide-react';
import type {
  EntryKind,
  EntrySummary,
  Journal,
  ProfileSettings,
  SectionMode,
  SettingsTab,
  ThemeMode,
} from '../types';
import { formatShortDate, getInitials } from '../utils/format';

const KINDS: Array<'all' | EntryKind> = ['all', 'lore', 'location', 'character', 'objective', 'other'];

interface WikiTreeSidebarProps {
  entries: EntrySummary[];
  journals: Journal[];
  section: SectionMode;
  selectedEntryId: string | null;
  selectedJournalId: string | null;
  settingsTab: SettingsTab;
  themeMode: ThemeMode;
  authDisabled: boolean;
  profile: ProfileSettings;
  isCompact: boolean;
  isPhone: boolean;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  onOpenCreateWorld: () => void;
  onSelectSection: (section: SectionMode) => void;
  onSelectEntry: (entryId: string) => void;
  onSelectJournal: (journalId: string | null) => void;
  onCreateEntry: (parentId: string | null) => void;
  onSelectSettingsTab: (tab: SettingsTab) => void;
  onGoHome: () => void;
  onToggleTheme: () => void;
  onLogout: () => void;
}

export const WikiTreeSidebar: React.FC<WikiTreeSidebarProps> = ({
  entries,
  journals,
  section,
  selectedEntryId,
  selectedJournalId,
  settingsTab,
  themeMode,
  authDisabled,
  profile,
  isCompact,
  isPhone,
  drawerOpen,
  onCloseDrawer,
  onOpenCreateWorld,
  onSelectSection,
  onSelectEntry,
  onSelectJournal,
  onCreateEntry,
  onSelectSettingsTab,
  onGoHome,
  onToggleTheme,
  onLogout,
}) => {
  const [kindFilter, setKindFilter] = useState<'all' | EntryKind>('all');
  const [searchFilter, setSearchFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [recentOpen, setRecentOpen] = useState(false);

  // Close drawer on Escape key when in compact overlay mode
  useEffect(() => {
    if (!isCompact || !drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCompact, drawerOpen, onCloseDrawer]);

  const closeIfCompact = () => {
    if (isCompact) onCloseDrawer();
  };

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

  const recentEntries = useMemo(() => {
    return [...entries]
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .slice(0, 4);
  }, [entries]);

  const recentJournals = useMemo(() => journals.slice(0, 10), [journals]);

  const recentlyMentionedEntries = useMemo(() => {
    const seen = new Set<string>();
    const ordered: EntrySummary[] = [];
    for (const j of journals) {
      for (const m of j.mentions || []) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          ordered.push(m);
          if (ordered.length >= 8) return ordered;
        }
      }
    }
    return ordered;
  }, [journals]);

  const parentIds = useMemo(() => {
    const set = new Set<string>();
    for (const key of Object.keys(childrenMap)) {
      if (key !== '__root__' && childrenMap[key].length > 0) set.add(key);
    }
    return Array.from(set);
  }, [childrenMap]);

  const allCollapsed = parentIds.length > 0 && parentIds.every((id) => collapsed[id]);

  const toggleAllCollapsed = () => {
    if (allCollapsed) {
      setCollapsed({});
    } else {
      const next: Record<string, boolean> = {};
      for (const id of parentIds) next[id] = true;
      setCollapsed(next);
    }
  };

  const trimmedQuery = searchFilter.trim().toLowerCase();
  const isFiltering = kindFilter !== 'all' || trimmedQuery !== '';

  const filteredFlat = useMemo(() => {
    if (!isFiltering) return [];
    return entries.filter((e) => {
      if (kindFilter !== 'all' && e.kind !== kindFilter) return false;
      if (trimmedQuery) {
        return (
          e.title.toLowerCase().includes(trimmedQuery) ||
          e.kind.toLowerCase().includes(trimmedQuery) ||
          (e.excerpt || '').toLowerCase().includes(trimmedQuery)
        );
      }
      return true;
    });
  }, [entries, kindFilter, trimmedQuery, isFiltering]);

  const toggleCollapse = (id: string, ev: React.MouseEvent) => {
    ev.stopPropagation();
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openSettings = (tab?: SettingsTab) => {
    if (tab) onSelectSettingsTab(tab);
    onSelectSection('settings');
    closeIfCompact();
  };

  // On phones, bottom nav switches sections so the drawer always focuses on the Wiki Tree
  const displayedSection: SectionMode = isPhone ? 'wiki' : section;

  const initials = getInitials(profile.display_name);

  const renderTree = (parentKey: string, depth: number): React.ReactNode => {
    const list = childrenMap[parentKey] || [];
    return list.map((entry) => {
      const kids = childrenMap[entry.id] || [];
      const isCollapsed = !!collapsed[entry.id];
      return (
        <div key={entry.id}>
          <div
            className={`tree-row ${selectedEntryId === entry.id && section === 'wiki' ? 'selected' : ''}`}
            style={{ paddingLeft: 8 + depth * 15 }}
            onClick={() => {
              onSelectSection('wiki');
              onSelectEntry(entry.id);
              closeIfCompact();
            }}
          >
            <button
              type="button"
              className="tree-caret"
              onClick={(ev) => toggleCollapse(entry.id, ev)}
              style={{ visibility: kids.length > 0 ? 'visible' : 'hidden' }}
              aria-label={isCollapsed ? 'Expand' : 'Collapse'}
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
                closeIfCompact();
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

  if (isCompact && !drawerOpen) {
    return null;
  }

  return (
    <>
      {isCompact && (
        <div
          className="drawer-backdrop"
          onClick={onCloseDrawer}
          aria-hidden="true"
        />
      )}
      <aside className={`sidebar ${isCompact ? 'sidebar-drawer' : ''}`}>
        {isCompact && (
          <div className="sidebar-drawer-header">
            <span className="brand" style={{ fontSize: 15 }}>
              <Compass size={17} style={{ color: 'var(--accent)' }} />
              <span>Atlas Wiki</span>
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {isPhone && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    onCloseDrawer();
                    onOpenCreateWorld();
                  }}
                >
                  <Plus size={13} /> World
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={onCloseDrawer}
                aria-label="Close navigation drawer"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        )}

        {!isPhone && (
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
        )}

      {displayedSection === 'wiki' && (
        <>
          <div className="sidebar-controls">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ justifyContent: 'center' }}
              onClick={() => {
                onCreateEntry(null);
                closeIfCompact();
              }}
            >
              <Plus size={14} /> New Entry
            </button>

            <div className="sidebar-filter-input-wrap">
              <Search size={13} className="sidebar-filter-icon" />
              <input
                type="text"
                className="sidebar-filter-input"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter entries..."
                aria-label="Filter wiki entries"
              />
              {searchFilter && (
                <button
                  type="button"
                  className="sidebar-filter-clear"
                  onClick={() => setSearchFilter('')}
                  title="Clear filter"
                >
                  <X size={12} />
                </button>
              )}
            </div>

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
            <div className="sidebar-section-header">
              <span>
                {isFiltering ? `Matches (${filteredFlat.length})` : `Wiki Tree (${entries.length})`}
              </span>
              {!isFiltering && parentIds.length > 0 && (
                <button
                  type="button"
                  className="sidebar-link-btn"
                  onClick={toggleAllCollapsed}
                >
                  {allCollapsed ? 'Expand all' : 'Collapse all'}
                </button>
              )}
            </div>

            {entries.length === 0 ? (
              <div className="muted" style={{ padding: 12 }}>
                No entries yet. Click “New Entry” to start writing.
              </div>
            ) : !isFiltering ? (
              renderTree('__root__', 0)
            ) : filteredFlat.length === 0 ? (
              <div className="muted" style={{ padding: 12 }}>
                No entries match your filter.
              </div>
            ) : (
              filteredFlat.map((entry) => (
                <div
                  key={entry.id}
                  className={`tree-row ${selectedEntryId === entry.id ? 'selected' : ''}`}
                  onClick={() => {
                    onSelectSection('wiki');
                    onSelectEntry(entry.id);
                    closeIfCompact();
                  }}
                >
                  <span className="tree-title">{entry.title}</span>
                  {entry.has_map && <MapIcon size={12} style={{ opacity: 0.7 }} />}
                  <span className={`kind-badge kind-${entry.kind}`}>{entry.kind}</span>
                </div>
              ))
            )}

            {/* Collapsible Recently Updated quick access */}
            {!isFiltering && recentEntries.length > 0 && (
              <div className="sidebar-recent-block">
                <button
                  type="button"
                  className="sidebar-collapsible-trigger"
                  aria-expanded={recentOpen}
                  onClick={() => setRecentOpen((open) => !open)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {recentOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <Clock size={11} />
                    Recently Updated ({recentEntries.length})
                  </span>
                </button>
                {recentOpen &&
                  recentEntries.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      className={`sidebar-recent-row ${selectedEntryId === entry.id ? 'selected' : ''}`}
                      onClick={() => {
                        onSelectSection('wiki');
                        onSelectEntry(entry.id);
                        closeIfCompact();
                      }}
                    >
                      <span className="tree-title">{entry.title}</span>
                      <span className="sidebar-recent-date">{formatShortDate(entry.updated_at)}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        </>
      )}

      {displayedSection === 'maps' && (
        <div className="sidebar-scroll">
          <div className="sidebar-section-header">
            <span>Attached Maps ({mapEntries.length})</span>
          </div>
          {mapEntries.length === 0 ? (
            <div className="muted" style={{ padding: 12 }}>
              No maps attached yet. Open any wiki entry and click Map to upload an image.
            </div>
          ) : (
            mapEntries.map((entry) => (
              <div
                key={entry.id}
                className={`tree-row ${selectedEntryId === entry.id ? 'selected' : ''}`}
                onClick={() => {
                  onSelectEntry(entry.id);
                  closeIfCompact();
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

      {displayedSection === 'journals' && (
        <div className="sidebar-scroll">
          <div className="sidebar-section-header">
            <span>Recent Journals ({recentJournals.length})</span>
            {selectedJournalId && (
              <button
                type="button"
                className="sidebar-link-btn"
                onClick={() => {
                  onSelectJournal(null);
                  closeIfCompact();
                }}
              >
                All sessions
              </button>
            )}
          </div>

          {recentJournals.length === 0 ? (
            <div className="muted" style={{ padding: '4px 8px 14px', lineHeight: 1.5 }}>
              No session journals yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {recentJournals.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  className={`sidebar-recent-row ${selectedJournalId === j.id ? 'selected' : ''}`}
                  onClick={() => {
                    onSelectJournal(j.id);
                    closeIfCompact();
                  }}
                >
                  <span className="tree-title">
                    <strong style={{ marginRight: 5 }}>#{j.session_num}</strong>
                    {j.title}
                  </span>
                  <span className="sidebar-recent-date">
                    {formatShortDate(j.real_date) || j.real_date}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="sidebar-recent-block">
            <div className="sidebar-section-header">
              <span>Recently Mentioned</span>
            </div>
            {recentlyMentionedEntries.length === 0 ? (
              <div className="muted" style={{ padding: '4px 8px', fontSize: 12, lineHeight: 1.5 }}>
                Mention wiki entries with <code>[[</code> in a session to quick-jump here.
              </div>
            ) : (
              recentlyMentionedEntries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="sidebar-recent-row"
                  onClick={() => {
                    onSelectSection('wiki');
                    onSelectEntry(entry.id);
                    closeIfCompact();
                  }}
                >
                  <span className="tree-title">{entry.title}</span>
                  <span className={`kind-badge kind-${entry.kind}`} style={{ fontSize: 10 }}>
                    {entry.kind.slice(0, 3)}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {displayedSection === 'settings' && (
        <div className="sidebar-scroll">
          <div className="sidebar-section-header">
            <span>Settings</span>
          </div>
          {(
            [
              { id: 'world', label: 'World Dashboard', icon: Globe2 },
              { id: 'appearance', label: 'Appearance & Fonts', icon: Palette },
              { id: 'backups', label: 'Backups & Exports', icon: Archive },
              { id: 'security', label: 'Security', icon: Shield },
              { id: 'profile', label: 'Profile', icon: User },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.id}
                className={`tree-row ${settingsTab === item.id ? 'selected' : ''}`}
                onClick={() => {
                  onSelectSettingsTab(item.id);
                  closeIfCompact();
                }}
              >
                <Icon size={14} />
                <span className="tree-title">{item.label}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Quick Settings Menu pinned to bottom of sidebar */}
      <div className="sidebar-footer" aria-label="Quick settings">
        <button
          type="button"
          className={`sidebar-profile-btn ${section === 'settings' && settingsTab === 'profile' ? 'active' : ''}`}
          onClick={() => openSettings('profile')}
          title="Open profile & settings"
        >
          <span
            className="sidebar-avatar"
            style={{ backgroundColor: profile.avatar_color || 'var(--accent)' }}
          >
            {initials}
          </span>
          <span className="sidebar-profile-meta">
            <span className="sidebar-profile-name">{profile.display_name || 'Worldbuilder'}</span>
            {profile.role && <span className="sidebar-profile-role">{profile.role}</span>}
          </span>
        </button>

        <div className="sidebar-quick-actions">
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => {
              onGoHome();
              closeIfCompact();
            }}
            title="Home"
            aria-label="Home"
          >
            <Home size={14} />
          </button>

          <button
            type="button"
            className={`btn btn-sm sidebar-quick-btn ${section === 'settings' ? 'active' : ''}`}
            onClick={() => openSettings()}
            title="Open Settings"
          >
            <Settings size={14} />
            <span>Settings</span>
          </button>

          <button
            type="button"
            className="btn btn-sm sidebar-quick-btn"
            onClick={onToggleTheme}
            title={`Switch to ${themeMode === 'light' ? 'Dark' : 'Light'} Mode`}
          >
            {themeMode === 'light' ? <Moon size={14} /> : <Sun size={14} />}
            <span>{themeMode === 'light' ? 'Dark' : 'Light'}</span>
          </button>

          {!authDisabled && (
            <button
              type="button"
              className="btn btn-icon btn-danger"
              onClick={onLogout}
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut size={14} />
            </button>
          )}
        </div>
      </div>
    </aside>
    </>
  );
};
