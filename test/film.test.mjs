// The film: an optional continuous recording of a run. Its timing, its markers, how it is asked for, what happens
// without an encoder, and above all that a run which does not ask for a film is exactly what it was before.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "../src/cli.mjs";
import { loadConfig, loadPlaywright } from "../src/config.mjs";
import { chooseEncoder, encoderArgs, filmArgs, jpegSize, FILM_DEFAULTS, FilmError, filmSettings, findEncoder, markersOf, slots, smoothness, timecode, Timeline } from "../src/film.mjs";
import { fingerprintOf } from "../src/revision.mjs";
import { launchBrowser, newContext, runJourney } from "../src/runner.mjs";
import { createRuns } from "../src/runs.mjs";
import { createStore } from "../src/journeys.mjs";
import { demoApp, project } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/journey-studio.mjs", import.meta.url));
const exec = (file, args, opts = {}) => new Promise((resolve) => execFile(file, args, { maxBuffer: 256 * 1024 * 1024, encoding: opts.encoding ?? "utf8", ...opts }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout, err: stderr })));

// ---- timing ----------------------------------------------------------------------------------------

test("each slot of the film shows the last frame painted by its time, so motion keeps its real duration", () => {
  // A frame at 0, a 220 ms move painted every 16.7 ms from 1000 ms, then nothing until the end at 2000 ms.
  const times = [0];
  for (let t = 1000; t <= 1220; t += 1000 / 60) times.push(t);
  const plan = slots(times, { fps: 60, endMs: 2000 });
  assert.equal(plan.length, 120, "two seconds at 60 frames a second");
  assert.ok(plan.slice(0, 60).every((i) => i === 0), "the first frame is held until the next is painted");
  const moving = plan.filter((i) => i > 0 && i < times.length - 1);
  assert.equal(new Set(moving).size, moving.length, "while it moves, no frame is shown twice");
  const first = plan.findIndex((i) => i > 0), last = plan.indexOf(times.length - 1);
  assert.ok(Math.abs((last - first) * (1000 / 60) - 220) <= 1000 / 60 + 0.5, `the move takes ${((last - first) * 1000) / 60} ms in the film`);
  assert.ok(plan.slice(last).every((i) => i === times.length - 1), "and its end is held to the film's end");
});

test("slots: a frame painted on a slot's tick belongs to it, and a slow capture is spread over its real time", () => {
  assert.deepEqual(slots([0, 1000 / 30, 2000 / 30], { fps: 60, endMs: 100 }), [0, 0, 1, 1, 2, 2]);
  assert.deepEqual(slots([0, 50, 260], { fps: 10, endMs: 300 }), [0, 1, 1]);
  assert.deepEqual(slots([0], { fps: 60, endMs: 0 }), [0], "never an empty film");
});

test("smoothness counts frames while something moves, and the slots that went without one", () => {
  const steady = Array.from({ length: 61 }, (_, i) => (i * 1000) / 60);
  assert.equal(smoothness(steady).movingFps, 60);
  assert.equal(smoothness(steady).missed, 0);
  const choppy = [0, 16.7, 50, 66.7, 2000, 2016.7];
  const s = smoothness(choppy);
  assert.equal(s.missed, 1, "one 33 ms gap is one missed slot; the long stillness is not counted");
  assert.equal(s.worstMs, 33);
  assert.deepEqual(smoothness([0]), { movingFps: null, missed: 0, worstMs: 0 });
});

test("the timeline leaves out the time spent taking pictures", () => {
  const t = new Timeline(1000);
  assert.equal(t.film(999), null, "before the film began");
  assert.equal(t.film(1500), 500);
  t.pause(2000);
  assert.equal(t.film(2100), null, "a frame painted while paused is not in the film");
  assert.equal(t.now(2600), 1000, "the film's clock stands still while paused");
  t.resume(2800);
  assert.equal(t.film(2100), null);
  assert.equal(t.film(2900), 1100, "after the pause, the 800 ms of it are left out");
  t.pause(3000);
  t.resume(3100);
  assert.equal(t.film(3200), 1300);
  assert.equal(t.cut, 900);
  t.resume(9999);
  assert.equal(t.cut, 900, "resuming what is not paused changes nothing");
});

