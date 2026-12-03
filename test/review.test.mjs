// The review loop on a shared ("team") Studio: keys and roles, threads on run frames, fix verdicts, GitHub sync.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { createStudio } from "../src/server.mjs";
import { demoApp, project } from "./helpers.mjs";

const PORT = 4412;
let stopApp, p, studio, base, admin, ghLog, ghState;
const keys = {};

before(async () => {
  stopApp = await demoApp(PORT);
  p = await project(PORT, '  review: { access: "team", origin: "https://studio.example.test", github: { repo: "acme/shop" } },');
  // A stand-in for the GitHub CLI that records what it was asked to do.
  const bin = path.join(p.dir, "bin");
  ghLog = path.join(p.dir, "gh.log");
  ghState = path.join(p.dir, "gh.state");
  await fs.mkdir(bin);
  await fs.writeFile(ghState, "OPEN");
  await fs.writeFile(path.join(bin, "gh"), `#!/bin/sh
echo "$@" >> "${ghLog}"
case "$1 $2" in
  "issue create") cat > "${p.dir}/issue-body.md"; echo "https://github.com/acme/shop/issues/7";;
  "issue view") printf '{"state":"%s"}' "$(cat "${ghState}")";;
  "api repos/acme/shop") echo '{"default_branch":"main"}';;
  *) cat > /dev/null 2>&1 < /dev/null; echo '{"object":{"sha":"abc"}}';;
esac
`, { mode: 0o755 });
  process.env.PATH = bin + path.delimiter + process.env.PATH;
  studio = await createStudio(p.config);
  base = `http://127.0.0.1:${await studio.listen(0, "127.0.0.1")}`;
  admin = (await studio.accounts.bootstrap()).key;
});
after(async () => {
  await studio?.close();
  stopApp?.();
  await p?.remove();
});

