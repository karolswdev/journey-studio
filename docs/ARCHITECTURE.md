# Architecture

Journey Studio is a local Node.js server (zero build step, ES modules) that drives Playwright or the iOS Simulator, streams live frames over WebSockets to a React + Vite UI, and stores everything as plain files. **No database.**

```mermaid
flowchart LR
    Repo["Your Repo\njourney.config.mjs\njourneys/*.journey.json"] <--> Server["Node Server (src/server.mjs)\njourneys · runs · reviews · accounts"]
    Server <-->|HTTP + WS| UI["React UI (dist/ui)\nProduct · Dev · Designer"]
    Server --> Web["Playwright Driver\n(Chromium)"] --> App["Your Web App"]
    Server --> iOS["iOS Driver\n(JourneyStudioAgent.swift)"] --> Sim["Your iOS App\n(Simulator)"]
```

## Module Map

### Core Server & Runner (`src/`)

| Module | Responsibility |
| --- | --- |
| `cli.mjs` | CLI entrypoint (`open`, `run`, `list`, `export`, `init`, `pages`, `data`, `bundle`, `serve`, `people`, `share`). |
| `server.mjs` | HTTP REST API (`/api/*`), static UI serving, WebSocket live sessions, and run queue (2 concurrent web / 1 iOS). |
| `runner.mjs` | Unified step/assertion executor (`performStep`, `performCheck`, `capture`, `settle`, `webDriver`, `runJourney`). |
| `session.mjs` | Live browser recording over WebSocket: resolves elements *before* dispatching input. |
| `locators.mjs` | In-page element inspection and accessible locator ranking (`role` → `label` → `testId` → `placeholder` → `text` → `css`). |
| `schema.mjs` | Journey schema validation, canonical normalization, and human descriptions (browser-safe — shared with `ui/`). |
| `scenario.mjs` | Scenario key-tree resolution (`{{path}}`), merging, and built-in field helpers (browser-safe). |
| `plugs.mjs` / `setups.mjs` | Setup lifecycle (`ready`, `seed`, `enter`, `release`), `fromApp`, `fromHttp`, `fromCommand`, leak ledger. |
| `pages.mjs` / `scan.mjs` | Page/dialog/menu definitions, live app crawling (`pages scan`), and drift verification (`pages check`). |
| `film.mjs` / `ios-film.mjs` | Optional 60 fps constant-rate video capture and `ffmpeg` encoding. |
| `ios.mjs` / `ios-session.mjs` | Talks to `ios/JourneyStudioAgent.swift` inside the iOS Simulator over localhost HTTP. |
| `journeys.mjs` / `runs.mjs` / `reviews.mjs` | Plain-file stores for journeys (with revision checks), run artifacts, and pinned review threads. |
| `accounts.mjs` / `github.mjs` / `bundle.mjs` | Role-based auth for hosted mode, `gh` CLI issue sync, and read-only bundle packaging. |
| `revision.mjs` / `export.mjs` / `playwright.mjs` | Git-based run fingerprinting, Playwright code export, and `registerJourneys(test)`. |

### UI (`ui/src/`)

- **Shell & Views:** `App.tsx`, `Library.tsx`, `Screens.tsx`, `Map.tsx`, `Style.tsx`, `Pages.tsx`, `Starts.tsx`, `Inbox.tsx`, `Settings.tsx`
- **Product Storyboard:** `story/Storyboard.tsx` (step playback, check overlays, pinned comments, inline edits)
- **Dev Editor:** `editor/` (`useEditor.ts`, `Editor.tsx`, `StepList.tsx`, `Stage.tsx`, `Inspector.tsx`, `Threads.tsx`, `FilmPlayer.tsx`) + `ide/Ide.tsx`

## Execution Flow

1. **Select driver:** `webDriver` (Playwright) or `iosDriver` (Swift simulator agent) — both implement the same interface (`prepare`, `open`, `perform`, `check`, `settle`, `capture`, `url`, `abort`, `close`, `vars`).
2. **Prepare state:** `begin()` validates scenario values, runs `ready()` + `seed()` (persisting the cleanup token to `.journey-studio/starts-open/`), and executes `enter()`.
3. **Execute steps:** Navigates to `start`, settles, captures `start.jpg`, then runs each step + its checks, capturing `<stepId>.jpg` and element maps.
4. **Clean up & persist:** Always runs `release(token)`, writes `run.json` to disk *before* broadcasting completion, and updates latest `shots/` on pass.

## On-Disk Layout

```text
journeys/                           # Committed to Git
├── **/*.journey.json               # Journey definitions
├── pages/*.page.json               # Reusable page/dialog/menu locators
└── starts/*.start.json             # Declarative scenario starting points

.journey-studio/                    # Git-ignored runtime artifacts
├── runs/<runId>/                   # run.json, step JPEGs, optional film.mp4 + film.json
├── shots/<journey>/                # Latest passing captures & element maps
├── reviews/                        # Pinned threads, comments, annotated frames
├── starts-open/                    # Active seed cleanup tokens (crash recovery)
└── trash/                          # Restorable deleted journeys
```

## Read-Only Hosted Mode (`journey-studio serve`)

Setting `serve: true` enables `server.readOnly` and `review.access: "team"`:
- No app server, no seeding, no live sessions, and Playwright is used only to render annotated screenshots for GitHub issues.
- All non-`GET` routes outside auth/threads/people return `403`.
- Persistent `--state` directory stores `accounts.json` and `reviews/` independently of deployed bundles.
