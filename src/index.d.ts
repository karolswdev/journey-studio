import type { BrowserContext, Page } from "playwright-core";

/** A form field shown in the Studio for a setup's starting data. */
/** What a field is about, for the editor to draw it as: "people", "session", "notifications", "assistant", "billing", "flags", "time", "things". Optional; guessed from the field's name otherwise. */
export type FieldKind = string;
export type Field =
  | { key: string; label: string; type: "text"; default?: string; placeholder?: string; help?: string }
  | { key: string; label: string; type: "number"; default?: number | null; min?: number; max?: number; nullable?: boolean; help?: string }
  | { key: string; label: string; type: "boolean"; default?: boolean; help?: string }
  | {
      key: string;
      label: string;
      type: "select";
      default?: string;
      /** Fixed choices. */
      options?: (string | { value: string; label: string })[];
      /** Take choices from another list field, e.g. "people.name". */
      optionsFrom?: string;
      help?: string;
    }
  | { key: string; label: string; type: "list"; itemLabel?: string; fields: Field[]; default?: Record<string, unknown>[]; max?: number; help?: string }
  /** Keys of its own under one key: `billing` holding `prefill` holding `country`, addressed as `billing.prefill.country`. */
  | { key: string; label: string; type: "group"; fields: Field[]; help?: string };

/** A named value a journey can type into the app, e.g. `{{user.email}}`. */
export type Variable = string | { value: string; label?: string; secret?: boolean };

/** The simulator, handed to a setup when a journey runs on iOS. */
export interface IosDevice {
  /** Launches the app. Use launch arguments and environment to hand it a session or point it at a test backend. */
  launch(options?: { arguments?: string[]; environment?: Record<string, string>; bundleId?: string }): Promise<void>;
  /** Opens a path through the project's `ios.deepLink`, or a full URL. */
  open(path: string): Promise<unknown>;
}

/** What every stage of a setup is given. */
export interface SetupBase<V = Record<string, any>> {
  /** The starting data chosen for this journey: the setup's defaults, the starting point, the journey's own edits. */
  values: V;
  /** "web" in a browser, "ios" on the simulator. */
  platform: "web" | "ios";
  baseURL: string;
  viewport: string;
  log(message: string): void;
}

export interface SetupContext<V = Record<string, any>> extends SetupBase<V> {
  /** A brand-new browser context. Nothing has been opened yet. Not present on iOS. */
  context: BrowserContext;
  page: Page;
  /** Present on iOS instead of `context` and `page`. */
  device?: IosDevice;
}

export interface SetupResult {
  /** Values the journey can reference as `{{name}}`. */
  vars?: Record<string, Variable>;
  /** Always called when the run or live session ends, pass or fail. */
  cleanup?(): Promise<void> | void;
}

/** Whether the data can be made right now. `fix` is the command or step that makes it so. */
export type Readiness = true | false | string | { ok: boolean; message?: string; fix?: string };

/**
 * How a project makes its test data. Give either the stages (any of ready, seed, enter, release) or one prepare().
 *
 * With stages the Studio can do more for you: it names a stopped backend before running anything, gives up on a seed
 * that hangs, and removes data left behind by a run that was killed, because release needs only the token.
 */
export interface Setup<V = Record<string, any>, D = any, T = any> {
  label: string;
  description?: string;
  /** The form for a starting point's values. */
  fields?: Field[];
  /** Starting points shipped with the setup. More are kept as files in journeys/starts/, made in the Studio. */
  presets?: Record<string, { label: string; description?: string; values: V }>;
  /** One short line for lists, e.g. "Robin · Maple house · 2 items". */
  summarize?(values: V): string;
  /** Names of the variables the setup provides, so the editor can offer them before a session starts. */
  provides?: Record<string, { label: string; secret?: boolean }>;
  /** Milliseconds seed and release may take. Default 30000. */
  timeout?: number;

  /** Is whatever makes the data reachable? */
  ready?(ctx: { baseURL: string }): Readiness | Promise<Readiness>;
  /** Makes the data. `token` must be enough to remove it again, and must survive JSON. */
  seed?(ctx: SetupBase<V>): Promise<{ vars?: Record<string, Variable>; data?: D; token?: T; made?: unknown } | void>;
  /**
   * `made`, returned by seed, is for people: whatever is worth looking at about what now exists (ids, each account's
   * email and password). Shape it like `values` and the Studio shows each part beside the row it came from:
   * `made.people[0]` under the first row of the `people` list. Values under keys that read like secrets
   * (password, token, secret, key), or the keys listed here, are hidden until someone asks to see one.
   */
  secrets?: string[];
  /** Puts the browser or simulator into the starting state. Several are run in order. */
  enter?: SetupEnter<V, D> | SetupEnter<V, D>[];
  /** Removes what seed made. Also called for data left behind by a run that died. */
  release?(token: T, ctx: { baseURL: string; log(message: string): void }): Promise<void> | void;

