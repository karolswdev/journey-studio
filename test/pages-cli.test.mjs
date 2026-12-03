// Definitions from the command line: a scan writes them from the running app with nobody pointing at anything, and a
// check says what the app no longer holds. The app here lists its pages nowhere, so they are found by its links.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { project } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/journey-studio.mjs", import.meta.url));
const PORT = 4467;
let server, p, renamed = false;
const cli = (args) => new Promise((resolve) => execFile(process.execPath, [BIN, ...args], { cwd: p.dir, env: { ...process.env, NO_COLOR: "1" } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));
const def = async (id) => JSON.parse(await fs.readFile(path.join(p.dir, "journeys/pages", id + ".page.json"), "utf8"));

const nav = '<nav><a href="/">Home</a> <a href="/orders">Orders</a></nav>';
const page = (pathname) => {
  if (pathname === "/") return `${nav}<h1>Shop</h1><button aria-haspopup="dialog" id="b">Basket</button> <button id="h">Help</button> <button data-testid="quantity-1">1</button> <button>+</button> <div onclick="0" style="cursor:pointer;width:20px;height:20px"></div>
<script>
  const open = (label, inside) => document.body.insertAdjacentHTML("beforeend", '<div role="dialog" aria-modal="true" aria-label="' + label + '" style="position:fixed;inset:0;background:#fff">' + inside + '</div>');
  b.onclick = () => open("Basket", "<button>Check out</button> <button>Empty basket</button>");
  h.onclick = () => open("Help", "<button>Contact us</button>");
</script>`;
  if (pathname === "/orders") return `${nav}<h1>Orders</h1><a href="/orders/1001">Order 1001</a> <a href="/orders/1002">Order 1002</a> <button>${renamed ? "Export" : "Download all"}</button>`;
  if (/^\/orders\/\d+$/.test(pathname)) return `${nav}<h1>Order</h1><button>Reorder</button> <button>Print receipt</button> <button>Message ${pathname.endsWith("1") ? "Alex" : "Sam"}</button>`;
  return null;
};

before(async () => {
  server = http.createServer((req, res) => {
    const body = page(new URL(req.url, "http://x").pathname);
    res.writeHead(body ? 200 : 404, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>Shop</title><body>${body ?? "Not found"}`);
  });
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
  p = await project(PORT);
  await fs.rm(path.join(p.dir, "journeys"), { recursive: true, force: true });
  await fs.mkdir(path.join(p.dir, "journeys"), { recursive: true });
});
after(async () => {
  server?.close();
  await p?.remove();
});

test("a scan writes every page and announced dialog of an app, and says what it could not name", async () => {
  const r = await cli(["pages", "scan", "--setup", "none"]);
  assert.equal(r.code, 0, r.out);
  const files = (await fs.readdir(path.join(p.dir, "journeys/pages"))).sort();
  assert.deepEqual(files, ["basket.page.json", "home.page.json", "orders-id.page.json", "orders.page.json"].sort(), r.out);
  const home = await def("home");
  assert.equal(home.route, "/");
  assert.deepEqual(home.elements.basket, { role: "button", name: "Basket" });
  assert.deepEqual(home.elements.quantity1, { testId: "quantity-1" }, "a label that is not a name gives way to the id the app put on the control");
  assert.deepEqual(await def("basket"), { name: "Basket", dialog: "Basket", elements: { checkOut: { role: "button", name: "Check out" }, emptyBasket: { role: "button", name: "Empty basket" } } }, "a button that announces a dialog is opened without being asked");
  const order = await def("orders-id");
  assert.equal(order.route, "/orders/:id", "two orders are one kind of page");
  assert.deepEqual(Object.keys(order.elements).sort(), ["home", "orders", "printReceipt", "reorder"]);
  assert.deepEqual(Object.keys((await def("orders")).elements).sort(), ["downloadAll", "home", "orders"], "a row of the list is not a thing the page has");
  assert.equal(order.elements.messageAlex ?? order.elements.messageSam, undefined, "what only one order has is the order's, not the page's");
  assert.match(r.out, /1 label is not a name[^\n]*\n\s+button “\+”/, "the + button has neither a name nor an id");
  assert.match(r.out, /1 control has no name at all/);
  assert.doesNotMatch(r.out, /open a dialog without saying so/, "nobody has pointed at Help, so nothing is known about it");
  // A second scan has nothing new to write and leaves the files alone.
  const again = await cli(["pages", "scan", "--setup", "none"]);
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /\n4 definitions/);
});

test("a check passes while the app holds what is named, and fails naming what is gone", async () => {
  const ok = await cli(["pages", "check", "--setup", "none"]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /found of \d+ elements in 4 definitions/);
  assert.doesNotMatch(ok.out, /gone|not reached/);
  assert.equal((await cli(["pages", "check", "--setup", "none", "--strict"])).code, 1, "strict also fails on the + button that cannot be named");
  renamed = true;
  const out = path.join(p.dir, "check.json");
  const bad = await cli(["pages", "check", "--setup", "none", "--json", out]);
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /✗ orders\.downloadAll — button “Download all” is no longer on Orders/);
  assert.match(bad.out, /1 gone/);
  const report = JSON.parse(await fs.readFile(out, "utf8"));
  assert.deepEqual(report.gone.map((g) => g.ref), ["orders.downloadAll"]);
  // The check never writes a definition: the renamed button is offered by a scan, when asked to add.
  assert.equal((await def("orders")).elements.export, undefined);
  const add = await cli(["pages", "scan", "--setup", "none", "--all", "--add"]);
  assert.equal(add.code, 0, add.out);
  assert.deepEqual((await def("orders")).elements.export, { role: "button", name: "Export" });
});

test("parts of the app the project excludes are neither opened nor declared", async () => {
  const q = await project(PORT, '  pages: { exclude: ["/orders/*"] },');
  await fs.rm(path.join(q.dir, "journeys"), { recursive: true, force: true });
  await fs.mkdir(path.join(q.dir, "journeys/pages"), { recursive: true });
  // A definition written before the exclusion is named as out of place, not reported as a page that lost everything.
  await fs.writeFile(path.join(q.dir, "journeys/pages/orders.page.json"), JSON.stringify({ name: "Orders", route: "/orders", elements: { downloadAll: { role: "button", name: "Download all" } } }));
  const run = (args) => new Promise((resolve) => execFile(process.execPath, [BIN, ...args], { cwd: q.dir, env: { ...process.env, NO_COLOR: "1" } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));
  try {
    const scanned = await run(["pages", "scan", "--setup", "none"]);
    assert.equal(scanned.code, 0, scanned.out);
    assert.deepEqual((await fs.readdir(path.join(q.dir, "journeys/pages"))).sort(), ["basket.page.json", "home.page.json", "orders.page.json"], scanned.out);
    assert.match(scanned.out, /1 page looked at/, "the links to orders are not followed");
    const checked = await run(["pages", "check", "--setup", "none"]);
    assert.equal(checked.code, 1, checked.out);
    assert.match(checked.out, /orders\.page\.json — Its address is excluded in journey\.config\.mjs/);
    assert.doesNotMatch(checked.out, /gone/);
  } finally {
    await q.remove();
  }
});
