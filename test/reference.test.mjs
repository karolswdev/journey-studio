// The designer's side: every screen of the app to browse and discuss, a map of what leads where, the app's look read
// from the app, and what the project already had (journeys described in documents, screens pictured elsewhere).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { createStudio } from "../src/server.mjs";
import { demoApp, project } from "./helpers.mjs";

const PORT = 4469;
// A one-pixel PNG, standing in for a phone app's capture.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
let stopApp, studio, p, base;
const api = async (pathname, method = "GET", body) => {
  const r = await fetch(base + "/api" + pathname, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const run = async (id) => {
  await api("/runs", "POST", { journey: id });
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const { active, runs } = await api(`/runs?journey=${id}`);
    if (!active.length && runs.length) return runs[0];
  }
  throw new Error("The run did not finish.");
};

before(async () => {
  stopApp = await demoApp(PORT);
  p = await project(PORT, '  reference: { docs: [{ title: "Principles", file: "docs/principles.md" }], briefs: { dir: "docs/flows", match: "^\\\\d\\\\d-" }, captures: [{ title: "Phone app", dir: "captures/run-*", titles: "docs/titles.json", notes: "docs/notes" }] },');
  await fs.mkdir(path.join(p.dir, "docs/flows"), { recursive: true });
  await fs.mkdir(path.join(p.dir, "docs/notes"), { recursive: true });
  await fs.writeFile(path.join(p.dir, "docs/principles.md"), "# Principles\n\nCalm first.\n");
  await fs.writeFile(path.join(p.dir, "docs/flows/01-sign-in.md"), "# Journey 01 — Sign in\n\nA shopper **returns** and signs in.\n\n```mermaid\nflowchart TD\n  A --> B\n```\n");
  await fs.writeFile(path.join(p.dir, "docs/flows/README.md"), "# Not a journey\n");
  await fs.writeFile(path.join(p.dir, "docs/titles.json"), JSON.stringify({ "10-home": "Home, on the phone" }));
  await fs.writeFile(path.join(p.dir, "docs/notes/10-home.yml"), "relatedStems: [11-list]\nnotes: |\n  Where the week starts.\n  Second line.\n");
  for (const [folder, names] of [["run-1", ["09-old-base.png"]], ["run-2", ["10-home-base.png", "10-home-lower.png", "11-list.png"]]]) {
    await fs.mkdir(path.join(p.dir, "captures", folder), { recursive: true });
    for (const n of names) await fs.writeFile(path.join(p.dir, "captures", folder, n), PNG);
  }
  const file = path.join(p.dir, "journeys/sign-in.journey.json");
  await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, "utf8")), brief: "01-sign-in" }));
  studio = await createStudio(p.config);
  base = `http://127.0.0.1:${await studio.listen(0, "127.0.0.1")}`;
});
after(async () => {
  await studio?.close();
  stopApp?.();
  await p?.remove();
});

test("journeys written down before they were recorded, and screens pictured elsewhere, are read where the project keeps them", async () => {
  const ref = await api("/reference");
  assert.deepEqual(ref.briefs.map((b) => [b.id, b.title, b.summary, b.diagram, b.journeys.map((j) => j.id)]), [["01-sign-in", "Journey 01 — Sign in", "A shopper returns and signs in.", true, ["sign-in"]]], "only the files the pattern matches, each with the journeys that name it");
  assert.match((await api("/brief?id=01-sign-in")).brief.text, /flowchart TD/);
  assert.equal(ref.captures.length, 1);
  assert.deepEqual(ref.captures[0].items, [
    { id: "10-home", name: "Home, on the phone", parts: [{ label: "base", file: "10-home-base.png" }, { label: "lower", file: "10-home-lower.png" }], notes: "Where the week starts.\nSecond line." },
    { id: "11-list", name: "List", parts: [{ label: "full", file: "11-list.png" }], notes: "" },
  ], "the newest folder, two looks at one screen kept together, titles and notes beside them");
  const picture = await fetch(`${base}/files/capture?g=phone-app&name=10-home-base.png`);
  assert.equal(picture.headers.get("content-type"), "image/png");
  assert.equal((await fetch(`${base}/files/capture?g=phone-app&name=..%2F..%2Fjourney.config.mjs`)).status, 404);
  assert.deepEqual((await api("/style")).docs.map((d) => [d.title, d.text]), [["Principles", "# Principles\n\nCalm first.\n"]]);
});

