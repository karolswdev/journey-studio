// A Studio other people reach: what it sends to protect itself, how wrong keys are slowed, where its browser may go,
// and the served kind (`journey-studio serve`) where people look and comment and nothing else changes.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createAccounts } from "../src/accounts.mjs";
import { loadConfig } from "../src/config.mjs";
import { createStudio } from "../src/server.mjs";
import { demoApp, project } from "./helpers.mjs";

const PORT = 4431;
const BIN = fileURLToPath(new URL("../bin/journey-studio.mjs", import.meta.url));
let stopApp, team, served, elsewhere;
const keys = {};

async function open(studio) {
  return `http://127.0.0.1:${await studio.listen(0, "127.0.0.1")}`;
}
const caller = (base) => async (key, method, route, body, headers = {}) => {
  const r = await fetch(base + (route.startsWith("/api") || route === "/" || route.startsWith("/files") || route === "/healthz" ? route : "/api" + route), { method, headers: { ...(key ? { "x-studio-key": key } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})), headers: r.headers };
};
const cli = (cwd, ...args) => new Promise((resolve) => execFile(process.execPath, [BIN, ...args, "--cwd", cwd], { env: { ...process.env, NO_COLOR: "1" } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));

before(async () => {
  stopApp = await demoApp(PORT);
  // Something that is not the app, standing in for a service on the Studio's own machine.
  elsewhere = createServer((_, res) => res.end("<h1>Private</h1>"));
  await new Promise((r) => elsewhere.listen(0, "127.0.0.1", r));

  const a = await project(PORT, '  review: { access: "team" },');
  const studio = await createStudio(a.config);
  team = { ...a, studio, base: await open(studio), admin: (await studio.accounts.bootstrap()).key };
  team.call = caller(team.base);

  // The served kind: the same project files, people and threads in a folder of their own.
  const b = await project(PORT);
  const config = await loadConfig(b.dir, { serve: true, state: "state" });
  const studio2 = await createStudio(config);
  served = { ...b, config, studio: studio2, base: await open(studio2) };
  served.call = caller(served.base);
});
after(async () => {
  await team?.studio.close();
  await served?.studio.close();
  elsewhere?.close();
  stopApp?.();
  await team?.remove();
  await served?.remove();
});

test("every answer carries the headers that keep the page to itself", async () => {
  for (const route of ["/", "/api/me", "/healthz"]) {
    const { headers } = await team.call(null, "GET", route);
    assert.equal(headers.get("x-content-type-options"), "nosniff", route);
    assert.equal(headers.get("x-frame-options"), "DENY", route);
    const csp = headers.get("content-security-policy");
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/, "scripts written into a page are not trusted");
  }
  assert.equal((await team.call(null, "GET", "/healthz")).status, 200, "being up is no secret");
  assert.equal((await team.call(null, "GET", "/journeys")).status, 401);
  // Behind a proxy that ends TLS the session cookie is only ever sent over it.
  const proxied = await project(PORT, '  review: { access: "team" }, server: { trustProxy: true },');
  const studio = await createStudio(proxied.config);
  try {
    const call = caller(await open(studio));
    const { key } = await studio.accounts.bootstrap();
    const login = await call(null, "POST", "/login", { key }, { "x-forwarded-proto": "https" });
    assert.match(login.headers.get("set-cookie"), /HttpOnly; SameSite=Strict;.*; Secure/);
    assert.match(login.headers.get("strict-transport-security"), /max-age/);
    assert.doesNotMatch((await call(null, "POST", "/login", { key })).headers.get("set-cookie"), /Secure/);
  } finally {
    await studio.close();
    await proxied.remove();
  }
});

test("wrong keys from one address are slowed down, and the right key waits with them", async () => {
  const a = await project(PORT, '  review: { access: "team" },');
  const studio = await createStudio(a.config);
  try {
    const call = caller(await open(studio));
    const { key } = await studio.accounts.bootstrap();
    for (let i = 0; i < 4; i++) assert.equal((await call(null, "POST", "/login", { key: "js_guess" + i })).status, 401);
    for (let i = 0; i < 4; i++) assert.equal((await call("js_guess" + i, "GET", "/journeys")).status, 401);
    const locked = await call(null, "POST", "/login", { key });
    assert.equal(locked.status, 429);
    assert.match(locked.body.error, /Wait ten minutes/);
    assert.equal((await call(key, "GET", "/journeys")).status, 429);
  } finally {
    await studio.close();
    await a.remove();
  }
});

