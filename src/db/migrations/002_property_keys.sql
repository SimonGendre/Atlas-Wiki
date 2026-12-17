-- Reusable world-level property key definitions

CREATE TABLE IF NOT EXISTS world_property_keys (
  world_id   TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  key_name   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (world_id, key_name)
);

CREATE INDEX IF NOT EXISTS idx_world_property_keys_world ON world_property_keys(world_id);
