# Atlas Wiki — Mobile, Vertical Screen & PWA UI Setup Blueprint

> Developer-ready implementation specification for making Atlas Wiki comfortable on phones, portrait tablets, narrow vertical windows, and installed home-screen PWAs — with **zero new runtime npm dependencies** (pure CSS + existing React 18, Tiptap, Leaflet, and Lucide stack).

---

## 1. Goals & Design Principles

- **Primary mobile use case:** Fast entry lookup, comfortable long-form reading, session journaling on the go, and quick focused edits without accidental clicks or keyboard fights.
- **Maps are secondary (view-first):** Smooth pan/zoom, category filtering, and pin inspection work effortlessly by touch, while pin dragging/creation/map replacement stay tucked behind an opt-in **Edit Map** toggle to prevent accidental mutations.
- **Desktop remains unchanged (`> 1024px`):** The existing 3-pane workspace (permanent sidebar + centered reading/editing column + resizable Map/Related split panel) stays intact.
- **Zero new runtime dependencies:** Built on CSS custom properties, media queries, `matchMedia`, `env(safe-area-inset-*)`, and existing Lucide icons.
- **Online-first installable PWA:** Ships a Web App Manifest, icons/favicon, dynamic `theme-color`, and a static-asset-only service worker that **never caches `/api/v1/*` or authenticated data**.

---

## 2. Responsive Breakpoints & Viewport Hook

### 2.1 Three-Tier Layout Matrix

| Tier | Breakpoint | Top Bar | Primary Navigation | Side Panel (`Map` / `Related` / `References`) |
| :--- | :--- | :--- | :--- | :--- |
| **Phone** | `<= 768px` | Slim mobile bar (Tree drawer button, compact World switcher, Search icon) | Fixed **Bottom Nav Bar** (`Wiki`, `Journal`, `Maps`, `Settings`) + slide-over **Wiki Tree Drawer** | **Closed by default.** Opens as a dismissible **full-height overlay sheet** (preserves article scroll) |
| **Tablet / Narrow Vertical** | `769px – 1024px` | Desktop Top Bar + sidebar drawer toggle button (no bottom nav) | Collapsible **Slide-over Sidebar Drawer** (closed by default so content gets full width) | **Closed by default.** Opens as a **right-side overlay sheet** (`width: min(460px, 85vw)`) with backdrop |
| **Desktop** | `> 1024px` | Current `TopBar` | Permanent left `.sidebar` | Current behavior (auto-opens on desktop unless collapsed; draggable `.split-resizer`) |

> Note: Replace the existing `@media (max-width: 960px)` block in `src/front/src/styles.css` (which kept a permanent `230px` sidebar and stacked `.global-stage` vertically into nested scroll areas) with these two explicit breakpoints: `@media (max-width: 1024px)` and `@media (max-width: 768px)`.

### 2.2 Shared `useViewportMode` Hook

Add `useViewportMode` to `src/front/src/hooks/useWorkspaceHelpers.ts` so React layout logic (`App.tsx`, `EntryWorkspace.tsx`, `JournalView.tsx`, `MapCanvas.tsx`, `SettingsView.tsx`) stays strictly synchronized with CSS breakpoints:

```ts
export type ViewportMode = 'phone' | 'tablet' | 'desktop';

export interface ViewportInfo {
  mode: ViewportMode;
  isPhone: boolean;       // <= 768px
  isCompact: boolean;     // <= 1024px (phone or tablet)
  isTouch: boolean;       // (pointer: coarse)
}
```

Implementation details:
- Subscribe to `window.matchMedia('(max-width: 768px)')`, `window.matchMedia('(max-width: 1024px)')`, and `window.matchMedia('(pointer: coarse)')` via `addEventListener('change', ...)`.
- Initialize synchronously during `useState(() => ...)` to avoid desktop-to-mobile flash on first paint.

---

## 3. Mobile Navigation Shell

### 3.1 Slim Mobile Top Bar (`src/front/src/components/TopBar.tsx`)

On **Phone (`<= 768px`)**:
- **Left:**
  - **Drawer toggle button** (`Menu` / `PanelLeft` icon, `40x40px` touch target) — opens the slide-over Wiki Tree & quick-settings drawer.
  - **Compact World switcher** (`<select className="world-select">`, `max-width: 52vw`, `text-overflow: ellipsis`).
