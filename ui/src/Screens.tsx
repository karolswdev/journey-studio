// Screens: the app as a designer sees it. Every page, dialog and menu with its current picture, taken from the
// running app by scans and journeys, to browse, to write notes on, and to point at and discuss. The same things are
// the "Pages" of the developer's side; here they are pictures first.
import { ArrowLeft, ChevronLeft, ChevronRight, Circle, Github, MapPin, MessageSquarePlus, MoveUpRight, Search, Square, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCan, useProject } from "./App";
import { api, files, type Capture, type PageDef } from "./lib/api";
import { socket } from "./lib/socket";
import type { Mark, PageThumb, PageView, Thread } from "./lib/types";
import { ago, cx, growFrom, markPoint, navigate, pageReady, plural, returning, setQuery, useData, useHotkeys, useLocation } from "./lib/util";
import { Button, Empty, Pic, Segmented, useToast } from "./ui";

const src = (t: PageThumb) => t.url ?? (t.journey ? files.shot(t.journey, t.name, t.at) : files.page(t.name, t.at));
/** A picture taken elsewhere (a phone app's capture), given the shape of a screen so it is browsed and discussed the same way. */
const fromCapture = (group: { id: string; title: string }, c: Capture): PageView => {
  const thumb = (file: string): PageThumb => ({ name: file, at: 0, url: files.capture(group.id, file), capture: { group: group.id, file } });
  return { key: `c:${group.id}/${c.id}`, id: `capture:${group.id}/${c.id}`, name: c.name, route: null, layer: null, notes: c.notes, declared: true, journeys: [], thumb: thumb(c.parts[0].file), elements: [], more: [], shots: c.parts.length > 1 ? c.parts.map((p) => ({ who: p.label, thumb: thumb(p.file), boxes: {} })) : [], opens: [], on: [], captured: group.title } as PageView & { captured: string };
};
const areaOf = (route: string | null) => (route ? route.split("/").filter((s) => s && !s.startsWith(":") && s !== "*")[0] ?? "start" : "");
const title = (s: string) => s.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const KIND = { design: "Design", bug: "Bug", question: "Question" } as const;

