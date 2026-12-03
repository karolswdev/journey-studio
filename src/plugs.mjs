// Ready-made parts of a setup, for the common ways a project makes its test data. Spread them into a setup:
//
//   setups: {
//     shop: {
//       label: "Shopper",
//       fields: [...],
//       ...fromHttp({ seed: "http://localhost:3001/test/seed", release: "http://localhost:3001/test/release" }),
//       enter: signIn({ path: "/login", fill: { Email: "{{user.email}}", Password: "{{user.password}}" }, submit: "Sign in" }),
//     },
//   }
//
// Both seeding parts speak the same small contract. The project's side is given { values } and answers with JSON:
//   { vars?: { "user.email": "…" }, data?: anything the enter stage needs, token?: what is needed to remove it,
//     made?: what is worth a person's look (ids, each account's email and password) }
// To remove the data it is given { token }.
import { spawn } from "node:child_process";
import { leaves } from "./scenario.mjs";

const fail = (message, hint) => Object.assign(new Error(message), { expected: true, ...(hint ? { hint } : {}) });
const pick = (out) => ({ vars: out?.vars ?? {}, data: out?.data ?? out, token: out?.token ?? out?.data ?? out, ...(out?.made !== undefined ? { made: out.made } : {}) });

/**
 * Test data made by an HTTP endpoint of the project's own (a test-only route on its backend).
 * `seed` and `release` are addresses, called with POST. `ready` is an address that answers when the backend is up.
 */
export function fromHttp({ seed, release, ready, headers = {}, start }) {
  const call = async (url, body) => {
    let response;
    try {
      response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
    } catch {
      throw fail(`Nothing answers at ${url}.`, start ? `Start it with: ${start}` : "Start the backend that makes the test data.");
    }
    const text = await response.text();
    if (!response.ok) throw fail(`${url} answered ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}.`);
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw fail(`${url} did not answer with JSON.`);
    }
  };
  return {
    ...(ready || seed
      ? {
          async ready() {
            const url = ready ?? new URL(seed).origin;
            try {
              const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
              // Any answer means something is listening; only an explicit health address has to say it is well.
              return ready && !r.ok ? { ok: false, message: `${url} answered ${r.status}.` } : true;
            } catch {
              return { ok: false, message: `Nothing answers at ${url}.`, ...(start ? { fix: `Start it with: ${start}` } : {}) };
            }
          },
        }
      : {}),
    seed: async ({ values }) => pick(await call(seed, { values })),
    ...(release ? { release: async (token) => void (await call(release, { token })) } : {}),
  };
}

/**
 * Test data made by a command of the project's own (a seed script, a database task).
 * The command reads JSON on standard input ({ values }, or { token } to remove) and prints JSON as its last line.
 */
export function fromCommand({ seed, release, ready, cwd, env = {} }) {
  const run = (command, input) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, { shell: true, cwd, env: { ...process.env, ...env, JOURNEY_INPUT: JSON.stringify(input ?? {}) }, stdio: ["pipe", "pipe", "pipe"] });
      let out = "", err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", (e) => reject(fail(`Could not run “${command}”: ${e.message}`)));
      child.on("close", (code) => (code === 0 ? resolve(out) : reject(fail(`“${command}” failed (exit ${code}). ${(err || out).trim().split("\n").slice(-3).join(" ").slice(0, 300)}`))));
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(input ?? {}));
    });
  const json = (command, out) => {
    const last = out.trim().split("\n").filter(Boolean).pop() ?? "";
    try {
      return last ? JSON.parse(last) : {};
    } catch {
      throw fail(`“${command}” must print JSON as its last line. It printed: ${last.slice(0, 120)}`);
    }
  };
  return {
    ...(ready ? { ready: () => run(ready).then(() => true, (e) => ({ ok: false, message: e.message })) } : {}),
    seed: async ({ values }) => pick(json(seed, await run(seed, { values }))),
    ...(release ? { release: async (token) => void (await run(release, { token })) } : {}),
  };
}

/**
 * Test data made by the app itself, in whatever it is written in, through one address and one service token. This is
 * the only way the Studio changes anything in an app: it never touches a database or runs a project's seeding code.
 * The whole contract (docs/APP-CONTRACT.md has it in full, with apps in several stacks):
 *
 *   GET     is it ready?                        → 200
 *   POST    { scenario, keys }  make this true  → { token?, vars?, made?, enter?: { cookies?, local?, session? } }
 *   DELETE  { token }           remove it again → 200
 *
 * Every call carries `Authorization: Bearer <service token>`. The app decides what that token may do; an app with no
 * token configured must not have the address at all (404), so it cannot exist in production by accident. Behind the
 * address the app calls whatever of its own it needs: accounts, sessions, notifications, invitations.
 *
 * `scenario` is the tree with every pointer followed; `keys` is the same thing flat ("billing.prefill.country": "PL"),
 * for stacks where a flat map is the natural shape. What the app answers under `enter` is put into the browser before
 * its first page: a session cookie, a stored token. No code of the project's runs on the Studio's side.
 */
