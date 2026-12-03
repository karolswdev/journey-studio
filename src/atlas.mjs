// The interaction atlas: every control of every page definition, what it was seen to do, and which journey proves it.
//
// Nothing here is written by hand. A journey's run keeps a map of the page after each step (`elements.json` next to
// its pictures): what is on top, which declared elements were there, what each control said and held, the words on
// the page. Two maps in a row say what a step did. That is all an effect is: a difference between the picture before
// and the picture after, or a check that held. Page definitions stay flat (AGENTS.md rule 17); the atlas is its own
// generated file, `journeys/atlas/atlas.json`.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { answers, calledAs, discoverRoutes, excluded, kindOf, matchRoute, pathOf, REF, sameLocator } from "./pages.mjs";
import { locatorName } from "./schema.mjs";

export const EFFECT_KINDS = ["navigated", "dialog-opened", "dialog-closed", "menu-opened", "menu-closed", "toast", "element-added", "element-removed", "value-changed", "text-changed", "check"];
export const ATLAS_FILE = "atlas/atlas.json";
export const atlasPath = (config) => path.join(config.journeysPath, ATLAS_FILE);

const clean = (p) => (p && p.length > 1 ? p.replace(/\/+$/, "") : p) || "/";
const addressOf = (url) => {
  try {
    const u = new URL(url, "http://x");
    return clean(u.pathname) + u.search;
  } catch {
    return null;
  }
};
/** Fewer parameters is more particular: "/inventory/fridge" before "/inventory/:location". A route with a query before one without. */
const particular = (a, b) => (a.route.match(/[:*]/g)?.length ?? 0) - (b.route.match(/[:*]/g)?.length ?? 0) || Number(b.route.includes("?")) - Number(a.route.includes("?"));

/** The definition a moment belongs to: what is open on top when something is, otherwise the page at its address. */
export function surfaceOf(map, url, defs) {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const reported = [map?.defined ?? []].flat().map((d) => byId.get(d.page)).filter(Boolean);
  if (map?.layer) {
    const kind = kindOf(map.layer.role);
    const def = reported.find((d) => d.layer) ?? defs.find((d) => d.layer && d.layer.kind === kind && calledAs(d.layer.name, map.layer.name));
    return { kind, id: def?.id ?? null, name: def?.name ?? map.layer.name ?? "" };
  }
  const address = addressOf(url);
  const page = reported.filter((d) => !d.layer && d.route !== "/*").sort(particular)[0] ?? (address ? defs.filter((d) => !d.layer && d.route && d.route !== "/*" && matchRoute(d.route, address)).sort(particular)[0] : null);
  return { kind: "page", id: page?.id ?? null, name: page?.name ?? pathOf(url) ?? "", route: pathOf(url) };
}

/** Which declared element a target means: its name, or else the declared element that finds the same control on the page before. */
export function resolveTarget(target, before, defs) {
  if (!target) return null;
  const m = target.ref && REF.exec(target.ref);
  if (m) return defs.some((d) => d.id === m[1] && d.elements[m[2]]) ? { ref: target.ref, via: "ref" } : { ref: target.ref, via: "ref", missing: true };
  const covering = [before?.defined ?? []].flat().map((x) => defs.find((d) => d.id === x.page)).filter(Boolean);
  const pool = covering.length ? covering : [];
  // The same locator written out by hand.
  for (const d of pool) for (const [id, { optional, ...l }] of Object.entries(d.elements)) if (sameLocator(l, target)) return { ref: `${d.id}.${id}`, via: "locator" };
  // Or a different way of finding the same control: both find one control of the picture before the step.
  const hit = (before?.act ?? []).filter((a) => answers(a, target));
  if (hit.length === 1) {
    for (const d of pool) for (const [id, { optional, ...l }] of Object.entries(d.elements)) if (answers(hit[0], l)) return { ref: `${d.id}.${id}`, via: "locator" };
  }
  return null;
}

