package config

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	DataDir           string
	Port              string
	AuthDisabled      bool
	AdminPassword     string
	AdminPasswordHash string
	SessionSecret     string
	MaxUploadMB       int64
}

func Load() Config {
	cfg := Config{
		DataDir:           getEnv("DATA_DIR", "./data"),
		Port:              getEnv("PORT", "8080"),
		AuthDisabled:      parseBool(os.Getenv("AUTH_DISABLED")),
		AdminPassword:     os.Getenv("ADMIN_PASSWORD"),
		AdminPasswordHash: os.Getenv("ADMIN_PASSWORD_HASH"),
		SessionSecret:     os.Getenv("SESSION_SECRET"),
		MaxUploadMB:       parseInt64(os.Getenv("MAX_UPLOAD_MB"), 50),
	}

	// Default dev-friendly behavior: if no password is configured at all, disable auth
	// unless explicitly overridden; if a password IS configured, require login.
	if os.Getenv("AUTH_DISABLED") == "" && cfg.AdminPassword == "" && cfg.AdminPasswordHash == "" {
		cfg.AuthDisabled = true
	}

	if cfg.SessionSecret == "" {
		buf := make([]byte, 32)
		_, _ = rand.Read(buf)
		cfg.SessionSecret = hex.EncodeToString(buf)
	}

	return cfg
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func parseBool(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func parseInt64(v string, fallback int64) int64 {
	if n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64); err == nil && n > 0 {
		return n
	}
	return fallback
}
