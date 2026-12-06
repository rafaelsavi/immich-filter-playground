# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The version is centrally maintained in `pyproject.toml` and injected into Go builds.

## [1.10.2] - 2026-12-06

### Fixed
- **Preserved Group `ANY`/`ALL` Combiners When Moving, Grouping, and Ungrouping**: Grouping all items of a group or items from emptied source subgroups, moving all items out of a sole/nested wrapper subgroup into its parent, and ungrouping a sole child subgroup now carry over the original `ANY (OR)` / `ALL (AND)` combiner instead of resetting to `ALL (AND)`, while recursively pruning emptied nested wrapper groups and preserving accurate Modification History labels.

## [1.10.1] - 2026-12-06

### Changed
- **Unified Top-Bar Refresh (`↻ Refresh`)**: Renamed the top-bar `↻ Metadata` button to `↻ Refresh` and updated it to flush the server metadata/count cache, reload Immich filter options (People, Albums, Tags, Locations, Cameras), and immediately re-run the active Live Assets search.

### Added
- **Refresh Status Toast & Tests**: Added a live-region status toast (`#app-toast`) with success, warning, and error feedback indicating whether both metadata and search results refreshed (or metadata only when Smart Search has no query), along with Node unit test coverage in `web_tests/refresh.test.js`.

## [1.10.0] - 2026-12-02

### Added
- **Non-Destructive Query Inversion (`⇄ Invert`)**: Added a root-level **Invert** toggle that compiles the exact logical complement via De Morgan's laws and true-complement null handling (`{ eq: null }` included for nullable fields such as Country, State, City, Camera, Make, Lens, and Rating), complete with live status/warning banners, contradiction detection, `?invert=1` URL sync, Modification History tracking, and saved profile persistence (`invertQuery`).
- **Dedicated Profile Rename (`PATCH /api/profiles/{id}`)**: Added a standalone **✏️ Rename** action and dialog for saved profiles backed by `PATCH /api/profiles/{id}`, supporting arbitrary imported profile IDs while keeping unsaved draft filter edits intact.

## [1.9.0] - 2026-11-25

### Added
- **Smart Search Mode (`/api/search/smart`)**: Added a **✨ Smart Search** mode with a natural-language phrase input (`?q=` URL sync, profile persistence, and cURL/request preview) to run Immich CLIP semantic searches combined with rule-tree filters.
- **Additional Visual Builder Fields & Nullable Operators**: Added **Date Added** (`createdAt`), **Original Path** (`originalPath`), and **File Size** (`fileSizeInBytes` with `B`/`KB`/`MB`/`GB` units), plus **is empty / unknown** (`{ eq: null }`) and **is not empty** (`{ ne: null }`) operators for nullable string fields and ratings.
- **Profile JSON Export & Import**: Added **⇩ Export** and **⇧ Import** actions in the profile toolbar backed by `POST /api/profiles/import` for portable backup and sharing.
- **Optional HTTP Basic Auth Guard**: Added `server.auth_username` / `server.auth_password` (`PLAYGROUND_AUTH_USERNAME` / `PLAYGROUND_AUTH_PASSWORD`) to protect the UI, API, and media proxy while keeping `/healthz` accessible.
- **Frontend Unit Tests**: Added zero-dependency `node --test "web_tests/*.test.js"` coverage for the filter compiler, decompiler, and rule-tree grouping helpers, wired into `Makefile` and GitHub Actions CI.

### Changed
- **Non-Blocking Asset Counting**: Decoupled asset counting into `POST /api/search/count` so live thumbnails render immediately without waiting for paginated count sweeps on large libraries.

### Fixed
- **Date Upper-Bound Inclusion**: Date-only strings in `lte`, `gt`, and `takenBefore` now resolve to the end of the day (`23:59:59.999Z`) instead of midnight at the start of the day.
- **Compiler & Lossless Round-Trip**: Fixed `AND`-merging two `any` ID lists into an erroneous union (now expanded into exact `OR` pairs), preserved `0` values in `NumberFilter`/`NumberFilterNullable`, kept unrecognized fields or unsupported operators as editable raw JSON rules on **Apply to Tree**, and applied default type/visibility constraints per `OR` branch.
- **Multi-Account Timeline Ordering**: Preserved the requested `orderBy` sort order when merging Sorted Timeline results across multiple accounts instead of interleaving round-robin.
- **UI & Version Parity**: Synced sort, media toggles, and display limit changes to the URL and history, replaced the undefined `--bg-hover` CSS token, and aligned fallback versions across `main.go`, `Dockerfile`, and `Makefile` with `pyproject.toml` (guarded by `TestVersionFallbacksMatchPyproject`).

## [1.8.1] - 2026-11-20

### Changed
- **Asset Count Limit**: Increased the `CountAssets` pagination cap from `5,000` to `1,000,000` assets.