test("a screen takes notes and comments of its own, whether the app's or a capture", async () => {
  assert.equal((await run("sign-in")).status, "passed");
  const seen = (await api("/pages")).proposals.find((x) => !x.layer);
  await api("/pages", "POST", { id: seen.id });
  const saved = await api(`/page?id=${seen.id}`, "PUT", { page: { name: seen.name, route: seen.route, notes: "  Decide whether the list starts empty.  ", elements: {} } });
  assert.equal(saved.page.notes, "Decide whether the list starts empty.");
  const page = (await api("/pages")).pages.find((x) => x.id === seen.id);
  assert.equal(page.notes, "Decide whether the list starts empty.");
  assert.equal(JSON.parse(await fs.readFile(path.join(p.dir, "journeys/pages", seen.id + ".page.json"), "utf8")).notes, "Decide whether the list starts empty.");
  // A comment on the app's own screen keeps the picture it was made on.
  const onPage = (await api("/threads", "POST", { page: page.id, pageName: page.name, shot: page.thumb.name, shotJourney: page.thumb.journey, mark: { kind: "pin", x: 0.5, y: 0.5 }, body: "Too much air above the title.", kind: "design" })).thread;
  assert.deepEqual([onPage.page, onPage.journey, onPage.journeyName, onPage.stepTitle, onPage.stepIndex], [page.id, "", page.name, "Screen", null]);
  assert.match(onPage.frame, /\.jpg$/);
  // One on a capture keeps the capture.
  const onCapture = (await api("/threads", "POST", { page: "capture:phone-app/10-home", pageName: "Home, on the phone", who: "lower", capture: { group: "phone-app", file: "10-home-lower.png" }, body: "The tab bar hides the last row.", kind: "bug" })).thread;
  assert.match(onCapture.frame, /\.png$/);
  assert.equal((await fetch(`${base}/files/thread?name=${onCapture.frame}`)).headers.get("content-type"), "image/png");
  assert.deepEqual((await api(`/threads?page=${encodeURIComponent("capture:phone-app/10-home")}`)).threads.map((t) => [t.id, t.who]), [[onCapture.id, "lower"]]);
  assert.equal((await api("/threads?journey=sign-in")).threads.length, 0, "neither belongs to a journey");
  // A mark can be more than a pin: an arrow from one thing to another, an ellipse around something, with a few words.
  const arrow = (await api("/threads", "POST", { page: page.id, pageName: page.name, shot: page.thumb.name, shotJourney: page.thumb.journey, mark: { kind: "arrow", x: 0.2, y: 0.2, x2: 0.5, y2: 0.4, label: "  Move this up  " }, body: "This belongs above.", kind: "design" })).thread;
  assert.deepEqual(arrow.mark, { kind: "arrow", x: 0.2, y: 0.2, x2: 0.5, y2: 0.4, label: "Move this up" });
  assert.equal((await api("/threads", "POST", { page: page.id, pageName: page.name, mark: { kind: "ellipse", x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, body: "Round this off.", kind: "design" })).thread.mark.w, 0.09999999999999998, "kept inside the picture");
  assert.equal((await api("/threads", "POST", { page: page.id, pageName: page.name, mark: { kind: "arrow", x: 0.2, y: 0.2, x2: 1.4, y2: 0.4 }, body: "Off the edge.", kind: "design" })).status, 400);
  // A note written on a capture becomes a file beside the project's other notes, and is what is read from then on.
  const noted = await api("/capture/notes", "PUT", { group: "phone-app", id: "11-list", notes: "Rows are too tall." });
  assert.equal(noted.file, path.join("docs/notes", "11-list.md"));
  assert.equal((await api("/reference")).captures[0].items.find((i) => i.id === "11-list").notes, "Rows are too tall.");
  assert.equal((await api("/capture/notes", "PUT", { group: "phone-app", id: "nope", notes: "x" })).status, 404);
  // Outside git there is no history, and that is said instead of failing.
  const changes = await api("/changes");
  assert.equal(changes.status, 200);
  assert.ok(Array.isArray(changes.commits) && Array.isArray(changes.pending));
});

test("the map is drawn from what journeys did, and the style from what the app declares", async () => {
  const map = await api("/map");
  assert.ok(map.nodes.length >= 1, "the screens journeys passed through");
  for (const e of map.edges.filter((x) => x.kind === "step")) assert.ok(map.nodes.some((n) => n.key === e.from) && map.nodes.some((n) => n.key === e.to) && e.journey && e.label);
  const style = await api("/style/read", "POST");
  assert.equal(style.status, 200, JSON.stringify(style).slice(0, 200));
  assert.ok(style.read.type.length > 0, "the type the app sets");
  assert.ok(style.read.type.every((t) => t.family && t.size > 0));
  assert.deepEqual((await api("/style")).read.at, style.read.at, "kept until read again");
});
