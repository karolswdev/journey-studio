// The film of an iPhone journey: the simulator's own screen recording, made into the same film a browser run gets.
//
// `simctl io <device> recordVideo` records the simulator's display as it refreshes (a frame when something changes, at
// up to the display's rate), into a QuickTime file it finalises only when it is sent SIGINT. Around it:
//   - It is started once the app has launched and its "Recording started" line (written once the first frame has been
//     processed) is the recording's zero. The film itself begins when the journey's start screen is asked for, like a
//     browser film; what came before is cut off.
//   - The runner pauses the film around its pictures, as in a browser; those spans are cut out when the film is made.
//   - It is always stopped: at the end of the run, when the run fails or is cancelled, when the driver closes, and when
//     the process exits. A recorder that does not stop on SIGINT within a few seconds is killed.
//   - The simulator draws no touches, so each tap is drawn onto the film where the driver tapped, from the box the
//     agent reports, as a dot with a ripple. Nothing is drawn in the app.
//   - The recording is re-encoded at a constant 60 frames a second with the same encoder settings as a browser film,
//     so it plays in Safari, Chrome and the Studio.
import { execFile, spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { FilmError, findEncoder, markersOf, outputArgs, smoothness, Timeline } from "./film.mjs";

export const xcrun = () => process.env.JOURNEY_XCRUN || "xcrun";
const run = (args, { timeout = 15000 } = {}) =>
  new Promise((resolve, reject) => execFile(xcrun(), args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stderr: String(stderr) })) : resolve(String(stdout)))));

/** The booted simulator the journeys run on: the one named IOS_JOURNEY_DEVICE when several are booted, else the first iPhone. */
export async function bootedDevice() {
  let list;
  try {
    list = JSON.parse(await run(["simctl", "list", "devices", "booted", "-j"]));
  } catch (error) {
    throw new FilmError("The simulator could not be asked which device is running.", String(error.stderr || error.message).split("\n")[0]);
  }
  const all = Object.values(list.devices ?? {}).flat().filter((d) => d.state === "Booted");
  const want = process.env.IOS_JOURNEY_DEVICE;
  const device = (want && all.find((d) => d.name === want || d.udid === want)) ?? all.find((d) => /iPhone/.test(d.name)) ?? all[0];
  if (!device) throw new FilmError("No simulator is running to film.", "The iOS agent boots one; start it with the journey, or boot one in Simulator.");
  return { udid: device.udid, name: device.name };
}

/** The simulator's appearance ("light" or "dark"), read and set through simctl. */
export const appearance = {
  get: async (udid) => (await run(["simctl", "ui", udid, "appearance"])).trim(),
  set: (udid, value) => run(["simctl", "ui", udid, "appearance", value]),
};

// ---- the touch indicator, drawn onto the film --------------------------------------------------------

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
/** A square RGBA PNG drawn by `pixel(x, y) => [r, g, b, a]`. Enough PNG to draw a dot without a dependency. */
export function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) raw.set(pixel(x + 0.5, y + 0.5), y * (size * 4 + 1) + 1 + x * 4);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** The frames of a tap: a dot where the finger is, and a ring that grows from it and fades. Sizes are in film pixels. */
export function tapImages(scale = 3) {
  const size = Math.round(52 * scale);
  const c = size / 2;
  const smooth = (d, edge) => Math.max(0, Math.min(1, edge - d + 0.5));
  const frame = (ring, ringAlpha) =>
    png(size, (x, y) => {
      const d = Math.hypot(x - c, y - c);
      const dot = 11 * scale, edge = 13 * scale;
      // The dot: white with a dark rim, like the browser film's.
      if (d <= edge) {
        const inside = smooth(d, dot);
        const a = smooth(d, edge);
        return [Math.round(255 * inside + 17 * (1 - inside)), Math.round(255 * inside + 24 * (1 - inside)), Math.round(255 * inside + 39 * (1 - inside)), Math.round(a * (inside ? 215 : 200))];
      }
      const r = ring * scale, w = 2.5 * scale;
      const on = Math.max(0, 1 - Math.abs(d - r) / w);
      return [59, 130, 246, Math.round(on * ringAlpha * 255)];
    });
  // Four moments of the ripple, 110 ms each.
  return [frame(13, 0.9), frame(17, 0.7), frame(21, 0.45), frame(25, 0.2)];
}

