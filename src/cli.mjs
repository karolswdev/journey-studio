import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, findConfig, loadConfig, loadPlaywright } from "./config.mjs";
import { toPlaywright } from "./export.mjs";
import { createStore } from "./journeys.mjs";
import { findEncoder, filmSettings } from "./film.mjs";
import { launchBrowser, runJourney, stampOf, viewportOf } from "./runner.mjs";
import { adoptFrames, createRuns } from "./runs.mjs";
import { answering, ensureApp } from "./webserver.mjs";

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const dim = c(2), bold = c(1), green = c(32), red = c(31), yellow = c(33), cyan = c(36);

const HELP = `${bold("journey-studio")} — record, run and review journeys on your live app

  journey-studio                 Open the Studio
  journey-studio <url>           Open the Studio on an app at that address. No config file needed
  journey-studio run [filter]    Run journeys headlessly (for CI). Exits 1 if any fail
  journey-studio list            List journeys
  journey-studio export <id>     Print a journey as a Playwright test
  journey-studio share <id>      Write a journey as one HTML file anyone can open and comment on (--out <file>)
  journey-studio pages scan      Look at the running app and write a definition for every page, dialog and menu
  journey-studio pages check     Look again and say which named elements are gone (for CI). Exits 1 if any are
  journey-studio data check      Make and remove every starting point once, to prove each still works (for CI)
  journey-studio data release    Remove test data left behind by runs that were cut short
  journey-studio serve           Serve the Studio to a team: people sign in, look and comment. Nothing runs, no file changes
  journey-studio people          List who can sign in to a served Studio
  journey-studio people add <name>   Give someone a personal key (--role viewer|reviewer|maintainer|admin, --key-file <file>)
  journey-studio people remove <name>, people rotate <name>   Take access away, or replace a key
  journey-studio bundle          Gather everything a served Studio needs into one folder (--out <dir>), to put on a server.
                                 Runs' films stay behind unless --films is given
  journey-studio style           Read the app's design tokens and type, as the Style screen's button does
  journey-studio init            Create journey.config.mjs and a journeys folder

Options
  --cwd <dir>         Project folder (default: current folder)
  --port <n>          Studio port (default 4777)
  --host <addr>       Studio address (default 127.0.0.1)
  --state <dir>       serve, people: where people and threads are kept (default: with the pictures; or JOURNEY_STUDIO_STATE)
  --origin <url>      serve: the public address, for links in GitHub issues (or JOURNEY_STUDIO_ORIGIN)
  --trust-proxy       serve: the Studio is behind a proxy that ends TLS (or JOURNEY_STUDIO_TRUST_PROXY=1)
  --no-open           Do not open the browser
  --viewport <names>  run: viewport to use (default: each journey's own). Several with commas: each is a run of its own
  --color-scheme <s>  run: light or dark (default: the config's). "light,dark" runs each journey in both
  --motion <m>        run: "full" or "reduced" motion, in place of the config's (a film defaults to full)
  --film              run: also film each run: one continuous video with step markers (see README, Film)
  --film-fps <n>      run: the film's frame rate (default 60)
  --film-scale <n>    run: the film's pixel density (default: the viewport's)
  --no-pointer        run: film without the pointer and typing overlay
  --no-gpu            run: film with the browser drawing in software (default on macOS: the graphics card)
  --platform <p>      run: only "web" or only "ios" journeys
  --headed            run: show the browser
  --fresh             run: run every journey, also those that passed on this exact journey, scenario and checkout
  --json <file>       run, pages check: write results as JSON
  --setup <names>     pages: starting data to look with, by name ("kitchen", "kitchen:empty", "none"; several with commas)
  --workers <n>       pages: how many pages to look at at once (default 4)
  --all               pages scan: look at every page again, not only the ones never seen
  --add               pages scan: also add controls nothing names yet to the definitions that exist
  --sizes             pages scan: only picture the pages at the other sizes (pages.sizes), e.g. a phone
  --strict            pages check: also fail on anything not reached, not declared, or breaking a naming rule
  --junit <file>      run: write results as JUnit XML
  --films             bundle: take the runs' films along (large); share: put the journey's latest film in the file
`;

export function parse(argv) {
  const flags = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--no-")) flags[a.slice(5)] = false;
    else if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      flags[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith("--") && !["headed", "help", "team", "all", "add", "strict", "trust-proxy", "sizes", "film", "fresh", "films"].includes(k) ? argv[++i] : true);
    } else rest.push(a);
  }
  return { flags, rest };
}

