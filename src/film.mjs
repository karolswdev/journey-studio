// The film: one continuous, high-fidelity recording of a journey run, beside the pictures of its steps.
//
// Off unless asked for (`journey-studio run --film`, or `capture: { film: { enabled: true } }`). When it is off nothing
// in this file runs, and a run is exactly what it was before the film existed.
//
// How it is made:
//   - Chromium's screencast sends a frame every time the page paints, with the moment it was painted. The browser is
//     launched with `--force-device-scale-factor` so those frames have the viewport's real pixel density (without it
//     the screencast is at CSS pixels whatever the emulated density).
//   - Frames are written to a folder as they come, untouched. When the run ends they are fed to ffmpeg at a constant
//     rate: each slot of the film shows the last frame painted at or before its time, so a 220 ms transition takes
//     220 ms in the film (`slots`).
//   - While the runner takes the step's pictures, measures its marks or maps the page, the film is paused and that
//     time is left out of it (`Timeline`): the page is still then (the runner waited for it), so nothing is lost, and
//     nobody watches the runner work. The pictures themselves are taken exactly as without a film.
//   - In place of the fixed wait between steps, the runner waits for what is really happening (`filmSettle`): the
//     network quiet for a moment, animations at their natural end, fonts, the page holding still.
//   - A small dot shows where each click lands and what is typed (`POINTER`). It is drawn in the page, never takes
//     input, and is hidden while a step's picture is taken.
import { execFile, spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export class FilmError extends Error {
  constructor(message, hint) {
    super(message);
    this.hint = hint;
    this.expected = true;
  }
}

export const FILM_DEFAULTS = Object.freeze({
  /** Frames per second of the film. Frames are captured as fast as the page paints, up to 60. */
  fps: 60,
  /** Pixel density of the film. Default: the viewport's own (its deviceScaleFactor, else screenshots.scale, else 2). */
  scale: null,
  /** JPEG quality of each captured frame, 1 to 100. */
  quality: 90,
  /** x264 constant rate factor (lower is better and larger). 18 is visually lossless for interfaces. */
  crf: 18,
  /** Draw the pointer: where each click lands, what is typed. */
  pointer: true,
  /** How long the film goes on after the last step, so its result can be seen. */
  hold: 1200,
  /** A short moment after the page has settled, before the next step: what a person would take to see the result. */
  beat: 350,
  /** How long the network must be quiet before a step counts as finished, and the most that is waited for it. */
  quiet: 250,
  network: 1500,
  /** The most that is waited for running animations and transitions to end by themselves. */
  animations: 3000,
  /** "full" films the app with its motion on; "reduced" as a person who asked for reduced motion sees it. */
  motion: "full",
  /**
   * Draw the filmed page with the graphics card. Headless Chromium draws in software, which keeps up with 60 frames a
   * second at 2× but not at 3× (about 40 measured at 440×956@3). "auto" uses it on macOS, where Metal is always there.
   */
  gpu: "auto",
  /** "auto", or an encoder by its ffmpeg name: "libx264", "h264_videotoolbox", "libvpx-vp9", "libvpx". */
  encoder: "auto",
  /** An ffmpeg to use. Default: JOURNEY_FFMPEG, then ffmpeg on the PATH, then Playwright's own. */
  ffmpeg: null,
});

const num = (v, lo, hi, name) => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new FilmError(`The film's ${name} is “${v}”. It can be a number from ${lo} to ${hi}.`);
  return n;
};

/**
 * What the film of a run is to be, or null when there is to be none. The command line wins over the config.
 * @param flags  `film` (true/false), `film-fps`, `film-scale`, `film-quality`, `pointer` (false for --no-pointer), `motion`.
 */
