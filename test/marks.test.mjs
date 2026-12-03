// What is drawn on a picture has to be where the thing is in that picture. A page that is still moving, words in a
// wide block, the same words behind a dialog, and things further down the page are the ways that used to go wrong.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { createStudio } from "../src/server.mjs";
import { project } from "./helpers.mjs";

const PORT = 4471;
const HTML = `<!doctype html><meta charset="utf-8"><title>Long page</title>
<style>
  body { font: 16px system-ui; margin: 0; padding: 40px; }
  @keyframes rise { from { transform: translateY(60px); opacity: 0; } }
  #hello { animation: rise .9s ease-out; margin-top: 80px; }
  #far { margin-top: 1500px; display: block; }
  #end { margin-top: 1400px; }
  #sheet { position: fixed; inset: 0; background: rgba(0,0,0,.5); display: none; place-items: center; }
  #sheet > div { background: #fff; padding: 40px; }
</style>
<p id="hello">Welcome back</p>
<p>Twice told</p>
<button id="open">Open sheet</button>
<button id="locked" disabled>Locked</button> <button id="soon" disabled>Ready soon</button>
<script>setTimeout(() => (document.getElementById("soon").disabled = false), 700);</script>
<button id="far">Far away</button>
<p id="end">The end</p>
<div id="sheet" role="dialog" aria-modal="true" aria-label="Sheet"><div><p>Twice told</p><button>Close sheet</button></div></div>
<script>document.getElementById("open").onclick = () => (document.getElementById("sheet").style.display = "grid");</script>`;

let server, studio, p, base;
const api = async (pathname, method = "GET", body) => {
  const r = await fetch(base + "/api" + pathname, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? r.status);
  return data;
};
const run = async (id) => {
  const started = await api("/runs", "POST", { journey: id });
  // Finished means filed: the run is saved and its pictures and maps are the journey's own.
  for (let i = 0; i < 200; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const { active } = await api(`/runs?journey=${id}`);
    if (!active.length) return (await api(`/run?id=${started.runs[0].id}`)).run;
  }
  throw new Error("The run did not finish.");
};

before(async () => {
  server = http.createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(HTML)).listen(PORT, "127.0.0.1");
  p = await project(PORT);
  await fs.rm(path.join(p.dir, "journeys"), { recursive: true });
  await fs.mkdir(path.join(p.dir, "journeys"));
  const write = (id, journey) => fs.writeFile(path.join(p.dir, "journeys", id + ".journey.json"), JSON.stringify(journey));
  await write("arrive", { name: "Arrive", start: "/", steps: [{ id: "a1", action: "expect", expect: [{ id: "c1", type: "text", text: "Welcome back" }] }] });
  await write("sheet", { name: "Sheet", start: "/", steps: [{ id: "s1", action: "click", target: { role: "button", name: "Open sheet" }, expect: [{ id: "c1", type: "text", text: "Twice told" }] }] });
  await write("far", { name: "Far", start: "/", steps: [{ id: "f1", action: "click", target: { role: "button", name: "Far away" }, expect: [{ id: "c1", type: "text", text: "Welcome back" }, { id: "c2", type: "text", text: "The end" }] }] });
  await write("usable", { name: "Usable", start: "/", steps: [{ id: "u1", action: "expect", expect: [
    { id: "c1", type: "disabled", target: { role: "button", name: "Locked" } },
    { id: "c2", type: "enabled", target: { role: "button", name: "Open sheet" } },
    { id: "c3", type: "enabled", target: { role: "button", name: "Ready soon" } },
    { id: "c4", type: "absent", text: "Never written here" },
  ] }] });
  await write("unusable", { name: "Unusable", start: "/", steps: [{ id: "n1", action: "expect", expect: [{ id: "c1", type: "enabled", target: { role: "button", name: "Locked" } }] }] });
  await write("present", { name: "Present", start: "/", steps: [{ id: "p1", action: "expect", expect: [{ id: "c1", type: "absent", text: "Twice told" }] }] });
  studio = await createStudio(p.config);
  base = `http://127.0.0.1:${await studio.listen(0, "127.0.0.1")}`;
});
after(async () => {
  await studio?.close();
  server?.close();
  await p?.remove();
});

