package handlers

import (
	"database/sql"
	"net/http"

	"worldbuilding-app/api/internal/models"
	"worldbuilding-app/db"
)

func (s *Server) listPropertyKeys(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	rows, err := s.DB.Query(`
		SELECT key_name
		FROM world_property_keys
		WHERE world_id = ?
		ORDER BY key_name COLLATE NOCASE ASC
	`, worldID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	keys := make([]string, 0)
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err == nil {
			keys = append(keys, k)
		}
	}
	writeJSON(w, http.StatusOK, keys)
}

func (s *Server) createPropertyKey(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	var body struct {
		Key string `json:"key"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	key := models.NormalizePropertyKey(body.Key)
	if key == "" {
		writeError(w, http.StatusBadRequest, "key is required")
		return
	}
	if len(key) > 64 {
		writeError(w, http.StatusBadRequest, "key must be <= 64 characters")
		return
	}

	if _, err := s.DB.Exec(`
		INSERT OR IGNORE INTO world_property_keys (world_id, key_name, created_at)
		VALUES (?, ?, ?)
	`, worldID, key, models.NowISO()); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.audit("property_key.create", "Added world property key", "world_id", worldID, "key", key)
	writeJSON(w, http.StatusCreated, map[string]string{"key": key})
}

func insertWorldPropertyKeys(tx *sql.Tx, worldID string, keys []string, now string) {
	for _, k := range keys {
		norm := models.NormalizePropertyKey(k)
		if norm == "" {
			continue
		}
		_, _ = tx.Exec(
			`INSERT OR IGNORE INTO world_property_keys (world_id, key_name, created_at) VALUES (?, ?, ?)`,
			worldID, norm, now,
		)
	}
}

func seedWorldPropertyKeys(tx *sql.Tx, worldID, now string) {
	insertWorldPropertyKeys(tx, worldID, db.DefaultPropertyKeys, now)
}

func registerEntryPropertyKeys(tx *sql.Tx, worldID string, props map[string]string, now string) {
	if len(props) == 0 {
		return
	}
	keys := make([]string, 0, len(props))
	for k := range props {
		keys = append(keys, k)
	}
	insertWorldPropertyKeys(tx, worldID, keys, now)
}
