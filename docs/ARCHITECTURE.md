# How Journey Studio works

## The picture

```
 your repo                         Journey Studio process (Node)                      browser tab
┌─────────────────────┐   read/write   ┌──────────────────────────────┐   HTTP + WS   ┌───────────────┐
│ journey.config.mjs  │◄──────────────►│ server.mjs                   │◄─────────────►│ React UI      │
│ journeys/*.json     │                │  ├ journeys.mjs  (files)     │               │ (dist/ui)     │
│ .journey-studio/    │◄───────────────│  ├ runs.mjs      (evidence)  │               └───────────────┘
│   runs/ shots/      │                │  ├ reviews.mjs   (threads)   │
│   reviews/          │                │  ├ accounts.mjs  (who)       │        Playwright
└─────────────────────┘                │  ├ session.mjs ──────────────┼──────► Chromium ──► your app
                                       │  ├ ios-session.mjs ──────────┼──────► agent in the simulator ──► your iOS app
                                       │  └ runner.mjs  (plays steps) │
                                       └──────────────────────────────┘
```

Everything a project supplies is in `journey.config.mjs`: where the app runs, its setups (starting data), viewports, and optional iOS and GitHub settings. Everything the Studio produces besides journey files goes under `dataDir` and can be deleted.

## The journey file

Defined and validated in `src/schema.mjs`. `normalizeJourney` is the single gate: every read and every write passes through it, and it fixes key order so files diff cleanly. `pretty()` keeps small objects on one line.

- A journey: `name`, optional `description`, `tags`, `viewport`, `setup`, then `start` and `steps`.
- A step: `id`, `action`, usually `target`, sometimes `value` / `key` / `url`, and `expect` (its checks).
- A locator (`target`): one of `role`+`name`, `label`, `testId`, `placeholder`, `text`, `altText`, `title`, `css`, with optional `exact`, `nth`, `within`.
- `{{name}}` in a value is filled from the setup's named values at run time.
- Step and check ids are stable. A file written without ids gets ids derived from position and content.

## Modules

