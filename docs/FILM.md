# 60 fps Film Recording

Journey Studio can record a continuous, constant-frame-rate video (`film.mp4` or `.webm`) alongside step markers (`film.json`) for any web or iOS journey run — so reviewers can scrub animations, transitions, and sheet physics frame by frame (`←` `→`, 0.25×–1×) in the Studio player.

Film capture is opt-in and never alters step screenshots or unfilmed runs.

## Usage

```sh
# Film a single journey
npx journey-studio run checkout/pay --film

# Film across viewports and themes
npx journey-studio run --film --viewport phone --color-scheme light,dark
```

Or enable by default in `journey.config.mjs`:

```js
capture: { film: { enabled: true } }
```

Requires `ffmpeg` on `PATH` (e.g. `brew install ffmpeg` or `sudo apt-get install ffmpeg`; falls back to Playwright's bundled ffmpeg for WebM). Outputs live in `.journey-studio/runs/<runId>/film.mp4` and `film.json`.

## Settings (`capture.film` / CLI)

| Option / Flag | Default | Description |
| --- | --- | --- |
| `fps` / `--film-fps` | `60` | Output frames per second |
| `scale` / `--film-scale` | Viewport DPR | Output pixel density |
| `quality` | `90` | Captured JPEG frame quality |
| `crf` | `18` | x264 quality (lower = sharper) |
| `pointer` / `--no-pointer` | `true` | Render gliding pointer, click ripples, and typing overlay (secrets masked) |
| `hold`, `beat` | `1200`, `350` | End hold and inter-step pause (ms) |
| `quiet`, `network`, `animations` | `250`, `1500`, `3000` | Settling thresholds (ms) |
| `motion` / `--motion` | `"full"` | `"full"` or `"reduced"` |
| `gpu` / `--no-gpu` | `"auto"` | Hardware rendering (enabled by default on macOS for 60 fps at 3×) |
| `encoder`, `ffmpeg` | `"auto"` | Explicit encoder or `ffmpeg` binary path (`JOURNEY_FFMPEG`) |

## Design

**Capture.** Chromium's screencast (`Page.startScreencast` over a CDP session on the run's page) sends a JPEG each time the compositor produces a frame, with the time it was produced. Each frame is acknowledged at once and written untouched to a temporary folder; nothing is decoded during the run.

- The screencast is the size of the browser's surface, which in headless Chromium is the viewport in CSS pixels whatever `deviceScaleFactor` the context emulates. A filmed run therefore launches a browser of its own with `--force-device-scale-factor=<scale>`; the surface is then the viewport at that density (440×956 at 3 gives 1320×2868 frames). The page's own `devicePixelRatio` is still the context's, and `page.screenshot()` (the step pictures) is unchanged.
- On macOS the filmed browser draws with the graphics card (`--enable-gpu --use-gl=angle --use-angle=metal`). Headless Chromium's software renderer keeps up with 60 frames a second at 2× but not at 3× (measured below). `capture.film.gpu: false` or `--no-gpu` turns this off; elsewhere it is off unless `gpu: true`. The step pictures of a filmed run are then drawn by the graphics card too: measured against software drawing on the same page, PSNR 57 dB (not bit-identical, not visibly different).

**Constant rate from variable frames.** At the end of the run, `slots()` decides for every 1/fps of the film which captured frame it shows: the last one produced at or before that moment. Frames are piped to ffmpeg (`image2pipe`, MJPEG in) in that order at a fixed input rate, a frame repeated as many times as it stayed on screen. Times are real, so motion keeps its duration: the test `a 220 ms transition takes 220 ms in the film` measures a 220 ms linear slide frame by frame (13 positions, 217 ms between first and last moved frame).

