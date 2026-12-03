// Looking at every page of the app once, so each can be declared without waiting for a journey to pass through it.
// A scan opens a route with the chosen starting data, takes its picture and maps what is on it.
// The only thing it clicks by itself is a control that announces a menu or dialog (aria-haspopup), to picture what
// opens. Any other control is clicked only when a person points at it and asks what it opens.
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { excluded, matchRoute, pathOf } from "./pages.mjs";
import { runJourney } from "./runner.mjs";

const keyOf = (route) => route.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "home";

export function createScans(config, folder = "pages") {
  const dir = path.join(config.dataPath, folder);
  return {
    /** Forgets every picture, so what is listed afterwards was all seen from here on. */
    clear: () => fs.rm(dir, { recursive: true, force: true }),
    async save(route, { buffer, map, url, opener, pointed, variant }) {
      await fs.mkdir(dir, { recursive: true });
      // One picture per page and per kind of visitor, so the signed-in page does not overwrite the signed-out one.
      const key = keyOf(route) + (map?.who ? "--" + keyOf(map.who) : "") + (map?.layer ? "--" + keyOf(map.layer.name || map.layer.role) : "") + (variant ? "--" + keyOf(variant) : "");
      await fs.writeFile(path.join(dir, key + ".jpg"), buffer);
      await fs.writeFile(path.join(dir, key + ".json"), JSON.stringify({ route, url, at: Date.now(), file: key + ".jpg", map: map ?? null, ...(opener ? { opener } : {}), ...(pointed ? { pointed: true } : {}) }));
    },
    async list() {
      let names = [];
      try {
        names = (await fs.readdir(dir)).filter((n) => n.endsWith(".json"));
      } catch {}
      const out = [];
      for (const n of names) {
        try {
          out.push(JSON.parse(await fs.readFile(path.join(dir, n), "utf8")));
        } catch {}
      }
      return out;
    },
    path(name) {
      if (!/^[\w-]+\.jpg$/.test(name)) return null;
      const p = path.join(dir, name);
      return existsSync(p) ? p : null;
    },
  };
}

/** Routes with a parameter cannot be opened without knowing a real value for it. */
export const scannable = (route) => !/[:*]/.test(route);

/** "/orders/1001" is one of many pages of the same kind: "/orders/:id". */
export const shapeOf = (pathname) => pathname.split("/").map((s) => (/^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(s) || /^[0-9a-f]{16,}$/i.test(s) ? ":id" : s)).join("/");

/**
 * @param viewport  One of the config's sizes, to picture the pages at it. Without one, the first: the size definitions are made from.
 */
