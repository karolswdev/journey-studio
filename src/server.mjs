// The Studio server: a small HTTP API over the journey files, a WebSocket for live sessions and run progress,
// and the prebuilt UI. No framework and no database.
import { exec } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { can, createAccounts, Forbidden } from "./accounts.mjs";
import { describeSetups, loadPlaywright, safeSummary, setupValues } from "./config.mjs";
import { toPlaywright } from "./export.mjs";
import { createGitHub } from "./github.mjs";
import { Conflict, createStore, NotFound } from "./journeys.mjs";
import { locatorCode } from "./locators.mjs";
import { calledAs, declareAll, defOf, discoverRoutes, kindOf, link, matchRoute, observations, overview, pathOf } from "./pages.mjs";
import { otherSizes, plan, scanSizes, setupRefs, sizeScans } from "./extract.mjs";
import { createStyle } from "./style.mjs";
import { createReference } from "./reference.mjs";
import { begin, createStarts, leftovers, masked, problemsIn, readiness, releaseLeftovers, scenarioOf, startsOf, valueAt } from "./setups.mjs";
import { createScans, scan } from "./scan.mjs";
import { createReviews, ReviewError } from "./reviews.mjs";
import { deviceBusy } from "./ios.mjs";
import { IosLiveSession } from "./ios-session.mjs";
import { labelsOf, launchBrowser, runJourney, stampOf, viewportOf, canContinue } from "./runner.mjs";
import { adoptFrames, createRuns } from "./runs.mjs";
import { filmSettings } from "./film.mjs";
import { describeCheck, describeStep, JourneyError, newId } from "./schema.mjs";
import { LiveSession } from "./session.mjs";
import { fingerprintOf, revisionOf } from "./revision.mjs";
import { shareFile } from "./share.mjs";
import { buildAtlas, readAtlas } from "./atlas.mjs";
import { answering, ensureApp, reachable } from "./webserver.mjs";

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/ui");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon", ".mp4": "video/mp4", ".webm": "video/webm" };

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function createStudio(config, { log = () => {} } = {}) {
  // A served Studio shows and takes comments. It makes no test data, drives no app, and changes no file of the project.
  const readOnly = !!config.server?.readOnly;
  // Test data left by a Studio or a run that was killed is removed now, before anything new is made.
  if (!readOnly) void releaseLeftovers(config).catch(() => {});
  // Without a browser a served Studio still works; it only cannot draw a comment's mark onto the picture for GitHub.
  let pw = null;
  try {
    pw = loadPlaywright(config.root);
  } catch (error) {
    if (!readOnly) throw error;
  }
  const store = createStore(config);
  const runs = createRuns(config);
  const style = createStyle(config);
  const reference = createReference(config);
  const scans = createScans(config);
  /** Pictures of the same screens at another size (a phone), kept apart: they are for looking at, not for definitions. */
  const scansFor = (viewport) => (otherSizes(config).includes(viewport) ? sizeScans(config, viewport) : null);
  /** A scan of the app's pages in progress, or how the last one went. */
  let scanning = null;
  const reviews = createReviews(config);
  const accounts = createAccounts(config);
  const clients = new Set();
  const active = new Map(); // run id -> { controller, run }
  let browser = null;
  let launching = null;

  const getBrowser = async () => {
    if (!pw) throw new HttpError(503, "This Studio has no browser to drive.");
    if (browser?.isConnected()) return browser;
    launching ??= launchBrowser(config, pw).then((b) => {
      browser = b;
      launching = null;
      b.on("disconnected", () => browser === b && (browser = null));
      return b;
    }, (e) => {
      launching = null;
      throw e;
    });
    return launching;
  };

  // Working out every page, dialog and menu from the pictures takes seconds, and three screens ask for it. It is kept
  // until something it was worked out from changes: anything announced below except talk, or a definition file.
  let seen = null;
  const definitionsNow = async () => {
    let names = [];
    try {
      names = (await fs.readdir(store.pages.dir)).filter((n) => n.endsWith(".json"));
    } catch {}
    const times = await Promise.all(names.map((n) => fs.stat(path.join(store.pages.dir, n)).then((st) => st.mtimeMs, () => 0)));
    return `${names.length}:${Math.max(0, ...times)}`;
  };
  const view = async () => {
    const now = await definitionsNow();
    if (!seen || seen.now !== now) {
      const mine = (seen = { now, promise: overview(config, { pages: store.pages, store, runs, scans }) });
      mine.promise.catch(() => seen === mine && (seen = null));
    }
    return seen.promise;
  };

  // Which build of the interface is on disk: the script its page loads. An open tab keeps running the build it loaded, so
  // each tab is told when it connects and again when a new build lands, and takes the new one by itself (ui/src/lib/socket.ts).
  // Without this a rebuilt Studio looked unchanged to anyone who already had it open.
  let uiBuild = null;
  const readUiBuild = () => {
    try {
      return readFileSync(path.join(UI, "index.html"), "utf8").match(/<script[^>]*\bsrc="([^"]+)"/)?.[1] ?? null;
    } catch {
      return null;
    }
  };
  uiBuild = readUiBuild();
  const uiWatch = setInterval(() => {
    const now = readUiBuild();
    if (!now || now === uiBuild) return;
    uiBuild = now;
    const text = JSON.stringify({ t: "ui", build: now });
    for (const c of clients) if (c.readyState === 1) c.send(text);
  }, 1500);
  uiWatch.unref();

  const broadcast = (message) => {
    if (message.t !== "threads") seen = null;
    const text = JSON.stringify(message);
    for (const c of clients) if (c.readyState === 1) c.send(text);
  };

  /** A marked-up picture of what the reviewer saw, for GitHub issues. */
  async function renderEvidence(thread) {
    const file = thread.frame && reviews.framePath(thread.frame);
    if (!file) return null;
    const picture = await fs.readFile(file);
    if (!pw) return picture;
    const data = picture.toString("base64");
    const m = thread.mark;
    const esc = (t) => String(t).replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch]);
    const at = !m ? null : m.kind === "pin" ? { x: m.x, y: m.y } : m.kind === "arrow" ? { x: m.x2, y: m.y2 } : { x: m.x + m.w / 2, y: m.y };
    const shape = !m ? "" : m.kind === "pin"
      ? `<div style="position:absolute;left:${m.x * 100}%;top:${m.y * 100}%;width:28px;height:28px;margin:-28px 0 0 -14px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#e5484d;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4)"></div>`
      : m.kind === "arrow"
        ? `<svg style="position:absolute;inset:0;width:100%;height:100%;overflow:visible"><defs><marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 10 5 0 10z" fill="#e5484d"/></marker></defs><line x1="${m.x * 100}%" y1="${m.y * 100}%" x2="${m.x2 * 100}%" y2="${m.y2 * 100}%" stroke="#fff" stroke-width="8" stroke-linecap="round"/><line x1="${m.x * 100}%" y1="${m.y * 100}%" x2="${m.x2 * 100}%" y2="${m.y2 * 100}%" stroke="#e5484d" stroke-width="4" stroke-linecap="round" marker-end="url(#a)"/></svg>`
        : `<div style="position:absolute;left:${m.x * 100}%;top:${m.y * 100}%;width:${m.w * 100}%;height:${m.h * 100}%;border:3px solid #e5484d;border-radius:${m.kind === "ellipse" ? "50%" : "6px"};box-shadow:0 0 0 2px #fff, 0 2px 12px rgba(0,0,0,.35)"></div>`;
    const mark = shape + (m?.label ? `<div style="position:absolute;left:${at.x * 100}%;top:${at.y * 100}%;transform:translate(-50%,-150%);padding:3px 9px;border-radius:7px;background:#e5484d;color:#fff;font:600 14px system-ui;white-space:nowrap;box-shadow:0 0 0 2px #fff">${esc(m.label)}</div>` : "");
    const b = await getBrowser().catch(() => null);
    if (!b) return picture;
    // The picture is drawn from what is written here and nothing else: this page may not ask the network for anything.
    const page = await b.newPage({ viewport: { width: 1000, height: 700 }, offline: true });
    try {
      await page.setContent(`<body style="margin:0;background:#111"><div id="f" style="position:relative;display:inline-block"><img src="data:image/jpeg;base64,${data}" style="display:block;max-width:1000px">${mark}</div></body>`);
      await page.locator("img").evaluate((img) => img.decode());
      return await page.locator("#f").screenshot({ type: "jpeg", quality: 85 });
    } finally {
      await page.close();
    }
  }

  const github = createGitHub(config, { reviews, renderEvidence, log });
  reviews.onChange((t) => broadcast({ t: "threads", journey: t?.journey ?? null }));
  store.onChange((external, all) => broadcast({ t: "journeys", changed: all, external }));
  runs.keepForever(await reviews.runIds());

  // ---- runs ----------------------------------------------------------------------------------

  const waiting = [];
  let running = 0;
  const MAX = 2;
  const slim = ({ snapshot, ...run }) => run;
  // An active run is "running" until it has been saved, whatever the runner has already concluded.
  const inFlight = (run) => ({ ...run, status: run.status === "queued" ? "queued" : "running" });

  // One browser is kept at the end of the last journey run from the Studio, so a change that only adds to
  // that journey can carry on from there instead of starting over. It is closed after a few idle minutes.
  let warm = null;
  const dropWarm = async () => {
    const w = warm;
    warm = null;
    if (!w) return;
    clearTimeout(w.timer);
    await w.cleanup?.();
    await w.driver.close().catch(() => {});
  };

  async function startRun({ id, viewport, rerunOf, by, quick }) {
    let journey;
    if (rerunOf) {
      const original = await runs.get(rerunOf);
      if (!original) throw new HttpError(404, "The original run is no longer available.");
      journey = original.snapshot;
      id = original.journey;
      viewport ??= original.viewport;
    } else {
      const read = await store.read(id);
      if (read.problem) throw new HttpError(400, read.problem);
      journey = read.journey;
    }
    let resume = null;
    if (quick && warm && warm.id === id && warm.viewport === viewportOf(config, viewport ?? journey.viewport).id && canContinue(warm.journey, journey)) {
      resume = warm;
      clearTimeout(resume.timer);
      warm = null;
    } else await dropWarm();
    // A run from nothing is marked with what it ran on, so the same journey on the same scenario and checkout need not
    // be run again from the command line. A run continued in a kept browser is not: it proves less (rule 11).
    const record = { ...(await runs.begin({ by, rerunOf: rerunOf ?? undefined })), ...(resume ? {} : { fingerprint: fingerprintOf(await revisionOf(config).catch(() => null), journey, stampOf(config, journey.setup), viewport ?? journey.viewport ?? null) }) };
    const controller = new AbortController();
    const pending = { id: record.id, n: record.n, journey: id, name: journey.name, status: "queued", startedAt: Date.now(), steps: journey.steps.map((s) => ({ id: s.id, title: describeStep(s, labelsOf(config, journey)), status: "pending", checks: (s.expect ?? []).map((c) => ({ id: c.id, title: describeCheck(c), status: "pending" })) })), by, rerunOf };
    active.set(record.id, { controller, run: pending });
    broadcast({ t: "run", run: pending });
    let maps = resume ? { ...resume.maps } : {};
    let held = null;
    // With capture.film on in the config, a run started from nothing is filmed. A quick run, which carries on in a
    // kept browser after each edit, never is: a film is one recording from the start page on.
    let film = null;
    if (!quick)
      try {
        film = filmSettings(config);
      } catch (error) {
        log(error.message);
      }
    const go = async () => {
      running++;
      try {
        if (controller.signal.aborted) throw new Error("cancelled");
        const play = (from) => runJourney(config, pw, {
          id,
          journey,
          viewport,
          browser,
          meta: record,
          signal: controller.signal,
          saveFrame: (name, buffer) => runs.saveFrame(record.id, name, buffer),
          saveMap: (key, map) => void (map && (maps[key] = map)),
          copyFrame: async (name) => {
            const source = runs.framePath(from.run.id, name);
            if (source) await runs.saveFrame(record.id, name, await fs.readFile(source));
          },
          resume: from ? { driver: from.driver, cleanup: from.cleanup, done: from.journey.steps.length, previous: from.run } : undefined,
          keep: !rerunOf && !film,
          ...(film ? { film, filmOut: runs.filmOut(record.id) } : {}),
          onWarm: (h) => void (held = h),
          onEvent: ({ type, run }) => {
            // "Finished" is only announced once the run is on disk, so nothing can act on a run that is not saved yet.
            if (type === "end") return;
            active.get(record.id).run = run;
            broadcast({ t: "run", run: slim(run) });
          },
        });
        const browser = await getBrowser();
        let run = await play(resume);
        if (resume && run.status === "failed") {
          // A page that has been sitting open is not proof of a failure (a toast may be gone). Start over to be sure.
          maps = {};
          run = await play(null);
        }
        await runs.save(run);
        const adopted = await adoptFrames(runs, config, run);
        if (adopted) await runs.shots.putMaps(run.journey, Object.fromEntries(adopted.filter((k) => maps[k]).map((k) => [k, maps[k]]))).catch(() => {});
        if (held) {
          await dropWarm();
          warm = { id, viewport: run.viewport, journey, run, maps, ...held, timer: setTimeout(dropWarm, 4 * 60_000) };
          warm.timer.unref?.();
        }
        active.delete(record.id);
        broadcast({ t: "run", run: slim(run), done: true });
      } catch (error) {
        const failed = { ...pending, status: controller.signal.aborted ? "cancelled" : "failed", error: { message: String(error.message).split("\n")[0] }, durationMs: 0, snapshot: journey, viewport: viewport ?? null };
        await runs.save(failed).catch(() => {});
        broadcast({ t: "run", run: slim(failed), done: true });
      } finally {
        active.delete(record.id);
        running--;
        waiting.shift()?.();
      }
    };
    if (running < MAX) go();
    else waiting.push(go);
    return pending;
  }

  // ---- http ----------------------------------------------------------------------------------

  const json = (res, status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(text);
  };

  async function body(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 4 * 1024 * 1024) throw new HttpError(413, "That is too large.");
      chunks.push(c);
    }
    if (!chunks.length) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new HttpError(400, "Send JSON.");
    }
  }

  function sendFile(res, file, { immutable, range } = {}) {
    if (!file || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    const head = { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" };
    // A film is asked for in parts: a player seeks by asking for the bytes it needs (Safari plays nothing otherwise).
    if (range !== undefined) {
      const size = statSync(file).size;
      head["accept-ranges"] = "bytes";
      const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
      if (m && (m[1] || m[2])) {
        let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start >= size || start > end) {
          res.writeHead(416, { "content-range": `bytes */${size}` }).end();
          return;
        }
        res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
        createReadStream(file, { start, end }).pipe(res);
        return;
      }
      head["content-length"] = size;
    }
    res.writeHead(200, head);
    createReadStream(file).pipe(res);
  }

  // ---- what a Studio on the internet needs ----------------------------------------------------

  const trustProxy = !!config.server?.trustProxy;
  const secure = (req) => {
    if (req.socket.encrypted || (trustProxy && String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() === "https")) return true;
    try {
      const origin = new URL(config.review?.origin ?? "");
      return origin.protocol === "https:" && origin.host === req.headers.host;
    } catch {
      return false;
    }
  };
  // The page may run its own scripts and nothing else. The one script written into the page itself is allowed by its hash.
  let inline = null;
  const inlineScripts = () => {
    if (inline === null) {
      try {
        inline = [...readFileSync(path.join(UI, "index.html"), "utf8").matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`).join(" ");
      } catch {
        return "";
      }
    }
    return inline;
  };
  const protect = (req, res) => {
    const host = req.headers.host ?? "";
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("referrer-policy", "same-origin");
    res.setHeader("cross-origin-opener-policy", "same-origin");
    res.setHeader("permissions-policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("content-security-policy", `default-src 'self'; script-src 'self' ${inlineScripts()}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://${host} wss://${host}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
    if (secure(req)) res.setHeader("strict-transport-security", "max-age=15552000");
  };

  // Keys cannot be guessed, but nobody gets to try at speed: a few wrong keys from one address, then a wait.
  const tries = new Map();
  const addressOf = (req) => (trustProxy && String(req.headers["x-forwarded-for"] ?? "").split(",").pop().trim()) || req.socket.remoteAddress || "?";
  const lockedOut = (req) => {
    const t = tries.get(addressOf(req));
    return !!t && t.n >= 8 && t.until > Date.now();
  };
  const missed = (req) => {
    const address = addressOf(req), now = Date.now(), t = tries.get(address);
    if (!t || t.until < now) tries.set(address, { n: 1, until: now + 10 * 60_000 });
    else t.n++;
    if (tries.size > 5000) for (const [k, v] of tries) if (v.until < now) tries.delete(k);
  };
  /** Who is asking. A wrong key counts as a try; too many and the address waits. */
  const whoIs = async (req) => {
    const keyed = typeof req.headers["x-studio-key"] === "string";
    if (keyed && lockedOut(req)) throw new HttpError(429, "Too many wrong keys from here. Wait ten minutes and try again.");
    const me = await accounts.fromRequest(req);
    if (keyed && !me) missed(req);
    return me;
  };
  // On a served Studio these are the only things a person can change: their session, the discussion, and who may join it.
  const LOOKING = new Set(["POST /login", "POST /logout", "POST /threads", "PATCH /thread", "DELETE /thread", "POST /thread/comments", "POST /thread/verdict", "POST /thread/github", "POST /people", "PATCH /person"]);

  const allowedHost = (host) => {
    if (!host) return false;
    const name = host.replace(/:\d+$/, "");
    if (["localhost", "127.0.0.1", "[::1]"].includes(name)) return true;
    if (config.server?.host && name === config.server.host) return true;
    if (config.review?.origin) try { return new URL(config.review.origin).host === host; } catch {}
    return accounts.team; // a shared Studio is protected by personal keys
  };
  const sameOrigin = (req) => {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  };

  async function project(me) {
    return {
      name: config.name,
      baseURL: config.baseURL,
      root: accounts.team ? path.basename(config.root) : config.root,
      journeysDir: path.relative(config.root, config.journeysPath) || ".",
      viewports: Object.entries(config.viewports).map(([id, v]) => ({ id, label: v.label ?? id, width: v.width ?? 0, height: v.height ?? 0, mobile: !!v.mobile || v.platform === "ios", platform: v.platform ?? "web" })),
      setups: describeSetups(config),
      testIdAttribute: config.testIdAttribute,
      access: accounts.team ? "team" : "local",
      me,
      github: await github.status(),
      readOnly,
      appReachable: readOnly || (await reachable(config.baseURL, 2500)),
    };
  }

  /**
   * What starting data turned out to be, remembered for a while so one hidden value can be asked for at a time.
   * `held` ones still exist in the app's backend, and are removed when released, when they get old, or when the Studio stops.
   */
  const looks = new Map();
  const publicLook = (l) => ({ id: l.id, setup: l.setup, name: l.name, since: l.since, held: l.held, stages: l.stages, vars: Object.entries(l.vars).map(([name, v]) => ({ name, label: v.label ?? name, secret: !!v.secret, ...(v.secret ? {} : { value: v.value }) })), made: masked(config.setups[l.setup], l.made) });
  const dropLook = async (l) => {
    clearTimeout(l.timer);
    looks.delete(l.id);
    await l.cleanup?.();
  };
  const looked = (setup, prepared, held, name = "") => {
    if (!prepared) return { look: null };
    const l = { id: newId(), setup, name, since: Date.now(), held, vars: prepared.vars ?? {}, made: prepared.made ?? null, stages: prepared.stages ?? [], cleanup: held ? prepared.cleanup : null };
    l.timer = setTimeout(() => void dropLook(l), 30 * 60_000);
    l.timer.unref?.();
    looks.set(l.id, l);
    // Only the newest few that are not held are worth remembering.
    for (const old of [...looks.values()].filter((x) => !x.held).slice(0, -6)) void dropLook(old);
    return { look: publicLook(l) };
  };

  const summarizeSetup = (ref) => {
    if (!ref?.use || !config.setups[ref.use]) return null;
    const s = config.setups[ref.use];
    const preset = ref.preset ? startsOf(config, ref.use).find((x) => x.id === ref.preset) : null;
    let summary = "";
    try {
      summary = safeSummary(s, scenarioOf(config, ref)?.values ?? {});
    } catch {}
    return { label: s.label ?? ref.use, preset: preset?.name ?? null, ...(ref.preset && !preset ? { missing: ref.preset } : {}), edited: !!ref.values && Object.keys(ref.values).length > 0, summary };
  };

  async function detail(read) {
    return {
      ...read,
      shots: await runs.shots.read(read.id),
      setupSummary: summarizeSetup(read.journey.setup),
      startStamp: stampOf(config, read.journey.setup),
      code: Object.fromEntries(read.journey.steps.flatMap((s) => [...(s.target ? [[s.id, locatorCode(s.target, config)]] : []), ...(s.expect ?? []).filter((c) => c.target).map((c) => [c.id, locatorCode(c.target, config)])])),
      file: path.relative(config.root, store.file(read.id)),
    };
  }

  async function api(req, res, url, me) {
    const q = url.searchParams;
    const route = req.method + " " + url.pathname.slice(4);
    const need = (role) => {
      if (!me) throw new Forbidden("Sign in to continue.", 401);
      if (!can(me, role)) throw new Forbidden(`This needs ${role} access. You are a ${me.role}.`);
    };

    switch (route) {
      case "GET /me":
        return json(res, 200, { me, access: accounts.team ? "team" : "local" });
      case "POST /login": {
        if (lockedOut(req)) throw new HttpError(429, "Too many wrong keys from here. Wait ten minutes and try again.");
        const { account, token } = await accounts.login((await body(req)).key).catch((error) => {
          missed(req);
          throw error;
        });
        res.setHeader("set-cookie", `js_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${30 * 86400}${secure(req) ? "; Secure" : ""}`);
        return json(res, 200, { me: account });
      }
      case "POST /logout":
        await accounts.logout(req);
        res.setHeader("set-cookie", `js_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure(req) ? "; Secure" : ""}`);
        return json(res, 200, {});
    }

    need("viewer");
    if (readOnly && req.method !== "GET" && !LOOKING.has(route)) throw new HttpError(403, "This Studio is for looking and commenting. Journeys are changed and run in the project.");
    switch (route) {
      case "GET /project":
        return json(res, 200, await project(me));

      case "GET /journeys": {
        const [list, latest, open, streaks] = await Promise.all([store.summaries(), runs.latestByJourney(), reviews.counts(), runs.streaks()]);
        const out = await Promise.all(list.map(async (j) => {
          const shots = await runs.shots.read(j.id);
          const ids = Object.keys(shots.steps);
          const last = shots.steps[ids.at(-1)] ?? shots.start;
          const order = [shots.start, ...(j.stepIds ?? []).map((sid) => shots.steps[sid])].filter(Boolean);
          const pathOf = (u) => { try { return new URL(u).pathname; } catch { return null; } };
          const frames = order.map((f) => ({ name: f.file, at: f.at, path: pathOf(f.url) }));
          const screens = [...new Set(order.map((f) => pathOf(f.url)).filter(Boolean))];
          return { ...j, stepIds: undefined, frames, screens, setupSummary: summarizeSetup(j.setup), lastRun: latest[j.id] ?? null, streak: streaks[j.id] ?? 0, openThreads: open[j.id] ?? 0, thumb: last ? { name: last.file, at: last.at } : null, running: [...active.values()].some((a) => a.run.journey === j.id) };
        }));
        return json(res, 200, { journeys: out });
      }
      case "GET /starts": {
        // Starting data: each setup with whether it can make data right now, and its starting points with who uses them.
        const all = await store.summaries();
        const files = createStarts(config).list();
        return json(res, 200, {
          setups: await Promise.all(describeSetups(config).map(async (su) => ({
            ...su,
            // Which of its parts the project has written, so the lifecycle can be drawn as it is.
            parts: ["ready", "seed", "enter", "release", "prepare"].filter((k) => [config.setups[su.id][k]].flat().some((f) => typeof f === "function")),
            dir: path.relative(config.root, createStarts(config).dir),
            ready: readOnly ? { ok: true } : await readiness(config, su.id),
            // Which journeys type or expect each key ({{household}}), so a key's reach is seen before it is changed.
            uses: all.filter((j) => j.setup?.use === su.id).reduce((into, j) => (j.keys.forEach((k) => (into[k] ??= []).push({ id: j.id, name: j.name, preset: j.setup.preset ?? null })), into), {}),
            presets: su.presets.map((p) => ({ ...p, problems: scenarioOf(config, { use: su.id, preset: p.id }).problems, journeys: all.filter((j) => j.setup?.use === su.id && j.setup.preset === p.id).map((j) => ({ id: j.id, name: j.name })) })),
          }))),
          broken: files.filter((f) => f.problem || !config.setups[f.setup]).map((f) => ({ id: f.id, problem: f.problem ?? `Its setup, "${f.setup}", is not in journey.config.mjs.` })),
          // Journeys that name a starting point that is gone.
          lost: all.filter((j) => j.setup?.preset && config.setups[j.setup.use] && !startsOf(config, j.setup.use).some((x) => x.id === j.setup.preset)).map((j) => ({ id: j.id, name: j.name, preset: j.setup.preset })),
          leftovers: (await leftovers(config)).length,
          held: [...looks.values()].filter((l) => l.held).map(publicLook),
        });
      }
      case "PUT /starts": {
        // Saves a starting point as a file. Without an id a new one is made, named after what it is called.
        need("maintainer");
        const b = await body(req);
        if (!config.setups[b.setup]) throw new HttpError(400, "Choose a setup for this starting point.");
        if (!String(b.name ?? "").trim()) throw new HttpError(400, "Give the starting point a name.");
        const starts = createStarts(config);
        const wrong = scenarioOf(config, { use: b.setup, values: b.values ?? {} }).problems;
        if (wrong.length) throw new HttpError(400, wrong.slice(0, 3).join(" "));
        const saved = await starts.write(typeof b.id === "string" && b.id ? b.id : starts.free(b.name, b.setup), { name: String(b.name).trim(), description: String(b.description ?? "").trim(), setup: b.setup, values: b.values ?? {} });
        broadcast({ t: "journeys" });
        return json(res, 200, { id: saved.id });
      }
      case "DELETE /starts": {
        need("maintainer");
        const starts = createStarts(config);
        if (!starts.get(q.get("id") ?? "")) throw new HttpError(404, "That starting point is not a file here. One that ships with the setup is changed in journey.config.mjs.");
        await starts.remove(q.get("id"));
        broadcast({ t: "journeys" });
        return json(res, 200, {});
      }
      case "POST /starts/try": {
        // Makes the data, opens the app with it, takes a picture, and removes it again: proof that a starting point works,
        // and a look at what it made.
        need("reviewer");
        const b = await body(req);
        const got = {};
        let prepared = null;
        // Opened where the journeys that begin from it open: that is the page this data is for.
        const users = (await store.summaries()).filter((j) => j.setup?.use === b.setup);
        const home = (users.find((j) => b.preset && j.setup.preset === b.preset) ?? users.find((j) => j.setup.preset === b.like) ?? users[0])?.start ?? "/";
        const run = await runJourney(config, pw, { id: "starts/try", journey: { name: "Try starting data", start: typeof b.start === "string" && b.start.startsWith("/") ? b.start : home, setup: { use: b.setup, ...(b.preset ? { preset: b.preset } : {}), ...(b.values ? { values: b.values } : {}) }, ...(b.viewport ? { viewport: b.viewport } : {}), steps: [] }, browser: await getBrowser(), saveFrame: async (name, buffer) => void (got[name] = buffer), onPrepared: (p) => void (prepared = p) });
        return json(res, 200, { ok: run.status === "passed", ms: run.durationMs ?? 0, url: run.start?.url ?? null, shot: got["start.jpg"] ? `data:image/jpeg;base64,${got["start.jpg"].toString("base64")}` : null, error: run.error?.message ?? null, hint: run.error?.hint ?? null, ...looked(b.setup, prepared, false) });
      }
      case "POST /starts/hold": {
        // Makes the data and keeps it, so a person can sign in to the app themselves and look around. Removed when
        // they say so, after half an hour, or when the Studio stops.
        need("maintainer");
        const b = await body(req);
        if (!config.setups[b.setup]) throw new HttpError(400, "Choose a setup.");
        let prepared;
        try {
          prepared = await begin(config, { use: b.setup, ...(b.preset ? { preset: b.preset } : {}), ...(b.values ? { values: b.values } : {}) }, { only: "seed" });
        } catch (error) {
          return json(res, 200, { ok: false, error: String(error.message).split("\n")[0], hint: error.hint ?? null });
        }
        const out = looked(b.setup, prepared, true, String(b.name ?? ""));
        return json(res, 200, { ok: true, ...out });
      }
      case "GET /starts/held":
        return json(res, 200, { held: [...looks.values()].filter((l) => l.held).map(publicLook) });
      case "POST /starts/held/release": {
        need("maintainer");
        const look = looks.get((await body(req)).id);
        if (look?.held) await dropLook(look);
        return json(res, 200, {});
      }
      case "POST /starts/reveal": {
        // One hidden value of what was made (a test account's password), for the person asking and nobody else:
        // never broadcast, never written down. Only on a Studio used locally, or by an admin.
        const b = await body(req);
        if (accounts.team) need("admin");
        const look = looks.get(b.id);
        if (!look) throw new HttpError(404, "That data is no longer remembered. Try the starting point again.");
        const value = typeof b.name === "string" ? look.vars[b.name]?.value : Array.isArray(b.path) ? valueAt(look.made, b.path) : undefined;
        if (value === undefined || (value && typeof value === "object")) throw new HttpError(404, "There is no such value.");
        return json(res, 200, { value: String(value) });
      }
      case "POST /starts/release": {
        // Removes test data that a run left behind when it was killed.
        need("reviewer");
        return json(res, 200, await releaseLeftovers(config));
      }
      case "GET /pages":
        return json(res, 200, { ...(await view()), scan: scanning && { done: scanning.done, total: scanning.total, running: scanning.running, failed: scanning.failed } });
      case "POST /pages/scan": {
        // Opens every page nothing has looked at yet (or the ones asked for), with the given starting data.
        // With "open", clicks that one control on the page asked for and pictures what opens on top.
        need("reviewer");
        if (scanning?.running) throw new HttpError(409, "A scan is already going.");
        const b = await body(req);
        const todo = await plan(config, { pages: store.pages, store, runs, scans }, { all: !!b.all, routes: b.routes, open: !!b.open });
        const { routes } = todo;
        if (!routes.length && !todo.wanted.length && !todo.crawl) return json(res, 200, { total: 0 });
        const controller = new AbortController();
        scanning = { done: 0, total: routes.length, running: true, failed: [], controller };
        void (async () => {
          try {
            const browser = await getBrowser();
            const result = await scan(config, pw, { ...todo, setup: b.setup, open: b.open && typeof b.open === "object" ? b.open : undefined, browser, scans, signal: controller.signal, onProgress: (p) => (Object.assign(scanning, p), broadcast({ t: "journeys" })) });
            Object.assign(scanning, result);
            // Looking at everything again includes the other sizes the project asks for.
            if (b.all && !b.open && !controller.signal.aborted) {
              const other = await scanSizes(config, pw, { pages: store.pages, store, runs, scans }, { browser, setup: b.setup, signal: controller.signal, onProgress: (p) => (Object.assign(scanning, { done: result.done + p.done, total: result.done + p.total }), broadcast({ t: "journeys" })) });
              scanning.failed.push(...other.failed);
            }
          } catch (error) {
            scanning.failed.push({ route: "*", message: String(error.message).split("\n")[0] });
          }
          scanning.running = false;
          broadcast({ t: "journeys" });
        })();
        return json(res, 200, { total: routes.length });
      }
      case "GET /pages/sizes": {
        // The same screens pictured at the other sizes: which screen has which pictures there. A picture belongs to
        // the page whose address it was taken at, or to the dialog or menu that is called what was on top.
        const all = await view();
        const known = [...all.pages, ...all.proposals].filter((p) => !p.problem && p.route !== "/*");
        const wild = (r) => r.match(/[:*]/g)?.length ?? 0;
        const sizes = [];
        for (const id of otherSizes(config)) {
          const shots = {};
          for (const sc of await sizeScans(config, id).list()) {
            const at = pathOf(sc.url ?? "") ?? sc.route, top = sc.map?.layer;
            const hit = top
              ? known.find((p) => p.layer && p.layer.kind === kindOf(top.role) && calledAs(p.layer.name, top.name))
              : known.filter((p) => !p.layer && p.route && matchRoute(p.route, at)).sort((a, b) => wild(a.route) - wild(b.route))[0];
            if (!hit) continue;
            // One picture per kind of visitor: the newest, when an address was looked at more than once.
            const mine = (shots[hit.key] ??= []), who = sc.map?.who ?? "", had = mine.findIndex((x) => x.who === who);
            if (had < 0) mine.push({ who, name: sc.file, at: sc.at });
            else if (mine[had].at < sc.at) mine[had] = { who, name: sc.file, at: sc.at };
          }
          const v = config.viewports[id];
          sizes.push({ id, label: v.label ?? id, width: v.width, height: v.height, shots });
        }
        return json(res, 200, { sizes });
      }
      case "POST /pages/scan/stop":
        need("reviewer");
        scanning?.controller?.abort();
        return json(res, 200, {});
      case "POST /pages/declare": {
        // Declares every page that has been seen and is not declared yet.
        need("reviewer");
        const made = await declareAll(config, { pages: store.pages, store, runs, scans });
        broadcast({ t: "journeys" });
        return json(res, 200, { made });
      }
      case "POST /pages/link": {
        need("reviewer");
        let changed = 0;
        const ctx = { pages: store.pages, store, runs };
        const { obs } = await observations({ ...ctx, config });
        for (const p of await store.pages.list()) changed += await link(p.id, { ...ctx, obs });
        broadcast({ t: "journeys" });
        return json(res, 200, { changed });
      }
      case "POST /pages": {
        // Declares a page, dialog or menu: from what has been seen (give its id or its route) or from a definition written out in full.
        need("reviewer");
        const b = await body(req);
        let def = b.page;
        let id = b.id;
        if (!def) {
          const found = (await overview(config, { pages: store.pages, store, runs, scans })).proposals.find((p) => (b.route ? !p.layer && p.route === b.route : p.id === b.id));
          if (!found) throw new HttpError(404, "Nothing like that has been seen yet. Run a journey that goes there.");
          id = found.id;
          def = defOf(found);
        }
        if (store.pages.exists(id)) throw new HttpError(409, `There is already a page called "${id}".`);
        const page = await store.pages.write(id, def);
        broadcast({ t: "journeys" });
        return json(res, 200, { page });
      }
      case "PUT /page": {
        need("reviewer");
        const page = await store.pages.write(q.get("id"), (await body(req)).page);
        broadcast({ t: "journeys" });
        return json(res, 200, { page });
      }
      case "DELETE /page":
        need("reviewer");
        await store.pages.remove(q.get("id"));
        broadcast({ t: "journeys" });
        return json(res, 200, {});
      case "POST /page/link": {
        need("reviewer");
        const changed = await link(q.get("id"), { pages: store.pages, store, runs });
        broadcast({ t: "journeys" });
        return json(res, 200, { changed });
      }
      case "GET /journey/elements":
        return json(res, 200, await runs.shots.maps(q.get("id")));
      case "GET /journey":
        return json(res, 200, await detail(await store.read(q.get("id"))));
      case "PUT /journey": {
        need("reviewer");
        const b = await body(req);
        const saved = await store.write(q.get("id"), b.journey, b.baseRev);
        return json(res, 200, await detail(saved));
      }
      case "POST /journeys": {
        need("reviewer");
        const b = await body(req);
        return json(res, 201, await detail(await store.create({ name: b.name, folder: b.folder, journey: b.journey })));
      }
      case "POST /journey/duplicate": {
        need("reviewer");
        const b = await body(req);
        return json(res, 201, await detail(await store.duplicate(q.get("id"), b)));
      }
      case "POST /journey/move": {
        need("reviewer");
        const from = q.get("id");
        const moved = await store.move(from, (await body(req)).to);
        if (moved.id !== from) {
          await runs.renameJourney(from, moved.id);
          await reviews.renameJourney(from, moved.id);
        }
        return json(res, 200, await detail(moved));
      }
      case "DELETE /journey":
        need("reviewer");
        return json(res, 200, await store.remove(q.get("id")));
      case "POST /journeys/restore":
        need("reviewer");
        return json(res, 200, await detail(await store.restore((await body(req)).token)));
      case "GET /journey/share": {
        const jid = q.get("id");
        const { journey } = await store.read(jid);
        const html = await shareFile({ config, id: jid, journey, shots: await runs.shots.read(jid), shotPath: (name) => runs.shots.path(jid, name), threads: await reviews.list({ journey: jid, status: "open" }) });
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-disposition": `attachment; filename="${jid.split("/").pop()}.journey.html"` });
        return void res.end(html);
      }
      case "GET /journey/export": {
        const { journey } = await store.read(q.get("id"));
        const rel = path.relative(path.join(config.root, "tests"), config.file ?? path.join(config.root, "journey.config.mjs")).split(path.sep).join("/");
        return json(res, 200, { code: toPlaywright(journey, config, { id: q.get("id"), configImport: rel.startsWith(".") ? rel : "./" + rel }), file: `${q.get("id").split("/").pop()}.spec.mjs` });
      }

      case "GET /runs": {
        const list = await runs.list({ journey: q.get("journey") ?? undefined, limit: Number(q.get("limit")) || 40 });
        const live = [...active.values()].map((a) => slim(inFlight(a.run))).filter((r) => !q.get("journey") || r.journey === q.get("journey"));
        return json(res, 200, { runs: list, active: live });
      }
      case "GET /run": {
        const live = active.get(q.get("id"));
        const run = live ? inFlight(live.run) : await runs.get(q.get("id"));
        if (!run) throw new HttpError(404, "That run is no longer available.");
        // A bundle may leave films behind (they are large): a run whose film is not here shows none.
        if (run.film && !runs.filmPath(run.id, run.film.file)) delete run.film;
        return json(res, 200, { run });
      }
      case "POST /runs": {
        need("reviewer");
        const b = await body(req);
        const ids = b.all ? await store.list() : b.journeys ?? (b.journey ? [b.journey] : []);
        // The web app has to be up for browser journeys; iPhone journeys need the simulator to be free instead.
        const platforms = new Set();
        for (const id of ids) platforms.add(viewportOf(config, b.viewport ?? (await store.read(id)).journey.viewport).platform ?? "web");
        if (b.rerunOf) platforms.add(viewportOf(config, b.viewport ?? (await runs.get(b.rerunOf))?.viewport).platform ?? "web");
        if (platforms.has("web") && !(await answering(config.baseURL))) throw new HttpError(503, `Nothing is answering at ${config.baseURL}. Start your app, then run again.`);
        if (platforms.has("ios") && deviceBusy() === "live") throw new HttpError(409, "The iPhone is in use by a live session. Press Done there, then run again.");
        if (b.rerunOf) return json(res, 201, { runs: [await startRun({ rerunOf: b.rerunOf, viewport: b.viewport, by: me.name })] });
        if (!ids.length) throw new HttpError(400, "Choose a journey to run.");
        const started = [];
        for (const id of ids) started.push(await startRun({ id, viewport: b.viewport, by: me.name, quick: !!b.quick && ids.length === 1 }));
        return json(res, 201, { runs: started });
      }
      case "POST /run/cancel":
        need("reviewer");
        active.get(q.get("id"))?.controller.abort();
        return json(res, 200, {});

      case "GET /threads":
        return json(res, 200, { threads: await reviews.list({ journey: q.get("journey") ?? undefined, page: q.get("page") ?? undefined, status: q.get("status") ?? undefined }) });
      case "GET /reference": {
        // What the project already had: journeys described in documents, and screens pictured elsewhere.
        const all = await store.summaries();
        return json(res, 200, {
          captures: reference.captures(),
          briefs: reference.briefs().map(({ text, ...b }) => ({ ...b, journeys: all.filter((j) => j.brief === b.id).map((j) => ({ id: j.id, name: j.name, status: null })) })),
        });
      }
      case "PUT /capture/notes": {
        need("maintainer");
        const b = await body(req);
        try {
          return json(res, 200, { file: await reference.saveNote(String(b.group), String(b.id), b.notes) });
        } catch (error) {
          throw new HttpError(error.status ?? 400, error.message);
        }
      }
      case "GET /changes":
        return json(res, 200, await reference.changes(Number(q.get("days")) || 60));
      case "GET /brief": {
        const brief = reference.briefs().find((b) => b.id === q.get("id"));
        if (!brief) throw new HttpError(404, "That document is not there any more.");
        return json(res, 200, { brief: { ...brief, journeys: (await store.summaries()).filter((j) => j.brief === brief.id).map((j) => ({ id: j.id, name: j.name })) } });
      }
      case "GET /style":
        return json(res, 200, await style.get());
      case "POST /style/read": {
        // Reads the app's design tokens and type from a few of its pages: the first page, and where journeys begin.
        need("reviewer");
        if (!(await answering(config.baseURL))) throw new HttpError(503, `Nothing is answering at ${config.baseURL}. Start your app, then read again.`);
        const [setup] = setupRefs(config);
        const starts = [...new Set((await store.summaries()).map((j) => pathOf(j.start)).filter(Boolean))];
        await style.read(pw, await getBrowser(), { setup, addresses: ["/", ...starts.filter((a) => a !== "/").slice(0, 4)] });
        return json(res, 200, await style.get());
      }
      case "GET /atlas": {
        // The interaction atlas: as written by `journey-studio atlas build`, or (asked for, or never written) put
        // together now from the runs and scans there are. Nothing is written either way.
        const kept = q.get("fresh") ? null : await readAtlas(config);
        const atlas = kept ?? (await buildAtlas(config, { store, runs, pages: store.pages, scans: [scans, createScans(config, "pages-check")] }));
        return json(res, 200, { atlas, from: kept ? "file" : "runs" });
      }
      case "GET /map": {
        // How the app's screens lead to one another: by the steps of journeys (someone did this and arrived there),
        // and by the links each page holds. Worked out from pictures; nothing of it is written anywhere.
        const all = await view();
        const nodes = [...all.pages, ...all.proposals].filter((p) => !p.layer && p.route && p.route !== "/*" && !p.problem).map((p) => ({ key: p.key, id: p.id, name: p.name, route: p.route, declared: p.declared, thumb: p.thumb, journeys: p.journeys, dialogs: p.opens.length }));
        const at = (address) => {
          const pathname = pathOf(address ?? "");
          return pathname ? nodes.filter((n) => matchRoute(n.route, pathname)).sort((a, b) => (a.route.match(/[:*]/g)?.length ?? 0) - (b.route.match(/[:*]/g)?.length ?? 0))[0] ?? null : null;
        };
        const edges = [];
        for (const j of await store.summaries()) {
          const read = await store.read(j.id).catch(() => null);
          if (!read) continue;
          const shots = await runs.shots.read(j.id);
          let from = at(shots.start?.url);
          const labels = labelsOf(config, read.journey);
          read.journey.steps.forEach((step, i) => {
            const to = at(shots.steps[step.id]?.url);
            if (to && from && to.key !== from.key) edges.push({ kind: "step", from: from.key, to: to.key, journey: j.id, journeyName: read.journey.name, step: i, label: describeStep(step, labels) });
            if (to) from = to;
          });
        }
        // A link that is on nearly every page is the app's navigation, not a path from this page in particular.
        const links = new Map();
        const pageScans = (await scans.list()).filter((sc) => !sc.map?.layer && at(sc.url));
        const seenOn = new Map();
        for (const sc of pageScans) for (const h of new Set((sc.map?.act ?? []).map((a) => a.href && pathOf(a.href)).filter(Boolean))) seenOn.set(h, (seenOn.get(h) ?? 0) + 1);
        for (const sc of pageScans) {
          const from = at(sc.url);
          for (const a of sc.map?.act ?? []) {
            const to = a.href && at(a.href);
            if (!to || to.key === from.key || (seenOn.get(pathOf(a.href)) ?? 0) > Math.max(3, pageScans.length * 0.3)) continue;
            links.set(`${from.key} ${to.key}`, { kind: "link", from: from.key, to: to.key, label: a.name });
          }
        }
        for (const l of links.values()) if (!edges.some((e) => e.from === l.from && e.to === l.to)) edges.push(l);
        return json(res, 200, { nodes, edges });
      }
      case "GET /thread":
        return json(res, 200, { thread: await reviews.get(q.get("id")) });
      case "POST /threads": {
        need("reviewer");
        const b = await body(req);
        if (b.page) {
          // On a screen of the app: its picture is the one the person was looking at (a scan's, or a journey's).
          const frame = b.capture ? reference.capturePath(String(b.capture.group), String(b.capture.file)) : typeof b.shot === "string" ? (b.shotJourney ? runs.shots.path(b.shotJourney, b.shot) : scansFor(b.viewport)?.path(b.shot) ?? scans.path(b.shot)) : null;
          const thread = await reviews.create(me, { ...b, journey: "", journeyName: String(b.pageName ?? b.page), step: null, stepIndex: null, stepTitle: b.layer === "dialog" ? "Dialog" : b.layer === "menu" ? "Menu" : "Screen", run: null, expected: "" }, frame);
          if (config.review?.github?.auto) github.send(thread, me).catch((e) => log("GitHub: " + e.message));
          return json(res, 201, { thread });
        }
        const read = await store.read(b.journey);
        let frame = null, run = null;
        if (b.run) {
          run = await runs.get(b.run);
          const name = b.step ? run?.steps.find((s) => s.id === b.step)?.frame : run?.start?.frame;
          frame = run && name ? runs.framePath(run.id, name) : null;
        } else frame = runs.shots.path(b.journey, (b.step ?? "start") + ".jpg");
        const index = b.step ? read.journey.steps.findIndex((s) => s.id === b.step) : -1;
        const step = index >= 0 ? read.journey.steps[index] : (run?.snapshot?.steps ?? []).find((s) => s.id === b.step);
        const thread = await reviews.create(me, {
          ...b,
          journeyName: read.journey.name,
          stepIndex: b.step ? (index >= 0 ? index : (run?.steps.findIndex((s) => s.id === b.step) ?? null)) : null,
          stepTitle: step ? describeStep(step, labelsOf(config, read.journey)) : b.step ? "A step that has since been removed" : "Starting screen",
          expected: step ? (step.expect ?? []).map(describeCheck).join("\n") : "",
          runN: run?.n ?? null,
          viewport: run?.viewport ?? b.viewport ?? "",
          url: (b.step ? run?.steps.find((s) => s.id === b.step)?.url : run?.start?.url) ?? b.url ?? "",
        }, frame);
        if (thread.run) runs.keepForever([thread.run]);
        if (config.review?.github?.auto) github.send(thread, me).catch((e) => log("GitHub: " + e.message));
        return json(res, 201, { thread });
      }
      case "PATCH /thread": {
        need("reviewer");
        const b = await body(req);
        let thread;
        if (b.status) {
          need("maintainer");
          thread = await reviews.setStatus(me, q.get("id"), b.status);
          github.push(thread);
        } else thread = await reviews.edit(me, q.get("id"), b, can(me, "maintainer"));
        return json(res, 200, { thread });
      }
      case "DELETE /thread":
        need("reviewer");
        await reviews.remove(me, q.get("id"), can(me, "maintainer"));
        return json(res, 200, {});
      case "POST /thread/comments":
        need("reviewer");
        return json(res, 201, { thread: await reviews.comment(me, q.get("id"), (await body(req)).body) });
      case "POST /thread/verdict": {
        need("reviewer");
        const b = await body(req);
        const run = b.run ? await runs.get(b.run) : null;
        const thread = await reviews.verdict(me, q.get("id"), { run: run?.id, runN: run?.n, runStatus: run?.status, verdict: b.verdict, note: b.note });
        if (run) runs.keepForever([run.id]);
        return json(res, 201, { thread });
      }
      case "POST /thread/github":
        need("reviewer");
        return json(res, 200, { thread: await github.send(await reviews.get(q.get("id")), me) });

      case "GET /people":
        need("admin");
        return json(res, 200, { people: await accounts.list() });
      case "POST /people": {
        need("admin");
        const b = await body(req);
        return json(res, 201, await accounts.invite(b.name, b.role));
      }
      case "PATCH /person":
        need("admin");
        return json(res, 200, await accounts.update(me, q.get("id"), await body(req)));
    }
    throw new HttpError(404, "Not found.");
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://studio");
    try {
      protect(req, res);
      // For whatever keeps the Studio running to ask whether it is up, by whatever name it knows it. Says nothing about the project.
      if (url.pathname === "/healthz") return json(res, 200, { ok: true });
      if (!allowedHost(req.headers.host)) throw new HttpError(403, "This address is not allowed to reach the Studio.");
      if (url.pathname.startsWith("/api/")) {
        if (req.method !== "GET" && !sameOrigin(req)) throw new HttpError(403, "Cross-site requests are not allowed.");
        return await api(req, res, url, await whoIs(req));
      }
      if (url.pathname.startsWith("/files/")) {
        const me = await whoIs(req);
        if (!me) throw new Forbidden("Sign in to continue.", 401);
        const q = url.searchParams;
        const versioned = q.has("v");
        if (url.pathname === "/files/shot") return sendFile(res, runs.shots.path(q.get("journey") ?? "", q.get("name") ?? ""), { immutable: versioned });
        if (url.pathname === "/files/run") return sendFile(res, runs.framePath(q.get("id") ?? "", q.get("name") ?? ""), { immutable: true });
        if (url.pathname === "/files/film") return sendFile(res, runs.filmPath(q.get("id") ?? "", q.get("name") ?? ""), { immutable: true, range: req.headers.range ?? null });
        if (url.pathname === "/files/page") return sendFile(res, (q.get("size") ? scansFor(q.get("size")) : scans)?.path(q.get("name") ?? "") ?? null, { immutable: versioned });
        if (url.pathname === "/files/capture") return sendFile(res, reference.capturePath(q.get("g") ?? "", q.get("name") ?? ""), {});
        if (url.pathname === "/files/thread") return sendFile(res, reviews.framePath(q.get("name") ?? ""), { immutable: true });
        throw new HttpError(404, "Not found.");
      }
      if (req.method !== "GET") throw new HttpError(405, "Not allowed.");
      const asset = path.join(UI, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
      if (url.pathname !== "/" && asset.startsWith(UI) && existsSync(asset) && !(await fs.stat(asset)).isDirectory())
        return sendFile(res, asset, { immutable: url.pathname.startsWith("/assets/") });
      if (!existsSync(path.join(UI, "index.html"))) {
        res.writeHead(503, { "content-type": "text/plain" });
        return res.end("The Studio UI has not been built. Run: npm run build (in the journey-studio package).");
      }
      return sendFile(res, path.join(UI, "index.html"));
    } catch (error) {
      const status = error.status ?? (error instanceof NotFound ? 404 : error instanceof Conflict ? 409 : error instanceof JourneyError || error instanceof ReviewError ? 400 : 500);
      if (status === 500) log(error.stack ?? String(error));
      if (!res.headersSent) json(res, status, { error: status === 500 ? "Something went wrong in the Studio. See the terminal for details." : error.message, conflict: error instanceof Conflict || undefined });
    }
  });

  // ---- websocket -----------------------------------------------------------------------------

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", async (req, socket, head) => {
    const me = allowedHost(req.headers.host) && sameOrigin(req) ? await accounts.fromRequest(req).catch(() => null) : null;
    if (!me || new URL(req.url, "http://studio").pathname !== "/ws") {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws);
      let session = null;
      const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
      const endSession = async () => {
        const s = session;
        await s?.close();
        if (session === s) session = null;
      };
      if (uiBuild) send({ t: "ui", build: uiBuild });
      for (const a of active.values()) send({ t: "run", run: slim(inFlight(a.run)) });
      ws.on("message", async (raw, binary) => {
        if (binary) return;
        let m;
        try {
          m = JSON.parse(raw.toString());
        } catch {
          return;
        }
        try {
          if (m.t === "start") {
            if (readOnly) return send({ t: "notice", level: "error", message: "This Studio is for looking and commenting." });
            if (!can(me, "reviewer")) return send({ t: "notice", level: "error", message: "Recording needs reviewer access." });
            await endSession();
            const vp = viewportOf(config, m.viewport ?? m.journey?.viewport);
            const wires = { config, runs, send: (x) => session === s && send({ ...x, live: true }), sendFrame: (buf) => session === s && ws.readyState === 1 && ws.bufferedAmount < 4e6 && ws.send(buf) };
            const s = vp.platform === "ios" ? new IosLiveSession(wires) : new LiveSession({ ...wires, getBrowser });
            session = s;
            s.start({ id: m.id, journey: m.journey, viewport: vp.platform === "ios" ? vp : m.viewport, upTo: m.upTo });
            return;
          }
          if (m.t === "stop") return void (await endSession());
          if (!session) return;
          switch (m.t) {
            case "mouse": return void session.mouse(m);
            case "key": return void session.key(m);
            case "paste": return void session.paste(m.text);
            case "insert": return void session.insert(m.name);
            case "mode": return void session.setMode(m.mode, m.purpose, m.token);
            case "climb": return void session.climb(m.delta);
            case "choose": return void session.choose(m.value);
            case "goto": return void session.goto(m.url);
            case "reload": return void session.reload();
            case "forward": return void session.forward(m.steps);
            case "verify": return void session.verify(m.check, m.token);
            case "cursor": return void session.setCursor(m.cursor);
          }
        } catch (error) {
          send({ t: "notice", level: "error", message: String(error.message).split("\n")[0] });
        }
      });
      ws.on("close", () => {
        clients.delete(ws);
        endSession();
      });
    });
  });

  let poller = null;
  return {
    server,
    accounts,
    store,
    runs,
    reviews,
    github,
    async listen(port, host) {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, resolve);
      });
      if ((await github.status()).enabled) {
        poller = setInterval(() => github.pull().catch(() => {}), 60000);
        poller.unref();
      }
      return server.address().port;
    },
    async close() {
      clearInterval(poller);
      clearInterval(uiWatch);
      for (const c of clients) c.terminate();
      for (const a of active.values()) a.controller.abort();
      store.close();
      await dropWarm();
      // Data someone was holding on to is removed with the Studio.
      await Promise.all([...looks.values()].map((l) => dropLook(l).catch(() => {})));
      await browser?.close().catch(() => {});
      await new Promise((r) => server.close(r));
    },
  };
}