/** What a check says, in a few words, as the atlas keeps it. */
const checkValue = (c) => c.text ?? c.url ?? c.value ?? (c.target ? (c.target.ref ?? locatorName(c.target)) : "");

/** The declared element's control in a map, when exactly one control answers to it. */
const controlIn = (map, locator) => {
  const hit = (map?.act ?? []).filter((a) => answers(a, locator));
  return hit.length === 1 ? hit[0] : null;
};
const liveWords = (map) => new Set((map?.see ?? []).filter((s) => s.live).map((s) => s.text));

/**
 * What one step did, from the map before it and the map after it. Pure: the same two maps always give the same effects.
 *
 * @param before   the map of the moment before the step (the previous step's, or the start's)
 * @param after    the map taken after the step and its checks
 * @param urlBefore, urlAfter   the addresses of those moments
 * @param checks   the step's checks that held (as written in the journey)
 * @param defs     page definitions, as `createPages().list()` gives them
 * @param memory   per page definition, the last map it was seen on since the address last changed (kept across steps by the caller)
 */
export function deriveEffects({ before, after, urlBefore, urlAfter, checks = [], defs = [], memory = new Map() }) {
  const out = [];
  const add = (e) => {
    const key = JSON.stringify(e);
    if (!out.some((x) => JSON.stringify(x) === key)) out.push(e);
  };
  const from = pathOf(urlBefore ?? ""), to = pathOf(urlAfter ?? "");
  if (from && to && from !== to) {
    const page = surfaceOf({ ...after, layer: null }, urlAfter, defs);
    add({ kind: "navigated", from, to, ...(page.id ? { target: page.id } : {}) });
    memory.clear();
  }
  // What is on top.
  const was = before?.layer ?? null, now = after?.layer ?? null;
  const same = was && now && kindOf(was.role) === kindOf(now.role) && (was.name ?? "") === (now.name ?? "");
  if (was && !same) {
    const s = surfaceOf(before, urlBefore, defs);
    add({ kind: `${s.kind}-closed`, target: s.id ?? s.name });
  }
  if (now && !same) {
    const s = surfaceOf(after, urlAfter, defs);
    add({ kind: `${s.kind}-opened`, target: s.id ?? s.name });
  }
  // Words the page announces (aria-live, status, alert) that were not announced before.
  const said = liveWords(before);
  for (const text of liveWords(after)) if (!said.has(text)) add({ kind: "toast", text });
  // Declared elements that came or went, held or said something else: each definition on the picture after is compared
  // with the last picture it was on, so a dialog in between does not hide what changed on the page behind it.
  // After going somewhere else nothing is compared: a new page is not a change of the old one.
  const byId = new Map(defs.map((d) => [d.id, d]));
  const moved = !!(from && to && from !== to);
  for (const report of [after?.defined ?? []].flat()) {
    const def = byId.get(report.page);
    if (!def) continue;
    const prior = [before?.defined ?? []].flat().find((d) => d.page === report.page);
    const last = moved ? null : memory.get(report.page) ?? (prior ? { report: prior, map: before } : null);
    if (last) {
      const had = new Set(last.report.seen), has = new Set(report.seen);
      for (const id of has) if (!had.has(id) && def.elements[id]) add({ kind: "element-added", target: `${def.id}.${id}` });
      for (const id of had) if (!has.has(id) && def.elements[id]) add({ kind: "element-removed", target: `${def.id}.${id}` });
      for (const id of [...has].filter((x) => had.has(x))) {
        const { optional, ...locator } = def.elements[id] ?? {};
        if (!def.elements[id]) continue;
        const a = controlIn(last.map, locator), b = controlIn(after, locator);
        if (!a || !b || a.secret || b.secret) continue;
        if ((a.value ?? null) !== (b.value ?? null) || (a.checked ?? null) !== (b.checked ?? null)) {
          const v = (c) => (c.checked !== null && c.checked !== undefined && (a.value ?? null) === (b.value ?? null) ? c.checked : c.value ?? null);
          add({ kind: "value-changed", target: `${def.id}.${id}`, from: v(a), to: v(b) });
        } else if (!b.editable && (a.text ?? "") !== (b.text ?? "") && a.text && b.text) add({ kind: "text-changed", target: `${def.id}.${id}`, from: a.text, to: b.text });
      }
    }
    memory.set(report.page, { report, map: after });
  }
  for (const c of checks) add({ kind: "check", type: c.type, value: checkValue(c) });
  return out;
}

