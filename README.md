<div align="center">

<img src="docs/assets/logo.svg" alt="Journey Studio logo" width="68" height="68" />

# Journey Studio

**Visual E2E testing, 60 fps motion proof, and design review — straight from your live web & iOS apps.**  
Plain JSON in Git · One Playwright & iOS runner · Zero database

[![CI](https://github.com/karolswdev/journey-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/karolswdev/journey-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-7c3aed.svg)](LICENSE)
[![Node >= 20.11](https://img.shields.io/badge/node-%3E%3D20.11-16a34a.svg)](package.json)
[![Playwright](https://img.shields.io/badge/Playwright-ready-2563eb.svg)](docs/JOURNEYS.md)
[![iOS Simulator](https://img.shields.io/badge/iOS-Simulator-111827.svg)](docs/IOS.md)

[See It in Action](#-see-it-in-action) · [60 fps Films](#-true-60-fps-light--dark-films) · [Three Views](#-three-views-one-source-of-truth) · [Quick Start](#-quick-start) · [CI & Playwright](#-ci--playwright) · [Docs](#-documentation)

<br />

<img src="docs/assets/hero-storyboard.webp" alt="Journey Studio Product Storyboard inspecting a real mobile journey with live visual assertion overlays and scrubber" width="100%" />

</div>

---

## Core Ideas

- **Visual authoring for non-engineers** — PMs, designers, and QA click through the live app, point at visual assertions, and hit **Run** without writing a line of code.
- **Zero-DB, Git-native files** — Every journey (`*.journey.json`), page map, and starting scenario is plain, diffable JSON in your repo. No SaaS, no database, no lock-in.
- **Language-agnostic 3-verb seeding** — Seed test data in **any language** (Node, Python, Go, .NET, Ruby, Java) behind one token-protected `GET` / `POST` / `DELETE` `/__scenario` endpoint. Journey Studio never touches your database.
- **One runner everywhere** — Live recording, Storyboards, headless CI (`journey-studio run`), `@playwright/test` (`registerJourneys`), and native iOS Simulator all run the exact same engine.

---

## ⚡ See It in Action

### 1. Design & Record Real Tests on the Fly

Click through your live app, point at elements to add visual assertions, and hit **Run** — every step proves itself on a captured frame with durable accessible locators (`role`, `label`, `testId`, `ref`).

<div align="center">
  <img src="docs/assets/demo-record-and-run.gif" alt="Recording steps live in Journey Studio, picking a visual assertion on Blueberries, and hitting Run to watch every check turn green" width="100%" />
</div>

### 2. Visual Design & Product Review → GitHub Issue

Pin or box any element on an auto-captured screen, discuss in-thread, and send straight to a GitHub issue with the annotated screenshot attached — open/close status syncs two-way.

<div align="center">
  <img src="docs/assets/demo-review-to-github.gif" alt="Drawing an annotated mark on a captured screen, posting a design comment and reply, and sending directly to a synced GitHub issue" width="100%" />
</div>

---

## 🎬 True 60 fps Light & Dark Films

One command captures constant-rate **60 fps H.264/WebM films** with gliding pointers, click ripples, and `film.json` step markers — inspect sheet springs, transitions, and dark mode frame by frame.

```sh
npx journey-studio run motion/open-and-close-the-food-sheet --film --viewport promax --color-scheme light,dark
```

<div align="center">

| Light Mode (`--color-scheme light`) | Dark Mode (`--color-scheme dark`) |
| :---: | :---: |
| <img src="docs/assets/demo-film-light.gif" alt="60 fps journey film recorded in light mode" width="280" /> | <img src="docs/assets/demo-film-dark.gif" alt="60 fps journey film recorded in dark mode" width="280" /> |

</div>

---

## ✨ Three Views, One Source of Truth

Flip between **Product**, **Dev**, and **Designer** views in the top bar — every view reads and writes the same Git-tracked files.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dev-ide.webp" alt="Dev IDE with step tree, JSON and Playwright tabs, live preview, and inspector" width="100%" />
      <br />
      <strong>Dev Mode</strong> — Step tree, raw <code>.journey.json</code>, generated Playwright <code>.spec.mjs</code>, and live locator inspector.
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/storyboard-freeze.webp" alt="Product Storyboard verifying transient toasts and assertions on real screenshots" width="100%" />
      <br />
      <strong>Product Storyboards</strong> — Frame-verified assertions (including transient toasts &amp; scrolled views) anyone can read.
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/designer-screens.webp" alt="Auto-captured Screens gallery across desktop and mobile" width="100%" />
      <br />
      <strong>Screens Gallery</strong> — Every page, dialog &amp; menu auto-captured across viewports, ready for pinned review comments.
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/designer-map.webp" alt="Auto-generated Navigation Map connecting verified journeys" width="100%" />
      <br />
      <strong>Navigation Map</strong> — Auto-generated graph of every verified transition and unreached screen. Nothing drawn by hand.
    </td>
  </tr>
</table>

<div align="center">
  <img src="docs/assets/designer-style.webp" alt="Live Style token inspector reading CSS custom properties and color ramps directly from the running app" width="100%" />
  <sub><strong>Live Style Tokens</strong> — CSS custom properties, light/dark color ramps, radii, shadows, and typography read straight from your running app.</sub>
</div>

---

## 🚀 Quick Start

**Try the bundled demo in 30 seconds:**

```sh
git clone https://github.com/karolswdev/journey-studio.git && cd journey-studio
npm ci && npm run build
npm run demo
```

**Or point at any running web app (zero config):**

```sh
npx journey-studio http://localhost:3000
```

**Or add to your repo** *(requires Node 20.11+ & Playwright/Chrome)*:

```sh
npx journey-studio init   # Scaffolds journey.config.mjs + journeys/
npx journey-studio        # Launches the Studio UI
npx journey-studio run    # Runs all journeys headlessly
```

---

## ⚙️ CI & Playwright

Run data checks, headless journeys, and locator drift checks in GitHub Actions:

```yaml
- run: npx playwright install --with-deps chromium
- run: npx journey-studio data check
- run: npx journey-studio run --junit journeys.xml
- run: npx journey-studio pages check
```

Or drop every journey straight into an existing `@playwright/test` suite:

```js
import { test } from "@playwright/test";
import { registerJourneys } from "journey-studio/playwright";

await registerJourneys(test);
```

---

## 📚 Documentation

| Guide | Covers |
| --- | --- |
| [Journeys & Authoring](docs/JOURNEYS.md) | Schema, actions, assertions, locator priority, shortcuts, Playwright export |
| [Scenarios & Starting Data](docs/SCENARIOS.md) | `*.start.json`, `{{key}}` pointers, `fromApp` / `fromHttp` / `fromCommand`, secret masking |
| [App Seeding Contract](docs/APP-CONTRACT.md) | Language-agnostic `GET` / `POST` / `DELETE` `/__scenario` contract (Node, Python, Go, .NET examples) |
| [Pages & Design Review](docs/PAGES-AND-REVIEW.md) | `pages scan` / `pages check`, Screens, Map, Style tokens, threads & GitHub sync |
| [60 fps Film Recording](docs/FILM.md) | `--film`, `film.json` markers, ffmpeg setup, timing guarantees |
| [iOS Simulator](docs/IOS.md) | Zero-dependency Swift UI-test agent (`ios/JourneyStudioAgent.swift`) & simulator films |
| [Team Hosting & Docker](docs/SERVING.md) | Read-only `bundle` & `serve`, role-based keys, Docker deployment |
| [CLI & Configuration](docs/CONFIGURATION.md) | Every CLI command, flag, and `journey.config.mjs` option |
| [Architecture](docs/ARCHITECTURE.md) | Server, runner/driver seam, WebSocket/HTTP APIs, on-disk layout |

---

## Contributing & License

See [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and [SECURITY.md](SECURITY.md). Released under the [MIT License](LICENSE).
