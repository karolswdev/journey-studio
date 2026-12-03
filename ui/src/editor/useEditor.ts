// Everything the editor knows about one journey: the document with undo and autosave,
// the live session, runs, and review threads.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../lib/api";
import { socket } from "../lib/socket";
import type { Check, Journey, JourneyDetail, LiveState, Locator, Picked, Run, RunSummary, Shots, Step, Thread } from "../lib/types";
import { describeStep, newId, useLatest } from "../lib/util";
import { useToast } from "../ui";

type History = { doc: Journey; label: string; key?: string; at: number };
export type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";
export type Selection = "start" | string;
export type Choosing = { label: string; options: { value: string; label: string; selected: boolean; disabled: boolean }[]; box: { x: number; y: number; w: number; h: number } | null };

export function useEditor(id: string, onMoved: (id: string) => void) {
  const toast = useToast();
  const [detail, setDetail] = useState<JourneyDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [doc, setDoc] = useState<Journey | null>(null);
  const [save, setSave] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selection>("start");
  const [, bump] = useState(0);
  const past = useRef<History[]>([]);
  const future = useRef<History[]>([]);
  const rev = useRef<string | undefined>(undefined);
  const docRef = useLatest(doc);
  const idRef = useLatest(id);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saving = useRef<Promise<void> | null>(null);
  const dirty = useRef(false);

  const [shots, setShots] = useState<Shots>({ viewport: null, start: null, steps: {} });
  const [code, setCode] = useState<Record<string, string>>({});

  // ---- load ------------------------------------------------------------------------------------
  const load = useCallback(async (keepSelection = false) => {
    try {
      const d = await api.journey(idRef.current);
      setDetail(d);
      setDoc(d.journey);
      setShots(d.shots);
      setCode(d.code);
      rev.current = d.rev;
      dirty.current = false;
      setSave("saved");
      setLoadError(null);
      if (!keepSelection) {
        past.current = [];
        future.current = [];
        setSelected(d.journey.steps[0]?.id ?? "start");
      }
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [idRef]);

  useEffect(() => {
    setDetail(null);
    setDoc(null);
    load();
  }, [id, load]);

  // ---- save ------------------------------------------------------------------------------------
  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current);
    if (saving.current) await saving.current;
    if (!dirty.current || !docRef.current) return;
    const sent = docRef.current;
    dirty.current = false;
    setSave("saving");
    saving.current = api.save(idRef.current, sent, rev.current).then(
      (d) => {
        rev.current = d.rev;
        setCode(d.code);
        setDetail((old) => (old ? { ...old, setupSummary: d.setupSummary, rev: d.rev } : d));
        setSave(dirty.current ? "dirty" : "saved");
        setSaveError(null);
      },
      (e: ApiError) => {
        dirty.current = true;
        setSave(e.conflict ? "conflict" : "error");
        setSaveError(e.message);
      },
    ).finally(() => {
      saving.current = null;
    });
    await saving.current;
    if (dirty.current && docRef.current !== sent) saveTimer.current = setTimeout(flush, 300);
  }, [docRef, idRef]);

  const schedule = useCallback(() => {
    dirty.current = true;
    setSave((s) => (s === "conflict" ? s : "dirty"));
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 500);
  }, [flush]);

  // Save on the way out, and warn if the last edit has not reached disk.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current) (flush(), e.preventDefault());
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      flush();
    };
  }, [flush]);

  /** Applies an edit. Edits that share a `key` within a moment (typing, recording into one field) are one undo step. */
  const change = useCallback((next: Journey, label: string, key?: string) => {
    const current = docRef.current;
    if (!current || next === current) return;
    const last = past.current.at(-1);
    if (!(key && last?.key === key && Date.now() - last.at < 4000)) past.current.push({ doc: current, label, key, at: Date.now() });
    else last.at = Date.now();
    if (past.current.length > 200) past.current.shift();
    future.current = [];
    setDoc(next);
    docRef.current = next;
    schedule();
  }, [docRef, schedule]);

  const undo = useCallback(() => {
    const entry = past.current.pop();
    if (!entry || !docRef.current) return;
    future.current.push({ ...entry, doc: docRef.current });
    setDoc(entry.doc);
    docRef.current = entry.doc;
    schedule();
    bump((n) => n + 1);
    toast(`Undid: ${entry.label}`);
  }, [docRef, schedule, toast]);

  const redo = useCallback(() => {
    const entry = future.current.pop();
    if (!entry || !docRef.current) return;
    past.current.push({ ...entry, doc: docRef.current });
    setDoc(entry.doc);
    docRef.current = entry.doc;
    schedule();
    bump((n) => n + 1);
    toast(`Redid: ${entry.label}`);
  }, [docRef, schedule, toast]);

  // ---- step edits ------------------------------------------------------------------------------
  const steps = useCallback((fn: (steps: Step[]) => Step[], label: string, key?: string) => {
    const d = docRef.current;
    if (d) change({ ...d, steps: fn(d.steps) }, label, key);
  }, [change, docRef]);

  const updateStep = useCallback((stepId: string, patch: Partial<Step>, label = "Edit step", key?: string) =>
    steps((all) => all.map((s) => (s.id === stepId ? clean({ ...s, ...patch }) : s)), label, key), [steps]);

  const insertStep = useCallback((step: Omit<Step, "id"> & { id?: string }, index?: number, label = "Add step") => {
    const withId = { ...step, id: step.id ?? newId() } as Step;
    steps((all) => {
      const at = index ?? all.length;
      return [...all.slice(0, at), withId, ...all.slice(at)];
    }, label);
    setSelected(withId.id);
    return withId;
  }, [steps]);

  const removeStep = useCallback((stepId: string) => {
    const all = docRef.current?.steps ?? [];
    const i = all.findIndex((s) => s.id === stepId);
    if (i < 0) return;
    steps((list) => list.filter((s) => s.id !== stepId), `Delete “${describeStep(all[i])}”`);
    setSelected(all[i + 1]?.id ?? all[i - 1]?.id ?? "start");
  }, [docRef, steps]);

  const duplicateStep = useCallback((stepId: string) => {
    const all = docRef.current?.steps ?? [];
    const i = all.findIndex((s) => s.id === stepId);
    if (i < 0) return;
    const copy: Step = { ...structuredClone(all[i]), id: newId() };
    copy.expect = copy.expect?.map((c) => ({ ...c, id: newId() }));
    steps((list) => [...list.slice(0, i + 1), copy, ...list.slice(i + 1)], "Duplicate step");
    setSelected(copy.id);
  }, [docRef, steps]);

  const moveStep = useCallback((from: number, to: number) => {
    if (from === to) return;
    steps((list) => {
      const next = [...list];
      const [s] = next.splice(from, 1);
      next.splice(to, 0, s);
      return next;
    }, "Reorder steps");
  }, [steps]);

  const addCheck = useCallback((stepId: string, check: Omit<Check, "id">) => {
    const c = { ...check, id: newId() } as Check;
    steps((all) => all.map((s) => (s.id === stepId ? { ...s, expect: [...(s.expect ?? []), c] } : s)), "Add check");
    return c;
  }, [steps]);
  const updateCheck = useCallback((stepId: string, checkId: string, patch: Partial<Check>, key?: string) =>
    steps((all) => all.map((s) => (s.id === stepId ? { ...s, expect: s.expect?.map((c) => (c.id === checkId ? { ...c, ...patch } : c)) } : s)), "Edit check", key), [steps]);
  const removeCheck = useCallback((stepId: string, checkId: string) =>
    steps((all) => all.map((s) => (s.id === stepId ? clean({ ...s, expect: s.expect?.filter((c) => c.id !== checkId) }) : s)), "Remove check"), [steps]);

  // ---- live session ----------------------------------------------------------------------------
  const [live, setLive] = useState<LiveState | null>(null);
  const [executed, setExecuted] = useState<string[]>([]);
  const executedRef = useLatest(executed);
  const [picked, setPicked] = useState<{ purpose: string; element: Picked; token: string | null } | null>(null);
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const alternatives = useRef<Record<string, Locator[]>>({});
  const liveRef = useLatest(live);
  const isLive = !!live && ["starting", "replaying", "live"].includes(live.status);

  const inSync = useMemo(() => !doc || executed.every((sid, i) => doc.steps[i]?.id === sid), [doc, executed]);

  const startLive = useCallback(async (upTo?: number) => {
    const d = docRef.current;
    if (!d) return;
    await flush();
    setExecuted([]);
    executedRef.current = [];
    setPicked(null);
    setChoosing(null);
    setLive({ status: "starting", mode: "record", cursor: 0, url: "", vars: [], problem: null, progress: "Opening a fresh browser", focus: null });
    socket.send({ t: "start", id: idRef.current, journey: d, viewport: d.viewport, upTo: upTo ?? d.steps.length });
  }, [docRef, executedRef, flush, idRef]);

  const stopLive = useCallback(() => {
    socket.send({ t: "stop" });
    setPicked(null);
    setChoosing(null);
  }, []);

  useEffect(() => () => void socket.send({ t: "stop" }), [id]);

  useEffect(() => socket.on((m) => {
    if (m.t === "disconnected") return void setLive((l) => (l && l.status !== "closed" ? { ...l, status: "error", problem: { message: "The connection to the Studio was lost." } } : l));
    if (!m.live) return;
    const d = docRef.current;
    switch (m.t) {
      case "state": {
        const { t: _t, live: _l, ...state } = m;
        setLive(state as LiveState);
        // Replaying and stepping forward move through existing steps.
        if (d && state.cursor > executedRef.current.length && state.status !== "closed") {
          const next = d.steps.slice(0, state.cursor).map((s) => s.id);
          executedRef.current = next;
          setExecuted(next);
          if (state.status === "live" && next.length) setSelected(next.at(-1)!);
        }
        if (state.status === "closed" || state.status === "error") {
          setPicked(null);
          setChoosing(null);
        }
        break;
      }
      case "recorded": {
        if (!d) break;
        const at = Math.min(executedRef.current.length, d.steps.length);
        change({ ...d, steps: [...d.steps.slice(0, at), m.step, ...d.steps.slice(at)] }, `Record “${describeStep(m.step)}”`, "rec-" + m.step.id);
        const next = [...executedRef.current.slice(0, at), m.step.id, ...executedRef.current.slice(at)];
        executedRef.current = next;
        setExecuted(next);
        alternatives.current[m.step.id] = m.alternatives ?? [];
        setSelected(m.step.id);
        break;
      }
      case "updated":
        if (d) change({ ...d, steps: d.steps.map((s) => (s.id === m.step.id ? { ...s, value: m.step.value } : s)) }, "Type", "rec-" + m.step.id);
        break;
      case "shot":
        setShots((s) => {
          const record = { file: (m.step ?? "start") + ".jpg", at: m.at, url: m.url, box: m.box ?? null, checks: null };
          return m.step ? { ...s, steps: { ...s.steps, [m.step]: record } } : { ...s, start: record };
        });
        break;
      case "picked":
        setPicked({ purpose: m.purpose, element: m.element, token: m.token });
        break;
      case "choose":
        setChoosing({ label: m.label, options: m.options, box: m.box });
        break;
      case "notice":
        toast(m.message, { tone: m.level === "error" ? "error" : m.level === "warn" ? "warn" : "info" });
        break;
    }
  }), [change, docRef, executedRef, toast]);

  // When the steps no longer match what the live page has done, stop recording until it is replayed.
  useEffect(() => {
    if (isLive && live?.status === "live" && !inSync && live.mode !== "browse") socket.send({ t: "mode", mode: "browse" });
  }, [inSync, isLive, live?.mode, live?.status]);

  // ---- runs ------------------------------------------------------------------------------------
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [activeRun, setActiveRun] = useState<Run | null>(null);
  const [viewRun, setViewRun] = useState<Run | null>(null);
  const loadRuns = useCallback(() => api.runs(idRef.current).then((r) => {
    setRuns(r.runs);
    if (r.active[0]) setActiveRun(r.active[0]);
  }, () => {}), [idRef]);

  useEffect(() => {
    setRuns([]);
    setActiveRun(null);
    setViewRun(null);
    loadRuns();
  }, [id, loadRuns]);

  const openRun = useCallback(async (runId: string | null) => {
    if (!runId) return void setViewRun(null);
    try {
      setViewRun(await api.run(runId));
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  }, [toast]);

  useEffect(() => socket.on((m) => {
    if (m.t !== "run" || m.run.journey !== idRef.current) return;
    if (m.done) {
      setActiveRun(null);
      setViewRun(m.run);
      loadRuns();
      api.journey(idRef.current).then((d) => setShots(d.shots), () => {});
      const failed = m.run.status === "failed" ? m.run.steps.find((s: { status: string }) => s.status === "failed") : null;
      if (failed) setSelected(failed.id);
    } else setActiveRun(m.run);
  }), [idRef, loadRuns]);

  /** `quick` lets the Studio carry on in the browser left by the last run when only later steps changed. */
  const run = useCallback(async (viewport?: string, quick = false) => {
    await flush();
    if (dirty.current) return void toast("Fix the save problem before running.", { tone: "error" });
    try {
      setViewRun(null);
      const [started] = await api.start({ journey: idRef.current, viewport, quick });
      setActiveRun(started);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  }, [flush, idRef, toast]);

  // ---- threads ---------------------------------------------------------------------------------
  const [threads, setThreads] = useState<Thread[]>([]);
  const loadThreads = useCallback(() => api.threads({ journey: idRef.current }).then(setThreads, () => {}), [idRef]);
  useEffect(() => {
    setThreads([]);
    loadThreads();
  }, [id, loadThreads]);
  useEffect(() => socket.on((m) => {
    if (m.t === "threads" && (!m.journey || m.journey === idRef.current)) loadThreads();
    // A starting point may have been changed: what this journey begins from is read again.
    if (m.t === "journeys" && !m.external) api.journey(idRef.current).then((d) => setDetail((was) => (was ? { ...was, startStamp: d.startStamp, setupSummary: d.setupSummary } : was)), () => {});
    if (m.t === "journeys" && m.external?.includes(idRef.current)) {
      if (dirty.current) setSave("conflict");
      else load(true).then(() => toast("Updated from the file on disk."));
    }
  }), [idRef, load, loadThreads, toast]);

  // ---- journey-level actions -------------------------------------------------------------------
  const rename = useCallback((name: string) => {
    const d = docRef.current;
    if (d && name.trim() && name.trim() !== d.name) change({ ...d, name: name.trim() }, "Rename journey");
  }, [change, docRef]);

  const moveFile = useCallback(async (to: string) => {
    await flush();
    try {
      const moved = await api.move(idRef.current, to);
      onMoved(moved.id);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  }, [flush, idRef, onMoved, toast]);

  const resolveConflict = useCallback(async (keep: "mine" | "disk") => {
    if (keep === "disk") return load(true);
    rev.current = undefined;
    dirty.current = true;
    await flush();
  }, [flush, load]);

  return {
    id, detail, doc, loadError, save, saveError, selected, setSelected, shots, code,
    canUndo: past.current.length > 0, canRedo: future.current.length > 0, undoLabel: past.current.at(-1)?.label, redoLabel: future.current.at(-1)?.label,
    change, undo, redo, flush, reload: load, resolveConflict, rename, moveFile,
    updateStep, insertStep, removeStep, duplicateStep, moveStep, addCheck, updateCheck, removeCheck,
    live, isLive, liveRef, executed, inSync, startLive, stopLive, picked, setPicked, choosing, setChoosing, alternatives: alternatives.current,
    runs, activeRun, viewRun, openRun, run, loadRuns,
    threads, loadThreads,
  };
}

export type Editor = ReturnType<typeof useEditor>;

/** Drops empty optional fields so the file stays tidy. */
function clean(step: Step): Step {
  const out = { ...step };
  if (!out.expect?.length) delete out.expect;
  if (!out.label) delete out.label;
  if (!out.note) delete out.note;
  if (!out.skip) delete out.skip;
  if (!out.timeout) delete out.timeout;
  if (out.action === "goto") (delete out.target, delete out.value, delete out.key);
  else if (out.action === "press") (delete out.value, delete out.url);
  else if (out.action === "expect") (delete out.target, delete out.value, delete out.key, delete out.url);
  else {
    delete out.key;
    delete out.url;
    if (out.action !== "fill" && out.action !== "select") delete out.value;
  }
  return out;
}
