# Working in this repository

For any coding agent or contributor new to Journey Studio. Ten minutes here saves an afternoon.

## What this is

A tool to record, run and review end-to-end journeys on a live app. A person opens their app inside the Studio and uses it; clicks and typing become steps; pointing at the page adds checks. Each journey is one JSON file in the consumer's repo.

One sentence of architecture: **a small Node server drives a real browser (or the iOS simulator), streams it to a React UI over a WebSocket, turns input into steps, and reads and writes journey files.** Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Commands

```sh
npm install
npm test             # Full node:test suite. The example apps run through Docker; without Docker those are skipped. The storyboard UI test needs `npm run build` first. Needs Chrome, or Playwright's Chromium with JOURNEY_BROWSER_CHANNEL=""
npm run build        # builds ui/ into dist/ui. Required after any change under ui/
npm run typecheck    # the UI's TypeScript
npm run demo         # starts the bundled demo app and opens the Studio on it
npm run dev:ui       # Vite dev server on :4778, proxied to a Studio on :4777
```

`src/` is plain ES modules with no build step: edit and restart. `ui/` is React and TypeScript: edit, `npm run build`, reload. `dist/` is ignored by git; a fresh checkout builds it on first `open`.

## Rules that keep it working

1. **The journey file is the only source of truth.** No hidden state that changes what a journey does. If you want to store something, ask whether it belongs in the file, or in `.journey-studio/` as disposable evidence.
2. **One runner.** Recording replay, Studio runs, the CLI and `registerJourneys` all go through `performStep` / `performCheck` (browser) or the iOS driver. Do not add a second way to execute a step.
3. **Understand input before it reaches the page.** The server resolves which element is under the pointer and how to find it again *before* dispatching the click. Recording from page events after the fact loses the element once the page re-renders.
4. **What is true comes first; the opposite is there when asked for.** A check offered by the picker or by pointing at a picture has just been verified against the page, and that is the default. The owner also writes down what a page *should* do when it is wrong, so each offer has its opposite one step away ("It should be otherwise…" in the storyboard, "Otherwise" in the live picker): enabled for disabled, gone for showing, "No “…”" for words that are there. Such a check fails until the app is put right, which is its purpose. Never swap the two: the default is what the page shows.
5. **Secrets never leave the server.** Values marked `secret` in a setup's `provides` are typed into the page but never written to a journey file, a run record, the WebSocket or a capture. There are tests asserting this; keep them passing. One deliberate exception, asked for by the owner on 2026-11-25: on the Starting data screen a person can ask to see one hidden value of test data that was just made (`POST /starts/reveal`). It is answered to that request alone, kept only in memory for 30 minutes, and limited to admins when the Studio is shared.
6. **Errors are for the person, not the stack.** "Couldn't find “Sign in” button." plus a hint. Follow the existing `StepError(message, hint)` pattern.
7. **`schema.mjs` must stay browser-safe.** The UI imports it. No `node:` imports there.
8. **Every promise that touches the page goes through the session queue** (`LiveSession.run`), so input is applied in order.

9. **A map belongs to one picture.** `elements.json` entries carry the capture's `at`; the UI ignores a map whose picture has changed. Maps hold `{{name}}` for named values and never a secret.
10. **In the storyboard, what the person does wins.** Playback, the replay after a run and auto-run all yield to a click or a key (they check a generation counter). Two races came from forgetting this.

11. **A kept browser proves a pass, never a failure.** Quick runs continue in the browser the last run left open. If one fails, run from nothing before telling anyone. Only the Studio does this; the CLI and the Run button always start clean.

