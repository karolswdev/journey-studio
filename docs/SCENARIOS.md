# Scenarios & Starting Data

Journey Studio cleanly separates **what** test state a journey needs from **how** your application creates it:

- **Starting point (`journeys/starts/*.start.json`)**: Declarative JSON data ("Market day: signed-in user, 2 items in cart"). Shared across journeys so editing it once updates every journey that starts there.
- **Setup (`journey.config.mjs`)**: Your project's seeding and authentication hooks.

```json
// journeys/starts/market-day.start.json
{
  "name": "Market day",
  "setup": "shop",
  "values": {
    "country": "SE",
    "items": [{ "name": "Strawberries", "qty": 2 }]
  }
}
```

## Key-Tree Pointers & Interpolation

Every value in a starting point has a dot-path address (e.g. `country`, `people.0.name`, `billing.prefill.country`). Values can reference other keys with `{{path}}`:

```json
{
  "country": "SE",
  "billing": { "prefill": { "country": "{{country}}" } },
  "flags": { "banner": "Free delivery in {{country}}" }
}
```

- All pointers are resolved *before* your setup runs.
- Any key (and any setup-provided `vars` like `{{user.email}}`) can be used in journey steps and assertions.
- Per-journey scenario overrides merge key-by-key on top of the referenced starting point.

Built-in field helpers exported from `journey-studio`: `people({ roles })`, `session()`, `notifications()`, and `assistantAnswers({ tools })`.

## Option 1: Single App Endpoint (`fromApp`) — Recommended

Keep all seeding logic inside your own backend (in any language) behind a single token-protected test endpoint:

```js
import { defineConfig, fromApp, people, session } from "journey-studio";

export default defineConfig({
  baseURL: "http://localhost:3000",
  setups: {
    shop: {
      label: "Shop",
      fields: [people({ roles: ["owner", "member"] }), ...session()],
      ...fromApp(),
    },
  },
});
```

Your app handles `GET` (health check), `POST { scenario, keys }` (seed & return vars/browser session), and `DELETE { token }` (cleanup) authenticated by `Authorization: Bearer <JOURNEY_TOKEN>`.

- Full wire specification: [`docs/APP-CONTRACT.md`](APP-CONTRACT.md)
- Working Docker examples in **Node, Python, Go, and .NET**: [`examples/stacks/`](../examples/stacks/README.md)

## Option 2: Custom Hooks & Built-In Adapters

A setup can implement up to four lifecycle hooks:

| Hook | Purpose |
| --- | --- |
| `ready()` | Verify your backend/seeder is reachable before running (surfaces actionable startup hints instead of flaky step failures). |
| `seed({ values })` | Create test data. Return `{ token, vars?, data?, made? }`. |
| `enter({ data, vars, context, page })` | Put the browser (or iOS `device`) into the seeded state (cookies, `localStorage`, sign-in). Accepts a function or array of functions. |
| `release(token)` | Delete everything created by `seed`. |

Built-in adapters exported from `journey-studio`:

- `fromHttp({ seed, release, ready?, start? })` — POST `{ values }` / `{ token }` to your test HTTP routes.
- `fromCommand({ seed, release, ready?, cwd? })` — run a CLI seed script reading JSON from stdin and printing JSON on its final stdout line.
- `browserStorage({ local?, session?, cookies? })` — inject storage/cookies from `seed` output before app code runs.
- `signIn({ path, fill, submit, until? })` — sign in through your app's own login UI.

```js
import { browserStorage, defineConfig, fromHttp } from "journey-studio";

export default defineConfig({
  baseURL: "http://localhost:3000",
  setups: {
    account: {
      label: "Test account",
      fields: [{ key: "plan", label: "Plan", type: "select", options: ["free", "pro"], default: "free" }],
      provides: {
        "user.email": { label: "Email" },
        "user.password": { label: "Password", secret: true },
      },
      ...fromHttp({
        seed: "http://localhost:3001/test/seed",
        release: "http://localhost:3001/test/release",
        start: "npm run backend:test",
      }),
      enter: browserStorage({ local: (data) => ({ session: data.session }) }),
    },
  },
});
```

## Safety Guarantees & Inspection

- **Validation & timeouts:** Starting-point values are validated against `fields` before seeding; hung seeds time out (30s default) and clean up if they finish late.
- **Leak protection:** Cleanup tokens are persisted to `.journey-studio/starts-open/` immediately on creation. Crashed runs are automatically cleaned up on the next run or via `npx journey-studio data release`.
- **Secret isolation:** Fields marked `secret: true` (or keys named `password`, `token`, `secret`, `key`) are masked in screenshots, films, run records, and WebSockets.
- **Inspect & Hold:** Return `made` from `seed` to display created IDs/accounts in the Studio UI. Click **Try** to preview a starting point live, or **Hold** to keep seeded accounts alive for up to 30 minutes of manual debugging.

## CLI Commands

```sh
npx journey-studio data check     # Seed and clean up every starting point; exits 1 on failure
npx journey-studio data release   # Clean up orphaned data from interrupted runs
```