test("markers say where each step that ran is in the film, with its result", () => {
  const run = { journey: "list/add", id: "abc123", viewport: "phone", start: { url: "http://x/" }, steps: [{ id: "a", title: "Type", status: "passed" }, { id: "b", title: "Click", status: "failed", error: "Covered." }, { id: "c", title: "Never", status: "skipped" }] };
  const marks = new Map([[0, { start: 400.4, end: 1200 }], [1, { start: 1200, end: null }]]);
  const m = markersOf({ run, film: { fps: 60, width: 780, height: 1688, durationMs: 3000 }, marks });
  assert.deepEqual(m.steps, [
    { index: 0, id: "a", title: "Type", status: "passed", startMs: 400, endMs: 1200 },
    { index: 1, id: "b", title: "Click", status: "failed", startMs: 1200, endMs: 3000, error: "Covered." },
  ]);
  assert.equal(m.durationMs, 3000);
  assert.equal(m.colorScheme, undefined);
  assert.equal(timecode(7400), "00:07.4");
  assert.equal(timecode(83250), "01:23.3");
});

// ---- asking for it ------------------------------------------------------------------------------

test("a film is off unless asked for, from the command line or the config", () => {
  const config = { capture: undefined };
  assert.equal(filmSettings(config, {}), null);
  assert.equal(filmSettings({ capture: { film: { enabled: false, fps: 30 } } }, {}), null);
  assert.deepEqual(filmSettings(config, { film: true }), { ...FILM_DEFAULTS });
  const own = filmSettings({ capture: { film: { enabled: true, fps: 30, scale: 2, hold: 0, unknown: 1 } } }, {});
  assert.equal(own.fps, 30);
  assert.equal(own.scale, 2);
  assert.equal(own.hold, 0);
  assert.equal(own.unknown, undefined);
  assert.equal(filmSettings({ capture: { film: true } }, {}).fps, 60, "capture.film: true is enough");
  assert.equal(filmSettings({ capture: { film: { enabled: true } } }, { film: false }), null, "--no-film wins over the config");
  const flags = filmSettings(config, { film: true, "film-fps": "24", "film-scale": "1.5", pointer: false, motion: "reduced" });
  assert.deepEqual([flags.fps, flags.scale, flags.pointer, flags.motion], [24, 1.5, false, "reduced"]);
  assert.throws(() => filmSettings(config, { film: true, "film-fps": "120" }), (e) => e instanceof FilmError && /from 1 to 60/.test(e.message));
  assert.throws(() => filmSettings(config, { film: true, motion: "fast" }), /"full" or "reduced"/);
});

test("a filmed browser draws at the film's density, with the graphics card on macOS unless told otherwise", () => {
  assert.deepEqual(filmArgs(3, "auto", "linux"), ["--force-device-scale-factor=3"]);
  assert.ok(filmArgs(3, "auto", "darwin").includes("--use-angle=metal"));
  assert.deepEqual(filmArgs(2, false, "darwin"), ["--force-device-scale-factor=2"]);
  assert.ok(filmArgs(2, true, "linux").includes("--enable-gpu"));
  assert.equal(filmSettings({}, { film: true, gpu: false }).gpu, false);
  assert.throws(() => filmSettings({ capture: { film: { enabled: true, gpu: "yes" } } }, {}), /true, false or "auto"/);
});

test("the command line reads --film and --fresh as switches, so a journey named after them is still the filter", () => {
  assert.deepEqual(parse(["run", "--film", "home/talk"]), { flags: { film: true }, rest: ["run", "home/talk"] });
  assert.deepEqual(parse(["run", "--fresh", "home/talk"]), { flags: { fresh: true }, rest: ["run", "home/talk"] });
  assert.deepEqual(parse(["run", "x", "--viewport", "phone,promax", "--color-scheme=light,dark", "--film-fps", "30", "--no-pointer"]).flags, { viewport: "phone,promax", "color-scheme": "light,dark", "film-fps": "30", pointer: false });
});

// ---- the encoder --------------------------------------------------------------------------------

