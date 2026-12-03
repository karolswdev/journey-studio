// Executes a journey in a real browser. The Studio's live session and `journey-studio run` share this code,
// so a step behaves the same while recording, in a run and in CI.
import { setupValues } from "./config.mjs";
import { begin, scenarioOf } from "./setups.mjs";
import { keysOf } from "./scenario.mjs";
import { mapPage, toLocator } from "./locators.mjs";
import { createPages, seenOn } from "./pages.mjs";

let declared = null;
import { describeCheck, describeLocator, describeStep } from "./schema.mjs";
import { filmArgs, filmSettle, pageScript, recordFilm } from "./film.mjs";

/** What each named value is called: the scenario's own keys, then what the setup provides (which wins a shared name). */
export const labelsOf = (config, journey) => {
  const setup = config.setups?.[journey.setup?.use];
  let keys = [];
  try {
    const s = scenarioOf(config, journey.setup);
    keys = s ? keysOf(setup?.fields, s.raw, s.values).map((k) => [k.key, k.label]) : [];
  } catch {}
  return { ...Object.fromEntries(keys), ...Object.fromEntries(Object.entries(setup?.provides ?? {}).map(([k, v]) => [k, v.label])) };
};

export class StepError extends Error {
  constructor(message, hint) {
    super(message);
    this.hint = hint;
  }
}

/**
 * What a page gets when it asks for the camera (`browser.camera`). Left unsaid, that depends on the machine: one with
 * no camera answers "no camera found", one with a camera and nobody to ask answers "not allowed", and the app shows
 * a different screen for each. Said, it is the same everywhere: the browser is given a stand-in camera (a moving test
 * picture, never the machine's own), and the page is either refused it ("denied") or handed it ("fake").
 */
