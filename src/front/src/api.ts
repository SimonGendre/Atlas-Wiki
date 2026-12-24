import type {
  AppSettings,
  AppearanceSettings,
  Asset,
  AuthState,
  BackupListResponse,
  BackupSnapshot,
  Entry,
  EntryContext,
  EntryKind,
  EntrySummary,
  Journal,
  MapPin,
  ProfileSettings,
  SearchResult,
  SecuritySettings,
  Visibility,
  World,
  WorldImportResult,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export const api = {
  // Auth
  me: () => request<AuthState>('/api/v1/auth/me'),
  login: (password: string) =>
    request<AuthState>('/api/v1/auth/login', jsonInit('POST', { password })),
  logout: () => request<{ ok: boolean }>('/api/v1/auth/logout', { method: 'POST' }),

  // Worlds
  listWorlds: () => request<World[]>('/api/v1/worlds'),
  createWorld: (name: string, description = '') =>
    request<World>('/api/v1/worlds', jsonInit('POST', { name, description })),
  updateWorld: (id: string, patch: Partial<Pick<World, 'name' | 'description'>>) =>
    request<World>(`/api/v1/worlds/${id}`, jsonInit('PATCH', patch)),
  deleteWorld: (id: string, confirmName?: string) => {
    const qs = confirmName ? `?confirm=${encodeURIComponent(confirmName)}` : '';
    return request<{ deleted: boolean }>(`/api/v1/worlds/${encodeURIComponent(id)}${qs}`, {
      method: 'DELETE',
    });
  },
  importWorldZip: (file: File, name?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (name && name.trim()) {
      form.append('name', name.trim());
    }
    return request<WorldImportResult>('/api/v1/worlds/import.zip', {
      method: 'POST',
      body: form,
    });
  },
  listPropertyKeys: (worldId: string) =>
    request<string[]>(`/api/v1/worlds/${worldId}/property-keys`),
  createPropertyKey: (worldId: string, key: string) =>
    request<{ key: string }>(`/api/v1/worlds/${worldId}/property-keys`, jsonInit('POST', { key })),

  // Entries & Tree & Context
  getWorldTree: (worldId: string) =>
    request<EntrySummary[]>(`/api/v1/worlds/${worldId}/tree`),
  createEntry: (
    worldId: string,
    payload: {
      parent_id?: string | null;
      title: string;
      kind: EntryKind;
      content_md?: string;
      properties?: Record<string, string>;
      visibility?: Visibility;
    }
  ) => request<Entry>(`/api/v1/worlds/${worldId}/entries`, jsonInit('POST', payload)),
  getEntry: (id: string) => request<Entry>(`/api/v1/entries/${id}`),
  updateEntry: (
    id: string,
    patch: Partial<{
      title: string;
      kind: EntryKind;
      content_md: string;
      properties: Record<string, string>;
      visibility: Visibility;
    }>
  ) => request<Entry>(`/api/v1/entries/${id}`, jsonInit('PATCH', patch)),
  deleteEntry: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/entries/${id}`, { method: 'DELETE' }),
  moveEntry: (id: string, parent_id: string | null, sort_order?: number) =>
    request<Entry>(`/api/v1/entries/${id}/move`, jsonInit('POST', { parent_id, sort_order })),
  getEntryContext: (id: string) =>
    request<EntryContext>(`/api/v1/entries/${id}/context`),

  // Journals
  listJournals: (worldId: string, order: 'desc' | 'asc' = 'desc') =>
    request<Journal[]>(`/api/v1/worlds/${worldId}/journals?order=${order}`),
  createJournal: (
    worldId: string,
    payload: {
      session_num?: number;
      title: string;
      real_date?: string;
      in_world_date?: string;
      content_md?: string;
      visibility?: Visibility;
    }
  ) => request<Journal>(`/api/v1/worlds/${worldId}/journals`, jsonInit('POST', payload)),
  updateJournal: (
    id: string,
    patch: Partial<{
      session_num: number;
      title: string;
      real_date: string;
      in_world_date: string;
      content_md: string;
      visibility: Visibility;
    }>
  ) => request<Journal>(`/api/v1/journals/${id}`, jsonInit('PATCH', patch)),
  deleteJournal: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/journals/${id}`, { method: 'DELETE' }),

  // Maps & Pins & Assets
  uploadAsset: (worldId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<Asset>(`/api/v1/worlds/${worldId}/assets`, {
      method: 'POST',
      body: form,
    });
  },
  attachEntryMap: (entryId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<Entry>(`/api/v1/entries/${entryId}/map`, {
      method: 'POST',
      body: form,
    });
  },
  detachEntryMap: (entryId: string) =>
    request<Entry>(`/api/v1/entries/${entryId}/map`, { method: 'DELETE' }),
  listEntryPins: (entryId: string) =>
    request<MapPin[]>(`/api/v1/entries/${entryId}/pins`),
  createPin: (
    mapEntryId: string,
    payload: {
      target_entry_id?: string | null;
      label: string;
      x: number;
      y: number;
      category?: string;
      color?: string;
      icon?: string;
      visibility?: Visibility;
    }
  ) => request<MapPin>(`/api/v1/entries/${mapEntryId}/pins`, jsonInit('POST', payload)),
  updatePin: (
    pinId: string,
    patch: Partial<{
      target_entry_id: string | null;
      clear_target: boolean;
      label: string;
      x: number;
      y: number;
      category: string;
      color: string;
      icon: string;
      visibility: Visibility;
    }>
  ) => request<MapPin>(`/api/v1/pins/${pinId}`, jsonInit('PATCH', patch)),
  deletePin: (pinId: string) =>
    request<{ deleted: boolean }>(`/api/v1/pins/${pinId}`, { method: 'DELETE' }),

  // Search & Export URLs
  searchWorld: (worldId: string, q: string) =>
    request<SearchResult[]>(`/api/v1/worlds/${worldId}/search?q=${encodeURIComponent(q)}`),
  worldExportZipUrl: (worldId: string) =>
    `/api/v1/worlds/${encodeURIComponent(worldId)}/export.zip`,
  worldPdfUrl: (worldId: string) =>
    `/api/v1/worlds/${encodeURIComponent(worldId)}/export.pdf?origin=${encodeURIComponent(window.location.origin)}`,
  entryPdfUrl: (entryId: string) =>
    `/api/v1/entries/${encodeURIComponent(entryId)}/export.pdf?origin=${encodeURIComponent(window.location.origin)}`,
  journalPdfUrl: (journalId: string) =>
    `/api/v1/journals/${encodeURIComponent(journalId)}/export.pdf?origin=${encodeURIComponent(window.location.origin)}`,

  // Settings & Backups
  getSettings: () => request<AppSettings>('/api/v1/settings'),
  updateSettings: (patch: {
    profile?: Partial<ProfileSettings>;
    appearance?: Partial<AppearanceSettings>;
    security?: { session_ttl_days?: number };
  }) => request<AppSettings>('/api/v1/settings', jsonInit('PATCH', patch)),
  updatePassword: (current_password: string, new_password: string) =>
    request<{ ok: boolean; security: SecuritySettings }>(
      '/api/v1/settings/password',
      jsonInit('POST', { current_password, new_password })
    ),
  revokeAllSessions: (keep_current = true) =>
    request<{ ok: boolean; keep_current: boolean }>(
      '/api/v1/settings/revoke-sessions',
      jsonInit('POST', { keep_current })
    ),
  listBackups: () => request<BackupListResponse>('/api/v1/backups'),
  createBackupSnapshot: () =>
    request<BackupSnapshot>('/api/v1/backups/snapshot', { method: 'POST' }),
  deleteBackupSnapshot: (name: string) =>
    request<{ deleted: boolean }>(`/api/v1/backups/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  backupDownloadUrl: (name: string) => `/api/v1/backups/${encodeURIComponent(name)}/download`,
};
