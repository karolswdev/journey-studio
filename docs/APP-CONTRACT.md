# The app contract

An app takes part in Journey Studio by answering at one address, guarded by one service token. This page is for the
person who writes that address. It does not depend on what the app is written in.

Before a journey runs, Journey Studio sends the app a scenario: the starting data the journey needs, as a tree of
keys. The app makes that true (creates the account, the rows, the flags) and answers how the browser gets in. After
the journey, Journey Studio asks the app to remove what it made.

This address is the only way Journey Studio changes anything in an app. It does not write to a database and it runs
no seeding code of the project's. Behind the address the app calls whatever of its own it needs.

The address is `/__scenario` unless the project chooses another. It is resolved against the project's `baseURL`.

## The service token

Every call carries the header `Authorization: Bearer <service token>`. The Studio and the app are given the same
token; the examples use the environment variable `JOURNEY_TOKEN` on both sides. For an app that runs in a container,
the token is passed in when the container is started. That is the switch: the scenario address is on in a container
started with a token and absent in one started without.

The app must follow three rules:

- No token configured: the address does not exist. Answer `404` to every verb. An app that was never given a token
  cannot have the address by accident.
- A token configured, and the header missing or different: answer `401`. Compare in constant time where the standard
  library offers it.
- A token configured, and the header equal to `Bearer <token>`: do what was asked.

Never configure the token in production. The address creates accounts and hands out sessions.

The app decides what the token may do. Keep the handler thin and have it call the app's own services: the code that
creates accounts, sets sign-in state, sends notifications and makes invitations. Data made that way obeys the same
rules as data made by a person, and the handler does not need its own path into the database.

The token is a secret. Take it from the place the project keeps its secrets, and use a different one for each
environment that has the address.

## The three verbs

Every request carries `content-type: application/json` and the `Authorization` header above. Every answer with a
body must be JSON. An empty body is read as `{}`. Any status from 200 to 299 is success. Journey Studio waits 25 seconds for each answer.

### GET: is it ready

```
GET /__scenario
```

Answer `200`. The body is not read. Journey Studio asks this before it makes any data, to learn whether the app is up,
has its scenario address, and accepts the token.

### POST: make this true

```
POST /__scenario

{
  "scenario": {
    "shopper": "Robin",
    "signedIn": true,
    "country": "SE",
    "billing": { "prefill": { "country": "SE" } },
    "items": [
      { "name": "Strawberries", "aisle": "Produce" },
      { "name": "Oat milk", "aisle": "Dairy" }
    ],
    "flags": { "banner": "Free delivery in SE this week" }
  },
  "keys": {
    "shopper": "Robin",
    "signedIn": true,
    "country": "SE",
    "billing.prefill.country": "SE",
    "items.0.name": "Strawberries",
    "items.0.aisle": "Produce",
    "items.1.name": "Oat milk",
    "items.1.aisle": "Dairy",
    "flags.banner": "Free delivery in SE this week"
  }
}
```

Answer `200` with any of these fields. All are optional.

```json
{
  "token": "9f1c2ab04d7e",
  "vars": { "user.email": "robin.9f1c2ab04d7e@example.test", "user.password": "kq3…" },
  "made": { "accountId": "acc_41", "email": "robin.9f1c2ab04d7e@example.test" },
  "enter": {
    "cookies": [{ "name": "shop", "value": "9f1c2ab04d7e" }],
    "local": { "auth-storage": { "state": { "token": "…" }, "version": 0 } },
    "session": { "tour-seen": "1" }
  }
}
```

| Field           | What it is for                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| `token`         | Names what this `POST` made. Journey Studio stores it and sends it back with `DELETE`. It is not the service token. |
| `vars`          | Named values that exist only once the data is made, such as a generated email. See below.                         |
| `made`          | What a person may want to look at: ids, an account's email. See below.                                            |
| `enter.cookies` | Cookies set in the browser before its first page. Each is `{ "name", "value" }`. They are set for `baseURL`.      |
| `enter.local`   | Entries written to `localStorage` before the app's own code runs. A value that is not a string is written as JSON. |
| `enter.session` | The same for `sessionStorage`.                                                                                    |

`vars`. A journey writes `{{user.email}}` to type or expect a value the app answered. A value is a string, or an
object `{ "value", "label", "secret" }`. A name does not have to be declared in the setup. Declaring it under
`provides` does three things: it gives the value a label (otherwise the name is the label), `secret: true` marks it
as a secret, and a scenario value may then point at it (`"{{user.email}}"`) without being reported as a pointer at a
key that does not exist. The Starting data screen also reports a journey that uses a name which is neither a key of
the scenario nor declared under `provides`.