/** The filter that draws each tap on the film. `taps` are film times (ms) and fractions of the screen. */
export function tapFilter(taps, first = 1, label = "v") {
  if (!taps.length) return { graph: "", out: label };
  const parts = [];
  let last = label;
  let n = 0;
  for (const t of taps) {
    for (let k = 0; k < 4; k++) {
      const a = (t.at + k * 110) / 1000, b = (t.at + (k === 3 ? 520 : (k + 1) * 110)) / 1000;
      const next = `t${n++}`;
      parts.push(`[${last}][${first + k}:v]overlay=x=main_w*${t.x.toFixed(4)}-overlay_w/2:y=main_h*${t.y.toFixed(4)}-overlay_h/2:enable='between(t,${a.toFixed(3)},${b.toFixed(3)})'[${next}]`);
      last = next;
    }
  }
  return { graph: parts.join(";"), out: last };
}

/**
 * The filter that makes the film from the simulator's recording, whose zero is "Recording started" and which has a
 * frame only when the screen changed. Constant rate from that zero first, so a screen that stood still keeps its time;
 * then cut to `head` (seconds) where the film begins (never by seeking the input: the film would then start at the
 * next change and pull everything after it early); then the paused `spans` cut out and the gaps closed.
 */
export const filmFilter = ({ fps, head, spans, hold }) =>
  `[0:v]fps=fps=${fps}:start_time=0,trim=start=${head.toFixed(3)},setpts=PTS-STARTPTS,${selectExpr(spans)}setpts=N/${fps}/TB,tpad=stop_mode=clone:stop_duration=${Math.ceil(hold / 1000) + 5},scale=trunc(iw/2)*2:trunc(ih/2)*2:out_range=tv:out_color_matrix=bt709:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p[v]`;

/** Which spans of the recording (seconds from the film's start, before cutting) are left out. */
export const selectExpr = (spans) => (spans.length ? `select='not(${spans.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join("+")})',` : "");

// ---- recording -------------------------------------------------------------------------------------

/**
 * How long before the agent's answer the finger is drawn landing. The agent answers once XCUITest has tapped and the
 * app has gone idle; measured on the iPhone 17 Pro Max simulator, a segmented control began to move about 150 ms
 * before the agent's answer (less 60 ms) reached the film, so the dot is drawn 220 ms before the answer.
 */
export const TAP_LEAD_MS = 220;

const live = new Set();
let hooked = false;
const hookExit = () => {
  if (hooked) return;
  hooked = true;
  // A recorder never outlives the Studio: on the way out each is asked to stop, which also finalises its file.
  process.on("exit", () => {
    for (const child of live)
      try {
        child.kill("SIGINT");
      } catch {}
  });
};

/** Whether an ffmpeg has what making an iPhone film needs (the browser film needs none of these). */
async function filters(ffmpeg) {
  const out = await new Promise((resolve) => execFile(ffmpeg, ["-hide_banner", "-filters"], { timeout: 10000, maxBuffer: 8 * 1024 * 1024 }, (_e, stdout) => resolve(String(stdout ?? ""))));
  return ["fps", "trim", "select", "setpts", "overlay", "tpad", "scale"].filter((f) => !new RegExp(`^\\s*[.\\w|]{2,4}\\s+${f}\\s`, "m").test(out));
}

/**
 * Starts recording the simulator. Resolves once the first frame has been recorded.
 * @returns a recorder with the same shape as a browser film's (begin, stepStart, stepEnd, pause, resume, approach,
 *          finish, discard) plus `tap(box)` for where a tap landed.
 */
