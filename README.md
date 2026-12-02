# ⚡ Immich Filter Playground

[![CI](https://github.com/rafaelsavi/immich-filter-playground/actions/workflows/ci.yml/badge.svg)](https://github.com/rafaelsavi/immich-filter-playground/actions)
[![Go Version](https://img.shields.io/badge/go-1.24-blue.svg)](https://go.dev/)
[![Docker](https://img.shields.io/badge/docker-multiarch-blue?logo=docker)](https://github.com/rafaelsavi/immich-filter-playground/pkgs/container/immich-filter-playground)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A modern, standalone visual filter designer and testing playground for the **Immich Search API v2**. Build complex nested `AND` / `OR` rule trees, inspect and edit Filter JSON & API payloads in real time, and preview matching assets live from your Immich server.

---

## 🌟 Highlights & Features

- **🌲 Visual Nested Rule Tree**:
  - Nest `ALL (AND)` and `ANY (OR)` logic groups to arbitrary depths.
  - Non-destructive **⇄ Invert** toggle: flips the entire query to its logical complement via De Morgan's laws and true-complement null handling (`eq: null` included for nullable fields) without modifying your visual rule tree, synced to URL parameters (`?invert=1`), undo/redo history, and saved profiles.
  - Supports Immich Search API v2 fields including People, Albums, Tags, Locations, Camera/Lens, Date Taken, Date Added (`createdAt`), Original Path, File Size, Rating, OCR, and nullable (`is empty` / `is not empty`) checks.
  - Automatically compiles and normalizes nested criteria into valid Immich Search API v2 `SearchFilter` JSON while preserving unrecognized/advanced JSON fields losslessly as raw rules.
  - Live auto-complete and dropdown options populated dynamically from your own Immich instance (People, Albums, Tags, Countries, States, Cities, Cameras, Makes, and Lenses).

- **📁 Search Profiles & Quick Switching**:
  - Save your favourite search filters and query parameters into named profiles.
  - Quick-switch between custom saved profiles via a dedicated dropdown, and export/import profiles as JSON files (`⇩ Export` / `⇧ Import`).
  - Profiles remember rule trees, query inversion state, search modes (including Smart Search phrases), target user accounts, sort settings, and video/archive options.
  - Per-profile modification history with undo/redo, persisted alongside profiles.
  - Changes to a selected profile stay as drafts until **Save Changes** is clicked; switching profiles prompts to save, discard, or cancel. Use **Rename** to rename the selected profile directly, or **Save as Copy** to save edits as a separate profile without replacing the original.
  - Synchronized via backend API (`/api/profiles`) with seamless local browser persistence fallback.

- **⚡ Simultaneous Two-Way JSON Editor**:
  - Live bi-directional synchronization: click rules in the visual tree and watch the Filter JSON update instantaneously.
  - Paste or edit raw JSON directly in the editor and press `Ctrl+Enter` (**Apply to Tree**) to dynamically parse and reconstruct the visual tree.

- **📦 Request Payload & cURL Inspector**:
  - View the exact POST payload sent to `/api/search/random`, `/api/search/metadata`, or `/api/search/smart`.
  - Copy ready-to-run `curl` commands to clipboard for scripts, cron jobs, or API integrations.

- **🖼️ Live Asset Preview & Lightbox**:
  - Toggle between **Random Sample** (`/api/search/random`) with instant re-shuffling, **Sorted Timeline** (`/api/search/metadata`) with custom sort orders, and **Smart Search** (`/api/search/smart`) for CLIP natural-language queries combined with filter rules.
  - Non-blocking asset counter showing exact or estimated total matching photos and videos without delaying thumbnail rendering.
  - Multi-account support: test filters against an individual account or across all configured user accounts simultaneously.
  - Lightbox modal with full-resolution photo preview, video player, EXIF metadata inspector, tagged people, and a direct link to open the photo in Immich.

- **🔒 Optional Basic Auth Guard**:
  - Protect your playground instance with HTTP Basic Auth (`PLAYGROUND_AUTH_PASSWORD` / `server.auth_password`) when exposed on a LAN or reverse proxy, while keeping `/healthz` open for container healthchecks.

- **🚀 Zero-Dependency Single Binary**:
  - Written in modern Go with embedded web assets (`//go:embed`). No Node.js runtime, Python virtual environment, or external dependencies required.
  - Ultra-lightweight footprint (<20 MB RAM, instantaneous startup).

---

## 🚀 Quick Start

### Option 1: Standalone Binary (Recommended)

Download the latest pre-compiled binary for your operating system from the **Releases** page:

- **Linux**: `immich-filter-playground-linux-amd64` / `arm64`
- **macOS**: `immich-filter-playground-darwin-amd64` / `arm64` (Apple Silicon)
- **Windows**: `immich-filter-playground-windows-amd64.exe`

Run it directly:
```bash
./immich-filter-playground
```

### Option 2: Docker / Docker Compose

Add to your `docker-compose.yml` (e.g. alongside your Immich stack):

```yaml
services:
  immich-filter-playground:
    image: ghcr.io/rafaelsavi/immich-filter-playground:latest
    container_name: immich-filter-playground
    restart: unless-stopped
    ports:
      - "8090:8090"
    environment:
      - IMMICH_URL=http://immich-server:2283
      - IMMICH_EXTERNAL_URL=https://photos.yourdomain.com
      - IMMICH_ACCOUNTS=alice:your_immich_api_key_here
      # Or multiple accounts: - IMMICH_ACCOUNTS=alice:key1,bob:key2
      # Store server-side search profiles in the named volume below
      - PLAYGROUND_PROFILES_FILE=/data/profiles.json
    volumes:
      - profiles:/data

volumes:
  profiles:
```

The repository's `docker-compose.yml` configures the named `profiles` volume by default, keeping server-side profiles and their modification history when the container is recreated. Without a volume, profiles are written to the container's filesystem and may be lost when it is replaced. Alternatively, bind-mount a host directory and set `PLAYGROUND_PROFILES_FILE` to a file within it.

Undo/redo history is stored in the same profile file, so it survives browser reloads and container restarts when that file is on a persistent volume.

The Immich metadata cache (people, albums, tags, and locations) is kept in memory and expires after 15–30 minutes. It is cleared when the app restarts, so it does not need a volume. The browser also keeps a local fallback copy of profiles in that browser's local storage.

Then start the container:
```bash
docker compose up -d
```

### Option 3: From Source (Requires Go 1.23+)

```bash
git clone https://github.com/rafaelsavi/immich-filter-playground.git
cd immich-filter-playground
cp config.example.yaml config.yaml
# Edit config.yaml with your Immich URL & accounts
go run .
```

Open **http://localhost:8090** in your browser.

---

## ⚙️ Configuration Reference

You can configure the application using a YAML file (`config.yaml`), a `.env` file, or standard environment variables (environment variables take highest precedence).

### Configuration Options

| YAML Key | Environment Variable | Default | Description |
| :--- | :--- | :--- | :--- |
| `server.host` | `PLAYGROUND_HOST` / `HOST` | `0.0.0.0` | IP address to bind server |
| `server.port` | `PLAYGROUND_PORT` / `PORT` | `8090` | HTTP listening port |
| `server.profiles_file` | `PLAYGROUND_PROFILES_FILE` | `profiles.json` | Path to persistent profiles JSON file |
| `server.auth_username` | `PLAYGROUND_AUTH_USERNAME` | `admin` | Optional HTTP Basic Auth username (used when `auth_password` is set) |
| `server.auth_password` | `PLAYGROUND_AUTH_PASSWORD` | — | Optional password enabling HTTP Basic Auth on all routes except `/healthz` |
| `immich.url` | `IMMICH_URL` | — | Base URL of your Immich instance |
| `immich.external_url` | `IMMICH_EXTERNAL_URL` | `immich.url` | Public URL for "Open in Immich" links |
| `immich.accounts` | `IMMICH_ACCOUNTS` / `IMMICH_ACCOUNT_<NAME>` | — | Immich user account(s) and API key(s) |
| `immich.insecure_skip_verify` | `IMMICH_INSECURE_SKIP_VERIFY` | `false` | Set `true` to allow self-signed SSL certs |
| `immich.timeout_seconds` | `IMMICH_TIMEOUT_SECONDS` | `45` | API request timeout in seconds |
| `defaults.sample_size` | `PLAYGROUND_SAMPLE_SIZE` | `24` | Default preview gallery item count |
| `defaults.search_mode` | `PLAYGROUND_SEARCH_MODE` | `random` | Search mode: `random` or `metadata` |
| `defaults.include_videos` | `PLAYGROUND_INCLUDE_VIDEOS` | `true` | Include videos by default |
| `defaults.include_archived` | `PLAYGROUND_INCLUDE_ARCHIVED` | `false` | Include archived photos by default |

### Example `config.yaml`

```yaml
server:
  host: "0.0.0.0"
  port: 8090

immich:
  url: "http://192.168.1.100:2283"
  external_url: "https://photos.example.com"
  # User account(s) and their API key(s)
  accounts:
    alice: "api_key_for_alice"
    bob: "api_key_for_bob"

  # Optional: For self-signed SSL certificates on your local network
  insecure_skip_verify: false

defaults:
  sample_size: 24
  search_mode: "random"
  include_videos: true
  include_archived: false
```

---

## 📡 API Endpoints

The backend provides a lightweight REST API for the frontend and health checks:

- `GET /healthz` & `GET /api/health`: Healthcheck endpoints for Docker and uptime monitors.
- `GET /api/bootstrap`: Returns server configuration status, user list, and preloaded Immich metadata (People, Albums, Tags, Locations).
- `POST /api/metadata/refresh`: Flushes internal metadata cache and reloads entities from Immich.
- `POST /api/search`: Executes the normalized Immich search query and returns matched asset items.
- `POST /api/search/count`: Computes the total matching asset count asynchronously without blocking thumbnail rendering.
- `GET /api/profiles`: Lists saved search profiles.
- `POST /api/profiles`: Creates or updates a search profile.
- `PATCH /api/profiles/{id}`: Renames a saved search profile.
- `POST /api/profiles/import`: Imports and upserts a batch of profiles from JSON.
- `DELETE /api/profiles/{id}`: Deletes a saved search profile.
- `GET /api/media/{thumbnail|preview|original}/{id}`: Authenticated media proxy streaming assets without exposing credentials to the browser.

---

## 🛠️ Development & Testing

```bash
# Run Go unit tests
go test -v ./...

# Run frontend filter compiler & rule-tree unit tests (Node 20+)
node --test "web_tests/*.test.js"

# Run static analysis
go vet ./...

# Build standalone executable
go build -o immich-filter-playground .
```

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).
