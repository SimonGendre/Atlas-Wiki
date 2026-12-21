import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  AppearanceSettings,
  AuthState,
  EntrySummary,
  Journal,
  SectionMode,
  SettingsTab,
  World,
} from './types';
import { api } from './api';
import {
  applyAppearanceToDocument,
  cacheAppearance,
  DEFAULT_PROFILE,
  loadCachedAppearance,
} from './theme';
import { LoginScreen } from './components/LoginScreen';
import { TopBar } from './components/TopBar';
import { CreateWorldModal } from './components/CreateWorldModal';
import { EntryWorkspace } from './components/EntryWorkspace';
import { WikiTreeSidebar } from './components/WikiTreeSidebar';
import { JournalView } from './components/JournalView';
import { QuickSearchModal } from './components/QuickSearchModal';
import { SettingsView } from './components/SettingsView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MapsListView } from './components/MapsListView';
import { useDialog } from './components/DialogProvider';
import { useViewportMode } from './hooks/useWorkspaceHelpers';

function parseLocationParams() {
  const sp = new URLSearchParams(window.location.search);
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
}

export default function App() {
  const { confirm, notify } = useDialog();
  const viewport = useViewportMode();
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

  const initialParamsRef = useRef(parseLocationParams());
  const isPoppingHistoryRef = useRef(false);
  const hasHydratedUrlRef = useRef(false);
  const worldLoadReqIdRef = useRef(0);
  const entryDirtyRef = useRef(false);

  const [worlds, setWorlds] = useState<World[]>([]);
  const [activeWorldId, setActiveWorldId] = useState<string>('');
  const [creatingWorld, setCreatingWorld] = useState(false);

  const [section, setSection] = useState<SectionMode>(() => initialParamsRef.current.section);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() => initialParamsRef.current.settingsTab);
  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(
    () => initialParamsRef.current.entry || null
  );
  const [selectedJournalId, setSelectedJournalId] = useState<string | null>(
    () => initialParamsRef.current.journal || null
  );
  const [journals, setJournals] = useState<Journal[]>([]);
  const [propertyKeys, setPropertyKeys] = useState<string[]>([]);
  const [entryReloadNonce, setEntryReloadNonce] = useState(0);
  const [autoEditEntryId, setAutoEditEntryId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isEditingContent, setIsEditingContent] = useState(false);
  const [openMapTrigger, setOpenMapTrigger] = useState(0);

  // Close compact drawer automatically if viewport widens to desktop
  useEffect(() => {
    if (!viewport.isCompact && drawerOpen) {
      setDrawerOpen(false);
    }
  }, [viewport.isCompact, drawerOpen]);

  useEffect(() => {
    applyAppearanceToDocument(appSettings.appearance);
    cacheAppearance(appSettings.appearance);
  }, [appSettings.appearance]);

  // Warn before closing/reloading tab with unsaved entry edits
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (entryDirtyRef.current) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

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

  const confirmDiscardUnsaved = useCallback(async () => {
    if (!entryDirtyRef.current) return true;
    return confirm({
      title: 'Discard unsaved changes?',
      message: 'Your edits to the current entry have not been saved yet.',
      confirmLabel: 'Yes, Discard',
      cancelLabel: 'No',
      danger: true,
    });
  }, [confirm]);

  const handleEntryDirtyChange = useCallback((dirty: boolean) => {
    entryDirtyRef.current = dirty;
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
    const reqId = worldLoadReqIdRef.current;
    const list = await api.getWorldTree(worldId);
    if (reqId !== worldLoadReqIdRef.current) return;
    setEntries(list);
    setSelectedEntryId((cur) => {
      if (cur && list.some((e) => e.id === cur)) return cur;
      return list[0]?.id || null;
    });
  }, []);

  const loadPropertyKeys = useCallback(async (worldId: string) => {
    if (!worldId) return;
    const reqId = worldLoadReqIdRef.current;
    try {
      const keys = await api.listPropertyKeys(worldId);
      if (reqId !== worldLoadReqIdRef.current) return;
      setPropertyKeys(keys);
    } catch {
      if (reqId !== worldLoadReqIdRef.current) return;
      setPropertyKeys([]);
    }
  }, []);

  const loadJournals = useCallback(async (worldId: string) => {
    if (!worldId) return;
    const reqId = worldLoadReqIdRef.current;
    try {
      const list = await api.listJournals(worldId, 'desc');
      if (reqId !== worldLoadReqIdRef.current) return;
      setJournals(list);
    } catch {
      if (reqId !== worldLoadReqIdRef.current) return;
      setJournals([]);
    }
  }, []);

  useEffect(() => {
    if (!activeWorldId) return;
    worldLoadReqIdRef.current += 1;
    void loadTree(activeWorldId);
    void loadPropertyKeys(activeWorldId);
    void loadJournals(activeWorldId);
  }, [activeWorldId, loadTree, loadPropertyKeys, loadJournals]);

  // Listen to browser Back / Forward (Alt+Left / Alt+Right)
  useEffect(() => {
    const onPopState = () => {
      const next = parseLocationParams();
      isPoppingHistoryRef.current = true;
      if (next.world) setActiveWorldId(next.world);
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
    url.searchParams.delete('view');
    url.searchParams.set('section', section);
    if (section === 'settings') {
      url.searchParams.set('tab', settingsTab);
      url.searchParams.delete('journal');
    } else {
      url.searchParams.delete('tab');
    }
    if (section === 'journals' && selectedJournalId) {
      url.searchParams.set('journal', selectedJournalId);
    } else {
      url.searchParams.delete('journal');
    }
    if (selectedEntryId) {
      url.searchParams.set('entry', selectedEntryId);
    } else {
      url.searchParams.delete('entry');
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
  }, [activeWorldId, section, settingsTab, selectedEntryId, selectedJournalId]);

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

  const handleSelectWorld = async (worldId: string) => {
    if (worldId === activeWorldId || !(await confirmDiscardUnsaved())) return;
    setActiveWorldId(worldId);
    setSelectedEntryId(null);
    setSelectedJournalId(null);
  };

  const handleSelectSection = async (nextSection: SectionMode) => {
    const leavingEntryWorkspace =
      (section === 'wiki' || section === 'maps') && nextSection !== 'wiki' && nextSection !== 'maps';
    const leavingJournalWorkspace = section === 'journals' && nextSection !== 'journals';
    if ((leavingEntryWorkspace || leavingJournalWorkspace) && !(await confirmDiscardUnsaved())) return;
    setDrawerOpen(false);
    setSection(nextSection);
  };

  const handleOpenMapFromDirectory = async (entryId: string) => {
    if ((section !== 'wiki' || entryId !== selectedEntryId) && !(await confirmDiscardUnsaved())) return;
    setSection('wiki');
    setSelectedEntryId(entryId);
    setOpenMapTrigger((n) => n + 1);
  };

  const handleCreateEntry = async (parentId: string | null) => {
    if (!activeWorldId || !(await confirmDiscardUnsaved())) return;
    try {
      const created = await api.createEntry(activeWorldId, {
        parent_id: parentId,
        title: 'Untitled Entry',
        kind: 'lore',
        content_md: '',
      });
      await loadTree(activeWorldId);
      setAutoEditEntryId(created.id);
      setSection('wiki');
      setSelectedEntryId(created.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create entry', 'error');
    }
  };

  const navigateToEntry = useCallback(
    async (entryId: string) => {
      if ((section !== 'wiki' || entryId !== selectedEntryId) && !(await confirmDiscardUnsaved())) return;
      setSection('wiki');
      setSelectedEntryId(entryId);
    },
    [section, selectedEntryId, confirmDiscardUnsaved]
  );

  const handleSelectEntry = async (entryId: string) => {
    if ((section !== 'wiki' && section !== 'maps') || entryId !== selectedEntryId) {
      if (!(await confirmDiscardUnsaved())) return;
    }
    setSelectedEntryId(entryId);
  };

  const handleGoHome = async () => {
    const rootEntry = entries.find((e) => !e.parent_id) || entries[0] || null;
    const nextId = rootEntry?.id || null;
    if ((section !== 'wiki' || nextId !== selectedEntryId) && !(await confirmDiscardUnsaved())) return;
    setSection('wiki');
    setSelectedEntryId(nextId);
  };

  const openJournal = useCallback(
    async (journalId: string) => {
      if ((section !== 'journals' || journalId !== selectedJournalId) && !(await confirmDiscardUnsaved())) return;
      setSection('journals');
      setSelectedJournalId(journalId);
    },
    [section, selectedJournalId, confirmDiscardUnsaved]
  );

  const handleEntriesChanged = useCallback(async () => {
    await loadTree(activeWorldId);
  }, [activeWorldId, loadTree]);

  const handlePropertyKeysChanged = useCallback(async () => {
    await loadPropertyKeys(activeWorldId);
  }, [activeWorldId, loadPropertyKeys]);

  const handleEntryDeleted = useCallback(async () => {
    setSelectedEntryId(null);
    await loadTree(activeWorldId);
  }, [activeWorldId, loadTree]);

  const handleConsumeAutoEditEntry = useCallback(() => {
    setAutoEditEntryId(null);
  }, []);

  if (!auth || !auth.authenticated) {
    return <LoginScreen loading={!auth} onAuthenticated={setAuth} />;
  }

  return (
    <div className={`app-shell ${viewport.isPhone && !isEditingContent ? 'has-mobile-nav' : ''}`}>
      <TopBar
        worlds={worlds}
        activeWorldId={activeWorldId}
        isCompact={viewport.isCompact}
        isPhone={viewport.isPhone}
        drawerOpen={drawerOpen}
        onToggleDrawer={() => setDrawerOpen((o) => !o)}
        onGoHome={handleGoHome}
        onSelectWorld={handleSelectWorld}
        onOpenCreateWorld={() => setCreatingWorld(true)}
        onOpenSearch={() => setSearchOpen(true)}
      />

      <div className="main-body">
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
          isCompact={viewport.isCompact}
          isPhone={viewport.isPhone}
          drawerOpen={drawerOpen}
          onCloseDrawer={() => setDrawerOpen(false)}
          onOpenCreateWorld={() => setCreatingWorld(true)}
          onSelectSection={handleSelectSection}
          onSelectEntry={handleSelectEntry}
          onSelectJournal={async (id) => {
            if ((section !== 'journals' || id !== selectedJournalId) && !(await confirmDiscardUnsaved())) return;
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
              entries={entries}
              initialJournalId={selectedJournalId}
              onSelectJournalId={setSelectedJournalId}
              onNavigateEntry={navigateToEntry}
              onJournalsMutated={() => {
                setEntryReloadNonce((n) => n + 1);
                void loadJournals(activeWorldId);
              }}
              onDirtyChange={handleEntryDirtyChange}
              onEditingChange={setIsEditingContent}
            />
          ) : (
            <main className="workspace" />
          )
        ) : section === 'settings' ? (
          <div className="global-stage">
            <main className="workspace">
              <SettingsView
                tab={settingsTab}
                settings={appSettings}
                worlds={worlds}
                activeWorld={worlds.find((w) => w.id === activeWorldId) || null}
                entries={entries}
                journalsCount={journals.length}
                isCompact={viewport.isCompact}
                themeMode={appSettings.appearance.theme_mode}
                authDisabled={auth.auth_disabled}
                onSelectTab={setSettingsTab}
                onToggleTheme={handleToggleTheme}
                onLogout={handleLogout}
                onOpenCreateWorld={() => setCreatingWorld(true)}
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
                  }
                  setSection('wiki');
                }}
                onWorldImported={async () => {
                  await loadWorlds();
                }}
                onSwitchWorld={(worldId) => {
                  setActiveWorldId(worldId);
                  setSelectedEntryId(null);
                  setSelectedJournalId(null);
                  setSection('wiki');
                }}
                onPreviewAppearance={handlePreviewAppearance}
                onSettingsSaved={setAppSettings}
                onLoggedOut={() => setAuth({ authenticated: false, auth_disabled: false })}
              />
            </main>
          </div>
        ) : viewport.isPhone && section === 'maps' ? (
          <MapsListView
            entries={entries}
            onOpenMapEntry={(id) => void handleOpenMapFromDirectory(id)}
          />
        ) : (
          <EntryWorkspace
            worldId={activeWorldId}
            section={section}
            selectedEntryId={selectedEntryId}
            entries={entries}
            propertyKeys={propertyKeys}
            reloadNonce={entryReloadNonce}
            autoEditEntryId={autoEditEntryId}
            openMapTrigger={openMapTrigger}
            onConsumeAutoEditEntry={handleConsumeAutoEditEntry}
            onCreateChildEntry={(parentId) => void handleCreateEntry(parentId)}
            onEntriesChanged={handleEntriesChanged}
            onPropertyKeysChanged={handlePropertyKeysChanged}
            onEntryDeleted={handleEntryDeleted}
            onNavigateEntry={navigateToEntry}
            onOpenJournal={openJournal}
            onDirtyChange={handleEntryDirtyChange}
            onEditingChange={setIsEditingContent}
          />
        )}
      </div>

      {viewport.isPhone && !isEditingContent && (
        <MobileBottomNav
          section={section}
          drawerOpen={drawerOpen}
          onSelectSection={(sec) => void handleSelectSection(sec)}
          onToggleTreeDrawer={() => setDrawerOpen((o) => !o)}
        />
      )}

      {creatingWorld && (
        <CreateWorldModal
          onClose={() => setCreatingWorld(false)}
          onCreated={async (world) => {
            await loadWorlds();
            setActiveWorldId(world.id);
            setSelectedEntryId(null);
            setSelectedJournalId(null);
          }}
        />
      )}

      {searchOpen && activeWorldId && (
        <QuickSearchModal
          worldId={activeWorldId}
          entries={entries}
          propertyKeys={propertyKeys}
          onClose={() => setSearchOpen(false)}
          onSelectEntry={navigateToEntry}
          onSelectJournal={openJournal}
        />
      )}
    </div>
  );
}
