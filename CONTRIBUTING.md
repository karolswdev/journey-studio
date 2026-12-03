# Contributing to Journey Studio

Thanks for your interest in contributing to Journey Studio!

## Prerequisites

- **Node.js 20.11+** (Node 22 recommended)
- **Chromium / Chrome** (or Playwright's bundled Chromium via `npx playwright-core install chromium`)
- **ffmpeg** (optional, required for `--film` recording tests)
- **Docker** (optional, required for running the multi-stack example suite in `examples/stacks/`)

## Local Setup

```sh
git clone https://github.com/karolswdev/journey-studio.git
cd journey-studio
npm ci
npm run build
```

## Common Commands

```sh
npm run build        # Build the React UI (ui/) into dist/ui
npm run typecheck    # Type-check the UI (ui/tsconfig.json)
npm run dev:ui       # Vite dev server on :4778 proxied to Studio on :4777
npm run demo         # Start the bundled shopping-list demo app and open the Studio
npm test             # Run the full node:test suite (set JOURNEY_BROWSER_CHANNEL="" to use Playwright Chromium)
```

- `src/` is plain ES modules with no build step — edit and restart.
- `ui/` is React + TypeScript — edit, run `npm run build`, and reload (or run `npm run dev:ui`).

## Architecture & Engineering Invariants

Before opening a non-trivial pull request, read:

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system architecture, runner/driver seam, WebSocket & HTTP APIs, and on-disk layout.
- [`docs/APP-CONTRACT.md`](docs/APP-CONTRACT.md) — the `fromApp` scenario seeding contract.
- [`AGENTS.md`](AGENTS.md) — core invariants and hard-won lessons for both human contributors and coding agents.

## Pull Request Checklist

1. Keep changes focused and well-scoped.
2. Run `npm run typecheck`, `npm run build`, and `npm test` locally before submitting.
3. Add or update tests under `test/` for behavioral changes.
4. Update `README.md`, `src/index.d.ts`, or `docs/` if you change configuration options, CLI flags, or the journey file format.
5. Never commit secrets, personal keys, or `.journey-studio/` runtime artifacts.
