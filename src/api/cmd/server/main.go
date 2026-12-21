package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"worldbuilding-app/api"
	"worldbuilding-app/api/internal/config"
	"worldbuilding-app/api/internal/handlers"
	"worldbuilding-app/api/internal/logger"
	"worldbuilding-app/db"
)

func main() {
	cfg := config.Load()

	appLog, err := logger.New(cfg.DataDir)
	if err != nil {
		log.Fatalf("logger init failed: %v", err)
	}
	defer appLog.Close()

	appLog.Info("server.start", "Starting Atlas Wiki", "port", cfg.Port, "data_dir", cfg.DataDir, "auth_disabled", cfg.AuthDisabled)

	conn, err := db.Open(cfg.DataDir, appLog.Info)
	if err != nil {
		appLog.Error("db.init", "Database initialization failed", "error", err.Error())
		os.Exit(1)
	}
	defer db.CloseSafely(conn, appLog.Info)

	staticFS, err := api.StaticFS()
	if err != nil {
		appLog.Error("static.init", "Static frontend FS init failed", "error", err.Error())
		os.Exit(1)
	}

	srv := handlers.NewServer(conn, cfg, staticFS, appLog)
	if _, err := srv.SanitizeUnusedAssets("boot", nil, 0); err != nil {
		appLog.Error("assets.sanitize", "Boot asset cleanup failed", "error", err.Error())
	}
	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Routes(),
		ReadHeaderTimeout: 15 * time.Second,
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	go func() {
		appLog.Info("server.listen", "Atlas Wiki HTTP server ready", "addr", "http://localhost:"+cfg.Port)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			appLog.Error("server.error", "HTTP server stopped unexpectedly", "error", err.Error())
			os.Exit(1)
		}
	}()

	sig := <-sigCh
	appLog.Info("server.shutdown", "Received termination signal, shutting down gracefully", "signal", sig.String())
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(ctx); err != nil {
		appLog.Error("server.shutdown", "Graceful HTTP shutdown error", "error", err.Error())
	}
}
