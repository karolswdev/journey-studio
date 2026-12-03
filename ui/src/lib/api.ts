type Els = Record<string, Locator & { optional?: boolean }>;
export type StartPoint = SetupInfo["presets"][number] & { problems: string[]; journeys: { id: string; name: string }[] };
export type StartPart = "ready" | "seed" | "enter" | "release" | "prepare";
export type StartSetup = Omit<SetupInfo, "presets"> & { /** Which journeys type or expect each key. */ uses: Record<string, { id: string; name: string; preset: string | null }[]>; parts: StartPart[]; dir: string; ready: { ok: boolean; message?: string; fix?: string }; presets: StartPoint[] };
/** What starting data turned out to be: how long each stage took, the values it provides, and what the setup says it made. Hidden values are `{ $secret: true }`. */
export type Look = { id: string; setup: string; name: string; since: number; held: boolean; stages: { name: StartPart; ms: number; ok: boolean }[]; vars: { name: string; label: string; secret: boolean; value?: string }[]; made: unknown };
export type StartsOverview = { setups: StartSetup[]; broken: { id: string; problem: string }[]; lost: { id: string; name: string; preset: string }[]; leftovers: number; held: Look[] };
export type TryResult = { ok: boolean; ms?: number; url?: string | null; shot?: string | null; error: string | null; hint: string | null; look?: Look | null };
export type PageDef = { name: string; route?: string; dialog?: string | true; menu?: string | true; notes?: string; elements: Els };
export type Capture = { id: string; name: string; parts: { label: string; file: string }[]; notes: string };
export type Brief = { id: string; title: string; summary: string; file: string; diagram: boolean; journeys: { id: string; name: string }[] };
export type Reference = { captures: { id: string; title: string; problem?: string; items: Capture[] }[]; briefs: Brief[] };
export type ChangedFile = { status: string; path: string };
export type Changes = { git: boolean; commits: { hash: string; at: number; by: string; subject: string; files: ChangedFile[] }[]; pending: ChangedFile[] };
export type MapNode = { key: string; id: string; name: string; route: string; declared: boolean; thumb: PageThumb | null; journeys: string[]; dialogs: number };
export type MapEdge = { kind: "step" | "link"; from: string; to: string; label: string; journey?: string; journeyName?: string; step?: number };
export type AppMap = { nodes: MapNode[]; edges: MapEdge[] };
export type Token = { name: string; kind: "color" | "length" | "radius" | "size" | "duration" | "shadow" | "font" | "easing" | "other"; value: string; raw: string; dark?: string };
export type TypeUse = { family: string; size: number; weight: number; lineHeight: string; spacing: string; stack: string; uses: number; sample: string };
export type StyleView = { read: { at: number; addresses: string[]; tokens: Token[]; type: TypeUse[] } | null; docs: { title: string; file: string; text: string; problem?: string }[]; links: { title: string; url: string }[] };
import type { ElementMaps, PageThumb, SetupInfo, Journey, Locator, PagesOverview, JourneyDetail, JourneySummary, Me, Project, Role, Run, RunSummary, Thread, PageSize } from "./types";

export class ApiError extends Error {
  constructor(message: string, public status: number, public conflict = false) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api" + path, { method, headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError("The Studio is not responding. Is it still running in your terminal?", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("studio:signed-out"));
    throw new ApiError(data.error ?? "Something went wrong.", res.status, !!data.conflict);
  }
  return data as T;
}
const id = (v: string) => encodeURIComponent(v);

