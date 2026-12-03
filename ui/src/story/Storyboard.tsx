// The journey as a storyboard, and the place to change it.
// Every step is a picture of the real screen. Selecting or playing a step acts it out on that picture. Pointing
// at anything in a picture offers what can be done with it: act on it, check it, retarget a step, or comment.
// A change saves, re-runs the journey and replays from the step that changed.
import { Printer, Plus, Share2, Zap, ChevronRight, Code2, Copy, FileJson, Flag, FolderInput, GitBranch, GripVertical, History, Keyboard, MessageSquare, SlidersHorizontal, MoreHorizontal, MoveDown, MoveUp, MoveUpRight, MapPin, Circle, Pause, Pencil, Play, Redo2, RotateCw, SkipBack, SkipForward, Square, Trash2, Undo2, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AddressInput } from "../AddressInput";
import { useCan, useProject } from "../App";
import { BranchDialog, CodeDialog, FileDialog, MoveDialog } from "../editor/Editor";
import { RunsPanel, StartPanel, StepPanel, useVarLabels } from "../editor/Inspector";
import { type CompareView, ThreadsPanel } from "../editor/Threads";
import { Stage, type Tool } from "../editor/Stage";
import { StepSentence } from "../editor/StepList";
import { useEditor } from "../editor/useEditor";
import { api, files } from "../lib/api";
import { socket } from "../lib/socket";
import type { Box, Check, ElementMaps, Journey, Locator, MapAct, MapSee, Mark, PageMap, RunStep, Shot, Step, Thread } from "../lib/types";
import { arriving, ago, cx, markPoint, describeCheck, duration, locatorName, mod, navigate, newId, pageReady, plural, setQuery, useData, useHotkeys, useLatest, useLocation } from "../lib/util";
import { Button, CommitInput, Dialog, Empty, IconButton, Kbd, type MenuItem, MenuButton, Segmented, useToast } from "../ui";
import { Glyph, type GlyphName, Pointer } from "./glyphs";
import "./story.css";

type Point = { x: number; y: number };
type Frame = {
  index: number;
  step: Step | null;
  /** The screen after this step (or the starting screen). */
  after: string | null;
  /** The screen the step acts on. */
  before: string | null;
  box: Box | null;
  checkBoxes: (Box | null)[];
  /** The page scrolled to the step's control, when it had to be: `box` is on this picture. */
  scrolled: View | null;
  /** For each check, the page scrolled to what it saw, when that is not on the `after` picture. */
  views: ((View & { box: Box }) | null)[];
  url: string | null;
  beforeUrl: string | null;
  result?: RunStep;
  /** What can be pointed at on the `after` picture. */
  map: PageMap | null;
  /** The journey changed at or before this step since its picture was taken. */
  stale: boolean;
};
type Scene = {
  showAfter: boolean;
  enter: "fade" | "slide";
  cursor: Point | null;
  down: boolean;
  spot: Box | null;
  halo: boolean;
  ripple: number;
  typed: string | null;
  option: string | null;
  keycap: string | null;
  keyDown: boolean;
  urlTyped: string | null;
  checks: number;
  settled: boolean;
  /** The page being scrolled, or left scrolled, to another picture of this moment. */
  scroll: Scroll | null;
  /** The step's control has been scrolled to: the picture it acts on is now the scrolled one. */
  reached: boolean;
  /** What the camera looks at, and how close. */
  zoom: Cam | null;
  /** How the camera gets there: gliding, landing with a bounce, sweeping across with motion blur, or kicked by a press. */
  cam: "glide" | "spring" | "pan" | "kick" | "release";
  kick: boolean;
};
type Cam = Point & { z: number };
/** A picture of the same moment with the page scrolled, and how far what is on the page moved to get there. */
type View = { src: string; dx: number; dy: number };
type Scroll = { from: string; to: string; dx: number; dy: number; n: number };
/** Where the picture sits for a camera: the target centred, without ever showing past the picture's edge. */
const camShift = (c: Cam | null, kick = false) => {
  const z = (c?.z ?? 1) * (kick ? 1.035 : 1);
  const at = (f: number) => (c ? Math.min(0, Math.max(1 - z, 0.5 - f * z)) : 0);
  return { x: at(c?.x ?? 0.5), y: at(c?.y ?? 0.5), z };
};
type Hit = { act: MapAct | null; see: MapSee | null };
type Offer = { key: string; glyph: GlyphName; tone: "act" | "see" | "say"; label: ReactNode; run: () => void };
/** One thing that can be checked about what is pointed at: as the picture has it now, and (where there is one) its opposite. */
type Fact = { key: string; label: ReactNode; now: { word: string; run: () => void }; other?: { word: string; run: () => void } };

const BLANK: Scene = { showAfter: false, enter: "fade", cursor: null, down: false, spot: null, halo: false, ripple: 0, typed: null, option: null, keycap: null, keyDown: false, urlTyped: null, checks: 0, settled: false, scroll: null, reached: false, zoom: null, cam: "glide", kick: false };
const rest = (f?: Frame): Scene => ({ ...BLANK, showAfter: true, checks: f?.step?.expect?.length ?? 0, settled: true });
const CANCEL = Symbol("cancel");
const pct = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });
const inside = (b: Box, p: Point) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const area = (b: Box) => b.w * b.h;
/** Equal regardless of the order keys were written in: the file and the editor order them differently. */
const stable = (v: unknown): string => (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => JSON.stringify(k) + ":" + stable((v as Record<string, unknown>)[k])).join(",")}}` : JSON.stringify(v ?? null));
const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const routeOf = (url: string) => {
  try {
    const p = new URL(url, location.origin).pathname;
    return p.length > 1 ? p.replace(/\/+$/, "") : p;
  } catch {
    return null;
  }
};
/** "/items/:id" matches "/items/42"; a trailing "*" matches the rest. */
const routeMatches = (route: string, path: string) => {
  const a = route.split("/"), b = path.split("/");
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "*") return true;
    if (i >= b.length || (!a[i].startsWith(":") && a[i] !== b[i])) return false;
  }
  return a.length === b.length;
};
const SPEEDS = [1, 2, 0.5];
/** Everything acted out takes this much longer than its nominal time. The stylesheet's --t carries the same factor. */
const PACE = 1.18;
/** How close the camera goes for a thing of this size. */
const camFor = (b: Box): Cam => {
  const size = b.w * b.h;
  return { x: b.x + b.w / 2, y: b.y + b.h / 2, z: size < 0.012 ? 1.5 : size < 0.05 ? 1.3 : 1.12 };
};
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const remembered = (key: string, fallback: string, store: "local" | "session" = "local") => {
  try {
    return (store === "local" ? localStorage : sessionStorage).getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const remember = (key: string, value: string, store: "local" | "session" = "local") => {
  try {
    (store === "local" ? localStorage : sessionStorage).setItem(key, value);
  } catch {}
};

/**
 * Where the label of a marked thing goes so that it covers as little of the page as it can: above it, below it, or
 * beside it. The picture's map says where the page's words and controls are; the first side that is clear is taken.
 */
function tagSide(b: Box, label: string, map: PageMap | null, width: number, ar: number, others: Box[] = []): string {
  const end = b.x > 0.66;
  const fallback = cx(b.y < 0.08 && "is-below", end && "is-end");
  if (!map || !(width > 0)) return fallback;
  const w = Math.min(0.6, (label.length * 7.4 + 44) / width), h = (34 * ar) / width, gap = 12 / width;
  const x = end ? b.x + b.w - w : b.x;
  const spots: [string, Box][] = [
    [cx(end && "is-end"), { x, y: b.y - h, w, h }],
    [cx("is-below", end && "is-end"), { x, y: b.y + b.h, w, h }],
    ["is-right", { x: b.x + b.w + gap, y: b.y + b.h / 2 - h / 2, w, h }],
    ["is-left", { x: b.x - gap - w, y: b.y + b.h / 2 - h / 2, w, h }],
  ];
  const hits = (r: Box, o: Box) => o.x < r.x + r.w && o.x + o.w > r.x && o.y < r.y + r.h && o.y + o.h > r.y;
  const within = (o: Box) => o.x >= b.x - 0.004 && o.y >= b.y - 0.004 && o.x + o.w <= b.x + b.w + 0.004 && o.y + o.h <= b.y + b.h + 0.004;
  // Only what a person reads or presses is in the way. A box much larger than the label is the surface it sits on.
  // The other things this step checked are in the way too, whatever their size: a label never sits on one of them.
  const things = [...[...map.see, ...map.act].map((e) => e.box).filter((o) => !within(o) && o.w * o.h < 0.2), ...others];
  let best = fallback, least = Infinity;
  for (const [side, r] of spots) {
    if (r.x < 0 || r.y < 0 || r.x + r.w > 1) continue;
    const n = things.filter((o) => hits(r, o)).length;
    if (n < least) (least = n), (best = side);
    if (!n) break;
  }
  return best;
}

// No small pictures of the thing a step touches or a check saw are drawn beside their words: the things are every
// size and shape, so no crop of them ever sat well. The picture itself shows them, marked.

function viewportRatio(viewport: { width: number; height: number; platform?: string } | undefined): number {
  if (viewport?.width && viewport.height) return viewport.width / viewport.height;
  return viewport?.platform === "ios" ? 390 / 844 : 1.6;
}

/** The room's light: a soft, enlarged copy of the picture on stage. Each new picture fades in over the last. */
function Ambient({ src }: { src: string | null }) {
  const [layers, setLayers] = useState<string[]>([]);
  useEffect(() => {
    if (src) setLayers((l) => (l.at(-1) === src ? l : [...l.slice(-1), src]));
  }, [src]);
  return <div className="sb-ambient" aria-hidden>{layers.map((s) => <img key={s} src={s} alt="" />)}</div>;
}

/** A handful of confetti for a journey that holds. The same every time, so it never looks like noise. */
const BURST = Array.from({ length: 22 }, (_, k) => {
  const a = -Math.PI * (0.08 + (0.84 * ((k * 7) % 22)) / 21);
  const far = 150 + ((k * 53) % 130);
  return { x: Math.round(Math.cos(a) * far), y: Math.round(Math.sin(a) * far * 0.8), r: ((k * 97) % 540) - 270, d: (k * 31) % 190, c: ["var(--pass)", "var(--accent)", "var(--say-bg)", "#fff"][k % 4] };
});
const Burst = () => <span className="sb-burst" aria-hidden>{BURST.map((b, k) => <i key={k} style={{ "--x": `${b.x}px`, "--y": `${b.y}px`, "--r": `${b.r}deg`, "--d": b.d, "--c": b.c } as React.CSSProperties} />)}</span>;

/** The journey last opened, so going back to the library can shrink the stage into its card. */
export const lastStory = { id: null as string | null };

/**
 * The page being scrolled. The picture before slides away while the picture after arrives from where the page goes
 * on, smeared along the way and sharp as it lands; a thumb at the edge moves the way a scrollbar would. Further than
 * one screenful is shown as one screenful, so the two pictures stay edge to edge.
 */
function Scroller({ scroll, ms, onLoad }: { scroll: Scroll; ms: number; onLoad: React.ReactEventHandler<HTMLImageElement> }) {
  const track = useRef<HTMLDivElement>(null);
  const blur = useRef<SVGFEGaussianBlurElement>(null);
  const id = useRef("sb-scroll-" + Math.random().toString(36).slice(2)).current;
  const tx = Math.max(-1, Math.min(1, scroll.dx)), ty = Math.max(-1, Math.min(1, scroll.dy));
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const place = (e: number) => (el.style.transform = `translate(${tx * e * 100}%, ${ty * e * 100}%)`);
    if (reducedMotion()) return void place(1);
    const w = el.clientWidth, h = el.clientHeight, t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      // Sets off gently, travels, and eases to a stop.
      place(k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
      const v = Math.sin(Math.PI * k) ** 1.3;
      blur.current?.setAttribute("stdDeviation", `${(v * Math.min(6, (Math.abs(tx) * w) / 80)).toFixed(2)} ${(v * Math.min(6, (Math.abs(ty) * h) / 80)).toFixed(2)}`);
      el.style.filter = k < 1 ? `url(#${id})` : "";
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="sb-scroll" aria-hidden>
      <svg width="0" height="0" style={{ position: "absolute" }}><filter id={id} x="-4%" y="-4%" width="108%" height="108%" colorInterpolationFilters="sRGB"><feGaussianBlur ref={blur} stdDeviation="0 0" /></filter></svg>
      <div ref={track} className="sb-scroll-track">
        <img className="sb-img" src={scroll.from} alt="" draggable={false} decoding="sync" />
        <img className="sb-img" src={scroll.to} alt="" draggable={false} decoding="sync" onLoad={onLoad} style={{ transform: `translate(${-tx * 100}%, ${-ty * 100}%)` }} />
      </div>
      {Math.abs(ty) > 0.02 && <span className={cx("sb-scroll-bar", ty > 0 && "is-up")} style={{ animationDuration: `${ms + 260}ms` }}><i style={{ animationDuration: `${ms}ms` }} /></span>}
    </div>
  );
}

/** Where a mark's number sits: an arrow's at its tail, so the head stays on the thing it points at. */
const pinAt = (m: Mark) => (m.kind === "arrow" ? { x: m.x, y: m.y } : markPoint(m));

/** A box, an ellipse or an arrow drawn on the picture. A pin has no shape of its own. */
function Shape({ mark: m, id }: { mark: Mark; id: string }) {
  if (m.kind === "box" || m.kind === "ellipse") return <i className={cx("screen-shape", m.kind === "ellipse" && "is-round")} style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }} />;
  if (m.kind !== "arrow") return null;
  return (
    <svg className="screen-arrow" aria-hidden>
      <defs><marker id={`sb-tip-${id}`} viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0.6 10 5 0 9.4z" fill="context-stroke" /></marker></defs>
      <line className="is-under" x1={`${m.x * 100}%`} y1={`${m.y * 100}%`} x2={`${m.x2 * 100}%`} y2={`${m.y2 * 100}%`} />
      <line x1={`${m.x * 100}%`} y1={`${m.y * 100}%`} x2={`${m.x2 * 100}%`} y2={`${m.y2 * 100}%`} markerEnd={`url(#sb-tip-${id})`} />
    </svg>
  );
}

