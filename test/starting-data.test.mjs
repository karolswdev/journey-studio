// Starting data: a project plugs in how its data is made (here, an HTTP endpoint and a command), starting points are
// files, and the Studio does the careful parts: it asks first whether the data can be made, checks the values, and
// removes what a killed run left behind.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig, loadPlaywright } from "../src/config.mjs";
import { launchBrowser, runJourney } from "../src/runner.mjs";
import { createStudio } from "../src/server.mjs";
import { begin, leftovers, releaseLeftovers } from "../src/setups.mjs";

process.env.JOURNEY_BROWSER_CHANNEL ??= process.env.CI ? "" : "chrome";
const BIN = fileURLToPath(new URL("../bin/journey-studio.mjs", import.meta.url));
const INDEX = new URL("../src/index.mjs", import.meta.url).href;
const PORT = 4468;
let server, dir, config, pw, browser, up = true;
const calls = [];
const cli = (args) => new Promise((resolve) => execFile(process.execPath, [BIN, ...args], { cwd: dir, env: { ...process.env, NO_COLOR: "1" } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));
const start = (id, body) => fs.writeFile(path.join(dir, "journeys/starts", id + ".start.json"), JSON.stringify(body));
const journey = (setup) => ({ name: "Greeting", start: "/", ...(setup ? { setup } : {}), steps: [{ id: "s1", action: "expect", expect: [{ id: "c1", type: "text", text: "Hello Robin, 2 apples" }] }] });

before(async () => {
  // One server plays the app and its test backend. The app greets whoever the browser's storage says is signed in.
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (!up) return void req.socket.destroy();
    if (req.method === "POST") {
      let text = "";
      for await (const chunk of req) text += chunk;
      const body = JSON.parse(text || "{}");
      calls.push([url.pathname, body]);
      if (url.pathname === "/test/seed") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token: { id: 7 }, data: { session: `${body.values.name}, ${body.values.apples} apples` }, vars: { "user.name": body.values.name }, made: { orchardId: "o-1", pickers: [{ email: "robin@orchard.test", password: "pw-robin" }] } }));
      return void res.writeHead(200, { "content-type": "application/json" }).end("{}");
    }
    res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><meta charset="utf-8"><title>Orchard</title><h1 id="h"></h1><script>h.textContent = "Hello " + (localStorage.getItem("session") ?? "stranger")</script>');
  });
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-studio-data-"));
  await fs.mkdir(path.join(dir, "journeys/starts"), { recursive: true });
  await fs.writeFile(path.join(dir, "seed.mjs"), 'let t = ""; for await (const c of process.stdin) t += c; const i = JSON.parse(t); console.log("seeding"); console.log(JSON.stringify(i.token ? {} : { token: "cmd-1", vars: { "user.name": i.values.name } }));');
  await fs.writeFile(path.join(dir, "journey.config.mjs"), `import { browserStorage, fromCommand, fromHttp } from ${JSON.stringify(INDEX)};
const fields = [{ key: "name", label: "Name", type: "text", default: "Robin" }, { key: "apples", label: "Apples", type: "number", default: 0, min: 0, max: 9 }];
export default {
  name: "Orchard",
  baseURL: "http://127.0.0.1:${PORT}",
  setups: {
    orchard: { label: "Orchard", fields, provides: { "user.name": { label: "Their name" } }, presets: { bare: { label: "Bare tree", values: { apples: 0 } } },
      ...fromHttp({ seed: "http://127.0.0.1:${PORT}/test/seed", release: "http://127.0.0.1:${PORT}/test/release", start: "npm run backend" }),
      enter: browserStorage({ local: (data) => ({ session: data.session }) }) },
    script: { label: "By a script", fields, ...fromCommand({ seed: "node seed.mjs", release: "node seed.mjs", cwd: ${JSON.stringify(dir)} }) },
  },
};
`);
  await start("two-apples", { name: "Two apples", setup: "orchard", values: { apples: 2 } });
  await fs.writeFile(path.join(dir, "journeys/greeting.journey.json"), JSON.stringify(journey({ use: "orchard", preset: "two-apples" })));
  config = await loadConfig(dir);
  pw = loadPlaywright(fileURLToPath(new URL("..", import.meta.url)));
  browser = await launchBrowser(config, pw);
});
after(async () => {
  await browser?.close();
  server?.close();
  await fs.rm(dir, { recursive: true, force: true });
});