export function cameraOf(config) {
  const how = config.browser?.camera;
  if (how === undefined || how === null) return { args: [], permissions: [] };
  if (how === "denied") return { args: ["--use-fake-device-for-media-stream", "--deny-permission-prompts"], permissions: [] };
  if (how === "fake") return { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"], permissions: ["camera"] };
  throw Object.assign(new Error(`browser.camera in journey.config.mjs is "${how}". It can be "denied" (the page is refused the camera) or "fake" (the page gets a stand-in camera).`), { expected: true });
}

export async function launchBrowser(config, pw, { headless, args: extra = [] } = {}) {
  const b = config.browser ?? {};
  const args = [...cameraOf(config).args, ...extra];
  const options = {
    headless: headless ?? b.headless ?? true,
    channel: process.env.JOURNEY_BROWSER_CHANNEL || b.channel,
    executablePath: b.executablePath,
    ...(args.length ? { args } : {}),
  };
  try {
    return await pw.chromium.launch(options);
  } catch (error) {
    if (!options.channel && !options.executablePath && /Executable doesn't exist|install/i.test(error.message)) {
      // No bundled Chromium: fall back to the Chrome already on this machine.
      try {
        return await pw.chromium.launch({ ...options, channel: "chrome" });
      } catch {}
      throw new Error('No browser to drive. Run "npx playwright install chromium", or set browser.channel to "chrome".');
    }
    throw error;
  }
}

export function viewportOf(config, id) {
  const key = id && config.viewports[id] ? id : Object.keys(config.viewports)[0];
  return { id: key, ...config.viewports[key] };
}

/** The pixel density pictures are taken at for a viewport. */
export const scaleOf = (config, v) => v.deviceScaleFactor ?? config.screenshots?.scale ?? 2;

/**
 * @param colorScheme  This run's colour scheme, in place of the config's (`run --color-scheme dark`).
 * @param motion       "full" or "reduced", in place of the config's `browser.reducedMotion` (a film is made with motion).
 */
export async function newContext(browser, config, viewportId, { colorScheme, motion } = {}) {
  const v = viewportOf(config, viewportId);
  const b = config.browser ?? {};
  const context = await browser.newContext({
    viewport: { width: v.width, height: v.height },
    // Captures are taken at twice the size by default, so a picture stays sharp when it fills the screen.
    deviceScaleFactor: scaleOf(config, v),
    isMobile: !!v.mobile,
    hasTouch: !!v.mobile,
    userAgent: v.userAgent,
    locale: b.locale ?? "en-US",
    timezoneId: b.timezone,
    colorScheme: colorScheme ?? b.colorScheme ?? "light",
    reducedMotion: motion ? (motion === "full" ? "no-preference" : "reduce") : b.reducedMotion === false ? "no-preference" : "reduce",
    baseURL: config.baseURL,
    permissions: cameraOf(config).permissions,
  });
  context.setDefaultTimeout(config.timeout);
  context.setDefaultNavigationTimeout(Math.max(config.timeout, 15000));
  // Chromium's headless shell has no media permission prompt UI and rejects getUserMedia with NotSupportedError instead
  // of NotAllowedError even with --deny-permission-prompts. Enforce NotAllowedError consistently across Chrome and
  // headless Chromium whenever the project asks for the camera to be denied.
  if (b.camera === "denied") {
    await context.addInitScript(() => {
      const deny = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
      const md = navigator.mediaDevices;
      if (md?.getUserMedia) {
        const orig = md.getUserMedia.bind(md);
        Object.defineProperty(md, "getUserMedia", {
          configurable: true,
          value: (constraints) => (constraints?.video ? deny() : orig(constraints)),
        });
      }
      if (navigator.permissions?.query) {
        const origQuery = navigator.permissions.query.bind(navigator.permissions);
        Object.defineProperty(navigator.permissions, "query", {
          configurable: true,
          value: (desc) =>
            desc?.name === "camera"
              ? Promise.resolve({ state: "denied", name: "camera", onchange: null, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })
              : origQuery(desc),
        });
      }
    });
  }
  if (b.initScript) await context.addInitScript(b.initScript);
  await stayOnTheApp(context, config);
  return { context, viewport: v };
}

/** The origins a browser driven by a shared Studio may open: the app, and any the project lists in `browser.origins`. */
export function allowedOrigins(config) {
  const out = new Set();
  for (const u of [config.baseURL, ...(config.browser?.origins ?? [])])
    try {
      out.add(new URL(u).origin);
    } catch {}
  return out;
}

/**
 * On a Studio that other people sign in to, this browser runs on someone's server and they see its pictures, so a
 * journey must not be able to send it anywhere it likes (the machine's own services, the network behind it).
 * Pages may be opened only on the app's origin. A Studio used alone on its own machine is not held to this.
 */
async function stayOnTheApp(context, config) {
  if (config.review?.access !== "team") return;
  const allowed = allowedOrigins(config);
  const outside = (url) => {
    if (url.protocol !== "http:" && url.protocol !== "https:") return !["about:", "data:", "blob:"].includes(url.protocol);
    return !allowed.has(url.origin);
  };
  await context.route(outside, (route) => {
    const request = route.request();
    return request.isNavigationRequest() && !request.frame().parentFrame() ? route.abort("blockedbyclient") : route.fallback();
  });
  // A redirect is followed by the browser without asking, so where a page ended up is checked as well.
  context.on("page", (page) =>
    page.on("framenavigated", (frame) => {
      if (frame.parentFrame()) return;
      let url;
      try {
        url = new URL(frame.url());
      } catch {
        return;
      }
      if (outside(url)) void page.goto("about:blank").catch(() => {});
    }),
  );
}

/** Says why a page did not open when the reason is the rule above. */
export const blockedHint = (config, error) => (/ERR_BLOCKED_BY_CLIENT/.test(String(error?.message)) && config.review?.access === "team" ? `A shared Studio only opens pages of the app at ${config.baseURL}. Other addresses can be allowed in journey.config.mjs: browser.origins.` : null);

/** Makes the journey's starting data. Returns the named values it provides and a cleanup that never throws. */
export const prepare = (config, journey, { context, page, viewport, log = () => {} }) => begin(config, journey.setup, { platform: "web", context, page, viewport, log });

/** A short mark of a journey's starting values as they are now. Two runs with the same mark began from the same data. */
export function stampOf(config, ref) {
  try {
    const text = JSON.stringify(scenarioOf(config, ref)?.values ?? null);
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return h.toString(36);
  } catch {
    return "";
  }
}

/** The free text of the starting data (a household's name, the foods in it): words that are data wherever they show up. */
export function dataWords(config, journey) {
  const setup = config.setups?.[journey.setup?.use];
  if (!setup) return [];
  const out = new Set();
  const walk = (fields, values) => {
    for (const f of fields ?? []) {
      const v = values?.[f.key];
      if (f.type === "text" && typeof v === "string" && v.trim().length >= 4) out.add(v.trim());
      if (f.type === "list" && Array.isArray(v)) for (const row of v) walk(f.fields, row);
      if (f.type === "group") walk(f.fields, v);
    }
  };
  try {
    walk(setup.fields, scenarioOf(config, journey.setup)?.values);
  } catch {}
  return [...out];
}

export function fillVars(text, vars) {
  return String(text ?? "").replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, name) => {
    if (!(name in vars)) throw new StepError(`This journey uses {{${name}}}, but its starting data does not provide it.`, "Choose a setup that provides this value, or type the text instead.");
    return vars[name].value;
  });
}

export const usesSecret = (text, vars) => [...String(text ?? "").matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].some((m) => vars[m[1]]?.secret);

export function absolute(config, url) {
  return /^https?:\/\//.test(url) ? url : config.baseURL + (url.startsWith("/") ? url : "/" + url);
}

const frac = (box, vp) =>
  box && vp ? { x: box.x / vp.width, y: box.y / vp.height, w: box.width / vp.width, h: box.height / vp.height } : null;

/**
 * Where words are on the page: around the letters themselves, every line of them, not around the block they sit in
 * (a paragraph is as wide as its column whatever it says).
 */
async function wordsBox(locator, page) {
  try {
    const r = await locator.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let n; (n = walker.nextNode()); ) {
        if (!n.nodeValue.trim()) continue;
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) {
          if (r.width < 1 || r.height < 1) continue;
          (x0 = Math.min(x0, r.left)), (y0 = Math.min(y0, r.top)), (x1 = Math.max(x1, r.right)), (y1 = Math.max(y1, r.bottom));
        }
      }
      if (x1 <= x0 || y1 <= y0) return null;
      // Never beyond what the element shows of itself (text cut off by its box stays cut off).
      const own = el.getBoundingClientRect();
      (x0 = Math.max(x0, own.left)), (y0 = Math.max(y0, own.top)), (x1 = Math.min(x1, own.right)), (y1 = Math.min(y1, own.bottom));
      return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
    }, null, { timeout: 500 });
    if (r) return frac(r, page.viewportSize());
  } catch {}
  return boxOf(locator, page);
}