export async function recordSimulator(settings, { udid, scale = 3, log = () => {}, startTimeout = 20000, stopTimeout = 15000 }) {
  const encoder = await findEncoder(settings);
  if (encoder.container !== "mp4") throw new FilmError(`An iPhone film needs an ffmpeg that can make H.264; the one found (${encoder.ffmpeg}) cannot.`, "brew install ffmpeg");
  const missing = await filters(encoder.ffmpeg);
  if (missing.length) throw new FilmError(`The ffmpeg found (${encoder.ffmpeg}) lacks what an iPhone film needs: ${missing.join(", ")}.`, "brew install ffmpeg");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-sim-film-"));
  const raw = path.join(dir, "screen.mov");
  const child = spawn(xcrun(), ["simctl", "io", udid, "recordVideo", "--codec=h264", "--force", raw], { stdio: ["ignore", "ignore", "pipe"] });
  live.add(child);
  hookExit();
  let said = "";
  let exited = null;
  const done = new Promise((resolve) => child.on("exit", (code, signal) => ((exited = { code, signal }), live.delete(child), resolve(exited))));
  child.on("error", () => {});
  const started = new Promise((resolve) => {
    child.stderr.on("data", (d) => {
      said = (said + d).slice(-4000);
      if (/Recording started/i.test(said)) resolve(Date.now());
    });
  });
  const origin = await Promise.race([started, done.then(() => null), new Promise((r) => setTimeout(() => r(undefined), startTimeout))]);
  if (!origin) {
    // Asked to stop first: a recorder ended with SIGKILL can leave the simulator believing a recording is still in
    // progress ("Resource busy"), which only rebooting the simulator clears.
    if (!exited) {
      child.kill("SIGINT");
      if (!(await Promise.race([done, new Promise((r) => setTimeout(() => r(null), 5000))]))) child.kill("SIGKILL");
    }
    await fs.rm(dir, { recursive: true, force: true });
    const busy = /already in progress/i.test(said);
    throw new FilmError(origin === null ? `The simulator's recorder stopped before it started: ${said.trim().split("\n").at(-1) || "no reason given"}.` : `The simulator's recorder did not start within ${startTimeout / 1000} s.`, busy ? `Something else is recording this simulator, or a recorder was killed before it could finish. If nothing is (pgrep -fl recordVideo), reboot the simulator: xcrun simctl shutdown ${udid} && xcrun simctl boot ${udid}` : `xcrun simctl io ${udid} recordVideo`);
  }
  log("Filming the simulator");
  let timeline = null;
  let beganAt = null;
  const taps = [];
  const marks = new Map();
  let stopped = false;

  const stop = async () => {
    if (stopped) return exited;
    stopped = true;
    if (!exited) child.kill("SIGINT");
    // simctl finishes the frames in flight and writes the file; a recorder that hangs is ended.
    const ended = await Promise.race([done, new Promise((r) => setTimeout(() => r(null), stopTimeout))]);
    if (!ended) {
      // The last resort (see above): the simulator may then need a reboot before it records again.
      child.kill("SIGKILL");
      await done;
      return null;
    }
    return ended;
  };

  return {
    platform: "ios",
    get started() {
      return !!timeline;
    },
    begin(since) {
      // The film starts where the start screen was asked for (never before the first recorded frame).
      beganAt = Math.max(origin, since ?? Date.now());
      timeline = new Timeline(beganAt);
    },
    now: () => (timeline ? timeline.now(Date.now()) : 0),
    async pause() {
      if (timeline && !timeline.paused) timeline.pause(Date.now());
    },
    async resume() {
      if (timeline?.paused) timeline.resume(Date.now());
    },
    stepStart(index) {
      marks.set(index, { start: timeline ? timeline.now(Date.now()) : 0, end: null });
    },
    stepEnd(index) {
      const m = marks.get(index);
      if (m) m.end = timeline ? timeline.now(Date.now()) : m.start;
    },
    async approach() {},
    /** A tap landed on this box (fractions of the screen), just now. */
    tap(box) {
      if (!timeline || !box || timeline.paused || !settings.pointer) return;
      taps.push({ at: Math.max(0, timeline.now(Date.now()) - TAP_LEAD_MS), x: Math.min(1, Math.max(0, box.x + box.w / 2)), y: Math.min(1, Math.max(0, box.y + box.h / 2)) });
    },
    async finish({ out, hold = settings.hold, run }) {
      try {
        if (timeline?.paused) timeline.resume(Date.now());
        if (timeline && hold) await new Promise((r) => setTimeout(r, hold));
        const endMs = timeline ? timeline.now(Date.now()) : 0;
        const ended = await stop();
        if (!ended || !existsSync(raw) || statSync(raw).size < 1000) throw new FilmError("The simulator's recording was not finished properly, so there is no film.", said.trim().split("\n").at(-1));
        if (!timeline) return null;
        const head = (beganAt - origin) / 1000;
        const spans = timeline.spans.map(([a, b]) => [(a - beganAt) / 1000, (b - beganAt) / 1000]);
        const file = `${out}.mp4`;
        const images = settings.pointer && taps.length ? tapImages(scale) : [];
        await Promise.all(images.map((b, i) => fs.writeFile(path.join(dir, `tap${i}.png`), b)));
        const { graph, out: label } = tapFilter(images.length ? taps : [], 1, "v");
        const fps = settings.fps;
        const base = filmFilter({ fps, head, spans, hold: settings.hold });
        const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", raw, ...images.flatMap((_, i) => ["-loop", "1", "-i", path.join(dir, `tap${i}.png`)]), "-filter_complex", [base, graph].filter(Boolean).join(";"), "-map", `[${label}]`, "-t", (endMs / 1000).toFixed(3), "-an", ...outputArgs(encoder, { fps, crf: settings.crf, out: file })];
        const e0 = Date.now();
        await new Promise((resolve, reject) => execFile(encoder.ffmpeg, args, { timeout: 30 * 60000, maxBuffer: 16 * 1024 * 1024 }, (error, _o, stderr) => (error ? reject(new FilmError(`ffmpeg could not make the film: ${String(stderr).trim().split("\n").at(-1) || error.message}.`, `ffmpeg used: ${encoder.ffmpeg}.`)) : resolve())));
        const encodeMs = Date.now() - e0;
        const size = await probeSize(encoder.ffmpeg, file);
        // How smooth the simulator's own recording was while something moved (it writes a frame only on a change).
        const times = await frameTimes(encoder.ffmpeg, raw, head);
        const film = { file: path.basename(file), fps, width: size?.width ?? null, height: size?.height ?? null, durationMs: endMs, bytes: statSync(file).size, codec: encoder.codec, encodeMs, source: "simctl recordVideo", rawBytes: statSync(raw).size, left: timeline.spans.reduce((n, [a, b]) => n + (b - a), 0), taps: taps.length, startOffsetMs: Math.round(beganAt - origin), ...(times ? smoothness(times, fps) : {}) };
        await fs.writeFile(`${out}.json`, JSON.stringify(markersOf({ run, film, marks }), null, 1));
        return { ...film, markers: path.basename(`${out}.json`) };
      } finally {
        await stop();
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    },
    async discard() {
      await stop();
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    },
    /** For tests: whether the recorder process is still running. */
    get running() {
      return !exited;
    },
  };
}

/** When each frame of the raw recording was shown, in ms from `head` seconds on, or null without ffprobe. */
async function frameTimes(ffmpeg, file, head = 0) {
  const probe = path.join(path.dirname(ffmpeg), "ffprobe");
  if (!existsSync(probe)) return null;
  const said = await new Promise((resolve) => execFile(probe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file], { timeout: 30000, maxBuffer: 64 * 1024 * 1024 }, (_e, stdout) => resolve(String(stdout ?? ""))));
  const times = said.split("\n").map(Number).filter((t) => Number.isFinite(t) && t >= head).map((t) => (t - head) * 1000).sort((a, b) => a - b);
  return times.length > 1 ? times : null;
}

