package handlers

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"worldbuilding-app/api/internal/models"
	"worldbuilding-app/api/internal/store"
)

type WorldImportResponse struct {
	World            models.World `json:"world"`
	EntriesImported  int          `json:"entries_imported"`
	JournalsImported int          `json:"journals_imported"`
	AssetsImported   int          `json:"assets_imported"`
	PinsImported     int          `json:"pins_imported"`
}

type importedFrontmatter struct {
	Fields     map[string]string
	Properties map[string]string
	Body       string
}

var (
	importObsidianLinkRe = regexp.MustCompile(`\[\[([^\[\]|]+)\]\]`)
	importAssetURLRe     = regexp.MustCompile(`/api/v1/assets/([a-zA-Z0-9_-]+)`)
)

func (s *Server) importWorldZip(w http.ResponseWriter, r *http.Request) {
	maxUpload := s.Cfg.MaxUploadMB << 20
	if maxUpload < 200<<20 {
		maxUpload = 200 << 20
	}
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "failed to parse upload: "+err.Error())
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "missing 'file' form field")
		return
	}
	defer file.Close()

	zipBytes, err := io.ReadAll(io.LimitReader(file, maxUpload+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "failed to read zip upload")
		return
	}
	if int64(len(zipBytes)) > maxUpload {
		writeError(w, http.StatusBadRequest, "backup zip exceeds upload limit")
		return
	}

	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid zip archive")
		return
	}

	const maxUncompressedTotal int64 = 512 << 20
	var totalRead int64
	readZipFile := func(zf *zip.File) ([]byte, error) {
		rc, err := zf.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		remain := maxUncompressedTotal - totalRead
		if remain <= 0 {
			return nil, fmt.Errorf("zip archive exceeds uncompressed size limit")
		}
		data, err := io.ReadAll(io.LimitReader(rc, remain+1))
		if err != nil {
			return nil, err
		}
		totalRead += int64(len(data))
		if totalRead > maxUncompressedTotal {
			return nil, fmt.Errorf("zip archive exceeds uncompressed size limit")
		}
		return data, nil
	}

	// Parse archive contents in memory first
	var worldMeta struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}

	type parsedAsset struct {
		zipPath    string
		oldID      string
		newID      string
		ext        string
		filename   string
		mimeType   string
		width      int
		height     int
		data       []byte
	}
	type parsedEntry struct {
		zipPath      string
		oldID        string
		newID        string
		oldParentID  string
		sortOrder    int
		title        string
		kind         string
		visibility   string
		oldMapAsset  string
		properties   map[string]string
		contentMD    string
		isIndexFile  bool
		folderPath   string
	}
	type parsedJournal struct {
		sessionNum  int
		title       string
		realDate    string
		inWorldDate string
		visibility  string
		contentMD   string
	}
	type exportedMapRecord struct {
		EntryID    string          `json:"entry_id"`
		EntryTitle string          `json:"entry_title"`
		AssetFile  string          `json:"asset_file"`
		Pins       []models.MapPin `json:"pins"`
	}

	assetsList := make([]parsedAsset, 0)
	entriesList := make([]parsedEntry, 0)
	journalsList := make([]parsedJournal, 0)
	var mapsList []exportedMapRecord

	for _, zf := range zr.File {
		if zf.FileInfo().IsDir() {
			continue
		}
		cleanPath := path.Clean(strings.ReplaceAll(zf.Name, "\\", "/"))
		if cleanPath == "." || strings.HasPrefix(cleanPath, "/") || strings.HasPrefix(cleanPath, "../") || strings.Contains(cleanPath, "/../") {
			continue
		}

		switch {
		case cleanPath == "world.json":
			data, err := readZipFile(zf)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			_ = json.Unmarshal(data, &worldMeta)

		case cleanPath == "maps.json":
			data, err := readZipFile(zf)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			_ = json.Unmarshal(data, &mapsList)

		case strings.HasPrefix(cleanPath, "assets/"):
			base := path.Base(cleanPath)
			if base == "" || base == "." {
				continue
			}
			data, err := readZipFile(zf)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			ext := strings.ToLower(path.Ext(base))
			oldID := strings.TrimSuffix(base, ext)
			mimeType := ""
			if ext != "" {
				mimeType = mime.TypeByExtension(ext)
			}
			if ext == ".svg" {
				mimeType = "image/svg+xml"
			}
			if mimeType == "" {
				mimeType = http.DetectContentType(data)
			}
			if ext == "" {
				ext = ".bin"
			}
			wPx, hPx := detectImageDimensions(data, mimeType)
			newID := models.NewID()
			assetsList = append(assetsList, parsedAsset{
				zipPath:  cleanPath,
				oldID:    oldID,
				newID:    newID,
				ext:      ext,
				filename: newID + ext,
				mimeType: mimeType,
				width:    wPx,
				height:   hPx,
				data:     data,
			})

		case strings.HasPrefix(cleanPath, "wiki/") && strings.HasSuffix(strings.ToLower(cleanPath), ".md"):
			data, err := readZipFile(zf)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			fm := parseMarkdownFrontmatter(string(data))
			base := path.Base(cleanPath)
			isIndex := strings.EqualFold(base, "index.md")
			folder := path.Dir(cleanPath)
			defaultTitle := strings.TrimSuffix(base, path.Ext(base))
			if isIndex {
				defaultTitle = path.Base(folder)
			}
			title := strings.TrimSpace(fm.Fields["title"])
			if title == "" {
				title = defaultTitle
			}
			if title == "" {
				title = "Untitled Entry"
			}
			sortOrder, _ := strconv.Atoi(strings.TrimSpace(fm.Fields["sort_order"]))
			entriesList = append(entriesList, parsedEntry{
				zipPath:     cleanPath,
				oldID:       strings.TrimSpace(fm.Fields["id"]),
				newID:       models.NewID(),
				oldParentID: strings.TrimSpace(fm.Fields["parent_id"]),
				sortOrder:   sortOrder,
				title:       title,
				kind:        sanitizeKind(fm.Fields["kind"]),
				visibility:  sanitizeVisibility(fm.Fields["visibility"]),
				oldMapAsset: strings.TrimSpace(fm.Fields["map_asset_id"]),
				properties:  models.NormalizeProperties(fm.Properties),
				contentMD:   fm.Body,
				isIndexFile: isIndex,
				folderPath:  folder,
			})

		case strings.HasPrefix(cleanPath, "journals/") && strings.HasSuffix(strings.ToLower(cleanPath), ".md"):
			data, err := readZipFile(zf)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			fm := parseMarkdownFrontmatter(string(data))
			base := strings.TrimSuffix(path.Base(cleanPath), path.Ext(cleanPath))
			sessNum, _ := strconv.Atoi(strings.TrimSpace(fm.Fields["session"]))
			if sessNum <= 0 {
				if idx := strings.Index(base, "-"); idx > 0 {
					sessNum, _ = strconv.Atoi(base[:idx])
				}
			}
			if sessNum <= 0 {
				sessNum = len(journalsList) + 1
			}
			title := strings.TrimSpace(fm.Fields["title"])
			if title == "" {
				title = base
			}
			realDate := strings.TrimSpace(fm.Fields["real_date"])
			if realDate == "" {
				realDate = time.Now().Format("2006-01-02")
			}
			journalsList = append(journalsList, parsedJournal{
				sessionNum:  sessNum,
				title:       title,
				realDate:    realDate,
				inWorldDate: strings.TrimSpace(fm.Fields["in_world_date"]),
				visibility:  sanitizeVisibility(fm.Fields["visibility"]),
				contentMD:   fm.Body,
			})
		}
	}

	if len(entriesList) == 0 && len(journalsList) == 0 && len(assetsList) == 0 {
		writeError(w, http.StatusBadRequest, "zip archive does not contain Atlas Wiki backup data (expected wiki/, journals/, or assets/)")
		return
	}

	// Determine imported world name
	worldName := strings.TrimSpace(r.FormValue("name"))
	if worldName == "" {
		worldName = strings.TrimSpace(worldMeta.Name)
	}
	if worldName == "" {
		base := strings.TrimSuffix(filepath.Base(header.Filename), filepath.Ext(header.Filename))
		base = strings.TrimSuffix(base, "-export")
		base = strings.ReplaceAll(base, "-", " ")
		base = strings.TrimSpace(base)
		if base != "" {
			worldName = strings.ToUpper(base[:1]) + base[1:]
		} else {
			worldName = "Imported World"
		}
	}

	newWorldID := models.NewID()
	baseSlug := models.Slugify(worldName)
	slug := baseSlug
	var slugExists int
	if err := s.DB.QueryRow(`SELECT COUNT(1) FROM worlds WHERE slug = ?`, slug).Scan(&slugExists); err == nil && slugExists > 0 {
		slug = baseSlug + "-" + newWorldID[:6]
	}

	now := models.NowISO()
	world := models.World{
		ID:          newWorldID,
		Slug:        slug,
		Name:        worldName,
		Description: strings.TrimSpace(worldMeta.Description),
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	// Build lookup maps for ID remapping
	oldAssetIDToNew := make(map[string]string, len(assetsList))
	assetPathToNew := make(map[string]string, len(assetsList))
	for _, a := range assetsList {
		if a.oldID != "" {
			oldAssetIDToNew[a.oldID] = a.newID
		}
		assetPathToNew[a.zipPath] = a.newID
	}

	oldEntryIDToNew := make(map[string]string, len(entriesList))
	titleToNewEntryID := make(map[string]string, len(entriesList))
	dirToNewEntryID := make(map[string]string)
	for _, e := range entriesList {
		if e.oldID != "" {
			oldEntryIDToNew[e.oldID] = e.newID
		}
		lowerTitle := strings.ToLower(strings.TrimSpace(e.title))
		if _, exists := titleToNewEntryID[lowerTitle]; !exists {
			titleToNewEntryID[lowerTitle] = e.newID
		}
		if e.isIndexFile {
			dirToNewEntryID[e.folderPath] = e.newID
		}
	}

	rewriteContentForImport := func(md string) string {
		// 1. Remap explicit [[entry:<oldID>|Label]] tokens if present
		out := exportLinkRe.ReplaceAllStringFunc(md, func(match string) string {
			sub := exportLinkRe.FindStringSubmatch(match)
			if len(sub) < 2 {
				return match
			}
			newID, ok := oldEntryIDToNew[sub[1]]
			if !ok {
				return match
			}
			if len(sub) >= 3 && strings.TrimSpace(sub[2]) != "" {
				return fmt.Sprintf("[[entry:%s|%s]]", newID, strings.TrimSpace(sub[2]))
			}
			return fmt.Sprintf("[[entry:%s]]", newID)
		})
		// 2. Re-link Obsidian-style [[Title]] exported by exportWorldZip back to [[entry:<newID>|Title]]
		out = importObsidianLinkRe.ReplaceAllStringFunc(out, func(match string) string {
			sub := importObsidianLinkRe.FindStringSubmatch(match)
			if len(sub) < 2 {
				return match
			}
			raw := strings.TrimSpace(sub[1])
			if strings.HasPrefix(raw, "entry:") {
				return match
			}
			if newID, ok := titleToNewEntryID[strings.ToLower(raw)]; ok {
				return fmt.Sprintf("[[entry:%s|%s]]", newID, raw)
			}
			return match
		})
		// 3. Remap inline asset URLs /api/v1/assets/<oldAssetID>
		out = importAssetURLRe.ReplaceAllStringFunc(out, func(match string) string {
			sub := importAssetURLRe.FindStringSubmatch(match)
			if len(sub) < 2 {
				return match
			}
			if newID, ok := oldAssetIDToNew[sub[1]]; ok {
				return "/api/v1/assets/" + newID
			}
			return match
		})
		return out
	}

	// Write uploaded asset files to disk (cleaned up on transaction failure)
	uploadDir := filepath.Join(s.Cfg.DataDir, "uploads", newWorldID)
	cleanupFiles := func() {
		_ = os.RemoveAll(uploadDir)
	}
	if len(assetsList) > 0 {
		if err := os.MkdirAll(uploadDir, 0o755); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to create uploads directory")
			return
		}
		for _, a := range assetsList {
			if err := os.WriteFile(filepath.Join(uploadDir, a.filename), a.data, 0o644); err != nil {
				cleanupFiles()
				writeError(w, http.StatusInternalServerError, "failed to write imported asset")
				return
			}
		}
	}

	tx, err := s.DB.Begin()
	if err != nil {
		cleanupFiles()
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`
		INSERT INTO worlds (id, slug, name, description, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`, world.ID, world.Slug, world.Name, world.Description, world.CreatedAt, world.UpdatedAt); err != nil {
		cleanupFiles()
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	seedWorldPropertyKeys(tx, world.ID, now)

	// Insert assets
	for _, a := range assetsList {
		if _, err := tx.Exec(`
			INSERT INTO assets (id, world_id, filename, mime_type, width, height, size_bytes, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		`, a.newID, world.ID, a.filename, a.mimeType, a.width, a.height, int64(len(a.data)), now); err != nil {
			cleanupFiles()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	// Pass 1: Insert all entries with parent_id = NULL so foreign keys always succeed regardless of ZIP ordering
	sort.Slice(entriesList, func(i, j int) bool {
		if entriesList[i].sortOrder != entriesList[j].sortOrder {
			return entriesList[i].sortOrder < entriesList[j].sortOrder
		}
		return entriesList[i].zipPath < entriesList[j].zipPath
	})

	rewrittenEntryMD := make(map[string]string, len(entriesList))
	for _, e := range entriesList {
		var mapAssetArg any
		if e.oldMapAsset != "" {
			if mapped, ok := oldAssetIDToNew[e.oldMapAsset]; ok {
				mapAssetArg = mapped
			}
		}
		content := rewriteContentForImport(e.contentMD)
		rewrittenEntryMD[e.newID] = content

		if _, err := tx.Exec(`
			INSERT INTO entries (id, world_id, parent_id, sort_order, title, kind, content_md, properties, map_asset_id, visibility, created_at, updated_at)
			VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, e.newID, world.ID, e.sortOrder, e.title, e.kind, content, models.MarshalProperties(e.properties), mapAssetArg, e.visibility, now, now); err != nil {
			cleanupFiles()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		registerEntryPropertyKeys(tx, world.ID, e.properties, now)
	}

	// Pass 2: Wire parent_id (prefer explicit frontmatter parent_id, fall back to folder structure)
	for _, e := range entriesList {
		var parentNewID string
		if e.oldParentID != "" {
			parentNewID = oldEntryIDToNew[e.oldParentID]
		}
		if parentNewID == "" {
			parentDir := e.folderPath
			if e.isIndexFile {
				parentDir = path.Dir(e.folderPath)
			}
			if parentDir != "wiki" && parentDir != "." && parentDir != "/" {
				parentNewID = dirToNewEntryID[parentDir]
			}
		}
		if parentNewID != "" && parentNewID != e.newID {
			if _, err := tx.Exec(`UPDATE entries SET parent_id = ? WHERE id = ?`, parentNewID, e.newID); err != nil {
				cleanupFiles()
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
		}
	}

	// Pass 3: Sync entry links & FTS5 search index
	for _, e := range entriesList {
		content := rewrittenEntryMD[e.newID]
		if err := store.SyncLinks(tx, world.ID, "entry", e.newID, content); err != nil {
			cleanupFiles()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if err := store.SyncSearchIndex(tx, world.ID, "entry", e.newID, e.title, content); err != nil {
			cleanupFiles()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	// Insert journals + sync links & FTS5
	sort.Slice(journalsList, func(i, j int) bool {
		return journalsList[i].sessionNum < journalsList[j].sessionNum
	})
	for _, j := range journalsList {
		jid := models.NewID()
		content := rewriteContentForImport(j.contentMD)
		if _, err := tx.Exec(`
			INSERT INTO journals (id, world_id, session_num, title, real_date, in_world_date, content_md, visibility, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, jid, world.ID, j.sessionNum, j.title, j.realDate, j.inWorldDate, content, j.visibility, now, now); err != nil {
			cleanupFiles()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if err := store.SyncLinks(tx, world.ID, "journal", jid, content); err != nil {
			cleanupFiles()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if err := store.SyncSearchIndex(tx, world.ID, "journal", jid, j.title, content); err != nil {
			cleanupFiles()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	// Restore maps & pins from maps.json
	pinsImported := 0
	for _, m := range mapsList {
		mapEntryNewID := oldEntryIDToNew[strings.TrimSpace(m.EntryID)]
		if mapEntryNewID == "" && strings.TrimSpace(m.EntryTitle) != "" {
			mapEntryNewID = titleToNewEntryID[strings.ToLower(strings.TrimSpace(m.EntryTitle))]
		}
		if mapEntryNewID == "" {
			continue
		}
		assetFileClean := path.Clean(strings.ReplaceAll(m.AssetFile, "\\", "/"))
		if newAssetID, ok := assetPathToNew[assetFileClean]; ok {
			_, _ = tx.Exec(`UPDATE entries SET map_asset_id = ? WHERE id = ?`, newAssetID, mapEntryNewID)
		}
		for _, pin := range m.Pins {
			var targetArg any
			if pin.TargetEntryID != nil && strings.TrimSpace(*pin.TargetEntryID) != "" {
				if mapped, ok := oldEntryIDToNew[strings.TrimSpace(*pin.TargetEntryID)]; ok {
					targetArg = mapped
				}
			}
			if targetArg == nil && pin.TargetEntry != nil && strings.TrimSpace(pin.TargetEntry.Title) != "" {
				if mapped, ok := titleToNewEntryID[strings.ToLower(strings.TrimSpace(pin.TargetEntry.Title))]; ok {
					targetArg = mapped
				}
			}
			label := strings.TrimSpace(pin.Label)
			if label == "" {
				label = "Pin"
			}
			category := strings.TrimSpace(pin.Category)
			if category == "" {
				category = "location"
			}
			color := strings.TrimSpace(pin.Color)
			if color == "" {
				color = "#3b82f6"
			}
			icon := strings.TrimSpace(pin.Icon)
			if icon == "" {
				icon = "pin"
			}
			if _, err := tx.Exec(`
				INSERT INTO map_pins (id, world_id, map_entry_id, target_entry_id, label, x, y, category, color, icon, visibility, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`, models.NewID(), world.ID, mapEntryNewID, targetArg, label, clamp01(pin.X), clamp01(pin.Y), category, color, icon, sanitizeVisibility(pin.Visibility), now); err != nil {
				cleanupFiles()
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
			pinsImported++
		}
	}

	if err := tx.Commit(); err != nil {
		cleanupFiles()
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.audit("world.import", "Imported world from backup ZIP",
		"world_id", world.ID,
		"name", world.Name,
		"entries", len(entriesList),
		"journals", len(journalsList),
		"assets", len(assetsList),
		"pins", pinsImported,
	)

	writeJSON(w, http.StatusCreated, WorldImportResponse{
		World:            world,
		EntriesImported:  len(entriesList),
		JournalsImported: len(journalsList),
		AssetsImported:   len(assetsList),
		PinsImported:     pinsImported,
	})
}

func parseMarkdownFrontmatter(raw string) importedFrontmatter {
	res := importedFrontmatter{
		Fields:     make(map[string]string),
		Properties: make(map[string]string),
	}
	normalized := strings.ReplaceAll(raw, "\r\n", "\n")
	if !strings.HasPrefix(normalized, "---\n") {
		res.Body = strings.TrimSpace(normalized)
		return res
	}
	rest := normalized[4:]
	endIdx := strings.Index(rest, "\n---\n")
	endLen := 5
	if endIdx == -1 {
		if strings.HasSuffix(rest, "\n---") {
			endIdx = len(rest) - 4
			endLen = 4
		} else {
			res.Body = strings.TrimSpace(normalized)
			return res
		}
	}
	headerText := rest[:endIdx]
	res.Body = strings.TrimSpace(rest[endIdx+endLen:])

	inProps := false
	for _, line := range strings.Split(headerText, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		if inProps && (strings.HasPrefix(line, "  ") || strings.HasPrefix(line, "\t")) {
			kv := strings.TrimSpace(line)
			if colon := strings.Index(kv, ":"); colon > 0 {
				k := strings.TrimSpace(kv[:colon])
				v := unquoteYAMLValue(strings.TrimSpace(kv[colon+1:]))
				if k != "" {
					res.Properties[k] = v
				}
			}
			continue
		}
		inProps = false
		if colon := strings.Index(line, ":"); colon > 0 {
			k := strings.TrimSpace(line[:colon])
			v := strings.TrimSpace(line[colon+1:])
			if k == "properties" && v == "" {
				inProps = true
				continue
			}
			res.Fields[k] = unquoteYAMLValue(v)
		}
	}
	return res
}

func unquoteYAMLValue(s string) string {
	if len(s) >= 2 && s[0] == '"' && s[len(s)-1] == '"' {
		if unquoted, err := strconv.Unquote(s); err == nil {
			return unquoted
		}
	}
	if len(s) >= 2 && s[0] == '\'' && s[len(s)-1] == '\'' {
		return strings.ReplaceAll(s[1:len(s)-1], "''", "'")
	}
	return s
}
