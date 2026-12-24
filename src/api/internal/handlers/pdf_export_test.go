package handlers

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"worldbuilding-app/api/internal/config"
	"worldbuilding-app/db"
)

func TestParseHexColor(t *testing.T) {
	r, g, b := parseHexColor("#ef4444")
	if r != 239 || g != 68 || b != 68 {
		t.Fatalf("parseHexColor(#ef4444) = (%d,%d,%d), want (239,68,68)", r, g, b)
	}
	r, g, b = parseHexColor("#0f8")
	if r != 0 || g != 255 || b != 136 {
		t.Fatalf("parseHexColor(#0f8) = (%d,%d,%d), want (0,255,136)", r, g, b)
	}
	r, g, b = parseHexColor("invalid")
	if r != 59 || g != 130 || b != 246 {
		t.Fatalf("parseHexColor(invalid) = (%d,%d,%d), want fallback (59,130,246)", r, g, b)
	}
}

func TestExportEntryPDFRendersClickableMapPins(t *testing.T) {
	tmpDir := t.TempDir()
	conn, err := db.Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("db.Open failed: %v", err)
	}
	defer conn.Close()

	// Create a valid PNG map asset on disk
	img := image.NewRGBA(image.Rect(0, 0, 400, 200))
	for y := 0; y < 200; y++ {
		for x := 0; x < 400; x++ {
			img.Set(x, y, color.RGBA{R: 220, G: 215, B: 200, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}

	assetID := "asset-test-map"
	filename := assetID + ".png"
	uploadDir := filepath.Join(tmpDir, "uploads", "world-starter")
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		t.Fatalf("mkdir uploads: %v", err)
	}
	if err := os.WriteFile(filepath.Join(uploadDir, filename), pngBuf.Bytes(), 0o644); err != nil {
		t.Fatalf("write png: %v", err)
	}

	if _, err := conn.Exec(`
		INSERT INTO assets (id, world_id, filename, mime_type, width, height, size_bytes, created_at)
		VALUES (?, 'world-starter', ?, 'image/png', 400, 200, ?, '2026-01-01T00:00:00Z')
	`, assetID, filename, pngBuf.Len()); err != nil {
		t.Fatalf("insert asset: %v", err)
	}
	if _, err := conn.Exec(`UPDATE entries SET map_asset_id = ? WHERE id = 'entry-aethelgard'`, assetID); err != nil {
		t.Fatalf("attach map: %v", err)
	}

	// Create a dedicated target entry that is ONLY linked via a map pin (not via markdown links)
	pinTargetID := "entry-pin-only-target"
	if _, err := conn.Exec(`
		INSERT INTO entries (id, world_id, parent_id, sort_order, title, kind, content_md, properties, visibility, created_at, updated_at)
		VALUES (?, 'world-starter', NULL, 99, 'Hidden Lighthouse', 'location', 'A lonely beacon.', '{}', 'private', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
	`, pinTargetID); err != nil {
		t.Fatalf("insert pin target entry: %v", err)
	}

	// Place one linked pin and one unlinked pin on the map
	if _, err := conn.Exec(`
		INSERT INTO map_pins (id, world_id, map_entry_id, target_entry_id, label, x, y, category, color, icon, visibility, created_at)
		VALUES
			('pin-1', 'world-starter', 'entry-aethelgard', ?, 'Hidden Lighthouse', 0.25, 0.50, 'landmark', '#ef4444', 'pin', 'private', '2026-01-01T00:00:00Z'),
			('pin-2', 'world-starter', 'entry-aethelgard', NULL, 'Uncharted Reef', 0.75, 0.30, 'danger', '#10b981', 'pin', 'private', '2026-01-01T00:00:00Z')
	`, pinTargetID); err != nil {
		t.Fatalf("insert map pins: %v", err)
	}

	srv := &Server{
		DB: conn,
		Cfg: config.Config{
			DataDir:      tmpDir,
			AuthDisabled: true,
			MaxUploadMB:  20,
		},
	}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/entries/entry-aethelgard/export.pdf?origin=https://atlas.example.test", nil)
	req.SetPathValue("id", "entry-aethelgard")
	rec := httptest.NewRecorder()
	srv.exportEntryPDF(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", rec.Code, rec.Body.String())
	}
	pdfBytes := rec.Body.Bytes()
	if !bytes.HasPrefix(pdfBytes, []byte("%PDF-")) {
		t.Fatalf("response is not a PDF")
	}

	expectedURI := "https://atlas.example.test/?world=world-starter&entry=" + pinTargetID
	count := strings.Count(string(pdfBytes), expectedURI)
	// Should appear at least twice: once for the clickable dot on the map image, and once in the Map Pins index below.
	if count < 2 {
		t.Fatalf("expected at least 2 link annotations to %q (map dot + pin list), found %d", expectedURI, count)
	}
}

func TestExportWorldPDFInternalLinksNoSiteRefsExceptRoot(t *testing.T) {
	tmpDir := t.TempDir()
	conn, err := db.Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("db.Open failed: %v", err)
	}
	defer conn.Close()

	// Create a PNG map asset and attach to root entry with a pin linking to another entry.
	img := image.NewRGBA(image.Rect(0, 0, 200, 120))
	for y := 0; y < 120; y++ {
		for x := 0; x < 200; x++ {
			img.Set(x, y, color.RGBA{R: 205, G: 200, B: 185, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	assetID := "asset-world-pdf-map"
	filename := assetID + ".png"
	uploadDir := filepath.Join(tmpDir, "uploads", "world-starter")
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		t.Fatalf("mkdir uploads: %v", err)
	}
	if err := os.WriteFile(filepath.Join(uploadDir, filename), pngBuf.Bytes(), 0o644); err != nil {
		t.Fatalf("write png: %v", err)
	}
	if _, err := conn.Exec(`
		INSERT INTO assets (id, world_id, filename, mime_type, width, height, size_bytes, created_at)
		VALUES (?, 'world-starter', ?, 'image/png', 200, 120, ?, '2026-01-01T00:00:00Z')
	`, assetID, filename, pngBuf.Len()); err != nil {
		t.Fatalf("insert asset: %v", err)
	}
	if _, err := conn.Exec(`UPDATE entries SET map_asset_id = ? WHERE id = 'entry-aethelgard'`, assetID); err != nil {
		t.Fatalf("attach map: %v", err)
	}

	// Ensure at least one journal exists with an inline wikilink.
	if _, err := conn.Exec(`
		INSERT INTO journals (id, world_id, session_num, title, real_date, in_world_date, content_md, visibility, created_at, updated_at)
		VALUES ('journal-pdf-test', 'world-starter', 99, 'The Final Reckoning', '2026-02-15', '1st of Ash', 'Visited [[entry:entry-highspire|Highspire]] at dusk.', 'private', '2026-02-15T00:00:00Z', '2026-02-15T00:00:00Z')
	`); err != nil {
		t.Fatalf("insert journal: %v", err)
	}

	srv := &Server{
		DB: conn,
		Cfg: config.Config{
			DataDir:      tmpDir,
			AuthDisabled: true,
			MaxUploadMB:  20,
		},
	}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/worlds/world-starter/export.pdf?origin=https://atlas.example.test", nil)
	req.SetPathValue("id", "world-starter")
	rec := httptest.NewRecorder()
	srv.exportWorldPDF(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", rec.Code, rec.Body.String())
	}
	pdfBytes := rec.Body.Bytes()
	if !bytes.HasPrefix(pdfBytes, []byte("%PDF-")) {
		t.Fatalf("response is not a PDF")
	}
	pdfStr := string(pdfBytes)

	// 1. Root world URL must appear (on the cover page) as the ONLY external URI reference to the site.
	expectedRootURI := "https://atlas.example.test/?world=world-starter"
	if !strings.Contains(pdfStr, "/URI ("+expectedRootURI+")") {
		t.Fatalf("expected cover page URI annotation to world root %q", expectedRootURI)
	}
	// No entry or journal external URLs should appear anywhere in the whole-world PDF.
	if strings.Contains(pdfStr, "&entry=") {
		t.Fatalf("unexpected external &entry= link found in whole-world PDF")
	}
	if strings.Contains(pdfStr, "&journal=") {
		t.Fatalf("unexpected external &journal= link found in whole-world PDF")
	}
	// Exactly one /URI annotation in total (the root of the world).
	if uriCount := strings.Count(pdfStr, "/URI ("); uriCount != 1 {
		t.Fatalf("expected exactly 1 /URI annotation (world root), found %d", uriCount)
	}

	// 2. Internal document links (/Dest [... /XYZ ...]) must exist for TOC, wikilinks, and map pins.
	if !strings.Contains(pdfStr, "/Dest [") {
		t.Fatalf("expected internal /Dest link annotations in whole-world PDF")
	}

	// 3. Bookmarks/outlines should include Table of Contents and Session Journals.
	if !strings.Contains(pdfStr, "(Table of Contents)") {
		t.Fatalf("expected Table of Contents bookmark in whole-world PDF")
	}
	if !strings.Contains(pdfStr, "(Session Journals)") {
		t.Fatalf("expected Session Journals bookmark in whole-world PDF")
	}

	// 4. Related Entries & References must NOT appear in whole-world PDF.
	if strings.Contains(pdfStr, "Related Entries & References") {
		t.Fatalf("unexpected Related Entries & References section in whole-world PDF")
	}
}

func TestExportWorldPDFNotFoundAndEmptyWorld(t *testing.T) {
	tmpDir := t.TempDir()
	conn, err := db.Open(tmpDir, nil)
	if err != nil {
		t.Fatalf("db.Open failed: %v", err)
	}
	defer conn.Close()

	if _, err := conn.Exec(`
		INSERT INTO worlds (id, name, slug, description, created_at, updated_at)
		VALUES ('world-empty', 'Empty Expanse', 'empty-expanse', 'Nothing here yet.', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
	`); err != nil {
		t.Fatalf("insert empty world: %v", err)
	}

	srv := &Server{
		DB: conn,
		Cfg: config.Config{
			DataDir:      tmpDir,
			AuthDisabled: true,
			MaxUploadMB:  20,
		},
	}

	// 404 for unknown world
	req404 := httptest.NewRequest(http.MethodGet, "/api/v1/worlds/nonexistent/export.pdf", nil)
	req404.SetPathValue("id", "nonexistent")
	rec404 := httptest.NewRecorder()
	srv.exportWorldPDF(rec404, req404)
	if rec404.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing world, got %d", rec404.Code)
	}

	// 200 valid PDF for empty world
	reqEmpty := httptest.NewRequest(http.MethodGet, "/api/v1/worlds/world-empty/export.pdf?origin=https://atlas.example.test", nil)
	reqEmpty.SetPathValue("id", "world-empty")
	recEmpty := httptest.NewRecorder()
	srv.exportWorldPDF(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusOK {
		t.Fatalf("expected 200 for empty world, got %d: %s", recEmpty.Code, recEmpty.Body.String())
	}
	if !bytes.HasPrefix(recEmpty.Body.Bytes(), []byte("%PDF-")) {
		t.Fatalf("empty world response is not a PDF")
	}
}
