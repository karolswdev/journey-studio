// Corner Shop in Node, built-in modules only.
//
// The part that matters is `scenario()`: the one address through which Journey Studio changes anything here. It exists
// only when the app is started with a service token (JOURNEY_TOKEN), and every call must carry that token. Journey
// Studio sends it a scenario (a tree of keys); the app makes that true and says how the browser gets in.
import { randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";

const WORLDS = new Map(); // token -> the scenario this visitor lives in, plus the account made for it
const TOKEN = process.env.JOURNEY_TOKEN ?? ""; // the service token; without one the scenario address does not exist

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c]);
// One look for every page, the same in each stack of this folder.
const CSS = `:root{--bg:#f6f4f1;--card:#fff;--ink:#1d1b19;--muted:#6f6a64;--line:#e6e1da;--brand:#1f7a5a;--brand-ink:#fff;--soft:#e8f3ee;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#151413;--card:#1e1d1b;--ink:#f1eeea;--muted:#a39d95;--line:#33302c;--brand:#4fc49a;--brand-ink:#0d251c;--soft:#1c2f28}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.bar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 24px;background:var(--card);border-bottom:1px solid var(--line)}
.brand{display:inline-flex;align-items:center;gap:10px;font-weight:700;letter-spacing:-.01em;color:inherit;text-decoration:none}
.mark{display:grid;place-items:center;width:28px;height:28px;border-radius:8px;background:var(--brand);color:var(--brand-ink);font-size:15px}
.who{display:inline-flex;align-items:center;height:30px;padding:0 12px;border-radius:15px;background:var(--soft);color:var(--brand);font-size:14px;font-weight:600}
main{max-width:720px;margin:0 auto;padding:32px 20px 64px;display:grid;gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:28px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px -12px rgba(0,0,0,.12)}
.card.narrow{max-width:420px;width:100%;margin:24px auto 0}
h1{margin:0 0 4px;font-size:24px;letter-spacing:-.02em}.muted{margin:0;color:var(--muted)}
.banner{margin:0;padding:12px 16px;border-radius:12px;background:var(--soft);color:var(--brand);font-weight:600}
.items{list-style:none;margin:20px 0 24px;padding:0;border-top:1px solid var(--line)}
.items li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 2px;border-bottom:1px solid var(--line)}
.pill{padding:2px 10px;border-radius:999px;background:var(--bg);color:var(--muted);font-size:13px}
form{display:grid;gap:14px;margin-top:20px}label{display:grid;gap:6px;font-size:14px;font-weight:600;color:var(--muted)}
input{width:100%;height:42px;padding:0 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink);font:inherit}
input:focus{outline:2px solid var(--brand);outline-offset:1px;border-color:transparent}
button,.button{display:inline-flex;align-items:center;justify-content:center;height:44px;padding:0 20px;border:0;border-radius:10px;background:var(--brand);color:var(--brand-ink);font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
button:hover,.button:hover{filter:brightness(1.06)}.done h1::before{content:"✓";display:inline-grid;place-items:center;width:32px;height:32px;margin-right:10px;border-radius:50%;background:var(--soft);color:var(--brand);font-size:18px;vertical-align:-7px}`;
/** The shell of every page. `name` is the shopper, shown in the header on pages that are only seen signed in. */
const page = (title, body, name = "") =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Corner Shop</title><style>${CSS}</style>\n<header class="bar"><a class="brand" href="/"><span class="mark">C</span>Corner Shop</a>${name ? `<span class="who">${esc(name)}</span>` : ""}</header>\n<main>${body}</main>`;

// ---- plumbing ----
const send = (res, status, kind, text) => res.writeHead(status, { "content-type": `${kind}; charset=utf-8` }).end(text);
const json = (res, value) => send(res, 200, "application/json", JSON.stringify(value));
const redirect = (res, to) => res.writeHead(303, { location: to, "content-length": "0" }).end();
const read = async (req) => {
  let raw = "";
  for await (const chunk of req.setEncoding("utf8")) raw += chunk;
  return raw;
};

// ---- the scenario address: all an app does to take part ----
function allowed(req) {
  const given = Buffer.from(req.headers.authorization ?? ""), wanted = Buffer.from(`Bearer ${TOKEN}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

