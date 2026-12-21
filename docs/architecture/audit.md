# Atlas Wiki — Codebase Audit & Future Friction Notes

Quick audit of code artefacts, duplicates, and architectural friction points to keep in mind before tackling the upcoming mini-projects (Phone/Vertical UI, Player View, and Locales/i18n).

---

## 1. Quick Cleanups After Audit (Completed)

- [x] **Frontend dead code & strictness**: Removed ~135 lines of unused CSS left over from earlier views (`CurrentView`, `.reading-body`, `.global-split-*`, `.sidebar-stats-*`, `.settings-tabs`, `.map-section`, `.card-title`, etc.), removed unused `worldName` prop and `api.getJournal`, enabled `noUnusedLocals` and `noUnusedParameters` in `src/front/tsconfig.json`.
- [x] **Frontend deduplication & bug fixes**:
  - Extracted shared `useSplitResize` (with unmount listener cleanup) and `useSaveShortcut` hooks (`src/front/src/hooks/useWorkspaceHelpers.ts`) and formatting helpers (`src/front/src/utils/format.ts`, fixing `Invalid Date` and UTC day-shift on bare `YYYY-MM-DD` dates).
  - Centralized wikilink ID extraction and excerpt stripping in `src/front/src/markdown.ts`, and `api.worldExportZipUrl` in `src/front/src/api.ts`.
  - Fixed `MapCanvas` rebuilding all Leaflet markers on every editor keystroke (stabilized `onPinsChanged` via ref and separated `focusedPinId` camera panning).
  - Fixed `JournalView` re-fetching the entire journal list on every session click, `WikiEditor` keeping stale `[[` suggestions across document switches, and `QuickSearchModal` async race conditions.
- [x] **Backend & Docker cleanups**:
  - Fixed `exportWorldZip` holding the single SQLite connection open while streaming ZIP data over the network (reads metadata rows and closes cursors before opening `zip.NewWriter`).
  - Consolidated repeated `EntrySummary`, `MapPin`, and `Journal` SQL scans (`src/api/internal/handlers/scan_helpers.go`), `uniqueWorldSlug`, `insertWorldPropertyKeys`, `exportedMapRecord`, and auth JSON/cookie helpers (fixing `HandleLogin` invalid JSON `Content-Type`).
  - Replaced redundant `minInt` with built-in `min`, removed 1-line `embedAssetImage` wrapper, switched `Dockerfile` to `npm ci` with `package-lock.json`, and removed `RUN go mod tidy` during image builds.

---

## 2. Friction Points for Upcoming Mini-Projects

### A. Phone / Vertical Screen Friendly UI
- **Permanent sidebar (`styles.css`)**: `.sidebar` stays rendered (`230px` even at `<=960px`), consuming over half of a phone screen. Needs a collapsible drawer or bottom-nav layout on mobile breakpoints.
- **Crowded horizontal bars (`App.tsx`, `styles.css`)**: `.topbar` and `.entry-header-bar` pack 6–8 controls into desktop rows; needs compact mobile header/overflow actions.
- **Nested scroll & auto-opened side panel (`App.tsx`, `styles.css`)**: Auto-opening the side panel on entry selection creates stacked scroll containers at `<=960px`; on mobile, maps/related should open on demand as a sheet/tab.
- **Always-editable Tiptap editor (`WikiEditor.tsx`)**: Immediately opening a `contenteditable` editor triggers the virtual keyboard when users just want to read or tap wikilinks; consider a read/edit toggle on small viewports.
- **Touch ergonomics**: `.tree-add-child` is hover-only (`opacity: 0`), `.wiki-suggest-popover` uses fixed `left: 20px; width: clamp(300px, 26vw, 380px)`, and `text-align: justify` causes wide spacing on narrow columns.

