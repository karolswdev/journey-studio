# Journeys & Authoring

A journey is a plain JSON file stored in your repository (`journeys/**/*.journey.json`). Git tracks its history. You can author journeys visually in the Studio or edit the JSON directly — the Studio detects external edits automatically and protects against silent overwrites via revision checks.

## Journey File Format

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

Every step also supports optional metadata: `label`, `note`, `skip`, and `timeout` (ms).

## Step Actions

| `action` | Required Fields | Description |
| --- | --- | --- |
| `click`, `hover`, `check`, `uncheck` | `target` | Pointer / checkbox interactions |
| `fill`, `select` | `target`, `value` | Text input or `<select>` choice |
| `press` | `key` *(optional `target`)* | Keyboard key press |
| `goto` | `url` | Navigate to a path or URL |
| `expect` | `expect` | Assertion-only step (no UI interaction) |

## Assertions (`expect`)

| `type` | Passes When |
| --- | --- |
| `text` / `absent` | Text is visible / absent (`exact: false` for substring match) |
| `visible` / `hidden` | `target` element is visible / hidden |
| `enabled` / `disabled` | `target` element is visible and enabled / disabled |
| `value` | Input `target` has the given `value` |
| `url` | Current URL path matches `url` (`*` wildcard supported) |

## Element Targets (Locators)

Targets use accessible, durable locators by default (ordered most durable first):

1. `{ "role": "button", "name": "Sign in" }`
2. `{ "label": "Email" }`
3. `{ "testId": "checkout-submit" }`
4. `{ "placeholder": "Search..." }`
5. `{ "text": "Continue" }`
6. `{ "css": "..." }` *(fallback)*
7. `{ "ref": "login.email" }` *(named reference to a [Page Definition](PAGES-AND-REVIEW.md))*

Optional modifiers:
- `exact: false` — relax exact text matching.
- `within: { ... }` — scope lookup inside a container locator.
- `nth: 0` — disambiguate when multiple elements match.
- `counted: true` — match labels that end in a dynamic count (e.g. `"Inbox 3"`).

During recording, Journey Studio resolves elements *before* dispatching clicks and chooses the highest-priority locator that uniquely matches the control, keeping alternatives under **Other ways**.

## Studio Authoring Workflow

- **New journey:** Choose what you're testing, starting URL, and starting data — the live app opens on stage ready to record.
- **Record:** Clicks, typing (coalesced per field), and `<select>` choices become readable steps; clicks on inert whitespace are ignored.
- **Add check (`C`):** Point at any element on the live page to add verified assertions (or choose the opposite expectation for TDD/bug reproduction).
- **Run (`⌘↵`):** Replays every step in a fresh browser. Failures pinpoint the exact step, assertion, and screenshot, and let you jump straight into a live browser right before the failure.
- **Step controls:** Reorder via drag-and-drop, duplicate, skip, branch from any step into a new journey, undo (`⌘Z`), or continue recording from any step (**Record from here**).
- **Shortcuts:** `⌘K` opens the command palette, `M` pins a review comment, `?` shows all shortcuts.

## Playwright Integration & Export

Run your journeys directly inside an existing `@playwright/test` suite:

```js
import { test } from "@playwright/test";
import { registerJourneys } from "journey-studio/playwright";

await registerJourneys(test);
```

Or export any journey as standalone Playwright TypeScript/JavaScript code via **More → Export as a Playwright test** or:

```sh
npx journey-studio export <journey-id>
```
