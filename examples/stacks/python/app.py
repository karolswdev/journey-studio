"""Corner Shop in Python, standard library only.

The part that matters is `scenario()`: the one address through which Journey Studio changes anything here. It exists
only when the app is started with a service token (JOURNEY_TOKEN), and every call must carry that token. Journey
Studio sends it a scenario (a tree of keys); the app makes that true and says how the browser gets in.
"""
import hmac
import html
import json
import os
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

WORLDS = {}  # token -> the scenario this visitor lives in, plus the account made for it
TOKEN = os.environ.get("JOURNEY_TOKEN", "")  # the service token; without one the scenario address does not exist


# One look for every page, the same in each stack of this folder.
CSS = """:root{--bg:#f6f4f1;--card:#fff;--ink:#1d1b19;--muted:#6f6a64;--line:#e6e1da;--brand:#1f7a5a;--brand-ink:#fff;--soft:#e8f3ee;color-scheme:light dark}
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
button:hover,.button:hover{filter:brightness(1.06)}.done h1::before{content:"✓";display:inline-grid;place-items:center;width:32px;height:32px;margin-right:10px;border-radius:50%;background:var(--soft);color:var(--brand);font-size:18px;vertical-align:-7px}"""


def page(title, body, name=""):
    """The shell of every page. `name` is the shopper, shown in the header on pages that are only seen signed in."""
    who = f'<span class="who">{html.escape(name)}</span>' if name else ""
    return (f'''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{title} · Corner Shop</title><style>{CSS}</style>\n'''
            f'''<header class="bar"><a class="brand" href="/"><span class="mark">C</span>Corner Shop</a>{who}</header>\n<main>{body}</main>''')


def shopper(tree):
    return str(tree.get("shopper") or "")  # a scenario without a shopper has an empty name


class Shop(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    # ---- the scenario address: all an app does to take part ----
    def scenario(self, method, raw=""):
        if not TOKEN:
            return self.send(404, "text/plain", "Not found")
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), f"Bearer {TOKEN}".encode()):
            return self.send(401, "text/plain", "Unauthorized")
        body = json.loads(raw or "{}")
        if method == "GET":
            return self.json({"ok": True})
        if method == "DELETE":
            WORLDS.pop(body.get("token"), None)
            return self.json({})
        tree = body["scenario"]
        token = secrets.token_hex(6)
        account = {"email": f'{shopper(tree).lower()}.{token}@example.test', "password": secrets.token_urlsafe(9)}
        WORLDS[token] = {"scenario": tree, "account": account, "signed_in": bool(tree.get("signedIn"))}
        self.json({
            "token": token,  # enough to remove it again
            "vars": {"user.email": account["email"], "user.password": account["password"]},  # for journeys to type
            "made": {"account": account},  # for a person to look at
            "enter": {"cookies": [{"name": "shop", "value": token}]},  # how the browser gets in
        })

    # ---- the shop ----
    def world(self):
        cookies = dict(c.strip().split("=", 1) for c in self.headers.get("Cookie", "").split(";") if "=" in c)
        return WORLDS.get(cookies.get("shop"))

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/__scenario":
            return self.scenario("GET")
        world = self.world()
        if world is None:
            return self.send(200, "text/html", page("Closed", '<section class="card narrow"><h1>The shop is closed</h1><p class="muted">No scenario has been set.</p></section>'))
        s = world["scenario"]
        if path == "/login" or not world["signed_in"]:
            return self.sign_in()
        if path == "/checkout":
            country = html.escape(str(s.get("billing", {}).get("prefill", {}).get("country", "")))
            return self.send(200, "text/html", page("Checkout", f'<section class="card narrow"><h1>Checkout</h1><form method="post" action="/checkout"><label>Country <input name="country" value="{country}"></label><button>Place order</button></form></section>', shopper(s)))
        banner = s.get("flags", {}).get("banner")
        items = "".join(f'<li><b>{html.escape(i["name"])}</b> <small class="pill">{html.escape(i.get("aisle", ""))}</small></li>' for i in s.get("items", []))
        self.send(200, "text/html", page("Shopping list", (f'<p role="status" class="banner">{html.escape(banner)}</p>' if banner else "") + f'<section class="card"><h1>Shopping list</h1><p class="muted">Signed in as {html.escape(shopper(s))}</p><ul class="items">{items}</ul><a class="button" href="/checkout">Check out</a></section>', shopper(s)))

    def sign_in(self):
        self.send(200, "text/html", page("Sign in", '<section class="card narrow"><h1>Sign in</h1><form method="post" action="/login"><label>Email <input name="email" type="email" autocomplete="username"></label><label>Password <input name="password" type="password" autocomplete="current-password"></label><button>Sign in</button></form></section>'))

    def do_POST(self):
        path = self.path.split("?")[0]
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        if path == "/__scenario":
            return self.scenario("POST", raw)
        world = self.world()
        form = {k: v[0] for k, v in parse_qs(raw).items()}
        if world is None:
            return self.redirect("/")
        s = world["scenario"]
        if path == "/login":
            world["signed_in"] = form.get("email") == world["account"]["email"] and form.get("password") == world["account"]["password"]
            return self.redirect("/")
        if path == "/checkout":
            if not world["signed_in"]:
                return self.sign_in()
            n = len(s.get("items", []))
            return self.send(200, "text/html", page("Order placed", f'<section class="card narrow done"><h1>Order placed</h1><p>Shipping to {html.escape(form.get("country", ""))}</p><p class="muted">{n} item{"" if n == 1 else "s"} for {html.escape(shopper(s))}</p></section>', shopper(s)))
        self.send(404, "text/plain", "Not found")

    def do_DELETE(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        if self.path.split("?")[0] == "/__scenario":
            return self.scenario("DELETE", raw)
        self.send(404, "text/plain", "Not found")

    # ---- plumbing ----
    def send(self, status, kind, text):
        data = text.encode()
        self.send_response(status)
        self.send_header("Content-Type", f"{kind}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def json(self, value):
        self.send(200, "application/json", json.dumps(value))

    def redirect(self, to):
        self.send_response(303)
        self.send_header("Location", to)
        self.send_header("Content-Length", "0")
        self.end_headers()


if __name__ == "__main__":
    # Local unless told otherwise; the container image sets HOST=0.0.0.0 so its published port reaches the app.
    host, port = os.environ.get("HOST") or "127.0.0.1", int(os.environ.get("PORT") or "4481")
    ThreadingHTTPServer((host, port), Shop).serve_forever()
