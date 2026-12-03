// One journey: the script on the left, your app in the middle, the selected thing on the right.
import { ChevronRight, Code2, Copy, Eye, FileCode2, FileJson, FolderInput, GitBranch, Keyboard, MoreHorizontal, Play, Redo2, Square, Trash2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCan, useProject } from "../App";
import { api } from "../lib/api";
import { socket } from "../lib/socket";
import type { Action, Mark, Step } from "../lib/types";
import { cx, mod, navigate, setQuery, useHotkeys, useLocation } from "../lib/util";
import { Button, CommitInput, Dialog, Empty, IconButton, Kbd, Labeled, Menu, MenuButton, Popover, Segmented, useToast } from "../ui";
import { Explorer, JourneySource, Output, SpecSource } from "../ide/Ide";
import { RunsPanel, StartPanel, StepPanel, useVarLabels } from "./Inspector";
import { Stage, type Tool } from "./Stage";
import { ACTION_ICON, StepList } from "./StepList";
import { type CompareView, ThreadsPanel } from "./Threads";
import { useEditor } from "./useEditor";

type Tab = "details" | "threads" | "runs";

export function Editor({ id }: { id: string }) {
  const project = useProject();
  const toast = useToast();
  const { query } = useLocation();
  const ed = useEditor(id, (to) => navigate(`/j/${to}`, { replace: true }));
  const can = useCan();
  const canEdit = can.edit;

  const [tab, setTab] = useState<Tab>("details");
  /** What the middle shows: the app itself, the journey file, or the journey as a Playwright test. */
  const [view, setView] = useState<"preview" | "json" | "spec">("preview");
  const [tool, setToolState] = useState<Tool>("interact");
  const [pendingMark, setPendingMark] = useState<Mark | null>(null);
  const [composing, setComposing] = useState<string | null>(null);
  const [openThreadId, setOpenThreadId] = useState<string | null>(query.get("thread"));
  const [compare, setCompare] = useState<CompareView>(null);
  const [adding, setAdding] = useState<{ index: number; anchor: HTMLElement } | null>(null);
  const [dialog, setDialog] = useState<null | "code" | "move" | "branch" | "keys" | "file">(null);
  const [branchAt, setBranchAt] = useState<number | null>(null);
  const [pickFor, setPickFor] = useState<{ step: string; check?: string; kind: "check" | "target" } | null>(null);
  const { labels } = useVarLabels(ed.doc);
  const openThread = ed.threads.find((t) => t.id === openThreadId) ?? null;

  useEffect(() => {
    if (query.get("thread")) (setTab("threads"), setOpenThreadId(query.get("thread")));
  }, [query]);
  // A brand-new journey opens straight into recording.
  const loaded = !!ed.doc;
  useEffect(() => {
    if (loaded && query.get("record") === "1") {
      setQuery({ record: null });
      if (canEdit) ed.startLive(0);
    }
    // Coming from the storyboard's "Record from here": open live after that many steps.
    if (loaded && query.get("recordAt") !== null) {
      const at = Number(query.get("recordAt"));
      setQuery({ recordAt: null });
      if (canEdit && Number.isFinite(at)) ed.startLive(at);
    }
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const openThreadById = useCallback((tid: string | null) => {
    setOpenThreadId(tid);
    setQuery({ thread: tid });
    if (tid) setTab("threads");
  }, []);

  /** Tools change what a click on the stage means. In the live page, "check" asks the server to pick instead of click. */
  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    setPickFor(null);
    ed.setPicked(null);
    if (ed.liveRef.current?.status === "live") {
      if (t === "check") socket.send({ t: "mode", mode: "pick", purpose: "check" });
      else if (ed.liveRef.current.mode === "pick") socket.send({ t: "mode", mode: "record" });
    }
    if (t === "comment") (setTab("threads"), setComposing((c) => c ?? ed.selected), setOpenThreadId(null));
    else setPendingMark(null);
  }, [ed]);

  // A pick that was asked for by the inspector: a new target for a step or a check.
  useEffect(() => {
    const p = ed.picked;
    if (!p || p.purpose !== "target") return;
    const target = p.element.locators[0];
    const wanted = pickFor;
    ed.setPicked(null);
    setPickFor(null);
    socket.send({ t: "mode", mode: "record" });
    if (!target || !wanted) return void toast("Could not find a reliable way to point at that. Try the element around it.", { tone: "warn" });
    if (wanted.check) ed.updateCheck(wanted.step, wanted.check, { target });
    else ed.updateStep(wanted.step, { target }, "Change target");
    toast("Target updated.", { tone: "success" });
  }, [ed, pickFor, toast]);

  const pickTarget = (step: string, check?: string) => {
    setPickFor({ step, check, kind: "target" });
    socket.send({ t: "mode", mode: "pick", purpose: "target", token: step });
    toast("Click the element in the live page.");
  };

  const startComment = (stepId: string) => {
    ed.setSelected(stepId);
    setTab("threads");
    setOpenThreadId(null);
    setComposing(stepId);
    setToolState("comment");
  };
  useEffect(() => {
    if (composing && composing !== ed.selected) setComposing(ed.selected);
  }, [composing, ed.selected]);
  useEffect(() => {
    if (!composing && tool === "comment") setToolState("interact");
  }, [composing, tool]);

  const doc = ed.doc;
  const index = doc && ed.selected !== "start" ? doc.steps.findIndex((s) => s.id === ed.selected) : -1;
  const step = index >= 0 ? doc!.steps[index] : null;
  const running = !!ed.activeRun;

  const addStep = (action: Action, at: number) => {
    const blank: Record<Action, Partial<Step>> = { click: {}, fill: { value: "" }, select: { value: "" }, check: {}, uncheck: {}, hover: {}, press: { key: "Enter" }, goto: { url: "/" }, expect: {} };
    const seed = { action, ...blank[action] } as Step;
    ed.insertStep(seed, at);
    setTab("details");
  };

  useHotkeys({
    "mod+z": (e) => (e.preventDefault(), ed.undo()),
    "mod+shift+z": (e) => (e.preventDefault(), ed.redo()),
    "mod+y": (e) => (e.preventDefault(), ed.redo()),
    "mod+s": (e) => (e.preventDefault(), ed.flush().then(() => toast("Saved. Journeys save as you work."))),
    "mod+Enter": (e) => (e.preventDefault(), canEdit && !running && ed.run()),
    "mod+d": (e) => step && canEdit && (e.preventDefault(), ed.duplicateStep(step.id)),
    "mod+.": (e) => ed.isLive && (e.preventDefault(), ed.stopLive()),
    Backspace: () => step && canEdit && ed.removeStep(step.id),
    Delete: () => step && canEdit && ed.removeStep(step.id),
    ArrowDown: (e) => doc && (e.preventDefault(), ed.setSelected(doc.steps[Math.min(doc.steps.length - 1, index + 1)]?.id ?? "start")),
    ArrowUp: (e) => doc && (e.preventDefault(), ed.setSelected(index <= 0 ? "start" : doc.steps[index - 1].id)),
    c: () => ed.live?.status === "live" && setTool(tool === "check" ? "interact" : "check"),
    m: () => can.comment && !ed.isLive && setTool(tool === "comment" ? "interact" : "comment"),
    r: () => canEdit && !ed.isLive && doc && ed.startLive(index >= 0 ? index + 1 : doc.steps.length),
    "?": () => setDialog("keys"),
    "shift+?": () => setDialog("keys"),
    Escape: () => {
      if (tool !== "interact") setTool("interact");
      else if (composing) (setComposing(null), setPendingMark(null));
      else if (compare) setCompare(null);
    },
  }, !dialog);

  const remove = async () => {
    try {
      const { token } = await api.remove(id);
      navigate("/");
      toast(`Deleted “${doc?.name}”.`, { action: { label: "Undo", run: () => api.restore(token).then((d) => navigate(`/j/${d.id}`)) } });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const duplicate = async (upTo?: number, name?: string) => {
    await ed.flush();
    try {
      const d = await api.duplicate(id, { upTo, name });
      navigate(`/j/${d.id}`);
      toast(upTo === undefined ? "Duplicated. You are editing the copy." : "Branched. Record what happens instead from here.", { tone: "success" });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };

  const crumbs = useMemo(() => id.split("/").slice(0, -1), [id]);

  if (ed.loadError)
    return <div className="page"><Empty title="This journey could not be opened" action={<Button onClick={() => navigate("/")}>Back to all journeys</Button>}>{ed.loadError}</Empty></div>;
  if (!doc || !ed.detail) return <div className="page-loading"><span className="spinner is-lg" /></div>;

  const saveLabel = { saved: "Saved", dirty: "Saving…", saving: "Saving…", conflict: "Changed on disk", error: "Not saved" }[ed.save];

  return (
    <div className="editor">
      <header className="editor-bar">
        <nav className="crumbs" aria-label="Location">
          <button type="button" onClick={() => navigate("/")}>Journeys</button>
          {crumbs.map((c, i) => <span key={i}><ChevronRight size={13} />{c}</span>)}
          <ChevronRight size={13} />
        </nav>
        <CommitInput className="editor-name" aria-label="Journey name" value={doc.name} onCommit={ed.rename} disabled={!canEdit} />
        <span className={cx("save-state", `is-${ed.save}`)} title={ed.saveError ?? `Saved to ${ed.detail.file}`}>{saveLabel}</span>
        {ed.detail.problem && <span className="chip is-failed" title={ed.detail.problem}>File problem</span>}
        <div className="editor-actions">
          <IconButton label={`Undo${ed.undoLabel ? `: ${ed.undoLabel}` : ""} (${mod}Z)`} disabled={!ed.canUndo || !canEdit} onClick={ed.undo}><Undo2 size={16} /></IconButton>
          <IconButton label={`Redo${ed.redoLabel ? `: ${ed.redoLabel}` : ""} (${mod}⇧Z)`} disabled={!ed.canRedo || !canEdit} onClick={ed.redo}><Redo2 size={16} /></IconButton>
          {running ? (
            <Button icon={<Square size={13} />} onClick={() => api.cancel(ed.activeRun!.id)}>Stop run</Button>
          ) : (
            <Button variant="primary" icon={<Play size={14} />} kbd={`${mod}↵`} disabled={!canEdit || doc.steps.length === 0} onClick={() => ed.run()} title="Play every step in a fresh browser and check each expectation">Run</Button>
          )}
          <MenuButton
            label="More"
            align="end"
            items={[
              { label: "Duplicate journey", icon: <Copy size={14} />, onSelect: () => duplicate(), disabled: !canEdit },
              { label: "Branch from the selected step…", icon: <GitBranch size={14} />, onSelect: () => (setBranchAt(index), setDialog("branch")), disabled: !canEdit || index < 0 },
              { label: "Move or rename file…", icon: <FolderInput size={14} />, onSelect: () => setDialog("move"), disabled: !canEdit },
              "divider",
              { label: "Export as a Playwright test", icon: <Code2 size={14} />, onSelect: () => setDialog("code") },
              { label: "Show the journey file", icon: <FileJson size={14} />, onSelect: () => setDialog("file") },
              { label: "Keyboard shortcuts", icon: <Keyboard size={14} />, hint: "?", onSelect: () => setDialog("keys") },
              "divider",
              { label: "Delete journey", icon: <Trash2 size={14} />, danger: true, onSelect: remove, disabled: !canEdit },
            ]}
          >
            <MoreHorizontal size={16} />
          </MenuButton>
        </div>
      </header>

      {ed.save === "conflict" && (
        <div className="banner is-warn" role="alert">
          <span>This journey was changed on disk (by git or another editor) while you were editing.</span>
          <Button size="sm" onClick={() => ed.resolveConflict("disk")}>Load the file</Button>
          <Button size="sm" onClick={() => ed.resolveConflict("mine")}>Keep my version</Button>
        </div>
      )}
      {ed.save === "error" && <div className="banner is-fail" role="alert"><span>{ed.saveError}</span><Button size="sm" onClick={() => ed.flush()}>Try again</Button></div>}
      {ed.detail.problem && <div className="banner is-fail" role="alert"><span>The file could not be read: {ed.detail.problem} Fix it in your editor, or record again to replace it.</span></div>}

      <div className="editor-main">
        <aside className="pane pane-left ide-side">
          <Explorer current={id} dir={project.journeysDir} />
          <section className="side-section is-grow">
            <div className="side-head is-static">Steps<span>{doc.steps.length}</span></div>
            <div className="side-scroll">
              <StepList ed={ed} vars={labels} canEdit={canEdit} onAdd={(i, anchor) => setAdding({ index: i, anchor })} onBranch={(i) => (setBranchAt(i), setDialog("branch"))} onComment={startComment} />
            </div>
          </section>
        </aside>

        <div className="ide-center">
          <div className="file-tabs" role="tablist" aria-label="View">
            <button type="button" role="tab" aria-selected={view === "preview"} className={cx(view === "preview" && "is-on")} onClick={() => setView("preview")}><Eye size={13} />Preview</button>
            <button type="button" role="tab" aria-selected={view === "json"} className={cx(view === "json" && "is-on")} onClick={() => setView("json")}><FileJson size={13} />{id.split("/").pop()}.journey.json{ed.save !== "saved" && <i className="file-dirty" title="Saving" />}</button>
            <button type="button" role="tab" aria-selected={view === "spec"} className={cx(view === "spec" && "is-on")} onClick={() => setView("spec")}><FileCode2 size={13} />{id.split("/").pop()}.spec.mjs</button>
          </div>
          {view === "preview" || ed.isLive ? (
            <Stage ed={ed} tool={tool} setTool={setTool} pendingMark={pendingMark} onMark={(m) => (setPendingMark(m), m && (setTab("threads"), setComposing(ed.selected)))} openThread={tab === "threads" ? openThread : null} onOpenThread={openThreadById} compare={compare} canEdit={canEdit} />
          ) : view === "json" ? (
            <JourneySource ed={ed} canEdit={canEdit} />
          ) : (
            <SpecSource ed={ed} id={id} />
          )}
          <Output ed={ed} id={id} />
        </div>

        <aside className="pane pane-right">
          <div className="tabs" role="tablist">
            {(["details", "threads", "runs"] as Tab[]).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} className={cx(tab === t && "is-on")} onClick={() => (setTab(t), t !== "threads" && (setComposing(null), setCompare(null)))}>
                {t === "details" ? (step ? "Step" : "Start") : t === "threads" ? "Threads" : "Runs"}
                {t === "threads" && ed.threads.filter((x) => x.status === "open").length > 0 && <span className="tab-count">{ed.threads.filter((x) => x.status === "open").length}</span>}
                {t === "runs" && ed.runs[0] && <span className={cx("dot", `is-${ed.activeRun ? "running" : ed.runs[0].status}`)} />}
              </button>
            ))}
          </div>
          <div className="pane-scroll">
            {tab === "details" && (step ? <StepPanel key={step.id} ed={ed} step={step} index={index} canEdit={canEdit} onPickCheck={(sid, cid) => (cid ? pickTarget(sid, cid) : setTool("check"))} onPickTarget={(sid) => pickTarget(sid)} /> : <StartPanel ed={ed} canEdit={canEdit} />)}
            {tab === "threads" && <ThreadsPanel ed={ed} can={can} composing={composing} setComposing={setComposing} pendingMark={pendingMark} setPendingMark={setPendingMark} openId={openThreadId} setOpenId={openThreadById} setCompare={setCompare} />}
            {tab === "runs" && <RunsPanel ed={ed} canEdit={canEdit} />}
          </div>
        </aside>
      </div>

      <Popover anchor={adding?.anchor ?? null} onClose={() => setAdding(null)}>
        <Menu
          onClose={() => setAdding(null)}
          items={[
            { heading: "Add a step" },
            { label: "Record it in the live page", icon: <span className="rec-dot" />, hint: "R", onSelect: () => ed.startLive(adding!.index) },
            "divider",
            ...(["click", "fill", "select", "press", "goto", "expect"] as Action[]).map((a) => ({ label: { click: "Click something", fill: "Type into a field", select: "Choose from a dropdown", press: "Press a key", goto: "Go to an address", expect: "Only check the page" }[a as "click"], icon: ACTION_ICON[a], onSelect: () => addStep(a, adding!.index) })),
          ]}
        />
      </Popover>

      {dialog === "code" && <CodeDialog id={id} flush={ed.flush} onClose={() => setDialog(null)} />}
      {dialog === "file" && <FileDialog text={JSON.stringify(doc, null, 2)} file={ed.detail.file} onClose={() => setDialog(null)} />}
      {dialog === "keys" && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {dialog === "move" && <MoveDialog id={id} onClose={() => setDialog(null)} onMove={(to) => (setDialog(null), ed.moveFile(to))} />}
      {dialog === "branch" && branchAt !== null && <BranchDialog name={doc.name} at={branchAt} onClose={() => setDialog(null)} onCreate={(name) => (setDialog(null), duplicate(branchAt, name))} />}
    </div>
  );
}

export function CodeDialog({ id, flush, onClose }: { id: string; flush: () => Promise<void>; onClose: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<{ code: string; file: string } | null>(null);
  useEffect(() => {
    flush().then(() => api.exportCode(id)).then(setData, (e) => toast(e.message, { tone: "error" }));
  }, [flush, id, toast]);
  return (
    <Dialog wide title="Playwright test" description={<>The same steps as code, for a suite you already have. For CI, <code>npx journey-studio run</code> runs the journey files directly.</>} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" disabled={!data} onClick={() => (navigator.clipboard.writeText(data!.code), toast("Copied.", { tone: "success" }))}>Copy</Button></>}>
      <pre className="code">{data?.code ?? "…"}</pre>
    </Dialog>
  );
}

export function FileDialog({ text, file, onClose }: { text: string; file: string; onClose: () => void }) {
  return (
    <Dialog wide title="Journey file" description={<>This is exactly what is saved at <code>{file}</code>. Edit it in your editor if you like; the Studio picks up the change.</>} onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      <pre className="code">{text}</pre>
    </Dialog>
  );
}

export function MoveDialog({ id, onClose, onMove }: { id: string; onClose: () => void; onMove: (to: string) => void }) {
  const [to, setTo] = useState(id);
  const valid = /^[a-z0-9][a-z0-9-_]*(\/[a-z0-9][a-z0-9-_]*)*$/i.test(to);
  return (
    <Dialog title="Move or rename file" description="Folders group journeys in the library. Runs and threads move with it." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid || to === id} onClick={() => onMove(to)}>Move</Button></>}>
      <Labeled label="Path" hint={valid ? <>Saved as <code>{to}.journey.json</code></> : "Use letters, numbers and dashes, with / between folders."}>
        <input className="input is-mono" value={to} onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => e.key === "Enter" && valid && to !== id && onMove(to)} />
      </Labeled>
    </Dialog>
  );
}

