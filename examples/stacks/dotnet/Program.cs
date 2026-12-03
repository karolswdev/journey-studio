// Corner Shop as an ASP.NET Core minimal API, no packages beyond the framework.
//
// The part that matters is the "/__scenario" block: the one address through which Journey Studio changes anything
// here. It exists only when the app is started with a service token (JOURNEY_TOKEN), and every call must carry that
// token. Journey Studio sends it a scenario; the app makes that true and says how the browser gets in.
//
// The scenario arrives in two shapes: a tree under "scenario" and the same thing flat under "keys". This app reads the
// flat one, keys["billing.prefill.country"], keys["items.0.name"], because a string-keyed dictionary is the natural
// shape here. The other stacks in this folder read the tree.
using System.Collections.Concurrent;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

// One look for every page, the same in each stack of this folder.
const string Css = """
:root{--bg:#f6f4f1;--card:#fff;--ink:#1d1b19;--muted:#6f6a64;--line:#e6e1da;--brand:#1f7a5a;--brand-ink:#fff;--soft:#e8f3ee;color-scheme:light dark}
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
button:hover,.button:hover{filter:brightness(1.06)}.done h1::before{content:"✓";display:inline-grid;place-items:center;width:32px;height:32px;margin-right:10px;border-radius:50%;background:var(--soft);color:var(--brand);font-size:18px;vertical-align:-7px}
""";

var worlds = new ConcurrentDictionary<string, World>(); // token -> world
var serviceToken = Environment.GetEnvironmentVariable("JOURNEY_TOKEN") ?? ""; // without one the scenario address does not exist

var builder = WebApplication.CreateBuilder(args);
// Local unless told otherwise; the container image sets HOST=0.0.0.0 so its published port reaches the app.
// An address given on the command line (--urls) wins over HOST and PORT.
string Env(string name, string otherwise) => Environment.GetEnvironmentVariable(name) is { Length: > 0 } value ? value : otherwise;
if (string.IsNullOrEmpty(builder.Configuration["urls"])) builder.WebHost.UseUrls($"http://{Env("HOST", "127.0.0.1")}:{Env("PORT", "4483")}");
builder.Logging.SetMinimumLevel(LogLevel.Warning);
var app = builder.Build();

// The shell of every page. `name` is the shopper, shown in the header on pages that are only seen signed in.
IResult Html(string title, string body, string name = "") =>
    Results.Content(
        $"<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{title} · Corner Shop</title><style>{Css}</style>\n"
        + $"<header class=\"bar\"><a class=\"brand\" href=\"/\"><span class=\"mark\">C</span>Corner Shop</a>{(name != "" ? $"<span class=\"who\">{E(name)}</span>" : "")}</header>\n<main>{body}</main>",
        "text/html; charset=utf-8");
IResult NotFound() => Results.Text("Not found", "text/plain; charset=utf-8", statusCode: 404);
IResult SeeOther(HttpContext http, string to)
{
    http.Response.Headers.Location = to;
    return Results.StatusCode(303);
}
string E(string? text) => WebUtility.HtmlEncode(text ?? "");
IResult SignIn() => Html("Sign in", "<section class=\"card narrow\"><h1>Sign in</h1><form method=\"post\" action=\"/login\"><label>Email <input name=\"email\" type=\"email\" autocomplete=\"username\"></label><label>Password <input name=\"password\" type=\"password\" autocomplete=\"current-password\"></label><button>Sign in</button></form></section>");
// Null when the call carries the service token; otherwise the answer to give instead.
IResult? Refused(HttpContext http) =>
    CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(http.Request.Headers.Authorization.ToString()), Encoding.UTF8.GetBytes($"Bearer {serviceToken}"))
        ? null
        : Results.Text("Unauthorized", "text/plain; charset=utf-8", statusCode: 401);
World? Here(HttpContext http) =>
    http.Request.Cookies.TryGetValue("shop", out var token) && worlds.TryGetValue(token ?? "", out var world) ? world : null;

