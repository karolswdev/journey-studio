// Review: say what you noticed on the exact picture, discuss it, and judge the fix on a fresh run.
import { ArrowLeft, Check, CircleDot, ExternalLink, Github, MessageSquarePlus, Play, RotateCcw, Send, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useProject } from "../App";
import { api, files } from "../lib/api";
import { socket } from "../lib/socket";
import type { Mark, Run, Thread } from "../lib/types";
import { ago, cx } from "../lib/util";
import { Button, IconButton, Segmented, useToast } from "../ui";
import type { Editor } from "./useEditor";

const KIND = { design: "Design", bug: "Bug", question: "Question" } as const;
export type CompareView = { before: string; after: string | null; mark: Mark | null; beforeLabel: string; afterLabel: string } | null;

type Props = {
  ed: Editor;
  can: { comment: boolean; resolve: boolean };
  composing: string | null; // the step (or "start") a new comment is about
  setComposing: (v: string | null) => void;
  pendingMark: Mark | null;
  setPendingMark: (m: Mark | null) => void;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  setCompare: (c: CompareView) => void;
};

export function ThreadsPanel(props: Props) {
  const { ed, openId, composing } = props;
  const open = ed.threads.find((t) => t.id === openId) ?? null;
  if (composing) return <Composer {...props} />;
  if (open) return <ThreadDetail {...props} thread={open} />;
  return <ThreadList {...props} />;
}

function where(t: Thread) {
  return t.stepIndex === null ? "Starting screen" : `Step ${t.stepIndex + 1}`;
}

