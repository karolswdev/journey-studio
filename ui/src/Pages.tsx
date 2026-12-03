// The app, declared: its pages, and the dialogs and menus that open on top of them, each with what is on it by name.
// Journeys point at these names instead of repeating how to find things, so a change in the app is fixed once.
// Definitions are offered from what runs have seen.
import { AppWindow, Check, Link2, Plus, ScanSearch, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useCan, useProject } from "./App";
import { api, files, type PageDef } from "./lib/api";
import { socket } from "./lib/socket";
import type { Box, PageElement, PageThumb, PageView } from "./lib/types";
import { cx, describeLocator, journeyPath, navigate, plural, setQuery, useData, useLocation } from "./lib/util";
import { Button, Empty, useToast } from "./ui";

const src = (t: PageThumb) => (t.journey ? files.shot(t.journey, t.name, t.at) : files.page(t.name, t.at));
/** The file for a definition, with these elements. */
const toDef = (p: PageView, elements: PageElement[]): PageDef => ({
  name: p.name,
  ...(p.route ? { route: p.route } : {}),
  ...(p.layer ? { [p.layer.kind]: p.layer.name || true } : {}),
  ...(p.notes ? { notes: p.notes } : {}),
  elements: Object.fromEntries(elements.map((e) => [e.id, e.optional ? { ...e.locator, optional: true } : e.locator])),
});
const pct = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });

export function Pages() {
  const project = useProject();
  const toast = useToast();
  const { query } = useLocation();
  const data = useData(() => api.pages(), []);
  useEffect(() => socket.on((m) => (m.t === "journeys" || (m.t === "run" && m.done)) && data.reload()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const canEdit = useCan().edit;
  const [hot, setHot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setup = project.setups[0];
  const [preset, setPreset] = useState(setup?.presets[0]?.id ?? "");

  const all = data.data;
  const key = query.get("p") ?? all?.pages[0]?.key ?? all?.proposals[0]?.key ?? null;
  const page: PageView | null = (key && [...(all?.pages ?? []), ...(all?.proposals ?? [])].find((p) => p.key === key)) || null;
  const declared = page?.declared ? page : null;
  const select = (k: string) => (setQuery({ p: k, v: null }), setHot(null));
  // Another kind of visitor's picture of the same address, when one was asked for.
  const shot = page?.shots.find((x) => x.who === query.get("v")) ?? null;
  const thumb = shot?.thumb ?? page?.thumb ?? null;
  const boxOf = (e: PageElement) => (shot ? shot.boxes[e.id] ?? null : e.box);
  const ar = useMemo(() => {
    const v = project.viewports[0];
    return v?.width && v?.height ? v.width / v.height : 1.6;
  }, [project.viewports]);

  const act = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await work();
      if (done) toast(done, { tone: "success" });
      data.reload();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
    setBusy(false);
  };

  if (data.error && !all) return <div className="page"><Empty title="Could not load pages" action={<Button onClick={data.reload}>Try again</Button>}>{data.error}</Empty></div>;
  if (!all) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  if (!all.pages.length && !all.proposals.length)
    return <div className="page"><Empty title="No pages yet">Run a journey. The pages it passes through appear here, ready to declare.</Empty></div>;

  const looseAll = all.pages.reduce((n, p) => n + p.elements.reduce((k, e) => k + (e.loose ?? 0), 0), 0);
  const missing = (p: PageView) => p.elements.filter((e) => e.state === "missing").length;
  // A dialog that does not announce itself is found by asking what a control opens, at an address where it was seen.
  const canOpen = canEdit && !!page?.declared && !page.layer;
  const loose = declared ? declared.elements.reduce((n, e) => n + (e.loose ?? 0), 0) : 0;
  const row = (p: PageView) => (
    <button key={p.key} type="button" className={cx("pages-row", !p.declared && "is-seen", key === p.key && "is-on")} onClick={() => select(p.key)}>
      <b>{p.declared ? p.id : p.route ?? p.name}</b>{p.declared && <span>{p.layer ? p.layer.kind : p.route}</span>}{!p.declared && p.layer && <span>{p.layer.kind}</span>}{p.declared && !p.layer && p.journeys.length === 0 && <em title="No journey opens this page">no journey</em>}
      {missing(p) > 0 ? <i className="count is-fail" title={`${plural(missing(p), "element")} not found`}>{missing(p)}</i> : <i className="count">{p.elements.length}</i>}
    </button>
  );
  const section = (title: string, list: PageView[]) => list.length > 0 && <><h2>{title}</h2>{list.map(row)}</>;
  const tile = (k: string, on: boolean, t: PageThumb | null | undefined, name: string, note: string, go: () => void, fresh = false) => (
    <button key={k} type="button" className={cx("pages-view", on && "is-on", fresh && "is-new")} onClick={go}>
      <span className="pages-view-shot" style={{ aspectRatio: String(ar) }}>{t && <img src={src(t)} alt="" loading="lazy" />}</span>
      <b>{name}</b>
      <i>{note}</i>
    </button>
  );

  return (
    <div className="pages">
      <nav className="pages-list" aria-label="Pages">
        {canEdit && (
          <div className="pages-tools">
            {all.scan?.running ? (
              <Button size="sm" onClick={() => void api.stopScan()}><span className="spinner" />{all.scan.done}/{all.scan.total}</Button>
            ) : (
              <>
                {setup && setup.presets.length > 0 && (
                  <select className="input" aria-label="Starting data for the scan" title="Starting data: who is signed in and what exists while the pages are opened" value={preset} onChange={(e) => setPreset(e.target.value)}>
                    {setup.presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                )}
                <Button size="sm" icon={<ScanSearch size={13} />} title="Open every page with this starting data and map what is on it. Only controls that announce a menu or dialog are clicked." onClick={() => act(() => api.scanPages(setup ? { use: setup.id, preset: preset || undefined } : undefined, true))}>Scan<i className="count">{all.routes}</i></Button>
              </>
            )}
            {all.proposals.length > 0 && <Button size="sm" variant="primary" busy={busy} onClick={() => act(async () => toast(`${await api.declareAll()} declared.`, { tone: "success" }))}>Declare all</Button>}
            {looseAll > 0 && <Button size="sm" busy={busy} icon={<Link2 size={13} />} title="Replace repeated locators in journeys with these names" onClick={() => act(async () => toast(`${plural(await api.linkAll(), "target")} now use names.`, { tone: "success" }))}>Use<i className="count is-say">{looseAll}</i></Button>}
          </div>
        )}
        {all.scan && !all.scan.running && all.scan.failed.length > 0 && <p className="pages-failed" title={all.scan.failed.map((f) => `${f.route}: ${f.message}`).join("\n")}>{all.scan.failed.length === 1 ? all.scan.failed[0].message : `${plural(all.scan.failed.length, "page")} could not be opened`}</p>}
        {section("Pages", all.pages.filter((p) => !p.layer))}
        {section("Dialogs & menus", all.pages.filter((p) => p.layer))}
        {section("Seen", all.proposals)}
        {all.unvisited.length > 0 && <h2 title="Pages of the app that no journey opens">Never visited</h2>}
        {all.unvisited.map((u) => <span key={u.route} className="pages-row is-none" title={u.to ? `Sends you to ${u.to} with this starting data` : u.scannable ? undefined : "Needs a real value in the address, so only a journey can open it"}><b>{u.route}</b>{u.to && <span>→ {u.to}</span>}</span>)}
      </nav>

      {page && (
        <section className="pages-main" key={key}>
          <header className="pages-head">
            <div>
              <h1>{declared ? declared.id : page.route ?? page.name}</h1>
              <p>
                {page.layer ? <>{page.layer.kind}{page.route && ` · ${page.route}`}{page.on.length > 0 && " · on "}{page.on.map((o, i) => <span key={o.key}>{i > 0 && ", "}<button type="button" className="link" onClick={() => select(o.key)}>{o.name}</button></span>)}</> : declared ? declared.route : "not declared"}
                {" · "}{page.journeys.length ? page.journeys.map((j, i) => <span key={j}>{i > 0 && ", "}<button type="button" className="link" onClick={() => navigate(journeyPath(j))}>{j.split("/").pop()}</button></span>) : "no journeys"}
              </p>
            </div>
            {canEdit && declared && (
              <div className="row">
                {loose > 0 && <Button icon={<Link2 size={14} />} busy={busy} onClick={() => act(async () => toast(`${plural(await api.linkPage(declared.id), "target")} now use these names.`, { tone: "success" }))} title="Journeys that have been here repeat these locators. Replace them with the names.">Use in journeys<i className="count is-say">{loose}</i></Button>}
                <Button variant="ghost" icon={<Trash2 size={14} />} busy={busy} onClick={() => act(() => api.removePage(declared.id).then(() => setQuery({ p: null })))}>Remove</Button>
              </div>
            )}
            {canEdit && !page.declared && <Button variant="primary" icon={<Check size={14} />} busy={busy} onClick={() => act(() => api.declarePage(page.id).then((p) => setQuery({ p: `d:${p.id}` })))}>Declare</Button>}
          </header>
          {page.problem && <p className="form-error">{page.problem}</p>}

          {(page.shots.length > 0 || page.opens.length > 0) && (
            <div className="pages-views">
              {page.shots.map((x) => tile("v" + x.who, thumb === x.thumb || (!shot && x.thumb.name === page.thumb?.name), x.thumb, x.who, "visitor", () => (setQuery({ v: x.who }), setHot(null))))}
              {page.opens.map((o) => tile(o.key, false, o.thumb, o.name, `${o.kind} · ${o.count}`, () => select(o.key), !o.declared))}
            </div>
          )}

          <div className="pages-body">
            <div className="pages-shot" style={thumb ? undefined : { aspectRatio: String(ar) }}>
              {thumb ? <img src={src(thumb)} alt="" /> : <span className="muted">No picture yet</span>}
              {thumb && [...page.elements, ...page.more.filter((e) => e.id === hot)].map((e) => {
                const b = boxOf(e);
                return b && <span key={e.id} className={cx("pages-box", hot === e.id && "is-on", e.state === "missing" && "is-missing")} style={pct(b)} onMouseEnter={() => setHot(e.id)} onMouseLeave={() => setHot(null)}>{hot === e.id && <i>{e.id}</i>}</span>;
              })}
            </div>

            <div className="pages-els">
              <table>
                <tbody>
                  {page.elements.map((e) => (
                    <tr key={e.id} className={cx(hot === e.id && "is-on", e.state === "missing" && "is-missing", !boxOf(e) && "is-off")} onMouseEnter={() => setHot(e.id)} onMouseLeave={() => setHot(null)}>
                      <td className="pe-state" title={e.state === "missing" ? "Was here before, not found now" : e.state === "seen" ? (boxOf(e) ? "Found" : "Found, but not on this picture") : "Not seen yet"}>{e.state === "missing" ? <X size={13} /> : e.state === "seen" ? <Check size={13} /> : "·"}</td>
                      <td className="pe-id" title={declared ? `${declared.id}.${e.id}` : e.id}><b>{e.id}</b></td>
                      <td className="pe-loc">{describeLocator(e.locator)}</td>
                      <td className="pe-uses">{e.uses ? `${e.uses}×` : ""}</td>
                      <td className="pe-act">{canOpen && e.at && <button type="button" className="iconbtn" disabled={busy || !!all.scan?.running} aria-label={`See what ${e.id} opens`} title="Click it on a fresh copy of the starting data and picture what opens" onClick={() => act(() => api.openOn(e.at!, e.locator, setup ? { use: setup.id, preset: preset || undefined } : undefined))}><AppWindow size={13} /></button>}{canEdit && declared && <button type="button" className="iconbtn" aria-label={`Remove ${e.id}`} title={e.uses ? `Used ${e.uses} times: those steps will fail until they are pointed at something else` : "Remove"} onClick={() => act(() => api.savePage(declared.id, toDef(declared, declared.elements.filter((x) => x.id !== e.id))))}><X size={13} /></button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {page.elements.length === 0 && <p className="muted small">Nothing named here yet.</p>}
              {declared && declared.more.length > 0 && (
                <>
                  <h3>Also here</h3>
                  <div className="pages-more">
                    {declared.more.map((e) => (
                      <button key={e.id} type="button" disabled={!canEdit || busy} onMouseEnter={() => setHot(e.id)} onMouseLeave={() => setHot(null)} onClick={() => act(() => api.savePage(declared.id, toDef(declared, [...declared.elements, e])))} title={describeLocator(e.locator)}><Plus size={12} />{e.id}</button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
