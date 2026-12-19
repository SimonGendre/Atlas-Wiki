package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"

	"worldbuilding-app/api/internal/config"
	"worldbuilding-app/api/internal/logger"
)

const (
	sessionCookieName     = "atlas_session"
	defaultSessionTTLDays = 7
	keyPasswordHash       = "security.password_hash"
	keySessionTTLDays     = "security.session_ttl_days"
	keySessionEpoch       = "security.session_epoch"
)

type SecurityInfo struct {
	AuthDisabled   bool   `json:"auth_disabled"`
	PasswordSource string `json:"password_source"` // "database" | "env" | "none"
	SessionTTLDays int    `json:"session_ttl_days"`
}

type Manager struct {
	db  *sql.DB
	cfg config.Config
	log *logger.Logger

	mu                   sync.RWMutex
	passwordHashOverride string
	sessionTTLDays       int
	sessionEpoch         string
}

func NewManager(db *sql.DB, cfg config.Config, log *logger.Logger) *Manager {
	m := &Manager{
		db:             db,
		cfg:            cfg,
		log:            log,
		sessionTTLDays: defaultSessionTTLDays,
	}
	m.loadOverrides()
	return m
}

func (m *Manager) loadOverrides() {
	if m.db == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	var val string
	if err := m.db.QueryRow(`SELECT value FROM app_settings WHERE key = ?`, keyPasswordHash).Scan(&val); err == nil {
		m.passwordHashOverride = strings.TrimSpace(val)
	}
	if err := m.db.QueryRow(`SELECT value FROM app_settings WHERE key = ?`, keySessionTTLDays).Scan(&val); err == nil {
		if days, err := strconv.Atoi(strings.TrimSpace(val)); err == nil && days >= 1 && days <= 90 {
			m.sessionTTLDays = days
		}
	}
	if err := m.db.QueryRow(`SELECT value FROM app_settings WHERE key = ?`, keySessionEpoch).Scan(&val); err == nil {
		m.sessionEpoch = strings.TrimSpace(val)
	}
}

func (m *Manager) saveSetting(key, value string) error {
	if m.db == nil {
		return errors.New("database not configured")
	}
	_, err := m.db.Exec(`
		INSERT INTO app_settings (key, value, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
	`, key, value, time.Now().UTC().Format(time.RFC3339))
	return err
}

func (m *Manager) SecurityInfo() SecurityInfo {
	m.mu.RLock()
	defer m.mu.RUnlock()

	src := "none"
	if m.passwordHashOverride != "" {
		src = "database"
	} else if m.cfg.AdminPasswordHash != "" || m.cfg.AdminPassword != "" {
		src = "env"
	}
	return SecurityInfo{
		AuthDisabled:   m.cfg.AuthDisabled,
		PasswordSource: src,
		SessionTTLDays: m.sessionTTLDays,
	}
}

func (m *Manager) SetSessionTTLDays(days int) error {
	if days < 1 || days > 90 {
		return errors.New("session duration must be between 1 and 90 days")
	}
	if err := m.saveSetting(keySessionTTLDays, strconv.Itoa(days)); err != nil {
		return err
	}
	m.mu.Lock()
	m.sessionTTLDays = days
	m.mu.Unlock()
	if m.log != nil {
		m.log.Info("security.session_ttl", "Updated session TTL", "days", days)
	}
	return nil
}

func (m *Manager) UpdatePassword(currentPassword, newPassword string) error {
	if m.cfg.AuthDisabled {
		return errors.New("authentication is disabled by AUTH_DISABLED=true")
	}
	if len(newPassword) < 6 {
		return errors.New("new password must be at least 6 characters")
	}
	if !m.VerifyPassword(currentPassword) {
		return errors.New("current password is incorrect")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	if err := m.saveSetting(keyPasswordHash, string(hash)); err != nil {
		return err
	}
	m.mu.Lock()
	m.passwordHashOverride = string(hash)
	m.mu.Unlock()
	if m.log != nil {
		m.log.Info("security.password", "Updated admin password")
	}
	return nil
}

func (m *Manager) RevokeAllSessions(w http.ResponseWriter, keepCurrent bool) error {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		return err
	}
	epoch := hex.EncodeToString(buf)
	if err := m.saveSetting(keySessionEpoch, epoch); err != nil {
		return err
	}
	m.mu.Lock()
	m.sessionEpoch = epoch
	m.mu.Unlock()

	if keepCurrent && !m.cfg.AuthDisabled {
		m.issueSessionCookie(w)
	} else {
		http.SetCookie(w, &http.Cookie{
			Name:     sessionCookieName,
			Value:    "",
			Path:     "/",
			Expires:  time.Unix(0, 0),
			MaxAge:   -1,
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
		})
	}
	if m.log != nil {
		m.log.Info("security.revoke_sessions", "Rotated session epoch and revoked active sessions", "keep_current", keepCurrent)
	}
	return nil
}