export function filmSettings(config, flags = {}) {
  const own = config.capture?.film;
  const given = own === true ? { enabled: true } : own && typeof own === "object" ? own : {};
  const on = flags.film !== undefined ? flags.film !== false && flags.film !== "false" : !!given.enabled;
  if (!on) return null;
  const out = { ...FILM_DEFAULTS, ...Object.fromEntries(Object.entries(given).filter(([k, v]) => k in FILM_DEFAULTS && v !== undefined)) };
  out.fps = num(flags["film-fps"], 1, 60, "frame rate") ?? num(out.fps, 1, 60, "frame rate");
  out.scale = num(flags["film-scale"], 0.5, 4, "scale") ?? (out.scale === null ? null : num(out.scale, 0.5, 4, "scale"));
  out.quality = num(flags["film-quality"], 1, 100, "quality") ?? num(out.quality, 1, 100, "quality");
  out.crf = num(out.crf, 0, 51, "crf");
  for (const k of ["hold", "beat", "quiet", "network", "animations"]) out[k] = num(out[k], 0, 60000, k);
  if (flags.gpu !== undefined) out.gpu = flags.gpu === "auto" ? "auto" : flags.gpu !== false && flags.gpu !== "false";
  if (out.gpu !== "auto" && typeof out.gpu !== "boolean") throw new FilmError(`The film's gpu is “${out.gpu}”. It can be true, false or "auto".`);
  if (flags.pointer !== undefined) out.pointer = flags.pointer !== false && flags.pointer !== "false";
  const motion = flags.motion ?? out.motion;
  if (motion !== "full" && motion !== "reduced") throw new FilmError(`--motion is “${motion}”. It can be "full" or "reduced".`);
  out.motion = motion;
  return out;
}

// ---- the encoder ----------------------------------------------------------------------------------

const PREFERRED = [
  { codec: "libx264", container: "mp4" },
  { codec: "h264_videotoolbox", container: "mp4" },
  { codec: "libopenh264", container: "mp4" },
  { codec: "libvpx-vp9", container: "webm" },
  { codec: "libvpx", container: "webm" },
];

export const INSTALL_HINT =
  "Install ffmpeg (macOS: brew install ffmpeg · Debian or Ubuntu: sudo apt-get install ffmpeg · Windows: winget install ffmpeg), " +
  "or point JOURNEY_FFMPEG or capture.film.ffmpeg at one. Playwright's own ffmpeg also works and writes WebM: npx playwright install ffmpeg.";

/** Where Playwright keeps its downloads, and the ffmpeg builds it has put there. */
export function playwrightFfmpegs(env = process.env, platform = process.platform) {
  const home = os.homedir();
  const roots = [env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== "0" ? env.PLAYWRIGHT_BROWSERS_PATH : null, platform === "darwin" ? path.join(home, "Library/Caches/ms-playwright") : platform === "win32" ? path.join(env.LOCALAPPDATA ?? path.join(home, "AppData/Local"), "ms-playwright") : path.join(env.XDG_CACHE_HOME ?? path.join(home, ".cache"), "ms-playwright")].filter(Boolean);
  const name = platform === "darwin" ? "ffmpeg-mac" : platform === "win32" ? "ffmpeg-win64.exe" : "ffmpeg-linux";
  const out = [];
  for (const root of roots) {
    let dirs = [];
    try {
      dirs = readdirSync(root).filter((d) => /^ffmpeg-\d+$/.test(d)).sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)));
    } catch {}
    for (const d of dirs) if (existsSync(path.join(root, d, name))) out.push(path.join(root, d, name));
  }
  return out;
}

const run = (file, args, timeout = 10000) => new Promise((resolve) => execFile(file, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => resolve(error && !stdout ? null : String(stdout) + String(stderr))));

/** Which of what an ffmpeg can encode the film is made with, given its `-encoders` list. Null when none will do. */
export function chooseEncoder(encoders, decoders, wanted = "auto") {
  if (!/\bmjpeg\b/.test(decoders ?? "")) return null;
  const has = (codec) => new RegExp(`^\\s*V[.\\w]{5}\\s+${codec.replace(/[-]/g, "\\-")}\\s`, "m").test(encoders ?? "");
  const list = wanted && wanted !== "auto" ? PREFERRED.filter((p) => p.codec === wanted) : PREFERRED;
  return list.find((p) => has(p.codec)) ?? null;
}