- **Right:**
  - **Search icon button** (`Search` icon, `40x40px`) — opens `QuickSearchModal` (no `⌘K` kbd hint on touch).
- **Hidden on `<= 768px`:**
  - Brand text `"Atlas Wiki"` (or icon-only), `+ World` button (move `+ New World` into the Drawer header and Settings → World Dashboard), and `.history-nav` Back/Forward buttons (system swipe-back and browser history already work via `pushState`/`popstate`).

On **Tablet (`769px – 1024px`)**:
- Add the **Drawer toggle button** to the left of the brand so the sidebar can slide in/out on demand, while keeping the remaining desktop top bar controls intact.

### 3.2 Fixed Bottom Navigation Bar (New: `src/front/src/components/MobileBottomNav.tsx`)

Rendered only when `viewport.isPhone && !isEditingContent`:

| Tab | Icon | Behavior |
| :--- | :--- | :--- |
| **Wiki** | `BookOpen` | Switches `section` to `'wiki'`. If already on `'wiki'`, toggles the Wiki Tree Drawer so users can switch entries one-handed. |
| **Journal** | `Calendar` | Switches `section` to `'journals'` (shows full-screen session card stream; tapping a session opens it with the existing `← All Sessions` button). |
| **Maps** | `Map` | Switches `section` to `'maps'`, rendering a dedicated full-screen list of entries with attached maps (see §5.1). |
| **Settings** | `Settings` | Switches `section` to `'settings'` (renders `SettingsView` with an inline horizontal tab strip; see §6.2). |

Styling & ergonomics:
- Height: `calc(58px + env(safe-area-inset-bottom))`, `padding-bottom: env(safe-area-inset-bottom)`.
- Fixed at bottom of `.app-shell` (or flex footer below `.main-body` so `.workspace` never gets hidden behind it). Using a normal flex child at the bottom of `.app-shell` avoids `position: fixed` overlap issues with iOS toolbars and ensures scrollable areas terminate cleanly above the bar.
- **Hidden while editing:** Pass `onEditingChange?: (editing: boolean) => void` up from `EntryWorkspace` and `JournalView` to `App.tsx`. When `isEditing` is `true`, hide `MobileBottomNav` so the on-screen keyboard and editor get maximum vertical space.

### 3.3 Slide-Over Sidebar Drawer (`src/front/src/components/WikiTreeSidebar.tsx`)

On `<= 1024px` (`viewport.isCompact`):
- Render `.sidebar` inside a fixed slide-over drawer (`position: fixed; inset: 0 auto 0 0; width: min(86vw, 340px); z-index: 800;`) with a translucent `.drawer-backdrop` (`z-index: 790`).
- **Header inside drawer (mobile):** Add a compact row with `"Navigation"` (or active world name), a `+ World` button, and a `X` close button.
- **Auto-close triggers:** Selecting an entry, selecting a journal, clicking `New Entry`, switching a settings tab, or tapping the backdrop/pressing `Escape` automatically closes the drawer.
- **Swipe / Scroll lock:** Lock background body scroll while open (`overflow: hidden`) and keep `.sidebar-scroll` independently scrollable with `-webkit-overflow-scrolling: touch`.
- **Touch fix for child creation:** In `WikiTreeSidebar.tsx`, `.tree-add-child` is currently `opacity: 0` until `:hover`. On `(pointer: coarse)` / `<= 1024px`, either keep `.tree-add-child` subtly visible (`opacity: 0.65`, `min-width: 32px; min-height: 32px`) or remove it from the tree rows and expose **Add Child Entry** in the entry's `⋯` overflow menu (recommended: expose it in **both** the entry `⋯` menu and on the selected tree row so non-selected rows stay uncluttered).
- **Hide redundant sidebar tabs on phones:** Since `MobileBottomNav` already switches `Wiki / Journal / Maps / Settings`, on `<= 768px` the drawer can default directly to the Wiki Tree (plus its existing `.sidebar-footer` with Profile, Home, Theme toggle, and Sign Out) instead of duplicating the 3 top tabs.

---

## 4. Entry & Journal Workspace on Mobile

> **Codebase baseline:** Both `EntryWorkspace.tsx` and `JournalView.tsx` already open in **read-only View mode** (`isEditing === false`) with explicit `Edit`, `Cancel`, and `Done` buttons. This already prevents accidental virtual keyboard popups while reading or tapping wikilinks.

### 4.1 Streamlined Sticky Entry / Journal Header Bar