export async function scan(config, pw, { routes, wanted = [], replay = [], crawl = null, workers = 1, setup, viewport, browser, scans, open: asked, onProgress = () => {}, signal }) {
  const failed = [];
  let done = 0;
  /** Popups already opened once, so the account menu is not opened again on every page. */
  const opened = new Map();
  const cut = (config.pages?.offline ?? []).map(String);
  const look = async (route, steps) => {
    const got = {};
    const run = await runJourney(config, pw, {
      id: "pages/scan",
      journey: { name: `Scan ${route}`, start: route, ...(setup ? { setup } : {}), ...(viewport ? { viewport } : {}), steps },
      browser,
      saveFrame: async (name, buffer) => void (got[name] = buffer),
      saveMap: async (key, m) => void (got[key] = m),
      signal,
      waitForControls: 8000,
      offline: cut.some((r) => matchRoute(r, pathOf(route) ?? route)),
    });
    return { run, got };
  };
  /** Clicks one control on a fresh page and keeps the picture when something opened on top. */
  const clicked = new Set();
  const behind = async (route, how, said = {}, pointed = false) => {
    clicked.add(`${route} ${JSON.stringify(how)}`);
    const click = { id: "open", action: "click", target: how };
    let open = await look(route, [click]).catch(() => null);
    if (open?.run.status !== "passed") return String(open?.run.error?.message ?? "It could not be clicked.").split("\n")[0];
    if (!open.got.open?.layer) {
      // A dialog that is still loading or sliding in when the click returns: look again, waiting for it to show.
      const wait = { id: "open", action: "expect", expect: [{ id: "shown", type: "visible", target: { css: "[role=dialog], [role=alertdialog], [aria-modal=true], [role=menu], [role=listbox]" } }] };
      const again = await look(route, [{ ...click, id: "click" }, wait]).catch(() => null);
      if (again?.run.status === "passed") open = again;
    }
    const layer = open.got.open;
    if (!layer?.layer || !open.got["open.jpg"]) return "Nothing opened on top of the page.";
    // The page it opened on is kept too, so the dialog has somewhere to belong even on an address not seen before.
    if (open.got["start.jpg"] && open.got.start && !open.got.start.layer) await scans.save(route, { buffer: open.got["start.jpg"], map: open.got.start, url: open.run.start?.url ?? route });
    await scans.save(route, { buffer: open.got["open.jpg"], map: layer, url: open.run.steps?.at(-1)?.url ?? route, opener: how, pointed });
    said.name = `${layer.layer.role ?? ""} ${layer.layer.name || layer.act.filter((x) => x.inLayer).map((x) => x.name).slice(0, 6).join("|")}`;
    return null;
  };
  /** Opens one address, keeps its picture under the route it is a page of, and opens what announces itself. */
  const visit = async (route, address = route, variant) => {
    let { run, got } = await look(address, []);
    // A page that is being built for the first time (a dev server's cold compile) can outlast one wait: it gets a second.
    if (run.status !== "passed" && /timeout/i.test(run.error?.message ?? "") && !signal?.aborted) ({ run, got } = await look(address, []));
    const map = got.start;
    if (run.status === "passed" && got["start.jpg"]) await scans.save(route, { buffer: got["start.jpg"], map, url: run.start?.url ?? address, variant });
    else failed.push({ route, message: String(run.error?.message ?? "No picture was taken.").split("\n")[0] });
    for (const a of map?.act ?? []) {
      const how = a.popup && a.locators?.[0];
      if (!how || how.css !== undefined || signal?.aborted) continue;
      // A control named after the data itself (a household's own name) is an example, not part of the app.
      const inRow = how.within !== undefined || how.nth !== undefined;
      if (a.data && !inRow) continue;
      // "Edit" on every card of a list opens the same dialog: it is opened once, from the first card that has it.
      const { nth: _n, within: _w, ...plain } = how;
      const key = `${map.who ?? ""} ${JSON.stringify(inRow ? plain : how)}`;
      // The account menu is the same on every page; "Edit layout" opens a different dialog on each. A control is
      // tried on two pages: when both times the same thing opened, it is not opened again.
      const seen = opened.get(key) ?? opened.set(key, { pages: new Set(), tries: [] }).get(key);
      if (seen.pages.has(route)) continue;
      // Other windows may be in the middle of those two tries: what they find is waited for, not guessed. (Guessing
      // "the same" while both were still open skipped the third page's own dialog, now and then.)
      if (seen.tries.length >= 2 && new Set(await Promise.all(seen.tries.slice(0, 2))).size <= 1) continue;
      if (seen.pages.has(route)) continue;
      seen.pages.add(route);
      const got = {};
      const trying = behind(address, how, got).then(() => got.name ?? "", () => "");
      seen.tries.push(trying);
      await trying;
    }
    return map;
  };
  /** Several pages are looked at at once: each look has its own browser window and its own starting data. */
  const each = async (list, fn) => {
    let i = 0;
    await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, list.length)) }, async () => {
      while (i < list.length && !signal?.aborted) await fn(list[i++]);
    }));
  };
  await each(routes, async (route) => {
    try {
      if (asked) {
        const why = await behind(route, asked, {}, true);
        if (why) failed.push({ route, message: why });
      } else await visit(route);
    } catch (error) {
      failed.push({ route, message: String(error.message).split("\n")[0] });
    }
    onProgress({ done: ++done, total: routes.length, failed });
  });
  // Pages that need a real id in their address are reached through a link to them that was seen on another page,
  // or at the address the config gives as an example. One such page may hold the link to the next, so this repeats.
  const examples = config.pages?.examples ?? {};
  for (let left = asked ? [] : [...wanted], moved = true; left.length && moved && !signal?.aborted; ) {
    moved = false;
    const links = (await scans.list()).flatMap((sc) => (sc.map?.act ?? []).map((a) => a.href).filter(Boolean));
    for (const route of [...left]) {
      // Two of them where there are two, so that what belongs to one order can be told from what every order page has.
      // The address is kept as the link gave it: its query can be what opens something ("?review=base").
      const found = [examples[route], ...links.filter((h) => matchRoute(route, pathOf(h) ?? ""))].filter(Boolean);
      const addresses = [found[0], found.find((h) => pathOf(h) !== pathOf(found[0]))].filter(Boolean);
      if (!addresses.length || signal?.aborted) continue;
      left.splice(left.indexOf(route), 1);
      moved = true;
      for (const [i, address] of addresses.entries()) {
        try {
          await visit(route, address, i ? address : undefined);
        } catch (error) {
          failed.push({ route, message: String(error.message).split("\n")[0] });
        }
      }
    }
  }
  // Dialogs behind a plain button that someone pointed at before: the same button is clicked again.
  await each(asked ? [] : replay, async (r) => {
    if (clicked.has(`${r.route} ${JSON.stringify(r.opener)}`)) return;
    await behind(r.route, r.opener, {}, true).catch(() => {});
  });
  // With no list of the app's pages to go by, the app is walked the way a visitor would: by its links.
  if (crawl && !asked) {
    const had = await scans.list();
    const seen = new Map();
    const count = (route) => seen.set(route, (seen.get(route) ?? 0) + 1);
    // One look at a page; two at a page of many ("/orders/:id"), to tell what is the order's from what is the page's.
    const enough = (route) => (seen.get(route) ?? 0) >= (route.includes("/:") ? 2 : 1);
    for (const sc of had) if (!sc.opener) count(pathOf(sc.route) ?? sc.route);
    // Links on pages already pictured count too, so a second scan carries on where the first stopped.
    const queue = [...new Set([crawl.from ?? "/", ...had.flatMap((sc) => (sc.map?.act ?? []).map((a) => a.href && pathOf(a.href)).filter(Boolean))])];
    const visited = new Set(had.map((sc) => pathOf(sc.url)));
    for (let n = 0; queue.length && n < (crawl.limit ?? 60) && !signal?.aborted; ) {
      const address = queue.shift(), route = shapeOf(address);
      if (n && (enough(route) || visited.has(address))) continue;
      const again = !!seen.get(route);
      count(route);
      visited.add(address);
      n++;
      try {
        const map = await visit(route, address, again && address !== route ? address : undefined);
        for (const a of map?.act ?? []) {
          const to = a.href && pathOf(a.href);
          if (to && !visited.has(to) && !queue.includes(to) && !enough(shapeOf(to)) && !excluded(config, to)) queue.push(to);
        }
      } catch (error) {
        failed.push({ route, message: String(error.message).split("\n")[0] });
      }
      onProgress({ done: ++done, total: done + queue.length, failed });
    }
  }
  return { done, total: Math.max(done, routes.length), failed };
}
