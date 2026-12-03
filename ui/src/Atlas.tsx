// Atlas: every control of every page definition, what runs saw it do, and the journey step that proves it.
// Nothing here is written by hand. It is `journey-studio atlas build` read back (or put together from the runs there
// are when no atlas has been written), so a control with no effect is one no journey has pressed yet.
import { CircleDashed, CircleDot, RefreshCw } from "lucide-react";
import { useEffect, useMemo } from "react";
import { files } from "./lib/api";
import { socket } from "./lib/socket";
import { cx, journeyPath, navigate, plural, setQuery, useData, useLocation } from "./lib/util";
import { Button, Empty, Pic, Segmented } from "./ui";

type Effect = { kind: string; target?: string; text?: string; type?: string; value?: unknown; from?: unknown; to?: unknown; source?: string; by?: { journey: string; step: string }[] };
type Use = { journey: string; step: string; via?: string; frame?: string };
type Control = { name: string; required: boolean; referencedBy: string[]; exercisedBy: Use[]; checkedBy: { journey: string; step: string }[]; effects: Effect[]; scenarios: string[]; viewports: string[] };
type AtlasPage = { kind: "page" | "dialog" | "menu"; route?: string; name: string; journeys: string[]; controls: Record<string, Control> };
type Raw = { journey: string; step: string; kind: "step" | "check"; locator: Record<string, unknown>; suggest?: string };
type Summary = { pages: number; routes: number; routesWithJourney: number; controls: number; required: number; exercisedRequired: number; withEffectRequired: number; exercisedPct: number; withEffectPct: number; rawTargets: number; rawWithRef: number; journeysPassing?: number; journeys?: number };
type Atlas = { generated: string; revision: string | null; summary: Summary; pages: Record<string, AtlasPage>; routes: { route: string; journeys: string[] }[]; rawTargets: Raw[] };
type Filter = "all" | "uncovered" | "silent" | "raw";