test("a mark is where its words are in the picture, even when the page was still moving when the check held", async () => {
  const r = await run("arrive");
  assert.equal(r.status, "passed", r.error?.message);
  const box = r.steps[0].checks[0].box;
  const seen = (await api("/journey/elements?id=arrive")).steps[r.steps[0].id].see.find((e) => e.text === "Welcome back");
  // The picture's own map has the paragraph the words are in: the mark is inside it, at its start, not 60px lower
  // where the words were while they were still rising into place.
  const inside = (a, b) => a.x >= b.x - 0.003 && a.y >= b.y - 0.003 && a.x + a.w <= b.x + b.w + 0.003 && a.y + a.h <= b.y + b.h + 0.003;
  assert.ok(inside(box, seen.box), `the mark ${JSON.stringify(box)} is not on the words ${JSON.stringify(seen.box)}`);
  assert.ok(Math.abs(box.x - seen.box.x) < 0.003);
  // Around the letters, not across the block they sit in (which is as wide as the page).
  assert.ok(box.w < 0.2, `the mark is ${Math.round(box.w * 100)}% of the page wide`);
});

test("words that are on the page twice are marked where they show, not behind what covers them", async () => {
  const r = await run("sheet");
  assert.equal(r.status, "passed", r.error?.message);
  const map = (await api("/journey/elements?id=sheet")).steps[r.steps[0].id];
  assert.ok(map.layer, "the sheet is open in the picture");
  const box = r.steps[0].checks[0].box;
  // The copy in the sheet sits in the middle of the window; the one behind it is near the top left.
  assert.ok(box.x > 0.3 && box.y > 0.3, `marked at ${box.x.toFixed(2)}, ${box.y.toFixed(2)}`);
});

test("scrolling to a control, and to what was seen further down, is kept with pictures of its own", async () => {
  const r = await run("far");
  assert.equal(r.status, "passed", r.error?.message);
  const step = r.steps[0];
  // The button was a screen and a half down: the page moved up by that much, and the button is measured where it was pressed.
  assert.ok(step.scrolled && step.scrolled.dy < -1, JSON.stringify(step.scrolled));
  assert.ok(step.box.y > 0 && step.box.y + step.box.h <= 1, "the control is inside the picture it was pressed on");
  const file = (name) => fetch(`${base}/files/run?id=${r.id}&name=${name}`).then((x) => x.status);
  assert.equal(await file(step.scrolled.frame), 200);
  // After the click the page is down at the button: the greeting is above and the ending below, each with its own picture.
  const [hello, end] = step.checks;
  for (const c of [hello, end]) {
    assert.ok(c.view, "seen outside the main picture: it has a view of its own");
    assert.ok(c.view.box.y >= 0 && c.view.box.y + c.view.box.h <= 1, "and is inside that view");
    assert.equal(await file(c.view.frame), 200);
  }
  assert.ok(hello.view.dy > 0 && end.view.dy < 0, "one is up the page, the other down");
  assert.notEqual(hello.view.frame, end.view.frame);
  // The journey's kept pictures carry all of it for the storyboard.
  const shot = (await api("/journey?id=far")).shots.steps[step.id];
  assert.equal(shot.scrolled.file, step.scrolled.frame);
  assert.deepEqual(shot.views.map((v) => v.file), [hello.view.frame, end.view.frame]);
  assert.equal((await fetch(`${base}/files/shot?journey=far&name=${shot.views[1].file}`)).status, 200);
});

test("a control is enabled or disabled, and words are not there: checks of their own, said plainly when they fail", async () => {
  const ok = await run("usable");
  assert.equal(ok.status, "passed", ok.steps[0].error);
  assert.deepEqual(ok.steps[0].checks.map((c) => c.title), ["Locked is disabled", "Open sheet is enabled", "Ready soon is enabled", "No “Never written here”"]);
  // A control that can be used or not is on the picture, so it is marked; words that are not there have no place to mark.
  assert.deepEqual(ok.steps[0].checks.map((c) => !!c.box), [true, true, true, false]);

  const locked = await run("unusable");
  assert.equal(locked.status, "failed");
  assert.match(locked.steps[0].error, /Expected “Locked” button to be enabled, but it is disabled\./);
  const there = await run("present");
  assert.equal(there.status, "failed");
  assert.match(there.steps[0].error, /Expected not to see “Twice told”, but it is on the page\./);
  // What broke a check, when it is something on the page, comes with where it is, so the picture can point at it.
  assert.ok(there.steps[0].checks[0].box?.w > 0, "the words that should not be there are located");
  assert.ok(locked.steps[0].checks[0].box?.w > 0, "and so is the control that is in the wrong state");

  const code = (await api("/journey/export?id=usable")).code;
  assert.match(code, /toBeDisabled\(\)/);
  assert.match(code, /toBeEnabled\(\)/);
  assert.match(code, /getByText\("Never written here", \{ exact: true \}\)\.filter\(\{ visible: true \}\)\)\.toHaveCount\(0\)/);
});
