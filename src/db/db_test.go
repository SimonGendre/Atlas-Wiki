package db

import (
	"encoding/json"
	"testing"
)

func TestOpenNormalizesLegacyPropertyKeys(t *testing.T) {
	tmpDir := t.TempDir()

	conn, err := Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("initial Open failed: %v", err)
	}

	// Simulate legacy mixed-case property keys and entry properties
	if _, err := conn.Exec(`DELETE FROM schema_migrations WHERE version = '003_normalize_property_keys.sql'`); err != nil {
		t.Fatalf("reset migration row: %v", err)
	}
	if _, err := conn.Exec(`INSERT OR IGNORE INTO world_property_keys (world_id, key_name, created_at) VALUES ('world-starter', 'Region', '2025-01-01T00:00:00Z'), ('world-starter', ' CustomKey ', '2025-01-01T00:00:00Z')`); err != nil {
		t.Fatalf("insert legacy keys: %v", err)
	}
	if _, err := conn.Exec(`UPDATE entries SET properties = '{"Region":"North","region":"Salt Reach","CustomKey":"Value"}' WHERE id = 'entry-aethelgard'`); err != nil {
		t.Fatalf("update legacy entry properties: %v", err)
	}
	_ = conn.Close()

	// Re-open to trigger migration 003 and backfill normalization
	conn2, err := Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("second Open failed: %v", err)
	}
	defer conn2.Close()

	var regionCount int
	if err := conn2.QueryRow(`SELECT COUNT(1) FROM world_property_keys WHERE world_id = 'world-starter' AND LOWER(key_name) = 'region'`).Scan(&regionCount); err != nil {
		t.Fatalf("query region count: %v", err)
	}
	if regionCount != 1 {
		t.Fatalf("expected 1 normalized 'region' key, got %d", regionCount)
	}

	var customKey string
	if err := conn2.QueryRow(`SELECT key_name FROM world_property_keys WHERE world_id = 'world-starter' AND LOWER(key_name) = 'customkey'`).Scan(&customKey); err != nil {
		t.Fatalf("query customkey: %v", err)
	}
	if customKey != "customkey" {
		t.Fatalf("expected 'customkey', got %q", customKey)
	}

	var rawProps string
	if err := conn2.QueryRow(`SELECT properties FROM entries WHERE id = 'entry-aethelgard'`).Scan(&rawProps); err != nil {
		t.Fatalf("query entry properties: %v", err)
	}
	var props map[string]string
	if err := json.Unmarshal([]byte(rawProps), &props); err != nil {
		t.Fatalf("unmarshal normalized properties: %v", err)
	}
	if props["region"] != "Salt Reach" || props["customkey"] != "Value" || len(props) != 2 {
		t.Fatalf("unexpected normalized entry properties: %#v", props)
	}
}
