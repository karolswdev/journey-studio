// The stage: your app, live, or the picture of it at the selected step.
import { ArrowUpFromDot, CircleCheck, CircleStop, Eye, MessageSquarePlus, MousePointer2, MousePointerClick, Pause, RotateCw, SkipForward, TextCursorInput, Type, X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCan, useProject } from "../App";
import { files } from "../lib/api";
import { socket } from "../lib/socket";
import type { Box, Check, Mark, Thread } from "../lib/types";
import { ago, arriving, cx, describeStep, locatorName, mod, pageReady } from "../lib/util";
import { Button, IconButton, Kbd, MenuButton, Segmented } from "../ui";
import { useVarLabels } from "./Inspector";
import type { Editor } from "./useEditor";

export type Tool = "interact" | "check" | "comment";
export type Frame = { src: string; url: string | null; box: Box | null; checks: (Box | null)[]; caption: string; failed?: string } | null;

/** The picture for a step: from the run being viewed, otherwise the latest capture. */
export function frameFor(ed: Editor, sel: string, which: "after" | "before"): Frame {
  const doc = ed.doc!;
  const index = sel === "start" ? -1 : doc.steps.findIndex((s) => s.id === sel);
  const at = which === "before" ? index - 1 : index;
  const stepId = at < 0 ? null : doc.steps[at]?.id;
  const run = ed.viewRun;
  if (run) {
    const order = run.steps.map((s) => s.id);
    const selIndex = sel === "start" ? -1 : order.indexOf(sel);
    const r = which === "before" ? (selIndex <= 0 ? null : run.steps[selIndex - 1]) : selIndex < 0 ? null : run.steps[selIndex];
    const own = sel === "start" ? null : run.steps[selIndex];
    if (sel !== "start" && selIndex < 0) return null;
    const name = r ? r.frame : (which === "after" && sel !== "start") ? undefined : run.start?.frame;
    if (!name) return null;
    return {
      src: files.run(run.id, name),
      url: (r ? r.url : run.start?.url) ?? null,
      box: which === "before" ? own?.box ?? null : null,
      checks: which === "after" && own ? own.checks.map((c) => c.box ?? null) : [],
      caption: `Run #${run.n}`,
      failed: which === "after" && own?.status === "failed" ? own.error : undefined,
    };
  }
  const shot = stepId ? ed.shots.steps[stepId] : ed.shots.start;
  if (!shot) return null;
  const own = sel === "start" ? null : ed.shots.steps[sel];
  return { src: files.shot(ed.id, shot.file, shot.at), url: shot.url, box: which === "before" ? own?.box ?? null : null, checks: which === "after" ? own?.checks ?? [] : [], caption: `Captured ${ago(shot.at)}` };
}

type Props = {
  ed: Editor;
  tool: Tool;
  setTool: (t: Tool) => void;
  pendingMark: Mark | null;
  onMark: (mark: Mark | null) => void;
  openThread: Thread | null;
  onOpenThread: (id: string) => void;
  compare: { before: string; after: string | null; mark: Mark | null; beforeLabel: string; afterLabel: string } | null;
  canEdit: boolean;
};

