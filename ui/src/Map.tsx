// Map: how the app's screens lead to one another. A solid line is a step of a journey (someone did this and arrived
// there, and a run proved it); a faint one is a link the page holds. It is drawn from pictures, so it is the app as
// it is, and it shows at a glance which screens no journey reaches.
import { Maximize2, Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, files, type MapEdge, type MapNode } from "./lib/api";
import { socket } from "./lib/socket";
import { cx, growFrom, navigate, plural, useData } from "./lib/util";
import { Empty, Pic } from "./ui";

const W = 168, H = 132, GX = 96, GY = 26;
type Placed = MapNode & { x: number; y: number; level: number };

/** Columns by how many steps a screen is from where the app starts; within a column, near what leads to it. */
function layout(nodes: MapNode[], edges: MapEdge[]) {
  const out = new Map<string, Set<string>>(), into = new Map<string, Set<string>>();
  for (const e of edges) {
    (out.get(e.from) ?? out.set(e.from, new Set()).get(e.from)!).add(e.to);
    (into.get(e.to) ?? into.set(e.to, new Set()).get(e.to)!).add(e.from);
  }
  const linked = nodes.filter((n) => out.has(n.key) || into.has(n.key));
  const level = new Map<string, number>();
  const walk = (start: string) => {
    const queue = [start];
    level.set(start, level.get(start) ?? 0);
    while (queue.length) {
      const k = queue.shift()!;
      for (const to of out.get(k) ?? []) if (!level.has(to)) (level.set(to, level.get(k)! + 1), queue.push(to));
    }
  };
  const roots = [...linked.filter((n) => n.route === "/"), ...linked.filter((n) => !into.has(n.key)), ...linked];
  for (const r of roots) if (!level.has(r.key)) walk(r.key);
  const columns: MapNode[][] = [];
  for (const n of linked) (columns[level.get(n.key)!] ??= []).push(n);
  const placed = new Map<string, Placed>();
  // A step with many screens at it (everything one link from the start) is folded into several short columns.
  const ROWS = 5;
  let col = 0;
  columns.forEach((column) => {
    const c = col;
    col += Math.max(1, Math.ceil((column?.length ?? 0) / ROWS));
    const near = (n: MapNode) => {
      const from = [...(into.get(n.key) ?? [])].map((k) => placed.get(k)?.y).filter((y): y is number => y !== undefined);
      return from.length ? from.reduce((a, b) => a + b, 0) / from.length : Infinity;
    };
    column.sort((a, b) => Number(!a.journeys.length) - Number(!b.journeys.length) || near(a) - near(b) || a.route.localeCompare(b.route)).forEach((n, r) => placed.set(n.key, { ...n, level: c + Math.floor(r / ROWS), x: (c + Math.floor(r / ROWS)) * (W + GX), y: (r % ROWS) * (H + GY) }));
  });
  const width = Math.max(1, col) * (W + GX) - GX, height = Math.min(ROWS, Math.max(1, ...columns.map((c) => c?.length ?? 0))) * (H + GY) - GY;
  return { placed, width, height, apart: nodes.filter((n) => !out.has(n.key) && !into.has(n.key)) };
}