func (m *Manager) VerifyPassword(password string) bool {
	if m.cfg.AuthDisabled {
		return true
	}
	m.mu.RLock()
	overrideHash := m.passwordHashOverride
	m.mu.RUnlock()

	if overrideHash != "" {
		return bcrypt.CompareHashAndPassword([]byte(overrideHash), []byte(password)) == nil
	}
	if m.cfg.AdminPasswordHash != "" {
		return bcrypt.CompareHashAndPassword([]byte(m.cfg.AdminPasswordHash), []byte(password)) == nil
	}
	if m.cfg.AdminPassword != "" {
		return subtle.ConstantTimeCompare([]byte(m.cfg.AdminPassword), []byte(password)) == 1
	}
	return false
}

func (m *Manager) signToken(expiresUnix int64) string {
	m.mu.RLock()
	epoch := m.sessionEpoch
	m.mu.RUnlock()

	payload := "admin:" + epoch + ":" + strconv.FormatInt(expiresUnix, 10)
	mac := hmac.New(sha256.New, []byte(m.cfg.SessionSecret))
	mac.Write([]byte(payload))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return base64.RawURLEncoding.EncodeToString([]byte(payload)) + "." + sig
}

func (m *Manager) verifyToken(token string) bool {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return false
	}
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return false
	}
	payload := string(payloadBytes)
	mac := hmac.New(sha256.New, []byte(m.cfg.SessionSecret))
	mac.Write([]byte(payload))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if subtle.ConstantTimeCompare([]byte(expectedSig), []byte(parts[1])) != 1 {
		return false
	}

	m.mu.RLock()
	currentEpoch := m.sessionEpoch
	m.mu.RUnlock()

	fields := strings.Split(payload, ":")
	var expStr string
	switch len(fields) {
	case 2:
		if fields[0] != "admin" || currentEpoch != "" {
			return false
		}
		expStr = fields[1]
	case 3:
		if fields[0] != "admin" || subtle.ConstantTimeCompare([]byte(fields[1]), []byte(currentEpoch)) != 1 {
			return false
		}
		expStr = fields[2]
	default:
		return false
	}

	exp, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil {
		return false
	}
	return time.Now().Unix() < exp
}

func (m *Manager) issueSessionCookie(w http.ResponseWriter) {
	m.mu.RLock()
	days := m.sessionTTLDays
	m.mu.RUnlock()
	if days < 1 {
		days = defaultSessionTTLDays
	}
	expires := time.Now().Add(time.Duration(days) * 24 * time.Hour)
	token := m.signToken(expires.Unix())
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		Expires:  expires,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
}

func (m *Manager) IsAuthenticated(r *http.Request) bool {
	if m.cfg.AuthDisabled {
		return true
	}
	c, err := r.Cookie(sessionCookieName)
	if err != nil {
		return false
	}
	return m.verifyToken(c.Value)
}

func (m *Manager) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !m.IsAuthenticated(r) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "authentication required"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ClientIP extracts the real client IP address, honoring X-Forwarded-For and X-Real-IP
// headers when running behind a reverse proxy, falling back to r.RemoteAddr.
func ClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		for _, part := range strings.Split(xff, ",") {
			candidate := cleanClientAddr(part)
			if candidate != "" {
				return candidate
			}
		}
	}
	if xri := cleanClientAddr(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	if addr := cleanClientAddr(r.RemoteAddr); addr != "" {
		return addr
	}
	return r.RemoteAddr
}

func cleanClientAddr(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	if host, _, err := net.SplitHostPort(s); err == nil && host != "" {
		s = host
	}
	s = strings.Trim(s, "[]")
	if ip := net.ParseIP(s); ip != nil {
		return ip.String()
	}
	return ""
}

func (m *Manager) HandleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, `{"error":"invalid json"}`, http.StatusBadRequest)
		return
	}
	clientIP := ClientIP(r)
	if !m.VerifyPassword(body.Password) {
		if m.log != nil {
			m.log.Warn("auth.login", "Failed login attempt", "remote", clientIP)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid credentials"})
		return
	}

	m.issueSessionCookie(w)

	if m.log != nil {
		m.log.Info("auth.login", "User logged in", "remote", clientIP)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"authenticated": true,
		"auth_disabled": m.cfg.AuthDisabled,
	})
}

func (m *Manager) HandleLogout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		Expires:  time.Unix(0, 0),
		MaxAge:   -1,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
	if m.log != nil {
		m.log.Info("auth.logout", "User logged out", "remote", ClientIP(r))
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func (m *Manager) HandleMe(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"authenticated": m.IsAuthenticated(r),
		"auth_disabled": m.cfg.AuthDisabled,
	})
}
