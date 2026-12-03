// Review threads: an observation pinned to the exact frame of a run, its discussion, and fix verdicts.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

export class ReviewError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const text = (v, max) => String(v ?? "").trim().slice(0, max);
const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1;

/** A mark on a picture: a pin, a box or an ellipse around something, or an arrow from one thing to another. Any of them may carry a few words. */
function cleanMark(mark) {
  if (!mark) return null;
  const label = text(mark.label, 60);
  const said = label ? { label } : {};
  if (mark.kind === "pin" && unit(mark.x) && unit(mark.y)) return { kind: "pin", x: mark.x, y: mark.y, ...said };
  if ((mark.kind === "box" || mark.kind === "ellipse") && unit(mark.x) && unit(mark.y) && unit(mark.w) && unit(mark.h) && mark.w > 0 && mark.h > 0)
    return { kind: mark.kind, x: mark.x, y: mark.y, w: Math.min(mark.w, 1 - mark.x), h: Math.min(mark.h, 1 - mark.y), ...said };
  if (mark.kind === "arrow" && unit(mark.x) && unit(mark.y) && unit(mark.x2) && unit(mark.y2) && Math.hypot(mark.x2 - mark.x, mark.y2 - mark.y) > 0.005)
    return { kind: "arrow", x: mark.x, y: mark.y, x2: mark.x2, y2: mark.y2, ...said };
  throw new ReviewError("That mark is outside the picture.");
}