/** A program's full path when it is given by name and is on the PATH; otherwise as given. */
export function onPath(file, env = process.env) {
  if (file.includes("/") || file.includes("\\")) return file;
  for (const dir of (env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    const full = path.join(dir, file);
    try {
      if (statSync(full).isFile()) return full;
    } catch {}
  }
  return file;
}

const found = new Map();
/**
 * The ffmpeg and encoder the film is made with. Looks for one that can make H.264 first (it plays everywhere),
 * then anything that can make WebM. Never needs one installed system-wide: Playwright's own ffmpeg will do.
 * @throws FilmError with what to install when nothing can encode.
 */
export async function findEncoder(settings = {}, { env = process.env, candidates } = {}) {
  // One named in the config or JOURNEY_FFMPEG is the one used: asked for by name, it is not quietly replaced.
  const named = settings.ffmpeg || env.JOURNEY_FFMPEG;
  const list = candidates ?? (named ? [named] : null) ?? ["ffmpeg", "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg", ...playwrightFfmpegs(env)].filter(Boolean);
  const key = JSON.stringify([list, settings.encoder ?? "auto"]);
  if (found.has(key)) return found.get(key);
  const seen = [];
  for (const file of [...new Set(list)]) {
    const [encoders, decoders] = await Promise.all([run(file, ["-hide_banner", "-encoders"]), run(file, ["-hide_banner", "-decoders"])]);
    if (encoders === null) continue;
    seen.push(file);
    const pick = chooseEncoder(encoders, decoders, settings.encoder);
    if (pick) {
      // Named by its full path, so what sits beside it (its ffprobe) can be found.
      const out = { ffmpeg: onPath(file, env), ...pick };
      found.set(key, out);
      return out;
    }
  }
  if (named && !candidates && !seen.length) throw new FilmError(`The ffmpeg named for the film (${named}) is not there or does not run.`, INSTALL_HINT);
  if (settings.encoder && settings.encoder !== "auto")
    throw new FilmError(`No ffmpeg here can encode with ${settings.encoder}${seen.length ? ` (looked at ${seen.join(", ")})` : ""}.`, `Set capture.film.encoder to "auto" to use whatever is available, or ${INSTALL_HINT}`);
  throw new FilmError(seen.length ? `The ffmpeg found (${seen.join(", ")}) cannot make a video the Studio can play.` : "A film needs ffmpeg to make the video, and none was found.", INSTALL_HINT);
}

/** The arguments that turn a stream of JPEG frames into the film. Colour is converted with the BT.709 matrix and tagged so. */
export function encoderArgs(encoder, { fps, crf, out, width, height }) {
  const input = ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "pipe:0"];
  // The film's own size (even sides: H.264 needs them), whatever size a frame came at, and full-range JPEG colour to
  // studio-range BT.709, the way players expect it.
  const size = width && height ? `${width - (width % 2)}:${height - (height % 2)}` : "trunc(iw/2)*2:trunc(ih/2)*2";
  const vf = ["-vf", `scale=${size}:in_range=full:out_range=tv:out_color_matrix=bt709:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p`];
  return [...input, ...vf, ...outputArgs(encoder, { fps, crf, out })];
}