export function Stage({ ed, tool, setTool, pendingMark, onMark, openThread, onOpenThread, compare, canEdit }: Props) {
  const canComment = useCan().comment;
  const doc = ed.doc!;
  const liveOn = ed.isLive;
  const [showLive, setShowLive] = useState(true);
  const [which, setWhich] = useState<"after" | "before">("after");
  useEffect(() => {
    if (liveOn) setShowLive(true);
  }, [liveOn]);

  const index = ed.selected === "start" ? -1 : doc.steps.findIndex((s) => s.id === ed.selected);
  const step = index >= 0 ? doc.steps[index] : null;
  const showingLive = liveOn && showLive && !openThread && !compare;
  const frame = useMemo(() => (openThread?.frame ? { src: files.thread(openThread.frame), url: openThread.url, box: null, checks: [], caption: `Thread #${openThread.n}` } : frameFor(ed, ed.selected, which)), [ed, openThread, which]);
  const hasBefore = !!step?.target && !openThread;

  // Threads pinned to what is on screen.
  const pins = useMemo(() => {
    if (showingLive || compare) return [];
    if (openThread) return [openThread];
    return ed.threads.filter((t) => t.status === "open" && t.mark && (t.step ?? "start") === ed.selected && which === "after");
  }, [compare, ed.selected, ed.threads, openThread, showingLive, which]);

  // The main button always picks up at the end. "Record from here" for an earlier step lives in that step's menu.
  const record = () => ed.startLive(doc.steps.length);

  return (
    <section className="stage" aria-label="Stage">
      <StageBar ed={ed} showingLive={showingLive} frame={frame} showLive={showLive} setShowLive={setShowLive} openThread={openThread} compare={!!compare} />
      <div className="stage-body">
        {compare ? (
          <Compare {...compare} />
        ) : showingLive ? (
          <LiveView ed={ed} tool={tool} setTool={setTool} canEdit={canEdit} />
        ) : frame ? (
          <Picture key={frame.src} frame={frame} tool={tool} pins={pins} pendingMark={pendingMark} onMark={onMark} onOpenThread={onOpenThread} showBoxes={!openThread} activeThread={openThread?.id ?? null} />
        ) : (
          <NoPicture ed={ed} onRecord={record} canEdit={canEdit} stepIndex={index} />
        )}
      </div>
      {!compare && (
        <div className="stage-tools">
          {showingLive ? (
            <LiveTools ed={ed} tool={tool} setTool={setTool} />
          ) : (
            <>
              {canEdit && !openThread && (frame || ed.viewRun) && (
                <Button variant="record" icon={<span className="rec-dot" />} onClick={record} disabled={liveOn} title="Open your app here and record what you do">
                  {doc.steps.length === 0 ? "Start recording" : "Continue recording"}
                </Button>
              )}
              {hasBefore && (
                <Segmented label="Which moment" value={which} onChange={setWhich} options={[{ value: "before", label: "Before", title: "The page before this step, with the control it uses" }, { value: "after", label: "After", title: "The page after this step, with its checks" }]} />
              )}
              {canComment && frame && !openThread && (
                <Button icon={<MessageSquarePlus size={15} />} className={cx(tool === "comment" && "is-on")} onClick={() => (setTool(tool === "comment" ? "interact" : "comment"), onMark(null))} kbd="M">
                  Comment
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function StageBar({ ed, showingLive, frame, showLive, setShowLive, openThread, compare }: { ed: Editor; showingLive: boolean; frame: Frame; showLive: boolean; setShowLive: (v: boolean) => void; openThread: Thread | null; compare: boolean }) {
  const live = ed.live;
  const origin = useProject().baseURL.replace(/^https?:\/\//, "");
  const [draft, setDraft] = useState<string | null>(null);
  const url = showingLive ? live?.url ?? "" : frame?.url ?? "";
  const shown = useMemo(() => {
    try {
      const u = new URL(url);
      return u.pathname + u.search + u.hash;
    } catch {
      return url;
    }
  }, [url]);
  let chip: ReactNode;
  if (compare) chip = <span className="chip">Comparing a fix</span>;
  else if (openThread) chip = <span className="chip">Thread #{openThread.n}{openThread.runN ? ` · run #${openThread.runN}` : ""}</span>;
  else if (showingLive && live) {
    const p = live.progress;
    chip =
      live.status === "starting" ? <span className="chip is-busy"><span className="spinner" />{typeof p === "string" ? p : "Starting"}</span>
      : live.status === "replaying" ? <span className="chip is-busy"><span className="spinner" />{p && typeof p !== "string" ? `Replaying step ${p.index + 1}` : "Replaying"}</span>
      : live.mode === "pick" ? <span className="chip is-accent"><MousePointerClick size={13} />Click what should be there</span>
      : live.mode === "browse" ? <span className="chip"><Pause size={13} />Not recording</span>
      : <span className="chip is-rec"><span className="rec-dot" />Recording</span>;
  } else if (ed.viewRun)
    chip = (
      <span className={cx("chip", `is-${ed.viewRun.status}`)}>
        Run #{ed.viewRun.n} · {ed.viewRun.status} · {ago(ed.viewRun.startedAt)}
        <button type="button" className="chip-x" aria-label="Back to the latest captures" title="Back to the latest captures" onClick={() => ed.openRun(null)}><X size={12} /></button>
      </span>
    );
  else chip = <span className="chip">{frame ? frame.caption : "No capture yet"}</span>;

  return (
    <header className="stage-bar">
      {chip}
      <form className="urlbar" onSubmit={(e) => (e.preventDefault(), draft && socket.send({ t: "goto", url: draft }), setDraft(null), (document.activeElement as HTMLElement)?.blur())}>
        <span className="urlbar-origin">{origin}</span>
        <input aria-label="Address" readOnly={!showingLive || live?.status !== "live"} value={draft ?? shown} placeholder="—" spellCheck={false} onChange={(e) => setDraft(e.target.value)} onBlur={() => setDraft(null)} onFocus={(e) => showingLive && e.currentTarget.select()} />
      </form>
      {ed.isLive && !compare && !openThread && (
        <>
          {showingLive && <IconButton label="Reload the page" onClick={() => socket.send({ t: "reload" })}><RotateCw size={15} /></IconButton>}
          <Segmented label="What to show" value={showLive ? "live" : "captures"} onChange={(v) => setShowLive(v === "live")} options={[{ value: "live", label: "Live" }, { value: "captures", label: "Captures" }]} />
        </>
      )}
    </header>
  );
}

// ---- fitting -----------------------------------------------------------------------------------

function useFit(natural: { w: number; h: number } | null) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !natural) return;
    const fit = (width: number, height: number) => {
      const scale = Math.min(width / natural.w, (height - 36) / natural.h, 1.25);
      setSize(scale > 0 ? { w: natural.w * scale, h: natural.h * scale } : null);
    };
    const padding = getComputedStyle(el);
    fit(el.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight), el.clientHeight - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom));
    const ro = new ResizeObserver(([entry]) => fit(entry.contentRect.width, entry.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, [natural?.w, natural?.h]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, size };
}

const pct = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });

// ---- a captured frame --------------------------------------------------------------------------

function Picture({ frame, tool, pins, pendingMark, onMark, onOpenThread, showBoxes, activeThread }: { frame: NonNullable<Frame>; tool: Tool; pins: Thread[]; pendingMark: Mark | null; onMark: (m: Mark | null) => void; onOpenThread: (id: string) => void; showBoxes: boolean; activeThread: string | null }) {
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const { ref, size } = useFit(natural);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<Mark | null>(null);
  const commenting = tool === "comment";
  const at = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  return (
    <div className="fit" ref={ref}>
      <div className={cx("frame", commenting && "is-commenting")} style={size ? { width: size.w, height: size.h } : { visibility: "hidden" }}>
        <img src={frame.src} alt="" draggable={false} onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
        {showBoxes && frame.box && <div className="hl is-target" style={pct(frame.box)}><span>Uses this</span></div>}
        {showBoxes && frame.checks.map((b, i) => b && <div key={i} className="hl is-check" style={pct(b)} />)}
        {pins.map((t) => t.mark && <MarkView key={t.id} mark={t.mark} n={t.n} active={t.id === activeThread} onClick={() => onOpenThread(t.id)} />)}
        {(draft ?? pendingMark) && <MarkView mark={(draft ?? pendingMark)!} pending />}
        {commenting && (
          <div
            className="frame-hit"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = at(e);
            }}
            onPointerMove={(e) => {
              if (!drag.current) return;
              const p = at(e), a = drag.current;
              if (Math.abs(p.x - a.x) > 0.012 || Math.abs(p.y - a.y) > 0.012) setDraft({ kind: "box", x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) });
            }}
            onPointerUp={(e) => {
              const a = drag.current;
              drag.current = null;
              if (!a) return;
              onMark(draft ?? { kind: "pin", ...at(e) });
              setDraft(null);
            }}
          />
        )}
        {frame.failed && <div className="frame-flag is-failed">Failed here</div>}
      </div>
      {commenting && !pendingMark && <p className="stage-hint">Click to pin a comment, or drag to mark an area. <Kbd>Esc</Kbd> to cancel.</p>}
    </div>
  );
}

function MarkView({ mark, n, pending, active, onClick }: { mark: Mark; n?: number; pending?: boolean; active?: boolean; onClick?: () => void }) {
  if (mark.kind === "box")
    return (
      <button type="button" className={cx("mark-box", pending && "is-pending", active && "is-active")} style={pct(mark)} onClick={onClick} aria-label={n ? `Open thread ${n}` : "New comment"}>
        {n !== undefined && <span>{n}</span>}
      </button>
    );
  return (
    <button type="button" className={cx("mark-pin", pending && "is-pending", active && "is-active")} style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%` }} onClick={onClick} aria-label={n ? `Open thread ${n}` : "New comment"}>
      <span>{n ?? "+"}</span>
    </button>
  );
}

function NoPicture({ ed, onRecord, canEdit, stepIndex }: { ed: Editor; onRecord: () => void; canEdit: boolean; stepIndex: number }) {
  const empty = ed.doc!.steps.length === 0;
  if (ed.viewRun)
    return (
      <div className="stage-empty">
        <h3>This run did not get this far</h3>
        <p>{ed.viewRun.error?.message ?? "The run stopped before this step."}</p>
        <Button onClick={() => ed.openRun(null)}>Show the latest captures</Button>
      </div>
    );
  return (
    <div className="stage-empty">
      <div className="stage-empty-art" aria-hidden><MousePointerClick size={26} /></div>
      <h3>{empty ? "Show the Studio what to do" : stepIndex >= 0 ? "No picture of this step yet" : "No picture of the starting screen yet"}</h3>
      <p>{empty ? "Your app opens right here. Click and type as a person would. Every action becomes a step you can read, edit and rerun." : "Run the journey or record from here and the Studio will capture it."}</p>
      {canEdit && (
        <div className="row">
          <Button variant="record" icon={<span className="rec-dot" />} onClick={onRecord}>{empty ? "Start recording" : "Record from here"}</Button>
          {!empty && <Button onClick={() => ed.run()}>Run journey</Button>}
        </div>
      )}
    </div>
  );
}

function Compare({ before, after, mark, beforeLabel, afterLabel }: { before: string; after: string | null; mark: Mark | null; beforeLabel: string; afterLabel: string }) {
  return (
    <div className="compare">
      <figure>
        <figcaption>{beforeLabel}</figcaption>
        <div className="compare-frame"><img src={before} alt="" />{mark && <MarkView mark={mark} pending />}</div>
      </figure>
      <figure>
        <figcaption>{afterLabel}</figcaption>
        {after ? <div className="compare-frame"><img src={after} alt="" />{mark && <MarkView mark={mark} pending />}</div> : <div className="compare-missing">The new run did not reach this step, so there is nothing to compare yet.</div>}
      </figure>
    </div>
  );
}

// ---- the live app ------------------------------------------------------------------------------

function LiveView({ ed, tool, setTool, canEdit }: { ed: Editor; tool: Tool; setTool: (t: Tool) => void; canEdit: boolean }) {
  const live = ed.live!;
  const vp = live.viewport;
  const { ref, size } = useFit(vp ? { w: vp.width, h: vp.height } : { w: 1280, h: 800 });
  const canvas = useRef<HTMLCanvasElement>(null);
  const hit = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ box: Box | null; name: string } | null>(null);
  // (see "Arriving" below) once the frame has its size, the movement into it may begin.
  useLayoutEffect(() => {
    if (!size || arriving.journey !== ed.id) return;
    arriving.journey = arriving.shot = "";
    pageReady();
    const t = setTimeout(() => setLanding(false), 900);
    return () => clearTimeout(t);
  }, [!!size]); // eslint-disable-line react-hooks/exhaustive-deps
  const [painted, setPainted] = useState(false);
  const ready = live.status === "live";
  // Arriving from choosing a page: its picture stands here until the app is drawn, and the screen it was chosen on
  // grows into this one (the frame carries the shared name only for that moment).
  const [shot] = useState(() => (arriving.shot && arriving.journey === ed.id ? arriving.shot : ""));
  const [landing, setLanding] = useState(!!shot);
  const [waited, setWaited] = useState(false);
  // The picture stays until the app is ready to be used, not merely drawn once: its own loading screens are not shown off.
  const shown = painted && (ready || !shot);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setWaited(true), 520);
    return () => clearTimeout(t);
  }, [shown]);

  useEffect(() => {
    let latest: Blob | null = null, drawing = false;
    const draw = async () => {
      if (drawing || !latest || !canvas.current) return;
      drawing = true;
      const blob = latest;
      latest = null;
      try {
        const bmp = await createImageBitmap(blob);
        const c = canvas.current;
        if (c) {
          if (c.width !== bmp.width || c.height !== bmp.height) (c.width = bmp.width), (c.height = bmp.height);
          c.getContext("2d")!.drawImage(bmp, 0, 0);
          setPainted(true);
        }
        bmp.close();
      } catch {}
      drawing = false;
      if (latest) draw();
    };
    return socket.onFrame((blob) => ((latest = blob), draw()));
  }, []);
  useEffect(() => socket.on((m) => m.live && m.t === "hover" && setHover(m.box ? { box: m.box, name: m.name } : null)), []);
  useEffect(() => {
    if (ready) hit.current?.focus({ preventScroll: true });
  }, [ready]);

  const lastMove = useRef(0);
  const frac = (e: React.MouseEvent | React.WheelEvent) => {
    const r = hit.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const picking = live.mode === "pick";
  const blocked = !ed.inSync;

  return (
    <div className="fit" ref={ref}>
      {live.focus && !picking && live.vars.length > 0 && ready && live.mode === "record" && <InsertBar ed={ed} />}
      <div className={cx("frame is-live", landing && "is-landing", picking && "is-picking", live.mode === "record" && ready && "is-recording")} style={size ? { width: size.w, height: size.h } : { visibility: "hidden" }}>
        <canvas ref={canvas} className={cx(shown && "is-in")} />
        {!waited && (
          <div className={cx("frame-wait", shot && "has-shot", shown && "is-out")}>
            {shot ? <img src={shot} alt="" /> : <span className="spinner is-lg" />}
            <span className="frame-wait-says">{shot && <span className="spinner" />}{typeof live.progress === "string" ? live.progress : "Opening your app"}</span>
          </div>
        )}
        {picking && hover?.box && <div className="hl is-hover" style={pct(hover.box)}><span>{hover.name.slice(0, 48)}</span></div>}
        <div
          ref={hit}
          className="frame-hit"
          data-live
          tabIndex={0}
          aria-label="Your app, live. Click and type here."
          onContextMenu={(e) => e.preventDefault()}
          onMouseMove={(e) => {
            const now = performance.now();
            if (now - lastMove.current < 33) return;
            lastMove.current = now;
            socket.send({ t: "mouse", type: "move", ...frac(e) });
          }}
          onMouseDown={(e) => {
            if (e.button !== 0 || !ready) return;
            e.currentTarget.focus({ preventScroll: true });
            ed.setChoosing(null);
            socket.send({ t: "mouse", type: "down", ...frac(e) });
            e.preventDefault();
          }}
          onMouseUp={(e) => e.button === 0 && ready && socket.send({ t: "mouse", type: "up", ...frac(e) })}
          onWheel={(e) => socket.send({ t: "mouse", type: "wheel", ...frac(e), dx: e.deltaX, dy: e.deltaY })}
          onKeyDown={(e) => {
            if (!ready) return;
            // Studio shortcuts are not for the app. "." closes the live page; sending it on recorded a stray "Press ." step.
            const studio = (e.metaKey || e.ctrlKey) && ["k", "z", "Enter", "s", "."].includes(e.key);
            if (studio) return;
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") return; // handled by onPaste
            if (e.key === "Escape" && tool !== "interact") return;
            e.preventDefault();
            e.stopPropagation();
            socket.send({ t: "key", type: "down", key: e.key });
          }}
          onKeyUp={(e) => ready && socket.send({ t: "key", type: "up", key: e.key })}
          onPaste={(e) => (e.preventDefault(), socket.send({ t: "paste", text: e.clipboardData.getData("text/plain") }))}
        />
        {ed.choosing && <Choices ed={ed} />}
        {ed.picked && ed.picked.purpose === "check" && <PickedCard ed={ed} canEdit={canEdit} onDone={() => setTool("interact")} />}
      </div>
      {blocked && ready ? (
        <div className="stage-banner is-warn">
          <span>The steps changed since the page got here, so recording is paused.</span>
          <Button size="sm" onClick={() => ed.startLive(Math.max(0, ed.doc!.steps.findIndex((s) => s.id === ed.selected) + 1) || ed.doc!.steps.length)}>Replay to catch up</Button>
        </div>
      ) : live.problem && ready ? (
        <div className="stage-banner is-fail">
          <span><b>{live.problem.index !== undefined ? `Step ${live.problem.index + 1} could not be replayed. ` : ""}</b>{live.problem.message} {live.problem.hint ?? ""} You can do it by hand in the page and keep going.</span>
        </div>
      ) : picking ? (
        <p className="stage-hint">Point at what should be on the page and click it. <Kbd>Esc</Kbd> when you are done.</p>
      ) : null}
    </div>
  );
}

/** Offers the setup's named values while a field is focused: "Shopper's email" instead of a made-up address. */
function InsertBar({ ed }: { ed: Editor }) {
  const focus = ed.live!.focus!;
  return (
    <div className="insertbar" role="toolbar" aria-label="Type a named value">
      <span><TextCursorInput size={13} /> Type into <b>{focus.label}</b></span>
      {ed.live!.vars.filter((v) => !v.scenario).map((v) => (
        <button key={v.name} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => socket.send({ t: "insert", name: v.name })} title={`Types this journey's ${v.label.toLowerCase()} and records it by name, so it works on every run`}>
          {v.label}
        </button>
      ))}
      {/* Any key of the scenario can be typed by name too: the step then follows the scenario. */}
      {ed.live!.vars.some((v) => v.scenario) && (
        <MenuButton label="A key of the scenario" variant="button" className="insertbar-more" items={() => ed.live!.vars.filter((v) => v.scenario).map((v) => ({ label: v.label, hint: v.value || undefined, onSelect: () => socket.send({ t: "insert", name: v.name }) }))}>Scenario</MenuButton>
      )}
    </div>
  );
}

