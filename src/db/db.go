package db

import (
	"database/sql"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

//go:embed seed_assets/*
var seedAssetsFS embed.FS

// LogFunc is an optional callback used to report database lifecycle/migration events.
type LogFunc func(action, message string, kv ...any)

var DefaultPropertyKeys = []string{
	"aliases",
	"status",
	"faction",
	"region",
	"role",
	"era",
	"population",
	"type",
}

// Open initializes the SQLite database in dataDir with WAL mode, foreign keys,
// integrity check, automatic pre-migration online backups, embedded migrations,
// and initial starter seeding when empty.
func Open(dataDir string, logFn LogFunc) (*sql.DB, error) {
	emit := func(action, msg string, kv ...any) {
		if logFn != nil {
			logFn(action, msg, kv...)
		}
	}

	for _, sub := range []string{"", "uploads", "backups", "logs"} {
		dir := filepath.Join(dataDir, sub)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("create dir %s: %w", dir, err)
		}
	}

	dbPath := filepath.Join(dataDir, "worldbuilder.db")
	_, statErr := os.Stat(dbPath)
	existedBefore := statErr == nil

	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(ON)&_pragma=busy_timeout(5000)", dbPath)
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// SQLite works best with a single writer connection to avoid SQLITE_BUSY under concurrent writes.
	conn.SetMaxOpenConns(1)
	conn.SetMaxIdleConns(1)

	if err := conn.Ping(); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	// Quick integrity check on existing databases before touching schema
	if existedBefore {
		var check string
		if err := conn.QueryRow(`PRAGMA quick_check`).Scan(&check); err != nil {
			_ = conn.Close()
			return nil, fmt.Errorf("sqlite integrity check failed: %w", err)
		}
		if strings.ToLower(check) != "ok" {
			_ = conn.Close()
			return nil, fmt.Errorf("sqlite integrity check reported corruption: %s", check)
		}
		emit("db.check", "SQLite quick_check passed", "db", dbPath)
	}

	if err := runMigrations(conn, dataDir, existedBefore, emit); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("run migrations: %w", err)
	}

	if err := seedIfEmpty(conn, dataDir); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("seed initial data: %w", err)
	}

	if err := ensureSeedAssetFiles(conn, dataDir); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("ensure starter map files: %w", err)
	}

	if err := backfillPropertyKeys(conn); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("backfill property keys: %w", err)
	}

	return conn, nil
}

// CreateSnapshot creates an atomic, WAL-safe online SQLite backup using VACUUM INTO.
func CreateSnapshot(conn *sql.DB, dataDir, prefix string) (string, error) {
	backupDir := filepath.Join(dataDir, "backups")
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		return "", err
	}
	ts := time.Now().UTC().Format("20060102-150405")
	filename := fmt.Sprintf("%s-%s-worldbuilder.db", prefix, ts)
	dest := filepath.Join(backupDir, filename)

	// Escape single quotes in file path for SQLite VACUUM INTO literal.
	escaped := strings.ReplaceAll(dest, "'", "''")
	if _, err := conn.Exec(fmt.Sprintf(`VACUUM INTO '%s'`, escaped)); err != nil {
		return "", fmt.Errorf("vacuum snapshot failed: %w", err)
	}

	pruneOldSnapshots(backupDir, prefix, 15)
	return dest, nil
}

func pruneOldSnapshots(backupDir, prefix string, keep int) {
	entries, err := os.ReadDir(backupDir)
	if err != nil {
		return
	}
	var matching []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasPrefix(e.Name(), prefix+"-") && strings.HasSuffix(e.Name(), ".db") {
			matching = append(matching, e.Name())
		}
	}
	sort.Strings(matching)
	if len(matching) <= keep {
		return
	}
	for _, name := range matching[:len(matching)-keep] {
		_ = os.Remove(filepath.Join(backupDir, name))
	}
}