test("a starting point kept as a file is made through the project's endpoint, entered, and removed", async () => {
  const run = await runJourney(config, pw, { id: "greeting", journey: journey({ use: "orchard", preset: "two-apples" }), browser });
  assert.equal(run.status, "passed", run.error?.message);
  assert.deepEqual(calls, [["/test/seed", { values: { name: "Robin", apples: 2 } }], ["/test/release", { token: { id: 7 } }]], "defaults, then the file's values; removed with the token alone");
  assert.deepEqual(await leftovers(config), []);
  // The journey's own edits go on top of the starting point.
  calls.length = 0;
  const made = await begin(config, { use: "orchard", preset: "two-apples", values: { name: "Sam" } }, { platform: "ios" });
  assert.equal(made.vars["user.name"].value, "Sam");
  assert.equal(made.vars["user.name"].label, "Their name");
  await made.cleanup();
  await made.cleanup();
  assert.equal(calls.filter(([p]) => p === "/test/release").length, 1, "cleanup runs once however often it is called");
});

test("values that break the form's rules, and a starting point that is gone, are said before any data is made", async () => {
  calls.length = 0;
  await assert.rejects(begin(config, { use: "orchard", values: { apples: 40 } }), /Apples must be at most 9/);
  await assert.rejects(begin(config, { use: "orchard", preset: "windfall" }), /starts from “windfall”, which no longer exists/);
  assert.deepEqual(calls, []);
});

test("a backend that is down is named, with how to start it, and nothing is attempted", async () => {
  up = false;
  calls.length = 0;
  try {
    const failure = await begin(config, { use: "orchard", preset: "bare" }).catch((e) => e);
    assert.match(failure.message, /Nothing answers at http:\/\/127\.0\.0\.1:4468/);
    assert.equal(failure.hint, "Start it with: npm run backend");
  } finally {
    up = true;
  }
  assert.deepEqual(calls, []);
});

test("data left by a run that was killed is removed by the next one", async () => {
  calls.length = 0;
  await fs.mkdir(path.join(config.dataPath, "starts-open"), { recursive: true });
  await fs.writeFile(path.join(config.dataPath, "starts-open", "old.json"), JSON.stringify({ setup: "orchard", token: { id: 3 }, pid: 2 ** 22 + 7, at: 1 }));
  assert.equal((await leftovers(config)).length, 1);
  assert.deepEqual(await releaseLeftovers(config), { released: 1, failed: [] });
  assert.deepEqual(calls, [["/test/release", { token: { id: 3 } }]]);
  assert.deepEqual(await leftovers(config), []);
});

test("a command of the project's own can make the data, and the command line proves every starting point", async () => {
  const made = await begin(config, { use: "script", values: { name: "Jo" } });
  assert.equal(made.vars["user.name"].value, "Jo", "the last line it prints is its answer");
  await made.cleanup();
  await start("script-start", { name: "From a script", setup: "script", values: { apples: 1 } });
  const ok = await cli(["data", "check"]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /✓ Two apples orchard:two-apples · made and removed/);
  assert.match(ok.out, /✓ Bare tree orchard:bare/);
  assert.match(ok.out, /✓ From a script script:script-start/);
  await start("too-many", { name: "Too many", setup: "orchard", values: { apples: 12 } });
  await fs.writeFile(path.join(dir, "journeys/lost.journey.json"), JSON.stringify(journey({ use: "orchard", preset: "windfall" })));
  const bad = await cli(["data", "check"]);
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /✗ Too many orchard:too-many — Apples must be at most 9\./);
  assert.match(bad.out, /✗ lost — starts from “windfall”, which does not exist/);
  await fs.rm(path.join(dir, "journeys/starts/too-many.start.json"));
  await fs.rm(path.join(dir, "journeys/lost.journey.json"));
});

