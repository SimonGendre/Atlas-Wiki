# Worldbuilding Wiki & Interactive Atlas - Specification (v1)

> Distilled from [requirements.md](./requirements.md) into a concrete, buildable architecture for a personal, self-hosted, 100% clientless worldbuilding web app.

---

## 1. Vision & Core Principles

A personal, self-hosted Wikipedia paired with a built-in interactive
atlas, designed for heavy long-form writing, deeply nested lore hierarchies, episode/session journaling, and clickable maps
with zero tabletop RPG mechanics and zero desktop client bloat.

- **Clean UI Aesthetic:** Inspired by `journiv/journiv-app` (calm typography, distraction-free writing, dark/light themes), built **fresh from scratch** rather than forked so the data model natively centers on nested wikis, cross-links, and maps.
- **100% Clientless & Stateless Container:** One lightweight Docker container serving both the API and the web UI. All persistent state lives in a single mounted `/data` volume (SQLite database + uploaded images + optional config).
- **Single-User Today, Player-View Ready Tomorrow:** No multi-user complexity in v1, while storing a `visibility` flag (`private` | `shared`) on entries and map pins from day one to enable a future read-only Player View (maps & pins).

---

## 2. Tech Stack

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Backend** | **Go** (`net/http` / `chi`) | Tiny RAM footprint (~20-30 MB), fast startup, single static binary |
| **Frontend** | **React + TypeScript + Vite** | Embedded directly into the Go binary via `go:embed` (one origin, one port) |
| **Rich Editor** | **Tiptap** | WYSIWYG block/Markdown editing with Markdown shortcuts, inline images, and custom `[[` wikilink autocomplete |
| **Map Engine** | **Leaflet (`L.CRS.Simple`)** | Battle-tested smooth pan/zoom on arbitrary high-res images with normalized `(x, y)` pin coordinates |
| **Database** | **SQLite** (WAL mode + **FTS5**) | Single-file DB, instant full-text search, zero external DB service needed |
| **Packaging** | **Multi-stage Docker image** | Builds Vite SPA -> embeds into Go binary -> tiny Alpine/distroless runtime image |

---

## 3. Domain & Data Model

### 3.1 Multi-World Isolation
A single instance supports **multiple worlds** via a lightweight world switcher. Every wiki entry, journal session, asset, and pin belongs to a `world_id`.

### 3.2 Hybrid Content Model
1. **Wiki Tree (`entries`):** One unified, arbitrarily nested hierarchy (`parent_id`) covering **Lore, Locations, Characters, Objectives**, and custom types. Every entry carries a `kind` badge, optional lightweight JSON key-value `properties` (e.g., aliases, status, faction), and an optional attached `map_asset_id` (so World -> Region -> City maps nest naturally, and annotated diagrams/floorplans use the same mechanism).
2. **Chronological Journal (`journals`):** A dedicated stream for episode/session summaries ordered by `session_number` + `real_date` + optional free-text `in_world_date` (e.g. `"4th of Frostfall, Year 312"`). Mentions of wiki entries inside a journal automatically populate backlinks on those entries.

### 3.3 Core SQLite Schema (Conceptual)

