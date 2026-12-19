package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"worldbuilding-app/api/internal/auth"
	"worldbuilding-app/api/internal/config"
	"worldbuilding-app/db"
)

func newTestSettingsServer(t *testing.T, cfg config.Config) (*Server, func()) {
	t.Helper()
	conn, err := db.Open(cfg.DataDir, nil)
	if err != nil {
		t.Fatalf("db.Open failed: %v", err)
	}
	srv := &Server{
		DB:   conn,
		Cfg:  cfg,
		Auth: auth.NewManager(conn, cfg, nil),
	}
	return srv, func() { _ = conn.Close() }
}

func TestSettingsGetAndUpdatePersistence(t *testing.T) {
	tmpDir := t.TempDir()
	srv, cleanup := newTestSettingsServer(t, config.Config{
		DataDir:       tmpDir,
		AuthDisabled:  false,
		AdminPassword: "initial-password",
		SessionSecret: "test-secret-key",
	})
	defer cleanup()

	// Defaults
	rec := httptest.NewRecorder()
	srv.getSettings(rec, httptest.NewRequest(http.MethodGet, "/api/v1/settings", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /settings = %d, want 200", rec.Code)
	}
	var initial AppSettingsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &initial); err != nil {
		t.Fatalf("unmarshal initial settings: %v", err)
	}
	if initial.Profile.DisplayName != "Worldbuilder" || initial.Appearance.ThemeMode != "light" || initial.Security.SessionTTLDays != 7 {
		t.Fatalf("unexpected default settings: %+v", initial)
	}

	// Patch profile, appearance (including invalid value to verify sanitization), and session TTL
	patchPayload := `{
		"profile": {"display_name": "Simon", "role": "Cartographer", "bio": "Running Aethelgard", "avatar_color": "#2b7a57"},
		"appearance": {"theme_mode": "dark", "theme_preset": "sepia", "custom_accent": "#9a5b25", "font_sans": "humanist", "font_serif": "garamond", "font_scale": "comfortable", "custom_bg": "not-a-color"},
		"security": {"session_ttl_days": 30}
	}`
	req := httptest.NewRequest(http.MethodPatch, "/api/v1/settings", bytes.NewBufferString(patchPayload))
	rec = httptest.NewRecorder()
	srv.updateSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH /settings = %d: %s", rec.Code, rec.Body.String())
	}

	var updated AppSettingsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &updated); err != nil {
		t.Fatalf("unmarshal updated settings: %v", err)
	}
	if updated.Profile.DisplayName != "Simon" || updated.Profile.Role != "Cartographer" || updated.Profile.AvatarColor != "#2b7a57" {
		t.Fatalf("unexpected profile: %+v", updated.Profile)
	}
	if updated.Appearance.ThemeMode != "dark" || updated.Appearance.ThemePreset != "sepia" || updated.Appearance.FontSerif != "garamond" || updated.Appearance.CustomBg != "" {
		t.Fatalf("unexpected appearance: %+v", updated.Appearance)
	}
	if updated.Security.SessionTTLDays != 30 {
		t.Fatalf("expected session_ttl_days 30, got %d", updated.Security.SessionTTLDays)
	}
}

