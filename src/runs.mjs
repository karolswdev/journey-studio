// Run history and the latest captures per journey, kept as plain files under the data folder.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

/** The names a film and its markers are kept under in a run's folder. */
export const FILM_FILE = /^film\.(mp4|webm|json)$/;

const safe = (id) => id.replace(/[^a-z0-9-_]/gi, "__");

export function createRuns(config, { keep = 30 } = {}) {
  const root = path.join(config.dataPath, "runs");
  const shots = path.join(config.dataPath, "shots");
  let index = null; // id -> summary
  let counter = 0;

  const summary = (r) => ({
    // The mark of the journey, scenario and product it ran on: a passing run with the same mark need not be run again.
    fingerprint: r.fingerprint ?? null,
    id: r.id,
    n: r.n,
    journey: r.journey,
    name: r.name,
    viewport: r.viewport,
    status: r.status,
    startedAt: r.startedAt,
    durationMs: r.durationMs,
    by: r.by,
    rerunOf: r.rerunOf,
    error: r.error,
    passed: r.steps?.filter((s) => s.status === "passed").length ?? 0,
    total: r.steps?.filter((s) => s.status !== "skipped" || r.status !== "passed").length ?? 0,
    resumedFrom: r.resumedFrom,
    startStamp: r.startStamp,
    lastFrame: [...(r.steps ?? [])].reverse().find((s) => s.frame)?.frame ?? r.start?.frame ?? null,
    // Said only when there is one, so a run made without them reads exactly as before.
    ...(r.film ? { film: true } : {}),
    ...(r.colorScheme ? { colorScheme: r.colorScheme } : {}),
  });

  // Everyone who asks while the history is still being read waits for the same read, so nobody sees half of it.
  let loading = null;
  const load = () => (loading ??= read());
  async function read() {
    index = new Map();
    let dirs = [];
    try {
      dirs = await fs.readdir(root);
    } catch {}
    for (const d of dirs) {
      try {
        const r = JSON.parse(await fs.readFile(path.join(root, d, "run.json"), "utf8"));
        // A run still marked running belongs to a process that has gone away.
        if (r.status === "running") r.status = "cancelled";
        index.set(r.id, summary(r));
        counter = Math.max(counter, r.n ?? 0);
      } catch {}
    }
    return index;
  }

  const dir = (id) => {
    if (!/^[a-z0-9]{6,24}$/.test(id)) throw new Error("Unknown run.");
    return path.join(root, id);
  };

  async function prune(journey) {
    const mine = [...(await load()).values()].filter((r) => r.journey === journey && !r.pinned).sort((a, b) => b.startedAt - a.startedAt);
    for (const old of mine.slice(keep)) {
      if (pinned.has(old.id)) continue;
      index.delete(old.id);
      await fs.rm(dir(old.id), { recursive: true, force: true });
    }
  }
  const pinned = new Set();

  return {
    root,
    async begin(meta) {
      await load();
      const id = randomBytes(6).toString("hex");
      await fs.mkdir(dir(id), { recursive: true });
      return { id, n: ++counter, ...meta };
    },
    async saveFrame(id, name, buffer) {
      if (!/^[\w-]+\.jpg$/.test(name)) throw new Error("Bad frame name.");
      await fs.writeFile(path.join(dir(id), name), buffer);
    },
    async save(run) {
      // Write then rename, so a reader never sees half a file.
      const file = path.join(dir(run.id), "run.json");
      await fs.writeFile(file + ".tmp", JSON.stringify(run, null, 1));
      await fs.rename(file + ".tmp", file);
      (await load()).set(run.id, summary(run));
      if (run.status !== "running") await prune(run.journey);
    },
    async get(id) {
      try {
        return JSON.parse(await fs.readFile(path.join(dir(id), "run.json"), "utf8"));
      } catch {
        return null;
      }
    },
    async list({ journey, limit = 50 } = {}) {
      return [...(await load()).values()]
        .filter((r) => !journey || r.journey === journey)
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, limit);
    },
    async latestByJourney() {
      const out = {};
      for (const r of [...(await load()).values()].sort((a, b) => a.startedAt - b.startedAt)) if (r.status !== "running") out[r.journey] = r;
      return out;
    },
    /** For each journey, how many of its latest finished runs passed in a row. */
    async streaks() {
      const out = {};
      const broken = new Set();
      for (const r of [...(await load()).values()].sort((a, b) => b.startedAt - a.startedAt)) {
        if (broken.has(r.journey) || r.status === "running" || r.status === "queued" || r.status === "cancelled") continue;
        if (r.status === "passed") out[r.journey] = (out[r.journey] ?? 0) + 1;
        else (broken.add(r.journey), (out[r.journey] ??= 0));
      }
      return out;
    },
    /** Runs referenced by a review thread are kept beyond the history limit. */
    keepForever(ids) {
      for (const id of ids) pinned.add(id);
    },
    /** Where a run's film is written, without its extension. */
    filmOut(id) {
      return path.join(dir(id), "film");
    },
    /** A run's film or its markers, when the file is there. */
    filmPath(id, name) {
      if (!FILM_FILE.test(name ?? "")) return null;
      const p = path.join(dir(id), name);
      return existsSync(p) ? p : null;
    },
    framePath(id, name) {
      if (!/^[\w-]+\.jpg$/.test(name)) return null;
      const p = path.join(dir(id), name);
      return existsSync(p) ? p : null;
    },
    async renameJourney(from, to) {
      for (const r of (await load()).values())
        if (r.journey === from) {
          const full = await this.get(r.id);
          if (!full) continue;
          full.journey = to;
          await fs.writeFile(path.join(dir(r.id), "run.json"), JSON.stringify(full, null, 1));
          r.journey = to;
        }
      if (existsSync(path.join(shots, safe(from)))) await fs.rename(path.join(shots, safe(from)), path.join(shots, safe(to))).catch(() => {});
    },

    // The reference captures shown in the editor: the most recent picture of each step, from a session or a run.
    shots: {
      dir: (journey) => path.join(shots, safe(journey)),
      async read(journey) {
        try {
          return JSON.parse(await fs.readFile(path.join(shots, safe(journey), "shots.json"), "utf8"));
        } catch {
          return { viewport: null, start: null, steps: {} };
        }
      },
      async put(journey, viewport, entries) {
        const d = path.join(shots, safe(journey));
        await fs.mkdir(d, { recursive: true });
        let meta = await this.read(journey);
        if (meta.viewport !== viewport) meta = { viewport, start: null, steps: {} };
        for (const e of entries) {
          const file = (e.step ?? "start") + ".jpg";
          if (e.buffer) await fs.writeFile(path.join(d, file), e.buffer);
          else if (e.from) await fs.copyFile(e.from, path.join(d, file)).catch(() => {});
          // Pictures of the same step with the page scrolled: to reach its control, or to what it saw further down.
          for (const x of e.extra ?? []) if (x.from) await fs.copyFile(x.from, path.join(d, x.file)).catch(() => {});
          const record = { file, at: Date.now(), url: e.url ?? null, box: e.box ?? null, checks: e.checks ?? null, ...(e.scrolled ? { scrolled: e.scrolled } : {}), ...(e.views?.some(Boolean) ? { views: e.views } : {}) };
          if (e.step) meta.steps[e.step] = record;
          else meta.start = record;
        }
        await fs.writeFile(path.join(d, "shots.json"), JSON.stringify(meta));
        return meta;
      },
      /** Element maps for the captures: what could be pointed at on each picture. Kept only while the picture is the same one. */
      async maps(journey) {
        try {
          return JSON.parse(await fs.readFile(path.join(shots, safe(journey), "elements.json"), "utf8"));
        } catch {
          return { start: null, steps: {} };
        }
      },
      async putMaps(journey, maps) {
        const meta = await this.read(journey);
        const old = await this.maps(journey);
        const pick = (key, shot) => {
          const fresh = maps[key];
          if (fresh && shot) return { at: shot.at, ...fresh };
          const kept = key === "start" ? old.start : old.steps?.[key];
          return kept && shot && kept.at === shot.at ? kept : null;
        };
        const out = { start: pick("start", meta.start), steps: {} };
        for (const [id, shot] of Object.entries(meta.steps)) {
          const m = pick(id, shot);
          if (m) out.steps[id] = m;
        }
        await fs.mkdir(path.join(shots, safe(journey)), { recursive: true });
        await fs.writeFile(path.join(shots, safe(journey), "elements.json"), JSON.stringify(out));
      },
      path(journey, name) {
        if (!/^[\w-]+\.jpg$/.test(name)) return null;
        const p = path.join(shots, safe(journey), name);
        return existsSync(p) ? p : null;
      },
    },
  };
}