```sql
CREATE TABLE worlds (
  id          TEXT PRIMARY KEY,
  slug        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  description TEXT DEFAULT '',
  created_at  DATETIME NOT NULL,
  updated_at  DATETIME NOT NULL
);

CREATE TABLE assets (
  id          TEXT PRIMARY KEY,
  world_id    TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL,          -- stored under /data/uploads/<world_id>/<id>.<ext>
  mime_type   TEXT NOT NULL,
  width       INTEGER,                -- populated for images/maps
  height      INTEGER,
  size_bytes  INTEGER NOT NULL,
  created_at  DATETIME NOT NULL
);

CREATE TABLE entries (
  id            TEXT PRIMARY KEY,
  world_id      TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  parent_id     TEXT REFERENCES entries(id) ON DELETE SET NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  title         TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'lore', -- lore | location | character | objective | other
  content_md    TEXT NOT NULL DEFAULT '',     -- Markdown source with [[entry:<id>|Label]] tokens
  properties    TEXT NOT NULL DEFAULT '{}',   -- JSON key-value metadata
  map_asset_id  TEXT REFERENCES assets(id) ON DELETE SET NULL,
  visibility    TEXT NOT NULL DEFAULT 'private', -- private | shared (future player view)
  created_at    DATETIME NOT NULL,
  updated_at    DATETIME NOT NULL
);

CREATE TABLE journals (
  id            TEXT PRIMARY KEY,
  world_id      TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  session_num   INTEGER NOT NULL,
  title         TEXT NOT NULL,
  real_date     TEXT NOT NULL,        -- ISO YYYY-MM-DD
  in_world_date TEXT DEFAULT '',      -- free-text calendar string
  content_md    TEXT NOT NULL DEFAULT '',
  visibility    TEXT NOT NULL DEFAULT 'private',
  created_at    DATETIME NOT NULL,
  updated_at    DATETIME NOT NULL
);

-- Extracted automatically on save for instant outgoing links & backlinks
CREATE TABLE links (
  source_type TEXT NOT NULL,          -- 'entry' | 'journal'
  source_id   TEXT NOT NULL,
  target_id   TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  PRIMARY KEY (source_type, source_id, target_id)
);

CREATE TABLE map_pins (
  id              TEXT PRIMARY KEY,
  world_id        TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  map_entry_id    TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, -- entry owning the map
  target_entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL,         -- linked entry
  label           TEXT NOT NULL,
  x               REAL NOT NULL,      -- normalized 0.0 .. 1.0 (resolution-independent)
  y               REAL NOT NULL,      -- normalized 0.0 .. 1.0
  category        TEXT NOT NULL DEFAULT 'location',
  color           TEXT NOT NULL DEFAULT '#3b82f6',
  icon            TEXT NOT NULL DEFAULT 'pin',
  visibility      TEXT NOT NULL DEFAULT 'private',
  created_at      DATETIME NOT NULL
);

-- Full-text search across entries and journals (SQLite FTS5)
CREATE VIRTUAL TABLE search_index USING fts5(
  world_id UNINDEXED,
  doc_type UNINDEXED,                 -- 'entry' | 'journal'
  doc_id UNINDEXED,
  title,
  content_md
);
```

> **Stable Linking:** `[[` autocomplete inserts a stable ID-backed link (`[[entry:<id>|Display Title]]` or Tiptap node serialized cleanly to Markdown), so renaming an entry title never breaks links or backlinks.

---

## 4. UI & UX Specification

### 4.1 The 2 First-Class Views

A prominent top-bar toggle switches instantly between **Global View** and **Current View** (plus `Cmd/Ctrl+K` quick-switcher from anywhere):

1. **Global View (Redaction & World Atlas)**
   - **Left Sidebar:** World switcher, full collapsible/draggable Wiki Tree (with type badges and filter by kind), quick access to the **Journal / Sessions** stream, and a **Maps** quick-list (all entries with an attached map image).
   - **Main Workspace:** Full-width distraction-free editor for long-form writing, metadata/properties bar, map image upload & pin placement mode, and a world-level Atlas browser.

2. **Current View (Focused Split-Screen Dashboard)**
   - **Left Pane:** Clean reading & quick-edit view of the active entry (breadcrumbs, kind badge, lightweight properties, rich content with clickable cross-links).
   - **Right Pane (Context-Aware):**
     - **When a map applies** (the active entry has its own attached map *or* is pinned on a parent/world map): Displays the live interactive Leaflet map centered/zoomed on the entry's pin and showing nearby/child pins.
     - **When no map applies** (e.g., abstract lore, a faction, a character without a pin, or a session recap): Automatically replaces the map pane with a **Related Entries Panel** grouping:
       - Ancestors & direct child entries
       - Outgoing cross-references
       - Backlinks (other wiki entries mentioning this one)
       - Session Journal recaps mentioning this entry

### 4.2 Interactive Maps & Pins (v1)
- **Attach Map:** Any entry can attach/replace a map image (`PNG`, `JPG`, `WebP`, `SVG`). Because pin coordinates are normalized `(0..1, 0..1)`, upgrading a map to a higher-resolution export preserves every pin position.
- **Pan & Zoom:** Smooth image pan/zoom with zoom-to-pin and reset-view controls.
- **Pin Creation & Filtering:** Click-to-place pin in Global/Edit mode, pick target entry (or create a new entry on the fly), choose `category`, `color`, `icon`, and `visibility` (`private` | `shared`). Filter visible pins on the map by category.
- **Pin Click Behavior:** Opens a compact **preview popover** (title, kind badge, short excerpt, indicator if the target has its own sub-map) with a button to jump directly to that entry (and drill into its sub-map).

### 4.3 Editor & Journal Stream
- **Tiptap Editor:** Headings, lists, tables, callouts/blockquotes, inline drag-and-drop image uploads, Markdown keyboard shortcuts, and `[[` inline link autocomplete across all entries in the active world.
- **Journal Stream:** Reverse-chronological (or ascending) list of session cards showing `#Session`, real-world date, optional in-world date, excerpt, and pills for every Character/Location/Objective linked inside that session.

---

## 5. API Surface & Export

All endpoints live under `/api/v1` and return JSON (except raw asset serving and ZIP export):

