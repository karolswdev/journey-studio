# 60 fps Film Recording

Capture a continuous, constant-frame-rate video (`film.mp4` or `.webm`) with synchronized step markers (`film.json`) for any web or iOS journey run. Review animations, sheet physics, and transitions frame by frame (`←` `→`, `0.25×`–`1×`) in the Studio player.

Film recording is opt-in and never alters step screenshots or unfilmed runs.

## Quick Start

```sh
# Film one journey
npx journey-studio run checkout/pay --film

# Film a viewport × theme matrix in one command
npx journey-studio run checkout/pay --film --viewport promax --color-scheme light,dark

# Film an iOS Simulator journey
npx journey-studio run checkout/pay --platform ios --film
```

Or enable for all runs in `journey.config.mjs`:

```js
capture: { film: { enabled: true } }
```

**Prerequisite:** `ffmpeg` on `PATH` (`brew install ffmpeg`, `sudo apt-get install ffmpeg`, or `winget install ffmpeg`). Without H.264 encoders, falls back to Playwright's bundled ffmpeg (WebM).

## Output Files

Saved alongside step screenshots in `.journey-studio/runs/<runId>/`:

| File | Contents |
| --- | --- |
| `film.mp4` *(or `film.webm`)* | Constant 60 fps H.264/WebM recording at configured pixel density. |
| `film.json` | Synchronized step markers (`startMs`, `endMs`, `status`, `title`) + metadata (`fps`, `width`, `height`, `durationMs`). |

The CLI also prints duration, file size, and actual captured `movingFps` while elements are in motion.

## Settings (`capture.film` / CLI)

| Option / CLI Flag | Default | Purpose |
| --- | --- | --- |
| `fps` / `--film-fps` | `60` | Output frame rate |
| `scale` / `--film-scale` | Viewport DPR | Recording pixel density |
| `crf` / `quality` | `18` / `90` | x264 quality / captured JPEG quality |
| `pointer` / `--no-pointer` | `true` | Gliding cursor, click ripples, and typing overlay (secrets masked) |
| `hold`, `beat` | `1200`, `350` | End hold and pause between steps (ms) |
| `quiet`, `network`, `animations` | `250`, `1500`, `3000` | Smart settling thresholds (ms) |
| `motion` / `--motion` | `"full"` | `"full"` or `"reduced"` |
| `gpu` / `--no-gpu` | `"auto"` | GPU rendering (default on macOS for 60 fps at 3×) |
| `encoder`, `ffmpeg` | `"auto"` | Override encoder or ffmpeg binary (`JOURNEY_FFMPEG`) |

## How It Works (The Short Version)

- **Real timing, no speedups:** Chromium's CDP screencast (or `xcrun simctl io recordVideo` on iOS) captures every painted frame with its real timestamp and maps frames onto constant 1/60s slots — a 220 ms transition takes 220 ms in the film.
- **Zero screenshot flicker:** Recording pauses automatically while step screenshots, scroll captures, and element maps are taken, so the final video plays seamlessly.
- **Natural pacing:** Waits for network quiet, fonts, and running animations to finish naturally instead of hard-coded sleeps.
- **Privacy preserved:** Secret fields render as `••••••••`, and `screenshots.hide` / `screenshots.mask` apply to films too.
- **Sharing:** Pass `--films` to `journey-studio bundle` or `journey-studio share <id>` to include video (omitted by default to keep bundles small).

## Limits

- Quick runs inside a reused Studio browser are never filmed (use **Run** or CLI `--film`).
- Captures the journey's active tab only (popups/new tabs are not filmed).
- On headless Linux CPU runners at 3× density, expect ~30–45 `movingFps` unless a GPU is available.