export async function main(argv) {
  const { flags, rest } = parse(argv);
  // "journey-studio http://localhost:3000" opens the Studio on that app, with or without a config file.
  const baseURL = /^https?:\/\//.test(rest[0] ?? "") ? rest.shift() : undefined;
  const command = rest[0] ?? "open";
  if (flags.help || command === "help") return void console.log(HELP);
  let cwd = path.resolve(flags.cwd ?? process.cwd());
  // A folder written by `journey-studio bundle` holds the project a level or two down.
  if (command === "serve" || command === "people") cwd = (await import("./bundle.mjs")).bundleRoot(cwd) ?? cwd;
  try {
    if (command === "init") return await init(cwd);
    if (command === "open" && !findConfig(cwd) && !baseURL) {
      console.log(`${yellow("No journey.config.mjs here yet.")}\nPass your app's address to start right away: ${bold("journey-studio http://localhost:3000")}\nOr run ${bold("journey-studio init")} to set this project up.`);
      process.exitCode = 1;
      return;
    }
    const served = command === "serve" || command === "people";
    const config = await loadConfig(cwd, { baseURL, serve: served, state: typeof flags.state === "string" ? flags.state : undefined, trustProxy: flags["trust-proxy"] ? true : undefined });
    if (served) {
      const origin = typeof flags.origin === "string" ? flags.origin : process.env.JOURNEY_STUDIO_ORIGIN;
      if (origin) config.review.origin = origin.replace(/\/+$/, "");
    }
    if (baseURL && !config.file) console.log(dim(`No config file: using ${baseURL} with the defaults. Journeys are saved in ${path.relative(process.cwd(), config.journeysPath) || "."}/. Run "journey-studio init" when you want starting data or more viewports.`));
    if (command === "run") return finish(await run(config, rest.slice(1), flags));
    if (command === "list") return finish(await list(config));
    if (command === "pages") return finish(await pagesCommand(config, rest[1], flags));
    if (command === "data") return finish(await dataCommand(config, rest[1]));
    if (command === "export") return finish(await exportOne(config, rest[1]));
    if (command === "share") return finish(await shareOne(config, rest[1], flags));
    if (command === "people") return finish(await peopleCommand(config, rest[1], rest.slice(2).join(" "), flags));
    if (command === "bundle") return finish(await bundleCommand(config, flags));
    if (command === "style") return finish(await styleCommand(config, flags));
    if (command === "serve") {
      await ensureUi();
      const { startStudio } = await import("./server.mjs");
      return await startStudio(config, { ...flags, open: false });
    }
    if (command === "open") {
      await ensureUi();
      const { startStudio } = await import("./server.mjs");
      return await startStudio(config, flags);
    }
    console.log(HELP);
    process.exitCode = 1;
  } catch (error) {
    if (error instanceof ConfigError || error.expected) console.error(red(error.message));
    else console.error(error);
    process.exitCode = 1;
    if (command !== "open" && command !== "serve") finish();
  }
}

/** One-shot commands end here, so a stray handle (an app we started, an idle socket) can never keep CI waiting. */
function finish() {
  process.stdout.write("", () => process.stderr.write("", () => process.exit(process.exitCode ?? 0)));
}

/** In a source checkout the UI is built on first use. The published package ships it prebuilt. */
async function ensureUi() {
  const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  if (existsSync(path.join(pkg, "dist/ui/index.html")) || !existsSync(path.join(pkg, "ui/vite.config.mjs"))) return;
  console.log(dim("Building the Studio UI (first run only)…"));
  const run = (args) => {
    const r = spawnSync("npm", args, { cwd: pkg, stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });
    if (r.status !== 0) throw Object.assign(new Error(`Could not build the Studio UI. Run "npm install && npm run build" in ${pkg}.`), { expected: true });
  };
  if (!existsSync(path.join(pkg, "node_modules/vite"))) run(["install", "--no-audit", "--no-fund", "--ignore-scripts"]);
  run(["run", "build"]);
}

/** Who can sign in to a served Studio. A key is shown once, or written to a file only its owner can read. */
async function peopleCommand(config, action, name, flags) {
  const { createAccounts, ROLES } = await import("./accounts.mjs");
  const accounts = createAccounts(config);
  const all = await accounts.list();
  const give = async (label, key) => {
    if (typeof flags["key-file"] === "string") {
      const file = path.resolve(flags["key-file"]);
      await fs.writeFile(file, key + "\n", { mode: 0o600, flag: "wx" }).catch((e) => {
        throw Object.assign(new Error(e.code === "EEXIST" ? `${file} already exists. Choose a file that is not there yet.` : e.message), { expected: true });
      });
      console.log(`${green("✓")} ${label} ${dim("Their key is in")} ${file}`);
    } else console.log(`${green("✓")} ${label}\n\n  ${bold(key)}\n\n${dim("Shown once. They paste it on the sign-in page.")}`);
  };
  const find = () => {
    const hit = all.filter((a) => a.name.toLowerCase() === name.toLowerCase() || a.id === name);
    if (hit.length !== 1) throw Object.assign(new Error(hit.length ? `${hit.length} people are called "${name}". Use an id from: journey-studio people` : `Nobody is called "${name}". See: journey-studio people`), { expected: true });
    return hit[0];
  };
  if (!action || action === "list") {
    if (!all.length) return void console.log(dim('Nobody yet. Add the first person: journey-studio people add "Your name" --role admin'));
    for (const a of all) console.log(`${a.id}  ${a.name.padEnd(28)} ${a.enabled ? a.role : dim("access removed")}`);
    return;
  }
  if (!name) throw Object.assign(new Error(`Who? journey-studio people ${action} <name>`), { expected: true });
  const actor = { id: "cli" };
  if (action === "add") {
    // The first person has to be able to add the others.
    const role = typeof flags.role === "string" ? flags.role : all.length ? "reviewer" : "admin";
    if (!ROLES.includes(role)) throw Object.assign(new Error(`A role is one of: ${ROLES.join(", ")}.`), { expected: true });
    const { key } = await accounts.invite(name, role);
    return give(`${name} can sign in as ${role === "admin" ? "an" : "a"} ${role}.`, key);
  }
  if (action === "remove") {
    await accounts.update(actor, find().id, { enabled: false });
    return void console.log(`${green("✓")} ${name} can no longer sign in.`);
  }
  if (action === "rotate") {
    const { key } = await accounts.update(actor, find().id, { rotate: true, enabled: true });
    return give(`${name} has a new key. The old one and their open sessions no longer work.`, key);
  }
  throw Object.assign(new Error("journey-studio people [list | add <name> | remove <name> | rotate <name>]"), { expected: true });
}