12. **Motion never waits on layout.** Anything that moves in the storyboard animates `transform`, `translate`, `scale`, `opacity` or a filter. Durations multiply by `--t` so playback speed scales them. Honour `prefers-reduced-motion`.
13. **Numbers in the game layer are real.** Streaks, proof, confidence, quests and medals are computed from runs and journey files. Never show a reward the data does not back.
14. **"Run all" includes iPhone journeys.** On a machine with iOS journeys that starts `xcodebuild` and the simulator. Run web journeys by id instead unless the owner has said yes.
15. **A named target is saved as its name alone.** `{ "ref": "login.email" }` in the file; the store fills in the locator when it hands a journey out. Never write the expanded form to disk, and never rewrite journeys to names without the person asking (`link()` is a button).
16. **A mark belongs to the picture it was found on.** A definition has one picture and only the boxes from that picture's own map. While a dialog or menu is open the picture is of that dialog: its controls belong to the dialog's definition, never to the page behind. Never draw a box taken from another picture, and never judge an element "missing" against pictures of something else.
17. **Definitions stay flat and know nothing of each other.** A page is `route` + `elements`; a dialog or menu is `dialog`/`menu` + `elements`. No nesting, no visitor, no "opens from" in a file. Where a dialog opens and who saw what are worked out from pictures.
18. **What the data is and how it is made stay apart.** A starting point is a file of values (`journeys/starts/*.start.json`); a setup is the project's code (`ready`, `seed`, `enter`, `release`, or one `prepare`). All of it goes through `begin()` in `src/setups.mjs`: do not call a setup's functions from anywhere else, or readiness, validation, the seed timeout and the leftover ledger are skipped.
19. **A token must be enough to remove the data.** It is written to `.journey-studio/starts-open/` when the data exists and is all `release` gets after a crash. Never rely on a closure for cleanup in a staged setup.
20. **`pages check` trusts only what it sees now.** Its own scans go to `.journey-studio/pages-check/`, wiped each time; the Studio's stored scans are used only to know which plain buttons open dialogs.
21. **The designer's screens are filled from the app, never by hand.** Screens come from the overview of pages, the Map from journey shots and scan links, Style from the running app's root custom properties. A project's own material (`reference` in the config: docs, briefs, captures) is read where it lives and never copied into the Studio's folders.
22. **Going somewhere is animated by the picture that is shared.** `growFrom(el)` names the picture about to grow, the destination carries `view-transition-name: journey-shot` in CSS and calls `pageReady()` when its picture is in, and `returning.key` names the card to shrink back into. Only one element may carry the name at a time. The rail, top bar and status bar have their own names so they never move.
23. **Close what you can close before reporting.** A known gap you can fix is fixed, not listed. Only report what needs the owner (their running services, their decisions).
24. **A served Studio changes nothing but talk.** With `server.readOnly` (set by `journey-studio serve`) the only writes are sessions, threads and people. A new route that changes a file of the project or drives a browser is refused there automatically, because only the routes in `LOOKING` (`server.mjs`) are let through: do not add to that list anything that is not discussion or sign-in. In the UI, ask `useCan()` for `edit` / `manage` (never the role alone) before offering something that changes or runs.
25. **A shared Studio's browser stays on the app.** `stayOnTheApp` in `runner.mjs` is applied in `newContext`. Create every browser context through `newContext`, or a reviewer can send the server's browser to the server's own network and read the picture.
26. **No key in a log.** A served Studio never makes or prints a key; `journey-studio people add` does, to the person running it or to a file only they can read.
27. **A mark is measured in the picture it is drawn on.** Taking a picture ends every animation that has an end, so anything measured while the page was still moving is somewhere else in the picture. `settle` waits until the page is still (`still` in `runner.mjs`); each check is measured before and after the picture and the picture is kept only when both agree. Words are measured around the letters (`wordsBox`), and of several matches the one that shows is taken, not one behind a dialog (`onTop`). Do not add a mark that is measured any other way.
28. **Scrolling is a moment of its own.** A control further down the page gets a picture of the page scrolled to it (`scrolled` on the step) and is measured there; a check on something outside the main picture gets a picture scrolled to it (`view` on the check). The storyboard plays the scroll (`Scroller`) before the act or the mark, and draws a mark only on the picture it was found on. Never draw a box from one scroll position on a picture of another.
29. **Marks never touch each other or cover their thing.** In the storyboard a ring stands off its thing by `--off`, worked out from its neighbours (`seenMarks`); nothing is laid over the thing; a label shows only while its check lands or is pointed at, and words and list rows get a tick beside them instead of a label that repeats them.

30. **Nothing in the Studio knows the project.** A screen draws what the project hands it: page definitions and their pictures, the `fields` of a setup and the `values` of a starting point, the journeys on disk. The new-journey dialog is the pattern (`Drawn` in `ui/src/NewJourney.tsx` draws any starting point from its shape). After changing such a screen, open it on `examples/demo` as well as on the app you are working in.
31. **Going from one thing to the next is seen.** A dialog grows from where it was asked for and draws back; a choice is marked by one highlight that travels (`useGlide`); a list that changes lets its items glide; the picture someone chose is the picture the next screen starts on (`arriving`). A cut to an empty box with a spinner is a defect. Film it (`scripts/look/film.mjs`) before saying it moves well.

