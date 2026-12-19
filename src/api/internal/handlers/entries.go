package handlers

import (
	"database/sql"
	"net/http"
	"strings"

	"worldbuilding-app/api/internal/models"
	"worldbuilding-app/api/internal/store"
)

func (s *Server) getWorldTree(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	rows, err := s.DB.Query(`
		SELECT id, world_id, parent_id, sort_order, title, kind, map_asset_id, visibility, content_md, updated_at
		FROM entries
		WHERE world_id = ?
		ORDER BY sort_order ASC, title COLLATE NOCASE ASC
	`, worldID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	items := make([]models.EntrySummary, 0)
	for rows.Next() {
		var e models.EntrySummary
		var parentID, mapAssetID sql.NullString
		var contentMD string
		if err := rows.Scan(&e.ID, &e.WorldID, &parentID, &e.SortOrder, &e.Title, &e.Kind, &mapAssetID, &e.Visibility, &contentMD, &e.UpdatedAt); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if parentID.Valid {
			v := parentID.String
			e.ParentID = &v
		}
		if mapAssetID.Valid {
			v := mapAssetID.String
			e.MapAssetID = &v
			e.HasMap = true
		}
		e.Excerpt = models.MakeExcerpt(contentMD, 140)
		items = append(items, e)
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) createEntry(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	var body struct {
		ParentID   *string           `json:"parent_id"`
		Title      string            `json:"title"`
		Kind       string            `json:"kind"`
		ContentMD  string            `json:"content_md"`
		Properties map[string]string `json:"properties"`
		Visibility string            `json:"visibility"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Untitled Entry"
	}
	kind := sanitizeKind(body.Kind)
	visibility := sanitizeVisibility(body.Visibility)

	var parentArg any
	if body.ParentID != nil && strings.TrimSpace(*body.ParentID) != "" {
		parentArg = strings.TrimSpace(*body.ParentID)
	}

	var nextOrder int
	if parentArg == nil {
		_ = s.DB.QueryRow(`SELECT COALESCE(MAX(sort_order), -1) + 1 FROM entries WHERE world_id = ? AND parent_id IS NULL`, worldID).Scan(&nextOrder)
	} else {
		_ = s.DB.QueryRow(`SELECT COALESCE(MAX(sort_order), -1) + 1 FROM entries WHERE world_id = ? AND parent_id = ?`, worldID, parentArg).Scan(&nextOrder)
	}

	id := models.NewID()
	now := models.NowISO()
	normalizedProps := models.NormalizeProperties(body.Properties)
	propsJSON := models.MarshalProperties(normalizedProps)

	tx, err := s.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`
		INSERT INTO entries (id, world_id, parent_id, sort_order, title, kind, content_md, properties, visibility, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, worldID, parentArg, nextOrder, title, kind, body.ContentMD, propsJSON, visibility, now, now); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.SyncLinks(tx, worldID, "entry", id, body.ContentMD); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.SyncSearchIndex(tx, worldID, "entry", id, title, body.ContentMD); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	registerEntryPropertyKeys(tx, worldID, normalizedProps, now)
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	entry, err := s.fetchEntry(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("entry.create", "Created entry", "world_id", worldID, "entry_id", id, "title", title, "kind", kind)
	writeJSON(w, http.StatusCreated, entry)
}

func (s *Server) getEntry(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	entry, err := s.fetchEntry(id)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, entry)
}

func (s *Server) updateEntry(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	current, err := s.fetchEntry(id)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var body struct {
		Title      *string           `json:"title"`
		Kind       *string           `json:"kind"`
		ContentMD  *string           `json:"content_md"`
		Properties map[string]string `json:"properties"`
		Visibility *string           `json:"visibility"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}

	if body.Title != nil && strings.TrimSpace(*body.Title) != "" {
		current.Title = strings.TrimSpace(*body.Title)
	}
	if body.Kind != nil {
		current.Kind = sanitizeKind(*body.Kind)
	}
	if body.ContentMD != nil {
		current.ContentMD = *body.ContentMD
	}
	if body.Properties != nil {
		current.Properties = models.NormalizeProperties(body.Properties)
	}
	if body.Visibility != nil {
		current.Visibility = sanitizeVisibility(*body.Visibility)
	}
	current.UpdatedAt = models.NowISO()

	tx, err := s.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`
		UPDATE entries
		SET title = ?, kind = ?, content_md = ?, properties = ?, visibility = ?, updated_at = ?
		WHERE id = ?
	`, current.Title, current.Kind, current.ContentMD, models.MarshalProperties(current.Properties), current.Visibility, current.UpdatedAt, current.ID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.SyncLinks(tx, current.WorldID, "entry", current.ID, current.ContentMD); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.SyncSearchIndex(tx, current.WorldID, "entry", current.ID, current.Title, current.ContentMD); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	registerEntryPropertyKeys(tx, current.WorldID, current.Properties, current.UpdatedAt)
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	updated, err := s.fetchEntry(current.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("entry.edit", "Updated entry", "world_id", current.WorldID, "entry_id", current.ID, "title", current.Title)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) deleteEntry(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	tx, err := s.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`DELETE FROM links WHERE source_type = 'entry' AND source_id = ?`, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.DeleteSearchIndex(tx, "entry", id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res, err := tx.Exec(`DELETE FROM entries WHERE id = ?`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		writeError(w, http.StatusNotFound, "entry not found")
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("entry.delete", "Deleted entry", "entry_id", id)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) moveEntry(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		ParentID  *string `json:"parent_id"`
		SortOrder *int    `json:"sort_order"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}

	entry, err := s.fetchEntry(id)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var parentArg any
	if body.ParentID != nil && strings.TrimSpace(*body.ParentID) != "" {
		pid := strings.TrimSpace(*body.ParentID)
		if pid == id {
			writeError(w, http.StatusBadRequest, "entry cannot be its own parent")
			return
		}
		if s.isDescendant(id, pid) {
			writeError(w, http.StatusBadRequest, "cannot move entry under its own descendant")
			return
		}
		parentArg = pid
	}

	sortOrder := entry.SortOrder
	if body.SortOrder != nil {
		sortOrder = *body.SortOrder
	}

	if _, err := s.DB.Exec(`
		UPDATE entries SET parent_id = ?, sort_order = ?, updated_at = ? WHERE id = ?
	`, parentArg, sortOrder, models.NowISO(), id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	updated, err := s.fetchEntry(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("entry.move", "Moved entry", "entry_id", id, "title", updated.Title)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) getEntryContext(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	entry, err := s.fetchEntry(id)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	ctx := models.EntryContext{
		Ancestors:       s.fetchAncestors(entry.ParentID),
		Children:        s.fetchChildren(entry.ID),
		OutgoingLinks:   s.fetchOutgoingLinks(entry.ID),
		Backlinks:       s.fetchBacklinks(entry.ID),
		JournalMentions: s.fetchJournalMentions(entry.ID),
		ApplicableMap:   s.resolveApplicableMap(entry),
	}
	writeJSON(w, http.StatusOK, ctx)
}

func (s *Server) fetchEntry(id string) (*models.Entry, error) {
	var e models.Entry
	var parentID, mapAssetID sql.NullString
	var propsRaw string
	err := s.DB.QueryRow(`
		SELECT id, world_id, parent_id, sort_order, title, kind, content_md, properties, map_asset_id, visibility, created_at, updated_at
		FROM entries WHERE id = ?
	`, id).Scan(
		&e.ID, &e.WorldID, &parentID, &e.SortOrder, &e.Title, &e.Kind, &e.ContentMD,
		&propsRaw, &mapAssetID, &e.Visibility, &e.CreatedAt, &e.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if parentID.Valid {
		v := parentID.String
		e.ParentID = &v
	}
	if mapAssetID.Valid {
		v := mapAssetID.String
		e.MapAssetID = &v
		if asset, err := s.fetchAsset(v); err == nil {
			e.MapAsset = asset
		}
	}
	e.Properties = models.ParseProperties(propsRaw)
	return &e, nil
}

func (s *Server) isDescendant(ancestorID, candidateID string) bool {
	cur := candidateID
	for i := 0; i < 64; i++ {
		var parentID sql.NullString
		if err := s.DB.QueryRow(`SELECT parent_id FROM entries WHERE id = ?`, cur).Scan(&parentID); err != nil || !parentID.Valid {
			return false
		}
		if parentID.String == ancestorID {
			return true
		}
		cur = parentID.String
	}
	return false
}

func (s *Server) fetchAncestors(parentID *string) []models.EntrySummary {
	chain := make([]models.EntrySummary, 0)
	cur := parentID
	for i := 0; i < 64 && cur != nil; i++ {
		var item models.EntrySummary
		var nextParent, mapAssetID sql.NullString
		err := s.DB.QueryRow(`
			SELECT id, world_id, parent_id, sort_order, title, kind, map_asset_id, visibility, updated_at
			FROM entries WHERE id = ?
		`, *cur).Scan(&item.ID, &item.WorldID, &nextParent, &item.SortOrder, &item.Title, &item.Kind, &mapAssetID, &item.Visibility, &item.UpdatedAt)
		if err != nil {
			break
		}
		if nextParent.Valid {
			v := nextParent.String
			item.ParentID = &v
		}
		if mapAssetID.Valid {
			v := mapAssetID.String
			item.MapAssetID = &v
			item.HasMap = true
		}
		chain = append(chain, item)
		cur = item.ParentID
	}
	// Reverse so root is first
	for i, j := 0, len(chain)-1; i < j; i, j = i+1, j-1 {
		chain[i], chain[j] = chain[j], chain[i]
	}
	return chain
}

func (s *Server) fetchChildren(parentID string) []models.EntrySummary {
	return s.queryEntrySummaries(`
		SELECT id, world_id, parent_id, sort_order, title, kind, map_asset_id, visibility, content_md, updated_at
		FROM entries WHERE parent_id = ?
		ORDER BY sort_order ASC, title COLLATE NOCASE ASC
	`, parentID)
}

func (s *Server) fetchOutgoingLinks(entryID string) []models.EntrySummary {
	return s.queryEntrySummaries(`
		SELECT e.id, e.world_id, e.parent_id, e.sort_order, e.title, e.kind, e.map_asset_id, e.visibility, e.content_md, e.updated_at
		FROM links l
		JOIN entries e ON e.id = l.target_id
		WHERE l.source_type = 'entry' AND l.source_id = ?
		ORDER BY e.title COLLATE NOCASE ASC
	`, entryID)
}

func (s *Server) fetchBacklinks(entryID string) []models.EntrySummary {
	return s.queryEntrySummaries(`
		SELECT e.id, e.world_id, e.parent_id, e.sort_order, e.title, e.kind, e.map_asset_id, e.visibility, e.content_md, e.updated_at
		FROM links l
		JOIN entries e ON e.id = l.source_id
		WHERE l.source_type = 'entry' AND l.target_id = ?
		ORDER BY e.title COLLATE NOCASE ASC
	`, entryID)
}

func (s *Server) fetchJournalMentions(entryID string) []models.JournalSummary {
	rows, err := s.DB.Query(`
		SELECT j.id, j.session_num, j.title, j.real_date, j.in_world_date
		FROM links l
		JOIN journals j ON j.id = l.source_id
		WHERE l.source_type = 'journal' AND l.target_id = ?
		ORDER BY j.session_num DESC, j.real_date DESC
	`, entryID)
	if err != nil {
		return []models.JournalSummary{}
	}
	defer rows.Close()

	out := make([]models.JournalSummary, 0)
	for rows.Next() {
		var j models.JournalSummary
		if err := rows.Scan(&j.ID, &j.SessionNum, &j.Title, &j.RealDate, &j.InWorldDate); err == nil {
			out = append(out, j)
		}
	}
	return out
}

func (s *Server) queryEntrySummaries(query string, args ...any) []models.EntrySummary {
	rows, err := s.DB.Query(query, args...)
	if err != nil {
		return []models.EntrySummary{}
	}
	defer rows.Close()

	out := make([]models.EntrySummary, 0)
	for rows.Next() {
		var e models.EntrySummary
		var parentID, mapAssetID sql.NullString
		var contentMD string
		if err := rows.Scan(&e.ID, &e.WorldID, &parentID, &e.SortOrder, &e.Title, &e.Kind, &mapAssetID, &e.Visibility, &contentMD, &e.UpdatedAt); err != nil {
			continue
		}
		if parentID.Valid {
			v := parentID.String
			e.ParentID = &v
		}
		if mapAssetID.Valid {
			v := mapAssetID.String
			e.MapAssetID = &v
			e.HasMap = true
		}
		e.Excerpt = models.MakeExcerpt(contentMD, 140)
		out = append(out, e)
	}
	return out
}

func (s *Server) resolveApplicableMap(entry *models.Entry) *models.ApplicableMap {
	// 1. Entry has its own attached map
	if entry.MapAssetID != nil && entry.MapAsset != nil {
		pins := s.fetchPinsForMapEntry(entry.ID)
		return &models.ApplicableMap{
			MapEntryID:   entry.ID,
			MapEntryName: entry.Title,
			Asset:        *entry.MapAsset,
			Pins:         pins,
			IsOwnMap:     true,
		}
	}

	// 2. Entry is pinned on another entry's map (preferring most recently created pin)
	var pinID, mapEntryID, mapEntryTitle, mapAssetID string
	err := s.DB.QueryRow(`
		SELECT p.id, e.id, e.title, e.map_asset_id
		FROM map_pins p
		JOIN entries e ON e.id = p.map_entry_id
		WHERE p.target_entry_id = ? AND e.map_asset_id IS NOT NULL
		ORDER BY p.created_at DESC
		LIMIT 1
	`, entry.ID).Scan(&pinID, &mapEntryID, &mapEntryTitle, &mapAssetID)
	if err == nil {
		if asset, err := s.fetchAsset(mapAssetID); err == nil {
			pins := s.fetchPinsForMapEntry(mapEntryID)
			focused := pinID
			return &models.ApplicableMap{
				MapEntryID:   mapEntryID,
				MapEntryName: mapEntryTitle,
				Asset:        *asset,
				Pins:         pins,
				FocusedPinID: &focused,
				IsOwnMap:     false,
			}
		}
	}

	return nil
}

func sanitizeKind(kind string) string {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "lore", "location", "character", "objective", "other":
		return strings.ToLower(strings.TrimSpace(kind))
	default:
		return "lore"
	}
}

func sanitizeVisibility(v string) string {
	if strings.EqualFold(strings.TrimSpace(v), "shared") {
		return "shared"
	}
	return "private"
}
