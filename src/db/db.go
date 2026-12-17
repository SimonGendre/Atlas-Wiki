package db

import (
	"database/sql"
	"embed"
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

// Open initializes the SQLite database in dataDir with WAL mode, foreign keys,
// runs embedded migrations, and seeds an initial world if empty.
func Open(dataDir string) (*sql.DB, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	if err := os.MkdirAll(filepath.Join(dataDir, "uploads"), 0o755); err != nil {
		return nil, fmt.Errorf("create uploads dir: %w", err)
	}

	dbPath := filepath.Join(dataDir, "worldbuilder.db")
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)&_pragma=busy_timeout(5000)", dbPath)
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

	if err := runMigrations(conn); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("run migrations: %w", err)
	}

	if err := seedIfEmpty(conn); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("seed initial data: %w", err)
	}

	return conn, nil
}

func runMigrations(conn *sql.DB) error {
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

	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		version := entry.Name()
		var exists int
		if err := conn.QueryRow(`SELECT COUNT(1) FROM schema_migrations WHERE version = ?`, version).Scan(&exists); err != nil {
			return err
		}
		if exists > 0 {
			continue
		}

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
	}
	return nil
}

func seedIfEmpty(conn *sql.DB) error {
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

	rootContent := "# Welcome to Aethelgard\n\nAethelgard is a fractured coastal realm known for its cliffside archives and mist-veiled archipelagos.\n\nKey starting points:\n- Capital city: [[entry:" + cityID + "|Highspire]]\n- Notable scholar: [[entry:" + charID + "|Archivist Lyra]]\n- Current mystery: [[entry:" + objID + "|The Sunken Lantern]]\n\nUpload a map image to this entry to begin placing clickable pins."
	cityContent := "# Highspire\n\nBuilt into chalk cliffs above the Salt Reach, Highspire houses the Grand Observatory and the tidal locks.\n\n[[entry:" + charID + "|Archivist Lyra]] maintains the lower vaults here, where rumors of [[entry:" + objID + "|The Sunken Lantern]] first surfaced."
	charContent := "# Archivist Lyra\n\nKeeper of cartographic records in [[entry:" + cityID + "|Highspire]]. She believes old harbor charts point toward [[entry:" + objID + "|The Sunken Lantern]]."
	objContent := "# The Sunken Lantern\n\nAn ancient navigational beacon lost beneath the outer shoals of [[entry:" + rootID + "|Aethelgard]]. Recovering its prism could reopen the northern sea lanes."

	entries := []struct {
		id, parent, title, kind, content, props string
		order                                   int
	}{
		{rootID, "", "Aethelgard", "location", rootContent, `{"region":"Continent","era":"Third Tide"}`, 0},
		{cityID, rootID, "Highspire", "location", cityContent, `{"population":"~42,000","type":"Port City"}`, 0},
		{charID, cityID, "Archivist Lyra", "character", charContent, `{"role":"Cartographer","faction":"Salt Archive"}`, 0},
		{objID, rootID, "The Sunken Lantern", "objective", objContent, `{"status":"Active","priority":"High"}`, 1},
	}

	for _, e := range entries {
		var parentArg any
		if e.parent != "" {
			parentArg = e.parent
		}
		if _, err := tx.Exec(`
			INSERT INTO entries (id, world_id, parent_id, sort_order, title, kind, content_md, properties, visibility, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'private', ?, ?)
		`, e.id, worldID, parentArg, e.order, e.title, e.kind, e.content, e.props, now, now); err != nil {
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