On `<= 768px`, `.entry-header-bar` must stay compact (single row, no wrapping into a 3-row pile of buttons):

- **Left slot:**
  - In `EntryWorkspace`: Compact **parent back-chip** (if `displayedAncestors.length > 0`, show `← <Immediate Parent Title>` truncated with ellipsis; tapping navigates to parent; full ancestry remains in the Related sheet). If root entry, show a compact kind badge or `Tree` button.
  - In `JournalView`: Keep `← Sessions` button + `#<session_num>` pill.
- **Right slot (View mode):**
  - `Edit` primary button (`Pencil` icon + label)
  - `Map` button (icon + count badge; shown in `EntryWorkspace`)
  - `Related` / `References` button (icon + count badge)
  - **`⋯` Overflow Menu button** (new small popover component, e.g., `ActionMenu.tsx` using `MoreVertical` icon):
    - `Add Child Entry` (entries only — wires to `onCreateEntry(activeEntry.id)`)
    - `Export PDF` (`api.entryPdfUrl` / `api.journalPdfUrl`)
    - `Delete Entry` / `Delete Session` (danger item)
- **Right slot (Edit mode):**
  - `Details` toggle button (icon + count badge)
  - `Cancel` button
  - `Done` primary button (saves & exits edit mode)
  - Hide `Map`, `Related`, `PDF`, and `Delete` while actively editing on phones to keep focus on saving/canceling.

### 4.2 Side Panel Overlay Sheet (`EntrySidePanel.tsx` & `JournalView.tsx`)

1. **Disable auto-open on `<= 1024px`:**
   - In `EntryWorkspace.tsx`, guard the auto-open block in `loadActiveEntry`:
     ```ts
     if (!viewport.isCompact && !userCollapsedSidePanelRef.current) {
       setSidePanelOpen(true);
     }
     ```
   - In `JournalView.tsx`, guard the auto-open `useEffect`:
     ```ts
     setRefsOpen(!viewport.isCompact && (active.mentions?.length || 0) > 0);
     ```
   - Closing the sheet on mobile should **not** permanently set `userCollapsedSidePanelRef.current = true` for desktop if the user later widens the browser window; only persist `userCollapsedSidePanelRef` when `viewport.mode === 'desktop'`.
2. **Overlay Presentation:**
   - **Phone (`<= 768px`):** Render `.global-map-panel` as a fixed full-viewport sheet (`position: fixed; inset: 0; z-index: 850; width: 100%; height: 100dvh;`) with safe-area top/bottom padding (`padding-top: env(safe-area-inset-top)`). Inside `.entry-side-bar`, swap `PanelRightClose` for a clear `X` Close button (`40x40px`).
   - **Tablet (`769px – 1024px`):** Render `.global-map-panel` as a right-docked overlay drawer (`position: fixed; top: 0; right: 0; bottom: 0; width: min(480px, 86vw); z-index: 850; box-shadow: var(--shadow-md);`) with a clickable backdrop to dismiss.
   - **Navigation auto-close:** On `<= 1024px`, tapping any entry/journal inside `Related Web`, `References`, or a Map pin's `Open Entry` button closes the sheet automatically after navigating.
   - **Preserved scroll position:** Because `.workspace` stays mounted underneath the overlay, closing the sheet returns the user to the exact paragraph they were reading.

### 4.3 Quick-Edit & Tiptap Ergonomics (`WikiEditor.tsx`)

1. **Single-row horizontally scrollable toolbar (`<= 768px`):**
   - Change `.tiptap-toolbar` from `flex-wrap: wrap` to:
     ```css
     flex-wrap: nowrap;
     overflow-x: auto;
     -webkit-overflow-scrolling: touch;
     scrollbar-width: none;
     gap: 4px;
     ```
   - Put the most frequent quick-edit actions first (`Link`, `Bold`, `Italic`, `Bullet`, `H2`, `H3`, `Image`, `Ordered`, `Quote`, `Code`) or keep existing order with `flex-shrink: 0` and minimum `38x38px` button hit targets.
   - Hide the toolbar scrollbar (`::-webkit-scrollbar { display: none; }`) and add subtle horizontal edge fade if desired.