func TestSecurityPasswordUpdateAndSessionRevocation(t *testing.T) {
	tmpDir := t.TempDir()
	srv, cleanup := newTestSettingsServer(t, config.Config{
		DataDir:       tmpDir,
		AuthDisabled:  false,
		AdminPassword: "old-password",
		SessionSecret: "test-secret-key",
	})
	defer cleanup()

	// Login with old password to get initial cookie
	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"password":"old-password"}`))
	loginRec := httptest.NewRecorder()
	srv.Auth.HandleLogin(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("initial login failed: %d", loginRec.Code)
	}
	oldCookies := loginRec.Result().Cookies()
	if len(oldCookies) == 0 {
		t.Fatalf("expected session cookie")
	}

	// Wrong current password should fail
	badReq := httptest.NewRequest(http.MethodPost, "/api/v1/settings/password", bytes.NewBufferString(`{"current_password":"wrong","new_password":"new-password"}`))
	badRec := httptest.NewRecorder()
	srv.updatePassword(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for wrong current password, got %d", badRec.Code)
	}

	// Valid password change
	okReq := httptest.NewRequest(http.MethodPost, "/api/v1/settings/password", bytes.NewBufferString(`{"current_password":"old-password","new_password":"new-password-123"}`))
	okRec := httptest.NewRecorder()
	srv.updatePassword(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on password change, got %d: %s", okRec.Code, okRec.Body.String())
	}
	if srv.Auth.VerifyPassword("old-password") {
		t.Fatalf("old password should no longer verify")
	}
	if !srv.Auth.VerifyPassword("new-password-123") {
		t.Fatalf("new password should verify")
	}
	if srv.Auth.SecurityInfo().PasswordSource != "database" {
		t.Fatalf("expected password_source=database, got %s", srv.Auth.SecurityInfo().PasswordSource)
	}

	// Revoke all other sessions (keep_current=true)
	revReq := httptest.NewRequest(http.MethodPost, "/api/v1/settings/revoke-sessions", bytes.NewBufferString(`{"keep_current":true}`))
	revRec := httptest.NewRecorder()
	srv.revokeAllSessions(revRec, revReq)
	if revRec.Code != http.StatusOK {
		t.Fatalf("revoke sessions failed: %d", revRec.Code)
	}

	// Old cookie must now be rejected
	checkOld := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	checkOld.AddCookie(oldCookies[0])
	if srv.Auth.IsAuthenticated(checkOld) {
		t.Fatalf("old cookie should be rejected after session revocation")
	}

	// Newly re-issued cookie must be valid
	newCookies := revRec.Result().Cookies()
	if len(newCookies) == 0 {
		t.Fatalf("expected re-issued session cookie when keep_current=true")
	}
	checkNew := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	checkNew.AddCookie(newCookies[0])
	if !srv.Auth.IsAuthenticated(checkNew) {
		t.Fatalf("re-issued cookie should be valid")
	}
}

func TestBackupSnapshotLifecycleAndPathSafety(t *testing.T) {
	tmpDir := t.TempDir()
	srv, cleanup := newTestSettingsServer(t, config.Config{
		DataDir:      tmpDir,
		AuthDisabled: true,
	})
	defer cleanup()

	// Create manual snapshot
	createRec := httptest.NewRecorder()
	srv.createBackupSnapshot(createRec, httptest.NewRequest(http.MethodPost, "/api/v1/backups/snapshot", nil))
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /backups/snapshot = %d: %s", createRec.Code, createRec.Body.String())
	}
	var created BackupSnapshot
	if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil {
		t.Fatalf("unmarshal snapshot: %v", err)
	}
	if created.Kind != "manual" || created.SizeBytes <= 0 {
		t.Fatalf("unexpected created snapshot: %+v", created)
	}

	// List backups
	listRec := httptest.NewRecorder()
	srv.listBackups(listRec, httptest.NewRequest(http.MethodGet, "/api/v1/backups", nil))
	if listRec.Code != http.StatusOK {
		t.Fatalf("GET /backups = %d", listRec.Code)
	}
	var listRes BackupListResponse
	if err := json.Unmarshal(listRec.Body.Bytes(), &listRes); err != nil {
		t.Fatalf("unmarshal list backups: %v", err)
	}
	if len(listRes.Backups) != 1 || listRes.Backups[0].Name != created.Name {
		t.Fatalf("expected 1 backup %q, got %+v", created.Name, listRes.Backups)
	}

	// Download snapshot
	dlReq := httptest.NewRequest(http.MethodGet, "/api/v1/backups/"+created.Name+"/download", nil)
	dlReq.SetPathValue("name", created.Name)
	dlRec := httptest.NewRecorder()
	srv.downloadBackupSnapshot(dlRec, dlReq)
	if dlRec.Code != http.StatusOK || !bytes.HasPrefix(dlRec.Body.Bytes(), []byte("SQLite format 3")) {
		t.Fatalf("download failed or not sqlite: code=%d len=%d", dlRec.Code, dlRec.Body.Len())
	}

	// Path traversal must be rejected
	badReq := httptest.NewRequest(http.MethodGet, "/api/v1/backups/bad/download", nil)
	badReq.SetPathValue("name", "../worldbuilder.db")
	badRec := httptest.NewRecorder()
	srv.downloadBackupSnapshot(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for path traversal, got %d", badRec.Code)
	}

	// Delete snapshot
	delReq := httptest.NewRequest(http.MethodDelete, "/api/v1/backups/"+created.Name, nil)
	delReq.SetPathValue("name", created.Name)
	delRec := httptest.NewRecorder()
	srv.deleteBackupSnapshot(delRec, delReq)
	if delRec.Code != http.StatusOK {
		t.Fatalf("DELETE backup failed: %d", delRec.Code)
	}
}