function scenario(req, res, raw) {
  if (!TOKEN) return send(res, 404, "text/plain", "Not found");
  if (!allowed(req)) return send(res, 401, "text/plain", "Unauthorized");
  const method = req.method, body = JSON.parse(raw || "{}");
  if (method === "GET") return json(res, { ok: true });
  if (method === "DELETE") {
    WORLDS.delete(body.token);
    return json(res, {});
  }
  const tree = body.scenario; // the tree; the same thing arrives flat as body.keys
  const token = randomBytes(6).toString("hex");
  const account = { email: `${String(tree.shopper ?? "").toLowerCase()}.${token}@example.test`, password: randomBytes(9).toString("base64url") };
  WORLDS.set(token, { scenario: tree, account, signedIn: Boolean(tree.signedIn) });
  json(res, {
    token, // enough to remove it again
    vars: { "user.email": account.email, "user.password": account.password }, // for journeys to type
    made: { account }, // for a person to look at
    enter: { cookies: [{ name: "shop", value: token }] }, // how the browser gets in
  });
}

// ---- the shop ----
function world(req) {
  const cookies = Object.fromEntries((req.headers.cookie ?? "").split(";").filter((c) => c.includes("=")).map((c) => [c.slice(0, c.indexOf("=")).trim(), c.slice(c.indexOf("=") + 1).trim()]));
  return WORLDS.get(cookies.shop);
}

const SIGN_IN = page("Sign in", '<section class="card narrow"><h1>Sign in</h1><form method="post" action="/login"><label>Email <input name="email" type="email" autocomplete="username"></label><label>Password <input name="password" type="password" autocomplete="current-password"></label><button>Sign in</button></form></section>');

function get(req, res, path) {
  if (path === "/__scenario") return scenario(req, res, "");
  const w = world(req);
  if (!w) return send(res, 200, "text/html", page("Closed", '<section class="card narrow"><h1>The shop is closed</h1><p class="muted">No scenario has been set.</p></section>'));
  const s = w.scenario;
  if (path === "/login" || !w.signedIn)
    return send(res, 200, "text/html", SIGN_IN);
  if (path === "/checkout")
    return send(res, 200, "text/html", page("Checkout", `<section class="card narrow"><h1>Checkout</h1><form method="post" action="/checkout"><label>Country <input name="country" value="${esc(s.billing?.prefill?.country)}"></label><button>Place order</button></form></section>`, s.shopper));
  const banner = s.flags?.banner;
  const items = (s.items ?? []).map((i) => `<li><b>${esc(i.name)}</b> <small class="pill">${esc(i.aisle)}</small></li>`).join("");
  send(res, 200, "text/html", page("Shopping list", `${banner ? `<p role="status" class="banner">${esc(banner)}</p>` : ""}<section class="card"><h1>Shopping list</h1><p class="muted">Signed in as ${esc(s.shopper)}</p><ul class="items">${items}</ul><a class="button" href="/checkout">Check out</a></section>`, s.shopper));
}

function post(req, res, path, raw) {
  if (path === "/__scenario") return scenario(req, res, raw);
  const w = world(req);
  if (!w) return redirect(res, "/");
  const form = new URLSearchParams(raw);
  const s = w.scenario;
  if (path === "/login") {
    w.signedIn = form.get("email") === w.account.email && form.get("password") === w.account.password;
    return redirect(res, "/");
  }
  if (path === "/checkout") {
    if (!w.signedIn) return send(res, 200, "text/html", SIGN_IN);
    const n = (s.items ?? []).length;
    return send(res, 200, "text/html", page("Order placed", `<section class="card narrow done"><h1>Order placed</h1><p>Shipping to ${esc(form.get("country"))}</p><p class="muted">${n} item${n === 1 ? "" : "s"} for ${esc(s.shopper)}</p></section>`, s.shopper));
  }
  send(res, 404, "text/plain", "Not found");
}

const server = http.createServer(async (req, res) => {
  try {
    const path = req.url.split("?")[0];
    if (req.method === "GET") return get(req, res, path);
    const raw = await read(req);
    if (req.method === "POST") return post(req, res, path, raw);
    if (req.method === "DELETE" && path === "/__scenario") return scenario(req, res, raw);
    send(res, 404, "text/plain", "Not found");
  } catch (error) {
    send(res, 500, "text/plain", String(error?.message ?? error));
  }
});

// Local unless told otherwise; the container image sets HOST=0.0.0.0 so its published port reaches the app.
server.listen(Number(process.env.PORT || 4484), process.env.HOST || "127.0.0.1");
