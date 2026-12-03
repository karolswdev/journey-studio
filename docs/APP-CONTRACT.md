# App Seeding Contract (`fromApp`)

Seed test scenarios in **any language** (Node, Python, Go, .NET, Ruby, Java, etc.) by implementing **one token-protected HTTP endpoint** (`/__scenario`) with three verbs. Journey Studio never touches your database directly.

## 1. Wire It in One Line

```js
// journey.config.mjs
import { defineConfig, fromApp, people, session } from "journey-studio";

export default defineConfig({
  baseURL: "http://localhost:3000",
  setups: {
    app: {
      label: "App",
      fields: [people({ roles: ["owner", "member"] }), ...session()],
      ...fromApp(), // defaults to path: "/__scenario", token: process.env.JOURNEY_TOKEN
    },
  },
});
```

Options for `fromApp({ path?, token?, start? })`:
- `path`: Endpoint path resolved against `baseURL` (default: `"/__scenario"`).
- `token`: Service token string or `() => string` (default: `process.env.JOURNEY_TOKEN`).
- `start`: Optional command hint displayed if the app isn't running.

## 2. Security Rules (Mandatory)

Every call sends `Authorization: Bearer <JOURNEY_TOKEN>` and `Content-Type: application/json`.

| Condition | Required Status |
| --- | --- |
| `JOURNEY_TOKEN` env var is unset/empty | **`404`** (endpoint does not exist — safe by default in production) |
| Token is set, header missing or wrong | **`401`** (use constant-time compare) |
| Token matches | **`200`**–**`299`** JSON response (empty body treated as `{}`) |

**Never set `JOURNEY_TOKEN` in production.**

## 3. The Three Verbs

| Verb | Request | Purpose & Response |
| --- | --- | --- |
| **`GET /__scenario`** | *(empty)* | Health/auth probe before seeding. Return `200 { "ok": true }`. |
| **`POST /__scenario`** | `{ "scenario": { ... }, "keys": { "a.b": ... } }` | Create isolated test data for this run (use a unique ID/token per call so parallel runs never collide). Return JSON below. |
| **`DELETE /__scenario`** | `{ "token": "<id>" }` | Delete everything created by that `POST`. Must be idempotent (`200` even if unknown or already deleted). |

> **Note:** Both `scenario` (nested JSON tree) and `keys` (flat dot-path map like `"items.0.name"`) carry the exact same data with all `{{...}}` pointers already resolved — read whichever is more ergonomic in your language.

### `POST /__scenario` Response Shape (all fields optional)

```json
{
  "token": "9f1c2ab04d7e",
  "vars": {
    "user.email": "robin.9f1c2ab04d7e@example.test",
    "user.password": { "value": "kq3...", "secret": true }
  },
  "made": {
    "accountId": "acc_41",
    "email": "robin.9f1c2ab04d7e@example.test"
  },
  "enter": {
    "cookies": [{ "name": "session", "value": "9f1c2ab04d7e" }],
    "local": { "auth": { "token": "..." } },
    "session": { "tour-seen": "1" }
  }
}
```

| Field | What Journey Studio Does With It |
| --- | --- |
| `token` | Persisted to `.journey-studio/starts-open/` and passed back to `DELETE` (including after crashes). |
| `vars` | Available to journeys as `{{user.email}}`. Mark `secret: true` to mask in captures/logs. |
| `made` | Displayed in the Studio's **Starting data** inspector for debugging (values under secret-like names are hidden by default). |
| `enter` | Applied to the browser (`cookies`, `localStorage`, `sessionStorage`) *before* your app's code executes. |

## 4. Complete Runnable Examples (4 Languages)

The exact same test suite runs against four containerized implementations under [`examples/stacks/`](../examples/stacks/README.md):

| Stack | Implementation | Run Locally |
| --- | --- | --- |
| **Node.js** (`http`) | [`examples/stacks/node/server.mjs`](../examples/stacks/node/server.mjs) | `cd examples/stacks/node && npx journey-studio run` |
| **Python** (stdlib) | [`examples/stacks/python/app.py`](../examples/stacks/python/app.py) | `cd examples/stacks/python && npx journey-studio run` |
| **Go** (`net/http`) | [`examples/stacks/go/main.go`](../examples/stacks/go/main.go) | `cd examples/stacks/go && npx journey-studio run` |
| **.NET** (ASP.NET Core) | [`examples/stacks/dotnet/Program.cs`](../examples/stacks/dotnet/Program.cs) | `cd examples/stacks/dotnet && npx journey-studio run` |

Set `JOURNEY_NATIVE=1` to run with your local toolchain instead of Docker.

## 5. Optional: Deterministic AI / Assistant Replies

For apps with LLM/chat interfaces, declare `assistantAnswers({ tools })` in your setup fields so scenarios can script deterministic replies:

```json
"assistant": [
  { "when": "bought oat milk", "says": "Adding 1 carton of oat milk.", "tool": "add_items", "with": "{\"items\":[{\"name\":\"Oat milk\"}]}" },
  { "when": "/expir/", "says": "{{items.0.name}} expires soon." }
]
```

Your endpoint stores this list keyed to the seeded account/tenant, your test model adapter checks it first (matching substring or `/regex/` in `when`), and `DELETE` cleans it up.