async function boxOf(locator, page) {
  try {
    return frac(await locator.boundingBox({ timeout: 500 }), page.viewportSize());
  } catch {
    return null;
  }
}

/** Says what went wrong in terms of the page, not the automation library. */
async function explain(error, page, spec, config, what) {
  if (error instanceof StepError) return error;
  const message = String(error?.message ?? error);
  const blocked = blockedHint(config, error);
  if (blocked) return new StepError("That address is outside the app.", blocked);
  if (!spec) return new StepError(message.split("\n")[0]);
  const name = describeLocator(spec);
  let count = 0;
  try {
    count = await toLocator(page, spec, config).count();
  } catch {}
  if (count === 0)
    return new StepError(`Couldn't find ${name}.`, "The page may not have reached this point, or the control was renamed. Open live at this step and pick it again.");
  if (count > 1 && /strict mode/.test(message))
    return new StepError(`${name} matches ${count} elements.`, "Pick the element again so the Studio can tell them apart.");
  if (/intercepts pointer events/.test(message))
    return new StepError(`${name} is covered by something else.`, "A dialog, toast or overlay is on top of it.");
  if (/element is outside of the viewport/.test(message))
    return new StepError(`${name} is on the page but cannot be reached.`, "It is clipped or pushed out of view by what holds it (a row slid aside, a panel that does not scroll).");
  // Only the browser's own words: the element it prints carries class names such as "disabled:opacity-50".
  if (/element is not enabled/.test(message)) return new StepError(`${name} is disabled.`, "An earlier step may need to fill something in first.");
  if (/not visible|hidden/.test(message) && what !== "hidden") return new StepError(`${name} is on the page but not visible.`);
  if (/Timeout/.test(message)) return new StepError(`${name} was not ready in time.`);
  return new StepError(message.split("\n")[0]);
}

/** Whether a thing, given where it is as fractions of the window, can be seen whole (or as much of it as fits). */
const inView = (b) => !!b && b.x >= -0.002 && b.y >= -0.002 && b.x + Math.min(b.w, 1) <= 1.002 && b.y + Math.min(b.h, 1) <= 1.002;

/**
 * @param onScroll  Told when the page had to be scrolled to reach the step's control: how far what is on the page
 *                  moved (as fractions of the window), and a picture of the page once it had.
 * @param beforeAct Told where the control is just before it is used (a film shows the pointer going there).
 * @param snap      How that picture is taken. Default: `capture`.
 */
export async function performStep(page, step, { config, vars, onScroll, beforeAct, snap }) {
  const timeout = step.timeout ?? config.timeout;
  const target = step.target ? toLocator(page, step.target, config) : null;
  let box = null;
  if (!target && !["goto", "expect", "press"].includes(step.action))
    throw new StepError("This step has no control chosen yet.", "Select the step and pick the control on the page.");
  try {
    if (target && step.action !== "expect") {
      await target.waitFor({ state: "visible", timeout });
      box = await boxOf(target, page);
      // A control further down the page is scrolled to first, as a person would, and that is a moment of its own:
      // the control is then measured where it is when it is used, not where it was before the page moved.
      if (box && !inView(box)) {
        await target.scrollIntoViewIfNeeded({ timeout }).catch(() => {});
        await still(page, 1500);
        const now = await boxOf(target, page);
        if (now && (Math.abs(now.x - box.x) > 0.01 || Math.abs(now.y - box.y) > 0.01)) await onScroll?.({ dx: now.x - box.x, dy: now.y - box.y, picture: await (snap ?? (() => capture(page, config)))().catch(() => null) });
        box = now ?? box;
      }
    }
    if (beforeAct) await beforeAct({ box, step });
    switch (step.action) {
      case "click":
        await target.click({ timeout });
        break;
      case "fill": {
        if (usesSecret(step.value, vars)) await target.evaluate((el) => el.setAttribute("data-js-private", ""));
        await target.fill(fillVars(step.value, vars), { timeout });
        break;
      }
      case "press":
        if (target) await target.press(step.key, { timeout });
        else await page.keyboard.press(step.key);
        break;
      case "select": {
        const value = fillVars(step.value, vars);
        await target.selectOption({ label: value }, { timeout: Math.min(timeout, 2500) }).catch(() => target.selectOption(value, { timeout }));
        break;
      }
      case "check":
        await target.check({ timeout });
        break;
      case "uncheck":
        await target.uncheck({ timeout });
        break;
      case "hover":
        await target.hover({ timeout });
        break;
      case "goto":
        await page.goto(absolute(config, fillVars(step.url, vars)), { waitUntil: "domcontentloaded" });
        break;
    }
  } catch (error) {
    throw await explain(error, page, step.target, config);
  }
  return box;
}

/**
 * Where a check that held is on the page right now. A check holds the moment its element shows, and the page may still
 * be moving then (a picture loads and pushes the text down), so its place is read again just before the picture is taken.
 */
/**
 * Of everything a locator finds, the one a person can actually see: in view, with nothing lying over it. The same
 * words are often on the page twice, once in a dialog and once on the page behind it, and the mark belongs on the
 * copy that shows. Falls back to the first when none qualifies.
 */
