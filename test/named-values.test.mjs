// A picture's map keeps {{name}} where one of the starting data's values stood on the page. Three things have to
// hold with that: the data's own words are still recognised as data, a title with a value in it is still the dialog
// its definition names, and an address written with a value is not opened by a scan, which has other starting data.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { plan } from "../src/extract.mjs";
import { createStore } from "../src/journeys.mjs";
import { mapPage } from "../src/locators.mjs";
import { calledAs, starred } from "../src/pages.mjs";
import { launchBrowser } from "../src/runner.mjs";
import { createRuns } from "../src/runs.mjs";
import { createScans } from "../src/scan.mjs";
import { project } from "./helpers.mjs";

let p, browser;
before(async () => {
  p = await project(4478);
  browser = await launchBrowser(p.config, p.pw);
});
after(async () => {
  await browser?.close();
  await p?.remove();
});

test("a title seen with a named value in it is the dialog a definition names, with the word or with a star", () => {
  assert.equal(starred("Quick {{items.0.name}} skillet"), "Quick * skillet");
  assert.ok(calledAs("Quick Strawberries skillet", "Quick {{items.0.name}} skillet"));
  assert.ok(calledAs("Quick * skillet", "Quick {{items.0.name}} skillet"));
  assert.ok(calledAs("Quick * skillet", "Quick Strawberries skillet"));
  assert.ok(!calledAs("Rescue Strawberries bake", "Quick {{items.0.name}} skillet"));
  // A title that is only the value says nothing about what it is: it is not every definition's dialog.
  assert.ok(!calledAs("Account menu", "{{household}}"));
  assert.ok(calledAs("Account menu", "account menu"));
});

test("a control called after the starting data is known as data, though the map writes it as a named value", async () => {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  try {
    await page.setContent(`<button aria-haspopup="menu">Market kitchen</button> <button aria-haspopup="menu">Account menu</button>
      <div role="dialog" aria-modal="true" aria-label="Quick Strawberries skillet" style="position:fixed;left:0;top:100px;width:400px;height:200px"><button>Add to plan</button></div>`);
    const vars = { household: { value: "Market kitchen", scenario: true, words: true }, "items.0.name": { value: "Strawberries", scenario: true, words: true } };
    const map = await mapPage(page, p.config, vars, { data: ["Market kitchen", "Strawberries"] });
    const house = map.act.find((a) => a.name === "{{household}}");
    assert.ok(house, "the household's button is written as its named value");
    assert.equal(house.data, true, "and is still known to be called after the data, so a scan does not open it as part of the app");
    assert.ok(!map.act.find((a) => a.name === "Account menu").data);
    assert.equal(map.layer.name, "Quick {{items.0.name}} skillet");
  } finally {
    await page.close();
  }
});

test("a scan does not open an address written with a named value: only its journey's starting data has it", async () => {
  const dir = path.join(p.dir, "journeys");
  await fs.writeFile(path.join(dir, "accept.journey.json"), JSON.stringify({ name: "Accept an invitation", start: "/invite?code={{invite.code}}", steps: [] }));
  await fs.writeFile(path.join(dir, "list.journey.json"), JSON.stringify({ name: "The list view", start: "/orders?view=list", steps: [] }));
  const store = createStore(p.config);
  const ctx = { pages: store.pages, store, runs: createRuns(p.config), scans: createScans(p.config) };
  const todo = await plan(p.config, ctx, { all: true });
  assert.ok(todo.routes.includes("/orders?view=list"), "an address a journey begins at is looked at");
  assert.ok(!todo.routes.some((r) => r.includes("{{")), `nothing with a named value is opened: ${todo.routes.join(", ")}`);
});
