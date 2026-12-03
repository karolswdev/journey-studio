// A journey that passed is not run again while the journey, its scenario and the product's checkout are what they
// were. Change any one of them and what depends on it runs again.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { fingerprintOf, revisionOf } from "../src/revision.mjs";
import { demoApp, project } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/journey-studio.mjs", import.meta.url));
const PORT = 4472;
let p, stopApp;
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { cwd: p.dir, stdio: "pipe" }).toString();
const run = (...args) => new Promise((resolve) => execFile(process.execPath, [BIN, "run", ...args], { cwd: p.dir, env: { ...process.env, NO_COLOR: "1" } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));

before(async () => {
  stopApp = await demoApp(PORT);
  p = await project(PORT);
  await fs.writeFile(path.join(p.dir, "app.txt"), "the product, version one\n");
  await fs.writeFile(path.join(p.dir, ".gitignore"), ".journey-studio/\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
});
after(async () => {
  stopApp?.();
  await p?.remove();
});

test("the product's mark follows its checkout: commits, uncommitted edits and new files, but not the journeys", async () => {
  const config = { ...p.config };
  const wait = () => new Promise((r) => setTimeout(r, 1600));
  const clean = await revisionOf(config);
  assert.match(clean, /^[0-9a-f]{10}$/);
  await fs.writeFile(path.join(p.dir, "app.txt"), "the product, version two\n");
  await wait();
  const edited = await revisionOf(config);
  assert.notEqual(edited, clean);
  await fs.writeFile(path.join(p.dir, "new.txt"), "a\n");
  await wait();
  const added = await revisionOf(config);
  assert.notEqual(added, edited);
  await fs.writeFile(path.join(p.dir, "new.txt"), "b\n");
  await wait();
  assert.notEqual(await revisionOf(config), added, "a file git has never seen is told apart by what is in it");
  // A journey is accounted for by itself, not as part of the product.
  const before = await revisionOf(config);
  await fs.appendFile(path.join(p.dir, "journeys/sign-in.journey.json"), "\n");
  await wait();
  assert.equal(await revisionOf(config), before);
  assert.equal(await revisionOf({ ...config, revision: false }), null);
  assert.equal(await revisionOf({ ...config, revision: () => "build-7" }), "build-7");
  assert.equal(fingerprintOf(null, {}, "", null), null, "no mark, nothing reused");
  assert.notEqual(fingerprintOf("a", { steps: [] }, "s1", null), fingerprintOf("a", { steps: [] }, "s2", null), "another scenario is another run");
  git("checkout", "-q", "--", "app.txt", "journeys");
  await fs.rm(path.join(p.dir, "new.txt"));
});

test("a second run keeps what passed; a changed journey, or a changed product, runs again", async () => {
  const first = await run();
  assert.equal(first.code, 0, first.out);
  assert.doesNotMatch(first.out, /kept/);
  const total = (first.out.match(/^✓/gm) ?? []).length;
  assert.ok(total >= 2);

  const second = await run();
  assert.equal(second.code, 0, second.out);
  assert.equal((second.out.match(/kept from/g) ?? []).length, total, second.out);
  assert.match(second.out, new RegExp(`${total} passed \\(${total} kept`));

  // One journey is changed: it alone runs.
  const file = path.join(p.dir, "journeys/sign-in.journey.json");
  const journey = JSON.parse(await fs.readFile(file, "utf8"));
  journey.description = "Changed.";
  await fs.writeFile(file, JSON.stringify(journey, null, 2));
  const third = await run();
  assert.equal(third.code, 0, third.out);
  assert.equal((third.out.match(/kept from/g) ?? []).length, total - 1, third.out);

  // The product is changed: everything runs.
  await fs.writeFile(path.join(p.dir, "app.txt"), "the product, version three\n");
  const fourth = await run();
  assert.equal(fourth.code, 0, fourth.out);
  assert.doesNotMatch(fourth.out, /kept/);

  // And it can always be asked to run everything.
  const fifth = await run("--fresh");
  assert.doesNotMatch(fifth.out, /kept/);
});