const sh = (cwd, args) => new Promise((resolve) => execFile("git", args, { cwd }, (error, stdout) => resolve(error ? null : stdout.trim())));

/**
 * Reads the latest passing browser run of every journey and the scans, and puts together the atlas. Writes nothing.
 * @param ctx  { store, runs, pages, scans: [createScans(...), ...] }
 */
export async function buildAtlas(config, ctx) {
  const { store, runs } = ctx;
  const defs = (await ctx.pages.list()).filter((d) => !d.problem);
  const byId = new Map(defs.map((d) => [d.id, d]));
  const platformOf = (vp) => config.viewports?.[vp]?.platform ?? "web";

  const pages = {};
  for (const d of defs) {
    pages[d.id] = {
      kind: d.layer?.kind ?? "page",
      ...(d.route ? { route: d.route } : {}),
      name: d.name,
      journeys: [],
      controls: Object.fromEntries(Object.entries(d.elements).map(([id, l]) => [id, { name: locatorName(l), required: !l.optional, referencedBy: [], exercisedBy: [], checkedBy: [], effects: [], scenarios: [], viewports: [] }])),
    };
  }
  const control = (ref) => {
    const m = REF.exec(ref ?? "");
    return m ? pages[m[1]]?.controls[m[2]] ?? null : null;
  };
  const push = (list, v) => !list.includes(v) && list.push(v);
  const pushEffect = (c, e) => {
    const key = JSON.stringify({ ...e, by: undefined });
    const was = c.effects.find((x) => JSON.stringify({ ...x, by: undefined }) === key);
    if (was) return void (e.by && was.by && !was.by.some((b) => b.journey === e.by[0].journey && b.step === e.by[0].step) && was.by.push(...e.by));
    c.effects.push(e);
  };

  // Every run, newest first, to find each journey's latest finished and latest passing browser run.
  const summaries = await runs.list({ limit: 100000 });
  const latest = new Map(), passing = new Map();
  for (const r of summaries) {
    if (r.status === "running" || r.status === "queued" || platformOf(r.viewport) !== "web") continue;
    if (!latest.has(r.journey)) latest.set(r.journey, r);
    if (r.status === "passed" && !passing.has(r.journey)) passing.set(r.journey, r);
  }

  const journeys = [];
  const raw = [];
  const transitions = new Map();
  const visited = []; // addresses journeys were seen at
  const usedRuns = [];
  for (const j of await store.summaries()) {
    const read = await store.read(j.id).catch(() => null);
    if (!read || read.problem) continue;
    const journey = read.journey;
    const scenario = journey.setup?.use ? `${journey.setup.use}${journey.setup.preset ? ":" + journey.setup.preset : ""}` : null;
    // What the file names, run or not.
    journey.steps.forEach((s) => {
      for (const [kind, t] of [["step", s.target], ...(s.expect ?? []).map((c) => ["check", c.target])]) {
        if (!t) continue;
        if (t.ref) {
          const c = control(t.ref);
          if (c) push(c.referencedBy, j.id);
        } else raw.push({ journey: j.id, step: s.id, kind, locator: t });
      }
    });
    if (typeof journey.start === "string" && journey.start.startsWith("/") && !journey.start.includes("{{")) visited.push({ journey: j.id, path: pathOf(journey.start), from: "start" });
    const shots = await runs.shots.read(j.id);
    for (const shot of [shots.start, ...Object.values(shots.steps ?? {})]) if (shot?.url) visited.push({ journey: j.id, path: pathOf(shot.url), from: "run" });

    const viewport = journey.viewport ?? Object.keys(config.viewports ?? {})[0];
    if (platformOf(viewport) !== "web") {
      journeys.push({ id: j.id, status: "not-web" });
      continue;
    }
    const pass = passing.get(j.id), last = latest.get(j.id);
    journeys.push({ id: j.id, status: last?.status ?? "never-run", ...(pass ? { run: pass.id, at: pass.startedAt } : {}) });
    if (!pass) continue;
    const run = await runs.get(pass.id);
    if (!run) continue;
    usedRuns.push(run.id);
    // The maps are of the journey's latest pictures, each kept when its run ended. A picture is this run's when it was
    // kept after this run began and before any later run began (a later run that failed keeps the steps it passed).
    const maps = await runs.shots.maps(j.id);
    const later = summaries.filter((r) => r.journey === j.id && r.startedAt > pass.startedAt).map((r) => r.startedAt);
    const fresh = (key, shot) => {
      const m = key === "start" ? maps.start : maps.steps?.[key];
      if (!m || !shot || m.at !== shot.at || m.v !== 2) return null;
      return shot.at >= pass.startedAt && !later.some((t) => shot.at >= t) ? m : null;
    };
    let before = fresh("start", shots.start);
    let urlBefore = run.start?.url ?? null;
    const memory = new Map();
    const snap = run.snapshot ?? journey;
    for (const [i, rs] of run.steps.entries()) {
      const step = snap.steps?.[i];
      if (!step || step.id !== rs.id || rs.status !== "passed") continue;
      const after = fresh(rs.id, shots.steps?.[rs.id]);
      const held = (step.expect ?? []).filter((c, ci) => rs.checks?.[ci]?.status === "passed");
      const resolved = resolveTarget(step.target, before, defs);
      const effects = deriveEffects({ before, after, urlBefore, urlAfter: rs.url ?? urlBefore, checks: held, defs, memory });
      const by = { journey: j.id, step: rs.id };
      if (resolved && !resolved.missing) {
        const c = control(resolved.ref);
        if (c) {
          if (!c.exercisedBy.some((x) => x.journey === j.id && x.step === rs.id)) c.exercisedBy.push({ ...by, ...(resolved.via === "locator" ? { via: "locator" } : {}), ...(rs.frame ? { frame: rs.frame } : {}) });
          for (const e of effects) pushEffect(c, { ...e, by: [by] });
          if (scenario) push(c.scenarios, scenario);
          push(c.viewports, run.viewport);
          const fromS = surfaceOf(before, urlBefore, defs), toS = surfaceOf({ ...after, layer: null }, rs.url ?? urlBefore, defs);
          const via = after?.layer ? surfaceOf(after, rs.url, defs) : null;
          const t = { from: fromS.id ?? fromS.name, control: resolved.ref, to: toS.id ?? toS.name, ...(via ? { via: `${via.kind}:${via.id ?? via.name}` } : {}) };
          const key = JSON.stringify(t);
          if (!transitions.has(key)) transitions.set(key, { ...t, journeys: [j.id] });
          else push(transitions.get(key).journeys, j.id);
        }
        if (step.target && !step.target.ref && resolved) {
          const r = raw.find((x) => x.journey === j.id && x.step === step.id && x.kind === "step");
          if (r) r.suggest = resolved.ref;
        }
      }
      // A check on a declared element: proof that it is there, not that it was used.
      for (const ch of held) {
        const r = resolveTarget(ch.target, after, defs);
        if (!r || r.missing) continue;
        const c = control(r.ref);
        if (c && !c.checkedBy.some((x) => x.journey === j.id && x.step === rs.id)) c.checkedBy.push(by);
        if (ch.target && !ch.target.ref) {
          const x = raw.find((y) => y.journey === j.id && y.step === step.id && y.kind === "check" && sameLocator(y.locator, ch.target));
          if (x) x.suggest = r.ref;
        }
      }
      for (const rep of [after?.defined ?? []].flat()) if (pages[rep.page]) push(pages[rep.page].journeys, j.id);
      if (after) before = after;
      urlBefore = rs.url ?? urlBefore;
    }
  }

  // A raw locator no run placed may still be written exactly as a declared element is.
  for (const r of raw) {
    if (r.suggest) continue;
    const hits = [];
    for (const d of defs) for (const [id, { optional, ...l }] of Object.entries(d.elements)) if (sameLocator(l, r.locator)) hits.push(`${d.id}.${id}`);
    if (hits.length === 1) r.suggest = hits[0];
  }

  // What the scans saw a control open: a button that announces a dialog was pressed, and the dialog was pictured.
  for (const scans of ctx.scans ?? []) {
    for (const sc of (await scans.list().catch(() => [])) ?? []) {
      if (!sc.opener || !sc.map?.layer) continue;
      const at = pathOf(sc.url) ?? sc.route;
      const on = defs.filter((d) => !d.layer && d.route && matchRoute(d.route, at));
      let ref = null;
      for (const d of on) for (const [id, { optional, ...l }] of Object.entries(d.elements)) if (!ref && sameLocator(l, sc.opener)) ref = `${d.id}.${id}`;
      const c = ref && control(ref);
      if (!c) continue;
      const s = surfaceOf(sc.map, sc.url, defs);
      pushEffect(c, { kind: `${s.kind}-opened`, target: s.id ?? s.name, source: "scan" });
    }
  }

  // Routes of the app, and whether a journey goes there.
  const routes = (await discoverRoutes(config).catch(() => [])).filter((r) => !excluded(config, r));
  const routeList = routes.map((route) => {
    const by = [...new Set(visited.filter((v) => v.path && matchRoute(route, v.path)).map((v) => v.journey))];
    return { route, journeys: by };
  });
  for (const id of Object.keys(pages)) {
    const p = pages[id];
    if (p.kind === "page" && p.route && p.route !== "/*") for (const v of visited) if (v.path && matchRoute(p.route, v.path)) push(p.journeys, v.journey);
    p.journeys.sort();
  }

  const summary = summarize(pages, routeList, raw, journeys);
  const head = await sh(config.root, ["rev-parse", "HEAD"]);
  const dirty = head ? !!(await sh(config.root, ["status", "--porcelain", "--untracked-files=no"])) : false;
  return {
    generated: new Date().toISOString(),
    revision: head ? head + (dirty ? "+changes" : "") : null,
    summary,
    pages,
    transitions: [...transitions.values()],
    routes: routeList,
    rawTargets: raw.map((r) => ({ journey: r.journey, step: r.step, kind: r.kind, locator: r.locator, ...(r.suggest ? { suggest: r.suggest } : {}) })),
    journeys,
    runs: usedRuns.length,
  };
}

