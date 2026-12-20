package handlers

import (
	"database/sql"

	"worldbuilding-app/api/internal/models"
)

type rowScanner interface {
	Scan(dest ...any) error
}

// exportedMapRecord is shared between ZIP world export and ZIP world import (maps.json).
type exportedMapRecord struct {
	EntryID    string          `json:"entry_id"`
	EntryTitle string          `json:"entry_title"`
	AssetFile  string          `json:"asset_file"`
	Pins       []models.MapPin `json:"pins"`
}

// scanEntrySummary scans the standard 10-column EntrySummary projection:
// id, world_id, parent_id, sort_order, title, kind, map_asset_id, visibility, content_md, updated_at.
func scanEntrySummary(s rowScanner) (models.EntrySummary, error) {
	var e models.EntrySummary
	var parentID, mapAssetID sql.NullString
	var contentMD string
	if err := s.Scan(
		&e.ID, &e.WorldID, &parentID, &e.SortOrder, &e.Title,
		&e.Kind, &mapAssetID, &e.Visibility, &contentMD, &e.UpdatedAt,
	); err != nil {
		return e, err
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
	return e, nil
}

// scanMapPin scans the standard 12-column MapPin projection:
// id, world_id, map_entry_id, target_entry_id, label, x, y, category, color, icon, visibility, created_at.
func scanMapPin(s rowScanner) (models.MapPin, error) {
	var p models.MapPin
	var targetID sql.NullString
	if err := s.Scan(
		&p.ID, &p.WorldID, &p.MapEntryID, &targetID, &p.Label, &p.X, &p.Y,
		&p.Category, &p.Color, &p.Icon, &p.Visibility, &p.CreatedAt,
	); err != nil {
		return p, err
	}
	if targetID.Valid {
		v := targetID.String
		p.TargetEntryID = &v
	}
	return p, nil
}

// scanJournal scans the standard 10-column Journal projection:
// id, world_id, session_num, title, real_date, in_world_date, content_md, visibility, created_at, updated_at.
func scanJournal(s rowScanner) (models.Journal, error) {
	var j models.Journal
	err := s.Scan(
		&j.ID, &j.WorldID, &j.SessionNum, &j.Title, &j.RealDate,
		&j.InWorldDate, &j.ContentMD, &j.Visibility, &j.CreatedAt, &j.UpdatedAt,
	)
	return j, err
}
