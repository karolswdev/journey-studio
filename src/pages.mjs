// Page definitions: the app's pages and what is on them, declared once and named.
// A definition is a file next to the journeys (pages/<id>.page.json). A journey may point at "login.email"
// instead of repeating how to find the email field; when the app changes, one definition is fixed, not every journey.
// Definitions are proposed from what runs already observe, so nobody has to write them by hand.
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { toLocator } from "./locators.mjs";
import { JourneyError, locatorName, normalizeLocator } from "./schema.mjs";

export const PAGE_EXT = ".page.json";
const ID = /^[a-z0-9][a-z0-9-]*$/;
const ELEMENT = /^[A-Za-z][A-Za-z0-9]*$/;
export const REF = /^([a-z0-9][a-z0-9-]*)\.([A-Za-z][A-Za-z0-9]*)$/;

const clean = (p) => (p.length > 1 ? p.replace(/\/+$/, "") : p) || "/";
/** The address as it would be typed after the host: path and query. */
const addressOf = (url) => {
  try {
    const u = new URL(url, "http://x");
    return clean(u.pathname) + u.search;
  } catch {
    return null;
  }
};
export const pathOf = (url) => {
  try {
    return clean(new URL(url, "http://x").pathname);
  } catch {
    return null;
  }
};

/** "/items/:id" matches "/items/42". "*" at the end matches the rest. */
export function matchRoute(route, address) {
  const expected = new URL(route, "http://studio");
  const actual = new URL(address, "http://studio");
  // Named views can share a pathname. Ignore unrelated parameters added by navigation.
  for (const [key, value] of expected.searchParams) {
    if (!actual.searchParams.getAll(key).includes(value)) return false;
  }
  const a = clean(expected.pathname).split("/"), b = clean(actual.pathname).split("/");
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "*") return true;
    if (i >= b.length) return false;
    if (!a[i].startsWith(":") && a[i] !== b[i]) return false;
  }
  return a.length === b.length;
}

/** Parts of the app the project has said are not to be looked at or declared: an internal tool, an admin area. */
export const excluded = (config, pathname) => !!pathname && (config.pages?.exclude ?? []).some((r) => matchRoute(r, pathname));

