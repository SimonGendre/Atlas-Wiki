export type EntryKind = 'lore' | 'location' | 'character' | 'objective' | 'other';
export type Visibility = 'private' | 'shared';
export type ViewMode = 'global' | 'current';
export type SectionMode = 'wiki' | 'journals' | 'maps';

export interface AuthState {
  authenticated: boolean;
  auth_disabled: boolean;
}

export interface World {
  id: string;
  slug: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface Asset {
  id: string;
  world_id: string;
  filename: string;
  mime_type: string;
  width: number;
  height: number;
  size_bytes: number;
  created_at: string;
  url: string;
}

export interface EntrySummary {
  id: string;
  world_id: string;
  parent_id: string | null;
  sort_order: number;
  title: string;
  kind: EntryKind;
  has_map: boolean;
  map_asset_id?: string | null;
  visibility: Visibility;
  excerpt?: string;
  updated_at: string;
}

export interface Entry {
  id: string;
  world_id: string;
  parent_id: string | null;
  sort_order: number;
  title: string;
  kind: EntryKind;
  content_md: string;
  properties: Record<string, string>;
  map_asset_id: string | null;
  map_asset?: Asset | null;
  visibility: Visibility;
  created_at: string;
  updated_at: string;
}

export interface JournalSummary {
  id: string;
  session_num: number;
  title: string;
  real_date: string;
  in_world_date: string;
}

export interface Journal {
  id: string;
  world_id: string;
  session_num: number;
  title: string;
  real_date: string;
  in_world_date: string;
  content_md: string;
  visibility: Visibility;
  mentions?: EntrySummary[];
  created_at: string;
  updated_at: string;
}

export interface MapPin {
  id: string;
  world_id: string;
  map_entry_id: string;
  target_entry_id: string | null;
  target_entry?: EntrySummary | null;
  label: string;
  x: number;
  y: number;
  category: string;
  color: string;
  icon: string;
  visibility: Visibility;
  created_at: string;
}

export interface ApplicableMap {
  map_entry_id: string;
  map_entry_name: string;
  asset: Asset;
  pins: MapPin[];
  focused_pin_id?: string | null;
  is_own_map: boolean;
}

export interface EntryContext {
  ancestors: EntrySummary[];
  children: EntrySummary[];
  outgoing_links: EntrySummary[];
  backlinks: EntrySummary[];
  journal_mentions: JournalSummary[];
  applicable_map: ApplicableMap | null;
}

export interface SearchResult {
  doc_type: 'entry' | 'journal';
  doc_id: string;
  title: string;
  kind?: string;
  snippet: string;
}
