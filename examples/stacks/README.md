# One shop, several stacks

This folder holds one small app, the Corner Shop, written four times: in Python, Go, .NET and Node. Each version
answers at the scenario address, guarded by a service token, as described in
[`docs/APP-CONTRACT.md`](../../docs/APP-CONTRACT.md). Each runs in its own container. The scenario (`shop.mjs`), the
starting data (`journeys/starts/`) and the four journeys (`journeys/`) are shared. They are not changed per stack. If the same four journeys pass against an app, that app meets the contract.

## The stacks

| Stack  | Folder    | App file     | Port | Image                                 | Native command                            | Reads the scenario from |
| ------ | --------- | ------------ | ---- | ------------------------------------- | ----------------------------------------- | ----------------------- |
| Python | `python/` | `app.py`     | 4481 | `python:3-alpine`                     | `python3 app.py`                          | the `scenario` tree     |
| Go     | `go/`     | `main.go`    | 4482 | built on `golang:1-alpine`, run on `scratch` | `go run .`                         | the `scenario` tree     |
| .NET   | `dotnet/` | `Program.cs` | 4483 | built on `dotnet/sdk:8.0`, run on `dotnet/aspnet:8.0` | `dotnet run --urls http://127.0.0.1:4483` | the flat `keys` map |
| Node   | `node/`   | `server.mjs` | 4484 | `node:22-alpine`                      | `node server.mjs`                         | the `scenario` tree     |

Each app uses only what ships with its language or framework. Each folder has a `Dockerfile`, and
`docker-compose.yml` has one service per stack, named after its folder.

## Running a stack

The apps run in Docker. That is how they are delivered, and it needs no toolchain on the machine except Docker and
Node. From the stack's folder:

```sh
cd examples/stacks/go
node ../../../bin/journey-studio.mjs run
```

The run builds the stack's image, starts its container, runs the four journeys and prints one line for each. It
exits 0 when all four pass. When the run ends the container is removed. The first run of a stack pulls its base
images and takes longer. If something already answers on the port, the run uses it and starts nothing.

A second run on the same checkout keeps the journeys that already passed and runs nothing. Add `--fresh` to run them
again.

Evidence from a run (screenshots, results) is written to `.journey-studio/` in the stack's folder. That folder is not
committed.

### The app alone

```sh
cd examples/stacks
docker compose up --build go      # the shop at http://127.0.0.1:4482, until Ctrl+C
docker compose down               # remove every container of the examples
```

The compose project is named `journey-studio-examples`, so these commands touch no other containers. Each port is
published on `127.0.0.1` only.

### The service token

The scenario address is switched on by the token the container is started with. The compose file passes
`JOURNEY_TOKEN` into the container, and `shop.mjs` gives the same variable to the Studio. Both fall back to
`example-token`, so the examples run with nothing set. A real project takes the token from its secret store and has
no fallback.

A container started with an empty token has no scenario address:

```sh
JOURNEY_TOKEN= docker compose up --build go     # /__scenario answers 404
```

### Without Docker

Set `JOURNEY_NATIVE=1` to start the app with its own toolchain instead. This is for working on one of the apps.

```sh
cd examples/stacks/go
JOURNEY_NATIVE=1 node ../../../bin/journey-studio.mjs run
```

By hand: `JOURNEY_TOKEN=example-token go run .`, with the native command from the table. `go run` and `dotnet run`
start the app as a second process, which can stay up after a run. To stop it:

```sh
lsof -ti tcp:4482 -sTCP:LISTEN | xargs kill
```

### How a run starts the container

Each `journey.config.mjs` takes its `webServer` from `serve()` in `shop.mjs`. By default the command is
`node ../serve.mjs <stack>`, which runs `docker compose up --build <stack>` in the foreground and, when the Studio
stops it, runs `docker compose down <stack>`. With `JOURNEY_NATIVE=1` the command is the native one.

### The test

`test/examples.test.mjs` runs every stack through Docker, one after another, and is skipped when Docker is not
running. With `JOURNEY_NATIVE=1` it runs the stacks natively and skips a stack whose toolchain is not on the PATH. It
also starts each app by itself and checks the three answers of the address: `401` without the token, `200` with it,
`404` when the app has none. It brings the compose project down after every stack.

## The app, as a spec

To add a stack, implement the following. Copy a `journey.config.mjs`, a `Dockerfile` and a `.dockerignore` from
another folder and change the name, the port and the commands. Add a service to `docker-compose.yml`. The four
journeys must pass without changes.

### Starting

- The app listens on the address in the environment variable `HOST` and the port in `PORT`. Without `HOST` it
  listens on `127.0.0.1`, so a native run stays local. The image sets `HOST=0.0.0.0`, because inside a container the
  published port must reach the app. Without `PORT` it uses the port in the table above.
- The service token is the environment variable `JOURNEY_TOKEN`. When it is unset or empty, every request to
  `/__scenario` gets `404`, whatever the verb.
- When it is set, every request to `/__scenario` must carry `Authorization: Bearer <token>`. A request without the
  header, or with another value, gets `401`. The comparison is made in constant time.