function Choices({ ed }: { ed: Editor }) {
  const c = ed.choosing!;
  const pick = (value: string | null) => (socket.send({ t: "choose", value }), ed.setChoosing(null));
  return (
    <div className="choices" style={c.box ? { left: `${c.box.x * 100}%`, top: `${(c.box.y + c.box.h) * 100}%`, minWidth: `${c.box.w * 100}%` } : { left: "40%", top: "40%" }} role="listbox" aria-label={c.label}>
      {c.options.map((o) => (
        <button key={o.value} type="button" role="option" aria-selected={o.selected} disabled={o.disabled} className={cx(o.selected && "is-on")} onClick={() => pick(o.label)}>
          {o.label}
        </button>
      ))}
      <button type="button" className="choices-cancel" onClick={() => pick(null)}>Cancel</button>
    </div>
  );
}

/** After pointing at something: say what should be true about it. */
function PickedCard({ ed, canEdit, onDone }: { ed: Editor; canEdit: boolean; onDone: () => void }) {
  const { element } = ed.picked!;
  const { labels } = useVarLabels(ed.doc);
  const doc = ed.doc!;
  // Checks describe the page after the last thing that happened.
  const stepId = ed.executed.at(-1) ?? null;
  const step = doc.steps.find((s) => s.id === stepId);
  const add = (check: Omit<Check, "id">) => {
    if (!canEdit) return;
    if (step) ed.addCheck(step.id, check);
    else ed.insertStep({ action: "expect", expect: [{ ...check, id: "" } as Check] }, 0, "Add check");
    ed.setPicked(null);
  };
  const box = element.box;
  // Sit just under the element, or above it near the bottom edge. A huge element gets the card in the middle.
  const huge = !box || box.h > 0.55 || box.y < 0 || box.y > 0.95;
  const below = !huge && box!.y + box!.h < 0.62;
  // What holds on the page right now, or (asked for) what should hold instead when the page is wrong: such a check
  // fails until the app is put right.
  const [otherwise, setOtherwise] = useState(false);
  const contrary = (c: Omit<Check, "id">): Omit<Check, "id"> | null =>
    c.type === "text" ? { type: "absent", text: c.text } : c.type === "visible" ? { type: "hidden", target: c.target } : c.type === "enabled" ? { type: "disabled", target: c.target } : c.type === "disabled" ? { type: "enabled", target: c.target } : null;
  const options = otherwise ? element.checks.flatMap((c) => contrary(c) ?? []) : element.checks;
  const named = (name: string) => labels[name] ?? name;
  const show = (v = "") => v.split(/(\{\{\s*[\w.-]+\s*\}\})/).map((part, i) => {
    const m = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(part);
    return m ? <span key={i} className="var">{named(m[1])}</span> : part.length > 46 ? part.slice(0, 46) + "…" : part;
  });
  return (
    <div className="picked" style={huge ? { left: "calc(50% - 150px)", top: "22%" } : { left: `${Math.max(0, Math.min(box!.x, 0.6)) * 100}%`, top: below ? `calc(${(box!.y + box!.h) * 100}% + 8px)` : undefined, bottom: below ? undefined : `calc(${(1 - box!.y) * 100}% + 8px)` }}>
      <header>
        <b>{element.name.slice(0, 60) || "This element"}</b>
        <span>{step ? `after “${describeStep(step, labels)}”` : "on the starting screen"}</span>
      </header>
      {options.length === 0 && !otherwise && <p className="picked-note">This part of the page has no text or name the Studio can rely on. Point at something inside it, like a heading, a label or a button.</p>}
      {options.map((c, i) => {
        const fragile = !!c.target?.css;
        return (
          <button key={i} type="button" autoFocus={i === 0} className={fragile ? "is-quiet" : undefined} onClick={() => add(c)}>
            {c.type === "text" || c.type === "absent" ? <Type size={14} /> : c.type === "value" ? <CircleCheck size={14} /> : <Eye size={14} />}
            {c.type === "absent" ? <span>The page does not show <q>{show(c.text)}</q></span> : c.type === "hidden" ? <span><b>{locatorName(c.target).slice(0, 40)}</b> is gone</span> : c.type === "text" ? <span>The page shows <q>{show(c.text)}</q></span> : c.type === "value" ? <span>It contains <q>{show(c.value)}</q></span> : c.type === "enabled" || c.type === "disabled" ? <span><b>{locatorName(c.target).slice(0, 40)}</b> is {c.type}</span> : fragile ? <span>This exact element is visible <i>(breaks if the layout changes)</i></span> : <span><b>{locatorName(c.target).slice(0, 40)}</b> is visible</span>}
          </button>
        );
      })}
      <footer>
        {element.checks.length > 0 && <button type="button" onClick={() => setOtherwise(!otherwise)} title="Check for the opposite of what the page shows now: it fails until the app is put right">{otherwise ? "As it is" : "Otherwise"}</button>}
        <button type="button" onClick={() => socket.send({ t: "climb", delta: 1 })} title="Use the element around this one"><ArrowUpFromDot size={13} /> Widen</button>
        <button type="button" onClick={() => (ed.setPicked(null), onDone())}>Done</button>
      </footer>
    </div>
  );
}

