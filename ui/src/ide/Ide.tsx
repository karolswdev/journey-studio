// The developer's side of a journey: the files it lives in, its source, and what the last run printed.
import { Check, ChevronDown, ChevronRight, FileJson, Folder, Pencil, TerminalSquare, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "../editor/useEditor";
import { api } from "../lib/api";
import { socket } from "../lib/socket";
import type { Journey, JourneySummary, Run } from "../lib/types";
import { cx, duration, navigate, useData } from "../lib/util";
import { Button, StatusDot } from "../ui";

const stored = (key: string, fallback: string) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

// ---- explorer -------------------------------------------------------------------------------------

/** Every journey as the file it is, grouped by folder, with how its last run went. */
export function Explorer({ current, dir }: { current: string | null; dir: string }) {
  const list = useData(() => api.journeys(), []);
  useEffect(() => socket.on((m) => (m.t === "journeys" || (m.t === "run" && m.done)) && list.reload()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [closed, setClosed] = useState<Set<string>>(() => new Set(stored("js-explorer-closed", "").split("\n").filter(Boolean)));
  const [open, setOpen] = useState(() => stored("js-explorer", "0") === "1");
  const folders = useMemo(() => {
    const map = new Map<string, JourneySummary[]>();
    for (const j of list.data ?? []) map.set(j.folder, [...(map.get(j.folder) ?? []), j]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [list.data]);
  const tree = useRef<HTMLDivElement>(null);
  const count = list.data?.length ?? 0;
  useEffect(() => void tree.current?.querySelector(".tree-row.is-on")?.scrollIntoView({ block: "nearest" }), [current, count, open]);
  const toggle = (f: string) => {
    const next = new Set(closed);
    next.has(f) ? next.delete(f) : next.add(f);
    setClosed(next);
    store("js-explorer-closed", [...next].join("\n"));
  };
  const row = (j: JourneySummary, depth: number) => (
    <button key={j.id} type="button" className={cx("tree-row is-file", j.id === current && "is-on")} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => navigate(`/j/${j.id}`)} title={`${dir}/${j.id}.journey.json`}>
      <FileJson size={13} />
      <span>{j.id.split("/").pop()}<i>.journey.json</i></span>
      <StatusDot status={j.running ? "running" : j.lastRun?.status ?? null} size={7} />
    </button>
  );
  return (
    <section className={cx("side-section", !open && "is-closed")}>
      <button type="button" className="side-head" aria-expanded={open} onClick={() => (setOpen(!open), store("js-explorer", open ? "0" : "1"))}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}Explorer<span>{dir}/</span>
      </button>
      {open && (
        <div className="tree" role="tree" ref={tree}>
          {folders.map(([folder, items]) =>
            folder ? (
              <div key={folder} role="group">
                <button type="button" className="tree-row" aria-expanded={!closed.has(folder)} onClick={() => toggle(folder)}>
                  {closed.has(folder) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <Folder size={13} />
                  <span>{folder}</span>
                  {items.some((j) => j.lastRun?.status === "failed") && <StatusDot status="failed" size={7} />}
                </button>
                {!closed.has(folder) && items.map((j) => row(j, 2))}
              </div>
            ) : (
              items.map((j) => row(j, 0))
            ),
          )}
          {list.data && list.data.length === 0 && <p className="muted small" style={{ padding: "6px 12px" }}>No journeys yet.</p>}
        </div>
      )}
    </section>
  );
}

// ---- source ---------------------------------------------------------------------------------------

type Tok = [cls: string, text: string];
const JSON_RE = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],])/g;
const JS_RE = /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(import|from|export|const|let|await|async|function|return|new|if|else|for|of)\b|\b(test|expect|page|describe)\b|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)(?=\()/gm;
function tokens(line: string, lang: "json" | "js"): Tok[] {
  const out: Tok[] = [];
  let last = 0;
  const re = lang === "json" ? JSON_RE : JS_RE;
  re.lastIndex = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > last) out.push(["", line.slice(last, m.index)]);
    if (lang === "json") {
      if (m[1]) (out.push([m[2] ? "t-key" : "t-str", m[1]]), m[2] && out.push(["t-pun", m[2]]));
      else out.push([m[3] ? "t-num" : m[4] ? "t-lit" : "t-pun", m[0]]);
    } else out.push([m[1] ? "t-com" : m[2] ? "t-str" : m[3] ? "t-kw" : m[4] ? "t-lit" : m[5] ? "t-num" : "t-fn", m[0]]);
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < line.length) out.push(["", line.slice(last)]);
  return out;
}

