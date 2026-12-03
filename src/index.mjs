// Public entry: `import { defineConfig } from "journey-studio"`.
export function defineConfig(config) {
  return config;
}

export { loadConfig } from "./config.mjs";
export { runJourney } from "./runner.mjs";
export { createStore } from "./journeys.mjs";
export { toPlaywright } from "./export.mjs";
export { browserStorage, fromApp, fromCommand, fromHttp, signIn } from "./plugs.mjs";
export { assistantAnswers, notifications, people, session, at as keyAt, keysOf, leaves as scenarioKeys, merge as mergeScenario, resolve as resolveScenario } from "./scenario.mjs";
export { begin as beginSetup, readiness, releaseLeftovers } from "./setups.mjs";