export function Storyboard({ id }: { id: string }) {
  const project = useProject();
  const toast = useToast();
  const ed = useEditor(id, (to) => navigate(`/s/${to}`, { replace: true }));
  const doc = ed.doc;
  const { edit: canEdit, comment: canComment, resolve: canResolve } = useCan();
  const { setup, labels } = useVarLabels(doc);
  const running = !!ed.activeRun;
  const run = ed.activeRun ?? ed.viewRun;

  // ---- what the pictures show, and whether they are still current ---------------------------------
  const declared = useData(() => api.pages(), []);
  const [maps, setMaps] = useState<ElementMaps>({ start: null, steps: {} });
  const loadMaps = useCallback(() => api.elements(id).then(setMaps, () => {}), [id]);
  useEffect(() => void loadMaps(), [loadMaps]);

  // The latest run gives each step its result; its snapshot says what the pictures were taken of.
  const askedRun = useRef<string | null>(null);
  const latestRunId = ed.runs[0]?.id;
  const openRun = ed.openRun;
  useEffect(() => {
    if (ed.viewRun) return void (askedRun.current = null);
    if (!latestRunId || ed.activeRun || askedRun.current === latestRunId) return;
    askedRun.current = latestRunId;
    void openRun(latestRunId);
  }, [ed.activeRun, ed.viewRun, latestRunId, openRun]);
  /** Looking back at an earlier run from the history: its pictures and results, not the latest ones. */
  const viewingOld = !running && !!ed.viewRun && ed.runs.findIndex((r) => r.id === ed.viewRun!.id) > 0;
  const [baseline, setBaseline] = useState<Journey | null>(null);
  const [runsKnown, setRunsKnown] = useState(false);
  useEffect(() => {
    let on = true;
    api.runs(id).then(() => on && setRunsKnown(true), () => {});
    return () => void (on = false);
  }, [id]);
  const touched = useRef(false);
  const live = ed.isLive;
  const viewRunId = ed.viewRun?.id;
  useEffect(() => {
    if (!ed.viewRun || viewingOld) return;
    if (ed.viewRun.snapshot) return setBaseline(ed.viewRun.snapshot);
    let live = true;
    api.run(ed.viewRun.id).then((full) => live && full.snapshot && setBaseline(full.snapshot), () => {});
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewRunId, viewingOld]);

  /** The first frame whose picture no longer matches the journey, or null when everything is current. */
  const firstChanged = useMemo(() => {
    if (!doc || viewingOld) return null;
    // Never run: once something has been recorded or changed here, every picture is still owed.
    if (!baseline) return touched.current && runsKnown && !latestRunId && doc.steps.length ? 0 : null;
    if (doc.start !== baseline.start || !same(doc.setup, baseline.setup) || !same(doc.viewport, baseline.viewport)) return 0;
    // The journey is as it was, but the starting point it names has been changed since these pictures were taken.
    if (ed.viewRun?.startStamp && ed.detail?.startStamp && ed.viewRun.startStamp !== ed.detail.startStamp) return 0;
    for (let i = 0; i < doc.steps.length; i++) if (!same(doc.steps[i], baseline.steps[i])) return i + 1;
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, baseline, latestRunId, runsKnown, live, viewingOld, ed.viewRun?.startStamp, ed.detail?.startStamp]);

  const viewportId = viewingOld ? run?.viewport : ed.shots.viewport ?? doc?.viewport;
  const viewport = viewportId ? project.viewports.find((v) => v.id === viewportId) : project.viewports[0];
  const fallbackRatio = viewportRatio(viewport);
  const [pictureSizes, setPictureSizes] = useState<Record<string, { width: number; height: number }>>({});
  const rememberSize = useCallback((im: HTMLImageElement) => {
    const { naturalWidth: width, naturalHeight: height } = im;
    // URLs include the capture version, so a new picture at the same path has its own dimensions.
    const src = im.getAttribute("src");
    if (!src || !width || !height) return;
    setPictureSizes((known) => known[src]?.width === width && known[src].height === height ? known : { ...known, [src]: { width, height } });
  }, []);
  const pictureLoaded: React.ReactEventHandler<HTMLImageElement> = (e) => rememberSize(e.currentTarget);
  const ios = project.viewports.find((v) => v.id === (doc?.viewport ?? project.viewports[0]?.id))?.platform === "ios";

  const frames = useMemo<Frame[]>(() => {
    if (!doc) return [];
    const shots = ed.shots;
    const results = new Map((run?.steps ?? []).map((s) => [s.id, s]));
    const src = (s: Shot | null | undefined) => (s ? files.shot(id, s.file, s.at) : null);
    const mapFor = (m: PageMap | null | undefined, s: Shot | null | undefined) => (m && s && m.at === s.at ? m : null);
    const isStale = (i: number) => firstChanged !== null && i >= firstChanged;
    if (viewingOld && run) {
      const old: Frame[] = [{ index: 0, step: null, after: run.start ? files.run(run.id, run.start.frame) : null, before: null, box: null, checkBoxes: [], scrolled: null, views: [], url: run.start?.url ?? null, beforeUrl: null, map: null, stale: false }];
      doc.steps.forEach((step, i) => {
        const result = results.get(step.id);
        const prev = old[i];
        old.push({ index: i + 1, step, after: result?.frame ? files.run(run.id, result.frame) : null, before: prev.after, box: result?.box ?? null, checkBoxes: result?.checks.map((c) => c.box ?? null) ?? [], scrolled: result?.scrolled ? { src: files.run(run.id, result.scrolled.frame), dx: result.scrolled.dx, dy: result.scrolled.dy } : null, views: result?.checks.map((c) => (c.view ? { src: files.run(run.id, c.view.frame), dx: c.view.dx, dy: c.view.dy, box: c.view.box } : null)) ?? [], url: result?.url ?? null, beforeUrl: prev.url, result, map: null, stale: false });
      });
      return old;
    }
    const out: Frame[] = [{ index: 0, step: null, after: src(shots.start), before: null, box: null, checkBoxes: [], scrolled: null, views: [], url: shots.start?.url ?? null, beforeUrl: null, map: mapFor(maps.start, shots.start), stale: isStale(0) }];
    doc.steps.forEach((step, i) => {
      const shot = shots.steps[step.id];
      const prev = out[i];
      const stale = isStale(i + 1);
      const result = stale && !running ? undefined : results.get(step.id);
      // A failed step has no reference capture; show what the failed run saw instead.
      const failedFrame = result?.status === "failed" && result.frame && run ? files.run(run.id, result.frame) : null;
      out.push({ index: i + 1, step, after: failedFrame ?? src(shot), before: prev.after, box: shot?.box ?? result?.box ?? null, checkBoxes: failedFrame ? result!.checks.map((c) => c.box ?? null) : shot?.checks ?? [], scrolled: !failedFrame && shot?.scrolled ? { src: files.shot(id, shot.scrolled.file, shot.at), dx: shot.scrolled.dx, dy: shot.scrolled.dy } : null, views: failedFrame ? [] : (shot?.views ?? []).map((v) => (v ? { src: files.shot(id, v.file, shot!.at), dx: v.dx, dy: v.dy, box: v.box } : null)), url: shot?.url ?? result?.url ?? null, beforeUrl: prev.url, result, map: failedFrame ? null : mapFor(maps.steps[step.id], shot), stale });
    });
    return out;
  }, [doc, ed.shots, firstChanged, id, maps, run, running, viewingOld]);
  const framesRef = useLatest(frames);
  const at = Math.max(0, frames.findIndex((f) => (f.step?.id ?? "start") === ed.selected));
  const setSelected = ed.setSelected;
  /** The selection the scene on screen belongs to. A selection that changes without it came from an edit. */
  const sceneFor = useRef(ed.selected);
  const goTo = useCallback((i: number) => {
    const sel = framesRef.current[i]?.step?.id ?? "start";
    sceneFor.current = sel;
    setSelected(sel);
  }, [framesRef, setSelected]);

  // ---- playback ---------------------------------------------------------------------------------
  const [scene, setScene] = useState<Scene>(rest());
  const [playing, setPlaying] = useState(false);
  const [finale, setFinale] = useState(false);
  /** The camera stays on a target between steps when the next one is on the same screen: it then sweeps across. */
  const heldCam = useRef<Cam | null>(null);
  const [speed, setSpeed] = useState(1);
  const speedRef = useLatest(speed);
  const gen = useRef(0);
  const lastCursor = useRef<Point>({ x: 0.5, y: 0.6 });

  const typedText = useCallback((step: Step) => {
    const v = step.value ?? "";
    const m = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(v);
    if (!m) return { text: v, isVar: false };
    return setup?.provides[m[1]]?.secret ? { text: "••••••••", isVar: true } : { text: labels[m[1]] ?? m[1], isVar: true };
  }, [labels, setup]);
  const typedRef = useLatest(typedText);

  /** Acts out one step on its picture. `through` means the journey keeps playing after it. Throws CANCEL if something else took over. */
  const act = useCallback(async (i: number, g: number, through = false) => {
    const all = framesRef.current;
    const f = all[i];
    const step = f?.step;
    if (!f || !step) return;
    const p = async (patch: Partial<Scene>, ms: number) => {
      if (gen.current !== g) throw CANCEL;
      setScene((s) => ({ ...s, ...patch }));
      await new Promise((r) => setTimeout(r, (ms * PACE) / speedRef.current));
      if (gen.current !== g) throw CANCEL;
    };
    const held = f.box && step.action !== "goto" ? heldCam.current : null;
    heldCam.current = null;
    if (reducedMotion() || !f.before) return void (await p(rest(f), 400));

    await p({ ...BLANK, zoom: held, cursor: step.action === "goto" ? null : lastCursor.current }, 80);
    let target: Cam | null = null;
    let moved = false;
    if (step.action === "goto") {
      const url = step.url ?? "";
      for (let n = 1; n <= url.length; n++) await p({ urlTyped: url.slice(0, n) }, Math.min(40, 900 / url.length));
      await p({}, 260);
      await p({ showAfter: true, enter: "slide" }, 620);
      await p({ urlTyped: null }, 0);
    } else {
      // The control is further down the page: the page scrolls there first, and that is a beat of its own.
      if (f.scrolled && f.before) await p({ scroll: { from: f.before, to: f.scrolled.src, dx: f.scrolled.dx, dy: f.scrolled.dy, n: Math.random() }, zoom: null, cam: "glide" }, 980);
      if (f.box) {
        const editing = step.action === "fill" || step.action === "select";
        const c = { x: f.box.x + f.box.w * (editing ? Math.min(0.5, 0.05 / f.box.w) : 0.5), y: f.box.y + f.box.h * 0.55 };
        lastCursor.current = c;
        // Small targets get a closer look and the camera lands on them with a bounce; large ones only a nudge.
        target = camFor(f.box);
        await p({ cursor: c, spot: f.box, zoom: target, cam: held ? "pan" : target.z >= 1.3 ? "spring" : "glide" }, held ? 720 : target.z >= 1.3 ? 900 : 760);
        if (step.action === "hover") await p({ halo: true }, 800);
        else {
          // The press lands: the pointer and the control give, the camera takes the hit, and everything springs back.
          await p({ down: true, ripple: Date.now(), cam: "kick", kick: true }, 120);
          await p({ down: false, cam: "release", kick: false }, 300);
        }
        if (step.action === "fill") {
          const { text } = typedRef.current(step);
          await p({ typed: "" }, 140);
          for (let n = 1; n <= text.length; n++) await p({ typed: text.slice(0, n) }, Math.min(55, 1300 / text.length));
          await p({}, 380);
        }
        if (step.action === "select") await p({ option: typedRef.current(step).text }, 800);
      }
      if (step.action === "press") {
        await p({ keycap: step.key ?? "Enter" }, 240);
        await p({ keyDown: true, cam: "kick", kick: true }, 150);
        await p({ keyDown: false, cam: "release", kick: false }, 300);
      }
      // Arriving on another page slides it in; a change on the same page fades.
      moved = !!f.url && !!f.beforeUrl && f.url.split(/[?#]/)[0] !== f.beforeUrl.split(/[?#]/)[0];
      // Stay close when the next step happens on this same screen and nothing here needs the whole picture.
      const next = all[i + 1];
      const stay = through && !!target && !moved && !step.expect?.length && !!next?.step && !!next.box && next.step.action !== "goto" && next.result?.status !== "failed";
      await p({ showAfter: true, enter: moved ? "slide" : "fade", scroll: null, reached: !!f.scrolled, spot: null, halo: false, typed: null, option: null, keycap: null, zoom: stay ? target : null, cam: "glide" }, 620);
      if (stay) heldCam.current = target;
    }
    // Each check gets its own beat: long enough to read what was confirmed.
    if (step.expect?.length) await p({}, 260);
    // What a check saw further down the page is scrolled to before its mark lands, and the page comes back at the end.
    let on: View | null = null;
    const scrollTo = async (to: View | null) => {
      if ((to?.src ?? null) === (on?.src ?? null) || !f.after) return;
      await p({ scroll: { from: on?.src ?? f.after, to: to?.src ?? f.after, dx: (to?.dx ?? 0) - (on?.dx ?? 0), dy: (to?.dy ?? 0) - (on?.dy ?? 0), n: Math.random() } }, 980);
      on = to;
    };
    for (let k = 1; k <= (step.expect?.length ?? 0); k++) {
      await scrollTo(f.views[k - 1] ?? null);
      await p({ checks: k }, 880);
    }
    await scrollTo(null);
    await p({ settled: true, scroll: null }, 0);
  }, [framesRef, speedRef, typedRef]);

  /** Shows a frame at rest, without acting it out. */
  const show = useCallback((i: number) => {
    gen.current++;
    heldCam.current = null;
    setPlaying(false);
    goTo(i);
    setScene(rest(framesRef.current[i]));
  }, [framesRef, goTo]);

  /** Shows a frame and acts its step out once. */
  const select = useCallback(async (i: number) => {
    const all = framesRef.current;
    if (i < 0 || i >= all.length) return;
    const g = ++gen.current;
    heldCam.current = null;
    setPlaying(false);
    setFinale(false);
    goTo(i);
    if (i === 0) return setScene(rest(all[0]));
    try {
      await act(i, g);
    } catch (e) {
      if (e !== CANCEL) throw e;
    }
  }, [act, framesRef, goTo]);

  const playFrom = useCallback(async (from: number, celebrate = from <= 0) => {
    const all = framesRef.current;
    const g = ++gen.current;
    heldCam.current = null;
    const hold = (ms: number) => new Promise<void>((r, no) => setTimeout(() => (gen.current === g ? r() : no(CANCEL)), (ms * PACE) / speedRef.current));
    setPlaying(true);
    try {
      for (let k = Math.max(0, from); k < all.length; k++) {
        goTo(k);
        if (k === 0) (setScene(rest(all[0])), await hold(900));
        else await act(k, g, true);
        if (all[k].result?.status === "failed") break;
        // Close on a target and about to sweep to the next: keep the pace up.
        await hold(k === all.length - 1 ? 0 : heldCam.current ? 480 : 1150);
      }
    } catch (e) {
      if (e !== CANCEL) throw e;
      return;
    }
    if (gen.current !== g) return;
    setPlaying(false);
    // The whole journey was just watched from the start and nothing failed: say so.
    if (celebrate && all.length > 1 && !all.some((f) => f.result?.status === "failed" || !f.after)) {
      setFinale(true);
      setTimeout(() => setFinale(false), 3400);
    }
  }, [act, framesRef, goTo, speedRef]);

  // A journey introduces itself the first time it is opened; after that it waits where it starts.
  const loaded = !!doc && !!ed.detail;
  useEffect(() => {
    if (!loaded) return;
    const all = framesRef.current;
    const key = `sb-seen:${id}`;
    const seen = remembered(key, "", "session") === "1";
    remember(key, "1", "session");
    if (query.get("record") === "1") {
      // A brand-new journey opens straight into recording.
      setQuery({ record: null });
      show(0);
      if (canEdit) record(0);
    } else if (!seen && all.length > 1 && all[0].after && !reducedMotion()) void playFrom(0);
    else show(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  useEffect(() => () => void gen.current++, []);
  // A transition into this page waits for the first picture, so the card grows into something real.
  useEffect(() => {
    lastStory.id = id;
    if (ed.loadError) return pageReady();
    if (!loaded) return;
    const first = framesRef.current[0]?.after;
    // A new journey arriving to be recorded: the live page is what is being waited for, and it says so itself (Stage).
    if (!first && arriving.journey === id) return;
    if (!first) return pageReady();
    const im = new Image();
    im.src = first;
    void im.decode().then(() => rememberSize(im), pageReady);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, ed.loadError]);
  const firstPicture = frames[0]?.after;
  const firstPictureReady = !!firstPicture && !!pictureSizes[firstPicture];
  useLayoutEffect(() => {
    if (loaded && firstPictureReady) pageReady();
  }, [loaded, firstPictureReady]);
  useEffect(() => {
    for (const { after } of frames) {
      if (!after) continue;
      const im = new Image();
      im.src = after;
      void im.decode().then(() => rememberSize(im), () => {});
    }
  }, [frames, rememberSize]);
  // An edit, an undo or a delete moves the selection without playback: come to rest on the new frame.
  useEffect(() => {
    if (sceneFor.current === ed.selected) return;
    sceneFor.current = ed.selected;
    gen.current++;
    setPlaying(false);
    setScene(rest(framesRef.current.find((f) => (f.step?.id ?? "start") === ed.selected)));
  }, [ed.selected, framesRef]);

  // ---- recording by using the app ------------------------------------------------------------------
  const { query } = useLocation();
  const [tool, setToolState] = useState<Tool>("interact");
  const startLive = ed.startLive;
  const record = useCallback((afterSteps: number) => {
    gen.current++;
    setPlaying(false);
    touched.current = true;
    setToolState("interact");
    void startLive(afterSteps);
  }, [startLive]);
  /** In the live page, "check" asks the Studio to pick what is pointed at instead of clicking it. */
  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    ed.setPicked(null);
    if (ed.liveRef.current?.status === "live") {
      if (t === "check") socket.send({ t: "mode", mode: "pick", purpose: "check" });
      else if (ed.liveRef.current.mode === "pick") socket.send({ t: "mode", mode: "record" });
    }
  }, [ed]);

  // ---- running ----------------------------------------------------------------------------------
  const [autoRun, setAutoRun] = useState(() => remembered("sb-autorun", "1") === "1");
  const replayFrom = useRef<number | null>(null);
  const awaitingPictures = useRef(false);
  const lastAuto = useRef<Journey | null>(null);
  const edRun = ed.run;
  const [starting, setStarting] = useState(false);
  const ranDoc = useRef<Journey | null>(null);
  const docRef = useLatest(doc);
  const startRun = useCallback((from = 0, quick = false) => {
    gen.current++;
    setPlaying(false);
    replayFrom.current = from;
    ranDoc.current = docRef.current;
    setStarting(true);
    void edRun(undefined, quick);
  }, [docRef, edRun]);
  // "Starting" covers the moment between asking for a run and the Studio reporting it; give up if it never does.
  useEffect(() => {
    if (!starting) return;
    if (running) return setStarting(false);
    const t = setTimeout(() => setStarting(false), 6000);
    return () => clearTimeout(t);
  }, [running, starting]);

  // When a run ends its pictures arrive a moment later; then replay from the step that changed.
  const wasRunning = useRef(false);
  /** Between a run ending and its replay starting. Anything the person does in that moment wins over the replay. */
  const [settling, setSettling] = useState(false);
  const replayGen = useRef(0);
  useEffect(() => {
    if (!settling) return;
    const t = setTimeout(() => setSettling(false), 5000);
    return () => clearTimeout(t);
  }, [settling]);
  useEffect(() => {
    if (wasRunning.current && !running) {
      awaitingPictures.current = true;
      replayGen.current = gen.current;
      setSettling(true);
      // The pictures now belong to the journey as it was run, without waiting to read the run back.
      if (ranDoc.current) setBaseline(ranDoc.current);
      ranDoc.current = null;
      void loadMaps();
    }
    wasRunning.current = running;
  }, [loadMaps, running]);
  useEffect(() => {
    if (!awaitingPictures.current || running) return;
    awaitingPictures.current = false;
    const from = replayFrom.current ?? 0;
    replayFrom.current = null;
    // Let the frames settle on the new pictures before acting on them.
    const t = setTimeout(() => {
      setSettling(false);
      if (gen.current !== replayGen.current) return;
      const all = framesRef.current;
      const failedAt = all.findIndex((f) => f.result?.status === "failed");
      if (failedAt >= 0 && failedAt <= from) show(failedAt);
      // A run that just passed earns its finale, wherever the replay starts.
      else void playFrom(Math.min(from, all.length - 1), true);
    }, 80);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ed.shots]);

  // ---- pointing at the picture ------------------------------------------------------------------
  const [hover, setHover] = useState<Hit | null>(null);
  const [pick, setPick] = useState<(Hit & Point) | null>(null);
  const [typing, setTyping] = useState<string | null>(null);

  const [commenting, setCommenting] = useState(false);
  /** A comment being written. It sits at a point; `mark` is the box, ellipse or arrow drawn for it, when one was. */
  const [draft, setDraft] = useState<(Point & { body: string; kind: Thread["kind"]; mark?: Mark; label?: string; above?: boolean }) | null>(null);
  const [shape, setShape] = useState<Mark["kind"]>("pin");
  const [drawing, setDrawing] = useState<Mark | null>(null);
  const drawFrom = useRef<Point | null>(null);
  const drew = useRef(false);
  const [openPin, setOpenPin] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  /** Pointing at a check, in the bar or on the picture, shows exactly what it confirmed. `peek` does the same for the step's own target. */
  const [focusCheck, setFocusCheck] = useState<{ i: number; n: number; here?: boolean } | null>(null);
  const [peek, setPeek] = useState(false);
  const focusSeq = useRef(0);
  /** `here`: pointed at on the picture itself. The camera then stays put, or the thing would slide out from under the pointer. */
  const focusOn = (i: number, here = false) => setFocusCheck((f) => (f?.i === i ? f : { i, here, n: ++focusSeq.current + Math.floor(Math.random() * 4) * 4 + Math.floor(Math.random() * 4) }));
  useEffect(() => (setFocusCheck(null), setPeek(false)), [ed.selected, playing]);
  /** Draws the eye to the picture: "this is where you click". */
  const [nudge, setNudge] = useState(0);
  const nudgeNow = () => setNudge(Date.now());
  const screen = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const frame = frames[at];
  const calm = scene.settled && !playing && !pick && !draft;
  const pointedView = calm && focusCheck ? frame?.views[focusCheck.i] ?? null : null;
  const scrollNow: Scroll | null = scene.scroll ?? (pointedView && frame?.after ? { from: frame.after, to: pointedView.src, dx: pointedView.dx, dy: pointedView.dy, n: focusCheck!.n } : null);
  /** Typing and ticking are pointed out after the action. A click is pointed out on the picture it acted on. */
  const peekBefore = peek && calm && !!frame?.before && !!frame.box && !(frame.step && ["fill", "select", "check", "uncheck"].includes(frame.step.action));
  const beforePicture = frame && (scene.reached ? frame.scrolled?.src ?? frame.before : frame.before);
  const shownNow = scrollNow?.to ?? (peekBefore ? frame?.scrolled?.src ?? frame?.before : null) ??
    (scene.showAfter ? frame?.after ?? beforePicture : beforePicture ?? frame?.after) ?? null;
  // A failed run can bring its own picture while the rest of the journey still shows the saved captures.
  const shownViewportId = run && shownNow?.startsWith(files.run(run.id, "")) ? run.viewport : viewportId;
  const shownViewport = shownViewportId === viewportId ? viewport : project.viewports.find((v) => v.id === shownViewportId);
  const configuredRatio = viewportRatio(shownViewport);
  const pictureSize = shownNow ? pictureSizes[shownNow] : undefined;
  const ar = pictureSize ? pictureSize.width / pictureSize.height : configuredRatio;
  const hasPicture = !!pictureSize && shownNow === frame?.after;
  const recordedWidth = shownViewport?.width && shownViewport.height
    ? ((ar > 1) === (configuredRatio > 1) ? shownViewport.width : shownViewport.height)
    : Infinity;
  const maxWidth = Math.min(recordedWidth, pictureSize?.width ?? Infinity);
  const openThreads = useMemo(() => ed.threads.filter((t) => t.status === "open"), [ed.threads]);
  const pins = openThreads.filter((t) => (t.step ?? null) === (frame?.step?.id ?? null));
  const threadCount = (stepId: string | null) => openThreads.filter((t) => (t.step ?? null) === stepId).length;
  const pointable = hasPicture && !!frame?.map && scene.settled && !playing && !running && !settling && !frame.stale && canEdit && !commenting;

  // A change made here is written at once rather than after the editor's usual pause, so its run can start.
  const flush = ed.flush;
  useEffect(() => {
    if (autoRun && touched.current && ed.save === "dirty" && !live) void flush();
  }, [autoRun, ed.save, flush, live, doc]);

  // Auto-run: an edit made here re-runs the journey, so the pictures never lag behind the steps.
  useEffect(() => {
    if (!autoRun || !touched.current || running || live || viewingOld || ios || !doc || firstChanged === null || firstChanged > doc.steps.length) return;
    if (ed.save !== "saved" || pick || draft || lastAuto.current === doc) return;
    const t = setTimeout(() => {
      lastAuto.current = doc;
      startRun(firstChanged, true);
    }, 120);
    return () => clearTimeout(t);
  }, [autoRun, doc, draft, ed.save, firstChanged, ios, live, pick, running, startRun, viewingOld]);
  const queued = autoRun && touched.current && !ios && !live && !!doc && firstChanged !== null && firstChanged <= doc.steps.length && !running && lastAuto.current !== doc;
  const waitingForRun = queued || ((starting || settling) && !running);

  const pointOf = (e: React.MouseEvent): Point | null => {
    if (!world.current) return null;
    const r = world.current.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const hitAt = (p: Point): Hit | null => {
    const map = frame?.map;
    if (!map) return null;
    // With a dialog open, what is behind it cannot be used, so it cannot be pointed at.
    const a = map.act.filter((e) => (!map.layer || e.inLayer) && inside(e.box, p)).sort((x, y) => area(x.box) - area(y.box))[0] ?? null;
    const s = map.see.filter((e) => inside(e.box, p)).sort((x, y) => area(x.box) - area(y.box))[0] ?? null;
    return a || s ? { act: a, see: s } : null;
  };
  /** The box to outline: the phrase when it is a small part of a large control, otherwise the control. */
  const focusBox = (h: Hit) => (h.act && h.see && area(h.see.box) < area(h.act.box) * 0.35 ? h.see.box : (h.act ?? h.see)!.box);

  const onMove = (e: React.MouseEvent) => {
    if (!pointable || pick || draft) return void (hover && setHover(null));
    const p = pointOf(e);
    const h = p && hitAt(p);
    if ((h?.act ?? null) !== (hover?.act ?? null) || (h?.see ?? null) !== (hover?.see ?? null)) setHover(h ?? null);
  };
  // Drawing a box, an ellipse or an arrow for a comment: press, drag, let go. A press with no drag is still a pin.
  const unit = (n: number) => Math.min(1, Math.max(0, n));
  const onDrawStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasPicture || !commenting || draft || shape === "pin" || e.button !== 0 || (e.target as HTMLElement).closest(".sb-pop, .sb-pin, .sb-hint")) return;
    const p = pointOf(e);
    if (!p) return;
    gen.current++;
    setPlaying(false);
    setScene(rest(frame));
    drawFrom.current = p;
    drew.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onDraw = (e: React.PointerEvent) => {
    const from = drawFrom.current, to = pointOf(e);
    if (!from || !to || shape === "pin") return;
    const x = unit(to.x), y = unit(to.y);
    if (Math.hypot(x - from.x, y - from.y) < 0.012) return;
    drew.current = true;
    setDrawing(shape === "arrow" ? { kind: "arrow", x: from.x, y: from.y, x2: x, y2: y } : { kind: shape, x: Math.min(from.x, x), y: Math.min(from.y, y), w: Math.abs(x - from.x), h: Math.abs(y - from.y) });
  };
  const onDrawEnd = () => {
    const m = drawing;
    drawFrom.current = null;
    setDrawing(null);
    if (!m || m.kind === "pin") return;
    // The words go beside the shape, on the side with room, never on top of it.
    const bottom = m.kind === "arrow" ? m.y : m.y + m.h, above = bottom > 0.55;
    setDraft({ x: m.kind === "arrow" ? m.x : m.x + m.w / 2, y: m.kind === "arrow" || above ? m.y : bottom, above, body: "", kind: "design", mark: m });
  };
  const onClick = (e: React.MouseEvent) => {
    const p = pointOf(e);
    // The click that ends a drag belongs to the drawing.
    if (drew.current) return void (drew.current = false);
    if (!p || (!canEdit && !canComment)) return;
    if (pick || draft || openPin) return void (setPick(null), setDraft(null), setOpenPin(null), setTyping(null));
    // Someone who may only comment points at the picture for that and nothing else.
    if (!canEdit && !commenting) return;
    gen.current++;
    setPlaying(false);
    setScene(rest(frame));
    const h = pointable ? hitAt(p) : null;
    setHover(null);
    if (!hasPicture) return;
    if (commenting || !h) return setDraft({ ...p, body: "", kind: "design" });
    setTyping(h.act?.editable && !h.act.disabled ? "" : null);
    setPick({ ...h, ...p });
  };

  const edit = () => {
    touched.current = true;
    setPick(null);
    setTyping(null);
  };
  const addStep = (step: Omit<Step, "id">) => {
    edit();
    ed.insertStep(step, at);
  };
  const addCheck = (check: Omit<Check, "id">) => {
    edit();
    if (frame?.step) ed.addCheck(frame.step.id, check);
    else ed.insertStep({ action: "expect", expect: [{ ...check, id: newId() } as Check] }, 0, "Add check");
  };
  /** What is pointed at, by its declared name when the page it is on declares it. */
  const named = (locators: Locator[]): Locator | undefined => {
    const here = frame?.url ? routeOf(frame.url) : null;
    // With a dialog or menu open, the names are that dialog's. Otherwise the page's own come before app-wide ones.
    const on = (l?: { name?: string | null } | null) => (l ? l.name?.trim().toLowerCase() || "?" : "");
    // A definition's title may hold a star where the dialog's own carries what it is about ("Cook: *").
    const fits = (wanted: string, name: string) => wanted === name || (wanted.includes("*") && new RegExp("^" + wanted.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".+") + "$").test(name));
    const wild = (r: string | null) => Number(!r || /[:*]/.test(r));
    for (const p of [...(declared.data?.pages ?? [])].sort((x, y) => wild(x.route) - wild(y.route))) {
      if (!fits(on(p.layer), on(frame?.map?.layer)) || (p.route && here && !routeMatches(p.route, here))) continue;
      for (const e of p.elements) if (locators.some((l) => same({ ...l, ref: undefined }, e.locator))) return { ...e.locator, ref: `${p.id}.${e.id}` };
    }
    return locators[0];
  };
  /**
   * What pointing at something offers, in three parts: what can be done with it, what can be checked about it, and
   * the rest. Each thing to check is one line with both of its states: the one the picture shows (a check added from
   * it starts out true) and its opposite (for writing down what the page should do when it is wrong; that check
   * fails until the app is put right).
   */
  const offers = (h: Hit & Point): { acts: Offer[]; checks: Fact[]; more: Offer[] } => {
    const acts: Offer[] = [], checks: Fact[] = [], more: Offer[] = [];
    const a = h.act;
    const target = a ? named(a.locators) : undefined;
    const q = (s: string) => <b>“{s.length > 38 ? s.slice(0, 36) + "…" : s}”</b>;
    const next = doc?.steps[at];
    // Pointing at a phrase inside a larger control: say which control the actions are for.
    const it = a && h.see && focusBox(h) === h.see.box ? <b>{a.name || "the control around it"}</b> : "it";
    if (a && target && !a.disabled) {
      if (a.options) for (const o of a.options.slice(0, 8)) acts.push({ key: "opt" + o, glyph: "select", tone: "act", label: <>Choose {q(o)}</>, run: () => addStep({ action: "select", target, value: o }) });
      else if (a.checked !== null && a.role === "checkbox") acts.push({ key: "tick", glyph: a.checked ? "uncheck" : "check", tone: "act", label: a.checked ? <>Untick {it}</> : <>Tick {it}</>, run: () => addStep({ action: a.checked ? "uncheck" : "check", target }) });
      else if (!a.editable) acts.push({ key: "click", glyph: "click", tone: "act", label: <>Click {it}</>, run: () => addStep({ action: "click", target }) });
      if (!a.editable && !a.options) acts.push({ key: "hover", glyph: "hover", tone: "act", label: <>Hover over {it}</>, run: () => addStep({ action: "hover", target }) });
    }
    const text = h.see?.text || (a && !a.editable ? a.text : "");
    if (text) checks.push({ key: "text", label: q(text), now: { word: "there", run: () => addCheck({ type: "text", text }) }, other: { word: "not there", run: () => addCheck({ type: "absent", text }) } });
    if (a && target && a.editable && a.value) checks.push({ key: "value", label: <>Contains {q(a.value)}</>, now: { word: "yes", run: () => addCheck({ type: "value", target, value: a.value! }) } });
    if (a && target) checks.push({ key: "visible", label: "On the page", now: { word: "showing", run: () => addCheck({ type: "visible", target }) }, other: { word: "gone", run: () => addCheck({ type: "hidden", target }) } });
    if (a && target) {
      const on = { word: "enabled", run: () => addCheck({ type: "enabled", target }) }, off = { word: "disabled", run: () => addCheck({ type: "disabled", target }) };
      checks.push({ key: "usable", label: "Can be used", now: a.disabled ? off : on, other: a.disabled ? on : off });
    }
    if (a && target && next?.target && !same(next.target, target)) more.push({ key: "retarget", glyph: next.action, tone: "act", label: <>Make step {at + 1} use this instead of <b>{locatorName(next.target)}</b></>, run: () => (edit(), ed.updateStep(next.id, { target }, "Change target")) });
    more.push({ key: "say", glyph: "comment", tone: "say", label: "Comment here", run: () => (setDraft({ x: h.x, y: h.y, body: "", kind: "design" }), setPick(null), setTyping(null)) });
    return { acts, checks, more };
  };
  const submitTyping = (value: string) => {
    const target = pick?.act ? named(pick.act.locators) : undefined;
    if (target && value) addStep({ action: "fill", target, value });
  };

  const post = async () => {
    if (!draft?.body.trim() || !frame) return;
    try {
      const label = draft.label?.trim();
      await api.createThread({ journey: id, step: frame.step?.id ?? null, run: null, mark: { ...(draft.mark ?? { kind: "pin", x: draft.x, y: draft.y }), ...(label ? { label } : {}) }, body: draft.body.trim(), kind: draft.kind, viewport: ed.shots.viewport ?? doc?.viewport ?? "" });
      setDraft(null);
      setCommenting(false);
      ed.loadThreads();
      toast("Comment pinned.", { tone: "success" });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };

  // ---- the side sheet: starting data, run history, threads, one step's details ----------------------
  type Sheet = "start" | "runs" | "threads" | "step";
  const [sheet, setSheet] = useState<Sheet | null>(query.get("thread") ? "threads" : null);
  const [threadId, setThreadIdState] = useState<string | null>(query.get("thread"));
  const [compare, setCompare] = useState<CompareView>(null);
  const [dialog, setDialog] = useState<null | "code" | "file" | "move" | "branch" | "keys">(null);
  const setThreadId = useCallback((tid: string | null) => {
    setThreadIdState(tid);
    setQuery({ thread: tid });
  }, []);
  const openSheet = (next: Sheet | null) => {
    // Whatever is changed in a sheet is a change made here: it re-runs like any other.
    if (next === "start" || next === "step") touched.current = true;
    setSheet((now) => (now === next ? null : next));
    if (next !== "threads") (setThreadId(null), setCompare(null));
  };
  const openThread = sheet === "threads" ? ed.threads.find((t) => t.id === threadId) ?? null : null;
  const duplicate = async (upTo?: number, name?: string) => {
    await ed.flush();
    try {
      const d = await api.duplicate(id, { upTo, name });
      navigate(`/s/${d.id}`);
      toast(upTo === undefined ? "Duplicated. You are on the copy." : "Branched. Record or click what happens instead from here.", { tone: "success" });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const removeJourney = async () => {
    try {
      const { token } = await api.remove(id);
      navigate("/");
      toast(`Deleted “${doc?.name}”.`, { action: { label: "Undo", run: () => void api.restore(token).then((d) => navigate(`/s/${d.id}`)) } });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };

  const share = async () => {
    await ed.flush();
    const a = document.createElement("a");
    a.href = `/api/journey/share?id=${encodeURIComponent(id)}`;
    a.download = "";
    a.click();
    toast("Saved a single file anyone can open: it plays the journey and collects their comments for you to paste back here.", { tone: "success" });
  };

  /** Comments copied out of a shared file come back as ordinary threads, pinned where they were made. */
  const importFeedback = async (text: string) => {
    const PREFIX = "journey-studio-feedback:";
    const start = text.indexOf(PREFIX);
    if (start < 0) return false;
    try {
      const data = JSON.parse(decodeURIComponent(escape(atob(text.slice(start + PREFIX.length).trim().split(/\s/)[0])))) as { journey: string; name: string; from: string; comments: { step: string; x: number; y: number; body: string }[] };
      if (data.journey !== id) return (toast(`That feedback is for “${data.name}”. Open that journey and paste it there.`, { tone: "warn" }), true);
      const known = new Set(["start", ...(doc?.steps.map((x) => x.id) ?? [])]);
      for (const c of data.comments)
        await api.createThread({ journey: id, step: c.step === "start" || !known.has(c.step) ? null : c.step, run: null, mark: { kind: "pin", x: c.x, y: c.y }, body: `${c.body}\n\n(${data.from}, from a shared file)`, kind: "design", viewport: ed.shots.viewport ?? doc?.viewport ?? "" });
      ed.loadThreads();
      toast(`Added ${plural(data.comments.length, "comment")} from ${data.from}.`, { tone: "success" });
    } catch {
      toast("That does not look like feedback copied from a shared journey file.", { tone: "error" });
    }
    return true;
  };
  const importRef = useLatest(importFeedback);
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text.includes("journey-studio-feedback:") || !canComment) return;
      e.preventDefault();
      void importRef.current(text);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [canComment, importRef]);

  const [reply, setReply] = useState("");
  useEffect(() => setReply(""), [openPin]);
  const answer = async (t: Thread) => {
    if (!reply.trim()) return;
    try {
      await api.comment(t.id, reply.trim());
      setReply("");
      ed.loadThreads();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const resolve = async (t: Thread) => {
    try {
      if (reply.trim()) await api.comment(t.id, reply.trim());
      await api.patchThread(t.id, { status: "resolved" });
      setOpenPin(null);
      ed.loadThreads();
      toast(`Resolved #${t.n}.`, { tone: "success", action: { label: "Undo", run: () => void api.patchThread(t.id, { status: "open" }).then(() => ed.loadThreads()) } });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };

  // ---- editing steps ----------------------------------------------------------------------------
  const step = frame?.step ?? null;
  const touch = () => void (touched.current = true);
  const patchStep = (patch: Partial<Step>, label: string) => {
    if (!step) return;
    touch();
    ed.updateStep(step.id, patch, label);
  };
  const removeStep = (s: Step) => (touch(), ed.removeStep(s.id));
  const moveStep = (from: number, to: number) => {
    if (!doc || from < 0 || to < 0 || to >= doc.steps.length || from === to) return;
    touch();
    ed.moveStep(from, to);
  };
  const undo = () => (touch(), ed.undo());
  const redo = () => (touch(), ed.redo());

  const rail = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const startDrag = (e: React.PointerEvent, from: number) => {
    if (!canEdit) return;
    e.preventDefault();
    e.stopPropagation();
    const rows = [...(rail.current?.querySelectorAll<HTMLElement>("[data-step]") ?? [])];
    const mids = rows.map((r) => r.getBoundingClientRect()).map((r) => r.top + r.height / 2);
    let over = from;
    setDrag({ from, over });
    const move = (ev: PointerEvent) => {
      over = mids.filter((m) => ev.clientY > m).length;
      setDrag({ from, over });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      moveStep(from, over > from ? over - 1 : over);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  useEffect(() => {
    rail.current?.children[at]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [at]);
  useEffect(() => setRenaming(false), [ed.selected]);

  // One highlight glides to the selected card. It is placed without motion first, then allowed to move.
  const glow = useRef<HTMLLIElement>(null);
  const [glowReady, setGlowReady] = useState(false);
  useLayoutEffect(() => {
    const list = rail.current, g = glow.current;
    if (!list || !g) return;
    const place = () => {
      const on = list.children[at] as HTMLElement | undefined;
      g.style.setProperty("--on", on ? "1" : "0");
      if (on) (g.style.setProperty("--y", `${on.offsetTop}px`), g.style.setProperty("--h", `${on.offsetHeight}px`));
    };
    place();
    const ro = new ResizeObserver(place);
    for (const c of list.children) if (c !== g) ro.observe(c);
    const t = requestAnimationFrame(() => setGlowReady(true));
    return () => (ro.disconnect(), cancelAnimationFrame(t));
  }, [at, frames.length, live, !!doc && !!ed.detail]);

  // The sheet leaves the way it came, so the picture never jumps.
  const [sheetShown, setSheetShown] = useState<typeof sheet>(sheet);
  useEffect(() => {
    if (sheet) return setSheetShown(sheet);
    const t = setTimeout(() => setSheetShown(null), reducedMotion() ? 0 : 230);
    return () => clearTimeout(t);
  }, [sheet]);

  /** What is on stage right now, and what was there just before it: one fades in over the other. */
  const shownRef = useRef<{ now: string | null; before: string | null }>({ now: null, before: null });
  if (shownRef.current.now !== shownNow) shownRef.current = { now: shownNow, before: shownRef.current.now };

  // Motion blur. A sweep across the picture, or a page sliding in, smears along its direction of travel and
  // sharpens as it lands. The blur lives in two SVG filters whose strength is driven frame by frame.
  const blurs = useRef<SVGSVGElement>(null);
  const camWas = useRef<Cam | null>(null);
  useEffect(() => {
    const now = scene.zoom, was = camWas.current;
    camWas.current = now;
    const el = world.current, fe = blurs.current?.querySelector("#sb-mblur feGaussianBlur");
    if (scene.cam !== "pan" || !now || !was || !el || !fe || reducedMotion()) return;
    const a = camShift(was), b = camShift(now);
    const dx = (b.x - a.x) * el.clientWidth, dy = (b.y - a.y) * el.clientHeight, far = Math.hypot(dx, dy);
    if (far < 60) return;
    const peak = Math.min(18, far / 13), ms = (620 * PACE) / speedRef.current, t0 = performance.now();
    let raf = 0;
    el.style.filter = "url(#sb-mblur)";
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      // Fastest in the middle of the sweep, still at both ends.
      const v = Math.sin(Math.PI * k) ** 1.4 * peak;
      fe.setAttribute("stdDeviation", `${((v * Math.abs(dx)) / far).toFixed(2)} ${((v * Math.abs(dy)) / far).toFixed(2)}`);
      if (k < 1) raf = requestAnimationFrame(tick);
      else el.style.filter = "";
    };
    raf = requestAnimationFrame(tick);
    return () => (cancelAnimationFrame(raf), void (el.style.filter = ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene.zoom, scene.cam]);
  const sliding = scene.showAfter && scene.enter === "slide" && !scene.settled;
  useEffect(() => {
    const img = world.current?.querySelector<HTMLElement>(".sb-after"), fe = blurs.current?.querySelector("#sb-mblur-x feGaussianBlur");
    if (!sliding || !img || !fe || reducedMotion()) return;
    const ms = (420 * PACE) / speedRef.current, t0 = performance.now();
    let raf = 0;
    img.style.filter = "url(#sb-mblur-x)";
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      fe.setAttribute("stdDeviation", `${(22 * (1 - k) ** 2).toFixed(2)} 0`);
      if (k < 1) raf = requestAnimationFrame(tick);
      else img.style.filter = "";
    };
    raf = requestAnimationFrame(tick);
    return () => (cancelAnimationFrame(raf), void (img.style.filter = ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sliding]);

  const streak = useMemo(() => {
    let n = 0;
    for (const r of ed.runs) {
      if (r.status === "cancelled" || r.status === "running" || r.status === "queued") continue;
      if (r.status !== "passed") break;
      n++;
    }
    return n;
  }, [ed.runs]);

  /** Keyboard navigation moves the selection, not the focus: drop the ring left on a card clicked earlier. */
  const unfocus = () => {
    const el = document.activeElement as HTMLElement | null;
    if (el?.matches(".sb-card-body, .sb-ticks button")) el.blur();
  };
  const overlay = !!pick || !!draft;
  useHotkeys({
    ArrowRight: (e) => (e.preventDefault(), unfocus(), void select(Math.min(frames.length - 1, at + 1))),
    ArrowLeft: (e) => (e.preventDefault(), unfocus(), show(Math.max(0, at - 1))),
    ArrowDown: (e) => (e.preventDefault(), unfocus(), void select(Math.min(frames.length - 1, at + 1))),
    ArrowUp: (e) => (e.preventDefault(), unfocus(), show(Math.max(0, at - 1))),
    "alt+ArrowUp": (e) => (e.preventDefault(), canEdit && moveStep(at - 1, at - 2)),
    "alt+ArrowDown": (e) => (e.preventDefault(), canEdit && moveStep(at - 1, at)),
    " ": (e) => (e.preventDefault(), unfocus(), playing ? show(at) : void playFrom(at >= frames.length - 1 ? 0 : at)),
    r: () => void select(at),
    c: () => canComment && setCommenting((v) => !v),
    e: () => void ed.flush().then(() => navigate(`/j/${id}`)),
    Backspace: () => canEdit && step && removeStep(step),
    Delete: () => canEdit && step && removeStep(step),
    "mod+d": (e) => canEdit && step && (e.preventDefault(), touch(), ed.duplicateStep(step.id)),
    "mod+z": (e) => (e.preventDefault(), canEdit && undo()),
    "mod+shift+z": (e) => (e.preventDefault(), canEdit && redo()),
    "mod+s": (e) => (e.preventDefault(), void ed.flush().then(() => toast("Saved. Journeys save as you work."))),
    "mod+Enter": (e) => (e.preventDefault(), canEdit && !running && startRun(0)),
    Escape: () => (commenting ? setCommenting(false) : openPin ? setOpenPin(null) : playing && show(at)),
    "?": () => setDialog("keys"),
    "shift+?": () => setDialog("keys"),
  }, !overlay && !live && !dialog);
  useHotkeys({ Escape: () => (setPick(null), setDraft(null), setTyping(null)) }, overlay);
  useHotkeys({
    "mod+.": (e) => (e.preventDefault(), ed.stopLive()),
    c: () => ed.live?.status === "live" && setTool(tool === "check" ? "interact" : "check"),
    Escape: () => tool !== "interact" && setTool("interact"),
    "mod+z": (e) => (e.preventDefault(), canEdit && undo()),
  }, live);

  const stageTakenOver = live || !!compare || !!openThread;
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = screen.current;
    if (!el) return;
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      setStageSize((size) => size.width === width && size.height === height ? size : { width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [loaded, stageTakenOver]);

  if (ed.loadError) return <div className="page"><Empty title="This journey could not be opened" action={<Button onClick={() => navigate("/")}>Back to all journeys</Button>}>{ed.loadError}</Empty></div>;
  if (!doc || !ed.detail || !frame) return <div className="page-loading"><span className="spinner is-lg" /></div>;

  // A step with no picture of its own yet, while its picture is being taken: the one before it stands in, being scanned.
  const awaited = !frame.after && !!frame.before && (running || waitingForRun);
  const retaking = ((frame.stale && !!frame.after) || awaited) && (running || waitingForRun);
  const seenBox = (i: number) => frame.views[i]?.box ?? frame.checkBoxes[i] ?? null;
  const viewNow = scrollNow && scrollNow.to !== frame.after ? scrollNow.to : null;
  const focusBoxNow = !calm ? null : focusCheck ? seenBox(focusCheck.i) : peek ? frame.box : null;
  const focused = !!focusBoxNow;
  const shift = camShift(focusBoxNow && !(focusCheck?.here && calm) ? camFor(focusBoxNow) : scene.zoom, scene.kick);
  const crumbs = id.split("/").slice(0, -1);
  const checkCount = doc.steps.reduce((n, x) => n + (x.expect?.length ?? 0), 0);
  const failed = frame.result?.status === "failed";
  const typed = step ? typedText(step) : null;
  const shownUrl = scene.urlTyped ?? (scene.showAfter ? frame.url : frame.beforeUrl) ?? doc.start;
  // How each thing this step checked is drawn, worked out from all of them together so that no two marks touch.
  const stageW = stageSize.width;
  const seenMarks = (() => {
    const checks = frame?.step?.expect ?? [];
    // Only marks on the same picture are neighbours.
    const home = (i: number) => frame?.views[i]?.src ?? null;
    const boxes = checks.map((_, i) => seenBox(i));
    const w = stageW || 1000, h = stageSize.height || w / ar;
    return boxes.map((b, i) => {
      if (!b) return null;
      const rest = boxes.filter((o, j): o is Box => !!o && j !== i && home(j) === home(i));
      // The ring stands off the thing by three pixels, or by less when a neighbour is closer than that, down to
      // just inside it: two rows of a list each keep a ring of their own.
      let gap = Infinity;
      for (const o of rest) {
        const dx = Math.max(o.x - (b.x + b.w), b.x - (o.x + o.w)) * w, dy = Math.max(o.y - (b.y + b.h), b.y - (o.y + o.h)) * h;
        // Only a neighbour beside it counts; one that holds it or is held by it is another matter.
        if (dx < 0 && dy < 0) continue;
        gap = Math.min(gap, Math.max(dx, dy));
      }
      const off = Math.max(-2, Math.min(3, gap / 2 - 2.5));
      // Rows of one list: stacked, as wide as each other, with nothing between them.
      const stacked = (o: Box) => Math.abs(o.x - b.x) * w < 6 && Math.abs(o.w - b.w) * w < 12 && Math.max(o.y - (b.y + b.h), b.y - (o.y + o.h)) * h < 8;
      const mates = boxes.map((o, j) => (o && home(j) === home(i) && (j === i || stacked(o)) ? j : -1)).filter((j) => j >= 0);
      const c = checks[i];
      return {
        off,
        row: mates.length > 1,
        rowAt: mates.indexOf(i),
        // Words on the page need no label repeating them, and neither does a row whose own text says what it is.
        words: c?.type !== "text" && mates.length < 2,
        others: rest,
      };
    });
  })();
  const urlCheckHeld = !!step?.expect?.some((c, i) => c.type === "url" && i < scene.checks) && !failed && !frame.stale;
  const urlFocus = calm && !!focusCheck && step?.expect?.[focusCheck.i]?.type === "url";
  /** The part of the address a check is about, set apart from the rest so it can be made bold and moved. */
  const shownText = shownUrl.replace(/^https?:\/\//, "");
  const urlWanted = urlCheckHeld || urlFocus ? step?.expect?.find((c, i) => c.type === "url" && (urlFocus ? i === focusCheck!.i : i < scene.checks))?.url ?? null : null;
  const urlAt = urlWanted ? shownText.indexOf(urlWanted) : -1;
  const urlParts = urlWanted && urlAt >= 0 ? [shownText.slice(0, urlAt), urlWanted, shownText.slice(urlAt + urlWanted.length)] : null;
  /** Which of the four ways of drawing the eye is used this time. It changes each time something is pointed at. */
  const fx = focusCheck ? focusCheck.n % 4 : 0;
  const fxKey = focusCheck ? `f${focusCheck.n}` : `h${scene.checks}`;
  const glyphOf = (s: Step | null): GlyphName => (s ? s.action : "start");
  const picture = (f: Frame) => (f.step && (f.step.action === "fill" || f.step.action === "select" || f.step.action === "check" || f.step.action === "uncheck") ? f.after ?? f.before : f.scrolled?.src ?? f.before ?? f.after);
  const current = firstChanged === null || firstChanged > doc.steps.length;
  const saveLabel = { saved: "Saved", dirty: "Saving…", saving: "Saving…", conflict: "Changed on disk", error: "Not saved" }[ed.save];
  const hoverBox = hover && !pick ? focusBox(hover) : null;
  const hoverIsPhrase = !!hover && (!hover.act || (!!hover.see && hoverBox === hover.see.box));
  const pickBox = pick ? focusBox(pick) : null;
  const pickIsPhrase = !!pick && (!pick.act || (!!pick.see && pickBox === pick.see.box));
  const pickName = pick ? (pickIsPhrase ? `“${pick.see!.text}”` : pick.act?.name || "") : "";
  const vars = Object.entries(setup?.provides ?? {});
  const stepMenu = (s: Step, i: number): MenuItem[] => [
    { label: "Play this step", icon: <RotateCw size={14} />, hint: "R", onSelect: () => void select(i + 1) },
    { label: "Details…", icon: <SlidersHorizontal size={14} />, onSelect: () => (show(i + 1), touch(), setSheet("step")) },
    { label: "Rename", icon: <Pencil size={14} />, onSelect: () => (show(i + 1), setTimeout(() => setRenaming(true), 0)), disabled: !canEdit },
    { label: "Record from here", icon: <span className="rec-dot" />, onSelect: () => record(i + 1), disabled: !canEdit || live },
    "divider",
    { label: "Move up", icon: <MoveUp size={14} />, hint: "⌥↑", onSelect: () => moveStep(i, i - 1), disabled: !canEdit || i === 0 },
    { label: "Move down", icon: <MoveDown size={14} />, hint: "⌥↓", onSelect: () => moveStep(i, i + 1), disabled: !canEdit || i === doc.steps.length - 1 },
    { label: "Duplicate", icon: <Copy size={14} />, hint: `${mod}D`, onSelect: () => (touch(), ed.duplicateStep(s.id)), disabled: !canEdit },
    { label: s.skip ? "Include in runs" : "Skip in runs", icon: <SkipForward size={14} />, onSelect: () => (touch(), ed.updateStep(s.id, { skip: !s.skip }, s.skip ? "Include step" : "Skip step")), disabled: !canEdit },
    { label: "New journey that branches here", icon: <GitBranch size={14} />, onSelect: () => (show(i + 1), setDialog("branch")), disabled: !canEdit },
    "divider",
    { label: "Delete", icon: <Trash2 size={14} />, hint: "⌫", danger: true, onSelect: () => removeStep(s), disabled: !canEdit },
  ];
  const openCount = openThreads.length;
  const isProven = (x: Step) => (x.expect?.length ?? 0) > 0 || x.action === "expect";
  const proven = doc.steps.filter(isProven).length;
  const unproven = doc.steps.findIndex((x) => !isProven(x));
  const celebrating = finale && run?.status === "passed" && current && checkCount > 0 && !pick && !draft && !openPin;

  /** The step as a sentence whose values can be changed in place. */
  const sentence = () => {
    if (!step) return <>Starts at <AddressInput className="sb-inline is-mono" aria-label="Starting address" value={doc.start} disabled={!canEdit} onCommit={(v) => v.trim() && (touch(), ed.change({ ...doc, start: v.trim() }, "Change start"))} /></>;
    if (renaming) return <span onBlur={() => setRenaming(false)}><CommitInput className="sb-inline is-wide" aria-label="Step name" autoFocus placeholder="Say what this step does, in your own words" value={step.label ?? ""} onCommit={(v) => patchStep({ label: v.trim() || undefined }, "Rename step")} /></span>;
    if (step.label || !canEdit) return <StepSentence step={step} vars={labels} />;
    const t = <b>{locatorName(step.target) || "…"}</b>;
    const literal = !/^\{\{.*\}\}$/.test(step.value ?? "");
    if (step.action === "fill" && literal) return <>Type <CommitInput className="sb-inline" aria-label="Text to type" value={step.value ?? ""} onCommit={(v) => patchStep({ value: v }, "Change text")} /> into {t}</>;
    if (step.action === "goto") return <>Go to <AddressInput className="sb-inline is-mono" aria-label="Address" value={step.url ?? ""} onCommit={(v) => patchStep({ url: v }, "Change address")} /></>;
    if (step.action === "press") return <>Press <CommitInput className="sb-inline is-key" aria-label="Key" value={step.key ?? ""} onCommit={(v) => v.trim() && patchStep({ key: v.trim() }, "Change key")} />{step.target ? <> in {t}</> : null}</>;
    return <StepSentence step={step} vars={labels} />;
  };

  return (
    <div className="sb" style={{ "--sb-speed": speed, "--sb-ar": fallbackRatio } as React.CSSProperties}>
      <Ambient src={stageTakenOver ? null : shownNow} />
      <svg ref={blurs} width="0" height="0" style={{ position: "absolute" }} aria-hidden>
        <filter id="sb-mblur" x="-6%" y="-6%" width="112%" height="112%" colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation="0 0" /></filter>
        <filter id="sb-mblur-x" x="-6%" y="0" width="112%" height="100%" colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation="0 0" /></filter>
      </svg>
      <header className="editor-bar">
        <nav className="crumbs" aria-label="Location">
          <button type="button" onClick={() => navigate("/", { morph: true })}>Journeys</button>
          {crumbs.map((c, i) => <span key={i}><ChevronRight size={13} />{c}</span>)}
          <ChevronRight size={13} />
        </nav>
        <CommitInput className="editor-name" aria-label="Journey name" value={doc.name} onCommit={ed.rename} disabled={!canEdit} />
        <span className={cx("save-state", `is-${ed.save}`)} title={ed.saveError ?? `Saved to ${ed.detail.file}`}>{saveLabel}</span>
        {viewingOld && run ? (
          <span className={cx("chip", `is-${run.status}`)}>
            Looking at run #{run.n} · {run.status} · {ago(run.startedAt)}
            <button type="button" className="chip-x" aria-label="Back to the latest run" title="Back to the latest run" onClick={() => ed.openRun(null)}><X size={12} /></button>
          </span>
        ) : (run || waitingForRun) && (
          <span className={cx("chip", !running && !waitingForRun && current && run?.status === "passed" && "is-passed", !running && !waitingForRun && current && run?.status === "failed" && "is-failed", (running || waitingForRun) && "is-busy")}>
            {running || waitingForRun ? <><span className="spinner" /> Running</> : !current ? <>Changed since run #{run!.n}</> : <>{run!.status === "passed" ? "Passed" : run!.status === "failed" ? "Failed" : run!.status} · {ago(run!.startedAt)}{run!.durationMs ? ` · ${duration(run!.durationMs)}` : ""}{run!.resumedFrom !== undefined ? " · continued" : ""}</>}
          </span>
        )}
        {doc.steps.length > 0 && !viewingOld && (
          <button type="button" className={cx("sb-proof", proven === doc.steps.length && "is-full")} title={proven === doc.steps.length ? "Every step is proven by a check" : `${proven} of ${plural(doc.steps.length, "step")} proven by a check. Click to go to the first step that is not.`} onClick={() => unproven >= 0 && show(unproven + 1)}>
            <Glyph name="proof" size={16} />
            {doc.steps.length <= 14 ? <span className="proof">{doc.steps.map((x) => <i key={x.id} className={cx(isProven(x) && "is-on")} />)}</span> : <>{proven}/{doc.steps.length}</>}
            
          </button>
        )}
        <div className="editor-actions">
          {canEdit && <IconButton label={`Undo${ed.undoLabel ? `: ${ed.undoLabel}` : ""} (${mod}Z)`} disabled={!ed.canUndo} onClick={undo}><Undo2 size={16} /></IconButton>}
          {canEdit && <IconButton label={`Redo${ed.redoLabel ? `: ${ed.redoLabel}` : ""} (${mod}⇧Z)`} disabled={!ed.canRedo} onClick={redo}><Redo2 size={16} /></IconButton>}
          <span className="sb-sheets">
            <IconButton label="Starting data: where the journey begins and with what" active={sheet === "start"} onClick={() => openSheet("start")}><Flag size={16} /></IconButton>
            <IconButton label="Run history" active={sheet === "runs"} onClick={() => openSheet("runs")}><History size={16} /></IconButton>
            <IconButton label={openCount ? `Threads (${openCount} open)` : "Threads"} active={sheet === "threads"} onClick={() => openSheet("threads")}><MessageSquare size={16} />{openCount > 0 && <span className="sb-count">{openCount}</span>}</IconButton>
          </span>
          <MenuButton
            label="More"
            align="end"
            items={[
              // What changes the project's files is not offered to someone who cannot change them.
              ...(canEdit ? [
                { label: "Duplicate journey", icon: <Copy size={14} />, onSelect: () => void duplicate() },
                { label: "Branch from the selected step…", icon: <GitBranch size={14} />, onSelect: () => setDialog("branch"), disabled: at === 0 },
                { label: "Move or rename file…", icon: <FolderInput size={14} />, onSelect: () => setDialog("move") },
                "divider" as const,
              ] : []),
              { label: "Share as a single file", icon: <Share2 size={14} />, onSelect: () => void share() },
              { label: "Print as a booklet", icon: <Printer size={14} />, onSelect: () => navigate(`/print?journey=${encodeURIComponent(id)}`) },
              ...(!canComment ? [] : [{ label: "Paste feedback from a shared file", icon: <MessageSquare size={14} />, hint: `${mod}V`, onSelect: () => void navigator.clipboard.readText().then((t) => importFeedback(t).then((ok) => !ok && toast("Copy the feedback text you were sent, then choose this again.", { tone: "warn" })), () => toast(`Press ${mod}V anywhere on this page to paste the feedback.`)) }]),
              { label: "Export as a Playwright test", icon: <Code2 size={14} />, onSelect: () => setDialog("code") },
              { label: "Show the journey file", icon: <FileJson size={14} />, onSelect: () => setDialog("file") },
              { label: "Keyboard shortcuts", icon: <Keyboard size={14} />, hint: "?", onSelect: () => setDialog("keys") },
              ...(canEdit ? ["divider" as const, { label: "Delete journey", icon: <Trash2 size={14} />, danger: true, onSelect: () => void removeJourney() }] : []),
            ]}
          >
            <MoreHorizontal size={16} />
          </MenuButton>
          {running ? (
            <Button icon={<Square size={13} />} onClick={() => ed.activeRun && api.cancel(ed.activeRun.id)}>Stop run</Button>
          ) : canEdit ? (
            <Button variant="primary" icon={<Play size={14} />} kbd={`${mod}↵`} disabled={doc.steps.length === 0} onClick={() => startRun(0)} title="Run every step in a fresh browser, then replay it here with the new pictures">Run</Button>
          ) : null}
        </div>
      </header>

      {ed.save === "conflict" && (
        <div className="banner is-warn" role="alert">
          <span>This journey was changed on disk (by git or another editor) while you were editing.</span>
          <Button size="sm" onClick={() => ed.resolveConflict("disk")}>Load the file</Button>
          <Button size="sm" onClick={() => ed.resolveConflict("mine")}>Keep my version</Button>
        </div>
      )}
      {ed.save === "error" && <div className="banner is-fail" role="alert"><span>{ed.saveError}</span><Button size="sm" onClick={() => ed.flush()}>Try again</Button></div>}
      {run?.error && run.error.step === undefined && current && !running && <div className="banner is-fail" role="alert"><span><b>{run.error.message}</b> {run.error.hint}</span></div>}

      <div className="sb-main">
        <ol className={cx("sb-rail", drag && "is-dragging")} ref={rail} aria-label="Storyboard">
          {frames.map((f) => {
            const pic = picture(f);
            const size = pic ? pictureSizes[pic] : undefined;
            const status = running && run ? run.steps?.find((s) => s.id === f.step?.id)?.status : f.result?.status;
            const n = threadCount(f.step?.id ?? null);
            const i = f.index - 1;
            return (
              <li key={f.step?.id ?? "start"} data-step={f.step ? f.step.id : undefined} className={cx("sb-card", f.index === at && "is-on", status && `is-${status}`, f.step?.skip && "is-skipped", f.stale && !live && "is-stale", drag?.from === i && "is-moving", drag && f.step && drag.over === i && drag.from !== i && drag.from !== i - 1 && "drop-before", drag && f.step && drag.over === doc.steps.length && i === doc.steps.length - 1 && drag.from !== i && "drop-after")}>
                <div className="sb-card-body" role="button" tabIndex={0} aria-current={f.index === at} onClick={() => void select(f.index)} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && void select(f.index)}>
                  <span className="sb-thumb" style={size ? { "--sb-ar": size.width / size.height } as React.CSSProperties : undefined}>
                    {pic ? <img src={pic} alt="" loading="lazy" decoding="async" onLoad={pictureLoaded} /> : <span className="sb-thumb-empty"><Glyph name={glyphOf(f.step)} size={26} /></span>}
                    {size && f.box && !f.stale && <span className="sb-thumb-ring" style={pct(f.box)} />}
                    <span className="sb-thumb-n">{f.index === 0 ? <Glyph name="start" size={13} /> : f.index}</span>
                    {n > 0 && <span className="sb-thumb-say" title={plural(n, "open comment")}><Glyph name="comment" size={12} />{n}</span>}
                    {(status === "running" || (f.stale && !live && (running || waitingForRun))) && <span className="sb-thumb-busy"><span className="spinner" /></span>}
                    {f.step && canEdit && <span className="sb-grip" onPointerDown={(e) => startDrag(e, i)} onClick={(e) => e.stopPropagation()} title="Drag to reorder" aria-hidden><GripVertical size={14} /></span>}
                  </span>
                  <span className="sb-card-line">
                    <Glyph name={glyphOf(f.step)} size={17} tone="act" />
                    <span className="sb-card-text">{f.step ? <StepSentence step={f.step} vars={labels} /> : <>Starts at <b>{doc.start}</b></>}</span>
                    {status === "passed" && <Glyph name="seen" size={15} tone="see" />}
                    {status === "failed" && <span className="sb-fail-dot" aria-label="Failed"><X size={11} /></span>}
                    {f.step && <span className="sb-more-wrap" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><MenuButton label="Step actions" align="end" items={() => stepMenu(f.step!, i)} className="sb-more"><MoreHorizontal size={15} /></MenuButton></span>}
                  </span>
                  {f.step?.expect?.map((c) => (
                    <span key={c.id} className="sb-card-check"><Glyph name={c.type === "url" ? "url" : "expect"} size={13} tone="see" />{describeCheck(c)}</span>
                  ))}
                </div>
                {live && ed.inSync && ed.executed.length === f.index && <div className="sb-live-line"><span>The live page is here</span></div>}
              </li>
            );
          })}
          {canEdit && (
            <li className="sb-rail-end">
              <button type="button" disabled={live} onClick={() => record(doc.steps.length)}><span className="rec-dot" /> Record</button>
            </li>
          )}
          <li ref={glow} className={cx("sb-rail-on", glowReady && "is-ready")} aria-hidden />
        </ol>

        {stageTakenOver ? (
          <div className="sb-live">
            <Stage ed={ed} tool={tool} setTool={setTool} pendingMark={null} onMark={() => {}} openThread={live ? null : openThread} onOpenThread={setThreadId} compare={live ? null : compare} canEdit={canEdit} />
          </div>
        ) : (
        <section className="sb-stage">
          <div className="sb-fit" style={{ "--sb-ar": ar, "--sb-max-width": Number.isFinite(maxWidth) ? `${maxWidth}px` : undefined } as React.CSSProperties}>
            <div className={cx("sb-device", shownViewport?.mobile && "is-mobile", (running || waitingForRun) && "is-running", failed && scene.settled && !frame.stale && "is-failed", celebrating && "is-held")}>
              <div key={urlFocus ? `u${focusCheck!.n}` : "chrome"} className={cx("sb-chrome", scene.urlTyped !== null && "is-typing", urlCheckHeld && "is-held", urlFocus && "is-focus")}>
                <span className="sb-dots"><i /><i /><i /></span>
                <span className="sb-url">
                  {urlCheckHeld && <Glyph name="seen" size={14} tone="see" />}
                  <span>{urlParts ? <>{urlParts[0]}<b key={fxKey} className={cx("url-hit", urlFocus && `fx-${fx}`, !urlFocus && "fx-0")}>{urlParts[1]}</b>{urlParts[2]}</> : shownText}</span>
                  {scene.urlTyped !== null && <i className="sb-caret" />}
                </span>
                <span className="sb-vp">{shownViewport?.label ?? shownViewportId ?? ""}</span>
              </div>
              <div ref={screen} className={cx("sb-screen", shownNow && !pictureSize && "is-measuring", commenting && "is-commenting", commenting && shape !== "pin" && !draft && "is-drawing", hoverBox && "is-pointing")} data-nudge={nudge || undefined} onClick={onClick} onMouseMove={onMove} onMouseLeave={() => setHover(null)} onPointerDown={onDrawStart} onPointerMove={onDraw} onPointerUp={onDrawEnd} onPointerCancel={onDrawEnd}>
                {nudge > 0 && <span key={nudge} className="sb-nudge" aria-hidden />}
                <div className="sb-clip">
                  <div ref={world} className={cx("sb-world", `cam-${focused ? "spring" : scene.cam}`, scene.settled && "is-settled", ((frame.stale && !!frame.after) || awaited) && "is-stale", retaking && "is-retaking")} style={{ transform: `translate(${shift.x * 100}%, ${shift.y * 100}%) scale(${shift.z})` }}>
                    {shownRef.current.before && <img className="sb-img sb-ghost" src={shownRef.current.before} alt="" draggable={false} />}
                    {beforePicture && !(scene.showAfter && scene.settled && frame.after) && <img key={beforePicture} className="sb-img is-first" src={beforePicture} alt="" draggable={false} decoding="sync" onLoad={pictureLoaded} />}
                    {frame.after ? (
                      <img key={frame.after} className={cx("sb-img sb-after", scene.showAfter && "is-in", `is-${scene.enter}`, !shownRef.current.before && "is-first")} decoding="sync" src={frame.after} onLoad={pictureLoaded} alt={step ? `The screen after step ${at}` : "The starting screen"} draggable={false} />
                    ) : (
                      !awaited && <div className={cx("sb-nopic", scene.showAfter && "is-in")} onClick={(e) => e.stopPropagation()}>
                        {running || waitingForRun ? (
                          <><span className="spinner is-lg" /><b>Running</b></>
                        ) : (
                          <>
                            <Glyph name={glyphOf(step)} size={40} tone="act" />
                            <b>No picture yet</b>
                            {canEdit && <Button variant="primary" icon={<Play size={14} />} onClick={() => startRun(at)}>Run now</Button>}
                          </>
                        )}
                      </div>
                    )}

                    {/* Pictures being taken again: a line of light passes down the old one, and how far the run has got rides on it. */}
                    {retaking && (
                      <span className="sb-scan" role="status">
                        <b><i />Retaking{ed.activeRun ? <em>{ed.activeRun.steps.filter((x) => x.status === "passed" || x.status === "failed").length}/{ed.activeRun.steps.length}</em> : null}</b>
                      </span>
                    )}
                    {scrollNow && <Scroller key={scrollNow.n} scroll={scrollNow} ms={(820 * PACE) / speed} onLoad={pictureLoaded} />}
                    {peekBefore && <img className="sb-img sb-peek" src={frame.scrolled?.src ?? frame.before!} alt="" draggable={false} onLoad={pictureLoaded} />}
                    {peek && calm && frame.box && !scene.spot && <span className="sb-spot is-halo" style={pct(frame.box)} />}
                    {scene.spot && <span className={cx("sb-spot", scene.halo && "is-halo", scene.down && "is-down")} style={pct(scene.spot)}>{scene.ripple > 0 && <i key={scene.ripple} className="sb-press" />}</span>}

                    {scene.showAfter && !failed && !frame.stale && !peekBefore && step?.expect?.slice(0, scene.checks).map((c: Check, i) => {
                      const b = seenBox(i);
                      // A mark is drawn on the picture it was found on, and on no other.
                      if ((frame.views[i]?.src ?? null) !== viewNow) return null;
                      // What was seen outside the picture, and could not be scrolled to, has no place on it.
                      if (!b || b.x + b.w <= 0 || b.y + b.h <= 0 || b.x >= 1 || b.y >= 1) return null;
                      const m = seenMarks[i];
                      const focused = focusCheck?.i === i && calm;
                      // The newest one says what it is while it lands; after that only the one pointed at does.
                      const speaking = focused || (i === scene.checks - 1 && !scene.settled);
                      return (
                        <span key={focused ? `${c.id}:${focusCheck!.n}` : c.id} className={cx("sb-seen", m?.row && "is-row", b.x * stageW < 34 && "is-edge", speaking && "is-speaking", speaking && m?.words && tagSide(b, describeCheck(c), frame.map, stageW, ar, m.others), focused && `is-focus fx-${fx}`)} style={{ ...pct(b), "--off": `${m?.off ?? 3}px`, "--row": m?.rowAt ?? 0, ...(focused && pointedView ? { animationDelay: `${(700 * PACE) / speed}ms`, animationFillMode: "backwards" } : {}) } as React.CSSProperties} onMouseEnter={() => focusOn(i, true)} onMouseLeave={() => setFocusCheck(null)}>
                          {speaking && (m?.words ? <span className="sb-seen-tag"><Glyph name="seen" size={14} /><span>{describeCheck(c)}</span></span> : <i className="sb-seen-tick"><Glyph name="seen" size={12} /></i>)}
                        </span>
                      );
                    })}

                    {/* What broke a check, when it is something on the page: struck where it is. The words are in the bar below, so nothing lies over the picture. */}
                    {failed && scene.settled && !frame.stale && (() => {
                      const b = frame.checkBoxes[frame.result?.failedCheck ?? -1];
                      return b && b.x < 1 && b.y < 1 && b.x + b.w > 0 && b.y + b.h > 0 ? <span key={frame.after} className={cx("sb-clash", b.x * stageW < 34 && "is-edge")} style={pct(b)}><i className="sb-clash-x"><X size={12} strokeWidth={3.2} /></i></span> : null;
                    })()}

                    {scene.typed !== null && scene.spot && (
                      <span className={cx("sb-typed", scene.spot.y > 0.8 && "is-above")} style={{ left: `${scene.spot.x * 100}%`, top: `${(scene.spot.y > 0.8 ? scene.spot.y : scene.spot.y + scene.spot.h) * 100}%` }}>
                        <Glyph name="fill" size={16} />
                        <span className={cx(typed?.isVar && "var")}>{[...scene.typed].map((ch, k) => <i key={k} className="sb-ch">{ch}</i>)}</span>
                        <i className="sb-caret" />
                      </span>
                    )}
                    {scene.option !== null && scene.spot && (
                      <span className="sb-typed is-option" style={{ left: `${scene.spot.x * 100}%`, top: `${(scene.spot.y + scene.spot.h) * 100}%` }}>
                        <Glyph name="select" size={16} />
                        <span className={cx(typed?.isVar && "var")}>{scene.option}</span>
                      </span>
                    )}

                    {scene.ripple > 0 && scene.cursor && !scene.showAfter && <span key={scene.ripple} className="sb-ripple" style={{ left: `${scene.cursor.x * 100}%`, top: `${scene.cursor.y * 100}%` }}><i /><i /><i /></span>}
                    {scene.cursor && <span className={cx("sb-cursor", scene.settled && "is-idle")} style={{ "--cx": scene.cursor.x, "--cy": scene.cursor.y } as React.CSSProperties}><span><Pointer down={scene.down} /></span></span>}

                    {hoverBox && hover && (
                      <span className={cx("sb-point", hoverIsPhrase && "is-see")} style={pct(hoverBox)}>
                        {/* Words on the page need no label repeating them. A control is told what it is, where the label covers nothing. */}
                        {!hoverIsPhrase && (
                          <span className={cx("sb-point-tag", tagSide(hoverBox, `${hover.act!.name || "Unnamed"} · ${hover.act!.role ?? ""}`, frame.map, stageW, ar))}>
                            <b>{hover.act!.name || "Unnamed"}</b>{hover.act!.role ? ` · ${hover.act!.role}` : ""}
                          </span>
                        )}
                      </span>
                    )}
                    {pickBox && <span className={cx("sb-point is-picked", pickIsPhrase && "is-see")} style={pct(pickBox)} />}

                    {scene.settled && hasPicture && pins.map((t) => {
                      const m = t.mark;
                      const pt = !m ? { x: 0.5, y: 0.08 } : pinAt(m);
                      return (
                        <span key={t.id} className={cx("screen-mark", openPin === t.id && "is-on")}>
                          {m && <Shape mark={m} id={t.id} />}
                          <button type="button" className={cx("sb-pin", openPin === t.id && "is-on")} style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }} onClick={(e) => (e.stopPropagation(), setPick(null), setDraft(null), setOpenPin(openPin === t.id ? null : t.id))} onMouseMove={(e) => (e.stopPropagation(), setHover(null))} onPointerDown={(e) => e.stopPropagation()} aria-label={`Comment ${t.n} by ${t.author}`}>
                            <span>{t.n}</span>
                          </button>
                          {m?.label && <b className={cx("screen-label", pt.x > 0.72 && "is-left")} style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}>{m.label}</b>}
                        </span>
                      );
                    })}
                    {(drawing ?? draft?.mark) && <span className="screen-mark is-on"><Shape mark={(drawing ?? draft!.mark)!} id="draft" />{draft?.label?.trim() && <b className={cx("screen-label", pinAt(draft.mark!).x > 0.72 && "is-left")} style={{ left: `${pinAt(draft.mark!).x * 100}%`, top: `${pinAt(draft.mark!).y * 100}%` }}>{draft.label.trim()}</b>}</span>}
                    {draft && !draft.mark && <span className="sb-pin is-draft" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}><span>+</span></span>}
                  </div>
                </div>

                {scene.keycap && <span className={cx("sb-keycap", scene.keyDown && "is-down")}><kbd>{scene.keycap}</kbd></span>}

                {pick && (
                  <div className={cx("sb-pop is-menu", pick.x > 0.6 && "is-end", pick.y > 0.5 && "is-above")} style={{ left: `${pick.x * 100}%`, top: `${pick.y * 100}%` }} onClick={(e) => e.stopPropagation()} onMouseMove={(e) => e.stopPropagation()} role="menu" aria-label={`Actions for ${pickName}`}>
                    <p className="sb-menu-head">
                      <span>{pick.act && named(pick.act.locators)?.ref && <code className="sb-ref">{named(pick.act.locators)!.ref}</code>}<b>{pickName || "This element"}</b>{!pickIsPhrase && pick.act?.role ? ` · ${pick.act.role}` : ""}{!pickIsPhrase && pick.act?.disabled ? " · disabled" : ""}</span>
                    </p>
                    {typing !== null && pick.act && (
                      <form className="sb-menu-type" onSubmit={(e) => (e.preventDefault(), submitTyping(typing))}>
                        <Glyph name="fill" size={18} tone="act" />
                        <input className="input" autoFocus placeholder="Type what goes in here, then Enter" value={typing} onChange={(e) => setTyping(e.target.value)} aria-label={`Text to type into ${pickName}`} />
                        {vars.length > 0 && (
                          <div className="sb-menu-vars">
                            {vars.map(([name, v]) => <button key={name} type="button" className="var" onClick={() => submitTyping(`{{${name}}}`)} title={`Types ${v.label.toLowerCase()}, whatever it is in each run`}>{v.label}</button>)}
                          </div>
                        )}
                      </form>
                    )}
                    {(() => {
                      const { acts, checks, more } = offers(pick);
                      const item = (o: Offer, i: number, first = false) => (
                        <button key={o.key} type="button" role="menuitem" className="sb-menu-item" style={{ "--i": i } as React.CSSProperties} autoFocus={first && typing === null} onClick={o.run}>
                          <Glyph name={o.glyph} size={18} tone={o.tone} />
                          <span>{o.label}</span>
                        </button>
                      );
                      return (
                        <>
                          {acts.length > 0 && <h4 className="sb-menu-sec">Do</h4>}
                          {acts.map((o, i) => item(o, i, i === 0))}
                          {checks.length > 0 && <h4 className="sb-menu-sec">Check</h4>}
                          {checks.map((f, i) => (
                            <div key={f.key} className="sb-fact" style={{ "--i": acts.length + i } as React.CSSProperties}>
                              <span className="sb-fact-what">{f.label}</span>
                              <span className="sb-fact-states" role="group">
                                <button type="button" role="menuitem" className="is-now" autoFocus={!acts.length && i === 0 && typing === null} onClick={f.now.run} title="As the picture has it: this check passes"><Glyph name="seen" size={13} />{f.now.word}</button>
                                {f.other && <button type="button" role="menuitem" onClick={f.other.run} title="Not as the picture has it: this check fails until the app is put right">{f.other.word}</button>}
                              </span>
                            </div>
                          ))}
                          <hr className="sb-menu-rule" />
                          {more.map((o, i) => item(o, acts.length + checks.length + i))}
                        </>
                      );
                    })()}
                  </div>
                )}

                {scene.settled && hasPicture && pins.filter((t) => t.id === openPin).map((t) => {
                  const m = t.mark;
                  const pt = !m ? { x: 0.5, y: 0.08 } : pinAt(m);
                  const replies = t.activity.filter((a) => a.kind === "comment").length;
                  return (
                    <div key={t.id} className={cx("sb-pop", pt.x > 0.6 && "is-end", pt.y > 0.6 && "is-above")} style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }} onClick={(e) => e.stopPropagation()} onMouseMove={(e) => e.stopPropagation()}>
                      <p className="sb-pop-meta"><b>{t.author}</b> · {t.kind} · {ago(t.createdAt)}</p>
                      <p className="sb-pop-body">{t.body}</p>
                      {replies > 2 && <p className="muted small">{plural(replies - 2, "earlier reply", "earlier replies")}</p>}
                      {t.activity.filter((a) => a.kind === "comment").slice(-2).map((a) => <p key={a.id} className="sb-pop-reply"><b>{a.by}</b> {a.body}</p>)}
                      {canComment && (
                        <form className="sb-pop-form" onSubmit={(e) => (e.preventDefault(), void answer(t))}>
                          <input className="input" placeholder="Reply…" value={reply} onChange={(e) => setReply(e.target.value)} aria-label="Reply" />
                          <Button size="sm" type="submit" disabled={!reply.trim()}>Reply</Button>
                        </form>
                      )}
                      <div className="row is-between">
                        <button type="button" className="link" onClick={() => (setOpenPin(null), setSheet("threads"), setThreadId(t.id))}>Full thread</button>
                        {canResolve && <Button size="sm" variant="primary" onClick={() => void resolve(t)}>Resolve</Button>}
                      </div>
                    </div>
                  );
                })}
                {draft && (
                  <form className={cx("sb-pop is-compose", draft.x > 0.6 && "is-end", (draft.above ?? draft.y > 0.55) && "is-above")} onPointerDown={(e) => e.stopPropagation()} style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }} onClick={(e) => e.stopPropagation()} onMouseMove={(e) => e.stopPropagation()} onSubmit={(e) => (e.preventDefault(), void post())}>
                    <textarea className="input" autoFocus rows={3} placeholder="What should change here, or what is unclear?" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && (e.preventDefault(), e.nativeEvent.stopImmediatePropagation(), void post())} />
                    <input className="input sb-pop-label" aria-label="A few words on the mark" placeholder="Label" maxLength={60} value={draft.label ?? ""} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
                    <div className="row is-between">
                      <Segmented label="Kind" value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} options={[{ value: "design", label: "Design" }, { value: "bug", label: "Bug" }, { value: "question", label: "Question" }]} />
                      <Button variant="primary" size="sm" type="submit" kbd={`${mod}↵`} disabled={!draft.body.trim()}>Pin it</Button>
                    </div>
                  </form>
                )}

                {celebrating && (
                  <>
                    <span className="sb-sheen" aria-hidden />
                    <Burst />
                    <div className="sb-finale" role="status">
                      <Glyph name="seen" size={20} />
                      <span><b>Holds</b><small>{plural(doc.steps.length, "step")} · {plural(checkCount, "check")}{run?.durationMs ? ` · ${duration(run.durationMs)}` : ""}</small></span>
                      {streak >= 2 && <span className="streak" title={`${streak} passes in a row`}><Glyph name="streak" size={15} />{streak}</span>}
                    </div>
                  </>
                )}
                {commenting && !draft && (
                  <div className="sb-hint is-tools" role="radiogroup" aria-label="How to mark it" onClick={(e) => e.stopPropagation()}>
                    {([["pin", MapPin, "Pin"], ["box", Square, "Box"], ["ellipse", Circle, "Ellipse"], ["arrow", MoveUpRight, "Arrow"]] as const).map(([k, Icon, name]) => (
                      <button key={k} type="button" role="radio" aria-checked={shape === k} aria-label={name} title={name} className={cx(shape === k && "is-on")} onClick={() => setShape(k)}><Icon size={14} /></button>
                    ))}
                    <Kbd>Esc</Kbd>
                  </div>
                )}
              </div>
            </div>
          </div>

          <footer className="dock">
            {/* The journey's shape: one bead per step, showing what kind of step it is and how it went. */}
            <div className={cx("dock-track", playing && "is-playing", frames.length > 16 && "is-dense")} role="tablist" aria-label="Steps">
              {frames.map((f) => {
                const st = f.result?.status;
                const pic = f.index === 0 ? f.after : picture(f);
                return (
                  <div key={f.step?.id ?? "start"} className={cx("bead-slot", f.index < at && "is-done", f.index === at && "is-on")}>
                    {f.index > 0 && <i className="bead-link" />}
                    <button type="button" role="tab" aria-selected={f.index === at} aria-label={f.index === 0 ? "Start" : `Step ${f.index}`} className={cx("bead", st === "failed" && !f.stale && "is-failed", st === "passed" && !f.stale && "is-passed", f.stale && "is-stale")} onClick={() => void select(f.index)}>
                      <Glyph name={glyphOf(f.step)} size={frames.length > 16 ? 11 : 13} />
                      {f.step && isProven(f.step) && <i className="bead-proof" />}
                      <span className="bead-tip" role="tooltip">
                        {pic && <img src={pic} alt="" loading="lazy" decoding="async" />}
                        <b>{f.index === 0 ? "Start" : `Step ${f.index}`}</b>
                        <span>{f.step ? <StepSentence step={f.step} vars={labels} /> : <>Starts at {doc.start}</>}</span>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="dock-main">
              <div className="dock-transport">
                <IconButton label="Previous (←)" disabled={at === 0} onClick={() => show(at - 1)}><SkipBack size={15} /></IconButton>
                <button type="button" className={cx("sb-play", playing && "is-playing")} onClick={() => (playing ? show(at) : void playFrom(at >= frames.length - 1 ? 0 : at))} aria-label={playing ? "Pause (Space)" : "Play (Space)"} title={playing ? "Pause (Space)" : "Play the journey (Space)"}>
                  {playing ? <Pause key="pause" size={16} /> : <Play key="play" size={16} />}
                </button>
                <IconButton label="Next (→)" disabled={at >= frames.length - 1} onClick={() => void select(at + 1)}><SkipForward size={15} /></IconButton>
                <button type="button" className="sb-speed" onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])} title="Playback speed">{speed}×</button>
              </div>
              <div className="dock-caption">
                <div className="dock-line" onMouseEnter={() => step && frame.box && setPeek(true)} onMouseLeave={() => setPeek(false)}>
                  <span className="dock-n">{at === 0 ? "Start" : <>Step {at}<i> of {frames.length - 1}</i></>}</span>
                  <span className="dock-sentence" key={renaming ? "rename" : ed.selected}>{sentence()}</span>
                </div>
                {failed && !frame.stale && (
                  <div className="dock-fail" role="alert" key={frame.after ?? "fail"}>
                    <X size={14} strokeWidth={3} />
                    <span><b>{frame.result!.error}</b>{frame.result!.hint && <i>{frame.result!.hint.replace(/Open live at this step and pick it again\.|Select the step and pick the control on the page\./, "Open the picture before this step and click the right control.")}</i>}</span>
                    {at > 0 && <button type="button" className="link" onClick={() => show(at - 1)}>Before</button>}
                    {canEdit && step && <button type="button" className="link" onClick={() => removeStep(step)}>Delete step</button>}
                  </div>
                )}
                <div className="dock-proof">
                  {step?.expect?.length ? step.expect.map((c, i) => {
                    const held = i < scene.checks && !failed && !frame.stale;
                    const bad = failed && frame.result?.failedCheck === i;
                    return (
                      <span key={c.id} className={cx("sb-now-check proof-chip", held && "is-held", bad && "is-failed", focusCheck?.i === i && calm && `is-focus fx-${fx}`)} tabIndex={0} onMouseEnter={() => focusOn(i)} onMouseLeave={() => setFocusCheck(null)} onFocus={() => focusOn(i)} onBlur={() => setFocusCheck(null)} onClick={() => setFocusCheck({ i, n: (focusCheck?.n ?? 0) + 1 })}>
                        <Glyph name={held ? "seen" : c.type === "url" ? "url" : "expect"} size={13} /><span className="chip-t">{describeCheck(c)}</span>
                        {canEdit && <button type="button" className="sb-x" aria-label={`Remove the check: ${describeCheck(c)}`} title="Remove this check" onClick={() => (touch(), ed.removeCheck(step.id, c.id))}><X size={11} /></button>}
                      </span>
                    );
                  }) : step && !step.target && !["goto", "press", "expect"].includes(step.action) ? (
                    <button type="button" className="proof-chip is-warn" onClick={() => at > 0 && show(at - 1)} title="This step does not say what to act on">
                      <Glyph name={step.action} size={13} /><span className="chip-t">No target</span>
                    </button>
                  ) : step ? (
                    canEdit && !ios ? (
                      <button type="button" className="proof-chip is-empty" disabled={!pointable} onClick={nudgeNow} title="A step with no check only shows that nothing crashed">
                        <Glyph name="proof" size={13} /><span className="chip-t">{pointable ? "Prove" : "Unproven"}</span>
                      </button>
                    ) : <span className="proof-chip is-empty"><Glyph name="proof" size={13} /><span className="chip-t">Unproven</span></span>
                  ) : (
                    <button type="button" className="proof-chip is-setup" onClick={() => openSheet("start")} title="Change the starting data"><Glyph name="start" size={13} /><span className="chip-t">{ed.detail.setupSummary ? [ed.detail.setupSummary.preset ?? ed.detail.setupSummary.label, ed.detail.setupSummary.summary].filter(Boolean).join(" · ") : "No starting data"}</span></button>
                  )}
                  {step && (step.expect?.length ?? 0) > 0 && pointable && <button type="button" className="proof-chip is-add" onClick={nudgeNow} title="Add another check"><Plus size={13} />Check</button>}
                  {frame.after && !frame.map && !frame.stale && !failed && canEdit && !ios && !running && <span className="dock-hint">Run to enable clicking</span>}
                </div>
              </div>
              <div className="dock-actions">
                {canEdit && !ios && (
                  <button type="button" role="switch" aria-checked={autoRun} className={cx("dock-toggle", autoRun && "is-on")} onClick={() => (setAutoRun(!autoRun), remember("sb-autorun", autoRun ? "0" : "1"))} title="After a change, run the journey and replay from the step that changed" aria-label="Run after each change">
                    <Zap size={13} /><span>Auto-run</span>
                  </button>
                )}
                {canComment && (
                  <button type="button" className={cx("dock-say", commenting && "is-on")} onClick={() => setCommenting((v) => !v)} title="Pin a comment on the picture (C)">
                    <Glyph name="comment" size={14} /><span>Comment</span><Kbd>C</Kbd>
                  </button>
                )}
              </div>
            </div>
          </footer>
        </section>
        )}
        {sheetShown && (
          <aside className={cx("pane pane-right sb-sheet", !sheet && "is-closing")} aria-label="Details" inert={!sheet}>
            <header className="sb-sheet-head">
              <Segmented label="Sheet" value={sheetShown} onChange={(v) => openSheet(v)} options={[{ value: "start", label: "Start" }, ...(step ? [{ value: "step" as Sheet, label: `Step ${at}` }] : []), { value: "runs", label: "Runs" }, { value: "threads", label: openCount ? `Threads ${openCount}` : "Threads" }]} />
              <IconButton label="Close" onClick={() => openSheet(null)}><X size={16} /></IconButton>
            </header>
            <div className="pane-scroll">
              {sheetShown === "start" && <StartPanel ed={ed} canEdit={canEdit} />}
              {sheetShown === "step" && (step ? <StepPanel key={step.id} ed={ed} step={step} index={at - 1} canEdit={canEdit} onPickCheck={() => toast("Click anything in the picture to check it.")} onPickTarget={() => (toast("Click the right control in the picture before this step."), at > 0 && show(at - 1))} /> : <p className="muted pad" style={{ padding: 16 }}>Select a step to see its details.</p>)}
              {sheetShown === "runs" && <RunsPanel ed={ed} canEdit={canEdit} />}
              {sheetShown === "threads" && <ThreadsPanel ed={ed} can={{ comment: canComment, resolve: canResolve }} composing={null} setComposing={(v) => v && (setThreadId(null), setCommenting(true))} pendingMark={null} setPendingMark={() => {}} openId={threadId} setOpenId={setThreadId} setCompare={setCompare} />}
            </div>
          </aside>
        )}
      </div>
      {dialog === "code" && <CodeDialog id={id} flush={ed.flush} onClose={() => setDialog(null)} />}
      {dialog === "file" && <FileDialog text={JSON.stringify(doc, null, 2)} file={ed.detail.file} onClose={() => setDialog(null)} />}
      {dialog === "move" && <MoveDialog id={id} onClose={() => setDialog(null)} onMove={(to) => (setDialog(null), void ed.moveFile(to))} />}
      {dialog === "branch" && at > 0 && <BranchDialog name={doc.name} at={at - 1} onClose={() => setDialog(null)} onCreate={(name) => (setDialog(null), void duplicate(at - 1, name))} />}
      {dialog === "keys" && (
        <Dialog title="Keyboard shortcuts" onClose={() => setDialog(null)}>
          <dl className="keys">
            {([["Space", "Play or pause the journey"], ["← →", "Previous picture, next step"], ["R", "Play the selected step again"], ["C", "Comment on a spot"], [`${mod} ↵`, "Run the journey from nothing"], ["⌥ ↑ ↓", "Move the selected step"], [`${mod} D`, "Duplicate the selected step"], ["⌫", "Delete the selected step"], [`${mod} Z`, "Undo"], [`${mod} ⇧ Z`, "Redo"], [`${mod} .`, "Close the live page"], [`${mod} K`, "Jump to a journey or command"]] as [string, string][]).map(([k, d]) => <div key={k}><dt><Kbd>{k}</Kbd></dt><dd>{d}</dd></div>)}
          </dl>
        </Dialog>
      )}
    </div>
  );
}
