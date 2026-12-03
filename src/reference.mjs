// Material a project already has, shown in the Studio as it is: journeys described in Markdown before anyone
// recorded them (briefs), and pictures of screens taken elsewhere (a phone app's captures) with their titles and
// notes. Nothing is copied or converted; the files stay where the project keeps them.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const PARTS = /-(base|lower|top|bottom|scrolled|upper|full|\d)$/i;

/** "evidence/ios-*" is the last folder, by name, that matches: the newest when names carry a date. */
function folder(config, given) {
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

const read = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Where the Studio keeps notes on captures when the project names no folder for them. */
const ownNotes = (config, group) => path.join(config.journeysPath, "screens", group);

/** A note kept beside a capture: a Markdown or text file, or the `notes:` block of a small YAML file. */
function noteIn(dir, id) {
  if (!dir) return "";
  for (const ext of [".md", ".txt"]) {
    const text = read(path.join(dir, id + ext));
    if (text) return text.trim().slice(0, 4000);
  }
  const yml = read(path.join(dir, id + ".yml")) ?? read(path.join(dir, id + ".yaml"));
  if (!yml) return "";
  const block = /^notes:\s*[|>]-?\s*\n((?:[ \t]+.*\n?|\s*\n)+)/m.exec(yml);
  if (block) return block[1].split("\n").map((l) => l.replace(/^[ \t]+/, "")).join("\n").trim().slice(0, 4000);
  return (/^notes:\s*(.+)$/m.exec(yml)?.[1] ?? "").replace(/^["']|["']$/g, "").trim();
}

export function createReference(config) {
  const ref = config.reference ?? {};
  const groups = () =>
    (ref.captures ?? []).map((g) => {
      const dir = folder(config, g.dir);
      const notes = g.notes ? folder(config, g.notes) : null;
      let titles = {};
      try {
        titles = g.titles ? JSON.parse(readFileSync(path.resolve(config.root, g.titles), "utf8")) : {};
      } catch {}
      let names = [];
      try {
        names = dir ? readdirSync(dir).filter((n) => /\.(png|jpe?g|webp)$/i.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [];
      } catch {}
      // "21-inventory-base.png" and "21-inventory-lower.png" are two looks at one screen.
      const items = new Map();
      for (const name of names) {
        const stem = name.replace(/\.[a-z]+$/i, ""), part = PARTS.exec(stem)?.[1] ?? "", id = part ? stem.slice(0, -part.length - 1) : stem;
        const item = items.get(id) ?? items.set(id, { id, name: String(titles[id] ?? id.replace(/^\d+-/, "").replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase())), parts: [], notes: noteIn(notes, id) || noteIn(ownNotes(config, slug(g.title ?? "captures")), id) }).get(id);
        item.parts.push({ label: part || "full", file: name });
      }
      return { id: slug(g.title ?? "captures"), title: String(g.title ?? "Captures"), dir, problem: dir ? undefined : `No folder matches ${g.dir}.`, items: [...items.values()] };
    });
  const briefs = () =>
    [ref.briefs ?? []].flat().flatMap((b) => {
      const dir = folder(config, typeof b === "string" ? b : b.dir);
      const match = new RegExp(typeof b === "string" || !b.match ? "\\.md$" : b.match);
      let names = [];
      try {
        names = dir ? readdirSync(dir).filter((n) => n.endsWith(".md") && match.test(n)).sort() : [];
      } catch {}
      return names.map((n) => {
        const text = read(path.join(dir, n)) ?? "";
        const title = (/^#\s+(.+)$/m.exec(text)?.[1] ?? n.replace(/\.md$/, "")).trim();
        const summary = (text.replace(/^#.*$/m, "").split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^(#|```|\||-|\*|>)/.test(p)) ?? "").replace(/\s+/g, " ").replace(/\*+|`/g, "").slice(0, 260);
        return { id: n.replace(/\.md$/, ""), title, summary, file: path.relative(config.root, path.join(dir, n)), text, diagram: /```mermaid/.test(text) };
      });
    });
  return {
    captures: groups,
    briefs,
    /** Writes a capture's note as `<id>.md` in the project's notes folder (or the Studio's own), where it is read first. */
    async saveNote(group, id, text) {
      const g = groups().find((x) => x.id === group);
      if (!g?.items.some((i) => i.id === id)) throw Object.assign(new Error("That capture is not there any more."), { status: 404 });
      const given = (ref.captures ?? []).find((c) => slug(c.title ?? "captures") === group)?.notes;
      const dir = (given && folder(config, given)) || ownNotes(config, group);
      const { mkdir, writeFile, rm } = await import("node:fs/promises");
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, id + ".md");
      if (String(text ?? "").trim()) await writeFile(file, String(text).trim().slice(0, 4000) + "\n");
      else await rm(file, { force: true });
      return path.relative(config.root, file);
    },
    /** What changed lately in the journeys, definitions, starting points and the project's own reference files. */
    async changes(days = 60, { live = false } = {}) {
      // Where git or the history is not there (a served Studio), what `journey-studio bundle` wrote down is shown.
      const baked = () => {
        try {
          const b = JSON.parse(readFileSync(path.join(config.dataPath, "changes.json"), "utf8"));
          return { git: true, commits: b.commits.filter((c) => c.at > Date.now() - days * 864e5), pending: [], bakedAt: b.at };
        } catch {
          return null;
        }
      };
      if (config.server?.readOnly && !live) return baked() ?? { git: false, commits: [], pending: [] };
      const { execFile } = await import("node:child_process");
      const git = (args) => new Promise((resolve) => execFile("git", args, { cwd: config.root, maxBuffer: 8 << 20 }, (error, out) => resolve(error ? null : out)));
      const briefDirs = [ref.briefs ?? []].flat().map((b) => folder(config, typeof b === "string" ? b : b.dir)).filter(Boolean);
      const paths = [config.journeysPath, ...briefDirs, ...(ref.docs ?? []).map((d) => path.resolve(config.root, d.file))];
      const log = await git(["log", `--since=${days}.days`, "--date=unix", "--name-status", "--format=%x01%h%x02%ad%x02%an%x02%s", "--", ...paths]);
      if (log === null) return (!live && baked()) || { git: false, commits: [], pending: [] };
      const top = ((await git(["rev-parse", "--show-toplevel"])) ?? "").trim();
      // Both ends as the disk really names them: git answers with links resolved, the project folder may be reached through one.
      const real = (dir) => {
        try {
          return realpathSync(dir);
        } catch {
          return dir;
        }
      };
      const here = real(config.root), base = real(top);
      const rel = (f) => path.relative(here, path.resolve(base, f));
      const commits = log.split("\x01").filter(Boolean).map((block) => {
        const [head, ...rest] = block.trim().split("\n");
        const [hash, at, by, subject] = head.split("\x02");
        return { hash, at: Number(at) * 1000, by, subject, files: rest.filter(Boolean).map((l) => l.split("\t")).map(([st, ...f]) => ({ status: st[0], path: rel(f.at(-1)) })) };
      });
      const status = (await git(["status", "--porcelain", "--", ...paths])) ?? "";
      const pending = status.split("\n").filter(Boolean).map((l) => ({ status: l.slice(0, 2).trim()[0] ?? "M", path: rel(l.slice(3).replace(/^"|"$/g, "")) }));
      return { git: true, commits, pending };
    },
    /** The file of one capture, or null when it is not one of them. */
    capturePath(group, name) {
      const g = groups().find((x) => x.id === group);
      return g?.dir && g.items.some((i) => i.parts.some((p) => p.file === name)) ? path.join(g.dir, name) : null;
    },
  };
}
