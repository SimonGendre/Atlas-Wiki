package handlers

import (
	"database/sql"
	"net/http"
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
	baseSlug := models.Slugify(name)
	slug := baseSlug
	var exists int
	if err := s.DB.QueryRow(`SELECT COUNT(1) FROM worlds WHERE slug = ?`, slug).Scan(&exists); err == nil && exists > 0 {
		slug = baseSlug + "-" + id[:6]
	}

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
	id := r.PathValue("id")
	tx, err := s.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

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

	s.audit("world.delete", "Deleted world", "world_id", id)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
