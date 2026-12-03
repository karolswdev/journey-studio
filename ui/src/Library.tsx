// Home: every journey, how it last went, and one obvious way to make a new one.
import { NewJourney } from "./NewJourney";
import { Award, CircleAlert, Copy, Flame, FolderInput, Map as MapIcon, MessageSquare, MoreHorizontal, MousePointerClick, Pencil, Play, Plus, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useCan, useProject } from "./App";
import { api, files } from "./lib/api";
import { socket } from "./lib/socket";
import type { JourneySummary, RunStatus } from "./lib/types";
import { ago, cx, duration, journeyPath, navigate, pageReady, plural, setQuery, useData, useLens, useLocation } from "./lib/util";
import { BriefList } from "./Briefs";
import { Glyph } from "./story/glyphs";
import { lastStory } from "./story/Storyboard";
import { Button, Dialog, Empty, Labeled, MenuButton, Segmented, StatusDot, useToast } from "./ui";

type Filter = "all" | "failing" | "new" | "threads";

const Opening = createContext<{ current: boolean }>({ current: false });

/** The journey's pictures in one thumbnail: move across it to scrub from the start to the last step. */
function Scrub({ j, name }: { j: JourneySummary; name?: string }) {
  // `name` marks the card being opened: it shows the starting picture, the one the stage opens on, and grows into it.
  const [at, setAt] = useState<number | null>(null);
  const opened = useContext(Opening);
  const frames = j.frames.length ? j.frames : j.thumb ? [j.thumb] : [];
  const index = name && opened.current ? 0 : Math.min(at ?? frames.length - 1, frames.length - 1);
  const shown = frames[index];
  const warmed = useRef(false);
  return (
    <span
      className="card-thumb"
      style={name ? { viewTransitionName: name } : undefined}
      onMouseEnter={() => {
        // Have every picture decoded before the pointer reaches it, so scrubbing never blinks.
        if (warmed.current) return;
        warmed.current = true;
        for (const f of frames) void Object.assign(new Image(), { src: files.shot(j.id, f.name, f.at) }).decode?.().catch(() => {});
      }}
      onMouseMove={(e) => {
        if (frames.length < 2) return;
        const r = e.currentTarget.getBoundingClientRect();
        setAt(Math.min(frames.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * frames.length))));
      }}
      onMouseLeave={() => setAt(null)}
    >
      {shown ? <img src={files.shot(j.id, shown.name, shown.at)} alt="" loading="lazy" decoding="async" /> : <span className="card-nothumb"><Glyph name="start" size={26} />{j.steps ? "Not run" : "Empty"}</span>}
      {frames.length > 1 && <span className="card-ticks" aria-hidden>{frames.map((f, k) => <i key={f.name} className={cx(k === index && "is-on")} />)}</span>}
      {at !== null && !name && frames.length > 1 && <span className="card-frame-n">{at === 0 ? "Start" : `Step ${at}`}</span>}
    </span>
  );
}

/**
 * The whole product in one row of marks. Each journey is a group; each mark is one of its steps.
 * Solid green: passed and proven by a check. Hollow green: passed, nothing checked. Red: where it failed.
 * Grey: not reached, or never run. Nothing here is a summary; it is the thing itself, drawn small.
 */
