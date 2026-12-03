// Starting data: what exists before a journey's first step (an account, a household, some food).
//
// A project plugs in how its data is made. A setup is a small set of functions, each optional:
//   ready()    is whatever makes the data reachable? Asked before a run, so a stopped backend is named as such.
//   seed()     makes the data. Returns what the next stage needs, and a token that is enough to remove it again.
//   enter()    puts the browser (or the simulator) into that state: signed in, storage filled.
//   release()  removes what seed made, given the token alone, so it also works after a crash.
// Or one function, prepare(), that does it all and returns its own cleanup.
//
// What the data IS lives apart from how it is made: a starting point is a named set of values, kept as a file in
// journeys/starts/ (or shipped with the setup as a preset). Journeys refer to it by name.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { ConfigError } from "./config.mjs";
import { defaultsOf, keysOf, merge, resolve } from "./scenario.mjs";
export { defaultsOf };

export const START_EXT = ".start.json";
const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
const expected = (message, hint) => Object.assign(new Error(message), { expected: true, ...(hint ? { hint } : {}) });
export const slugOf = (name) => String(name ?? "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "");

/** Starting points kept as files, one each, so they can be read, changed and reviewed like journeys. */
export function createStarts(config) {
  const dir = path.join(config.journeysPath, "starts");
  const file = (id) => {
    if (!ID.test(id)) throw expected("Use lowercase letters, numbers and dashes for a starting point's name.");
    return path.join(dir, id + START_EXT);
  };
  const read = (id) => {
    try {
      const raw = JSON.parse(readFileSync(file(id), "utf8"));
      if (!raw || typeof raw !== "object" || typeof raw.setup !== "string") return { id, problem: 'This file needs a "setup": the name of a setup in journey.config.mjs.' };
      return { id, name: String(raw.name ?? id), description: String(raw.description ?? ""), setup: raw.setup, values: raw.values && typeof raw.values === "object" ? raw.values : {} };
    } catch (error) {
      return { id, problem: error instanceof SyntaxError ? "This file is not valid JSON." : error.message };
    }
  };
  return {
    dir,
    list() {
      let names = [];
      try {
        names = readdirSync(dir).filter((n) => n.endsWith(START_EXT)).sort();
      } catch {}
      return names.map((n) => read(n.slice(0, -START_EXT.length)));
    },
    get: (id) => (ID.test(id ?? "") && existsSync(file(id)) ? read(id) : null),
    async write(id, { name, description, setup, values }) {
      if (!config.setups[setup]) throw expected(`There is no setup called "${setup}" in journey.config.mjs.`);
      await fs.mkdir(dir, { recursive: true });
      const target = file(id);
      await fs.writeFile(target + ".tmp", JSON.stringify({ name: String(name || id).slice(0, 80), ...(description ? { description: String(description).slice(0, 300) } : {}), setup, values: values ?? {} }, null, 2) + "\n");
      await fs.rename(target + ".tmp", target);
      return read(id);
    },
    remove: (id) => fs.rm(file(id), { force: true }),
    /** A name nothing else has: "market-day", then "market-day-2". */
    free(name, setup) {
      const taken = new Set([...this.list().map((s) => s.id), ...Object.keys(config.setups[setup]?.presets ?? {})]);
      const base = slugOf(name) || "start";
      let id = base;
      for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
      return id;
    },
  };
}

/** Every starting point of a setup: the ones kept as files, and the ones the setup ships with. A file wins a shared name. */
export function startsOf(config, use) {
  const files = createStarts(config).list().filter((s) => s.setup === use || s.problem);
  const shipped = Object.entries(config.setups[use]?.presets ?? {}).filter(([id]) => !files.some((f) => f.id === id)).map(([id, p]) => ({ id, name: p.label ?? id, description: p.description ?? "", setup: use, values: p.values ?? {}, shipped: true }));
  return [...files.filter((f) => !f.problem), ...shipped];
}

/**
 * A journey's starting data as written: the setup's defaults, then the starting point it names, then the journey's own
 * edits, each laid over the last key by key all the way down. Pointers ("{{country}}") are still pointers here.
 */
export function setupValues(config, ref, { strict = false } = {}) {
  if (!ref?.use) return null;
  const setup = config.setups[ref.use];
  if (!setup) throw new ConfigError(`This journey starts from "${ref.use}", which is not in journey.config.mjs.`);
  const named = ref.preset ? startsOf(config, ref.use).find((s) => s.id === ref.preset) : null;
  if (ref.preset && !named && strict) throw expected(`This journey starts from “${ref.preset}”, which no longer exists.`, "Choose another starting point for it, or create one with that name.");
  return merge(merge(defaultsOf(setup.fields), named?.values ?? {}), ref.values ?? {});
}

/**
 * The scenario a journey begins in: its values with every pointer followed (what the setup is given), the values as
 * written, which key points where, and what is wrong with it in words (a pointer that leads nowhere, a field's rule).
 * Pointers at what the setup only provides once the data exists (an account's email) are left for later.
 */
export function scenarioOf(config, ref, opts) {
  const raw = setupValues(config, ref, opts);
  if (!raw) return null;
  const setup = config.setups[ref.use];
  const followed = resolve(raw, { later: (name) => name in (setup.provides ?? {}) });
  return { raw, values: followed.values, links: followed.links, problems: [...followed.problems, ...problemsIn(setup.fields, followed.values)] };
}

/** What is wrong with a set of values, in words: the form's rules, checked again before any data is made. */
export function problemsIn(fields = [], values = {}, root = values, where = "") {
  const out = [];
  for (const f of fields) {
    const v = values?.[f.key], label = where + f.label;
    if (v === undefined || v === null || v === "") {
      if (f.type === "number" && v === null && !f.nullable && f.default !== null) out.push(`${label} needs a number.`);
      continue;
    }
    if (f.type === "text" && typeof v !== "string") out.push(`${label} must be text.`);
    if (f.type === "boolean" && typeof v !== "boolean") out.push(`${label} must be on or off.`);
    if (f.type === "number") {
      if (typeof v !== "number" || Number.isNaN(v)) out.push(`${label} must be a number.`);
      else if (f.min !== undefined && v < f.min) out.push(`${label} must be at least ${f.min}.`);
      else if (f.max !== undefined && v > f.max) out.push(`${label} must be at most ${f.max}.`);
    }
    if (f.type === "select") {
      const from = f.optionsFrom?.split(".");
      const allowed = from ? (Array.isArray(root?.[from[0]]) ? root[from[0]].map((r) => r?.[from[1]]) : []) : (f.options ?? []).map((o) => (typeof o === "string" ? o : o.value));
      if (allowed.length && !allowed.includes(v)) out.push(`${label} is “${v}”, which is not one of: ${allowed.join(", ")}.`);
    }
    if (f.type === "group") {
      if (typeof v !== "object" || Array.isArray(v)) out.push(`${label} must hold keys of its own.`);
      else out.push(...problemsIn(f.fields, v, root, `${label}: `));
    }
    if (f.type === "list") {
      if (!Array.isArray(v)) out.push(`${label} must be a list.`);
      else {
        if (f.max !== undefined && v.length > f.max) out.push(`${label} can hold at most ${f.max}.`);
        v.forEach((row, i) => out.push(...problemsIn(f.fields, row, root, `${label} ${i + 1}: `)));
      }
    }
  }
  return out;
}

/** Whether a setup can make data right now. Never throws: a setup that cannot say is taken to be ready. */
export async function readiness(config, use) {
  const setup = config.setups[use];
  if (!setup?.ready) return { ok: true };
  try {
    const r = await within(8000, Promise.resolve(setup.ready({ baseURL: config.baseURL })), "It did not answer within 8 s.");
    if (r === undefined || r === true) return { ok: true };
    if (typeof r === "string") return { ok: false, message: r };
    if (r === false) return { ok: false, message: `${setup.label ?? use} is not ready.` };
    return { ok: !!r.ok, ...(r.message ? { message: String(r.message) } : {}), ...(r.fix ? { fix: String(r.fix) } : {}) };
  } catch (error) {
    return { ok: false, message: String(error.message).split("\n")[0], ...(error.hint ? { fix: error.hint } : {}) };
  }
}

function within(ms, promise, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(expected(message)), ms)))]).finally(() => clearTimeout(timer));
}

