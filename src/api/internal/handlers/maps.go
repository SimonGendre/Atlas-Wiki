package handlers

import (
	"bytes"
	"database/sql"
	"encoding/binary"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"worldbuilding-app/api/internal/models"
)

func (s *Server) uploadAsset(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	asset, err := s.saveUploadedFile(r, worldID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.audit("asset.upload", "Uploaded asset", "world_id", worldID, "asset_id", asset.ID, "filename", asset.Filename, "bytes", asset.SizeBytes)
	writeJSON(w, http.StatusCreated, asset)
}

func (s *Server) attachEntryMap(w http.ResponseWriter, r *http.Request) {
	entryID := r.PathValue("id")
	entry, err := s.fetchEntry(entryID)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var assetID string
	ct := r.Header.Get("Content-Type")
	if strings.HasPrefix(ct, "multipart/form-data") {
		asset, err := s.saveUploadedFile(r, entry.WorldID)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		assetID = asset.ID
	} else {
		var body struct {
			AssetID string `json:"asset_id"`
		}
		if err := decodeJSON(r, &body); err != nil || strings.TrimSpace(body.AssetID) == "" {
			writeError(w, http.StatusBadRequest, "provide multipart file or asset_id")
			return
		}
		assetID = strings.TrimSpace(body.AssetID)
	}

	if _, err := s.DB.Exec(`UPDATE entries SET map_asset_id = ?, updated_at = ? WHERE id = ?`, assetID, models.NowISO(), entryID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	updated, err := s.fetchEntry(entryID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("map.attach", "Attached map to entry", "entry_id", entryID, "asset_id", assetID)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) detachEntryMap(w http.ResponseWriter, r *http.Request) {
	entryID := r.PathValue("id")
	if _, err := s.DB.Exec(`UPDATE entries SET map_asset_id = NULL, updated_at = ? WHERE id = ?`, models.NowISO(), entryID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	updated, err := s.fetchEntry(entryID)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("map.detach", "Detached map from entry", "entry_id", entryID)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) serveAsset(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	asset, err := s.fetchAsset(id)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "asset not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	fullPath := filepath.Join(s.Cfg.DataDir, "uploads", asset.WorldID, asset.Filename)
	f, err := os.Open(fullPath)
	if err != nil {
		writeError(w, http.StatusNotFound, "asset file missing on disk")
		return
	}
	defer f.Close()

	w.Header().Set("Content-Type", asset.MimeType)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = io.Copy(w, f)
}

func (s *Server) listEntryPins(w http.ResponseWriter, r *http.Request) {
	entryID := r.PathValue("id")
	pins := s.fetchPinsForMapEntry(entryID)
	writeJSON(w, http.StatusOK, pins)
}

func (s *Server) createPin(w http.ResponseWriter, r *http.Request) {
	mapEntryID := r.PathValue("id")
	mapEntry, err := s.fetchEntry(mapEntryID)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "map entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var body struct {
		TargetEntryID *string `json:"target_entry_id"`
		Label         string  `json:"label"`
		X             float64 `json:"x"`
		Y             float64 `json:"y"`
		Category      string  `json:"category"`
		Color         string  `json:"color"`
		Icon          string  `json:"icon"`
		Visibility    string  `json:"visibility"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}

	label := strings.TrimSpace(body.Label)
	if label == "" {
		label = "New Pin"
	}
	category := strings.TrimSpace(body.Category)
	if category == "" {
		category = "location"
	}
	color := strings.TrimSpace(body.Color)
	if color == "" {
		color = "#3b82f6"
	}
	icon := strings.TrimSpace(body.Icon)
	if icon == "" {
		icon = "pin"
	}
	visibility := sanitizeVisibility(body.Visibility)

	x := clamp01(body.X)
	y := clamp01(body.Y)

	var targetArg any
	if body.TargetEntryID != nil && strings.TrimSpace(*body.TargetEntryID) != "" {
		targetArg = strings.TrimSpace(*body.TargetEntryID)
	}

	id := models.NewID()
	now := models.NowISO()
	if _, err := s.DB.Exec(`
		INSERT INTO map_pins (id, world_id, map_entry_id, target_entry_id, label, x, y, category, color, icon, visibility, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, mapEntry.WorldID, mapEntry.ID, targetArg, label, x, y, category, color, icon, visibility, now); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	pin, err := s.fetchPin(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("pin.create", "Created map pin", "map_entry_id", mapEntry.ID, "pin_id", id, "label", label)
	writeJSON(w, http.StatusCreated, pin)
}

func (s *Server) updatePin(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	current, err := s.fetchPin(id)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "pin not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var body struct {
		TargetEntryID *string  `json:"target_entry_id"`
		ClearTarget   bool     `json:"clear_target"`
		Label         *string  `json:"label"`
		X             *float64 `json:"x"`
		Y             *float64 `json:"y"`
		Category      *string  `json:"category"`
		Color         *string  `json:"color"`
		Icon          *string  `json:"icon"`
		Visibility    *string  `json:"visibility"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}

	if body.ClearTarget {
		current.TargetEntryID = nil
	} else if body.TargetEntryID != nil {
		v := strings.TrimSpace(*body.TargetEntryID)
		if v == "" {
			current.TargetEntryID = nil
		} else {
			current.TargetEntryID = &v
		}
	}
	if body.Label != nil && strings.TrimSpace(*body.Label) != "" {
		current.Label = strings.TrimSpace(*body.Label)
	}
	if body.X != nil {
		current.X = clamp01(*body.X)
	}
	if body.Y != nil {
		current.Y = clamp01(*body.Y)
	}
	if body.Category != nil && strings.TrimSpace(*body.Category) != "" {
		current.Category = strings.TrimSpace(*body.Category)
	}
	if body.Color != nil && strings.TrimSpace(*body.Color) != "" {
		current.Color = strings.TrimSpace(*body.Color)
	}
	if body.Icon != nil && strings.TrimSpace(*body.Icon) != "" {
		current.Icon = strings.TrimSpace(*body.Icon)
	}
	if body.Visibility != nil {
		current.Visibility = sanitizeVisibility(*body.Visibility)
	}

	var targetArg any
	if current.TargetEntryID != nil {
		targetArg = *current.TargetEntryID
	}

	if _, err := s.DB.Exec(`
		UPDATE map_pins
		SET target_entry_id = ?, label = ?, x = ?, y = ?, category = ?, color = ?, icon = ?, visibility = ?
		WHERE id = ?
	`, targetArg, current.Label, current.X, current.Y, current.Category, current.Color, current.Icon, current.Visibility, current.ID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	updated, err := s.fetchPin(current.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("pin.edit", "Updated map pin", "pin_id", current.ID, "label", current.Label)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) deletePin(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	res, err := s.DB.Exec(`DELETE FROM map_pins WHERE id = ?`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		writeError(w, http.StatusNotFound, "pin not found")
		return
	}
	s.audit("pin.delete", "Deleted map pin", "pin_id", id)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) fetchAsset(id string) (*models.Asset, error) {
	var a models.Asset
	err := s.DB.QueryRow(`
		SELECT id, world_id, filename, mime_type, width, height, size_bytes, created_at
		FROM assets WHERE id = ?
	`, id).Scan(&a.ID, &a.WorldID, &a.Filename, &a.MimeType, &a.Width, &a.Height, &a.SizeBytes, &a.CreatedAt)
	if err != nil {
		return nil, err
	}
	a.URL = "/api/v1/assets/" + a.ID
	return &a, nil
}

func (s *Server) fetchPin(id string) (*models.MapPin, error) {
	var p models.MapPin
	var targetID sql.NullString
	err := s.DB.QueryRow(`
		SELECT id, world_id, map_entry_id, target_entry_id, label, x, y, category, color, icon, visibility, created_at
		FROM map_pins WHERE id = ?
	`, id).Scan(
		&p.ID, &p.WorldID, &p.MapEntryID, &targetID, &p.Label, &p.X, &p.Y,
		&p.Category, &p.Color, &p.Icon, &p.Visibility, &p.CreatedAt,
	)
	if err != nil {
		return nil, err
	}
	if targetID.Valid {
		v := targetID.String
		p.TargetEntryID = &v
		p.TargetEntry = s.fetchEntrySummary(v)
	}
	return &p, nil
}

func (s *Server) fetchPinsForMapEntry(mapEntryID string) []models.MapPin {
	rows, err := s.DB.Query(`
		SELECT id, world_id, map_entry_id, target_entry_id, label, x, y, category, color, icon, visibility, created_at
		FROM map_pins
		WHERE map_entry_id = ?
		ORDER BY created_at ASC
	`, mapEntryID)
	if err != nil {
		return []models.MapPin{}
	}
	defer rows.Close()

	pins := make([]models.MapPin, 0)
	for rows.Next() {
		var p models.MapPin
		var targetID sql.NullString
		if err := rows.Scan(
			&p.ID, &p.WorldID, &p.MapEntryID, &targetID, &p.Label, &p.X, &p.Y,
			&p.Category, &p.Color, &p.Icon, &p.Visibility, &p.CreatedAt,
		); err != nil {
			continue
		}
		if targetID.Valid {
			v := targetID.String
			p.TargetEntryID = &v
		}
		pins = append(pins, p)
	}
	for i := range pins {
		if pins[i].TargetEntryID != nil {
			pins[i].TargetEntry = s.fetchEntrySummary(*pins[i].TargetEntryID)
		}
	}
	return pins
}

func (s *Server) fetchEntrySummary(id string) *models.EntrySummary {
	var e models.EntrySummary
	var parentID, mapAssetID sql.NullString
	var contentMD string
	err := s.DB.QueryRow(`
		SELECT id, world_id, parent_id, sort_order, title, kind, map_asset_id, visibility, content_md, updated_at
		FROM entries WHERE id = ?
	`, id).Scan(&e.ID, &e.WorldID, &parentID, &e.SortOrder, &e.Title, &e.Kind, &mapAssetID, &e.Visibility, &contentMD, &e.UpdatedAt)
	if err != nil {
		return nil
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
	return &e
}

func (s *Server) saveUploadedFile(r *http.Request, worldID string) (*models.Asset, error) {
	maxBytes := s.Cfg.MaxUploadMB << 20
	if err := r.ParseMultipartForm(maxBytes); err != nil {
		return nil, fmt.Errorf("failed to parse upload: %w", err)
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		return nil, fmt.Errorf("missing 'file' form field")
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("file exceeds MAX_UPLOAD_MB (%d MB)", s.Cfg.MaxUploadMB)
	}

	ext := strings.ToLower(filepath.Ext(header.Filename))
	mimeType := header.Header.Get("Content-Type")
	if mimeType == "" || mimeType == "application/octet-stream" {
		if ext != "" {
			mimeType = mime.TypeByExtension(ext)
		}
	}
	if mimeType == "" {
		mimeType = http.DetectContentType(data)
	}
	if ext == "" {
		switch mimeType {
		case "image/png":
			ext = ".png"
		case "image/jpeg":
			ext = ".jpg"
		case "image/webp":
			ext = ".webp"
		case "image/svg+xml":
			ext = ".svg"
		case "image/gif":
			ext = ".gif"
		default:
			ext = ".bin"
		}
	}
	if ext == ".svg" {
		mimeType = "image/svg+xml"
	}

	id := models.NewID()
	filename := id + ext
	worldDir := filepath.Join(s.Cfg.DataDir, "uploads", worldID)
	if err := os.MkdirAll(worldDir, 0o755); err != nil {
		return nil, err
	}
	destPath := filepath.Join(worldDir, filename)
	if err := os.WriteFile(destPath, data, 0o644); err != nil {
		return nil, err
	}

	width, height := detectImageDimensions(data, mimeType)
	now := models.NowISO()

	if _, err := s.DB.Exec(`
		INSERT INTO assets (id, world_id, filename, mime_type, width, height, size_bytes, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, id, worldID, filename, mimeType, width, height, int64(len(data)), now); err != nil {
		_ = os.Remove(destPath)
		return nil, err
	}

	return &models.Asset{
		ID:        id,
		WorldID:   worldID,
		Filename:  filename,
		MimeType:  mimeType,
		Width:     width,
		Height:    height,
		SizeBytes: int64(len(data)),
		CreatedAt: now,
		URL:       "/api/v1/assets/" + id,
	}, nil
}

func detectImageDimensions(data []byte, mimeType string) (int, int) {
	if cfg, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil && cfg.Width > 0 && cfg.Height > 0 {
		return cfg.Width, cfg.Height
	}
	if strings.Contains(mimeType, "webp") || (len(data) >= 12 && string(data[0:4]) == "RIFF" && string(data[8:12]) == "WEBP") {
		if w, h := parseWebPDimensions(data); w > 0 && h > 0 {
			return w, h
		}
	}
	if strings.Contains(mimeType, "svg") || bytes.Contains(bytes.ToLower(data[:minInt(len(data), 512)]), []byte("<svg")) {
		if w, h := parseSVGDimensions(data); w > 0 && h > 0 {
			return w, h
		}
	}
	return 1000, 1000
}

func parseWebPDimensions(b []byte) (int, int) {
	if len(b) < 30 {
		return 0, 0
	}
	chunk := string(b[12:16])
	switch chunk {
	case "VP8X":
		w := 1 + int(b[24]) + (int(b[25]) << 8) + (int(b[26]) << 16)
		h := 1 + int(b[27]) + (int(b[28]) << 8) + (int(b[29]) << 16)
		return w, h
	case "VP8 ":
		if len(b) >= 30 && b[23] == 0x9d && b[24] == 0x01 && b[25] == 0x2a {
			w := int(binary.LittleEndian.Uint16(b[26:28]) & 0x3fff)
			h := int(binary.LittleEndian.Uint16(b[28:30]) & 0x3fff)
			return w, h
		}
	case "VP8L":
		if len(b) >= 25 && b[20] == 0x2f {
			bits := binary.LittleEndian.Uint32(b[21:25])
			w := int(bits&0x3fff) + 1
			h := int((bits>>14)&0x3fff) + 1
			return w, h
		}
	}
	return 0, 0
}

var svgViewBoxRe = regexp.MustCompile(`viewBox=["'][\s]*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)[\s]*["']`)

func parseSVGDimensions(b []byte) (int, int) {
	head := string(b[:minInt(len(b), 2048)])
	if m := svgViewBoxRe.FindStringSubmatch(head); len(m) == 3 {
		w, err1 := strconv.ParseFloat(m[1], 64)
		h, err2 := strconv.ParseFloat(m[2], 64)
		if err1 == nil && err2 == nil && w > 0 && h > 0 {
			return int(w), int(h)
		}
	}
	return 1200, 900
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}
