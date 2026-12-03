// A scenario is a tree of keys. A key holds a value or points at another key; the whole tree, pointers followed, is what
// a setup is given, and every key can be typed or expected in a journey. The app's own side is one address (fromApp).
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { fromApp } from "../src/plugs.mjs";
import { at, drop, freeOf, keysOf, leaves, merge, put, resolve } from "../src/scenario.mjs";
import { begin, scenarioOf } from "../src/setups.mjs";

test("a key is the path to a value, and trees are laid over each other key by key", () => {
  const tree = { country: "PL", billing: { prefill: { country: "DE", vat: true } }, people: [{ name: "Robin" }] };
  assert.equal(at(tree, "billing.prefill.country"), "DE");
  assert.equal(at(tree, "people.0.name"), "Robin");
  assert.equal(at(tree, "billing.missing.key"), undefined);
  assert.deepEqual(leaves(tree), [["country", "PL"], ["billing.prefill.country", "DE"], ["billing.prefill.vat", true], ["people.0.name", "Robin"]]);
  assert.deepEqual(put({}, "billing.prefill.country", "SE"), { billing: { prefill: { country: "SE" } } });
  assert.deepEqual(drop(tree, "billing.prefill.vat").billing, { prefill: { country: "DE" } });
  assert.deepEqual(drop({ a: { b: 1 } }, "a.b"), {}, "a key left holding nothing goes too");
  // A journey's own edit changes one key and leaves its neighbours; a list is replaced whole.
  assert.deepEqual(merge(tree, { billing: { prefill: { country: "SE" } }, people: [] }), { country: "PL", billing: { prefill: { country: "SE", vat: true } }, people: [] });
  assert.equal(tree.billing.prefill.country, "DE", "nothing given is changed");
});

test("a key can point at another key, and the pointer is followed with its type", () => {
  const { values, links, problems } = resolve({ country: "PL", seats: 4, billing: { prefill: { country: "{{country}}" }, seats: "{{seats}}", note: "Invoice for {{country}} × {{seats}}" }, shipTo: "{{billing.prefill}}" });
  assert.deepEqual(problems, []);
  assert.equal(values.billing.prefill.country, "PL");
  assert.equal(values.billing.seats, 4, "a number stays a number");
  assert.equal(values.billing.note, "Invoice for PL × 4");
  assert.deepEqual(values.shipTo, { country: "PL" }, "a pointer at a group brings the group");
  assert.deepEqual(links, { "billing.prefill.country": "country", "billing.seats": "seats", shipTo: "billing.prefill" });
});

test("a pointer that leads nowhere, or back to itself, is said in words and left as written", () => {
  const lost = resolve({ a: "{{nowhere}}" });
  assert.match(lost.problems[0], /“a” points at “nowhere”, which is not a key here/);
  assert.equal(lost.values.a, "{{nowhere}}");
  const loop = resolve({ a: "{{b}}", b: "{{a}}" });
  assert.match(loop.problems[0], /leads back to itself/);
  // What only exists once the data is made (an account's email) is left for then.
  const later = resolve({ invite: "{{user.email}}" }, { later: (k) => k === "user.email" });
  assert.deepEqual(later.problems, []);
  assert.equal(later.values.invite, "{{user.email}}");
});

const fields = [
  { key: "household", label: "Household", type: "text", default: "Test kitchen" },
  { key: "billing", label: "Billing", type: "group", fields: [{ key: "country", label: "Country", type: "select", options: ["PL", "DE"], default: "DE" }] },
  { key: "people", label: "People", type: "list", itemLabel: "person", fields: [{ key: "name", label: "Name", type: "text" }, { key: "role", label: "Role", type: "text" }] },
];

test("keys are called what the setup's fields call them, and a scenario may carry keys the setup never declared", () => {
  const raw = { household: "Maple house", billing: { country: "{{flags.region}}" }, people: [{ name: "Robin", role: "owner" }], flags: { region: "PL", apiToken: "abc" } };
  const keys = keysOf(fields, raw, resolve(raw).values);
  const by = Object.fromEntries(keys.map((k) => [k.key, k]));
  assert.equal(by["people.0.role"].label, "Robin · Role");
  assert.equal(by["billing.country"].label, "Billing · Country");
  assert.equal(by["billing.country"].to, "flags.region");
  assert.equal(by["billing.country"].value, "PL");
  assert.equal(by["flags.region"].declared, false);
  assert.equal(by["flags.apiToken"].secret, true);
  assert.deepEqual(freeOf(fields, raw), { flags: { region: "PL", apiToken: "abc" } });
});

