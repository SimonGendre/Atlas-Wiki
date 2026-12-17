package store

import (
	"database/sql"
	"regexp"
	"strings"
)

// Matches [[entry:<id>|Optional Display Label]] or [[entry:<id>]]
var wikiLinkRe = regexp.MustCompile(`\[\[entry:([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\]\]`)

// ExtractTargetIDs returns unique target entry IDs referenced in markdown content.
func ExtractTargetIDs(contentMD string) []string {
	matches := wikiLinkRe.FindAllStringSubmatch(contentMD, -1)
	seen := make(map[string]struct{}, len(matches))
	ids := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) < 2 {
			continue
		}
		id := strings.TrimSpace(m[1])
		if id == "" {
			continue
		}
		if _, exists := seen[id]; !exists {
			seen[id] = struct{}{}
			ids = append(ids, id)
		}
	}
	return ids
}

// SyncLinks replaces outgoing links for a source entry or journal.
func SyncLinks(tx *sql.Tx, worldID, sourceType, sourceID, contentMD string) error {
	if _, err := tx.Exec(`DELETE FROM links WHERE source_type = ? AND source_id = ?`, sourceType, sourceID); err != nil {
		return err
	}

	targets := ExtractTargetIDs(contentMD)
	for _, targetID := range targets {
		if sourceType == "entry" && targetID == sourceID {
			continue
		}
		var exists int
		if err := tx.QueryRow(`SELECT COUNT(1) FROM entries WHERE id = ? AND world_id = ?`, targetID, worldID).Scan(&exists); err != nil {
			return err
		}
		if exists == 0 {
			continue
		}
		if _, err := tx.Exec(
			`INSERT OR IGNORE INTO links (source_type, source_id, target_id) VALUES (?, ?, ?)`,
			sourceType, sourceID, targetID,
		); err != nil {
			return err
		}
	}
	return nil
}

// SyncSearchIndex updates the FTS5 document for an entry or journal.
func SyncSearchIndex(tx *sql.Tx, worldID, docType, docID, title, contentMD string) error {
	if _, err := tx.Exec(`DELETE FROM search_index WHERE doc_type = ? AND doc_id = ?`, docType, docID); err != nil {
		return err
	}
	_, err := tx.Exec(
		`INSERT INTO search_index (world_id, doc_type, doc_id, title, content_md) VALUES (?, ?, ?, ?, ?)`,
		worldID, docType, docID, title, contentMD,
	)
	return err
}

// DeleteSearchIndex removes a document from the FTS5 index.
func DeleteSearchIndex(tx *sql.Tx, docType, docID string) error {
	_, err := tx.Exec(`DELETE FROM search_index WHERE doc_type = ? AND doc_id = ?`, docType, docID)
	return err
}
