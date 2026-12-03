export type Locator = { counted?: boolean; ref?: string; testId?: string; role?: string; name?: string; label?: string; placeholder?: string; text?: string; altText?: string; title?: string; css?: string; exact?: boolean; nth?: number; within?: Locator };
export type CheckType = "text" | "absent" | "visible" | "hidden" | "enabled" | "disabled" | "url" | "value";
export type Check = { id: string; type: CheckType; text?: string; url?: string; target?: Locator; value?: string; label?: string; exact?: boolean };
export type Action = "click" | "fill" | "press" | "select" | "check" | "uncheck" | "hover" | "goto" | "expect";
export type Step = { id: string; action: Action; target?: Locator; value?: string; key?: string; url?: string; label?: string; expect?: Check[]; note?: string; skip?: boolean; timeout?: number };
export type SetupRef = { use: string; preset?: string; values?: Record<string, unknown> };
export type Journey = { brief?: string; name: string; description?: string; tags?: string[]; viewport?: string; setup?: SetupRef; start: string; steps: Step[] };

export type Box = { x: number; y: number; w: number; h: number };
/** How far what is on the page moved when it was scrolled, as fractions of the window, and the picture taken there. */
export type Scrolled = { file: string; dx: number; dy: number };
/**
 * `scrolled`: the page had to be scrolled to reach the step's control; `box` is on that picture.
 * `views`: for each check, the picture of the page scrolled to what it saw, when that was not on the main picture.
 */
export type Shot = { file: string; at: number; url: string | null; box: Box | null; checks: (Box | null)[] | null; scrolled?: Scrolled | null; views?: ((Scrolled & { box: Box }) | null)[] };
export type MapAct = { inLayer?: boolean; box: Box; name: string; role: string | null; text: string; editable: boolean; secret: boolean; value: string | null; options: string[] | null; checked: boolean | null; disabled: boolean; locators: Locator[] };
export type MapSee = { text: string; box: Box };
/** What could be pointed at on one capture. `at` matches the capture it was taken with. */
export type PageMap = { at: number; act: MapAct[]; see: MapSee[]; layer?: { role?: string | null; name?: string | null } | null };
export type ElementMaps = { start: PageMap | null; steps: Record<string, PageMap> };
export type Shots = { viewport: string | null; start: Shot | null; steps: Record<string, Shot> };

export type Field = { /** What it is about, for a pictogram: "people", "session", "notifications", "assistant", "billing", "flags", "time", "things". */ kind?: string } & (
  | { key: string; label: string; type: "text"; default?: string; placeholder?: string; help?: string }
  | { key: string; label: string; type: "number"; default?: number | null; min?: number; max?: number; nullable?: boolean; help?: string }
  | { key: string; label: string; type: "boolean"; default?: boolean; help?: string }
  | { key: string; label: string; type: "select"; default?: string; options?: (string | { value: string; label: string })[]; optionsFrom?: string; help?: string }
  | { key: string; label: string; type: "list"; itemLabel?: string; fields: Field[]; default?: Record<string, unknown>[]; max?: number; help?: string }
  | { key: string; label: string; type: "group"; fields: Field[]; help?: string; default?: undefined; placeholder?: undefined }
);

export type SetupInfo = { id: string; label: string; description: string; fields: Field[]; provides: Record<string, { label: string; secret?: boolean }>; presets: { id: string; label: string; description: string; values: Record<string, unknown>; summary: string; shipped?: boolean }[] };
export type ViewportInfo = { id: string; label: string; width: number; height: number; mobile: boolean; platform: "web" | "ios" };
export type Role = "viewer" | "reviewer" | "maintainer" | "admin";
export type Me = { id: string; name: string; role: Role };
export type Project = { name: string; baseURL: string; root: string; journeysDir: string; viewports: ViewportInfo[]; setups: SetupInfo[]; access: "local" | "team"; me: Me; github: { enabled: boolean; repo?: string; reason?: string }; appReachable: boolean; readOnly?: boolean };

export type RunStatus = "queued" | "running" | "passed" | "failed" | "cancelled";
export type RunSummary = { resumedFrom?: number; startStamp?: string; id: string; n: number; journey: string; name: string; viewport: string; status: RunStatus; startedAt: number; durationMs?: number; by?: string; rerunOf?: string; error?: { step?: number; phase?: string; message: string; hint?: string }; passed: number; total: number; lastFrame: string | null; /** The run was filmed. */ film?: boolean; colorScheme?: "light" | "dark" };
/** A run's film: one continuous video of it, with where each step is in it (the markers file). */
export type Film = { file: string; markers: string; fps: number; width: number; height: number; durationMs: number; bytes: number; codec: string; movingFps?: number | null };
export type FilmMarkers = { version: number; fps: number; width: number; height: number; durationMs: number; steps: { index: number; id: string; title: string; status: string; startMs: number; endMs: number; error?: string }[] };
export type RunStep = { id: string; title: string; status: "pending" | "running" | "passed" | "failed" | "skipped"; durationMs?: number; error?: string; hint?: string; failedCheck?: number; frame?: string; url?: string; box?: Box | null; scrolled?: { frame: string; dx: number; dy: number }; checks: { id: string; title: string; status: string; error?: string; box?: Box | null; view?: { frame: string; dx: number; dy: number; box: Box } }[] };
export type Run = Omit<RunSummary, "passed" | "total" | "lastFrame" | "film"> & { film?: Film; filmError?: { message: string; hint?: string }; motion?: "full" | "reduced"; steps: RunStep[]; start?: { frame: string; url: string }; snapshot?: Journey; log?: { at: number; message: string }[] };

