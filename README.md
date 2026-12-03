# Journey Studio

[![CI](https://github.com/karolswdev/journey-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/karolswdev/journey-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node >= 20.11](https://img.shields.io/badge/node-%3E%3D20.11-brightgreen.svg)](package.json)

Record, run and review end-to-end journeys on your live app.

You open your app inside the Studio and use it. Each click and each thing you type becomes a step you can read. You point at what should be on the page and that becomes a check. The result is a plain file in your repo that runs in CI.

```sh
npx journey-studio init     # writes journey.config.mjs and a journeys/ folder
npx journey-studio          # opens the Studio
npx journey-studio run      # runs every journey headlessly, exits 1 if any fail
```

Requires Node 20.11 or newer and Playwright in your project (`npm i -D playwright`). The Studio drives Chromium, either Playwright's own (`npx playwright install chromium`) or the Chrome already on your machine (`browser: { channel: "chrome" }`).

To try it without a project, run `npm run demo` in this package. It starts a small shopping-list app and opens the Studio on it.


No setup needed to try it: `npx journey-studio http://localhost:3000` opens the Studio on the app at that address. Add a config later with `journey-studio init` when you want starting data or more viewports.

## Two sides of one tool

The switch in the top bar chooses how you look at the same journeys.

- **Product** shows journeys as pictures. The library says how much of the product holds, what to do next and what that is worth. A journey plays itself on its real screens, and you click the picture to add steps, checks and comments.
- **Dev** shows journeys as files. The library is a table. A journey opens with a file explorer, its steps, the journey file and the generated Playwright test side by side, and the latest run printed like a terminal.

Both sides edit the same file, and the status bar at the bottom always shows the state of the whole project.

## Pages

A page definition names what is on a page, once:

```json
{ "name": "Login", "route": "/login", "elements": { "email": { "label": "Email" }, "signIn": { "role": "button", "name": "Sign In" } } }
```

It lives in `journeys/pages/login.page.json`. A journey can then point at `{ "ref": "login.email" }` instead of repeating the locator, so a change in the app is fixed in one file. You do not write these by hand: after a run, **Pages** in the Studio offers a definition for every page the run passed through. It also lists pages of your app that no journey opens, and marks any declared element that was found before and is not found now.

### Dialogs and menus

A dialog, sheet or menu is a definition of its own, in the same flat shape as a page. A page is found by its address; a dialog by what it is called.

```json
{ "name": "Inventory", "route": "/inventory", "elements": { "addItem": { "role": "button", "name": "Add item" } } }
```

```json
{ "name": "Add item", "dialog": "Add item", "elements": { "save": { "role": "button", "name": "Save" } } }
```

- Use `"dialog"` for a dialog, sheet or popover and `"menu"` for a menu or floating list. A journey writes `add-item.save`.
- A dialog's file does not say where it opens, and a page's file does not list its dialogs. A dialog that opens from five pages is written once. The Pages screen works out where each one opens from the pictures.
- Add a `"route"` to a dialog only when the same name means something else on another page.
- The Studio tells what is open by its role (`dialog`, `alertdialog`, `aria-modal`, a floating `menu` or `listbox`). While something is open, the picture belongs to it: only what is inside it is named or marked, and in the storyboard only what is inside it can be pointed at.
- A dialog is the same dialog when it is called the same. One whose title changes with what it is about ("Add to Fridge", "Add to Pantry"), or that has no name, is the same when it holds the same controls, so it stays one definition.
- A name that ends in a count ("Dashboard 2") is found with or without the count: `{ "role": "link", "name": "Dashboard", "counted": true }`.
- A locator you loosen by hand (`"exact": false`) still counts as the same control, is marked on the picture, and is not offered again.
- A mark is drawn only on the picture it was found on. An element that is not on the picture is listed without a mark.
- Who is looking is never written in a definition. If the app shows different things to different visitors at one address, say who is looking in the config and the Pages screen keeps a picture for each:

```js
pages: { who: ({ page }) => page.evaluate(() => (localStorage.getItem("token") ? "Signed in" : "Signed out")) }
```

Controls named after the starting data ("Strawberries") are left out, because they are examples of what the page holds, not part of the page.

### From the command line

```sh
npx journey-studio pages scan     # look at the running app and write a definition for everything that has none
npx journey-studio pages check    # look again and say which named elements are gone; exits 1 if any are
```

A scan needs no markup of its own. It reads the app the way assistive technology does, by role and by name, so an app that follows three rules gets its definitions with nobody pointing at anything:

1. Every control has a name that says what it does.
2. A button that opens a dialog or menu says so (`aria-haspopup`). The scan clicks those, and only those, by itself.
3. Where the label cannot be a name (`1`, `+`), the control carries an id (`data-testid`, or your `testIdAttribute`), and the id becomes the element's name.

To leave parts of the app out altogether (an admin area, an internal tool that lives inside the app), name them in the config: `pages: { exclude: ["/admin/*", "/internal-tool/*"] }`. Excluded addresses are not opened, not followed from links, and not offered or kept as definitions; a definition file left over for one is reported so it can be removed.

Both commands end by listing where the app breaks a rule, with what to change. Pages are found from the app's routes (a Next.js `app/` folder, or `pages.routes`); with neither, the scan follows the app's links from `/`. A page of many (`/orders/:id`) is looked at twice, at two different orders, and only what both hold is the page's. `--all` looks at every page again, `--add` also adds controls nothing names yet to existing definitions, `--setup kitchen:market-day,none` chooses the starting data, and `pages check --strict` also fails on anything not reached, not declared, or breaking a rule. The check counts what it sees now plus the pictures of the journeys as they last ran, and never changes a file.

**Scan** opens every page of the app with the chosen starting data and maps it. By itself it clicks only controls that announce a menu or dialog (`aria-haspopup`). For a dialog behind a plain button, hover the button's row on the Pages screen and press the window icon: the Studio clicks that one control on a fresh copy of the starting data, waits for what opens, and pictures it.

A page that needs a real value in its address (`/orders/:id`) is reached through a link to it seen on another page. When nothing links to it, or a page only shows itself offline, say so in the config:

```js
pages: {
  examples: { "/orders/:id": "/orders/1001" },
  offline: ["/offline"], // pictured with the network cut once loaded
}
```

## The designer's side

The same pictures that prove a journey are what a designer reviews. Four screens, all standard, all filled from the running app:

- **Screens.** Every page, dialog and menu with its current picture, in one gallery: search it, open one, write **notes** on it (kept in its definition file), and **comment** by clicking the picture where something is wrong. A comment on a screen is a review thread like any other: it has replies, can be sent to GitHub as an issue with the marked picture, and is resolved by a maintainer.
- **Map.** How screens lead to one another. A solid line is a step of a journey that a run proved; a faint one is a link the page holds. Screens no journey reaches are dashed, and those nothing leads to are listed. Nothing is drawn by hand.
- **Style.** The design tokens the app declares on its root (colours with their ramps, radii, shadows, sizes, timings) and the type it actually sets, read in light and in dark by **Read from the app**. Bare `hue saturation lightness` values are understood.
- **Starting data** (above).

A comment's mark, on a screen or on a step of a journey, can be a pin, a box, an ellipse, or an arrow from one thing to another, each with a few words on it; the marked picture is what goes to GitHub.

**What is drawn on a picture is where the thing is.** A check's mark is measured in the same still moment the picture is taken, around the words themselves or the control, on the copy that shows when the same words are also behind a dialog. When a step has to scroll to reach its control, or checks something further down the page, the page scrolled there is pictured too, and playback shows the page scrolling before the act or the mark. Marks never overlap: rows of a list each keep a ring of their own, and a label appears only while its check lands or is pointed at.

**Addresses come from the pages.** Wherever a journey needs an address (where it starts, a "Go to" step, a new journey), the field lists the app's declared pages with their picture, name, route and notes, and narrows as you type. A definition's `route` is relative to `baseURL`, and its `notes` are searched too, so a line saying what a page is for makes it easier to find.

**Other sizes.** With `pages: { sizes: ["phone"] }` every page and dialog is pictured at that viewport too (`pages scan --all`, the Studio's Scan, or `pages scan --sizes` for those pictures alone), and Screens gets a size switch. A screen is shown at a size only where it was really pictured there, and a comment's mark is drawn only on the size it was made on. Definitions are still made from the first viewport. A journey prints as a booklet (**More → Print as a booklet**): a cover, then one step to a page with its picture and what was checked. **Changes** (the folder in the status bar) lists what changed in the last 60 days across journeys, definitions, starting points and the project's documents, from git.

Moving about is part of it: opening a screen grows its picture out of the gallery or the map and shrinks it back on return, a linked journey opens the same way, and the frame around the work stays still while pages change.

A project adds what it already has, in `journey.config.mjs`, without copying anything:

```js
reference: {
  // Its own words, as tabs on the Style page. Mermaid diagrams are drawn.
  docs: [{ title: "Principles", file: "docs/principles.md" }],
  links: [{ title: "Component library", url: "https://…" }],
  // Journeys described in Markdown before anyone recorded them. Listed under the journeys as "Described";
  // a recorded journey names its document with "brief": "<file name without .md>".
  briefs: { dir: "docs/user-journeys", match: "^\\d\\d-" },
  // Pictures of screens taken elsewhere (a phone app's captures). The last folder that matches is used;
  // "10-home-base.png" and "10-home-lower.png" are two looks at one screen. They are browsed and commented
  // on with the app's own screens.
  captures: [{ title: "iPhone app", dir: "evidence/ios-*", titles: "docs/screen-titles.json", notes: "docs/screen-notes" }],
}
```

## What a journey is

One file per journey: where it starts, then ordered steps, each with the checks that should hold afterwards.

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

The Studio writes these files for you and saves as you work. Git is the history. You can also edit a file by hand; the Studio picks up the change.

| Step `action` | Needs |
| --- | --- |
| `click`, `hover`, `check`, `uncheck` | `target` |
| `fill`, `select` | `target`, `value` |
| `press` | `key`, optional `target` |
| `goto` | `url` |
| `expect` | nothing: a step that only checks the page |

| Check `type` | Passes when |
| --- | --- |
| `text` / `absent` | the text is visible / is nowhere on the page (`exact: false` for a partial match) |
| `visible` / `hidden` | the `target` is showing / gone |
| `enabled` / `disabled` | the `target` is showing and can / cannot be used |
| `value` | the `target` field contains `value` |
| `url` | the address matches `url` (a path; `*` matches any part) |

A `target` says how to find an element, most durable first: `{ "role", "name" }`, `{ "label" }`, `{ "testId" }`, `{ "placeholder" }`, `{ "text" }`, `{ "css" }`. Add `"within": { … }` to scope it to a container, or `"nth"` for the n-th match. When you record, the Studio picks the most durable one that matches exactly one element, and keeps the others under **Other ways**.

Every step may also carry `label`, `note`, `skip` and `timeout` (milliseconds).

## Starting data

Most journeys need something to exist first: an account, some records, a signed-in session. Two things describe it, and they are kept apart:

- A **starting point** says *what* exists: a name and some values ("Market day: Alex, signed in, strawberries in the fridge"). It is a small file in `journeys/starts/`, made and changed on the Studio's **Starting data** screen. Journeys refer to it by name, so changing it once changes every journey that begins there.
- A **setup** says *how* it comes to exist. That part is your project's own code, plugged in through `journey.config.mjs`. Every project seeds differently, so the Studio only asks for a few functions.

```json
// journeys/starts/market-day.start.json
{ "name": "Market day", "setup": "kitchen", "values": { "household": "Market kitchen", "items": [{ "name": "Strawberries", "location": "fridge" }] } }
```

### A scenario is a tree of keys

Every value in a starting point has an address: `household`, `people.0.name`, `billing.prefill.country`. A value may point at another key by writing its address in braces, alone or inside words:

```json
{ "country": "SE", "billing": { "prefill": { "country": "{{country}}" } }, "flags": { "banner": "Free delivery in {{country}}" } }
```

- Pointers are followed before anything is made. The setup is given the finished tree and never sees a pointer.
- Every key can be used in a step or a check the same way (`{{billing.prefill.country}}`), beside the values a setup provides (`{{user.email}}`). A journey then follows its scenario instead of repeating its values.
- A starting point may carry keys the setup's fields never declared.
- A journey's own edits are laid over its starting point key by key.

Fields may be nested with `type: "group"`. The package ships the fields most scenarios begin with, to spread into a setup: `people({ roles })`, `...session()` (who is using the app, signed in or not), `notifications()`, and `assistantAnswers({ tools })` (what a language model answers to what).

### The app's side: one address

The simplest setup has no code of yours on the Studio's side at all. The app answers at one address while it is under test, with a service token, and makes the scenario true itself:

```js
import { defineConfig, fromApp, people, session } from "journey-studio";

export default defineConfig({
  baseURL: "http://localhost:3000",
  setups: { shop: { label: "Shop", fields: [people({ roles: ["owner", "member"] }), ...session()], ...fromApp() } },
});
```

`GET` asks whether it is ready, `POST { scenario, keys }` makes it true, `DELETE { token }` removes it. Every call carries `Authorization: Bearer <JOURNEY_TOKEN>`; an app started without a token does not have the address. The app answers with what journeys may type, and with the cookies or stored values that put the browser into that state. The contract is in [`docs/APP-CONTRACT.md`](docs/APP-CONTRACT.md). [`examples/stacks/`](examples/stacks/README.md) has the same small shop in Python, Go, Node and .NET, each in its container, proven by the same journeys; they run as part of this package's tests.

### Plugging in your seeding

A setup is up to four functions. Give the ones that apply:

| | |
| --- | --- |
| `ready()` | Is whatever makes the data reachable? Asked before anything runs, so a stopped backend is named as such, with the command that starts it. |
| `seed({ values })` | Makes the data. Returns `vars` (named values for the journey), `data` (whatever the next stage needs) and a `token` that is enough to remove it again. |
| `enter({ data, vars, context, page })` | Puts the browser into that state: signed in, storage filled. On iOS it is given `device` instead. May be a list, run in order. |
| `release(token)` | Removes what `seed` made. |

```js
// journey.config.mjs
import { browserStorage, defineConfig, fromHttp } from "journey-studio";

export default defineConfig({
  baseURL: "http://localhost:3000",
  setups: {
    account: {
      label: "Test account",
      fields: [{ key: "plan", label: "Plan", type: "select", options: ["free", "pro"], default: "free" }],
      provides: { "user.email": { label: "Their email" }, "user.password": { label: "Their password", secret: true } },
      // Your backend's own test routes make and remove the data.
      ...fromHttp({ seed: "http://localhost:3001/test/seed", release: "http://localhost:3001/test/release", start: "npm run backend:test" }),
      // The session your seed route returned goes into the browser before the app's code runs.
      enter: browserStorage({ local: (data) => ({ session: data.session }) }),
    },
  },
});
```

Ready-made parts for the common ways of doing this, all exported from `journey-studio`:

- `fromHttp({ seed, release, ready?, start? })`: your backend has test routes. `seed` is called with `POST { values }` and answers `{ vars?, data?, token? }`; `release` is called with `POST { token }`.
- `fromCommand({ seed, release, ready?, cwd? })`: you have a seed script. It reads the same JSON on standard input and prints its answer as the last line it writes.
- `signIn({ path, fill, submit, until? })`: enters through the app's own sign-in form, filling fields by their labels with `{{user.email}}` and the like.
- `browserStorage({ local?, session?, cookies? })`: enters by filling storage or cookies from what `seed` returned.

Anything these do not cover is a function you write: `seed` and `enter` are plain async functions. A setup can also be one `prepare(ctx)` that does everything and returns `{ vars, cleanup }`; that still works, but the Studio can then not do the last two things below.

What the Studio does around your functions:

- **Asks first.** `ready()` runs before a journey, and its message and fix are shown instead of a failed step.
- **Checks the values** against `fields` (types, ranges, choices) before any data is made, and refuses to save a starting point that breaks them.
- **Gives up on a seed that hangs** (`timeout`, 30 s by default), and removes what it made if it finishes late.
- **Never strands data.** The token is written to `.journey-studio/starts-open/` the moment data exists. If a run is killed, the next run, the Starting data screen or `journey-studio data release` removes it.

`fields` become the form: `text`, `number`, `boolean`, `select` (`options`, or `optionsFrom: "people.name"` to choose from a list field) and `list` (rows of nested fields). `provides` names the values a journey can type; a `secret` one is masked in every capture and never written to a file or a run record. A setup may ship starting points of its own as `presets`; a file with the same name replaces one.

### Letting people look inside

Seed data is different in every project, so the Studio draws it from what the setup declares, and shows as much depth as the setup gives it:

- **The form is the shape of the data.** Each `list` field is drawn as a table of its things, one line each, with its first text field leading; every other field is a line in a short sheet of facts. Nothing about the screen is written per project.
- **`made`** is what `seed` (or `prepare`) can return for people: ids, the accounts that now exist, where the backend is. Shape it like `values` and each part sits beside the row it belongs to: `made.people[0]` appears under the first person. Anything else is listed under "Also made".
- **Secrets stay hidden until asked for.** Values under keys that read like secrets (`password`, `token`, `secret`, `key`), or the keys in the setup's `secrets`, are sent to the screen as placeholders. The eye fetches one value, for the person asking, for 30 seconds; it is never broadcast or written down. On a Studio shared with a team only an admin can do this.
- **Hold** makes the data and keeps it, so a developer can sign in to the app with one of those accounts and look around. It is removed on Release, after 30 minutes, or when the Studio stops.
- **The stages** (ready, make, enter, remove) are shown in order, with how long each took on the last try and which one failed.

```js
async seed({ values }) {
  const made = await createHousehold(values);
  return {
    token: made.id,
    vars: { "user.email": made.people[0].email, "user.password": made.people[0].password },
    made: { householdId: made.id, people: made.people.map((p) => ({ email: p.email, password: p.password })) },
  };
}
```

The Dev side of the Studio shows all of this at once, with the file a starting point lives in; the Product side shows the world and the picture, and opens the rest on request.

### On the screen and the command line

The **Starting data** screen lists every starting point with how many journeys begin there. **Try** makes the data, opens the app with it, shows the picture and removes it again. A journey's own adjustments can be saved from its sheet as a new starting point.

```sh
npx journey-studio data check     # every starting point is made and removed once; exits 1 if one fails
npx journey-studio data release   # remove data left behind by runs that were cut short
```

## Using the Studio

- **New journey** asks what the person is doing, where they start and what is already there. Your app then opens in the stage, recording.
- **Record** what you do. Typing into one field is one step. Dropdowns are offered as a list. Clicks on empty space are ignored.
- **Add check** (`C`), then click what should be there. The Studio only offers checks that are true on the page at that moment.
- **Run** (`⌘↵`) plays every step in a fresh browser. A failure names the step and the check, shows the page at that moment, and offers to open the live page just before it.
- **Continue recording** replays the steps and carries on. **Record from here** in a step's menu replays up to that step. **Next step** and **Play the rest** move the live page through steps that already exist.
- Rename, reorder (drag), duplicate, skip and delete steps. Everything is undoable (`⌘Z`). Deleted journeys go to a trash and can be restored.
- **Branch from a step** makes a new journey that shares the first steps, for the other outcome of the same screen.
- **Comment** (`M`) pins a note to the picture of a step. See *Review* below.
- `⌘K` finds a journey or command. `?` lists the shortcuts.

## Review

A thread is an observation pinned to the exact picture of a step, from a specific run. Open **Review** to see threads across journeys.

Three things are kept separate, because they answer different questions:

| | Answers | Changed by |
| --- | --- | --- |
| Run | Do the declared checks hold? | The runner |
| Fix verdict | Does the fix look right to a person? | A reviewer, after **Run again and compare** |
| Thread | Is the conversation finished? | A maintainer: **Resolve** / **Reopen** |

A fix can only be accepted on a run that passed. Accepting does not resolve the thread.

**GitHub.** Add `review: { github: { repo: "owner/name" } }` and sign in with the GitHub CLI (`gh auth login`). **Send to GitHub** on a thread opens an issue with the marked picture, the step, what the journey expects, and the command to reproduce. Resolving the thread closes the issue; closing or reopening the issue resolves or reopens the thread. Set `auto: true` to send every new thread.

## Serving it to a team

The Studio on your machine is for making and running journeys. To give designers, product people and anyone else a place to look and comment, serve it:

```sh
npx journey-studio bundle --out .studio-bundle     # the journeys, pictures, your documents and recent history, in one folder
npx journey-studio serve --cwd .studio-bundle --state /var/lib/journey-studio --host 0.0.0.0
npx journey-studio people add "Ada" --cwd .studio-bundle --state /var/lib/journey-studio
```

A served Studio shows everything: storyboards, screens, the map, style, pages, starting data, history. People comment on any picture, and a comment can become a GitHub issue. **Nothing runs there and no file of the project changes**: there is no app and no browser driving one, the server refuses every request that would run a journey or write a journey, a definition, a starting point or a note, and the interface does not offer them. No test data is made, so no test account or password is ever on it.

- **`bundle`** copies what `serve` needs and nothing else. Files keep their places relative to one another, so `../docs` in your config still means what it meant. People, threads, half-made test data and the trash stay behind. The last five runs of each journey come along with their pictures (`--runs <n>`). The last 60 days of git history for your journeys and documents are written down, because the server will have no git to ask. Run the journeys and `pages scan` first: the bundle holds the pictures that exist. (Where there are no scans, as in CI after `pages check`, the check's own look at every page is used.)
- **`serve`** signs people in with personal keys. `--state` (or `JOURNEY_STUDIO_STATE`) is the folder for people and threads: keep it somewhere that outlives the bundle, so a new bundle never loses a comment. `--origin` (or `JOURNEY_STUDIO_ORIGIN`) is the public address: the Studio then answers to that host only, and links in GitHub issues point there. Behind a proxy that ends TLS, add `--trust-proxy` (or `JOURNEY_STUDIO_TRUST_PROXY=1`).
- **`people`** lists, adds, removes and re-keys the people who can sign in. The first person added is an admin; after that an admin can do the same under **Settings → People**. A key is shown once, or written with `--key-file <file>` to a file only its owner can read. The server itself never prints a key.

| Role | On a served Studio | On a shared Studio that runs (`review.access: "team"`) |
| --- | --- | --- |
| viewer | looks at journeys, screens and threads | the same |
| reviewer | also comments | also records, edits and runs |
| maintainer | also resolves and reopens threads | the same |
| admin | also manages people | the same, and may ask to see a hidden value of test data |

**As a container.** The package ships a `Dockerfile` that takes the bundle as a second build context:

```sh
docker buildx build -f node_modules/journey-studio/Dockerfile --build-context bundle=.studio-bundle -t my-studio node_modules/journey-studio
docker run -p 4777:4777 -v studio-state:/var/lib/journey-studio -e JOURNEY_STUDIO_ORIGIN=https://studio.example.com -e JOURNEY_STUDIO_TRUST_PROXY=1 my-studio
docker exec <container> journey-studio people add "Ada"
```

`/healthz` answers without a key, for whatever keeps it running. The image carries a headless browser for one job: drawing a comment's mark onto its picture for a GitHub issue, on a page that cannot reach the network. For issues, give the container a `GH_TOKEN`.

**What protects it.** Every request but `/healthz` and the sign-in page needs a personal key or the session cookie it buys (`HttpOnly`, `SameSite=Strict`, `Secure` over TLS). Keys are 192 random bits, stored hashed; eight wrong ones from an address and it waits ten minutes. Every answer carries a content security policy that allows the Studio's own scripts and no others, and forbids framing.

**A shared Studio that runs.** `review: { access: "team" }` with `journey-studio --host 0.0.0.0` is the other kind: people sign in the same way, and reviewers can record and run against an app the server can reach. Its browser then runs on that server and people see what it sees, so it is kept to the app: it opens pages on `baseURL`'s origin and on any listed in `browser.origins`, and nothing else. Use this inside a network you trust; for the internet, serve a bundle.

## iOS

A journey can run on the iOS simulator instead of a browser. Give the project an iOS viewport and say how to start the agent:

```js
viewports: {
  desktop: { label: "Desktop", width: 1280, height: 800 },
  iphone: { label: "iPhone app (simulator)", platform: "ios" },
},
ios: {
  bundleId: "com.example.app",
  agent: { command: "bash scripts/run-ios-journey-agent.sh", port: 4788 },
  deepLink: (path) => `myapp://open?route=${encodeURIComponent(path)}`,
},
```

1. Add [`ios/JourneyStudioAgent.swift`](ios/JourneyStudioAgent.swift) to your UI test target. It is one file with no dependencies. Outside Journey Studio the test skips itself.
2. Make `agent.command` run it and keep it running: `JOURNEY_AGENT_PORT` is set for you; pass it on as `TEST_RUNNER_JOURNEY_AGENT_PORT` to `xcodebuild test -only-testing:<Target>/JourneyStudioAgent/testServe`.
3. In a setup, `prepare` receives `platform: "ios"` and a `device` instead of a browser. Call `device.launch({ arguments, environment })` to start the app with a session or pointed at a test backend.

Create a journey with **Runs on → iPhone app**. The simulator screen appears in the stage. Tap, type and add checks exactly as in a browser. The file format is the same; targets are accessibility labels (`{ "role": "button", "name": "Quick Add" }`, `{ "label": "Item Name" }`, `{ "text": "…" }`), so controls need a label to be recorded.

`journey-studio run --platform ios` runs only the iOS journeys; `--platform web` leaves them out, which is what a Linux CI job wants.

What differs from the browser: there is one simulator, so iOS runs go one at a time and wait while a live iPhone session is open. `hover`, `select` and `url` checks do not apply. `within` and CSS targets are ignored. Only the Return key can be pressed.

**Status.** The Studio side (runner, recording, checks) is covered by tests against a stand-in for the agent. The Swift agent compiles into a UI test bundle; it has not yet been exercised end to end on a simulator.

## Not running what has not changed

`journey-studio run` keeps a passing result while the journey, its scenario, the size and the product's checkout are what they were, and runs only what changed. The product's checkout is the git commit plus every uncommitted change in the repository the project is in; narrow it with `revision: { paths: ["app", "api"] }`, give a function or a command that prints a build id of your own, or set `revision: false`. `--fresh` runs everything. A fresh checkout has no results to keep, so CI always runs them all.

One thing it cannot know: if the app under test is a built image, rebuild it after changing its source, or results are judged against the old build.

## CI

```yaml
- run: npx playwright install --with-deps chromium
- run: npx journey-studio run --junit journeys.xml
```

Around it, three cheaper checks say what is wrong before a journey fails for it:

```yaml
- run: npx journey-studio data check          # the starting data can still be made
- run: npx journey-studio run --junit journeys.xml
- run: npx journey-studio pages check         # every named element is still in the app
```

`run [filter]` accepts a journey id, a folder or part of a name. `--viewport phone` runs at another screen size, `--json <file>` writes machine-readable results, `--headed` shows the browser. Evidence for each run (a picture per step, and the run record) is under `.journey-studio/runs/`.

`--color-scheme dark` runs in dark mode instead of the config's `browser.colorScheme` (light unless it says otherwise), and `--motion full` or `--motion reduced` instead of its `browser.reducedMotion`. Lists run every combination, each as a run of its own: `--viewport phone,promax --color-scheme light,dark` is four runs per journey, reported, kept and reused separately. A run in another colour scheme keeps its pictures to itself: the journey's own pictures (the storyboard, Screens) stay in the project's scheme.

To run journeys inside an existing Playwright suite instead:

```js
import { test } from "@playwright/test";
import { registerJourneys } from "journey-studio/playwright";
await registerJourneys(test); // one Playwright test per journey file
```

**More → Export as a Playwright test** gives one journey as standalone code.

## Film

A film is one continuous, high-fidelity video of a run, from the first frame of the start page to a moment after the last step, with a file of markers saying where each step is in it. It is for judging what pictures cannot show: whether a transition glides or cuts, how long it takes, whether a sheet follows the finger. The step pictures are taken exactly as without a film.

It is off unless asked for:

```sh
npx journey-studio run home/talk --film                       # one command
npx journey-studio run --film --viewport promax --color-scheme light,dark
```

```js
capture: { film: { enabled: true } }   // every run from nothing, from the command line and the Studio's Run button
```

There is no switch in a journey file: a film is how a run is recorded, not what the journey does, so it is chosen where runs are started. Run the journeys you want filmed by name.

**What you get.** Next to the run's pictures in `.journey-studio/runs/<run>/`: `film.mp4` (H.264, plays in Safari, Chrome and the Studio) and `film.json`:

```json
{ "fps": 60, "width": 1320, "height": 2868, "durationMs": 14120,
  "steps": [{ "index": 0, "id": "a1b2c3d4", "title": "Click Freeze", "status": "passed", "startMs": 1180, "endMs": 2730 }] }
```

In the Studio, a filmed run has a film mark in **Runs**; select it and press **Watch the film**: play, pause, scrub, a frame back or on (`←` `→`), 0.25× to 1×, the steps beside it to jump to, the one playing highlighted, and the time as a reviewer quotes it ("the pill glides at 00:07.4").

**How it is made, and what that means for timing.**

- Chromium paints, and every painted frame is captured with the moment it was painted. The browser is launched for the film at the film's pixel density (`--force-device-scale-factor`), so a 440×956 viewport at 3× gives a 1320×2868 film; without that the screencast would be at CSS pixels.
- The film is constant-rate: each 1/60 s shows the last frame painted by then. A frame that stayed on screen 200 ms fills twelve slots, so a 220 ms transition takes 220 ms in the film. Nothing is sped up or slowed down.
- Between steps a filmed run does not wait a fixed time. It waits for what is happening: the page loaded, the network quiet for 250 ms (at most 1.5 s), fonts in, running animations and transitions at their natural end (at most 3 s; they are never ended early, as they are for a picture), and nothing on the page moving. Then a short beat (350 ms), and the next step. The pointer glides to the next control (320 ms) and what is typed is shown being typed, so the film reads like a person using the app, neither frozen nor hurried.
- While a step's pictures are taken, its marks measured and the page mapped, the film is paused and that time is left out. The page is still then, so nothing is lost; the cut is invisible except that an endless animation (a spinner) may jump.
- The pointer is a small dot drawn in the page, in a shadow root, that takes no input (`pointer-events: none`, no role). It shows where each click lands with a ripple, glides between controls, and shows typed text (a secret as eight dots). It is hidden while pictures are taken, so it is never in them. `--no-pointer` leaves it out.
- Private things stay private: a field holding a secret is drawn as eight dots in the film as in the pictures, and `screenshots.hide` and `screenshots.mask` apply to the film too.
- A filmed run is made with motion on (`--motion reduced` films what someone who asked for reduced motion sees), and is part of the run's mark, so a kept run without a film is not reused when a film is asked for.

**Settings** (`capture.film`, or on the command line):

| Setting | Default | |
| --- | --- | --- |
| `fps` / `--film-fps` | `60` | Frames per second of the film |
| `scale` / `--film-scale` | the viewport's density | Pixel density of the film; the page itself keeps its own |
| `quality` | `90` | JPEG quality of each captured frame |
| `crf` | `18` | x264 quality: lower is sharper and larger |
| `pointer` / `--no-pointer` | `true` | The pointer and typing overlay |
| `hold`, `beat` | `1200`, `350` | Milliseconds after the last step; rest after each step |
| `quiet`, `network`, `animations` | `250`, `1500`, `3000` | What "settled" means, in milliseconds |
| `motion` / `--motion` | `"full"` | `"reduced"` films the reduced-motion version |
| `gpu` / `--no-gpu` | `"auto"` | Draw the filmed page with the graphics card: on macOS by default, where it is what makes 60 fps at 3× possible |
| `encoder`, `ffmpeg` | `"auto"`, found | See below |

**ffmpeg.** The film is encoded by ffmpeg, which is looked for, never required: `capture.film.ffmpeg` or `JOURNEY_FFMPEG` if named (then only that one), else `ffmpeg` on the PATH and the usual install places, else the one Playwright downloads for its own videos. H.264 is made with `libx264`, else Apple's `h264_videotoolbox`, else `libopenh264`; an ffmpeg with none of those (Playwright's own) makes VP9 or VP8 WebM, which Chrome and the Studio play and Safari plays from 16.4. With nothing that can encode, `run --film` stops before running anything and says what to install: `brew install ffmpeg`, `sudo apt-get install ffmpeg`, `winget install ffmpeg`, or `npx playwright install ffmpeg`.

**What to expect** (measured on an M2 Max, headless Chromium drawing with the graphics card, `libx264`; details in [docs/FILM.md](docs/FILM.md)):

| Viewport | Film | Frames a second while moving | Size |
| --- | --- | --- | --- |
| 390×844 at 3× | 1170×2532 | 59 to 60 (43 to 52 drawing in software) | |
| 440×956 at 3× | 1320×2868 | 52 to 60 (30 to 40 in software) | 8 to 15 MB a minute |
| 1440×900 at 1× | 1440×900 | 60 | |
| 1440×900 at 2× | 2880×1800 | 51 to 60 | |
| 390×844 at 2× | 780×1688 | 56 to 60 | about 2 MB a minute |
| iPhone simulator (17 Pro Max) | 1320×2868 | 58 to 60 | about 4 MB a minute |

The lower figures were measured on a heavily loaded machine.

Sizes depend on how much moves: an interface that sits still between steps costs almost nothing. The CLI prints each film's length, size and the frame rate captured while something moved; the run record keeps them (`film.movingFps`, `film.missed`). A filmed run takes longer than a plain one: the steps are paced like a person, and encoding takes a few seconds per film.

**Sharing.** `bundle` leaves films behind unless given `--films` (they are many times the size of the pictures); a run whose film was left behind shows none. `share <id> --films` puts the journey's latest film in the HTML file, with its steps to jump to.

**iPhone journeys.** The same switch films the simulator: `xcrun simctl io recordVideo`, always stopped with SIGINT (at the end, on failure, on cancel, on exit), cut and made constant-rate the same way, each tap drawn onto the film where the agent tapped (the simulator draws none; typed text is not shown), and the screen's stillness instead of a fixed wait between steps. Markers line up with the recording to within a few hundred milliseconds (an action shows 0.2 to 0.65 s after its marker, measured). `--color-scheme dark` sets the simulator's appearance for the run and puts it back afterwards. Needs an ffmpeg with the usual filters (Homebrew's). Details in [docs/FILM.md](docs/FILM.md).

**Limits.** A run continued in a kept browser (the Studio's quick runs after an edit) is never filmed. The first frame is the start page as first painted after the setup has entered; what the setup does before (a sign-in) is not in the film. One tab: a page the app opens in a new tab is not filmed.

## Configuration

| Key | Default | |
| --- | --- | --- |
| `baseURL` | required | Where the app under test runs |
| `name` | folder name | Shown in the Studio |
| `journeysDir` | `"journeys"` | Where `*.journey.json` live. Folders group journeys |
| `dataDir` | `".journey-studio"` | Runs, captures, threads. Add it to `.gitignore` |
| `webServer` | none | `{ command, url?, cwd?, env?, timeout? }` |
| `viewports` | desktop 1280×800, phone 390×844 | `{ id: { label, width, height, mobile?, deviceScaleFactor? } }`. The first is the default |
| `setups` | `{}` | See *Starting data* |
| `pages` | | `routes`, `exclude`, `examples`, `offline`, `who`, `setup`: the starting points scans look with (`"kitchen:market-day"`, or several), and `sizes`: other viewports to picture every page at (`["phone"]`) |
| `timeout` | `8000` | Milliseconds a step or check may take |
| `testIdAttribute` | `"data-testid"` | |
| `browser` | | `channel`, `executablePath`, `headless`, `locale`, `timezone`, `colorScheme`, `reducedMotion`, `initScript`, `camera`: what a page gets when it asks for the camera, the same on every machine (`"denied"`, or `"fake"` for a stand-in camera; left out, it depends on the machine), and `origins`: other origins a shared Studio's browser may open |
| `screenshots` | | `hide: [css]` keeps dev overlays out of captures and the live view. `mask: [css]` blanks sensitive areas. `scale` sets how sharp captures are (default 2) |
| `capture` | | `film: true` or `{ enabled, fps, scale, … }`: a film of each run. See *Film* |
| `review` | local | `access`, `origin`, `github: { repo, labels?, auto? }` |
| `ios` | none | `bundleId`, `agent: { command, port }`, `deepLink(path)`, `launch`. See *iOS* |
| `server` | `127.0.0.1:4777` | `host`, `port`, `state` (where people and threads are kept), `trustProxy` |

## How it works

- **Files are the truth.** The Studio reads and writes `journeys/**/*.journey.json`, with a revision check so an edit made in your editor or by `git pull` is never overwritten silently.
- **One runner.** Recording, **Run** in the Studio, `journey-studio run` and `registerJourneys` execute steps through the same code, with Playwright's locators and auto-waiting.
- **The live view is a real browser** on your machine, streamed to the stage. Your clicks and keys go to the Studio server first, which works out which control you meant and the best way to find it again, then passes the input to the page.
- **No database.** Runs, captures and threads are JSON and JPEG files under `dataDir`.

## Limits today

- Chromium only. One tab per journey; a new tab opened by the app is closed with a notice.
- iOS support is new and has not been run end to end on a simulator yet. See *iOS*.
- No file uploads, drag-and-drop gestures or iframe-scoped locators in the recorder. Steps can still be written by hand with `css` targets.
- The live view streams around 15 to 25 frames a second. It is for authoring, not for judging animation: film a run for that (see *Film*).
- Runs keep the last 30 per journey, plus any run a thread refers to.

## Developing this package

```sh
npm install
npm run build        # builds the UI into dist/ui
npm test             # node:test: file store, recording over the wire, runs, review, roles, GitHub sync, iOS (stand-in agent)
npm run dev:ui       # Vite dev server for the UI, proxied to a Studio on :4777
```

New here? Read [AGENTS.md](AGENTS.md) for the working rules and traps, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it fits together.

`src/` is the server and runner (plain ES modules, no build step). `ui/` is the React app. `examples/demo` is the app the tests record against.