export function Screens() {
  const project = useProject();
  const toast = useToast();
  const { query } = useLocation();
  const data = useData(() => api.pages(), []);
  const threads = useData(() => api.threads({}), []);
  const reference = useData(() => api.reference(), []);
  const sizes = useData(() => api.pageSizes().then((r) => r.sizes.filter((s) => Object.keys(s.shots).length), () => []), []);
  useEffect(() => socket.on((m) => ((m.t === "journeys" || (m.t === "run" && m.done)) && (data.reload(), sizes.reload()), m.t === "threads" && threads.reload())), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The screens as pictured at another size, when the project asks for one (a phone). The first size is the one definitions are made from.
  const size = (sizes.data ?? []).find((s) => s.id === query.get("size")) ?? null;
  const sizeOptions = [{ value: "", label: project.viewports[0]?.label ?? "Desktop" }, ...(sizes.data ?? []).map((s) => ({ value: s.id, label: s.label }))];
  const [find, setFind] = useState("");
  const [show, setShow] = useState<"all" | "pages" | "dialogs" | "talked">("all");
  const ar = size ? size.width / size.height : project.viewports[0]?.width && project.viewports[0]?.height ? project.viewports[0].width / project.viewports[0].height : 1.6;

  const all = useMemo(() => {
    const seen = [...(data.data?.pages ?? []), ...(data.data?.proposals ?? [])].filter((p) => p.route !== "/*" && !p.problem && p.thumb);
    if (!size) return seen;
    // At another size a screen is its picture there, or it is not shown: nothing is stretched to stand in.
    const at = (g: { name: string; at: number }): PageThumb => ({ name: g.name, at: g.at, scan: true, url: files.page(g.name, g.at, size.id) });
    return seen.flatMap((p) => {
      const got = size.shots[p.key];
      return got?.length ? [{ ...p, thumb: at(got[0]), shots: got.length > 1 ? got.map((g) => ({ who: g.who, thumb: at(g), boxes: {} })) : [] }] : [];
    });
  }, [data.data, size]);
  const captured = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (reference.data?.captures ?? []).map((g) => ({ ...g, screens: g.items.map((c) => fromCapture(g, c)).filter((p) => (show === "all" || (show === "talked" && openCount(p) > 0)) && (!q || `${p.name} ${p.id} ${p.notes ?? ""}`.toLowerCase().includes(q))) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference.data, find, show, threads.data]);
  const open = useMemo(() => {
    const out: Record<string, Thread[]> = {};
    for (const t of threads.data ?? []) if (t.page) (out[t.page] ??= []).push(t);
    return out;
  }, [threads.data]);
  const openCount = (p: PageView) => (open[p.id] ?? []).filter((t) => t.status === "open").length;

  // A dialog is kept with the page it opens on, so a designer finds it where a person would.
  const groups = useMemo(() => {
    const byKey = new Map(all.map((p) => [p.key, p]));
    const areaFor = (p: PageView) => (p.layer ? areaOf(byKey.get(p.on[0]?.key ?? "")?.route ?? p.route) || "everywhere" : areaOf(p.route));
    const q = find.trim().toLowerCase();
    const kept = all.filter((p) => (show === "all" || (show === "pages" ? !p.layer : show === "dialogs" ? !!p.layer : openCount(p) > 0)) && (!q || `${p.name} ${p.route ?? ""} ${p.id} ${p.elements.map((e) => e.name).join(" ")}`.toLowerCase().includes(q)));
    const out = new Map<string, PageView[]>();
    for (const p of kept) (out.get(areaFor(p)) ?? out.set(areaFor(p), []).get(areaFor(p))!).push(p);
    for (const list of out.values()) list.sort((a, b) => Number(!!a.layer) - Number(!!b.layer) || (a.route ?? "").localeCompare(b.route ?? "") || a.name.localeCompare(b.name));
    return [...out].sort((a, b) => (a[0] === "start" ? -1 : b[0] === "start" ? 1 : a[0].localeCompare(b[0])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, find, show, open]);
  const order = groups.flatMap(([, list]) => list);

  // Opening a screen grows its picture into the page; coming back shrinks it into its card again.
  const open1 = (p: PageView, card: HTMLElement) => (growFrom(card.querySelector(".screen-pic")), setQuery({ p: p.key }, false, true));
  const [back, setBack] = useState<string | null>(returning.key);
  const keyNow = query.get("p");
  useEffect(() => {
    if (keyNow || !data.data) return;
    const came = returning.key;
    returning.key = null;
    if (came) document.querySelector(`[data-screen="${CSS.escape(came)}"]`)?.scrollIntoView({ block: "center" });
    pageReady();
    const t = window.setTimeout(() => setBack(null), 700);
    return () => window.clearTimeout(t);
  }, [keyNow, !!data.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void (keyNow && setBack(keyNow)), [keyNow]);
  const key = keyNow;
  const everything = [...all, ...captured.flatMap((g) => g.screens)];
  const page = key ? everything.find((p) => p.key === key || p.id === key) ?? null : null;
  if (!data.data) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  const isCaptured = !!page?.key.startsWith("c:");
  const sizesOf = page && !isCaptured ? sizeOptions.filter((o) => !o.value || (sizes.data ?? []).find((s) => s.id === o.value)?.shots[page.key]?.length) : [];
  if (page) return <Screen key={page.key + (size?.id ?? "")} size={isCaptured ? null : size?.id ?? null} sizes={sizesOf} page={page} all={all} order={page.key.startsWith("c:") ? captured.find((g) => g.screens.includes(page))?.screens ?? [page] : order.length ? order : all} threads={open[page.id] ?? []} ar={ar} reload={() => (data.reload(), threads.reload())} toast={toast} />;

  return (
    <div className="page screens">
      <div className="page-head">
        <div>
          <h1>Screens</h1>
          <p className="muted">{plural(all.filter((p) => !p.layer).length, "page")} · {plural(all.filter((p) => p.layer).length, "dialog")}</p>
        </div>
        <div className="screens-tools">
          <label className="screens-find"><Search size={14} /><input aria-label="Find a screen" placeholder="Find" value={find} onChange={(e) => setFind(e.target.value)} /></label>
          <Segmented label="Which screens" value={show} onChange={setShow} options={[{ value: "all", label: "All" }, { value: "pages", label: "Pages" }, { value: "dialogs", label: "Dialogs" }, { value: "talked", label: "Commented" }]} />
          {sizeOptions.length > 1 && <Segmented label="Size" value={size?.id ?? ""} onChange={(v) => setQuery({ size: v || null })} options={sizeOptions} />}
        </div>
      </div>
      {!all.length ? (
        <Empty title="No screens yet">Scan the app from Pages, or run a journey: every page it passes through appears here.</Empty>
      ) : !order.length && !captured.some((g) => g.screens.length) ? (
        <p className="muted">Nothing matches.</p>
      ) : (
        <div className={cx("screens-grid", size && size.height > size.width && "is-tall")}>
          {order.map((p, i) => (
            <button key={p.key} type="button" data-screen={p.key} className={cx("screen-card", p.layer && "is-layer", !p.declared && "is-new")} style={{ "--i": Math.min(i, 30) } as React.CSSProperties} onClick={(e) => open1(p, e.currentTarget)}>
              <span className="screen-pic" style={{ aspectRatio: String(ar), ...(back === p.key ? { viewTransitionName: "journey-shot" } : {}) }}><Pic src={src(p.thumb!)} alt="" loading={back === p.key ? "eager" : "lazy"} /></span>
              <b>{p.name}</b>
              <span>{p.layer ? `${p.layer.kind}${p.on[0] ? ` · ${p.on[0].name}` : ""}` : p.route}</span>
              {openCount(p) > 0 && <i className="screen-talk" title={plural(openCount(p), "open comment")}>{openCount(p)}</i>}
            </button>
          ))}
        </div>
      )}
      {captured.filter((g) => g.screens.length || g.problem).map((g) => (
        <section key={g.id} className="screens-group is-captured">
          <h2>{g.title}<i>{g.screens.length}</i></h2>
          {g.problem && <p className="muted small">{g.problem}</p>}
          <div className="screens-grid is-tall">
            {g.screens.map((p, i) => (
              <button key={p.key} type="button" data-screen={p.key} className="screen-card" style={{ "--i": Math.min(i, 30) } as React.CSSProperties} onClick={(e) => open1(p, e.currentTarget)}>
                <span className="screen-pic" style={back === p.key ? { viewTransitionName: "journey-shot" } : undefined}><Pic src={src(p.thumb!)} alt="" loading={back === p.key ? "eager" : "lazy"} /></span>
                <b>{p.name}</b>
                <span>{p.id.split("/").pop()}</span>
                {openCount(p) > 0 && <i className="screen-talk" title={plural(openCount(p), "open comment")}>{openCount(p)}</i>}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** One screen: its picture, the notes on it, what opens from it, the journeys through it, and what people said. */
function Screen({ page, all, order, threads, ar, reload, toast, size, sizes }: { page: PageView; all: PageView[]; order: PageView[]; threads: Thread[]; ar: number; reload: () => void; toast: ReturnType<typeof useToast>; size: string | null; sizes: { value: string; label: string }[] }) {
  const project = useProject();
  const { query } = useLocation();
  const { comment: canComment, resolve: canResolve, manage: canEdit } = useCan();
  const isCapture = page.key.startsWith("c:");
  const who = query.get("v");
  const shot = page.shots.find((x) => x.who === who) ?? null;
  const thumb = shot?.thumb ?? page.thumb!;
  const source = src(thumb);
  const [picture, setPicture] = useState<{ source: string; ratio: number } | null>(null);
  const ratio = (picture?.source === source ? picture.ratio : null) ?? (isCapture ? 9 / 19.5 : ar);
  const readPicture = useCallback((img: HTMLImageElement | null) => {
    if (!img?.complete || !img.naturalWidth || !img.naturalHeight) return;
    const ratio = img.naturalWidth / img.naturalHeight;
    setPicture((current) => current?.source === source && current.ratio === ratio ? current : { source, ratio });
  }, [source]);
  useLayoutEffect(() => {
    if (picture?.source === source) pageReady();
  }, [picture, source]);
  const [pinning, setPinning] = useState(false);
  const [draft, setDraft] = useState<Mark | null>(null);
  const [shape, setShapeKind] = useState<Mark["kind"]>("pin");
  const [label, setLabel] = useState("");
  const dragging = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    dragging.current = null;
    setDraft(null);
  }, [source]);
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<Thread["kind"]>("design");
  const [reply, setReply] = useState("");
  const [notes, setNotes] = useState(page.notes ?? "");
  const [busy, setBusy] = useState(false);
  const pic = useRef<HTMLDivElement>(null);
  const at = order.findIndex((p) => p.key === page.key);
  const go = (d: number) => order[at + d] && setQuery({ p: order[at + d].key, v: null, thread: null });
  const where = (e: React.PointerEvent) => {
    const r = pic.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const leave = () => ((returning.key = page.key), setQuery({ p: null, v: null, thread: null }, false, true));
  const openId = query.get("thread");
  const thread = threads.find((t) => t.id === openId) ?? null;
  const live = threads.filter((t) => t.status === "open");
  // A mark belongs to the picture it was made on: one made on the desktop picture is not drawn on the phone's.
  const first = project.viewports[0]?.id ?? "";
  const shown = threads.filter((t) => {
    if (!t.mark || picture?.source !== source || (t.viewport || first) !== (size ?? first) || (t.status !== "open" && t.id !== openId)) return false;
    const marked = t.who ? page.shots.find((s) => s.who === t.who)?.thumb : page.thumb;
    return marked && src(marked) === source;
  });
  useHotkeys({ ArrowLeft: () => go(-1), ArrowRight: () => go(1), c: () => canComment && setPinning((v) => !v), Escape: () => (draft ? setDraft(null) : pinning ? setPinning(false) : openId ? setQuery({ thread: null }) : leave()) });

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      reload();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
    setBusy(false);
  };
  const post = () => act(async () => {
    const t = await api.createThread({ page: page.id, pageName: page.name, layer: page.layer?.kind, who: shot?.who ?? "", shot: thumb.name, shotJourney: thumb.journey, capture: thumb.capture, viewport: size ?? project.viewports[0]?.id ?? "", url: page.route ?? "", mark: draft ? { ...draft, ...(label.trim() ? { label: label.trim() } : {}) } : null, body, kind });
    setDraft(null);
    setLabel("");
    setBody("");
    setPinning(false);
    setQuery({ thread: t.id });
  });
  const saveNotes = () => notes.trim() !== (page.notes ?? "") && act(async () => {
    // A capture's note is a file beside the project's other notes on its screens.
    if (isCapture) return void (await api.saveCaptureNote(page.key.slice(2).split("/")[0], page.key.slice(2).split("/").slice(1).join("/"), notes));
    const def: PageDef = { name: page.name, ...(page.route ? { route: page.route } : {}), ...(page.layer ? { [page.layer.kind]: page.layer.name || true } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}), elements: Object.fromEntries(page.elements.map((e) => [e.id, e.optional ? { ...e.locator, optional: true } : e.locator])) };
    if (!page.declared) await api.declarePage(page.id);
    await api.savePage(page.id, def);
  });

  return (
    <div className="screen">
      <header className="screen-bar">
        <button type="button" className="screen-back" onClick={leave}><ArrowLeft size={15} />Screens</button>
        <h1>{page.name}</h1>
        <code>{isCapture ? page.id.split("/").pop() : page.layer ? page.layer.kind : page.route}</code>
        <span className="screen-nav">
          <button type="button" aria-label="Previous screen" disabled={at <= 0} onClick={() => go(-1)}><ChevronLeft size={16} /></button>
          <i>{at + 1} / {order.length}</i>
          <button type="button" aria-label="Next screen" disabled={at >= order.length - 1} onClick={() => go(1)}><ChevronRight size={16} /></button>
        </span>
        {sizes.length > 1 && <Segmented label="Size" value={size ?? ""} onChange={(v) => setQuery({ size: v || null, thread: null })} options={sizes} />}
        {canComment && <Button size="sm" icon={<MessageSquarePlus size={14} />} kbd="C" className={cx(pinning && "is-on")} onClick={() => (setPinning(!pinning), setDraft(null))}>Comment</Button>}
      </header>

      <div className="screen-body">
        <div className="screen-stage">
          <div ref={pic} className={cx("screen-shot", pinning && "is-pinning", ratio < 1 && "is-capture")} style={{ "--shot-ratio": ratio } as React.CSSProperties}
            onPointerDown={(e) => {
              if (!pinning || !pic.current || picture?.source !== source || (e.target as HTMLElement).closest(".screen-pin")) return;
              const at = where(e);
              dragging.current = at;
              setDraft(shape === "pin" ? { kind: "pin", ...at } : null);
              if (shape !== "pin") e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const from = dragging.current;
              if (!from || shape === "pin") return;
              const to = where(e);
              if (Math.hypot(to.x - from.x, to.y - from.y) < 0.012) return;
              setDraft(shape === "arrow" ? { kind: "arrow", x: from.x, y: from.y, x2: to.x, y2: to.y } : { kind: shape, x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) });
            }}
            onPointerUp={(e) => {
              // A click with a drawing tool, with no drag to speak of, is a pin after all.
              if (dragging.current && shape !== "pin" && !draft) setDraft({ kind: "pin", ...where(e) });
              dragging.current = null;
            }}>
            <img key={source} src={source} alt={page.name} draggable={false} ref={readPicture} onLoad={(e) => readPicture(e.currentTarget)} />
            {[...shown.map((t) => ({ t, m: t.mark! })), ...(draft ? [{ t: null, m: draft }] : [])].map(({ t, m }) => {
              // An arrow's number sits at its tail, so the head stays on the thing it points at.
              const at = m.kind === "arrow" ? { x: m.x, y: m.y } : markPoint(m), on = !t || t.id === openId;
              return (
                <span key={t?.id ?? "draft"} className={cx("screen-mark", on && "is-on", t?.status === "resolved" && "is-done")}>
                  {(m.kind === "box" || m.kind === "ellipse") && <i className={cx("screen-shape", m.kind === "ellipse" && "is-round")} style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }} />}
                  {m.kind === "arrow" && (
                    <svg className="screen-arrow" aria-hidden>
                      <defs><marker id={`tip-${t?.id ?? "draft"}`} viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0.6 10 5 0 9.4z" fill="context-stroke" /></marker></defs>
                      <line className="is-under" x1={`${m.x * 100}%`} y1={`${m.y * 100}%`} x2={`${m.x2 * 100}%`} y2={`${m.y2 * 100}%`} />
                      <line x1={`${m.x * 100}%`} y1={`${m.y * 100}%`} x2={`${m.x2 * 100}%`} y2={`${m.y2 * 100}%`} markerEnd={`url(#tip-${t?.id ?? "draft"})`} />
                    </svg>
                  )}
                  {t ? <button type="button" className="screen-pin" style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }} title={t.body.split("\n")[0]} onClick={(e) => (e.stopPropagation(), setQuery({ thread: t.id }))}>{t.n}</button> : m.kind === "pin" && <i className="screen-pin is-draft" style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }} />}
                  {(m.label || (!t && label.trim())) && <b className={cx("screen-label", at.x > 0.72 && "is-left")} style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}>{t ? m.label : label.trim()}</b>}
                </span>
              );
            })}
          </div>
          {page.shots.length > 1 && (
            <div className="screen-variants">
              {page.shots.map((s) => <button key={s.who} type="button" className={cx((shot?.who ?? page.shots[0].who) === s.who && "is-on")} onClick={() => setQuery({ v: s.who })}>{s.who}</button>)}
            </div>
          )}
          {page.opens.length > 0 && (
            <div className="screen-opens">
              <h3>Opens</h3>
              <div>
                {page.opens.map((o) => {
                  const target = all.find((p) => p.key === o.key);
                  return (
                    <button key={o.key} type="button" onClick={() => setQuery({ p: o.key, v: null, thread: null })}>
                      <span style={{ aspectRatio: String(ar) }}>{target?.thumb && <Pic src={src(target.thumb)} alt="" loading="lazy" />}</span>
                      <b>{o.name}</b>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <aside className="screen-side">
          {pinning || draft ? (
            <form className="screen-compose" onSubmit={(e) => (e.preventDefault(), void post())}>
              <div className="screen-shapes" role="radiogroup" aria-label="How to mark it">
                {([["pin", MapPin, "Pin"], ["box", Square, "Box"], ["ellipse", Circle, "Ellipse"], ["arrow", MoveUpRight, "Arrow"]] as const).map(([k, Icon, name]) => (
                  <button key={k} type="button" role="radio" aria-checked={shape === k} aria-label={name} title={name} className={cx(shape === k && "is-on")} onClick={() => (setShapeKind(k), setDraft(null))}><Icon size={14} /></button>
                ))}
                <input className="input" aria-label="A few words on the mark" placeholder="Label" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
              </div>
              <textarea className="input" rows={4} autoFocus placeholder="What should change here, or what is unclear?" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && body.trim() && void post()} />
              <div className="screen-compose-row">
                <Segmented label="Kind" value={kind} onChange={setKind} options={[{ value: "design", label: "Design" }, { value: "bug", label: "Bug" }, { value: "question", label: "Question" }]} />
                <Button size="sm" variant="primary" type="submit" busy={busy} disabled={!body.trim() || busy}>Post</Button>
              </div>
            </form>
          ) : thread ? (
            <section className="screen-thread">
              <header><b>#{thread.n} · {KIND[thread.kind]}</b><span>{thread.author} · {ago(thread.createdAt)}</span><button type="button" aria-label="Close" onClick={() => setQuery({ thread: null })}><X size={14} /></button></header>
              <p>{thread.body}</p>
              {thread.activity.filter((a) => a.kind === "comment").map((a) => <div key={a.id} className="screen-reply"><b>{a.by}</b><span>{ago(a.at)}</span><p>{a.body}</p></div>)}
              {canComment && (
                <form onSubmit={(e) => (e.preventDefault(), reply.trim() && void act(async () => (await api.comment(thread.id, reply), setReply(""))))}>
                  <input className="input" aria-label="Reply" placeholder="Reply" value={reply} onChange={(e) => setReply(e.target.value)} />
                </form>
              )}
              <div className="screen-thread-acts">
                {thread.github ? <a className="chip" href={thread.github.url} target="_blank" rel="noreferrer"><Github size={12} /> #{thread.github.number}</a> : project.github.enabled && canComment && <Button size="sm" icon={<Github size={13} />} disabled={busy} onClick={() => act(() => api.sendToGitHub(thread.id))}>Send to GitHub</Button>}
                {canResolve && <Button size="sm" disabled={busy} onClick={() => act(() => api.patchThread(thread.id, { status: thread.status === "open" ? "resolved" : "open" }))}>{thread.status === "open" ? "Resolve" : "Reopen"}</Button>}
              </div>
            </section>
          ) : (
            <>
              <section>
                <h3>Notes</h3>
                <textarea className="screen-notes" aria-label="Design notes" placeholder={canEdit ? "What this screen is for. What is still undecided." : "No notes"} disabled={!canEdit} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => void saveNotes()} />
              </section>
              <section>
                <h3>Comments{live.length > 0 && <i>{live.length}</i>}</h3>
                {threads.length === 0 && <p className="muted small">None yet.</p>}
                {[...live, ...threads.filter((t) => t.status !== "open")].map((t) => (
                  <button key={t.id} type="button" className={cx("screen-talk-row", t.status !== "open" && "is-done")} onClick={() => setQuery({ thread: t.id })}>
                    <i>{t.n}</i><b>{t.body.split("\n")[0]}</b><span>{t.author} · {ago(t.updatedAt)}</span>
                  </button>
                ))}
              </section>
              {page.on.length > 0 && (
                <section>
                  <h3>Opens on</h3>
                  <div className="screen-links">{page.on.map((o) => <button key={o.key} type="button" onClick={() => setQuery({ p: o.key, v: null })}>{o.name}</button>)}</div>
                </section>
              )}
              {page.journeys.length > 0 && (
                <section>
                  <h3>Journeys through here</h3>
                  <div className="screen-links">{page.journeys.map((j) => <button key={j} type="button" onClick={() => navigate(`/s/${j}`, { morph: true })}>{title(j.split("/").pop() ?? j)}</button>)}</div>
                </section>
              )}
              {!isCapture && <section>
                <h3>On it</h3>
                <p className="screen-els">{page.elements.slice(0, 40).map((e) => e.name).join(" · ") || "Nothing named yet"}</p>
              </section>}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