| File | Role |
| --- | --- |
| `src/scenario.mjs` | A scenario as a tree of keys: addresses, pointers between keys (`resolve`), laying trees over each other (`merge`), the keys as a person meets them (`keysOf`), and the ready-made fields (`people`, `session`, `notifications`, `assistantAnswers`). Browser-safe: the UI imports it. |
| `src/revision.mjs` | One mark of the product's checkout (git commit plus uncommitted changes) and the fingerprint of a run, so a passing result on the same journey, scenario and product is kept by `run`. |
| `src/plugs.mjs` | Ready-made parts of a setup. `fromApp` is the contract with an app under test: one address, a service token, three verbs (`docs/APP-CONTRACT.md`). |
| `src/schema.mjs` | Format, validation, human descriptions (`describeStep`). Browser-safe: the UI imports it. |
| `src/config.mjs` | Loads the config, applies defaults, finds Playwright in the host project, resolves a journey's setup values (preset + edits). |
| `src/journeys.mjs` | The file store: list, read, write with a revision check, create, duplicate, branch, move, trash and restore, and change detection (once-a-second comparison of file times). |
| `src/locators.mjs` | Locator ⇄ Playwright. `inspectPoint` / `installDescribe` run **in the page** to describe the element under a point; `candidates` proposes locators; `resolveLocators` keeps those that match exactly that element. |
| `src/runner.mjs` | `performStep`, `performCheck`, `capture`, `settle`; `webDriver`; `runJourney`, which plays a journey through a driver and returns a run record. |
| `src/film.mjs` | The film (optional, `run --film`): settings, finding an ffmpeg, the screencast recorder with its paused timeline, the constant-rate slot plan, the settle that waits on real conditions, the pointer drawn in the page, the markers. See [FILM.md](FILM.md). |
| `src/ios-film.mjs` | The film of an iPhone run: `simctl io recordVideo` started and always stopped, the simulator's appearance per run, the screen-stillness wait, the encode pass that cuts the picture-taking out and draws each tap. |
| `src/session.mjs` | `LiveSession`: the live browser. Streams it, interprets input, records steps, picks elements for checks. |
| `src/ios.mjs` | Talks to the simulator agent; `iosDriver` with the same shape as `webDriver`; one-simulator locking. |
| `src/ios-session.mjs` | `IosLiveSession`: the same messages as `LiveSession`, backed by the agent. |
| `ios/JourneyStudioAgent.swift` | A UI test that serves HTTP on localhost inside the simulator: launch, tap, type, find, read the element tree. |
| `src/runs.mjs` | Run records and frames on disk; the latest capture per step ("shots"). |
| `src/reviews.mjs` | Threads, comments, verdicts, status. One JSON file plus copied frames. |
| `src/accounts.mjs` | Local mode (you are the git user) or team mode (personal keys, roles, cookie sessions). |
| `src/github.mjs` | Optional issue sync through the `gh` CLI. |
| `src/bundle.mjs` | `journey-studio bundle`: gathers what a served Studio needs (journeys, pictures, the project's documents and captures, recent git history) into one folder, files in their places relative to one another. |
| `src/server.mjs` | HTTP API, file serving, WebSocket, the run queue. |
| `src/cli.mjs` | `open`, `run`, `list`, `export`, `init`, `serve`, `bundle`, `pages`, `people`. |
| `src/export.mjs`, `src/playwright.mjs` | A journey as Playwright code; journeys as tests inside an existing suite. |
| `src/webserver.mjs` | Starts the consumer's app when nothing answers at `baseURL`. |

UI (`ui/src/`): `App.tsx` (shell, routing, palette), `Library.tsx`, `Inbox.tsx`, `Settings.tsx`, `ui.tsx` (buttons, menus, dialogs, toasts), `styles.css` (one stylesheet, tokens for light and dark), and `editor/`:

| File | Role |
| --- | --- |
| `useEditor.ts` | All state for one open journey: the document with undo and autosave, the live session, runs, threads. Start here. |
| `Editor.tsx` | Layout, toolbar, keyboard shortcuts, dialogs. |
| `StepList.tsx` | The script on the left. |
| `Stage.tsx` | The middle: live canvas or captured frame, overlays, the check picker, comment marks, compare. |
| `Inspector.tsx` | The right panel for a step or the start; the generated form for setup fields; runs. |
| `Threads.tsx` | Review threads, composer, fix verdict. |

## A run

`runJourney(config, pw, { id, journey, viewport })`:

1. Pick a driver from the viewport: `webDriver` or `iosDriver`.
2. `driver.prepare(journey)` runs the setup. It returns named values (`vars`) and a `cleanup`.
3. `driver.open(start)`, settle, capture `start.jpg`.
4. For each step: `driver.perform(step)`, then `driver.check(check)` for each check, settle, capture `<stepId>.jpg`. The first failure stops the run, with the page as it was.
5. `cleanup`, close. Return the record.

The server wraps this with a queue (two at a time; one for iOS), broadcasts progress, saves the record, and copies passing frames into the journey's shots. A run is only announced as finished once it is on disk.

A driver is this shape: `prepare`, `open`, `perform`, `check`, `settle`, `capture`, `url`, `abort`, `close`, `vars`. That is the platform seam. A driver given film settings (web or iOS) also has `film` (the recorder: `begin`, `stepStart`, `stepEnd`, `pause`, `resume`, `approach`, `finish`) and its `settle` waits on real conditions instead of a fixed time (the page settling in a browser, two identical pictures of the simulator's screen on iOS); the runner marks each step on it and pauses it around the pictures. Without film settings none of that exists and the run is what it always was.

## A live session (browser)

1. `start`: fresh context, setup, open `start`, begin streaming, replay existing steps up to the requested point.
2. **Streaming**: a loop of viewport screenshots, sent as binary WebSocket frames when they change.
3. **A click**: the UI sends `mouse down` with a fraction of the viewport. The server calls `inspectPoint` in the page, then `resolveLocators`, *then* dispatches the mouse event. On `mouse up` it records a `click` (or `check` / `uncheck`). A text field only takes focus. A `<select>` is offered to the UI as a list instead of being clicked. A click on something that is not interactive and has no name is passed on, not recorded.
4. **Typing**: keys are pressed in the page; shortly after, the focused field's value is read and becomes one `fill` step, updated in place while typing continues. Values matching a named value are stored as `{{name}}`.
5. **Add check**: in pick mode nothing reaches the page. Hover sends back a box; a click sends back the element and the checks that are true right now.
6. Each recorded step is sent as `recorded`; the UI inserts it into the document and saves. A capture follows once the page settles.

The UI owns the document. The session only knows how many steps the live page has executed. If steps before that point change, the UI stops recording and offers a replay.

## WebSocket messages

Client to server: `start`, `stop`, `mouse`, `key`, `paste`, `insert`, `mode`, `climb`, `choose`, `goto`, `reload`, `forward`, `verify`, `cursor`.

Server to client (live ones carry `live: true`): `state`, `recorded`, `updated`, `shot`, `picked`, `choose`, `hover`, `notice`; and for everyone: `run`, `journeys`, `threads`. Binary messages are frames.

## HTTP API

All under `/api`, JSON. Reading needs viewer; writing journeys, running and commenting need reviewer; resolving needs maintainer; people need admin.

`/project`, `/journeys`, `/journey` (GET, PUT, DELETE), `/journey/duplicate`, `/journey/move`, `/journeys/restore`, `/journey/export`, `/runs`, `/run`, `/run/cancel`, `/threads`, `/thread`, `/thread/comments`, `/thread/verdict`, `/thread/github`, `/me`, `/login`, `/logout`, `/people`, `/person`. Images: `/files/shot`, `/files/run`, `/files/thread`.

## A served Studio

`journey-studio serve` loads the config with `serve: true`: `review.access` becomes `"team"` and `server.readOnly` is set. In `createStudio` that one flag means: no test data is released or made, Playwright is optional, `ensureApp` is skipped, every non-GET request outside `LOOKING` (session, threads, people) is refused with 403, and a live session cannot start. The UI reads `project.readOnly` and asks `useCan()` (in `App.tsx`) what to offer: `edit` and `manage` are false for everyone, `comment` and `resolve` follow the role.

People and threads live under `config.statePath` when one is given (`--state`, `JOURNEY_STUDIO_STATE`, `server.state`), otherwise with the pictures. `accounts.mjs` re-reads its file when it changes on disk, which is how `journey-studio people add` reaches a running server.

What a Studio on the internet sends and checks is in one place in `server.mjs` ("what a Studio on the internet needs"): the security headers (`protect`), the wrong-key counter (`whoIs`, `missed`, `lockedOut`), `Secure` cookies (`secure`). The rule that a shared Studio's browser stays on the app is `stayOnTheApp` in `runner.mjs`, applied in `newContext`, so runs, live sessions, scans and the style reader all get it.

`overview()` (every page, dialog and menu worked out from pictures) takes seconds, so `server.mjs` keeps its result (`view()`) until something it was worked out from changes: any broadcast except thread talk, or a definition file's time.

## On disk

```
journeys/**/<name>.journey.json     the journeys (commit these)
.journey-studio/
  runs/<runId>/run.json, *.jpg      one folder per run, last 30 per journey plus any a thread refers to
  runs/<runId>/film.mp4, film.json  a filmed run only: the film (or film.webm) and its step markers
  shots/<journey>/shots.json, *.jpg the latest capture of each step, shown in the editor
  reviews/threads.json, frames/     review threads and their pictures
  accounts.json                     team mode only: key hashes and sessions (under the state folder when one is set, as is reviews/)
  changes.json                      in a bundle only: recent git history, for a server that has no git
  trash/                            deleted journeys, restorable
```

## iOS

The agent is a UI test that never finishes on its own. The Studio starts it with the configured command, waits for `/status`, then sends commands: `/launch`, `/open`, `/tap`, `/swipe`, `/type`, `/find`, `/act`, `/tree`, `/screenshot`, `/terminate`, `/shutdown`. Everything XCUITest does must run on the test's thread, so the agent handles one request at a time.

Recording works from the accessibility tree: `/tree` is read after each action, a tap is hit-tested against it (`hitTest`), and the element becomes a locator (`locatorFor`): role and label for controls, label for fields, text otherwise, with `nth` when several match. A control without an accessibility label cannot be recorded.

## Tests

`test/*.test.mjs`, run with `node --test`. They start the bundled demo app and a real browser.

| File | Covers |
| --- | --- |
| `store.test.mjs` | Format, ids, formatting, the file store, outside edits, export |
| `film.test.mjs` | The film: slot timing, the paused timeline, markers, settings and flags, encoder choice and the missing-encoder message, a run without a film unchanged, a filmed demo journey probed with ffprobe, a 220 ms transition measured frame by frame. The iPhone film is in `ios.test.mjs`, against a stand-in `xcrun` (`test/fake-xcrun.mjs`): one recording, stopped once with SIGINT, stopped on failure, a recorder that never starts or ignores SIGINT ended |
| `session.test.mjs` | Recording over the real WebSocket: typing, named values, clicks, dropdowns, picks; then running the result |
| `review.test.mjs` | Team mode, roles, threads, verdicts, GitHub sync against a stand-in `gh`, failure messages |
| `cli.test.mjs` | `init`, `run` exit codes and JUnit, `export`, `registerJourneys` |
| `ios.test.mjs` | The iOS driver and live session against `fake-ios-agent.mjs` |

Not covered: the UI itself, and the Swift agent on a real simulator.