/** How the film is written: the codec with its settings, the colour tags, and the container. Shared by both platforms. */
export function outputArgs({ codec, container }, { fps, crf, out }) {
  const tags = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1", "-color_range", "tv"];
  const by = {
    libx264: ["-c:v", "libx264", "-preset", "veryfast", "-crf", String(crf), "-tune", "animation", "-profile:v", "high", "-g", String(fps * 2), "-x264-params", "colorprim=bt709:transfer=iec61966-2-1:colormatrix=bt709"],
    h264_videotoolbox: ["-c:v", "h264_videotoolbox", "-q:v", String(Math.max(1, Math.min(100, Math.round(100 - crf * 1.6)))), "-profile:v", "high", "-g", String(fps * 2)],
    libopenh264: ["-c:v", "libopenh264", "-b:v", "12M", "-g", String(fps * 2)],
    "libvpx-vp9": ["-c:v", "libvpx-vp9", "-crf", String(Math.min(63, crf + 12)), "-b:v", "0", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-g", String(fps * 2)],
    libvpx: ["-c:v", "libvpx", "-crf", String(Math.min(63, crf - 4 > 4 ? crf - 4 : 4)), "-b:v", "20M", "-deadline", "realtime", "-cpu-used", "4", "-g", String(fps * 2)],
  };
  // Playwright's ffmpeg has only the scale and format filters and no colour tags for WebM; keep to what it has.
  const tail = container === "mp4" ? ["-movflags", "+faststart", "-f", "mp4", out] : ["-f", "webm", out];
  return [...by[codec], ...(container === "mp4" ? tags : []), ...tail];
}

// ---- time ----------------------------------------------------------------------------------------

/**
 * The film's own clock. It starts when the film does and stands still while the runner is busy with pictures, so
 * that time is left out of the film. All times are milliseconds; wall times are `Date.now()`-like.
 */
export class Timeline {
  constructor(origin) {
    this.origin = origin;
    this.cut = 0; // how much has been left out so far
    this.pausedAt = null;
    this.spans = []; // [start, end] wall times left out
  }
  get paused() {
    return this.pausedAt !== null;
  }
  pause(at) {
    if (this.pausedAt === null) this.pausedAt = at;
  }
  resume(at) {
    if (this.pausedAt === null) return;
    this.cut += Math.max(0, at - this.pausedAt);
    this.spans.push([this.pausedAt, at]);
    this.pausedAt = null;
  }
  /** Where a moment falls in the film, or null if it falls in time that is left out (or before the film began). */
  film(at) {
    if (at < this.origin) return null;
    if (this.pausedAt !== null && at >= this.pausedAt) return null;
    let cut = 0;
    for (const [a, b] of this.spans) {
      if (at >= b) cut += b - a;
      else if (at >= a) return null;
    }
    return at - this.origin - cut;
  }
  /** The film's time now, given the wall time now (the pause, if any, counts as having ended at its start). */
  now(at) {
    return (this.pausedAt ?? at) - this.origin - this.cut;
  }
}

/**
 * For a constant-rate film, which captured frame each slot shows: the last frame painted at or before the slot's
 * time. A frame that stays on screen for 200 ms fills 12 slots at 60 fps, so motion keeps its real timing.
 * @param times  Film times of the frames, in milliseconds, in the order they came (never decreasing).
 * @returns      For each slot 0..n-1, the index of the frame it shows.
 */
export function slots(times, { fps, endMs }) {
  const n = Math.max(1, Math.round((endMs * fps) / 1000));
  const out = new Array(n);
  let f = 0;
  for (let k = 0; k < n; k++) {
    const t = (k * 1000) / fps;
    // Half a millisecond of slack: a frame painted on the slot's own tick belongs to it.
    while (f + 1 < times.length && times[f + 1] <= t + 0.5) f++;
    out[k] = f;
  }
  return out;
}

/**
 * How smooth the capture was, as the film shows it: of the film's slots while something moved, how many got a frame of
 * their own (a frame a second, at most `fps`), and how many had to repeat the one before.
 */
export function smoothness(times, fps = 60) {
  const slot = 1000 / fps;
  let moving = 0, missed = 0, worst = 0;
  const fresh = new Set();
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    // A gap of more than a few slots is the page standing still, not a frame missed.
    if (d <= 0 || d > slot * 6) continue;
    moving += d;
    fresh.add(Math.floor(times[i] / slot + 0.5));
    missed += Math.max(0, Math.round(d / slot) - 1);
    worst = Math.max(worst, d);
  }
  if (!moving) return { movingFps: null, missed: 0, worstMs: 0 };
  return { movingFps: Math.min(fps, Math.round((fresh.size / moving) * 1000 * 10) / 10), missed, worstMs: Math.round(worst) };
}

/** The markers sidecar: where each step is in the film, so a viewer can jump to it and a reviewer can name a moment. */
export function markersOf({ run, film, marks }) {
  const steps = [];
  for (const [index, s] of run.steps.entries()) {
    const m = marks.get(index);
    if (!m) continue;
    const end = m.end ?? film.durationMs;
    steps.push({ index, id: s.id, title: s.title, status: s.status, startMs: Math.round(m.start), endMs: Math.round(Math.max(m.start, end)), ...(s.error ? { error: s.error } : {}) });
  }
  return { version: 1, journey: run.journey, run: run.id ?? null, viewport: run.viewport, ...(run.colorScheme ? { colorScheme: run.colorScheme } : {}), fps: film.fps, width: film.width, height: film.height, durationMs: Math.round(film.durationMs), start: { url: run.start?.url ?? null, ms: 0 }, steps };
}

export const timecode = (ms) => {
  const s = Math.max(0, ms) / 1000;
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};

// ---- the page ------------------------------------------------------------------------------------

/** The browser arguments a film needs: frames at the film's pixel density, and on macOS drawn by the graphics card. */
export const filmArgs = (scale, gpu = "auto", platform = process.platform) => [
  `--force-device-scale-factor=${scale}`,
  ...(gpu === true || (gpu === "auto" && platform === "darwin") ? ["--enable-gpu", "--use-gl=angle", platform === "darwin" ? "--use-angle=metal" : "--use-angle=default", "--ignore-gpu-blocklist"] : []),
];

/**
 * Runs in every page of a filmed run. Keeps what is private out of the film the same way it is kept out of pictures
 * (a secret field drawn as dots, masked and hidden parts), and draws the pointer. Nothing here takes input or changes
 * what the app's own code sees, apart from one element at the end of <html> that has no role and lets every pointer
 * event through.
 */