async function load(fresh: boolean) {
  const res = await fetch(`/api/atlas${fresh ? "?fresh=1" : ""}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Could not read the atlas.");
  return data as { atlas: Atlas; from: "file" | "runs" };
}

const quote = (v: unknown) => (v === null || v === undefined || v === "" ? "nothing" : typeof v === "boolean" ? (v ? "on" : "off") : `“${String(v)}”`);
/** An effect in words a person reads, with the thing it is about set apart. */
function said(e: Effect) {
  switch (e.kind) {
    case "navigated": return <>goes to <code>{String(e.to)}</code></>;
    case "dialog-opened": return <>opens dialog <code>{e.target}</code></>;
    case "dialog-closed": return <>closes dialog <code>{e.target}</code></>;
    case "menu-opened": return <>opens menu <code>{e.target}</code></>;
    case "menu-closed": return <>closes menu <code>{e.target}</code></>;
    case "toast": return <>says {quote(e.text)}</>;
    case "element-added": return <>shows <code>{e.target}</code></>;
    case "element-removed": return <>removes <code>{e.target}</code></>;
    case "value-changed": return <><code>{e.target}</code> {quote(e.from)} → {quote(e.to)}</>;
    case "text-changed": return <><code>{e.target}</code> reads {quote(e.to)}</>;
    case "check": return <>check {e.type}: {quote(e.value)}</>;
    default: return <>{e.kind}</>;
  }
}
const covered = (c: Control) => c.exercisedBy.length > 0;
const effectful = (c: Control) => c.effects.some((e) => !e.source);

export function AtlasView() {
  const { query } = useLocation();
  const fresh = query.get("fresh") === "1";
  const data = useData(() => load(fresh), [fresh]);
  useEffect(() => socket.on((m) => m.t === "run" && m.done && fresh && data.reload()), [fresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const filter = (query.get("show") as Filter) || "all";
  const atlas = data.data?.atlas;

  const rows = useMemo(() => {
    if (!atlas) return [];
    return Object.entries(atlas.pages)
      .map(([id, p]) => {
        const cs = Object.values(p.controls), req = cs.filter((c) => c.required);
        return { id, p, required: req.length, exercised: req.filter(covered).length, silent: req.filter((c) => covered(c) && !effectful(c)).length, raw: atlas.rawTargets.filter((r) => r.suggest?.split(".")[0] === id).length };
      })
      .filter((r) => filter === "all" || (filter === "uncovered" ? r.exercised < r.required : filter === "silent" ? r.silent > 0 : r.raw > 0))
      .sort((a, b) => Number(a.p.kind !== "page") - Number(b.p.kind !== "page") || a.id.localeCompare(b.id));
  }, [atlas, filter]);

  if (data.error && !atlas) return <div className="page"><Empty title="Could not read the atlas" action={<Button onClick={data.reload}>Try again</Button>}>{data.error}</Empty></div>;
  if (!atlas) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  if (!Object.keys(atlas.pages).length) return <div className="page"><Empty title="No atlas yet">Declare the app's pages, run the journeys, then <code>journey-studio atlas build</code>.</Empty></div>;

  const key = query.get("p") && atlas.pages[query.get("p")!] ? query.get("p")! : rows[0]?.id ?? Object.keys(atlas.pages)[0];
  const page = atlas.pages[key];
  const s = atlas.summary;
  const without = atlas.routes.filter((r) => !r.journeys.length);
  const raws = atlas.rawTargets.filter((r) => r.suggest?.split(".")[0] === key);
  const controls = Object.entries(page.controls).filter(([, c]) => filter === "all" || filter === "raw" || (filter === "uncovered" ? c.required && !covered(c) : c.required && covered(c) && !effectful(c)));

  return (
    <div className="pages atlas">
      <style>{CSS}</style>
      <nav className="pages-list" aria-label="Atlas pages">
        <div className="pages-tools">
          <Segmented label="Show" value={filter} onChange={(v) => setQuery({ show: v === "all" ? null : v })} options={[{ value: "all", label: "All" }, { value: "uncovered", label: "Unused", title: "Required controls no journey has used" }, { value: "silent", label: "No effect", title: "Used, but no change was seen" }, { value: "raw", label: "Raw", title: "Journeys find these by a raw locator instead of their name" }]} />
        </div>
        <h2>Pages, dialogs, menus<i className="count">{rows.length}</i></h2>
        {rows.map((r) => (
          <button key={r.id} type="button" className={cx("pages-row", key === r.id && "is-on")} onClick={() => setQuery({ p: r.id })}>
            <b>{r.id}</b><span>{r.p.kind === "page" ? r.p.route : r.p.kind}</span>
            <i className={cx("count", r.required && r.exercised === r.required ? "is-done" : r.exercised ? "is-say" : r.required ? "is-fail" : "")} title={`${r.exercised} of ${plural(r.required, "required control")} used by a journey`}>{r.exercised}/{r.required}</i>
          </button>
        ))}
        {without.length > 0 && (
          <>
            <h2 title="Routes of the app no journey goes to">Routes without a journey<i className="count">{without.length}</i></h2>
            {without.map((r) => <span key={r.route} className="pages-row is-none"><b>{r.route}</b></span>)}
          </>
        )}
      </nav>

      <section className="pages-main">
        <p className="atlas-sum">
          <b>{s.exercisedPct}%</b> of {s.required} required controls used by a journey · <b>{s.withEffectPct}%</b> with an effect seen · {s.routesWithJourney}/{s.routes} routes with a journey · {s.rawTargets} raw targets ({s.rawWithRef} could be names)
          <span className="atlas-from">{data.data?.from === "file" ? <>atlas.json, {new Date(atlas.generated).toLocaleString()}</> : <>from the runs, now</>}
            <Button size="sm" variant="ghost" icon={<RefreshCw size={12} />} onClick={() => (fresh ? data.reload() : setQuery({ fresh: "1" }))} title="Put the atlas together again from the runs there are now, without writing it">From runs</Button>
          </span>
        </p>
        <header className="pages-head">
          <div>
            <h1>{key}</h1>
            <p>
              {page.kind === "page" ? page.route : page.kind} · {page.journeys.length ? page.journeys.map((j, i) => <span key={j}>{i > 0 && ", "}<button type="button" className="link" onClick={() => navigate(journeyPath(j, "product"), { morph: true })}>{j.split("/").pop()}</button></span>) : "no journeys"}
            </p>
          </div>
        </header>

        {filter === "raw" ? (
          <ul className="atlas-raw">
            {raws.map((r) => <li key={r.journey + r.step + r.kind}><button type="button" className="link" onClick={() => navigate(journeyPath(r.journey, "dev"))}>{r.journey}</button> <i>{r.kind} {r.step}</i> could name <code>{r.suggest}</code></li>)}
            {!raws.length && <li className="muted">No raw targets here.</li>}
          </ul>
        ) : (
          <div className="atlas-controls">
            {controls.map(([id, c]) => {
              const first = c.exercisedBy[0];
              const journeyEffects = c.effects.filter((e) => !e.source), scanned = c.effects.filter((e) => e.source);
              return (
                <article key={id} className={cx("atlas-control", !covered(c) && c.required && "is-uncovered")}>
                  <div className="atlas-pic">
                    {first?.frame ? <button type="button" onClick={() => navigate(journeyPath(first.journey, "product"), { morph: true })} title={`${first.journey}, the picture after this step`}><Pic src={files.shot(first.journey, first.frame)} alt="" loading="lazy" /></button> : <span>{covered(c) ? "no picture" : "not used"}</span>}
                  </div>
                  <div className="atlas-body">
                    <h3>{covered(c) ? <CircleDot size={13} /> : <CircleDashed size={13} />}<b>{id}</b><span>{c.name}</span>{!c.required && <em>optional</em>}</h3>
                    {journeyEffects.length > 0 ? (
                      <ul className="atlas-effects">{journeyEffects.map((e, i) => <li key={i} className={`is-${e.kind}`}>{said(e)}</li>)}</ul>
                    ) : (
                      <p className="muted small">{covered(c) ? "Used, and no change was seen." : c.referencedBy.length ? `Named by ${plural(c.referencedBy.length, "journey")}, but no passing run used it.` : "No journey uses it yet."}</p>
                    )}
                    {scanned.length > 0 && <p className="atlas-scan">A scan saw it: {scanned.map((e, i) => <span key={i}>{i > 0 && ", "}{said(e)}</span>)}</p>}
                    {c.exercisedBy.length > 0 && (
                      <p className="atlas-by">
                        {c.exercisedBy.map((u, i) => <span key={u.journey + u.step}>{i > 0 && " · "}<button type="button" className="link" onClick={() => navigate(journeyPath(u.journey, "product"), { morph: true })}>{u.journey.split("/").pop()}</button>{u.via === "locator" && <i title="The journey finds it by a raw locator, not by this name"> raw</i>}</span>)}
                        {c.scenarios.length > 0 && <i> · {c.scenarios.join(", ")}</i>}
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
            {!controls.length && <p className="muted">Nothing here for this filter.</p>}
          </div>
        )}
      </section>
    </div>
  );
}

const CSS = `
.atlas .pages-tools .segmented { width: 100%; display: flex; }
.atlas .pages-tools .segmented button { flex: 1 1 auto; min-width: 0; padding: 0 6px; font-size: 11.5px; }
.atlas .count.is-done { background: var(--pass-soft); color: var(--pass); }
.atlas .pages-list h2 { display: flex; align-items: center; gap: 6px; }
.atlas-sum { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-bottom: 16px; font-size: 12.5px; color: var(--ink-2); }
.atlas-sum b { color: var(--ink); font-variant-numeric: tabular-nums; }
.atlas-from { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; font: 11px var(--mono); color: var(--ink-3); }
.atlas-controls { display: grid; gap: 10px; }
.atlas-control { display: grid; grid-template-columns: 168px minmax(0, 1fr); gap: 14px; padding: 10px; border-radius: 12px; background: var(--panel); box-shadow: 0 0 0 1px var(--line); }
.atlas-control.is-uncovered { box-shadow: 0 0 0 1px var(--line), inset 3px 0 0 var(--fail); }
.atlas-pic { aspect-ratio: 1.6; border-radius: 8px; overflow: hidden; background: var(--panel-3); display: grid; place-items: center; font: 11px var(--mono); color: var(--ink-3); }
.atlas-pic button { display: block; width: 100%; height: 100%; }
.atlas-pic img { width: 100%; height: 100%; object-fit: cover; object-position: top; display: block; }
.atlas-body { min-width: 0; display: grid; align-content: start; gap: 6px; }
.atlas-body h3 { display: flex; align-items: center; gap: 7px; font-size: 13px; color: var(--ink-3); }
.atlas-body h3 b { font: 600 12.5px var(--mono); color: var(--ink); }
.atlas-body h3 span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink-2); font-weight: 450; }
.atlas-body h3 em { font: 10.5px var(--mono); font-style: normal; color: var(--ink-3); }
.atlas-control:not(.is-uncovered) h3 svg { color: var(--pass); }
.atlas-effects { display: flex; flex-wrap: wrap; gap: 5px; list-style: none; padding: 0; margin: 0; }
.atlas-effects li { display: inline-flex; align-items: center; gap: 5px; min-height: 22px; padding: 1px 9px; border-radius: 11px; background: var(--panel-3); font-size: 11.5px; color: var(--ink-2); max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.atlas-effects li.is-check { background: var(--pass-soft); color: var(--pass); }
.atlas-effects li.is-toast, .atlas-effects li.is-navigated { background: var(--accent-soft); color: var(--accent); }
.atlas-effects li:is(.is-dialog-opened, .is-menu-opened, .is-dialog-closed, .is-menu-closed) { background: var(--warn-soft); color: var(--warn); }
.atlas code { font: 11px var(--mono); }
.atlas-by, .atlas-scan { font-size: 11.5px; color: var(--ink-3); }
.atlas-by i, .atlas-raw i { font: 10.5px var(--mono); font-style: normal; color: var(--ink-3); }
.atlas-raw { display: grid; gap: 6px; padding: 0; list-style: none; font-size: 12.5px; }
@media (max-width: 720px) { .atlas-control { grid-template-columns: minmax(0, 1fr); } }
`;
