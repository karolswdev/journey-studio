// Corner Shop in Go, standard library only.
//
// The part that matters is scenario(): the one address through which Journey Studio changes anything here. It exists
// only when the app is started with a service token (JOURNEY_TOKEN), and every call must carry that token. Journey
// Studio sends it a scenario (a tree of keys); the app makes that true and says how the browser gets in.
package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
)

// world is the scenario one visitor lives in, plus the account made for it.
type world struct {
	scenario map[string]any
	email    string
	password string
	signedIn bool
}

var (
	mu     sync.Mutex
	worlds = map[string]*world{}        // token -> world
	token  = os.Getenv("JOURNEY_TOKEN") // the service token; without one the scenario address does not exist
)

// ---- the scenario address: all an app does to take part ----

func scenario(w http.ResponseWriter, r *http.Request) {
	if token == "" {
		send(w, http.StatusNotFound, "text/plain", "Not found")
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
		send(w, http.StatusUnauthorized, "text/plain", "Unauthorized")
		return
	}
	var body struct {
		Scenario map[string]any `json:"scenario"` // the tree; the same thing arrives flat under "keys"
		Token    string         `json:"token"`
	}
	if r.Method != http.MethodGet {
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil && err.Error() != "EOF" {
			send(w, http.StatusBadRequest, "text/plain", "Bad JSON")
			return
		}
	}
	switch r.Method {
	case http.MethodGet:
		sendJSON(w, map[string]any{"ok": true})
	case http.MethodDelete:
		mu.Lock()
		delete(worlds, body.Token)
		mu.Unlock()
		sendJSON(w, map[string]any{})
	case http.MethodPost:
		tree := body.Scenario
		made := random(6, hex.EncodeToString)
		email := fmt.Sprintf("%s.%s@example.test", strings.ToLower(text(tree["shopper"])), made)
		password := random(9, base64.RawURLEncoding.EncodeToString)
		mu.Lock()
		worlds[made] = &world{scenario: tree, email: email, password: password, signedIn: truthy(tree["signedIn"])}
		mu.Unlock()
		account := map[string]any{"email": email, "password": password}
		sendJSON(w, map[string]any{
			"token": made,                                                                            // enough to remove it again
			"vars":  map[string]any{"user.email": email, "user.password": password},                  // for journeys to type
			"made":  map[string]any{"account": account},                                              // for a person to look at
			"enter": map[string]any{"cookies": []map[string]string{{"name": "shop", "value": made}}}, // how the browser gets in
		})
	default:
		send(w, http.StatusNotFound, "text/plain", "Not found")
	}
}

// ---- the shop ----

var signIn = page("Sign in", `<section class="card narrow"><h1>Sign in</h1><form method="post" action="/login"><label>Email <input name="email" type="email" autocomplete="username"></label><label>Password <input name="password" type="password" autocomplete="current-password"></label><button>Sign in</button></form></section>`, "")