export function pageScript({ pointer, hide = [], mask = [], privateStyle, secret }) {
  const css = privateStyle + (hide.length ? `${hide.join(",")}{visibility:hidden!important}` : "") + `:is(${["[data-js-private]:not(input, textarea)", ...mask].join(",")}){background:#9aa0ab!important;filter:contrast(0) brightness(1.15)!important}`;
  return `(() => {
  if (window.top !== window || window.__journeyFilmInstalled) return;
  Object.defineProperty(window, "__journeyFilmInstalled", { value: true });
  const SECRET = ${JSON.stringify(secret)};
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(${JSON.stringify(css)});
  const adopt = () => { if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; };
  const mark = (el) => { if (el && el.matches && el.matches(SECRET)) (el.toggleAttribute("data-js-filled", !!el.value), el.toggleAttribute("data-js-empty", !el.value)); };
  const markAll = () => { for (const el of document.querySelectorAll(SECRET)) mark(el); };
  addEventListener("input", (e) => mark(e.target), true);
  addEventListener("change", (e) => mark(e.target), true);
  document.addEventListener("DOMContentLoaded", () => (adopt(), markAll()));
  if (document.readyState !== "loading") (adopt(), markAll());
  new MutationObserver(markAll).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-js-private", "type"] });
  ${pointer ? POINTER : ""}
})();`;
}

/** The pointer, drawn in a closed shadow root and moved by requestAnimationFrame (not by animations the runner would wait for or end). */
const POINTER = `
  const TAG = "journey-film-pointer";
  let host = null, root = null, dot = null, cap = null;
  const st = { x: -100, y: -100, from: null, to: null, t0: 0, dur: 0, alpha: 0, seen: -1e9, ripples: [], text: "", shown: -1e9, typed: null, hidden: false, capX: 0, capY: 0 };
  const ensure = () => {
    if (host && host.isConnected) return;
    if (!document.documentElement) return;
    host = document.createElement(TAG);
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "all:initial;position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647;contain:strict;display:block;margin:0;padding:0;border:0;background:transparent;overflow:visible";
    root = host.attachShadow({ mode: "closed" });
    root.innerHTML = '<style>:host{all:initial}*{box-sizing:border-box}.d{opacity:0;position:absolute;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(255,255,255,.82);box-shadow:0 0 0 2px rgba(17,24,39,.78),0 2px 8px rgba(0,0,0,.35);will-change:transform,opacity}.r{position:absolute;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:3px solid rgba(59,130,246,.9);will-change:transform,opacity}.c{opacity:0;position:absolute;left:0;top:0;max-width:80vw;padding:6px 10px;border-radius:10px;background:rgba(17,24,39,.88);color:#fff;font:600 13px/1.25 -apple-system,system-ui,sans-serif;white-space:pre;overflow:hidden;text-overflow:ellipsis;box-shadow:0 4px 14px rgba(0,0,0,.3);will-change:transform,opacity}.c b{font-weight:800;opacity:.7;margin-right:6px}</style><div class="c"></div><div class="d"></div>';
    cap = root.querySelector(".c");
    dot = root.querySelector(".d");
    document.documentElement.appendChild(host);
    tick();
  };
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  let raf = 0;
  const tick = () => {
    if (raf) return;
    const frame = (now) => {
      raf = 0;
      if (!host) return;
      let busy = false;
      if (st.to) {
        const p = Math.min(1, (now - st.t0) / st.dur);
        const e = ease(p);
        st.x = st.from.x + (st.to.x - st.from.x) * e;
        st.y = st.from.y + (st.to.y - st.from.y) * e;
        if (p >= 1) st.to = null;
        else busy = true;
      }
      // The dot shows while it is in use and fades after a moment of nothing.
      const idle = now - st.seen;
      const want = st.hidden ? 0 : idle < 1400 ? 1 : Math.max(0, 1 - (idle - 1400) / 500);
      st.alpha += (want - st.alpha) * 0.35;
      if (Math.abs(want - st.alpha) > 0.01) busy = true;
      dot.style.transform = "translate(" + st.x + "px," + st.y + "px)";
      dot.style.opacity = String(st.alpha);
      st.ripples = st.ripples.filter((r) => {
        const p = (now - r.t0) / 520;
        if (p >= 1) return r.el.remove(), false;
        r.el.style.transform = "translate(" + r.x + "px," + r.y + "px) scale(" + (1 + ease(p) * 2.4) + ")";
        r.el.style.opacity = String(st.hidden ? 0 : 1 - p);
        busy = true;
        return true;
      });
      if (st.typed) {
        const p = Math.min(1, (now - st.typed.t0) / st.typed.dur);
        const n = Math.ceil(st.typed.text.length * p);
        cap.innerHTML = "";
        const b = document.createElement("b");
        b.textContent = st.typed.glyph;
        cap.append(b, document.createTextNode(st.typed.text.slice(0, n)));
        if (p < 1) busy = true;
        else st.typed = null;
      }
      const capIdle = now - st.shown;
      const capAlpha = st.hidden ? 0 : capIdle < 1200 ? 1 : Math.max(0, 1 - (capIdle - 1200) / 400);
      cap.style.opacity = String(capAlpha);
      cap.style.transform = "translate(" + Math.max(8, Math.min(innerWidth - cap.offsetWidth - 8, st.capX - cap.offsetWidth / 2)) + "px," + Math.max(8, Math.min(innerHeight - cap.offsetHeight - 8, st.capY)) + "px)";
      if (capAlpha > 0) busy = true;
      if (busy) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  };
  const show = (x, y) => {
    ensure();
    if (!host) return;
    if (st.x < -50) (st.x = x), (st.y = y);
    st.seen = performance.now();
    tick();
  };
  const ripple = (x, y) => {
    ensure();
    if (!root) return;
    const el = document.createElement("div");
    el.className = "r";
    root.insertBefore(el, dot);
    st.ripples.push({ el, x, y, t0: performance.now() });
    tick();
  };
  const caption = (x, y, glyph, text, dur) => {
    ensure();
    if (!cap) return;
    st.capX = x;
    st.capY = y;
    st.shown = performance.now() + dur;
    st.typed = { glyph, text, t0: performance.now(), dur: Math.max(1, dur) };
    tick();
  };
  addEventListener("pointermove", (e) => { if (e.isTrusted && !st.to) (show(e.clientX, e.clientY), (st.x = e.clientX), (st.y = e.clientY)); }, { capture: true, passive: true });
  addEventListener("pointerdown", (e) => { if (!e.isTrusted) return; show(e.clientX, e.clientY); st.to = null; st.x = e.clientX; st.y = e.clientY; ripple(e.clientX, e.clientY); }, { capture: true, passive: true });
  addEventListener("pointerup", () => { st.seen = performance.now(); tick(); }, { capture: true, passive: true });
  Object.defineProperty(window, Symbol.for("journey-film"), { value: {
    approach(x, y, ms) {
      show(x, y);
      st.from = { x: st.x, y: st.y };
      st.to = { x, y };
      st.t0 = performance.now();
      st.dur = Math.max(1, ms);
      tick();
    },
    caption(x, y, glyph, text, ms) { caption(x, y, glyph, text, ms); },
    hide(on) { st.hidden = !!on; if (host) host.style.visibility = on ? "hidden" : "visible"; tick(); },
  } });
  document.addEventListener("DOMContentLoaded", ensure);
`;