### B. Shared Real-Time Player View (Admin Pan/Zoom + Temporary Pins)
- **Single-role auth gate (`src/api/internal/auth/auth.go`, `server.go`, `App.tsx`)**: All `/api/v1/*` routes (including `/api/v1/assets/{id}`) require admin auth, and `App.tsx` blocks the entire UI behind `!auth.authenticated`. Split into admin vs. player/share-session routes (e.g., `/play/...`) before adding Player View.
- **`visibility` column is stored but not enforced**: `entries`, `journals`, and `map_pins` all store `private|shared`, but no queries filter on it yet. `assets` has no visibility column and `getEntryContext` returns unfiltered related records—never expose admin endpoints directly to players.
- **Realtime transport & graceful shutdown (`src/api/cmd/server/main.go`, `vite.config.ts`)**: `http.Server` has no `WriteTimeout` (good for SSE/WebSockets), but `Shutdown` has a 10s deadline—long-lived streams must exit on a shutdown signal so `db.CloseSafely` runs cleanly. Enable `ws: true` in `vite.config.ts` if using WebSockets; emit `X-Accel-Buffering: no` if using SSE.
- **Keep live viewport & temp pins in memory**: SQLite uses `SetMaxOpenConns(1)` (`src/db/db.go`). Keep admin pan/zoom broadcast and ephemeral player pins in an in-memory hub with TTL pruning rather than writing every pan/temp pin to SQLite.
- **`MapCanvas.tsx` coupling**: Currently invokes `api.*Pin` directly, keeps Leaflet's `mapRef` private, and only has a binary `editable` flag. Refactor toward controlled viewport props/callbacks and a separate ephemeral pin layer when building Player View.

### C. Locales & i18n Support (French First, Extensible)
- **Non-ASCII search & slug stripping (`search_export.go`, `models.go`)**: `ftsSafeTokenRe` (`[a-zA-Z0-9_]+`) and `propFilterRe` split accented words like `"château"` or `"épée"` into broken fragments. Switch to Unicode character classes (`[\p{L}\p{N}_]+`) and diacritic-folding in `Slugify`/`sanitizeFileName`.
- **Raw enum rendering (`WikiTreeSidebar.tsx`, `EntrySidePanel.tsx`, `MapCanvas.tsx`, `App.tsx`)**: `EntryKind` (including `.slice(0, 3)` badges), `PIN_CATEGORIES`, and `Visibility` are rendered directly as English strings; map them through translation keys.
- **Dynamic `<html lang>` & locale-aware formatting**: Update `document.documentElement.lang` when locale changes (affects `hyphens: auto` and accessibility), pass active locale to `toLocaleDateString`, and replace module-level English strings in `theme.ts`.
- **Pre-auth locale discovery**: Expose saved `locale` on `GET /api/v1/auth/me` (plus `localStorage` cache) so the login screen and Player View render in the chosen language before login.
- **PDF export (`pdf_export.go`)**: Labels are hardcoded English and `fpdf` uses CP1252 core fonts (fine for basic French, but future non-Latin locales will need embedded UTF-8 TTF fonts).
- **French label expansion**: Fixed grid tracks like `.journal-meta-grid` and `.kind-filters` (`repeat(3, 1fr)`) should be checked with ~25–35% longer French labels.

---

## 3. General Maintainability & Hardening Backlog

- [x] **Frontend monoliths**: Split `App.tsx` (extracted `EntryWorkspace.tsx`, `TopBar.tsx`, `LoginScreen.tsx`, `CreateWorldModal.tsx`) so editor keystrokes no longer re-render the app shell/sidebar, and split `SettingsView.tsx` into per-tab subcomponents under `src/front/src/components/settings/`.
- [x] **Unsaved changes & async races**: Added monotonic request-ID guards for entry/world loading and unsaved-changes confirmation (`confirm` + `beforeunload`) before discarding dirty entry edits.
- [x] **Theme preset dark-mode accent (`theme.ts`, `AppearanceSettingsTab.tsx`, `settings.go`)**: Selecting a preset now clears `custom_accent` so presets automatically adapt between their light and dark accents when toggling color mode.
- **Backend hardening (important before exposing Player View publicly)**:
  - Tighten `withCORS` (`server.go`) instead of reflecting any `Origin` with `Allow-Credentials: true`.
  - Add `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff` when serving SVG assets (`maps.go`), and switch `serveAsset` to `http.ServeContent` for `ETag`/`Range`/`Content-Length`.
  - Add login rate limiting, HTTPS-aware `Secure` cookie flag, `http.MaxBytesReader` on JSON bodies, and a startup warning when `SESSION_SECRET` is auto-generated.
  - Validate cross-world ID ownership on create/move/pin endpoints (unused/orphaned upload cleanup on boot, save, delete, and map replace/detach is now implemented in `asset_cleanup.go`).
  - Add composite SQLite indexes (`entries(world_id, parent_id, sort_order)`, `journals(world_id, session_num)`, `map_pins(world_id)`), add microsecond/random suffix to manual backup snapshot filenames to prevent 1-second collisions, and add a non-root user + `/healthz` `HEALTHCHECK` in `Dockerfile`.