## [1.8.0] - 2026-11-20

### Added
- **Regroup Existing Conditions**: Each condition and subgroup now has a selection checkbox. With items selected, a sticky toolbar offers **Group into subgroup** (wraps the selection in a new subgroup at the deepest common level, keeping the first item's position) and **Move to…** (moves the selection into any existing group). Subgroups also get an **Ungroup** (`⇱`) button that moves their contents up to the parent. Groups left empty after a move are removed, and the Modification History labels these changes as *Grouped / Ungrouped / Moved conditions*.

## [1.7.0] - 2026-11-20

### Added
- **Keyboard Navigation & Chip Ergonomics**: Added `ArrowUp`/`ArrowDown`, `Escape`, `Backspace`, and safe `Enter` UUID selection for multi-select rule dropdowns, plus per-rule **Duplicate** (`⧉`) and **Clear** buttons.
- **Enhanced Asset Lightbox**: Added Prev/Next navigation (`←`/`→` keys and header buttons), favorite/rating/archived/description display, and one-click filter chips for country, city, camera, people, and tags.
- **Workspace & History Ergonomics**: Added session Undo/Redo for Custom Filter mode, collapsible Modification History panel, `Ctrl+S` save shortcut, dirty indicators (`• ` prefix and **Discard** button), `localStorage` theme persistence with cross-tab sync, and full URL state sync.

### Fixed
- **Filter Round-Trip & Date Bounds**: Fixed multi-operator field decompilation, same-operator array merging, stale `dateAfter`/`dateBefore` bounds on operator switch, and `rating` `0` preservation.
- **Profile Persistence & Sync**: Added atomic profile writes, corrupt-file protection, 50-entry history capping, offline deletion/sync reconciliation, and fixed the permanently disabled Save Profile submit button.
- **Metadata & Count Caching**: Added `GET /api/metadata` to preserve cache on account switches, 45s TTL caching for `CountAssets`, and fixed early pagination termination when pages have `< 1000` items.
- **UI & Versioning**: Fixed unstyled `#unsaved-profile-dialog`, undefined CSS variables, dialog light-dismiss fallback, `vv` version prefix duplication, and Load More cap at 200.

## [1.6.2] - 2026-11-17

### Added
- **App Logo**: Added a custom filter-themed SVG logo for the header and browser favicon.

## [1.6.1] - 2026-11-17

### Fixed
- **Profile Deletion Recovery**: Persist a deletion marker before removing server-backed profiles so stale browser copies are discarded after reload.
- **Offline Profile Sync**: Prefer newer server copies after a successful sync, even when browser storage could not clear its pending-sync copy.

## [1.6.0] - 2026-11-17

### Added
- **Manual Profile Saving**: Profile edits and history remain drafts until explicitly saved, with prompts to save, discard, or keep editing before switching profiles.
- **Browser-Only Save Recovery**: Profiles saved locally while the server is unavailable remain available after reload and can be synced later.
- **Detailed Modification History**: History entries explain filter additions, removals, value and operator changes, and logic changes.

## [1.5.0] - 2026-11-17

### Added
- **App Version and GitHub Link**: Display the application version and repository link in the website footer.

## [1.4.1] - 2026-11-17

### Fixed
- **Repeated Filter Conditions**: Preserve multiple conditions on the same field when compiling the visual rule tree to filter JSON.

## [1.4.0] - 2026-11-16

### Changed
- Consolidated `1.3.3` and `1.3.4` changes (per-profile undo/redo history, Save as Copy workflow, and persistent Docker profile storage) into a minor release.

## [1.3.4] - 2026-11-16

### Changed
- **Profile Copy Workflow**: Clarified the rename action and added an explicit Save as Copy flow for creating independent profile versions.

## [1.3.3] - 2026-11-16

### Added
- **Per-Profile Undo/Redo History**: Added a modification history panel with undo and redo controls, persisted with each saved profile.

### Changed
- **Docker Profile Persistence**: Configured the default Compose setup to store profiles and their history in a named volume.

## [1.3.2] - 2026-11-15

### Changed
- **Docker Persistence Documentation**: Clarified that the Immich metadata cache is in memory and added a named Docker volume for persistent saved search profiles.

## [1.3.1] - 2026-11-06

### Fixed
- **Live Assets Matching Count in Random Mode**: Enabled asset counting across all search modes (Random Sample and Sorted Timeline). Previously, `CountAssets` was bypassed during random sampling, defaulting the reported count to the display window limit (24) and falsely displaying "All 24 matching shown".
- **Asset Counting Performance & Memory**: Optimized `CountAssets` pagination probe parsing to read asset counts without deserializing redundant raw JSON payloads into memory, and raised per-user ceiling to 5,000 for accurate counts.
- **Frontend Count Badge & Pagination**: Updated Live Assets count badge to accurately display non-exact count boundaries (`+` suffix) and ensure the "Load More" button remains available whenever more matching assets exist.

## [1.3.0] - 2026-10-31

### Changed
- **Unified Account Configuration**: Replaced separate `api_key` configuration with a unified `accounts` mapping. Supported as both a map (`username: apiKey`) and single string shorthand (`accounts: "key"`) with full backward compatibility for legacy `api_key` and `IMMICH_API_KEY`.
- **Topbar Account Switcher**: Redesigned the topbar account control. Single-account environments now display an active identity badge (`👤 @user`), while multi-account environments feature a custom dropdown menu with live authentication status.

### Added
- **Connection & Accounts Dialog**: Added a topbar dialog reachable by clicking the connection status pill to view Immich server details, external URLs, and all configured accounts with per-account health indicators.
- **Interactive Asset Card Badges**: Account badges on gallery photos are now clickable, allowing instant one-click view isolation to any user's library.
- **Account-Aware cURL Snippets**: Code viewer cURL generation now contextually binds to the currently active account.

## [1.2.0] - 2026-10-31

Official public production release.

### Added
- **Changelog & Central Versioning**: Added `CHANGELOG.md` following Keep a Changelog standard and synchronized version tracking across `pyproject.toml` and `main.go`.
- **Public Repository Setup**: Updated all repository links, badges, Docker registry tags, and contribution guides for open-source release.

## [1.1.4] - 2026-10-31

### Fixed
- **Video Duration Unmarshaling**: Implemented `FlexibleDuration` to handle numeric millisecond durations from Immich video assets without JSON unmarshaling errors.
- **EXIF Timestamp Parsing**: Added `FlexibleTime` for robust parsing of non-standard camera EXIF date strings.
- **Search Race Conditions**: Stamped all live searches with monotonic sequence IDs (`searchSequenceId`) to prevent out-of-order responses from overwriting newer state.
- **Debounce Clashing**: Explicit searches now immediately clear pending debounced timers.
- **Dropdown Event Isolation**: Prevented DOM element detachment during multi-select chip selection from prematurely closing dropdown menus.
- **Performance Optimization**: Decoupled asset counting during random searches and used raw JSON message probe decoding for 10x faster metadata counting.

## [1.1.3] - 2026-10-31

### Changed
- **Results Toolbar Redesign**: Replaced technical "Random" vs "Metadata" labels with user-friendly **🎲 Random Sample** and **📅 Sorted Timeline** modes.
- **Contextual Action Bar**: Added dedicated controls for active mode: "Reshuffle Sample" button in Random mode, and labeled "Sort by:" dropdown with descriptive options in Sorted Timeline mode.

## [1.1.2] - 2026-10-31

### Fixed
- **Immich API v2 `orderBy` Validation**: Corrected `orderBy` schema to a single object (`{ "field": "...", "direction": "..." }`) as required by Immich Search API v2.
- **Sort Field Normalization**: Mapped sorting fields to valid Immich enums (`localDateTime`, `fileCreatedAt`, `rating`, `fileSizeInBytes`).

## [1.1.1] - 2026-10-31

### Changed
- **Profile Preset Streamlining**: Removed hardcoded default presets in favor of pure, custom user-defined search profiles.

## [1.1.0] - 2026-10-31

### Added
- **Search Profiles & Quick Switching**: Save filter trees, accounts, sort settings, and toggle options into named profiles.
- **Profiles Dropdown**: Fast switching between saved profiles directly from the top navigation bar.
- **Backend Profile Persistence**: Added `/api/profiles` REST endpoints with local JSON file storage and localStorage browser fallback.

## [1.0.0] - 2026-10-31

Initial standalone release of Immich Filter Playground.

### Added
- **Visual Rule Tree Designer**: Arbitrary nested `ALL (AND)` and `ANY (OR)` logic groups compiling to Immich Search API v2 `SearchFilter` JSON.
- **Dynamic Immich Metadata Autocomplete**: Autocompletes people, albums, tags, countries, states, cities, cameras, makes, and lenses directly from your Immich library.
- **Two-Way JSON Synchronization**: Real-time bi-directional sync between visual rule tree and raw filter JSON editor.
- **Request Payload & cURL Inspector**: Live inspection of API requests sent to Immich with ready-to-run copyable cURL commands.
- **Live Asset Gallery & Lightbox**: Embedded gallery showing live matching photos and videos with EXIF inspection modal.
- **Multi-Account Support**: Query individual user accounts or all accounts simultaneously.
- **Standalone Go Server**: Self-contained web server with zero external dependencies and embedded frontend assets.
- **Docker Support**: Multi-stage Dockerfile and Docker Compose configuration.