// ---- data that was made and not yet removed ----
// One small file per piece of data, written the moment it exists. If the process dies before removing it (a crash,
// a closed laptop), the file is still there, and the next run removes the data with the token the file holds.
const openDir = (config) => path.join(config.dataPath, "starts-open");
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
let seq = 0;
async function noteOpen(config, use, token) {
  const name = `${Date.now().toString(36)}-${process.pid}-${++seq}.json`;
  await fs.mkdir(openDir(config), { recursive: true });
  await fs.writeFile(path.join(openDir(config), name), JSON.stringify({ setup: use, token: token ?? null, pid: process.pid, at: Date.now() }));
  return name;
}
const noteClosed = (config, name) => fs.rm(path.join(openDir(config), name), { force: true });

/** Data left behind by a process that is gone. */
export async function leftovers(config) {
  let names = [];
  try {
    names = (await fs.readdir(openDir(config))).filter((n) => n.endsWith(".json"));
  } catch {}
  const out = [];
  for (const name of names) {
    try {
      const entry = JSON.parse(await fs.readFile(path.join(openDir(config), name), "utf8"));
      if (entry.pid === process.pid || alive(entry.pid)) continue;
      out.push({ name, ...entry });
    } catch {}
  }
  return out;
}

/** Removes the data other runs left behind. Returns how many were removed and what could not be. */
export async function releaseLeftovers(config, log = () => {}) {
  let released = 0;
  const failed = [];
  for (const entry of await leftovers(config)) {
    const setup = config.setups[entry.setup];
    try {
      if (setup?.release) await within(setup.timeout ?? 30000, Promise.resolve(setup.release(entry.token, { log, baseURL: config.baseURL })), "Removing it took too long.");
      await noteClosed(config, entry.name);
      released++;
    } catch (error) {
      failed.push({ setup: entry.setup, at: entry.at, message: String(error.message).split("\n")[0] });
    }
  }
  return { released, failed };
}