2. **Full-width `[[` Wikilink Autocomplete Picker (`<= 768px`):**
   - Currently `.wiki-suggest-popover` has `position: absolute; left: 20px; top: 52px; width: clamp(300px, 26vw, 380px);`, which clips on narrow phones and ignores scroll position.
   - On `<= 768px`, position `.wiki-suggest-popover` directly below the sticky `.tiptap-toolbar` (`position: sticky` or `left: 0; right: 0; width: 100%; max-height: 42vh;`), with `44px` tall touch rows and tap handling on `onPointerDown` / `onClick` (preserving editor focus cleanly on iOS/Android where `onMouseDown` alone can be flaky).
3. **Readable Mobile Typography & Inputs:**
   - Override `.ProseMirror p, li, blockquote` and `.entry-reading-body p, li, blockquote` on `<= 768px` to:
     ```css
     text-align: left;
     hyphens: none;
     ```
     (Eliminates wide word-spacing rivers caused by `text-align: justify` on 360–430px columns.)
   - Set `font-size: 16px` minimum on all `<input>`, `<select>`, and `<textarea>` elements at `<= 768px` (`.world-select`, `.sidebar-filter-input`, `.meta-input`, `.meta-select`, `.text-input`, search input) to prevent iOS Safari from auto-zooming on focus.
   - Reduce `.workspace` horizontal padding on phones from `clamp(24px, 3.6vw, 56px)` to `16px` (`padding: 0 16px 32px`).
   - Make `Details` drawer (`.details-meta-grid`) and `.journal-meta-grid` stack cleanly to `1fr` on `<= 480px` and `1fr 1fr` on `481px – 768px`.

---

## 5. Secondary Maps UX (View-First on Touch)

### 5.1 Dedicated Mobile Maps Directory (`section === 'maps'` on `<= 768px`)

Currently, clicking `Maps` in the sidebar filters the sidebar list while displaying the active entry + map panel in the workspace. Because the sidebar is hidden on phones:
- When `viewport.isPhone && section === 'maps'`, render a clean full-screen **Maps Directory** (`MapsListView` or inline branch in `App.tsx` / `EntryWorkspace.tsx`) listing every entry where `e.has_map === true` as tappable cards (title, kind badge, excerpt).
- Tapping a map card selects that entry (`setSelectedEntryId(entry.id)`) and opens the full-screen **Map Sheet** immediately, with a quick `Open Entry` button in the sheet header to switch to its wiki article.
- If no maps exist yet, show the empty state explaining how to attach a map to any entry.

### 5.2 View-First `MapCanvas.tsx` on Touch / Phone

Add a `compact?: boolean` (or read `useViewportMode()`) behavior inside `MapCanvas.tsx`:

1. **Opt-in Edit Mode (`mapEditMode` state, defaults to `false` on `isPhone || isTouch`):**
   - While `mapEditMode === false`:
     - Pass `draggable: false` to `L.marker(...)` so panning with one finger never accidentally drags a pin.
     - Hide `Place Pin`, `Replace`, `Remove`, and `Upload Own Map` from the main map header.
     - Show a single subtle `Edit` toggle button (`Pencil` icon) in `.map-header` (or inside a `⋯` menu) so the user can opt into placing/moving/editing pins on the go.
   - When `mapEditMode === true`:
     - Enable `draggable: true` on markers, reveal `Place Pin`, `Replace`, `Remove`, and show a compact banner (`"Map edit mode — tap to place or drag pins"` + `Done` button).
2. **Compact Map Header on Phones:**
   - Row 1: Map title (truncated) + `Reset` icon button + `Edit` toggle button.
   - Row 2 (only when `categoriesPresent.length > 0`): Horizontally scrollable single-row category filter pills (`flex-wrap: nowrap; overflow-x: auto;`).
3. **Docked Bottom Card Instead of Floating Pin Popover (`<= 768px`):**
   - Currently `.pin-popover` uses calculated pixel coordinates (`left`, `top`, `translate(-50%, -100%)`) to float above/below the pin. On a phone screen this frequently clips or blocks pinch-zooming.
   - On `<= 768px`, override `.pin-popover` to render as a **docked bottom card** anchored to the bottom of `.map-viewport`:
     ```css
     position: absolute;
     left: 10px;
     right: 10px;
     bottom: max(10px, env(safe-area-inset-bottom));
     top: auto !important;
     transform: none !important;
     width: auto;
     max-height: 55%;
     ```
   - In View mode, this card cleanly displays: color dot + pin label, category/kind badges, `"Has Sub-Map"` badge, short excerpt, and a full-width `Open Entry` button (plus `Edit` / `Delete` when `mapEditMode` is active).
   - When creating or editing a pin on mobile, the same docked card expands up to `max-height: 75%` with internal scrolling so form inputs remain usable above the keyboard.
