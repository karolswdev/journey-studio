// iOS journeys, tested against a stand-in for the simulator agent. This proves the Studio's side:
// the driver, the runner path, and live recording from taps and typing. It does not prove the Swift agent itself.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { filmSettings, findEncoder } from "../src/film.mjs";
import { differs, filmFilter, recordSimulator, selectExpr, tapFilter, tapImages } from "../src/ios-film.mjs";
import { after, before, test } from "node:test";
import WebSocket from "ws";
import { loadConfig } from "../src/config.mjs";
import { hitTest, locatorFor } from "../src/ios-session.mjs";
import { runJourney } from "../src/runner.mjs";
import { createStudio } from "../src/server.mjs";
import { fakeAgent } from "./fake-ios-agent.mjs";
import { project } from "./helpers.mjs";

const AGENT = 4797;
let p, config, device, studio, port;
const prepared = [];

before(async () => {
  p = await project(4400, `  viewports: { desktop: { label: "Desktop", width: 1280, height: 800 }, iphone: { label: "iPhone", platform: "ios" } },
  ios: { agent: { port: ${AGENT} }, deepLink: (path) => "shop://open?route=" + encodeURIComponent(path) },`);
  // An iOS-aware setup: it launches the app with a session instead of seeding a browser.
  const file = path.join(p.dir, "journey.config.mjs");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("async prepare({ values, context }) {", `async prepare({ values, context, platform, device }) {
        if (platform === "ios") {
          await device.launch({ arguments: ["--uitesting"], environment: { UITEST_USER: values.name } });
          return { vars: { "user.email": "robin@example.test", "user.password": "s3cret-pw", "user.name": values.name }, cleanup: () => globalThis.__cleaned.push(values.name) };
        }`));
  globalThis.__cleaned = prepared;
  config = await loadConfig(p.dir);
  device = await fakeAgent(AGENT);
  studio = await createStudio(config);
  port = await studio.listen(0, "127.0.0.1");
});
after(async () => {
  await studio?.close();
  await device?.close();
  await p?.remove();
});

const journey = (steps) => ({ name: "Add milk on the iPhone", viewport: "iphone", setup: { use: "shop", preset: "empty" }, start: "/dashboard", steps });

test("a journey runs on iOS through the same runner, with the setup launching the app", async () => {
  const frames = [];
  const run = await runJourney(config, null, {
    id: "ios/add-milk",
    saveFrame: async (name) => void frames.push(name),
    journey: journey([
      { id: "s1", action: "click", target: { role: "button", name: "Quick Add" }, expect: [{ id: "c1", type: "visible", target: { role: "button", name: "Manual" } }] },
      { id: "s2", action: "click", target: { role: "button", name: "Manual" }, expect: [{ id: "c2", type: "text", text: "Add to Fridge" }] },
      { id: "s3", action: "fill", target: { label: "Item Name" }, value: "Oat milk" },
      { id: "s4", action: "click", target: { role: "button", name: "Save Item" }, expect: [{ id: "c3", type: "text", text: "Oat milk" }, { id: "c4", type: "hidden", target: { role: "button", name: "Save Item" } }] },
    ]),
  });
  assert.equal(run.status, "passed", JSON.stringify(run.error));
  assert.equal(run.platform, "ios");
  assert.deepEqual(frames, ["start.jpg", "s1.jpg", "s2.jpg", "s3.jpg", "s4.jpg"]);
  assert.deepEqual(run.steps[0].box, { x: 20 / 440, y: 860 / 956, w: 400 / 440, h: 44 / 956 }, "boxes are fractions of the screen");
  const launch = device.calls.find((c) => c.path === "/launch").body;
  assert.deepEqual(launch.environment, { UITEST_USER: "Robin" });
  assert.equal(device.calls.find((c) => c.path === "/open").body.url, "shop://open?route=%2Fdashboard");
  assert.deepEqual(prepared, ["Robin"], "cleanup ran");
  assert.equal(device.app, null, "the app was closed");
});

