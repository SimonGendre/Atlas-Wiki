package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"worldbuilding-app/api/internal/config"
	"worldbuilding-app/api/internal/models"
)

func TestSearchWorldByProperties(t *testing.T) {
	tmpDir := t.TempDir()
	srv, cleanup := newTestSettingsServer(t, config.Config{
		DataDir:      tmpDir,
		AuthDisabled: true,
	})
	defer cleanup()

	runQuery := func(q string) []models.SearchResult {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/worlds/world-starter/search?q="+url.QueryEscape(q), nil)
		req.SetPathValue("id", "world-starter")
		rec := httptest.NewRecorder()
		srv.searchWorld(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("search(%q) = %d: %s", q, rec.Code, rec.Body.String())
		}
		var out []models.SearchResult
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("unmarshal search(%q): %v", q, err)
		}
		return out
	}

	// Structured key:value
	res := runQuery("region:continent")
	if len(res) != 1 || res[0].DocID != "entry-aethelgard" {
		t.Fatalf("search(region:continent) = %+v, want entry-aethelgard", res)
	}

	// Quoted multi-word property value
	res = runQuery(`faction:"Salt Archive"`)
	if len(res) != 1 || res[0].DocID != "entry-archivist-lyra" {
		t.Fatalf("search(faction:'Salt Archive') = %+v, want entry-archivist-lyra", res)
	}

	// Property existence check (key:)
	res = runQuery("status:")
	if len(res) != 1 || res[0].DocID != "entry-sunken-lantern" {
		t.Fatalf("search(status:) = %+v, want entry-sunken-lantern", res)
	}

	// Combined property filter + full-text token
	res = runQuery("status:active beacon")
	if len(res) != 1 || res[0].DocID != "entry-sunken-lantern" {
		t.Fatalf("search(status:active beacon) = %+v, want entry-sunken-lantern", res)
	}

	// Combined property filter + non-matching full-text token -> empty
	res = runQuery("status:active highspire")
	if len(res) != 0 {
		t.Fatalf("search(status:active highspire) = %+v, want empty", res)
	}

	// Free-text property value match (Cartographer is only in Lyra's role property, not body)
	res = runQuery("Cartographer")
	foundLyra := false
	for _, item := range res {
		if item.DocID == "entry-archivist-lyra" {
			foundLyra = true
		}
	}
	if !foundLyra {
		t.Fatalf("expected free-text search('Cartographer') to match entry-archivist-lyra via properties, got %+v", res)
	}
}
