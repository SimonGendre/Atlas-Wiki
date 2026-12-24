# Atlas Wiki — API Endpoints Reference

All API routes are served under `/api/v1`. Unless noted otherwise, endpoints require an authenticated session cookie (`atlas_session`, set by `POST /api/v1/auth/login`) whenever `AUTH_DISABLED` is `false`, and exchange JSON (`Content-Type: application/json`).

---

## Quick Lookup Table

### Authentication

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `POST` | `/api/v1/auth/login` | Public | Verify admin password and set HTTP-only `atlas_session` cookie (7-day TTL) |
| `POST` | `/api/v1/auth/logout` | Public | Clear the `atlas_session` cookie |
| `GET` | `/api/v1/auth/me` | Public | Check current session status (`authenticated`, `auth_disabled`) |

### Worlds & Shared Property Keys

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/worlds` | Yes | List all worlds ordered by creation time |
| `POST` | `/api/v1/worlds` | Yes | Create a new world (auto-generates unique slug and seeds default property keys) |
| `POST` | `/api/v1/worlds/import.zip` | Yes | Restore/import a world from an exported backup ZIP (`multipart/form-data`, `file` + optional `name`) |
| `PATCH` | `/api/v1/worlds/{id}` | Yes | Update a world's `name` or `description` |
| `DELETE` | `/api/v1/worlds/{id}` | Yes | Delete a world, its uploads, and cascade-delete all data (supports optional `?confirm=<world_name>`) |
| `GET` | `/api/v1/worlds/{id}/property-keys` | Yes | List all reusable property keys defined for a world (sorted alphabetically) |
| `POST` | `/api/v1/worlds/{id}/property-keys` | Yes | Register a new reusable property key for a world |

### Wiki Entries, Hierarchy & Context

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/worlds/{id}/tree` | Yes | Fetch all entry summaries in a world (`parent_id`, `sort_order`, `has_map`, `excerpt`) to build the Wiki Tree |
| `POST` | `/api/v1/worlds/{id}/entries` | Yes | Create a wiki entry, extract `[[entry:<id>\|Label]]` links, register property keys, and index in FTS5 |
| `GET` | `/api/v1/entries/{id}` | Yes | Fetch a single full entry (including `content_md`, `properties`, and attached `map_asset`) |
| `PATCH` | `/api/v1/entries/{id}` | Yes | Update an entry's title, kind, Markdown content, properties, or visibility; re-syncs links & FTS5 |
| `DELETE` | `/api/v1/entries/{id}` | Yes | Delete an entry (child entries have `parent_id` set to `NULL` and links/search docs are cleaned up) |
| `POST` | `/api/v1/entries/{id}/move` | Yes | Re-parent (`parent_id`) and/or reorder (`sort_order`) an entry (prevents cycles) |
| `GET` | `/api/v1/entries/{id}/context` | Yes | Fetch `ancestors`, `children`, `outgoing_links`, `backlinks`, `journal_mentions`, and `applicable_map` |
| `GET` | `/api/v1/entries/{id}/export.pdf` | Yes | Stream a print-ready A4 PDF of the entry with clickable links to related entries (`?origin=...`) |

### Session Journals

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/worlds/{id}/journals` | Yes | List session journals (`?order=desc\|asc`, default `desc`), enriched with linked entry `mentions` |
| `POST` | `/api/v1/worlds/{id}/journals` | Yes | Create a session recap (auto-increments `session_num` if omitted), syncs wiki backlinks & FTS5 |
| `GET` | `/api/v1/journals/{id}` | Yes | Fetch a single journal session with its linked wiki `mentions` |
| `PATCH` | `/api/v1/journals/{id}` | Yes | Update session number, title, dates, Markdown content, or visibility; re-syncs backlinks & FTS5 |
| `DELETE` | `/api/v1/journals/{id}` | Yes | Delete a journal session and remove its backlinks & FTS5 document |
| `GET` | `/api/v1/journals/{id}/export.pdf` | Yes | Stream a print-ready A4 PDF of the session recap with clickable links to mentioned entries (`?origin=...`) |

### Interactive Maps, Pins & Assets

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `POST` | `/api/v1/entries/{id}/map` | Yes | Attach or replace an entry's map image via `multipart/form-data` (`file`) or JSON `{ "asset_id": "..." }` |
| `DELETE` | `/api/v1/entries/{id}/map` | Yes | Detach the map image from an entry (sets `map_asset_id = NULL`) |
| `GET` | `/api/v1/entries/{id}/pins` | Yes | List all map pins placed on an entry's map (enriched with `target_entry` summary) |
| `POST` | `/api/v1/entries/{id}/pins` | Yes | Place a new pin using normalized `(x, y)` coordinates in `[0.0, 1.0]` |
| `PATCH` | `/api/v1/pins/{id}` | Yes | Edit a pin's position (`x`, `y`), `label`, `color`, `category`, `icon`, `visibility`, or `target_entry_id` |
| `DELETE` | `/api/v1/pins/{id}` | Yes | Delete a map pin |
| `POST` | `/api/v1/worlds/{id}/assets` | Yes | Upload an image/asset (`multipart/form-data`, field `file`) up to `MAX_UPLOAD_MB` |
| `GET` | `/api/v1/assets/{id}` | Yes | Serve the raw uploaded asset file with `Content-Type` and immutable private cache headers |

### Full-Text Search & World Exports

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/worlds/{id}/search` | Yes | SQLite FTS5 prefix search + entry property search (`?q=...`, supports `key:value` and free-text property matching) |
| `GET` | `/api/v1/worlds/{id}/export.zip` | Yes | Stream a full world backup ZIP (`wiki/` Markdown tree, `journals/`, `assets/`, `maps.json`) |
| `GET` | `/api/v1/worlds/{id}/export.pdf` | Yes | Stream a complete world A4 PDF book with WikiTree Table of Contents, internal wikilinks/map pins, and chronological journals at the end (`?origin=...`) |

