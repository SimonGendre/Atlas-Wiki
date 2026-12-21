# Atlas Wiki — Codebase Tree & Architecture Guide

This document provides a quick map of the repository layout and where each feature lives so you can jump straight to the right file.

---

## Rough Codebase Tree

```text
Atlas-Wiki/
├── SPEC.md                          # Core v1 architectural & UX specification
├── requirements.md                  # Original user vision & constraints
├── TODO.md                          # Prioritized backlog & human refactor notes
├── README.md                        # Quick start (Docker & local dev)
├── docs/
│   ├── api/
│   │   └── endpoints.md             # REST API endpoint lookup table & curl usage
│   └── architecture/
│       ├── audit.md                 # Codebase audit & mini-project friction notes
│       ├── codebase.md              # This file (tree & where to find what)
│       └── mobile-ui.md             # Mobile, vertical screen & PWA UI blueprint
└── src/
    ├── go.mod / go.sum              # Go module (pure-Go SQLite, fpdf, bcrypt)
    ├── db/
    │   ├── db.go                    # SQLite WAL init, integrity check, pre-migration backups, seeding
    │   ├── seed_assets/             # Embedded starter map images materialized into /data/uploads on first boot
    │   └── migrations/
    │       ├── 001_init.sql                  # Core tables + FTS5 search_index
    │       ├── 002_property_keys.sql         # World-level reusable property keys table
    │       ├── 003_normalize_property_keys.sql # Lowercase & deduplicate existing property keys
    │       └── 004_app_settings.sql          # Persisted profile, appearance & security settings
    ├── api/
    │   ├── webdist.go               # //go:embed all:webdist bridge
    │   ├── webdist/                 # Built Vite frontend bundle (embedded into Go binary)
    │   ├── cmd/server/
    │   │   └── main.go              # Process entrypoint, logger init, graceful shutdown & WAL flush
    │   └── internal/
    │       ├── config/config.go     # Env var configuration loader
    │       ├── logger/logger.go     # Dual-sink audit logger (stdout + /data/logs/atlas-wiki.log)
    │       ├── auth/auth.go         # Single-user password verification & HMAC cookie middleware
    │       ├── models/models.go     # Domain structs, UUID/slug helpers, properties JSON, excerpts
    │       ├── store/sync.go        # [[entry:id|Label]] link extractor + FTS5 index sync
    │       └── handlers/
    │           ├── server.go        # Route registration, CORS, SPA fallback, JSON helpers
    │           ├── worlds.go        # Worlds CRUD
    │           ├── properties.go    # Shared world property key endpoints & auto-registration
    │           ├── entries.go       # Wiki tree, entry CRUD, move/re-parent, context & map resolution
    │           ├── journals.go      # Chronological session journals CRUD & mentions
    │           ├── maps.go          # Asset uploads/serving, map attach/detach, pin CRUD, image sizing
    │           ├── asset_cleanup.go # Unused uploaded asset & orphan file sanitizer (boot + save/delete/detach)
    │           ├── search_export.go # SQLite FTS5 search + full world backup ZIP streaming
    │           ├── world_import.go  # Lossless world backup ZIP restore/importer with ID remapping
    │           ├── pdf_export.go    # Native A4 print-ready PDF generation for entries & journals
    │           └── settings.go      # App settings (profile, theme/fonts, security) & SQLite snapshots
    ├── front/
    │   ├── index.html               # SPA HTML shell (PWA & safe-area meta tags)
    │   ├── public/                  # Static PWA manifest, service worker & icons
    │   ├── package.json             # React 18, Tiptap v2, Leaflet, Lucide, Vite
    │   ├── vite.config.ts           # Dev proxy (/api -> :8080) & prod output (../api/webdist)
    │   ├── tsconfig.json            # TypeScript compiler config
    │   └── src/
    │       ├── main.tsx             # React root mount & prod service worker registration
    │       ├── App.tsx              # Top bar, auth screen, URL history, responsive shell
    │       ├── api.ts               # Typed fetch wrapper for /api/v1/* & PDF URL helpers
    │       ├── types.ts             # Shared TypeScript interfaces matching Go JSON models
    │       ├── markdown.ts          # Bidirectional Markdown <-> HTML converter (with wikilinks)
    │       ├── theme.ts             # Theme presets, custom colors, font stacks & theme-color sync
    │       ├── styles.css           # Responsive light/dark theme tokens & 3-tier layout CSS
    │       ├── hooks/
    │       │   └── useWorkspaceHelpers.ts # useViewportMode, useSplitResize & useSaveShortcut
    │       └── components/
    │           ├── ActionMenu.tsx       # Compact mobile '⋯' overflow actions popover
    │           ├── MobileBottomNav.tsx  # Phone bottom navigation bar (Wiki, Journal, Maps, Settings)
    │           ├── MapsListView.tsx     # Dedicated full-screen Maps directory for phones
    │           ├── WikiTreeSidebar.tsx  # Left sidebar / compact slide-over drawer & quick settings footer
    │           ├── EntryWorkspace.tsx   # Entry view/edit workspace, Details drawer, save/cancel flow & split layout
    │           ├── ParentTreeSelector.tsx # Hierarchical tree-view parent selector with filter & cycle prevention
    │           ├── WikiEditor.tsx       # Tiptap WYSIWYG editor, [[ autocomplete, inline image paste/drop/upload
    │           ├── MapCanvas.tsx        # Leaflet CRS.Simple map, draggable/editable pins, anchored popovers
    │           ├── EntrySidePanel.tsx   # Collapsible draggable right panel: Map & aerated Related Web tabs
    │           ├── JournalView.tsx      # Session cards stream, session editor & collapsible References panel
    │           ├── SettingsView.tsx     # Settings page: Appearance/Fonts, Backups, Security, Profile
    │           └── QuickSearchModal.tsx # Cmd/Ctrl+K quick switcher & FTS5 search modal
    └── docker/
        ├── Dockerfile               # Multi-stage build: Vite SPA -> static Go binary -> Alpine
        └── docker-compose.yml       # Single-container deployment with /data volume mount
```

