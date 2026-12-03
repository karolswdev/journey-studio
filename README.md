# Journey Studio

[![CI](https://github.com/karolswdev/journey-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/karolswdev/journey-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node >= 20.11](https://img.shields.io/badge/node-%3E%3D20.11-brightgreen.svg)](package.json)

**Record, run, and visually review end-to-end journeys on your live web and iOS apps.**  
Journeys are plain JSON files committed in your repository — no proprietary cloud, no database, no lock-in.

---

## Why Journey Studio?

- **Visual authoring, Git-native files:** Interact with your live app inside the Studio; clicks, inputs, and element assertions become clean `*.journey.json` files diffed in Git.
- **One runner everywhere:** Recording, the Studio UI, CLI (`journey-studio run`), and `@playwright/test` (`registerJourneys`) execute through the exact same Playwright / iOS runner.
- **Built for Product, Engineering, and Design:** Developers inspect files, locators, and Playwright exports; PMs and designers review live storyboards, auto-generated screen galleries, navigation maps, and 60 fps motion films — and pin comments directly to GitHub issues.
- **Zero-infrastructure footprint:** Runs locally with Node 20.11+ and Playwright, or ships as a read-only static bundle / Docker container for team review.

```mermaid
flowchart LR
    A["1. Record Live\n(Browser or iOS Simulator)"] --> B["2. Plain JSON in Git\n(journeys/*.journey.json)"]
    B --> C["3. Run in CI\n(Playwright + JUnit + 60fps Film)"]
    C --> D["4. Team & Design Review\n(Screens, Map, Pins → GitHub Issues)"]
```

---

## Quick Start

### Try the bundled demo (no project required)

```sh
git clone https://github.com/karolswdev/journey-studio.git
cd journey-studio
npm ci && npm run build
npm run demo
```

### Run against any existing web app (zero config)

```sh
npx journey-studio http://localhost:3000
```

### Add to your repository

Requires **Node 20.11+** and Playwright in your project (`npm i -D playwright` + `npx playwright install chromium`, or local Chrome via `browser: { channel: "chrome" }`).

```sh
npx journey-studio init     # Creates journey.config.mjs and journeys/
npx journey-studio          # Opens the Studio UI
npx journey-studio run      # Runs all journeys headlessly (exits 1 on failure)
```

---

## One Tool, Three Perspectives

Switch views in the Studio top bar — every perspective reads and writes the exact same journey files:

| Perspective | Built For | What You Get |
| --- | --- | --- |
| **Product** | PMs & founders | Visual storyboards on real app screenshots, coverage & pass status, click-to-add checks, and frame-by-frame playback. |
| **Dev** | Engineers | File explorer, editable JSON steps, accessible locator inspector, live Playwright code export, and terminal run output. |
| **Designer** | Designers & QA | Auto-generated **Screens** gallery, **Map** of verified screen transitions, live **Style** token inspector (light/dark), and pinned review threads. |

---

## Example Journey

Journeys are concise, readable, and use durable accessible locators (`role`, `label`, `testId`, `ref`) plus `{{...}}` scenario variables:

```json
{
  "name": "Sign in with email and password",
  "setup": { "use": "shop", "preset": "signedOut" },
  "start": "/#/login",
  "steps": [
    { "action": "fill", "target": { "label": "Email" }, "value": "{{user.email}}" },
    { "action": "fill", "target": { "label": "Password" }, "value": "{{user.password}}" },
    {
      "action": "click",
      "target": { "role": "button", "name": "Sign in" },
      "expect": [
        { "type": "text", "text": "Shopping list" },
        { "type": "text", "text": "Signed in as {{user.name}}" }
      ]
    }
  ]
}
```

---

## Core Capabilities

- **Reusable Page & Dialog Definitions** — Run `npx journey-studio pages scan` to map pages, dialogs, and menus once; journeys reference `{ "ref": "login.email" }` and `pages check` catches locator drift in CI. → [Pages & Design Review](docs/PAGES-AND-REVIEW.md)
- **Declarative Scenarios & Seeding** — Separate test data (`journeys/starts/*.start.json`) from seeding hooks (`fromApp()`, `fromHttp()`, `fromCommand()`, `browserStorage()`, `signIn()`). Includes automatic leak cleanup, secret masking, and working examples in **Node, Python, Go, and .NET**. → [Scenarios & Starting Data](docs/SCENARIOS.md) · [App Contract](docs/APP-CONTRACT.md)
- **60 fps Film Recording** — Pass `--film` to capture constant-rate H.264/WebM video with synchronized step markers (`film.json`) and pointer/tap overlays to audit real animation smoothness. → [Film Recording](docs/FILM.md)
- **iOS Simulator Journeys** — Record, run, and film native/hybrid iOS apps with a single zero-dependency Swift UI-test agent (`ios/JourneyStudioAgent.swift`). → [iOS Guide](docs/IOS.md)
- **Read-Only Team Hosting & GitHub Sync** — Bundle journeys, captures, and git history (`journey-studio bundle`) and serve read-only via CLI or Docker (`journey-studio serve`) with role-based access and two-way GitHub issue sync. → [Team Hosting & Docker](docs/SERVING.md)
- **Smart Incremental Runs** — Automatically fingerprints journeys, scenarios, and git checkout state so unchanged passing journeys are reused locally (`--fresh` forces a full run). → [CLI & Configuration](docs/CONFIGURATION.md)

---

## CI Integration

Add Journey Studio to GitHub Actions (or any CI) in three lines:

```yaml
- run: npx playwright install --with-deps chromium
- run: npx journey-studio data check
- run: npx journey-studio run --junit journeys.xml
- run: npx journey-studio pages check
```

Or run every journey as native tests inside an existing `@playwright/test` suite:

```js
import { test } from "@playwright/test";
import { registerJourneys } from "journey-studio/playwright";

await registerJourneys(test);
```

---

## Documentation

| Guide | Covers |
| --- | --- |
| [Journeys & Authoring](docs/JOURNEYS.md) | File schema, actions, assertions, locator priority, Studio shortcuts, Playwright export |
| [Scenarios & Starting Data](docs/SCENARIOS.md) | Starting points, `{{key}}` pointers, `fromApp` / `fromHttp` / `fromCommand`, secret masking |
| [App Seeding Contract](docs/APP-CONTRACT.md) | Single-endpoint `GET` / `POST` / `DELETE` wire contract (`examples/stacks/` in 4 languages) |
| [Pages & Design Review](docs/PAGES-AND-REVIEW.md) | `pages scan` / `pages check`, Screens, Map, Style tokens, review threads & GitHub sync |
| [Team Hosting & Docker](docs/SERVING.md) | `bundle`, `serve`, `people`, roles, security model, and Docker deployment |
| [60 fps Film Recording](docs/FILM.md) | `--film`, `film.json` markers, ffmpeg setup, timing guarantees, benchmarks |
| [iOS Simulator Support](docs/IOS.md) | `JourneyStudioAgent.swift`, `ios` config, accessibility locators, simulator films |
| [CLI & Configuration](docs/CONFIGURATION.md) | Every CLI command, `run` flag, and `journey.config.mjs` option |
| [Architecture](docs/ARCHITECTURE.md) | Internal server, runner/driver seam, WebSocket/HTTP APIs, and on-disk layout |

---

## Current Limitations

- **Chromium only** for web journeys (one tab per journey).
- **No built-in recorder support** yet for file uploads, drag-and-drop gestures, or iframe-scoped locators (these can still be authored with `css` targets).
- **Live streaming** runs at ~15–25 fps for interactive authoring — use `--film` for true 60 fps motion inspection.
- **Retention:** `.journey-studio/runs/` keeps the latest 30 runs per journey (plus any run pinned to a review thread).

---

## Contributing & License

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup and commands, [AGENTS.md](AGENTS.md) for core engineering invariants, and [SECURITY.md](SECURITY.md) for vulnerability reporting.

Released under the [MIT License](LICENSE).
