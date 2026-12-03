// A live session: a real browser on the project's app, streamed to the Studio.
// Everything a person does arrives here first, so each action is understood (which control? which value?)
// before it reaches the page, and becomes a step with a durable locator.
import { inspectPoint, installDescribe, resolveLocators, toLocator } from "./locators.mjs";
import { absolute, allowedOrigins, capture, fillVars, newContext, performCheck, performStep, prepare, settle } from "./runner.mjs";
import { newId } from "./schema.mjs";

const MODIFIERS = ["Shift", "Control", "Alt", "Meta"];
const IDLE_MS = 20 * 60 * 1000;

export class LiveSession {
  constructor({ config, getBrowser, runs, send, sendFrame }) {
    Object.assign(this, { config, getBrowser, runs, send, sendFrame });
    this.state = { status: "idle", mode: "record", cursor: 0, url: "", vars: [], problem: null, progress: null, focus: null };
    this.queue = Promise.resolve();
    this.fills = new Map();
    this.closed = false;
    this.mods = new Set();
  }

  push(patch = {}) {
    Object.assign(this.state, patch);
    this.send({ t: "state", ...this.state });
  }

  /** Serialises everything that touches the page, so input is applied in the order it happened. */
  run(fn) {
    this.queue = this.queue.then(async () => {
      if (this.closed) return;
      try {
        await fn();
      } catch (error) {
        if (!this.closed) this.send({ t: "notice", level: "error", message: String(error.message ?? error).split("\n")[0] });
      }
    });
    this.touch();
    this.busy = Date.now() + 1500;
    return this.queue;
  }

  touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      this.send({ t: "notice", level: "info", message: "The live session was closed after 20 minutes without activity." });
      this.close();
    }, IDLE_MS);
    this.idle.unref?.();
  }

  async start({ id, journey, viewport, upTo }) {
    this.journeyId = id;
    this.touch();
    try {
      this.push({ status: "starting", progress: "Opening a fresh browser" });
      const browser = await this.getBrowser();
      const made = await newContext(browser, this.config, viewport ?? journey.viewport);
      this.context = made.context;
      this.viewport = made.viewport;
      await this.context.addInitScript(installDescribe);
      // Keep dev overlays out of the way while recording, as they are kept out of captures.
      const hide = this.config.screenshots?.hide ?? [];
      if (hide.length)
        await this.context.addInitScript((css) => {
          const add = () => document.head?.appendChild(Object.assign(document.createElement("style"), { textContent: css }));
          if (document.head) add();
          else document.addEventListener("DOMContentLoaded", add);
        }, `${hide.join(",")}{display:none!important}`);
      this.page = await this.context.newPage();
      this.page.on("framenavigated", (f) => f === this.page.mainFrame() && !this.closed && this.push({ url: this.page.url() }));
      this.page.on("dialog", async (d) => {
        this.send({ t: "notice", level: "info", message: `The page showed “${d.message().slice(0, 120)}”. It was accepted for you.` });
        await d.accept().catch(() => {});
      });
      this.context.on("page", async (p) => {
        if (p === this.page) return;
        const url = p.url();
        await p.close().catch(() => {});
        this.send({ t: "notice", level: "info", message: "The app opened a new tab. Journey Studio follows one tab, so it was closed." + (url && url !== "about:blank" ? ` (${url})` : "") });
      });
      this.push({ viewport: { id: made.viewport.id, width: made.viewport.width, height: made.viewport.height, mobile: !!made.viewport.mobile } });

      if (journey.setup?.use) this.push({ progress: `Preparing ${this.config.setups[journey.setup.use]?.label ?? "starting data"}` });
      const prepared = await prepare(this.config, journey, { context: this.context, page: this.page, viewport: made.viewport, log: (m) => this.push({ progress: m }) });
      this.vars = prepared.vars;
      this.cleanup = prepared.cleanup;
      this.env = { config: this.config, vars: this.vars };
      this.push({ vars: Object.entries(this.vars).map(([name, v]) => ({ name, label: v.label, secret: !!v.secret, ...(v.scenario ? { scenario: true, value: v.secret ? "" : v.value } : {}) })), progress: "Opening " + journey.start });

      await this.page.goto(absolute(this.config, fillVars(journey.start, this.vars)), { waitUntil: "domcontentloaded" });
      await this.screencast();
      await settle(this.page);
      await this.shoot(null, null);

      const steps = journey.steps.slice(0, upTo ?? journey.steps.length);
      this.push({ status: steps.length ? "replaying" : "live", cursor: 0, progress: null, url: this.page.url() });
      await this.advance(steps);
      if (!this.closed) this.push({ status: "live", progress: null, url: this.page.url() });
    } catch (error) {
      if (this.closed) return;
      const message = String(error.message ?? error).split("\n")[0];
      this.push({ status: "error", progress: null, problem: { message: /ERR_CONNECTION_REFUSED|ECONNREFUSED/.test(message) ? `Nothing is answering at ${this.config.baseURL}. Start your app, then try again.` : message } });
      await this.dispose();
    }
  }

  /**
   * Streams the page to the Studio. Chrome's own screencast captures the window surface, which is smaller
   * than an emulated viewport, so clicks would land below where they appear. Viewport screenshots are exact,
   * and fast enough: quick while the page is changing, relaxed when it is still.
   */
  async screencast() {
    let last = "";
    const loop = async () => {
      while (!this.closed) {
        let wait = 160;
        try {
          const buffer = await this.page.screenshot({ type: "jpeg", quality: 72, scale: "css", caret: "initial", animations: "allow", timeout: 5000 });
          const mark = buffer.length + ":" + buffer.subarray(buffer.length >> 1, (buffer.length >> 1) + 64).toString("hex");
          if (mark !== last) {
            last = mark;
            this.sendFrame(buffer);
            wait = 25;
          }
        } catch {
          wait = 300;
        }
        await new Promise((r) => setTimeout(r, this.busy > Date.now() ? Math.min(wait, 25) : wait));
      }
    };
    loop();
  }

  /** Plays steps in the live browser: used to catch up on start and for "step forward". */
  async advance(steps, { checks = false } = {}) {
    for (const step of steps) {
      if (this.closed) return false;
      const index = this.state.cursor;
      this.push({ progress: { index, total: index + steps.length - steps.indexOf(step) } });
      if (!step.skip) {
        try {
          const box = await performStep(this.page, step, this.env);
          if (checks) for (const check of step.expect ?? []) await performCheck(this.page, check, { ...this.env, timeout: Math.min(step.timeout ?? this.config.timeout, 4000) });
          await settle(this.page, 800);
          await this.shoot(step.id, box);
        } catch (error) {
          this.push({ status: "live", progress: null, problem: { step: step.id, index, message: error.message, hint: error.hint ?? null } });
          return false;
        }
      }
      this.state.cursor = index + 1;
      this.lastStep = step.id;
    }
    this.push({ progress: null, problem: null });
    return true;
  }

  async shoot(stepId, box, checks) {
    try {
      const buffer = await capture(this.page, this.config);
      await this.runs.shots.put(this.journeyId, this.viewport.id, [{ step: stepId, buffer, url: this.page.url(), box, checks }]);
      this.send({ t: "shot", step: stepId, at: Date.now(), box, url: this.page.url() });
    } catch {}
  }

  /** Takes the picture for the last recorded step. Waits for the page to settle unless something else is about to happen. */
  async flushShot(wait) {
    clearTimeout(this.shotTimer);
    const pending = this.pendingShot;
    if (!pending) return;
    this.pendingShot = null;
    if (wait) await settle(this.page, 900);
    await this.shoot(pending.step, pending.box);
  }

  queueShot(step, box) {
    this.pendingShot = { step, box };
    clearTimeout(this.shotTimer);
    this.shotTimer = setTimeout(() => this.run(() => this.flushShot(true)), 500);
  }

  record(step, box, alternatives) {
    step.id = newId();
    this.send({ t: "recorded", step, index: this.state.cursor, alternatives: alternatives ?? [] });
    this.state.cursor++;
    this.lastStep = step.id;
    this.push({ problem: null });
    this.queueShot(step.id, box);
    return step;
  }

  attr() {
    return this.config.testIdAttribute ?? "data-testid";
  }
  point(p) {
    return { x: Math.round(p.x * this.viewport.width), y: Math.round(p.y * this.viewport.height) };
  }
  frac(box) {
    return box ? { x: box.x / this.viewport.width, y: box.y / this.viewport.height, w: box.width / this.viewport.width, h: box.height / this.viewport.height } : null;
  }

  async inspect(pt, mode, climb = 0) {
    await this.page.evaluate(installDescribe).catch(() => {});
    return this.page.evaluate(inspectPoint, { ...pt, mode, climb, testIdAttribute: this.attr() }).catch(() => null);
  }

  live() {
    return !this.closed && this.state.status === "live";
  }

  // ---- pointer -------------------------------------------------------------------------------

  mouse(ev) {
    if (!this.live()) return;
    const pt = this.point(ev);
    if (ev.type === "move") {
      if (this.state.mode === "pick") return this.hover(pt);
      if (this.viewport.mobile) return;
      // Moves are frequent: keep only the latest so the page never lags behind the pointer.
      this.nextMove = pt;
      if (this.moving) return;
      this.moving = true;
      return this.run(async () => {
        this.moving = false;
        await this.page.mouse.move(this.nextMove.x, this.nextMove.y);
      });
    }
    if (ev.type === "wheel") return this.run(() => this.page.mouse.wheel(ev.dx ?? 0, ev.dy ?? 0));
    if (ev.type === "down") return this.run(() => (this.state.mode === "pick" ? this.pick(pt) : this.press(pt)));
    if (ev.type === "up") return this.run(() => this.release(pt));
  }

  async press(pt) {
    await this.syncFill();
    await this.flushShot(false);
    const recording = this.state.mode === "record";
    const d = recording ? await this.inspect(pt, "act") : null;
    const locators = d ? await resolveLocators(this.page, d, this.config) : [];
    this.down = { pt, d, locators };
    if (d?.select && locators.length) {
      // Native dropdowns do not paint in a streamed browser, so the Studio shows the choices itself.
      this.down.handled = true;
      this.choosing = { locators, box: this.frac(d.box) };
      this.send({ t: "choose", label: d.name || d.label || "Choose", options: d.select, box: this.frac(d.box) });
      return;
    }
    if (this.viewport.mobile) return;
    await this.page.mouse.move(pt.x, pt.y);
    await this.page.mouse.down();
  }

  async release(pt) {
    const down = this.down;
    this.down = null;
    if (!down || down.handled) return;
    if (this.viewport.mobile) await this.page.touchscreen.tap(down.pt.x, down.pt.y);
    else {
      await this.page.mouse.move(pt.x, pt.y);
      await this.page.mouse.up();
    }
    const { d, locators } = down;
    if (!d) return;
    if (d.editable) {
      this.push({ focus: { label: d.label || d.name || d.placeholder || "this field", secret: d.secret, box: this.frac(d.box) } });
      return;
    }
    this.push({ focus: null });
    // A click on empty space (to dismiss, to defocus) is passed on but is not a step.
    if (d.interactive === false && !locators.some((l) => !l.css)) return;
    if (!locators.length) {
      this.send({ t: "notice", level: "info", message: "That click was passed to the app but not recorded: the Studio could not find a reliable way to point at it." });
      return;
    }
    const toggle = d.checked !== null && d.type === "checkbox";
    this.record({ action: toggle ? (d.checked ? "uncheck" : "check") : "click", target: locators[0] }, this.frac(d.box), locators.slice(1, 6));
  }

  choose(value) {
    if (!this.live() || !this.choosing) return;
    const { locators, box } = this.choosing;
    this.choosing = null;
    return this.run(async () => {
      if (value == null) return;
      await toLocator(this.page, locators[0], this.config).selectOption({ label: value });
      this.record({ action: "select", target: locators[0], value }, box, locators.slice(1, 6));
    });
  }

  // ---- picking an element (for a check, a new target, a hover) ---------------------------------

  hover(pt) {
    this.nextHover = pt;
    if (this.hovering) return;
    this.hovering = true;
    return this.run(async () => {
      this.hovering = false;
      const act = this.pickPurpose !== "check";
      const d = await this.inspect(this.nextHover, act ? "act" : "see");
      this.send({ t: "hover", box: d ? this.frac(d.box) : null, name: d ? d.name || d.text || d.label || d.placeholder || d.tag : "" });
    });
  }

  async pick(pt, climb = 0) {
    const purpose = this.pickPurpose ?? "check";
    const d = await this.inspect(pt, purpose === "check" ? "see" : "act", climb);
    if (!d) return;
    this.lastPick = { pt, climb };
    const locators = await resolveLocators(this.page, d, this.config);
    if (!locators.length && !d.text) {
      this.send({ t: "notice", level: "info", message: "The Studio could not find a reliable way to point at that. Try the element around it." });
      return;
    }
    const element = { name: d.name || d.label || d.placeholder || d.text || d.testId || d.tag, role: d.role, text: d.text, fullText: d.fullText, value: d.editable ? d.value : null, editable: d.editable, box: this.frac(d.box), locators: locators.slice(0, 6), checks: [] };
    if (purpose === "check") {
      // Only offer checks that hold on the page right now: a check you add should start out true.
      const target = locators.find((l) => !l.css) ?? locators[0];
      const options = [];
      if (d.text && !d.editable) options.push({ type: "text", text: this.withVars(d.text) });
      if (target) options.push({ type: "visible", target });
      // Whether it can be used is offered as it is right now, so the check starts out true.
      if (target && d.role && !["heading", "img"].includes(d.role)) options.push({ type: d.disabled ? "disabled" : "enabled", target });
      if (target && d.editable && d.value) options.push({ type: "value", target, value: this.withVars(d.value) });
      for (const check of options) {
        try {
          await performCheck(this.page, check, { ...this.env, timeout: 700 });
          element.checks.push(check);
        } catch {}
      }
    }
    if (purpose === "hover" && locators.length) {
      await this.page.mouse.move(pt.x, pt.y);
      this.record({ action: "hover", target: locators[0] }, element.box, locators.slice(1, 6));
      this.setMode("record");
      return;
    }
    this.send({ t: "picked", purpose, element, token: this.pickToken ?? null });
  }

  /** Widen (or narrow) the last pick to the element around it. */
  climb(delta) {
    if (!this.live() || !this.lastPick) return;
    const climb = Math.max(0, this.lastPick.climb + delta);
    return this.run(() => this.pick(this.lastPick.pt, climb));
  }

  setMode(mode, purpose, token) {
    if (!["record", "pick", "browse"].includes(mode)) return;
    this.pickPurpose = mode === "pick" ? (purpose ?? "check") : null;
    this.pickToken = mode === "pick" ? (token ?? null) : null;
    this.lastPick = null;
    this.push({ mode, pickPurpose: this.pickPurpose });
    if (mode !== "pick") this.send({ t: "hover", box: null, name: "" });
  }

  // ---- keyboard ------------------------------------------------------------------------------

  key(ev) {
    if (!this.live() || this.state.mode === "pick") return;
    const key = ev.key;
    if (MODIFIERS.includes(key)) {
      if (ev.type === "down") this.mods.add(key);
      else this.mods.delete(key);
      return this.run(() => (ev.type === "down" ? this.page.keyboard.down(key) : this.page.keyboard.up(key)));
    }
    if (ev.type !== "down") return;
    const command = this.mods.has("Control") || this.mods.has("Meta");
    const special = key === "Enter" || key === "Escape" || (command && key.length === 1);
    return this.run(async () => {
      if (!special) {
        await this.page.keyboard.press(key).catch(() => {});
        this.scheduleSync();
        return;
      }
      await this.syncFill();
      await this.flushShot(false);
      const target = key === "Enter" ? this.lastFill?.target : undefined;
      const combo = [...["Control", "Alt", "Meta", "Shift"].filter((m) => this.mods.has(m) && (m !== "Shift" || key.length > 1 || command)), key.length === 1 ? key.toUpperCase() : key].join("+");
      // Modifiers are already held down in the page; press the bare key.
      await this.page.keyboard.press(key).catch(() => {});
      if (this.state.mode === "record") this.record(target ? { action: "press", key: combo, target } : { action: "press", key: combo }, null);
    });
  }

  paste(text) {
    if (!this.live() || !text) return;
    return this.run(async () => {
      await this.page.keyboard.insertText(String(text).slice(0, 5000));
      await this.syncFill();
    });
  }

  /** Types a named value (e.g. the test user's email) into the focused field. */
  insert(name) {
    if (!this.live() || !this.vars[name]) return;
    return this.run(async () => {
      const ok = await this.page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return false;
        if (typeof el.select === "function") el.select();
        else document.execCommand?.("selectAll");
        return true;
      });
      if (!ok) return void this.send({ t: "notice", level: "info", message: "Click a field in the app first." });
      await this.page.keyboard.insertText(this.vars[name].value);
      await this.syncFill();
    });
  }

  scheduleSync() {
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => this.run(() => this.syncFill()), 220);
  }

  withVars(value) {
    let out = value;
    for (const [name, v] of Object.entries(this.vars).sort((a, b) => b[1].value.length - a[1].value.length))
      // A key of the scenario is recognised in what is typed only when it is free words, never a count or a choice.
      if (v.value.length >= 3 && (!v.scenario || v.words)) out = out.split(v.value).join(`{{${name}}}`);
    return out;
  }

  /** Turns what has been typed into the focused field into one "type" step, updated as typing continues. */
  async syncFill() {
    clearTimeout(this.syncTimer);
    if (this.closed || this.state.mode !== "record" || this.state.status !== "live") return;
    await this.page.evaluate(installDescribe).catch(() => {});
    const d = await this.page
      .evaluate((attr) => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        window.__jsTarget = el;
        return { ...window.__jsDescribe(el, attr), fillId: el.__jsFill ?? null };
      }, this.attr())
      .catch(() => null);
    if (!d?.editable || d.value == null) return;
    const value = this.withVars(d.value);
    const secret = d.secret || /\{\{/.test(value) && Object.entries(this.vars).some(([n, v]) => v.secret && value.includes(`{{${n}}}`));
    const existing = d.fillId && this.fills.get(d.fillId);
    if (existing && this.lastStep === existing.id) {
      if (existing.value === value) return;
      existing.value = value;
      this.send({ t: "updated", step: existing });
      this.queueShot(existing.id, this.frac(d.box));
      return;
    }
    if (value === "" && !existing) return;
    const locators = await resolveLocators(this.page, d, this.config);
    if (!locators.length) return;
    const step = this.record({ action: "fill", target: locators[0], value }, this.frac(d.box), locators.slice(1, 6));
    this.fills.set(step.id, step);
    this.lastFill = step;
    await this.page.evaluate(([id, hide]) => {
      const el = window.__jsTarget;
      if (!el) return;
      el.__jsFill = id;
      if (hide) el.setAttribute("data-js-private", "");
    }, [step.id, secret]).catch(() => {});
    if (d.secret && !/\{\{/.test(value)) this.send({ t: "notice", level: "warn", message: "You typed into a password field. Use a named value instead so the password is not saved in the journey file.", step: step.id });
  }

  // ---- other commands ------------------------------------------------------------------------

  goto(url) {
    if (!this.live()) return;
    return this.run(async () => {
      await this.flushShot(false);
      const base = new URL(this.config.baseURL);
      const target = new URL(/^https?:\/\//.test(url) ? url : absolute(this.config, url));
      const stored = target.origin === base.origin ? target.pathname + target.search + target.hash : target.href;
      if (this.config.review?.access === "team" && !allowedOrigins(this.config).has(target.origin))
        throw new Error(`A shared Studio only opens pages of the app at ${this.config.baseURL}.`);
      await this.page.goto(target.href, { waitUntil: "domcontentloaded" });
      if (this.state.mode === "record") this.record({ action: "goto", url: stored }, null);
    });
  }

  reload() {
    if (this.live()) return this.run(() => this.page.reload({ waitUntil: "domcontentloaded" }));
  }

  /** Plays the next steps of the journey in the live page. */
  forward(steps) {
    if (!this.live() || !Array.isArray(steps) || !steps.length) return;
    return this.run(async () => {
      await this.flushShot(false);
      this.push({ status: "replaying" });
      await this.advance(steps, { checks: true });
      if (!this.closed) this.push({ status: "live" });
    });
  }

  /** Tries a check against the page as it is right now. */
  verify(check, token) {
    if (!this.live()) return;
    return this.run(async () => {
      try {
        const box = await performCheck(this.page, check, { ...this.env, timeout: 1500 });
        this.send({ t: "verified", token, ok: true, box });
      } catch (error) {
        this.send({ t: "verified", token, ok: false, message: error.message });
      }
    });
  }

  /** The editor moved the insertion point (for example after undo). */
  setCursor(n) {
    if (Number.isInteger(n) && n >= 0) this.push({ cursor: n });
  }

  async dispose() {
    clearTimeout(this.idle);
    clearTimeout(this.shotTimer);
    clearTimeout(this.syncTimer);
    await this.cleanup?.();
    await this.context?.close().catch(() => {});
  }

  async close() {
    if (this.closed) return;
    // Take the last picture before the browser goes away.
    if (this.pendingShot && this.page && this.state.status === "live") await this.flushShot(false).catch(() => {});
    this.closed = true;
    await this.dispose();
    this.state.status = "closed";
    this.send({ t: "state", ...this.state });
  }
}