test("the Studio makes, lists, tries and deletes starting points", async () => {
  const studio = await createStudio(await loadConfig(dir));
  const base = `http://127.0.0.1:${await studio.listen(0, "127.0.0.1")}/api`;
  const api = async (pathname, method = "GET", body) => {
    const r = await fetch(base + pathname, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  };
  try {
    const made = await api("/starts", "PUT", { setup: "orchard", name: "Five apples", values: { apples: 5 } });
    assert.equal(made.id, "five-apples");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "journeys/starts/five-apples.start.json"), "utf8")), { name: "Five apples", setup: "orchard", values: { apples: 5 } });
    assert.equal((await api("/starts", "PUT", { setup: "orchard", name: "Orchard glut", values: { apples: 50 } })).status, 400, "a starting point that could not be made is not saved");
    const all = await api("/starts");
    const orchard = all.setups.find((s) => s.id === "orchard");
    assert.deepEqual(orchard.ready, { ok: true });
    assert.deepEqual(orchard.presets.map((p) => [p.id, !!p.shipped, p.journeys.map((j) => j.id)]), [["five-apples", false, []], ["two-apples", false, ["greeting"]], ["bare", true, []]]);
    assert.ok((await api("/project")).setups.find((s) => s.id === "orchard").presets.some((p) => p.id === "five-apples"), "a journey can choose it");
    const tried = await api("/starts/try", "POST", { setup: "orchard", values: { name: "Kit", apples: 5 } });
    assert.equal(tried.ok, true, tried.error);
    assert.match(tried.shot, /^data:image\/jpeg;base64,/);
    // What was made can be looked at, with anything secret held back until one value is asked for.
    assert.deepEqual(tried.look.stages.map((x) => [x.name, x.ok]), [["ready", true], ["seed", true], ["enter", true], ["release", true]]);
    assert.deepEqual(tried.look.made, { orchardId: "o-1", pickers: [{ email: "robin@orchard.test", password: { $secret: true } }] });
    // What a journey could type: what the setup provides, then every key of the scenario itself.
    assert.deepEqual(tried.look.vars, [
      { name: "user.name", label: "Their name", secret: false, value: "Kit" },
      { name: "name", label: "Name", secret: false, value: "Kit" },
      { name: "apples", label: "Apples", secret: false, value: "5" },
    ]);
    assert.doesNotMatch(JSON.stringify(tried), /pw-robin/);
    assert.equal((await api("/starts/reveal", "POST", { id: tried.look.id, path: ["pickers", 0, "password"] })).value, "pw-robin");
    assert.equal((await api("/starts/reveal", "POST", { id: tried.look.id, path: ["pickers", 0] })).status, 404);
    // Held data stays in the app's backend until it is released.
    calls.length = 0;
    const held = await api("/starts/hold", "POST", { setup: "orchard", name: "Five apples", values: { apples: 5 } });
    assert.equal(held.ok, true, held.error);
    assert.deepEqual(calls.map(([p]) => p), ["/test/seed"], "made, and neither entered nor removed");
    assert.deepEqual((await api("/starts")).held.map((h) => [h.id, h.name, h.held]), [[held.look.id, "Five apples", true]]);
    assert.equal((await leftovers(await loadConfig(dir))).length, 0, "it belongs to a Studio that is running");
    await api("/starts/held/release", "POST", { id: held.look.id });
    assert.deepEqual(calls.map(([p]) => p), ["/test/seed", "/test/release"]);
    assert.deepEqual((await api("/starts")).held, []);
    assert.equal((await api("/starts?id=bare", "DELETE")).status, 404, "one that ships with the setup is not a file");
    assert.equal((await api("/starts?id=five-apples", "DELETE")).status, 200);
    assert.deepEqual((await api("/starts")).setups.find((s) => s.id === "orchard").presets.map((p) => p.id), ["two-apples", "bare"]);
  } finally {
    await studio.close();
  }
});