  /** Everything in one function. Its cleanup runs when the run ends, but not after a crash. */
  prepare?(ctx: SetupContext<V>): Promise<SetupResult | void> | SetupResult | void;
}

export type SetupEnter<V = Record<string, any>, D = any> = (ctx: SetupContext<V> & { data: D; vars: Record<string, string> }) => Promise<{ vars?: Record<string, Variable> } | void> | { vars?: Record<string, Variable> } | void;

/** Test data made by an HTTP endpoint of the project's own. Spread into a setup. */
/**
 * Test data made by the app itself at one address (default `/__scenario`), in whatever it is written in:
 * GET is it ready, POST `{ scenario, keys }` make it true, DELETE `{ token }` remove it. Every call carries
 * `Authorization: Bearer <service token>` (`token`, or the JOURNEY_TOKEN environment variable). The app may answer with
 * `enter: { cookies, local, session }`, which is put into the browser before its first page. See docs/APP-CONTRACT.md.
 */
export function fromApp(options?: { path?: string; token?: string | (() => string | undefined); start?: string }): Pick<Setup, "ready" | "seed" | "enter" | "release">;
/** A scenario with every pointer ("{{country}}") followed, which key points where, and what could not be followed. */
export function resolveScenario(values: Record<string, unknown>, options?: { later?: (key: string) => boolean }): { values: Record<string, unknown>; links: Record<string, string>; problems: string[] };
/**
 * The scenario field "what the assistant answers", for an app whose screens talk to a language model: a list of
 * `{ when, says, tool?, with? }` the app's journey endpoint hands to whatever stands in for its model under test.
 * `tools` are the tools the model can call. See docs/APP-CONTRACT.md.
 */
/** The people of a scenario: accounts with a name and one of the product's roles (the first is the default). */
export function people(options?: { key?: string; label?: string; roles?: (string | { value: string; label: string })[]; max?: number; first?: Record<string, unknown> | null }): Field;
/** The session a journey begins in: who of the people is using the app, and whether they start signed in. Spread it: `...session()`. */
export function session(options?: { of?: string; actor?: string; signedIn?: string; first?: string }): Field[];
/** Notifications already waiting when the journey begins, each for one of the people. */
export function notifications(options?: { key?: string; label?: string; of?: string; max?: number }): Field;
export function assistantAnswers(options?: { key?: string; label?: string; tools?: (string | { value: string; label: string })[]; max?: number }): Field;
/** Every single value of a scenario with its key: `[["billing.prefill.country", "PL"], …]`. */
export function scenarioKeys(values: unknown): [string, unknown][];
export function keyAt(values: unknown, key: string): unknown;
export function mergeScenario<T>(base: T, over: unknown): T;
export function fromHttp(options: { seed: string; release?: string; ready?: string; headers?: Record<string, string>; start?: string }): Pick<Setup, "ready" | "seed" | "release">;
/** Test data made by a command of the project's own. It reads JSON on standard input and prints JSON as its last line. */
export function fromCommand(options: { seed: string; release?: string; ready?: string; cwd?: string; env?: Record<string, string> }): Pick<Setup, "ready" | "seed" | "release">;
/** Enters by signing in through the app's own form. */
export function signIn(options: { path?: string; fill: Record<string, string>; submit?: string; until?: string | ((url: URL) => boolean); when?: (values: any) => boolean }): SetupEnter;
/** Enters by filling the browser's storage before the app's own code runs. */
export function browserStorage<D = any>(options: { local?: (data: D, vars: Record<string, string>, values: any) => Record<string, unknown>; session?: (data: D, vars: Record<string, string>, values: any) => Record<string, unknown>; cookies?: (data: D, vars: Record<string, string>, values: any) => { name: string; value: string; path?: string }[]; when?: (values: any) => boolean }): SetupEnter<any, D>;

