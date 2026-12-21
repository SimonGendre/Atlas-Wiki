package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"worldbuilding-app/api/internal/config"
	"worldbuilding-app/db"
)

func seedTestAsset(t *testing.T, srv *Server, id, worldID, ext string, createdAt time.Time) string {
	t.Helper()
	filename := id + ext
	dir := filepath.Join(srv.Cfg.DataDir, "uploads", worldID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir uploads: %v", err)
	}
	content := []byte("fake-image-payload-" + id)
	fullPath := filepath.Join(dir, filename)
	if err := os.WriteFile(fullPath, content, 0o644); err != nil {
		t.Fatalf("write asset file: %v", err)
	}
	if _, err := srv.DB.Exec(`
		INSERT INTO assets (id, world_id, filename, mime_type, width, height, size_bytes, created_at)
		VALUES (?, ?, ?, 'image/png', 100, 100, ?, ?)
	`, id, worldID, filename, len(content), createdAt.UTC().Format(time.RFC3339)); err != nil {
		t.Fatalf("insert asset %s: %v", id, err)
	}
	return fullPath
}

func assertFileExists(t *testing.T, path string, want bool) {
	t.Helper()
	_, err := os.Stat(path)
	exists := err == nil
	if exists != want {
		t.Fatalf("file %s exists=%v, want %v (err=%v)", path, exists, want, err)
	}
}

func assertAssetRowExists(t *testing.T, srv *Server, id string, want bool) {
	t.Helper()
	var count int
	if err := srv.DB.QueryRow(`SELECT COUNT(1) FROM assets WHERE id = ?`, id).Scan(&count); err != nil {
		t.Fatalf("query asset %s: %v", id, err)
	}
	if (count > 0) != want {
		t.Fatalf("asset row %s exists=%v, want %v", id, count > 0, want)
	}
}

func TestSanitizeUnusedAssetsOnBoot(t *testing.T) {
	tmpDir := t.TempDir()
	conn, err := db.Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("db.Open failed: %v", err)
	}
	defer conn.Close()

	srv := NewServer(conn, config.Config{DataDir: tmpDir, AuthDisabled: true}, nil, nil)
	now := time.Now().UTC()

	// Asset referenced inline in an entry
	entryInlinePath := seedTestAsset(t, srv, "asset-entry-inline", "world-starter", ".png", now)
	if _, err := conn.Exec(`UPDATE entries SET content_md = ? WHERE id = 'entry-archivist-lyra'`,
		"Portrait:\n\n![Lyra](/api/v1/assets/asset-entry-inline)"); err != nil {
		t.Fatalf("update entry content: %v", err)
	}

	// Asset referenced inline in a journal
	journalInlinePath := seedTestAsset(t, srv, "asset-journal-inline", "world-starter", ".png", now)
	if _, err := conn.Exec(`UPDATE journals SET content_md = ? WHERE id = 'journal-session-1'`,
		"Recap sketch ![Sketch](/api/v1/assets/asset-journal-inline)"); err != nil {
		t.Fatalf("update journal content: %v", err)
	}

	// Unused asset in DB + on disk
	unusedPath := seedTestAsset(t, srv, "asset-unused", "world-starter", ".png", now)

	// Orphan file on disk without a DB row
	orphanPath := filepath.Join(tmpDir, "uploads", "world-starter", "orphan-disk-only.png")
	if err := os.WriteFile(orphanPath, []byte("orphan"), 0o644); err != nil {
		t.Fatalf("write orphan file: %v", err)
	}

	// Dead world folder on disk
	deadWorldDir := filepath.Join(tmpDir, "uploads", "world-deleted")
	if err := os.MkdirAll(deadWorldDir, 0o755); err != nil {
		t.Fatalf("mkdir dead world: %v", err)
	}
	if err := os.WriteFile(filepath.Join(deadWorldDir, "stale.png"), []byte("stale"), 0o644); err != nil {
		t.Fatalf("write stale file: %v", err)
	}

	res, err := srv.SanitizeUnusedAssets("boot", nil, 0)
	if err != nil {
		t.Fatalf("SanitizeUnusedAssets failed: %v", err)
	}
	if res.RemovedAssets != 1 {
		t.Fatalf("RemovedAssets = %d, want 1", res.RemovedAssets)
	}
	if res.RemovedFiles != 3 {
		t.Fatalf("RemovedFiles = %d, want 3 (unused asset + orphan file + dead world file)", res.RemovedFiles)
	}

	// Referenced assets & starter maps stay intact
	assertAssetRowExists(t, srv, "asset-starter-aethelgard", true)
	assertFileExists(t, filepath.Join(tmpDir, "uploads", "world-starter", "asset-starter-aethelgard.jpg"), true)
	assertAssetRowExists(t, srv, "asset-entry-inline", true)
	assertFileExists(t, entryInlinePath, true)
	assertAssetRowExists(t, srv, "asset-journal-inline", true)
	assertFileExists(t, journalInlinePath, true)

	// Unused asset, orphan file, and dead world dir are removed
	assertAssetRowExists(t, srv, "asset-unused", false)
	assertFileExists(t, unusedPath, false)
	assertFileExists(t, orphanPath, false)
	assertFileExists(t, deadWorldDir, false)
}