// CloseSafely flushes the WAL file cleanly before closing the DB connection.
func CloseSafely(conn *sql.DB, logFn LogFunc) {
	if conn == nil {
		return
	}
	if _, err := conn.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`); err != nil && logFn != nil {
		logFn("db.shutdown", "WAL checkpoint warning", "error", err.Error())
	} else if logFn != nil {
		logFn("db.shutdown", "WAL checkpoint flushed cleanly")
	}
	_ = conn.Close()
}

func runMigrations(conn *sql.DB, dataDir string, existedBefore bool, emit LogFunc) error {
	if _, err := conn.Exec(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version TEXT PRIMARY KEY,
			applied_at TEXT NOT NULL
		);
	`); err != nil {
		return err
	}

	entries, err := fs.ReadDir(migrationsFS, "migrations")
	if err != nil {
		return err
	}
	sort.Slice(entries, func(i, j int) bool {
		return entries[i].Name() < entries[j].Name()
	})

	pending := make([]string, 0)
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		version := entry.Name()
		var exists int
		if err := conn.QueryRow(`SELECT COUNT(1) FROM schema_migrations WHERE version = ?`, version).Scan(&exists); err != nil {
			return err
		}
		if exists == 0 {
			pending = append(pending, version)
		}
	}

	if len(pending) == 0 {
		return nil
	}

	// Before applying schema updates to an existing database, take an atomic snapshot!
	if existedBefore {
		snapPath, err := CreateSnapshot(conn, dataDir, "pre-migration")
		if err != nil {
			return fmt.Errorf("pre-migration backup failed (aborting migration to protect data): %w", err)
		}
		emit("db.backup", "Created pre-migration snapshot", "path", snapPath, "pending", strings.Join(pending, ","))
	}

	for _, version := range pending {
		sqlBytes, err := migrationsFS.ReadFile("migrations/" + version)
		if err != nil {
			return err
		}

		tx, err := conn.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(string(sqlBytes)); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("migration %s failed: %w", version, err)
		}
		if _, err := tx.Exec(`INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`, version, time.Now().UTC().Format(time.RFC3339)); err != nil {
			_ = tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
		emit("db.migrate", "Applied schema migration", "version", version)
	}
	return nil
}

// backfillPropertyKeys ensures every world has the default property keys plus any keys already used in its entries,
// and normalizes any legacy mixed-case entry property keys to lowercase.
func backfillPropertyKeys(conn *sql.DB) error {
	now := time.Now().UTC().Format(time.RFC3339)

	wRows, err := conn.Query(`SELECT id FROM worlds`)
	if err != nil {
		return err
	}
	worldIDs := make([]string, 0)
	for wRows.Next() {
		var wid string
		if err := wRows.Scan(&wid); err == nil {
			worldIDs = append(worldIDs, wid)
		}
	}
	wRows.Close()

	for _, wid := range worldIDs {
		for _, k := range DefaultPropertyKeys {
			norm := strings.ToLower(strings.TrimSpace(k))
			if norm == "" {
				continue
			}
			_, _ = conn.Exec(
				`INSERT OR IGNORE INTO world_property_keys (world_id, key_name, created_at) VALUES (?, ?, ?)`,
				wid, norm, now,
			)
		}
	}

	eRows, err := conn.Query(`SELECT id, world_id, properties FROM entries WHERE properties IS NOT NULL AND properties != '' AND properties != '{}'`)
	if err != nil {
		return err
	}
	type entryPropRow struct{ id, worldID, raw string }
	rows := make([]entryPropRow, 0)
	for eRows.Next() {
		var r entryPropRow
		if err := eRows.Scan(&r.id, &r.worldID, &r.raw); err == nil {
			rows = append(rows, r)
		}
	}
	eRows.Close()

	for _, r := range rows {
		var m map[string]any
		if err := json.Unmarshal([]byte(r.raw), &m); err != nil {
			continue
		}
		normalized, changed := normalizeEntryPropertyMap(m)
		if changed {
			if b, err := json.Marshal(normalized); err == nil {
				_, _ = conn.Exec(`UPDATE entries SET properties = ? WHERE id = ?`, string(b), r.id)
			}
		}
		for k := range normalized {
			_, _ = conn.Exec(
				`INSERT OR IGNORE INTO world_property_keys (world_id, key_name, created_at) VALUES (?, ?, ?)`,
				r.worldID, k, now,
			)
		}
	}
	return nil
}

func normalizeEntryPropertyMap(m map[string]any) (map[string]string, bool) {
	out := make(map[string]string, len(m))
	changed := false
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	for _, k := range keys {
		norm := strings.ToLower(strings.TrimSpace(k))
		if norm == "" {
			changed = true
			continue
		}
		if k != norm {
			changed = true
			val := strings.TrimSpace(fmt.Sprintf("%v", m[k]))
			if existing, ok := out[norm]; !ok || (existing == "" && val != "") {
				out[norm] = val
			}
		}
	}
	for _, k := range keys {
		norm := strings.ToLower(strings.TrimSpace(k))
		if norm == "" || k != norm {
			continue
		}
		rawVal := fmt.Sprintf("%v", m[k])
		val := strings.TrimSpace(rawVal)
		if val != rawVal {
			changed = true
		}
		if existing, ok := out[norm]; !ok || val != "" || existing == "" {
			out[norm] = val
		}
	}
	return out, changed
}