export function fromApp({ path = "/__scenario", token, start } = {}) {
  // Read when a call is made, so a token set after the config was loaded (a test, a CI secret) still counts.
  const service = () => (typeof token === "function" ? token() : token) ?? process.env.JOURNEY_TOKEN;
  const head = () => {
    const t = service();
    if (!t) throw fail("No service token for the app's scenario address.", "Set JOURNEY_TOKEN, or pass fromApp({ token }). The app must be started with the same token.");
    return { "content-type": "application/json", authorization: `Bearer ${t}` };
  };
  const call = async (baseURL, method, body) => {
    const url = new URL(path, baseURL).href;
    let response;
    try {
      response = await fetch(url, { method, headers: head(), ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25000) });
    } catch (error) {
      if (error.expected) throw error;
      throw fail(`Nothing answers at ${url}.`, start ? `Start it with: ${start}` : "Start the app with its service token set.");
    }
    const text = await response.text();
    if (response.status === 404) throw fail(`The app has no scenario address at ${url}.`, "It exists only when the app is started with a service token. See docs/APP-CONTRACT.md in journey-studio.");
    if (response.status === 401 || response.status === 403) throw fail(`The app at ${url} refused the service token.`, "The Studio and the app must be given the same JOURNEY_TOKEN.");
    if (!response.ok) throw fail(`${url} answered ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}.`);
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw fail(`${url} did not answer with JSON.`);
    }
  };
  const into = browserStorage({ local: (d) => d?.enter?.local, session: (d) => d?.enter?.session, cookies: (d) => d?.enter?.cookies });
  return {
    ready: ({ baseURL }) => call(baseURL, "GET").then(() => true, (e) => ({ ok: false, message: e.message, ...(e.hint ? { fix: e.hint } : {}) })),
    async seed({ values, baseURL }) {
      const out = await call(baseURL, "POST", { scenario: values, keys: Object.fromEntries(leaves(values)) });
      // `data` is the app's own word to a client that is not entered through browser storage (a phone app's launch).
      return { vars: out.vars ?? {}, data: { enter: out.enter ?? null, app: out.data ?? null }, token: out.token ?? null, ...(out.made !== undefined ? { made: out.made } : {}) };
    },
    enter: (stage) => into(stage),
    release: async (token, { baseURL }) => void (await call(baseURL, "DELETE", { token })),
  };
}

const filled = (text, vars) => String(text).replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, name) => {
  if (!(name in vars)) throw fail(`Signing in needs {{${name}}}, which the starting data does not provide.`);
  return vars[name];
});

/**
 * Enters by signing in the way a person does: opens the sign-in page, fills its fields by their labels, presses the button.
 * `when` decides from the values whether to sign in at all (a journey about the sign-in form starts signed out).
 */
export function signIn({ path = "/login", fill, submit = "Sign in", until, when = () => true }) {
  return async ({ page, baseURL, vars, values, platform }) => {
    if (platform !== "web" || !when(values)) return;
    await page.goto(baseURL + path, { waitUntil: "domcontentloaded" });
    for (const [label, value] of Object.entries(fill ?? {})) await page.getByLabel(label, { exact: true }).or(page.getByPlaceholder(label, { exact: true })).first().fill(filled(value, vars));
    await page.getByRole("button", { name: submit, exact: true }).click();
    if (until) await page.waitForURL((u) => (typeof until === "string" ? new URL(u).pathname === until : until(new URL(u))));
    else await page.waitForURL((u) => new URL(u).pathname !== path);
  };
}

/**
 * Enters by filling the browser's storage before the app's own code runs: a session token, a finished-onboarding flag.
 * Each of `local`, `session` and `cookies` is given what seed returned and answers with what to store.
 */
export function browserStorage({ local, session, cookies, when = () => true }) {
  return async ({ context, baseURL, data, vars, values, platform }) => {
    if (platform !== "web" || !when(values)) return;
    const origin = new URL(baseURL).origin;
    const entries = { local: (await local?.(data, vars, values)) ?? {}, session: (await session?.(data, vars, values)) ?? {} };
    if (Object.keys(entries.local).length || Object.keys(entries.session).length)
      await context.addInitScript(
        ({ origin, entries }) => {
          // Once per browser session, so what the journey itself changes is not written over on the next page.
          if (location.origin !== origin || sessionStorage.getItem("journey-studio:entered")) return;
          sessionStorage.setItem("journey-studio:entered", "1");
          const text = (v) => (typeof v === "string" ? v : JSON.stringify(v));
          for (const [k, v] of Object.entries(entries.local)) localStorage.setItem(k, text(v));
          for (const [k, v] of Object.entries(entries.session)) sessionStorage.setItem(k, text(v));
        },
        { origin, entries },
      );
    const jar = (await cookies?.(data, vars, values)) ?? [];
    if (jar.length) await context.addCookies(jar.map((c) => ({ url: origin, ...c })));
  };
}