async function bundleCommand(config, flags) {
  const { bundle } = await import("./bundle.mjs");
  const out = typeof flags.out === "string" ? flags.out : null;
  if (!out) throw Object.assign(new Error("Where to? journey-studio bundle --out <folder>"), { expected: true });
  const r = await bundle(config, out, { runs: Number(flags.runs) || undefined, films: !!flags.films });
  const mb = (r.bytes / 1048576).toFixed(r.bytes < 10485760 ? 1 : 0);
  const rel = path.relative(process.cwd(), r.target) || ".";
  const shown = rel.startsWith("..") ? r.target : rel;
  console.log(`${green("✓")} ${shown} ${dim(`· ${r.journeys} journeys, ${r.files} files, ${mb} MB${r.history === null ? ", no git history" : ""}`)}`);
  if (!r.runs) console.log(yellow("No journey has been run here, so there are no pictures in it. Run them first: journey-studio run"));
  console.log(dim(`Serve it with: journey-studio serve --cwd ${shown} --state <folder that is kept>`));
}

/** Reads the app's design tokens and type from its first page and from where journeys begin. */
async function styleCommand(config, flags) {
  const { createStyle } = await import("./style.mjs");
  const { setupRefs } = await import("./extract.mjs");
  const { pathOf } = await import("./pages.mjs");
  await (await import("./setups.mjs")).releaseLeftovers(config).catch(() => {});
  const stopApp = await ensureApp(config, { log: (m) => console.log(dim(m)) });
  if (stopApp === null && !(await answering(config.baseURL))) throw Object.assign(new Error(`Nothing is answering at ${config.baseURL}. Start your app first.`), { expected: true });
  let browser;
  try {
    const pw = loadPlaywright(config.root);
    browser = await launchBrowser(config, pw, { headless: flags.headed ? false : undefined });
    const [setup] = setupRefs(config, flags.setup);
    const starts = [...new Set((await createStore(config).summaries()).map((j) => pathOf(j.start)).filter(Boolean))];
    const read = await createStyle(config).read(pw, browser, { setup, addresses: ["/", ...starts.filter((a) => a !== "/").slice(0, 4)] });
    console.log(`${green("✓")} ${read.tokens.length} tokens and ${read.type.length} kinds of type ${dim(`from ${read.addresses.join(", ")}`)}`);
  } finally {
    await browser?.close().catch(() => {});
    stopApp?.();
  }
}

async function init(cwd) {
  if (findConfig(cwd)) return void console.log(`${yellow("journey.config.mjs already exists.")} Run ${bold("journey-studio")} to open the Studio.`);
  let port = 3000;
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(cwd, "package.json"), "utf8"));
    const m = /(?:-p|--port)[ =](\d+)/.exec(pkg.scripts?.dev ?? "");
    if (m) port = Number(m[1]);
    else if (pkg.devDependencies?.vite || pkg.dependencies?.vite) port = 5173;
  } catch {}
  await fs.writeFile(
    path.join(cwd, "journey.config.mjs"),
    `import { defineConfig } from "journey-studio";

export default defineConfig({
  // Where your app runs while you record and test.
  baseURL: "http://localhost:${port}",

  // Optional: let the Studio start the app when it is not running.
  // webServer: { command: "npm run dev" },

  // Optional: starting data. A setup runs before each journey and can hand it named values.
  // setups: {
  //   account: {
  //     label: "Test account",
  //     provides: { "user.email": { label: "Email" }, "user.password": { label: "Password", secret: true } },
  //     async prepare({ context, baseURL }) {
  //       const user = await fetch(baseURL + "/api/test/users", { method: "POST" }).then((r) => r.json());
  //       return {
  //         vars: { "user.email": user.email, "user.password": user.password },
  //         cleanup: () => fetch(baseURL + "/api/test/users/" + user.id, { method: "DELETE" }),
  //       };
  //     },
  //   },
  // },
});
`,
  );
  await fs.mkdir(path.join(cwd, "journeys"), { recursive: true });
  const ignore = path.join(cwd, ".gitignore");
  const current = existsSync(ignore) ? await fs.readFile(ignore, "utf8") : "";
  if (!/^\.journey-studio\/?$/m.test(current)) await fs.writeFile(ignore, current + (current && !current.endsWith("\n") ? "\n" : "") + "\n# Journey Studio runs and captures\n.journey-studio/\n");
  console.log(`${green("✓")} Created journey.config.mjs and journeys/\n\nNext:\n  1. Check ${bold("baseURL")} in journey.config.mjs\n  2. Start your app\n  3. Run ${bold("npx journey-studio")} and record your first journey`);
}

