# Quiver Guitar

Single-binary interactive guitar practice, arranging, and learning studio built with **Go** (`CGO_ENABLED=0` + pure-Go `SQLite` with WAL & FTS5) and an embedded **Vite + React 19 + TypeScript + Tailwind v4** SPA.

## Quick Start

```bash
make build
./bin/quiver-guitar --mode=local --port=8080 --data-dir=./data
```

Open `http://localhost:8080` in your browser. The first launch adds 31 public domain songs. Local mode has no accounts, so everything is editable.

## What the public site shows

www.quiverguitar.com runs `--mode=saas`, and quiverguitar.com redirects to it. Visitors can play the public domain songs and open share links. Adding, editing, sharing and transcribing ask for a sign-in, and each account has its own private library.

Never commit a copyrighted song. Keep those in `data/private/` (ignored by git) and add them from the site while signed in. The public songs live in `internal/seeddata/songs/`; each records its license and source. `tools/arrange_public_domain.py` rebuilds them from `tools/public_domain_catalog.json`.

## Development

```bash
# Terminal 1: Go API server
go run ./cmd/quiver-guitar --port=8080 --data-dir=./data

# Terminal 2: Vite dev server (proxies /api to :8080)
cd web && npm run dev
```

## Testing

```bash
make test
```

## Mel Bay Checksum Voicing Importer CLI

Validate and import chord voicing packs (`midi == tuning[6 - string] + fret`):

```bash
./bin/melbay-import --db ./data/quiver-guitar.db voicings.json
# or via the main binary:
./bin/quiver-guitar import-voicings --data-dir=./data voicings.json
```

## Deploy

```bash
# API, from this directory
gcloud run deploy quiver-guitar-api --source . --project quiver-guitar --region us-central1

# Web app
cd web && npm run build && cd .. && npx firebase-tools deploy --only hosting --project quiver-guitar
```