async function call(key, method, route, body) {
  const r = await fetch(base + "/api" + route, { method, headers: { ...(key ? { "x-studio-key": key } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})), headers: r.headers };
}
async function finished(key, id) {
  for (let i = 0; i < 150; i++) {
    const { body } = await call(key, "GET", `/run?id=${id}`);
    if (!["queued", "running"].includes(body.run.status)) return body.run;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("The run did not finish.");
}

test("a shared Studio needs a personal key, and roles decide what each person can do", async () => {
  assert.equal((await call(null, "GET", "/journeys")).status, 401);
  assert.equal((await call("js_wrong", "GET", "/journeys")).status, 401);
  assert.equal((await studio.accounts.bootstrap()), null, "the admin key is only issued once");

  for (const [name, role] of [["Dana", "viewer"], ["Robin", "reviewer"], ["Mo", "maintainer"]]) {
    const { status, body } = await call(admin, "POST", "/people", { name, role });
    assert.equal(status, 201);
    keys[role] = body.key;
  }
  assert.equal((await call(keys.reviewer, "POST", "/people", { name: "x", role: "admin" })).status, 403);

  assert.equal((await call(keys.viewer, "GET", "/journeys")).body.journeys.length, 4);
  const denied = await call(keys.viewer, "POST", "/runs", { journey: "sign-in" });
  assert.equal(denied.status, 403);
  assert.match(denied.body.error, /needs reviewer access/);
  assert.equal((await call(keys.viewer, "DELETE", "/journey?id=sign-in")).status, 403);

  // Signing in from the browser sets a cookie session.
  const login = await call(null, "POST", "/login", { key: keys.viewer });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const me = await (await fetch(base + "/api/me", { headers: { cookie } })).json();
  assert.equal(me.me.name, "Dana");

  // Rotating a key locks the old one out.
  const people = (await call(admin, "GET", "/people")).body.people;
  const dana = people.find((x) => x.name === "Dana");
  const rotated = await call(admin, "PATCH", `/person?id=${dana.id}`, { rotate: true });
  assert.equal((await call(keys.viewer, "GET", "/journeys")).status, 401);
  assert.equal((await fetch(base + "/api/journeys", { headers: { cookie } })).status, 401);
  keys.viewer = rotated.body.key;
  assert.equal((await call(keys.viewer, "GET", "/journeys")).status, 200);
  assert.equal((await call(admin, "PATCH", `/person?id=${people.find((x) => x.role === "admin").id}`, { role: "viewer" })).status, 400, "an admin cannot lock themselves out");
});

test("a thread is pinned to a run frame, discussed, sent to GitHub, verified and resolved", async () => {
  const started = await call(keys.reviewer, "POST", "/runs", { journey: "list/add-an-item" });
  assert.equal(started.status, 201);
  const run = await finished(keys.reviewer, started.body.runs[0].id);
  assert.equal(run.status, "passed");
  assert.equal(run.by, "Robin");
  const step = run.steps[2];

  const refused = await call(keys.viewer, "POST", "/threads", { journey: "list/add-an-item", step: step.id, run: run.id, body: "x" });
  assert.equal(refused.status, 403);

  const created = await call(keys.reviewer, "POST", "/threads", { journey: "list/add-an-item", step: step.id, run: run.id, mark: { kind: "pin", x: 0.5, y: 0.4 }, kind: "design", body: "The new item is easy to miss.\nHighlight it for a moment." });
  assert.equal(created.status, 201);
  const thread = created.body.thread;
  assert.equal(thread.n, 1);
  assert.equal(thread.stepIndex, 2);
  assert.equal(thread.stepTitle, "Click Add item");
  assert.equal(thread.runN, run.n);
  assert.match(thread.expected, /Item eggs is visible/);
  assert.equal((await fetch(`${base}/files/thread?name=${thread.frame}`, { headers: { "x-studio-key": keys.viewer } })).status, 200, "the picture is kept with the thread");
  assert.equal((await call(keys.reviewer, "POST", "/threads", { journey: "list/add-an-item", step: step.id, body: "x", mark: { kind: "pin", x: 4, y: 0 } })).status, 400);

  await call(keys.maintainer, "POST", `/thread/comments?id=${thread.id}`, { body: "Agreed, will add a highlight." });

  // GitHub: the issue carries the observation, where it was seen and how to reproduce it.
  const sent = await call(keys.reviewer, "POST", `/thread/github?id=${thread.id}`);
  assert.equal(sent.status, 200, sent.body.error);
  assert.deepEqual([sent.body.thread.github.number, sent.body.thread.github.state], [7, "open"]);
  const issue = await fs.readFile(path.join(p.dir, "issue-body.md"), "utf8");
  assert.match(issue, /The new item is easy to miss\./);
  assert.match(issue, /Step 3: Click Add item/);
  assert.match(issue, /npx journey-studio run list\/add-an-item/);
  assert.match(issue, /https:\/\/studio\.example\.test\/j\/list\/add-an-item\?thread=/);
  assert.match(issue, /!\[What Robin saw\]\(https:\/\/github\.com\/acme\/shop\/blob\/journey-studio-evidence\//);

  // A fix can only be accepted on a run that passed. Accepting does not resolve the thread.
  assert.equal((await call(keys.reviewer, "POST", `/thread/verdict?id=${thread.id}`, { verdict: "accepted" })).status, 400);
  const rerun = await finished(keys.reviewer, (await call(keys.reviewer, "POST", "/runs", { journey: "list/add-an-item" })).body.runs[0].id);
  const judged = await call(keys.reviewer, "POST", `/thread/verdict?id=${thread.id}`, { run: rerun.id, verdict: "accepted", note: "Looks right now." });
  assert.equal(judged.status, 201);
  assert.equal(judged.body.thread.verdicts[0].by, "Robin");
  assert.equal(judged.body.thread.status, "open");

  // Only a maintainer resolves. Resolving closes the issue; reopening it on GitHub reopens the thread.
  assert.equal((await call(keys.reviewer, "PATCH", `/thread?id=${thread.id}`, { status: "resolved" })).status, 403);
  assert.equal((await call(keys.maintainer, "PATCH", `/thread?id=${thread.id}`, { status: "resolved" })).body.thread.status, "resolved");
  // Closing the issue happens in the background: wait until the thread records it.
  for (let i = 0; i < 80 && (await call(keys.viewer, "GET", `/thread?id=${thread.id}`)).body.thread.github.state !== "closed"; i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(await fs.readFile(ghLog, "utf8"), /issue close 7 --repo acme\/shop/);
  await fs.writeFile(ghState, "OPEN");
  await studio.github.pull();
  const after = (await call(keys.viewer, "GET", `/thread?id=${thread.id}`)).body.thread;
  assert.equal(after.status, "open");
  assert.deepEqual(after.activity.map((a) => a.kind), ["comment", "issue", "verdict", "resolved", "reopened"]);
  assert.equal(after.activity.at(-1).by, "GitHub");

  const list = (await call(keys.viewer, "GET", "/journeys")).body.journeys.find((j) => j.id === "list/add-an-item");
  assert.equal(list.openThreads, 1);
  assert.equal(list.lastRun.status, "passed");
});

test("a failing journey says which step and why, and keeps the picture", async () => {
  const { body } = await call(keys.reviewer, "GET", "/journey?id=sign-in");
  const journey = structuredClone(body.journey);
  journey.steps[2].expect[0].text = "Welcome aboard";
  await call(keys.reviewer, "PUT", "/journey?id=sign-in", { journey, baseRev: body.rev });
  const run = await finished(keys.reviewer, (await call(keys.reviewer, "POST", "/runs", { journey: "sign-in" })).body.runs[0].id);
  assert.equal(run.status, "failed");
  assert.equal(run.error.step, 2);
  assert.equal(run.steps[2].failedCheck, 0);
  assert.equal(run.error.message, "Expected to see “Welcome aboard”, but it is not on the page.");
  assert.ok(run.steps[2].frame, "the moment of failure is captured");
  assert.doesNotMatch(JSON.stringify(run), /pw-[a-z0-9]{6,}/, "generated passwords never reach the run record");

  journey.steps[2].target = { role: "button", name: "Log in" };
  const saved = await call(keys.reviewer, "PUT", "/journey?id=sign-in", { journey });
  assert.equal(saved.status, 200);
  const second = await finished(keys.reviewer, (await call(keys.reviewer, "POST", "/runs", { journey: "sign-in" })).body.runs[0].id);
  assert.equal(second.error.message, "Couldn't find “Log in” button.");
  assert.match(second.error.hint, /pick it again/);
});

test("requests from other sites are refused", async () => {
  const r = await fetch(base + "/api/journey?id=sign-in", { method: "DELETE", headers: { "x-studio-key": admin, origin: "https://evil.example" } });
  assert.equal(r.status, 403);
});
