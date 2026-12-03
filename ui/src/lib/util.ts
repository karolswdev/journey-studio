import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import * as schema from "../../../src/schema.mjs";
import { stale } from "./socket";
import type { Check, Journey, Locator, Step } from "./types";

export const describeStep = schema.describeStep as (s: Step, labels?: Record<string, string>) => string;
export const describeCheck = schema.describeCheck as (c: Check) => string;
export const describeLocator = schema.describeLocator as (l?: Locator) => string;
export const locatorName = schema.locatorName as (l?: Locator) => string;
export const newId = schema.newId as () => string;
export const countChecks = schema.countChecks as (j: Journey) => number;

export function ago(at: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
export const duration = (ms?: number) => (ms === undefined ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const mod = isMac ? "⌘" : "Ctrl";

// ---- tiny router --------------------------------------------------------------------------------
const subs = new Set<() => void>();
const notify = () => subs.forEach((s) => s());
let waiting: (() => void) | null = null;
/** A page calls this once what it shows is worth looking at, so a transition into it can begin. */
export function pageReady() {
  waiting?.();
  waiting = null;
}
type Transition = (run: () => void | Promise<void>) => unknown;
/** Moving between pages cross-fades. With `morph`, the old page holds until the new one says it is ready, so a
 *  shared picture can grow from one into the other. Changes to the query string alone never animate. */
function change(apply: () => void, morph: boolean) {
  const start = (document as unknown as { startViewTransition?: Transition }).startViewTransition;
  if (!start || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return apply();
  start.call(document, () => new Promise<void>((done) => {
    flushSync(apply);
    if (!morph) return done();
    pageReady();
    waiting = done;
    setTimeout(() => waiting === done && pageReady(), 400);
  }));
}
window.addEventListener("popstate", () => change(notify, true));
/** A journey about to open for recording, and the picture of where it starts: the live page stands on that picture
 *  until the app itself has been drawn, so going from choosing a page to using it is one movement. */
export const arriving = { journey: "", shot: "" };
export const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
/** The screen a person just came back from, so its card can be the one the picture shrinks into. */
export const returning = { key: null as string | null };
/** Marks the picture that is about to grow into the next page. Only one thing at a time may carry the name. */
export function growFrom(el: Element | null | undefined) {
  document.querySelectorAll<HTMLElement>("[data-grow]").forEach((x) => ((x.style.viewTransitionName = ""), delete x.dataset.grow));
  if (el instanceof HTMLElement) ((el.style.viewTransitionName = "journey-shot"), (el.dataset.grow = "1"));
}
/** `force` animates a change within one page too (a gallery opening one of its pictures). */
export function navigate(to: string, { replace = false, morph = false, force = false } = {}) {
  if (to === location.pathname + location.search) return;
  // A newer build of the Studio is waiting: going somewhere is the moment to take it.
  if (stale() && !replace) return void location.assign(to);
  const samePage = !force && new URL(to, location.origin).pathname === location.pathname;
  const apply = () => {
    history[replace ? "replaceState" : "pushState"](null, "", to);
    notify();
  };
  if (samePage || replace) apply();
  else change(apply, morph);
}
export function useLocation() {
  const href = useSyncExternalStore((cb) => (subs.add(cb), () => void subs.delete(cb)), () => location.pathname + location.search);
  const url = new URL(href, location.origin);
  return { path: url.pathname, query: url.searchParams };
}
export function setQuery(patch: Record<string, string | null>, replace = true, morph = false) {
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(patch)) v === null ? url.searchParams.delete(k) : url.searchParams.set(k, v);
  navigate(url.pathname + (url.searchParams.size ? "?" + url.searchParams : ""), morph ? { morph: true, force: true } : { replace });
}

export function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/** Loads data, and again whenever `deps` change or `reload()` is called. Keeps the previous value while reloading. */
export function useData<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  const fn = useLatest(load);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true }));
    fn.current().then(
      (data) => live && set({ data, loading: false }),
      (e) => live && set((s) => ({ ...s, error: e.message, loading: false })),
    );
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1), set: (data: T) => set({ data, loading: false }) };
}

export function useHotkeys(map: Record<string, (e: KeyboardEvent) => void>, enabled = true) {
  const ref = useLatest(map);
  useEffect(() => {
    if (!enabled) return;
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.closest?.("input, textarea, select, [contenteditable], [data-live]");
      const combo = [e.metaKey || e.ctrlKey ? "mod" : "", e.shiftKey ? "shift" : "", e.altKey ? "alt" : "", e.key.length === 1 ? e.key.toLowerCase() : e.key].filter(Boolean).join("+");
      const handler = ref.current[combo];
      if (!handler) return;
      // Plain keys belong to whatever is being typed into; shortcuts with a modifier work everywhere.
      if (typing && !(e.metaKey || e.ctrlKey) && e.key !== "Escape") return;
      handler(e);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [enabled, ref]);
}

// ---- the two sides of the Studio ------------------------------------------------------------------
/** Product: journeys as pictures, for watching, pointing and reviewing. Dev: journeys as files, steps and output. */
export type Lens = "product" | "dev";
const lensSubs = new Set<() => void>();
const readLens = (): Lens => {
  try {
    return localStorage.getItem("js-lens") === "dev" ? "dev" : "product";
  } catch {
    return "product";
  }
};
let lens: Lens = readLens();
export function setLens(next: Lens) {
  if (next === lens) return;
  lens = next;
  try {
    localStorage.setItem("js-lens", next);
  } catch {}
  lensSubs.forEach((s) => s());
}
export const useLens = () => useSyncExternalStore((cb) => (lensSubs.add(cb), () => void lensSubs.delete(cb)), () => lens);
/** Where a journey opens for the side the person is on. */
export const journeyPath = (id: string, side: Lens = lens) => `/${side === "dev" ? "j" : "s"}/${id}`;

/** The one point a mark is about: where a pin sits, the middle of a box or ellipse, the tip of an arrow. */
export function markPoint(m: { kind: string; x: number; y: number; w?: number; h?: number; x2?: number; y2?: number }) {
  return m.kind === "arrow" ? { x: m.x2 ?? m.x, y: m.y2 ?? m.y } : m.kind === "pin" ? { x: m.x, y: m.y } : { x: m.x + (m.w ?? 0) / 2, y: m.y + (m.h ?? 0) / 2 };
}
