package handlers

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const unreferencedAssetGracePeriod = 15 * time.Minute

var assetURLRefRe = regexp.MustCompile(`/api/v1/assets/([a-zA-Z0-9_-]+)`)

// AssetCleanupResult summarizes what an unused-asset sanitization pass removed.
type AssetCleanupResult struct {
	RemovedAssets int
	RemovedFiles  int
	FreedBytes    int64
}

func extractAssetIDsFromMarkdown(md string) map[string]struct{} {
	ids := make(map[string]struct{})
	if !strings.Contains(md, "/api/v1/assets/") {
		return ids
	}
	for _, match := range assetURLRefRe.FindAllStringSubmatch(md, -1) {
		if len(match) >= 2 && match[1] != "" {
			ids[match[1]] = struct{}{}
		}
	}
	return ids
}

func diffRemovedAssetIDs(oldContentMD, newContentMD string, oldMapAssetID, newMapAssetID *string) []string {
	oldSet := extractAssetIDsFromMarkdown(oldContentMD)
	if oldMapAssetID != nil && strings.TrimSpace(*oldMapAssetID) != "" {
		oldSet[strings.TrimSpace(*oldMapAssetID)] = struct{}{}
	}
	if len(oldSet) == 0 {
		return nil
	}

	newSet := extractAssetIDsFromMarkdown(newContentMD)
	if newMapAssetID != nil && strings.TrimSpace(*newMapAssetID) != "" {
		newSet[strings.TrimSpace(*newMapAssetID)] = struct{}{}
	}

	removed := make([]string, 0)
	for id := range oldSet {
		if _, stillUsed := newSet[id]; !stillUsed {
			removed = append(removed, id)
		}
	}
	return removed
}