4. **Touch Hit Targets for Map Pins:**
   - Keep the visual `.pin-marker-dot` at `26x26px`, but expand `.atlas-pin-wrapper` (`iconSize: [40, 40]`, `iconAnchor: [20, 20]`, flex-centered) on coarse pointers so pins are easy to tap accurately without zooming all the way in.
   - Call `map.invalidateSize()` after sheet open transitions finish (~250ms) so Leaflet never renders blank tiles/grey gutters inside animated overlays.

---

## 6. Journals, Settings, Search & Modals on Mobile

### 6.1 Journals (`JournalView.tsx`)
Journals already use a mobile-friendly **List → Detail** pattern (`active === null` shows the card stream; tapping a card opens the recap with `← All Sessions`):
- Make the stream header stack gracefully on `<= 640px` (`New Session` and sort toggle full-width or aligned neatly under the title).
- Increase tap spacing on mention pills inside `.journal-card`.
- Apply the same compact header (`← Sessions`, `#N`, `Edit`, `References`, `⋯` overflow menu for `PDF`/`Delete`) and overlay sheet for `References` (closed by default on `<= 1024px`).

### 6.2 Settings (`SettingsView.tsx`)
> **Important codebase gap:** Today, the 5 settings tabs (`world`, `appearance`, `backups`, `security`, `profile`) can **only** be switched from `WikiTreeSidebar.tsx`. When the sidebar is collapsed into a drawer on `<= 1024px`, users cannot switch settings tabs directly from the Settings screen.

Changes required:
- Pass `onSelectTab: (tab: SettingsTab) => void` into `SettingsView` (and optionally `themeMode`, `authDisabled`, `onToggleTheme`, `onLogout`).
- On `<= 1024px`, render a **horizontally scrollable tab pill strip** directly under `.settings-header`:
  `World` · `Appearance` · `Backups` · `Security` · `Profile`.
- Stack `.settings-row` and `.backup-row` vertically (`flex-direction: column; align-items: stretch;`) below `540px` so action buttons never crush labels.
- Ensure `.preset-grid`, `.custom-colors-grid`, and `.world-stats-grid` use `repeat(auto-fit, minmax(135px, 1fr))` so 2-column grids fit comfortably on 360px phones.

### 6.3 Quick Search & Modals (`QuickSearchModal.tsx`, `CreateWorldModal.tsx`, `DialogProvider.tsx`)
- **`QuickSearchModal` on `<= 768px`:**
  - Switch `.modal-backdrop` padding to `0` and make `.modal-card` full-width & top-anchored (`width: 100vw; max-width: 100vw; height: 100dvh; border-radius: 0; border: none;`) with safe-area top padding so the virtual keyboard leaves plenty of room for search results.
  - Make `.search-prop-bar` horizontally scrollable (`flex-wrap: nowrap; overflow-x: auto;`) instead of wrapping into 3 rows of chips.
- **`ConfirmDialog` & `CreateWorldModal`:**
  - Hide `.dialog-kbd` keyboard shortcut hints (`Y` / `N`) on `(pointer: coarse)` / `<= 768px`.
- **Toast notifications (`.toast-stack`):**
  - On `<= 768px`, position toasts above the bottom nav bar (`bottom: calc(70px + env(safe-area-inset-bottom)); left: 12px; right: 12px; width: auto;`) so they never cover the nav tabs.

---

## 7. Installable Online-First PWA Setup

### 7.1 Static Assets (`src/front/public/`)

Vite automatically copies everything in `src/front/public/` into `src/api/webdist/`, which Go embeds via `//go:embed all:webdist` (`src/api/webdist.go`).

Create the following files under `src/front/public/`:
1. `favicon.svg` + `favicon.ico` (resolves the existing human TODO in `TODO.md` too).
2. `icons/icon-192.png` (192×192 PNG, standard icon).
3. `icons/icon-512.png` (512×512 PNG, standard icon).
4. `icons/icon-512-maskable.png` (512×512 PNG with ~20% safe-zone padding for Android adaptive icons).
5. `icons/apple-touch-icon.png` (180×180 PNG with opaque background for iOS home screen).
6. `manifest.webmanifest`:

