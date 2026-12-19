package handlers

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"worldbuilding-app/api/internal/auth"
	"worldbuilding-app/api/internal/models"
	"worldbuilding-app/db"
)

type ProfileSettings struct {
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
	Bio         string `json:"bio"`
	AvatarColor string `json:"avatar_color"`
}

type AppearanceSettings struct {
	ThemeMode     string `json:"theme_mode"`    // "light" | "dark"
	ThemePreset   string `json:"theme_preset"`  // "default" | "sepia" | "forest" | "midnight" | "custom"
	CustomAccent  string `json:"custom_accent"` // hex color e.g. "#3b5bdb"
	CustomBg      string `json:"custom_bg"`
	CustomSurface string `json:"custom_surface"`
	CustomText    string `json:"custom_text"`
	FontSans      string `json:"font_sans"`  // "inter" | "system" | "humanist" | "mono"
	FontSerif     string `json:"font_serif"` // "newsreader" | "garamond" | "palatino" | "sans"
	FontScale     string `json:"font_scale"` // "compact" | "normal" | "comfortable"
}

type AppSettingsResponse struct {
	Profile    ProfileSettings    `json:"profile"`
	Appearance AppearanceSettings `json:"appearance"`
	Security   auth.SecurityInfo  `json:"security"`
}

type BackupSnapshot struct {
	Name       string `json:"name"`
	Kind       string `json:"kind"` // "manual" | "pre-migration" | "other"
	SizeBytes  int64  `json:"size_bytes"`
	ModifiedAt string `json:"modified_at"`
}

type BackupListResponse struct {
	DatabaseSizeBytes int64            `json:"database_size_bytes"`
	Backups           []BackupSnapshot `json:"backups"`
}

var (
	validHexColorRe   = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	validBackupFileRe = regexp.MustCompile(`^[a-zA-Z0-9._-]+\.db$`)
)

func (s *Server) loadAppSettingsMap() map[string]string {
	out := make(map[string]string)
	rows, err := s.DB.Query(`SELECT key, value FROM app_settings`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err == nil {
			out[k] = v
		}
	}
	return out
}

func (s *Server) upsertAppSetting(key, value string) error {
	_, err := s.DB.Exec(`
		INSERT INTO app_settings (key, value, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
	`, key, value, models.NowISO())
	return err
}

func (s *Server) buildSettingsResponse() AppSettingsResponse {
	raw := s.loadAppSettingsMap()
	getOr := func(k, fallback string) string {
		if v, ok := raw[k]; ok && strings.TrimSpace(v) != "" {
			return v
		}
		return fallback
	}

	var sec auth.SecurityInfo
	if s.Auth != nil {
		sec = s.Auth.SecurityInfo()
	}

	return AppSettingsResponse{
		Profile: ProfileSettings{
			DisplayName: getOr("profile.display_name", "Worldbuilder"),
			Role:        getOr("profile.role", "Game Master"),
			Bio:         raw["profile.bio"],
			AvatarColor: getOr("profile.avatar_color", "#3b5bdb"),
		},
		Appearance: AppearanceSettings{
			ThemeMode:     sanitizeEnum(raw["appearance.theme_mode"], "light", "light", "dark"),
			ThemePreset:   sanitizeEnum(raw["appearance.theme_preset"], "default", "default", "sepia", "forest", "midnight", "custom"),
			CustomAccent:  sanitizeHex(raw["appearance.custom_accent"], "#3b5bdb"),
			CustomBg:      sanitizeOptionalHex(raw["appearance.custom_bg"]),
			CustomSurface: sanitizeOptionalHex(raw["appearance.custom_surface"]),
			CustomText:    sanitizeOptionalHex(raw["appearance.custom_text"]),
			FontSans:      sanitizeEnum(raw["appearance.font_sans"], "inter", "inter", "system", "humanist", "mono"),
			FontSerif:     sanitizeEnum(raw["appearance.font_serif"], "newsreader", "newsreader", "garamond", "palatino", "sans"),
			FontScale:     sanitizeEnum(raw["appearance.font_scale"], "normal", "compact", "normal", "comfortable"),
		},
		Security: sec,
	}
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.buildSettingsResponse())
}

