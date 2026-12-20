package handlers

import (
	"database/sql"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"worldbuilding-app/api/internal/models"
)

func (s *Server) listWorlds(w http.ResponseWriter, r *http.Request) {
	rows, err := s.DB.Query(`
		SELECT id, slug, name, description, created_at, updated_at
		FROM worlds
		ORDER BY created_at ASC
	`)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	worlds := make([]models.World, 0)
	for rows.Next() {
		var item models.World
		if err := rows.Scan(&item.ID, &item.Slug, &item.Name, &item.Description, &item.CreatedAt, &item.UpdatedAt); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		worlds = append(worlds, item)
	}
	writeJSON(w, http.StatusOK, worlds)
}

func (s *Server) createWorld(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return
	}

	id := models.NewID()
	slug := s.uniqueWorldSlug(name, id)

	now := models.NowISO()
	world := models.World{
		ID:          id,
		Slug:        slug,
		Name:        name,
		Description: strings.TrimSpace(body.Description),
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`
		INSERT INTO worlds (id, slug, name, description, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`, world.ID, world.Slug, world.Name, world.Description, world.CreatedAt, world.UpdatedAt); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	seedWorldPropertyKeys(tx, world.ID, now)
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.audit("world.create", "Created world", "world_id", world.ID, "name", world.Name)
	writeJSON(w, http.StatusCreated, world)
}

func (s *Server) updateWorld(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var current models.World
	err := s.DB.QueryRow(`
		SELECT id, slug, name, description, created_at, updated_at
		FROM worlds WHERE id = ?
	`, id).Scan(&current.ID, &current.Slug, &current.Name, &current.Description, &current.CreatedAt, &current.UpdatedAt)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "world not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var body struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if body.Name != nil && strings.TrimSpace(*body.Name) != "" {
		current.Name = strings.TrimSpace(*body.Name)
	}
	if body.Description != nil {
		current.Description = strings.TrimSpace(*body.Description)
	}
	current.UpdatedAt = models.NowISO()

	if _, err := s.DB.Exec(`
		UPDATE worlds SET name = ?, description = ?, updated_at = ? WHERE id = ?
	`, current.Name, current.Description, current.UpdatedAt, current.ID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.audit("world.edit", "Updated world", "world_id", current.ID, "name", current.Name)
	writeJSON(w, http.StatusOK, current)
}

func (s *Server) deleteWorld(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" || id != filepath.Base(id) {
		writeError(w, http.StatusBadRequest, "invalid world id")
		return
	}

	var worldName string
	err := s.DB.QueryRow(`SELECT name FROM worlds WHERE id = ?`, id).Scan(&worldName)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "world not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	// If caller supplies a confirmation name (?confirm=...), enforce exact match
	if confirm := strings.TrimSpace(r.URL.Query().Get("confirm")); confirm != "" && confirm != worldName {
		writeError(w, http.StatusBadRequest, "world name confirmation does not match")
		return
	}

	tx, err := s.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`DELETE FROM links WHERE source_type = 'entry' AND source_id IN (SELECT id FROM entries WHERE world_id = ?)`, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if _, err := tx.Exec(`DELETE FROM links WHERE source_type = 'journal' AND source_id IN (SELECT id FROM journals WHERE world_id = ?)`, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if _, err := tx.Exec(`DELETE FROM search_index WHERE world_id = ?`, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res, err := tx.Exec(`DELETE FROM worlds WHERE id = ?`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		writeError(w, http.StatusNotFound, "world not found")
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	// Clean up uploaded asset files for the deleted world
	if s.Cfg.DataDir != "" {
		_ = os.RemoveAll(filepath.Join(s.Cfg.DataDir, "uploads", id))
	}

	s.audit("world.delete", "Deleted world", "world_id", id, "name", worldName)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) uniqueWorldSlug(name, worldID string) string {
	baseSlug := models.Slugify(name)
	slug := baseSlug
	var exists int
	if err := s.DB.QueryRow(`SELECT COUNT(1) FROM worlds WHERE slug = ?`, slug).Scan(&exists); err == nil && exists > 0 {
		suffix := worldID
		if len(suffix) > 6 {
			suffix = suffix[:6]
		}
		slug = baseSlug + "-" + suffix
	}
	return slug
}
