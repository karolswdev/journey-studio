// A stand-in for the Swift agent: the same HTTP commands, driving a tiny pretend app.
// It lets the Studio's iOS driver and live session be tested without Xcode or a simulator.
import { createServer } from "node:http";

const JPEG = Buffer.concat([Buffer.from("ffd8ffe000104a46494600010100000100010000", "hex"), Buffer.alloc(1200, 1), Buffer.from("ffd9", "hex")]);

export async function fakeAgent(port) {
  const calls = [];
  let app = null; // { screen: "dashboard" | "methods" | "manual", name: "", items: [] }
  let frame = 0;
  const el = (type, label, y, extra = {}) => ({ type, label, id: "", value: "", placeholder: "", enabled: true, depth: 3, secure: false, box: { x: 20, y, width: 400, height: 44 }, ...extra });
  const elements = () => {
    if (!app) return [];
    const base = [{ ...el("webview", "", 0), box: { x: 0, y: 0, width: 440, height: 956 }, depth: 1 }];
    if (app.screen === "dashboard") return [...base, el("text", "Good evening", 80), ...app.items.map((n, i) => el("text", n, 140 + i * 50)), el("button", "Quick Add", 860), el("button", "Use", 300, { box: { x: 20, y: 300, width: 80, height: 40 } }), el("button", "Use", 360, { box: { x: 20, y: 360, width: 80, height: 40 } })];
    if (app.screen === "methods") return [...base, el("button", "Manual", 700), el("button", "Camera", 760)];
    return [...base, el("text", "Add to Fridge", 80), el("textbox", "Item Name", 200, { value: app.name, placeholder: "e.g., Organic Whole Milk" }), el("textbox", "Password", 260, { secure: true }), el("button", "Save Item", 860)];
  };
  const matches = (e, loc) => {
    const same = (a, b) => (loc.exact === false ? a.toLowerCase().includes(b.toLowerCase()) : a === b);
    if (loc.role) return e.type === loc.role && (loc.name === undefined || same(e.label, loc.name));
    if (loc.label) return e.type === "textbox" && (same(e.label, loc.label) || same(e.placeholder, loc.label));
    if (loc.text) return e.type !== "webview" && (same(e.label, loc.text) || same(e.value, loc.text));
    return false;
  };
  const find = (loc) => {
    const all = elements().filter((e) => matches(e, loc));
    return { element: all[loc.nth ?? 0] ?? null, count: all.length };
  };
  const tapOn = (e) => {
    frame++;
    if (!e) return;
    if (e.label === "Quick Add") app.screen = "methods";
    else if (e.label === "Manual") app.screen = "manual";
    else if (e.label === "Save Item") { if (app.name) app.items.push(app.name); app.name = ""; app.screen = "dashboard"; }
    else if (e.type === "textbox") app.focus = e.label;
  };
  const type = (text) => {
    frame++;
    if (app.focus !== "Item Name") return;
    for (const ch of text) app.name = ch === "\b" ? app.name.slice(0, -1) : ch === "\n" ? app.name : app.name + ch;
  };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const path = req.url.split("?")[0];
    calls.push({ path, body });
    const json = (status, data) => (res.writeHead(status, { "content-type": "application/json" }), res.end(JSON.stringify(data)));
    if (path === "/status") return json(200, { ok: true, screen: { width: 440, height: 956, scale: 3 } });
    if (path === "/screenshot") return (res.writeHead(200, { "content-type": "image/jpeg" }), res.end(Buffer.concat([JPEG, Buffer.from([frame % 251])])));
    if (path === "/launch") { app = { screen: "dashboard", name: "", items: [], focus: null, launch: body }; return json(200, { screen: { width: 440, height: 956, scale: 3 } }); }
    if (path === "/terminate") { app = null; return json(200, {}); }
    if (!app) return json(409, { error: "The app has not been launched yet." });
    if (path === "/open") { app.screen = /dashboard/.test(decodeURIComponent(body.url)) ? "dashboard" : app.screen; app.opened = body.url; return json(200, {}); }
    if (path === "/tree") return json(200, { elements: elements(), screen: { width: 440, height: 956 } });
    if (path === "/tap") { const hit = elements().filter((e) => e.type !== "webview" && body.x >= e.box.x && body.x <= e.box.x + e.box.width && body.y >= e.box.y && body.y <= e.box.y + e.box.height).sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height)[0]; tapOn(hit); return json(200, {}); }
    if (path === "/swipe") { frame++; return json(200, {}); }
    if (path === "/type") { type(body.text); return json(200, {}); }
    if (path === "/find") {
      const { element, count } = find(body.locator);
      if (body.state === "hidden") return element ? json(422, { error: "still-visible" }) : json(200, { found: false });
      return element ? json(200, { found: true, count, box: element.box, value: element.value, enabled: element.enabled !== false }) : json(422, { error: "not-found" });
    }
    if (path === "/act") {
      if (body.action === "press") { type("\n"); return json(200, {}); }
      const { element, count } = find(body.locator);
      if (!element) return json(422, { error: "not-found" });
      tapOn(element);
      if (body.action === "fill") { app.focus = element.label; app.name = ""; type(body.text); }
      return json(200, { box: element.box, count });
    }
    json(404, { error: "Unknown command" });
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return { calls, get app() { return app; }, close: () => new Promise((r) => server.close(r)) };
}