/** Source with line numbers. `marked` lines are the selected step; `onLine` lets a click on a line select what it belongs to. */
export function Code({ text, lang, marked, onLine }: { text: string; lang: "json" | "js"; marked?: [number, number] | null; onLine?: (line: number) => void }) {
  const lines = useMemo(() => text.replace(/\n$/, "").split("\n"), [text]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (marked) box.current?.querySelector(`[data-ln="${marked[0]}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [marked?.[0], marked?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="code-view" ref={box} style={{ "--ln": `${String(lines.length).length}ch` } as React.CSSProperties}>
      {lines.map((line, i) => (
        <div key={i} data-ln={i} className={cx("code-line", marked && i >= marked[0] && i <= marked[1] && "is-marked")} onClick={onLine && (() => onLine(i))}>
          <span className="code-n">{i + 1}</span>
          <code>{tokens(line, lang).map(([c, t], k) => (c ? <span key={k} className={c}>{t}</span> : t))}{"\n"}</code>
        </div>
      ))}
    </div>
  );
}

/** Which lines of the printed journey each step occupies. */
function stepLines(text: string, doc: Journey) {
  const lines = text.split("\n");
  const out = new Map<string, [number, number]>();
  let open = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === "    {") open = i;
    else if (/^    \},?$/.test(lines[i]) && open >= 0) {
      const id = /^      "id": "([^"]+)"/m.exec(lines.slice(open, i).join("\n"))?.[1];
      if (id && doc.steps.some((s) => s.id === id)) out.set(id, [open, i]);
      open = -1;
    }
  }
  return out;
}

/** The journey file. Selecting a step marks its lines, and a click in a step's lines selects it. It can be edited as text. */
export function JourneySource({ ed, canEdit }: { ed: Editor; canEdit: boolean }) {
  const doc = ed.doc!;
  const text = useMemo(() => JSON.stringify(doc, null, 2), [doc]);
  const ranges = useMemo(() => stepLines(text, doc), [text, doc]);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const apply = () => {
    try {
      const next = JSON.parse(draft ?? "") as Journey;
      if (!next || typeof next !== "object" || !Array.isArray(next.steps)) throw new Error('A journey needs a "steps" list.');
      ed.change(next, "Edit source");
      setDraft(null);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const onLine = (line: number) => {
    for (const [id, [a, b]] of ranges) if (line >= a && line <= b) return ed.setSelected(id);
  };
  return (
    <div className="source">
      <div className="source-bar">
        <span className="source-path">{ed.detail!.file}</span>
        {draft === null ? (
          canEdit && <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => (setDraft(text), setError(""))}>Edit as text</Button>
        ) : (
          <>
            {error && <span className="form-error" role="alert">{error}</span>}
            <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={() => (setDraft(null), setError(""))}>Cancel</Button>
            <Button size="sm" variant="primary" icon={<Check size={13} />} onClick={apply}>Apply</Button>
          </>
        )}
      </div>
      {draft === null ? <Code text={text} lang="json" marked={ranges.get(ed.selected) ?? null} onLine={onLine} /> : <textarea className="code-edit" spellCheck={false} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && (e.preventDefault(), e.nativeEvent.stopImmediatePropagation(), apply())} aria-label="Journey source" />}
    </div>
  );
}

/** The same journey as a Playwright test: what `journey-studio export` writes. */
export function SpecSource({ ed, id }: { ed: Editor; id: string }) {
  const [code, setCode] = useState<{ code: string; file: string } | null>(null);
  const [error, setError] = useState("");
  const saved = ed.save === "saved";
  useEffect(() => {
    if (!saved) return;
    let on = true;
    api.exportCode(id).then((c) => on && (setCode(c), setError("")), (e) => on && setError(e.message));
    return () => void (on = false);
  }, [id, saved, ed.doc]);
  const needle = ed.detail?.code[ed.selected];
  const marked = useMemo<[number, number] | null>(() => {
    if (!code || !needle) return null;
    const i = code.code.split("\n").findIndex((l) => l.includes(needle));
    return i >= 0 ? [i, i] : null;
  }, [code, needle]);
  if (error) return <div className="source"><p className="form-error" style={{ padding: 16 }}>{error}</p></div>;
  if (!code) return <div className="source"><div className="page-loading"><span className="spinner" /></div></div>;
  return (
    <div className="source">
      <div className="source-bar">
        <span className="source-path">{code.file}</span>
        <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(code.code)}>Copy</Button>
      </div>
      <Code text={code.code} lang="js" marked={marked} />
    </div>
  );
}

// ---- output ---------------------------------------------------------------------------------------

/** What the latest run did, step by step, the way a terminal would print it. */
export function Output({ ed, id }: { ed: Editor; id: string }) {
  const [pinned, setOpen] = useState(() => stored("js-output", "0") === "1");
  const [last, setLast] = useState<Run | null>(null);
  const latest = ed.runs[0]?.id;
  useEffect(() => {
    if (!latest) return setLast(null);
    let on = true;
    api.run(latest).then((r) => on && setLast(r), () => {});
    return () => void (on = false);
  }, [latest, ed.runs[0]?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = ed.activeRun ?? ed.viewRun ?? last;
  // Closed until there is something to read: it opens by itself while a run is going and when the last one failed.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const wants = !!ed.activeRun || run?.status === "failed";
  const open = pinned || (wants && dismissed !== run?.id);
  const end = useRef<HTMLDivElement>(null);
  const shown = run?.steps?.filter((s) => s.status !== "pending").length ?? 0;
  useEffect(() => void (ed.activeRun && end.current?.scrollIntoView({ block: "nearest" })), [shown, ed.activeRun]);
  const mark = (status: string): ReactNode => (status === "passed" ? <b className="o-pass">✓</b> : status === "failed" ? <b className="o-fail">✗</b> : status === "running" ? <span className="spinner" /> : status === "skipped" ? <b className="o-dim">–</b> : <b className="o-dim">·</b>);
  return (
    <section className={cx("output", !open && "is-closed")}>
      <button type="button" className="side-head" aria-expanded={open} onClick={() => (setOpen(!open), setDismissed(open ? run?.id ?? null : null), store("js-output", open ? "0" : "1"))}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<TerminalSquare size={13} />Output
        {run && <span>run #{run.n} · {ed.activeRun ? "running" : run.status}{run.durationMs ? ` · ${duration(run.durationMs)}` : ""}</span>}
      </button>
      {open && (
        <div className="output-body" role="log" aria-live="polite">
          {!run ? (
            <p className="o-dim">No runs yet.</p>
          ) : (
            <>
              <p><span className="o-prompt">$</span> journey-studio run {id}{run.viewport ? <span className="o-dim"> --viewport {run.viewport}</span> : null}</p>
              {run.start && <p>{mark("passed")} <span className="o-dim">open</span> {run.start.url}</p>}
              {run.steps?.map((s, i) => (
                <div key={s.id} className={cx("o-step", s.id === ed.selected && "is-on")} onClick={() => ed.setSelected(s.id)}>
                  <p>{mark(s.status)} <span className="o-n">{i + 1}</span> {s.title}{s.durationMs !== undefined && <span className="o-dim"> {duration(s.durationMs)}</span>}</p>
                  {s.checks.map((c) => <p key={c.id} className="o-check">{mark(c.status)} {c.title}{c.error && <span className="o-fail"> — {c.error}</span>}</p>)}
                  {s.error && <p className="o-fail o-check">{s.error}{s.hint ? ` ${s.hint}` : ""}</p>}
                </div>
              ))}
              {run.error && run.error.step === undefined && <p className="o-fail">{run.error.message} {run.error.hint}</p>}
              {!ed.activeRun && run.status !== "running" && <p className={run.status === "passed" ? "o-pass" : run.status === "failed" ? "o-fail" : "o-dim"}>{run.status === "passed" ? "Passed" : run.status === "failed" ? "Failed" : "Stopped"}{run.durationMs ? ` in ${duration(run.durationMs)}` : ""}{run.by ? ` · started by ${run.by}` : ""}</p>}
              <div ref={end} />
            </>
          )}
        </div>
      )}
    </section>
  );
}
