// The interaction atlas: what a step did, worked out from the element maps before and after it.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildAtlas, checkAtlas, deriveEffects, resolveTarget, surfaceOf } from "../src/atlas.mjs";
import { loadConfig } from "../src/config.mjs";
import { createStore } from "../src/journeys.mjs";
import { createRuns } from "../src/runs.mjs";

// Definitions as createPages().list() hands them out.
const defs = [
  { id: "app", name: "Everywhere", route: "/*", layer: null, elements: { home: { role: "link", name: "Home", optional: true } } },
  { id: "shopping", name: "Shopping", route: "/shopping", layer: null, elements: { newList: { role: "button", name: "New list" }, empty: { text: "No lists yet" } } },
  { id: "shopping-list", name: "List", route: "/shopping/list", layer: null, elements: { itemName: { label: "Item name" }, add: { role: "button", name: "Add" }, ready: { text: "Ready to put away" }, putAway: { role: "button", name: "Put away" }, counter: { testId: "count" } } },
  { id: "new-list", name: "New list", layer: { kind: "dialog", name: "New Shopping List" }, route: null, elements: { listName: { label: "List name" }, create: { role: "button", name: "Create list" } } },
  { id: "put-away", name: "Put these away?", layer: { kind: "dialog", name: "Put these away?" }, route: null, elements: { confirm: { role: "button", name: "Add to pantry" } } },
  { id: "account", name: "Account", layer: { kind: "menu", name: "Account" }, route: null, elements: { signOut: { role: "menuitem", name: "Sign out" } } },
];
const act = (role, name, more = {}) => ({ role, name, text: more.text ?? "", value: more.value ?? null, checked: more.checked ?? null, editable: !!more.editable, secret: false, locators: [role ? { role, name } : { label: name }, ...(more.locators ?? [])], box: { x: 0, y: 0, w: 0.1, h: 0.1 } });
const map = ({ layer = null, defined = [], acts = [], see = [] } = {}) => ({ v: 2, layer, act: acts, see, defined });
const URL = (p) => `http://127.0.0.1:4317${p}`;

test("a dialog that opens is named by its definition", () => {
  const before = map({ defined: [{ page: "app", seen: ["home"] }, { page: "shopping", seen: ["newList", "empty"] }], acts: [act("button", "New list")] });
  const after = map({ layer: { role: "dialog", name: "New Shopping List" }, defined: [{ page: "new-list", seen: ["listName", "create"] }] });
  const effects = deriveEffects({ before, after, urlBefore: URL("/shopping"), urlAfter: URL("/shopping"), defs });
  assert.deepEqual(effects, [{ kind: "dialog-opened", target: "new-list" }]);
});

test("a dialog that closes and one that replaces it; a menu is a menu", () => {
  const dialog = map({ layer: { role: "dialog", name: "New Shopping List" }, defined: [{ page: "new-list", seen: ["listName", "create"] }] });
  const page = map({ defined: [{ page: "shopping", seen: ["newList"] }] });
  assert.deepEqual(deriveEffects({ before: dialog, after: page, urlBefore: URL("/shopping"), urlAfter: URL("/shopping"), defs }), [{ kind: "dialog-closed", target: "new-list" }]);
  const other = map({ layer: { role: "dialog", name: "Put these away?" }, defined: [{ page: "put-away", seen: ["confirm"] }] });
  assert.deepEqual(deriveEffects({ before: dialog, after: other, urlBefore: URL("/shopping"), urlAfter: URL("/shopping"), defs }).map((e) => e.kind + " " + e.target), ["dialog-closed new-list", "dialog-opened put-away"]);
  const menu = map({ layer: { role: "menu", name: "Account" }, defined: [{ page: "account", seen: ["signOut"] }] });
  assert.deepEqual(deriveEffects({ before: page, after: menu, urlBefore: URL("/shopping"), urlAfter: URL("/shopping"), defs }), [{ kind: "menu-opened", target: "account" }]);
  // Something open that no definition describes is called what it is called.
  const stranger = map({ layer: { role: "dialog", name: "Rename list" } });
  assert.deepEqual(deriveEffects({ before: page, after: stranger, urlBefore: URL("/shopping"), urlAfter: URL("/shopping"), defs }), [{ kind: "dialog-opened", target: "Rename list" }]);
});

test("a toast is words the page announces that it did not announce before", () => {
  const before = map({ see: [{ text: "Weekend shop", box: {} }, { text: "Saved", box: {}, live: true }] });
  const after = map({ see: [{ text: "Weekend shop", box: {} }, { text: "Saved", box: {}, live: true }, { text: "Added 1 item", box: {}, live: true }, { text: "1 to buy", box: {} }] });
  assert.deepEqual(deriveEffects({ before, after, urlBefore: URL("/shopping/list"), urlAfter: URL("/shopping/list"), defs }), [{ kind: "toast", text: "Added 1 item" }]);
});