async function onTop(locator) {
  try {
    const n = Math.min(await locator.count(), 12);
    for (let i = 0; i < n; i++) {
      const shown = await locator.nth(i).evaluate((el) => {
        let r = el.getBoundingClientRect();
        // Aim at the words themselves when there are some: a block is wider than what it says.
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let t; (t = walker.nextNode()); ) {
          if (!t.nodeValue.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(t);
          const first = [...range.getClientRects()].find((x) => x.width > 1 && x.height > 1);
          if (first) r = first;
          break;
        }
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
        const top = document.elementFromPoint(x, y);
        return !!top && (el.contains(top) || top.contains(el));
      }, null, { timeout: 500 }).catch(() => false);
      if (shown) return locator.nth(i);
    }
  } catch {}
  return locator.first();
}

export async function whereCheck(page, check, { config, vars }) {
  if (check.type === "text") return wordsBox(await onTop(page.getByText(fillVars(check.text, vars), { exact: check.exact !== false }).and(page.locator(":not(#__next-route-announcer__, #__next-route-announcer__ *, script, style)")).filter({ visible: true })), page);
  if (!check.target || check.type === "url" || check.type === "hidden" || check.type === "absent") return null;
  return boxOf(await onTop(toLocator(page, check.target, config)), page);
}

/** Brings what a check saw to the middle of the window, for a picture of it there. */
export async function lookAt(page, check, { config, vars }) {
  const found = check.type === "text" ? page.getByText(fillVars(check.text, vars), { exact: check.exact !== false }).and(page.locator(":not(#__next-route-announcer__, #__next-route-announcer__ *, script, style)")).filter({ visible: true }) : check.target ? toLocator(page, check.target, config) : null;
  if (!found) return;
  await found.first().evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }), null, { timeout: 800 }).catch(() => {});
  await still(page, 1500);
}

/** Remembers how far everything on the page is scrolled, and puts it all back. */
export const scrollMemory = (page) => ({
  keep: () =>
    page.evaluate(() => {
      window.__journeyScroll = [[null, scrollX, scrollY], ...[...document.querySelectorAll("*")].filter((el) => el.scrollTop || el.scrollLeft || el.scrollHeight > el.clientHeight + 4).map((el) => [el, el.scrollLeft, el.scrollTop])];
    }).catch(() => {}),
  restore: async () => {
    await page.evaluate(() => {
      for (const [el, x, y] of window.__journeyScroll ?? []) {
        if (!el) scrollTo({ left: x, top: y, behavior: "instant" });
        else if (el.isConnected) (el.scrollLeft = x), (el.scrollTop = y);
      }
      delete window.__journeyScroll;
    }).catch(() => {});
    await still(page, 1200);
  },
});

export async function performCheck(page, check, { config, vars, timeout }) {
  const t = timeout ?? config.timeout;
  try {
    if (check.type === "text") {
      const text = fillVars(check.text, vars);
      const loc = page
        .getByText(text, { exact: check.exact !== false })
        .and(page.locator(":not(#__next-route-announcer__, #__next-route-announcer__ *, script, style)"))
        .filter({ visible: true })
        .first();
      try {
        await loc.waitFor({ state: "visible", timeout: t });
      } catch {
        throw new StepError(`Expected to see “${text}”, but it is not on the page.`);
      }
      return wordsBox(loc, page);
    }
    if (check.type === "url") {
      const want = fillVars(check.url, vars);
      const matches = (url) => {
        const u = new URL(url);
        const got = u.pathname + u.search;
        if (/^https?:\/\//.test(want)) return url === want;
        if (want.includes("*")) return new RegExp("^" + want.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$").test(got);
        return want.includes("?") ? got === want : u.pathname === want;
      };
      try {
        await page.waitForURL(matches, { timeout: t });
      } catch {
        const u = new URL(page.url());
        throw new StepError(`Expected the address to be ${want}, but it is ${u.pathname + u.search}.`);
      }
      return null;
    }
    if (check.type === "absent") {
      // The other side of "text": these words are nowhere a person could read them. Held as soon as that is so.
      const text = fillVars(check.text, vars);
      const loc = page.getByText(text, { exact: check.exact !== false }).and(page.locator(":not(#__next-route-announcer__, #__next-route-announcer__ *, script, style)")).filter({ visible: true });
      const until = Date.now() + t;
      while ((await loc.count()) > 0) {
        // Where the words that should not be there are, so the picture can point at them.
        if (Date.now() > until) throw Object.assign(new StepError(`Expected not to see “${text}”, but it is on the page.`), { box: await wordsBox(await onTop(loc), page) });
        await page.waitForTimeout(100);
      }
      return null;
    }
    if (!check.target) throw new StepError("This check has no element chosen yet.");
    const loc = toLocator(page, check.target, config);
    if (check.type === "hidden") {
      try {
        await loc.first().waitFor({ state: "hidden", timeout: t });
      } catch {
        throw Object.assign(new StepError(`Expected ${describeLocator(check.target)} to be gone, but it is still showing.`), { box: await boxOf(await onTop(loc), page) });
      }
      return null;
    }
    try {
      await loc.first().waitFor({ state: "visible", timeout: t });
    } catch (error) {
      throw await explain(error, page, check.target, config);
    }
    if (check.type === "enabled" || check.type === "disabled") {
      // The control is showing; whether it can be used is what is asked. Given time to become so, as a person would give it.
      const want = check.type === "enabled";
      const until = Date.now() + t;
      while ((await loc.first().isEnabled({ timeout: 1000 }).catch(() => !want)) !== want) {
        if (Date.now() > until) throw Object.assign(new StepError(want ? `Expected ${describeLocator(check.target)} to be enabled, but it is disabled.` : `Expected ${describeLocator(check.target)} to be disabled, but it can be used.`), { box: await boxOf(await onTop(loc), page) });
        await page.waitForTimeout(100);
      }
    }
    if (check.type === "value") {
      const want = fillVars(check.value, vars);
      const until = Date.now() + t;
      for (;;) {
        const got = await loc.first().inputValue({ timeout: 1000 }).catch(() => loc.first().innerText({ timeout: 1000 }).catch(() => ""));
        if (got === want) break;
        if (Date.now() > until) throw Object.assign(new StepError(`Expected ${describeLocator(check.target)} to contain “${want}”, but it contains “${got}”.`), { box: await boxOf(await onTop(loc), page) });
        await page.waitForTimeout(100);
      }
    }
    return boxOf(loc.first(), page);
  } catch (error) {
    if (error instanceof StepError) throw error;
    throw new StepError(String(error.message).split("\n")[0]);
  }
}

/** Waits for the page to stop moving so a capture shows the result, not the transition. */
export async function settle(page, ms = 1200) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: ms }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))).catch(() => {});
  await still(page, ms + 800);
}