func TestSanitizeUnusedAssetsOnSaveDetachAndDelete(t *testing.T) {
	tmpDir := t.TempDir()
	conn, err := db.Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("db.Open failed: %v", err)
	}
	defer conn.Close()

	srv := NewServer(conn, config.Config{DataDir: tmpDir, AuthDisabled: true}, nil, nil)
	handler := srv.Routes()
	now := time.Now().UTC()

	// Seed assets:
	// 1. removedOnSave: only referenced in entry-archivist-lyra, then removed on PATCH
	removedOnSavePath := seedTestAsset(t, srv, "asset-removed-on-save", "world-starter", ".png", now)
	// 2. sharedAsset: referenced in BOTH entry-archivist-lyra and journal-session-1 (must survive entry edit)
	sharedPath := seedTestAsset(t, srv, "asset-shared", "world-starter", ".png", now)
	// 3. freshDraftAsset: unreferenced, uploaded 10 seconds ago (must survive save grace period)
	freshDraftPath := seedTestAsset(t, srv, "asset-fresh-draft", "world-starter", ".png", now.Add(-10*time.Second))
	// 4. staleAbandonedAsset: unreferenced, uploaded 2 hours ago (swept on save)
	staleAbandonedPath := seedTestAsset(t, srv, "asset-stale-abandoned", "world-starter", ".png", now.Add(-2*time.Hour))

	if _, err := conn.Exec(`UPDATE entries SET content_md = ? WHERE id = 'entry-archivist-lyra'`,
		"![A](/api/v1/assets/asset-removed-on-save)\n\n![B](/api/v1/assets/asset-shared)"); err != nil {
		t.Fatalf("update entry: %v", err)
	}
	if _, err := conn.Exec(`UPDATE journals SET content_md = ? WHERE id = 'journal-session-1'`,
		"Still references ![B](/api/v1/assets/asset-shared)"); err != nil {
		t.Fatalf("update journal: %v", err)
	}

	// PATCH entry removing both image links from entry-archivist-lyra
	patchBody, _ := json.Marshal(map[string]any{"content_md": "Plain text only now."})
	req := httptest.NewRequest(http.MethodPatch, "/api/v1/entries/entry-archivist-lyra", bytes.NewReader(patchBody))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH entry status=%d body=%s", rec.Code, rec.Body.String())
	}

	// asset-removed-on-save & asset-stale-abandoned should be deleted immediately
	assertAssetRowExists(t, srv, "asset-removed-on-save", false)
	assertFileExists(t, removedOnSavePath, false)
	assertAssetRowExists(t, srv, "asset-stale-abandoned", false)
	assertFileExists(t, staleAbandonedPath, false)

	// asset-shared (still in journal) & asset-fresh-draft (within grace window) must survive
	assertAssetRowExists(t, srv, "asset-shared", true)
	assertFileExists(t, sharedPath, true)
	assertAssetRowExists(t, srv, "asset-fresh-draft", true)
	assertFileExists(t, freshDraftPath, true)

	// Deleting journal-session-1 now frees asset-shared
	delJournalReq := httptest.NewRequest(http.MethodDelete, "/api/v1/journals/journal-session-1", nil)
	delJournalRec := httptest.NewRecorder()
	handler.ServeHTTP(delJournalRec, delJournalReq)
	if delJournalRec.Code != http.StatusOK {
		t.Fatalf("DELETE journal status=%d body=%s", delJournalRec.Code, delJournalRec.Body.String())
	}
	assertAssetRowExists(t, srv, "asset-shared", false)
	assertFileExists(t, sharedPath, false)

	// Detaching map from entry-highspire removes its unused map asset immediately
	highspireMapPath := filepath.Join(tmpDir, "uploads", "world-starter", "asset-starter-highspire.jpg")
	assertFileExists(t, highspireMapPath, true)

	detachReq := httptest.NewRequest(http.MethodDelete, "/api/v1/entries/entry-highspire/map", nil)
	detachRec := httptest.NewRecorder()
	handler.ServeHTTP(detachRec, detachReq)
	if detachRec.Code != http.StatusOK {
		t.Fatalf("DELETE map status=%d body=%s", detachRec.Code, detachRec.Body.String())
	}
	assertAssetRowExists(t, srv, "asset-starter-highspire", false)
	assertFileExists(t, highspireMapPath, false)
}