async function list(config) {
  const store = createStore(config);
  const all = await store.summaries();
  if (!all.length) return void console.log(dim("No journeys yet. Run journey-studio to record one."));
  for (const j of all) console.log(`${j.id.padEnd(44)} ${dim(`${j.steps} steps · ${j.checks} checks`)}  ${j.problem ? red(j.problem) : j.name}`);
}

async function exportOne(config, id) {
  if (!id) throw Object.assign(new Error("Which journey? journey-studio export <id>"), { expected: true });
  const { journey } = await createStore(config).read(id);
  process.stdout.write(toPlaywright(journey, config, { id }));
}

async function shareOne(config, id, flags) {
  if (!id) throw Object.assign(new Error("Which journey? journey-studio share <id>"), { expected: true });
  const { shareFile } = await import("./share.mjs");
  const { journey } = await createStore(config).read(id);
  const runs = createRuns(config);
  const shots = await runs.shots.read(id);
  if (!shots.start) throw Object.assign(new Error(`“${journey.name}” has no pictures yet. Run it once first: journey-studio run ${id}`), { expected: true });
  const out = path.resolve(typeof flags.out === "string" ? flags.out : `${id.split("/").pop()}.journey.html`);
  // The journey's latest film goes in only when asked for (--films): it is many times the size of the pictures.
  let film = null;
  if (flags.films || flags.film) {
    // Of the same size and colours as the pictures, if there is one.
    const all = (await runs.list({ journey: id, limit: 100000 })).filter((r) => r.film);
    for (const r of [...all.filter((r) => r.viewport === shots.viewport && !r.colorScheme), ...all]) {
      const full = await runs.get(r.id);
      const file = full?.film && runs.filmPath(r.id, full.film.file);
      if (!file) continue;
      const markers = runs.filmPath(r.id, full.film.markers ?? "film.json");
      film = { file, type: file.endsWith(".webm") ? "video/webm" : "video/mp4", markers: markers ? JSON.parse(await fs.readFile(markers, "utf8")) : null };
      break;
    }
    if (!film) throw Object.assign(new Error(`“${journey.name}” has no film yet. Film it first: journey-studio run ${id} --film`), { expected: true });
  }
  await fs.writeFile(out, await shareFile({ config, id, journey, shots, shotPath: (name) => runs.shots.path(id, name), film }));
  console.log(`${green("✓")} ${path.relative(process.cwd(), out)} ${dim("— one file that plays the journey and collects comments. Send it to anyone.")}`);
}

/** A list given on the command line ("phone,promax"), or null when one value or none was given. */
const listOf = (v) => (typeof v === "string" && v.includes(",") ? [...new Set(v.split(",").map((x) => x.trim()).filter(Boolean))] : null);
const expected = (message) => Object.assign(new Error(message), { expected: true });

