// Journeys live as files in the project. This is the only place that reads or writes them.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createPages } from "./pages.mjs";
import { countChecks, JourneyError, normalizeJourney, serialize } from "./schema.mjs";

export const EXT = ".journey.json";

export class NotFound extends Error {}
export class Conflict extends Error {}

const rev = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

export function slugify(name) {
  return (
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "journey"
  );
}

/** A journey id is its path under the journeys folder without the extension, e.g. "auth/sign-in". */
export function checkId(id) {
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-_]*(\/[a-z0-9][a-z0-9-_]*)*$/i.test(id) || id.length > 200)
    throw new JourneyError("Use letters, numbers and dashes for the file name.");
  return id;
}

export function createStore(config) {
  const root = config.journeysPath;
  // Journeys are handed out with their named elements resolved; the files keep only the names.
  const pages = createPages(config);
  const trash = path.join(config.dataPath, "trash");
  const file = (id) => path.join(root, ...checkId(id).split("/")) + EXT;
  const listeners = new Set();
  let watcher;
  const own = new Map(); // file -> rev we just wrote, so our own saves don't echo as external edits

  async function walk(dir, prefix = "") {
    const out = [];
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory() && !(prefix === "" && e.name === "pages" && dir === root)) out.push(...(await walk(path.join(dir, e.name), prefix + e.name + "/")));
      else if (e.name.endsWith(EXT)) out.push(prefix + e.name.slice(0, -EXT.length));
    }
    return out;
  }

  async function read(id) {
    const target = file(id); // refuses anything that is not a plain journey path
    let text;
    try {
      text = await fs.readFile(target, "utf8");
    } catch {
      throw new NotFound(`There is no journey "${id}".`);
    }
    const stat = await fs.stat(file(id));
    try {
      return { id, journey: await pages.expand(normalizeJourney(JSON.parse(text))), rev: rev(text), updatedAt: stat.mtimeMs };
    } catch (error) {
      return {
        id,
        journey: { name: id, start: "/", steps: [] },
        rev: rev(text),
        updatedAt: stat.mtimeMs,
        problem: error instanceof SyntaxError ? "This file is not valid JSON." : error.message,
      };
    }
  }

  async function write(id, journey, baseRev) {
    const target = file(id);
    const text = serialize(journey);
    if (baseRev !== undefined && existsSync(target)) {
      const current = rev(await fs.readFile(target, "utf8"));
      if (current !== baseRev && current !== rev(text))
        throw new Conflict("This journey changed on disk since you opened it.");
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = target + "." + process.pid + ".tmp";
    await fs.writeFile(tmp, text);
    await fs.rename(tmp, target);
    own.set(target, rev(text));
    return { id, journey: await pages.expand(JSON.parse(text)), rev: rev(text), updatedAt: Date.now() };
  }

  async function freeId(wanted) {
    let id = checkId(wanted);
    for (let n = 2; existsSync(file(id)); n++) id = `${wanted}-${n}`;
    return id;
  }

  return {
    root,
    pages,
    file,
    read,
    write,
    list: async () => walk(root),
    async summaries() {
      const ids = await walk(root);
      return Promise.all(
        ids.map(async (id) => {
          const { journey, updatedAt, problem } = await read(id);
          return {
            id,
            name: journey.name,
            description: journey.description ?? "",
            tags: journey.tags ?? [],
            folder: id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "",
            viewport: journey.viewport ?? null,
            setup: journey.setup ?? null,
            brief: journey.brief ?? null,
            start: journey.start,
            // The named values it types or expects ({{user.email}}, {{billing.prefill.country}}): keys of its scenario.
            keys: [...new Set([...JSON.stringify([journey.start, journey.steps]).matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((m) => m[1]))],
            steps: journey.steps.length,
            stepIds: journey.steps.map((s) => s.id),
            checks: countChecks(journey),
            // Which steps are proven by at least one check.
            proof: journey.steps.map((s) => (s.expect?.length ?? 0) > 0 || s.action === "expect"),
            updatedAt,
            problem,
          };
        }),
      );
    },
    async create({ name, folder = "", journey }) {
      const clean = folder ? checkId(folder.replace(/^\/+|\/+$/g, "")) + "/" : "";
      const id = await freeId(clean + slugify(name));
      return write(id, { start: "/", steps: [], ...journey, name });
    },
    /** A copy, optionally cut after a step, for "what if they did this instead?" */
    async duplicate(id, { name, upTo } = {}) {
      const src = await read(id);
      const steps = structuredClone(upTo === undefined ? src.journey.steps : src.journey.steps.slice(0, upTo + 1));
      for (const s of steps) {
        delete s.id;
        for (const c of s.expect ?? []) delete c.id;
      }
      const title = name?.trim() || src.journey.name + " copy";
      const folder = id.includes("/") ? id.slice(0, id.lastIndexOf("/") + 1) : "";
      return write(await freeId(folder + slugify(title)), { ...src.journey, name: title, steps });
    },
    async move(id, to) {
      checkId(to);
      if (to === id) return read(id);
      if (existsSync(file(to))) throw new Conflict(`"${to}" already exists.`);
      if (!existsSync(file(id))) throw new NotFound(`There is no journey "${id}".`);
      await fs.mkdir(path.dirname(file(to)), { recursive: true });
      await fs.rename(file(id), file(to));
      return read(to);
    },
    /** Deleting moves the file to the trash so it can be restored. */
    async remove(id) {
      if (!existsSync(file(id))) throw new NotFound(`There is no journey "${id}".`);
      await fs.mkdir(trash, { recursive: true });
      const token = Date.now() + "-" + id.replace(/\//g, "__") + EXT;
      await fs.rename(file(id), path.join(trash, token));
      return { token };
    },
    async restore(token) {
      if (!/^\d+-[\w-]+\.journey\.json$/.test(token)) throw new NotFound("Nothing to restore.");
      const from = path.join(trash, token);
      if (!existsSync(from)) throw new NotFound("Nothing to restore.");
      const id = await freeId(token.replace(/^\d+-/, "").slice(0, -EXT.length).replace(/__/g, "/"));
      await fs.mkdir(path.dirname(file(id)), { recursive: true });
      await fs.rename(from, file(id));
      return read(id);
    },
    /**
     * Tells the Studio when a journey file changes outside it (your editor, a git pull).
     * It compares file times once a second: native file watching is late and noisy on some systems,
     * and this stays cheap for hundreds of files.
     */
    onChange(fn) {
      listeners.add(fn);
      if (!watcher) {
        let known = null;
        const scan = async () => {
          const next = new Map();
          for (const id of await walk(root)) {
            const stat = await fs.stat(file(id)).catch(() => null);
            if (stat) next.set(id, stat.mtimeMs + ":" + stat.size);
          }
          return next;
        };
        let busy = false;
        const tick = async () => {
          if (busy) return;
          busy = true;
          try {
            const next = await scan();
            if (known) {
              const changed = [...new Set([...next.keys(), ...known.keys()])].filter((id) => next.get(id) !== known.get(id));
              if (changed.length) {
                const external = [];
                for (const id of changed) {
                  const f = file(id);
                  const current = next.has(id) ? rev(await fs.readFile(f, "utf8").catch(() => "")) : null;
                  if (!(current && own.get(f) === current)) external.push(id);
                }
                for (const l of listeners) l(external, changed);
              }
            }
            known = next;
          } catch {}
          busy = false;
        };
        tick();
        watcher = setInterval(tick, 1000);
        watcher.unref?.();
      }
      return () => listeners.delete(fn);
    },
    close() {
      clearInterval(watcher);
    },
  };
}