`made`. Journey Studio does not act on it. The Starting data screen shows it under "What was made", in this way:

- A single value at the top level (a string, a number, a boolean) is shown as a line of name and value.
- A list under the same key as a list field of the setup is matched to that field's rows by position, and each
  row shows the single values of its entry.
- An object nested inside `made` is not shown.
- A value under a name that reads like a secret (`password`, `secret`, `token`, `apiKey`, `credential`) is hidden
  until a person asks for it. A setup that lists `secrets` hides exactly those names instead.

Each `POST` is one visitor's world. Journeys can run side by side, so make data that does not collide: put something
unique (the token works) in emails and names that must be unique.

### DELETE: remove it again

```
DELETE /__scenario

{ "token": "9f1c2ab04d7e" }
```

Answer `200`. Remove what the `POST` that answered this token made. The token is all the app receives, so that data
can be removed after a run that crashed. Answer `200` for a token the app does not know, and for a missing or `null`
token: a removal can be asked for twice, or for a `POST` that never answered one.

### Errors

A `404` tells Journey Studio the app has no scenario address. A `401` or `403` tells it the app refused the service
token. It reports each in those words. For any other status outside 200 to 299 it reports the status and the first
200 characters of the body, so a plain sentence in the body is useful.

## The two shapes

The scenario arrives twice in the same `POST`. Read whichever is natural in your stack. They always say the same.

- `scenario` is the tree: objects inside objects, lists as arrays, values with their JSON types.
- `keys` is the tree flat: one entry per single value, named by its path with dots. A list item's position is part of
  the path: `items.0.name`, `items.1.name`. Values keep their JSON types (`true` stays a boolean).

An empty list or an empty object has no single values, so it leaves nothing in `keys`. To read a list from `keys`,
count up from `0` until a key is missing.

A scenario can carry keys the setup's form does not declare (`flags.banner` above). They arrive like any other.

## Pointers are already followed

A value in a scenario file can point at another key: `"{{country}}"`, or `"Free delivery in {{country}} this week"`.
Journey Studio follows every pointer before it sends anything. The app never sees `{{…}}` and does not need to know
that pointers exist. In the example above, `billing.prefill.country` was written as `{{country}}` and arrives as
`"SE"`.

## Wiring it in `journey.config.mjs`

On the Journey Studio side a setup describes the scenario's fields. `fromApp()` supplies the parts that talk to the
app; spread it into the setup. No other code of the project runs on the Studio's side.

```js
import { defineConfig, fromApp } from "journey-studio";

const shop = {
  label: "Corner Shop",
  fields: [
    { key: "shopper", label: "Shopper", type: "text", default: "Robin" },
    { key: "signedIn", label: "Starts signed in", type: "boolean", default: true },
  ],
  // The names the app answers under `vars`.
  provides: {
    "user.email": { label: "Shopper's email" },
    "user.password": { label: "Shopper's password", secret: true },
  },
  // A real project takes the service token from its secret store.
  ...fromApp({ token: () => process.env.JOURNEY_TOKEN ?? "example-token" }),
};

export default defineConfig({
  name: "Corner Shop",
  baseURL: "http://127.0.0.1:4481",
  // The app's container, started with the service token the Studio sends. The first build is given time.
  webServer: {
    command: "docker compose up --build shop",
    env: { JOURNEY_TOKEN: process.env.JOURNEY_TOKEN ?? "example-token" },
    timeout: 300000,
  },
  setups: { shop },
});
```

```yaml
# docker-compose.yml
services:
  shop:
    build: .
    init: true
    environment:
      JOURNEY_TOKEN: ${JOURNEY_TOKEN-}   # empty or unset: no scenario address
      PORT: "4481"
    ports:
      - "127.0.0.1:4481:4481"
```

The app in the container must listen on every interface (`0.0.0.0`), or the published port does not reach it. Publish
the port on `127.0.0.1` so the address is not open to the network.

Journey Studio starts `webServer.command` when nothing answers at `baseURL`, and stops it by signalling the command
when the run ends. A `docker compose up` that is signalled this way can leave its container running. The examples
start it through a small wrapper, [`examples/stacks/serve.mjs`](../examples/stacks/serve.mjs), which runs
`docker compose down <service>` when it is told to stop. An app that is started outside the Studio (a CI service, a
terminal) needs none of this: the Studio uses whatever answers at `baseURL`.

