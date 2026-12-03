// Starting a journey: say what the person is doing, and choose where they begin by looking at the app's pages. The pages
// come from their definitions (name, route, notes) and their pictures, so nothing here is typed from memory; the chosen
// page stands on a small screen beside the rest, at the size the journey will run at.
import { Check, Folder, ImageOff, Monitor, Search, Smartphone, X } from "lucide-react";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { matches, narrow, type Place, places, src } from "./AddressInput";
import { useProject } from "./App";
import { api, files } from "./lib/api";
import type { Field, PageSize } from "./lib/types";
import { defaultsOf, keysOf, merge, resolve } from "../../src/scenario.mjs";
import { arriving, cx, growFrom, journeyPath, navigate, reducedMotion, useData } from "./lib/util";
import { Dialog, IconButton, Kbd, leaveDialog, Pic, Segmented, StatusDot, useGlide, useToast } from "./ui";

/** How things here travel: out fast, a little past, and back. */
const SPRING = "cubic-bezier(.3, 1.32, .5, 1)";

/** What is already there when the journey begins: a starting point of one of the project's setups, or nothing. */
type World = { key: string; use: string; preset?: string; label: string; says: string; fields: Field[]; /** As written, pointers and all. */ raw: Record<string, unknown> | null; /** With every pointer followed. */ values: Record<string, unknown> | null };