const ENCODERS = (...names) => `Encoders:\n V..... = Video\n ------\n${names.map((n) => ` V....D ${n.padEnd(20)} ${n}`).join("\n")}\n`;
test("H.264 is chosen when there is one, WebM otherwise, and nothing without a JPEG decoder", () => {
  const dec = " VFS..D mjpeg   Motion JPEG\n";
  assert.deepEqual(chooseEncoder(ENCODERS("libvpx", "libx264", "h264_videotoolbox"), dec), { codec: "libx264", container: "mp4" });
  assert.deepEqual(chooseEncoder(ENCODERS("h264_videotoolbox", "libvpx"), dec), { codec: "h264_videotoolbox", container: "mp4" });
  assert.deepEqual(chooseEncoder(ENCODERS("png", "libvpx"), dec), { codec: "libvpx", container: "webm" }, "Playwright's own ffmpeg");
  assert.equal(chooseEncoder(ENCODERS("png"), dec), null);
  assert.equal(chooseEncoder(ENCODERS("libx264"), " V..... png"), null);
  assert.deepEqual(chooseEncoder(ENCODERS("libx264", "libvpx"), dec, "libvpx"), { codec: "libvpx", container: "webm" }, "an encoder asked for by name");
  const args = encoderArgs({ codec: "libx264", container: "mp4" }, { fps: 60, crf: 18, out: "f.mp4" });
  assert.ok(args.includes("+faststart") && args.join(" ").includes("out_color_matrix=bt709") && args.join(" ").includes("colorprim=bt709"), "colour is converted and tagged BT.709; the file starts playing before it has all arrived");
  assert.equal(args.at(-1), "f.mp4");
  assert.ok(!encoderArgs({ codec: "libvpx", container: "webm" }, { fps: 60, crf: 18, out: "f.webm" }).includes("-colorspace"), "nothing Playwright's ffmpeg does not know");
});

test("a frame's size is read from its JPEG header, so a frame that came small is noticed", async (t) => {
  const enc = await findEncoder({}).catch(() => null);
  if (!enc) return t.skip("no ffmpeg");
  const jpg = (await exec(enc.ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=red:s=31x17", "-frames:v", "1", "-f", "mjpeg", "-"], { encoding: "buffer" })).out;
  assert.deepEqual(jpegSize(jpg), { width: 31, height: 17 });
  assert.equal(jpegSize(Buffer.from("not a jpeg")), null);
  assert.ok(encoderArgs({ codec: "libx264", container: "mp4" }, { fps: 60, crf: 18, out: "f.mp4", width: 781, height: 1688 }).join(" ").includes("scale=780:1688:"), "every frame is made the film's own (even) size");
});

test("with no encoder anywhere, the film says what to install, and nothing is half made", async () => {
  await assert.rejects(findEncoder({}, { candidates: ["/nowhere/ffmpeg", "/also/not/here"] }), (e) => e instanceof FilmError && e.expected && /needs ffmpeg/.test(e.message) && /brew install ffmpeg/.test(e.hint) && /apt-get install ffmpeg/.test(e.hint) && /JOURNEY_FFMPEG/.test(e.hint));
  await assert.rejects(findEncoder({ encoder: "libnothing" }, { candidates: ["/nowhere/ffmpeg"] }), /libnothing/);
  // The same from the command line, before any journey runs: exit 1 and the hint, with no ffmpeg on the PATH.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-film-none-"));
  await fs.mkdir(path.join(dir, "journeys"));
  await fs.writeFile(path.join(dir, "journeys/a.journey.json"), JSON.stringify({ name: "A", start: "/", steps: [] }));
  await fs.writeFile(path.join(dir, "journey.config.mjs"), `export default { baseURL: "http://127.0.0.1:9", capture: { film: { enabled: true, ffmpeg: "/nowhere/ffmpeg" } } };`);
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), "journey-film-path-"));
  const r = await exec(process.execPath, [BIN, "run"], { cwd: dir, env: { ...process.env, NO_COLOR: "1", PATH: empty, PLAYWRIGHT_BROWSERS_PATH: empty, HOME: empty, JOURNEY_FFMPEG: "" } });
  const said = r.out + r.err;
  assert.equal(r.code, 1, said);
  assert.match(said, /\/nowhere\/ffmpeg\) is not there/);
  assert.match(said, /brew install ffmpeg/);
  assert.doesNotMatch(said, /Nothing is answering/, "said before anything else is tried");
  assert.doesNotMatch(said, /at .*film\.mjs/, "a sentence, not a stack");
  await fs.rm(dir, { recursive: true, force: true });
  await fs.rm(empty, { recursive: true, force: true });
});

// ---- nothing changes when off ---------------------------------------------------------------------

test("without the new options, a run's mark is the one it always had", () => {
  const j = { name: "x", start: "/", steps: [] };
  assert.equal(fingerprintOf("rev", j, "s", "phone"), fingerprintOf("rev", j, "s", "phone", undefined));
  assert.notEqual(fingerprintOf("rev", j, "s", "phone"), fingerprintOf("rev", j, "s", "phone", { colorScheme: "dark" }));
  assert.notEqual(fingerprintOf("rev", j, "s", "phone"), fingerprintOf("rev", j, "s", "phone", { film: {} }));
  assert.equal(fingerprintOf(null, j, "s", "phone", { film: {} }), null);
});

