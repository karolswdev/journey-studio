// Everything a served Studio needs, gathered into one folder: the journeys, the pictures, the project's own documents
// and captures, and its recent history. Files keep their places relative to one another, so the config reads them
// exactly as it does in the project. People, threads and anything a run left half-done stay behind.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createReference } from "./reference.mjs";
import { createRuns, FILM_FILE } from "./runs.mjs";

export const BUNDLE = "bundle.json";

/** Every file under a folder, dotfiles left out. */
function under(dir, keep = () => true) {
  const out = [];
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...under(full, keep));
    else if (e.isFile() && keep(full)) out.push(full);
  }
  return out;
}

/** The config and the project's own modules it imports, so it loads the same way somewhere else. */
function withImports(file, seen = new Set()) {
  if (seen.has(file) || !existsSync(file)) return seen;
  seen.add(file);
  if (!/\.(mjs|js|cjs)$/.test(file)) return seen;
  const source = readFileSync(file, "utf8");
  for (const m of source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g)) {
    const target = path.resolve(path.dirname(file), m[1]);
    if (/\.d\.[cm]?ts$/.test(target)) continue; // a type named in a comment, not code
    for (const candidate of [target, target + ".mjs", target + ".js", path.join(target, "index.mjs"), path.join(target, "index.js")])
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        withImports(candidate, seen);
        break;
      }
  }
  return seen;
}