export function NewJourney({ onClose, folders, from }: { onClose: () => void; folders: string[]; from?: { x: number; y: number } | null }) {
  const project = useProject();
  const toast = useToast();
  const [name, setName] = useState("");
  const [start, setStart] = useState("/");
  const [find, setFind] = useState("");
  const [area, setArea] = useState("");
  /** The page being pointed at: it is shown on the screen while the pointer is on it, without being chosen. */
  const [peek, setPeek] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const ownFolder = useRef(false);
  const [busy, setBusy] = useState(false);
  const all = useData(places, []).data ?? null;
  const journeys = useData(() => api.journeys().catch(() => []), []).data ?? [];
  const sizes = useData(() => api.pageSizes().then((r) => r.sizes, () => [] as PageSize[]), []).data ?? [];

  const worlds = useMemo<World[]>(
    () => [
      ...project.setups.flatMap((s): World[] => (s.presets.length ? s.presets.map((p) => ({ key: `${s.id}:${p.id}`, use: s.id, preset: p.id, label: p.label, says: p.description || p.summary, fields: s.fields, raw: merge(defaultsOf(s.fields), p.values), values: resolve(merge(defaultsOf(s.fields), p.values), { later: (k) => k in s.provides }).values })) : [{ key: s.id, use: s.id, label: s.label, says: s.description, fields: [], raw: null, values: null }])),
      { key: "", use: "", label: "Nothing", says: "The app as it is", fields: [], raw: null, values: null },
    ],
    [project.setups],
  );
  const [worldKey, setWorldKey] = useState(worlds[0].key);
  const world = worlds.find((w) => w.key === worldKey) ?? worlds[0];

  const [viewportId, setViewportId] = useState(project.viewports[0].id);
  const viewport = project.viewports.find((v) => v.id === viewportId) ?? project.viewports[0];
  // The pages as pictured at that size, when the project pictures them there. A phone app is shown by the phone's pictures.
  const size = viewport === project.viewports[0] ? null : sizes.find((s) => s.id === viewport.id) ?? (viewport.mobile ? sizes.find((s) => s.height > s.width) : null) ?? null;
  const ar = size ? size.width / size.height : viewport.width && viewport.height ? viewport.width / viewport.height : viewport.mobile ? 390 / 844 : 1.6;
  const tall = ar < 1;
  const picture = (p: Place | null) => {
    if (!p) return null;
    if (!size) return p.thumb ? src(p.thumb) : null;
    const got = size.shots[p.page]?.[0];
    return got ? files.page(got.name, got.at, size.id) : null;
  };

  // Parts of the app with more than one page are offered as a way to narrow; a part of one page would only repeat it.
  const areas = useMemo(() => {
    const count = new Map<string, number>();
    for (const p of all ?? []) count.set(p.area, (count.get(p.area) ?? 0) + 1);
    return [...count].filter(([, n]) => n > 1).sort((a, b) => a[0].localeCompare(b[0]));
  }, [all]);
  const shown = useMemo(() => narrow((all ?? []).filter((p) => !area || p.area === area), find), [all, area, find]);
  const placeOf = (address: string) => {
    const list = all ?? [];
    const path = address.trim();
    return list.find((p) => p.address === path) ?? list.filter((p) => matches(p.route, path)).sort((a, b) => b.route.length - a.route.length)[0] ?? null;
  };
  const chosen = useMemo(() => placeOf(start), [all, start]); // eslint-disable-line react-hooks/exhaustive-deps
  const onStage = (peek && all?.find((p) => p.key === peek)) || chosen;
  // What is already recorded from there, so the same journey is not made twice.
  const here = useMemo(() => (onStage ? journeys.filter((j) => placeOf(j.start) === onStage) : []), [journeys, onStage, all]); // eslint-disable-line react-hooks/exhaustive-deps

  const side = useRef<HTMLElement>(null);
  /** The page's picture leaves its card and lands on the small screen, which takes the weight. */
  const fly = (key: string) => {
    const img = grid.current?.querySelector<HTMLImageElement>(`[data-key="${CSS.escape(key)}"] img`);
    const to = side.current?.querySelector<HTMLElement>(".nj-shot");
    if (!img?.naturalWidth || !img.naturalHeight || !to || reducedMotion()) return;
    const fitted = ({ left, top, width, height }: DOMRect) => {
      const scale = Math.min(width / img.naturalWidth, height / img.naturalHeight);
      const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
      return { left: left + (width - w) / 2, top: top + (height - h) / 2, width: w, height: h };
    };
    const a = fitted(img.getBoundingClientRect()), b = fitted(to.getBoundingClientRect());
    if (!b.width || !a.width) return;
    const ghost = img.cloneNode() as HTMLImageElement;
    ghost.className = "nj-ghost";
    Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
    document.body.append(ghost);
    const there = `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${b.width / a.width})`;
    ghost.animate([{ transform: "none", opacity: 1 }, { transform: there, opacity: 1, offset: 0.82 }, { transform: there, opacity: 0 }], { duration: 430, easing: "cubic-bezier(.3, .85, .25, 1)" }).finished.then(() => ghost.remove(), () => ghost.remove());
    to.closest(".nj-device")?.animate([{ scale: 1 }, { scale: 1.022 }, { scale: 1 }], { duration: 420, delay: 300, easing: "ease-out" });
  };
  const choose = (p: Place) => {
    if (p.address !== start.trim()) fly(p.key);
    setStart(p.address);
    // A journey lands in the folder of the part of the app it begins in, when there is such a folder, until one is typed.
    if (!ownFolder.current) setFolder(folders.includes(p.area) ? p.area : "");
  };

  const nameField = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const create = async () => {
    if (busy) return;
    if (!name.trim()) {
      // Nothing to record under yet: the name is asked for where it is written, with a shake of the head.
      nameField.current?.focus();
      nameField.current?.animate([{ translate: "0" }, { translate: "-7px" }, { translate: "6px" }, { translate: "-4px" }, { translate: "2px" }, { translate: "0" }], { duration: 420, easing: "ease-out" });
      return;
    }
    setBusy(true);
    try {
      const d = await api.create(name.trim(), { start: start.trim() || "/", viewport: viewport === project.viewports[0] ? undefined : viewport.id, setup: world.use ? { use: world.use, preset: world.preset } : undefined, steps: [] }, folder.trim());
      // The small screen grows into the live one, which stands on the same picture until the app is drawn.
      const small = side.current?.querySelector<HTMLElement>(".nj-shot");
      const landOn = picture(chosen);
      if (small && landOn && !reducedMotion()) {
        arriving.journey = d.id;
        arriving.shot = landOn;
        growFrom(small);
      }
      navigate(`/s/${d.id}?record=1`, { morph: true });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      setBusy(false);
    }
  };

  // The arrow keys walk the pages the way they are laid out.
  const walk = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns(grid.current), ArrowUp: -columns(grid.current) }[e.key];
    if (!step) return;
    e.preventDefault();
    const cards = grid.current?.querySelectorAll<HTMLElement>(".nj-card");
    if (i + step < 0) return void finder.current?.focus();
    cards?.[Math.min(cards.length - 1, i + step)]?.focus();
  };
  const finder = useRef<HTMLInputElement>(null);

  // When the pages on show change, the ones that stay glide to their new places instead of jumping there.
  const were = useRef(new Map<string, { x: number; y: number }>());
  const ring = useRef<HTMLElement>(null);
  const ringSeen = useRef(false);
  useLayoutEffect(() => {
    const g = grid.current;
    if (!g) return;
    const now = new Map<string, { x: number; y: number }>();
    const still = reducedMotion();
    g.querySelectorAll<HTMLElement>("[data-key]").forEach((el) => {
      const at = { x: el.offsetLeft, y: el.offsetTop };
      now.set(el.dataset.key!, at);
      const was = were.current.get(el.dataset.key!);
      if (!was || still || (was.x === at.x && was.y === at.y)) return;
      // From further than the list is tall it would only streak past: such a card arrives in place.
      if (Math.abs(was.y - at.y) > g.clientHeight) el.animate([{ opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1 }], { duration: 320, easing: "ease-out" });
      else el.animate([{ translate: `${was.x - at.x}px ${was.y - at.y}px` }, { translate: "0 0" }], { duration: 460, easing: SPRING });
    });
    were.current = now;
    // One ring marks the chosen page and travels to it.
    const on = g.querySelector<HTMLElement>(".nj-card.is-on .nj-pic");
    const r = ring.current;
    if (!r) return;
    if (!on) return void ((r.style.opacity = "0"), (ringSeen.current = false));
    const card = on.parentElement!;
    r.style.transition = ringSeen.current ? "" : "none";
    Object.assign(r.style, { opacity: "1", translate: `${card.offsetLeft + on.offsetLeft}px ${card.offsetTop + on.offsetTop}px`, width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px` });
    ringSeen.current = true;
  });
  const pills = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  useGlide(pills, [worldKey]);
  useGlide(chips, [area, all === null]);
  useEffect(() => void grid.current?.scrollTo({ top: 0 }), [area, find, viewportId]);

  const host = useMemo(() => {
    try {
      return new URL(project.baseURL).host;
    } catch {
      return project.baseURL;
    }
  }, [project.baseURL]);
  const shot = picture(onStage);
  const says = onStage ? onStage.notes || onStage.holds.join(" · ") : "";

  const address = (
    <label className="nj-url">
      <span>{host}</span>
      <input aria-label="Address" spellCheck={false} value={peek && onStage ? onStage.address : start} onChange={(e) => (setPeek(null), setStart(e.target.value))} onBlur={() => !start.trim() && setStart("/")} />
    </label>
  );

  return (
    <Dialog title="New journey" bare className="nj" from={from} onClose={() => !busy && onClose()}>
      <div className="nj-in" style={{ "--ar": ar } as CSSProperties} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && (e.preventDefault(), void create())}>
        <header className="nj-head">
          <input ref={nameField} className="nj-name" autoFocus aria-label="What is the person doing?" placeholder="What is the person doing?" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.metaKey && !e.ctrlKey && void create()} />
          <IconButton label="Close" onClick={(e) => leaveDialog(e.currentTarget)} disabled={busy}><X size={16} /></IconButton>
        </header>

        <div className="nj-body">
          <section className="nj-pages" aria-label="Where they start">
            <div className="nj-tools">
              <label className="screens-find">
                <Search size={14} />
                <input
                  ref={finder}
                  aria-label="Find a page"
                  placeholder="Find a page"
                  spellCheck={false}
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") (e.preventDefault(), grid.current?.querySelector<HTMLElement>(".nj-card")?.focus());
                    else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault();
                      if (shown[0]) choose(shown[0]);
                      else if (find.trim().startsWith("/")) setStart(find.trim());
                    }
                  }}
                />
              </label>
              {areas.length > 0 && (
                <div ref={chips} className="nj-areas" role="radiogroup" aria-label="Part of the app">
                  <button type="button" role="radio" aria-checked={!area} className={cx(!area && "is-on")} onClick={() => setArea("")}>All<i>{all?.length}</i></button>
                  {areas.map(([a, n]) => (
                    <button key={a} type="button" role="radio" aria-checked={area === a} className={cx(area === a && "is-on")} title={`${n} pages`} onClick={() => setArea(area === a ? "" : a)}>{a.replace(/[-_]+/g, " ")}</button>
                  ))}
                </div>
              )}
            </div>
            <div ref={grid} className={cx("nj-grid", tall && "is-tall")} role="listbox" aria-label="Pages" onMouseLeave={() => setPeek(null)}>
              {all === null && Array.from({ length: 12 }, (_, i) => <span key={i} className="nj-card is-waiting"><span className="nj-pic" /><b>&nbsp;</b><code>&nbsp;</code></span>)}
              {shown.map((p, i) => {
                const pic = picture(p);
                return (
                  <button key={p.key} type="button" role="option" aria-selected={p === chosen} className={cx("nj-card", p === chosen && "is-on")} style={{ "--i": Math.min(i, 20) } as CSSProperties} data-key={p.key} onClick={() => choose(p)} onDoubleClick={() => void create()} onMouseEnter={() => setPeek(p.key)} onFocus={() => setPeek(p.key)} onBlur={() => setPeek(null)} onKeyDown={(e) => walk(e, i)}>
                    <span className={cx("nj-pic", !pic && "is-none")}>{pic ? <Pic src={pic} alt="" loading="lazy" /> : <ImageOff size={15} />}</span>
                    <b>{p.name}{query(p.address) && <em> {query(p.address)}</em>}</b>
                    <code><bdi>{p.address.split("?")[0]}{p.address.includes("?") && <span>?{p.address.split("?")[1]}</span>}</bdi></code>
                  </button>
                );
              })}
              <i ref={ring} className="nj-ring" aria-hidden />
              {all !== null && shown.length === 0 && (
                <div className="nj-nothing">
                  <span>No page like “{find.trim()}”</span>
                  {find.trim().startsWith("/") && <button type="button" onClick={() => setStart(find.trim())}>Start at <code>{find.trim()}</code></button>}
                </div>
              )}
            </div>
          </section>

          <aside ref={side} className={cx("nj-side", tall && "is-tall")}>
            {/* A browser carries its address in its own bar. A phone is too narrow to show one whole, so there it sits above. */}
            {tall && address}
            <div className="nj-stage">
              <div className={cx("nj-device", tall && "is-tall")}>
                {!tall && <div className="nj-bar"><i /><i /><i />{address}</div>}
                <Shot src={shot} />
              </div>
            </div>
            <div key={onStage?.key ?? "typed"} className="nj-what">
              <b>{onStage?.name ?? (start.trim() || "/")}</b>
              <i>{says}</i>
            </div>
            {here.length > 0 && (
              <div className="nj-here">
                <span className="nj-label">Starts here{here.length > 3 && <i>{here.length}</i>}</span>
                {here.slice(0, 3).map((j) => (
                  <button key={j.id} type="button" onClick={() => navigate(journeyPath(j.id))}><StatusDot status={j.lastRun?.status} size={7} /><span>{j.name}</span></button>
                ))}
              </div>
            )}
          </aside>
        </div>

        {worlds.length > 1 && (
          <section className="nj-with" aria-label="Starting data">
            <div ref={pills} className="nj-pills" role="radiogroup" aria-label="Starting data">
              {worlds.map((w) => (
                <button key={w.key} type="button" role="radio" aria-checked={w === world} title={w.says} className={cx("nj-pill", w === world && "is-on")} onClick={() => setWorldKey(w.key)}>{w.label}</button>
              ))}
            </div>
            <Drawn key={world.key} world={world} />
          </section>
        )}

        <footer className="nj-foot">
          {project.viewports.length > 1 && <Segmented label="Runs on" value={viewport.id} onChange={setViewportId} options={project.viewports.map((v) => ({ value: v.id, label: <>{v.mobile ? <Smartphone size={14} /> : <Monitor size={14} />}{v.label}</>, title: v.width ? `${v.width} × ${v.height}` : undefined }))} />}
          <label className="screens-find nj-folder">
            <Folder size={14} />
            <input aria-label="Folder" placeholder="Folder" list="nj-folders" spellCheck={false} value={folder} onChange={(e) => ((ownFolder.current = true), setFolder(e.target.value))} />
            <datalist id="nj-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
          </label>
          <button type="button" className={cx("nj-go", !name.trim() && "is-early")} disabled={busy} onClick={create}>
            {busy ? <span className="spinner" /> : <span className="nj-dot" />}
            <span>Record</span>
            <Kbd>⌘↵</Kbd>
          </button>
        </footer>
      </div>
    </Dialog>
  );
}

/** What an address asks for beyond its page ("/inventory?view=list" asks for "view=list"), said beside the page's name. */
const query = (address: string) => decodeURIComponent(address.split("?")[1] ?? "").replace(/&/g, " ");
const columns = (grid: HTMLElement | null) => (grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 1);

const optionLabel = (f: Field | undefined, v: unknown) => (f?.type === "select" ? f.options?.map((o) => (typeof o === "string" ? { value: o, label: o } : o)).find((o) => o.value === v)?.label.replace(/\s*\(.*\)$/, "") : undefined) ?? (v === null || v === undefined || v === "" ? "" : String(v));
const hue = (word: string) => [...word].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/** What a starting point holds, drawn from its own shape: each list as its things (the one a choice field points at is
 *  marked, as the person using the app is among the people), then the single facts. Nothing here knows the project. */
function Drawn({ world }: { world: World }) {
  const v = world.values;
  if (!v) return <div className="nj-world"><span className="nj-fact">{world.says}</span></div>;
  const lists = world.fields.filter((f): f is Extract<Field, { type: "list" }> => f.type === "list");
  // A choice among a list's things ("who is using the app": one of the people) is shown on that thing, not as a fact.
  const picks = world.fields.flatMap((f) => (f.type === "select" && f.optionsFrom ? [{ list: f.optionsFrom.split(".")[0], key: f.optionsFrom.split(".")[1], value: v[f.key], label: f.label }] : []));
  // Every other single value, wherever it sits: inside a group, or a key the setup never declared.
  const facts = keysOf(world.fields, world.raw ?? v, v).filter((k) => !lists.some((l) => k.key.startsWith(l.key + ".")) && !world.fields.some((f) => f.key === k.key && f.type === "select" && f.optionsFrom));
  let n = 0;
  return (
    <div className="nj-world">
      {lists.map((l) => {
        const rows = (Array.isArray(v[l.key]) ? v[l.key] : []) as Record<string, unknown>[];
        const [lead, second] = l.fields;
        return (
          <span key={l.key} className="nj-group">
            <em>{l.label}{rows.length > 1 && <b>{rows.length}</b>}</em>
            {rows.length === 0 && <span className="nj-fact is-off">none</span>}
            {rows.map((r, i) => {
              const word = String(r[lead?.key ?? ""] ?? "");
              const pick = picks.find((p) => p.list === l.key && r[p.key] === p.value);
              return (
                <span key={i} className={cx("nj-thing", pick && "is-picked")} title={pick?.label} style={{ "--i": n++, "--h": hue(word) } as CSSProperties}>
                  <i>{word.slice(0, 1).toUpperCase()}</i>
                  {word}
                  {second && <small>{optionLabel(second, r[second.key])}</small>}
                </span>
              );
            })}
          </span>
        );
      })}
      {facts.map((k) => {
        if (k.kind === "boolean") return <span key={k.key} className={cx("nj-fact", !k.value && "is-off")} title={k.key} style={{ "--i": n++ } as CSSProperties}>{k.value ? <Check size={12} /> : <X size={12} />}{k.label}</span>;
        const said = k.secret ? "••••" : k.value === null || k.value === undefined ? "" : String(k.value);
        return said ? <span key={k.key} className={cx("nj-fact", k.to && "is-tied")} title={k.to ? `${k.key} follows ${k.to}` : k.key} style={{ "--i": n++ } as CSSProperties}><small>{k.label}</small>{said}</span> : null;
      })}
    </div>
  );
}

/** The picture on the small screen. The one before stays underneath while the next arrives, so the screen never blinks empty. */
function Shot({ src }: { src: string | null }) {
  const [now, setNow] = useState(src);
  const [under, setUnder] = useState<string | null>(null);
  if (now !== src) (setUnder(now), setNow(src));
  return (
    <div className={cx("nj-shot", !src && "is-none")}>
      {under && src && <img className="nj-under" src={under} alt="" />}
      {src ? <Pic key={src} src={src} alt="" /> : <ImageOff size={18} />}
    </div>
  );
}