/** The film's size in pixels, from ffprobe beside the ffmpeg used, or from ffmpeg itself. */
async function probeSize(ffmpeg, file) {
  const probe = path.join(path.dirname(ffmpeg), "ffprobe");
  const said = await new Promise((resolve) => execFile(existsSync(probe) ? probe : ffmpeg, existsSync(probe) ? ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file] : ["-hide_banner", "-i", file], { timeout: 10000 }, (_e, stdout, stderr) => resolve(String(stdout) + String(stderr))));
  const m = /(\d{2,5})[,x](\d{2,5})/.exec(said);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

/**
 * Waits for the simulator's screen to hold still, the way a person waits for an animation to end: pictures of the
 * screen are compared until two in a row show the same thing (a blinking caret aside), at most `limit` ms.
 */
export async function simulatorStill(udid, { limit = 3000, beat = 0 } = {}) {
  const t0 = Date.now();
  const file = path.join(os.tmpdir(), `journey-still-${process.pid}-${Math.random().toString(36).slice(2)}.png`);
  let last = null, same = 0;
  try {
    while (Date.now() - t0 < limit) {
      try {
        await run(["simctl", "io", udid, "screenshot", "--type=bmp", file], { timeout: 5000 });
      } catch {
        break;
      }
      const now = await fs.readFile(file).catch(() => null);
      if (!now) break;
      if (last && differs(last, now) < 0.0004) {
        if (++same >= 1) break;
      } else same = 0;
      last = now;
    }
  } finally {
    await fs.rm(file, { force: true }).catch(() => {});
  }
  if (beat) await new Promise((r) => setTimeout(r, beat));
  return Date.now() - t0;
}

/** The share of bytes that differ between two pictures of the same size (a caret is a few hundred of millions). */
export function differs(a, b) {
  if (a.length !== b.length) return 1;
  let n = 0;
  // Every 4th byte is enough to see anything bigger than a caret, at a quarter of the cost.
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) n++;
  return n / (a.length / 4);
}
