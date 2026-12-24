> ⚠️ **Beta Software**
>
> This project is under active development and still considered "unstable", which means the main branch can be unusable at times, and some breaking changes may occur.
> I am personnaly using it while developping so if anything goes wrong, I'll catch it quick and try to add a fix. 

<p align="center">
  <img src="https://img.shields.io/badge/status-beta-orange" alt="Status: Beta">
  <img src="https://img.shields.io/badge/active%20development-yes-brightgreen" alt="Active Development">
  <img src="https://img.shields.io/badge/backups-recommended-critical" alt="Backups Recommended">
   <a href="https://github.com/simongendre/atlas-wiki/pkgs/container/atlas-wiki" target="_blank">
      <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fghcr-badge.elias.eu.org%2Fapi%2Fsimongendre%2Fatlas-wiki%2Fatlas-wiki&query=%24.downloadCount&style=for-the-badge&label=GHCR%20Pulls&logo=docker&logoColor=white" alt="GHCR Pulls">
   </a>
</p>

# Atlas Wiki - Worldbuilding Wiki & Interactive Atlas

Atlas Wiki is a self-hosted Docker app that lets you build your worlds (for DND, fantasy, sci-fi, or any campaign) straight from your browser. You can organize nested lore with easy entry linking, attach interactive maps with clickable pins, track session recaps, and export everything cleanly.

I wanted a simple UI for my world to thrive in. I tried a few tools that were either way too complex, paid, or just plain sketchy. So here am I, building my own from scratch.

---

## Features

### Hierarchical Multi-World Wiki
Organize unlimited worlds in an arbitrary-depth Wiki Tree with drag-or-pick parent hierarchy, entry kinds (`lore`, `location`, `character`, `objective`, `other`), visibility flags (`private` / `shared`), and reusable world-wide `key:value` properties.

### Rich Editor & Stable `[[` Wikilinks
Entries open in a clean reading view with an explicit Edit mode powered by Tiptap WYSIWYG editing, drag/drop or clipboard image uploads, and Markdown storage. Typing `[[` opens live autocomplete that inserts ID-based links (`[[entry:<id>|Label]]`), so renaming an entry never breaks cross-references.

### Interactive Maps & Related Web
Attach PNG, JPG, WebP, or SVG maps to any entry with Leaflet (`L.CRS.Simple`). Place, drag, color-code, and filter normalized `(x, y)` pins that jump directly to linked entries-zooming from continent maps down into city or dungeon sub-maps. A resizable right-hand side panel toggles seamlessly between the active **Map** (or inherited parent map focused on its pin) and the **Related Web** (ancestors, children, outgoing links, automatic backlinks, and journal mentions).

### Chronological Session Journals
Track campaign recaps with real-world and in-world dates, inline `[[` wikilinks, and automatic cross-references back to every mentioned wiki entry.

### Instant Search (`Cmd/Ctrl+K`)
SQLite FTS5 full-text prefix search combined with structured property filtering (for example `region:Highspire` or `faction:"Salt Archive" lantern`).

### PDF Book Exports & Portable Backups
Export individual entries, session recaps, or an **entire world as a single A4 PDF book** complete with a WikiTree Table of Contents, PDF outline bookmarks, embedded maps/pins, internal clickable wikilinks, and chronological journals at the end. For backups and migration, export or restore worlds losslessly as Markdown + assets ZIP archives, or take online WAL-safe SQLite snapshots (`VACUUM INTO`) directly from Settings.

### Themes, Responsive Mobile/Tablet UI & Single-Container Hosting
Ships as a single static Go binary with an embedded React SPA and pure-Go SQLite storage under `/data`-no external database needed. Includes light and dark modes, built-in color presets (Atlas Stone, Cartographer Parchment, Moss & Pine, Ink & Cobalt), custom palettes and fonts, touch-friendly desktop/tablet/phone layouts, and installable PWA support.

---

## Screenshots

### Wiki Workspace & Interactive Map (Light Mode)
![Wiki Workspace and Interactive Map](docs/screenshots/wiki-and-map.png)

### Rich Entry Editor, Properties & Related Web (Dark Mode)
![Rich Entry Editor and Related Web in Dark Mode](docs/screenshots/editor-and-related.png)

### Chronological Session Journal & References
![Session Journal and Linked Wiki Entries](docs/screenshots/session-journal.png)

### Responsive Mobile View
<p align="center">
  <img src="docs/screenshots/mobile-view.png" alt="Mobile View" width="320" />
</p>

---

## Quick Start (Docker)

```bash
docker run -d \
  --name atlas-wiki \
  -p 8080:8080 \
  -v ./data:/data \
  -e ADMIN_PASSWORD=change-me \
  -e SESSION_SECRET=replace-with-a-long-random-secret \
  ghcr.io/simongendre/atlas-wiki:latest
```

Or use this yaml for Docker Compose

```yml
services:
  atlas-wiki:
    image: ghcr.io/simongendre/atlas-wiki:latest
    container_name: atlas-wiki
    restart: unless-stopped
    ports:
      - 8080:8080
    environment:
      - DATA_DIR=/data
      - PORT=8080
      - ADMIN_PASSWORD=change-me
      - SESSION_SECRET=replace-with-a-long-random-secret
      # - AUTH_DISABLED=true
      - MAX_UPLOAD_MB=50
    volumes:
      - ./atlas-wiki/data:/data
```
## Quick Start (From cloned source)