---

## Where to Find What

| Concern | Primary Files |
| :--- | :--- |
| **Server boot, env vars, graceful shutdown** | `src/api/cmd/server/main.go`, `src/api/internal/config/config.go` |
| **HTTP routing & embedded SPA serving** | `src/api/internal/handlers/server.go`, `src/api/webdist.go` |
| **Authentication & session cookies** | `src/api/internal/auth/auth.go` |
| **Audit & runtime logging (Docker + file)** | `src/api/internal/logger/logger.go` |
| **SQLite schema, migrations & pre-update backups** | `src/db/db.go`, `src/db/migrations/*.sql` |
| **Wikilink extraction & FTS5 indexing** | `src/api/internal/store/sync.go` |
| **Entry context graph & applicable map resolution** | `src/api/internal/handlers/entries.go` (`getEntryContext`, `resolveApplicableMap`) |
| **Map image upload, dimension detection & pin API** | `src/api/internal/handlers/maps.go` |
| **Single-page A4 PDF export** | `src/api/internal/handlers/pdf_export.go` |
| **Full world ZIP backup & FTS5 search** | `src/api/internal/handlers/search_export.go` |
| **Shared world property keys** | `src/api/internal/handlers/properties.go`, `src/front/src/App.tsx` |
| **Unified Workspace, URL history (`pushState`/`popstate`)** | `src/front/src/App.tsx` |
| **Entry Right Side Panel (Map / Related Web toggle)** | `src/front/src/components/EntrySidePanel.tsx` |
| **Tiptap editor & `[[` autocomplete** | `src/front/src/components/WikiEditor.tsx`, `src/front/src/markdown.ts` |
| **Interactive Leaflet map, draggable/editable pins, popovers** | `src/front/src/components/MapCanvas.tsx` |
| **Chronological Session Journals UI** | `src/front/src/components/JournalView.tsx` |
| **Theme, responsive sizing & component styles** | `src/front/src/styles.css` |
| **Container build & deployment** | `src/docker/Dockerfile`, `src/docker/docker-compose.yml` |

---

## Persistent `/data` Volume Layout

Everything stateful lives inside `DATA_DIR` (default `/data` in Docker, `./data` locally):

```text
/data/
├── worldbuilder.db                         # SQLite database (WAL mode + FTS5)
├── uploads/<world_id>/<asset_id>.<ext>     # Uploaded maps and inline images
├── backups/pre-migration-<ts>-worldbuilder.db # Automatic atomic snapshots before migrations
└── logs/atlas-wiki.log                     # Persistent audit & lifecycle log (10 MiB rotation)
```