test("failures on iOS read like failures in a browser, and browser-only steps say so", async () => {
  const missing = await runJourney(config, null, { id: "x", journey: journey([{ id: "s1", action: "click", target: { role: "button", name: "Scan" } }]) });
  assert.equal(missing.status, "failed");
  assert.equal(missing.error.message, "Couldn't find “Scan” button.");
  const wrong = await runJourney(config, null, { id: "x", journey: journey([{ id: "s1", action: "click", target: { role: "button", name: "Quick Add" }, expect: [{ id: "c", type: "text", text: "Welcome" }] }]) });
  assert.equal(wrong.error.message, "Expected to see “Welcome”, but it is not on the screen.");
  assert.equal(wrong.steps[0].failedCheck, 0);
  const hover = await runJourney(config, null, { id: "x", journey: journey([{ id: "s1", action: "hover", target: { text: "Good evening" } }]) });
  assert.match(hover.error.message, /no hovering on a touch screen/);
  const url = await runJourney(config, null, { id: "x", journey: journey([{ id: "s1", action: "expect", expect: [{ id: "c", type: "url", url: "/dashboard" }] }]) });
  assert.match(url.error.message, /Address checks do not apply on iOS/);
});

test("elements under a finger become locators a person would recognise", () => {
  const box = (x, y, width, height) => ({ x, y, width, height });
  const els = [
    { type: "webview", label: "", id: "", box: box(0, 0, 440, 956), depth: 1 },
    { type: "other", label: "Strawberries card", id: "", box: box(10, 100, 200, 300), depth: 2 },
    { type: "text", label: "Strawberries", id: "", box: box(20, 110, 120, 20), depth: 3 },
    { type: "button", label: "Use", id: "", box: box(20, 300, 80, 40), depth: 3 },
    { type: "button", label: "Use", id: "", box: box(220, 300, 80, 40), depth: 3 },
    { type: "textbox", label: "", placeholder: "Search items", id: "", box: box(20, 50, 300, 40), depth: 2 },
    { type: "img", label: "", id: "", box: box(20, 140, 100, 100), depth: 3 },
  ];
  assert.deepEqual(locatorFor(hitTest(els, 60, 320, "act"), els), { role: "button", name: "Use", nth: 0 });
  assert.deepEqual(locatorFor(hitTest(els, 260, 320, "act"), els), { role: "button", name: "Use", nth: 1 }, "the second of two identical buttons keeps its position");
  assert.deepEqual(locatorFor(hitTest(els, 60, 120, "see"), els), { text: "Strawberries" });
  assert.deepEqual(locatorFor(hitTest(els, 60, 70, "act"), els), { label: "Search items" });
  assert.equal(hitTest(els, 60, 180, "see").label, "Strawberries card", "an unnamed image falls back to the named thing around it");
  assert.equal(hitTest(els, 400, 900, "act"), null);
});

