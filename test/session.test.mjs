// Records a journey through the same WebSocket the Studio UI uses, then runs what was recorded.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import WebSocket from "ws";
import { launchBrowser } from "../src/runner.mjs";
import { createStudio } from "../src/server.mjs";
import { demoApp, project } from "./helpers.mjs";

const PORT = 4411;
let stopApp, p, studio, port, probe, browser;

before(async () => {
  stopApp = await demoApp(PORT);
  p = await project(PORT);
  studio = await createStudio(p.config);
  port = await studio.listen(0, "127.0.0.1");
  browser = await launchBrowser(p.config, p.pw);
  probe = await browser.newPage({ viewport: { width: 1280, height: 800 } });
});
after(async () => {
  await browser?.close();
  await studio?.close();
  stopApp?.();
  await p?.remove();
});

const api = async (path, init) => {
  const r = await fetch(`http://127.0.0.1:${port}/api${path}`, { ...init, headers: { "content-type": "application/json" }, body: init?.body ? JSON.stringify(init.body) : undefined });
  const body = await r.json();
  assert.ok(r.ok, `${path}: ${body.error}`);
  return body;
};

/** Where an element sits in the demo app, as fractions of the viewport, like the Studio stage reports clicks. */
async function at(locator) {
  const box = await locator.boundingBox();
  return { x: (box.x + box.width / 2) / 1280, y: (box.y + box.height / 2) / 800 };
}

function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const log = [];
  let frames = 0;
  const waiters = [];
  ws.on("message", (raw, binary) => {
    if (binary) return void frames++;
    const m = JSON.parse(raw.toString());
    log.push(m);
    for (const w of [...waiters]) if (w.match(m)) (waiters.splice(waiters.indexOf(w), 1), w.resolve(m));
  });
  return {
    ws,
    log,
    frames: () => frames,
    send: (m) => ws.send(JSON.stringify(m)),
    until: (match, ms = 15000) => new Promise((resolve, reject) => {
      const seen = log.find(match);
      if (seen) return resolve(seen);
      const timer = setTimeout(() => reject(new Error("Timed out waiting. Last messages: " + JSON.stringify(log.slice(-4)))), ms);
      waiters.push({ match, resolve: (m) => (clearTimeout(timer), resolve(m)) });
    }),
    ready: new Promise((r) => ws.on("open", r)),
  };
}
const click = (c, pt) => (c.send({ t: "mouse", type: "down", ...pt }), c.send({ t: "mouse", type: "up", ...pt }));