let stopDemo, p, pw, browser;
const DEMO_PORT = 4433;
const browserOk = async () => {
  try {
    const b = await launchBrowser({ browser: {} }, loadPlaywright(fileURLToPath(new URL("..", import.meta.url))));
    await b.close();
    return true;
  } catch {
    return false;
  }
};
let canRun = false, encoder = null;
before(async () => {
  canRun = await browserOk();
  encoder = await findEncoder({}).catch(() => null);
  stopDemo = await demoApp(DEMO_PORT);
  p = await project(DEMO_PORT);
  pw = p.pw;
  if (canRun) browser = await launchBrowser(p.config, pw);
});
after(async () => {
  await browser?.close().catch(() => {});
  stopDemo?.();
  await p?.remove();
});

test("a run that does not ask for a film is recorded as it always was", async (t) => {
  if (!canRun) return t.skip("no browser to drive");
  const { journey } = await createStore(p.config).read("list/add-an-item");
  const runs = createRuns(p.config);
  const record = await runs.begin({ by: "test" });
  const run = await runJourney(p.config, pw, { id: "list/add-an-item", journey, browser, meta: record, saveFrame: (n, b) => runs.saveFrame(record.id, n, b) });
  assert.equal(run.status, "passed", JSON.stringify(run.error));
  for (const key of ["film", "filmError", "colorScheme", "motion"]) assert.equal(key in run, false, `no ${key} on a run that did not ask for it`);
  assert.deepEqual((await fs.readdir(path.join(runs.root, record.id))).filter((f) => f.startsWith("film")), []);
  // The browser it ran in is the one it was given, with the config's colours and motion.
  const { context } = await newContext(browser, p.config, "desktop");
  const page = await context.newPage();
  assert.deepEqual(await page.evaluate(() => [matchMedia("(prefers-color-scheme: dark)").matches, matchMedia("(prefers-reduced-motion: reduce)").matches]), [false, true]);
  await context.close();
});

test("a colour scheme asked for is the one the page sees, and is said on the run", async (t) => {
  if (!canRun) return t.skip("no browser to drive");
  const { context } = await newContext(browser, p.config, "desktop", { colorScheme: "dark", motion: "full" });
  const page = await context.newPage();
  assert.deepEqual(await page.evaluate(() => [matchMedia("(prefers-color-scheme: dark)").matches, matchMedia("(prefers-reduced-motion: reduce)").matches]), [true, false]);
  await context.close();
});

// ---- a real film --------------------------------------------------------------------------------

const probe = async (file) => JSON.parse((await exec(path.join(path.dirname(encoder.ffmpeg), "ffprobe"), ["-v", "error", "-show_entries", "stream=codec_name,width,height,r_frame_rate,nb_frames,pix_fmt,color_space:format=duration", "-of", "json", file])).out || "null");

test("a filmed demo journey: one file of the right length and rate, with markers on its steps", { timeout: 180000 }, async (t) => {
  if (!canRun) return t.skip("no browser to drive");
  if (!encoder) return t.skip("no ffmpeg that can encode");
  const r = await exec(process.execPath, [BIN, "run", "list/add-an-item", "--film", "--viewport", "phone"], { cwd: p.dir, env: { ...process.env, NO_COLOR: "1" } });
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /film \d+\.\d+s, [\d.]+ MB/);
  const runs = createRuns(p.config);
  const [summary] = await runs.list({ journey: "list/add-an-item" });
  assert.equal(summary.film, true);
  const run = await runs.get(summary.id);
  assert.equal(run.status, "passed");
  const file = runs.filmPath(run.id, run.film.file);
  assert.ok(file, "the film is in the run's folder");
  const size = (await fs.stat(file)).size;
  assert.ok(size > 30_000, `a film of a few seconds is more than a few bytes (${size})`);
  const markers = JSON.parse(await fs.readFile(runs.filmPath(run.id, run.film.markers), "utf8"));
  // The pictures are still taken as always, one per step.
  for (const s of run.steps) assert.ok(runs.framePath(run.id, s.frame), `step ${s.title} has its picture`);
  assert.equal(markers.steps.length, run.steps.length, "a marker per step");
  markers.steps.forEach((m, i) => {
    assert.equal(m.id, run.steps[i].id);
    assert.equal(m.status, "passed");
    assert.ok(m.startMs >= 0 && m.endMs >= m.startMs && m.endMs <= markers.durationMs, JSON.stringify(m));
    if (i) assert.ok(m.startMs >= markers.steps[i - 1].endMs - 1, "steps follow one another");
  });
  assert.equal(markers.width, 780, "the phone's real pixels: 390 × 2");
  if (run.film.shortFrames) t.diagnostic(`${run.film.shortFrames} of ${run.film.frames} frames came small (${JSON.stringify(run.film.smallestFrame)}) and were scaled to the film's size`);
  if (encoder.container === "mp4") {
    const info = await probe(file).catch(() => null);
    if (info) {
      const v = info.streams[0];
      assert.equal(v.codec_name, "h264");
      assert.equal(v.r_frame_rate, "60/1");
      assert.equal(v.pix_fmt, "yuv420p");
      assert.deepEqual([v.width, v.height], [780, 1688]);
      const seconds = Number(info.format.duration);
      assert.ok(Math.abs(seconds * 1000 - markers.durationMs) < 60, `the file is as long as the markers say (${seconds} s, ${markers.durationMs} ms)`);
      assert.ok(Math.abs(Number(v.nb_frames) - seconds * 60) <= 2, "every slot is a frame");
    }
  }
});

