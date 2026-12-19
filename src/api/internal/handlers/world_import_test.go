package handlers

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"worldbuilding-app/api/internal/config"
)

func TestExportAndImportWorldZipRoundTripAndDelete(t *testing.T) {
	tmpDir := t.TempDir()
	srv, cleanup := newTestSettingsServer(t, config.Config{
		DataDir:      tmpDir,
		AuthDisabled: true,
		MaxUploadMB:  50,
	})
	defer cleanup()

	// 1. Export the seeded starter world as a ZIP
	expReq := httptest.NewRequest(http.MethodGet, "/api/v1/worlds/world-starter/export.zip", nil)
	expReq.SetPathValue("id", "world-starter")
	expRec := httptest.NewRecorder()
	srv.exportWorldZip(expRec, expReq)
	if expRec.Code != http.StatusOK {
		t.Fatalf("exportWorldZip failed: %d", expRec.Code)
	}
	zipBytes := expRec.Body.Bytes()
	if len(zipBytes) < 100 {
		t.Fatalf("exported zip unexpectedly small: %d bytes", len(zipBytes))
	}

	// 2. Import that ZIP into a new world alongside the original
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	if err := mw.WriteField("name", "Aethelgard Restored"); err != nil {
		t.Fatalf("write name field: %v", err)
	}
	part, err := mw.CreateFormFile("file", "aethelgard-export.zip")
	if err != nil {
		t.Fatalf("create form file: %v", err)
	}
	if _, err := part.Write(zipBytes); err != nil {
		t.Fatalf("write zip bytes: %v", err)
	}
	_ = mw.Close()

	impReq := httptest.NewRequest(http.MethodPost, "/api/v1/worlds/import.zip", &body)
	impReq.Header.Set("Content-Type", mw.FormDataContentType())
	impRec := httptest.NewRecorder()
	srv.importWorldZip(impRec, impReq)
	if impRec.Code != http.StatusCreated {
		t.Fatalf("importWorldZip = %d: %s", impRec.Code, impRec.Body.String())
	}

	var res WorldImportResponse
	if err := json.Unmarshal(impRec.Body.Bytes(), &res); err != nil {
		t.Fatalf("unmarshal import response: %v", err)
	}
	if res.World.Name != "Aethelgard Restored" {
		t.Fatalf("expected imported world name 'Aethelgard Restored', got %q", res.World.Name)
	}
	if res.EntriesImported != 4 || res.JournalsImported != 1 || res.AssetsImported != 2 || res.PinsImported != 3 {
		t.Fatalf("unexpected import counts: %+v", res)
	}

	// Verify hierarchy & maps on imported world
	var impRootID, impCityID, impCityParent, impRootMap string
	if err := srv.DB.QueryRow(`SELECT id, COALESCE(map_asset_id, '') FROM entries WHERE world_id = ? AND title = 'Aethelgard'`, res.World.ID).
		Scan(&impRootID, &impRootMap); err != nil {
		t.Fatalf("query imported root entry: %v", err)
	}
	if impRootMap == "" || impRootID == "entry-aethelgard" {
		t.Fatalf("expected fresh root entry id and mapped asset, got id=%q map=%q", impRootID, impRootMap)
	}
	if err := srv.DB.QueryRow(`SELECT id, COALESCE(parent_id, '') FROM entries WHERE world_id = ? AND title = 'Highspire'`, res.World.ID).
		Scan(&impCityID, &impCityParent); err != nil {
		t.Fatalf("query imported city entry: %v", err)
	}
	if impCityParent != impRootID {
		t.Fatalf("expected Highspire parent_id=%q, got %q", impRootID, impCityParent)
	}

	// Verify wikilinks in imported root point to NEW Highspire ID, not old starter ID
	var impRootContent string
	if err := srv.DB.QueryRow(`SELECT content_md FROM entries WHERE id = ?`, impRootID).Scan(&impRootContent); err != nil {
		t.Fatalf("query imported root content: %v", err)
	}
	if !strings.Contains(impRootContent, "[[entry:"+impCityID+"|Highspire]]") {
		t.Fatalf("expected remapped wikilink to %s in content: %s", impCityID, impRootContent)
	}

	// Verify imported map pin targets NEW Highspire ID
	var pinTarget string
	if err := srv.DB.QueryRow(`SELECT COALESCE(target_entry_id, '') FROM map_pins WHERE world_id = ? AND map_entry_id = ? AND label = 'Highspire'`, res.World.ID, impRootID).
		Scan(&pinTarget); err != nil {
		t.Fatalf("query imported pin: %v", err)
	}
	if pinTarget != impCityID {
		t.Fatalf("expected pin target_entry_id=%q, got %q", impCityID, pinTarget)
	}

	// Verify uploaded asset files exist on disk for the imported world
	impUploadDir := filepath.Join(tmpDir, "uploads", res.World.ID)
	files, err := os.ReadDir(impUploadDir)
	if err != nil || len(files) != 2 {
		t.Fatalf("expected 2 asset files in %s, got %d (err=%v)", impUploadDir, len(files), err)
	}

	// 3. Test world deletion confirmation check
	badDelReq := httptest.NewRequest(http.MethodDelete, "/api/v1/worlds/"+res.World.ID+"?confirm=WrongName", nil)
	badDelReq.SetPathValue("id", res.World.ID)
	badDelRec := httptest.NewRecorder()
	srv.deleteWorld(badDelRec, badDelReq)
	if badDelRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on mismatched confirm name, got %d", badDelRec.Code)
	}

	// Exact confirmation deletes world, rows, and upload directory
	okDelReq := httptest.NewRequest(http.MethodDelete, "/api/v1/worlds/"+res.World.ID+"?confirm=Aethelgard+Restored", nil)
	okDelReq.SetPathValue("id", res.World.ID)
	okDelRec := httptest.NewRecorder()
	srv.deleteWorld(okDelRec, okDelReq)
	if okDelRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on confirmed deleteWorld, got %d: %s", okDelRec.Code, okDelRec.Body.String())
	}

	var remainingEntries int
	_ = srv.DB.QueryRow(`SELECT COUNT(1) FROM entries WHERE world_id = ?`, res.World.ID).Scan(&remainingEntries)
	if remainingEntries != 0 {
		t.Fatalf("expected 0 remaining entries for deleted world, got %d", remainingEntries)
	}
	if _, err := os.Stat(impUploadDir); !os.IsNotExist(err) {
		t.Fatalf("expected uploads dir %s to be deleted", impUploadDir)
	}
}
