import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  FileDown,
  Globe2,
  LayoutPanelLeft,
  Map as MapIcon,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AppearanceSettings,
  AuthState,
  Entry,
  EntryContext,
  EntryKind,
  EntrySummary,
  Journal,
  MapPin,
  SectionMode,
  SettingsTab,
  ViewMode,
  Visibility,
  World,
} from './types';
import { api } from './api';
import {
  applyAppearanceToDocument,
  cacheAppearance,
  DEFAULT_PROFILE,
  loadCachedAppearance,
} from './theme';
import { WikiTreeSidebar } from './components/WikiTreeSidebar';
import { WikiEditor } from './components/WikiEditor';
import { MapCanvas } from './components/MapCanvas';
import { CurrentView } from './components/CurrentView';
import { JournalView } from './components/JournalView';
import { QuickSearchModal } from './components/QuickSearchModal';
import { SettingsView } from './components/SettingsView';

export default function App() {
  const [appSettings, setAppSettings] = useState<AppSettings>(() => ({
    profile: DEFAULT_PROFILE,
    appearance: loadCachedAppearance(),
    security: {
      auth_disabled: false,
      password_source: 'none',
      session_ttl_days: 7,
    },
  }));

  const [auth, setAuth] = useState<AuthState | null>(null);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  // Parse URL params for deep linking & browser back/forward history
  const parseLocationParams = () => {
    const sp = new URLSearchParams(window.location.search);
    const viewParam = sp.get('view');
    const secParam = sp.get('section');
    const tabParam = sp.get('tab');
    const journalParam = sp.get('journal') || undefined;
    const settingsTab: SettingsTab =
      tabParam === 'world' ||
      tabParam === 'backups' ||
      tabParam === 'security' ||
      tabParam === 'profile'
        ? tabParam
        : 'appearance';
    return {
      world: sp.get('world') || undefined,
      entry: sp.get('entry') || undefined,
      journal: journalParam,
      settingsTab,
      view: (viewParam === 'current' ? 'current' : 'global') as ViewMode,
      section: (
        secParam === 'settings'
          ? 'settings'
          : secParam === 'journals' || journalParam
            ? 'journals'
            : secParam === 'maps'
              ? 'maps'
              : 'wiki'
      ) as SectionMode,
    };
  };

  const initialParamsRef = useRef(parseLocationParams());
  const isPoppingHistoryRef = useRef(false);
  const hasHydratedUrlRef = useRef(false);

  const [worlds, setWorlds] = useState<World[]>([]);
  const [activeWorldId, setActiveWorldId] = useState<string>('');
  const [creatingWorld, setCreatingWorld] = useState(false);
  const [newWorldName, setNewWorldName] = useState('');
  const [newWorldDesc, setNewWorldDesc] = useState('');

  const [viewMode, setViewMode] = useState<ViewMode>(() => initialParamsRef.current.view);
  const [section, setSection] = useState<SectionMode>(() => initialParamsRef.current.section);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() => initialParamsRef.current.settingsTab);
  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(
    () => initialParamsRef.current.entry || null
  );
  const [activeEntry, setActiveEntry] = useState<Entry | null>(null);
  const [entryContext, setEntryContext] = useState<EntryContext | null>(null);
  const [entryPins, setEntryPins] = useState<MapPin[]>([]);
  const [selectedJournalId, setSelectedJournalId] = useState<string | null>(
    () => initialParamsRef.current.journal || null
  );
  const [journals, setJournals] = useState<Journal[]>([]);

  const [propertyKeys, setPropertyKeys] = useState<string[]>([]);
  const [savingEntry, setSavingEntry] = useState(false);
  const [dirtyEntry, setDirtyEntry] = useState(false);
  const [uploadingMap, setUploadingMap] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [mapPanelOpen, setMapPanelOpen] = useState(false);
  const [globalMapPct, setGlobalMapPct] = useState<number>(44);
  const [draggingGlobalMap, setDraggingGlobalMap] = useState(false);
  const globalStageRef = useRef<HTMLDivElement | null>(null);
  const lastAutoMapEntryIdRef = useRef<string | null>(null);

  // Reusable property selector draft
  const [selectedPropKey, setSelectedPropKey] = useState<string>('');
  const [customPropKey, setCustomPropKey] = useState<string>('');
  const [propVal, setPropVal] = useState('');
  const mapUploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    applyAppearanceToDocument(appSettings.appearance);
    cacheAppearance(appSettings.appearance);
  }, [appSettings.appearance]);

  // Global Cmd/Ctrl+K shortcut
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Bootstrap auth
  useEffect(() => {
    api
      .me()
      .then((state) => setAuth(state))
      .catch(() => setAuth({ authenticated: false, auth_disabled: false }));
  }, []);

  const loadWorlds = useCallback(async () => {
    const list = await api.listWorlds();
    setWorlds(list);
    if (list.length > 0) {
      const requestedWorld = initialParamsRef.current.world;
      setActiveWorldId((cur) => {
        if (cur && list.some((w) => w.id === cur)) return cur;
        if (requestedWorld && list.some((w) => w.id === requestedWorld)) {
          initialParamsRef.current.world = undefined;
          return requestedWorld;
        }
        return list[0].id;
      });
    } else {
      setActiveWorldId('');
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const loaded = await api.getSettings();
      setAppSettings(loaded);
    } catch {
      // keep cached appearance & defaults if settings fetch fails
    }
  }, []);

  useEffect(() => {
    if (auth?.authenticated) {
      void loadWorlds();
      void loadSettings();
    }
  }, [auth?.authenticated, loadWorlds, loadSettings]);

  const loadTree = useCallback(async (worldId: string) => {
    if (!worldId) return;
    const list = await api.getWorldTree(worldId);
    setEntries(list);
    setSelectedEntryId((cur) => {
      if (cur && list.some((e) => e.id === cur)) return cur;
      return list[0]?.id || null;
    });
  }, []);

  const loadPropertyKeys = useCallback(async (worldId: string) => {
    if (!worldId) return;
    try {
      const keys = await api.listPropertyKeys(worldId);
      setPropertyKeys(keys);
      setSelectedPropKey((cur) => (cur ? cur : keys[0] || '__custom__'));
    } catch {
      setPropertyKeys([]);
    }
  }, []);

  const loadJournals = useCallback(async (worldId: string) => {
    if (!worldId) return;
    try {
      const list = await api.listJournals(worldId, 'desc');
      setJournals(list);
    } catch {
      setJournals([]);
    }
  }, []);

  useEffect(() => {
    if (activeWorldId) {
      void loadTree(activeWorldId);
      void loadPropertyKeys(activeWorldId);
      void loadJournals(activeWorldId);
    }
  }, [activeWorldId, loadTree, loadPropertyKeys, loadJournals]);

  const loadActiveEntry = useCallback(async (entryId: string | null) => {
    if (!entryId) {
      lastAutoMapEntryIdRef.current = null;
      setActiveEntry(null);
      setEntryContext(null);
      setEntryPins([]);
      setMapPanelOpen(false);
      return;
    }
    const [entry, ctx] = await Promise.all([
      api.getEntry(entryId),
      api.getEntryContext(entryId),
    ]);
    setActiveEntry(entry);
    setEntryContext(ctx);
    setDirtyEntry(false);
    if (lastAutoMapEntryIdRef.current !== entry.id) {
      lastAutoMapEntryIdRef.current = entry.id;
      setMapPanelOpen(Boolean(entry.map_asset_id));
    }
    if (entry.map_asset_id) {
      const pins = await api.listEntryPins(entry.id);
      setEntryPins(pins);
    } else {
      setEntryPins([]);
    }
  }, []);

  useEffect(() => {
    void loadActiveEntry(selectedEntryId);
  }, [selectedEntryId, loadActiveEntry]);

  // Listen to browser Back / Forward (Alt+Left / Alt+Right)
  useEffect(() => {
    const onPopState = () => {
      const next = parseLocationParams();
      isPoppingHistoryRef.current = true;
      if (next.world) setActiveWorldId(next.world);
      setViewMode(next.view);
      setSection(next.section);
      setSettingsTab(next.settingsTab);
      setSelectedEntryId(next.entry || null);
      setSelectedJournalId(next.journal || null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Push browser history entries whenever navigation state changes
  useEffect(() => {
    if (!activeWorldId) return;
    const url = new URL(window.location.href);
    url.searchParams.set('world', activeWorldId);
    url.searchParams.set('view', viewMode);
    url.searchParams.set('section', section);
    if (section === 'settings') {
      url.searchParams.set('tab', settingsTab);
      url.searchParams.delete('journal');
    } else {
      url.searchParams.delete('tab');
    }
    if (section === 'journals') {
      if (selectedJournalId) {
        url.searchParams.set('journal', selectedJournalId);
      } else {
        url.searchParams.delete('journal');
      }
      if (selectedEntryId) {
        url.searchParams.set('entry', selectedEntryId);
      } else {
        url.searchParams.delete('entry');
      }
    } else {
      url.searchParams.delete('journal');
      if (selectedEntryId) {
        url.searchParams.set('entry', selectedEntryId);
      } else {
        url.searchParams.delete('entry');
      }
    }

    const nextHref = url.toString();
    if (isPoppingHistoryRef.current) {
      isPoppingHistoryRef.current = false;
      return;
    }
    if (!hasHydratedUrlRef.current) {
      hasHydratedUrlRef.current = true;
      window.history.replaceState(null, '', nextHref);
      return;
    }
    if (nextHref !== window.location.href) {
      window.history.pushState(null, '', nextHref);
    }
  }, [activeWorldId, viewMode, section, settingsTab, selectedEntryId, selectedJournalId]);

  const activeWorldName = worlds.find((w) => w.id === activeWorldId)?.name || 'Atlas Wiki';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      const state = await api.login(password);
      setAuth(state);
      setPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed');
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setAuth({ authenticated: false, auth_disabled: false });
  };

  const handleToggleTheme = () => {
    const nextMode = appSettings.appearance.theme_mode === 'light' ? 'dark' : 'light';
    setAppSettings((prev) => ({
      ...prev,
      appearance: { ...prev.appearance, theme_mode: nextMode },
    }));
    void api
      .updateSettings({ appearance: { theme_mode: nextMode } })
      .then((updated) => setAppSettings(updated))
      .catch(() => {
        // local cache still keeps the toggled theme
      });
  };

  const handlePreviewAppearance = (nextAppearance: AppearanceSettings) => {
    setAppSettings((prev) => ({ ...prev, appearance: nextAppearance }));
  };

  const handleCreateWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorldName.trim()) return;
    const w = await api.createWorld(newWorldName.trim(), newWorldDesc.trim());
    setNewWorldName('');
    setNewWorldDesc('');
    setCreatingWorld(false);
    await loadWorlds();
    setActiveWorldId(w.id);
  };

  const handleCreateEntry = async (parentId: string | null) => {
    if (!activeWorldId) return;
    const created = await api.createEntry(activeWorldId, {
      parent_id: parentId,
      title: 'Untitled Entry',
      kind: 'lore',
      content_md: '',
    });
    await loadTree(activeWorldId);
    setSection('wiki');
    setSelectedEntryId(created.id);
  };

  const handleSaveEntry = async () => {
    if (!activeEntry) return;
    setSavingEntry(true);
    try {
      const updated = await api.updateEntry(activeEntry.id, {
        title: activeEntry.title,
        kind: activeEntry.kind,
        content_md: activeEntry.content_md,
        properties: activeEntry.properties,
        visibility: activeEntry.visibility,
      });
      setActiveEntry(updated);
      setDirtyEntry(false);
      await Promise.all([loadTree(activeWorldId), loadActiveEntry(updated.id)]);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleMoveParent = async (newParentId: string) => {
    if (!activeEntry) return;
    try {
      const updated = await api.moveEntry(activeEntry.id, newParentId || null);
      setActiveEntry(updated);
      await Promise.all([loadTree(activeWorldId), loadActiveEntry(updated.id)]);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Move failed');
    }
  };

  const handleDeleteEntry = async () => {
    if (!activeEntry) return;
    if (!confirm(`Delete "${activeEntry.title}"? Child entries will be promoted to root.`)) return;
    await api.deleteEntry(activeEntry.id);
    setSelectedEntryId(null);
    await loadTree(activeWorldId);
  };

  const handleUploadMap = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || !activeEntry) return;
    setUploadingMap(true);
    try {
      const updated = await api.attachEntryMap(activeEntry.id, file);
      setActiveEntry(updated);
      setMapPanelOpen(true);
      await Promise.all([loadTree(activeWorldId), loadActiveEntry(updated.id)]);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Map upload failed');
    } finally {
      setUploadingMap(false);
    }
  };

  const handleDetachMap = async () => {
    if (!activeEntry || !confirm('Remove the attached map image from this entry?')) return;
    await api.detachEntryMap(activeEntry.id);
    setMapPanelOpen(false);
    await Promise.all([loadTree(activeWorldId), loadActiveEntry(activeEntry.id)]);
  };

  const handleAddProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEntry) return;
    const key = (selectedPropKey === '__custom__' ? customPropKey : selectedPropKey)
      .trim()
      .toLowerCase();
    if (!key) return;
    if (activeWorldId && !propertyKeys.includes(key)) {
      try {
        await api.createPropertyKey(activeWorldId, key);
        await loadPropertyKeys(activeWorldId);
      } catch {
        // non-blocking: saving the entry also registers keys on the server
      }
    }
    setSelectedPropKey(key);
    const nextProps: Record<string, string> = {};
    for (const [existingKey, existingVal] of Object.entries(activeEntry.properties || {})) {
      const normalizedExisting = existingKey.trim().toLowerCase();
      if (normalizedExisting && normalizedExisting !== key) {
        nextProps[normalizedExisting] = existingVal;
      }
    }
    nextProps[key] = propVal.trim();
    setActiveEntry({
      ...activeEntry,
      properties: nextProps,
    });
    setCustomPropKey('');
    setPropVal('');
    setDirtyEntry(true);
  };

  const handleRemoveProperty = (key: string) => {
    if (!activeEntry) return;
    const next = { ...activeEntry.properties };
    delete next[key];
    setActiveEntry({ ...activeEntry, properties: next });
    setDirtyEntry(true);
  };

  const navigateToEntry = (entryId: string) => {
    setSection('wiki');
    setSelectedEntryId(entryId);
  };

  const handleGoHome = () => {
    setViewMode('global');
    setSection('wiki');
    const rootEntry = entries.find((e) => !e.parent_id) || entries[0] || null;
    setSelectedEntryId(rootEntry?.id || null);
  };

  const startGlobalMapResize = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const stage = globalStageRef.current;
    if (!stage) return;

    setDraggingGlobalMap(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEv: MouseEvent) => {
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rightPx = rect.right - moveEv.clientX;
      const pct = Math.max(24, Math.min(68, (rightPx / rect.width) * 100));
      setGlobalMapPct(pct);
    };

    const onUp = () => {
      setDraggingGlobalMap(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Open the collapsible Map panel automatically when browsing from the Maps sidebar tab
  useEffect(() => {
    if (section === 'maps') {
      setMapPanelOpen(true);
    }
  }, [section]);

  // Global Cmd/Ctrl+S shortcut to save unsaved entry changes
  useEffect(() => {
    const onSaveKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (viewMode === 'global' && (section === 'wiki' || section === 'maps') && activeEntry && dirtyEntry && !savingEntry) {
          e.preventDefault();
          void handleSaveEntry();
        }
      }
    };
    window.addEventListener('keydown', onSaveKey);
    return () => window.removeEventListener('keydown', onSaveKey);
  }, [viewMode, section, activeEntry, dirtyEntry, savingEntry]);

  const openJournal = (journalId: string) => {
    setViewMode('global');
    setSection('journals');
    setSelectedJournalId(journalId);
  };

  if (!auth) {
    return (
      <div className="login-shell">
        <div className="muted">Loading Atlas Wiki...</div>
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <div className="login-shell">
        <form className="login-card" onSubmit={handleLogin}>
          <div className="brand" style={{ fontSize: 19, marginBottom: 6 }}>
            <Compass size={22} /> Atlas Wiki
          </div>
          <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
            Personal worldbuilding wiki &amp; interactive atlas.
          </p>
          <label className="field-label">Admin Password</label>
          <input
            type="password"
            className="text-input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter password..."
            autoFocus
          />
          {loginError && (
            <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>{loginError}</div>
          )}
          <button type="submit" className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 14 }}>
            Sign In
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {/* Top Navigation Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="brand brand-btn"
            onClick={handleGoHome}
            title="Go to Home"
          >
            <Compass size={19} style={{ color: 'var(--accent)' }} />
            <span>Atlas Wiki</span>
          </button>

          <select
            className="world-select"
            value={activeWorldId}
            onChange={(e) => {
              setActiveWorldId(e.target.value);
              setSelectedEntryId(null);
            }}
            aria-label="Active World"
          >
            {worlds.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setCreatingWorld(true)}
            title="Create New World"
          >
            <Plus size={13} /> World
          </button>

          <div className="history-nav" aria-label="History Navigation">
            <button
              type="button"
              className="btn btn-icon"
              onClick={() => window.history.back()}
              title="Back (Alt+Left)"
            >
              <ArrowLeft size={14} />
            </button>
            <button
              type="button"
              className="btn btn-icon"
              onClick={() => window.history.forward()}
              title="Forward (Alt+Right)"
            >
              <ArrowRight size={14} />
            </button>
          </div>
        </div>

        {/* Prominent 2 First-Class Views Switcher (hidden on journals & settings) */}
        <div className="topbar-center">
          {section !== 'journals' && section !== 'settings' && (
            <div className="view-toggle" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'global'}
                className={viewMode === 'global' ? 'active' : ''}
                onClick={() => setViewMode('global')}
              >
                <LayoutPanelLeft size={14} /> Global View
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'current'}
                className={viewMode === 'current' ? 'active' : ''}
                onClick={() => setViewMode('current')}
              >
                <SplitSquareHorizontal size={14} /> Current View
              </button>
            </div>
          )}
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setSearchOpen(true)}
            title="Quick Switcher & Search (Ctrl/Cmd+K)"
          >
            <Search size={13} /> Search <span className="muted" style={{ fontSize: 11 }}>⌘K</span>
          </button>

          {activeWorldId && (
            <a
              className="btn btn-sm"
              href={`/api/v1/worlds/${activeWorldId}/export.zip`}
              style={{ textDecoration: 'none' }}
              title="Download full world backup (Markdown, journals, assets, maps.json ZIP)"
            >
              <Archive size={13} /> Backup World
            </a>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <div className="main-body">
        {viewMode === 'current' && section !== 'journals' && section !== 'settings' ? (
          <CurrentView
            worldId={activeWorldId}
            worldName={activeWorldName}
            entry={activeEntry}
            context={entryContext}
            entries={entries}
            onNavigateEntry={navigateToEntry}
            onOpenJournal={openJournal}
            onQuickSaveContent={async (md) => {
              if (!activeEntry) return;
              const updated = await api.updateEntry(activeEntry.id, { content_md: md });
              setActiveEntry(updated);
              await Promise.all([loadTree(activeWorldId), loadActiveEntry(updated.id)]);
            }}
            onReloadContext={() => void loadActiveEntry(selectedEntryId)}
          />
        ) : (
          <>
            <WikiTreeSidebar
              entries={entries}
              journals={journals}
              section={section}
              selectedEntryId={selectedEntryId}
              selectedJournalId={selectedJournalId}
              settingsTab={settingsTab}
              themeMode={appSettings.appearance.theme_mode}
              authDisabled={auth.auth_disabled}
              profile={appSettings.profile}
              onSelectSection={setSection}
              onSelectEntry={(id) => setSelectedEntryId(id)}
              onSelectJournal={(id) => {
                setSection('journals');
                setSelectedJournalId(id);
              }}
              onCreateEntry={handleCreateEntry}
              onSelectSettingsTab={setSettingsTab}
              onGoHome={handleGoHome}
              onToggleTheme={handleToggleTheme}
              onLogout={handleLogout}
            />

            {section === 'journals' ? (
              activeWorldId ? (
                <JournalView
                  worldId={activeWorldId}
                  worldName={activeWorldName}
                  entries={entries}
                  initialJournalId={selectedJournalId}
                  onSelectJournalId={setSelectedJournalId}
                  onNavigateEntry={navigateToEntry}
                  onJournalsMutated={() => {
                    void loadActiveEntry(selectedEntryId);
                    void loadJournals(activeWorldId);
                  }}
                />
              ) : (
                <main className="workspace" />
              )
            ) : (
              <div ref={globalStageRef} className="global-stage">
                <main className="workspace">
                  {section === 'settings' ? (
                    <SettingsView
                      tab={settingsTab}
                      settings={appSettings}
                      worlds={worlds}
                      activeWorld={worlds.find((w) => w.id === activeWorldId) || null}
                      entries={entries}
                      journalsCount={journals.length}
                      onWorldUpdated={() => void loadWorlds()}
                      onWorldDeleted={async (deletedId) => {
                        const list = await api.listWorlds();
                        setWorlds(list);
                        const nextWorld = list.find((w) => w.id !== deletedId) || null;
                        setActiveWorldId(nextWorld?.id || '');
                        setSelectedEntryId(null);
                        setSelectedJournalId(null);
                        if (!nextWorld) {
                          setEntries([]);
                          setJournals([]);
                          setActiveEntry(null);
                          setEntryContext(null);
                          setEntryPins([]);
                        }
                        setSection('wiki');
                        setViewMode('global');
                      }}
                      onWorldImported={async () => {
                        await loadWorlds();
                      }}
                      onSwitchWorld={(worldId) => {
                        setActiveWorldId(worldId);
                        setSelectedEntryId(null);
                        setSelectedJournalId(null);
                        setSection('wiki');
                        setViewMode('global');
                      }}
                      onPreviewAppearance={handlePreviewAppearance}
                      onSettingsSaved={setAppSettings}
                      onLoggedOut={() => setAuth({ authenticated: false, auth_disabled: false })}
                    />
                  ) : activeEntry ? (
                  <div className="editor-container">
                    {/* Compact Entry Action Bar */}
                    <div className="entry-header-bar">
                      <div className="entry-header-left">
                        <nav className="breadcrumbs" style={{ marginBottom: 0 }} aria-label="Entry hierarchy">
                          {entryContext?.ancestors.map((anc) => (
                            <React.Fragment key={anc.id}>
                              <button type="button" onClick={() => navigateToEntry(anc.id)}>
                                {anc.title}
                              </button>
                              <ChevronRight size={12} />
                            </React.Fragment>
                          ))}
                          <span style={{ color: 'var(--text)', fontWeight: 600 }}>{activeEntry.title || 'Untitled'}</span>
                        </nav>

                        <button
                          type="button"
                          className={`btn btn-sm ${detailsOpen ? 'active' : ''}`}
                          onClick={() => setDetailsOpen((o) => !o)}
                          title="Toggle metadata and properties"
                        >
                          <SlidersHorizontal size={12} />
                          Details
                          {Object.keys(activeEntry.properties || {}).length > 0 && (
                            <span className="muted" style={{ fontSize: 11 }}>
                              ({Object.keys(activeEntry.properties).length})
                            </span>
                          )}
                          {detailsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </button>
                      </div>

                      <div className="entry-header-right">
                        {savingEntry ? (
                          <span className="save-status">Saving...</span>
                        ) : dirtyEntry ? (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={handleSaveEntry}
                            title="Save changes (Ctrl/Cmd+S)"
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
                          href={api.entryPdfUrl(activeEntry.id)}
                          style={{ textDecoration: 'none' }}
                          title="Download print-ready A4 PDF of this entry"
                        >
                          <FileDown size={13} /> PDF
                        </a>

                        <button
                          type="button"
                          className="btn btn-icon btn-danger"
                          onClick={handleDeleteEntry}
                          title="Delete Entry"
                          aria-label="Delete Entry"
                        >
                          <Trash2 size={14} />
                        </button>

                        <button
                          type="button"
                          className={`btn btn-sm ${mapPanelOpen ? 'btn-active-accent' : ''}`}
                          onClick={() => setMapPanelOpen((open) => !open)}
                          title={mapPanelOpen ? 'Collapse Map Panel' : 'Open Map Panel'}
                        >
                          {mapPanelOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
                          <MapIcon size={13} />
                          Map
                          {activeEntry.map_asset && entryPins.length > 0 && (
                            <span style={{ fontSize: 11, opacity: 0.8 }}>({entryPins.length})</span>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Inline-Editable Document Title */}
                    <input
                      className="entry-title-input"
                      value={activeEntry.title}
                      onChange={(e) => {
                        setActiveEntry({ ...activeEntry, title: e.target.value });
                        setDirtyEntry(true);
                      }}
                      placeholder="Entry Title..."
                    />

                    {/* Slim Inline Metadata Summary when Details Drawer is Collapsed */}
                    {!detailsOpen && (
                      <div className="entry-summary-strip">
                        <span className={`kind-badge kind-${activeEntry.kind}`}>{activeEntry.kind}</span>
                        <span className="entry-summary-tag">{activeEntry.visibility}</span>
                        {Object.entries(activeEntry.properties || {})
                          .sort(([a], [b]) => a.localeCompare(b))
                          .map(([k, v]) => (
                            <span key={k} className="entry-summary-tag">
                              <strong>{k}:</strong> {v}
                            </span>
                          ))}
                      </div>
                    )}

                    {/* Collapsible Metadata & Properties Drawer */}
                    {detailsOpen && (
                      <div className="details-drawer">
                        <div className="details-meta-row">
                          <select
                            className="meta-select"
                            value={activeEntry.kind}
                            onChange={(e) => {
                              setActiveEntry({ ...activeEntry, kind: e.target.value as EntryKind });
                              setDirtyEntry(true);
                            }}
                          >
                            <option value="lore">Lore</option>
                            <option value="location">Location</option>
                            <option value="character">Character</option>
                            <option value="objective">Objective</option>
                            <option value="other">Other</option>
                          </select>

                          <select
                            className="meta-select"
                            value={activeEntry.visibility}
                            onChange={(e) => {
                              setActiveEntry({ ...activeEntry, visibility: e.target.value as Visibility });
                              setDirtyEntry(true);
                            }}
                          >
                            <option value="private">Private</option>
                            <option value="shared">Shared (Player-Ready)</option>
                          </select>

                          <select
                            className="meta-select"
                            value={activeEntry.parent_id || ''}
                            onChange={(e) => handleMoveParent(e.target.value)}
                            title="Parent Entry"
                          >
                            <option value="">Parent: Root</option>
                            {entries
                              .filter((e) => e.id !== activeEntry.id)
                              .map((e) => (
                                <option key={e.id} value={e.id}>
                                  Parent: {e.title}
                                </option>
                              ))}
                          </select>
                        </div>

                        <div>
                          <form
                            onSubmit={handleAddProperty}
                            style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
                          >
                            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
                              Properties:
                            </span>
                            <select
                              className="meta-select"
                              value={selectedPropKey}
                              onChange={(e) => setSelectedPropKey(e.target.value)}
                              aria-label="Property Key"
                            >
                              {propertyKeys.map((k) => (
                                <option key={k} value={k}>
                                  {k}
                                </option>
                              ))}
                              <option value="__custom__">+ Add new key...</option>
                            </select>
                            {selectedPropKey === '__custom__' && (
                              <input
                                className="meta-input"
                                placeholder="New property name (lowercase)..."
                                value={customPropKey}
                                onChange={(e) => setCustomPropKey(e.target.value)}
                                autoFocus
                              />
                            )}
                            <input
                              className="meta-input"
                              placeholder="Value"
                              value={propVal}
                              onChange={(e) => setPropVal(e.target.value)}
                            />
                            <button type="submit" className="btn btn-sm">
                              <Plus size={12} /> Set
                            </button>
                          </form>
                          {Object.keys(activeEntry.properties || {}).length > 0 && (
                            <div className="props-grid">
                              {Object.entries(activeEntry.properties)
                                .sort(([a], [b]) => a.localeCompare(b))
                                .map(([k, v]) => (
                                  <span key={k} className="prop-chip">
                                    <strong>{k}:</strong> {v}
                                    <button
                                      type="button"
                                      className="btn btn-ghost"
                                      style={{ padding: 0, border: 'none' }}
                                      onClick={() => handleRemoveProperty(k)}
                                      title="Remove property"
                                    >
                                      <X size={12} />
                                    </button>
                                  </span>
                                ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Centered Rich Tiptap Editor with [[ Autocomplete */}
                    <WikiEditor
                      docKey={activeEntry.id}
                      worldId={activeWorldId}
                      value={activeEntry.content_md}
                      entries={entries}
                      onChange={(md) => {
                        setActiveEntry((prev) => (prev ? { ...prev, content_md: md } : prev));
                        setDirtyEntry(true);
                      }}
                      onNavigateEntry={navigateToEntry}
                    />
                  </div>
                ) : (
                  <div style={{ textAlign: 'center', paddingTop: 80 }}>
                    <Globe2 size={36} style={{ opacity: 0.35, marginBottom: 10 }} />
                    <p className="muted">Select an entry from the Wiki Tree or create a new one.</p>
                  </div>
                )}
              </main>

              {/* Hidden file input for attaching/replacing maps */}
              <input
                ref={mapUploadInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                style={{ display: 'none' }}
                onChange={handleUploadMap}
              />

              {/* Collapsible & Draggable Right-Hand Map Panel in Global View */}
              {mapPanelOpen && activeEntry && (section === 'wiki' || section === 'maps') && (
                <>
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize editor and map panel"
                    className={`split-resizer ${draggingGlobalMap ? 'dragging' : ''}`}
                    onMouseDown={startGlobalMapResize}
                    onDoubleClick={() => setGlobalMapPct(44)}
                    title="Drag to resize • Double-click to reset"
                  />
                  <aside className="global-map-panel" style={{ flexBasis: `${globalMapPct}%` }}>
                    {activeEntry.map_asset ? (
                      <div className="global-map-panel-body">
                        <MapCanvas
                          worldId={activeWorldId}
                          mapEntryId={activeEntry.id}
                          mapTitle={`${activeEntry.title} — Map`}
                          asset={activeEntry.map_asset}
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
                                onClick={() => mapUploadInputRef.current?.click()}
                                title="Replace map image (pin positions stay intact)"
                              >
                                <Upload size={12} /> Replace
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={handleDetachMap}
                                title="Remove map from this entry"
                              >
                                Remove
                              </button>
                              <button
                                type="button"
                                className="btn btn-icon btn-ghost"
                                onClick={() => setMapPanelOpen(false)}
                                title="Collapse Map Panel"
                                aria-label="Collapse Map Panel"
                              >
                                <PanelRightClose size={15} />
                              </button>
                            </>
                          }
                          onPinsChanged={() => void loadActiveEntry(activeEntry.id)}
                          onEntryCreated={() => void loadTree(activeWorldId)}
                          onNavigateEntry={navigateToEntry}
                        />
                      </div>
                    ) : (
                      <>
                        <div className="global-map-panel-bar">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                            <MapIcon size={14} style={{ color: 'var(--accent)' }} />
                            {activeEntry.title} — Map
                          </span>
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            onClick={() => setMapPanelOpen(false)}
                            title="Collapse Map Panel"
                            aria-label="Collapse Map Panel"
                          >
                            <PanelRightClose size={15} />
                          </button>
                        </div>
                        <div className="global-map-panel-body">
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
                              onClick={() => mapUploadInputRef.current?.click()}
                            >
                              <Upload size={13} /> {uploadingMap ? 'Uploading...' : 'Upload Map'}
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </aside>
                </>
              )}
            </div>
            )}
          </>
        )}
      </div>

      {/* Create World Modal */}
      {creatingWorld && (
        <div className="modal-backdrop" onClick={() => setCreatingWorld(false)}>
          <form
            className="modal-card"
            style={{ padding: 20 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateWorld}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <strong>Create New World</strong>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setCreatingWorld(false)}>
                <X size={15} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label className="field-label">World Name</label>
                <input
                  className="text-input"
                  value={newWorldName}
                  onChange={(e) => setNewWorldName(e.target.value)}
                  placeholder="e.g. Shattered Isles"
                  autoFocus
                  required
                />
              </div>
              <div>
                <label className="field-label">Description (optional)</label>
                <textarea
                  className="text-input"
                  rows={3}
                  value={newWorldDesc}
                  onChange={(e) => setNewWorldDesc(e.target.value)}
                  placeholder="High-level theme or premise..."
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setCreatingWorld(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Create World
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Cmd/Ctrl+K Quick Search Modal */}
      {searchOpen && activeWorldId && (
        <QuickSearchModal
          worldId={activeWorldId}
          entries={entries}
          onClose={() => setSearchOpen(false)}
          onSelectEntry={navigateToEntry}
          onSelectJournal={openJournal}
        />
      )}
    </div>
  );
}