function ThreadList({ ed, can, setComposing, setOpenId }: Props) {
  const [scope, setScope] = useState<"open" | "resolved">("open");
  const shown = ed.threads.filter((t) => t.status === scope);
  return (
    <div className="panel">
      <header className="panel-head">
        <span className="panel-kicker">Review</span>
        <h2 className="panel-title is-static">Threads</h2>
      </header>
      <section className="panel-section">
        <div className="row is-between">
          <Segmented label="Which threads" value={scope} onChange={setScope} options={[{ value: "open", label: `Open ${ed.threads.filter((t) => t.status === "open").length || ""}` }, { value: "resolved", label: "Resolved" }]} />
          {can.comment && <Button size="sm" icon={<MessageSquarePlus size={13} />} onClick={() => setComposing(ed.selected)}>Comment</Button>}
        </div>
        {shown.length === 0 ? (
          <p className="muted small">{scope === "open" ? "Nothing open on this journey. Use Comment to pin a note on any step's picture: a visual problem, a wrong behaviour, or a question." : "No resolved threads yet."}</p>
        ) : (
          <ul className="thread-list">
            {shown.map((t) => (
              <li key={t.id}>
                <button type="button" className="thread-row" onClick={() => (setOpenId(t.id), t.step && ed.doc!.steps.some((s) => s.id === t.step) ? ed.setSelected(t.step) : t.step === null && ed.setSelected("start"))}>
                  <span className="thread-n">#{t.n}</span>
                  <span className="thread-main">
                    <b>{t.body.split("\n")[0]}</b>
                    <span>{KIND[t.kind]} · {where(t)} · {t.author} · {ago(t.createdAt)}{t.activity.filter((a) => a.kind === "comment").length ? ` · ${t.activity.filter((a) => a.kind === "comment").length} replies` : ""}</span>
                  </span>
                  <Verdict thread={t} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Verdict({ thread }: { thread: Thread }) {
  const v = thread.verdicts.at(-1);
  if (!v) return null;
  return <span className={cx("chip", v.verdict === "accepted" ? "is-passed" : "is-failed")}>{v.verdict === "accepted" ? "Fix accepted" : "Changes requested"}</span>;
}

function Composer({ ed, composing, setComposing, pendingMark, setPendingMark }: Props) {
  const toast = useToast();
  const draftKey = `js-draft:${ed.id}`;
  const [body, setBody] = useState(() => sessionStorage.getItem(draftKey) ?? "");
  const [kind, setKind] = useState<Thread["kind"]>("design");
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => sessionStorage.setItem(draftKey, body), [body, draftKey]);
  useEffect(() => area.current?.focus(), [pendingMark]);
  const doc = ed.doc!;
  const index = composing === "start" ? -1 : doc.steps.findIndex((s) => s.id === composing);
  const run = ed.viewRun;
  const post = async () => {
    setBusy(true);
    try {
      await api.createThread({ journey: ed.id, step: composing === "start" ? null : composing, run: run?.id ?? null, mark: pendingMark, body, kind, viewport: run?.viewport ?? doc.viewport ?? "" });
      sessionStorage.removeItem(draftKey);
      setPendingMark(null);
      setComposing(null);
      ed.loadThreads();
      toast("Comment posted.", { tone: "success" });
    } catch (e) {
      toast(`${(e as Error).message} Your text is still here.`, { tone: "error" });
    }
    setBusy(false);
  };
  return (
    <div className="panel">
      <header className="panel-head">
        <button type="button" className="back" onClick={() => (setComposing(null), setPendingMark(null))}><ArrowLeft size={14} /> Threads</button>
        <h2 className="panel-title is-static">New comment</h2>
        <p className="muted small">On {index < 0 ? "the starting screen" : `step ${index + 1}`}{run ? ` · run #${run.n}` : " · latest capture"}. {pendingMark ? (pendingMark.kind === "pin" ? "Pinned to a spot." : "An area is marked.") : "Click the picture to pin it, or drag to mark an area."}{pendingMark && <> <button type="button" className="link" onClick={() => setPendingMark(null)}>Remove mark</button></>}</p>
      </header>
      <section className="panel-section">
        <Segmented label="Kind" value={kind} onChange={setKind} options={[{ value: "design", label: "Design", title: "It works, but it does not look or feel right" }, { value: "bug", label: "Bug", title: "The product does the wrong thing" }, { value: "question", label: "Question" }]} />
        <textarea ref={area} className="input is-tall" value={body} onChange={(e) => setBody(e.target.value)} placeholder="What were you trying to do, what did you see, and what did you expect?" onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && body.trim() && (e.stopPropagation(), post())} />
        <div className="row is-end">
          <Button variant="ghost" onClick={() => (setComposing(null), setPendingMark(null))}>Cancel</Button>
          <Button variant="primary" icon={<Send size={14} />} busy={busy} disabled={!body.trim()} onClick={post}>Post</Button>
        </div>
      </section>
    </div>
  );
}

function ThreadDetail({ ed, can, thread, setOpenId, setCompare }: Props & { thread: Thread }) {
  const project = useProject();
  const toast = useToast();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<Run | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const act = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    try {
      await fn();
      ed.loadThreads();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
    setBusy(null);
  };

  const showCandidate = (run: Run) => {
    setCandidate(run);
    const frame = thread.step ? run.steps.find((s) => s.id === thread.step)?.frame : run.start?.frame;
    if (thread.frame) setCompare({ before: files.thread(thread.frame), after: frame ? files.run(run.id, frame) : null, mark: thread.mark, beforeLabel: `Reported${thread.runN ? ` · run #${thread.runN}` : ""}`, afterLabel: `Now · run #${run.n} · ${run.status}` });
  };
  useEffect(() => () => setCompare(null), [setCompare, thread.id]);
  useEffect(() => {
    if (!waiting) return;
    return socket.on((m) => {
      if (m.t === "run" && m.done && m.run.id === waiting) {
        setWaiting(null);
        showCandidate(m.run);
      }
    });
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const verify = () => act("verify", async () => {
    await ed.flush();
    const [started] = await api.start({ journey: ed.id, viewport: thread.viewport || undefined });
    setWaiting(started.id);
    setCandidate(null);
  });
  const judge = (verdict: "accepted" | "changes") => act(verdict, async () => {
    await api.verdict(thread.id, { run: candidate!.id, verdict, note });
    setNote("");
    toast(verdict === "accepted" ? "Fix accepted. The thread stays open until someone resolves it." : "Changes requested.", { tone: "success" });
  });
  const lastVerdict = thread.verdicts.at(-1);

  return (
    <div className="panel">
      <header className="panel-head">
        <button type="button" className="back" onClick={() => setOpenId(null)}><ArrowLeft size={14} /> Threads</button>
        <div className="row is-between">
          <h2 className="panel-title is-static">#{thread.n} · {KIND[thread.kind]}</h2>
          <IconButton label="Copy a link to this thread" onClick={() => (navigator.clipboard.writeText(`${location.origin}/j/${ed.id}?thread=${thread.id}`), toast("Link copied."))}><ExternalLink size={14} /></IconButton>
        </div>
        <p className="muted small">{where(thread)}{thread.stepTitle && thread.stepIndex !== null ? `: ${thread.stepTitle}` : ""}{thread.runN ? ` · run #${thread.runN}` : ""} · {thread.viewport}</p>
      </header>

      <section className="panel-section">
        <div className="facts" aria-label="Where this stands">
          <div><span>Thread</span><b className={cx(thread.status === "resolved" ? "is-passed" : "is-open")}>{thread.status === "resolved" ? "Resolved" : "Open"}</b></div>
          <div><span>Fix verdict</span><b className={cx(lastVerdict?.verdict === "accepted" && "is-passed", lastVerdict?.verdict === "changes" && "is-failed")}>{lastVerdict ? (lastVerdict.verdict === "accepted" ? `Accepted by ${lastVerdict.by}` : `Changes requested`) : "Not judged"}</b></div>
          <div><span>GitHub</span><b>{thread.github ? <a href={thread.github.url} target="_blank" rel="noreferrer">#{thread.github.number} {thread.github.state}</a> : "Not sent"}</b></div>
        </div>
        <article className="comment is-first">
          <header><b>{thread.author}</b><span>{ago(thread.createdAt)}</span></header>
          <p>{thread.body}</p>
          {thread.expected && <p className="expected"><span>The journey expects</span>{thread.expected}</p>}
        </article>
        {thread.activity.map((a) =>
          a.kind === "comment" ? (
            <article key={a.id} className="comment"><header><b>{a.by}</b><span>{ago(a.at)}</span></header><p>{a.body}</p></article>
          ) : (
            <p key={a.id} className="event">
              <CircleDot size={11} />
              {a.kind === "resolved" ? `${a.by} resolved this${a.via ? " on GitHub" : ""}` : a.kind === "reopened" ? `${a.by} reopened this${a.via ? " on GitHub" : ""}` : a.kind === "verdict" ? `${a.by} ${a.verdict === "accepted" ? "accepted the fix" : "requested changes"}${a.runN ? ` on run #${a.runN}` : ""}${a.body ? `: ${a.body}` : ""}` : a.kind === "issue" ? `${a.by} sent this to GitHub as #${a.number}` : `${a.by} edited this`}
              <span>{ago(a.at)}</span>
            </p>
          ),
        )}
        {can.comment && (
          <div className="reply">
            <textarea className="input" rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply…" onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && reply.trim() && (e.stopPropagation(), act("reply", () => api.comment(thread.id, reply).then(() => setReply(""))))} />
            <Button size="sm" variant="primary" disabled={!reply.trim()} busy={busy === "reply"} onClick={() => act("reply", () => api.comment(thread.id, reply).then(() => setReply("")))}>Reply</Button>
          </div>
        )}
      </section>

      <section className="panel-section">
        <div className="section-head"><h3>Check the fix</h3></div>
        {waiting ? (
          <p className="muted small"><span className="spinner" /> Running the journey again…</p>
        ) : candidate ? (
          <>
            <p className="small">Run #{candidate.n} <b className={cx(candidate.status === "passed" ? "is-passed" : "is-failed")}>{candidate.status}</b>. Compare the two pictures on the left, then record your judgment. A passing run says the checks hold; only you can say it looks right.</p>
            <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note" />
            <div className="row">
              <Button size="sm" variant="primary" icon={<Check size={13} />} busy={busy === "accepted"} disabled={candidate.status !== "passed"} title={candidate.status !== "passed" ? "The run did not pass, so there is no fix to accept yet" : ""} onClick={() => judge("accepted")}>Accept fix</Button>
              <Button size="sm" busy={busy === "changes"} onClick={() => judge("changes")}>Request changes</Button>
              <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={verify}>Run again</Button>
            </div>
          </>
        ) : (
          <>
            <p className="muted small">Runs the journey on the app as it is now and shows the same step next to what was reported.</p>
            <Button size="sm" icon={<Play size={13} />} busy={busy === "verify"} disabled={!can.comment} onClick={verify}>Run again and compare</Button>
          </>
        )}
      </section>

      <footer className="panel-foot">
        {can.resolve && (thread.status === "open" ? <Button size="sm" variant="primary" busy={busy === "status"} onClick={() => act("status", () => api.patchThread(thread.id, { status: "resolved" }))}>Resolve</Button> : <Button size="sm" busy={busy === "status"} onClick={() => act("status", () => api.patchThread(thread.id, { status: "open" }))}>Reopen</Button>)}
        {!thread.github && project.github.enabled && can.comment && <Button size="sm" icon={<Github size={13} />} busy={busy === "gh"} onClick={() => act("gh", () => api.sendToGitHub(thread.id).then(() => toast("Issue created.", { tone: "success" })))}>Send to GitHub</Button>}
        {(can.resolve || thread.authorId === project.me.id) && <Button size="sm" variant="ghost" className="is-danger" icon={<Trash2 size={13} />} onClick={() => confirm("Delete this thread and its replies?") && act("del", () => api.removeThread(thread.id).then(() => setOpenId(null)))}>Delete</Button>}
      </footer>
    </div>
  );
}
