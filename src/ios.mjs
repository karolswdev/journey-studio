// iOS: journeys on the simulator, through the Journey Studio agent (ios/JourneyStudioAgent.swift),
// a UI test that stays running and performs taps and typing on request.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { begin } from "./setups.mjs";
import { describeLocator, locatorName } from "./schema.mjs";

export class IosError extends Error {
  constructor(message, hint) {
    super(message);
    this.hint = hint;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settings = (config) => ({ port: 4788, startTimeout: 600000, ...config.ios?.agent });

/** One command to the agent. Resolves with its JSON, or throws with the agent's reason. */
export async function agent(config, path, body, { timeout = 30000 } = {}) {
  const { port } = settings(config);
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}${path}`, { method: body === undefined ? "GET" : "POST", headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  } catch (error) {
    throw new IosError(error.name === "TimeoutError" ? "The simulator did not answer in time." : "The simulator agent is not running.", "Close the live session and start it again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new IosError(data.error ?? "The simulator refused that."), { code: data.error });
  return data;
}

const alive = (config) => agent(config, "/status", undefined, { timeout: 1500 }).then(() => true, () => false);

let child = null;
let starting = null;

/** Starts the agent when it is not already running. The first start builds the test runner, which takes minutes. */
/** Stopping a run that is still waiting for the simulator also stops the build it started. */
export async function ensureAgent(config, log = () => {}, signal) {
  if (await alive(config)) return;
  const { command, port, startTimeout } = settings(config);
  if (!command) throw new IosError("No iOS agent is configured.", 'Add ios: { agent: { command: "…" } } to journey.config.mjs. See the Journey Studio README.');
  starting ??= (async () => {
    log("Starting the simulator. The first time builds the test runner, which takes a few minutes.");
    let output = "";
    let exited = false;
    child = spawn(command, { cwd: config.root, shell: true, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", env: { ...process.env, JOURNEY_AGENT_PORT: String(port) } });
    const note = (d) => {
      output = (output + d).slice(-6000);
      const line = String(d).trim().split("\n").pop();
      if (/^(\[|Testing|Test Suite|\*\* )/.test(line)) log(line.slice(0, 140));
    };
    child.stdout.on("data", note);
    child.stderr.on("data", note);
    child.on("exit", () => (exited = true));
    child.unref();
    process.on("exit", stopAgent);
    const until = Date.now() + startTimeout;
    while (Date.now() < until) {
      if (signal?.aborted) {
        stopAgent();
        throw new IosError("Stopped before the simulator was ready.");
      }
      if (await alive(config)) return;
      if (exited) throw new IosError("The simulator agent stopped before it was ready.", output.split("\n").filter((l) => /error|fail/i.test(l)).slice(-4).join("\n") || output.slice(-600));
      await sleep(1500);
    }
    stopAgent();
    throw new IosError(`The simulator agent was not ready after ${Math.round(startTimeout / 60000)} minutes.`, output.slice(-600));
  })().finally(() => (starting = null));
  return starting;
}

export function stopAgent() {
  if (!child) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, "SIGTERM");
    else child.kill();
  } catch {}
  child = null;
}

const exec = (cmd, args, options = {}) => new Promise((resolve, reject) => execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 15000, ...options }, (error, stdout) => (error ? reject(error) : resolve(stdout))));

/**
 * A picture of the simulator screen. `simctl` is preferred: it includes system alerts and does not wait
 * behind whatever the agent is doing. When it is not available the agent takes the picture itself.
 */
let simctlDown = 0;
export async function screenshot(config) {
  if (Date.now() > simctlDown) {
    try {
      // Into a file of its own that is read and removed. Asking for "-" does not mean standard output to every
      // Xcode: some write a file called "-" into the folder the Studio was started in.
      const file = path.join(os.tmpdir(), `journey-studio-sim-${process.pid}-${Date.now()}.jpg`);
      try {
        await exec(process.env.JOURNEY_XCRUN || "xcrun", ["simctl", "io", "booted", "screenshot", "--type=jpeg", file], { timeout: 8000 });
        const buffer = await fs.readFile(file);
        if (buffer.length > 1000) return buffer;
      } finally {
        await fs.rm(file, { force: true });
      }
    } catch {}
    simctlDown = Date.now() + 30000;
  }
  const { port } = settings(config);
  const res = await fetch(`http://127.0.0.1:${port}/screenshot`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new IosError("The simulator screen could not be captured.");
  return Buffer.from(await res.arrayBuffer());
}

// One simulator, one user at a time: a run waits its turn, a live session refuses to start while something else has it.
let holder = null;
let line = Promise.resolve();
export const deviceBusy = () => holder;
export function claimDevice(who, { wait }) {
  if (holder && !wait) throw new IosError(holder === "live" ? "The iPhone is in use by a live session." : "The iPhone is busy with a run.", "Close it or wait for it to finish, then try again.");
  let release;
  const mine = new Promise((r) => (release = r));
  const ready = line.then(() => {
    holder = who;
  });
  line = line.then(() => mine);
  return ready.then(() => () => {
    holder = null;
    release();
  });
}

const deepLink = (config, path) => {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  if (typeof config.ios?.deepLink !== "function") throw new IosError("This project has not said how to open a screen on iOS.", "Add ios: { deepLink: (path) => `myapp://…` } to journey.config.mjs.");
  return config.ios.deepLink(path);
};

const TAPS = { click: "tap", check: "tap", uncheck: "tap" };

function explain(error, locator) {
  if (error.code === "not-found") return new IosError(`Couldn't find ${describeLocator(locator)}.`, "The screen may not have reached this point, or the control was renamed. Open live at this step and pick it again.");
  return error instanceof IosError ? error : new IosError(String(error.message).split("\n")[0]);
}

/**
 * The same interface the web driver has, so one runner plays journeys on either platform.
 * @param film         The film's settings (film.mjs), or nothing: the simulator's screen is recorded (ios-film.mjs) and
 *                     the driver waits for the screen to hold still instead of a fixed time.
 * @param colorScheme  "light" or "dark": the simulator's appearance for this run, put back as it was afterwards.
 */
export async function iosDriver(config, viewport, { log = () => {}, wait = true, who = "run", signal, film, colorScheme } = {}) {
  const release = await claimDevice(who, { wait });
  let recorder = null, filmError = null, udid = null, restoreLook = null;
  const sim = () => import("./ios-film.mjs");
  let screen = { width: 390, height: 844 };
  let vars = {};
  let cleanup = async () => {};
  let launched = false;
  const frac = (box) => (box ? { x: box.x / screen.width, y: box.y / screen.height, w: box.width / screen.width, h: box.height / screen.height } : null);
  const fill = (text) => String(text ?? "").replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, name) => {
    if (!(name in vars)) throw new IosError(`This journey uses {{${name}}}, but its starting data does not provide it.`);
    return vars[name].value;
  });
  const device = {
    async launch({ arguments: args = [], environment = {}, bundleId } = {}) {
      const r = await agent(config, "/launch", { bundleId: bundleId ?? config.ios?.bundleId, arguments: args, environment }, { timeout: 60000 });
      screen = r.screen ?? screen;
      launched = true;
    },
    open: (path) => agent(config, "/open", { url: deepLink(config, path) }),
    tap: (pt) => agent(config, "/tap", { x: pt.x, y: pt.y }),
    swipe: (from, to) => agent(config, "/swipe", { x1: from.x, y1: from.y, x2: to.x, y2: to.y }),
    type: (text) => agent(config, "/type", { text }, { timeout: 60000 }),
  };

  try {
    await ensureAgent(config, log, signal);
  } catch (error) {
    release();
    throw error;
  }

  return {
    platform: "ios",
    viewport,
    device,
    get screen() {
      return screen;
    },
    get vars() {
      return vars;
    },
    frac,
    async prepare(journey) {
      if (film || colorScheme) udid = (await (await sim()).bootedDevice()).udid;
      if (colorScheme) {
        const { appearance } = await sim();
        const was = await appearance.get(udid).catch(() => null);
        if (was !== colorScheme) {
          await appearance.set(udid, colorScheme);
          if (was === "light" || was === "dark") restoreLook = () => appearance.set(udid, was).catch(() => {});
        }
      }
      if (journey.setup?.use) {
        const made = await begin(config, journey.setup, { platform: "ios", device, viewport, log });
        Object.assign(vars, made.vars);
        cleanup = made.cleanup;
      }
      if (!launched) await device.launch(config.ios?.launch ?? {});
      if (film) {
        try {
          recorder = await (await sim()).recordSimulator(film, { udid, log });
        } catch (error) {
          // A run is not failed for want of a film: it runs, and says why there is none.
          filmError = { message: error.message, ...(error.hint ? { hint: error.hint } : {}) };
        }
      }
      return { vars, cleanup };
    },
    get film() {
      return recorder;
    },
    get filmError() {
      return filmError;
    },
    async open(path) {
      await device.open(fill(path));
      // A filmed run waits for the screen to hold still; a plain one the fixed time it always has.
      if (recorder) await (await sim()).simulatorStill(udid, { limit: film.animations });
      else await sleep(900);
    },
    async perform(step) {
      const timeout = step.timeout ?? config.timeout;
      const a = step.action;
      if (a === "expect") return null;
      if (a === "goto") return void (await device.open(fill(step.url)));
      if (a === "hover") throw new IosError("There is no hovering on a touch screen.", "Remove this step, or make it a tap.");
      if (a === "select") throw new IosError("Dropdown steps recorded in a browser do not apply on iOS.", "Record the choice on the iPhone: tap the control, then tap the option.");
      if (a === "press") {
        try {
          await agent(config, "/act", { action: "press", key: step.key });
        } catch (error) {
          throw explain(error);
        }
        return null;
      }
      if (!step.target) throw new IosError("This step has no control chosen yet.", "Select the step and pick the control on the screen.");
      try {
        const r = await agent(config, "/act", { action: a === "fill" ? "fill" : TAPS[a], locator: step.target, text: a === "fill" ? fill(step.value) : undefined, timeout }, { timeout: timeout + 30000 });
        recorder?.tap(frac(r.box));
        return frac(r.box);
      } catch (error) {
        throw explain(error, step.target);
      }
    },
    async check(check, timeout = config.timeout) {
      if (check.type === "url") throw new IosError("Address checks do not apply on iOS.", "Check for something on the screen instead.");
      const words = check.type === "text" || check.type === "absent";
      const text = words ? fill(check.text) : null;
      const locator = words ? { text, exact: check.exact } : check.target;
      if (!locator) throw new IosError("This check has no element chosen yet.");
      try {
        const r = await agent(config, "/find", { locator, timeout, state: check.type === "hidden" || check.type === "absent" ? "hidden" : "visible" }, { timeout: timeout + 20000 });
        if (check.type === "absent") return null;
        if (check.type === "enabled" || check.type === "disabled") {
          const want = check.type === "enabled";
          if (typeof r.enabled !== "boolean") throw new IosError("The agent in the simulator is older than this check.", "Rebuild it: npm run studio:ios-agent");
          // Given the same time to become so as in a browser.
          let now = r.enabled;
          for (const until = Date.now() + timeout; now !== want && Date.now() < until; ) {
            await new Promise((done) => setTimeout(done, 300));
            now = (await agent(config, "/find", { locator, timeout: 1000, state: "visible" }, { timeout: 21000 })).enabled;
          }
          if (now !== want) throw new IosError(want ? `Expected ${describeLocator(locator)} to be enabled, but it is disabled.` : `Expected ${describeLocator(locator)} to be disabled, but it can be used.`);
        }
        if (check.type === "value" && r.value !== fill(check.value)) throw new IosError(`Expected ${describeLocator(locator)} to contain “${fill(check.value)}”, but it contains “${r.value}”.`);
        return frac(r.box);
      } catch (error) {
        if (error.code === "not-found") throw new IosError(check.type === "text" ? `Expected to see “${text}”, but it is not on the screen.` : `Couldn't find ${describeLocator(locator)}.`);
        if (error.code === "still-visible") throw new IosError(check.type === "absent" ? `Expected not to see “${text}”, but it is on the screen.` : `Expected ${locatorName(locator)} to be gone, but it is still showing.`);
        throw error;
      }
    },
    // A filmed run does not stand still for a fixed 700 ms after each step: it waits until two pictures of the
    // simulator's screen in a row are the same (the transition has landed), at most `animations` ms. Finding the next
    // control is the agent's own wait, as in a plain run.
    settle: async () => {
      if (recorder) await (await sim()).simulatorStill(udid, { limit: film.animations });
      else await sleep(700);
    },
    capture: async () => {
      if (recorder) await (await sim()).simulatorStill(udid, { limit: film.animations });
      return screenshot(config);
    },
    url: () => null,
    tree: () => agent(config, "/tree", undefined, { timeout: 20000 }),
    abort() {},
    async close() {
      try {
        await recorder?.discard();
        await cleanup();
        await agent(config, "/terminate", {}).catch(() => {});
        await restoreLook?.();
      } finally {
        release();
      }
    },
  };
}
