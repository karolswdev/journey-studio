// A live session on the iOS simulator. It speaks the same messages as the browser session,
// so the Studio's stage, step list and inspector work unchanged.
import { IosError, iosDriver } from "./ios.mjs";
import { newId } from "./schema.mjs";

const IDLE_MS = 20 * 60 * 1000;
const FIELD = ["textbox"];
const CONTROLS = ["button", "link", "textbox", "switch", "checkbox", "tab", "radio", "menuitem", "cell", "key", "slider", "picker"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How a person would name an element from the accessibility tree, as a journey locator. */
export function locatorFor(el, all) {
  const label = el.label || el.placeholder;
  if (!label && !el.id) return null;
  let spec;
  if (FIELD.includes(el.type)) spec = label ? { label } : { testId: el.id };
  else if (["button", "link", "switch", "checkbox", "tab", "radio", "img"].includes(el.type) && el.label) spec = { role: el.type, name: el.label };
  else if (el.label) spec = { text: el.label };
  else spec = { testId: el.id };
  const same = all.filter((o) => o.type === el.type && (o.label || o.placeholder) === label && o.id === el.id);
  if (same.length > 1) spec.nth = same.indexOf(el);
  return spec;
}

/** The element under a point: the control a finger would hit, or (for checks) the smallest thing with a name. */
export function hitTest(elements, x, y, mode) {
  const inside = elements.filter((e) => e.type !== "webview" && e.type !== "keyboard" && x >= e.box.x && x <= e.box.x + e.box.width && y >= e.box.y && y <= e.box.y + e.box.height);
  const area = (e) => e.box.width * e.box.height;
  const named = inside.filter((e) => e.label || e.placeholder || e.id);
  if (mode === "act") {
    const control = named.filter((e) => CONTROLS.includes(e.type)).sort((a, b) => area(a) - area(b))[0];
    if (control) return control;
  }
  return named.sort((a, b) => area(a) - area(b) || b.depth - a.depth)[0] ?? null;
}

export class IosLiveSession {
  constructor({ config, runs, send, sendFrame }) {
    Object.assign(this, { config, runs, send, sendFrame });
    this.state = { status: "idle", mode: "record", cursor: 0, url: "", vars: [], problem: null, progress: null, focus: null };
    this.queue = Promise.resolve();
    this.closed = false;
    this.elements = [];
  }

  push(patch = {}) {
    Object.assign(this.state, patch);
    this.send({ t: "state", ...this.state });
  }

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

  live() {
    return !this.closed && this.state.status === "live";
  }

  async start({ id, journey, viewport, upTo }) {
    this.journeyId = id;
    this.viewport = viewport;
    this.touch();
    try {
      this.push({ status: "starting", progress: "Getting the iPhone ready" });
      this.driver = await iosDriver(this.config, viewport, { wait: false, who: "live", log: (m) => this.push({ progress: m }) });
      if (journey.setup?.use) this.push({ progress: `Preparing ${this.config.setups[journey.setup.use]?.label ?? "starting data"}` });
      await this.driver.prepare(journey);
      const vars = this.driver.vars;
      const s = this.driver.screen;
      this.push({ viewport: { id: viewport.id, width: s.width, height: s.height, mobile: true, platform: "ios" }, vars: Object.entries(vars).map(([name, v]) => ({ name, label: v.label, secret: !!v.secret })), progress: "Opening " + journey.start });
      this.stream();
      await this.driver.open(journey.start);
      await this.driver.settle();
      await this.shoot(null, null);
      const steps = journey.steps.slice(0, upTo ?? journey.steps.length);
      this.push({ status: steps.length ? "replaying" : "live", cursor: 0, progress: null, url: journey.start });
      await this.advance(steps);
      if (!this.closed) {
        await this.read();
        this.push({ status: "live", progress: null });
      }
    } catch (error) {
      if (this.closed) return;
      this.push({ status: "error", progress: null, problem: { message: String(error.message ?? error).split("\n")[0], hint: error.hint ?? null } });
      await this.dispose();
    }
  }

  /** The simulator screen, a few times a second. Only sent when it changed. */
  stream() {
    let last = "";
    const loop = async () => {
      while (!this.closed && this.driver) {
        try {
          const buffer = await this.driver.capture();
          const mark = buffer.length + ":" + buffer.subarray(buffer.length >> 1, (buffer.length >> 1) + 48).toString("hex");
          if (mark !== last) {
            last = mark;
            this.sendFrame(buffer);
          }
        } catch {
          await sleep(500);
        }
        await sleep(60);
      }
    };
    loop();
  }

  /** Reads what is on screen so taps can be understood without waiting. */
  async read() {
    try {
      const tree = await this.driver.tree();
      this.elements = tree.elements ?? [];
    } catch {
      this.elements = [];
    }
  }

  async advance(steps, { checks = false } = {}) {
    for (const step of steps) {
      if (this.closed) return false;
      const index = this.state.cursor;
      this.push({ progress: { index, total: index + steps.length - steps.indexOf(step) } });
      if (!step.skip) {
        try {
          const box = await this.driver.perform(step);
          if (checks) for (const check of step.expect ?? []) await this.driver.check(check, Math.min(step.timeout ?? this.config.timeout, 4000));
          await this.driver.settle();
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

  async shoot(stepId, box) {
    try {
      const buffer = await this.driver.capture();
      await this.runs.shots.put(this.journeyId, this.viewport.id, [{ step: stepId, buffer, url: null, box }]);
      this.send({ t: "shot", step: stepId, at: Date.now(), box, url: null });
    } catch {}
  }

  queueShot(step, box) {
    clearTimeout(this.shotTimer);
    this.shotTimer = setTimeout(() => this.run(async () => {
      await this.shoot(step, box);
      await this.read();
    }), 900);
  }

  record(step, box) {
    step.id = newId();
    this.send({ t: "recorded", step, index: this.state.cursor, alternatives: [] });
    this.state.cursor++;
    this.lastStep = step.id;
    this.push({ problem: null });
    this.queueShot(step.id, box);
    return step;
  }

  point(p) {
    const s = this.driver.screen;
    return { x: p.x * s.width, y: p.y * s.height };
  }

  // ---- touch ---------------------------------------------------------------------------------

  mouse(ev) {
    if (!this.live()) return;
    const pt = this.point(ev);
    if (ev.type === "move") {
      if (this.state.mode !== "pick") return;
      const el = hitTest(this.elements, pt.x, pt.y, this.pickPurpose === "check" ? "see" : "act");
      return void this.send({ t: "hover", box: el ? this.driver.frac(el.box) : null, name: el ? el.label || el.placeholder || el.type : "" });
    }
    if (ev.type === "wheel") return this.scroll(ev.dy ?? 0);
    if (ev.type === "down") this.down = pt;
    if (ev.type === "up" && this.down) {
      const from = this.down;
      this.down = null;
      const moved = Math.hypot(pt.x - from.x, pt.y - from.y);
      if (this.state.mode === "pick") return this.run(() => this.pick(from));
      if (moved > 24) return this.run(() => this.swipe(from, pt));
      return this.run(() => this.tap(from));
    }
  }

  /** A mouse wheel becomes a thumb swipe. Wheel events arrive in bursts, so they are gathered first. */
  scroll(dy) {
    this.wheel = (this.wheel ?? 0) + dy;
    clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => {
      const total = Math.max(-420, Math.min(420, this.wheel));
      this.wheel = 0;
      if (Math.abs(total) < 12) return;
      const s = this.driver.screen;
      const mid = { x: s.width / 2, y: s.height * 0.55 };
      this.run(() => this.swipe(mid, { x: mid.x, y: mid.y - total }));
    }, 110);
  }

  async swipe(from, to) {
    await this.driver.device.swipe?.(from, to);
    await this.commitField();
    await sleep(450);
    await this.read();
  }

  async tap(pt) {
    await this.commitField();
    const recording = this.state.mode === "record";
    const el = recording ? hitTest(this.elements, pt.x, pt.y, "act") : null;
    const target = el ? locatorFor(el, this.elements) : null;
    await this.driver.device.tap(pt);
    if (el && FIELD.includes(el.type)) {
      this.field = { target, typed: "", box: this.driver.frac(el.box), secure: !!el.secure, existing: el.value && el.value !== el.placeholder ? el.value : "" };
      this.push({ focus: { label: el.label || el.placeholder || "this field", secret: !!el.secure, box: this.field.box } });
      return;
    }
    this.field = null;
    this.push({ focus: null });
    if (!recording) return void this.queueRead();
    if (!target) {
      if (el === null && this.elements.length) this.send({ t: "notice", level: "info", message: "That tap was passed to the app but not recorded: nothing with a name is there. Controls need an accessibility label to be recorded." });
      return void this.queueRead();
    }
    this.record({ action: "click", target }, this.driver.frac(el.box));
  }

  queueRead() {
    clearTimeout(this.readTimer);
    this.readTimer = setTimeout(() => this.run(() => this.read()), 700);
  }

  // ---- picking -------------------------------------------------------------------------------

  async pick(pt) {
    const purpose = this.pickPurpose ?? "check";
    const el = hitTest(this.elements, pt.x, pt.y, purpose === "check" ? "see" : "act");
    if (!el) return void this.send({ t: "notice", level: "info", message: "Nothing with a name is there. Try the text or control next to it." });
    const target = locatorFor(el, this.elements);
    const label = el.label || el.placeholder;
    const checks = [];
    if (label && !FIELD.includes(el.type)) checks.push({ type: "text", text: label });
    if (target && (FIELD.includes(el.type) || target.role)) checks.push({ type: "visible", target });
    if (FIELD.includes(el.type) && el.value && el.value !== el.placeholder && target) checks.push({ type: "value", target, value: el.value });
    this.send({ t: "picked", purpose, token: this.pickToken ?? null, element: { name: label || el.id || el.type, role: el.type, text: label ?? "", fullText: label ?? "", value: el.value || null, editable: FIELD.includes(el.type), box: this.driver.frac(el.box), locators: target ? [target] : [], checks } });
  }

  climb() {}

  setMode(mode, purpose, token) {
    if (!["record", "pick", "browse"].includes(mode)) return;
    this.pickPurpose = mode === "pick" ? (purpose ?? "check") : null;
    this.pickToken = mode === "pick" ? (token ?? null) : null;
    this.push({ mode, pickPurpose: this.pickPurpose });
    if (mode === "pick") this.run(() => this.read());
    else this.send({ t: "hover", box: null, name: "" });
  }

  // ---- keyboard ------------------------------------------------------------------------------

  key(ev) {
    if (!this.live() || ev.type !== "down" || this.state.mode === "pick") return;
    const key = ev.key;
    if (key === "Enter") return this.run(async () => {
      const target = this.field?.target;
      await this.flushTyping();
      await this.driver.device.type("\n");
      this.field = null;
      this.push({ focus: null });
      if (this.state.mode === "record") this.record(target ? { action: "press", key: "Enter", target } : { action: "press", key: "Enter" }, null);
    });
    if (!this.field) return;
    if (key === "Backspace") return this.typed("\u{8}", (v) => v.slice(0, -1));
    if (key.length === 1) return this.typed(key, (v) => v + key);
  }

  paste(text) {
    if (this.live() && this.field && text) this.typed(String(text).slice(0, 2000), (v) => v + text);
  }

  insert(name) {
    const v = this.driver?.vars[name];
    if (!this.live() || !v) return;
    if (!this.field) return void this.send({ t: "notice", level: "info", message: "Tap a field in the app first." });
    this.typed(v.value, (value) => value + `{{${name}}}`);
  }

  /** Keys are gathered briefly and sent together: typing on the simulator is slow one key at a time. */
  typed(chars, change) {
    const field = this.field;
    field.pending = (field.pending ?? "") + chars;
    field.typed = change(field.typed);
    clearTimeout(this.typeTimer);
    this.typeTimer = setTimeout(() => this.run(() => this.flushTyping()), 280);
    this.touch();
  }

  async flushTyping() {
    clearTimeout(this.typeTimer);
    const field = this.field;
    if (!field?.pending) return;
    const text = field.pending;
    field.pending = "";
    await this.driver.device.type(text);
    if (this.state.mode !== "record" || !field.target) return;
    const value = field.existing + field.typed;
    if (field.step && this.lastStep === field.step.id) {
      field.step.value = value;
      this.send({ t: "updated", step: field.step });
      this.queueShot(field.step.id, field.box);
    } else {
      field.step = this.record({ action: "fill", target: field.target, value }, field.box);
      if (field.secure && !/\{\{/.test(value)) this.send({ t: "notice", level: "warn", message: "You typed into a password field. Use a named value instead so the password is not saved in the journey file.", step: field.step.id });
    }
  }

  async commitField() {
    await this.flushTyping();
  }

  // ---- other commands ------------------------------------------------------------------------

  goto(url) {
    if (!this.live()) return;
    return this.run(async () => {
      await this.driver.open(url);
      if (this.state.mode === "record") this.record({ action: "goto", url }, null);
      else await this.read();
    });
  }

  reload() {}
  choose() {}
  verify() {}

  forward(steps) {
    if (!this.live() || !Array.isArray(steps) || !steps.length) return;
    return this.run(async () => {
      this.push({ status: "replaying" });
      await this.advance(steps, { checks: true });
      await this.read();
      if (!this.closed) this.push({ status: "live" });
    });
  }

  setCursor(n) {
    if (Number.isInteger(n) && n >= 0) this.push({ cursor: n });
  }

  async dispose() {
    for (const t of [this.idle, this.shotTimer, this.typeTimer, this.readTimer, this.wheelTimer]) clearTimeout(t);
    const driver = this.driver;
    this.driver = null;
    await driver?.close().catch(() => {});
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    await this.queue.catch(() => {});
    await this.dispose();
    this.state.status = "closed";
    this.send({ t: "state", ...this.state });
  }
}

export { IosError };
