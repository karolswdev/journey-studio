# Pages, Screens & Design Review

Journey Studio turns the exact screenshots captured by your journeys and page scans into a live design-review workspace — with zero manual screenshot maintenance.

## Page, Dialog & Menu Definitions

Define named elements once in `journeys/pages/<name>.page.json`:

```json
{
  "name": "Login",
  "route": "/login",
  "elements": {
    "email": { "label": "Email" },
    "signIn": { "role": "button", "name": "Sign In" }
  }
}
```

Dialogs, sheets, and menus use the same flat shape (identified by `"dialog"` or `"menu"` instead of `"route"`):

```json
{
  "name": "Add item",
  "dialog": "Add item",
  "elements": {
    "save": { "role": "button", "name": "Save" }
  }
}
```

Journeys reference these by name (`{ "ref": "login.email" }` or `{ "ref": "add-item.save" }`), so UI locator updates happen in one file.

### Auto-Scanning & Drift Checks

```sh
npx journey-studio pages scan     # Crawl the running app and generate missing definitions
npx journey-studio pages check    # Verify all named elements still exist; exits 1 on drift
```

Useful flags: `--all` (rescan all pages), `--add` (append newly discovered controls), `--sizes` (capture additional configured viewports), `--setup <setup:preset>`, and `pages check --strict`.

`pages scan` discovers routes from your Next.js `app/` folder, `pages.routes`, or by following links from `/`. It works best when your app follows three accessibility habits:
1. Interactive controls have accessible names.
2. Buttons that open dialogs/menus declare `aria-haspopup`.
3. Icon-only or numeric controls carry a `data-testid` (or your configured `testIdAttribute`).

Configure exclusions, dynamic-route examples, multi-state views, and extra viewports in `journey.config.mjs`:

```js
pages: {
  exclude: ["/admin/*", "/internal/*"],
  examples: { "/orders/:id": "/orders/1001" },
  offline: ["/offline"],
  sizes: ["phone"],
  who: ({ page }) => page.evaluate(() => (localStorage.getItem("token") ? "Signed in" : "Signed out")),
}
```

## Designer Views

All four designer surfaces are generated directly from your running app and journey runs:

| Surface | What It Shows |
| --- | --- |
| **Screens** | Searchable gallery of every page, dialog, and menu across configured viewports, with notes and pinned review threads. |
| **Map** | Auto-generated screen navigation graph: solid edges for verified journey transitions, faint edges for scanned links, dashed nodes for unreached screens. |
| **Style** | Live design tokens (CSS custom properties, colors, radii, shadows, typography) read in light and dark modes via **Read from the app**. |
| **Starting data** | All scenario starting points and live previews. |

You can also surface existing project docs, Mermaid diagrams, journey briefs, and external screenshots (e.g., native captures) in `journey.config.mjs` without copying files:

```js
reference: {
  docs: [{ title: "Principles", file: "docs/principles.md" }],
  links: [{ title: "Storybook", url: "https://storybook.example.com" }],
  briefs: { dir: "docs/user-journeys", match: "^\\d\\d-" },
  captures: [{ title: "iPhone app", dir: "evidence/ios-*" }],
}
```

## Review Threads & GitHub Issues

Click anywhere on a step screenshot or screen capture (`M`) to pin a review thread with a pin, box, ellipse, or arrow annotation.

Journey Studio keeps three states cleanly separated:

| Concept | Question Answered | Controlled By |
| --- | --- | --- |
| **Run** | Do the automated checks pass? | Journey runner |
| **Fix verdict** | Does the visual/UX fix look right? | Reviewer (via **Run again and compare** on a passing run) |
| **Thread** | Is the discussion closed? | Maintainer (**Resolve** / **Reopen**) |

### GitHub Issue Sync

Configure `review: { github: { repo: "owner/repo" } }` and authenticate with `gh auth login` (or `GH_TOKEN` in Docker):

- Click **Send to GitHub** on any thread (or enable `auto: true`) to create an issue containing the annotated screenshot, step context, expected checks, and exact reproduction command.
- Resolving a thread closes the linked GitHub issue; closing or reopening the issue syncs back to the thread.