test("a run is given the followed tree, and every key can be used in a step", async () => {
  let given = null;
  const config = { baseURL: "http://127.0.0.1:1", dataPath: "/tmp/journey-studio-scenario-test", journeysPath: "/tmp/journey-studio-scenario-test/none", setups: { shop: { fields, provides: { "user.email": { label: "Their email" } }, prepare: ({ values }) => ((given = values), { vars: { "user.email": "robin@example.test" } }) } } };
  const ref = { use: "shop", values: { household: "Maple house", region: "PL", billing: { country: "{{region}}" }, invite: "Ask {{user.email}}", people: [{ name: "Robin", role: "owner" }] } };
  assert.deepEqual(scenarioOf(config, ref).problems, []);
  const { vars, cleanup } = await begin(config, ref);
  assert.equal(given.billing.country, "PL", "the setup never sees a pointer");
  assert.equal(vars["billing.country"].value, "PL");
  assert.equal(vars["billing.country"].label, "Billing · Country");
  assert.equal(vars["people.0.name"].value, "Robin");
  assert.equal(vars["user.email"].value, "robin@example.test", "what the setup provides keeps its name");
  assert.equal(vars.invite.value, "Ask robin@example.test", "a pointer at what was just made is followed once it exists");
  // Free words stand for themselves on a page; a choice or a short value does not.
  assert.equal(vars.household.words, true);
  assert.equal(vars["billing.country"].words, false);
  await cleanup();
  // A field's rule is checked on what the pointer comes to.
  assert.match(scenarioOf(config, { use: "shop", values: { region: "FR", billing: { country: "{{region}}" } } }).problems[0], /Billing: Country is “FR”/);
  await assert.rejects(begin(config, { use: "shop", values: { billing: { country: "{{gone}}" } } }), /points at “gone”/);
});

// ---- the app's side: one address ----
let app, calls;
before(async () => {
  calls = [];
  app = http.createServer(async (req, res) => {
    if (new URL(req.url, "http://x").pathname !== "/__scenario") return void res.writeHead(404).end();
    let text = "";
    for await (const chunk of req) text += chunk;
    if (req.headers.authorization !== "Bearer k") return void res.writeHead(401).end();
    calls.push([req.method, text ? JSON.parse(text) : null, req.headers.authorization]);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(req.method === "POST" ? JSON.stringify({ token: "t-1", vars: { "user.email": "robin@example.test" }, enter: { cookies: [{ name: "session", value: "s-1" }], local: { theme: "dark" } } }) : "{}");
  });
  await new Promise((r) => app.listen(4473, "127.0.0.1", r));
});
after(() => app.close());

test("an app takes a scenario at one address and says how the browser gets in", async () => {
  const baseURL = "http://127.0.0.1:4473";
  const plug = fromApp({ token: "k" });
  assert.equal(await plug.ready({ baseURL }), true);
  const seeded = await plug.seed({ values: { country: "PL", billing: { prefill: { country: "PL" } } }, baseURL });
  assert.deepEqual(calls[1], ["POST", { scenario: { country: "PL", billing: { prefill: { country: "PL" } } }, keys: { country: "PL", "billing.prefill.country": "PL" } }, "Bearer k"]);
  assert.equal(seeded.token, "t-1");
  assert.equal(seeded.vars["user.email"], "robin@example.test");
  // What the app said under `enter` goes into the browser before its first page.
  const put = { cookies: null, scripts: 0 };
  await plug.enter({ platform: "web", baseURL, data: seeded.data, vars: {}, values: {}, context: { addCookies: (c) => (put.cookies = c), addInitScript: () => put.scripts++ } });
  assert.deepEqual(put.cookies, [{ url: baseURL, name: "session", value: "s-1" }]);
  assert.equal(put.scripts, 1);
  await plug.release(seeded.token, { baseURL });
  assert.deepEqual(calls[2].slice(0, 2), ["DELETE", { token: "t-1" }]);
  // An app without the address is named as such.
  const none = await fromApp({ path: "/nope", token: "k" }).ready({ baseURL });
  assert.match(none.message, /has no scenario address/);
  // Nothing is asked of an app without a service token, and a wrong one is named as such.
  assert.match((await fromApp({ token: () => undefined }).ready({ baseURL })).message, /No service token/);
  assert.match((await fromApp({ token: "wrong" }).ready({ baseURL })).message, /refused the service token/);
});
