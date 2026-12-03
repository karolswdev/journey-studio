# CLI & Configuration Reference

## CLI Commands

| Command | Description |
| --- | --- |
| `journey-studio [url]` | Open the Studio UI (pass a URL like `http://localhost:3000` for zero-config mode). |
| `journey-studio init` | Scaffold `journey.config.mjs` and a `journeys/` directory. |
| `journey-studio run [filter]` | Run journeys headlessly (exits `1` on failure). Filter by journey ID, folder, or substring. |
| `journey-studio list` | List all journeys in the project. |
| `journey-studio export <id>` | Export a journey as a standalone Playwright test. |
| `journey-studio pages scan` | Scan the live app and generate missing page/dialog/menu definitions. |
| `journey-studio pages check` | Verify declared page elements still exist (`--strict` fails on unreached/rule issues). |
| `journey-studio data check` | Seed and release every starting point to verify setups work end to end. |
| `journey-studio data release` | Clean up leftover seeded data from interrupted runs. |
| `journey-studio bundle --out <dir>` | Package journeys, captures, docs, and git history for read-only hosting. |
| `journey-studio serve` | Serve a read-only bundle for team review. |
| `journey-studio people <add\|list\|remove\|rekey>` | Manage personal access keys and roles for hosted/team Studio instances. |
| `journey-studio share <id>` | Export a single self-contained HTML review file (`--films` includes video). |

### Key `run` Flags

| Flag | Example / Effect |
| --- | --- |
| `--platform <web\|ios>` | Filter journeys by target platform. |
| `--viewport <list>` | Comma-separated viewport IDs (e.g. `--viewport desktop,phone`). |
| `--color-scheme <list>` | `light`, `dark`, or `light,dark` (runs full matrix). |
| `--motion <list>` | `full` or `reduced`. |
| `--film` | Capture 60 fps video (`film.mp4` + `film.json`). Also `--film-fps`, `--film-scale`, `--no-pointer`, `--no-gpu`. |
| `--fresh` | Ignore cached passing results and force a clean run of every matching journey. |
| `--headed` | Show the live browser window during execution. |
| `--junit <file>` | Write JUnit XML report for CI test summaries. |
| `--json <file>` | Write machine-readable JSON run results. |

### Smart Reuse (Skipping Unchanged Journeys)

`journey-studio run` fingerprints each passing run using the journey file, resolved scenario, viewport, theme/motion/film flags, and your repository's current checkout revision (`git HEAD` + uncommitted diff). Unchanged passing journeys are reused locally; pass `--fresh` to force re-execution. Configure scope with `revision: { paths: ["app", "api"] }`, a custom function/command, or `revision: false`.

---

## `journey.config.mjs` Reference

Use `defineConfig({ ... })` from `"journey-studio"` for full TypeScript/IDE autocomplete (`src/index.d.ts`).

| Option | Default | Description |
| --- | --- | --- |
| `baseURL` | *(required)* | Base URL of the running application under test. |
| `name` | Folder name | Project display name shown in the Studio UI. |
| `journeysDir` | `"journeys"` | Directory containing `*.journey.json`, `pages/`, and `starts/`. |
| `dataDir` | `".journey-studio"` | Disposable runtime output (runs, shots, threads). Add to `.gitignore`. |
| `webServer` | `undefined` | Auto-start your app when `baseURL` is unreachable: `{ command, url?, cwd?, env?, timeout? }`. |
| `viewports` | `desktop` (1280×800), `phone` (390×844) | Named viewports `{ id: { label, width, height, mobile?, deviceScaleFactor?, platform? } }`. First entry is default. |
| `setups` | `{}` | Scenario seeding & auth adapters. See [`SCENARIOS.md`](SCENARIOS.md). |
| `pages` | `{}` | Page scanning config: `routes`, `exclude`, `examples`, `offline`, `who`, `setup`, `sizes`. |
| `timeout` | `8000` | Default step and check timeout in milliseconds. |
| `testIdAttribute` | `"data-testid"` | HTML attribute used for `testId` locators. |
| `browser` | `{}` | `channel`, `executablePath`, `headless`, `locale`, `timezone`, `colorScheme`, `reducedMotion`, `initScript`, `camera` (`"denied"` \| `"fake"`), `origins`. |
| `screenshots` | `{}` | `hide: [css]` (remove overlays), `mask: [css]` (redact sensitive regions), `scale` (default `2`). |
| `capture` | `{}` | `film: true` or `{ enabled, fps, scale, quality, crf, pointer, hold, beat, quiet, network, animations, motion, gpu, encoder, ffmpeg }`. |
| `review` | Local | `{ access: "local" \| "team", origin?, github?: { repo, labels?, auto? } }`. |
| `reference` | `{}` | Existing project docs, links, briefs, and external captures shown in Designer views. |
| `revision` | Auto git | `{ paths: [...] }`, custom resolver, or `false` to disable run reuse. |
| `ios` | `undefined` | `{ bundleId, agent: { command, port }, deepLink(path), launch }`. See [`IOS.md`](IOS.md). |
| `server` | `127.0.0.1:4777` | `{ host, port, state, trustProxy }`. |