export interface Viewport {
  /** Not needed when `platform` is "ios": the simulator decides. */
  width?: number;
  height?: number;
  label?: string;
  /** "ios" runs the journey on the iOS simulator instead of a browser. */
  platform?: "web" | "ios";
  /** Emulate a touch device. */
  mobile?: boolean;
  deviceScaleFactor?: number;
  userAgent?: string;
}

export interface FilmOptions {
  /** Film every run started from nothing: `journey-studio run` and the Studio's Run (never the quick runs after an edit). */
  enabled?: boolean;
  /** Frames per second of the film, 1 to 60. Default 60. Frames are captured as the page paints and placed at their real times. */
  fps?: number;
  /** Pixel density of the film. Default: the viewport's own deviceScaleFactor (else screenshots.scale, else 2). */
  scale?: number;
  /** JPEG quality of each captured frame, 1 to 100. Default 90. */
  quality?: number;
  /** x264 constant rate factor: lower is sharper and larger. Default 18. */
  crf?: number;
  /** Show where each click lands and what is typed. Default true. Never in the step pictures. */
  pointer?: boolean;
  /** Milliseconds the film goes on after the last step. Default 1200. */
  hold?: number;
  /** Milliseconds of rest after a step has settled, before the next one. Default 350. */
  beat?: number;
  /** Milliseconds the network must be quiet for a step to count as finished (default 250), and the most that is waited for it (`network`, default 1500). */
  quiet?: number;
  network?: number;
  /** The most that is waited for animations and transitions to end by themselves, in milliseconds. Default 3000. */
  animations?: number;
  /** "full" (default) films the app with its motion on; "reduced" as someone who asked for reduced motion sees it. */
  motion?: "full" | "reduced";
  /** Draw the filmed page with the graphics card. "auto" (default): on macOS. Software drawing manages about 40 fps at 440×956@3. */
  gpu?: boolean | "auto";
  /** "auto" (default), or "libx264", "h264_videotoolbox", "libopenh264", "libvpx-vp9", "libvpx". */
  encoder?: string;
  /** The ffmpeg to use; then only that one is used. Default: JOURNEY_FFMPEG, ffmpeg on the PATH, then Playwright's own. */
  ffmpeg?: string;
}