/**
 * Waits until the page has stopped moving. Taking the picture ends every animation that has an end (a list sliding
 * in, a message rising into place), so anything measured before that would be where things were on their way, not
 * where the picture shows them. Those animations are ended here first; then the page is watched until nothing on it
 * has moved or scrolled for a few frames.
 */
export async function still(page, ms = 2500) {
  await page
    .evaluate(
      (limit) =>
        new Promise((resolve) => {
          const finish = () => {
            for (const a of document.getAnimations()) {
              try {
                if (Number.isFinite(a.effect?.getComputedTiming().endTime)) a.finish();
              } catch {}
            }
          };
          const where = () => {
            let out = `${scrollX},${scrollY}`;
            for (const el of document.querySelectorAll("main, [role=dialog], [role=menu], [role=listbox], h1, h2, h3, button, a, input, textarea, [data-testid], p, li")) {
              const r = el.getBoundingClientRect();
              out += `|${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)},${el.scrollTop | 0}`;
              if (out.length > 40000) break;
            }
            return out;
          };
          const t0 = performance.now();
          let last = "", same = 0;
          const tick = () => {
            finish();
            const now = where();
            same = now === last ? same + 1 : 0;
            last = now;
            if (same >= 8 || performance.now() - t0 > limit) return resolve();
            requestAnimationFrame(tick);
          };
          tick();
        }),
      ms,
    )
    .catch(() => {});
}

/** A secret never appears in a picture, not even its length: a field holding one is drawn as eight dots. */
export const SECRET = 'input[type="password"], input[data-js-private], textarea[data-js-private]';
const DOT = "radial-gradient(circle at 4px 50%, #6b7280 0 3px, transparent 3.7px)";
const each = (dots, last) => [...Array.from({ length: 8 }, (_, i) => dots(i)), last].join(",");
// Eight dot layers inside the padding, and one empty layer so the field keeps its own background edge to edge.
export const PRIVATE_STYLE = `:is(${SECRET})[data-js-filled]{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;background-image:${each(() => DOT, "linear-gradient(transparent,transparent)")}!important;background-position:${each((i) => `${i * 11}px 0`, "0 0")}!important;background-size:${each(() => "8px 100%", "auto")}!important;background-repeat:no-repeat!important;background-origin:${each(() => "content-box", "border-box")}!important;background-clip:${each(() => "content-box", "border-box")}!important}`;

export async function capture(page, config) {
  const shots = config.screenshots ?? {};
  // Anything else marked private is not a text field, so it is blanked instead.
  // A secret field the marker below could not reach (inside a shadow root, say) is blanked the old way.
  const mask = ["[data-js-private]:not(input, textarea)", `:is(${SECRET}):not([data-js-filled], [data-js-empty])`, ...(shots.mask ?? [])].map((s) => page.locator(s));
  await page.evaluate((sel) => {
    for (const el of document.querySelectorAll(sel)) (el.toggleAttribute("data-js-filled", !!el.value), el.toggleAttribute("data-js-empty", !el.value));
  }, SECRET).catch(() => {});
  return page.screenshot({
    type: "jpeg",
    quality: 82,
    mask,
    maskColor: "#9aa0ab",
    animations: "disabled",
    caret: "hide",
    style: PRIVATE_STYLE + ((shots.hide ?? []).length ? `${shots.hide.join(",")}{visibility:hidden!important}` : ""),
    timeout: config.timeout ?? 8000,
  });
}

/**
 * The browser as a driver. The iOS driver in ios.mjs has the same shape, so one runner plays both.
 * @param film  The film's settings (see film.mjs), or nothing. A filmed run has a browser of its own, launched so its
 *              frames have the film's pixel density, and waits for what is happening instead of a fixed time.
 */