type starterMapSeed struct {
	assetID   string
	embedFile string
	filename  string
	width     int
	height    int
}

var starterMaps = []starterMapSeed{
	{
		assetID:   "asset-starter-aethelgard",
		embedFile: "seed_assets/aethelgard-map.jpg",
		filename:  "asset-starter-aethelgard.jpg",
		width:     1200,
		height:    800,
	},
	{
		assetID:   "asset-starter-highspire",
		embedFile: "seed_assets/highspire-map.jpg",
		filename:  "asset-starter-highspire.jpg",
		width:     1200,
		height:    1718,
	},
}

func writeStarterAssetIfMissing(dataDir, worldID string, m starterMapSeed) (int64, error) {
	data, err := seedAssetsFS.ReadFile(m.embedFile)
	if err != nil {
		return 0, err
	}
	worldDir := filepath.Join(dataDir, "uploads", worldID)
	if err := os.MkdirAll(worldDir, 0o755); err != nil {
		return 0, err
	}
	destPath := filepath.Join(worldDir, m.filename)
	if _, err := os.Stat(destPath); os.IsNotExist(err) {
		if err := os.WriteFile(destPath, data, 0o644); err != nil {
			return 0, err
		}
	}
	return int64(len(data)), nil
}

// ensureSeedAssetFiles restores embedded starter map images on disk if referenced in DB but missing in uploads/.
func ensureSeedAssetFiles(conn *sql.DB, dataDir string) error {
	for _, m := range starterMaps {
		var worldID string
		err := conn.QueryRow(`SELECT world_id FROM assets WHERE id = ?`, m.assetID).Scan(&worldID)
		if err != nil {
			continue
		}
		if _, err := writeStarterAssetIfMissing(dataDir, worldID, m); err != nil {
			return err
		}
	}
	return nil
}