- Everything is kept in memory. Nothing is stored between starts.

### The scenario address

For a request that carries the service token:

- `GET /__scenario` answers `200` with `{"ok": true}`.
- `POST /__scenario` receives `{ "scenario": {...}, "keys": {...} }`. The app:
  1. makes a random token (12 hex characters);
  2. makes an account: the email is the shopper's name in lower case, a dot, the token, then `@example.test`; the
     password is random;
  3. remembers a world under the token: the scenario, the account, and whether the visitor is signed in, which
     starts as the scenario's `signedIn`;
  4. answers:

     ```json
     {
       "token": "9f1c2ab04d7e",
       "vars": { "user.email": "robin.9f1c2ab04d7e@example.test", "user.password": "…" },
       "made": { "account": { "email": "robin.9f1c2ab04d7e@example.test", "password": "…" } },
       "enter": { "cookies": [{ "name": "shop", "value": "9f1c2ab04d7e" }] }
     }
     ```

- `DELETE /__scenario` receives `{ "token": "…" }`, forgets that world and answers `200` with `{}`. A token it does
  not know is not an error.

### The scenario's keys

| Key                       | Meaning                                                              |
| ------------------------- | -------------------------------------------------------------------- |
| `shopper`                 | The shopper's name. A scenario without it has an empty name.         |
| `signedIn`                | `true` when the visitor starts signed in.                            |
| `country`                 | Where the shopper lives. The app does not read it.                   |
| `billing.prefill.country` | The value the checkout's Country field starts with.                  |
| `items`                   | A list. Each item has `name` and `aisle`. May be empty or missing.   |
| `flags.banner`            | Optional. A sentence shown above the shopping list.                  |

`flags.banner` is not declared in `shop.mjs`. A scenario may carry keys the form does not know, and the app receives
them all the same.

### Who the visitor is

The cookie `shop` holds a token. The visitor's world is the one remembered under that token. A request without the
cookie, or with a token the app does not know, has no world.

### Pages

All pages are HTML in English (`lang="en"`), with a viewport meta tag and the title `<page title> · Corner Shop`. Text
that comes from the scenario or from a form is HTML-escaped.

Every page has the same shell:

- A header with a link to `/` that reads `Corner Shop`, after a small mark with the letter `C`. On the pages a visitor
  only sees signed in (the shopping list, the checkout, the placed order), the header also shows the shopper's name,
  and only the name. It does not repeat the words `Signed in as`, `Sign in` or `Check out`: each of those appears
  once on its page, so a journey that looks for the text finds one element.
- The content inside `<main>`, in one card.

The look comes from one stylesheet, inline in a `<style>` block, the same in all four apps. There are no external
files, fonts, images or scripts. The four apps answer byte for byte the same pages for the same scenario.

The spec is the texts, the labels, the roles, the form field names and the addresses below. The class names, the
card and the colours are not part of it; a new stack may copy them from another app or leave them out. Each label
wraps its input, so the field is found by its label.

For a `GET` to any path, the first rule that matches decides:

1. No world: the page "Closed", with the heading `The shop is closed` and the paragraph `No scenario has been set.`
2. The path is `/login`, or the visitor is not signed in: the page "Sign in". Heading `Sign in`. A form that posts to
   `/login` with a field labelled `Email` (name `email`), a field labelled `Password` (name `password`) and a button
   `Sign in`. There is no redirect to `/login`; the form is shown at the path that was asked for.
3. The path is `/checkout`: the page "Checkout". Heading `Checkout`. A form that posts to `/checkout` with a field
   labelled `Country` (name `country`) whose value is `billing.prefill.country`, and a button `Place order`.
4. Any other path: the page "Shopping list". If `flags.banner` is set, a paragraph with `role="status"` holding it.
   Then the heading `Shopping list`, the paragraph `Signed in as <shopper>`, a list with one entry per item (the name
   in a `<b>`, the aisle in a `<small>` of its own), and a link `Check out` to `/checkout`.

For a `POST` (form encoded):

1. No world: redirect to `/` with status `303`.
2. `/login`: the visitor is signed in if the posted `email` and `password` both equal the account's, and signed out
   otherwise. Then redirect to `/` with status `303`.
3. `/checkout`, not signed in: the page "Sign in", as for a `GET`. No order is placed.
4. `/checkout`, signed in: the page "Order placed". Heading `Order placed`, the paragraph
   `Shipping to <posted country>`, and the paragraph `<n> items for <shopper>`, where `n` is the number of items and
   the word is `item` when `n` is 1.
5. Any other path: `404`.

### What the journeys check

| Journey                 | Starting data   | Checks                                                                                  |
| ----------------------- | --------------- | --------------------------------------------------------------------------------------- |
| Check out at home       | `weekly`        | The Country field holds the shopper's own country; the order ships there with 3 items.  |
| Check out billed abroad | `billed-abroad` | The Country field holds `DE` although the shopper lives in `PL`.                        |
| See the delivery offer  | `weekly`        | The banner, with the country written into it, the shopper's name and the first item.    |
| Sign in                 | `signed-out`    | The email and password the app answered under `vars` sign the shopper in.               |