export function AppMapView() {
  const data = useData(() => api.map(), []);
  useEffect(() => socket.on((m) => (m.t === "journeys" || (m.t === "run" && m.done)) && data.reload()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const nodes = data.data?.nodes ?? [], edges = data.data?.edges ?? [];
  const { placed, width, height, apart } = useMemo(() => layout(nodes, edges), [nodes, edges]);
  const [hot, setHot] = useState<{ node?: string; journey?: string } | null>(null);
  const [links, setLinks] = useState(true);
  const [cam, setCam] = useState({ x: 40, y: 40, k: 1 });
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const fit = () => {
    const el = stage.current;
    if (!el || !width) return;
    // Never so small that nothing can be read: a wide map starts at its beginning and is moved about.
    const k = Math.max(0.5, Math.min(1, (el.clientWidth - 80) / width, (el.clientHeight - 80) / height));
    setCam({ k, x: Math.max(40, (el.clientWidth - width * k) / 2), y: Math.max(30, (el.clientHeight - height * k) / 2) });
  };
  useEffect(fit, [width, height]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoom = (factor: number, cx?: number, cy?: number) => setCam((c) => {
    const el = stage.current!;
    const px = cx ?? el.clientWidth / 2, py = cy ?? el.clientHeight / 2;
    const k = Math.min(2, Math.max(0.2, c.k * factor));
    return { k, x: px - ((px - c.x) / c.k) * k, y: py - ((py - c.y) / c.k) * k };
  });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [data.data]);

  // One line per pair of screens, however many journeys take it.
  const lines = useMemo(() => {
    const out = new Map<string, { from: Placed; to: Placed; kind: "step" | "link"; edges: MapEdge[] }>();
    for (const e of edges) {
      const from = placed.get(e.from), to = placed.get(e.to);
      if (!from || !to || (e.kind === "link" && !links)) continue;
      const key = `${e.from} ${e.to}`, hit = out.get(key);
      if (hit) (hit.edges.push(e), e.kind === "step" && (hit.kind = "step"));
      else out.set(key, { from, to, kind: e.kind, edges: [e] });
    }
    return [...out.values()].sort((a, b) => Number(a.kind === "step") - Number(b.kind === "step"));
  }, [edges, placed, links]);
  const journeys = useMemo(() => {
    const out = new Map<string, { id: string; name: string; steps: number }>();
    for (const e of edges) if (e.kind === "step" && e.journey) (out.get(e.journey) ?? out.set(e.journey, { id: e.journey, name: e.journeyName ?? e.journey, steps: 0 }).get(e.journey)!).steps++;
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [edges]);
  const lit = (l: (typeof lines)[number]) => !!hot && ((!!hot.node && (l.from.key === hot.node || l.to.key === hot.node)) || (!!hot.journey && l.edges.some((e) => e.journey === hot.journey)));
  const litNode = (n: Placed) => !hot || n.key === hot.node || lines.some((l) => lit(l) && (l.from.key === n.key || l.to.key === n.key));

  if (!data.data) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  if (!nodes.length) return <Empty title="No map yet">Scan the app from Pages, or run a journey: the screens it passes through are drawn here with what leads where.</Empty>;

  return (
    <div className="map">
      <div ref={stage} className={cx("map-stage", hot && "is-hot")}
        onPointerDown={(e) => { if ((e.target as HTMLElement).closest(".map-node, .map-tools")) return; drag.current = { x: e.clientX, y: e.clientY, moved: false }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const d = drag.current; if (!d) return; setCam((c) => ({ ...c, x: c.x + e.clientX - d.x, y: c.y + e.clientY - d.y })); d.x = e.clientX; d.y = e.clientY; d.moved = true; }}
        onPointerUp={() => (drag.current = null)}>
        <div className="map-world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`, width, height }}>
          <svg className="map-lines" width={width} height={height} style={{ overflow: "visible" }} aria-hidden>
            <defs>
              <marker id="map-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0.8 7 4 0 7.2z" fill="context-stroke" /></marker>
            </defs>
            {lines.map((l) => {
              const forward = l.to.level > l.from.level;
              const x1 = forward ? l.from.x + W : l.from.x + W / 2, y1 = forward ? l.from.y + H / 2 : l.from.y + H;
              const x2 = forward ? l.to.x : l.to.x + W / 2, y2 = forward ? l.to.y + H / 2 : l.to.y + H;
              const bend = forward ? Math.max(40, (x2 - x1) / 2) : 0, dip = Math.max(y1, y2) + 46 + Math.abs(l.from.x - l.to.x) * 0.06;
              const d = forward ? `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` : `M${x1} ${y1} C${x1} ${dip} ${x2} ${dip} ${x2} ${y2}`;
              const on = lit(l), label = l.edges.find((e) => e.kind === "step" && (!hot?.journey || e.journey === hot.journey)) ?? l.edges[0];
              const mx = (x1 + x2) / 2, my = forward ? (y1 + y2) / 2 : dip - 14;
              return (
                <g key={`${l.from.key} ${l.to.key}`} className={cx("map-line", `is-${l.kind}`, on && "is-on")}>
                  <path d={d} pathLength={l.kind === "step" ? 1 : undefined} markerEnd="url(#map-arrow)" />
                  {on && <text x={mx} y={my - 7} textAnchor="middle">{label.label.slice(0, 44)}</text>}
                </g>
              );
            })}
          </svg>
          {[...placed.values()].map((n) => (
            <button key={n.key} type="button" className={cx("map-node", !litNode(n) && "is-dim", !n.journeys.length && "is-unproven")} style={{ left: n.x, top: n.y, width: W, height: H, "--i": n.level } as React.CSSProperties}
              onMouseEnter={() => setHot({ node: n.key })} onMouseLeave={() => setHot(null)} onClick={(e) => (growFrom(e.currentTarget.querySelector(".map-pic")), navigate(`/screens?p=${encodeURIComponent(n.key)}`, { morph: true }))}>
              <span className="map-pic">{n.thumb && <Pic src={n.thumb.journey ? files.shot(n.thumb.journey, n.thumb.name, n.thumb.at) : files.page(n.thumb.name, n.thumb.at)} alt="" loading="lazy" draggable={false} />}</span>
              <b>{n.name}</b>
              <i>{n.route}</i>
            </button>
          ))}
        </div>
        <div className="map-tools">
          <button type="button" aria-label="Zoom out" onClick={() => zoom(0.8)}><Minus size={14} /></button>
          <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}><Plus size={14} /></button>
          <button type="button" aria-label="Fit" onClick={fit}><Maximize2 size={13} /></button>
          <button type="button" className={cx("map-toggle", links && "is-on")} onClick={() => setLinks(!links)} title="Links each page holds">Links</button>
        </div>
      </div>
      <aside className="map-side">
        <h2>Journeys<i>{journeys.length}</i></h2>
        {journeys.map((j) => (
          <button key={j.id} type="button" className={cx(hot?.journey === j.id && "is-on")} onMouseEnter={() => setHot({ journey: j.id })} onMouseLeave={() => setHot(null)} onClick={() => navigate(`/s/${j.id}`, { morph: true })}>
            <b>{j.name}</b><span>{plural(j.steps, "crossing")}</span>
          </button>
        ))}
        {!journeys.length && <p className="muted small">No journey moves between screens yet.</p>}
        {apart.length > 0 && (
          <>
            <h2>Off the map<i>{apart.length}</i></h2>
            {apart.map((n) => <button key={n.key} type="button" onClick={() => navigate(`/screens?p=${encodeURIComponent(n.key)}`)}><b>{n.name}</b><span>{n.route}</span></button>)}
          </>
        )}
      </aside>
    </div>
  );
}
