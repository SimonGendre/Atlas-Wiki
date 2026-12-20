package handlers

import (
	"archive/zip"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"worldbuilding-app/api/internal/models"
)

var (
	ftsSafeTokenRe = regexp.MustCompile(`[a-zA-Z0-9_]+`)
	propFilterRe   = regexp.MustCompile(`([a-zA-Z0-9_-]+):(?:"([^"]*)"|'([^']*)'|([^\s]*))`)
)

type propertyFilter struct {
	key   string
	value string
}

func parseSearchQuery(raw string) ([]propertyFilter, string) {
	filters := make([]propertyFilter, 0)
	remaining := propFilterRe.ReplaceAllStringFunc(raw, func(match string) string {
		sub := propFilterRe.FindStringSubmatch(match)
		if len(sub) < 5 {
			return match
		}
		key := models.NormalizePropertyKey(sub[1])
		val := sub[2]
		if val == "" {
			val = sub[3]
		}
		if val == "" {
			val = sub[4]
		}
		if key != "" {
			filters = append(filters, propertyFilter{
				key:   key,
				value: strings.ToLower(strings.TrimSpace(val)),
			})
		}
		return " "
	})
	return filters, strings.TrimSpace(remaining)
}

func formatPropertiesSnippet(props map[string]string, highlightKeys map[string]bool) string {
	if len(props) == 0 {
		return ""
	}
	keys := make([]string, 0, len(props))
	for k := range props {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	parts := make([]string, 0, len(keys))
	// Put highlighted/matched keys first
	for _, k := range keys {
		if highlightKeys[k] {
			parts = append(parts, fmt.Sprintf("%s: %s", k, props[k]))
		}
	}
	for _, k := range keys {
		if !highlightKeys[k] && len(parts) < 4 {
			parts = append(parts, fmt.Sprintf("%s: %s", k, props[k]))
		}
	}
	return strings.Join(parts, " · ")
}

func (s *Server) searchWorld(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	rawQ := strings.TrimSpace(r.URL.Query().Get("q"))
	if rawQ == "" {
		writeJSON(w, http.StatusOK, []models.SearchResult{})
		return
	}

	propFilters, freeText := parseSearchQuery(rawQ)
	tokens := ftsSafeTokenRe.FindAllString(freeText, -1)

	// Run FTS5 query whenever free-text tokens exist
	ftsResults := make([]models.SearchResult, 0)
	ftsEntrySnippets := make(map[string]string)
	if len(tokens) > 0 {
		parts := make([]string, len(tokens))
		for i, t := range tokens {
			parts[i] = t + "*"
		}
		ftsQuery := strings.Join(parts, " ")

		rows, err := s.DB.Query(`
			SELECT
				search_index.doc_type,
				search_index.doc_id,
				search_index.title,
				COALESCE(e.kind, 'journal') AS kind,
				snippet(search_index, 4, '[', ']', '...', 18) AS snip
			FROM search_index
			LEFT JOIN entries e ON search_index.doc_type = 'entry' AND e.id = search_index.doc_id
			WHERE search_index.world_id = ? AND search_index MATCH ?
			ORDER BY bm25(search_index)
			LIMIT 30
		`, worldID, ftsQuery)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		defer rows.Close()

		for rows.Next() {
			var item models.SearchResult
			if err := rows.Scan(&item.DocType, &item.DocID, &item.Title, &item.Kind, &item.Snippet); err != nil {
				continue
			}
			ftsResults = append(ftsResults, item)
			if item.DocType == "entry" {
				ftsEntrySnippets[item.DocID] = item.Snippet
			}
		}
	}

	// Structured property filter mode (e.g. "region:Highspire" or "faction:'Salt Archive' lantern")
	if len(propFilters) > 0 {
		rows, err := s.DB.Query(`
			SELECT id, title, kind, properties
			FROM entries
			WHERE world_id = ? AND properties IS NOT NULL AND properties != '' AND properties != '{}'
			ORDER BY title COLLATE NOCASE ASC
		`, worldID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		defer rows.Close()

		matchedKeys := make(map[string]bool, len(propFilters))
		for _, f := range propFilters {
			matchedKeys[f.key] = true
		}

		results := make([]models.SearchResult, 0)
		for rows.Next() {
			var id, title, kind, rawProps string
			if err := rows.Scan(&id, &title, &kind, &rawProps); err != nil {
				continue
			}
			if len(tokens) > 0 {
				if _, ok := ftsEntrySnippets[id]; !ok {
					continue
				}
			}
			props := models.ParseProperties(rawProps)
			okAll := true
			for _, f := range propFilters {
				val, exists := props[f.key]
				if !exists {
					okAll = false
					break
				}
				if f.value != "" && !strings.Contains(strings.ToLower(val), f.value) {
					okAll = false
					break
				}
			}
			if !okAll {
				continue
			}
			snip := formatPropertiesSnippet(props, matchedKeys)
			if ftsSnip := ftsEntrySnippets[id]; ftsSnip != "" {
				snip = snip + " — " + ftsSnip
			}
			results = append(results, models.SearchResult{
				DocType: "entry",
				DocID:   id,
				Title:   title,
				Kind:    kind,
				Snippet: snip,
			})
			if len(results) >= 30 {
				break
			}
		}
		writeJSON(w, http.StatusOK, results)
		return
	}

	// Free-text mode: combine FTS5 results with any entries whose properties match the tokens
	if len(tokens) == 0 {
		writeJSON(w, http.StatusOK, []models.SearchResult{})
		return
	}

	seenEntries := make(map[string]bool, len(ftsEntrySnippets))
	for id := range ftsEntrySnippets {
		seenEntries[id] = true
	}

	lowerTokens := make([]string, len(tokens))
	for i, t := range tokens {
		lowerTokens[i] = strings.ToLower(t)
	}

	pRows, err := s.DB.Query(`
		SELECT id, title, kind, properties
		FROM entries
		WHERE world_id = ? AND properties IS NOT NULL AND properties != '' AND properties != '{}'
		ORDER BY title COLLATE NOCASE ASC
	`, worldID)
	if err == nil {
		defer pRows.Close()
		for pRows.Next() {
			var id, title, kind, rawProps string
			if err := pRows.Scan(&id, &title, &kind, &rawProps); err != nil {
				continue
			}
			if seenEntries[id] {
				continue
			}
			props := models.ParseProperties(rawProps)
			if len(props) == 0 {
				continue
			}
			var combined strings.Builder
			matchedKeys := make(map[string]bool)
			for k, v := range props {
				pairLower := strings.ToLower(k + " " + v)
				combined.WriteString(pairLower)
				combined.WriteByte(' ')
				for _, tok := range lowerTokens {
					if strings.Contains(pairLower, tok) {
						matchedKeys[k] = true
					}
				}
			}
			haystack := combined.String()
			allMatch := true
			for _, tok := range lowerTokens {
				if !strings.Contains(haystack, tok) {
					allMatch = false
					break
				}
			}
			if !allMatch {
				continue
			}
			ftsResults = append(ftsResults, models.SearchResult{
				DocType: "entry",
				DocID:   id,
				Title:   title,
				Kind:    kind,
				Snippet: formatPropertiesSnippet(props, matchedKeys),
			})
			if len(ftsResults) >= 30 {
				break
			}
		}
	}

	writeJSON(w, http.StatusOK, ftsResults)
}

var exportLinkRe = regexp.MustCompile(`\[\[entry:([a-zA-Z0-9_-]+)(?:\|([^\]]*))?\]\]`)
var unsafeFileRe = regexp.MustCompile(`[^a-zA-Z0-9 _-]+`)

func sanitizeFileName(name string) string {
	s := strings.TrimSpace(unsafeFileRe.ReplaceAllString(name, ""))
	if s == "" {
		return "untitled"
	}
	return s
}

func (s *Server) exportWorldZip(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	var world models.World
	err := s.DB.QueryRow(`SELECT id, slug, name, description, created_at, updated_at FROM worlds WHERE id = ?`, worldID).
		Scan(&world.ID, &world.Slug, &world.Name, &world.Description, &world.CreatedAt, &world.UpdatedAt)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "world not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	// Read all database rows and close cursors before streaming ZIP data over the network
	// so the single SQLite connection is never held open by slow clients.
	type entryRow struct {
		id, title, kind, content, props, visibility, createdAt, updatedAt string
		sortOrder                                                         int
		parentID, mapAssetID                                              sql.NullString
	}
	type journalRow struct {
		id, title, realDate, inWorldDate, content, visibility string
		num                                                   int
	}
	type assetRow struct {
		id, filename string
	}

	rows, err := s.DB.Query(`
		SELECT id, parent_id, sort_order, title, kind, content_md, properties, map_asset_id, visibility, created_at, updated_at
		FROM entries WHERE world_id = ?
		ORDER BY sort_order ASC, title COLLATE NOCASE ASC
	`, worldID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	entriesByID := make(map[string]entryRow)
	orderedEntries := make([]entryRow, 0)
	hasChildren := make(map[string]bool)
	for rows.Next() {
		var e entryRow
		if err := rows.Scan(&e.id, &e.parentID, &e.sortOrder, &e.title, &e.kind, &e.content, &e.props, &e.mapAssetID, &e.visibility, &e.createdAt, &e.updatedAt); err == nil {
			entriesByID[e.id] = e
			orderedEntries = append(orderedEntries, e)
			if e.parentID.Valid {
				hasChildren[e.parentID.String] = true
			}
		}
	}
	rows.Close()

	journals := make([]journalRow, 0)
	if jRows, err := s.DB.Query(`
		SELECT id, session_num, title, real_date, in_world_date, content_md, visibility
		FROM journals WHERE world_id = ?
		ORDER BY session_num ASC
	`, worldID); err == nil {
		for jRows.Next() {
			var j journalRow
			if err := jRows.Scan(&j.id, &j.num, &j.title, &j.realDate, &j.inWorldDate, &j.content, &j.visibility); err == nil {
				journals = append(journals, j)
			}
		}
		jRows.Close()
	}

	assets := make([]assetRow, 0)
	assetFilenames := make(map[string]string)
	if aRows, err := s.DB.Query(`SELECT id, filename FROM assets WHERE world_id = ?`, worldID); err == nil {
		for aRows.Next() {
			var a assetRow
			if err := aRows.Scan(&a.id, &a.filename); err == nil {
				assets = append(assets, a)
				assetFilenames[a.id] = a.filename
			}
		}
		aRows.Close()
	}

	exportMaps := make([]exportedMapRecord, 0)
	for _, e := range orderedEntries {
		if !e.mapAssetID.Valid {
			continue
		}
		exportMaps = append(exportMaps, exportedMapRecord{
			EntryID:    e.id,
			EntryTitle: e.title,
			AssetFile:  "assets/" + assetFilenames[e.mapAssetID.String],
			Pins:       s.fetchPinsForMapEntry(e.id),
		})
	}

	s.audit("world.backup", "Exported world backup ZIP", "world_id", worldID, "slug", world.Slug)

	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s-export.zip"`, world.Slug))

	zw := zip.NewWriter(w)
	defer zw.Close()

	// world.json metadata for lossless re-import
	if wf, err := zw.Create("world.json"); err == nil {
		enc := json.NewEncoder(wf)
		enc.SetIndent("", "  ")
		_ = enc.Encode(map[string]string{
			"id":          world.ID,
			"slug":        world.Slug,
			"name":        world.Name,
			"description": world.Description,
			"exported_at": models.NowISO(),
		})
	}

	// Helper to replace [[entry:id|Label]] -> [[Title]]
	rewriteLinks := func(md string) string {
		return exportLinkRe.ReplaceAllStringFunc(md, func(match string) string {
			sub := exportLinkRe.FindStringSubmatch(match)
			if len(sub) >= 2 {
				if target, ok := entriesByID[sub[1]]; ok {
					return "[[" + target.title + "]]"
				}
				if len(sub) >= 3 && sub[2] != "" {
					return "[[" + sub[2] + "]]"
				}
			}
			return match
		})
	}

	// Build nested wiki paths
	entryPath := func(e entryRow) string {
		parts := []string{}
		cur := e
		for i := 0; i < 32 && cur.parentID.Valid; i++ {
			parent, ok := entriesByID[cur.parentID.String]
			if !ok {
				break
			}
			parts = append([]string{sanitizeFileName(parent.title)}, parts...)
			cur = parent
		}
		base := sanitizeFileName(e.title)
		if hasChildren[e.id] {
			parts = append(parts, base, "index.md")
		} else {
			parts = append(parts, base+".md")
		}
		return filepath.ToSlash(filepath.Join(append([]string{"wiki"}, parts...)...))
	}

	for _, e := range orderedEntries {
		pathInZip := entryPath(e)
		f, err := zw.Create(pathInZip)
		if err != nil {
			continue
		}
		var sb strings.Builder
		sb.WriteString("---\n")
		sb.WriteString(fmt.Sprintf("id: %s\n", e.id))
		if e.parentID.Valid {
			sb.WriteString(fmt.Sprintf("parent_id: %s\n", e.parentID.String))
		}
		sb.WriteString(fmt.Sprintf("sort_order: %d\n", e.sortOrder))
		sb.WriteString(fmt.Sprintf("title: %q\n", e.title))
		sb.WriteString(fmt.Sprintf("kind: %s\n", e.kind))
		sb.WriteString(fmt.Sprintf("visibility: %s\n", e.visibility))
		if e.mapAssetID.Valid {
			sb.WriteString(fmt.Sprintf("map_asset_id: %s\n", e.mapAssetID.String))
		}
		props := models.ParseProperties(e.props)
		if len(props) > 0 {
			sb.WriteString("properties:\n")
			for k, v := range props {
				sb.WriteString(fmt.Sprintf("  %s: %q\n", k, v))
			}
		}
		sb.WriteString("---\n\n")
		sb.WriteString(rewriteLinks(e.content))
		sb.WriteString("\n")
		_, _ = io.WriteString(f, sb.String())
	}

	// Journals
	for _, j := range journals {
		name := fmt.Sprintf("journals/%03d-%s.md", j.num, sanitizeFileName(j.title))
		f, err := zw.Create(name)
		if err != nil {
			continue
		}
		var sb strings.Builder
		sb.WriteString("---\n")
		sb.WriteString(fmt.Sprintf("session: %d\n", j.num))
		sb.WriteString(fmt.Sprintf("title: %q\n", j.title))
		sb.WriteString(fmt.Sprintf("real_date: %s\n", j.realDate))
		if j.inWorldDate != "" {
			sb.WriteString(fmt.Sprintf("in_world_date: %q\n", j.inWorldDate))
		}
		sb.WriteString(fmt.Sprintf("visibility: %s\n", j.visibility))
		sb.WriteString("---\n\n")
		sb.WriteString(rewriteLinks(j.content))
		sb.WriteString("\n")
		_, _ = io.WriteString(f, sb.String())
	}

	// Assets
	for _, a := range assets {
		diskPath := filepath.Join(s.Cfg.DataDir, "uploads", worldID, a.filename)
		src, err := os.Open(diskPath)
		if err != nil {
			continue
		}
		dst, err := zw.Create("assets/" + a.filename)
		if err == nil {
			_, _ = io.Copy(dst, src)
		}
		_ = src.Close()
	}

	// maps.json
	if f, err := zw.Create("maps.json"); err == nil {
		enc := json.NewEncoder(f)
		enc.SetIndent("", "  ")
		_ = enc.Encode(exportMaps)
	}
}