32. **The Studio changes an app only through its journey endpoint.** One address, a service token, three verbs (`fromApp`, `docs/APP-CONTRACT.md`). Never add a way to reach an app's database or run a project's seeding code from the Studio's side. What a scenario means is the app's to implement, behind that address, with its own services.
33. **A scenario is keys.** Values are addressed by their path and may point at each other (`src/scenario.mjs`). A setup is always given the tree with every pointer followed (`scenarioOf`); never hand it `setupValues` directly. A new place that reads starting values reads the followed ones.
34. **A kept result must be honest.** A run is reused only when its mark matches: journey, scenario, size, product (`src/revision.mjs`), and a colour scheme, motion or film when one was asked for (`extras` in `fingerprintOf`). Anything new that can change what a journey does has to be part of the mark, or reuse lies. A run continued in a kept browser is never marked.
35. **Examples are tests.** A change to the contract is made in `fromApp`, in every app under `examples/stacks/`, and in `docs/APP-CONTRACT.md` together, and `test/examples.test.mjs` is run.
36. **A film never changes a run that did not ask for one.** Everything about it is behind `film` settings (`src/film.mjs`); without them the runner, its settle, its browser, its run record and its mark are byte for byte what they were (`test/film.test.mjs` holds this). A filmed run's pictures are taken exactly as any other's, with the film paused around them; never take a picture from the film.

## Verify like you mean it

Type-checking and unit tests are not enough for a UI tool. After a change:

- `npm test`.
- **Use the thing.** Start the demo (`npm run demo`) and do the task your change affects. When possible, also verify against a real production-like web app (real apps catch stream geometry, stray click, and multi-line container text edge cases that minimal demos miss).
- Look at a screenshot of the result. The scripts for it are kept in [`scripts/look/`](scripts/look/README.md): one walks the screens, one pictures a storyboard step at rest and pointed at, one takes a burst to see motion, and `audit-marks.py` checks every mark against its picture.
- If you write a test and it fails once in ten, it is telling you about a race. Two were real (a run reported finished before it was saved). Do not retry your way past it.

## Traps already paid for

| Trap | What to know |
| --- | --- |
| Chrome's screencast is the wrong size | `Page.startScreencast` and raw `captureScreenshot` capture the window surface, which is smaller than an emulated viewport. Clicks land low. The stream uses `page.screenshot()` in a loop instead. The film does use the screencast, in a headless browser of its own launched with `--force-device-scale-factor`: the surface is then the viewport at that density (measured: 440×956 at 3 gives 1320×2868 frames). |
| Native file watching on macOS | Late and noisy. The store compares file times once a second instead. |
| A CLI that does not exit | Stray handles keep Node alive. One-shot commands call `finish()`, which exits explicitly. |
| "Is the app down?" | A dev server can take seconds to answer while compiling. Use `answering()`, not a single short probe, or a second dev server gets spawned. |
| Step ids | Files written by hand have none. Ids are derived from position and content so they are stable across reads. Random ids on read broke captures. |
| Generated element ids | `radix-_r_1o_`, `:r3:` change between loads. The CSS fallback refuses ids containing digits. |
| Container text | `innerText` of a card is several lines joined. A text check is only offered for an element whose text is one phrase. |
| Simulator tooling in a sandboxed shell | `xcodebuild test` and `simctl` need real access to CoreSimulator. From a sandboxed agent shell the test runner never attaches. |

## How to add things

| To add | Touch |
| --- | --- |
| A step action | `ACTIONS` and `normalizeStep` in `schema.mjs`; `performStep` in `runner.mjs`; the iOS driver's `perform` in `ios.mjs` (support it or refuse clearly); `describeStep`; `export.mjs`; `ACTIONS` and `ACTION_ICON` in the UI; a glyph in `ui/src/story/glyphs.tsx` and its choreography in `act()` in `ui/src/story/Storyboard.tsx`; a test. |
| A check type | `CHECKS` and `normalizeCheck`; `performCheck`; the iOS driver's `check`; `describeCheck`; `export.mjs`; `CHECK_LABEL` / `CHECK_ICON` in `Inspector.tsx`; a test. |
| A way to find elements | `LOCATOR_KEYS` in `schema.mjs`; `toLocator`, `locatorCode`, `candidates` in `locators.mjs`; `queries(_:in:)` in the Swift agent; `LOCATOR_KINDS` in `Inspector.tsx`. |
| An API route | `api()` in `server.mjs`, with the role it needs; a method in `ui/src/lib/api.ts`. |
| A live-session command | A method on `LiveSession` **and** `IosLiveSession`, the `switch` in the WebSocket handler in `server.mjs`, and `socket.send` in the UI. |
| A platform | Implement the driver shape (see `webDriver` in `runner.mjs`) and a live session that speaks the same messages. |
| A config option | `config.mjs` defaults, `index.d.ts`, the README table. |
| A film setting | `FILM_DEFAULTS` and `filmSettings` in `film.mjs`; `FilmOptions` in `index.d.ts`; the README's *Film* table; a test in `film.test.mjs`. |

## Working norms

- Prove changes by running the tool, not just describing them.
- Report what was checked and what was not, honestly and up front.
- Ask before anything that touches external services, Xcode configuration, GitHub releases, or git history.
