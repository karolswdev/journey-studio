// A page is not one picture. It looks different to a stranger and to someone signed in, and something else entirely
// is on screen while a dialog is open. A dialog is a definition of its own; who is looking is a fact about pictures.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { createStudio } from "../src/server.mjs";
import { project } from "./helpers.mjs";

const PORT = 4466;
const HTML = `<!doctype html><meta charset="utf-8"><title>Shelf</title>
<style>body{font:16px system-ui;margin:40px} #dlg{position:fixed;inset:0;background:rgba(0,0,0,.5);display:grid;place-items:center} #dlg>div{background:#fff;padding:40px;width:300px}</style>
<body data-who="Signed out"><main id="m"><h1>Shelf</h1><button id="in">Sign in</button> <button>Learn more</button> <button id="help">Help</button> <a href="#">Inbox 3</a></main>
<script>
  document.getElementById("help").onclick = () => document.body.insertAdjacentHTML("beforeend", '<div id="dlg" role="dialog" aria-modal="true" aria-label="' + (location.pathname === "/cellar" ? "Cellar help" : "Help") + '"><div><button>Close help</button> <button>Guides</button> <button>Shortcuts</button> <button>Contact us</button></div></div>');
  document.getElementById("in").onclick = () => {
    document.body.dataset.who = "Signed in";
    document.getElementById("m").innerHTML = '<h1>Your shelf</h1><button id="add">Add food</button> <button>Sort shelf</button> <button>Strawberry jam</button>';
    document.getElementById("add").onclick = () => document.body.insertAdjacentHTML("beforeend", '<div id="dlg" role="dialog" aria-modal="true" aria-label="Add food"><div><label>Food name <input></label><p><button>Save food</button> <button>Cancel</button></p></div></div>');
  };
</script>`;

let server, studio, p, base;
const api = async (pathname, method = "GET", body) => {
  const r = await fetch(base + "/api" + pathname, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? r.status);
  return data;
};
const run = async (id) => {
  const last = (await api(`/runs?journey=${id}`)).runs[0]?.id;
  await api("/runs", "POST", { journey: id });
  for (let i = 0; i < 200; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const { active, runs } = await api(`/runs?journey=${id}`);
    if (!active.length && runs.length && runs[0].id !== last) return runs[0];
  }
  throw new Error("The run did not finish.");
};

before(async () => {
  server = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(HTML));
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
  p = await project(PORT, '  pages: { who: ({ page }) => page.evaluate(() => document.body.dataset.who) },');
  await fs.rm(path.join(p.dir, "journeys"), { recursive: true, force: true });
  await fs.mkdir(path.join(p.dir, "journeys"), { recursive: true });
  await fs.writeFile(path.join(p.dir, "journeys", "add-food.journey.json"), JSON.stringify({
    name: "Add food",
    start: "/shelf",
    steps: [
      { id: "a1", action: "click", target: { role: "button", name: "Sign in" } },
      { id: "a2", action: "click", target: { role: "button", name: "Add food" } },
      { id: "a3", action: "fill", target: { label: "Food name" }, value: "Jam" },
    ],
  }));
  studio = await createStudio(p.config);
  base = `http://127.0.0.1:${await studio.listen(0, "127.0.0.1")}`;
});
after(async () => {
  await studio?.close();
  server?.close();
  await p?.remove();
});

test("a dialog is a definition of its own, and a mark is only drawn on the picture it was found on", async () => {
  assert.equal((await run("add-food")).status, "passed");
  const seen = (await api("/pages")).proposals;
  const shelf = seen.find((x) => x.route === "/shelf");
  const dialog = seen.find((x) => x.layer);
  const names = (v) => v.elements.map((e) => e.name).sort();
  assert.equal(seen.length, 2, "one page and one dialog");
  assert.deepEqual(names(shelf), ["Add food", "Help", "Inbox", "Learn more", "Sign in", "Sort shelf", "Strawberry jam"], "the page is everything at its address, and nothing from the dialog");
  assert.deepEqual([dialog.id, dialog.layer, dialog.route], ["add-food", { kind: "dialog", name: "Add food" }, null]);
  assert.deepEqual(names(dialog), ["Cancel", "Food name", "Save food"], "only what is inside the dialog");
  for (const e of dialog.elements) assert.ok(e.box, `${e.name} is marked on the dialog's picture`);
  const save = dialog.elements.find((e) => e.name === "Save food").box;
  assert.ok(save.x > 0.3 && save.x < 0.7, "the dialog's button is marked in the middle, where the dialog is");
  // A count at the end of a name changes with the data, so the link is found with or without one.
  assert.deepEqual(shelf.elements.find((e) => e.id === "inbox").locator, { role: "link", name: "Inbox", counted: true });
  // Where it opens is worked out from the pictures.
  assert.deepEqual(shelf.opens.map((o) => o.key), [dialog.key]);
  assert.deepEqual(dialog.on.map((o) => o.key), [shelf.key]);
  // A stranger and someone signed in are shown different things: a picture each, each with only its own marks.
  const marks = Object.fromEntries(shelf.shots.map((x) => [x.who, Object.keys(x.boxes).sort()]));
  assert.deepEqual(marks, { "Signed in": ["addFood", "sortShelf", "strawberryJam"], "Signed out": ["help", "inbox", "learnMore", "signIn"] });
  assert.equal(new Set([...shelf.shots.map((x) => x.thumb.name), dialog.thumb.name]).size, 3);

  await api("/pages", "POST", { route: "/shelf" });
  await api("/pages", "POST", { id: dialog.id });
  const read = async (id) => JSON.parse(await fs.readFile(path.join(p.dir, "journeys", "pages", id + ".page.json"), "utf8"));
  // Both files are the same flat shape. Neither knows about the other, or about who was looking.
  assert.deepEqual(Object.keys(await read("shelf")), ["name", "route", "elements"]);
  const file = await read("add-food");
  assert.deepEqual([Object.keys(file), file.dialog], [["name", "dialog", "elements"], "Add food"]);
  assert.equal((await api("/pages/link", "POST")).changed, 3);
  assert.equal((await api("/journey?id=add-food")).journey.steps[2].target.ref, "add-food.foodName");
  assert.equal((await run("add-food")).status, "passed");
  const now = await api("/pages");
  assert.equal(now.proposals.length, 0);
  assert.ok(now.pages.every((d) => d.thumb && d.elements.every((e) => e.state === "seen")), "each element is judged against pictures of its own definition, so none is missing");
  await assert.rejects(api("/page?id=nowhere", "PUT", { page: { name: "Nowhere", elements: {} } }), /route/);
});

