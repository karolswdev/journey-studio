<div align="center">

<img src="docs/assets/logo.svg" alt="Journey Studio logo" width="68" height="68" />

# Journey Studio

**Record, run, and visually review end-to-end journeys on your live web and iOS apps.**  
Plain JSON files in Git. One Playwright & iOS runner. Built for Product, Engineering, and Design.

[![CI](https://github.com/karolswdev/journey-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/karolswdev/journey-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-7c3aed.svg)](LICENSE)
[![Node >= 20.11](https://img.shields.io/badge/node-%3E%3D20.11-16a34a.svg)](package.json)
[![Playwright](https://img.shields.io/badge/Playwright-ready-2563eb.svg)](docs/JOURNEYS.md)
[![iOS Simulator](https://img.shields.io/badge/iOS-Simulator-111827.svg)](docs/IOS.md)

[Quick Start](#-quick-start) · [Live Film Showcase](#-see-a-real-run-in-motion) · [Three Perspectives](#-one-tool-three-perspectives) · [CI & Playwright](#-ci--playwright-drop-in) · [Docs](#-documentation)

<br />

<img src="docs/assets/hero-storyboard.webp" alt="Journey Studio Product Storyboard inspecting a real Pantrybot mobile journey with live assertion overlays and playback scrubber" width="100%" />

<sub><em>Journey Studio inspecting a real Pantrybot journey (<code>home/see-what-an-answer-found</code>) — every assertion is measured directly on the captured frame, with step-by-step playback, rail thumbnails, and live pass status.</em></sub>

</div>

---

## Why Journey Studio?

Most E2E tools force a tradeoff: either brittle code-only scripts that designers and PMs never read, or proprietary SaaS recorders locked behind a cloud paywall.

**Journey Studio gives you both — with zero database and zero lock-in:**

- **Record visually, store as plain Git JSON.** Click through your live app; every interaction becomes a clean, diffable `*.journey.json` file using durable accessible locators (`role`, `label`, `testId`, `ref`).
- **One runner everywhere.** Recording replay, the Studio UI, headless CLI (`journey-studio run`), and `@playwright/test` (`registerJourneys`) all execute the exact same runner.
- **Visual proof that doubles as Design Review.** Every run automatically populates a searchable **Screens** gallery, an auto-generated **Navigation Map**, live **Style** tokens, and **60 fps motion films** — with pinned comments that sync two-way with GitHub Issues.
- **Runs anywhere.** Local Node 20.11+ & Playwright on your laptop, GitHub Actions in CI, iOS Simulator on macOS, or a read-only Docker bundle hosted for your whole team.

---

## 🎬 See a Real Run in Motion

Pass `--film --color-scheme light,dark` to capture constant-rate **60 fps H.264/WebM recordings** with gliding pointer overlays, click ripples, and synchronized step markers (`film.json`) — proving that sheet springs, transitions, and dark mode actually feel right.

<div align="center">

| Light Mode (`--color-scheme light`) | Dark Mode (`--color-scheme dark`) |
| :---: | :---: |
| <img src="docs/assets/demo-film-light.gif" alt="Pantrybot food sheet journey recorded in light mode" width="280" /> | <img src="docs/assets/demo-film-dark.gif" alt="Pantrybot food sheet journey recorded in dark mode" width="280" /> |

<sub><em>Real recorded runs of Pantrybot's <code>motion/open-and-close-the-food-sheet</code> journey — both light and dark modes captured from a single command.</em></sub>

</div>

### The Exact Journey File That Drove Both Runs

```json
{
  "name": "Open and close the food sheet",
  "viewport": "promax",
  "setup": {
    "use": "kitchen",
    "preset": "empty",
    "values": {
      "items": [
        { "name": "Greek yogurt", "location": "fridge", "quantity": 2, "unit": "pots", "days": 2 },
        { "name": "Spinach", "location": "fridge", "quantity": 1, "unit": "bags", "days": 3 },
        { "name": "Cheddar", "location": "fridge", "quantity": 1, "unit": "blocks", "days": 9 }
      ]
    }
  },
  "start": "/inventory?view=date",
  "steps": [
    {
      "action": "click",
      "target": { "role": "button", "name": "Greek yogurt", "exact": false },
      "expect": [
        { "type": "visible", "target": { "testId": "inventory-food-sheet" } },
        { "type": "visible", "target": { "testId": "food-sheet-opened" } }
      ]
    },
    {
      "action": "click",
      "target": { "testId": "food-sheet-opened" },
      "expect": [{ "type": "text", "text": "Opened" }]
    },
    {
      "action": "click",
      "target": { "role": "button", "name": "Close", "exact": true },
      "expect": [{ "type": "hidden", "target": { "testId": "inventory-food-sheet" } }]
    }
  ]
}
```

### Example CLI Run Output

```text
$ npx journey-studio run motion/open-and-close-the-food-sheet --film --viewport promax --color-scheme light,dark

  ✓ motion/open-and-close-the-food-sheet  [promax · light]   passed  3 steps   7.6s film (58 fps · 1.2 MB)
  ✓ motion/open-and-close-the-food-sheet  [promax · dark]    passed  3 steps   7.6s film (59 fps · 1.2 MB)

  2 passed · 0 failed  (artifacts → .journey-studio/runs/)
```

---

## ✨ One Tool, Three Perspectives

Flip between **Product**, **Dev**, and **Designer** views in the top bar — every view reads and writes the exact same Git-tracked files.

### 1. Dev Mode — Steps, JSON, Generated Playwright & Live Inspector

Edit steps, inspect accessible locators, switch directly to raw `.journey.json` or generated `.spec.mjs` Playwright code, and resume live recording from any step.

<img src="docs/assets/dev-ide.webp" alt="Journey Studio Dev IDE showing step tree, Preview/JSON/Playwright tabs, live screen highlight, and step inspector" width="100%" />

### 2. Product Storyboards — Visual Proof Anyone Can Read

Every passing step proves itself on a real screenshot with assertion overlays (including transient toasts, hidden elements, and scrolled regions) — no deciphering test logs.

<img src="docs/assets/storyboard-freeze.webp" alt="Journey Studio Product Storyboard verifying a transient toast and updated inventory list in Pantrybot" width="100%" />

### 3. Designer Suite — Screens, Auto-Generated Map & Live Style Tokens

Zero manual Figma screenshot updates. Journey Studio builds a live screen catalog, navigation graph, and light/dark design-token sheet straight from your running app.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/designer-screens.webp" alt="Auto-captured Screens gallery showing 51 pages and 50 dialogs across desktop and mobile" width="100%" />
      <br />
      <strong>Screens Gallery</strong> — Every page, dialog &amp; menu auto-captured across desktop and mobile, ready for pinned review comments.
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/designer-map.webp" alt="Auto-generated Navigation Map connecting 72 verified Pantrybot journeys" width="100%" />
      <br />
      <strong>Navigation Map</strong> — Auto-generated graph of every verified journey transition and unreached screen. Nothing drawn by hand.
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/designer-style.webp" alt="Live Style token inspector showing 161 colour ramps read straight from the running app" width="100%" />
  <br />
  <sub><strong>Live Style Tokens</strong> — CSS custom properties, color ramps, radii, shadows, and typography read directly from your running app in Light and Dark mode.</sub>
</p>

---

## 🚀 Quick Start

### 1. Try the Bundled Demo (30 seconds, zero setup)

```sh
git clone https://github.com/karolswdev/journey-studio.git
cd journey-studio
npm ci && npm run build
npm run demo
```

### 2. Point at Any Running Web App (zero config)

```sh
npx journey-studio http://localhost:3000
```

### 3. Add to Your Project

Requires **Node 20.11+** and Playwright (`npm i -D playwright && npx playwright install chromium`, or local Chrome via `browser: { channel: "chrome" }`).

```sh
npx journey-studio init     # Scaffolds journey.config.mjs and journeys/
npx journey-studio          # Opens the Studio UI
npx journey-studio run      # Runs all journeys headlessly (exits 1 on failure)
```

---

## 🧩 Built for Real-World Apps

| Capability | What It Solves | Guide |
| --- | --- | --- |
| **Page & Dialog Definitions** | Define `{ "ref": "login.email" }` once; `pages scan` crawls your app and `pages check` catches locator drift in CI. | [Pages & Review](docs/PAGES-AND-REVIEW.md) |
| **Declarative Scenarios** | Separate test data (`journeys/starts/*.start.json`) from seeding hooks (`fromApp`, `fromHttp`, `fromCommand`, `browserStorage`). Ships runnable examples in **Node, Python, Go, and .NET**. | [Scenarios](docs/SCENARIOS.md) · [App Contract](docs/APP-CONTRACT.md) |
| **60 fps Film Capture** | Audit real animation timing and transitions frame by frame (`←` `→`, 0.25×–1×) with synchronized `film.json` step markers. | [Film Recording](docs/FILM.md) |
| **Native iOS Simulator** | Record, run, and film iOS apps using a single zero-dependency Swift UI-test agent (`ios/JourneyStudioAgent.swift`). | [iOS Guide](docs/IOS.md) |
| **Read-Only Team Hosting** | Package journeys, captures, docs, and 60 days of git history into a read-only bundle or Docker image with role-based keys and two-way GitHub Issue sync. | [Team Hosting](docs/SERVING.md) |
| **Smart Incremental Reuse** | Fingerprints journey + scenario + git checkout so unchanged passing journeys are reused locally (`--fresh` forces a full run). | [CLI & Config](docs/CONFIGURATION.md) |

---

## ⚙️ CI & Playwright Drop-In

Run data validation, headless journeys, and locator drift checks in GitHub Actions:

```yaml
- run: npx playwright install --with-deps chromium
- run: npx journey-studio data check
- run: npx journey-studio run --junit journeys.xml
- run: npx journey-studio pages check
```

Or drop every journey directly into an existing `@playwright/test` suite:

```js
import { test } from "@playwright/test";
import { registerJourneys } from "journey-studio/playwright";

await registerJourneys(test);
```

---

## 📚 Documentation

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
- **No built-in recorder actions** yet for file uploads, drag-and-drop gestures, or iframe-scoped locators (these can still be authored with `css` targets).
- **Live preview streaming** runs at ~15–25 fps for authoring — pass `--film` for true 60 fps motion inspection.
- **Run retention** keeps the latest 30 runs per journey (plus any run pinned to a review thread).

---

## Contributing & License

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, [AGENTS.md](AGENTS.md) for core engineering invariants, and [SECURITY.md](SECURITY.md) for vulnerability reporting.

Released under the [MIT License](LICENSE).
