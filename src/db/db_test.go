package db

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestOpenSeedsStarterMapsAndPins(t *testing.T) {
	tmpDir := t.TempDir()
	conn, err := Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer conn.Close()

	// Both starter map files should be materialized in uploads/world-starter/
	for _, filename := range []string{"asset-starter-aethelgard.jpg", "asset-starter-highspire.jpg"} {
		fullPath := filepath.Join(tmpDir, "uploads", "world-starter", filename)
		info, err := os.Stat(fullPath)
		if err != nil || info.Size() == 0 {
			t.Fatalf("expected seeded starter map %s on disk, err=%v", fullPath, err)
		}
	}

	var aethelgardMap, highspireMap string
	if err := conn.QueryRow(`SELECT COALESCE(map_asset_id, '') FROM entries WHERE id = 'entry-aethelgard'`).Scan(&aethelgardMap); err != nil {
		t.Fatalf("query aethelgard map: %v", err)
	}
	if err := conn.QueryRow(`SELECT COALESCE(map_asset_id, '') FROM entries WHERE id = 'entry-highspire'`).Scan(&highspireMap); err != nil {
		t.Fatalf("query highspire map: %v", err)
	}
	if aethelgardMap != "asset-starter-aethelgard" || highspireMap != "asset-starter-highspire" {
		t.Fatalf("unexpected starter map bindings: aethelgard=%q highspire=%q", aethelgardMap, highspireMap)
	}

	var pinCount int
	if err := conn.QueryRow(`SELECT COUNT(1) FROM map_pins WHERE world_id = 'world-starter'`).Scan(&pinCount); err != nil {
		t.Fatalf("query starter pins: %v", err)
	}
	if pinCount < 3 {
		t.Fatalf("expected at least 3 seeded pins, got %d", pinCount)
	}

	// Deleting one starter image on disk and reopening should restore it automatically
	removed := filepath.Join(tmpDir, "uploads", "world-starter", "asset-starter-aethelgard.jpg")
	if err := os.Remove(removed); err != nil {
		t.Fatalf("remove starter file: %v", err)
	}
	_ = conn.Close()

	conn2, err := Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("re-Open failed: %v", err)
	}
	defer conn2.Close()

	if _, err := os.Stat(removed); err != nil {
		t.Fatalf("expected missing starter map file to be restored on reopen: %v", err)
	}
}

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