// ---- the scenario address: all an app does to take part ----
if (serviceToken != "")
{
    app.MapGet("/__scenario", (HttpContext http) => Refused(http) ?? Results.Json(new { ok = true }));

    app.MapPost("/__scenario", async (HttpContext http) =>
    {
        if (Refused(http) is { } refused) return refused;
        var body = await http.Request.ReadFromJsonAsync<JsonElement>();
        var keys = body.GetProperty("keys").Deserialize<Dictionary<string, JsonElement>>()!;
        var world = new World(keys);
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
        world.Email = $"{world.Text("shopper").ToLowerInvariant()}.{token}@example.test";
        world.Password = Convert.ToBase64String(RandomNumberGenerator.GetBytes(9)).Replace('+', '-').Replace('/', '_');
        world.SignedIn = keys.TryGetValue("signedIn", out var signedIn) && signedIn.ValueKind == JsonValueKind.True;
        worlds[token] = world;
        return Results.Json(new
        {
            token, // enough to remove it again
            vars = new Dictionary<string, string> { ["user.email"] = world.Email, ["user.password"] = world.Password }, // for journeys to type
            made = new { account = new { email = world.Email, password = world.Password } }, // for a person to look at
            enter = new { cookies = new[] { new { name = "shop", value = token } } }, // how the browser gets in
        });
    });

    app.MapDelete("/__scenario", async (HttpContext http) =>
    {
        if (Refused(http) is { } refused) return refused;
        var body = await http.Request.ReadFromJsonAsync<JsonElement>();
        if (body.ValueKind == JsonValueKind.Object && body.TryGetProperty("token", out var token) && token.ValueKind == JsonValueKind.String)
            worlds.TryRemove(token.GetString()!, out _);
        return Results.Json(new { });
    });
}
else
{
    app.Map("/__scenario", NotFound);
}

// ---- the shop ----
app.MapGet("/{**path}", (HttpContext http) =>
{
    var path = http.Request.Path.Value;
    var world = Here(http);
    if (world is null) return Html("Closed", "<section class=\"card narrow\"><h1>The shop is closed</h1><p class=\"muted\">No scenario has been set.</p></section>");
    if (path == "/login" || !world.SignedIn)
        return SignIn();
    if (path == "/checkout")
        return Html("Checkout", $"<section class=\"card narrow\"><h1>Checkout</h1><form method=\"post\" action=\"/checkout\"><label>Country <input name=\"country\" value=\"{E(world.Text("billing.prefill.country"))}\"></label><button>Place order</button></form></section>", world.Text("shopper"));
    var banner = world.Text("flags.banner");
    var items = string.Concat(Enumerable.Range(0, world.Items).Select(i => $"<li><b>{E(world.Text($"items.{i}.name"))}</b> <small class=\"pill\">{E(world.Text($"items.{i}.aisle"))}</small></li>"));
    return Html("Shopping list", (banner != "" ? $"<p role=\"status\" class=\"banner\">{E(banner)}</p>" : "") + $"<section class=\"card\"><h1>Shopping list</h1><p class=\"muted\">Signed in as {E(world.Text("shopper"))}</p><ul class=\"items\">{items}</ul><a class=\"button\" href=\"/checkout\">Check out</a></section>", world.Text("shopper"));
});

app.MapPost("/{**path}", async (HttpContext http) =>
{
    var path = http.Request.Path.Value;
    var world = Here(http);
    if (world is null) return SeeOther(http, "/");
    var form = http.Request.HasFormContentType ? await http.Request.ReadFormAsync() : FormCollection.Empty;
    if (path == "/login")
    {
        world.SignedIn = form["email"].ToString() == world.Email && form["password"].ToString() == world.Password;
        return SeeOther(http, "/");
    }
    if (path == "/checkout")
    {
        if (!world.SignedIn) return SignIn();
        var n = world.Items;
        return Html("Order placed", $"<section class=\"card narrow done\"><h1>Order placed</h1><p>Shipping to {E(form["country"].ToString())}</p><p class=\"muted\">{n} item{(n == 1 ? "" : "s")} for {E(world.Text("shopper"))}</p></section>", world.Text("shopper"));
    }
    return NotFound();
});

app.Run();

/// <summary>The scenario one visitor lives in, as flat keys, plus the account made for it.</summary>
class World(Dictionary<string, JsonElement> keys)
{
    public string Email = "";
    public string Password = "";
    public volatile bool SignedIn;

    /// <summary>The value at a key as text; empty when the scenario does not have the key.</summary>
    public string Text(string key) =>
        !keys.TryGetValue(key, out var value) || value.ValueKind == JsonValueKind.Null ? ""
        : value.ValueKind == JsonValueKind.String ? value.GetString()!
        : value.ToString();

    /// <summary>How many things are on the list: items.0.name, items.1.name, … until one is missing.</summary>
    public int Items
    {
        get
        {
            var n = 0;
            while (keys.ContainsKey($"items.{n}.name")) n++;
            return n;
        }
    }
}
