package handlers

import (
	"database/sql"
	"net/http"
	"strings"
	"time"

	"worldbuilding-app/api/internal/models"
	"worldbuilding-app/api/internal/store"
)

func (s *Server) listJournals(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	order := "DESC"
	if strings.EqualFold(r.URL.Query().Get("order"), "asc") {
		order = "ASC"
	}

	rows, err := s.DB.Query(`
		SELECT id, world_id, session_num, title, real_date, in_world_date, content_md, visibility, created_at, updated_at
		FROM journals
		WHERE world_id = ?
		ORDER BY session_num `+order+`, real_date `+order, worldID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	list := make([]models.Journal, 0)
	for rows.Next() {
		j, err := scanJournal(rows)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		list = append(list, j)
	}

	for i := range list {
		list[i].Mentions = s.fetchJournalEntryMentions(list[i].ID)
	}

	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createJournal(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	var body struct {
		SessionNum  *int   `json:"session_num"`
		Title       string `json:"title"`
		RealDate    string `json:"real_date"`
		InWorldDate string `json:"in_world_date"`
		ContentMD   string `json:"content_md"`
		Visibility  string `json:"visibility"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}

	sessionNum := 1
	if body.SessionNum != nil && *body.SessionNum > 0 {
		sessionNum = *body.SessionNum
	} else {
		_ = s.DB.QueryRow(`SELECT COALESCE(MAX(session_num), 0) + 1 FROM journals WHERE world_id = ?`, worldID).Scan(&sessionNum)
	}

	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Session Recap"
	}
	realDate := strings.TrimSpace(body.RealDate)
	if realDate == "" {
		realDate = time.Now().Format("2006-01-02")
	}
	visibility := sanitizeVisibility(body.Visibility)

	id := models.NewID()
	now := models.NowISO()

	tx, err := s.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`
		INSERT INTO journals (id, world_id, session_num, title, real_date, in_world_date, content_md, visibility, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, worldID, sessionNum, title, realDate, strings.TrimSpace(body.InWorldDate), body.ContentMD, visibility, now, now); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.SyncLinks(tx, worldID, "journal", id, body.ContentMD); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.SyncSearchIndex(tx, worldID, "journal", id, title, body.ContentMD); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	journal, err := s.fetchJournal(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("journal.create", "Created journal session", "world_id", worldID, "journal_id", id, "session_num", sessionNum, "title", title)
	writeJSON(w, http.StatusCreated, journal)
}

func (s *Server) getJournal(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	journal, err := s.fetchJournal(id)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "journal not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, journal)
}

func (s *Server) updateJournal(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	current, err := s.fetchJournal(id)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "journal not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var body struct {
		SessionNum  *int    `json:"session_num"`
		Title       *string `json:"title"`
		RealDate    *string `json:"real_date"`
		InWorldDate *string `json:"in_world_date"`
		ContentMD   *string `json:"content_md"`
		Visibility  *string `json:"visibility"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}

	oldContentMD := current.ContentMD

	if body.SessionNum != nil && *body.SessionNum > 0 {
		current.SessionNum = *body.SessionNum
	}
	if body.Title != nil && strings.TrimSpace(*body.Title) != "" {
		current.Title = strings.TrimSpace(*body.Title)
	}
	if body.RealDate != nil && strings.TrimSpace(*body.RealDate) != "" {
		current.RealDate = strings.TrimSpace(*body.RealDate)
	}
	if body.InWorldDate != nil {
		current.InWorldDate = strings.TrimSpace(*body.InWorldDate)
	}
	if body.ContentMD != nil {
		current.ContentMD = *body.ContentMD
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
		UPDATE journals
		SET session_num = ?, title = ?, real_date = ?, in_world_date = ?, content_md = ?, visibility = ?, updated_at = ?
		WHERE id = ?
	`, current.SessionNum, current.Title, current.RealDate, current.InWorldDate, current.ContentMD, current.Visibility, current.UpdatedAt, current.ID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.SyncLinks(tx, current.WorldID, "journal", current.ID, current.ContentMD); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.SyncSearchIndex(tx, current.WorldID, "journal", current.ID, current.Title, current.ContentMD); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	removedAssets := diffRemovedAssetIDs(oldContentMD, current.ContentMD, nil, nil)
	_, _ = s.SanitizeUnusedAssets("journal.save", removedAssets, unreferencedAssetGracePeriod)

	updated, err := s.fetchJournal(current.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("journal.edit", "Updated journal session", "world_id", current.WorldID, "journal_id", current.ID, "title", current.Title)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) deleteJournal(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var oldContentMD string
	_ = s.DB.QueryRow(`SELECT content_md FROM journals WHERE id = ?`, id).Scan(&oldContentMD)

	tx, err := s.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`DELETE FROM links WHERE source_type = 'journal' AND source_id = ?`, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := store.DeleteSearchIndex(tx, "journal", id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res, err := tx.Exec(`DELETE FROM journals WHERE id = ?`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		writeError(w, http.StatusNotFound, "journal not found")
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	removedAssets := diffRemovedAssetIDs(oldContentMD, "", nil, nil)
	_, _ = s.SanitizeUnusedAssets("journal.delete", removedAssets, unreferencedAssetGracePeriod)

	s.audit("journal.delete", "Deleted journal session", "journal_id", id)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) fetchJournal(id string) (*models.Journal, error) {
	j, err := scanJournal(s.DB.QueryRow(`
		SELECT id, world_id, session_num, title, real_date, in_world_date, content_md, visibility, created_at, updated_at
		FROM journals WHERE id = ?
	`, id))
	if err != nil {
		return nil, err
	}
	j.Mentions = s.fetchJournalEntryMentions(j.ID)
	return &j, nil
}

func (s *Server) fetchJournalEntryMentions(journalID string) []models.EntrySummary {
	return s.queryEntrySummaries(`
		SELECT e.id, e.world_id, e.parent_id, e.sort_order, e.title, e.kind, e.map_asset_id, e.visibility, e.content_md, e.updated_at
		FROM links l
		JOIN entries e ON e.id = l.target_id
		WHERE l.source_type = 'journal' AND l.source_id = ?
		ORDER BY e.title COLLATE NOCASE ASC
	`, journalID)
}