test("recording turns clicks and typing into steps, then the journey runs", async () => {
  const created = await api("/journeys", { method: "POST", body: { name: "Recorded sign in", journey: { setup: { use: "shop", preset: "signedOut" }, start: "/#/login" } } });
  assert.equal(created.id, "recorded-sign-in");

  await probe.goto(`http://127.0.0.1:${PORT}/#/login`);
  const email = await at(probe.getByLabel("Email"));
  const password = await at(probe.getByLabel("Password"));
  const submit = await at(probe.getByRole("button", { name: "Sign in" }));

  const c = connect();
  await c.ready;
  c.send({ t: "start", id: created.id, journey: created.journey });
  const live = await c.until((m) => m.t === "state" && m.status === "live");
  // What can be typed by name: what the setup provides, and the scenario's own keys (marked as such).
  assert.deepEqual(live.vars.filter((v) => !v.scenario).map((v) => v.name).sort(), ["user.email", "user.name", "user.password"]);
  assert.deepEqual(live.vars.filter((v) => v.scenario).map((v) => v.name).sort(), ["name", "signedIn"]);
  assert.ok(live.vars.find((v) => v.name === "user.password").secret);
  await c.until((m) => m.t === "shot" && m.step === null);
  assert.ok(c.frames() > 0, "the live browser is streamed");

  const steps = [];
  const track = (m) => {
    if (m.t === "recorded") steps.splice(m.index, 0, m.step);
    if (m.t === "updated") Object.assign(steps.find((s) => s.id === m.step.id), m.step);
  };
  c.ws.on("message", (raw, binary) => !binary && track(JSON.parse(raw.toString())));

  click(c, email);
  await c.until((m) => m.t === "state" && m.focus?.label === "Email");
  c.send({ t: "insert", name: "user.email" });
  await c.until((m) => m.t === "recorded" && m.step.action === "fill");

  click(c, password);
  await c.until((m) => m.t === "state" && m.focus?.label === "Password");
  c.send({ t: "insert", name: "user.password" });
  await c.until((m) => m.t === "recorded" && m.step.value === "{{user.password}}");

  click(c, submit);
  await c.until((m) => m.t === "recorded" && m.step.action === "click");
  await c.until((m) => m.t === "state" && /#\/list/.test(m.url));

  assert.deepEqual(steps.map((s) => [s.action, s.target, s.value]), [
    ["fill", { label: "Email" }, "{{user.email}}"],
    ["fill", { label: "Password" }, "{{user.password}}"],
    ["click", { role: "button", name: "Sign in" }, undefined],
  ]);

  // Point at the heading to add a check: the Studio describes what is there.
  await probe.getByLabel("Email").fill("sam@example.test");
  await probe.getByLabel("Password").fill("letmein");
  await probe.getByRole("button", { name: "Sign in" }).click();
  const heading = await at(probe.getByRole("heading", { name: "Shopping list" }));
  c.send({ t: "mode", mode: "pick", purpose: "check", token: "t1" });
  c.send({ t: "mouse", type: "down", ...heading });
  const picked = await c.until((m) => m.t === "picked");
  assert.equal(picked.element.text, "Shopping list");
  assert.deepEqual(picked.element.locators[0], { role: "heading", name: "Shopping list" });
  c.send({ t: "mode", mode: "record" });

  // Typing letter by letter becomes one step.
  const item = await at(probe.getByLabel("Item"));
  click(c, item);
  await c.until((m) => m.t === "state" && m.focus?.label === "Item");
  for (const key of "Eggs") (c.send({ t: "key", type: "down", key }), c.send({ t: "key", type: "up", key }));
  await c.until((m) => m.t === "updated" && m.step.value === "Eggs" || m.t === "recorded" && m.step.value === "Eggs");
  c.send({ t: "key", type: "down", key: "Enter" });
  await c.until((m) => m.t === "recorded" && m.step.action === "press");
  assert.deepEqual(steps.slice(3).map((s) => [s.action, s.value ?? s.key]), [["fill", "Eggs"], ["press", "Enter"]]);
  assert.deepEqual(steps[4].target, { label: "Item" });

  // A native dropdown is offered as choices instead of being clicked.
  click(c, await at(probe.getByLabel("Aisle")));
  const choose = await c.until((m) => m.t === "choose");
  assert.deepEqual(choose.options.map((o) => o.label), ["Produce", "Dairy", "Bakery", "Pantry"]);
  c.send({ t: "choose", value: "Bakery" });
  await c.until((m) => m.t === "recorded" && m.step.action === "select");

  c.send({ t: "stop" });
  await c.until((m) => m.t === "state" && m.status === "closed");
  c.ws.close();

  steps[2].expect = [{ type: "visible", target: picked.element.locators[0] }, { type: "text", text: "Signed in as {{user.name}}" }];
  steps[4].expect = [{ type: "visible", target: { testId: "item-eggs" } }];
  const saved = await api(`/journey?id=${created.id}`, { method: "PUT", body: { journey: { ...created.journey, steps }, baseRev: created.rev } });
  assert.equal(saved.journey.steps.length, 6);
  assert.ok(saved.shots.steps[steps[2].id], "each recorded step has a capture");
  assert.match(saved.code[steps[2].id], /getByRole\("button"/);

  const { runs } = await api("/runs", { method: "POST", body: { journey: created.id } });
  let run;
  for (let i = 0; i < 100; i++) {
    run = (await api(`/run?id=${runs[0].id}`)).run;
    if (!["queued", "running"].includes(run.status)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(run.status, "passed", JSON.stringify(run.error));
  assert.ok(run.steps.every((s) => s.status === "passed" && s.frame));

  // The file on disk is the journey: readable, and never contains the generated password.
  const text = await (await import("node:fs/promises")).readFile(studio.store.file(created.id), "utf8");
  assert.match(text, /"\{\{user\.password\}\}"/);
  assert.doesNotMatch(text, /pw-[a-z0-9]{6}/);
});