export type SetupSummary = { label: string; preset: string | null; missing?: string; edited: boolean; summary: string } | null;
export type JourneySummary = { brief?: string | null; id: string; name: string; description: string; tags: string[]; folder: string; viewport: string | null; setup: SetupRef | null; start: string; steps: number; checks: number; proof: boolean[]; streak: number; updatedAt: number; problem?: string; setupSummary: SetupSummary; lastRun: RunSummary | null; openThreads: number; thumb: { name: string; at: number } | null; frames: { name: string; at: number; path?: string | null }[]; screens: string[]; running: boolean };
export type JourneyDetail = { id: string; journey: Journey; rev: string; updatedAt: number; problem?: string; shots: Shots; setupSummary: SetupSummary; startStamp?: string; code: Record<string, string>; file: string };

export type Mark = ({ kind: "pin"; x: number; y: number } | { kind: "box" | "ellipse"; x: number; y: number; w: number; h: number } | { kind: "arrow"; x: number; y: number; x2: number; y2: number }) & { label?: string };
export type Activity = { id: string; kind: "comment" | "edited" | "resolved" | "reopened" | "verdict" | "issue"; by: string; byId: string; at: number; body?: string; verdict?: "accepted" | "changes"; run?: string; runN?: number | null; url?: string; number?: number; via?: string };
export type Thread = { page?: string; who?: string; id: string; n: number; journey: string; journeyName: string; step: string | null; stepIndex: number | null; stepTitle: string; run: string | null; runN: number | null; viewport: string; url: string; frame: string | null; mark: Mark | null; kind: "design" | "bug" | "question"; body: string; expected: string; status: "open" | "resolved"; author: string; authorId: string; createdAt: number; updatedAt: number; activity: Activity[]; verdicts: { run: string; runN: number | null; verdict: "accepted" | "changes"; note: string; by: string; at: number }[]; github: { number: number; url: string; state: string } | null };

export type LiveState = { status: "idle" | "starting" | "replaying" | "live" | "error" | "closed"; mode: "record" | "pick" | "browse"; pickPurpose?: string | null; cursor: number; url: string; vars: { name: string; label: string; scenario?: boolean; value?: string; secret: boolean }[]; problem: { step?: string; index?: number; message: string; hint?: string | null } | null; progress: string | { index: number; total: number } | null; focus: { label: string; secret: boolean; box: Box | null } | null; viewport?: { id: string; width: number; height: number; mobile: boolean } };
export type Picked = { name: string; role: string | null; text: string; fullText: string; value: string | null; editable: boolean; box: Box | null; locators: Locator[]; checks: Omit<Check, "id">[] };

/** A declared page: its route and its named elements, with how the latest runs found them. */
export type PageElement = { id: string; name: string; locator: Locator; optional?: boolean; uses?: number; loose?: number; state?: "seen" | "missing" | "unknown"; role?: string | null; box: Box | null; at?: string | null };
export type PageThumb = { journey?: string; scan?: boolean; name: string; at: number; url?: string; capture?: { group: string; file: string } };
/** The same screens pictured at another size (a phone): which screen has which pictures there, by the screen's key. */
export type PageSize = { id: string; label: string; width: number; height: number; shots: Record<string, { who: string; name: string; at: number }[]> };
/** What a definition sits on top of pages as. A page has none. */
export type PageLayer = { kind: "dialog" | "menu"; name: string };
/** The same address as another kind of visitor sees it: its own picture and its own marks. */
export type PageShot = { who: string; thumb: PageThumb; boxes: Record<string, Box> };
export type PageLink = { key: string; name: string; kind?: "dialog" | "menu"; declared?: boolean; thumb?: PageThumb | null; count?: number };
/** A page, dialog or menu: declared, or only seen so far. `opens` and `on` are worked out from pictures, never stored. */
export type PageView = { key: string; id: string; name: string; route: string | null; layer: PageLayer | null; notes?: string; declared: boolean; problem?: string; journeys: string[]; thumb: PageThumb | null; elements: PageElement[]; more: PageElement[]; shots: PageShot[]; opens: PageLink[]; on: PageLink[] };
export type PagesOverview = { pages: PageView[]; proposals: PageView[]; unvisited: { route: string; to: string | null; scannable: boolean }[]; routes: number; scan: { done: number; total: number; running: boolean; failed: { route: string; message: string }[] } | null };