The full setup is in [`examples/stacks/shop.mjs`](../examples/stacks/shop.mjs). Its `serve()` returns the
`webServer` block for each example: the container by default, or the stack's native command (`python3 app.py`,
`go run .`) when `JOURNEY_NATIVE=1` is set.

`fromApp` takes three options, all optional:

| Option  | Default                 | Meaning                                                                          |
| ------- | ----------------------- | -------------------------------------------------------------------------------- |
| `path`  | `/__scenario`           | The address, resolved against `baseURL`.                                         |
| `token` | `JOURNEY_TOKEN` (env)   | The service token: a string, or a function that returns it when a call is made.  |
| `start` | none                    | A command shown to the person when nothing answers, as the way to start the app. |

Without a token from either place the Studio refuses to call and says so.

## A minimal implementation in each stack

[`examples/stacks`](../examples/stacks/README.md) holds one small shop written in four stacks. The same scenarios and
journeys pass against each. Each runs in a container:

```sh
cd examples/stacks/python
node ../../../bin/journey-studio.mjs run     # builds the image, starts the container, runs the journeys, removes it
```

```sh
cd examples/stacks
docker compose up --build python             # the app alone, at http://127.0.0.1:4481
```

`JOURNEY_NATIVE=1` before the first command starts the app with its own toolchain instead of Docker.

The excerpts below are shortened; the files are complete and runnable.

### Python, standard library ([`examples/stacks/python/app.py`](../examples/stacks/python/app.py))

```python
TOKEN = os.environ.get("JOURNEY_TOKEN", "")

def scenario(self, method, raw=""):
    if not TOKEN:
        return self.send(404, "text/plain", "Not found")
    if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), f"Bearer {TOKEN}".encode()):
        return self.send(401, "text/plain", "Unauthorized")
    body = json.loads(raw or "{}")
    if method == "GET":
        return self.json({"ok": True})
    if method == "DELETE":
        WORLDS.pop(body.get("token"), None)
        return self.json({})
    tree = body["scenario"]
    token = secrets.token_hex(6)
    account = {"email": f'{shopper(tree).lower()}.{token}@example.test', "password": secrets.token_urlsafe(9)}
    WORLDS[token] = {"scenario": tree, "account": account, "signed_in": bool(tree.get("signedIn"))}
    self.json({
        "token": token,
        "vars": {"user.email": account["email"], "user.password": account["password"]},
        "made": {"account": account},
        "enter": {"cookies": [{"name": "shop", "value": token}]},
    })
```

### Go, `net/http` ([`examples/stacks/go/main.go`](../examples/stacks/go/main.go))

```go
var token = os.Getenv("JOURNEY_TOKEN")

func scenario(w http.ResponseWriter, r *http.Request) {
	if token == "" {
		send(w, http.StatusNotFound, "text/plain", "Not found")
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
		send(w, http.StatusUnauthorized, "text/plain", "Unauthorized")
		return
	}
	var body struct {
		Scenario map[string]any `json:"scenario"`
		Token    string         `json:"token"`
	}
	json.NewDecoder(r.Body).Decode(&body)

	switch r.Method {
	case http.MethodGet:
		sendJSON(w, map[string]any{"ok": true})
	case http.MethodDelete:
		delete(worlds, body.Token)
		sendJSON(w, map[string]any{})
	case http.MethodPost:
		tree := body.Scenario
		made := random(6, hex.EncodeToString)
		// ... make the account, remember the world under `made` ...
		sendJSON(w, map[string]any{
			"token": made,
			"vars":  map[string]any{"user.email": email, "user.password": password},
			"made":  map[string]any{"account": account},
			"enter": map[string]any{"cookies": []map[string]string{{"name": "shop", "value": made}}},
		})
	}
}
```

### .NET, ASP.NET Core minimal API ([`examples/stacks/dotnet/Program.cs`](../examples/stacks/dotnet/Program.cs))

This one reads the flat `keys` map.