test("a changed address is a navigation to the page there, and nothing on the old page is compared with the new one", () => {
  const before = map({ defined: [{ page: "app", seen: ["home"] }, { page: "shopping", seen: ["newList"] }] });
  const after = map({ defined: [{ page: "app", seen: [] }, { page: "shopping-list", seen: ["itemName", "add"] }] });
  const effects = deriveEffects({ before, after, urlBefore: URL("/shopping"), urlAfter: URL("/shopping/list?listId=42"), defs });
  assert.deepEqual(effects, [{ kind: "navigated", from: "/shopping", to: "/shopping/list", target: "shopping-list" }]);
  // Only the query changed: the same page.
  assert.deepEqual(deriveEffects({ before: after, after, urlBefore: URL("/shopping/list?listId=1"), urlAfter: URL("/shopping/list?listId=2"), defs }), []);
});

test("declared elements that go, come, hold another value or say something else", () => {
  const before = map({ defined: [{ page: "shopping-list", seen: ["itemName", "add", "ready", "counter"] }], acts: [act(null, "Item name", { editable: true, value: "Oat milk" }), act("button", "Add"), { ...act(null, "count", { text: "1 to buy" }), role: null, locators: [{ testId: "count" }] }] });
  const after = map({ defined: [{ page: "shopping-list", seen: ["itemName", "add", "counter", "putAway"] }], acts: [act(null, "Item name", { editable: true, value: null }), act("button", "Add"), { ...act(null, "count", { text: "0 to buy" }), role: null, locators: [{ testId: "count" }] }] });
  const effects = deriveEffects({ before, after, urlBefore: URL("/shopping/list"), urlAfter: URL("/shopping/list"), defs });
  assert.deepEqual(effects, [
    { kind: "element-added", target: "shopping-list.putAway" },
    { kind: "element-removed", target: "shopping-list.ready" },
    { kind: "value-changed", target: "shopping-list.itemName", from: "Oat milk", to: null },
    { kind: "text-changed", target: "shopping-list.counter", from: "1 to buy", to: "0 to buy" },
  ]);
});

test("what changed on the page behind a dialog is seen when the dialog closes", () => {
  const memory = new Map();
  const page = map({ defined: [{ page: "shopping-list", seen: ["putAway", "ready"] }] });
  const dialog = map({ layer: { role: "dialog", name: "Put these away?" }, defined: [{ page: "put-away", seen: ["confirm"] }] });
  const after = map({ defined: [{ page: "shopping-list", seen: [] }], see: [{ text: "10 items put away", box: {}, live: true }] });
  const u = URL("/shopping/list");
  // The start's picture is remembered by the first step, as buildAtlas does.
  assert.deepEqual(deriveEffects({ before: page, after: dialog, urlBefore: u, urlAfter: u, defs, memory, checks: [] }), [{ kind: "dialog-opened", target: "put-away" }]);
  memory.set("shopping-list", { report: page.defined[0], map: page });
  const effects = deriveEffects({ before: dialog, after, urlBefore: u, urlAfter: u, defs, memory, checks: [{ type: "text", text: "0 to put away" }] });
  assert.deepEqual(effects, [
    { kind: "dialog-closed", target: "put-away" },
    { kind: "toast", text: "10 items put away" },
    { kind: "element-removed", target: "shopping-list.putAway" },
    { kind: "element-removed", target: "shopping-list.ready" },
    { kind: "check", type: "text", value: "0 to put away" },
  ]);
});

test("a raw locator is the declared element that finds the same control", () => {
  const before = map({ defined: [{ page: "shopping", seen: ["newList"] }], acts: [act("button", "New list", { locators: [{ testId: "new-list" }] })] });
  assert.deepEqual(resolveTarget({ ref: "shopping.newList" }, before, defs), { ref: "shopping.newList", via: "ref" });
  assert.deepEqual(resolveTarget({ ref: "shopping.gone" }, before, defs), { ref: "shopping.gone", via: "ref", missing: true });
  assert.deepEqual(resolveTarget({ role: "button", name: "New list" }, before, defs), { ref: "shopping.newList", via: "locator" });
  assert.deepEqual(resolveTarget({ testId: "new-list" }, before, defs), { ref: "shopping.newList", via: "locator" });
  assert.equal(resolveTarget({ role: "button", name: "Something else" }, before, defs), null);
  assert.deepEqual(surfaceOf(before, URL("/shopping"), defs), { kind: "page", id: "shopping", name: "Shopping", route: "/shopping" });
});