**Encoder.** `findEncoder()` asks each ffmpeg it can find for its encoders: `capture.film.ffmpeg` or `JOURNEY_FFMPEG` if named (then only that one), else `ffmpeg` on the PATH, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, else Playwright's download (`ms-playwright/ffmpeg-*`). It prefers `libx264` (H.264 High, CRF 18, `-tune animation`, `+faststart`), then `h264_videotoolbox`, `libopenh264`, then `libvpx-vp9` / `libvpx` into WebM (Playwright's own ffmpeg has only VP8). Colour: Chromium's JPEGs are full-range BT.601; they are converted to studio-range BT.709 4:2:0 and tagged so (`colorprim/transfer/colormatrix` in the H.264 stream). Measured on flat areas of a dark film against the step picture of the same moment: within 1 to 2 levels per channel. No encoder: `run --film` stops before running anything, with the install hint; the Studio records `filmError` on the run and runs it without a film.

**Pacing without the stall.** A run without a film waits `settle()` after each step: network idle up to 1.2 s, then until nothing moves (finishing animations early). A filmed run waits `filmSettle()` instead:

1. `domcontentloaded`;
2. the network quiet for `quiet` (250 ms) by its own request count, at most `network` (1.5 s); WebSockets and event streams are not counted;
3. fonts ready, and every running animation or transition that will end within `animations` (3 s) at its natural end. One that runs longer (an undo toast's countdown) is how the page is and is not waited for; animations are never finished early;
4. `still()`, the same test the marks rely on (rule 27), which then has nothing left to end;
5. a `beat` (350 ms) so a viewer sees the result.

Before each step acts, the pointer glides to the control (320 ms); a value being typed is shown being typed (40 ms a character, at most 900 ms). That is the only time a filmed run spends that a plain run does not, apart from the hold at the end and encoding.

**Stills.** The step pictures are taken exactly as in a plain run (`capture()`, with masks, the private style, animations disabled). Around them, and around everything else the runner does that a person would not see (measuring marks before and after the picture, scrolling to pictures of checks further down, mapping the page), the film is paused: `Timeline` leaves that span out of the film, and frames produced during it are dropped, except the last one, which is the page as it is when the film goes on. The page was still when the pause began, so the cut is invisible; an endless animation (a spinner) can jump. The pointer is hidden during the pause, so it is never in a picture.

**The pointer.** One custom element (`journey-film-pointer`) at the end of `<html>`, with a closed shadow root, `pointer-events: none`, no role, `aria-hidden`. It is moved by `requestAnimationFrame`, not by animations, so the settle never waits for it and `still()` never ends it. It follows real `pointermove`/`pointerdown` events (a ripple where each press lands) and is told by the runner where the next step will act (`approach`). Secrets: a fill whose value uses a secret is shown as eight dots; secret fields are drawn as dots in the film by the same style the pictures use (kept up to date from `input` events), and `screenshots.hide`/`mask` apply.

**Markers.** `film.json` beside the film: `{ version, journey, run, viewport, colorScheme?, fps, width, height, durationMs, start, steps: [{ index, id, title, status, startMs, endMs, error? }] }`. A step starts in the film when it starts acting and ends when its result has settled; the time its pictures took is not in the film, so one step's end is the next one's start. Steps never reached have no marker.

**Run record.** `run.film`: `{ file, markers, fps, width, height, durationMs, bytes, codec, encodeMs, frames, received, captureBytes, left, movingFps, missed, worstMs }`. `left` is how many milliseconds of picture-taking were left out; `movingFps` is how many of the film's slots got a frame of their own while something moved; `missed` the slots that repeated a frame then. Under heavy load (several browsers at once, as in the package's own test run) headless Chromium sometimes sends screencast frames smaller than asked for (seen at 0.7 of the size); each frame's size is read from its JPEG header, every frame is scaled to the film's size, and the run says how many came small (`shortFrames`, `smallestFrame`; the CLI prints it). An iPhone run's `film` has `source: "simctl recordVideo"`, `rawBytes`, `taps`, `startOffsetMs` (from the recording's start to the film's), and `movingFps`/`missed`/`worstMs` from the recording's own frame times. A run that asked for a film and could not have one has `filmError` instead.