```csharp
var serviceToken = Environment.GetEnvironmentVariable("JOURNEY_TOKEN") ?? "";

// Null when the call carries the service token; otherwise the answer to give instead.
IResult? Refused(HttpContext http) =>
    CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(http.Request.Headers.Authorization.ToString()), Encoding.UTF8.GetBytes($"Bearer {serviceToken}"))
        ? null
        : Results.Text("Unauthorized", "text/plain; charset=utf-8", statusCode: 401);

if (serviceToken != "")
{
    app.MapGet("/__scenario", (HttpContext http) => Refused(http) ?? Results.Json(new { ok = true }));

    app.MapPost("/__scenario", async (HttpContext http) =>
    {
        if (Refused(http) is { } refused) return refused;
        var body = await http.Request.ReadFromJsonAsync<JsonElement>();
        var keys = body.GetProperty("keys").Deserialize<Dictionary<string, JsonElement>>()!;
        // keys["shopper"], keys["billing.prefill.country"], keys["items.0.name"], ...
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
        // ... make the account, remember the world under the token ...
        return Results.Json(new
        {
            token,
            vars = new Dictionary<string, string> { ["user.email"] = email, ["user.password"] = password },
            made = new { account = new { email, password } },
            enter = new { cookies = new[] { new { name = "shop", value = token } } },
        });
    });

    app.MapDelete("/__scenario", async (HttpContext http) => { /* refuse, or forget the world under body.token */ });
}
else
{
    app.Map("/__scenario", NotFound);
}
```

### Node, built-in `http` ([`examples/stacks/node/server.mjs`](../examples/stacks/node/server.mjs))

```js
const TOKEN = process.env.JOURNEY_TOKEN ?? "";

function allowed(req) {
  const given = Buffer.from(req.headers.authorization ?? ""), wanted = Buffer.from(`Bearer ${TOKEN}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

function scenario(req, res, raw) {
  if (!TOKEN) return send(res, 404, "text/plain", "Not found");
  if (!allowed(req)) return send(res, 401, "text/plain", "Unauthorized");
  const method = req.method, body = JSON.parse(raw || "{}");
  if (method === "GET") return json(res, { ok: true });
  if (method === "DELETE") {
    WORLDS.delete(body.token);
    return json(res, {});
  }
  const tree = body.scenario;
  const token = randomBytes(6).toString("hex");
  const account = { email: `${String(tree.shopper ?? "").toLowerCase()}.${token}@example.test`, password: randomBytes(9).toString("base64url") };
  WORLDS.set(token, { scenario: tree, account, signedIn: Boolean(tree.signedIn) });
  json(res, {
    token,
    vars: { "user.email": account.email, "user.password": account.password },
    made: { account },
    enter: { cookies: [{ name: "shop", value: token }] },
  });
}
```

## Checklist

- `GET` answers `200` when the app can make data.
- `POST` makes the scenario true and answers JSON; what the browser needs to get in is under `enter`.
- `DELETE` removes what one `POST` made, given the `token` that `POST` answered, and does not fail on a token it does not know.
- All three answer `404` when the app has no service token configured, and `401` when the call does not carry it.
- The token is never configured in production.

## What the assistant answers

An app whose screens talk to a language model cannot be tested against the model itself: the answer changes from run to run. A scenario can say what the model answers instead. This is a part of a scenario that means the same thing in every app, so it has one shape.

```json
"assistant": [
  { "when": "bought oat milk", "says": "Adding 1 carton of oat milk.", "tool": "add_items", "with": "{\"items\":[{\"name\":\"Oat milk\"}]}" },
  { "when": "/expir/", "says": "{{items.0.name}} are the first to go." }
]
```

| Key | Meaning |
| --- | --- |
| `when` | Words found anywhere in what the person said, ignoring case and spacing, or a `/pattern/`. Empty: any message. The first entry that fits is used. |
| `says` | The words of the answer. |
| `tool` | Optional. The tool the model calls, by the name the app's model layer knows it under. |
| `with` | Optional. That tool's arguments, as JSON. Pointers inside it are followed like anywhere else. |

Declare the field with `assistantAnswers({ tools })` from `journey-studio` in the setup's `fields`, so every project's scenarios and the Studio's editor agree on it.

What the app does with it:

1. The journey endpoint keeps the list with the data it made, for as long as that data lives, and drops it on `DELETE`.
2. Whatever stands in for the model under test asks that list first. On a fit it returns the answer in the model layer's own shape: content for plain words, a tool call with the arguments for a structured answer. The rest of the app (parsing, cards, buttons) runs as it does in production.
3. An entry belongs to the scenario that declared it. Two scenarios alive at once must not answer for each other: key the list by something of the scenario's own (an account, a tenant).
4. With no fit, the stand-in answers as it would without a list.

For a complete multi-language implementation of the scenario contract (`POST`, `DELETE`, `GET /health`), see the four runnable apps in [`examples/stacks/`](../examples/stacks/README.md) (Node, Python, Go, and .NET).