const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 100);

/** The counts, for the whole atlas or a few of its pages. A journey's effect counts; one only a scan saw does not. */
export function summarize(pages, routes, raw, journeys, only = null) {
  const ids = Object.keys(pages).filter((id) => !only || only.includes(id));
  let controls = 0, required = 0, exercised = 0, exercisedRequired = 0, withEffect = 0, withEffectRequired = 0, checked = 0, referenced = 0, referencedRequired = 0;
  for (const id of ids)
    for (const c of Object.values(pages[id].controls)) {
      controls++;
      if (c.required) required++;
      if (c.referencedBy.length) (referenced++, c.required && referencedRequired++);
      if (c.exercisedBy.length) (exercised++, c.required && exercisedRequired++);
      if (c.effects.some((e) => !e.source)) (withEffect++, c.required && withEffectRequired++);
      if (c.checkedBy.length) checked++;
    }
  const routeRows = only ? routes.filter((r) => ids.some((id) => pages[id].route && pages[id].route === r.route)) : routes;
  const rawRows = only ? raw.filter((r) => r.suggest && ids.includes(r.suggest.split(".")[0])) : raw;
  return {
    pages: ids.length,
    routes: routeRows.length,
    routesWithJourney: routeRows.filter((r) => r.journeys.length).length,
    controls,
    required,
    referenced,
    referencedRequired,
    exercised,
    exercisedRequired,
    withEffect,
    withEffectRequired,
    checked,
    exercisedPct: pct(exercisedRequired, required),
    withEffectPct: pct(withEffectRequired, required),
    rawTargets: rawRows.length,
    rawWithRef: rawRows.filter((r) => r.suggest).length,
    ...(journeys ? { journeys: journeys.length, journeysPassing: journeys.filter((j) => j.run).length } : {}),
  };
}