### Settings, Security & Database Backups

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/settings` | Yes | Fetch saved profile, appearance (theme preset, custom colors, fonts), and security status |
| `PATCH` | `/api/v1/settings` | Yes | Update profile, appearance, or session duration (`security.session_ttl_days`) |
| `POST` | `/api/v1/settings/password` | Yes | Verify current password and store a bcrypt-hashed admin password override in SQLite |
| `POST` | `/api/v1/settings/revoke-sessions` | Yes | Rotate the server session epoch to invalidate active cookies (`{ "keep_current": true\|false }`) |
| `GET` | `/api/v1/backups` | Yes | List SQLite `.db` snapshots in `/data/backups` along with live database size |
| `POST` | `/api/v1/backups/snapshot` | Yes | Create an atomic WAL-safe manual SQLite snapshot (`VACUUM INTO`) in `/data/backups` |
| `GET` | `/api/v1/backups/{name}/download` | Yes | Download a specific `.db` snapshot file from `/data/backups` |
| `DELETE` | `/api/v1/backups/{name}` | Yes | Delete a specific `.db` snapshot file from `/data/backups` |

---

## How to Use Common Endpoints

### 1. Authenticate (Save Session Cookie)

```bash
curl -c cookies.txt -X POST http://localhost:8080/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"password":"change-me"}'
```

### 2. List Worlds & Fetch the Wiki Tree

```bash
curl -b cookies.txt http://localhost:8080/api/v1/worlds
curl -b cookies.txt http://localhost:8080/api/v1/worlds/world-starter/tree
```

### 3. Create or Update a Wiki Entry (with Stable Wikilinks)

Use `[[entry:<target_id>|Display Label]]` inside `content_md` so renaming a target never breaks links or backlinks:

```bash
curl -b cookies.txt -X POST http://localhost:8080/api/v1/worlds/world-starter/entries \
  -H "Content-Type: application/json" \
  -d '{
    "parent_id": "entry-aethelgard",
    "title": "Salt Archive",
    "kind": "location",
    "visibility": "private",
    "properties": {"region": "Highspire", "status": "Active"},
    "content_md": "# Salt Archive\n\nMaintained by [[entry:entry-archivist-lyra|Archivist Lyra]]."
  }'
```

Valid `kind` values: `lore`, `location`, `character`, `objective`, `other`.  
Valid `visibility` values: `private`, `shared`.

### 4. Re-parent / Reorder an Entry

```bash
curl -b cookies.txt -X POST http://localhost:8080/api/v1/entries/<entry_id>/move \
  -H "Content-Type: application/json" \
  -d '{"parent_id": "entry-highspire", "sort_order": 0}'
```

Pass `"parent_id": null` to promote an entry to root.

### 5. Attach a Map Image & Manage Normalized Pins

```bash
# Attach a PNG/JPG/WebP/SVG map image
curl -b cookies.txt -X POST http://localhost:8080/api/v1/entries/<entry_id>/map \
  -F "file=@./world-map.png"

# Place a pin at 42% from left, 68% from top
curl -b cookies.txt -X POST http://localhost:8080/api/v1/entries/<entry_id>/pins \
  -H "Content-Type: application/json" \
  -d '{
    "target_entry_id": "entry-highspire",
    "label": "Highspire",
    "x": 0.42,
    "y": 0.68,
    "category": "city",
    "color": "#3b82f6",
    "visibility": "private"
  }'

# Move or rename an existing pin (set "clear_target": true to unlink)
curl -b cookies.txt -X PATCH http://localhost:8080/api/v1/pins/<pin_id> \
  -H "Content-Type: application/json" \
  -d '{"label": "Highspire Harbor", "x": 0.44, "y": 0.65, "color": "#10b981"}'
```

### 6. Search, Single-Page PDF Export & Full World Backup

```bash
# Full-text search
curl -b cookies.txt "http://localhost:8080/api/v1/worlds/world-starter/search?q=lantern"

# Download print-ready A4 PDF of one entry (origin sets clickable hyperlink base URL)
curl -b cookies.txt -o highspire.pdf \
  "http://localhost:8080/api/v1/entries/entry-highspire/export.pdf?origin=http://localhost:8080"

# Download full world book PDF (WikiTree TOC, internal wikilinks, journals at the end)
curl -b cookies.txt -o aethelgard-world.pdf \
  "http://localhost:8080/api/v1/worlds/world-starter/export.pdf?origin=http://localhost:8080"

# Download full world backup ZIP
curl -b cookies.txt -o aethelgard-backup.zip \
  "http://localhost:8080/api/v1/worlds/world-starter/export.zip"
```

---

## Error Format

All JSON error responses use a consistent shape with standard HTTP status codes (`400`, `401`, `404`, `500`):

```json
{
  "error": "human-readable error message"
}
```