// ---- recording -----------------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A JPEG's width and height, from its frame header, or null. */
export function jpegSize(data) {
  for (let i = 2; i + 9 < data.length; ) {
    if (data[i] !== 0xff) return null;
    const marker = data[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
    i += 2 + data.readUInt16BE(i + 2);
  }
  return null;
}

/** Watches a page's requests, to know when the network has been quiet for a moment. Long-lived connections are not counted. */
export function networkWatch(page) {
  const open = new Set();
  let lastChange = Date.now();
  const add = (r) => {
    const type = r.resourceType();
    if (type === "websocket" || type === "eventsource") return;
    open.add(r);
    lastChange = Date.now();
  };
  const done = (r) => {
    if (open.delete(r)) lastChange = Date.now();
  };
  page.on("request", add);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return {
    async quiet(ms, max) {
      const until = Date.now() + max;
      while (Date.now() < until) {
        if (!open.size && Date.now() - lastChange >= ms) return true;
        await sleep(25);
      }
      return false;
    },
    get open() {
      return open.size;
    },
  };
}

/**
 * Waits for the page to finish what it is doing, the way a person would before going on: the page loaded, the network
 * quiet for a moment, fonts in, animations and transitions run to their end (not ended early), and nothing moving.
 */
export async function filmSettle(page, settings, net, still) {
  const t0 = Date.now(), took = [];
  const lap = (what) => took.push(`${what} ${Date.now() - t0 - took.reduce((n, x) => n + Number(x.split(" ")[1]), 0)}`);
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  const quiet = await net.quiet(settings.quiet, settings.network);
  lap(quiet ? "network" : "network(open)");
  await page
    .evaluate(
      (limit) =>
        new Promise((resolve) => {
          const t0 = performance.now();
          const ours = (a) => {
            try {
              return a.effect?.target?.getRootNode?.().host?.localName === "journey-film-pointer";
            } catch {
              return false;
            }
          };
          // What is waited for: an animation or transition that will end by itself within the limit. One that runs longer
          // (a countdown on an undo toast, a slow ambient drift) is how the page is, not something it is finishing.
          const remaining = (a) => {
            const t = a.effect.getComputedTiming();
            return (t.endTime - (t.localTime ?? 0)) / Math.abs(a.playbackRate || 1);
          };
          const check = () => {
            const left = limit - (performance.now() - t0);
            const running = document.getAnimations().filter((a) => {
              try {
                return a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime) && remaining(a) <= left && !ours(a);
              } catch {
                return false;
              }
            });
            if (!running.length || performance.now() - t0 > limit) return resolve();
            requestAnimationFrame(check);
          };
          (document.fonts?.ready ?? Promise.resolve()).then(() => requestAnimationFrame(check));
        }),
      settings.animations,
    )
    .catch(() => {});
  lap("animations");
  // The same test the marks rely on: nothing on the page has moved for a few frames.
  await still(page, 1500);
  lap("still");
  if (settings.beat) await sleep(settings.beat);
  if (process.env.JOURNEY_FILM_DEBUG) process.stderr.write(`film settle: ${took.join(", ")} ms, then a beat of ${settings.beat}\n`);
}