/** Writes the atlas where the project keeps its journeys, so it is versioned with them. */
export async function writeAtlas(config, atlas) {
  const file = atlasPath(config);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file + ".tmp", JSON.stringify(atlas, null, 1) + "\n");
  await fs.rename(file + ".tmp", file);
  return file;
}

export async function readAtlas(config) {
  try {
    return JSON.parse(await fs.readFile(atlasPath(config), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Coverage per page, and whether it reaches the thresholds asked for.
 * @param opts { pages?: string[], minRoute?: number, minControl?: number }  minRoute: journeys every route needs; minControl: percent of required controls exercised
 */
export function checkAtlas(atlas, { pages: only = null, minRoute = null, minControl = null } = {}) {
  const ids = Object.keys(atlas.pages).filter((id) => !only || only.includes(id));
  const unknown = (only ?? []).filter((id) => !atlas.pages[id]);
  const perPage = ids.map((id) => {
    const p = atlas.pages[id];
    const cs = Object.entries(p.controls);
    const req = cs.filter(([, c]) => c.required);
    return {
      page: id,
      kind: p.kind,
      ...(p.route ? { route: p.route } : {}),
      journeys: p.journeys.length,
      controls: cs.length,
      required: req.length,
      exercised: cs.filter(([, c]) => c.exercisedBy.length).length,
      exercisedRequired: req.filter(([, c]) => c.exercisedBy.length).length,
      withEffect: cs.filter(([, c]) => c.effects.some((e) => !e.source)).length,
      unexercised: req.filter(([, c]) => !c.exercisedBy.length).map(([k]) => k),
      noEffect: req.filter(([, c]) => c.exercisedBy.length && !c.effects.some((e) => !e.source)).map(([k]) => k),
    };
  });
  const summary = summarize(atlas.pages, atlas.routes, atlas.rawTargets, only ? null : atlas.journeys, only);
  const routesWithout = (only ? atlas.routes.filter((r) => ids.some((id) => atlas.pages[id].route === r.route)) : atlas.routes).filter((r) => r.journeys.length < (minRoute ?? 1)).map((r) => r.route);
  const failures = [];
  if (minRoute !== null && routesWithout.length) failures.push(`${routesWithout.length} route${routesWithout.length === 1 ? "" : "s"} with fewer than ${minRoute} journey${minRoute === 1 ? "" : "s"}`);
  if (minControl !== null && summary.exercisedPct < minControl) failures.push(`${summary.exercisedPct}% of required controls exercised, below ${minControl}%`);
  if (unknown.length) failures.push(`no page called ${unknown.join(", ")}`);
  const raw = (only ? atlas.rawTargets.filter((r) => r.suggest && ids.includes(r.suggest.split(".")[0])) : atlas.rawTargets).filter((r) => r.suggest);
  return { ok: !failures.length, failures, summary, routesWithoutJourney: routesWithout, pages: perPage, rawShouldBeRefs: raw, generated: atlas.generated, revision: atlas.revision };
}
