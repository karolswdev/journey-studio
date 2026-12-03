import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { after, before, test } from "node:test";
import { toPlaywright } from "../src/export.mjs";
import { Conflict, createStore } from "../src/journeys.mjs";
import { candidates, locatorCode } from "../src/locators.mjs";
import { describeCheck, describeStep, JourneyError, normalizeJourney, pretty, serialize } from "../src/schema.mjs";
import { project } from "./helpers.mjs";

let p, store;
before(async () => {
  p = await project();
  store = createStore(p.config);
});
after(() => p.remove());

test("a hand-written journey gets the same step ids every time it is read", () => {
  const file = { name: "Buy milk", start: "/", steps: [{ action: "click", target: { text: "Milk" } }, { action: "click", target: { text: "Milk" } }] };
  const a = normalizeJourney(file), b = normalizeJourney(structuredClone(file));
  assert.deepEqual(a.steps.map((s) => s.id), b.steps.map((s) => s.id));
  assert.notEqual(a.steps[0].id, a.steps[1].id, "identical steps in different places still differ");
});

test("journeys are validated with messages a person can act on", () => {
  assert.throws(() => normalizeJourney({ start: "/" }), /Give the journey a name/);
  assert.throws(() => normalizeJourney({ name: "x", steps: [{ action: "teleport" }] }), (e) => e instanceof JourneyError && /Step 1: Unknown action/.test(e.message));
  assert.throws(() => normalizeJourney({ name: "x", steps: [{ action: "click", target: { text: "a" }, expect: [{ type: "text", text: " " }] }] }), /Step 1, check 1: Say which text/);
  const draft = normalizeJourney({ name: "x", steps: [{ action: "click" }] });
  assert.equal(draft.steps[0].target, undefined, "a step added by hand can be saved before its control is chosen");
});

test("files stay compact and survive awkward text", () => {
  const journey = { name: 'Say "hi"', start: "/", steps: [{ action: "fill", target: { label: 'a": b, "c' }, value: "x}" }, { action: "click", target: { role: "button", name: "Use", within: { testId: "item-1" } }, expect: [{ type: "text", text: "Done" }] }] };
  const text = serialize(journey);
  assert.deepEqual(JSON.parse(text).steps[0].target, journey.steps[0].target);
  assert.match(text, /^    \{ "id": "\w+", "action": "fill", "target": \{ "label": .* \}, "value": "x\}" \},$/m, "a short step is one line");
  assert.equal(pretty({ a: 1 }), '{\n  "a": 1\n}');
});

test("steps, checks and locators read as sentences and as Playwright code", () => {
  assert.equal(describeStep({ action: "fill", target: { label: "Email" }, value: "{{user.email}}" }, { "user.email": "Shopper's email" }), "Type Shopper's email into Email");
  assert.equal(describeStep({ action: "press", key: "Enter", target: { label: "Item" } }), "Press Enter in Item");
  assert.equal(describeCheck({ type: "hidden", target: { testId: "item-eggs" } }), "Item eggs is gone");
  assert.equal(locatorCode({ role: "button", name: "Use", within: { testId: "item-1" }, nth: 1 }), 'page.getByTestId("item-1").getByRole("button", {name: "Use",exact: true}).nth(1)');
  assert.deepEqual(candidates({ role: "button", name: "Use", testId: "", scopes: [{ testId: "item-1" }], css: "li > button" }).at(-1), { css: "li > button" }, "CSS is the last resort");
});

test("create, duplicate, branch, move, delete and restore", async () => {
  const made = await store.create({ name: "Check out with a saved card", folder: "checkout", journey: { start: "/cart", steps: [{ action: "click", target: { text: "Pay" } }, { action: "click", target: { text: "Confirm" } }] } });
  assert.equal(made.id, "checkout/check-out-with-a-saved-card");
  const again = await store.create({ name: "Check out with a saved card", folder: "checkout" });
  assert.equal(again.id, "checkout/check-out-with-a-saved-card-2", "names never overwrite each other");

  const branch = await store.duplicate(made.id, { name: "Check out, card declined", upTo: 0 });
  assert.equal(branch.id, "checkout/check-out-card-declined");
  assert.equal(branch.journey.steps.length, 1);
  assert.notEqual(branch.journey.steps[0].id, undefined);

  const moved = await store.move(made.id, "payments/saved-card");
  assert.equal(moved.journey.name, "Check out with a saved card");
  await assert.rejects(store.move(again.id, "payments/saved-card"), Conflict);

  const { token } = await store.remove(moved.id);
  assert.ok(!(await store.list()).includes("payments/saved-card"));
  const restored = await store.restore(token);
  assert.equal(restored.id, "payments/saved-card");
  await assert.rejects(store.read("../../etc/passwd"), /letters, numbers and dashes/);
});

test("saving refuses to overwrite a file that changed on disk", async () => {
  const a = await store.read("sign-in");
  await fs.writeFile(store.file("sign-in"), serialize({ ...a.journey, name: "Edited in an editor" }));
  await assert.rejects(store.write("sign-in", { ...a.journey, name: "Edited in the Studio" }, a.rev), Conflict);
  const b = await store.read("sign-in");
  assert.equal(b.journey.name, "Edited in an editor");
  await store.write("sign-in", { ...b.journey, name: "Edited in the Studio" }, b.rev);
  assert.equal((await store.read("sign-in")).journey.name, "Edited in the Studio");
});

test("a broken file is reported, not fatal", async () => {
  await fs.writeFile(store.file("sign-in").replace("sign-in", "broken"), "{ not json");
  const read = await store.read("broken");
  assert.match(read.problem, /not valid JSON/);
  assert.ok((await store.summaries()).find((j) => j.id === "broken").problem);
});

test("the exported Playwright test prepares the same starting data", async () => {
  const { journey } = await store.read("list/add-an-item");
  const code = toPlaywright(journey, p.config, { id: "list/add-an-item" });
  assert.match(code, /startingData\(config, \{"use":"shop","preset":"weekly"\}/);
  assert.match(code, /await page\.getByLabel\("Aisle", \{exact: true\}\)\.selectOption\(\{ label: "Dairy" \}\);/);
  assert.match(code, /await cleanup\(\);/);
});

test("an edit made outside the Studio is noticed; the Studio's own saves are not mistaken for one", async () => {
  const events = [];
  const stop = store.onChange((external, changed) => events.push({ external, changed }));
  const waitFor = async (match) => {
    for (let i = 0; i < 60; i++) {
      const hit = events.find(match);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail("No change was reported. Saw: " + JSON.stringify(events));
  };
  await new Promise((r) => setTimeout(r, 1200)); // the first look only takes stock
  const a = await store.read("list/remove-an-item");
  await fs.writeFile(store.file("list/remove-an-item"), JSON.stringify({ ...a.journey, name: "Edited by git pull" }));
  await waitFor((e) => e.external.includes("list/remove-an-item"));

  events.length = 0;
  const b = await store.read("list/remove-an-item");
  await store.write("list/remove-an-item", { ...b.journey, name: "Saved in the Studio" }, b.rev);
  const own = await waitFor((e) => e.changed.includes("list/remove-an-item"));
  assert.deepEqual(own.external, []);
  stop();
  store.close();
});
