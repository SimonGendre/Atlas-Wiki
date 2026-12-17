package main

import (
	"log"
	"net/http"

	"worldbuilding-app/api"
	"worldbuilding-app/api/internal/config"
	"worldbuilding-app/api/internal/handlers"
	"worldbuilding-app/db"
)

func main() {
	cfg := config.Load()

	conn, err := db.Open(cfg.DataDir)
	if err != nil {
		log.Fatalf("database init failed: %v", err)
	}
	defer conn.Close()

	staticFS, err := api.StaticFS()
	if err != nil {
		log.Fatalf("static fs init failed: %v", err)
	}

	srv := handlers.NewServer(conn, cfg, staticFS)
	addr := ":" + cfg.Port
	log.Printf("Atlas Wiki listening on http://localhost%s (data=%s, auth_disabled=%v)", addr, cfg.DataDir, cfg.AuthDisabled)
	if err := http.ListenAndServe(addr, srv.Routes()); err != nil {
		log.Fatalf("server error: %v", err)
	}
}