func (s *Server) updateSettings(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Profile *struct {
			DisplayName *string `json:"display_name"`
			Role        *string `json:"role"`
			Bio         *string `json:"bio"`
			AvatarColor *string `json:"avatar_color"`
		} `json:"profile"`
		Appearance *struct {
			ThemeMode     *string `json:"theme_mode"`
			ThemePreset   *string `json:"theme_preset"`
			CustomAccent  *string `json:"custom_accent"`
			CustomBg      *string `json:"custom_bg"`
			CustomSurface *string `json:"custom_surface"`
			CustomText    *string `json:"custom_text"`
			FontSans      *string `json:"font_sans"`
			FontSerif     *string `json:"font_serif"`
			FontScale     *string `json:"font_scale"`
		} `json:"appearance"`
		Security *struct {
			SessionTTLDays *int `json:"session_ttl_days"`
		} `json:"security"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}

	save := func(key, value string) bool {
		if err := s.upsertAppSetting(key, value); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return false
		}
		return true
	}

	if body.Profile != nil {
		if body.Profile.DisplayName != nil {
			name := strings.TrimSpace(*body.Profile.DisplayName)
			if len(name) > 80 {
				name = name[:80]
			}
			if name == "" {
				name = "Worldbuilder"
			}
			if !save("profile.display_name", name) {
				return
			}
		}
		if body.Profile.Role != nil {
			role := strings.TrimSpace(*body.Profile.Role)
			if len(role) > 80 {
				role = role[:80]
			}
			if !save("profile.role", role) {
				return
			}
		}
		if body.Profile.Bio != nil {
			bio := strings.TrimSpace(*body.Profile.Bio)
			if len(bio) > 500 {
				bio = bio[:500]
			}
			if !save("profile.bio", bio) {
				return
			}
		}
		if body.Profile.AvatarColor != nil {
			if !save("profile.avatar_color", sanitizeHex(*body.Profile.AvatarColor, "#3b5bdb")) {
				return
			}
		}
	}

	if body.Appearance != nil {
		if body.Appearance.ThemeMode != nil {
			if !save("appearance.theme_mode", sanitizeEnum(*body.Appearance.ThemeMode, "light", "light", "dark")) {
				return
			}
		}
		if body.Appearance.ThemePreset != nil {
			if !save("appearance.theme_preset", sanitizeEnum(*body.Appearance.ThemePreset, "default", "default", "sepia", "forest", "midnight", "custom")) {
				return
			}
		}
		if body.Appearance.CustomAccent != nil {
			if !save("appearance.custom_accent", sanitizeHex(*body.Appearance.CustomAccent, "#3b5bdb")) {
				return
			}
		}
		if body.Appearance.CustomBg != nil {
			if !save("appearance.custom_bg", sanitizeOptionalHex(*body.Appearance.CustomBg)) {
				return
			}
		}
		if body.Appearance.CustomSurface != nil {
			if !save("appearance.custom_surface", sanitizeOptionalHex(*body.Appearance.CustomSurface)) {
				return
			}
		}
		if body.Appearance.CustomText != nil {
			if !save("appearance.custom_text", sanitizeOptionalHex(*body.Appearance.CustomText)) {
				return
			}
		}
		if body.Appearance.FontSans != nil {
			if !save("appearance.font_sans", sanitizeEnum(*body.Appearance.FontSans, "inter", "inter", "system", "humanist", "mono")) {
				return
			}
		}
		if body.Appearance.FontSerif != nil {
			if !save("appearance.font_serif", sanitizeEnum(*body.Appearance.FontSerif, "newsreader", "newsreader", "garamond", "palatino", "sans")) {
				return
			}
		}
		if body.Appearance.FontScale != nil {
			if !save("appearance.font_scale", sanitizeEnum(*body.Appearance.FontScale, "normal", "compact", "normal", "comfortable")) {
				return
			}
		}
	}

	if body.Security != nil && body.Security.SessionTTLDays != nil && s.Auth != nil {
		if err := s.Auth.SetSessionTTLDays(*body.Security.SessionTTLDays); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}

	s.audit("settings.update", "Updated application settings")
	writeJSON(w, http.StatusOK, s.buildSettingsResponse())
}

func (s *Server) updatePassword(w http.ResponseWriter, r *http.Request) {
	if s.Auth == nil {
		writeError(w, http.StatusInternalServerError, "auth manager unavailable")
		return
	}
	var body struct {
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if err := s.Auth.UpdatePassword(body.CurrentPassword, body.NewPassword); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"security": s.Auth.SecurityInfo(),
	})
}

func (s *Server) revokeAllSessions(w http.ResponseWriter, r *http.Request) {
	if s.Auth == nil {
		writeError(w, http.StatusInternalServerError, "auth manager unavailable")
		return
	}
	var body struct {
		KeepCurrent *bool `json:"keep_current"`
	}
	_ = decodeJSON(r, &body)
	keepCurrent := true
	if body.KeepCurrent != nil {
		keepCurrent = *body.KeepCurrent
	}
	if err := s.Auth.RevokeAllSessions(w, keepCurrent); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{
		"ok":           true,
		"keep_current": keepCurrent,
	})
}

func (s *Server) listBackups(w http.ResponseWriter, r *http.Request) {
	var dbSize int64
	if info, err := os.Stat(filepath.Join(s.Cfg.DataDir, "worldbuilder.db")); err == nil && !info.IsDir() {
		dbSize = info.Size()
	}

	backupDir := filepath.Join(s.Cfg.DataDir, "backups")
	dirEntries, err := os.ReadDir(backupDir)
	backups := make([]BackupSnapshot, 0)
	if err == nil {
		for _, entry := range dirEntries {
			if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".db") {
				continue
			}
			info, err := entry.Info()
			if err != nil {
				continue
			}
			backups = append(backups, backupSnapshotFromInfo(entry.Name(), info))
		}
	}
	sort.Slice(backups, func(i, j int) bool {
		return backups[i].ModifiedAt > backups[j].ModifiedAt
	})

	writeJSON(w, http.StatusOK, BackupListResponse{
		DatabaseSizeBytes: dbSize,
		Backups:           backups,
	})
}

func (s *Server) createBackupSnapshot(w http.ResponseWriter, r *http.Request) {
	dest, err := db.CreateSnapshot(s.DB, s.Cfg.DataDir, "manual")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	info, err := os.Stat(dest)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	snap := backupSnapshotFromInfo(filepath.Base(dest), info)
	s.audit("backup.snapshot", "Created manual database snapshot", "file", snap.Name, "bytes", snap.SizeBytes)
	writeJSON(w, http.StatusCreated, snap)
}

func (s *Server) downloadBackupSnapshot(w http.ResponseWriter, r *http.Request) {
	name, fullPath, ok := s.resolveSafeBackupPath(r.PathValue("name"))
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid backup filename")
		return
	}
	f, err := os.Open(fullPath)
	if err != nil {
		writeError(w, http.StatusNotFound, "backup not found")
		return
	}
	defer f.Close()

	s.audit("backup.download", "Downloaded database snapshot", "file", name)
	w.Header().Set("Content-Type", "application/x-sqlite3")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	_, _ = io.Copy(w, f)
}

func (s *Server) deleteBackupSnapshot(w http.ResponseWriter, r *http.Request) {
	name, fullPath, ok := s.resolveSafeBackupPath(r.PathValue("name"))
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid backup filename")
		return
	}
	if err := os.Remove(fullPath); err != nil {
		if os.IsNotExist(err) {
			writeError(w, http.StatusNotFound, "backup not found")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit("backup.delete", "Deleted database snapshot", "file", name)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) resolveSafeBackupPath(raw string) (string, string, bool) {
	name := strings.TrimSpace(raw)
	if name == "" || name != filepath.Base(name) || !validBackupFileRe.MatchString(name) {
		return "", "", false
	}
	return name, filepath.Join(s.Cfg.DataDir, "backups", name), true
}

func backupSnapshotFromInfo(name string, info os.FileInfo) BackupSnapshot {
	kind := "other"
	switch {
	case strings.HasPrefix(name, "manual-"):
		kind = "manual"
	case strings.HasPrefix(name, "pre-migration-"):
		kind = "pre-migration"
	}
	return BackupSnapshot{
		Name:       name,
		Kind:       kind,
		SizeBytes:  info.Size(),
		ModifiedAt: info.ModTime().UTC().Format(time.RFC3339),
	}
}

func sanitizeEnum(v, fallback string, allowed ...string) string {
	norm := strings.ToLower(strings.TrimSpace(v))
	for _, a := range allowed {
		if norm == a {
			return a
		}
	}
	return fallback
}

func sanitizeHex(v, fallback string) string {
	s := strings.TrimSpace(v)
	if validHexColorRe.MatchString(s) {
		return strings.ToLower(s)
	}
	return fallback
}

func sanitizeOptionalHex(v string) string {
	s := strings.TrimSpace(v)
	if s == "" {
		return ""
	}
	if validHexColorRe.MatchString(s) {
		return strings.ToLower(s)
	}
	return ""
}