/** Copies a finished run's frames into the journey's reference captures. */
export async function adoptFrames(runs, config, run) {
  if (run.status === "cancelled" || !run.start) return;
  const first = Object.keys(config.viewports)[0];
  const preferred = run.snapshot?.viewport ?? first;
  if (run.viewport !== preferred) return;
  // The journey's pictures are in the project's own colour scheme; a run in another one keeps its pictures to itself.
  if (run.colorScheme && run.colorScheme !== (config.browser?.colorScheme ?? "light")) return;
  const entries = [{ from: runs.framePath(run.id, "start.jpg"), url: run.start.url }];
  for (const s of run.steps)
    if (s.frame && s.status === "passed")
      entries.push({
        step: s.id,
        from: runs.framePath(run.id, s.frame),
        url: s.url,
        box: s.box,
        checks: s.checks.map((c) => c.box ?? null),
        scrolled: s.scrolled ? { file: s.scrolled.frame, dx: s.scrolled.dx, dy: s.scrolled.dy } : null,
        views: s.checks.map((c) => (c.view ? { file: c.view.frame, dx: c.view.dx, dy: c.view.dy, box: c.view.box } : null)),
        extra: [s.scrolled?.frame, ...s.checks.map((c) => c.view?.frame)].filter(Boolean).map((name) => ({ file: name, from: runs.framePath(run.id, name) })),
      });
  await runs.shots.put(run.journey, run.viewport, entries.filter((e) => e.from));
  return ["start", ...run.steps.filter((s) => s.frame && s.status === "passed").map((s) => s.id)];
}