/**
 * Records one page. Frames are kept from `begin()` on; before that only the latest is remembered, so the film opens
 * on the page as it already is.
 */
export async function recordFilm(context, page, settings, { scale, viewport }) {
  const encoder = await findEncoder(settings);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-film-"));
  const session = await context.newCDPSession(page);
  const net = networkWatch(page);
  const width = Math.round(viewport.width * scale), height = Math.round(viewport.height * scale);
  const times = [];
  const writes = [];
  let latest = null; // { data, at } the last frame seen, kept or not
  let dropped = null; // the last frame seen while paused
  let timeline = null;
  let received = 0, bytes = 0, stopped = false, waiting = false;
  // Frames that came smaller than asked for (seen under heavy load): the film keeps its size, and says so.
  let short = 0, smallest = null;
  const keep = (data, t) => {
    const n = times.length;
    times.push(t);
    const got = jpegSize(data);
    if (got && (got.width < width - 1 || got.height < height - 1)) {
      short++;
      if (!smallest || got.width < smallest.width) smallest = got;
    }
    bytes += data.length;
    writes.push(fs.writeFile(path.join(dir, `${n}.jpg`), data));
  };
  session.on("Page.screencastFrame", (f) => {
    session.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    if (stopped) return;
    received++;
    const at = (f.metadata?.timestamp ?? Date.now() / 1000) * 1000;
    const data = Buffer.from(f.data, "base64");
    latest = { data, at };
    if (!timeline && waiting) {
      timeline = new Timeline(at);
      waiting = false;
    }
    if (!timeline) return;
    const t = timeline.film(at);
    if (t === null) return void (timeline.paused && (dropped = { data, at }));
    // Frames can arrive out of order by a hair; the film's time never goes back.
    keep(data, Math.max(t, times.at(-1) ?? 0));
  });
  await session.send("Page.startScreencast", { format: "jpeg", quality: settings.quality, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  const marks = new Map();
  const overlay = (fn, ...args) => page.evaluate(([fn, args]) => window[Symbol.for("journey-film")]?.[fn]?.(...args), [fn, args]).catch(() => {});

  return {
    net,
    get started() {
      return !!timeline || waiting;
    },
    /**
     * The film starts now, on the page as it is, if a frame of it has been painted since `since` (when the start page
     * was asked for). Otherwise it starts with the first frame that comes, so it never opens on the page before.
     */
    begin(since = 0) {
      if (latest && latest.at >= since) {
        timeline = new Timeline(Date.now());
        keep(latest.data, 0);
      } else waiting = true;
    },
    now: () => (timeline ? timeline.now(Date.now()) : 0),
    async pause() {
      if (!timeline || timeline.paused) return;
      timeline.pause(Date.now());
      dropped = null;
      if (settings.pointer) await overlay("hide", true);
    },
    async resume() {
      if (!timeline || !timeline.paused) return;
      if (settings.pointer) await overlay("hide", false);
      timeline.resume(Date.now());
      // The page as it is now, which the last frame before the pause may no longer show (a scroll put back).
      if (dropped) keep(dropped.data, timeline.now(Date.now()));
      dropped = null;
    },
    stepStart(index) {
      marks.set(index, { start: timeline ? timeline.now(Date.now()) : 0, end: null });
    },
    stepEnd(index) {
      const m = marks.get(index);
      if (m) m.end = timeline ? timeline.now(Date.now()) : m.start;
    },
    /** Before a step acts: the pointer goes to where it will act, and what will be typed is shown being typed. */
    async approach({ box, step, text }) {
      if (!settings.pointer || !timeline) return;
      const vp = page.viewportSize() ?? viewport;
      const at = box ? { x: (box.x + Math.min(box.w, 1) / 2) * vp.width, y: (box.y + Math.min(box.h, 1) / 2) * vp.height } : null;
      if (at && step.action !== "press") {
        await overlay("approach", at.x, at.y, 320);
        await sleep(340);
      }
      const below = at ? at.y + Math.min(box.h, 1) * vp.height / 2 + 10 : vp.height * 0.12;
      if ((step.action === "fill" || step.action === "select") && text !== undefined) {
        const ms = step.action === "fill" ? Math.min(900, 40 * Math.max(1, text.length)) : 250;
        await overlay("caption", at?.x ?? vp.width / 2, below, step.action === "fill" ? "⌨" : "▾", text, ms);
        await sleep(ms);
      } else if (step.action === "press") {
        await overlay("caption", at?.x ?? vp.width / 2, at ? below : vp.height * 0.85, "⌨", step.key ?? "", 1);
        await sleep(200);
      } else if (step.action === "goto") {
        await overlay("caption", vp.width / 2, 12, "→", text ?? "", 1);
        await sleep(250);
      }
    },
    /** Stops recording and makes the film. `out` is the path without its extension. */
    async finish({ out, hold = settings.hold, run }) {
      if (timeline?.paused) await this.resume();
      if (timeline && hold) await sleep(hold);
      const endMs = timeline ? timeline.now(Date.now()) : 0;
      stopped = true;
      await session.send("Page.stopScreencast").catch(() => {});
      await session.detach().catch(() => {});
      await Promise.all(writes);
      try {
        if (!times.length) return null;
        const file = `${out}.${encoder.container}`;
        const plan = slots(times, { fps: settings.fps, endMs });
        const e0 = Date.now();
        await encode(encoder, { ...settings, width, height }, plan, dir, file);
        const film = { encodeMs: Date.now() - e0, file: path.basename(file), fps: settings.fps, width: width - (width % 2), height: height - (height % 2), durationMs: (plan.length * 1000) / settings.fps, bytes: statSync(file).size, codec: encoder.codec, frames: times.length, received, captureBytes: bytes, left: timeline.spans.reduce((n, [a, b]) => n + (b - a), 0), ...smoothness(times), ...(short ? { shortFrames: short, smallestFrame: smallest } : {}) };
        const markers = markersOf({ run, film, marks });
        await fs.writeFile(`${out}.json`, JSON.stringify(markers, null, 1));
        return { ...film, markers: path.basename(`${out}.json`) };
      } finally {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    },
    async discard() {
      stopped = true;
      await session.send("Page.stopScreencast").catch(() => {});
      await session.detach().catch(() => {});
      await Promise.all(writes).catch(() => {});
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

/** Feeds the frames to ffmpeg slot by slot, waiting for it when it falls behind. */
async function encode(encoder, settings, plan, dir, file) {
  const child = spawn(encoder.ffmpeg, encoderArgs(encoder, { fps: settings.fps, crf: settings.crf, out: file, width: settings.width, height: settings.height }), { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  child.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
  const ended = new Promise((resolve) => child.on("close", (code) => resolve(code)));
  child.stdin.on("error", () => {});
  let cached = { i: -1, data: null };
  for (const i of plan) {
    if (cached.i !== i) cached = { i, data: await fs.readFile(path.join(dir, `${i}.jpg`)) };
    if (!child.stdin.write(cached.data)) await Promise.race([new Promise((r) => child.stdin.once("drain", r)), ended]);
    if (child.exitCode !== null) break;
  }
  child.stdin.end();
  const code = await ended;
  if (code !== 0) throw new FilmError(`ffmpeg could not make the film: ${err.trim().split("\n").at(-1) || `it stopped with code ${code}`}.`, `ffmpeg used: ${encoder.ffmpeg} (${encoder.codec}).`);
}