export const api = {
  me: () => call<{ me: Me | null; access: "local" | "team" }>("GET", "/me"),
  login: (key: string) => call<{ me: Me }>("POST", "/login", { key }),
  logout: () => call("POST", "/logout"),
  project: () => call<Project>("GET", "/project"),
  journeys: () => call<{ journeys: JourneySummary[] }>("GET", "/journeys").then((r) => r.journeys),
  journey: (j: string) => call<JourneyDetail>("GET", `/journey?id=${id(j)}`),
  elements: (j: string) => call<ElementMaps>("GET", `/journey/elements?id=${id(j)}`),
  save: (j: string, journey: Journey, baseRev?: string) => call<JourneyDetail>("PUT", `/journey?id=${id(j)}`, { journey, baseRev }),
  create: (name: string, journey: Partial<Journey>, folder = "") => call<JourneyDetail>("POST", "/journeys", { name, folder, journey }),
  duplicate: (j: string, opts: { name?: string; upTo?: number } = {}) => call<JourneyDetail>("POST", `/journey/duplicate?id=${id(j)}`, opts),
  move: (j: string, to: string) => call<JourneyDetail>("POST", `/journey/move?id=${id(j)}`, { to }),
  remove: (j: string) => call<{ token: string }>("DELETE", `/journey?id=${id(j)}`),
  restore: (token: string) => call<JourneyDetail>("POST", "/journeys/restore", { token }),
  exportCode: (j: string) => call<{ code: string; file: string }>("GET", `/journey/export?id=${id(j)}`),
  reference: () => call<Reference>("GET", "/reference"),
  saveCaptureNote: (group: string, capture: string, notes: string) => call<{ file: string }>("PUT", "/capture/notes", { group, id: capture, notes }),
  changes: () => call<Changes>("GET", "/changes"),
  brief: (b: string) => call<{ brief: Brief & { text: string } }>("GET", `/brief?id=${id(b)}`).then((r) => r.brief),
  map: () => call<AppMap>("GET", "/map"),
  style: () => call<StyleView>("GET", "/style"),
  readStyle: () => call<StyleView>("POST", "/style/read"),
  starts: () => call<StartsOverview>("GET", "/starts"),
  saveStart: (start: { id?: string; setup: string; name: string; description: string; values: Record<string, unknown> }) => call<{ id: string }>("PUT", "/starts", start),
  deleteStart: (start: string) => call("DELETE", `/starts?id=${id(start)}`),
  tryStart: (start: { setup: string; preset?: string; like?: string; values?: Record<string, unknown>; start?: string }) => call<TryResult>("POST", "/starts/try", start),
  holdStart: (start: { setup: string; name: string; values: Record<string, unknown> }) => call<TryResult>("POST", "/starts/hold", start),
  releaseHeld: (look: string) => call("POST", "/starts/held/release", { id: look }),
  reveal: (look: string, what: { name: string } | { path: (string | number)[] }) => call<{ value: string }>("POST", "/starts/reveal", { id: look, ...what }),
  releaseStarts: () => call<{ released: number; failed: { message: string }[] }>("POST", "/starts/release"),
  pages: () => call<PagesOverview>("GET", "/pages"),
  pageSizes: () => call<{ sizes: PageSize[] }>("GET", "/pages/sizes"),
  declarePage: (seen: string) => call<{ page: { id: string } }>("POST", "/pages", { id: seen }).then((r) => r.page),
  savePage: (p: string, page: PageDef) => call("PUT", `/page?id=${id(p)}`, { page }),
  removePage: (p: string) => call("DELETE", `/page?id=${id(p)}`),
  scanPages: (setup?: { use: string; preset?: string }, all = false) => call<{ total: number }>("POST", "/pages/scan", { setup, all }),
  /** Clicks one control on a fresh copy of the page and pictures the dialog or menu it opens. */
  openOn: (route: string, open: Locator, setup?: { use: string; preset?: string }) => call<{ total: number }>("POST", "/pages/scan", { setup, routes: [route], open }),
  stopScan: () => call("POST", "/pages/scan/stop"),
  declareAll: () => call<{ made: number }>("POST", "/pages/declare").then((r) => r.made),
  linkAll: () => call<{ changed: number }>("POST", "/pages/link").then((r) => r.changed),
  linkPage: (p: string) => call<{ changed: number }>("POST", `/page/link?id=${id(p)}`).then((r) => r.changed),
  runs: (j?: string) => call<{ runs: RunSummary[]; active: Run[] }>("GET", `/runs${j ? `?journey=${id(j)}` : ""}`),
  run: (r: string) => call<{ run: Run }>("GET", `/run?id=${id(r)}`).then((x) => x.run),
  start: (body: { journey?: string; journeys?: string[]; all?: boolean; viewport?: string; rerunOf?: string; quick?: boolean }) => call<{ runs: Run[] }>("POST", "/runs", body).then((r) => r.runs),
  cancel: (r: string) => call("POST", `/run/cancel?id=${id(r)}`),
  threads: (q: { journey?: string; page?: string; status?: string } = {}) => call<{ threads: Thread[] }>("GET", `/threads?${new URLSearchParams(q as Record<string, string>)}`).then((r) => r.threads),
  thread: (t: string) => call<{ thread: Thread }>("GET", `/thread?id=${id(t)}`).then((r) => r.thread),
  createThread: (body: Record<string, unknown>) => call<{ thread: Thread }>("POST", "/threads", body).then((r) => r.thread),
  patchThread: (t: string, body: Record<string, unknown>) => call<{ thread: Thread }>("PATCH", `/thread?id=${id(t)}`, body).then((r) => r.thread),
  removeThread: (t: string) => call("DELETE", `/thread?id=${id(t)}`),
  comment: (t: string, body: string) => call<{ thread: Thread }>("POST", `/thread/comments?id=${id(t)}`, { body }).then((r) => r.thread),
  verdict: (t: string, body: { run: string; verdict: "accepted" | "changes"; note?: string }) => call<{ thread: Thread }>("POST", `/thread/verdict?id=${id(t)}`, body).then((r) => r.thread),
  sendToGitHub: (t: string) => call<{ thread: Thread }>("POST", `/thread/github?id=${id(t)}`).then((r) => r.thread),
  people: () => call<{ people: (Me & { enabled: boolean })[] }>("GET", "/people").then((r) => r.people),
  invite: (name: string, role: Role) => call<{ account: Me; key: string }>("POST", "/people", { name, role }),
  updatePerson: (p: string, body: { role?: Role; enabled?: boolean; rotate?: boolean }) => call<{ account: Me; key?: string }>("PATCH", `/person?id=${id(p)}`, body),
};

export const files = {
  shot: (journey: string, name: string, v?: number) => `/files/shot?journey=${id(journey)}&name=${id(name)}${v ? `&v=${v}` : ""}`,
  run: (run: string, name: string) => `/files/run?id=${id(run)}&name=${id(name)}`,
  film: (run: string, name: string) => `/files/film?id=${id(run)}&name=${id(name)}`,
  thread: (name: string) => `/files/thread?name=${id(name)}`,
  capture: (group: string, name: string) => `/files/capture?g=${id(group)}&name=${id(name)}`,
  page: (name: string, v?: number, size?: string) => `/files/page?name=${id(name)}${size ? `&size=${id(size)}` : ""}${v ? `&v=${v}` : ""}`,
};