export interface Config {
  /** Shown in the Studio header. */
  name?: string;
  /** Where the app under test is served, e.g. "http://localhost:3000". */
  baseURL: string;
  /** Folder for `*.journey.json`, relative to the config file. Default "journeys". */
  journeysDir?: string;
  /** Folder for runs, screenshots and review threads. Default ".journey-studio" (add it to .gitignore). */
  dataDir?: string;
  viewports?: Record<string, Viewport>;
  setups?: Record<string, Setup>;
  /** Page definitions. */
  pages?: {
    /** The app's pages, when they cannot be read from a Next.js app folder. */
    routes?: string[] | (() => string[] | Promise<string[]>);
    /**
     * Parts of the app that are not to be scanned, checked or declared: `["/admin/*", "/internal-tool/*"]`.
     * "*" at the end stands for the rest of the address, and covers the address before it too.
     */
    exclude?: string[];
    /** An address to open for a route that needs a real value: { "/orders/:id": "/orders/1001" }. Without one, a scan follows a link it has seen. */
    examples?: Record<string, string>;
    /**
     * Starting data that `journey-studio pages scan` and `pages check` look with: "kitchen", "kitchen:market-day", or
     * several. A page shows different controls with an empty account and a full one. Default: the first setup's first preset.
     */
    setup?: string | string[];
    /**
     * Other sizes to picture every page at, by viewport name: `["phone"]`. `pages scan --all` (and the Studio's Scan)
     * then looks at each page once more per size, and Screens offers the size. Definitions are still made from the
     * first viewport only.
     */
    sizes?: string | string[];
    /** Routes that only show themselves without a network. A scan cuts the network once they have loaded. */
    offline?: string[];
    /**
     * Who is looking at the page right now, in a word or two ("Signed in"). The same address can show different
     * things to each kind of visitor; with this, the Pages screen keeps a picture for each. Never written in a definition.
     */
    who?: (ctx: { page: import("playwright-core").Page }) => string | null | Promise<string | null>;
  };
  /**
   * The project's own words for the Style page, beside what the Studio reads from the app: Markdown files
   * (design principles, a brand guide) and links (a component library, a catalogue page).
   */
  reference?: {
    docs?: { title: string; file: string }[];
    links?: { title: string; url: string }[];
    /**
     * Journeys described in Markdown before anyone recorded them: a folder of documents, optionally only the files a
     * pattern matches. Each is listed with the journeys; a recorded journey names its document with `"brief": "<file name>"`.
     */
    briefs?: string | { dir: string; match?: string } | (string | { dir: string; match?: string })[];
    /**
     * Pictures of screens taken elsewhere (a phone app's captures), shown with the app's own screens. `dir` may end
     * in a pattern ("evidence/ios-*"): the last match by name is used. `titles` is a JSON file of id to title;
     * `notes` a folder of `<id>.md`, `.txt` or `.yml` (its `notes:` block).
     */
    captures?: { title: string; dir: string; titles?: string; notes?: string }[];
  };
  /** Attribute used for test ids. Default "data-testid". */
  testIdAttribute?: string;
  /** Milliseconds each step and check may take. Default 8000. */
  timeout?: number;
  browser?: {
    channel?: string;
    executablePath?: string;
    headless?: boolean;
    locale?: string;
    timezone?: string;
    colorScheme?: "light" | "dark";
    reducedMotion?: boolean;
    /**
     * What a page gets when it asks for the camera, the same on every machine: "denied" refuses it, "fake" hands it a
     * stand-in camera (a moving test picture). Left out, it depends on whether the machine has a camera.
     */
    camera?: "denied" | "fake";
    /** On a shared ("team") Studio the browser only opens pages of the app. Other origins it may open, e.g. a sign-in provider. */
    origins?: string[];
    /** Runs in every page before the app, in every run and live session. */
    initScript?: string | (() => void);
  };
  screenshots?: {
    /** Pixel density of captures. Default 2, so a picture stays sharp when it fills the screen. A viewport's own deviceScaleFactor wins. */
    scale?: number;
    /** CSS selectors hidden in captures, e.g. dev overlays. */
    hide?: string[];
    /** CSS selectors masked in captures. Password inputs are always masked. */
    mask?: string[];
  };
  /** What a run records besides its step pictures. */
  capture?: {
    /**
     * A film of each run: one continuous video from the start page to a moment after the last step, with a markers
     * file saying where each step is in it. Off by default; `journey-studio run --film` turns it on for one command.
     * `true` is the same as `{ enabled: true }`. See the README, "Film".
     */
    film?: boolean | FilmOptions;
  };
  review?: {
    /** "local": no sign-in, you are the git user. "team": personal keys and roles. Default "local". */
    access?: "local" | "team";
    /** Public address of a shared Studio, used in links. `--origin` and JOURNEY_STUDIO_ORIGIN win when serving. */
    origin?: string;
    github?: {
      /** "owner/name". Uses the `gh` CLI. */
      repo: string;
      labels?: string[];
      /** Open an issue for every new thread. Default false: threads are sent on request. */
      auto?: boolean;
    };
  };
  server?: {
    port?: number;
    host?: string;
    /** Where people and threads are kept, when not with the pictures. `--state` and JOURNEY_STUDIO_STATE win. */
    state?: string;
    /** Set when the Studio sits behind a proxy that ends TLS, so the visitor's address and "https" are read from its headers. */
    trustProxy?: boolean;
    /** Set by `journey-studio serve`: people look and comment, nothing is run and no file of the project changes. */
    readOnly?: boolean;
  };
  /** Started when nothing answers at baseURL. */
  /**
   * How to tell whether the product is the same as last time. A journey that passed on the same journey, scenario and
   * product is not run again by `journey-studio run` (use `--fresh` to run it anyway). Default: the git commit plus every
   * uncommitted change in the repository the project is in. Narrow it to the folders that make the product, give a
   * function or a command that prints a mark of your own (a build id), or `false` to always run everything.
   */
  revision?: false | string | (() => string | Promise<string>) | { paths: string[] };
  webServer?: { command: string; url?: string; cwd?: string; env?: Record<string, string>; timeout?: number };
  ios?: {
    /** The app to launch. Default: the UI test target's app. */
    bundleId?: string;
    /** How to start the agent (ios/JourneyStudioAgent.swift in your UI test target) and where it listens. */
    agent?: { command?: string; port?: number; startTimeout?: number };
    /** Turns a journey path such as "/dashboard" into a link your app opens. */
    deepLink?: (path: string) => string;
    /** Used when a journey has no setup, or its setup does not launch the app. */
    launch?: { arguments?: string[]; environment?: Record<string, string> };
  };
}

export function defineConfig(config: Config): Config;
export function loadConfig(cwd?: string): Promise<Config & { root: string }>;