export function createReviews(config) {
  const dir = path.join(config.statePath ?? config.dataPath, "reviews");
  const file = path.join(dir, "threads.json");
  let data = null;
  let writing = Promise.resolve();
  const listeners = new Set();

  async function load() {
    if (data) return data;
    try {
      data = JSON.parse(await fs.readFile(file, "utf8"));
    } catch {
      data = { counter: 0, threads: [] };
    }
    return data;
  }
  function persist(changed) {
    writing = writing.then(async () => {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(file + ".tmp", JSON.stringify(data, null, 1));
      await fs.rename(file + ".tmp", file);
    });
    if (changed) for (const l of listeners) l(changed);
    return writing;
  }
  const find = async (id) => {
    const t = (await load()).threads.find((x) => x.id === id);
    if (!t) throw new ReviewError("That thread no longer exists.", 404);
    return t;
  };
  const event = (t, actor, kind, extra = {}) => t.activity.push({ id: randomBytes(4).toString("hex"), kind, by: actor.name, byId: actor.id, at: Date.now(), ...extra });

  return {
    dir,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async list({ journey, page, status } = {}) {
      return (await load()).threads
        .filter((t) => (!journey || t.journey === journey) && (!page || t.page === page) && (!status || t.status === status))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    get: find,
    async counts() {
      const out = {};
      for (const t of (await load()).threads) if (t.status === "open" && t.journey) out[t.journey] = (out[t.journey] ?? 0) + 1;
      return out;
    },
    runIds: async () => (await load()).threads.flatMap((t) => [t.run, ...t.verdicts.map((v) => v.run)]).filter(Boolean),
    /** `frameFrom` is copied so the picture survives even when the run it came from is pruned. */
    async create(actor, input, frameFrom) {
      await load();
      const body = text(input.body, 4000);
      if (!body) throw new ReviewError("Write what you noticed.");
      const id = randomBytes(6).toString("hex");
      let frame = null;
      if (frameFrom && existsSync(frameFrom)) {
        await fs.mkdir(path.join(dir, "frames"), { recursive: true });
        frame = id + (/^\.(png|webp|jpe?g)$/i.test(path.extname(frameFrom)) ? path.extname(frameFrom).toLowerCase() : ".jpg");
        await fs.copyFile(frameFrom, path.join(dir, "frames", frame));
      }
      const thread = {
        id,
        n: ++data.counter,
        journey: text(input.journey, 200),
        // A thread on a screen of the app itself (its page or dialog), not on a step of a journey.
        ...(input.page ? { page: text(input.page, 80), who: text(input.who, 60) } : {}),
        journeyName: text(input.journeyName, 200),
        step: input.step ? text(input.step, 32) : null, // null = the starting screen
        stepIndex: Number.isInteger(input.stepIndex) ? input.stepIndex : null,
        stepTitle: text(input.stepTitle, 300),
        run: input.run ? text(input.run, 32) : null,
        runN: Number.isInteger(input.runN) ? input.runN : null,
        viewport: text(input.viewport, 40),
        url: text(input.url, 1000),
        frame,
        mark: cleanMark(input.mark),
        kind: ["design", "bug", "question"].includes(input.kind) ? input.kind : "design",
        body,
        expected: text(input.expected, 2000),
        status: "open",
        author: actor.name,
        authorId: actor.id,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        activity: [],
        verdicts: [],
        github: null,
      };
      data.threads.push(thread);
      await persist(thread);
      return thread;
    },
    async edit(actor, id, { body, mark, kind }, mayEditOthers) {
      const t = await find(id);
      if (t.authorId !== actor.id && !mayEditOthers) throw new ReviewError("Only the author can edit this.", 403);
      if (body !== undefined) {
        if (!text(body, 4000)) throw new ReviewError("Write what you noticed.");
        t.body = text(body, 4000);
      }
      if (mark !== undefined) t.mark = cleanMark(mark);
      if (kind && ["design", "bug", "question"].includes(kind)) t.kind = kind;
      t.updatedAt = Date.now();
      event(t, actor, "edited");
      await persist(t);
      return t;
    },
    async comment(actor, id, body) {
      const t = await find(id);
      if (!text(body, 4000)) throw new ReviewError("Write a reply.");
      event(t, actor, "comment", { body: text(body, 4000) });
      t.updatedAt = Date.now();
      await persist(t);
      return t;
    },
    async setStatus(actor, id, status, via) {
      const t = await find(id);
      if (!["open", "resolved"].includes(status)) throw new ReviewError("Unknown status.");
      if (t.status === status) return t;
      t.status = status;
      t.updatedAt = Date.now();
      event(t, actor, status === "resolved" ? "resolved" : "reopened", via ? { via } : {});
      await persist(t);
      return t;
    },
    /** A person's judgment of a fix, tied to the rerun they looked at. Separate from pass/fail and from open/resolved. */
    async verdict(actor, id, { run, runN, verdict, note, runStatus }) {
      const t = await find(id);
      if (!["accepted", "changes"].includes(verdict)) throw new ReviewError("Choose accept or request changes.");
      if (!run) throw new ReviewError("Run the journey again before judging the fix.");
      if (verdict === "accepted" && runStatus !== "passed") throw new ReviewError("That run did not pass, so there is no fix to accept yet.");
      const v = { run, runN: runN ?? null, verdict, note: text(note, 2000), by: actor.name, byId: actor.id, at: Date.now() };
      t.verdicts.push(v);
      t.updatedAt = Date.now();
      event(t, actor, "verdict", { verdict, run, runN: runN ?? null, body: v.note });
      await persist(t);
      return t;
    },
    async linkIssue(id, github, actor) {
      const t = await find(id);
      const first = !t.github?.number && github?.number;
      t.github = { ...t.github, ...github };
      if (first && actor) event(t, actor, "issue", { url: github.url, number: github.number });
      t.updatedAt = Date.now();
      await persist(t);
      return t;
    },
    async remove(actor, id, mayRemoveOthers) {
      const t = await find(id);
      if (t.authorId !== actor.id && !mayRemoveOthers) throw new ReviewError("Only the author can delete this.", 403);
      data.threads = data.threads.filter((x) => x.id !== id);
      if (t.frame) await fs.rm(path.join(dir, "frames", t.frame), { force: true });
      await persist({ id, removed: true, journey: t.journey });
    },
    async renameJourney(from, to) {
      let changed = false;
      for (const t of (await load()).threads)
        if (t.journey === from) {
          t.journey = to;
          changed = true;
        }
      if (changed) await persist({ journey: to });
    },
    framePath(name) {
      if (!/^[a-f0-9]+\.(jpg|jpeg|png|webp)$/.test(name)) return null;
      const p = path.join(dir, "frames", name);
      return existsSync(p) ? p : null;
    },
  };
}