export async function startStudio(config, flags = {}) {
  const dim = (s) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
  const bold = (s) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);
  const readOnly = !!config.server?.readOnly;
  const stopApp = readOnly ? undefined : await ensureApp(config, { log: (m) => console.log(dim(m)) }).catch((e) => (console.log(dim(e.message.split("\n")[0])), null));
  const studio = await createStudio(config, { log: (m) => console.error(dim(m)) });
  const host = flags.host ?? config.server?.host ?? "127.0.0.1";
  let port = Number(flags.port ?? config.server?.port ?? 4777);
  for (let attempt = 0; ; attempt++) {
    try {
      port = await studio.listen(port, host);
      break;
    } catch (error) {
      if (error.code !== "EADDRINUSE" || flags.port || attempt > 20) throw Object.assign(new Error(error.code === "EADDRINUSE" ? `Port ${port} is already in use.` : error.message), { expected: true });
      port++;
    }
  }
  const address = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;
  console.log(`\n  ${bold("Journey Studio")} ${dim("·")} ${config.name}\n\n  ${bold(address)}\n  ${readOnly ? dim("Served for looking and commenting") : `${dim("Testing")} ${config.baseURL}${stopApp === null ? dim("  (not running yet)") : ""}`}\n  ${dim("Journeys in")} ${path.relative(process.cwd(), config.journeysPath) || "."}/\n`);
  if (readOnly) {
    // A key printed by a server ends up in its logs. The first person is added by hand instead.
    if (!(await studio.accounts.list()).length) console.log(`  ${bold("Nobody can sign in yet.")} Add the first person:\n  journey-studio people add "Your name" --role admin\n`);
  } else {
    const first = await studio.accounts.bootstrap();
    if (first) console.log(`  ${bold("Your admin key")} ${dim("(shown once, keep it safe)")}\n  ${first.key}\n`);
  }
  if (flags.open !== false && !process.env.CI) {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start \"\"" : "xdg-open";
    exec(`${cmd} ${address}`, () => {});
  }
  const stop = async () => {
    stopApp?.();
    await studio.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  return studio;
}
