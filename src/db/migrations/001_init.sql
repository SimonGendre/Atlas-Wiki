-- Initial schema for Worldbuilding Wiki & Interactive Atlas (v1)

CREATE TABLE IF NOT EXISTS worlds (
  id          TEXT PRIMARY KEY,
  slug        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  id          TEXT PRIMARY KEY,
  world_id    TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL,
  mime_type   TEXT NOT NULL,
  width       INTEGER NOT NULL DEFAULT 0,
  height      INTEGER NOT NULL DEFAULT 0,
  size_bytes  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assets_world ON assets(world_id);

CREATE TABLE IF NOT EXISTS entries (
  id            TEXT PRIMARY KEY,
  world_id      TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  parent_id     TEXT REFERENCES entries(id) ON DELETE SET NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  title         TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'lore',
  content_md    TEXT NOT NULL DEFAULT '',
  properties    TEXT NOT NULL DEFAULT '{}',
  map_asset_id  TEXT REFERENCES assets(id) ON DELETE SET NULL,
  visibility    TEXT NOT NULL DEFAULT 'private',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entries_world ON entries(world_id);
CREATE INDEX IF NOT EXISTS idx_entries_parent ON entries(parent_id);

CREATE TABLE IF NOT EXISTS journals (
  id            TEXT PRIMARY KEY,
  world_id      TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  session_num   INTEGER NOT NULL,
  title         TEXT NOT NULL,
  real_date     TEXT NOT NULL,
  in_world_date TEXT NOT NULL DEFAULT '',
  content_md    TEXT NOT NULL DEFAULT '',
  visibility    TEXT NOT NULL DEFAULT 'private',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_journals_world ON journals(world_id);

CREATE TABLE IF NOT EXISTS links (
  source_type TEXT NOT NULL,
  source_id   TEXT NOT NULL,
  target_id   TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  PRIMARY KEY (source_type, source_id, target_id)
);

CREATE INDEX IF NOT EXISTS idx_links_target ON links(target_id);
CREATE INDEX IF NOT EXISTS idx_links_source ON links(source_type, source_id);

CREATE TABLE IF NOT EXISTS map_pins (
  id              TEXT PRIMARY KEY,
  world_id        TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  map_entry_id    TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  target_entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL,
  label           TEXT NOT NULL,
  x               REAL NOT NULL,
  y               REAL NOT NULL,
  category        TEXT NOT NULL DEFAULT 'location',
  color           TEXT NOT NULL DEFAULT '#3b82f6',
  icon            TEXT NOT NULL DEFAULT 'pin',
  visibility      TEXT NOT NULL DEFAULT 'private',
  created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_map_pins_map_entry ON map_pins(map_entry_id);
CREATE INDEX IF NOT EXISTS idx_map_pins_target_entry ON map_pins(target_entry_id);

CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
  world_id UNINDEXED,
  doc_type UNINDEXED,
  doc_id UNINDEXED,
  title,
  content_md
);