export async function webDriver(config, pw, viewport, { browser: shared, film, colorScheme, motion } = {}) {
  const scale = film ? (film.scale ?? scaleOf(config, viewport)) : null;
  const own = film ? await launchBrowser(config, pw, { args: filmArgs(scale, film.gpu) }) : null;
  const browser = own ?? shared ?? (await launchBrowser(config, pw));
  let context, page, env, recorder = null, filmError = null;
  const pictured = async (take) => {
    await recorder?.pause();
    try {
      return await take();
    } finally {
      await recorder?.resume();
    }
  };
  return {
    platform: "web",
    viewport,
    async prepare(journey, log) {
      const made = await newContext(browser, config, viewport.id, { colorScheme, motion: film ? film.motion : motion });
      context = made.context;
      if (film) await context.addInitScript(pageScript({ pointer: film.pointer, hide: config.screenshots?.hide ?? [], mask: config.screenshots?.mask ?? [], privateStyle: PRIVATE_STYLE, secret: SECRET }));
      page = await context.newPage();
      const prepared = await prepare(config, journey, { context, page, viewport: made.viewport, log });
      env = { config, vars: prepared.vars, data: dataWords(config, journey) };
      if (film) {
        try {
          recorder = await recordFilm(context, page, film, { scale, viewport: made.viewport });
        } catch (error) {
          // A run is not failed for want of a film: it runs, and says why there is none.
          filmError = { message: error.message, ...(error.hint ? { hint: error.hint } : {}) };
        }
      }
      return prepared;
    },
    /** The film being made, when there is one: the runner marks steps on it and pauses it while pictures are taken. */
    get film() {
      return recorder;
    },
    get filmError() {
      return filmError;
    },
    get vars() {
      return env?.vars ?? {};
    },
    open: (url) => page.goto(absolute(config, fillVars(url, env.vars)), { waitUntil: "domcontentloaded" }),
    offline: () => context.setOffline(true),
    perform: (step, more) =>
      performStep(page, step, {
        ...env,
        ...more,
        ...(recorder
          ? {
              snap: () => pictured(() => capture(page, config)),
              beforeAct: ({ box }) => recorder.approach({ box, step, text: step.action === "fill" || step.action === "select" ? (usesSecret(step.value, env.vars) ? "••••••••" : fillVars(step.value, env.vars)) : step.action === "goto" ? fillVars(step.url, env.vars) : undefined }),
            }
          : {}),
      }),
    lookAt: (check) => lookAt(page, check, env),
    scrollMemory: () => scrollMemory(page),
    check: (check, timeout) => performCheck(page, check, { ...env, timeout }),
    where: (check) => whereCheck(page, check, env),
    settle: () => (recorder ? filmSettle(page, film, recorder.net, still) : settle(page)),
    capture: () => capture(page, config),
    // With the map goes a note of which declared elements of this page were actually there.
    map: async () => {
      const map = await mapPage(page, config, env?.vars ?? {}, { data: env?.data }).catch(() => null);
      if (map) {
        map.defined = await seenOn(page, config, (declared ??= createPages(config)), map.layer ?? null).catch(() => null);
        // The app may say who is looking (signed in or not), because the same address can be a different page for each.
        const who = config.pages?.who ? await Promise.resolve(config.pages.who({ page })).catch(() => null) : null;
        map.who = typeof who === "string" && who.trim() ? who.trim().slice(0, 40) : null;
      }
      return map;
    },
    url: () => page.url(),
    abort: () => context?.close().catch(() => {}),
    async close() {
      await recorder?.discard();
      await context?.close().catch(() => {});
      if (own || !shared) await browser.close().catch(() => {});
    },
  };
}

/**
 * Whether a browser left at the end of `old` can simply carry on to play `next`: the same start and data, the
 * same steps so far, and only new steps after them. The last step's checks may differ, since checks change nothing.
 */
export function canContinue(old, next) {
  const eq = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (!old || !next || old.start !== next.start || !eq(old.setup, next.setup) || !eq(old.viewport, next.viewport)) return false;
  const n = old.steps.length;
  if (next.steps.length < n) return false;
  for (let i = 0; i < n; i++) {
    const a = old.steps[i], b = next.steps[i];
    if (i < n - 1 ? !eq(a, b) : !eq({ ...a, expect: undefined }, { ...b, expect: undefined })) return false;
  }
  return true;
}

/**
 * Runs one journey start to finish and reports as it goes.
 * With `resume`, it carries on in a browser that has already played the first `resume.done` steps of this
 * journey (see canContinue): those keep their results, the last of them has its checks looked at again, and
 * the new steps are played. With `keep`, a passing run hands its browser to `onWarm` instead of closing it.
 * @returns the finished run record (status "passed" | "failed" | "cancelled").
 * With `film` (settings from film.mjs) and `filmOut` (where to write it, without an extension), the run is also
 * filmed; `colorScheme` and `motion` set this run's colour scheme and motion in place of the config's.
 */