export const pageIdFor = (route) => clean(route).split("/").filter((s) => s && !s.startsWith(":") && s !== "*").join("-").toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "home";
const titleFor = (route) => {
  const last = clean(route).split("/").filter((s) => s && !s.startsWith(":")).pop();
  return last ? last.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "Home";
};
/** "Sign In" -> "signIn". A name that starts with a digit or has no letters is prefixed with what the thing is ("button3"). */
export function elementIdFor(name, taken = new Set(), kind = null) {
  const words = String(name).normalize("NFKD").replace(/['’]/g, "").replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean).slice(0, 5);
  let id = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join("");
  if (!/^[A-Za-z]/.test(id)) id = (String(kind ?? "").replace(/[^A-Za-z]/g, "").toLowerCase() || "item") + id;
  id = id.slice(0, 40);
  let out = id;
  for (let n = 2; taken.has(out); n++) out = id + n;
  return out;
}

/** "1", "+" or "x" says nothing about what a control is for. */
export const poorName = (name) => !/\p{L}{2}/u.test(String(name ?? ""));

/** Worth a name: it is called something and can be found by what a person sees, not by where it sits in the markup. */
export const usable = (a) => !!a.name && !!a.locators?.[0] && a.locators[0].css === undefined;

/** Equal whatever order the keys were written in. */
const stable = (v) => (v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => k + ":" + stable(v[k])).join(",")}}` : JSON.stringify(v));
const bare = (l) => {
  try {
    return normalizeLocator({ ...l, ref: undefined });
  } catch {
    return null;
  }
};
export const sameLocator = (a, b) => !!a && !!b && stable(bare(a)) === stable(bare(b));

const short = (v, n) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);
/** What can sit on top of a page. A sheet or popover is a dialog here; a floating list of choices is a menu. */
const KINDS = ["dialog", "menu"];
export const kindOf = (role) => (role === "menu" || role === "listbox" ? "menu" : "dialog");
/**
 * A title as a picture's map keeps it has {{name}} where one of the starting data's values stood ("Quick
 * {{items.0.name}} skillet"). That part is what the title is about, so it is the star of a definition's name.
 */
export const starred = (name) => String(name ?? "").replace(/\{\{\s*[\w.-]+\s*\}\}/g, "*").replace(/\*(\s*\*)+/g, "*");
/** Two things on top are the same when they are called the same. One with no name is only "something open". */
const layerKey = (l) => (l ? (l.name ? l.name.trim().toLowerCase() : "?") : "");
/**
 * Whether what is on top is called what a definition says. A title that carries what it is about ("Cook: Tomato
 * pasta · 2 srv") is written with a star where that part goes ("Cook: *"), as a route is.
 */
export const calledAs = (wanted, name) => {
  const a = String(wanted ?? "").trim().toLowerCase(), b = starred(name).trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const like = (shape, words) => shape.includes("*") && /[^*\s]/.test(shape) && new RegExp("^" + shape.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".+") + "$").test(words);
  // Either side may hold the star: a definition written with one, or a title seen with a named value in it. A title
  // that is nothing but the value (a menu called after the household) says nothing about what it is.
  return like(a, b) || like(b, a);
};
const layerIn = (page) => {
  const kind = KINDS.find((k) => page[k] !== undefined);
  return kind ? { kind, name: page[kind] === true ? "" : page[kind] } : null;
};

/**
 * A definition describes one thing a person can be looking at, and names what is on it. Either a page, found by its
 * address ("route"), or something that opens on top of pages, found by what it is called ("dialog" or "menu").
 * A dialog is a definition of its own, not a part of the page it opens on, so one that opens from five places is
 * written once. Give a dialog a "route" as well only when the same name means something else elsewhere.
 */
export function normalizePage(input, id) {
  if (!input || typeof input !== "object") throw new JourneyError("A page definition must be an object.");
  const route = typeof input.route === "string" && input.route.startsWith("/") ? clean(input.route) : null;
  const kind = KINDS.find((k) => input[k] === true || (typeof input[k] === "string" && input[k].trim()));
  if (!route && !kind) throw new JourneyError('A definition needs a "route" that starts with /, or the "dialog" or "menu" it describes.');
  const layer = kind ? (input[kind] === true ? true : input[kind].trim().slice(0, 80)) : null;
  const elements = {};
  for (const [key, value] of Object.entries(input.elements ?? {})) {
    if (!ELEMENT.test(key)) throw new JourneyError(`"${key}" is not a usable element name. Use letters and numbers, starting with a letter.`);
    const locator = normalizeLocator(value, `${id}.${key}`);
    if (locator.ref) throw new JourneyError(`${id}.${key} must say how to find the element, not point at another name.`);
    elements[key] = value.optional === true ? { ...locator, optional: true } : locator;
  }
  // Notes are for the people who design the screen: what it is for, what is still undecided.
  const notes = typeof input.notes === "string" && input.notes.trim() ? input.notes.trim().slice(0, 4000) : null;
  return { name: short(input.name, 80) ?? (typeof layer === "string" ? layer : route ? titleFor(route) : id), ...(route ? { route } : {}), ...(kind ? { [kind]: layer } : {}), ...(notes ? { notes } : {}), elements };
}
/** As the rest of the Studio reads one: with what it sits on top of worked out, and no route when it has none. */
const loaded = (id, page) => ({ id, ...page, route: page.route ?? null, layer: layerIn(page) });

export function createPages(config) {
  const dir = path.join(config.journeysPath, "pages");
  const file = (id) => {
    if (!ID.test(id)) throw new JourneyError("Use lowercase letters, numbers and dashes for a page name.");
    return path.join(dir, id + PAGE_EXT);
  };
  let cache = null;

  async function list() {
    if (cache && Date.now() - cache.at < 400) return cache.pages;
    const pages = [];
    let names = [];
    try {
      names = (await fs.readdir(dir)).filter((n) => n.endsWith(PAGE_EXT)).sort();
    } catch {}
    for (const n of names) {
      const id = n.slice(0, -PAGE_EXT.length);
      try {
        const page = normalizePage(JSON.parse(await fs.readFile(path.join(dir, n), "utf8")), id);
        pages.push(loaded(id, page));
      } catch (error) {
        pages.push({ id, name: id, route: "/", layer: null, elements: {}, problem: error instanceof SyntaxError ? "This file is not valid JSON." : error.message });
      }
    }
    cache = { at: Date.now(), pages };
    return pages;
  }

  const api = {
    dir,
    list,
    async write(id, input) {
      const page = normalizePage(input, id);
      await fs.mkdir(dir, { recursive: true });
      const target = file(id);
      await fs.writeFile(target + ".tmp", JSON.stringify(page, null, 2) + "\n");
      await fs.rename(target + ".tmp", target);
      cache = null;
      return loaded(id, page);
    },
    async remove(id) {
      await fs.rm(file(id), { force: true });
      cache = null;
    },
    exists: (id) => existsSync(file(id)),
    /**
     * A journey as it runs: every `{ ref: "login.email" }` carries the locator its definition gives it.
     * The file keeps only the name. A name with no definition stays bare and fails with a clear message when run.
     */
    async expand(journey) {
      const pages = await list();
      const fill = (target) => {
        const m = target?.ref && REF.exec(target.ref);
        const found = m && pages.find((p) => p.id === m[1])?.elements[m[2]];
        if (!found) return target;
        const { optional, ...locator } = found;
        return { ...locator, ref: target.ref };
      };
      return {
        ...journey,
        steps: journey.steps.map((s) => ({ ...s, ...(s.target ? { target: fill(s.target) } : {}), ...(s.expect ? { expect: s.expect.map((c) => (c.target ? { ...c, target: fill(c.target) } : c)) } : {}) })),
      };
    },
  };
  return api;
}

const sigOf = (acts) => new Set(acts.map((a) => stable(bare(a.locator))));
const alike = (a, b, least = 0.7) => {
  const all = new Set([...a, ...b]);
  return !!all.size && [...a].filter((x) => b.has(x)).length / all.size >= least;
};
/** Enough controls that holding the same ones means being the same thing. Two confirmations both hold "Cancel". */
const TELLING = 4;

/**
 * A definition covers a moment when the address is one of its own and the same thing is on top (or nothing is).
 * A dialog is the same dialog when it is called the same. One whose title changes with what it is about
 * ("Add to Fridge", "Add to Pantry"), or that has no name at all, is the same when it holds the same controls.
 */
const covers = (def, at) => {
  if (def.problem || !matchRoute(def.route ?? "/*", at.address ?? at.path)) return false;
  if (!def.layer || !at.layer) return !def.layer && !at.layer;
  if (calledAs(def.layer.name, at.layer.name)) return true;
  if (def.layer.kind !== kindOf(at.layer.role)) return false;
  const mine = Object.values(def.elements);
  // An optional element may be absent (a region a journey checks, a button only some foods have): missing, it
  // does not count against the moment; present, it is not a stranger either.
  const required = mine.filter((l) => !l.optional);
  if (required.length >= TELLING && at.acts) {
    // Counted by what each named element finds, so a name loosened by hand ("Screen comments", whatever count follows) still counts.
    // Looked for among everything in the picture: a control named after the data it is about ("More actions for
    // Spinach pasta") is no element to propose, but the id the app gave it still says which dialog this is.
    const there = at.raw ?? at.acts;
    const held = required.filter((l) => there.some((a) => answers(a, l))).length;
    const extra = at.acts.filter((a) => !mine.some((l) => answers(a, l))).length;
    return held / (required.length + extra) >= 0.8;
  }
  // Small and nameless: only the address tells it apart.
  return !def.layer.name && !at.layer.name && !!def.route;
};

/** Which declared elements are there right now, for every definition that covers the moment. Stored with the picture's element map. */
export async function seenOn(page, config, pages, layer = null) {
  const at = { path: pathOf(page.url()), address: addressOf(page.url()), layer };
  const out = [];
  for (const def of (await pages.list()).filter((p) => at.path && covers(p, at))) {
    const seen = [], how = {}, where = {};
    const vp = page.viewportSize?.();
    for (const [id, { optional, ...locator }] of Object.entries(def.elements)) {
      const found = toLocator(page, locator, config);
      const n = await found.count().catch(() => 0);
      if (!n) continue;
      // Noted with the locator that found it, so an old picture cannot vouch for a locator written since.
      seen.push(id);
      how[id] = stable(locator);
      // And where it was, so a name written by hand ("Quantity wasted", whatever the unit) is still marked on the picture.
      const b = vp && (await found.first().boundingBox().catch(() => null));
      if (b) where[id] = { x: b.x / vp.width, y: b.y / vp.height, w: b.width / vp.width, h: b.height / vp.height };
    }
    out.push({ page: def.id, seen, how, where });
  }
  return out.length ? out : null;
}

/** The app's own list of pages, so pages no journey visits can be shown. Reads a Next.js app folder when there is one. */
export async function discoverRoutes(config) {
  return (await everyRoute(config)).filter((r) => !excluded(config, r));
}
async function everyRoute(config) {
  const given = config.pages?.routes;
  if (Array.isArray(given)) return given.map(clean);
  if (typeof given === "function") return (await given()).map(clean);
  const out = new Set();
  for (const base of ["app", "src/app"]) {
    const root = path.join(config.root, base);
    if (!existsSync(root)) continue;
    const walk = async (dir, route) => {
      let entries = [];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {}
      if (entries.some((e) => e.isFile() && /^page\.(tsx|jsx|ts|js|mdx)$/.test(e.name))) out.add(clean(route || "/"));
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith("_") || e.name.startsWith("@") || e.name === "api" || e.name === "node_modules") continue;
        const seg = /^\(.*\)$/.test(e.name) ? "" : /^\[\[?\.\.\./.test(e.name) ? "/*" : /^\[(.+)\]$/.test(e.name) ? "/:" + e.name.slice(1, -1) : "/" + e.name;
        await walk(path.join(dir, e.name), route + seg);
      }
    };
    await walk(root, "");
  }
  return [...out].sort();
}

/**
 * Whether a locator finds this control. Mostly it is one of the ways the map found it. A locator written loosely by
 * hand ("Quantity wasted", whatever unit follows) finds the control whose name holds those words.
 */
export const answers = (a, l) => {
  if ((a.locators ?? [a.locator]).some((x) => sameLocator(x, l))) return true;
  if (l.exact !== false || l.within || l.nth !== undefined) return false;
  const words = (l.role ? l.name : l.label ?? l.placeholder ?? l.text ?? l.title)?.toLowerCase();
  return !!words && (!l.role || l.role === a.role) && (a.name ?? "").toLowerCase().includes(words);
};
const has = (o, locator) => o.raw.some((a) => answers(a, locator));
const boxOf = (o, locator) => o?.raw.find((a) => answers(a, locator))?.box ?? null;
/** The picture that shows the most of what a definition names; the newest when several tie. */
const pick = (list, locators) => {
  let best = null, top = -1;
  for (const o of list) {
    const score = locators.length ? locators.filter((l) => has(o, l)).length : o.acts.length;
    if (score > top || (score === top && o.thumb.at > best.thumb.at)) (best = o), (top = score);
  }
  return best;
};
const slug = (name) => String(name).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

/** A control found by the steady part of its name ("Dashboard", not "Dashboard 2") is called by that part. */
const steady = (a) => {
  const c = a.locators?.find((l) => l.counted);
  if (!c) return a;
  // Where another control answers to the same words the map kept a position ("1st Dashboard link"); it is still that control.
  const { nth, ...plain } = c;
  return { ...a, name: c.name, locators: [plain, ...a.locators] };
};

/**
 * What a page of many ("/orders/:id") holds. Once two of them have been pictured, a control found on only one of them
 * belongs to that order, not to the page.
 */
const pageActs = (route, fresh) => {
  const acts = fresh.flatMap((o) => o.acts);
  if (!route?.includes("/:") || new Set(fresh.map((o) => o.path)).size < 2) return acts;
  return acts.filter((a) => new Set(fresh.filter((o) => o.raw.some((r) => answers(r, a.locator))).map((o) => o.path)).size >= 2);
};

/** Names for what was seen, leaving out what already has one. Adds the names it gives to `taken`. */
function nameActs(acts, skip, taken, limit = 40) {
  const out = [];
  for (const a of acts) {
    if (out.length >= limit) break;
    // One of several "Use" buttons is a row of a list, not a thing the page has.
    if (a.locator.nth !== undefined) continue;
    if (out.some((o) => sameLocator(o.locator, a.locator)) || skip.some((e) => answers(a, e.locator))) continue;
    const id = elementIdFor(a.name, taken, a.role);
    taken.add(id);
    out.push({ id, name: a.name, role: a.role, locator: a.locator });
  }
  return out;
}

/**
 * Every picture taken of the app with what was on it: the steps of journeys, and scans. When something was open on
 * top, the picture is of that thing: only what is inside it counts.
 */
export async function observations({ store, runs, scans, config = null }) {
  const obs = [], journeys = [], redirects = new Map(), shapes = new Set();
  const add = (o, map, current) => {
    // A journey may pass through an excluded part of the app; its pictures there are not material for definitions.
    if (config && excluded(config, o.path)) return;
    // Maps made before the Studio noticed what was open do not say, so they only count as a visit.
    const fresh = !!current && map?.v === 2;
    const inside = fresh ? map.act.filter((a) => !map.layer || a.inLayer) : [];
    // "Order 1001" and "Order 1002" are rows of a list, not one control whose count changes ("Inbox 3").
    const said = new Map();
    const counted = (a) => a.locators?.find((l) => l.counted);
    for (const a of inside) {
      const c = counted(a);
      if (c) (said.get(`${c.role} ${c.name}`) ?? said.set(`${c.role} ${c.name}`, new Set()).get(`${c.role} ${c.name}`)).add(a.name);
    }
    const row = (a) => {
      const c = counted(a);
      return !!c && said.get(`${c.role} ${c.name}`).size > 1;
    };
    const raw = inside.map((a) => (row(a) ? { ...a, data: true } : steady(a)));
    obs.push({
      ...o,
      fresh,
      who: fresh ? map.who ?? null : null,
      layer: fresh && map.layer ? { ...map.layer, name: starred(map.layer.name) } : null,
      raw,
      acts: raw.filter(usable).filter((a) => !a.data).map((a) => {
        // A label that is not a name ("1", "+") gives way to the id the app put on the control, when it has one.
        const id = poorName(a.name) ? a.locators.find((l) => l.testId !== undefined && l.nth === undefined && !l.within) : null;
        return { name: id ? id.testId : a.name, role: a.role, locator: id ?? a.locators[0], locators: a.locators, box: a.box };
      }),
      defined: fresh && map.defined ? [map.defined].flat() : [],
    });
  };
  for (const s of await store.summaries()) {
    const read = await store.read(s.id).catch(() => null);
    if (!read) continue;
    journeys.push(read);
    const shots = await runs.shots.read(s.id);
    const maps = await runs.shots.maps(s.id);
    for (const [key, shot] of [["start", shots.start], ...Object.entries(shots.steps)]) {
      const p = shot && pathOf(shot.url);
      if (!p) continue;
      const map = key === "start" ? maps.start : maps.steps?.[key];
      add({ path: p, address: addressOf(shot.url), journey: s.id, thumb: { journey: s.id, name: shot.file, at: shot.at } }, map, map && map.at === shot.at);
    }
  }
  for (const sc of (await scans?.list()) ?? []) {
    const p = pathOf(sc.url);
    if (!p) continue;
    if (!matchRoute(pathOf(sc.route) ?? sc.route, p)) redirects.set(sc.route, p);
    else if (sc.route.includes("/:") && !(config && excluded(config, p))) shapes.add(sc.route);
    add({ path: p, address: addressOf(sc.url), journey: null, opener: sc.opener ?? null, thumb: { scan: true, name: sc.file, at: sc.at } }, sc.map, true);
  }
  return { obs, journeys, redirects, shapes: [...shapes] };
}

/**
 * The same address can show different things to different visitors. That is a fact about pictures, not about the
 * definition: when the app says who is looking and they do not find the same elements, there is a picture for each.
 */
function shotsOf(fresh, els) {
  const groups = [];
  for (const o of fresh) {
    if (!o.who) continue;
    const g = groups.find((x) => x.who === o.who);
    if (g) g.obs.push(o);
    else groups.push({ who: o.who, obs: [o] });
  }
  const shots = groups.map((g) => {
    const best = pick(g.obs, els.map((e) => e.locator));
    return { who: g.who, thumb: best.thumb, boxes: Object.fromEntries(els.map((e) => [e.id, boxOf(best, e.locator)]).filter(([, b]) => b)) };
  });
  const marks = (x) => Object.keys(x.boxes).sort().join(" ");
  return shots.length > 1 && shots.some((x) => marks(x) !== marks(shots[0])) ? shots.sort((x, y) => Object.keys(y.boxes).length - Object.keys(x.boxes).length) : [];
}

/** The file for something the overview lists. */
export function defOf(entry) {
  return {
    name: entry.name,
    ...(entry.route ? { route: entry.route } : {}),
    ...(entry.layer ? { [entry.layer.kind]: entry.layer.name || true } : {}),
    ...(entry.notes ? { notes: entry.notes } : {}),
    elements: Object.fromEntries(entry.elements.map((e) => [e.id, e.optional ? { ...e.locator, optional: true } : e.locator])),
  };
}

/**
 * Everything the Pages screen shows: each definition with one picture and what of it is on that picture; pages,
 * dialogs and menus that could be declared from what has been seen; and routes of the app nothing has opened.
 */
export async function overview(config, { pages, store, runs, scans }) {
  const defs = await pages.list();
  const { obs, journeys, redirects, shapes } = await observations({ store, runs, scans, config });
  // The app's own list of pages, and kinds of page a scan found by following links ("/orders/:id").
  const routes = [...new Set([...(await discoverRoutes(config).catch(() => [])), ...shapes])];
  const targets = journeys.flatMap((j) => j.journey.steps.flatMap((s) => [s.target, ...(s.expect ?? []).map((c) => c.target)].filter(Boolean).map((t) => ({ journey: j.id, target: t }))));
  const named = (d) => Object.entries(d.elements).map(([id, l]) => ({ id, locator: l }));
  const visits = (spots) => [...new Set(spots.map((o) => o.journey).filter(Boolean))];
  const spotsOf = new Map();

  // "Missing" means it was found before and is not any more. Something never found yet is only unknown.
  const ledgerFile = path.join(config.dataPath, "pages-found.json");
  let ledger = {};
  try {
    ledger = JSON.parse(await fs.readFile(ledgerFile, "utf8"));
  } catch {}
  let learned = false;

  const declared = defs.map((given) => {
    // A definition for a part of the app that has since been excluded says so, instead of looking forever unseen.
    const def = !given.problem && given.route && given.route !== "/*" && excluded(config, given.route) ? { ...given, problem: "Its address is excluded in journey.config.mjs (pages.exclude). Remove this file, or the exclusion." } : given;
    const spots = obs.filter((o) => covers(def, o));
    const fresh = spots.filter((o) => o.fresh);
    const els = Object.entries(def.elements).map(([id, { optional, ...locator }]) => ({ id, locator, optional: !!optional }));
    const best = pick(fresh, els.map((e) => e.locator));
    const reports = fresh.flatMap((o) => o.defined).filter((d) => d.page === def.id);
    const found = (id, locator) => reports.some((d) => d.seen.includes(id) && (!d.how || d.how[id] === stable(locator))) || fresh.some((o) => has(o, locator));
    /** Where the run itself found it on a picture, when the map knows the control under other words. */
    const placed = (o, id, locator) => o?.defined.find((d) => d.page === def.id && d.where?.[id] && (!d.how || d.how[id] === stable(locator)))?.where[id] ?? null;
    const elements = els.map(({ id, locator, optional }) => ({
      id,
      name: locatorName(locator),
      locator,
      optional,
      uses: targets.filter((t) => t.target.ref === `${def.id}.${id}`).length,
      // Raw copies of this locator in journeys that have been here: they could use the name instead.
      loose: targets.filter((t) => !t.target.ref && sameLocator(t.target, locator) && spots.some((s) => s.journey === t.journey)).length,
      state: !fresh.length ? "unknown" : found(id, locator) ? "seen" : optional || ledger[def.id]?.[id] !== stable(locator) ? "unknown" : "missing",
      // Only where it is on this definition's own picture. Never a place borrowed from another picture.
      box: boxOf(best, locator) ?? placed(best, id, locator),
      // An address where it can be found, to go and ask what it opens. Some controls only show with a query ("?view=list").
      at: ([best, ...fresh].find((o) => o && has(o, locator)) ?? null)?.address ?? null,
    }));
    for (const e of elements) if (e.state === "seen" && ledger[def.id]?.[e.id] !== stable(e.locator)) ((ledger[def.id] ??= {})[e.id] = stable(e.locator)), (learned = true);
    // What else is there that nothing names yet, neither this definition nor another that covers the same pictures.
    const used = [...named(def), ...defs.filter((d) => d.id !== def.id && spots.some((s) => covers(d, s))).flatMap(named)];
    // The app-wide definition is on every picture, so everything unnamed anywhere would be offered to it: it is offered nothing.
    const more = def.route === "/*" ? [] : nameActs(pageActs(def.route, fresh), used, new Set(Object.keys(def.elements))).map((e) => ({ ...e, box: boxOf(best, e.locator) }));
    const entry = { key: `d:${def.id}`, id: def.id, name: def.name, route: def.route, layer: def.layer, notes: def.notes ?? "", declared: true, problem: def.problem, journeys: visits(spots), thumb: best?.thumb ?? spots[0]?.thumb ?? null, elements, more, shots: shotsOf(fresh, elements), opens: [], on: [] };
    spotsOf.set(entry, spots);
    return entry;
  });
  if (learned) await fs.mkdir(config.dataPath, { recursive: true }).then(() => fs.writeFile(ledgerFile, JSON.stringify(ledger))).catch(() => {});

  // Seen but not declared.
  const ids = new Set(defs.map((d) => d.id));
  const unique = (base, hint) => {
    let id = base || hint;
    if (ids.has(id) && !id.endsWith(hint)) id = `${id}-${hint}`;
    for (let n = 2, stem = id; ids.has(id); n++) id = `${stem}-${n}`;
    ids.add(id);
    return id;
  };
  const propose = (base, spots, skip) => {
    const fresh = spots.filter((o) => o.fresh);
    const got = nameActs(pageActs(base.route, fresh), skip, new Set());
    const best = pick(fresh, got.map((e) => e.locator));
    const elements = got.map((e) => ({ ...e, state: "seen", box: boxOf(best, e.locator) }));
    const entry = { ...base, declared: false, journeys: visits(spots), thumb: best?.thumb ?? spots[0]?.thumb ?? null, elements, more: [], shots: shotsOf(fresh, elements), opens: [], on: [] };
    spotsOf.set(entry, spots);
    return entry;
  };
  const group = (list, keyOf) => {
    const out = new Map();
    for (const o of list) {
      const k = keyOf(o);
      (out.get(k) ?? out.set(k, []).get(k)).push(o);
    }
    return [...out];
  };
  // An address with a real id in it belongs to the app's route for it ("/items/:id").
  const routeFor = (p) => routes.filter((r) => matchRoute(r, p)).sort((a, b) => (a.match(/[:*]/g)?.length ?? 0) - (b.match(/[:*]/g)?.length ?? 0))[0] ?? p;
  // The app-wide definition covers every address without declaring any page.
  const undeclared = obs.filter((o) => !o.layer && !defs.some((d) => d.route !== "/*" && covers(d, o)));
  const pageProposals = group(undeclared, (o) => routeFor(o.path))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([route, spots]) => {
      // "/orders/:id" beside "/orders" is called after what its address needs: "orders-id".
      const id = unique(pageIdFor(route), /^:([A-Za-z]\w*)$/.exec(route.split("/").pop())?.[1].toLowerCase() ?? "page");
      return propose({ key: `s:${id}`, id, name: titleFor(route), route, layer: null }, spots, defs.filter((d) => covers(d, spots[0])).flatMap(named));
    });
  // Something open on top that no definition describes. Pictures are of the same thing when it is called the same,
  // or holds the same controls; something small with no name can only be told apart by the address it opened on.
  const tops = [];
  for (const o of obs.filter((x) => x.layer && x.fresh && !defs.some((d) => covers(d, x)))) {
    const kind = kindOf(o.layer.role), key = layerKey(o.layer), sig = sigOf(o.acts), route = routeFor(o.path);
    const g = tops.find((t) => t.kind === kind && ((o.layer.name && t.keys.has(key)) || (sig.size >= TELLING && alike(t.sig, sig, 0.8)) || (!o.layer.name && !t.keys.size && sig.size < TELLING && t.sig.size < TELLING && t.route === route)));
    if (!g) tops.push({ kind, keys: new Set(o.layer.name ? [key] : []), name: o.layer.name || "", sig, route, spots: [o] });
    else (g.spots.push(o), o.layer.name && g.keys.add(key), (g.name ||= o.layer.name || ""), sig.forEach((x) => g.sig.add(x)));
  }
  const layerProposals = tops
    .map((t) => {
      const entry = propose({ key: "", id: "", name: t.name, route: t.name || t.sig.size >= TELLING ? null : t.route, layer: { kind: t.kind, name: t.name } }, t.spots, []);
      // With no name of its own it is called after the first thing in it ("Search pages, items, actions").
      entry.name ||= entry.elements[0]?.name ?? "";
      return entry;
    })
    // Something open with nothing in it worth a name (a list of the day's data) is not worth declaring.
    .filter((e) => e.elements.length)
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const e of layerProposals) {
    e.id = unique(slug(e.name), e.layer.kind);
    e.key = `s:${e.id}`;
  }
  const proposals = [...pageProposals, ...layerProposals];

  // Where each dialog and menu opens. Worked out from the pictures, never written in a file: it opens wherever the
  // control that opened it is named (the account menu belongs to the app-wide bar), or else on the page it was seen on.
  const everything = [...declared, ...proposals];
  const home = (o) => {
    const at = { path: o.path, address: o.address, layer: null };
    const here = declared.filter((e) => covers(e, at)).sort((a, b) =>
      (a.route === "/*") - (b.route === "/*") || Number(b.route.includes("?")) - Number(a.route.includes("?"))
    );
    return (o.opener && here.find((e) => e.elements.some((x) => sameLocator(x.locator, o.opener)))) || here.find((e) => e.route !== "/*") || pageProposals.find((e) => e.route === routeFor(at.path)) || here[0] || null;
  };
  for (const top of everything.filter((e) => e.layer)) for (const o of spotsOf.get(top)) {
    const page = home(o);
    if (!page) continue;
    if (!page.opens.some((x) => x.key === top.key)) page.opens.push({ key: top.key, name: top.name, kind: top.layer.kind, declared: top.declared, thumb: top.thumb, count: top.elements.length });
    if (!top.on.some((x) => x.key === page.key)) top.on.push({ key: page.key, name: page.declared ? page.id : page.route });
  }

  // Still unseen: nothing has opened these. A route with a parameter needs a journey; one that sends you elsewhere says where.
  const unvisited = routes.filter((r) => !obs.some((o) => matchRoute(r, o.path))).map((r) => ({ route: r, to: redirects.get(r) ?? null, scannable: !/[:*]/.test(r) }));
  return { pages: declared, proposals, unvisited, routes: routes.length };
}

const retarget = (journey, change) => ({ ...journey, steps: journey.steps.map((st) => ({ ...st, ...(st.target ? { target: change(st.target) } : {}), ...(st.expect ? { expect: st.expect.map((c) => (c.target ? { ...c, target: change(c.target) } : c)) } : {}) })) });

/** Rewrites journeys that have been where a definition applies so their raw locators use its names. Returns how many changed. */
export async function link(pageId, ctx) {
  const { pages, store } = ctx;
  const def = (await pages.list()).find((p) => p.id === pageId);
  if (!def) throw new JourneyError(`There is no page "${pageId}".`);
  const obs = ctx.obs ?? (await observations(ctx)).obs;
  const been = new Set(obs.filter((o) => o.journey && covers(def, o)).map((o) => o.journey));
  let changed = 0;
  for (const id of been) {
    const { journey, rev } = await store.read(id);
    let n = 0;
    const next = retarget(journey, (target) => {
      if (target.ref) return target;
      const hit = Object.entries(def.elements).find(([, l]) => sameLocator(l, target));
      if (!hit) return target;
      n++;
      return { ref: `${def.id}.${hit[0]}` };
    });
    if (n) (await store.write(id, next, rev), (changed += n));
  }
  return changed;
}

/** Puts back the plain locator wherever a journey uses a name, so definitions can be rebuilt without breaking journeys. */
export async function unlink({ pages, store }) {
  const defs = await pages.list();
  let changed = 0;
  for (const s of await store.summaries()) {
    const { journey, rev } = await store.read(s.id);
    let n = 0;
    const next = retarget(journey, (target) => {
      const m = target.ref && REF.exec(target.ref);
      const found = m && defs.find((p) => p.id === m[1])?.elements[m[2]];
      if (!found) return target;
      n++;
      const { optional, ...locator } = found;
      return locator;
    });
    if (n) (await store.write(s.id, next, rev), (changed += n));
  }
  return changed;
}

/**
 * Declares everything that has been seen: each page, and each dialog and menu as a definition of its own.
 * What most pages share (navigation, the account button) is declared once, in an app-wide definition on "/*",
 * so each page lists only what is its own.
 */
export async function declareAll(config, ctx) {
  const { pages } = ctx;
  let view = await overview(config, ctx);
  const withElements = view.proposals.filter((p) => !p.layer && p.elements.length);
  let made = 0;
  if (withElements.length >= 4 && !(await pages.list()).some((p) => p.route === "/*")) {
    const counts = [];
    for (const p of withElements) for (const e of p.elements) {
      const hit = counts.find((c) => sameLocator(c.locator, e.locator));
      if (hit) hit.n++;
      else counts.push({ ...e, n: 1 });
    }
    const shared = counts.filter((c) => c.n >= Math.max(3, Math.ceil(withElements.length * 0.4)));
    if (shared.length) {
      const taken = new Set();
      const elements = {};
      for (const e of shared) {
        const id = elementIdFor(e.name, taken);
        taken.add(id);
        elements[id] = { ...e.locator, optional: true };
      }
      await pages.write("app", { name: "Everywhere", route: "/*", elements });
      made++;
      view = await overview(config, ctx);
    }
  }
  for (const p of view.proposals) {
    // A page with nothing of its own beyond what is shared is still a page: it is declared, empty.
    if (pages.exists(p.id)) continue;
    await pages.write(p.id, defOf(p));
    made++;
  }
  return made;
}
