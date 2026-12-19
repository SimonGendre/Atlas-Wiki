# Atlas Wiki - Worldbuilding Wiki & Interactive Atlas
Atlas-Wiki is a selfhosted docker app the allow you to build your worlds (for DND, fantasy or any other type) from your browser. You can create a wiki with easy entry linking adn maps with pins to plan where the lore and cities are in your continent. 

I wanted a simple UI for my world to trive in. I tried a few tools that were either way too complex, paid, or just plain sketchy. So here am I, building my own from scratch. 

## Quick Start (Docker)

```bash
docker run -it -p 8080:8080 -v ./data:/data ghcr.io/simongendre/atlas-wiki:latest
```

## Quick Start (Docker Compose) (from cloned repo)

Alternatively, you can build the image yourself too. 
```bash
docker compose -f src/docker/docker-compose.yml up --build
```

Then open `http://localhost:8080` (default password in `docker-compose.yml` is `change-me`, or set `AUTH_DISABLED=true`).

## Screenshots 
TODO: This section remains to be done after the UI is roughly finished and features are implemented. 

## Architecture & Layout

- `src/db/`: SQLite WAL + FTS5 schema migrations (`migrations/001_init.sql`) and auto-seeding DB loader.
- `src/api/`: Go HTTP server (`net/http`), single-user cookie auth, REST API (`/api/v1/*`), automatic `[[entry:<id>|Label]]` link extraction & FTS5 sync, asset storage, ZIP export, and `go:embed` SPA serving.
- `src/front/`: React + TypeScript + Vite SPA featuring Tiptap rich editing with `[[` wikilink autocomplete, Leaflet (`L.CRS.Simple`) interactive atlas maps with normalized pins, Global Redaction View, Current Split-Screen View (map or automatic Related Entries fallback), Chronological Session Journal, and `Cmd/Ctrl+K` search.
- `src/docker/`: Multi-stage `Dockerfile` and `docker-compose.yml`.

More detail in [docs](./docs/)

## Local Development (Go 1.23+ & Node 20+)

I used the local docker image to test and run every builds. 

# AI Usage
To be completely transparent, I didn't write most of the code in this repository by hand. I designed the architecture, chose the stack, defined the UX, and manually tested and reviewed the output. I used AI as a very fast junior developer to implement my specs.
There is still a lot of design, iteration, and feature research behind the scenes. AI was simply a speedrunning tool so I could ship something solid during exam season. Who knows, if I were unemployed, maybe I would have done it 100% with Stack Overflow instead.