function Wall({ journeys, statusOf, onOpen, onHover }: { journeys: JourneySummary[]; statusOf: (j: JourneySummary) => string | null; onOpen: (j: JourneySummary) => void; onHover: (j: JourneySummary | null) => void }) {
  const folders = useMemo(() => {
    const map = new Map<string, JourneySummary[]>();
    for (const j of journeys) map.set(j.folder, [...(map.get(j.folder) ?? []), j]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [journeys]);
  let n = 0;
  return (
    <div className="wall" onMouseLeave={() => onHover(null)}>
      {folders.map(([folder, items]) => (
        <div key={folder} className="wall-folder">
          <div className="wall-row">
            {items.map((j) => {
              const status = statusOf(j);
              const failAt = status === "failed" ? j.lastRun?.error?.step ?? 0 : -1;
              const proof = j.proof?.length ? j.proof : [false];
              const i = n++;
              return (
                <button key={j.id} type="button" className="wall-j" style={{ "--i": i } as React.CSSProperties} aria-label={`${j.name}: ${status ?? "not run"}`} onClick={() => onOpen(j)} onMouseEnter={() => onHover(j)} onFocus={() => onHover(j)} onBlur={() => onHover(null)}>
                  {proof.map((proven, k) => (
                    <i key={k} className={status === "running" ? "is-run" : !status || status === "cancelled" ? "is-none" : failAt === k ? "is-fail" : failAt >= 0 && k > failAt ? "is-skip" : proven ? "is-proven" : "is-bare"} />
                  ))}
                </button>
              );
            })}
          </div>
          <span className="wall-name">{folder || "·"}</span>
        </div>
      ))}
    </div>
  );
}

type Screen = { path: string; thumb: { journey: string; name: string; at: number } | null; journeys: Set<string>; steps: number; failing: boolean; col: number; row: number };
const NODE = { w: 204, h: 168, gapX: 96, gapY: 26 };

/** The product as its screens and the ways journeys move between them. */
function ProductMap({ journeys, selected, onSelect }: { journeys: JourneySummary[]; selected: string | null; onSelect: (path: string | null) => void }) {
  const { screens, edges, width, height } = useMemo(() => {
    const screens = new Map<string, Screen>();
    const edges = new Map<string, { from: string; to: string; journeys: Set<string> }>();
    const node = (path: string) => screens.get(path) ?? screens.set(path, { path, thumb: null, journeys: new Set(), steps: 0, failing: false, col: 0, row: 0 }).get(path)!;
    for (const j of journeys) {
      let last: string | null = null;
      j.frames.forEach((f, i) => {
        if (!f.path) return;
        const n = node(f.path);
        n.journeys.add(j.id);
        if (i > 0) n.steps++;
        if (j.lastRun?.status === "failed") n.failing = true;
        // Prefer a picture of arriving on the screen over one taken mid-task.
        if (!n.thumb || last !== f.path) n.thumb ??= { journey: j.id, name: f.name, at: f.at };
        if (last && last !== f.path) {
          const key = last + "\n" + f.path;
          (edges.get(key) ?? edges.set(key, { from: last, to: f.path, journeys: new Set() }).get(key)!).journeys.add(j.id);
        }
        last = f.path;
      });
    }
    // Columns by how many moves it takes to get there from a screen journeys start on.
    // A screen sits one column right of the furthest screen that leads to it. Loops stop pushing after a full pass.
    const depth = new Map<string, number>([...screens.keys()].map((p) => [p, 0]));
    for (let pass = 0; pass < screens.size; pass++) {
      let moved = false;
      for (const e of edges.values()) if (depth.get(e.to)! < depth.get(e.from)! + 1 && depth.get(e.from)! < screens.size - 1) (depth.set(e.to, depth.get(e.from)! + 1), (moved = true));
      if (!moved) break;
    }
    const rows = new Map<number, number>();
    for (const s of [...screens.values()].sort((a, b) => a.path.localeCompare(b.path))) {
      s.col = depth.get(s.path) ?? 0;
      s.row = rows.get(s.col) ?? 0;
      rows.set(s.col, s.row + 1);
    }
    const cols = Math.max(0, ...[...screens.values()].map((s) => s.col)) + 1;
    return { screens, edges: [...edges.values()], width: cols * NODE.w + (cols - 1) * NODE.gapX, height: Math.max(1, ...rows.values()) * (NODE.h + NODE.gapY) - NODE.gapY };
  }, [journeys]);
  if (screens.size === 0) return <p className="muted pad">Run your journeys once and the screens they pass through are drawn here.</p>;
  const x = (s: Screen) => s.col * (NODE.w + NODE.gapX);
  const y = (s: Screen) => s.row * (NODE.h + NODE.gapY);
  return (
    <div className="pmap" role="group" aria-label="Product map">
      <div className="pmap-canvas" style={{ width, height }}>
        <svg width={width} height={height} aria-hidden>
          <defs>
            <marker id="pmap-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="pmap-head" /></marker>
            <marker id="pmap-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="pmap-head is-on" /></marker>
          </defs>
          {edges.map((e) => {
            const a = screens.get(e.from)!, b = screens.get(e.to)!;
            const forward = b.col > a.col;
            // Forward: out of the right side, into the left. Going back or staying in a column: a loop around the right.
            const x1 = x(a) + NODE.w, y1 = y(a) + (forward ? 62 : 96);
            const x2 = forward ? x(b) - 4 : x(b) + NODE.w + 4, y2 = y(b) + (forward ? 62 : 40);
            const bulge = Math.max(x1, x2) + 44;
            const d = forward ? `M${x1} ${y1} C${x1 + 48} ${y1}, ${x2 - 48} ${y2}, ${x2} ${y2}` : `M${x1} ${y1} C${bulge} ${y1}, ${bulge} ${y2}, ${x2} ${y2}`;
            const on = selected === e.from || selected === e.to;
            return (
              <g key={e.from + e.to} className={cx("pmap-edge", on && "is-on", selected && !on && "is-dim")}>
                <path d={d} markerEnd={`url(#pmap-arrow${on ? "-on" : ""})`} />
                {forward && <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 7} textAnchor="middle">{e.journeys.size}</text>}
              </g>
            );
          })}
        </svg>
        {[...screens.values()].map((s) => (
          <button key={s.path} type="button" className={cx("pmap-node", selected === s.path && "is-on", s.failing && "is-failing", selected && selected !== s.path && "is-dim")} style={{ left: x(s), top: y(s), width: NODE.w, height: NODE.h }} onClick={() => onSelect(selected === s.path ? null : s.path)} aria-pressed={selected === s.path}>
            <span className="pmap-thumb">{s.thumb && <img src={files.shot(s.thumb.journey, s.thumb.name, s.thumb.at)} alt="" loading="lazy" />}</span>
            <span className="pmap-path">{s.path}</span>
            <span className="pmap-meta"><StatusDot status={s.failing ? "failed" : "passed"} />{plural(s.journeys.size, "journey")} · {plural(s.steps, "step")} here</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---- the game: one number for how far the product can be trusted, what to do next, and what has been earned -----

/** Confidence: the share of journeys that hold, weighted by how much of them is actually proven by checks. */
const confidence = (total: number, holding: number, steps: number, proven: number) => (total ? Math.round(100 * (holding / total) * (0.4 + 0.6 * (steps ? proven / steps : 0))) : 0);

/** Counts up to its value, so a change in the score is seen and not only read. */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current, t0 = performance.now();
    if (a === value || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return void (setShown(value), (from.current = value));
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 900), e = 1 - (1 - k) ** 3;
      setShown(Math.round(a + (value - a) * e));
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown}</>;
}

type Quest = { key: string; icon: React.ReactNode; tone: "fail" | "see" | "act" | "say"; title: React.ReactNode; why: string; gain: number; go: () => void };

/** The next most useful things to do, each with what it is worth. */
function Quests({ quests, badges }: { quests: Quest[]; badges: { key: string; label: string; how: string; icon: React.ReactNode; earned: boolean }[] }) {
  return (
    <section className="quests" aria-label="Next">
      <span className="quests-k">Next</span>
      {quests.length ? quests.map((q, i) => (
        <button key={q.key} type="button" className={cx("quest", `is-${q.tone}`)} style={{ "--i": i } as React.CSSProperties} onClick={q.go}>
          {q.icon}<b>{q.title}</b><span>{q.why}</span>
          {q.gain > 0 && <i title="Added to confidence">+{q.gain}</i>}
        </button>
      )) : <span className="quest-done">All clear</span>}
      <div className="badges" role="list" aria-label="Earned">
        {badges.map((b) => <span key={b.key} role="listitem" className={cx("badge-medal", b.earned && "is-earned")} title={`${b.label}: ${b.how}${b.earned ? " (earned)" : ""}`}>{b.icon}</span>)}
      </div>
    </section>
  );
}

export function Library({ reloadProject }: { reloadProject: () => void }) {
  const project = useProject();
  const toast = useToast();
  const { query } = useLocation();
  const lens = useLens();
  const list = useData(() => api.journeys(), []);
  const declared = useData(() => api.pages(), []);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [creating, setCreating] = useState(query.get("new") === "1");
  /** Where New was pressed, so the dialog can grow out of the button. */
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const press = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    pressed.current = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const [renaming, setRenaming] = useState<JourneySummary | null>(null);
  const [live, setLive] = useState<Record<string, RunStatus>>({});
  const canEdit = useCan().edit;
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (query.get("new") === "1") (setCreating(true), setQuery({ new: null }));
    if (query.get("show") === "failing") (setFilter("failing"), setQuery({ show: null }));
  }, [query]);
  useEffect(() => socket.on((m) => {
    if (m.t === "journeys" || m.t === "threads") list.reload();
    if (m.t === "run") {
      setLive((l) => ({ ...l, [m.run.journey]: m.run.status }));
      if (m.done) list.reload();
    }
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  const all = list.data ?? [];
  const statusOf = (j: JourneySummary) => (live[j.id] === "running" || live[j.id] === "queued" ? "running" : j.lastRun?.status ?? null);
  const counts = {
    holding: all.filter((j) => j.lastRun?.status === "passed").length,
    failing: all.filter((j) => j.lastRun?.status === "failed").length,
    fresh: all.filter((j) => !j.lastRun).length,
    threads: all.filter((j) => j.openThreads).length,
    checks: all.reduce((n, j) => n + j.checks, 0),
    steps: all.reduce((n, j) => n + j.steps, 0),
    proven: all.reduce((n, j) => n + (j.proof ?? []).filter(Boolean).length, 0),
    screens: new Set(all.flatMap((j) => j.screens)).size,
  };
  const busy = all.filter((j) => statusOf(j) === "running").length;
  const score = confidence(all.length, counts.holding, counts.steps, counts.proven);
  const best = Math.max(0, ...all.map((j) => j.streak ?? 0));
  const gainIf = (holding: number, proven: number) => Math.max(0, confidence(all.length, holding, counts.steps, proven) - score);
  const quests: Quest[] = [];
  for (const j of all.filter((x) => x.lastRun?.status === "failed").slice(0, 2))
    quests.push({ key: "fix" + j.id, icon: <CircleAlert size={14} />, tone: "fail", title: j.name, why: `fails at step ${(j.lastRun!.error?.step ?? 0) + 1}`, gain: gainIf(counts.holding + 1, counts.proven), go: () => navigate(journeyPath(j.id)) });
  const loose = all.map((j) => ({ j, n: (j.proof ?? []).filter((x) => !x).length })).filter((x) => x.n > 0 && x.j.lastRun?.status !== "failed").sort((a, b) => b.n - a.n)[0];
  if (loose) quests.push({ key: "prove" + loose.j.id, icon: <ShieldCheck size={14} />, tone: "see", title: loose.j.name, why: `${plural(loose.n, "step")} unproven`, gain: gainIf(counts.holding, counts.proven + loose.n), go: () => navigate(journeyPath(loose.j.id, "product")) });
  if (counts.fresh) quests.push({ key: "run", icon: <Play size={13} />, tone: "act", title: plural(counts.fresh, "journey"), why: "never run", gain: gainIf(counts.holding + counts.fresh, counts.proven), go: () => setFilter("new") });
  if (counts.threads) quests.push({ key: "review", icon: <MessageSquare size={13} />, tone: "say", title: "Review", why: `${plural(counts.threads, "journey")} with open comments`, gain: 0, go: () => navigate("/inbox") });
  const badges = [
    { key: "green", label: "All green", how: "every journey holds", icon: <Award size={15} />, earned: all.length > 0 && counts.holding === all.length },
    { key: "proven", label: "Fully proven", how: "every step is followed by a check", icon: <ShieldCheck size={15} />, earned: counts.steps > 0 && counts.proven === counts.steps },
    { key: "fire", label: "On a roll", how: `10 passes in a row on one journey (best so far: ${best})`, icon: <Flame size={15} />, earned: best >= 10 },
    { key: "map", label: "Cartographer", how: `journeys cover 5 screens (now: ${counts.screens})`, icon: <MapIcon size={15} />, earned: counts.screens >= 5 },
  ];
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((j) => (filter === "failing" ? j.lastRun?.status === "failed" : filter === "new" ? !j.lastRun : filter === "threads" ? j.openThreads > 0 : true) && (!needle || `${j.name} ${j.id} ${j.tags.join(" ")}`.toLowerCase().includes(needle)));
  }, [all, filter, q]);
  const [by, setBy] = useState<"folder" | "screen" | "map">(() => (["screen", "map"].includes(localStorage.getItem("js-library-by") ?? "") ? (localStorage.getItem("js-library-by") as "screen" | "map") : "folder"));
  const [screen, setScreen] = useState<string | null>(null);
  const groups = useMemo(() => {
    const map = new Map<string, JourneySummary[]>();
    const put = (key: string, j: JourneySummary) => map.set(key, [...(map.get(key) ?? []), j]);
    // By screen, a journey appears under every screen it passes through: the product seen from its pages.
    for (const j of shown) {
      if (by === "folder") put(j.folder, j);
      else if (j.screens.length) for (const path of j.screens) (by !== "map" || !screen || screen === path) && put(path, j);
      else if (by !== "map" || !screen) put("\uffff", j);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [by, screen, shown]);

  const runAll = async () => {
    try {
      const started = await api.start({ journeys: shown.map((j) => j.id) });
      toast(`Running ${plural(started.length, "journey")}.`);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      reloadProject();
    }
  };
  const runOne = (j: JourneySummary) => api.start({ journey: j.id }).then(() => setLive((l) => ({ ...l, [j.id]: "queued" })), (e) => (toast(e.message, { tone: "error" }), reloadProject()));
  const remove = async (j: JourneySummary) => {
    const { token } = await api.remove(j.id);
    list.reload();
    toast(`Deleted “${j.name}”.`, { action: { label: "Undo", run: () => api.restore(token).then(list.reload) } });
  };
  /** Opening a journey grows its picture into the stage. */
  const [hovered, setHovered] = useState<JourneySummary | null>(null);
  const [opening, setOpening] = useState<string | null>(lastStory.id);
  const going = useRef(false);
  const listed = !!list.data;
  useEffect(() => {
    if (listed) pageReady();
  }, [listed]);
  const open = (j: JourneySummary) => {
    if (lens === "dev") return navigate(journeyPath(j.id, "dev"));
    going.current = true;
    flushSync(() => setOpening(j.id));
    navigate(`/s/${j.id}`, { morph: true });
  };
  const duplicate = (j: JourneySummary) => api.duplicate(j.id).then((d) => navigate(journeyPath(d.id)), (e) => toast(e.message, { tone: "error" }));

  if (list.error && !list.data) return <div className="page"><Empty title="Could not load journeys" action={<Button onClick={list.reload}>Try again</Button>}>{list.error}</Empty></div>;
  if (!list.data) return <div className="page-loading"><span className="spinner is-lg" /></div>;

  return (
    <Opening.Provider value={going}>
    <div className="page">
      {all.length > 0 && (
        <section className="head" aria-label="State of the product">
          <div className="head-hero" title={`${counts.holding} of ${all.length} journeys passed their last run`}>
            <b><CountUp value={counts.holding} /></b><span>/{all.length}</span>
            <small>holding</small>
          </div>
          <div className="head-main">
            <Wall journeys={all} statusOf={statusOf} onOpen={open} onHover={setHovered} />
            <p className="head-read" aria-live="off">
              {hovered ? (
                <><b>{hovered.name}</b><span>{statusOf(hovered) === "running" ? "running" : hovered.lastRun ? `${hovered.lastRun.status === "failed" ? `failed at step ${(hovered.lastRun.error?.step ?? 0) + 1}` : hovered.lastRun.status} · ${ago(hovered.lastRun.startedAt)}` : "not run"}</span><span>{(hovered.proof ?? []).filter(Boolean).length}/{hovered.steps} proven</span></>
              ) : (
                <>
                  {busy > 0 && <span className="is-busy">{busy} running</span>}
                  {counts.failing > 0 && <button type="button" className={cx("is-fail", filter === "failing" && "is-on")} onClick={() => setFilter(filter === "failing" ? "all" : "failing")}>{counts.failing} failing</button>}
                  <span title={`${counts.proven} of ${counts.steps} steps are followed by a check`}>{counts.steps ? Math.round((counts.proven / counts.steps) * 100) : 0}% proven</span>
                  <span title="Share of journeys that hold, weighted by how much of them is proven">confidence {score}</span>
                </>
              )}
            </p>
          </div>
          <div className="head-actions">
            {canEdit && <Button icon={<Play size={14} />} onClick={runAll} disabled={!shown.length}>Run {filter === "all" && !q ? "all" : shown.length}</Button>}
            {canEdit && <Button variant="primary" icon={<Plus size={15} />} onClick={(e) => (press(e), setCreating(true))}>New</Button>}
          </div>
        </section>
      )}
      {all.length > 0 && lens === "product" && <Quests quests={quests.slice(0, 3)} badges={badges} />}
      {all.length === 0 && (
        <div className="page-head">
          <div>
            <h1>Journeys</h1>
            <p className="muted">Saved as files in {project.journeysDir}/, next to your code.</p>
          </div>
        </div>
      )}

      {!project.appReachable && (
        <div className="banner is-warn is-inline" role="alert">
          <CircleAlert size={15} />
          <span>Nothing is answering at <code>{project.baseURL}</code>. Start your app to record and run journeys.</span>
          <Button size="sm" onClick={reloadProject}>Check again</Button>
        </div>
      )}

      {all.length === 0 ? (
        <div className="welcome">
          <div className="welcome-art"><MousePointerClick size={30} /></div>
          <h2>Record your first journey</h2>
          <p>A journey is something a person does in your app, and what they should see along the way.</p>
          <ol>
            <li><b>Open your app in the Studio.</b> It runs right here, in a fresh browser.</li>
            <li><b>Do the thing.</b> Each click and each thing you type becomes a step.</li>
            <li><b>Point at what should be there.</b> That becomes a check, and the journey becomes a test.</li>
          </ol>
          {canEdit && <Button variant="primary" icon={<Plus size={15} />} onClick={(e) => (press(e), setCreating(true))}>New journey</Button>}
        </div>
      ) : (
        <>
          <div className="filters">
            <Segmented
              label="Filter"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: <>All<i className="count">{all.length}</i></> },
                { value: "failing", label: <>Failing<i className={cx("count", counts.failing > 0 && "is-fail")}>{counts.failing}</i></> },
                { value: "new", label: <>Not run<i className={cx("count", counts.fresh > 0 && "is-new")}>{counts.fresh}</i></> },
                { value: "threads", label: <>In review<i className={cx("count", counts.threads > 0 && "is-say")}>{counts.threads}</i></> },
              ]}
            />
            <Segmented label="Group by" value={by} onChange={(v) => (setBy(v), localStorage.setItem("js-library-by", v))} options={[{ value: "folder", label: "By folder" }, { value: "screen", label: "By screen", title: "Group journeys under each screen of your app they pass through" }, { value: "map", label: "Map", title: "Your app as its screens, and how journeys move between them" }]} />
            <label className="search">
              <Search size={14} />
              <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name, folder or tag" aria-label="Filter journeys" />
            </label>
          </div>
          {by === "map" && shown.length > 0 && <ProductMap journeys={shown} selected={screen} onSelect={setScreen} />}
          {by === "map" && (declared.data?.unvisited.length ?? 0) > 0 && (
            <p className="unvisited" title="Pages of the app that no journey opens"><span>Never visited</span>{declared.data!.unvisited.map((u) => <code key={u.route}>{u.route}</code>)}</p>
          )}
          {by === "map" && shown.length > 0 && screen && <p className="muted small pmap-hint"><code>{screen}</code> <button type="button" className="link" onClick={() => setScreen(null)}>Show all</button></p>}
          {shown.length === 0 && <p className="muted pad">No journeys match. <button type="button" className="link" onClick={() => (setQ(""), setFilter("all"))}>Clear filters</button></p>}
          {groups.map(([folder, items]) => (
            <section key={folder} className="group">
              {(folder || groups.length > 1) && <h2 className={cx("group-title", by !== "folder" && folder !== "\uffff" && "is-path")}>{folder === "\uffff" ? "Not pictured yet" : folder || "Top level"}{by !== "folder" && <span> · {plural(items.length, "journey")}</span>}</h2>}
              {lens === "dev" ? (
                <table className="jtable">
                  <thead><tr><th /><th>Journey</th><th>File</th><th className="is-num">Steps</th><th className="is-num">Checks</th><th>Proof</th><th className="is-num">Streak</th><th>Last run</th><th className="is-num">Took</th><th /></tr></thead>
                  <tbody>
                    {items.map((j) => {
                      const status = statusOf(j);
                      return (
                        <tr key={j.id} className={cx(`is-${status ?? "none"}`)} onClick={() => open(j)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(j)}>
                          <td><StatusDot status={status} /></td>
                          <td className="jt-name">{j.name}{j.openThreads > 0 && <span className="badge is-thread"><MessageSquare size={11} />{j.openThreads}</span>}</td>
                          <td className="jt-file">{j.id}<i>.journey.json</i></td>
                          <td className="is-num">{j.steps}</td>
                          <td className="is-num">{j.checks}</td>
                          <td><span className="proof" style={{ margin: 0 }}>{(j.proof ?? []).slice(0, 16).map((on, k) => <i key={k} className={cx(on && "is-on")} />)}</span></td>
                          <td className="is-num">{j.streak || ""}</td>
                          <td className={cx(status === "failed" && "is-failed")}>{status === "running" ? "running…" : j.lastRun ? `${j.lastRun.status === "failed" ? `failed at ${(j.lastRun.error?.step ?? 0) + 1}` : j.lastRun.status} · ${ago(j.lastRun.startedAt)}` : "never"}</td>
                          <td className="is-num">{duration(j.lastRun?.durationMs)}</td>
                          <td className="jt-act">{canEdit && <button type="button" className="iconbtn" title="Run" aria-label={`Run ${j.name}`} disabled={status === "running" || j.steps === 0} onClick={(e) => (e.stopPropagation(), void runOne(j))}><Play size={14} /></button>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
              <ul className="cards">
                {items.map((j, i) => {
                  const status = statusOf(j);
                  const proven = (j.proof ?? []).filter(Boolean).length;
                  return (
                    <li key={j.id} className={cx("card", `is-${status ?? "none"}`, j.openThreads > 0 && "has-say")} style={{ "--i": i } as React.CSSProperties}>
                      <button type="button" className="card-main" onClick={() => open(j)}>
                        <Scrub j={j} name={opening === j.id ? "journey-shot" : undefined} />
                        {/* What needs attention is marked on the picture itself. */}
                        <span className="card-flags">
                          {status === "failed" && <span className="card-flag is-fail"><X size={11} strokeWidth={3} />Step {(j.lastRun?.error?.step ?? 0) + 1}</span>}
                          {status === "running" && <span className="card-flag is-run"><span className="spinner" />Running</span>}
                          {j.openThreads > 0 && <span className="card-flag is-say" title={plural(j.openThreads, "open comment")}><MessageSquare size={11} strokeWidth={2.6} />{j.openThreads}</span>}
                        </span>
                        <span className="card-body">
                          <span className="card-title">{j.name}</span>
                          <span className="card-meta">
                            {j.problem ? <span className="is-failed">{j.problem}</span> : <>{plural(j.steps, "step")} · {plural(j.checks, "check")}{j.setupSummary ? ` · ${j.setupSummary.preset ?? j.setupSummary.label}` : ""}{j.tags.length ? ` · ${j.tags.join(", ")}` : ""}</>}
                          </span>
                          <span className="card-foot">
                            <span className={cx("pill", status && `is-${status}`)} title={j.lastRun?.durationMs ? `Took ${duration(j.lastRun.durationMs)}` : undefined}>
                              <StatusDot status={status} />
                              <span className="pill-t">{status === "running" ? "Running" : j.lastRun ? <>{j.lastRun.status === "passed" ? "Passed" : j.lastRun.status === "failed" ? "Failed" : "Stopped"} · {ago(j.lastRun.startedAt)}</> : j.steps ? "Not run" : "Empty"}</span>
                            </span>
                            {j.streak >= 2 && <span className={cx("streak", j.streak >= 10 && "is-hot")} title={`${j.streak} passes in a row`}><Glyph name="streak" size={14} />{j.streak}</span>}
                            {j.steps > 0 && j.steps <= 12 && <span className={cx("proof", proven === j.steps && "is-full")} title={proven === j.steps ? "Every step is proven by a check" : `${proven} of ${plural(j.steps, "step")} proven by a check`}>{(j.proof ?? []).map((on, k) => <i key={k} className={cx(on && "is-on")} />)}</span>}
                            {j.steps > 12 && <span className="proof" title={`${proven} of ${j.steps} steps proven by a check`}><small>{proven}/{j.steps} proven</small></span>}
                          </span>
                        </span>
                      </button>
                      {canEdit && (
                        <div className="card-actions">
                          <button type="button" className="iconbtn is-run" title="Run" aria-label={`Run ${j.name}`} disabled={status === "running" || j.steps === 0} onClick={() => runOne(j)}><Play size={15} /></button>
                          <MenuButton
                            label="More"
                            align="end"
                            items={[
                              { label: "Rename…", icon: <Pencil size={14} />, onSelect: () => setRenaming(j) },
                              { label: "Duplicate", icon: <Copy size={14} />, onSelect: () => duplicate(j) },
                              { label: "Move to a folder…", icon: <FolderInput size={14} />, onSelect: () => setRenaming({ ...j, name: "\u0000move" }) },
                              "divider",
                              { label: "Delete", icon: <Trash2 size={14} />, danger: true, onSelect: () => remove(j) },
                            ]}
                          >
                            <MoreHorizontal size={15} />
                          </MenuButton>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              )}
            </section>
          ))}
          {by !== "map" && !q && filter === "all" && <BriefList />}
        </>
      )}

      {creating && <NewJourney folders={[...new Set(all.map((j) => j.folder).filter(Boolean))]} from={pressed.current} onClose={() => (setCreating(false), (pressed.current = null))} />}
      {renaming && <RenameDialog journey={renaming} onClose={() => setRenaming(null)} onDone={() => (setRenaming(null), list.reload())} />}
    </div>
    </Opening.Provider>
  );
}

function RenameDialog({ journey, onClose, onDone }: { journey: JourneySummary; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const moving = journey.name === "\u0000move";
  const [value, setValue] = useState(moving ? journey.id : journey.name);
  const valid = moving ? /^[a-z0-9][a-z0-9-_]*(\/[a-z0-9][a-z0-9-_]*)*$/i.test(value) : !!value.trim();
  const submit = async () => {
    try {
      if (moving) await api.move(journey.id, value);
      else {
        const d = await api.journey(journey.id);
        await api.save(journey.id, { ...d.journey, name: value.trim() }, d.rev);
      }
      onDone();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  return (
    <Dialog title={moving ? "Move to a folder" : "Rename journey"} description={moving ? "Folders group journeys in the library. Runs and threads move with it." : undefined} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} onClick={submit}>{moving ? "Move" : "Rename"}</Button></>}>
      <Labeled label={moving ? "Path" : "Name"} hint={moving ? "For example checkout/pay-with-card" : undefined}>
        <input className={cx("input", moving && "is-mono")} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && valid && submit()} />
      </Labeled>
    </Dialog>
  );
}
