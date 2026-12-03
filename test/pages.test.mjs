// Page definitions: declared from what runs see, used by name, and checked against the page on every run.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { discoverRoutes, elementIdFor, matchRoute, pageIdFor } from "../src/pages.mjs";
import { createStudio } from "../src/server.mjs";
import { demoApp, project } from "./helpers.mjs";

let studio, stopApp, p, base;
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
  stopApp = await demoApp(4461);
  p = await project(4461);
  studio = await createStudio(p.config);
  base = `http://127.0.0.1:${await studio.listen(0, "127.0.0.1")}`;
});
after(async () => {
  await studio?.close();
  stopApp?.();
  await p?.remove();
});

test("routes match with parameters, and names are made from what things are called", () => {
  assert.ok(matchRoute("/items/:id", "/items/42"));
  assert.ok(!matchRoute("/items/:id", "/items"));
  assert.ok(matchRoute("/docs/*", "/docs/a/b"));
  assert.ok(matchRoute("/login/", "/login"));
  assert.ok(matchRoute("/inventory/:zone?view=layout", "/inventory/pantry?tab=food&view=layout"));
  assert.ok(matchRoute("/inventory/pantry", "/inventory/pantry?view=list"));
  assert.ok(!matchRoute("/inventory/pantry?view=layout", "/inventory/pantry?view=list"));
  assert.ok(!matchRoute("/inventory/pantry?view=layout", "/inventory/pantry"));
  assert.equal(pageIdFor("/inventory/fridge"), "inventory-fridge");
  assert.equal(pageIdFor("/"), "home");
  assert.equal(elementIdFor("Sign In"), "signIn");
  assert.equal(elementIdFor("Sign In", new Set(["signIn"])), "signIn2");
  assert.equal(elementIdFor("3 items"), "item3Items");
  assert.equal(elementIdFor("Let's Get Started"), "letsGetStarted");
});

test("a Next.js app folder is read for its pages", async () => {
  const app = path.join(p.dir, "app");
  for (const d of ["", "(shop)/cart", "items/[id]", "api/health", "docs/[...slug]"]) await fs.mkdir(path.join(app, d), { recursive: true });
  for (const d of ["", "(shop)/cart", "items/[id]", "docs/[...slug]"]) await fs.writeFile(path.join(app, d, "page.tsx"), "");
  await fs.writeFile(path.join(app, "api/health", "route.ts"), "");
  assert.deepEqual(await discoverRoutes(p.config), ["/", "/cart", "/docs/*", "/items/:id"]);
});