test("the same dialog opened from another page is the same definition", async () => {
  await fs.writeFile(path.join(p.dir, "journeys", "add-elsewhere.journey.json"), JSON.stringify({
    name: "Add food elsewhere",
    start: "/pantry",
    steps: [
      { id: "b1", action: "click", target: { role: "button", name: "Sign in" } },
      { id: "b2", action: "click", target: { role: "button", name: "Add food" } },
    ],
  }));
  assert.equal((await run("add-elsewhere")).status, "passed");
  const now = await api("/pages");
  assert.deepEqual(now.proposals.map((x) => [x.route, x.layer]), [["/pantry", null]], "a new page, and no second dialog");
  const dialog = now.pages.find((d) => d.id === "add-food");
  assert.deepEqual(dialog.on.map((o) => o.name).sort(), ["/pantry", "shelf"]);
  assert.deepEqual(now.proposals[0].opens.map((o) => o.key), ["d:add-food"]);

  // Forgetting the dialog touches nothing else, and it is offered again.
  const j = await api("/journey?id=add-food");
  j.journey.steps[2].target = { label: "Food name" };
  await api("/journey?id=add-food", "PUT", { journey: j.journey, baseRev: j.rev });
  const file = path.join(p.dir, "journeys", "pages", "shelf.page.json");
  const before = await fs.readFile(file, "utf8");
  await api("/page?id=add-food", "DELETE");
  const again = (await api("/pages")).proposals.find((x) => x.layer);
  assert.deepEqual([again.id, again.elements.length], ["add-food", 3]);
  assert.equal(await fs.readFile(file, "utf8"), before);
});

test("a dialog that does not announce itself is pictured by asking what one control opens", async () => {
  const ask = async (name, route = "/shelf") => {
    await api("/pages/scan", "POST", { routes: [route], open: { role: "button", name } });
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const { scan } = await api("/pages");
      if (!scan.running) return scan;
    }
    throw new Error("The scan did not finish.");
  };
  assert.match((await ask("Learn more")).failed[0].message, /Nothing opened/);
  assert.equal((await ask("Help")).failed.length, 0);
  const help = (await api("/pages")).proposals.find((x) => x.layer?.name === "Help");
  assert.deepEqual([help.id, help.elements.map((e) => e.name), help.on.map((o) => o.name)], ["help", ["Close help", "Guides", "Shortcuts", "Contact us"], ["shelf"]]);
  // The same dialog under another title is still that dialog: it holds the same controls.
  await api("/pages", "POST", { id: help.id });
  assert.equal((await ask("Help", "/cellar")).failed.length, 0);
  const now = await api("/pages");
  assert.ok(!now.proposals.some((x) => /help/i.test(x.name)), "no second dialog for the other title");
  assert.deepEqual(now.pages.find((d) => d.id === "help").on.map((o) => o.name).sort(), ["/cellar", "shelf"]);
  // A name written loosely by hand still finds its control: it is marked, and the control is not offered again.
  const file = path.join(p.dir, "journeys", "pages", "help.page.json");
  const def = JSON.parse(await fs.readFile(file, "utf8"));
  const { closeHelp, ...rest } = def.elements;
  await api("/page?id=help", "PUT", { page: { ...def, elements: { close: { role: "button", name: "Close", exact: false }, ...rest } } });
  const loose = (await api("/pages")).pages.find((d) => d.id === "help");
  assert.deepEqual([loose.elements[0].id, loose.elements[0].state, !!loose.elements[0].box, loose.more.length], ["close", "seen", true, 0]);

  // Elements marked optional may be absent: two it does not hold do not make the dialog under the other title a stranger.
  await api("/page?id=help", "PUT", { page: { ...def, elements: { ...def.elements, footer: { testId: "help-footer", optional: true }, banner: { testId: "help-banner", optional: true } } } });
  const lenient = await api("/pages");
  assert.deepEqual(lenient.pages.find((d) => d.id === "help").on.map((o) => o.name).sort(), ["/cellar", "shelf"]);
  assert.ok(!lenient.proposals.some((x) => /help/i.test(x.name)), "still no second dialog for the other title");

  // A title that carries what it is about is written with a star, as a route is. With too few controls to tell a
  // dialog by, the title alone decides: "* help" is the cellar's help and not plain "Help".
  await api("/page?id=help", "PUT", { page: { name: "Help for a place", dialog: "* help", elements: { guides: { role: "button", name: "Guides" } } } });
  const starred = await api("/pages");
  const place = starred.pages.find((d) => d.id === "help");
  assert.deepEqual([place.on.map((o) => o.name), place.elements[0].state], [["/cellar"], "seen"]);
  const offered = starred.proposals.filter((x) => x.layer).map((x) => x.layer.name);
  assert.ok(offered.includes("Help"), "the one it does not name is offered again");
  assert.ok(!offered.includes("Cellar help"), "the one it names is not");
});