async function run(config, filters, flags) {
  const store = createStore(config);
  const runs = createRuns(config);
  // How each journey is to be run. One viewport and one colour scheme, unless the command line names several: then
  // every combination is a run of its own, kept and reported as such.
  const viewports = listOf(flags.viewport);
  for (const v of viewports ?? []) if (!config.viewports[v]) throw expected(`There is no viewport called “${v}”. The config has: ${Object.keys(config.viewports).join(", ")}.`);
  const schemeFlag = typeof flags["color-scheme"] === "string" ? flags["color-scheme"] : undefined;
  const schemes = schemeFlag ? listOf(schemeFlag) ?? [schemeFlag] : [undefined];
  for (const c of schemes) if (c !== undefined && c !== "light" && c !== "dark") throw expected(`--color-scheme is “${c}”. It can be light, dark, or both: light,dark.`);
  const motion = typeof flags.motion === "string" ? flags.motion : undefined;
  if (motion !== undefined && motion !== "full" && motion !== "reduced") throw expected(`--motion is “${motion}”. It can be "full" or "reduced".`);
  const film = filmSettings(config, flags);
  if (film) {
    // Said before anything runs: a film that cannot be made is not found out after the journeys.
    try {
      await findEncoder(film);
    } catch (error) {
      throw expected(error.hint ? `${error.message}\n${error.hint}` : error.message);
    }
  }
  const combos = (viewports ?? [typeof flags.viewport === "string" ? flags.viewport : undefined]).flatMap((viewport) => schemes.map((colorScheme) => ({ viewport, colorScheme })));
  const many = combos.length > 1;
  let ids = await store.list();
  if (filters.length) ids = ids.filter((id) => filters.some((f) => id === f || id.startsWith(f.replace(/\/?$/, "/")) || id.includes(f)));
  if (!ids.length) {
    console.log(yellow(filters.length ? `No journeys match ${filters.join(", ")}.` : "No journeys yet."));
    process.exitCode = filters.length ? 1 : 0;
    return;
  }
  // Browser journeys need the web app; iPhone journeys bring up the simulator themselves.
  const platformOf = async (id, viewport) => viewportOf(config, viewport ?? (await store.read(id)).journey.viewport).platform ?? "web";
  let jobs = ids.flatMap((id) => combos.map((c) => ({ id, ...c })));
  if (typeof flags.platform === "string") {
    const kept = [];
    for (const j of jobs) if ((await platformOf(j.id, j.viewport)) === flags.platform) kept.push(j);
    jobs = kept;
    if (!jobs.length) {
      console.log(yellow(`No ${flags.platform} journeys${filters.length ? ` match ${filters.join(", ")}` : ""}.`));
      return;
    }
  }
  // Test data left by a run that was killed is removed first.
  await (await import("./setups.mjs")).releaseLeftovers(config).catch(() => {});
  // A journey that passed on this exact journey, scenario, size and checkout of the product is not run again: its
  // result is kept. Anything that changed since (a step, a key of the scenario, a line of the product) runs.
  // A colour scheme, motion or film asked for here is part of what the run proves, so it is part of the mark.
  const { fingerprintOf, revisionOf } = await import("./revision.mjs");
  const revision = flags.fresh ? null : await revisionOf(config);
  const extras = (colorScheme) => {
    const out = {};
    if (colorScheme && colorScheme !== (config.browser?.colorScheme ?? "light")) out.colorScheme = colorScheme;
    if (motion) out.motion = motion;
    if (film) out.film = { fps: film.fps, scale: film.scale, motion: film.motion, pointer: film.pointer };
    return Object.keys(out).length ? out : undefined;
  };
  const markOf = (j, journey) => fingerprintOf(revision, journey, stampOf(config, journey.setup), j.viewport ?? journey.viewport ?? null, extras(j.colorScheme));
  const key = (j) => `${j.id}\0${j.viewport ?? ""}\0${j.colorScheme ?? ""}`;
  const kept = new Map();
  if (revision) {
    const latest = await runs.latestByJourney();
    for (const j of jobs) {
      const { journey, problem } = await store.read(j.id);
      const mark = markOf(j, journey);
      // With several combinations, each one's own latest run is what counts.
      const was = many ? (await runs.list({ journey: j.id, limit: 100000 })).find((r) => r.status !== "running" && r.status !== "queued" && r.fingerprint === mark) : latest[j.id];
      if (!problem && was?.status === "passed" && was.fingerprint && was.fingerprint === mark) kept.set(key(j), was);
    }
  }
  let web = false;
  for (const j of jobs) web ||= !kept.has(key(j)) && (await platformOf(j.id, j.viewport)) === "web";
  const stopApp = web ? await ensureApp(config, { log: (m) => console.log(dim(m)) }) : () => {};
  if (stopApp === null && !(await answering(config.baseURL))) throw Object.assign(new Error(`Nothing is answering at ${config.baseURL}. Start your app first.`), { expected: true });
  const results = [];
  const t0 = Date.now();
  let browser;
  try {
    const pw = web ? loadPlaywright(config.root) : null;
    // A filmed run launches a browser of its own, at the film's pixel density.
    browser = web && !film ? await launchBrowser(config, pw, { headless: flags.headed ? false : undefined }) : null;
    const count = new Set(jobs.map((j) => j.id)).size;
    console.log(`\n${bold(config.name)} ${dim(`· ${count} journey${count === 1 ? "" : "s"}${many ? ` · ${jobs.length} runs` : ""} · ${config.baseURL}${film ? ` · filmed at ${film.fps} fps` : ""}`)}\n`);
    for (const j of jobs) {
      const { id } = j;
      const { journey, problem } = await store.read(id);
      const how = many || j.colorScheme ? dim(` · ${[viewportOf(config, j.viewport ?? journey.viewport).id, j.colorScheme].filter(Boolean).join(" · ")}`) : "";
      if (problem) {
        console.log(`${red("✗")} ${id} ${dim("—")} ${red(problem)}`);
        results.push({ journey: id, name: id, status: "failed", durationMs: 0, error: { message: problem }, steps: [] });
        continue;
      }
      if (kept.has(key(j))) {
        const was = kept.get(key(j));
        const mins = Math.max(0, Math.round((Date.now() - was.startedAt) / 60000));
        console.log(`${green("✓")} ${journey.name}${how} ${dim(`${id} · kept from ${mins < 1 ? "just now" : mins < 90 ? `${mins} min ago` : mins < 2880 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`}`)}`);
        results.push({ ...was, kept: true, steps: was.steps ?? [] });
        continue;
      }
      const record = { ...(await runs.begin({ by: "cli" })), fingerprint: markOf(j, journey) };
      // The map of each picture is kept with it, as the Studio does, so the pictures stay something that can be pointed at.
      const maps = {};
      const run = await runJourney(config, pw, { id, journey, viewport: j.viewport, browser, meta: record, saveFrame: (n, b) => runs.saveFrame(record.id, n, b), saveMap: (k, map) => void (map && (maps[k] = map)), ...(j.colorScheme ? { colorScheme: j.colorScheme } : {}), ...(motion ? { motion } : {}), ...(film ? { film, filmOut: runs.filmOut(record.id) } : {}) });
      await runs.save(run);
      const adopted = await adoptFrames(runs, config, run);
      if (adopted) await runs.shots.putMaps(run.journey, Object.fromEntries(adopted.filter((k) => maps[k]).map((k) => [k, maps[k]]))).catch(() => {});
      results.push(run);
      const mark = run.status === "passed" ? green("✓") : red("✗");
      const filmed = run.film ? ` · film ${(run.film.durationMs / 1000).toFixed(1)}s, ${(run.film.bytes / 1048576).toFixed(1)} MB${run.film.movingFps ? `, ${Math.round(run.film.movingFps)} fps while moving` : ""}` : "";
      console.log(`${mark} ${journey.name}${how} ${dim(`${id} · ${(run.durationMs / 1000).toFixed(1)}s${filmed}`)}`);
      if (run.film) console.log(`    ${dim(`Film: ${path.relative(process.cwd(), path.join(runs.root, run.id, run.film.file))}`)}`);
      if (run.film?.shortFrames) console.log(`    ${yellow(`${run.film.shortFrames} of ${run.film.frames} frames came at ${run.film.smallestFrame.width}×${run.film.smallestFrame.height} instead of ${run.film.width}×${run.film.height} (the machine was too busy) and were scaled up.`)}`);
      if (film && run.filmError) console.log(`    ${yellow(`No film: ${run.filmError.message}`)}${run.filmError.hint ? `\n    ${dim(run.filmError.hint)}` : ""}`);
      if (run.status !== "passed") {
        if (run.error?.step !== undefined) {
          const s = run.steps[run.error.step];
          console.log(`    ${red(`Step ${run.error.step + 1}: ${s.title}`)}`);
          if (s.failedCheck !== undefined) console.log(`    ${red("Check: " + s.checks[s.failedCheck].title)}`);
        }
        console.log(`    ${run.error?.message ?? ""}`);
        if (run.error?.hint) console.log(`    ${dim(run.error.hint)}`);
        console.log(`    ${dim(`Evidence: ${path.relative(process.cwd(), path.join(runs.root, run.id))}`)}`);
      }
    }
  } finally {
    await browser?.close().catch(() => {});
    stopApp?.();
  }
  const failed = results.filter((r) => r.status !== "passed");
  console.log(`\n${failed.length ? red(`${failed.length} failed`) + ", " : ""}${green(`${results.length - failed.length} passed`)}${kept.size ? dim(` (${kept.size} kept: nothing they depend on has changed)`) : ""} ${dim(`in ${((Date.now() - t0) / 1000).toFixed(1)}s`)}`);
  if (failed.length) console.log(dim(`Open the Studio to see what happened: ${cyan("npx journey-studio")}`));
  if (typeof flags.json === "string") await fs.writeFile(flags.json, JSON.stringify({ project: config.name, baseURL: config.baseURL, results: results.map(({ snapshot, ...r }) => r) }, null, 2));
  if (typeof flags.junit === "string") await fs.writeFile(flags.junit, junit(config, results));
  process.exitCode = failed.length ? 1 : 0;
}

/** Starting data from the command line: is each setup reachable, and does each starting point still make its data. */
async function dataCommand(config, what) {
  if (what !== "check" && what !== "release") throw Object.assign(new Error("journey-studio data check, or journey-studio data release."), { expected: true });
  const { begin, createStarts, leftovers, readiness, releaseLeftovers, scenarioOf, startsOf } = await import("./setups.mjs");
  const left = async () => {
    const n = (await leftovers(config)).length;
    if (!n) return 0;
    const r = await releaseLeftovers(config);
    if (r.released) console.log(`${green("✓")} Removed ${r.released} set${r.released === 1 ? "" : "s"} of test data left by earlier runs`);
    for (const f of r.failed) console.log(`${red("✗")} Could not remove data made by ${f.setup}: ${f.message}`);
    return r.failed.length;
  };
  if (what === "release") {
    const before = (await leftovers(config)).length;
    const failed = await left();
    if (!before) console.log(dim("Nothing was left behind."));
    process.exitCode = failed ? 1 : 0;
    return;
  }
  console.log(`\n${bold(config.name)} ${dim("· starting data")}\n`);
  let bad = await left();
  for (const f of createStarts(config).list().filter((x) => x.problem || !config.setups[x.setup])) {
    console.log(`${red("✗")} ${path.relative(process.cwd(), path.join(createStarts(config).dir, f.id + ".start.json"))} ${dim("—")} ${f.problem ?? `Its setup, "${f.setup}", is not in the config.`}`);
    bad++;
  }
  // A journey that names a starting point that is gone would fail when run; say so here, where it is cheap.
  const store = createStore(config);
  for (const j of await store.summaries()) if (j.setup?.preset && config.setups[j.setup.use] && !startsOf(config, j.setup.use).some((x) => x.id === j.setup.preset)) {
    console.log(`${red("✗")} ${j.id} ${dim("—")} starts from “${j.setup.preset}”, which does not exist`);
    bad++;
  }
  let made = 0;
  for (const [use, setup] of Object.entries(config.setups)) {
    const state = await readiness(config, use);
    if (!state.ok) {
      console.log(`${red("✗")} ${setup.label ?? use} ${dim("—")} ${state.message ?? "not ready"}${state.fix ? `\n    ${dim(state.fix)}` : ""}`);
      bad++;
      continue;
    }
    // Only the making and the removing are tried here: entering needs a browser, and every journey run proves that.
    const staged = typeof setup.seed === "function";
    for (const start of startsOf(config, use)) {
      const ref = { use, preset: start.id };
      const wrong = scenarioOf(config, ref).problems;
      const t0 = Date.now();
      let error = wrong.length ? wrong.join(" ") : null;
      if (!error && staged) {
        try {
          const { cleanup } = await begin(config, ref, { log: () => {}, only: "seed" });
          await cleanup();
          made++;
        } catch (e) {
          error = String(e.message).split("\n")[0];
        }
      }
      console.log(error ? `${red("✗")} ${start.name} ${dim(`${use}:${start.id} —`)} ${error}` : `${green("✓")} ${start.name} ${dim(`${use}:${start.id}${staged ? ` · made and removed in ${((Date.now() - t0) / 1000).toFixed(1)}s` : " · values are valid"}`)}`);
      if (error) bad++;
    }
  }
  bad += await left();
  console.log(`\n${bad ? red(`${bad} problem${bad === 1 ? "" : "s"}`) : green("All starting data works")}${made ? dim(` · ${made} made and removed`) : ""}`);
  process.exitCode = bad ? 1 : 0;
}

const say = (l) => (l.role ? `${l.role} “${l.name ?? ""}”` : l.testId !== undefined ? `id “${l.testId}”` : `“${l.label ?? l.placeholder ?? l.text ?? l.title ?? l.altText ?? l.css ?? ""}”`);
const few = (list, line, n = 8) => [...list.slice(0, n).map(line), ...(list.length > n ? [dim(`    … and ${list.length - n} more`)] : [])].join("\n");

/** What in the app kept a scan from naming something by itself, with what to do about each. */
function printAdvice(a) {
  const part = (list, title, line) => list.length && console.log(`\n${yellow(title)}\n${few(list, line)}`);
  part(a.silent, `${a.silent.length} button${a.silent.length === 1 ? "" : "s"} open a dialog without saying so. Add aria-haspopup="dialog" and a scan opens it by itself:`, (x) => `    ${x.role ?? "control"} “${x.name}” ${dim(x.at)}`);
  part(a.unclear, `${a.unclear.length} label${a.unclear.length === 1 ? " is" : "s are"} not a name. Give the control an aria-label or an id attribute:`, (x) => `    ${x.role ?? "control"} “${x.name}” ${dim(x.at)}`);
  part(a.nameless, `${a.nameless.length} control${a.nameless.length === 1 ? " has" : "s have"} no name at all, and can only be found by position:`, (x) => `    ${x.css || x.role || "a control"} ${dim(x.at)}`);
  part(a.closed, `${a.closed.length} page${a.closed.length === 1 ? " needs" : "s need"} a real id and nothing links to ${a.closed.length === 1 ? "it" : "them"}. Give an address in pages.examples:`, (r) => `    ${r}`);
  return a.silent.length + a.unclear.length + a.nameless.length + a.closed.length;
}

async function pagesCommand(config, what, flags) {
  if (what !== "scan" && what !== "check") throw Object.assign(new Error("journey-studio pages scan, or journey-studio pages check."), { expected: true });
  const { advise, checkPages, otherSizes, scanPages, scanSizes, setupRefs } = await import("./extract.mjs");
  const { createScans } = await import("./scan.mjs");
  const store = createStore(config);
  const ctx = { pages: store.pages, store, runs: createRuns(config), scans: createScans(config) };
  await (await import("./setups.mjs")).releaseLeftovers(config).catch(() => {});
  const setups = setupRefs(config, flags.setup);
  const workers = Math.max(1, Math.min(8, Number(flags.workers) || 4));
  const stopApp = await ensureApp(config, { log: (m) => console.log(dim(m)) });
  if (stopApp === null && !(await answering(config.baseURL))) throw Object.assign(new Error(`Nothing is answering at ${config.baseURL}. Start your app first.`), { expected: true });
  const t0 = Date.now();
  const took = () => dim(`in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const where = (id) => path.relative(process.cwd(), path.join(store.pages.dir, id + ".page.json"));
  let browser;
  try {
    const pw = loadPlaywright(config.root);
    browser = await launchBrowser(config, pw, { headless: flags.headed ? false : undefined });
    console.log(`\n${bold(config.name)} ${dim(`· ${config.baseURL}`)}\n`);
    const onProgress = tty ? (p) => process.stdout.write(`\r${dim(`Looking… ${p.done}/${p.total}`)}\x1b[K`) : undefined;
    const clear = () => tty && process.stdout.write("\r\x1b[K");
    if (what === "scan" && flags.sizes) {
      // Only the pictures at the other sizes: nothing about definitions is looked at or written.
      if (!otherSizes(config).length) throw Object.assign(new Error('No other size to picture. Name one in journey.config.mjs: pages: { sizes: ["phone"] }.'), { expected: true });
      const r = await scanSizes(config, pw, ctx, { browser, setup: setups.at(-1), workers, onProgress });
      clear();
      for (const f of r.failed) console.log(`${red("✗")} ${f.route} ${dim("—")} ${f.message}`);
      console.log(`${green("✓")} ${r.looked} page${r.looked === 1 ? "" : "s"} pictured at ${r.sizes.map((id) => config.viewports[id].label ?? id).join(", ")} ${took()}`);
      process.exitCode = r.failed.length ? 1 : 0;
      return;
    }
    if (what === "scan") {
      const r = await scanPages(config, pw, ctx, { browser, setups, all: !!flags.all, add: !!flags.add, workers, onProgress });
      clear();
      for (const p of r.made) console.log(`${green("+")} ${where(p.id)} ${dim(`${p.layer ? p.layer.kind : p.route} · ${p.elements.length} element${p.elements.length === 1 ? "" : "s"}`)}`);
      for (const g of r.grown) console.log(`${green("+")} ${where(g.id)} ${dim(`${g.added.length} more: ${g.added.slice(0, 6).join(", ")}${g.added.length > 6 ? "…" : ""}`)}`);
      for (const f of r.failed) console.log(`${red("✗")} ${f.route} ${dim("—")} ${f.message}`);
      printAdvice(await advise(config, ctx, { view: r.view }));
      const total = r.view.pages.length, els = r.view.pages.reduce((n, p) => n + p.elements.length, 0);
      console.log(`\n${r.made.length ? green(`${r.made.length} new`) + ", " : ""}${total} definition${total === 1 ? "" : "s"}, ${els} elements ${dim(`· ${r.looked} page${r.looked === 1 ? "" : "s"} looked at`)} ${took()}`);
      if (r.unnamed && !flags.add) console.log(dim(`${r.unnamed} control${r.unnamed === 1 ? "" : "s"} on declared pages that nothing names yet. Add them with --add.`));
      process.exitCode = r.failed.length ? 1 : 0;
      return;
    }
    const r = await checkPages(config, pw, ctx, { browser, setups, fresh: createScans(config, "pages-check"), workers, onProgress });
    clear();
    for (const b of r.broken) console.log(`${red("✗")} ${where(b.id)} ${dim("—")} ${red(b.problem)}`);
    for (const g of r.gone) console.log(`${red("✗")} ${g.ref} ${dim("—")} ${say(g.locator)} is no longer on ${g.page}`);
    if (r.unreached.length) console.log(`\n${yellow(`${r.unreached.length} not reached, so not checked. Run a journey through ${r.unreached.length === 1 ? "it" : "them"}, or let the button that opens ${r.unreached.length === 1 ? "it" : "them"} announce it:`)}\n${few(r.unreached, (u) => `    ${u.id} ${dim(u.kind === "page" ? u.route : u.kind)}`)}`);
    if (r.undeclared.length) console.log(`\n${yellow(`${r.undeclared.length} seen with no definition. Write ${r.undeclared.length === 1 ? "it" : "them"} with journey-studio pages scan:`)}\n${few(r.undeclared, (u) => `    ${u.id} ${dim(u.kind === "page" ? u.route : u.kind)}`)}`);
    for (const f of r.failed) console.log(`${red("✗")} ${f.route} ${dim("—")} ${f.message}`);
    const advice = printAdvice(r.advice);
    console.log(`\n${r.gone.length ? red(`${r.gone.length} gone`) + ", " : ""}${green(`${r.found} found`)} ${dim(`of ${r.elements} elements in ${r.definitions} definitions`)} ${took()}`);
    if (typeof flags.json === "string") await fs.writeFile(flags.json, JSON.stringify({ project: config.name, baseURL: config.baseURL, ...r }, null, 2));
    process.exitCode = !r.ok || (flags.strict && (r.unreached.length || r.undeclared.length || advice)) ? 1 : 0;
  } finally {
    await browser?.close().catch(() => {});
    stopApp?.();
  }
}

function junit(config, results) {
  const x = (s) => String(s ?? "").replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch]);
  const cases = results.map((r) => `  <testcase classname="${x(r.journey)}" name="${x(r.name)}" time="${(r.durationMs / 1000).toFixed(3)}">${r.status === "passed" ? "" : `\n    <failure message="${x(r.error?.message)}">${x(r.error?.step !== undefined ? `Step ${r.error.step + 1}: ${r.steps[r.error.step]?.title}\n` : "")}${x(r.error?.message)}</failure>\n  `}</testcase>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${x(config.name)}" tests="${results.length}" failures="${results.filter((r) => r.status !== "passed").length}">\n${cases.join("\n")}\n</testsuite>\n`;
}