export function BranchDialog({ name, at, onClose, onCreate }: { name: string; at: number; onClose: () => void; onCreate: (name: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <Dialog title="Branch into a new journey" description={`Makes a new journey with steps 1 to ${at + 1} of “${name}”, ready for you to record what happens instead. Use it for the other outcome of the same screen.`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!value.trim()} onClick={() => onCreate(value.trim())}>Create and open</Button></>}>
      <Labeled label="Name of the new journey">
        <input className="input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. Sign in with a wrong password" onKeyDown={(e) => e.key === "Enter" && value.trim() && onCreate(value.trim())} />
      </Labeled>
    </Dialog>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ["R", "Record from the selected step"], ["C", "Add a check by pointing (while live)"], ["M", "Comment on the picture"], [`${mod} ↵`, "Run the journey"], [`${mod} .`, "Close the live page"],
    ["↑ ↓", "Move between steps"], ["⌫", "Delete the selected step"], [`${mod} D`, "Duplicate the selected step"], [`${mod} Z`, "Undo"], [`${mod} ⇧ Z`, "Redo"], [`${mod} K`, "Jump to a journey or command"], ["Esc", "Leave the current tool"],
  ];
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose}>
      <dl className="keys">{rows.map(([k, d]) => <div key={k}><dt><Kbd>{k}</Kbd></dt><dd>{d}</dd></div>)}</dl>
    </Dialog>
  );
}

export { Segmented };