/** The folder a pattern like "evidence/ios-*" stands for today, the same way the Studio reads it. */
function resolved(config, given) {
  const full = path.resolve(config.root, String(given ?? ""));
  if (!full.includes("*")) return existsSync(full) ? full : null;
  const parent = path.dirname(full.slice(0, full.indexOf("*") + 1)), rest = full.slice(parent.length + 1).split(path.sep);
  const pattern = new RegExp("^" + rest[0].split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
  let names = [];
  try {
    names = readdirSync(parent).filter((n) => pattern.test(n)).sort();
  } catch {}
  const hit = names.length ? path.join(parent, names.at(-1), ...rest.slice(1)) : null;
  return hit && existsSync(hit) ? hit : null;
}

/**
 * @param out   The folder to write. It must be empty, missing, or an earlier bundle (which is replaced).
 * @param runs  How many of each journey's latest runs to take along, with their pictures. Default 5.
 * @param films Take the runs' films along too. Default false: a film is many times the size of its run's pictures.
 */
export async function bundle(config, out, { runs: kept = 5, films = false } = {}) {
  const target = path.resolve(out);
  if (!config.file) throw Object.assign(new Error("A bundle needs a journey.config.mjs: it is what the served Studio reads."), { expected: true });
  if (existsSync(target) && readdirSync(target).length && !existsSync(path.join(target, BUNDLE)))
    throw Object.assign(new Error(`${target} has other things in it. Choose an empty folder, or one holding an earlier bundle.`), { expected: true });
  if (target === config.root || config.root.startsWith(target + path.sep)) throw Object.assign(new Error("Write the bundle somewhere outside the project folder it is made from."), { expected: true });

  const files = new Set(withImports(config.file));
  const take = (list) => list.forEach((f) => files.add(f));
  const data = config.dataPath;
  const inTarget = (f) => f === target || f.startsWith(target + path.sep);

  // The journeys, their page definitions, starting points and the Studio's own notes on captures.
  take(under(config.journeysPath));

  // Pictures and what was read from the app. Scans made only to check, half-made test data and the trash stay behind.
  // On a fresh checkout that only ran `pages check`, its look at every page is the newest there is: it stands in
  // for the Studio's own scans, under their name.
  const renamed = new Map();
  if (!under(path.join(data, "pages")).length) for (const f of under(path.join(data, "pages-check"))) (files.add(f), renamed.set(f, path.join(data, "pages", path.relative(path.join(data, "pages-check"), f))));
  for (const name of existsSync(data) ? readdirSync(data) : []) {
    const isDir = statSync(path.join(data, name)).isDirectory();
    if (isDir && (name === "shots" || (/^pages(-|$)/.test(name) && name !== "pages-check"))) take(under(path.join(data, name)));
    else if (["pages-found.json", "style.json"].includes(name)) files.add(path.join(data, name));
  }
  const store = createRuns(config);
  const byJourney = new Map();
  for (const r of await store.list({ limit: 100000 })) {
    if (r.status === "running" || r.status === "queued") continue;
    const mine = byJourney.get(r.journey) ?? byJourney.set(r.journey, []).get(r.journey);
    if (mine.length < kept) mine.push(r.id);
  }
  // A run's film stays behind unless asked for; its record then says it has none, so the served Studio offers none.
  const filmless = new Set();
  for (const ids of byJourney.values())
    for (const id of ids)
      take(
        under(path.join(data, "runs", id), (f) => {
          if (films || !FILM_FILE.test(path.basename(f))) return true;
          filmless.add(path.join(data, "runs", id, "run.json"));
          return false;
        }),
      );

  // What the project wrote itself, where the config says it is.
  const ref = config.reference ?? {};
  for (const d of ref.docs ?? []) {
    const f = path.resolve(config.root, String(d.file ?? ""));
    if (existsSync(f)) files.add(f);
  }
  for (const b of [ref.briefs ?? []].flat()) {
    const dir = resolved(config, typeof b === "string" ? b : b.dir);
    const match = new RegExp(typeof b === "string" || !b.match ? "\\.md$" : b.match);
    if (dir) take(readdirSync(dir).filter((n) => n.endsWith(".md") && match.test(n)).map((n) => path.join(dir, n)));
  }
  for (const g of ref.captures ?? []) {
    const dir = resolved(config, g.dir);
    if (dir) take(readdirSync(dir).filter((n) => /\.(png|jpe?g|webp)$/i.test(n)).map((n) => path.join(dir, n)));
    if (g.titles && existsSync(path.resolve(config.root, g.titles))) files.add(path.resolve(config.root, g.titles));
    const notes = g.notes ? resolved(config, g.notes) : null;
    if (notes) take(readdirSync(notes).filter((n) => /\.(md|txt|ya?ml)$/i.test(n)).map((n) => path.join(notes, n)));
  }

  // One folder that holds them all, so "../docs" in the config still means what it meant.
  const all = [...files].filter((f) => !inTarget(f));
  let base = config.root;
  for (const f of all) while (!(f + path.sep).startsWith(base + path.sep)) base = path.dirname(base);

  if (existsSync(path.join(target, BUNDLE))) await fs.rm(target, { recursive: true, force: true });
  await fs.mkdir(target, { recursive: true });
  let bytes = 0;
  for (const f of all) {
    const to = path.join(target, path.relative(base, renamed.get(f) ?? f));
    await fs.mkdir(path.dirname(to), { recursive: true });
    if (filmless.has(f)) {
      const run = JSON.parse(await fs.readFile(f, "utf8"));
      delete run.film;
      const text = JSON.stringify(run, null, 1);
      await fs.writeFile(to, text);
      bytes += Buffer.byteLength(text);
      continue;
    }
    await fs.copyFile(f, to);
    bytes += statSync(f).size;
  }
  const cwd = path.relative(base, config.root) || ".";
  // A served Studio has no git to ask, so what changed lately is written down now.
  const changes = await createReference(config).changes(60, { live: true });
  const dataTo = path.join(target, cwd, path.relative(config.root, data));
  await fs.mkdir(dataTo, { recursive: true });
  if (changes.git) await fs.writeFile(path.join(dataTo, "changes.json"), JSON.stringify({ ...changes, pending: [], at: Date.now() }));
  const journeys = all.filter((f) => f.endsWith(".journey.json")).length;
  await fs.writeFile(path.join(target, BUNDLE), JSON.stringify({ name: config.name, cwd, at: Date.now(), journeys, files: all.length }, null, 2) + "\n");
  return { target, cwd, files: all.length, bytes, journeys, runs: [...byJourney.values()].flat().length, history: changes.git ? changes.commits.length : null };
}

/** Where a bundle's project folder is, given the folder the bundle was written to. Null when it is not a bundle. */
export function bundleRoot(dir) {
  try {
    const b = JSON.parse(readFileSync(path.join(dir, BUNDLE), "utf8"));
    const root = path.resolve(dir, String(b.cwd ?? "."));
    return root === dir || root.startsWith(dir + path.sep) ? root : null;
  } catch {
    return null;
  }
}