export async function runJourney(config, pw, { id, journey, viewport: viewportId, browser: shared, onEvent = () => {}, saveFrame = async () => {}, saveMap, copyFrame = async () => {}, resume, keep, onWarm, signal, waitForControls, offline, onPrepared, meta = {}, film: filmWanted, filmOut, colorScheme, motion }) {
  const startedAt = Date.now();
  const viewport = viewportOf(config, viewportId ?? journey.viewport);
  const run = {
    journey: id,
    name: journey.name,
    viewport: viewport.id,
    platform: viewport.platform ?? "web",
    startedAt,
    status: "running",
    snapshot: journey,
    setup: journey.setup ?? null,
    // What the starting point held when this ran: if it is changed later, these pictures no longer show the journey.
    startStamp: stampOf(config, journey.setup),
    // Said only when this run was asked for them, so a run without them is recorded as it always was.
    ...(colorScheme ? { colorScheme } : {}),
    ...(motion ? { motion } : {}),
    steps: journey.steps.map((s) => ({ id: s.id, title: describeStep(s, labelsOf(config, journey)), status: s.skip ? "skipped" : "pending", checks: (s.expect ?? []).map((c) => ({ id: c.id, title: describeCheck(c), status: "pending" })) })),
    log: [],
    ...meta,
  };
  const emit = (event) => onEvent({ ...event, run });
  const log = (message) => {
    run.log.push({ at: Date.now() - startedAt, message });
    emit({ type: "log", message });
  };
  let driver, cleanup;
  // A film is one continuous recording from the start page on, so a run carried on in a kept browser has none.
  const film = filmWanted && !resume ? filmWanted : null;
  const reel = () => driver?.film ?? null;
  const cancelled = () => signal?.aborted;
  const onAbort = () => driver?.abort();
  signal?.addEventListener("abort", onAbort);
  emit({ type: "start" });
  try {
    if (resume) {
      driver = resume.driver;
      cleanup = resume.cleanup;
      run.resumedFrom = resume.done;
      run.start = resume.previous.start;
      await copyFrame("start.jpg");
      emit({ type: "started" });
    } else {
    try {
      driver = viewport.platform === "ios" ? await (await import("./ios.mjs")).iosDriver(config, viewport, { log, signal, film, colorScheme }) : await webDriver(config, pw, viewport, { browser: shared, film, colorScheme, motion });
      log(journey.setup?.use ? `Preparing ${config.setups[journey.setup.use]?.label ?? journey.setup.use}` : "Opening the app");
      const prepared = await driver.prepare(journey, log);
      cleanup = prepared.cleanup;
      // For whoever wants to look at what the starting data turned out to be. Never part of the run record.
      onPrepared?.(prepared);
    } catch (error) {
      throw Object.assign(new StepError((driver ? "The starting data could not be prepared: " : "") + String(error.message).split("\n")[0], error.hint ?? "Check that the app and its test backend are running."), { phase: "setup" });
    }
    if (driver.filmError) log(`No film: ${driver.filmError.message}`);
    try {
      const asked = Date.now();
      await driver.open(journey.start);
      reel()?.begin(asked);
      // A page that only shows itself without a network (the app's "you are offline" page) is pictured with it cut.
      if (offline && driver.offline) await driver.offline();
    } catch (error) {
      throw Object.assign(new StepError(`Could not open ${journey.start}: ${String(error.message).split("\n")[0]}`, error.hint ?? blockedHint(config, error) ?? `Is the app running at ${config.baseURL}?`), { phase: "start" });
    }
    await driver.settle();
    // A scan has no first step to wait for, so it waits here until the page shows something that can be used.
    // It also waits for the page to stop changing, since many pages send you on once they know who you are.
    let before = null;
    for (const until = Date.now() + (waitForControls ?? 0); waitForControls && driver.map && Date.now() < until && !cancelled(); ) {
      const n = (await driver.map())?.act.length;
      const now = n ? `${driver.url()} ${n}` : null;
      if (now && now === before) break;
      before = now;
      await new Promise((r) => setTimeout(r, 500));
      await driver.settle();
    }
    // A start page may send the browser on by itself ("/offline" reopens the kitchen once there is a network). A picture
    // taken while that happens loses its page, so it is taken again once the page has arrived.
    let first;
    await reel()?.pause();
    for (let tries = 0; ; tries++) {
      try {
        first = await driver.capture();
        break;
      } catch (error) {
        if (tries >= 3 || !/context was destroyed|navigat/i.test(String(error?.message))) throw error;
        await driver.settle();
      }
    }
    run.start = { frame: "start.jpg", url: driver.url() };
    await saveFrame("start.jpg", first);
    if (saveMap && driver.map) await saveMap("start", await driver.map());
    await reel()?.resume();
    emit({ type: "started" });
    }

    for (const [index, step] of journey.steps.entries()) {
      if (cancelled()) break;
      const result = run.steps[index];
      if (step.skip) continue;
      if (resume && index < resume.done - 1) {
        // Already played in this browser: keep what the earlier run saw.
        const was = resume.previous.steps[index];
        Object.assign(result, { status: was.status, box: was.box, url: was.url, frame: was.frame, durationMs: was.durationMs });
        result.checks.forEach((c, ci) => Object.assign(c, { status: was.checks[ci]?.status ?? "passed", box: was.checks[ci]?.box }));
        if (was.frame) await copyFrame(was.frame);
        continue;
      }
      const alreadyDone = resume && index === resume.done - 1;
      const t0 = Date.now();
      result.status = "running";
      reel()?.stepStart(index);
      emit({ type: "step", index });
      try {
        result.box = alreadyDone
          ? (resume.previous.steps[index].box ?? null)
          : await driver.perform(step, {
              // The page was scrolled to reach the control: kept as a moment of its own, with its picture.
              onScroll: async ({ dx, dy, picture }) => {
                if (!picture) return;
                result.scrolled = { frame: `${step.id}-scroll.jpg`, dx, dy };
                await saveFrame(result.scrolled.frame, picture);
              },
            });
        if (alreadyDone && resume.previous.steps[index].scrolled) result.scrolled = resume.previous.steps[index].scrolled;
        for (const [ci, check] of (step.expect ?? []).entries()) {
          const cr = result.checks[ci];
          try {
            cr.box = await driver.check(check, step.timeout);
            cr.status = "passed";
          } catch (error) {
            cr.status = "failed";
            cr.error = error.message;
            // What is on the page that the check did not expect, when there is such a thing to point at.
            if (error.box) cr.box = error.box;
            throw Object.assign(error, { check: ci });
          }
        }
        result.status = "passed";
      } catch (error) {
        if (cancelled()) break;
        result.status = "failed";
        result.error = error.message;
        if (error.hint) result.hint = error.hint;
        if (error.check !== undefined) result.failedCheck = error.check;
      }
      result.durationMs = Date.now() - t0;
      if (cancelled()) break;
      try {
        if (result.status === "passed") await driver.settle();
        // The step ends in the film where its result has been seen; taking its pictures is left out of the film.
        reel()?.stepEnd(index);
        await reel()?.pause();
        // A mark is drawn where its thing is in the picture, not where it was when the check held. So each is
        // measured, the picture is taken, and each is measured again: only a picture with the same measurements on
        // both sides of it is kept. A page that will not hold still gets a few tries, and then the later measurements.
        const checks = result.status === "passed" && driver.where ? [...(step.expect ?? []).entries()].filter(([ci]) => result.checks[ci]?.box) : [];
        const measure = async () => {
          const out = [];
          for (const [, check] of checks) out.push(await driver.where(check).catch(() => null));
          return out;
        };
        const moved = (a, b) => a.some((x, i) => !x !== !b[i] || (x && ["x", "y", "w", "h"].some((k) => Math.abs(x[k] - b[i][k]) > 0.0015)));
        let picture, boxes = await measure();
        for (let tries = 0; ; tries++) {
          picture = await driver.capture();
          const after = await measure();
          const still = !moved(boxes, after);
          boxes = after;
          if (still || tries >= 3 || cancelled()) break;
          await driver.settle();
          boxes = await measure();
        }
        checks.forEach(([ci], n) => boxes[n] && (result.checks[ci].box = boxes[n]));
        result.url = driver.url();
        result.frame = step.id + ".jpg";
        await saveFrame(result.frame, picture);
        // What was seen further down the page gets a picture where it is: the page is scrolled to it, pictured, and
        // put back. Things that share a screenful share a picture. `dx`/`dy` say how far the page moved to get there.
        const beyond = checks.filter(([ci]) => !inView(result.checks[ci].box));
        if (beyond.length && driver.lookAt && !cancelled()) {
          const memory = driver.scrollMemory();
          await memory.keep();
          let view = null, n = 0;
          for (const [ci, check] of beyond) {
            const home = result.checks[ci].box;
            let now = view ? await driver.where(check).catch(() => null) : null;
            if (!inView(now)) {
              await driver.lookAt(check);
              now = await driver.where(check).catch(() => null);
              if (!now || !inView(now)) continue;
              view = { frame: `${step.id}-see${++n}.jpg`, dx: now.x - home.x, dy: now.y - home.y };
              await saveFrame(view.frame, await driver.capture());
              // Measured again after the picture, as for the main one.
              now = (await driver.where(check).catch(() => null)) ?? now;
            }
            result.checks[ci].view = { frame: view.frame, dx: now.x - home.x, dy: now.y - home.y, box: now };
          }
          await memory.restore();
        }
        if (saveMap && driver.map && result.status === "passed") await saveMap(step.id, await driver.map());
      } catch {
        delete result.frame;
      } finally {
        await reel()?.resume();
      }
      emit({ type: "step", index });
      if (result.status === "failed") {
        run.error = { step: index, message: result.error, hint: result.hint };
        break;
      }
    }
    run.status = cancelled() ? "cancelled" : run.error ? "failed" : "passed";
  } catch (error) {
    if (cancelled()) run.status = "cancelled";
    else {
      run.status = "failed";
      run.error = { phase: error.phase ?? "start", message: error.message, hint: error.hint };
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (film) {
      if (driver?.filmError) run.filmError = driver.filmError;
      else if (reel()?.started && !cancelled()) {
        // Step results are final here except for steps never reached, which the film does not mark.
        try {
          run.film = (await reel().finish({ out: filmOut, run: { ...run, steps: run.steps.map((s) => ({ ...s, status: s.status === "running" ? "skipped" : s.status })) } })) ?? undefined;
          if (!run.film) delete run.film;
        } catch (error) {
          run.filmError = { message: String(error.message).split("\n")[0], ...(error.hint ? { hint: error.hint } : {}) };
        }
      }
    }
    if (keep && onWarm && run.status === "passed" && driver?.platform === "web" && !film) onWarm({ driver, cleanup });
    else {
      // The web driver's cleanup is the setup's; the iOS driver runs it inside close().
      if (driver?.platform === "web") await cleanup?.();
      await driver?.close().catch(() => {});
    }
  }
  for (const s of run.steps) {
    if (s.status === "running" || (s.status === "pending" && run.status !== "passed")) s.status = "skipped";
    for (const c of s.checks) if (c.status === "pending") c.status = "skipped";
  }
  run.durationMs = Date.now() - startedAt;
  emit({ type: "end" });
  return run;
}