## Measured

M2 Max, macOS, Playwright `chromium-headless-shell`, driving a Next.js (`next dev` with Turbopack) web app under heavy machine load (load average ~20); earlier measurements on a quieter machine with a similar page gave 59.7, 59.3, 60.0 and 60.0 fps with the graphics card.

Frame rate the film really captured while something moved (sign-in page with a synthetic sliding block, 4 s each through `recordFilm`):

| Viewport | Film | Graphics card | Software (`--no-gpu`) |
| --- | --- | --- | --- |
| 390×844 at 3× | 1170×2532 | 58.9 fps | 43.4 fps |
| 440×956 at 3× | 1320×2868 | 57.9 fps | 29.6 fps |
| 1440×900 at 1× | 1440×900 | 59.6 fps | 60.0 fps |
| 1440×900 at 2× | 2880×1800 | 50.9 fps | 48.0 fps |

The film itself is always 60 fps (`fps`); a slot the capture missed repeats the frame before it, so timing stays true and only smoothness suffers. Nothing lowers the rate silently: the CLI prints the rate captured while moving for each film, and the run record keeps `movingFps`, `missed` and `worstMs`.

Three real-world app journeys filmed at `440×956@3` (dark and light, same machine and load). All passed, and the same six runs without `--film` passed with identical step and check results:

| Journey | Plain run | Filmed run | Film | Size | MB a minute | While moving | Left out | Encode |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Short flow (dark / light) | 4.7 / 4.6 s | 24.0 / 19.1 s | 7.4 / 7.3 s | 1.0 / 1.2 MB | 8 / 10 | 52 / 54 fps | 3.7 / 3.4 s | 11.0 / 7.2 s |
| Medium flow (dark / light) | 6.6 / 5.8 s | 25.4 / 21.8 s | 8.5 / 7.8 s | 2.0 / 2.0 MB | 14 / 15 | 53 / 55 fps | 5.1 / 3.9 s | 10.9 / 9.1 s |
| Longer flow (18 steps) | 23.3 / 23.7 s | 69.4 / 64.2 s | 27.6 / 28.0 s | 4.9 / 5.1 MB | 11 / 11 | 56 / 55 fps | 5.7 / 5.6 s | 29.6 / 29.6 s |

So at 1320×2868 a film is about 8 to 15 MB a minute. A filmed run takes roughly 3 to 5 times a plain one on a busy machine: the film's own length (paced like a person), its own browser, the pictures, and encoding (`encodeMs`, a third to a half of the extra). A frame-by-frame look at the films: the pointer glides to each control and ripples where it presses; card exits, toast slides and count updates are each spread over many frames; each step's marker begins with the pointer setting off for its control.

## iPhone journeys

The same switch films an iPhone journey (`--film`, `capture.film`), into the same contract: `film.mp4` (H.264, 60 fps), `film.json` with the same markers, `run.film` in the run record, the same player in the Studio. `src/ios-film.mjs`:

- **Capture.** `xcrun simctl io <udid> recordVideo --codec=h264 --force` on the booted simulator (the one named by `IOS_JOURNEY_DEVICE` if several are booted), started once the app has launched. Its "Recording started" line, which simctl writes once the first frame has been processed, is the recording's zero. It writes a variable-rate QuickTime file and finalises it only on SIGINT.
- **Always stopped.** At the end of the run, on a failure (the failure is filmed), on cancel, when the driver closes, and when the process exits (a hook sends SIGINT to every recorder still running). A recorder that has not exited 15 s after SIGINT is killed and the run says the film could not be made. A recorder that does not start within 20 s, or exits first, leaves the run without a film (`filmError`), never failed.
- **The film.** `filmFilter()`: the recording is made constant-rate on its own clock from its zero (`fps=60:start_time=0`), so a screen that did not change keeps its time (simctl writes a frame only when something changed); then cut to where the start screen was asked for (`trim`, never by seeking the input: that started the film at the next change and pulled everything after it early, by 1.3 to 1.5 s in the first real films); the spans the runner spent on pictures cut out (`select`, then `setpts=N/60/TB`); held to its full length (`tpad`); encoded with the same encoder settings as a browser film (`outputArgs`). This needs an ffmpeg with `fps`, `trim`, `select`, `setpts`, `overlay`, `tpad` (Homebrew's has them); Playwright's does not, and the run says so.
- **Pacing.** A plain iPhone run waits a fixed 700 ms after each step and 900 ms after opening a screen. A filmed one has no fixed wait: after opening a screen, after each step and before each picture it waits for the screen to hold still, pictures of the simulator's screen (`simctl io screenshot --type=bmp`) compared until two in a row match (a blinking caret is below the threshold), at most `animations` (3 s). Finding a control before acting is the agent's own wait for it, as in a plain run.
- **Touches.** The simulator draws no touches into its recording (Simulator.app's "Show single touches" draws them in its own window, which `recordVideo` does not capture, and it is a setting of the person's machine; not tried further). So each tap is drawn onto the film in the encode pass, at the centre of the box the agent reports it tapped, `TAP_LEAD_MS` (220 ms) before the agent answered: a dot and a ripple in four steps over 520 ms. Nothing is drawn in the app. The 220 ms is calibrated from one measured tap (a segmented control began to move about 150 ms before a dot drawn 60 ms before the answer); in the final films the dot first appeared 50 to 100 ms after the tapped control began to move, so it reads as the touch, slightly late. An app that stays busy after a tap answers later and its dot lands later. Typed text is not shown on iPhone films.
- **Theme.** `--color-scheme dark|light` sets the simulator's appearance (`simctl ui <udid> appearance`) before the app launches and puts the previous one back when the run ends; this works for iPhone runs with or without a film.
- **Markers and alignment.** The film's clock starts at the moment the start screen was asked for (wall time), and the recording is cut at that moment measured from "Recording started". Measured on the iPhone 17 Pro Max simulator (iOS 26.5) with Settings in front, toggling the appearance at known moments and finding each change frame by frame:
  - in the raw recording, four toggles over 12 s showed 436 to 501 ms after each was asked (no drift; the spread is the simulator's own time to redraw);
  - in a finished film, four toggles, one after a 1.5 s cut, showed 226 to 614 ms after the film's clock said they were asked, never before.
  So a marker is where the step was asked for, and what it does shows a few hundred milliseconds later; the stated tolerance is that an action appears 0.2 to 0.65 s after its marker, cuts included. Recording starts 0.2 to 0.8 s after it is asked for.
- **Measured.** Real-world iPhone journeys filmed dark and light on the simulator: 1320×2868, 57 to 60 frames a second captured while moving (`movingFps` from the recording's own frame times), about 4 MB a minute (an iPhone screen mostly stands still), encoding 4 to 15 s.

## Not yet release quality

- The cause of small screencast frames under load is not known; they are noticed, scaled and reported, not prevented.

- iPhone: a recorder that has to be killed (it ignored SIGINT for 15 s) can leave the simulator refusing to record again ("A recording is already in progress", POSIX 16) until it is rebooted. The Studio asks with SIGINT first everywhere and says how to recover; it happened once on this machine, after an interrupted session, and a reboot cleared it.
- iPhone: the marker tolerance (0.2 to 0.65 s) and the tap lead are measured on one simulator and one machine.

- The screencast sends frames only while the page paints; a page that draws nothing for a long time is one held frame, which is right, but the first frame of the film waits for the start page's first paint after the setup.
- At 3× on Linux CI (no Metal) expect about 40 frames a second while moving at 440×956 unless the runner has a GPU and `gpu: true`; the film says so in `movingFps`.
- Endless animations can jump where a picture was taken (the pause is cut out).
- Only the run's one page is filmed; a new tab is not.