test("recording on the iPhone: taps, typing and named values become steps", async () => {
  const created = await fetch(`http://127.0.0.1:${port}/api/journeys`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Recorded on iPhone", journey: { viewport: "iphone", setup: { use: "shop", preset: "empty" }, start: "/dashboard" } }) }).then((r) => r.json());
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const log = [];
  let frames = 0;
  ws.on("message", (raw, binary) => (binary ? frames++ : log.push(JSON.parse(raw.toString()))));
  await new Promise((r) => ws.on("open", r));
  const send = (m) => ws.send(JSON.stringify(m));
  const until = async (match, what) => {
    for (let i = 0; i < 100; i++) {
      const hit = log.find(match);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 60));
    }
    assert.fail(`Never saw ${what}. Last: ${JSON.stringify(log.slice(-3))}`);
  };
  const tap = (x, y) => (send({ t: "mouse", type: "down", x: x / 440, y: y / 956 }), send({ t: "mouse", type: "up", x: x / 440, y: y / 956 }));
  const steps = [];
  ws.on("message", (raw, binary) => {
    if (binary) return;
    const m = JSON.parse(raw.toString());
    if (m.t === "recorded") steps.splice(m.index, 0, m.step);
    if (m.t === "updated") Object.assign(steps.find((s) => s.id === m.step.id), m.step);
  });

  send({ t: "start", id: created.id, journey: created.journey });
  const live = await until((m) => m.t === "state" && m.status === "live", "the live state");
  assert.deepEqual(live.viewport, { id: "iphone", width: 440, height: 956, mobile: true, platform: "ios" });
  assert.ok(live.vars.find((v) => v.name === "user.password").secret);

  tap(200, 880); // Quick Add
  await until((m) => m.t === "recorded" && m.step.target?.name === "Quick Add", "the Quick Add step");
  await until((m) => m.t === "shot" && m.step === steps[0].id, "its picture");
  tap(200, 720); // Manual
  await until((m) => m.t === "recorded" && m.step.target?.name === "Manual", "the Manual step");
  await until((m) => m.t === "shot" && m.step === steps[1].id, "its picture");

  tap(200, 220); // the Item Name field: focusing a field is not a step
  await until((m) => m.t === "state" && m.focus?.label === "Item Name", "focus on the field");
  for (const key of "Oat milkk") send({ t: "key", type: "down", key });
  send({ t: "key", type: "down", key: "Backspace" });
  await until((m) => (m.t === "recorded" || m.t === "updated") && m.step.value === "Oat milk", "the typed value");
  assert.equal(device.app.name, "Oat milk", "the keys reached the app");

  // Point at the heading to check it.
  send({ t: "mode", mode: "pick", purpose: "check" });
  await until((m) => m.t === "state" && m.mode === "pick", "pick mode");
  send({ t: "mouse", type: "move", x: 200 / 440, y: 100 / 956 });
  await until((m) => m.t === "hover" && m.name === "Add to Fridge", "the hover outline");
  tap(200, 100);
  const picked = await until((m) => m.t === "picked", "the picked element");
  assert.deepEqual(picked.element.checks, [{ type: "text", text: "Add to Fridge" }]);
  send({ t: "mode", mode: "record" });

  tap(200, 280); // the password field
  await until((m) => m.t === "state" && m.focus?.label === "Password" && m.focus.secret, "focus on the password");
  send({ t: "insert", name: "user.password" });
  await until((m) => m.t === "recorded" && m.step.value === "{{user.password}}", "the named value");

  tap(200, 880); // Save Item
  await until((m) => m.t === "recorded" && m.step.target?.name === "Save Item", "the Save step");
  assert.deepEqual(steps.map((s) => [s.action, s.target, s.value]), [
    ["click", { role: "button", name: "Quick Add" }, undefined],
    ["click", { role: "button", name: "Manual" }, undefined],
    ["fill", { label: "Item Name" }, "Oat milk"],
    ["fill", { label: "Password" }, "{{user.password}}"],
    ["click", { role: "button", name: "Save Item" }, undefined],
  ]);
  assert.ok(frames > 0, "the screen is streamed");
  assert.doesNotMatch(JSON.stringify(log), /s3cret-pw/, "the secret never reaches the Studio UI");

  // While the iPhone is live, a run is refused with a reason rather than left waiting.
  const refused = await fetch(`http://127.0.0.1:${port}/api/runs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ journey: created.id }) });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /in use by a live session/);

  send({ t: "stop" });
  await until((m) => m.t === "state" && m.status === "closed", "the session closing");
  ws.close();
  assert.equal(device.app, null);
});

// ---- the film of an iPhone journey --------------------------------------------------------------------
// Against a stand-in for `xcrun simctl` (test/fake-xcrun.mjs) whose screen recording is ffmpeg's test picture, so the
// recorder's whole life is seen: started once, stopped once with SIGINT, stopped on a failure, never left running.

const FAKE_XCRUN = fileURLToPath(new URL("./fake-xcrun.mjs", import.meta.url));
async function withFakeSimulator(fn, extra = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-fake-sim-"));
  const env = { JOURNEY_XCRUN: FAKE_XCRUN, FAKE_XCRUN_LOG: path.join(dir, "calls.jsonl"), FAKE_XCRUN_STATE: path.join(dir, "state.json"), ...extra };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return await fn({ dir, calls: async () => (await fs.readFile(env.FAKE_XCRUN_LOG, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)), state: async () => JSON.parse(await fs.readFile(env.FAKE_XCRUN_STATE, "utf8").catch(() => "{}")) });
  } finally {
    for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await fs.rm(dir, { recursive: true, force: true });
  }
}
const recordings = (calls) => calls.filter((c) => c.what === "call" && c.args[1] === "io" && c.args[3] === "recordVideo");

test("an iPhone journey is filmed: one recording, stopped once, markers on its steps, the theme put back", { timeout: 120000 }, async (t) => {
  const encoder = await findEncoder({}).catch(() => null);
  if (!encoder || encoder.container !== "mp4") return t.skip("no ffmpeg that can make H.264");
  await withFakeSimulator(async ({ dir, calls, state }) => {
    const film = filmSettings(config, { film: true, hold: 0 });
    film.hold = 300;
    const run = await runJourney(config, null, {
      id: "ios/add-milk",
      colorScheme: "dark",
      film,
      filmOut: path.join(dir, "film"),
      journey: journey([
        { id: "s1", action: "click", target: { role: "button", name: "Quick Add" }, expect: [{ id: "c1", type: "visible", target: { role: "button", name: "Manual" } }] },
        { id: "s2", action: "click", target: { role: "button", name: "Manual" } },
        { id: "s3", action: "fill", target: { label: "Item Name" }, value: "Oat milk" },
      ]),
    });
    assert.equal(run.status, "passed", JSON.stringify(run.error ?? run.filmError));
    assert.ok(run.film, JSON.stringify(run.filmError));
    const all = await calls();
    assert.equal(recordings(all).length, 1, "the recorder is started once");
    assert.equal(all.filter((c) => c.what === "SIGINT").length, 1, "and stopped once, with SIGINT");
    assert.ok(all.some((c) => c.what === "finished"), "it finished its file");
    assert.ok(recordings(all)[0].args.includes("--codec=h264"));
    const markers = JSON.parse(await fs.readFile(path.join(dir, "film.json"), "utf8"));
    assert.deepEqual(markers.steps.map((m) => [m.id, m.status]), [["s1", "passed"], ["s2", "passed"], ["s3", "passed"]]);
    assert.ok(markers.steps.every((m, i) => m.endMs >= m.startMs && (!i || m.startMs >= markers.steps[i - 1].endMs - 1) && m.endMs <= markers.durationMs));
    assert.equal(run.film.taps, 3, "each tap is drawn on the film");
    // Between steps a filmed run waits for the screen to hold still (pictures compared), not a fixed time.
    assert.ok(all.filter((c) => c.args[1] === "io" && c.args[3] === "screenshot" && c.args.includes("--type=bmp")).length >= 4, "the screen is looked at between steps");
    t.diagnostic(`start offset ${run.film.startOffsetMs} ms`);
    assert.equal(run.colorScheme, "dark");
    // Dark for the run, then light again as it was.
    assert.ok(all.some((c) => c.args.join(" ") === "simctl ui FAKE-UDID appearance dark"));
    assert.equal((await state()).appearance, "light");
    const probe = path.join(path.dirname(encoder.ffmpeg), "ffprobe");
    const info = await new Promise((resolve) => execFile(probe, ["-v", "error", "-show_entries", "stream=codec_name,r_frame_rate,width,height:format=duration", "-of", "json", path.join(dir, "film.mp4")], (_e, out) => resolve(JSON.parse(out || "null"))));
    if (info) {
      assert.equal(info.streams[0].codec_name, "h264");
      assert.equal(info.streams[0].r_frame_rate, "60/1");
      assert.ok(Math.abs(Number(info.format.duration) * 1000 - markers.durationMs) < 60, `${info.format.duration} s against ${markers.durationMs} ms`);
    }
  }, { FAKE_FFMPEG: encoder.ffmpeg });
});

test("a failing iPhone journey still stops its recorder and films the failure; a recorder that cannot start leaves the run alone", { timeout: 120000 }, async (t) => {
  const encoder = await findEncoder({}).catch(() => null);
  if (!encoder || encoder.container !== "mp4") return t.skip("no ffmpeg that can make H.264");
  await withFakeSimulator(async ({ dir, calls }) => {
    const film = { ...filmSettings(config, { film: true }), hold: 200 };
    const run = await runJourney(config, null, { id: "x", film, filmOut: path.join(dir, "film"), journey: journey([{ id: "s1", action: "click", target: { role: "button", name: "Scan" } }]) });
    assert.equal(run.status, "failed");
    const all = await calls();
    assert.equal(recordings(all).length, 1);
    assert.equal(all.filter((c) => c.what === "SIGINT").length, 1, "stopped once on the failure");
    const markers = JSON.parse(await fs.readFile(path.join(dir, "film.json"), "utf8"));
    assert.equal(markers.steps[0].status, "failed");
  }, { FAKE_FFMPEG: encoder.ffmpeg });
  await withFakeSimulator(async ({ dir }) => {
    const run = await runJourney(config, null, { id: "x", film: filmSettings(config, { film: true }), filmOut: path.join(dir, "film"), journey: journey([{ id: "s1", action: "click", target: { role: "button", name: "Quick Add" } }]) });
    assert.equal(run.status, "passed", "the journey runs without its film");
    assert.match(run.filmError.message, /recorder stopped before it started: Error: no display/);
    assert.equal(run.film, undefined);
  }, { FAKE_XCRUN_RECORD: "fail", FAKE_FFMPEG: encoder.ffmpeg });
});

test("a recorder that never starts, or will not stop when asked, is ended: none is ever left running", { timeout: 60000 }, async (t) => {
  const encoder = await findEncoder({}).catch(() => null);
  if (!encoder || encoder.container !== "mp4") return t.skip("no ffmpeg that can make H.264");
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const pids = async (calls) => (await calls()).filter((c) => c.args[3] === "recordVideo").map((c) => c.pid);
  await withFakeSimulator(async ({ calls }) => {
    const t0 = Date.now();
    await assert.rejects(recordSimulator(filmSettings(config, { film: true }), { udid: "FAKE-UDID", startTimeout: 800 }), /did not start within 0.8 s/);
    assert.ok(Date.now() - t0 < 9000);
    assert.equal((await calls()).filter((c) => c.what === "SIGINT").length, 1, "asked to stop before it is killed");
    const [pid] = await pids(calls);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(alive(pid), false, "the silent recorder was ended");
  }, { FAKE_XCRUN_RECORD: "silent" });
  await withFakeSimulator(async ({ calls }) => {
    const rec = await recordSimulator(filmSettings(config, { film: true }), { udid: "FAKE-UDID", stopTimeout: 600 });
    assert.equal(rec.running, true);
    rec.begin(Date.now());
    await assert.rejects(rec.finish({ out: path.join(os.tmpdir(), `journey-stubborn-${process.pid}`), hold: 0, run: { steps: [] } }), /not finished properly/);
    assert.equal(rec.running, false, "a recorder that ignored SIGINT was killed");
    assert.equal((await calls()).filter((c) => c.what === "SIGINT").length, 1, "it was asked once, then ended");
    const [pid] = await pids(calls);
    assert.equal(alive(pid), false);
  }, { FAKE_XCRUN_RECORD: "stubborn" });
});

test("a recording that stood still keeps its time: what changed 3 s in is 2 s into a film begun 1 s in, and a cut closes up", { timeout: 60000 }, async (t) => {
  const encoder = await findEncoder({}).catch(() => null);
  if (!encoder || encoder.container !== "mp4") return t.skip("no ffmpeg that can make H.264");
  // Like simctl's: a frame only when the screen changes. White from 0, black from 3 s, white again from 5 s.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-vfr-"));
  const raw = path.join(dir, "raw.mov");
  const run = (args) => new Promise((resolve, reject) => execFile(encoder.ffmpeg, args, { encoding: "buffer", maxBuffer: 1 << 28 }, (e, out, err) => (e ? reject(new Error(String(err))) : resolve(out))));
  try {
    await run(["-v", "error", "-y", "-f", "lavfi", "-i", "color=white:s=64x64:r=60:d=3", "-f", "lavfi", "-i", "color=black:s=64x64:r=60:d=2", "-f", "lavfi", "-i", "color=white:s=64x64:r=60:d=1", "-filter_complex", "[0][1][2]concat=n=3:v=1,mpdecimate=hi=1:lo=1:frac=1:max=0", "-fps_mode", "vfr", "-c:v", "libx264", "-pix_fmt", "yuv420p", raw]);
    const film = async (spans) => {
      const out = await run(["-v", "error", "-i", raw, "-filter_complex", filmFilter({ fps: 60, head: 1, spans, hold: 0 }) + ";[v]scale=1:1,format=gray[g]", "-map", "[g]", "-t", "5", "-f", "rawvideo", "-"]);
      const dark = [...out].map((v) => v < 128);
      return [dark.indexOf(true), dark.indexOf(false, dark.indexOf(true))].map((i) => Math.round((i * 1000) / 60));
    };
    const [black, white] = await film([]);
    assert.ok(Math.abs(black - 2000) <= 34, `black at ${black} ms of the film, not ${2000}`);
    assert.ok(Math.abs(white - 4000) <= 34, `white again at ${white} ms`);
    // Half a second of picture-taking (1.0 to 1.5 s of the film) left out: both changes come half a second sooner.
    const [black2, white2] = await film([[1, 1.5]]);
    assert.ok(Math.abs(black2 - 1500) <= 34 && Math.abs(white2 - 3500) <= 34, `${black2}, ${white2}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("the tap is a real picture: a PNG of the right size, and one overlay a moment for each tap", () => {
  const [first] = tapImages(2);
  assert.equal(first.subarray(1, 4).toString(), "PNG");
  assert.equal(first.readUInt32BE(16), 104);
  const { graph, out } = tapFilter([{ at: 1000, x: 0.5, y: 0.25 }]);
  assert.equal((graph.match(/overlay=/g) ?? []).length, 4);
  assert.match(graph, /between\(t,1\.000,1\.110\)/);
  assert.equal(out, "t3");
  assert.equal(selectExpr([]), "");
  assert.equal(selectExpr([[1, 2.5]]), "select='not(between(t,1.000,2.500))',");
  assert.ok(differs(Buffer.alloc(4000, 1), Buffer.alloc(4000, 1)) === 0 && differs(Buffer.alloc(8), Buffer.alloc(4)) === 1);
});

// One real run on the simulator, when asked for: JOURNEY_IOS_REAL=<project folder> JOURNEY_IOS_REAL_JOURNEY=<journey id>
// (and JOURNEY_IOS_REAL_SCHEME=dark to film it dark). Needs Xcode, a booted simulator and the project's iOS agent, so it
// is skipped everywhere else. It goes through the command line exactly as a person would.
const REAL = process.env.JOURNEY_IOS_REAL;
test("a real simulator films a journey: one H.264 file at 60 fps, markers on its steps, nothing left running", { skip: REAL ? false : "set JOURNEY_IOS_REAL to a project folder to film a journey on the real simulator", timeout: 1800000 }, async () => {
  const id = process.env.JOURNEY_IOS_REAL_JOURNEY;
  const scheme = process.env.JOURNEY_IOS_REAL_SCHEME;
  const { createRuns } = await import("../src/runs.mjs");
  const bin = fileURLToPath(new URL("../bin/journey-studio.mjs", import.meta.url));
  const before = (await new Promise((r) => execFile("xcrun", ["simctl", "ui", "booted", "appearance"], (_e, o) => r(String(o).trim()))));
  const out = await new Promise((resolve) => execFile(process.execPath, [bin, "run", id, "--platform", "ios", "--fresh", "--film", ...(scheme ? ["--color-scheme", scheme] : [])], { cwd: REAL, env: { ...process.env, NO_COLOR: "1" }, maxBuffer: 64 * 1024 * 1024 }, (_e, stdout, stderr) => resolve(String(stdout) + String(stderr))));
  const real = await loadConfig(REAL);
  const runs = createRuns(real);
  const [latest] = await runs.list({ journey: id });
  const run = await runs.get(latest.id);
  assert.ok(run.film, `${out}\n${JSON.stringify(run.filmError)}`);
  const file = runs.filmPath(run.id, run.film.file);
  const markers = JSON.parse(await fs.readFile(runs.filmPath(run.id, run.film.markers), "utf8"));
  const encoder = await findEncoder({});
  const info = await new Promise((resolve) => execFile(path.join(path.dirname(encoder.ffmpeg), "ffprobe"), ["-v", "error", "-show_entries", "stream=codec_name,r_frame_rate,width,height:format=duration", "-of", "json", file], (_e, o) => resolve(JSON.parse(o || "null"))));
  assert.equal(info.streams[0].codec_name, "h264");
  assert.equal(info.streams[0].r_frame_rate, "60/1");
  assert.ok(Math.abs(Number(info.format.duration) * 1000 - markers.durationMs) < 60);
  const reached = run.steps.filter((s) => s.status === "passed" || s.status === "failed");
  assert.deepEqual(markers.steps.map((m) => m.id), reached.map((s) => s.id), "a marker for each step that ran");
  const left = await new Promise((r) => execFile("pgrep", ["-f", "simctl io .* recordVideo"], (_e, o) => r(String(o).trim())));
  assert.equal(left, "", "no recorder is left running");
  assert.equal(await new Promise((r) => execFile("xcrun", ["simctl", "ui", "booted", "appearance"], (_e, o) => r(String(o).trim()))), before, "the simulator's appearance is as it was");
});
