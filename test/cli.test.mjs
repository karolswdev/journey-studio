// The command line and the Playwright bridge: what CI and existing suites use.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { registerJourneys } from "../src/playwright.mjs";
import { launchBrowser } from "../src/runner.mjs";
import { demoApp, project } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/journey-studio.mjs", import.meta.url));
const PORT = 4413;
let stopApp, p;
const cli = (args, cwd) => new Promise((resolve) => execFile(process.execPath, [BIN, ...args], { cwd, env: { ...process.env, NO_COLOR: "1" } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));

before(async () => {
  stopApp = await demoApp(PORT);
  p = await project(PORT);
});
after(async () => {
  stopApp?.();
  await p?.remove();
});

test("init sets a project up and says what to do next", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-studio-init-"));
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ scripts: { dev: "next dev -p 3100" } }));
  await fs.writeFile(path.join(dir, ".gitignore"), "node_modules/");
  const first = await cli(["init"], dir);
  assert.equal(first.code, 0);
  assert.match(first.out, /Created journey\.config\.mjs/);
  assert.match(await fs.readFile(path.join(dir, "journey.config.mjs"), "utf8"), /baseURL: "http:\/\/localhost:3100"/, "the port is taken from the dev script");
  assert.match(await fs.readFile(path.join(dir, ".gitignore"), "utf8"), /node_modules\/\n\n# Journey Studio runs and captures\n\.journey-studio\/\n/);
  assert.match((await cli(["init"], dir)).out, /already exists/);
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), "journey-studio-empty-"));
  const none = await cli(["--no-open"], empty);
  assert.equal(none.code, 1);
  assert.match(none.out, /journey-studio init/);
  assert.match(none.out, /journey-studio http:\/\/localhost:3000/, "the quickest start is offered first");
  // With an address and no config file, the journeys in the folder are found and nothing is written.
  await fs.mkdir(path.join(empty, "journeys"));
  await fs.writeFile(path.join(empty, "journeys/hello.journey.json"), JSON.stringify({ name: "Hello", start: "/", steps: [] }));
  const bare = await cli([`http://127.0.0.1:${PORT}`, "list"], empty);
  assert.equal(bare.code, 0, bare.out);
  assert.match(bare.out, /Hello/);
  assert.deepEqual((await fs.readdir(empty)).sort(), ["journeys"]);
  await fs.rm(dir, { recursive: true });
  await fs.rm(empty, { recursive: true });
});

test("run passes, fails with the reason, filters, and writes JUnit", async () => {
  const ok = await cli(["run", "list"], p.dir);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /✓ Add an item to the list/);
  assert.match(ok.out, /2 passed/);
  assert.doesNotMatch(ok.out, /Sign in with email/, "the filter kept to the list folder");

  const file = path.join(p.dir, "journeys/sign-in.journey.json");
  const journey = JSON.parse(await fs.readFile(file, "utf8"));
  journey.steps[2].expect[0].text = "Welcome aboard";
  await fs.writeFile(file, JSON.stringify(journey));
  const junit = path.join(p.dir, "out.xml");
  const bad = await cli(["run", "--junit", junit], p.dir);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /✗ Sign in with email and password/);
  assert.match(bad.out, /Step 3: Click Sign in/);
  assert.match(bad.out, /Check: See “Welcome aboard”/);
  assert.match(bad.out, /1 failed, 3 passed/);
  const xml = await fs.readFile(junit, "utf8");
  assert.match(xml, /<testsuite name="Corner Shop" tests="4" failures="1">/);
  assert.match(xml, /<failure message="Expected to see “Welcome aboard”, but it is not on the page\.">/);

  assert.equal((await cli(["run", "nothing-like-this"], p.dir)).code, 1);
  assert.match((await cli(["list"], p.dir)).out, /list\/add-an-item\s+4 steps · 3 checks/);
  assert.match((await cli(["export", "list/remove-an-item"], p.dir)).out, /page\.getByTestId\("item-oat-milk"\)\.getByRole\("button"/);
});

test("journeys run as ordinary tests inside a Playwright suite", async () => {
  const registered = [];
  const fake = Object.assign((name, fn) => registered.push({ name, fn }), { step: async (_title, fn) => fn() });
  await registerJourneys(fake, { cwd: p.dir, filter: (id) => id.startsWith("list/") });
  assert.deepEqual(registered.map((r) => r.name), ["Add an item to the list", "Remove an item from the list"]);
  const browser = await launchBrowser(p.config, p.pw);
  try {
    for (const { fn } of registered) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await fn({ page: await context.newPage(), context });
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
