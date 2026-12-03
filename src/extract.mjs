// Page definitions without the Studio open: `journey-studio pages scan` writes them from the running app, and
// `journey-studio pages check` says whether the app still holds what they name. Both read the app the way a
// person does, by role and by name, so an app gets its definitions for free by following three rules:
//   1. every control has a name that says what it does;
//   2. a button that opens a dialog or menu announces it (aria-haspopup);
//   3. where the label cannot be a name ("1", "+"), the control carries an id (data-testid by default).
import { answers, declareAll, defOf, discoverRoutes, excluded, observations, overview, pathOf, poorName } from "./pages.mjs";
import { createScans, scan, scannable } from "./scan.mjs";

/** The other sizes the project wants its pages pictured at (`pages.sizes`): browser sizes it has, the first aside. */
export const otherSizes = (config) => {
  const [first, ...rest] = Object.keys(config.viewports ?? {});
  return [...new Set([config.pages?.sizes ?? []].flat().map(String))].filter((id) => id !== first && rest.includes(id) && (config.viewports[id].platform ?? "web") === "web");
};
/** Where the pictures at one of those sizes are kept: apart, because they are for looking at and never for definitions. */
export const sizeScans = (config, id) => createScans(config, `pages-${id}`);

/**
 * Pictures every page again at each other size. One starting point is enough here (the last, which is the fullest
 * by convention): at one address the later picture replaces the earlier anyway.
 */
export async function scanSizes(config, pw, ctx, { browser, setup, workers = 1, onProgress, signal } = {}) {
  const failed = [];
  let looked = 0;
  const sizes = otherSizes(config);
  if (!sizes.length) return { looked, failed, sizes };
  const todo = await plan(config, ctx, { all: true });
  for (const id of sizes) {
    if (signal?.aborted) break;
    const store = sizeScans(config, id);
    await store.clear();
    const result = await scan(config, pw, { routes: todo.routes, wanted: todo.wanted, replay: todo.replay, workers, setup, viewport: id, browser, scans: store, onProgress, signal });
    looked += result.done;
    failed.push(...result.failed.map((f) => ({ ...f, route: `${f.route} (${config.viewports[id].label ?? id})` })));
  }
  return { looked, failed, sizes };
}

/** What a scan should open: the pages nothing has looked at yet, or (all) every page there is. */
export async function plan(config, ctx, { all = false, routes: asked, open = false } = {}) {
  const view = await overview(config, ctx);
  const listed = await discoverRoutes(config).catch(() => []);
  const known = [...new Set([...listed, ...[...view.pages, ...view.proposals].map((p) => p.route).filter(Boolean)])].filter((r) => !excluded(config, r));
  // Where journeys begin is an address known to work, and it may select a state no route has by itself
  // ("/inventory/fridge?view=list"). Each is looked at too, unless it already has been.
  // An address written with a named value ("/invite?code={{invite.code}}") exists only in its own journey's starting
  // data, which a scan does not look with: that page is pictured by the journey's run.
  const had = new Set((await ctx.scans.list()).map((sc) => sc.route));
  const starts = Array.isArray(asked) || open ? [] : [...new Set((await ctx.store.summaries()).map((j) => j.start).filter((a) => typeof a === "string" && a.startsWith("/") && a.includes("?") && !a.includes("{{") && !excluded(config, pathOf(a)) && (all || !had.has(a))))];
  const routes = [...(Array.isArray(asked) ? asked : all ? known : view.unvisited.filter((u) => !u.to).map((u) => u.route)), ...starts].filter((r) => typeof r === "string" && r.startsWith("/") && (open || scannable(r.split("?")[0])));
  // Pages that need a real id in their address: reached by a link seen elsewhere, or the example the config gives.
  const wanted = open ? [] : all ? known.filter((r) => r.includes("/:")) : view.unvisited.filter((u) => !u.scannable).map((u) => u.route);
  // Dialogs behind a plain button, opened before by someone pointing at the button (not the ones a scan opens by itself).
  const replay = all && !open ? (await ctx.scans.list()).filter((sc) => sc.opener && sc.pointed).map((sc) => ({ route: sc.route, opener: sc.opener })) : [];
  // Nothing lists this app's pages, so they are found by following its links.
  const crawl = !open && !Array.isArray(asked) && !listed.length ? { from: "/" } : null;
  return { routes, wanted, replay, crawl };
}

/** "kitchen", "kitchen:empty" or "none" → what a journey would carry as its starting data. Asked for on the command line, or set in the config (pages.setup), or else the first there is. */
export function setupRefs(config, flag) {
  const ids = Object.keys(config.setups ?? {});
  const given = typeof flag === "string" ? flag.split(",") : config.pages?.setup !== undefined ? [config.pages.setup].flat() : ids.slice(0, 1);
  const names = given.map((s) => String(s).trim()).filter(Boolean);
  if (!names.length) return [undefined];
  return names.map((n) => {
    if (n === "none") return undefined;
    const [use, preset] = n.split(":");
    if (!config.setups[use]) throw Object.assign(new Error(`There is no starting data called "${use}" in journey.config.mjs. There is: ${ids.join(", ") || "none"}.`), { expected: true });
    return { use, preset: preset ?? Object.keys(config.setups[use].presets ?? {})[0] };
  });
}