test("atlas build and check, from a run and its element maps", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-studio-atlas-"));
  try {
    await fs.mkdir(path.join(dir, "journeys/pages"), { recursive: true });
    await fs.mkdir(path.join(dir, "app/shopping/list"), { recursive: true });
    await fs.mkdir(path.join(dir, "app/settings"), { recursive: true });
    for (const p of ["app/shopping/page.tsx", "app/shopping/list/page.tsx", "app/settings/page.tsx"]) await fs.writeFile(path.join(dir, p), "");
    await fs.writeFile(path.join(dir, "journey.config.mjs"), `export default { baseURL: "http://127.0.0.1:4999" };\n`);
    for (const d of defs) {
      const { id, layer, route, elements, name } = d;
      await fs.writeFile(path.join(dir, "journeys/pages", id + ".page.json"), JSON.stringify({ name, ...(route ? { route } : {}), ...(layer ? { [layer.kind]: layer.name } : {}), elements }));
    }
    const journey = {
      name: "Start a list",
      start: "/shopping",
      steps: [
        { id: "step01", action: "click", target: { ref: "shopping.newList" }, expect: [{ id: "check01", type: "visible", target: { ref: "new-list.listName" } }] },
        { id: "step02", action: "fill", target: { label: "List name" }, value: "Weekend" },
        { id: "step03", action: "click", target: { ref: "new-list.create" }, expect: [{ id: "check03", type: "url", url: "/shopping/list*" }] },
      ],
    };
    await fs.mkdir(path.join(dir, "journeys/shopping"), { recursive: true });
    await fs.writeFile(path.join(dir, "journeys/shopping/start-a-list.journey.json"), JSON.stringify(journey));
    const config = await loadConfig(dir);
    const store = createStore(config);
    const runs = createRuns(config);
    const record = await runs.begin({ by: "test" });
    const u = (p) => `http://127.0.0.1:4999${p}`;
    const run = {
      ...record, journey: "shopping/start-a-list", name: journey.name, viewport: "desktop", platform: "web", startedAt: Date.now(), status: "passed", durationMs: 10, snapshot: journey, setup: null,
      start: { frame: "start.jpg", url: u("/shopping") },
      steps: [
        { id: "step01", status: "passed", url: u("/shopping"), frame: "step01.jpg", checks: [{ id: "check01", status: "passed" }] },
        { id: "step02", status: "passed", url: u("/shopping"), frame: "step02.jpg", checks: [] },
        { id: "step03", status: "passed", url: u("/shopping/list?listId=9"), frame: "step03.jpg", checks: [{ id: "check03", status: "passed" }] },
      ],
    };
    await runs.save(run);
    const dialog = (value) => map({ layer: { role: "dialog", name: "New Shopping List" }, defined: [{ page: "new-list", seen: ["listName", "create"] }], acts: [act(null, "List name", { editable: true, value }), act("button", "Create list")] });
    const shots = { start: map({ defined: [{ page: "shopping", seen: ["newList", "empty"] }], acts: [act("button", "New list")] }), step01: dialog(null), step02: dialog("Weekend"), step03: map({ defined: [{ page: "shopping-list", seen: ["itemName", "add"] }], see: [{ text: "List created", box: {}, live: true }] }) };
    const vp = Object.keys(config.viewports)[0];
    await runs.shots.put(run.journey, vp, Object.entries(shots).map(([k]) => ({ ...(k === "start" ? {} : { step: k }), buffer: Buffer.from("x"), url: k === "start" ? run.start.url : run.steps.find((s) => s.id === k).url })));
    await runs.shots.putMaps(run.journey, shots);
    // The run's viewport is the config's first.
    run.viewport = vp;
    await runs.save(run);

    const atlas = await buildAtlas(config, { store, runs, pages: store.pages, scans: [] });
    const newList = atlas.pages.shopping.controls.newList;
    assert.deepEqual(newList.exercisedBy, [{ journey: "shopping/start-a-list", step: "step01", frame: "step01.jpg" }]);
    assert.deepEqual(newList.effects.map((e) => e.kind + " " + (e.target ?? e.value)), ["dialog-opened new-list", "check new-list.listName"]);
    // Typed into by a raw locator: attributed to its declared name, and listed as a target that could use it.
    const listName = atlas.pages["new-list"].controls.listName;
    assert.deepEqual(listName.exercisedBy, [{ journey: "shopping/start-a-list", step: "step02", via: "locator", frame: "step02.jpg" }]);
    assert.deepEqual(listName.effects.map((e) => e.kind), ["value-changed"]);
    assert.deepEqual(listName.checkedBy, [{ journey: "shopping/start-a-list", step: "step01" }]);
    assert.deepEqual(atlas.rawTargets, [{ journey: "shopping/start-a-list", step: "step02", kind: "step", locator: { label: "List name" }, suggest: "new-list.listName" }]);
    assert.deepEqual(atlas.pages["new-list"].controls.create.effects.map((e) => e.kind), ["navigated", "dialog-closed", "toast", "check"]);
    assert.deepEqual(atlas.transitions.find((t) => t.control === "new-list.create"), { from: "new-list", control: "new-list.create", to: "shopping-list", journeys: ["shopping/start-a-list"] });
    assert.equal(atlas.summary.controls, 12);
    assert.equal(atlas.summary.exercised, 3);
    assert.deepEqual(atlas.routes, [{ route: "/settings", journeys: [] }, { route: "/shopping", journeys: ["shopping/start-a-list"] }, { route: "/shopping/list", journeys: ["shopping/start-a-list"] }]);

    const report = checkAtlas(atlas, { minRoute: 1 });
    assert.equal(report.ok, false);
    assert.deepEqual(report.routesWithoutJourney, ["/settings"]);
    const only = checkAtlas(atlas, { pages: ["new-list"], minControl: 100 });
    assert.equal(only.ok, true);
    assert.equal(only.summary.exercisedPct, 100);
    assert.equal(checkAtlas(atlas, { pages: ["shopping"], minControl: 100 }).ok, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
