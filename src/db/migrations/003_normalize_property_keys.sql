-- Normalize existing world property keys to lowercase and remove case-variant duplicates.

CREATE TABLE IF NOT EXISTS world_property_keys_normalized (
  world_id   TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  key_name   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (world_id, key_name)
);

INSERT OR IGNORE INTO world_property_keys_normalized (world_id, key_name, created_at)
SELECT world_id, LOWER(TRIM(key_name)), MIN(created_at)
FROM world_property_keys
WHERE TRIM(key_name) != ''
GROUP BY world_id, LOWER(TRIM(key_name));

DELETE FROM world_property_keys;

INSERT OR IGNORE INTO world_property_keys (world_id, key_name, created_at)
SELECT world_id, key_name, created_at
FROM world_property_keys_normalized;

DROP TABLE world_property_keys_normalized;