/** Looks at the app and writes a definition for every page, dialog and menu that has none. */
export async function scanPages(config, pw, ctx, { browser, setups = [undefined], all = false, add = false, workers = 1, onProgress, sizes = all } = {}) {
  const failed = [];
  let looked = 0;
  // Looking at everything again starts from no pictures at all, so nothing seen once and since gone is kept.
  // What is remembered is only which plain buttons someone pointed at.
  const first = all ? await plan(config, ctx, { all }) : null;
  if (first) await ctx.scans.clear();
  for (const setup of setups) {
    const todo = first ? { ...(await plan(config, ctx, { all })), routes: first.routes, wanted: first.wanted, replay: first.replay } : await plan(config, ctx, { all });
    if (!todo.routes.length && !todo.wanted.length && !todo.crawl) continue;
    const result = await scan(config, pw, { ...todo, workers, setup, browser, scans: ctx.scans, onProgress });
    looked += result.done;
    failed.push(...result.failed);
  }
  if (sizes) {
    const other = await scanSizes(config, pw, ctx, { browser, setup: setups.at(-1), workers, onProgress });
    looked += other.looked;
    failed.push(...other.failed);
  }
  const before = new Set((await ctx.pages.list()).map((p) => p.id));
  await declareAll(config, ctx);
  let view = await overview(config, ctx);
  const made = view.pages.filter((p) => !before.has(p.id));
  // What an existing definition does not name yet is only added when asked: a file someone tends is theirs.
  const grown = [];
  if (add) {
    for (const p of view.pages.filter((x) => before.has(x.id) && !x.problem && x.more.length)) {
      await ctx.pages.write(p.id, defOf({ ...p, elements: [...p.elements, ...p.more] }));
      grown.push({ id: p.id, added: p.more.map((e) => e.id) });
    }
    if (grown.length) view = await overview(config, ctx);
  }
  return { looked, failed, made, grown, unnamed: view.pages.reduce((n, p) => n + p.more.length, 0), view };
}

/**
 * Looks at every page again and says which named elements are gone. Only what was seen now counts: pictures from this
 * look, and the pictures of the journeys as they last ran. Nothing is written to the definitions.
 */
export async function checkPages(config, pw, ctx, { browser, setups = [undefined], fresh, workers = 1, onProgress } = {}) {
  await fresh.clear();
  const failed = [];
  // The known openers come from the Studio's own pictures; the look itself is kept apart from them.
  const replay = (await ctx.scans.list()).filter((sc) => sc.opener && sc.pointed).map((sc) => ({ route: sc.route, opener: sc.opener }));
  const now = { ...ctx, scans: fresh };
  for (const setup of setups) {
    const todo = await plan(config, { ...now, scans: { list: async () => [] } }, { all: true });
    const result = await scan(config, pw, { ...todo, replay, workers, setup, browser, scans: fresh, onProgress });
    failed.push(...result.failed);
  }
  const view = await overview(config, now);
  const gone = [], unreached = [], broken = [];
  let elements = 0, found = 0;
  for (const p of view.pages) {
    if (p.problem) {
      broken.push({ id: p.id, problem: p.problem });
      continue;
    }
    elements += p.elements.length;
    if (!p.thumb) {
      if (p.route !== "/*" || p.elements.length) unreached.push({ id: p.id, name: p.name, kind: p.layer?.kind ?? "page", route: p.route });
      continue;
    }
    for (const e of p.elements) {
      if (e.state === "seen") found++;
      else if (!e.optional) gone.push({ ref: `${p.id}.${e.id}`, page: p.name, name: e.name, locator: e.locator });
    }
  }
  return { ok: !gone.length && !broken.length, definitions: view.pages.length, elements, found, gone, unreached, broken, failed, undeclared: view.proposals.map((p) => ({ id: p.id, name: p.name, kind: p.layer?.kind ?? "page", route: p.route })), advice: await advise(config, now, { view, replay }) };
}

/** Where the app breaks the three rules, so that a scan could not have named something by itself. */
export async function advise(config, ctx, { view, replay = null } = {}) {
  const { obs } = await observations({ ...ctx, config });
  view ??= await overview(config, ctx);
  const fresh = obs.filter((o) => o.fresh);
  const once = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()];
  // 1. A control that can only be found by where it sits in the markup has no name.
  const nameless = once(fresh.flatMap((o) => o.raw.filter((a) => a.unnamed && !a.data).map((a) => ({ at: o.address, role: a.role ?? null, css: a.locators?.find((l) => l.css)?.css ?? "" }))), (x) => `${x.at} ${x.role} ${x.css}`);
  // 3. A label that is not a name, on a control with no id to go by instead.
  const unclear = once(fresh.flatMap((o) => o.acts.filter((a) => a.locator.nth === undefined && a.locator.testId === undefined && a.role !== "link" && poorName(a.name)).map((a) => ({ at: o.address, role: a.role ?? null, name: a.name }))), (x) => `${x.role} ${x.name}`);
  // 2. A dialog that only opened because someone pointed at its button: the button does not say what it does.
  const openers = replay ?? (await ctx.scans.list()).filter((sc) => sc.opener && sc.pointed).map((sc) => ({ route: sc.route, opener: sc.opener }));
  const silent = once(openers, (r) => JSON.stringify(r.opener))
    .filter((r) => !fresh.some((o) => o.raw.some((a) => a.popup && answers(a, r.opener))) && fresh.some((o) => o.raw.some((a) => answers(a, r.opener))))
    .map((r) => ({ at: r.route, role: r.opener.role ?? null, name: r.opener.name ?? r.opener.label ?? r.opener.text ?? r.opener.testId ?? "" }));
  // A page that needs a real id and has no link leading to it cannot be opened at all.
  const closed = view.unvisited.filter((u) => !u.scannable).map((u) => u.route);
  return { nameless, unclear, silent, closed };
}
