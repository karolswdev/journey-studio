// Helpers for running journeys inside your own Playwright suite.
//
//   import { test } from "@playwright/test";
//   import { registerJourneys } from "journey-studio/playwright";
//   await registerJourneys(test);            // one Playwright test per journey file
import { loadConfig } from "./config.mjs";
import { scenarioOf } from "./setups.mjs";
import { createStore } from "./journeys.mjs";
import { absolute, fillVars, performCheck, performStep, prepare } from "./runner.mjs";
import { describeStep } from "./schema.mjs";

/** Prepares a journey's starting data in a Playwright test. Returns plain values and a cleanup. */
export async function startingData(config, setup, { page, context, viewport = "desktop" }) {
  const full = { setups: {}, ...config };
  const { vars, cleanup } = await prepare(full, { setup }, { context, page, viewport: { id: viewport } });
  return { vars: Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, v.value])), cleanup, values: scenarioOf(full, setup)?.values ?? null };
}

export async function registerJourneys(test, { cwd = process.cwd(), filter } = {}) {
  const config = await loadConfig(cwd);
  const store = createStore(config);
  for (const id of await store.list()) {
    if (filter && !filter(id)) continue;
    const { journey, problem } = await store.read(id);
    test(journey.name, async ({ page, context }) => {
      if (problem) throw new Error(problem);
      const { vars, cleanup } = await prepare(config, journey, { context, page, viewport: { id: journey.viewport ?? "desktop" } });
      try {
        await page.goto(absolute(config, fillVars(journey.start, vars)));
        for (const step of journey.steps) {
          if (step.skip) continue;
          await test.step(describeStep(step), async () => {
            await performStep(page, step, { config, vars });
            for (const check of step.expect ?? []) await performCheck(page, check, { config, vars, timeout: step.timeout });
          });
        }
      } finally {
        await cleanup();
      }
    });
  }
}