test("the browser of a shared Studio opens the app and nothing else", async () => {
  const { call, admin } = team;
  const outside = `http://127.0.0.1:${elsewhere.address().port}/`;
  const made = await call(admin, "POST", "/journeys", { name: "Wander off", journey: { start: "/", steps: [{ action: "goto", url: outside }] } });
  assert.equal(made.status, 201, made.body.error);
  const started = await call(admin, "POST", "/runs", { journey: made.body.id });
  let run;
  for (let i = 0; i < 150; i++) {
    run = (await call(admin, "GET", `/run?id=${started.body.runs[0].id}`)).body.run;
    if (!["queued", "running"].includes(run.status)) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(run.status, "failed");
  assert.match(run.steps[0].error, /outside the app/);
  assert.match(run.steps[0].hint, /browser\.origins/);

  // Starting somewhere else is refused the same way.
  const start = await call(admin, "POST", "/journeys", { name: "Start elsewhere", journey: { start: outside, steps: [] } });
  const second = await call(admin, "POST", "/runs", { journey: start.body.id });
  for (let i = 0; i < 150; i++) {
    run = (await call(admin, "GET", `/run?id=${second.body.runs[0].id}`)).body.run;
    if (!["queued", "running"].includes(run.status)) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(run.status, "failed");
  assert.match(run.error.hint, /only opens pages of the app/);
});

test("a served Studio: people are added from the command line, look and comment, and nothing else changes", async () => {
  const { call, dir, config } = served;
  assert.equal(config.statePath, path.join(dir, "state"));

  // Nobody yet, and no key is ever made by the server itself.
  assert.equal((await call(null, "GET", "/me")).body.access, "team");
  assert.equal((await served.studio.accounts.list()).length, 0);

  // The first person is an admin; the key goes to a file only they can read, and the running Studio knows them at once.
  const keyFile = path.join(dir, "karol.key");
  const added = await cli(dir, "people", "add", "Karol", "--state", "state", "--key-file", keyFile);
  assert.equal(added.code, 0, added.out);
  assert.match(added.out, /can sign in as an admin/);
  assert.doesNotMatch(added.out, /js_/, "the key is not printed when it goes to a file");
  assert.equal((await fs.stat(keyFile)).mode & 0o777, 0o600);
  keys.admin = (await fs.readFile(keyFile, "utf8")).trim();
  assert.equal((await cli(dir, "people", "add", "Karol", "--state", "state", "--key-file", keyFile)).code, 1, "a key file is never overwritten");
  const robin = await cli(dir, "people", "add", "Robin", "--state", "state");
  keys.reviewer = /js_[\w-]+/.exec(robin.out)[0];
  assert.match(robin.out, /as a reviewer/);
  assert.match((await cli(dir, "people", "--state", "state")).out, /Karol\s+admin[\s\S]*Robin\s+reviewer/);
  await fs.access(path.join(dir, "state", "accounts.json"));
  await assert.rejects(fs.access(path.join(dir, ".journey-studio", "accounts.json")), "people are kept apart from the pictures");

  const project = (await call(keys.reviewer, "GET", "/project")).body;
  assert.equal(project.readOnly, true);
  assert.equal(project.me.name, "Robin");
  assert.equal((await call(keys.reviewer, "GET", "/journeys")).body.journeys.length, 4);

  // Looking and commenting work. The thread lands in the state folder.
  const thread = await call(keys.reviewer, "POST", "/threads", { page: "sign-in", pageName: "Sign in", body: "The button is hard to see." });
  assert.equal(thread.status, 201, thread.body.error);
  assert.equal((await call(keys.reviewer, "POST", `/thread/comments?id=${thread.body.thread.id}`, { body: "Still true today." })).status, 201);
  assert.equal((await call(keys.admin, "PATCH", `/thread?id=${thread.body.thread.id}`, { status: "resolved" })).body.thread.status, "resolved");
  assert.match(await fs.readFile(path.join(dir, "state", "reviews", "threads.json"), "utf8"), /hard to see/);

  // Everything that would run something or change a file of the project is refused, whoever asks.
  const before = await fs.readFile(path.join(dir, "journeys", "sign-in.journey.json"), "utf8");
  const journey = (await call(keys.admin, "GET", "/journey?id=sign-in")).body;
  for (const [method, route, body] of [
    ["PUT", "/journey?id=sign-in", { journey: { ...journey.journey, name: "Changed" }, baseRev: journey.rev }],
    ["DELETE", "/journey?id=sign-in"],
    ["POST", "/journeys", { name: "New" }],
    ["POST", "/runs", { journey: "sign-in" }],
    ["POST", "/pages/scan", { all: true }],
    ["POST", "/pages/declare"],
    ["PUT", "/starts", { setup: "account", name: "x" }],
    ["POST", "/starts/try", { setup: "account" }],
    ["POST", "/starts/reveal", { id: "x", name: "user.password" }],
    ["POST", "/style/read"],
  ]) {
    const r = await call(keys.admin, method, route, body);
    assert.equal(r.status, 403, `${method} ${route}`);
    assert.match(r.body.error, /looking and commenting/);
  }
  assert.equal(await fs.readFile(path.join(dir, "journeys", "sign-in.journey.json"), "utf8"), before);

  // Taking access away works from the command line too, without a restart.
  assert.equal((await cli(dir, "people", "remove", "Robin", "--state", "state")).code, 0);
  assert.equal((await call(keys.reviewer, "GET", "/journeys")).status, 401);
  const rotated = await cli(dir, "people", "rotate", "Robin", "--state", "state");
  assert.equal((await call(/js_[\w-]+/.exec(rotated.out)[0], "GET", "/journeys")).status, 200);
});

test("a bundle is everything a served Studio needs, with the history git would have told it", async () => {
  const { dir } = served;
  const git = (...args) => new Promise((resolve, reject) => execFile("git", args, { cwd: dir }, (e, out) => (e ? reject(e) : resolve(out))));
  await git("init", "-q");
  await git("-c", "user.name=Ada", "-c", "user.email=ada@example.test", "add", "journeys");
  await git("-c", "user.name=Ada", "-c", "user.email=ada@example.test", "commit", "-q", "-m", "Record the first journeys");
  // A bundle: the project's files in their places, its history written down, and nothing private.
  const out = path.join(dir, "..", path.basename(dir) + "-bundle");
  const made = await cli(dir, "bundle", "--out", out);
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /4 journeys/);
  for (const f of ["journey.config.mjs", "journeys/sign-in.journey.json", ".journey-studio/changes.json", "bundle.json"]) await fs.access(path.join(out, f));
  await assert.rejects(fs.access(path.join(out, "state")), "people and threads are not part of a bundle");
  await assert.rejects(fs.access(path.join(out, "karol.key")));
  assert.equal((await cli(dir, "bundle", "--out", path.join(dir, "journeys"))).code, 1, "a folder with other things in it is left alone");

  // Served from the bundle, with the people it already had.
  const config = await loadConfig(out, { serve: true, state: path.join(dir, "state") });
  const studio = await createStudio(config);
  after(async () => {
    await studio.close();
    await fs.rm(out, { recursive: true, force: true });
  });
  const fromBundle = caller(await open(studio));
  assert.equal((await fromBundle(keys.admin, "GET", "/journeys")).body.journeys.length, 4);
  const changes = (await fromBundle(keys.admin, "GET", "/changes")).body;
  assert.equal(changes.git, true);
  assert.equal(changes.commits[0].subject, "Record the first journeys");
  assert.equal(changes.commits[0].by, "Ada");
  assert.ok(changes.commits[0].files.some((f) => f.path === "journeys/sign-in.journey.json"));
});