const named = (setup, vars, into = {}) => {
  for (const [name, v] of Object.entries(vars ?? {})) into[name] = typeof v === "string" ? { value: v, label: setup.provides?.[name]?.label ?? name, secret: !!setup.provides?.[name]?.secret } : { label: setup.provides?.[name]?.label ?? name, secret: !!setup.provides?.[name]?.secret, ...v };
  return into;
};

/**
 * Makes a journey's starting data and puts the browser or simulator into it.
 * Returns the named values it provides and a cleanup that never throws and runs once.
 */
export async function begin(config, ref, { platform = "web", context, page, device, viewport, log = () => {}, only = null } = {}) {
  const vars = {};
  // How long each stage took, and whatever the setup chose to say about what it made (ids, accounts), for people to look at.
  const stages = [];
  let made = null;
  const stage = async (name, work) => {
    const t0 = Date.now();
    try {
      const out = await work();
      stages.push({ name, ms: Date.now() - t0, ok: true });
      return out;
    } catch (error) {
      stages.push({ name, ms: Date.now() - t0, ok: false });
      throw error;
    }
  };
  if (!ref?.use) return { vars, cleanup: async () => {}, stages, made, values: null };
  const setup = config.setups[ref.use];
  if (!setup) throw expected(`This journey starts from "${ref.use}", which is not in journey.config.mjs.`);
  const scenario = scenarioOf(config, ref, { strict: true });
  const values = scenario.values;
  if (scenario.problems.length) throw expected(`The starting data is not usable. ${scenario.problems.slice(0, 3).join(" ")}`, "Open the starting point and correct it.");
  // Every key of the scenario can be used in a step or a check, beside what the setup provides (which wins a shared name).
  const keys = () => {
    const given = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, v.value]));
    for (const k of keysOf(setup.fields, scenario.raw, values)) {
      if (k.key in vars || k.value === null || k.value === undefined) continue;
      // A pointer at something made only now (an account's email) is followed now.
      const value = String(k.value).replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (text, name) => given[name] ?? text);
      // Only free words stand for themselves on a page ("Maple house"); a count or a choice ("2", "owner") would be found everywhere.
      vars[k.key] = { value, label: k.label, secret: k.secret, scenario: true, words: k.kind === "text" && value.trim().length >= 4 };
    }
  };
  if (setup.ready)
    await stage("ready", async () => {
      const state = await readiness(config, ref.use);
      if (!state.ok) throw expected(state.message ?? `${setup.label ?? ref.use} is not ready.`, state.fix);
    });
  const base = { values, baseURL: config.baseURL, viewport: viewport?.id ?? viewport, platform, log };
  const limit = setup.timeout ?? 30000;
  let undo = null, done = false;
  const cleanup = async () => {
    if (done) return;
    done = true;
    const t0 = Date.now();
    try {
      await undo?.();
      if (undo) stages.push({ name: "release", ms: Date.now() - t0, ok: true });
    } catch (error) {
      stages.push({ name: "release", ms: Date.now() - t0, ok: false });
      log("Cleanup failed: " + String(error.message).split("\n")[0]);
    }
  };
  try {
    if (setup.seed || setup.enter) {
      let seeded = {};
      if (setup.seed) {
        const making = Promise.resolve().then(() => setup.seed(base));
        try {
          seeded = (await stage("seed", () => within(limit, making, `Making the starting data took longer than ${Math.round(limit / 1000)} s.`))) ?? {};
          made = seeded.made ?? null;
        } catch (error) {
          // Given up on, but it may still finish: what it made is removed when it does.
          if (setup.release) making.then((late) => setup.release(late?.token, { log, baseURL: config.baseURL }), () => {}).catch(() => {});
          throw error;
        }
        if (setup.release) {
          const note = await noteOpen(config, ref.use, seeded.token).catch(() => null);
          undo = async () => {
            await within(limit, Promise.resolve(setup.release(seeded.token, { log, baseURL: config.baseURL })), "Removing the starting data took too long.");
            if (note) await noteClosed(config, note);
          };
        }
        named(setup, seeded.vars, vars);
      }
      const enters = only === "seed" ? [] : [setup.enter].flat().filter(Boolean);
      if (enters.length)
        await stage("enter", async () => {
          for (const enter of enters) {
            const plain = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, v.value]));
            named(setup, (await enter({ ...base, data: seeded.data, vars: plain, context, page, device }))?.vars, vars);
          }
        });
    } else {
      const result = (await stage("prepare", () => setup.prepare({ ...base, context, page, device }))) ?? {};
      made = result.made ?? null;
      named(setup, result.vars, vars);
      if (result.cleanup) undo = () => result.cleanup();
    }
  } catch (error) {
    await cleanup();
    throw error;
  }
  keys();
  return { vars, cleanup, stages, made, values };
}

const SECRET_KEY = /pass(word)?|secret|token|api.?key|credential/i;
/**
 * What a setup says it made, safe to send to a screen: anything under a key that reads like a secret (or that the
 * setup lists in `secrets`) is replaced by a placeholder. The real value is only given out one at a time, on request.
 */
export function masked(setup, made) {
  const hide = (key) => (setup.secrets ? setup.secrets.includes(key) : SECRET_KEY.test(key));
  const walk = (v, key) => {
    if (v && typeof v === "object") return Array.isArray(v) ? v.map((x) => walk(x, key)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return key !== undefined && hide(String(key)) && v !== null && v !== undefined && v !== "" ? { $secret: true } : v;
  };
  return walk(made ?? null);
}
/** One value out of what was made, by its path: ["people", 0, "password"]. */
export const valueAt = (made, pathTo) => pathTo.reduce((v, k) => (v && typeof v === "object" ? v[k] : undefined), made);