- **Auth:** `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- **Worlds:** `GET/POST /worlds`, `PATCH/DELETE /worlds/{id}`
- **Entries:** `GET /worlds/{id}/tree`, `POST /worlds/{id}/entries`, `GET/PATCH/DELETE /entries/{id}`, `POST /entries/{id}/move` (re-parent / reorder), `GET /entries/{id}/context` (ancestors, children, outgoing links, backlinks, journal mentions, applicable map + pins)
- **Journals:** `GET/POST /worlds/{id}/journals`, `GET/PATCH/DELETE /journals/{id}`
- **Maps & Pins:** `POST /entries/{id}/map`, `GET/POST /entries/{id}/pins`, `PATCH/DELETE /pins/{id}`
- **Assets:** `POST /worlds/{id}/assets`, `GET /assets/{id}` (cached, auth-protected)
- **Search:** `GET /worlds/{id}/search?q=...` (SQLite FTS5)
- **Export:** `GET /worlds/{id}/export.zip` — streams a portable ZIP containing:
  - Nested folders mirroring the Wiki Tree with `.md` files (YAML frontmatter + readable `[[Title]]` wikilinks)
  - `journals/` folder with numbered session `.md` files
  - `assets/` folder with all uploaded images/maps
  - `maps.json` preserving pin coordinates and metadata

---

## 6. Configuration, Auth & Deployment

### 6.1 Configuration (Environment Variables / Optional `config.yaml`)
- `DATA_DIR` (default: `/data`) — holds `worldbuilder.db` and `uploads/`
- `PORT` (default: `8080`)
- `AUTH_DISABLED` (default: `false`) — set `true` when protected exclusively by Tailscale/LAN or a trusted reverse proxy
- `ADMIN_PASSWORD_HASH` (or `ADMIN_PASSWORD` for simple personal setups)
- `SESSION_SECRET` — signs HTTP-only, `SameSite=Lax` session cookies
- `MAX_UPLOAD_MB` (default: `50`) — accommodates high-resolution world maps

### 6.2 Docker Compose Example

```yaml
services:
  atlas-wiki:
    image: atlas-wiki:latest
    container_name: atlas-wiki
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      - DATA_DIR=/data
      - ADMIN_PASSWORD=change-me
      - SESSION_SECRET=generate-a-long-random-string
      # - AUTH_DISABLED=true
    volumes:
      - ./data:/data
```

Backups require only copying `./data` (SQLite online backup / `.backup` + `uploads/`).

---

## 7. Explicit Scope Boundaries

### Included in v1
- Multi-world switcher
- Unified nested Wiki Tree + separate Journal/Sessions stream
- Tiptap rich/Markdown editor with `[[` link autocomplete, inline images, and automatic backlinks
- Global Redaction View + Current Split-Screen View (live map or automatic Related Entries fallback)
- Interactive pan/zoom maps attached to any entry, clickable pins with preview popover, category/color/icon filtering, and normalized coordinates
- SQLite FTS5 full-text search + `Cmd/Ctrl+K` quick switcher
- Built-in single-user password auth (with `AUTH_DISABLED` option)
- One-click Markdown + images ZIP export
- Single stateless Docker container

### Deferred to v2+
- Read-only **Player View** (exposing `visibility = 'shared'` maps, pins, and selected entries via share link)
- Map polygons/regions, travel paths/routes, and multi-layer overlays
- Markdown / Obsidian vault importer
- Graph visualization view
- Multi-user collaborative editing

### Permanently Excluded
- Desktop clients (Electron/Tauri)
- Tabletop RPG mechanics (dice rollers, stat blocks, combat trackers, initiative math)

---

## 8. Implementation Milestones & Effort

| Phase | Deliverables | Est. Effort (AI-Assisted) |
| :--- | :--- | :--- |
| **1. Foundation** | Go server, SQLite migrations + FTS5, single-user cookie auth, `/data` asset upload/serving, React/Vite + `go:embed` + Dockerfile | ~0.5-1 day |
| **2. Wiki & Editor** | Multi-world switcher, nested drag-and-drop Wiki Tree, Tiptap editor with `[[` wikilink autocomplete, link extraction & backlinks, `Cmd+K` search | ~1-2 days |
| **3. Maps & 2 Views** | Leaflet `CRS.Simple` map viewer, normalized pin CRUD + category filter + preview popover, Global View vs. Current Split-Screen View (with Related Entries fallback) | ~1-2 days |
| **4. Journal & Export** | Chronological Journal/Sessions stream with in-world dates + wiki backlinks, one-click Markdown+images ZIP export, Journiv-inspired UI polish & dark/light theme | ~1-2 days |
| **Deployment** | `docker compose up -d` behind reverse proxy / Tailscale | < 1 hour |