func seedIfEmpty(conn *sql.DB, dataDir string) error {
	var count int
	if err := conn.QueryRow(`SELECT COUNT(1) FROM worlds`).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	now := time.Now().UTC().Format(time.RFC3339)
	worldID := "world-starter"
	rootID := "entry-aethelgard"
	cityID := "entry-highspire"
	charID := "entry-archivist-lyra"
	objID := "entry-sunken-lantern"
	journalID := "journal-session-1"

	// Materialize starter map images into DATA_DIR/uploads/world-starter/
	starterSizes := make(map[string]int64, len(starterMaps))
	for _, m := range starterMaps {
		sz, err := writeStarterAssetIfMissing(dataDir, worldID, m)
		if err != nil {
			return fmt.Errorf("write starter map %s: %w", m.filename, err)
		}
		starterSizes[m.assetID] = sz
	}

	tx, err := conn.Begin()
	if err != nil {
		return err
	}

	if _, err := tx.Exec(`
		INSERT INTO worlds (id, slug, name, description, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`, worldID, "aethelgard", "Aethelgard", "A starter world to explore nested lore, cross-links, maps, and session journals.", now, now); err != nil {
		_ = tx.Rollback()
		return err
	}

	for _, m := range starterMaps {
		if _, err := tx.Exec(`
			INSERT INTO assets (id, world_id, filename, mime_type, width, height, size_bytes, created_at)
			VALUES (?, ?, ?, 'image/jpeg', ?, ?, ?, ?)
		`, m.assetID, worldID, m.filename, m.width, m.height, starterSizes[m.assetID], now); err != nil {
			_ = tx.Rollback()
			return err
		}
	}

	rootContent := "Aethelgard is a fractured coastal realm known for its cliffside archives and mist-veiled archipelagos.\n\n## Key Starting Points\n\n- Capital city: [[entry:" + cityID + "|Highspire]]\n- Notable scholar: [[entry:" + charID + "|Archivist Lyra]]\n- Current mystery: [[entry:" + objID + "|The Sunken Lantern]]\n\nExplore the attached continent map on the right, click pins to jump directly to locations, or add new pins of your own."
	cityContent := "Built into chalk cliffs above the Salt Reach, Highspire houses the Grand Observatory and the tidal locks.\n\n[[entry:" + charID + "|Archivist Lyra]] maintains the lower vaults here, where rumors of [[entry:" + objID + "|The Sunken Lantern]] first surfaced."
	charContent := "Keeper of cartographic records in [[entry:" + cityID + "|Highspire]]. She believes old harbor charts point toward [[entry:" + objID + "|The Sunken Lantern]]."
	objContent := "An ancient navigational beacon lost beneath the outer shoals of [[entry:" + rootID + "|Aethelgard]]. Recovering its prism could reopen the northern sea lanes."

	entries := []struct {
		id, parent, title, kind, content, props, mapAssetID string
		order                                               int
	}{
		{rootID, "", "Aethelgard", "location", rootContent, `{"region":"Continent","era":"Third Tide"}`, "asset-starter-aethelgard", 0},
		{cityID, rootID, "Highspire", "location", cityContent, `{"population":"~42,000","type":"Port City"}`, "asset-starter-highspire", 0},
		{charID, cityID, "Archivist Lyra", "character", charContent, `{"role":"Cartographer","faction":"Salt Archive"}`, "", 0},
		{objID, rootID, "The Sunken Lantern", "objective", objContent, `{"status":"Active","priority":"High"}`, "", 1},
	}

	for _, e := range entries {
		var parentArg any
		if e.parent != "" {
			parentArg = e.parent
		}
		var mapAssetArg any
		if e.mapAssetID != "" {
			mapAssetArg = e.mapAssetID
		}
		if _, err := tx.Exec(`
			INSERT INTO entries (id, world_id, parent_id, sort_order, title, kind, content_md, properties, map_asset_id, visibility, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', ?, ?)
		`, e.id, worldID, parentArg, e.order, e.title, e.kind, e.content, e.props, mapAssetArg, now, now); err != nil {
			_ = tx.Rollback()
			return err
		}
		if _, err := tx.Exec(`
			INSERT INTO search_index (world_id, doc_type, doc_id, title, content_md)
			VALUES (?, 'entry', ?, ?, ?)
		`, worldID, e.id, e.title, e.content); err != nil {
			_ = tx.Rollback()
			return err
		}
	}

	seedPins := []struct {
		id, mapEntryID, targetEntryID, label, category, color string
		x, y                                                  float64
	}{
		{"pin-starter-highspire", rootID, cityID, "Highspire", "city", "#10b981", 0.3279, 0.5094},
		{"pin-starter-lyra", cityID, charID, "Archivist Lyra", "npc", "#f59e0b", 0.6217, 0.5295},
		{"pin-starter-lantern", cityID, objID, "The Sunken Lantern", "objective", "#3b82f6", 0.8355, 0.7201},
	}
	for _, p := range seedPins {
		if _, err := tx.Exec(`
			INSERT INTO map_pins (id, world_id, map_entry_id, target_entry_id, label, x, y, category, color, icon, visibility, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pin', 'private', ?)
		`, p.id, worldID, p.mapEntryID, p.targetEntryID, p.label, p.x, p.y, p.category, p.color, now); err != nil {
			_ = tx.Rollback()
			return err
		}
	}

	journalContent := "## Arrival at the Salt Reach\n\nThe company docked in [[entry:" + cityID + "|Highspire]] under heavy fog and met [[entry:" + charID + "|Archivist Lyra]] in the chalk vaults.\n\nShe revealed fragments of a chart pointing toward [[entry:" + objID + "|The Sunken Lantern]]."
	if _, err := tx.Exec(`
		INSERT INTO journals (id, world_id, session_num, title, real_date, in_world_date, content_md, visibility, created_at, updated_at)
		VALUES (?, ?, 1, ?, ?, ?, ?, 'private', ?, ?)
	`, journalID, worldID, "Fog Over Highspire", time.Now().Format("2006-01-02"), "4th of Frostfall, Year 312", journalContent, now, now); err != nil {
		_ = tx.Rollback()
		return err
	}
	if _, err := tx.Exec(`
		INSERT INTO search_index (world_id, doc_type, doc_id, title, content_md)
		VALUES (?, 'journal', ?, ?, ?)
	`, worldID, journalID, "Fog Over Highspire", journalContent); err != nil {
		_ = tx.Rollback()
		return err
	}

	seedLinks := [][3]string{
		{"entry", rootID, cityID},
		{"entry", rootID, charID},
		{"entry", rootID, objID},
		{"entry", cityID, charID},
		{"entry", cityID, objID},
		{"entry", charID, cityID},
		{"entry", charID, objID},
		{"entry", objID, rootID},
		{"journal", journalID, cityID},
		{"journal", journalID, charID},
		{"journal", journalID, objID},
	}
	for _, l := range seedLinks {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO links (source_type, source_id, target_id) VALUES (?, ?, ?)`, l[0], l[1], l[2]); err != nil {
			_ = tx.Rollback()
			return err
		}
	}

	return tx.Commit()
}