function LiveTools({ ed, tool, setTool }: { ed: Editor; tool: Tool; setTool: (t: Tool) => void }) {
  const live = ed.live!;
  const doc = ed.doc!;
  const ready = live.status === "live";
  const next = ed.inSync ? doc.steps[ed.executed.length] : undefined;
  const rest = ed.inSync ? doc.steps.slice(ed.executed.length) : [];
  return (
    <>
      <Segmented
        label="Recording"
        value={live.mode === "browse" ? "browse" : "record"}
        onChange={(v) => (setTool("interact"), socket.send({ t: "mode", mode: v }))}
        options={[
          { value: "record", label: <><span className="rec-dot" /> Record</>, title: "What you do in the page becomes steps", disabled: !ready || !ed.inSync },
          { value: "browse", label: <><MousePointer2 size={13} /> Just browse</>, title: "Use the page without recording", disabled: !ready },
        ]}
      />
      <Button icon={<CircleCheck size={15} />} className={cx(tool === "check" && "is-on")} disabled={!ready} kbd="C" onClick={() => setTool(tool === "check" ? "interact" : "check")} title="Point at something that should be on the page">
        Add check
      </Button>
      {next && (
        <>
          <Button icon={<SkipForward size={15} />} disabled={!ready} onClick={() => socket.send({ t: "forward", steps: [next] })} title={`Play “${describeStep(next)}” in the page`}>Next step</Button>
          {rest.length > 1 && <Button disabled={!ready} onClick={() => socket.send({ t: "forward", steps: rest })} title="Play the remaining steps in the page">Play the rest</Button>}
        </>
      )}
      <Button icon={<CircleStop size={15} />} onClick={ed.stopLive} title={`Close the live page (${mod}.)`}>Done</Button>
    </>
  );
}