func isSafePathSegment(segment string) bool {
	if segment == "" || segment == "." || segment == ".." {
		return false
	}
	return filepath.Base(segment) == segment && !strings.ContainsAny(segment, `/\`)
}

func (s *Server) collectReferencedAssetIDs() (map[string]struct{}, error) {
	referenced := make(map[string]struct{})

	mapRows, err := s.DB.Query(`
		SELECT DISTINCT map_asset_id
		FROM entries
		WHERE map_asset_id IS NOT NULL AND map_asset_id != ''
	`)
	if err != nil {
		return nil, err
	}
	for mapRows.Next() {
		var id string
		if err := mapRows.Scan(&id); err != nil {
			mapRows.Close()
			return nil, err
		}
		if id != "" {
			referenced[id] = struct{}{}
		}
	}
	if err := mapRows.Err(); err != nil {
		mapRows.Close()
		return nil, err
	}
	mapRows.Close()

	entryRows, err := s.DB.Query(`
		SELECT content_md
		FROM entries
		WHERE content_md LIKE '%/api/v1/assets/%'
	`)
	if err != nil {
		return nil, err
	}
	for entryRows.Next() {
		var md string
		if err := entryRows.Scan(&md); err != nil {
			entryRows.Close()
			return nil, err
		}
		for id := range extractAssetIDsFromMarkdown(md) {
			referenced[id] = struct{}{}
		}
	}
	if err := entryRows.Err(); err != nil {
		entryRows.Close()
		return nil, err
	}
	entryRows.Close()

	journalRows, err := s.DB.Query(`
		SELECT content_md
		FROM journals
		WHERE content_md LIKE '%/api/v1/assets/%'
	`)
	if err != nil {
		return nil, err
	}
	for journalRows.Next() {
		var md string
		if err := journalRows.Scan(&md); err != nil {
			journalRows.Close()
			return nil, err
		}
		for id := range extractAssetIDsFromMarkdown(md) {
			referenced[id] = struct{}{}
		}
	}
	if err := journalRows.Err(); err != nil {
		journalRows.Close()
		return nil, err
	}
	journalRows.Close()

	return referenced, nil
}

// SanitizeUnusedAssets removes unreferenced rows from the assets table and deletes
// unused/orphaned files from DATA_DIR/uploads.
//
// Any asset ID listed in candidateIDs is deleted immediately if no longer referenced
// anywhere in the database. All other unreferenced assets and orphaned disk files are
// deleted when older than minAge (pass 0 at boot to prune everything unused immediately).
func (s *Server) SanitizeUnusedAssets(scope string, candidateIDs []string, minAge time.Duration) (AssetCleanupResult, error) {
	var res AssetCleanupResult

	referenced, err := s.collectReferencedAssetIDs()
	if err != nil {
		return res, err
	}

	candidateSet := make(map[string]struct{}, len(candidateIDs))
	for _, id := range candidateIDs {
		if id != "" {
			candidateSet[id] = struct{}{}
		}
	}

	type assetRecord struct {
		id        string
		worldID   string
		filename  string
		sizeBytes int64
		createdAt string
	}

	assetRows, err := s.DB.Query(`SELECT id, world_id, filename, size_bytes, created_at FROM assets`)
	if err != nil {
		return res, err
	}
	allAssets := make([]assetRecord, 0)
	for assetRows.Next() {
		var a assetRecord
		if err := assetRows.Scan(&a.id, &a.worldID, &a.filename, &a.sizeBytes, &a.createdAt); err != nil {
			assetRows.Close()
			return res, err
		}
		allAssets = append(allAssets, a)
	}
	if err := assetRows.Err(); err != nil {
		assetRows.Close()
		return res, err
	}
	assetRows.Close()

	now := time.Now().UTC()
	keptFiles := make(map[string]map[string]struct{})
	toDelete := make([]assetRecord, 0)

	for _, a := range allAssets {
		_, isReferenced := referenced[a.id]
		if !isReferenced {
			_, isCandidate := candidateSet[a.id]
			shouldDelete := isCandidate || minAge <= 0
			if !shouldDelete && a.createdAt != "" {
				if ts, parseErr := time.Parse(time.RFC3339, a.createdAt); parseErr == nil {
					if now.Sub(ts) >= minAge {
						shouldDelete = true
					}
				}
			}
			if shouldDelete {
				toDelete = append(toDelete, a)
				continue
			}
		}
		if keptFiles[a.worldID] == nil {
			keptFiles[a.worldID] = make(map[string]struct{})
		}
		keptFiles[a.worldID][a.filename] = struct{}{}
	}

	for _, a := range toDelete {
		if _, err := s.DB.Exec(`DELETE FROM assets WHERE id = ?`, a.id); err != nil {
			continue
		}
		res.RemovedAssets++

		if s.Cfg.DataDir == "" || !isSafePathSegment(a.worldID) || !isSafePathSegment(a.filename) {
			continue
		}
		fullPath := filepath.Join(s.Cfg.DataDir, "uploads", a.worldID, a.filename)
		var diskSize int64
		if info, statErr := os.Stat(fullPath); statErr == nil && !info.IsDir() {
			diskSize = info.Size()
		}
		if err := os.Remove(fullPath); err == nil {
			res.RemovedFiles++
			if diskSize > 0 {
				res.FreedBytes += diskSize
			} else if a.sizeBytes > 0 {
				res.FreedBytes += a.sizeBytes
			}
		}
	}

	// Clean orphaned files and dead world upload directories on disk
	if s.Cfg.DataDir != "" {
		uploadsRoot := filepath.Join(s.Cfg.DataDir, "uploads")
		validWorlds, wErr := s.fetchAllWorldIDs()
		if wErr == nil {
			s.cleanOrphanedUploadFiles(uploadsRoot, validWorlds, keptFiles, minAge, now, &res)
		}
	}

	if res.RemovedAssets > 0 || res.RemovedFiles > 0 {
		s.audit(
			"assets.sanitize",
			"Removed unused uploaded assets",
			"scope", scope,
			"removed_assets", res.RemovedAssets,
			"removed_files", res.RemovedFiles,
			"freed_bytes", res.FreedBytes,
		)
	}

	return res, nil
}

func (s *Server) fetchAllWorldIDs() (map[string]struct{}, error) {
	rows, err := s.DB.Query(`SELECT id FROM worlds`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ids := make(map[string]struct{})
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids[id] = struct{}{}
	}
	return ids, rows.Err()
}

func (s *Server) cleanOrphanedUploadFiles(
	uploadsRoot string,
	validWorlds map[string]struct{},
	keptFiles map[string]map[string]struct{},
	minAge time.Duration,
	now time.Time,
	res *AssetCleanupResult,
) {
	topEntries, err := os.ReadDir(uploadsRoot)
	if err != nil {
		return
	}

	for _, entry := range topEntries {
		name := entry.Name()
		if !isSafePathSegment(name) {
			continue
		}
		fullPath := filepath.Join(uploadsRoot, name)

		if entry.IsDir() {
			if _, ok := validWorlds[name]; !ok {
				info, infoErr := entry.Info()
				if minAge <= 0 || (infoErr == nil && now.Sub(info.ModTime()) >= minAge) {
					files, bytes := countDirFiles(fullPath)
					if os.RemoveAll(fullPath) == nil {
						res.RemovedFiles += files
						res.FreedBytes += bytes
					}
				}
				continue
			}

			worldFiles, readErr := os.ReadDir(fullPath)
			if readErr != nil {
				continue
			}
			validSet := keptFiles[name]
			for _, f := range worldFiles {
				if f.IsDir() || !isSafePathSegment(f.Name()) {
					continue
				}
				if _, ok := validSet[f.Name()]; ok {
					continue
				}
				info, infoErr := f.Info()
				if infoErr != nil {
					continue
				}
				if minAge > 0 && now.Sub(info.ModTime()) < minAge {
					continue
				}
				if os.Remove(filepath.Join(fullPath, f.Name())) == nil {
					res.RemovedFiles++
					res.FreedBytes += info.Size()
				}
			}
		} else {
			info, infoErr := entry.Info()
			if infoErr != nil {
				continue
			}
			if minAge > 0 && now.Sub(info.ModTime()) < minAge {
				continue
			}
			if os.Remove(fullPath) == nil {
				res.RemovedFiles++
				res.FreedBytes += info.Size()
			}
		}
	}
}

func countDirFiles(root string) (int, int64) {
	var files int
	var totalBytes int64
	_ = filepath.WalkDir(root, func(_ string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		files++
		if info, infoErr := d.Info(); infoErr == nil {
			totalBytes += info.Size()
		}
		return nil
	})
	return files, totalBytes
}
