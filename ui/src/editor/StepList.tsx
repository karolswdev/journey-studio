// The journey as a readable script: where it starts, then each step with its checks.
import { Check, CircleAlert, CircleDashed, Copy, CornerDownRight, Eye, Flag, GitBranch, GripVertical, Hand, Keyboard, Link2, ListChecks, MessageSquare, MoreHorizontal, MousePointerClick, Navigation, Plus, SkipForward, SquareCheck, TextCursorInput, Trash2, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import type { Action, RunStep, Step } from "../lib/types";
import { cx, describeCheck, duration, locatorName, plural } from "../lib/util";
import { type MenuItem, MenuButton } from "../ui";
import type { Editor } from "./useEditor";

export const ACTION_ICON: Record<Action, ReactNode> = {
  click: <MousePointerClick size={15} />,
  fill: <TextCursorInput size={15} />,
  press: <Keyboard size={15} />,
  select: <ListChecks size={15} />,
  check: <SquareCheck size={15} />,
  uncheck: <SquareCheck size={15} />,
  hover: <Hand size={15} />,
  goto: <Navigation size={15} />,
  expect: <Eye size={15} />,
};

/** "Click **Sign in**", "Type **Shopper's email** into **Email**" */
export function StepSentence({ step, vars }: { step: Step; vars?: Record<string, string> }) {
  if (step.label) return <>{step.label}</>;
  const t = <b>{locatorName(step.target) || "…"}</b>;
  const value = (v = "") => {
    const m = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(v);
    return m ? <span className="var">{vars?.[m[1]] ?? m[1]}</span> : <b>“{v}”</b>;
  };
  switch (step.action) {
    case "click": return <>Click {t}</>;
    case "fill": return <>Type {value(step.value)} into {t}</>;
    case "press": return <>Press <b>{step.key}</b>{step.target ? <> in {t}</> : null}</>;
    case "select": return <>Choose {value(step.value)} in {t}</>;
    case "check": return <>Tick {t}</>;
    case "uncheck": return <>Untick {t}</>;
    case "hover": return <>Hover over {t}</>;
    case "goto": return <>Go to <b>{step.url}</b></>;
    default: return <>Check the page</>;
  }
}

function StatusIcon({ status }: { status?: string }) {
  if (status === "passed") return <Check size={13} className="st is-passed" aria-label="Passed" />;
  if (status === "failed") return <X size={13} className="st is-failed" aria-label="Failed" />;
  if (status === "running") return <span className="spinner st" aria-label="Running" />;
  if (status === "skipped") return <CircleDashed size={12} className="st is-skipped" aria-label="Not reached" />;
  return null;
}

type Props = { ed: Editor; vars: Record<string, string>; canEdit: boolean; onAdd: (index: number, anchor: HTMLElement) => void; onBranch: (index: number) => void; onComment: (stepId: string) => void };

export function StepList({ ed, vars, canEdit, onAdd, onBranch, onComment }: Props) {
  const doc = ed.doc!;
  const run = ed.activeRun ?? ed.viewRun;
  const results = new Map<string, RunStep>((run?.steps ?? []).map((s) => [s.id, s]));
  const openThreads = new Map<string, number>();
  for (const t of ed.threads) if (t.status === "open") openThreads.set(t.step ?? "start", (openThreads.get(t.step ?? "start") ?? 0) + 1);
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const liveAt = ed.isLive && ed.inSync ? ed.executed.length : -1;
  const setup = ed.detail?.setupSummary;

  const startDrag = (e: React.PointerEvent, from: number) => {
    if (!canEdit) return;
    e.preventDefault();
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-step]") ?? [])];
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
      const to = over > from ? over - 1 : over;
      ed.moveStep(from, to);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <nav className="steps" aria-label="Steps">
      <button type="button" className={cx("start-card", ed.selected === "start" && "is-selected")} onClick={() => ed.setSelected("start")}>
        <span className="start-icon"><Flag size={14} /></span>
        <span className="start-text">
          <span className="start-title">Starts at <b>{doc.start}</b></span>
          <span className="start-sub">{setup ? [setup.preset ? `${setup.preset}${setup.edited ? " (edited)" : ""}` : setup.label, setup.summary].filter(Boolean).join(" · ") : "No starting data"}</span>
        </span>
        {openThreads.get("start") ? <span className="badge is-thread"><MessageSquare size={11} />{openThreads.get("start")}</span> : null}
        <StatusIcon status={run ? (run.start ? "passed" : run.status === "failed" ? "failed" : run.status === "running" || run.status === "queued" ? "running" : undefined) : undefined} />
      </button>
      {run?.error && run.error.step === undefined && <div className="step-error" role="alert"><CircleAlert size={14} /><div><b>{run.error.message}</b>{run.error.hint && <span>{run.error.hint}</span>}</div></div>}

      <ol ref={list} className={cx("step-list", drag && "is-dragging")}>
        {doc.steps.map((step, i) => {
          const r = results.get(step.id);
          const selected = ed.selected === step.id;
          const items: MenuItem[] = [
            { label: "Record from here", icon: <span className="rec-dot" />, onSelect: () => ed.startLive(i + 1), disabled: !canEdit },
            { label: "Insert a step below", icon: <Plus size={14} />, onSelect: () => onAdd(i + 1, list.current!.querySelector<HTMLElement>(`[data-step="${step.id}"]`)!), disabled: !canEdit },
            { label: "Duplicate", icon: <Copy size={14} />, hint: "⌘D", onSelect: () => ed.duplicateStep(step.id), disabled: !canEdit },
            { label: step.skip ? "Include in runs" : "Skip in runs", icon: <SkipForward size={14} />, onSelect: () => ed.updateStep(step.id, { skip: !step.skip }, step.skip ? "Include step" : "Skip step"), disabled: !canEdit },
            "divider",
            { label: "New journey that branches here", icon: <GitBranch size={14} />, onSelect: () => onBranch(i) },
            { label: "Comment on this step", icon: <MessageSquare size={14} />, onSelect: () => onComment(step.id) },
            "divider",
            { label: "Delete", icon: <Trash2 size={14} />, hint: "⌫", danger: true, onSelect: () => ed.removeStep(step.id), disabled: !canEdit },
          ];
          return (
            <li key={step.id} data-step={step.id} className={cx("step", selected && "is-selected", step.skip && "is-skipped", r && `is-${r.status}`, drag?.from === i && "is-moving", drag && drag.over === i && drag.from !== i && drag.from !== i - 1 && "drop-before", drag && drag.over === doc.steps.length && i === doc.steps.length - 1 && drag.from !== i && "drop-after")}>
              {liveAt === i && <div className="live-line" aria-label="The live page is here"><span>Live page is here</span></div>}
              <div className="step-row" role="button" tabIndex={0} aria-current={selected} onClick={() => ed.setSelected(step.id)} onKeyDown={(e) => e.key === "Enter" && ed.setSelected(step.id)}>
                <span className="step-grip" onPointerDown={(e) => startDrag(e, i)} title="Drag to reorder" aria-hidden><GripVertical size={14} /></span>
                <span className="step-num">{i + 1}</span>
                <span className="step-icon">{ACTION_ICON[step.action]}</span>
                <span className="step-text"><StepSentence step={step} vars={vars} /></span>
                <span className="step-meta">
                  {openThreads.get(step.id) ? <span className="badge is-thread" title={plural(openThreads.get(step.id)!, "open thread")}><MessageSquare size={11} />{openThreads.get(step.id)}</span> : null}
                  {r?.durationMs !== undefined && r.status === "passed" && <span className="step-time">{duration(r.durationMs)}</span>}
                  <StatusIcon status={r?.status} />
                </span>
                <MenuButton label="Step actions" align="end" items={items} className="step-more"><MoreHorizontal size={15} /></MenuButton>
              </div>
              {(step.expect?.length ?? 0) > 0 && (
                <ul className="checks">
                  {step.expect!.map((c, ci) => {
                    const cr = r?.checks[ci];
                    return (
                      <li key={c.id} className={cx("check", cr && `is-${cr.status}`)} onClick={() => ed.setSelected(step.id)}>
                        <CornerDownRight size={12} className="check-arrow" />
                        <span>{describeCheck(c)}</span>
                        <StatusIcon status={cr?.status} />
                      </li>
                    );
                  })}
                </ul>
              )}
              {r?.status === "failed" && (
                <div className="step-error" role="alert">
                  <CircleAlert size={14} />
                  <div>
                    <b>{r.error}</b>
                    {r.hint && <span>{r.hint}</span>}
                    <div className="row">
                      {canEdit && <button type="button" className="link" onClick={() => ed.startLive(i)}>Open live just before this step</button>}
                      <button type="button" className="link" onClick={() => onComment(step.id)}>Comment on what happened</button>
                    </div>
                  </div>
                </div>
              )}
              {canEdit && !drag && (
                <button type="button" className="step-insert" aria-label={`Insert a step after step ${i + 1}`} title="Insert a step here" onClick={(e) => onAdd(i + 1, e.currentTarget)}>
                  <Plus size={12} />
                </button>
              )}
            </li>
          );
        })}
        {liveAt === doc.steps.length && doc.steps.length > 0 && <li className="step is-liveend"><div className="live-line"><span>Live page is here · new steps land below</span></div></li>}
      </ol>

      {doc.steps.length === 0 ? (
        <div className="steps-empty">
          <p>No steps yet.</p>
          <p>Press <b>Start recording</b> and use your app. Each click and each thing you type shows up here.</p>
        </div>
      ) : null}
      {canEdit && (
        <button type="button" className="add-step" onClick={(e) => onAdd(doc.steps.length, e.currentTarget)}>
          <Plus size={14} /> Add a step by hand
        </button>
      )}
      {doc.steps.length > 0 && (
        <p className="steps-foot">
          <Link2 size={12} /> {plural(doc.steps.length, "step")} · {plural(doc.steps.reduce((n, s) => n + (s.expect?.length ?? 0), 0), "check")}
        </p>
      )}
    </nav>
  );
}