func shop(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/__scenario" {
		scenario(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		send(w, http.StatusNotFound, "text/plain", "Not found")
		return
	}
	mu.Lock()
	defer mu.Unlock()
	var here *world
	if cookie, err := r.Cookie("shop"); err == nil {
		here = worlds[cookie.Value]
	}

	if r.Method == http.MethodPost {
		if here == nil {
			redirect(w, "/")
			return
		}
		r.ParseForm()
		switch r.URL.Path {
		case "/login":
			here.signedIn = r.PostForm.Get("email") == here.email && r.PostForm.Get("password") == here.password
			redirect(w, "/")
		case "/checkout":
			if !here.signedIn {
				send(w, 200, "text/html", signIn)
				return
			}
			n := len(list(here.scenario["items"]))
			plural := "s"
			if n == 1 {
				plural = ""
			}
			name := text(here.scenario["shopper"])
			send(w, 200, "text/html", page("Order placed", fmt.Sprintf(`<section class="card narrow done"><h1>Order placed</h1><p>Shipping to %s</p><p class="muted">%d item%s for %s</p></section>`,
				html.EscapeString(r.PostForm.Get("country")), n, plural, html.EscapeString(name)), name))
		default:
			send(w, http.StatusNotFound, "text/plain", "Not found")
		}
		return
	}

	if here == nil {
		send(w, 200, "text/html", page("Closed", `<section class="card narrow"><h1>The shop is closed</h1><p class="muted">No scenario has been set.</p></section>`, ""))
		return
	}
	s := here.scenario
	if r.URL.Path == "/login" || !here.signedIn {
		send(w, 200, "text/html", signIn)
		return
	}
	if r.URL.Path == "/checkout" {
		country := html.EscapeString(text(at(s, "billing", "prefill", "country")))
		send(w, 200, "text/html", page("Checkout", `<section class="card narrow"><h1>Checkout</h1><form method="post" action="/checkout"><label>Country <input name="country" value="`+country+`"></label><button>Place order</button></form></section>`, text(s["shopper"])))
		return
	}
	var body strings.Builder
	if banner := at(s, "flags", "banner"); truthy(banner) {
		body.WriteString(`<p role="status" class="banner">` + html.EscapeString(text(banner)) + `</p>`)
	}
	body.WriteString(`<section class="card"><h1>Shopping list</h1><p class="muted">Signed in as ` + html.EscapeString(text(s["shopper"])) + `</p><ul class="items">`)
	for _, item := range list(s["items"]) {
		body.WriteString(`<li><b>` + html.EscapeString(text(at(item, "name"))) + `</b> <small class="pill">` + html.EscapeString(text(at(item, "aisle"))) + `</small></li>`)
	}
	body.WriteString(`</ul><a class="button" href="/checkout">Check out</a></section>`)
	send(w, 200, "text/html", page("Shopping list", body.String(), text(s["shopper"])))
}

// ---- reading the tree ----

// at walks the tree by keys; nil when any step is missing.
func at(tree any, keys ...string) any {
	for _, key := range keys {
		m, ok := tree.(map[string]any)
		if !ok {
			return nil
		}
		tree = m[key]
	}
	return tree
}

func list(v any) []any {
	l, _ := v.([]any)
	return l
}

func text(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}

func truthy(v any) bool {
	switch x := v.(type) {
	case bool:
		return x
	case string:
		return x != ""
	case float64:
		return x != 0
	}
	return false
}

// ---- plumbing ----

// One look for every page, the same in each stack of this folder.
const css = `:root{--bg:#f6f4f1;--card:#fff;--ink:#1d1b19;--muted:#6f6a64;--line:#e6e1da;--brand:#1f7a5a;--brand-ink:#fff;--soft:#e8f3ee;color-scheme:light dark}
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
button:hover,.button:hover{filter:brightness(1.06)}.done h1::before{content:"✓";display:inline-grid;place-items:center;width:32px;height:32px;margin-right:10px;border-radius:50%;background:var(--soft);color:var(--brand);font-size:18px;vertical-align:-7px}`

// page is the shell of every page. name is the shopper, shown in the header on pages that are only seen signed in.
func page(title, body, name string) string {
	who := ""
	if name != "" {
		who = `<span class="who">` + html.EscapeString(name) + `</span>`
	}
	return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>` + title + ` · Corner Shop</title><style>` + css + "</style>\n" +
		`<header class="bar"><a class="brand" href="/"><span class="mark">C</span>Corner Shop</a>` + who + "</header>\n<main>" + body + "</main>"
}

func send(w http.ResponseWriter, status int, kind, body string) {
	w.Header().Set("Content-Type", kind+"; charset=utf-8")
	w.WriteHeader(status)
	w.Write([]byte(body))
}

func sendJSON(w http.ResponseWriter, value any) {
	data, _ := json.Marshal(value)
	send(w, 200, "application/json", string(data))
}

func redirect(w http.ResponseWriter, to string) {
	w.Header().Set("Location", to)
	w.WriteHeader(http.StatusSeeOther)
}

func random(n int, encode func([]byte) string) string {
	b := make([]byte, n)
	rand.Read(b)
	return encode(b)
}

func main() {
	// Local unless told otherwise; the container image sets HOST=0.0.0.0 so its published port reaches the app.
	host, port := os.Getenv("HOST"), os.Getenv("PORT")
	if host == "" {
		host = "127.0.0.1"
	}
	if port == "" {
		port = "4482"
	}
	log.Fatal(http.ListenAndServe(net.JoinHostPort(host, port), http.HandlerFunc(shop)))
}
