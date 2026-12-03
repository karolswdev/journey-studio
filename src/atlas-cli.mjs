// `journey-studio atlas build` and `journey-studio atlas check`: the interaction atlas from the command line.
// Both read what is already there (runs, their element maps, scans) and open no browser: run the journeys first.
import fs from "node:fs/promises";
import path from "node:path";
import { ConfigError, loadConfig } from "./config.mjs";
import { atlasPath, buildAtlas, checkAtlas, readAtlas, writeAtlas } from "./atlas.mjs";
import { createStore } from "./journeys.mjs";
import { createRuns } from "./runs.mjs";
import { createScans } from "./scan.mjs";

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const dim = c(2), bold = c(1), green = c(32), red = c(31), yellow = c(33);

export const ATLAS_HELP = `${bold("journey-studio atlas")} — every control, what it does, and which journey proves it

  journey-studio atlas build     Read the latest passing browser runs and the scans, and write journeys/atlas/atlas.json
  journey-studio atlas check     Print coverage per page, from the runs as they are now. Exits 1 below a threshold asked for

Options
  --cwd <dir>          Project folder (default: current folder)
  --json <file>        check: write the report as JSON
  --pages <a,b>        check: only these page definitions
  --min-route <n>      check: every route needs at least n journeys
  --min-control <pct>  check: at least pct percent of required controls exercised by a journey
  --from-file          check: report on journeys/atlas/atlas.json as written, instead of building it again
`;

function parse(argv) {
  const flags = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      flags[k] = v ?? (["from-file", "help"].includes(k) || !argv[i + 1] || argv[i + 1].startsWith("--") ? true : argv[++i]);
    } else rest.push(a);
  }
  return { flags, rest };
}

const line = (s) =>
  `${s.pages} pages · ${s.controls} controls (${s.required} required) · ${s.exercisedRequired}/${s.required} required exercised (${s.exercisedPct}%) · ${s.withEffectRequired} with an observed effect (${s.withEffectPct}%) · ${s.routesWithJourney}/${s.routes} routes with a journey · ${s.rawTargets} raw targets (${s.rawWithRef} could be refs)`;

export async function atlasMain(argv) {
  const { flags, rest } = parse(argv);
  const what = rest[0];
  if (flags.help || (what !== "build" && what !== "check")) {
    console.log(ATLAS_HELP);
    process.exitCode = flags.help ? 0 : 1;
    return;
  }
  try {
    const config = await loadConfig(path.resolve(flags.cwd ?? process.cwd()));
    const store = createStore(config);
    const ctx = { store, pages: store.pages, runs: createRuns(config), scans: [createScans(config), createScans(config, "pages-check")] };
    const t0 = Date.now();
    if (what === "build") {
      const atlas = await buildAtlas(config, ctx);
      const file = await writeAtlas(config, atlas);
      console.log(`${green("✓")} ${path.relative(process.cwd(), file)} ${dim(`· from ${atlas.runs} passing run${atlas.runs === 1 ? "" : "s"} · ${((Date.now() - t0) / 1000).toFixed(1)}s`)}`);
      console.log(line(atlas.summary));
      if (!atlas.runs) console.log(yellow("No journey has a passing browser run here yet, so nothing is exercised. Run them first: journey-studio run --platform web"));
      return;
    }
    let atlas;
    if (flags["from-file"]) {
      atlas = await readAtlas(config);
      if (!atlas) throw Object.assign(new Error(`There is no ${path.relative(process.cwd(), atlasPath(config))} yet. Write it with: journey-studio atlas build`), { expected: true });
    } else atlas = await buildAtlas(config, ctx);
    const number = (v) => (v === undefined || v === true ? null : Number(v));
    const report = checkAtlas(atlas, {
      pages: typeof flags.pages === "string" ? flags.pages.split(",").map((s) => s.trim()).filter(Boolean) : null,
      minRoute: number(flags["min-route"]),
      minControl: number(flags["min-control"]),
    });
    console.log(`\n${bold(config.name)} ${dim("· interaction atlas")}\n`);
    const w = Math.max(12, ...report.pages.map((p) => p.page.length));
    for (const p of report.pages) {
      const full = p.required && p.exercisedRequired === p.required;
      const mark = !p.required ? dim("·") : full ? green("✓") : p.exercisedRequired ? yellow("◐") : red("○");
      console.log(`${mark} ${p.page.padEnd(w)} ${dim(p.kind === "page" ? (p.route ?? "") : p.kind)}  ${p.exercisedRequired}/${p.required} exercised · ${p.withEffect} with effect · ${p.journeys} journey${p.journeys === 1 ? "" : "s"}`);
    }
    if (report.routesWithoutJourney.length) console.log(`\n${yellow(`${report.routesWithoutJourney.length} route${report.routesWithoutJourney.length === 1 ? "" : "s"} without a journey:`)}\n${report.routesWithoutJourney.map((r) => `    ${r}`).join("\n")}`);
    if (report.rawShouldBeRefs.length) console.log(`\n${yellow(`${report.rawShouldBeRefs.length} raw target${report.rawShouldBeRefs.length === 1 ? "" : "s"} name a declared element and could use its name:`)}\n${report.rawShouldBeRefs.slice(0, 8).map((r) => `    ${r.journey} ${dim(r.step)} → ${r.suggest}`).join("\n")}${report.rawShouldBeRefs.length > 8 ? dim(`\n    … and ${report.rawShouldBeRefs.length - 8} more`) : ""}`);
    console.log(`\n${line(report.summary)}`);
    for (const f of report.failures) console.log(red(`✗ ${f}`));
    if (typeof flags.json === "string") await fs.writeFile(flags.json, JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    if (error instanceof ConfigError || error.expected) console.error(red(error.message));
    else console.error(error);
    process.exitCode = 1;
  }
}