```json
{
  "name": "Atlas Wiki",
  "short_name": "Atlas Wiki",
  "description": "Self-hosted worldbuilding wiki and interactive atlas",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "orientation": "any",
  "background_color": "#faf9f7",
  "theme_color": "#ffffff",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icons/icon-512-maskable.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

### 7.2 HTML Head & Safe Areas (`src/front/index.html`)

Update `index.html` to support notched devices, standalone iOS/Android launch, and dynamic theme chrome:

```html
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<meta name="theme-color" content="#ffffff" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="default" />
<meta name="apple-mobile-web-app-title" content="Atlas Wiki" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<link rel="manifest" href="/manifest.webmanifest" />
```

### 7.3 Dynamic `theme-color` Sync (`src/front/src/theme.ts`)

At the end of `applyAppearanceToDocument(appearance)`:
- Find `<meta name="theme-color">` and set its `content` attribute to `bgElev` (the `.topbar` background color).
- Optionally sync `apple-mobile-web-app-status-bar-style` (`black-translucent` or `default`) so the mobile status bar blends seamlessly across Atlas Stone, Cartographer Parchment, Moss & Pine, Ink & Cobalt, and Custom themes in both light and dark modes.

### 7.4 Static-Asset-Only Service Worker (`src/front/public/sw.js` + `src/front/src/main.tsx`)

Keep the service worker minimal and safe for single-user cookie auth:
- **Never intercept or cache `/api/`** (including `/api/v1/assets/*`, `/api/v1/auth/*`, PDF/ZIP exports). Immediately `return` on any non-GET request or path starting with `/api/`.
- **Hashed Vite bundles (`/assets/*`):** Cache-first (immutable content-hashed filenames from Vite).
- **Navigation requests (`request.mode === 'navigate'`):** Network-first, falling back to cached `index.html` only if offline (shows a clean offline banner/retry rather than browser error page).
- **Cache versioning & cleanup:** Bump `CACHE_NAME` (e.g., `atlas-shell-v1`) on release and delete older caches in the `activate` event.
- **Registration (`src/front/src/main.tsx`):** Register `/sw.js` only in production (`import.meta.env.PROD && 'serviceWorker' in navigator`) inside a `window.addEventListener('load', ...)` handler so Vite dev HMR is never affected.

### 7.5 Go Embedded Static File Headers (`src/api/internal/handlers/server.go`)

Update `spaHandler()` in `src/api/internal/handlers/server.go` for reliable PWA installs inside the minimal Alpine Docker image:
1. Explicitly set `Content-Type: application/manifest+json; charset=utf-8` when serving `manifest.webmanifest` (Alpine may lack `/etc/mime.types` entries for `.webmanifest`).
2. Set `Cache-Control: no-cache` on `sw.js`, `manifest.webmanifest`, and `index.html` so container upgrades propagate immediately to installed PWAs.
3. Set `Cache-Control: public, max-age=31536000, immutable` for Vite's hashed `/assets/*` files.

> **Deployment note for self-hosters:** PWAs and service workers require a secure context (`https://` via reverse proxy, Tailscale HTTPS, or `http://localhost`). Over plain LAN HTTP (`http://192.168.x.x:8080`), the responsive UI still works 100%, while service worker registration and install prompts are skipped gracefully by the browser.

---

## 8. File-by-File Implementation Plan

| Phase | Files to Create / Modify | Key Changes |
| :--- | :--- | :--- |
| **1. Viewport & Shell** | `src/front/src/hooks/useWorkspaceHelpers.ts`<br>`src/front/src/components/MobileBottomNav.tsx` *(new)*<br>`src/front/src/components/TopBar.tsx`<br>`src/front/src/components/WikiTreeSidebar.tsx`<br>`src/front/src/App.tsx` | Add `useViewportMode()`; add mobile drawer state (`drawerOpen`) & `isEditingContent` state in `App.tsx`; render `MobileBottomNav` on phone; convert `.sidebar` to slide-over drawer on `<= 1024px`; slim down `TopBar` on phone; add `MapsListView` for phone `section === 'maps'`. |
| **2. Entry, Editor & Overflow Menu** | `src/front/src/components/ActionMenu.tsx` *(new)*<br>`src/front/src/components/EntryWorkspace.tsx`<br>`src/front/src/components/EntrySidePanel.tsx`<br>`src/front/src/components/JournalView.tsx`<br>`src/front/src/components/WikiEditor.tsx` | Disable side-panel/references auto-open on `<= 1024px`; render side panel as overlay sheet; collapse secondary header buttons into `ActionMenu` (`⋯`) on phone; hide bottom nav while editing; make Tiptap toolbar single-row scrollable and `[[` picker full-width on phone. |
| **3. View-First Touch Maps** | `src/front/src/components/MapCanvas.tsx` | Default `mapEditMode = false` on touch/phone (disable pin dragging and hide edit controls until toggled); render pin preview/edit as docked bottom card on `<= 768px`; enlarge touch hit targets; invalidate Leaflet size on sheet open. |
| **4. Settings, Search & Responsive CSS** | `src/front/src/components/SettingsView.tsx`<br>`src/front/src/components/QuickSearchModal.tsx`<br>`src/front/src/styles.css` | Add inline scrollable settings tab bar for `<= 1024px`; full-screen `QuickSearchModal` on phone; replace `@media (max-width: 960px)` with clean `<= 1024px` and `<= 768px` rules; left-align prose on phone; `16px` input floor; safe-area insets; toast offset above bottom nav. |
| **5. PWA & Go Static Headers** | `src/front/public/manifest.webmanifest` *(new)*<br>`src/front/public/sw.js` *(new)*<br>`src/front/public/favicon.svg` & `icons/*` *(new)*<br>`src/front/index.html`<br>`src/front/src/theme.ts`<br>`src/front/src/main.tsx`<br>`src/api/internal/handlers/server.go` | Add manifest, icons, safe-area viewport meta tags, dynamic `theme-color` sync, static-only service worker registration, and `Cache-Control` / `.webmanifest` MIME handling in `spaHandler()`. |

---

## 9. Verification & QA Checklist

Test in Chrome DevTools Device Mode, Firefox Responsive Design Mode, and at least one real phone (iOS Safari + Android Chrome) across both Light and Dark themes:

- **Breakpoints & Orientation:**
  - [ ] `360×800` & `390×844` (phone portrait): zero horizontal page overflow (`document.documentElement.scrollWidth <= window.innerWidth`), bottom nav visible, drawer slides cleanly and closes on selection.
  - [ ] `768×1024` & `834×1194` (portrait tablet / narrow vertical window): desktop top bar + collapsible sidebar drawer + right overlay side panel; no cramped 3-column squeeze.
  - [ ] `1280×800` & `1920×1080` (desktop): identical to current 3-pane workspace with working `.split-resizer`.
- **Reading & Quick Editing:**
  - [ ] Opening an entry/journal shows full-screen read-only content with no auto-opened side panel and no keyboard popup.
  - [ ] Prose is left-aligned (no justified whitespace rivers); tapping inline `[[wikilinks]]` navigates cleanly.
  - [ ] Tapping `Edit` hides the bottom nav bar, keeps toolbar scrollable on one row, and focusing any input does **not** trigger iOS Safari auto-zoom.
  - [ ] Typing `[[` or tapping `Link` opens a full-width, tap-selectable autocomplete list without clipping off-screen.
  - [ ] Unsaved-changes confirmation still triggers when navigating away via bottom nav, drawer, or browser back.
- **Secondary Maps & Related Web:**
  - [ ] Tapping `Related` or `Map` opens the full-height overlay sheet and closing it preserves article scroll position.
  - [ ] Panning/pinch-zooming a map on touch never drags a pin by mistake; tapping a pin opens the docked bottom preview card with `Open Entry`.
  - [ ] Toggling `Edit` on the map enables `Place Pin`, pin dragging, and edit/delete actions cleanly.
  - [ ] Tapping the `Maps` bottom-nav tab lists all mapped entries and opens the selected map directly.
- **Journals, Settings & Search:**
  - [ ] Journal list → session recap → `References` sheet → jump to linked entry works smoothly.
  - [ ] Settings tabs are all reachable via the inline pill strip without opening the drawer.
  - [ ] Search modal opens full-screen, property chips scroll horizontally, and results remain visible above the keyboard.
- **PWA & Auth Safety:**
  - [ ] Lighthouse / DevTools Application tab reports valid `manifest.webmanifest`, icons, and registered `sw.js` (over HTTPS / localhost).
  - [ ] `Add to Home Screen` launches in `standalone` mode with safe-area padding on notched screens and matching `theme-color` when switching presets/dark mode.
  - [ ] Confirm in DevTools Network/Cache Storage that zero `/api/v1/*` responses are cached by `sw.js`, and signing out immediately returns to `LoginScreen`.