test("a page is declared from a run, journeys use its names, and a renamed control is reported", async () => {
  assert.equal((await run("sign-in")).status, "passed");
  const seen = await api("/pages");
  assert.equal(seen.pages.length, 0);
  const proposal = seen.proposals.find((x) => x.elements.length > 1);
  assert.ok(proposal, "a page with controls was seen");
  assert.ok(seen.unvisited.some((u) => u.route === "/cart" && u.scannable), "an app page no journey opens is listed");
  assert.ok(seen.unvisited.some((u) => u.route === "/items/:id" && !u.scannable), "a page that needs a real id cannot be scanned");

  const { page } = await api("/pages", "POST", { route: proposal.route });
  assert.equal(page.route, proposal.route);
  const onDisk = JSON.parse(await fs.readFile(path.join(p.dir, "journeys", "pages", page.id + ".page.json"), "utf8"));
  assert.deepEqual(Object.keys(onDisk.elements), proposal.elements.map((e) => e.id));

  // Journeys that pass through the page swap their own locators for the page's names.
  const before = (await api("/pages")).pages[0];
  const loose = before.elements.reduce((n, e) => n + e.loose, 0);
  assert.ok(loose > 0, "the journey repeats locators the page now names");
  assert.equal((await api(`/page/link?id=${page.id}`, "POST")).changed, loose);
  const file = JSON.parse(await fs.readFile(path.join(p.dir, "journeys", "sign-in.journey.json"), "utf8"));
  const refs = file.steps.flatMap((s) => [s.target, ...(s.expect ?? []).map((c) => c.target)]).filter((t) => t?.ref);
  assert.equal(refs.length, loose);
  assert.ok(refs.every((t) => Object.keys(t).length === 1), "the file keeps only the name");
  // Handed out, the journey carries the locator again, so it runs and reads as before.
  const read = (await api("/journey?id=sign-in")).journey;
  assert.ok(read.steps.some((s) => s.target?.ref && Object.keys(s.target).length > 1));
  assert.equal((await run("sign-in")).status, "passed");
  const after = (await api("/pages")).pages[0];
  assert.ok(after.elements.some((e) => e.uses > 0 && e.state === "seen"));
  assert.ok(!after.elements.some((e) => e.state === "missing"));

  // Something added by hand that no picture has shown yet is unknown, not missing: it may belong to another state.
  const added = { ...onDisk, elements: { ...onDisk.elements, later: { role: "button", name: "A button nobody built" } } };
  await api(`/page?id=${page.id}`, "PUT", { page: added });
  assert.equal((await run("sign-in")).status, "passed");
  assert.equal((await api("/pages")).pages[0].elements.find((e) => e.id === "later").state, "unknown");
  // Drift: an element that was found before is gone from the page. The next run says so, and names it.
  // The app cannot change under a test, so the record of what was found is made to say this locator once worked.
  const found = after.elements.find((e) => e.state === "seen" && e.uses === 0);
  const gone = { role: "button", name: "Renamed away" };
  const ledgerFile = path.join(p.config.dataPath, "pages-found.json");
  const ledger = JSON.parse(await fs.readFile(ledgerFile, "utf8"));
  ledger[page.id][found.id] = '{name:"Renamed away",role:"button"}';
  await fs.writeFile(ledgerFile, JSON.stringify(ledger));
  await api(`/page?id=${page.id}`, "PUT", { page: { ...onDisk, elements: { ...onDisk.elements, [found.id]: gone } } });
  assert.equal((await run("sign-in")).status, "passed");
  assert.equal((await api("/pages")).pages[0].elements.find((e) => e.id === found.id).state, "missing");
  await api(`/page?id=${page.id}`, "PUT", { page: onDisk });

  // A name with no definition fails with a message that says what to do.
  const undeclared = (await api("/journey?id=sign-in"));
  undeclared.journey.steps[0].target = { ref: `${page.id}.nothingHere` };
  await api("/journey?id=sign-in", "PUT", { journey: undeclared.journey, baseRev: undeclared.rev });
  const failed = await run("sign-in");
  assert.equal(failed.status, "failed");
  assert.match(JSON.stringify(failed.error), /is not declared/);
});

test("a scan looks at pages no journey opens, and everything seen can be declared at once", async () => {
  // The demo app answers every address with the same shop page, so a scanned route is seen where it was asked for.
  const { total } = await api("/pages/scan", "POST", { routes: ["/cart"] });
  assert.equal(total, 1);
  for (let i = 0; i < 100 && (await api("/pages")).scan?.running; i++) await new Promise((r) => setTimeout(r, 150));
  const view = await api("/pages");
  assert.deepEqual(view.scan.failed, []);
  const cart = [...view.proposals, ...view.pages].find((x) => x.route === "/cart");
  assert.ok(cart, "the scanned page is offered");
  assert.equal(cart.journeys.length, 0);
  assert.ok(cart.thumb.scan, "its picture is the scan's");
  assert.ok(!view.unvisited.some((u) => u.route === "/cart"));
  const picture = await fetch(`${base}/files/page?name=${cart.thumb.name}`);
  assert.equal(picture.status, 200);
  const { made } = await api("/pages/declare", "POST");
  assert.ok(made >= 1);
  assert.equal((await api("/pages")).proposals.length, 0);
});
