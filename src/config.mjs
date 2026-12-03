import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { scenarioOf, setupValues, startsOf } from "./setups.mjs";

export const CONFIG_NAMES = ["journey.config.mjs", "journey.config.js"];

export class ConfigError extends Error {}

const defaults = {
  journeysDir: "journeys",
  dataDir: ".journey-studio",
  testIdAttribute: "data-testid",
  timeout: 8000,
  viewports: {
    desktop: { label: "Desktop", width: 1280, height: 800 },
    phone: { label: "Phone", width: 390, height: 844, mobile: true, deviceScaleFactor: 2 },
  },
};

export function findConfig(cwd) {
  for (const name of CONFIG_NAMES) {
    const file = path.join(cwd, name);
    if (existsSync(file)) return file;
  }
  return null;
}

/**
 * @param overrides.baseURL  Where the app runs. With it, a project needs no config file at all:
 *                           `journey-studio http://localhost:3000` works in an empty folder.
 */
export async function loadConfig(cwd = process.cwd(), overrides = {}) {
  const root = path.resolve(cwd);
  const file = findConfig(root);
  if (!file && !overrides.baseURL)
    throw new ConfigError(
      `No journey.config.mjs in ${root}.\nRun "journey-studio init" to create one, or pass your app's address: journey-studio http://localhost:3000`,
    );
  let loaded = {};
  if (file) {
    try {
      loaded = (await import(pathToFileURL(file).href + "?t=" + Date.now())).default;
    } catch (error) {
      throw new ConfigError(`Could not load ${path.basename(file)}: ${error.message}`);
    }
    if (typeof loaded === "function") loaded = await loaded();
  }
  if (overrides.baseURL && loaded && typeof loaded === "object") loaded = { ...loaded, baseURL: overrides.baseURL };
  if (!loaded || typeof loaded !== "object")
    throw new ConfigError(`${path.basename(file ?? "journey.config.mjs")} must export a config object as its default export.`);
  if (typeof loaded.baseURL !== "string" || !/^https?:\/\//.test(loaded.baseURL))
    throw new ConfigError(`${path.basename(file ?? "journey.config.mjs")}: set baseURL to where your app runs, e.g. "http://localhost:3000".`);

  const config = {
    ...defaults,
    ...loaded,
    viewports: loaded.viewports ?? defaults.viewports,
    setups: loaded.setups ?? {},
    browser: loaded.browser ?? {},
    screenshots: loaded.screenshots ?? {},
    review: { access: "local", ...loaded.review },
    server: loaded.server ?? {},
  };
  config.baseURL = config.baseURL.replace(/\/+$/, "");
  config.root = root;
  config.file = file;
  config.name ??= path.basename(root);
  config.journeysPath = path.resolve(root, config.journeysDir);
  config.dataPath = path.resolve(root, config.dataDir);
  // A served Studio: people sign in, look and comment. Nothing is run and no file of the project changes.
  if (overrides.serve) {
    config.review = { ...config.review, access: "team" };
    config.server = { ...config.server, readOnly: true };
  }
  // Where people and threads are kept. Apart from the pictures when asked, so they outlive a new build of them.
  const state = overrides.state ?? process.env.JOURNEY_STUDIO_STATE ?? config.server.state;
  if (state) config.statePath = path.resolve(root, state);
  if (overrides.trustProxy ?? /^(1|true)$/.test(process.env.JOURNEY_STUDIO_TRUST_PROXY ?? "")) config.server = { ...config.server, trustProxy: true };
  if (config.review.origin) config.review.origin = String(config.review.origin).replace(/\/+$/, "");
  if (!Object.keys(config.viewports).length) throw new ConfigError("Define at least one viewport.");
  for (const [id, setup] of Object.entries(config.setups))
    if (![setup?.prepare, setup?.seed, ...[setup?.enter].flat()].some((f) => typeof f === "function"))
      throw new ConfigError(`Setup "${id}" needs a way to make its data: seed() and enter(), or one prepare() function.`);
  return config;
}

/** Playwright comes from the host project, so the Studio drives the same browser the project tests with. */
export function loadPlaywright(root) {
  const from = [path.join(root, "package.json"), import.meta.url];
  for (const base of from) {
    const require = createRequire(base);
    for (const name of ["playwright", "playwright-core", "@playwright/test"]) {
      try {
        const mod = require(name);
        if (mod?.chromium) return mod;
      } catch {}
    }
  }
  throw new ConfigError(
    'Playwright is not installed in this project.\nRun "npm i -D playwright" and "npx playwright install chromium".',
  );
}

/** What the browser needs to know about a setup: everything except its code. Its starting points are the files in journeys/starts/ and the ones it ships with. */
export function describeSetups(config) {
  return Object.entries(config.setups).map(([id, s]) => ({
    id,
    label: s.label ?? id,
    description: s.description ?? "",
    fields: s.fields ?? [],
    provides: s.provides ?? {},
    presets: startsOf(config, id).map((p) => ({
      id: p.id,
      label: p.name,
      description: p.description,
      values: p.values,
      summary: safeSummary(s, scenarioOf(config, { use: id, preset: p.id })?.values ?? {}),
      ...(p.shipped ? { shipped: true } : {}),
    })),
  }));
}

export function safeSummary(setup, values) {
  try {
    return setup?.summarize ? String(setup.summarize(values) ?? "") : "";
  } catch {
    return "";
  }
}

export { setupValues };