From a cloned copy of this repository:

```bash
docker compose -f src/docker/docker-compose.yml up -d --build
```

Then open `http://localhost:8080` (the default password in `src/docker/docker-compose.yml` is `change-me`, or set `AUTH_DISABLED=true` for local/private LAN use). On first boot with an empty `/data` directory, Atlas Wiki seeds a starter world (**Aethelgard**) with sample entries, maps, pins, and a session journal.

### Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `DATA_DIR` | `./data` (`/data` in Docker) | Persistent storage directory for SQLite DB, uploads, snapshots, and logs |
| `PORT` | `8080` | HTTP server port |
| `ADMIN_PASSWORD` | *(empty)* | Plaintext admin login password (can also be changed inside Settings → Security) |
| `ADMIN_PASSWORD_HASH` | *(empty)* | Optional bcrypt hash alternative to `ADMIN_PASSWORD` |
| `SESSION_SECRET` | *(auto-generated)* | Secret key used to sign HTTP-only session cookies |
| `AUTH_DISABLED` | `true` if no password is set | Set to `true` to disable login prompts entirely |
| `MAX_UPLOAD_MB` | `50` | Maximum map/image upload size in MB |

---

## Architecture & Layout

- `src/db/`: Pure-Go SQLite (`modernc.org/sqlite`) WAL + FTS5 schema migrations (`migrations/001_init.sql`–`004_app_settings.sql`), automatic pre-migration snapshots, and embedded starter-world seeding.
- `src/api/`: Go HTTP server (`net/http`), single-user cookie auth, REST API (`/api/v1/*`), automatic `[[entry:<id>|Label]]` link & FTS5 sync, asset storage + orphan cleanup, ZIP export/import, native A4 PDF generation (single entry, journal, and whole-world book), and `go:embed` SPA serving.
- `src/front/`: React 18 + TypeScript + Vite SPA featuring Tiptap rich editing with `[[` wikilink autocomplete, Leaflet (`L.CRS.Simple`) interactive maps with normalized pins, resizable split-screen Map / Related Web panel (desktop + touch tablets), Chronological Session Journal, `Cmd/Ctrl+K` search, and responsive mobile/PWA shell.
- `src/docker/`: Multi-stage `Dockerfile` (Node 22 → Go 1.25 static binary → Alpine 3.21) and `docker-compose.yml`.

More details in [docs/architecture/codebase.md](docs/architecture/codebase.md) and [docs/api/endpoints.md](docs/api/endpoints.md).

---

## Local Development (Go 1.25+ & Node 22+)

### Option 1: Docker Compose (Recommended Full-Stack Loop)

Most builds and end-to-end checks can be run directly with Docker Compose:

```bash
docker compose -f src/docker/docker-compose.yml up -d --build
```

### Option 2: Live Reload Dev Mode (Go API + Vite HMR)

Run the Go API and Vite dev server in two terminals. Vite automatically proxies `/api/*` to `http://localhost:8080`, and the Go server defaults to `AUTH_DISABLED=true` when `ADMIN_PASSWORD` is unset.

**Terminal 1 - Go API (`http://localhost:8080`):**
```bash
cd src
DATA_DIR=../data PORT=8080 go run ./api/cmd/server
```
*(PowerShell: `$env:DATA_DIR="../data"; $env:PORT="8080"; go run ./api/cmd/server`)*

**Terminal 2 - Vite Frontend (`http://localhost:5173`):**
```bash
cd src/front
npm ci
npm run dev
```

### Building & Testing Locally

```bash
# Build frontend into src/api/webdist (embedded by the Go binary)
cd src/front
npx tsc --noEmit
npm run build

# Run Go test suite & build static binary
cd ../
go test ./...
go build -o ../atlas-wiki ./api/cmd/server
```

---
# Features planned for the future

This app is still a work in progress and I still have a lot of ideas on how to improve it. I'm always open to external feedback. So if you want something, have some suggestions or just found a bug, don't hesitate to open an issue to let me know !

The biggest upcoming feature will be guest access. Imagine being able to show a map, pins or lore entries during a session to your players. All this while not giving them access to spoilers or the right to modify your lore. 

Another thing I'm planning to add is translations. For now, Atlas Wiki is english only but I'll work on making other languages possible and easy to add. 

---

# AI Usage

To be completely transparent, I didn't write most of the code in this repository by hand. I designed the architecture, chose the stack, defined the UX, and manually tested and reviewed the output. I used AI as a very fast junior developer to implement my specs.
There is still a lot of design, iteration, and feature research behind the scenes. AI was simply a speedrunning tool so I could ship something solid during exam season. Who knows, if I were unemployed, maybe I would have done it 100% with Stack Overflow instead.

## Star History

<a href="https://www.star-history.com/?repos=simongendre%2Fatlas-wiki&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=simongendre/atlas-wiki&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=simongendre/atlas-wiki&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=simongendre/atlas-wiki&type=date&legend=top-left" />
 </picture>
</a>