test("a 220 ms transition takes 220 ms in the film", { timeout: 180000 }, async (t) => {
  if (!canRun) return t.skip("no browser to drive");
  if (!encoder) return t.skip("no ffmpeg that can encode");
  // A page with one button: pressing it slides a block across in 220 ms, linearly.
  const page = `<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;background:#fff}#b{position:absolute;left:0;top:200px;width:40px;height:40px;background:#000;transition:transform 220ms linear}body.go #b{transform:translateX(300px)}button{position:absolute;left:10px;top:20px;font:16px sans-serif}</style><button onclick="document.body.classList.add('go');setTimeout(()=>document.title='moved',300)">Go</button><div id=b></div><p style="position:absolute;top:300px" id=t></p><script>document.getElementById('b').addEventListener('transitionend',()=>document.getElementById('t').textContent='Arrived')</script>`;
  const server = createServer((_q, res) => (res.setHeader("content-type", "text/html"), res.end(page))).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-film-timing-"));
  try {
    await fs.mkdir(path.join(dir, "journeys"));
    await fs.writeFile(path.join(dir, "journeys/go.journey.json"), JSON.stringify({ name: "Go", start: "/", steps: [{ action: "click", target: { role: "button", name: "Go" }, expect: [{ type: "text", text: "Arrived" }] }] }));
    await fs.writeFile(path.join(dir, "journey.config.mjs"), `export default { baseURL: "http://127.0.0.1:${server.address().port}", viewports: { small: { label: "Small", width: 400, height: 320, deviceScaleFactor: 1 } } };`);
    const config = await loadConfig(dir);
    const runs = createRuns(config);
    const record = await runs.begin({ by: "test" });
    const film = filmSettings(config, { film: true, pointer: false });
    const run = await runJourney(config, pw, { id: "go", journey: (await createStore(config).read("go")).journey, meta: record, film, filmOut: runs.filmOut(record.id), saveFrame: (n, b) => runs.saveFrame(record.id, n, b) });
    assert.equal(run.status, "passed", JSON.stringify(run.error ?? run.filmError));
    assert.ok(run.film, JSON.stringify(run.filmError));
    // Every frame of the film, as one grey row through the block: where its left edge is in each.
    const raw = await exec(encoder.ffmpeg, ["-v", "error", "-i", runs.filmPath(record.id, run.film.file), "-vf", "format=gray,crop=400:2:0:220", "-f", "rawvideo", "-"], { encoding: "buffer" });
    const rows = [];
    for (let i = 0; i + 800 <= raw.out.length; i += 800) rows.push(raw.out.subarray(i, i + 400));
    const edge = rows.map((row) => row.findIndex((v) => v < 80));
    const startAt = edge.findIndex((x) => x > 2);
    const endAt = edge.findIndex((x) => x >= 298);
    assert.ok(startAt > 0 && endAt > startAt, `the block moves in the film (${edge.join(",")}) ${raw.err}`);
    const ms = ((endAt - startAt + 1) * 1000) / 60;
    t.diagnostic(`the 220 ms move took ${ms.toFixed(0)} ms in the film, over ${new Set(edge.slice(startAt, endAt)).size} positions`);
    assert.ok(Math.abs(ms - 220) <= 50, `the move takes ${ms.toFixed(0)} ms in the film`);
    // And it moves in many small steps, not one jump.
    const between = new Set(edge.slice(startAt, endAt));
    assert.ok(between.size >= 8, `${between.size} positions on the way`);
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
